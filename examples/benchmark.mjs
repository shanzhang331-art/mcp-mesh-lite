import { performance } from 'node:perf_hooks';
import { Mesh } from '../src/mesh.mjs';
const jobs=12, delayMs=180;
async function measure(replicas){
 const mesh=new Mesh({batchConcurrency:6,maxBatch:jobs,groups:[{name:'demo',batchAllow:['echo'],replicas:Array.from({length:replicas},(_,i)=>({transport:'stdio',command:process.execPath,args:['examples/demo-server.mjs','worker-'+i],concurrency:1}))}]});
 try{await mesh.list();const start=performance.now();const result=await mesh.call('mesh_batch',{calls:Array.from({length:jobs},(_,i)=>({name:'demo__echo',arguments:{message:String(i),delayMs}}))});const elapsed=performance.now()-start;const items=JSON.parse(result.content[0].text).results;if(items.some(x=>!x.ok))throw new Error('Benchmark item failed');return Math.round(elapsed);}finally{mesh.close();}
}
const serial=await measure(1),parallel=await measure(6);
console.log(JSON.stringify({workload:'synthetic echo; no external API',jobs,delayMs,oneWorkerMs:serial,sixWorkersMs:parallel,speedup:Number((serial/parallel).toFixed(2))},null,2));
