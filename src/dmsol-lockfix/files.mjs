import {readFile,writeFile,mkdir,rename,unlink} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
export async function readJson(path,max=2*1024*1024){const data=await readFile(path);if(data.length>max)throw Error('FILE_TOO_LARGE');return JSON.parse(data.toString('utf8').replace(/^\uFEFF/,''));}
export async function writeJson(path,value){await mkdir(dirname(path),{recursive:true,mode:0o700});
  const tmp=path+'.'+randomUUID()+'.tmp';try{await writeFile(tmp,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});await rename(tmp,path);}finally{await unlink(tmp).catch(()=>{});}}
export {acquireInstanceLock as acquireLock} from './instance-lock.mjs';
