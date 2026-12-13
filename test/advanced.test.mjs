import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {Mesh,httpServer} from '../src/mesh.mjs';
import {buildGateway} from '../src/advanced.mjs';
const tokenA='test-tenant-a-1234567890123456789',tokenB='test-tenant-b-1234567890123456789';
const config=name=>({groups:[{name,batchAllow:['echo'],replicas:[{transport:'stdio',command:process.execPath,args:['examples/demo-server.mjs',name]}]}]});
const id=()=>Math.random().toString(36);
const rpc=(method,params={})=>({jsonrpc:'2.0',id:id(),method,params});
const call=(n,args={})=>rpc('tools/call',{name:n,arguments:args});
const data=r=>JSON.parse(r.result.content[0].text);
async function waitJob(p,job){for(let i=0;i<100;i++){const r=data(await p.handle(call('mesh_job_get',{id:job})));if(!['queued','running'].includes(r.state))return r;await new Promise(r=>setTimeout(r,20));}throw Error('job timeout');}
test('separate tenant catalogs, process state, queues and job IDs; unauthorized HTTP denied',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'mesh-tenant-'));process.env.MESH_TEST_A=tokenA;process.env.MESH_TEST_B=tokenB;
 const cfg={stateDir:dir,tenants:[{id:'a',tokenEnv:'MESH_TEST_A',mesh:config('a')},{id:'b',tokenEnv:'MESH_TEST_B',mesh:config('b')}]};
 const gateway=await buildGateway(cfg,Mesh),server=httpServer(gateway.mesh,gateway.httpOptions);
 t.after(()=>{server.closeAllConnections();server.close();gateway.mesh.close();delete process.env.MESH_TEST_A;delete process.env.MESH_TEST_B;rmSync(dir,{recursive:true,force:true});});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port;
 assert.equal((await fetch(url+'/status')).status,401);
 const a=await gateway.httpOptions.authorize('Bearer '+tokenA),b=await gateway.httpOptions.authorize('Bearer '+tokenB);
 const request=async(token,m)=>(await fetch(url+'/mcp',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(m)})).json();
 assert.ok((await request(tokenA,rpc('tools/list'))).result.tools.some(t=>t.name==='a__echo'));
 assert.ok(!(await request(tokenB,rpc('tools/list'))).result.tools.some(t=>t.name==='a__echo'));
 assert.ok((await request(tokenB,call('a__counter'))).error);
 const job=data(await request(tokenA,call('mesh_job_submit',{calls:[{name:'a__echo',arguments:{message:'hi'}}]})));
 assert.ok((await b.handle(call('mesh_job_get',{id:job.id}))).error);
 assert.equal((await waitJob(a,job.id)).state,'completed');
 assert.ok((await a.handle(call('mesh_job_submit',{calls:[{name:'a__counter',arguments:{}}]}))).error);
 assert.equal(data(await a.handle(call('a__counter'))).count,1);
 assert.equal(data(await b.handle(call('b__counter'))).count,1);
});
test('SQLite recovers queued jobs, marks uncertain running jobs interrupted without replay',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'mesh-jobs-'));let g=await buildGateway({...config('demo'),stateDir:dir},Mesh);
 g.mesh.close();await new Promise(r=>setTimeout(r,20));
 const db=new DatabaseSync(join(dir,'jobs.sqlite'));const now=Date.now();
 const args=JSON.stringify([{name:'demo__echo',arguments:{message:'persist'}}]);
 db.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?)').run('queued','queued',args,null,now,now);
 db.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?)').run('uncertain','running',args,null,now,now);db.close();
 g=await buildGateway({...config('demo'),stateDir:dir},Mesh);
 t.after(()=>{g.mesh.close();rmSync(dir,{recursive:true,force:true});});
 assert.equal(data(await g.mesh.handle(call('mesh_job_get',{id:'uncertain'}))).state,'interrupted');
 assert.equal((await waitJob(g.mesh,'queued')).state,'completed');
});
test('OAuth introspection validates issuer audience scope expiry subject and advertises metadata',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'mesh-auth-'));process.env.MESH_TEST_SECRET='test-only-secret';
 const oauth={resource:'https://mesh.example.com/mcp',issuer:'https://id.example.com',introspectionUrl:'https://id.example.com/introspect',clientId:'mesh',secretEnv:'MESH_TEST_SECRET'};
 let reply={active:true,iss:oauth.issuer,aud:[oauth.resource],exp:Date.now()/1000+1000,scope:'mcp:access',sub:'alice'};
 const gateway=await buildGateway({stateDir:dir,oauth,tenants:[{id:'alice',subject:'alice',mesh:config('alice')}]},Mesh,{fetcher:async(url,options)=>{assert.equal(url.href,oauth.introspectionUrl);assert.equal(options.redirect,'error');return new Response(JSON.stringify(reply));}});
 t.after(async()=>{gateway.mesh.close();await new Promise(r=>setTimeout(r,20));delete process.env.MESH_TEST_SECRET;rmSync(dir,{recursive:true,force:true});});
 assert.ok(await gateway.httpOptions.authorize('Bearer good'));
 for(const patch of [{aud:['wrong']},{iss:'wrong'},{scope:'wrong'},{exp:0},{active:false},{sub:'bob'}]){
  const old=reply;reply={...reply,...patch};assert.equal(await gateway.httpOptions.authorize('Bearer bad'),null);reply=old;
 }
 assert.equal(gateway.httpOptions.metadata.resource,oauth.resource);
});
test('resource and prompt routes are namespaced and unknown identifiers denied',async t=>{
 const mesh=new Mesh(config('demo'));
 const backend=mesh.groups[0].backends[0];
 backend.request=async(method,p)=>({ 'resources/list':{resources:[{uri:'file:///demo',name:'Demo'}]}, 'resources/read':{contents:[{uri:p.uri,text:'sample'}]},'prompts/list':{prompts:[{name:'welcome'}]},'prompts/get':{messages:[{role:'user',content:{type:'text',text:'hello'}}]} }[method]);
 const g=await buildGateway(config('demo'),class {constructor(){return mesh;}});
 t.after(()=>g.mesh.close());
 const resources=(await g.mesh.handle(rpc('resources/list'))).result.resources;
 assert.equal(resources.length,1);assert.match(resources[0].uri,/^mesh:\/\/demo\//);
 assert.equal((await g.mesh.handle(rpc('resources/read',{uri:resources[0].uri}))).result.contents[0].text,'sample');
 assert.ok((await g.mesh.handle(rpc('resources/read',{uri:'file:///etc/passwd'}))).error);
 assert.equal((await g.mesh.handle(rpc('prompts/list'))).result.prompts[0].name,'demo__welcome');
 assert.equal((await g.mesh.handle(rpc('prompts/get',{name:'demo__welcome'}))).result.messages[0].content.text,'hello');
});

for (const protocol of ['legacy','modern']) {
 test('optional catalogs do not cool down tools-only '+protocol+' backend',async t=>{
  const cfg=config('demo');cfg.groups[0].replicas[0].protocol=protocol;
  const g=await buildGateway(cfg,Mesh);t.after(()=>g.mesh.close());
  assert.equal(data(await g.mesh.handle(call('demo__echo',{message:'before'}))).message,'before');
  assert.deepEqual((await g.mesh.handle(rpc('resources/list'))).result.resources,[]);
  assert.deepEqual((await g.mesh.handle(rpc('prompts/list'))).result.prompts,[]);
  assert.equal(data(await g.mesh.handle(call('demo__echo',{message:'after'}))).message,'after');
  assert.equal(g.mesh.status().groups[0].replicas[0].coolingDown,false);
 });
}
test('advertised but unsupported optional catalog does not cool down backend',async t=>{
 const fixture=`const rl=require('node:readline').createInterface({input:process.stdin});rl.on('line',l=>{const m=JSON.parse(l);if(!Object.hasOwn(m,'id'))return;let result;if(m.method==='initialize')result={protocolVersion:m.params.protocolVersion,capabilities:{tools:{},resources:{}},serverInfo:{name:'broken-optional',version:'1'}};else if(m.method==='tools/list')result={tools:[{name:'echo',inputSchema:{type:'object'}}]};else if(m.method==='tools/call')result={content:[{type:'text',text:'ok'}]};const r=result?{jsonrpc:'2.0',id:m.id,result}:{jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'not found'}};console.log(JSON.stringify(r));});`;
 const cfg={groups:[{name:'demo',batchAllow:['echo'],replicas:[{transport:'stdio',command:process.execPath,args:['-e',fixture]}]}]};
 const g=await buildGateway(cfg,Mesh);t.after(()=>g.mesh.close());
 assert.deepEqual((await g.mesh.handle(rpc('resources/list'))).result.resources,[]);
 const r=await g.mesh.handle(call('demo__echo'));assert.equal(r.result.content[0].text,'ok');
 assert.equal(g.mesh.status().groups[0].replicas[0].coolingDown,false);
});
