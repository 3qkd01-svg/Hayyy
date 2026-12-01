import {setTimeout as delay} from 'node:timers/promises';
import {redId} from './core.mjs';
import {readBusinessResult,parseRetryAfter} from './legacy/request-health.mjs';

export function validatePrepared(value,{origin,id,kind='claim',now=Date.now()}){
  if(value?.state!=='prepared'||value.kind!==kind)throw Error('API_NOT_READY');
  if(!Number.isSafeInteger(value.preparedAt)||now-value.preparedAt>20000||now<value.preparedAt-1000)throw Error('API_PREPARATION_EXPIRED');
  const url=new URL(value.url),path=kind==='claim'?/\/chat\/grabred\/?$/i:/\/chat\/getChatLog\/?$/i;
  if(url.origin!==origin||url.username||url.password||!path.test(url.pathname)||value.method!==(kind==='claim'?'POST':'GET'))throw Error('API_SCOPE_CHANGED');
  if(!value.headers||Object.entries(value.headers).some(([k,v])=>typeof v!=='string'||/[\r\n]/.test(k+v)))throw Error('API_HEADERS_INVALID');
  if(kind==='claim'&&(redId(value.redId)!==id||typeof value.body!=='string'||Buffer.byteLength(value.body)>1048576||redId(JSON.parse(value.body).red_id)!==id))throw Error('API_ID_MISMATCH');
  if(kind==='history'&&value.body!==null)throw Error('API_HISTORY_BODY');return value;
}
export async function transmit(api,prepared,{origin,id,kind='claim',onStatus=()=>{}}){
  validatePrepared(prepared,{origin,id,kind});const start=performance.now(),sentAt=Date.now();let response;
  const record={redId:id??null,sentAt:new Date(sentAt).toISOString(),httpStatus:null,applicationCode:null,
    applicationMessage:null,responseMs:null,failure:null};
  const pathname=new URL(prepared.url).pathname;
  record.requestPath=/^\/(?:server\/)?chat\/(grabred|getChatLog)\/?$/i.test(pathname)?pathname:'other-api-path';
  try{
    response=await api.fetch(prepared.url,{method:prepared.method,headers:prepared.headers,
      ...(prepared.body===null?{}:{data:Buffer.from(prepared.body)}),maxRetries:0,maxRedirects:0,failOnStatusCode:false,timeout:60000});
    record.httpStatus=response.status();record.responseMs=Math.round(performance.now()-start);
    record.retryAfterUntil=parseRetryAfter(response.headers()['retry-after'])??null;onStatus(record);
    if(response.status()>=300&&response.status()<400){
      record.failure='REDIRECT_BLOCKED';
      try{const target=new URL(response.headers().location,prepared.url);
        record.redirect={sameOrigin:target.origin===origin,destinationKind:/captcha|challenge|verify/i.test(target.pathname)?'verification':
          /login|signin|auth/i.test(target.pathname)?'login':/^\/mobile(?:\/|$)/i.test(target.pathname)?'frontend':'other'};
      }catch{record.redirect={sameOrigin:null,destinationKind:'unavailable'};}
      return {record,body:null};
    }
    if(Number(response.headers()['content-length']??0)>524288){record.bodyState='too-large';return {record,body:null};}
    const bytes=await response.body();Object.assign(record,readBusinessResult(bytes));
    let body=null;if(kind==='history'&&bytes.length<=524288){try{body=JSON.parse(bytes.toString('utf8'));}catch{}}
    return {record,body};
  }catch(error){
    record.responseMs=Math.round(performance.now()-start);
    record.failure=/Timeout/i.test(error?.name??'')||/timed out/i.test(error?.message??'')?'TIMEOUT':'NETWORK_ERROR';
    return {record,body:null};
  }finally{await response?.dispose().catch(()=>{});}
}
export async function runPaced({ids,startAt,endAt=startAt+11000,send,intervalMs=100,cancelled=()=>false,
  now=Date.now,sleep=ms=>delay(ms),onResult=()=>{}}){
  if(!Array.isArray(ids)||!ids.length||ids.length>3||new Set(ids).size!==ids.length)throw Error('INVALID_RED_ID');ids.forEach(redId);
  if(intervalMs!==100||endAt<=startAt||endAt-startAt>11000)throw Error('INVALID_SEND_WINDOW');
  const report={intervalMs,maximumRequests:ids.length*Math.ceil((endAt-startAt)/intervalMs),
    scheduledStartAt:startAt,sendDeadline:endAt,stopReason:null,stoppedSendingAt:null,requests:[],skippedTicks:0};
  const tasks=[];let reason=null,index=0;
  const stop=value=>{reason??=value;};
  const inspect=r=>{
    if(r.httpStatus===429||r.applicationCode===1049||r.noticeCategory==='rate-limit')stop('rate-limited');
    else if([401,403].includes(r.httpStatus))stop('login-or-verification-required');
    else if(r.applicationCode===1)stop('confirmed-success');
    else if(r.applicationCode===1054||r.httpStatus>=500||r.retryAfterUntil>now())stop('server-backoff');
    else if(r.failure==='REDIRECT_BLOCKED')stop('redirect-blocked');
  };
  while(!reason&&!cancelled()&&now()<endAt&&index<Math.ceil((endAt-startAt)/intervalMs)){
    const target=startAt+index*intervalMs;if(now()<target){await sleep(Math.min(100,target-now()));continue;}
    const due=Math.floor((now()-startAt)/intervalMs);
    if(due>index){report.skippedTicks+=due-index;index=due;if(startAt+index*intervalMs>=endAt)break;}
    for(const id of ids){
      if(reason||cancelled()||now()>=endAt)break;
      const number=report.requests.length+1,sent=now(),item={number,redId:id,sentAt:new Date(sent).toISOString(),sendOffsetMs:sent-startAt,state:'pending'};
      report.requests.push(item);
      tasks.push((async()=>{
        try{const {record}=await send(id,inspect);Object.assign(item,record);item.state=record.failure?'unknown':'returned';inspect(item);onResult(item);}
        catch{item.state='unknown';item.failure='LOCAL_SEND_ERROR';stop('local-send-error');}
      })());
    }
    index++;
  }
  report.stopReason=reason??(cancelled()?'user-stopped':'send-window-ended');report.stoppedSendingAt=new Date(now()).toISOString();
  await Promise.allSettled(tasks);
  report.outcome=report.requests.some(r=>r.applicationCode===1)?'confirmed-success':
    report.requests.some(r=>r.httpStatus===429||r.applicationCode===1049||r.noticeCategory==='rate-limit')?'rate-limited':
    report.requests.some(r=>r.failure==='REDIRECT_BLOCKED')?'redirect-blocked':
    !report.requests.length?'not-attempted':report.requests.some(r=>r.state==='unknown')?'unknown-no-response':'not-confirmed';
  return report;
}
