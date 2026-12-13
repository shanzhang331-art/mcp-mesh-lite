#!/usr/bin/env node
// Operator-supplied, pre-pulled immutable image. No host mounts or network.
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const [image,...command]=process.argv.slice(2);
if(!/^sha256:[0-9a-f]{64}$/.test(image??'')){
 console.error('Use a locally installed immutable Docker image ID (sha256:...)');
 process.exit(2);
}
const name='mesh-sandbox-'+randomUUID();
const args=['run','--rm','--interactive','--pull=never','--name',name,'--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--pids-limit','64','--memory','256m','--memory-swap','256m','--cpus','1','--user','65532:65532','--tmpfs','/tmp:rw,noexec,nosuid,nodev,size=32m',image,...command];
const child=spawn('docker',args,{stdio:['inherit','inherit','inherit'],shell:false});
let cleaning=false;
function cleanup(code){
 if(cleaning)return;cleaning=true;
 const p=spawn('docker',['rm','-f',name],{stdio:'ignore'});
 const timer=setTimeout(()=>{p.kill();process.exit(code)},4000);
 p.on('error',()=>{clearTimeout(timer);process.exit(code)});
 p.on('exit',()=>{clearTimeout(timer);process.exit(code)});
}
child.on('error',()=>cleanup(1));child.on('exit',code=>cleanup(code??1));
process.once('SIGTERM',()=>cleanup(143));process.once('SIGINT',()=>cleanup(130));
