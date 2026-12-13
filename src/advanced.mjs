import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, lstatSync, chmodSync } from 'node:fs';
import { resolve, join } from 'node:path';

const PREFIX='io.modelcontextprotocol/';
const plain=x=>x!==null && typeof x==='object' && !Array.isArray(x);
const digest=x=>createHash('sha256').update(x).digest();
const equal=(a,b)=>timingSafeEqual(digest(a),digest(b));
const fail=(message,code=-32602)=>Object.assign(new Error(message),{code});
const output=x=>({content:[{type:'text',text:JSON.stringify(x)}]});
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const str={type:'string'};
const jobTools=[
 {name:'mesh_job_submit',description:'Queue a durable batch of explicitly allowed read-only calls.',inputSchema:schema({calls:{type:'array',minItems:1,maxItems:64,items:schema({name:str,arguments:{type:'object'}},['name','arguments'])}},['calls'])},
 ...['get','cancel','delete'].map(action=>({name:'mesh_job_'+action,description:action+' an owned durable job.',inputSchema:schema({id:str},['id'])})),
 {name:'mesh_job_list',description:'List your recent durable jobs.',inputSchema:schema({})}
];
const jobNames=new Set(jobTools.map(t=>t.name));
const MAX=2*1024*1024;
function validHttps(value){const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.hash)throw Error('OAuth URLs must use HTTPS');return u;}
function privateDir(path){
 mkdirSync(path,{recursive:true,mode:0o700});
 const stat=lstatSync(path);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Invalid state directory');
 if(process.platform!=='win32')chmodSync(path,0o700);
}
class Jobs {
 constructor(file,mesh){
  this.mesh=mesh;this.closed=false;this.running=false;this.db=new DatabaseSync(file);
  if(process.platform!=='win32'&&file!==':memory:')chmodSync(file,0o600);
  this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
   CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, state TEXT NOT NULL, input TEXT NOT NULL, result TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL);
   UPDATE jobs SET state='interrupted',result=NULL,updated=unixepoch()*1000 WHERE state='running';`);
  this.kick();
 }
 async submit(calls){
  if(!Array.isArray(calls)||!calls.length||calls.length>this.mesh.c.maxBatch)throw fail('Invalid batch');
  await this.mesh.refresh();
  if(calls.some(c=>!plain(c)||!plain(c.arguments)||!this.mesh.catalog.get(c.name)?.safe))throw fail('Only explicitly allowed read tools may be queued');
  const input=JSON.stringify(calls);
  if(Buffer.byteLength(input)>65536)throw fail('Job input exceeds limit');
  if(this.db.prepare('SELECT count(*) n FROM jobs').get().n>=1000)throw fail('Job storage full; delete terminal jobs');
  if(this.db.prepare("SELECT count(*) n FROM jobs WHERE state IN ('queued','running')").get().n>=64)throw fail('Job queue full');
  const id=randomUUID(), now=Date.now();
  this.db.prepare("INSERT INTO jobs VALUES(?, 'queued', ?, NULL, ?, ?)").run(id,input,now,now);
  this.kick();return {id,state:'queued'};
 }
 get(id){if(typeof id!=='string')throw fail('Invalid id');const r=this.db.prepare('SELECT id,state,result,created,updated FROM jobs WHERE id=?').get(id);if(!r)throw fail('Job not found');return {...r,result:r.result?JSON.parse(r.result):null};}
 list(){return {jobs:this.db.prepare('SELECT id,state,created,updated FROM jobs ORDER BY created DESC LIMIT 100').all()};}
 cancel(id){this.get(id);this.db.prepare("UPDATE jobs SET state='cancelled',updated=? WHERE id=? AND state='queued'").run(Date.now(),id);return this.get(id);}
 delete(id){this.get(id);const n=this.db.prepare("DELETE FROM jobs WHERE id=? AND state NOT IN ('queued','running')").run(id).changes;if(!n)throw fail('Only terminal jobs can be deleted');return {id,deleted:true};}
 kick(){if(this.closed||this.running)return;this.running=true;setImmediate(()=>this.drain());}
 async drain(){
  try{while(!this.closed){
   const r=this.db.prepare("SELECT id,input FROM jobs WHERE state='queued' ORDER BY created LIMIT 1").get();if(!r)break;
   if(!this.db.prepare("UPDATE jobs SET state='running',updated=? WHERE id=? AND state='queued'").run(Date.now(),r.id).changes)continue;
   let state='completed',result;
   try{result=await this.mesh.call('mesh_batch',{calls:JSON.parse(r.input)});if(Buffer.byteLength(JSON.stringify(result))>MAX)throw Error('too large');}
   catch{state='failed';result={error:'Job execution failed or policy changed'};}
   if(!this.closed)this.db.prepare('UPDATE jobs SET state=?,result=?,updated=? WHERE id=?').run(state,JSON.stringify(result),Date.now(),r.id);
  }}finally{this.running=false;if(this.closed)this.db.close();}
 }
 close(){this.closed=true;if(!this.running)this.db.close();}
}
const encodeUri=(g,uri)=>'mesh://'+g+'/'+Buffer.from(uri).toString('base64url');
class Principal {
 constructor(mesh,file){this.mesh=mesh;this.jobs=file?new Jobs(file,mesh):null;this.resources=new Map();this.prompts=new Map();}
 async collect(method,key){
  const list=[], map=new Map();
  const outcomes=await Promise.allSettled(this.mesh.groups.map(async g=>{
   const b=g.backends[0],items=[];let cursor;const seen=new Set();
   for(let i=0;i<20;i++){
    const r=await b.request(method,cursor?{cursor}:{});
    if(!Array.isArray(r[key]))throw Error('Invalid catalog');
    items.push(...r[key]);if(items.length>1000)throw Error('Catalog limit');
    if(!r.nextCursor)return {g,b,items};
    if(typeof r.nextCursor!=='string'||seen.has(r.nextCursor))throw Error('Invalid cursor');
    cursor=r.nextCursor;seen.add(cursor);
   }
   throw Error('Page limit');
  }));
  for(const o of outcomes)if(o.status==='fulfilled'){
   const {g,b,items}=o.value;
   for(const item of items){
    if(!plain(item))continue;
    if(key==='resources'&&typeof item.uri==='string'&&item.uri.length<=2048){
     const uri=encodeUri(g.name,item.uri);map.set(uri,{b,original:item.uri});list.push({...item,uri});
    }else if(key==='prompts'&&typeof item.name==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(item.name)){
     const name=g.name+'__'+item.name;if(name.length>128)continue;map.set(name,{b,original:item.name});list.push({...item,name});
    }
   }
  }
  if(key==='resources')this.resources=map;else this.prompts=map;
  if(Buffer.byteLength(JSON.stringify(list))>MAX)throw fail('Catalog output exceeds limit');
  return {[key]:list};
 }
 async handle(m){
  if(!plain(m)||m.jsonrpc!=='2.0'||typeof m.method!=='string'||!Object.hasOwn(m,'id'))return this.mesh.handle(m);
  const p=m.params??{}, modern=p?._meta?.[PREFIX+'protocolVersion']!==undefined;
  if(!plain(p)||modern&&p._meta[PREFIX+'protocolVersion']!=='2026-07-28')return this.mesh.handle(m);
  if(p.task!==undefined||m.method.startsWith('tasks/'))return {jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'Standard MCP Tasks are not supported; use mesh_job tools'}};
  const ok=result=>({jsonrpc:'2.0',id:m.id,result:modern?{...result,resultType:'complete'}:result});
  try{
   if(['initialize','server/discover','tools/list'].includes(m.method)){
    const r=await this.mesh.handle(m);
    if(r?.result){
     if(m.method==='tools/list'&&this.jobs)r.result.tools.push(...jobTools);
     if(m.method!=='tools/list'){r.result.capabilities.resources={};r.result.capabilities.prompts={};}
    }return r;
   }
   if(m.method==='resources/list')return ok(await this.collect('resources/list','resources'));
   if(m.method==='prompts/list')return ok(await this.collect('prompts/list','prompts'));
   if(m.method==='resources/read'){
    await this.collect('resources/list','resources');const e=this.resources.get(p.uri);if(!e)throw fail('Resource not found');
    const r=await e.b.request('resources/read',{uri:e.original});
    if(!Array.isArray(r.contents))throw fail('Invalid resource response');
    return ok({contents:r.contents.filter(x=>plain(x)&&x.uri===e.original).map(x=>({...x,uri:p.uri}))});
   }
   if(m.method==='prompts/get'){
    await this.collect('prompts/list','prompts');const e=this.prompts.get(p.name);if(!e)throw fail('Prompt not found');
    const r=await e.b.request('prompts/get',{name:e.original,arguments:p.arguments??{}});
    if(!Array.isArray(r.messages))throw fail('Invalid prompt response');return ok({messages:r.messages,...(typeof r.description==='string'?{description:r.description}:{})});
   }
   if(m.method==='tools/call'&&jobNames.has(p.name)&&this.jobs){
    const a=p.arguments??{};if(!plain(a))throw fail('Invalid arguments');
    const job=this.jobs;let r;
    switch(p.name){case 'mesh_job_submit':r=await job.submit(a.calls);break;case 'mesh_job_list':r=job.list();break;case 'mesh_job_get':r=job.get(a.id);break;case 'mesh_job_cancel':r=job.cancel(a.id);break;case 'mesh_job_delete':r=job.delete(a.id);break;}
    return ok(output(r));
   }
   return this.mesh.handle(m);
  }catch(e){return {jsonrpc:'2.0',id:m.id,error:{code:e.code??-32000,message:e.code===-32602?e.message:'Upstream or job operation failed'}};}
 }
 status(){return {...this.mesh.status(),durableJobs:!!this.jobs};}
 close(){this.jobs?.close();this.mesh.close();}
}
export async function buildGateway(config,Mesh,{fetcher=fetch}={}){
 const entries=config.tenants;
 config={...config,stateDir:process.env.MESH_STATE_DIR || config.stateDir};
 if(!entries){
  let file;if(config.stateDir){const dir=resolve(config.stateDir);privateDir(dir);file=join(dir,'jobs.sqlite');}
  return {mesh:new Principal(new Mesh(config),file),httpOptions:{}};
 }
 if(!Array.isArray(entries)||entries.length<1||entries.length>32||typeof config.stateDir!=='string'||!config.stateDir)throw Error('Tenants require stateDir and 1–32 entries');
 const dir=resolve(config.stateDir);privateDir(dir);
 const principals=new Map(),tokens=[],subjects=new Map(),used=new Set();
 const oauth=config.oauth;
 let metadata, introspection;
 if(oauth){
  const resource=validHttps(oauth.resource),issuer=validHttps(oauth.issuer);
  if(resource.pathname!=='/mcp'||resource.search)throw Error('OAuth resource must end /mcp');
  introspection=validHttps(oauth.introspectionUrl);
  if(typeof oauth.clientId!=='string'||typeof oauth.secretEnv!=='string'||!process.env[oauth.secretEnv])throw Error('Missing introspection credentials');
  metadata={resource:resource.href,authorization_servers:[issuer.href.replace(/\/$/,'')],scopes_supported:['mcp:access'],bearer_methods_supported:['header']};
 }
 for(const t of entries){
  if(!plain(t)||typeof t.id!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(t.id)||used.has(t.id.toLowerCase()))throw Error('Invalid tenant ID');
  used.add(t.id.toLowerCase());
  const tok=t.tokenEnv?process.env[t.tokenEnv]:null;
  if(t.tokenEnv&&(!tok||tok.length<24||tokens.some(x=>equal(x.token,tok))))throw Error('Missing, weak or duplicate tenant token');
  if(!tok&&!(oauth&&typeof t.subject==='string'&&t.subject))throw Error('Tenant requires authentication');
  if(t.subject&&subjects.has(t.subject))throw Error('Duplicate OAuth subject');
  const p=new Principal(new Mesh(t.mesh),join(dir,t.id+'.sqlite'));principals.set(t.id,p);
  if(tok)tokens.push({token:tok,p});
  if(t.subject)subjects.set(t.subject,p);
 }
 let pending=0;
 const authorize=async header=>{
  if(typeof header!=='string'||!/^Bearer [^\s]{1,8192}$/.test(header))return null;
  const token=header.slice(7);let found=null;
  for(const entry of tokens)if(equal(token,entry.token))found=entry.p;
  if(found)return found;
  if(!oauth||pending>=16)return null;
  pending++;
  try{
   const secret=process.env[oauth.secretEnv];
   const auth=Buffer.from(encodeURIComponent(oauth.clientId)+':'+encodeURIComponent(secret)).toString('base64');
   const r=await fetcher(introspection,{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{authorization:'Basic '+auth,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token,token_type_hint:'access_token'})});
   if(!r.ok){await r.body?.cancel();return null;}
   const data=await r.json(),aud=Array.isArray(data.aud)?data.aud:[data.aud];
   if(data.active!==true||data.iss!==oauth.issuer||!aud.includes(metadata.resource)||typeof data.exp!=='number'||data.exp<=Date.now()/1000||!String(data.scope??'').split(/\s+/).includes('mcp:access'))return null;
   return subjects.get(data.sub)??null;
  }catch{return null;}finally{pending--;}
 };
 return {mesh:{close(){for(const p of principals.values())p.close();}},httpOptions:{authorize,metadata}};
}
