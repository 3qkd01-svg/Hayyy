import {readFile,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {normalizeTargetUrl} from './startup-login.mjs';

const MAX_BYTES=8*1024*1024;
const directory=value=>value instanceof URL?fileURLToPath(value):resolve(value);
const paths=root=>({link:join(directory(root),'link-login','link.json'),session:join(directory(root),'cookie-tai-khoan','session.json')});
async function readJson(path){
  const info=await lstat(path);
  if(!info.isFile()||info.size>MAX_BYTES)throw Error('INVALID_SAVED_FILE');
  return JSON.parse(await readFile(path,'utf8'));
}
function validState(state){
  if(!state||!Array.isArray(state.cookies)||!Array.isArray(state.origins)||state.cookies.length>3000||state.origins.length>100)return false;
  for(const c of state.cookies){
    if(!c||typeof c.name!=='string'||typeof c.value!=='string'||typeof c.domain!=='string'||typeof c.path!=='string'||
      !c.path.startsWith('/')||!Number.isFinite(c.expires)||typeof c.httpOnly!=='boolean'||typeof c.secure!=='boolean'||
      !['Strict','Lax','None'].includes(c.sameSite))return false;
  }
  for(const o of state.origins){
    try{const url=new URL(o.origin);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.origin!==o.origin)return false;}catch{return false;}
    if(!Array.isArray(o.localStorage)||o.localStorage.length>10000||o.localStorage.some(v=>typeof v?.name!=='string'||typeof v?.value!=='string'))return false;
  }
  return true;
}

// Presence of a valid link file is the first-login marker. A stray cookie
// folder is deliberately ignored when that marker is absent or damaged.
export async function loadSavedLogin(root){
  const files=paths(root);let link;
  try{
    const record=await readJson(files.link);
    if(record.version!==1||typeof record.url!=='string'||!record.url.trim()||record.url.length>8192)throw Error();
    link=normalizeTargetUrl(record.url);
  }catch{return {url:null,storageState:null,status:'first-run'};}
  let session;
  try{session=await readJson(files.session);}catch(error){return {url:link,storageState:null,status:error.code==='ENOENT'?'session-missing':'session-invalid'};}
  if(session?.version!==1||session.targetOrigin!==new URL(link).origin||!validState(session.storageState))
    return {url:link,storageState:null,status:'session-invalid'};
  return {url:link,storageState:session.storageState,status:'available'};
}
export function savedStateFor(saved,target){
  return saved.url&&saved.storageState&&new URL(saved.url).origin===new URL(target).origin?saved.storageState:null;
}
