import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Mesh, httpServer } from '../src/mesh.mjs';

const unpack = r => JSON.parse(r.content[0].text);
test('two authenticated remote gateway workers: parallel reads and primary-only writes', async t => {
  const tokens = ['test-worker-a-token-1234567890', 'test-worker-b-token-1234567890'];
  const envKeys = ['MESH_TEST_WORKER_A', 'MESH_TEST_WORKER_B'];
  const replicas = [];
  for (const [i, id] of ['a', 'b'].entries()) {
    const worker = new Mesh({groups: [{name: 'demo', batchAllow: ['echo'], replicas: [{transport: 'stdio', command: process.execPath, args: ['examples/demo-server.mjs', id]}]}]});
    const server = httpServer(worker, {token: tokens[i]});
    t.after(() => { worker.close(); server.closeAllConnections(); server.close(); delete process.env[envKeys[i]]; });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(url + '/status')).status, 401);
    process.env[envKeys[i]] = tokens[i];
    replicas.push({transport: 'http', url: url + '/mcp', tokenEnv: envKeys[i], concurrency: 1});
  }
  const hub = new Mesh({groups: [{name: 'workers', batchAllow: ['demo__echo'], replicas}]});
  t.after(() => hub.close());
  assert.ok((await hub.list()).some(x => x.name === 'workers__demo__echo'));
  const calls = ['one', 'two'].map(message => ({name: 'workers__demo__echo', arguments: {message, delayMs: 100}}));
  const batch = unpack(await hub.call('mesh_batch', {calls})).results;
  assert.deepEqual(batch.map(x => x.ok), [true, true]);
  assert.deepEqual(batch.map(x => unpack(x.result).message), ['one', 'two']);
  assert.deepEqual(new Set(batch.map(x => unpack(x.result).replica)), new Set(['a', 'b']));
  await assert.rejects(hub.call('mesh_batch', {calls: [{name: 'workers__demo__counter', arguments: {}}]}), /explicitly allowed/);
  for (const count of [1, 2]) assert.deepEqual(unpack(await hub.call('workers__demo__counter', {})), {count, replica: 'a'});
});
