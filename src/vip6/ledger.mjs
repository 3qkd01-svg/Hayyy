import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {readJson,writeJson} from './files.mjs';
export function validId(value){return typeof value==='string'&&/^[1-9]\d{0,39}$/.test(value);}
export async function openLedger(base,origin){
  const path=join(base,'private','ids-'+createHash('sha256').update(origin).digest('hex').slice(0,16)+'.json');
  let state;
  try{state=await readJson(path,8*1024*1024);}catch(error){if(error.code!=='ENOENT')throw Error('INVALID_ATTEMPT_LEDGER');state={version:1,origin,attempts:[]};}
  if(state.version!==1||state.origin!==origin||!Array.isArray(state.attempts)||state.attempts.length>50000||
    state.attempts.some(row=>!validId(row?.redId)))throw Error('INVALID_ATTEMPT_LEDGER');
  const known=new Set(state.attempts.map(row=>row.redId));let pending=Promise.resolve();
  return {known,reserve(id){
    const task=pending.then(async()=>{
      if(!validId(id)||known.has(id))return false;
      if(state.attempts.length>=50000)throw Error('ATTEMPT_LEDGER_FULL');
      const next={...state,attempts:[...state.attempts,{redId:id,at:new Date().toISOString()}]};
      await writeJson(path,next);state=next;known.add(id);return true;
    });pending=task.catch(()=>{});return task;
  }};
}
