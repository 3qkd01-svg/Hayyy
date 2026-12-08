import {mkdir,open,readFile,lstat,rename,readdir,unlink,rmdir} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

const modes=new Set(['scheduler','scheduled-browser','manual-browser']);
export function ownerAlive(pid){
  if(!Number.isSafeInteger(pid)||pid<=0||pid>2147483647)return null;
  try{process.kill(pid,0);return true;}catch(error){return error.code==='ESRCH'?false:true;}
}
async function record(path){
  try{
    const stat=await lstat(path);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>4096)throw Error();
    return JSON.parse(await readFile(path,'utf8'));
  }catch(error){if(error.code==='ENOENT')return null;throw Error('INSTANCE_LOCK_INVALID');}
}
function info(owner){return {ownerPid:owner.pid,ownerMode:modes.has(owner.mode)?owner.mode:'legacy',startedAt:
  typeof owner.startedAt==='string'&&Number.isFinite(Date.parse(owner.startedAt))?owner.startedAt:null};}
function busy(owner){return Object.assign(Error('INSTANCE_ALREADY_RUNNING'),{lock:info(owner)});}

// Rename a prepared NONEMPTY directory to claim the short recovery guard.
// Unique owner filenames let stale contenders remove only the dead owner's
// file. rmdir never removes a nonempty guard installed by a different owner.
async function guard(path){
  const temp=path+'.candidate-'+randomUUID(),name='owner-'+randomUUID()+'.json';
  await mkdir(temp,{mode:0o700});
  try{await (await open(join(temp,name),'wx',0o600)).close();
    const handle=await open(join(temp,name),'w');
    try{await handle.writeFile(JSON.stringify({pid:process.pid}));}finally{await handle.close();}
    const until=performance.now()+5000;
    while(true){
      if(performance.now()>=until)throw Error('INSTANCE_LOCK_RECOVERY_BUSY');
      try{await rename(temp,path);return async()=>{await unlink(join(path,name)).catch(()=>{});await rmdir(path).catch(()=>{});};}
      catch(error){
        let names;try{names=await readdir(path);}catch(readError){
          if(readError.code==='ENOENT'&&['EEXIST','ENOTEMPTY','ENOENT'].includes(error.code))continue;throw error;
        }
        if(names.length===0){await rmdir(path).catch(()=>{});continue;}
        if(names.length===1&&/^owner-[a-f0-9-]+\.json$/.test(names[0])){
          const owner=await record(join(path,names[0]));
          if(owner&&ownerAlive(owner.pid)===false){await unlink(join(path,names[0])).catch(()=>{});await rmdir(path).catch(()=>{});continue;}
        }
        if(performance.now()>=until)throw Error('INSTANCE_LOCK_RECOVERY_BUSY');
        await delay(20);
      }
    }
  }finally{await unlink(join(temp,name)).catch(()=>{});await rmdir(temp).catch(()=>{});}
}

export async function acquireInstanceLock(folder,name,{mode='scheduled-browser'}={}){
  await mkdir(folder,{recursive:true,mode:0o700});
  const path=join(folder,name+'.lock'),guardPath=path+'.guard';
  const unlockGuard=await guard(guardPath);let recovered=false,owner;
  try{
    const previous=await record(path);
    if(previous){
      const alive=ownerAlive(previous.pid);
      if(alive===null)throw Error('INSTANCE_LOCK_INVALID');
      if(alive)throw busy(previous);
      await unlink(path);recovered=true;
    }
    owner={version:2,pid:process.pid,token:randomUUID(),mode:modes.has(mode)?mode:'scheduled-browser',startedAt:new Date().toISOString()};
    const handle=await open(path,'wx',0o600);
    try{await handle.writeFile(JSON.stringify(owner));}
    catch(error){await unlink(path).catch(()=>{});throw error;}
    finally{await handle.close();}
  }finally{await unlockGuard();}
  let released=false;
  const release=async()=>{
    if(released)return;released=true;
    if(!await record(path))return;
    let done;try{done=await guard(guardPath);}catch(error){if(error.code==='ENOENT')return;throw error;}
    try{const current=await record(path);if(current?.token===owner.token)await unlink(path);}finally{await done();}
  };
  release.info={...info(owner),recovered};return release;
}

export async function waitForBrowserLock(folder,{deadlineAt,cancelled=()=>false,onBusy=()=>{},pollMs=250}={}){
  let announced=false;
  while(true){
    if(cancelled())throw Error('STOPPED');
    if(Date.now()>=deadlineAt)throw Error('STARTUP_DEADLINE');
    try{return await acquireInstanceLock(folder,'dmsol',{mode:'scheduled-browser'});}
    catch(error){if(error.message!=='INSTANCE_ALREADY_RUNNING')throw error;
      if(!announced){announced=true;onBusy(error.lock);}
      await delay(Math.max(1,Math.min(pollMs,deadlineAt-Date.now())));
    }
  }
}
