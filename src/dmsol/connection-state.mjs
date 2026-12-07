import {setTimeout as delay} from 'node:timers/promises';
import {parseRetryAfter} from './legacy/request-health.mjs';

export function createBootstrapTracker({now=Date.now,onBackoff=()=>{}}={}){
  const pending=new Map(),records=[];let sequence=0,lastDocument=-Infinity,lastToken=null,backoffUntil=0;
  const trim=()=>{if(records.length>128)records.splice(0,records.length-128);};
  function start(request,kind){
    if(!['document','token','history'].includes(kind)||pending.size>=100)return;
    const record={number:++sequence,kind,startedAt:now(),finishedAt:null,state:'pending',httpStatus:null,applicationCode:null,failure:null};
    records.push(record);trim();pending.set(request,record);if(kind==='token')lastToken=record;
  }
  function response(request,status,retryAfter){
    const row=pending.get(request);if(!row)return;
    row.httpStatus=status;
    const until=parseRetryAfter(retryAfter,now());
    if(status===429||until>now()){backoffUntil=Math.max(backoffUntil,until??now()+60000);onBackoff(backoffUntil);}
  }
  function finish(request,{failure=null,timing=null}={}){
    const row=pending.get(request);if(!row)return null;pending.delete(request);
    row.finishedAt=now();row.elapsedMs=Math.max(0,row.finishedAt-row.startedAt);row.state=failure?'failed':'finished';row.failure=failure;
    if(row.kind==='document')lastDocument=row.finishedAt;
    if(timing){
      const span=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&a>=0&&b>=a?Math.round((b-a)*100)/100:null;
      row.timing={dnsMs:span(timing.domainLookupStart,timing.domainLookupEnd),connectMs:span(timing.connectStart,timing.connectEnd),
        tlsMs:span(timing.secureConnectionStart,timing.connectEnd),ttfbMs:span(timing.requestStart,timing.responseStart)};
    }
    return row;
  }
  function recoveryBlocked(){
    const at=now();if(at<backoffUntil)return true;
    for(const row of pending.values()){
      // History can be slow while a separate token/socket path has failed.
      if(row.kind!=='history'&&at-row.startedAt<(row.kind==='document'?30000:20000))return true;
    }
    if(at-lastDocument<750)return true;
    if(lastToken&&lastToken.finishedAt!==null){
      const failed=lastToken.state==='failed'||lastToken.httpStatus>=400||lastToken.applicationCode!==null&&lastToken.applicationCode!==1;
      if(at-lastToken.finishedAt<(failed?250:1500))return true;
    }
    return false;
  }
  return {start,response,finish,recoveryBlocked,
    business(row,code){if(!row||!Number.isInteger(code)||Math.abs(code)>=10000)return;row.applicationCode=code;
      if(code===1049){backoffUntil=Math.max(backoffUntil,now()+60000);onBackoff(backoffUntil);}},
    snapshot(since=-Infinity){return {policy:{failedTokenQuietMs:250,successfulTokenHandshakeMs:1500,
      historyBlocksRecovery:false},backoffUntil,requests:records.filter(r=>r.startedAt>=since).map(r=>structuredClone(r))};}
  };
}

export function packetClock(value){
  if(typeof value==='string'&&/^\d{10}(?:\d{3})?$/.test(value))value=Number(value);
  if(typeof value==='number'&&Number.isFinite(value)&&value>0)return {serverAt:Math.trunc(value<1e11?value*1000:value),serverPrecisionMs:value<1e11?1000:1};
  if(typeof value==='string'&&value.length<80&&/(Z|[+-]\d\d:\d\d)$/.test(value)){
    const at=Date.parse(value);if(Number.isFinite(at))return {serverAt:at,serverPrecisionMs:null};
  }
  return {serverAt:null,serverPrecisionMs:null};
}

export function createTransportWarmup(session,{at,latestAt,cancelled=()=>false,pollMs=250}){
  const report={state:'waiting',advisoryOnly:true,at,latestAt,requestedAt:null,appPreconnect:false,chatDnsHints:0};let stopped=false;
  const cancel=()=>stopped||cancelled()||session.page.isClosed();
  return {report,stop(){stopped=true;},async run(){
    while(Date.now()<at){if(cancel())return;await delay(Math.max(1,Math.min(pollMs,at-Date.now())));}
    if(cancel())return;if(Date.now()>=latestAt){report.state='skipped-late';return;}
    report.requestedAt=Date.now();
    const dns=[...session.socketOrigins??[]].map(value=>{try{return new URL(value).host;}catch{return null;}}).filter(Boolean).slice(0,4);
    const result=await session.page.evaluate(({origin,dns})=>{
      if(location.origin!==origin||!document.head)return null;
      const add=(rel,href)=>{let found=[...document.head.querySelectorAll('link')].find(v=>v.rel===rel&&v.getAttribute('href')===href);
        if(!found){found=document.createElement('link');found.rel=rel;found.href=href;if(rel==='preconnect')found.crossOrigin='use-credentials';document.head.append(found);}};
      add('preconnect',origin);for(const host of dns)add('dns-prefetch','//'+host);
      return {appPreconnect:true,chatDnsHints:dns.length};
    },{origin:session.origin,dns}).catch(()=>null);
    if(result){Object.assign(report,result);report.state='requested';}else report.state='unavailable';
  }};
}
