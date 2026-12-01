import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {readJson,writeJson} from './files.mjs';

const HOURS=[11,13,15,17,19,21],DAY=86400000,SHIFT=25200000;
export function redId(value){
  if(typeof value==='number'&&(!Number.isSafeInteger(value)||value<1))throw Error('INVALID_RED_ID');
  if(!['string','number'].includes(typeof value)||!/^[1-9]\d{0,39}$/.test(String(value)))throw Error('INVALID_RED_ID');
  return String(value);
}
export function nextSlot(now=Date.now()){
  const day=Math.floor((now+SHIFT)/DAY)*DAY-SHIFT;
  return HOURS.map(h=>day+h*3600000).find(t=>t>now)??day+DAY+HOURS[0]*3600000;
}
export function checkSlot(at){if(!Number.isSafeInteger(at)||!HOURS.includes(((at+SHIFT)%DAY)/3600000))throw Error('INVALID_SLOT');}
export const display=at=>new Date(at).toLocaleString('vi-VN',{timeZone:'Asia/Bangkok',hour12:false});
export function predictedIds(anchor,seen){
  let value=BigInt(redId(anchor));const ids=[];
  for(let scanned=0;scanned<20003&&ids.length<3;scanned++){
    const id=redId(String(++value));if(!seen.has(id))ids.push(id);
  }
  if(ids.length!==3)throw Error('INVALID_RED_ID');return ids;
}
export function packetTime(value){
  if(typeof value==='string'&&/^\d{10}(?:\d{3})?$/.test(value))value=Number(value);
  if(typeof value==='number'&&Number.isFinite(value))return value<100000000000?Math.trunc(value*1000):Math.trunc(value);
  if(typeof value==='string'&&value.length<80&&/(Z|[+-]\d\d:\d\d)$/.test(value)){
    const at=Date.parse(value);if(Number.isFinite(at))return at;
  }
  return null;
}
export function eligible(data,userGroup){
  if(!data||typeof data!=='object'||Array.isArray(data))return false;
  if(['limit_deposit','limit_turnover'].some(k=>data[k]!=null&&Number(data[k])!==0))return false;
  if(Array.isArray(data.user_group)&&data.user_group.length&&(!userGroup||!data.user_group.map(String).includes(String(userGroup))))return false;
  try{redId(data.red_id);return true;}catch{return false;}
}
export function historyEvidence(body,{startAt,userGroup}){
  if(body?.code!==1||!Array.isArray(body.data?.list))return {state:'invalid-history',evidence:[]};
  const found=new Map();
  // Only timestamped chat messages belong to a particular scheduled round.
  // A bare red_notify ID or HTTP 200 does not establish that association.
  for(const row of body.data.list.slice(0,500)){
    if(row?.type!=='chat_red'||!eligible(row.data,userGroup))continue;
    const at=packetTime(row.time);if(at===null||at<startAt||at>=startAt+60000)continue;
    const id=redId(row.data.red_id);found.set(id,{redId:id,source:'history',serverAt:at,
      chatMessageId:['string','number'].includes(typeof row.data.chat_id)?String(row.data.chat_id).slice(0,100):null});
  }
  const evidence=[...found.values()];return {state:evidence.length===1?'confirmed':evidence.length?'ambiguous':'not-found',evidence};
}
export async function openIdLedger(base,origin){
  const file=join(base,'private','ids-'+createHash('sha256').update(origin).digest('hex').slice(0,16)+'.json');
  let state;try{state=await readJson(file,8*1024*1024);}catch(error){if(error.code!=='ENOENT')throw Error('INVALID_ATTEMPT_LEDGER');
    state={version:1,origin,confirmed:[],rounds:[]};}
  if(state.version!==1||state.origin!==origin||!Array.isArray(state.confirmed)||!Array.isArray(state.rounds)||
    state.confirmed.length>20000||state.rounds.length>10000)throw Error('INVALID_ATTEMPT_LEDGER');
  try{
    for(const item of state.confirmed){checkSlot(item.startAt);redId(item.redId);if(!['live-chat-websocket','history'].includes(item.source))throw Error();}
    for(const item of state.rounds){checkSlot(item.startAt);if(!Array.isArray(item.ids)||item.ids.length>3)throw Error();item.ids.forEach(redId);}
  }catch{throw Error('INVALID_ATTEMPT_LEDGER');}
  let queue=Promise.resolve();
  const save=fn=>{const task=queue.then(async()=>{const next=structuredClone(state),result=fn(next);await writeJson(file,next);state=next;return result;});queue=task.catch(()=>{});return task;};
  return {file,
    seen:()=>new Set(state.confirmed.map(v=>v.redId)),
    anchorFor(startAt){
      const previous=state.confirmed.filter(v=>v.startAt<startAt).sort((a,b)=>b.startAt-a.startAt)[0];
      if(!previous||nextSlot(previous.startAt)!==startAt)return null;
      const ids=[...new Set(state.confirmed.filter(v=>v.startAt===previous.startAt).map(v=>v.redId))];
      return ids.length===1?{redId:ids[0],startAt:previous.startAt}:null;
    },
    confirmed:()=>structuredClone(state.confirmed),
    async confirm(startAt,evidence){
      checkSlot(startAt);const id=redId(evidence.redId);
      if(!['live-chat-websocket','history'].includes(evidence.source))throw Error('INVALID_ID_EVIDENCE');
      if(evidence.source==='history'&&(!Number.isSafeInteger(evidence.serverAt)||evidence.serverAt<startAt||evidence.serverAt>=startAt+60000))throw Error('INVALID_ID_EVIDENCE');
      return save(next=>{if(!next.confirmed.some(v=>v.startAt===startAt&&v.redId===id)){
        if(next.confirmed.length>=20000)throw Error('ID_LEDGER_FULL');
        next.confirmed.push({startAt,redId:id,source:evidence.source,at:Date.now()});
      }});
    },
    async reserve(startAt,ids){
      checkSlot(startAt);if(!Array.isArray(ids)||!ids.length||ids.length>3||new Set(ids).size!==ids.length)throw Error('INVALID_RED_ID');ids.forEach(redId);
      return save(next=>{if(next.rounds.some(v=>v.startAt===startAt))return false;
        if(next.rounds.length>=10000)throw Error('ID_LEDGER_FULL');
        next.rounds.push({startAt,ids:[...ids],at:Date.now()});return true;});
    }
  };
}
