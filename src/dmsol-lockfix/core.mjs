import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {readJson,writeJson} from './files.mjs';

export const HOURS=[11,13,15,17,19,21],DAY=86400000,SHIFT=25200000;
export function redId(value){
  if(typeof value==='number'&&(!Number.isSafeInteger(value)||value<1))throw Error('INVALID_RED_ID');
  if(!['string','number'].includes(typeof value)||!/^[1-9]\d{0,39}$/.test(String(value)))throw Error('INVALID_RED_ID');
  return String(value);
}
export function nextSlot(now=Date.now()){
  const day=Math.floor((now+SHIFT)/DAY)*DAY-SHIFT;
  return HOURS.map(h=>day+h*3600000).find(t=>t>now)??day+DAY+HOURS[0]*3600000;
}
export function checkSlot(at,{hourly=false}={}){
  if(!Number.isSafeInteger(at))throw Error('INVALID_SLOT');
  const day=Math.floor((at+SHIFT)/DAY)*DAY-SHIFT;
  const hour=(at-day)/3600000;
  if(hourly?!(Number.isInteger(hour)&&hour>=10&&hour<=22):!HOURS.includes(hour))throw Error('INVALID_SLOT');
}
export const display=at=>new Date(at).toLocaleString('vi-VN',{timeZone:'Asia/Bangkok',hour12:false});

export async function openLedger(base,origin,{hourly=false}={}){
  const file=join(base,'private','attempts-'+createHash('sha256').update(origin).digest('hex').slice(0,16)+'.json');
  let state;
  try{state=await readJson(file);}catch(error){if(error.code!=='ENOENT')throw Error('INVALID_ATTEMPT_LEDGER');
    state={version:1,origin,attempts:[]};}
  if(state.version!==1||state.origin!==origin||!Array.isArray(state.attempts)||state.attempts.length>20000)throw Error('INVALID_ATTEMPT_LEDGER');
  for(const item of state.attempts){try{checkSlot(item.startAt,{hourly:true});redId(item.redId);if(!Number.isSafeInteger(item.at))throw Error();}catch{throw Error('INVALID_ATTEMPT_LEDGER');}}
  const known=new Set(state.attempts.map(item=>item.redId));
  let busy=false;
  return {known,file,async reserve(startAt,id){
    checkSlot(startAt,{hourly});id=redId(id);
    if(busy||known.has(id)||state.attempts.some(item=>item.startAt===startAt))return false;
    busy=true;
    try{
      const next={...state,attempts:[...state.attempts,{startAt,redId:id,at:Date.now()}].slice(-20000)};
      await writeJson(file,next);state=next;known.add(id);return true;
    }finally{busy=false;}
  }};
}
