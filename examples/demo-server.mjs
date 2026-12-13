import { createInterface } from 'node:readline';
import { createServer } from 'node:http';
const modern = '2026-07-28', prefix = 'io.modelcontextprotocol/';
const replica = process.argv[2] ?? 'local';
let calls = 0;
const tools = [{ name: 'echo', description: 'Echo a message with the serving replica ID.', inputSchema: { type: 'object', properties: { message: { type: 'string' }, delayMs: { type: 'integer', minimum: 0, maximum: 1000 } }, required: ['message'] }, annotations: { readOnlyHint: true } }, { name: 'counter', description: 'Increment a counter; this is a write operation.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: false } }, { name: 'fail', description: 'Return an intentional tool error.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } }];
async function handle(m) { if (!Object.hasOwn(m, 'id'))
    return null; const modernRequest = m.params?._meta?.[prefix + 'protocolVersion'] === modern; let result; switch (m.method) {
    case 'initialize':
        result = { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'demo', version: '1.0.0' } };
        break;
    case 'server/discover':
        result = { supportedVersions: [modern], capabilities: { tools: {} }, _meta: { [prefix + 'serverInfo']: { name: 'demo', version: '1.0.0' } } };
        break;
    case 'tools/list':
        result = { tools };
        break;
    case 'tools/call': {
        const a = m.params.arguments ?? {}, n = m.params.name;
        if (n === 'echo') {
            await new Promise(r => setTimeout(r, Math.min(1000, Math.max(0, Number(a.delayMs) || 0))));
            result = { content: [{ type: 'text', text: JSON.stringify({ message: a.message, replica }) }] };
        }
        else if (n === 'counter') {
            result = { content: [{ type: 'text', text: JSON.stringify({ count: ++calls, replica }) }] };
        }
        else if (n === 'fail') {
            result = { isError: true, content: [{ type: 'text', text: 'Intentional demo failure' }] };
        }
        else {
            return { jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'Unknown tool' } };
        }
        break;
    }
    default: return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Not found' } };
} return { jsonrpc: '2.0', id: m.id, result: { ...result, ...(modernRequest ? { resultType: 'complete' } : {}) } }; }
if (process.argv.includes('--http')) {
    const i = process.argv.indexOf('--http');
    const s = createServer(async (req, res) => { if (req.method === 'DELETE') {
        res.writeHead(204);
        return res.end();
    } if (req.method !== 'POST') {
        res.writeHead(405);
        return res.end();
    } let body = ''; for await (const x of req)
        body += x; const m = JSON.parse(body), r = await handle(m); if (r === null) {
        res.writeHead(202);
        return res.end();
    } if (process.argv.includes('--sse')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        return res.end('data: ' + JSON.stringify(r) + '\n\n');
    } res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r)); });
    s.listen(Number(process.argv[i + 1]), '127.0.0.1', () => console.error('DEMO_READY ' + s.address().port));
}
else {
    const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
    rl.on('line', async (line) => { const r = await handle(JSON.parse(line)); if (r)
        console.log(JSON.stringify(r)); });
}
