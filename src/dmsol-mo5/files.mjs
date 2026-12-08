import {readFile,writeFile,mkdir,rename,unlink,open} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
export async function readJson(path,max=2*1024*1024){const data=await readFile(path);if(data.length>max)throw Error('FILE_TOO_LARGE');return JSON.parse(data.toString('utf8').replace(/^\uFEFF/,''));}
export async function writeJson(path,value){await mkdir(dirname(path),{recursive:true,mode:0o700});
  const tmp=path+'.'+randomUUID()+'.tmp';try{await writeFile(tmp,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});await rename(tmp,path);}finally{await unlink(tmp).catch(()=>{});}}
export async function acquireLock(folder,name){
  await mkdir(folder,{recursive:true,mode:0o700});const path=join(folder,name+'.lock');let handle;
  try{handle=await open(path,'wx',0o600);}catch{throw Error('INSTANCE_ALREADY_RUNNING_OR_STALE_LOCK');}
  await handle.writeFile(JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}));
  return async()=>{await handle.close().catch(()=>{});await unlink(path).catch(()=>{});};
}
