// Usage: MESH_URL=https://mcp.example.com MESH_TOKEN=... node deploy/vps/smoke.mjs
import assert from 'node:assert/strict';
const base = new URL(process.env.MESH_URL || 'http://127.0.0.1:8765');
assert.ok(base.protocol === 'https:' || (base.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(base.hostname)), 'Use HTTPS for remote endpoints');
assert.ok(!base.username && !base.password && base.pathname === '/' && !base.search && !base.hash, 'MESH_URL must be an origin');
const token = process.env.MESH_TOKEN;
assert.ok(token && token.length >= 24, 'Set MESH_TOKEN');
const auth = {authorization: 'Bearer ' + token};
const fetchSafe = (path, options = {}) => fetch(new URL(path, base), {...options, redirect: 'error', signal: AbortSignal.timeout(30000)});
const unauth = await fetchSafe('/status');
assert.equal(unauth.status, 401, 'Anonymous status must be denied');
await unauth.body?.cancel();
const status = await fetchSafe('/status', {headers: auth});
assert.equal(status.status, 200);
assert.ok(Array.isArray((await status.json()).groups));
let id = 0;
async function rpc(method, params) {
  const r = await fetchSafe('/mcp', {method: 'POST', headers: {...auth,'content-type':'application/json','accept':'application/json, text/event-stream','mcp-protocol-version':'2025-11-25'}, body: JSON.stringify({jsonrpc:'2.0',id:++id,method,params})});
  assert.equal(r.status, 200);
  const m = await r.json();
  assert.ok(!m.error, 'MCP request failed: ' + method);
  return m.result;
}
await rpc('initialize', {protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'vps-smoke',version:'1'}});
const {tools} = await rpc('tools/list', {});
assert.ok(tools.some(t => t.name === 'mesh_batch'));
if (process.env.MESH_DEMO_TOOL) {
  const result = await rpc('tools/call', {name:process.env.MESH_DEMO_TOOL,arguments:{message:'vps-smoke'}});
  assert.ok(!result.isError);
  assert.equal(JSON.parse(result.content[0].text).message, 'vps-smoke');
}
console.log(JSON.stringify({status:'ok',tools:tools.length,anonymousStatusDenied:true}));
