#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createServer } from 'node:http';
import { randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { buildGateway } from './advanced.mjs';
const MODERN = '2026-07-28', LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
const VERSIONS = [MODERN, ...LEGACY], PREFIX = 'io.modelcontextprotocol/';
const INFO = { name: 'mcp-mesh-lite', version: '0.2.1' };
const MAX_BYTES = 4 * 1024 * 1024, NAME = /^[A-Za-z0-9_.-]{1,128}$/;
const obj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const rpc = (id, result) => ({ jsonrpc: '2.0', id, result });
const err = (id, code, message, data) => ({ jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } });
const meta = () => ({ [PREFIX + 'protocolVersion']: MODERN, [PREFIX + 'clientInfo']: INFO, [PREFIX + 'clientCapabilities']: {} });
const complete = x => ({ ...x, resultType: 'complete' });
const textResult = (x, isError = false) => ({ content: [{ type: 'text', text: JSON.stringify(x) }], isError });
class Fault extends Error {
    constructor(message, code = -32000) { super(message); this.code = code; }
}
const bounded = (v, d, min, max, label) => { v = v ?? d; if (!Number.isInteger(v) || v < min || v > max)
    throw new Error(`Invalid ${label}`); return v; };
const requireName = (v, label) => { if (typeof v !== 'string' || !NAME.test(v))
    throw new Error(`Invalid ${label}`); return v; };
const safeError = e => e instanceof Fault ? e.message : 'Backend unavailable';
const canonical = x => Array.isArray(x) ? '[' + x.map(canonical).join(',') + ']' : obj(x) ? '{' + Object.keys(x).sort().map(k => JSON.stringify(k) + ':' + canonical(x[k])).join(',') + '}' : JSON.stringify(x);
const schemaKey = t => canonical({ input: t.inputSchema, output: t.outputSchema ?? null });
const expose = (group, name) => { const s = group + '__' + name; return s.length <= 128 ? s : s.slice(0, 99) + '__' + createHash('sha256').update(s).digest('hex').slice(0, 24); };
const modernVersion = p => p?._meta?.[PREFIX + 'protocolVersion'];
function parseConfig(c) {
    if (!obj(c) || !Array.isArray(c.groups) || c.groups.length < 1 || c.groups.length > 32)
        throw new Error('groups must contain 1–32 groups');
    const ids = new Set();
    let replicas = 0;
    for (const g of c.groups) {
        requireName(g.name, 'group name');
        if (g.name.includes('__') || g.name === 'mesh' || ids.has(g.name))
            throw new Error('Duplicate/reserved group name');
        ids.add(g.name);
        if (!Array.isArray(g.replicas) || !g.replicas.length || g.replicas.length > 36)
            throw new Error('Each group requires 1–36 replicas');
        replicas += g.replicas.length;
        g.batchAllow = g.batchAllow ?? [];
        if (!Array.isArray(g.batchAllow) || g.batchAllow.some(n => typeof n !== 'string' || !NAME.test(n)))
            throw new Error('Invalid batchAllow');
        g.cacheSeconds = bounded(g.cacheSeconds, 0, 0, 300, 'cacheSeconds');
        for (const r of g.replicas) {
            if (!obj(r) || !['stdio', 'http'].includes(r.transport))
                throw new Error('Invalid transport');
            r.protocol = r.protocol ?? 'legacy';
            if (!['legacy', 'modern'].includes(r.protocol))
                throw new Error('Invalid protocol');
            r.timeoutMs = bounded(r.timeoutMs, 15000, 100, 120000, 'timeoutMs');
            r.concurrency = bounded(r.concurrency, 1, 1, 32, 'concurrency');
            if (r.transport === 'stdio') {
                if (typeof r.command !== 'string' || !r.command || !Array.isArray(r.args ?? []) || (r.args ?? []).some(a => typeof a !== 'string'))
                    throw new Error('Invalid stdio command');
                if (!Array.isArray(r.passEnv ?? []) || (r.passEnv ?? []).some(x => typeof x !== 'string' || !/^\w+$/.test(x)))
                    throw new Error('Invalid passEnv');
            }
            else {
                const u = new URL(r.url);
                if (u.username || u.password || u.hash || !['http:', 'https:'].includes(u.protocol))
                    throw new Error('Invalid upstream URL');
                if (u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
                    throw new Error('Non-local upstream must use HTTPS');
                if (r.tokenEnv !== undefined && (typeof r.tokenEnv !== 'string' || !/^\w+$/.test(r.tokenEnv)))
                    throw new Error('Invalid tokenEnv');
            }
        }
    }
    if (replicas > 64)
        throw new Error('At most 64 total replicas');
    return { groups: c.groups, maxBatch: bounded(c.maxBatch, 16, 1, 64, 'maxBatch'), batchConcurrency: bounded(c.batchConcurrency, 8, 1, 36, 'batchConcurrency'), refreshSeconds: bounded(c.refreshSeconds, 60, 1, 3600, 'refreshSeconds'), compact: c.compact === true };
}
function envFor(r) { const keys = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'SYSTEMROOT', 'SystemRoot', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'PATHEXT', ...(r.passEnv ?? [])]; return Object.fromEntries(keys.filter(k => process.env[k] !== undefined).map(k => [k, process.env[k]])); }
class Backend {
    constructor(conf, label) { this.c = conf; this.label = label; this.pending = new Map(); this.active = 0; this.queue = []; this.session = null; this.version = LEGACY[0]; this.capabilities = {}; this.ready = false; this.starting = null; this.failedUntil = 0; this.successes = 0; this.failures = 0; this.tools = new Map(); }
    async slot(fn) { if (this.active >= this.c.concurrency) {
        if (this.queue.length >= 64)
            throw new Fault('Backend queue full');
        await new Promise((resolve, reject) => { const entry = () => { clearTimeout(timer); resolve(); }; const timer = setTimeout(() => { const i = this.queue.indexOf(entry); if (i >= 0)
            this.queue.splice(i, 1); reject(new Fault('Backend queue timeout')); }, this.c.timeoutMs); this.queue.push(entry); });
    }
    else
        this.active++; try {
        return await fn();
    }
    finally {
        const next = this.queue.shift();
        if (next)
            next();
        else
            this.active--;
    } }
    kill(p = this.proc) { if (!p || p !== this.proc)
        return; this.proc = null; this.ready = false; for (const w of this.pending.values()) {
        clearTimeout(w.timer);
        w.reject(new Fault('Backend process disconnected'));
    } this.pending.clear(); p.kill(); const t = setTimeout(() => { if (p.exitCode === null)
        p.kill('SIGKILL'); }, 1000); t.unref(); }
    launch() { const p = spawn(this.c.command, this.c.args ?? [], { cwd: this.c.cwd, env: envFor(this.c), shell: false, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); this.proc = p; p.on('error', () => this.kill(p)); p.on('exit', () => this.kill(p)); p.stdin.on('error', () => this.kill(p)); let buf = ''; p.stdout.setEncoding('utf8'); p.stdout.on('data', chunk => { if (this.proc !== p)
        return; buf += chunk; if (Buffer.byteLength(buf) > MAX_BYTES) {
        this.kill(p);
        return;
    } let i; while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m;
        try {
            m = JSON.parse(line);
        }
        catch {
            continue;
        }
        if (!obj(m))
            continue;
        const w = this.pending.get(m.id);
        if (w && !m.method) {
            this.pending.delete(m.id);
            clearTimeout(w.timer);
            w.resolve(m);
        }
        else if (m.method && m.id !== undefined) {
            p.stdin.write(JSON.stringify(err(m.id, -32601, 'Client-side requests unsupported')) + '\n');
        }
    } }); }
    async stdio(message) { const p = this.proc; if (!p)
        throw new Fault('Backend process unavailable'); if (message.id === undefined) {
        p.stdin.write(JSON.stringify(message) + '\n');
        return null;
    } return new Promise((resolve, reject) => { const timer = setTimeout(() => { this.pending.delete(message.id); reject(new Fault('Backend request timed out; outcome unknown')); this.kill(p); }, this.c.timeoutMs); this.pending.set(message.id, { resolve, reject, timer }); p.stdin.write(JSON.stringify(message) + '\n', e => { if (e)
        this.kill(p); }); }); }
    async http(message) {
        const headers = { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream' };
        const token = this.c.tokenEnv ? process.env[this.c.tokenEnv] : undefined;
        if (this.c.tokenEnv && !token)
            throw new Fault('Missing upstream token');
        if (token)
            headers.authorization = 'Bearer ' + token;
        if (this.c.protocol === 'modern') {
            headers['mcp-protocol-version'] = MODERN;
            headers['mcp-method'] = message.method;
            if (['tools/call','prompts/get'].includes(message.method))
                headers['mcp-name'] = message.params.name;
            if (message.method === 'resources/read') headers['mcp-name'] = message.params.uri;
        }
        else if (message.method !== 'initialize') {
            headers['mcp-protocol-version'] = this.version;
            if (this.session)
                headers['mcp-session-id'] = this.session;
        }
        const res = await fetch(this.c.url, { method: 'POST', headers, body: JSON.stringify(message), signal: AbortSignal.timeout(this.c.timeoutMs), redirect: 'error' });
        if (res.status === 404 && this.session) {
            this.ready = false;
            this.session = null;
        }
        if (!res.ok) {
            await res.body?.cancel();
            throw new Fault('Upstream HTTP ' + res.status);
        }
        if (message.method === 'initialize')
            this.session = res.headers.get('mcp-session-id');
        if (message.id === undefined) {
            await res.body?.cancel();
            return null;
        }
        const type = res.headers.get('content-type') ?? '';
        if (!res.body)
            throw new Fault('Empty upstream response');
        const reader = res.body.getReader(), decoder = new TextDecoder();
        let size = 0, buf = '', event = [];
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done)
                    break;
                size += value.byteLength;
                if (size > MAX_BYTES)
                    throw new Fault('Upstream response too large');
                buf += decoder.decode(value, { stream: true });
                if (type.includes('text/event-stream')) {
                    let i;
                    while ((i = buf.indexOf('\n')) >= 0) {
                        const line = buf.slice(0, i).replace(/\r$/, '');
                        buf = buf.slice(i + 1);
                        if (line.startsWith('data:'))
                            event.push(line.slice(5).replace(/^ /, ''));
                        else if (!line && event.length) {
                            const m = JSON.parse(event.join('\n'));
                            event = [];
                            if (m.id === message.id && !m.method)
                                return m;
                        }
                    }
                }
            }
            buf += decoder.decode();
            if (type.includes('application/json'))
                return JSON.parse(buf);
            throw new Fault('No final upstream response');
        }
        finally {
            await reader.cancel().catch(() => { });
        }
    }
    async raw(method, params = {}, notification = false) { const msg = { jsonrpc: '2.0', method, params: { ...params, ...(this.c.protocol === 'modern' ? { _meta: meta() } : {}) }, ...(notification ? {} : { id: randomUUID() }) }; let result; try {
        result = await (this.c.transport === 'stdio' ? this.stdio(msg) : this.http(msg));
    }
    catch (e) {
        if (e instanceof Fault)
            throw e;
        throw new Fault('Upstream transport failed; outcome unknown');
    } if (notification)
        return; if (!obj(result) || result.id !== msg.id || result.jsonrpc !== '2.0')
        throw new Fault('Invalid upstream response'); if (result.error) {
        const fault = new Fault('Upstream RPC error ' + (Number.isInteger(result.error.code) ? result.error.code : 'unknown'));
        fault.upstreamCode = result.error.code; throw fault;
    } if (!obj(result.result))
        throw new Fault('Invalid upstream result'); if (['input_required', 'inputRequired'].includes(result.result.resultType))
        throw new Fault('Interactive upstream tools unsupported'); return result.result; }
    async ensure() { if (this.ready)
        return; if (this.starting)
        return this.starting; this.starting = (async () => { if (this.c.transport === 'stdio') {
        if (this.proc)
            this.kill();
        this.launch();
    } this.session = null; if (this.c.protocol === 'legacy') {
        const r = await this.raw('initialize', { protocolVersion: LEGACY[0], capabilities: {}, clientInfo: INFO });
        if (!LEGACY.includes(r.protocolVersion))
            throw new Fault('Unsupported legacy version');
        this.version = r.protocolVersion;
        this.capabilities = obj(r.capabilities) ? r.capabilities : {};
        await this.raw('notifications/initialized', {}, true);
    }
    else {
        const r = await this.raw('server/discover');
        if (!r.supportedVersions?.includes(MODERN))
            throw new Fault('Unsupported modern version');
        this.capabilities = obj(r.capabilities) ? r.capabilities : {};
    } this.ready = true; })().catch(e => { this.ready = false; this.kill(); throw e; }).finally(() => this.starting = null); return this.starting; }
    async request(method, params) { return this.slot(async () => {
    const optional = method === 'resources/list' ? 'resources' : method === 'prompts/list' ? 'prompts' : null;
    try {
        await this.ensure();
        if (optional && !Object.hasOwn(this.capabilities, optional)) return {[optional]: []};
        const r = await this.raw(method, params);
        this.successes++;
        this.failedUntil = 0;
        return r;
    }
    catch (e) {
        if (optional && e.upstreamCode === -32601) return {[optional]: []};
        this.failures++;
        this.failedUntil = Date.now() + 5000;
        throw e;
    } }); }
    async catalog() { const tools = new Map(); let cursor; const seen = new Set(); for (let i = 0; i < 100; i++) {
        const r = await this.request('tools/list', cursor ? { cursor } : {});
        if (!Array.isArray(r.tools))
            throw new Fault('Invalid tools/list');
        for (const t of r.tools) {
            if (obj(t) && NAME.test(t.name ?? '') && obj(t.inputSchema) && t.inputSchema.type === 'object' && !canonical(t.inputSchema).includes('"x-mcp-header"'))
                tools.set(t.name, t);
            if (tools.size > 1000)
                throw new Fault('Catalog too large');
        }
        if (!r.nextCursor) {
            this.tools = tools;
            return tools;
        }
        if (typeof r.nextCursor !== 'string' || seen.has(r.nextCursor))
            throw new Fault('Invalid upstream cursor');
        cursor = r.nextCursor;
        seen.add(cursor);
    } throw new Fault('Catalog page limit exceeded'); }
    close() { this.kill(); if (this.session && this.c.transport === 'http') {
        const headers = { 'mcp-session-id': this.session, 'mcp-protocol-version': this.version };
        const t = this.c.tokenEnv && process.env[this.c.tokenEnv];
        if (t)
            headers.authorization = 'Bearer ' + t;
        fetch(this.c.url, { method: 'DELETE', headers, signal: AbortSignal.timeout(1000), redirect: 'error' }).then(r => r.body?.cancel()).catch(() => { });
    } }
}
const searchTool = { name: 'mesh_search', description: 'Search available MCP tools by name or description. Returns tool schemas and batch eligibility.', inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, required: ['query'], additionalProperties: false }, annotations: { readOnlyHint: true } };
const callTool = { name: 'mesh_call', description: 'Execute one discovered tool by exact namespaced name. Arguments must conform to its schema.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, arguments: { type: 'object' } }, required: ['name', 'arguments'], additionalProperties: false } };
const batchTool = { name: 'mesh_batch', description: 'Run independent, explicitly administrator-allowed read-only calls in parallel. Results preserve input order; failures are isolated.', inputSchema: { type: 'object', properties: { calls: { type: 'array', minItems: 1, maxItems: 64, items: { type: 'object', properties: { name: { type: 'string' }, arguments: { type: 'object' } }, required: ['name', 'arguments'], additionalProperties: false } } }, required: ['calls'], additionalProperties: false }, annotations: { readOnlyHint: true } };
export class Mesh {
    constructor(config) { this.c = parseConfig(config); this.groups = this.c.groups.map(g => ({ ...g, backends: g.replicas.map((r, i) => new Backend(r, `${g.name}/${i + 1}`)), next: 0 })); this.catalog = new Map(); this.cache = new Map(); this.refreshed = 0; this.refreshing = null; this.closed = false; }
    async refresh(force = false) {
        if (this.closed)
            throw new Fault('Gateway shutting down');
        if (!force && this.refreshed && Date.now() - this.refreshed < this.c.refreshSeconds * 1000)
            return;
        if (this.refreshing)
            return this.refreshing;
        this.refreshing = (async () => {
            const next = new Map();
            await Promise.all(this.groups.map(async (g) => {
                const results = await Promise.allSettled(g.backends.map(b => b.catalog()));
                const names = new Map();
                for (let i = 0; i < results.length; i++) {
                    const r = results[i];
                    if (r.status === 'fulfilled')
                        for (const [name, t] of r.value) {
                            const entry = names.get(name);
                            if (!entry)
                                names.set(name, { tool: t, backends: [g.backends[i]], conflict: false });
                            else if (schemaKey(entry.tool) === schemaKey(t) && canonical(entry.tool.annotations ?? {}) === canonical(t.annotations ?? {}))
                                entry.backends.push(g.backends[i]);
                            else
                                entry.conflict = true;
                        }
                }
                for (const [name, entry] of names) {
                    if (entry.conflict)
                        continue;
                    const publicName = expose(g.name, name);
                    if (next.has(publicName))
                        throw new Fault('Tool name collision');
                    const safe = g.batchAllow.includes(name) && entry.tool.annotations?.readOnlyHint !== false;
                    const { name: original, _meta: ignored, ...definition } = entry.tool;
                    next.set(publicName, { ...entry, group: g, original, safe, tool: { ...definition, name: publicName } });
                }
            }));
            this.catalog = next;
            this.cache.clear();
            this.refreshed = Date.now();
        })().finally(() => this.refreshing = null);
        return this.refreshing;
    }
    async list() { await this.refresh(); const builtins = [searchTool, callTool, batchTool]; return this.c.compact ? builtins : [...builtins, ...[...this.catalog.values()].map(e => e.tool)].sort((a, b) => a.name.localeCompare(b.name)); }
    async invoke(name, args, allowOnly = false) {
        if (typeof name !== 'string' || !obj(args))
            throw new Fault('Invalid tool name or arguments', -32602);
        await this.refresh();
        const e = this.catalog.get(name);
        if (!e)
            throw new Fault('Unknown or unavailable tool', -32602);
        if (allowOnly && !e.safe)
            throw new Fault('Tool is not explicitly batch-allowed', -32602);
        const cacheable = e.safe && e.group.cacheSeconds > 0;
        const key = cacheable ? createHash('sha256').update(name + '\0' + canonical(args)).digest('hex') : null;
        if (key) {
            const hit = this.cache.get(key);
            if (hit && hit.until > Date.now())
                return structuredClone(hit.value);
        }
        const candidates = e.safe ? e.backends : e.backends.filter(b => b === e.group.backends[0]);
        const ready = candidates.filter(b => b.failedUntil <= Date.now());
        if (!ready.length)
            throw new Fault('No eligible replica available (writes use the primary)');
        const sorted = ready.slice().sort((a, b) => a.active + a.queue.length - b.active - b.queue.length);
        const min = sorted[0].active + sorted[0].queue.length;
        const tied = sorted.filter(b => b.active + b.queue.length === min);
        const chosen = tied[e.group.next++ % tied.length];
        const result = await chosen.request('tools/call', { name: e.original, arguments: args });
        if (!Array.isArray(result.content) && !obj(result.structuredContent))
            throw new Fault('Invalid tool result');
        const { resultType, _meta, ...out } = result;
        if (key && !out.isError && Buffer.byteLength(JSON.stringify(out)) <= 65536) {
            if (this.cache.size >= 256)
                this.cache.delete(this.cache.keys().next().value);
            this.cache.set(key, { until: Date.now() + e.group.cacheSeconds * 1000, value: structuredClone(out) });
        }
        return out;
    }
    async call(name, args) {
        if (!obj(args))
            throw new Fault('arguments must be an object', -32602);
        if (name === 'mesh_search') {
            await this.refresh();
            if (typeof args.query !== 'string' || args.query.length > 500)
                throw new Fault('Invalid query', -32602);
            const limit = bounded(args.limit, 20, 1, 50, 'limit');
            const words = args.query.toLowerCase().trim().split(/\s+/).filter(Boolean);
            const hits = [...this.catalog.values()].filter(e => words.every(w => (e.tool.name + ' ' + (e.tool.description ?? '')).toLowerCase().includes(w))).slice(0, limit).map(e => ({ ...e.tool, batchAllowed: e.safe }));
            return textResult({ tools: hits });
        }
        if (name === 'mesh_call')
            return this.invoke(args.name, args.arguments);
        if (name === 'mesh_batch') {
            const calls = args.calls;
            if (!Array.isArray(calls) || !calls.length || calls.length > this.c.maxBatch)
                throw new Fault('Invalid batch size', -32602);
            await this.refresh();
            for (const c of calls) {
                if (!obj(c) || !obj(c.arguments) || !this.catalog.get(c.name)?.safe)
                    throw new Fault('Every batch item must be explicitly allowed', -32602);
            }
            const results = new Array(calls.length);
            let index = 0;
            await Promise.all(Array.from({ length: Math.min(this.c.batchConcurrency, calls.length) }, async () => { while (index < calls.length) {
                const i = index++, c = calls[i];
                try {
                    const result = await this.invoke(c.name, c.arguments, true);
                    results[i] = Buffer.byteLength(JSON.stringify(result)) <= Math.floor(2 * 1024 * 1024 / calls.length) ? { index: i, name: c.name, ok: !result.isError, result } : { index: i, name: c.name, ok: false, error: 'Result exceeds per-item batch output limit; call individually' };
                }
                catch (e) {
                    results[i] = { index: i, name: c.name, ok: false, error: safeError(e) };
                }
            } }));
            return textResult({ results });
        }
        return this.invoke(name, args);
    }
    status() { return { name: INFO.name, version: INFO.version, toolCount: this.catalog.size, lastRefresh: this.refreshed ? new Date(this.refreshed).toISOString() : null, groups: this.groups.map(g => ({ name: g.name, replicas: g.backends.map(b => ({ id: b.label, ready: b.ready, coolingDown: b.failedUntil > Date.now(), active: b.active, queued: b.queue.length, successes: b.successes, failures: b.failures })) })) }; }
    async handle(m) {
        const id = obj(m) && Object.hasOwn(m, 'id') ? m.id : null;
        if (!obj(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string' || (id !== null && !['string', 'number'].includes(typeof id)))
            return err(null, -32600, 'Invalid request');
        if (!Object.hasOwn(m, 'id'))
            return null;
        const p = m.params ?? {};
        if (!obj(p))
            return err(id, -32602, 'Invalid params');
        const ver = modernVersion(p);
        const modern = ver !== undefined;
        if (modern && ver !== MODERN)
            return err(id, -32022, 'Unsupported protocol version', { supported: VERSIONS, requested: ver });
        const finish = x => rpc(id, modern ? complete(x) : x);
        try {
            switch (m.method) {
                case 'initialize':
                    if (modern)
                        throw new Fault('Modern clients use server/discover', -32601);
                    return rpc(id, { protocolVersion: LEGACY.includes(p.protocolVersion) ? p.protocolVersion : LEGACY[0], capabilities: { tools: {} }, serverInfo: INFO });
                case 'server/discover': return rpc(id, complete({ supportedVersions: VERSIONS, capabilities: { tools: {} }, _meta: { [PREFIX + 'serverInfo']: INFO } }));
                case 'ping': return finish({});
                case 'tools/list': return finish({ tools: await this.list() });
                case 'tools/call': return finish(await this.call(p.name, p.arguments ?? {}));
                default: return err(id, -32601, 'Method not found');
            }
        }
        catch (e) {
            return err(id, e instanceof Fault ? e.code : -32602, safeError(e));
        }
    }
    close() { this.closed = true; for (const g of this.groups)
        for (const b of g.backends)
            b.close(); }
}
const same = (a, b) => { const x = Buffer.from(a ?? ''), y = Buffer.from(b ?? ''); return x.length === y.length && timingSafeEqual(x, y); };
export function httpServer(mesh, { host = '127.0.0.1', token, allowedHosts = [], allowedOrigins = [], authorize, metadata } = {}) {
    const local = ['127.0.0.1', 'localhost', '::1'].includes(host);
    if (!local && !token && !authorize)
        throw new Error('Non-loopback bind requires MESH_TOKEN');
    if (token && token.length < 24)
        throw new Error('MESH_TOKEN must contain at least 24 characters');
    const hosts = new Set(['localhost', '127.0.0.1', '[::1]', ...allowedHosts]);
    const origins = new Set(allowedOrigins);
    let inFlight = 0;
    const send = (res, status, data) => { const body = data === null ? '' : JSON.stringify(data); res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-length': Buffer.byteLength(body) }); res.end(body); };
    const s = createServer(async (req, res) => { let parsed; try {
        parsed = new URL('http://' + req.headers.host);
        if (!hosts.has(parsed.hostname) || parsed.username || parsed.password)
            throw new Error();
    }
    catch {
        return send(res, 403, { error: 'Host not allowed' });
    }
    if (req.headers.origin && !origins.has(req.headers.origin))
        return send(res, 403, { error: 'Origin not allowed' });
    // The dashboard is a static shell. All live status data still requires authorization.
    if (req.method === 'GET' && req.url === '/dashboard') {
        try {
            const page = await readFile(new URL('./dashboard.html', import.meta.url));
            const source = page.toString('utf8');
            const hash = tag => createHash('sha256').update(source.match(new RegExp('<'+tag+'>([\\s\\S]*?)</'+tag+'>'))[1]).digest('base64');
            res.writeHead(200, {'content-type':'text/html; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':`default-src 'none'; script-src 'sha256-${hash('script')}'; style-src 'sha256-${hash('style')}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`});
            return res.end(page);
        } catch { return send(res, 500, {error:'Dashboard unavailable'}); }
    }
    if (metadata && req.method === 'GET' && ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'].includes(req.url)) return send(res, 200, metadata);
    let principal = mesh;
    if (authorize) { try { principal = await authorize(req.headers.authorization); } catch { principal = null; } }
    if (!principal || (!authorize && token && !same(req.headers.authorization, 'Bearer ' + token))) {
        res.setHeader('www-authenticate', metadata ? 'Bearer resource_metadata="' + new URL('/.well-known/oauth-protected-resource/mcp', metadata.resource).href + '"' : 'Bearer');
        return send(res, 401, { error: 'Unauthorized' });
    } if (req.method === 'GET' && req.url === '/status')
        return send(res, 200, principal.status()); if (req.url !== '/mcp')
        return send(res, 404, { error: 'Not found' }); if (req.method !== 'POST') {
        res.setHeader('allow', 'POST');
        return send(res, 405, null);
    } if (!String(req.headers['content-type'] ?? '').startsWith('application/json'))
        return send(res, 415, { error: 'Expected application/json' }); if (inFlight >= 64)
        return send(res, 503, { error: 'Too many requests' }); inFlight++; try {
        let n = 0;
        const chunks = [];
        for await (const c of req) {
            n += c.length;
            if (n > MAX_BYTES) {
                send(res, 413, { error: 'Request too large' });
                return;
            }
            chunks.push(c);
        }
        let m;
        try {
            m = JSON.parse(Buffer.concat(chunks));
        }
        catch {
            return send(res, 400, err(null, -32700, 'Parse error'));
        }
        const v = modernVersion(m?.params);
        if (v !== undefined) {
            if (req.headers['mcp-protocol-version'] !== v || req.headers['mcp-method'] !== m.method || (['tools/call','prompts/get'].includes(m.method) && req.headers['mcp-name'] !== m.params.name) || (m.method === 'resources/read' && req.headers['mcp-name'] !== m.params.uri))
                return send(res, 400, err(m.id ?? null, -32020, 'Header mismatch'));
        }
        else if (req.headers['mcp-protocol-version'] === MODERN)
            return send(res, 400, err(m?.id ?? null, -32020, 'Missing modern metadata'));
        const answer = await principal.handle(m);
        if (answer === null)
            return send(res, 202, null);
        return send(res, v !== undefined && answer.error?.code === -32601 ? 404 : v !== undefined && answer.error?.code === -32022 ? 400 : 200, answer);
    }
    catch {
        return send(res, 500, err(null, -32603, 'Internal error'));
    }
    finally {
        inFlight--;
    } });
    s.requestTimeout = 30000;
    s.headersTimeout = 10000;
    return s;
}
async function main() { const argv = process.argv.slice(2); const opt = (key, fallback) => { const i = argv.indexOf(key); return i < 0 ? fallback : argv[i + 1]; }; if (argv.includes('--help')) {
    console.log('Usage: node src/mesh.mjs --config FILE [--http --host 127.0.0.1 --port 8765]\nDefault transport: stdio. Set MESH_TOKEN for HTTP authentication.');
    return;
} const config = JSON.parse(await readFile(opt('--config', 'mesh.json'), 'utf8')); const gateway = await buildGateway(config, Mesh); const mesh = gateway.mesh; let server; const stop = () => { mesh.close(); server?.close(); }; process.once('SIGINT', () => { stop(); process.exit(0); }); process.once('SIGTERM', () => { stop(); process.exit(0); }); if (argv.includes('--http')) {
    const host = opt('--host', '127.0.0.1'), port = Number(opt('--port', '8765'));
    server = httpServer(mesh, { host, token: process.env.MESH_TOKEN, allowedHosts: (process.env.MESH_ALLOWED_HOSTS ?? '').split(',').filter(Boolean), allowedOrigins: (process.env.MESH_ALLOWED_ORIGINS ?? '').split(',').filter(Boolean), ...gateway.httpOptions });
    server.listen(port, host, () => console.error(`MCP Mesh Lite listening on ${host}:${port}`));
}
else {
    if (gateway.httpOptions.authorize) { mesh.close(); throw new Error('Tenant configuration requires --http'); }
    const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
    let inflight = 0;
    rl.on('line', async (line) => { if (Buffer.byteLength(line) > MAX_BYTES) {
        process.stdout.write(JSON.stringify(err(null, -32600, 'Request too large')) + '\n');
        return;
    } if (inflight >= 64) {
        process.stdout.write(JSON.stringify(err(null, -32000, 'Too many requests')) + '\n');
        return;
    } inflight++; try {
        let m;
        try {
            m = JSON.parse(line);
        }
        catch {
            process.stdout.write(JSON.stringify(err(null, -32700, 'Parse error')) + '\n');
            return;
        }
        const r = await mesh.handle(m);
        if (r)
            process.stdout.write(JSON.stringify(r) + '\n');
    }
    finally {
        inflight--;
    } });
    rl.on('close', stop);
} }
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
    main().catch(e => { console.error('Startup failed:', e.message); process.exitCode = 1; });
