import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {redId,checkSlot,eligible,packetTime,predictedIds,historyEvidence} from './core.mjs';
import {installApiPreparation} from './prepare-api.mjs';
import {runPaced,transmit,validatePrepared} from './paced-api.mjs';
import {installMinimalChat,sanitizeMinimal} from './minimal-chat.mjs';
import {installBrowserPolicy} from './browser-policy.mjs';
import {createScheduledReload} from './legacy/scheduled-reload.mjs';
import {createChatRecovery} from './legacy/chat-recovery.mjs';
import {within} from './legacy/startup-link120.mjs';

export async function waitUntil(at,cancelled=()=>false){
  while(Date.now()<at){if(cancelled())throw Error('STOPPED');await delay(Math.max(1,Math.min(250,at-Date.now())));}
  if(cancelled())throw Error('STOPPED');
}
export async function createSession(context,page,origin){
  const session={context,page,origin,key:'__toigian3id_'+randomUUID().replaceAll('-',''),active:null,
    liveSockets:new Set(),lastFrame:0,skippedMedia:0,chatEnabled:true,chatOrigins:new Set(),roomGroupId:null,userGroup:null,redIdType:'string',backoffUntil:0};
  await page.addInitScript(installApiPreparation,{key:session.key,origin});
  await page.addInitScript(installMinimalChat,{enabled:true});
  await context.routeWebSocket('**/*',route=>{
    if(!session.chatEnabled&&session.chatOrigins.has(new URL(route.url()).origin))return route.close({code:1000,reason:'timed-api-mode'});
    route.connectToServer();
  });
  page.on('websocket',socket=>{
    socket.on('close',()=>session.liveSockets.delete(socket));
    socket.on('framereceived',({payload})=>{
      session.liveSockets.add(socket);session.lastFrame=Date.now();
      if(payload.length>524288)return;
      try{
        const packet=JSON.parse(typeof payload==='string'?payload:payload.toString('utf8'));
        if(packet?.type!=='chat_red'||!packet.data)return;
        const socketOrigin=new URL(socket.url()).origin;session.chatOrigins.add(socketOrigin);
        const at=Date.now();session.active?.envelope(packet,{source:'live-chat-websocket',receivedAt:at,socketOrigin});
      }catch{}
    });
  });
  session.healthy=()=>session.liveSockets.size>0&&Date.now()-session.lastFrame<15000;
  session.browserPolicy=await installBrowserPolicy(context,page,session);
  session.probe=async()=>{
    const status=await within(page.evaluate(key=>window[key]?.probe()??{supported:false},session.key).catch(()=>({supported:false})),1500,{supported:false});
    if(status.userGroup)session.userGroup=status.userGroup;if(status.roomGroupId)session.roomGroupId=status.roomGroupId;
    return status;
  };
  session.prepare=async(kind,id)=>{
    const prepared=await within(page.evaluate(({key,kind,redId,roomGroupId,redIdType})=>window[key]?.prepare({kind,redId,roomGroupId,redIdType})??{state:'unavailable'},
      {key:session.key,kind,redId:id,roomGroupId:session.roomGroupId,redIdType:session.redIdType}).catch(()=>null),5000,null);
    return validatePrepared(prepared,{origin,id,kind});
  };
  return session;
}
function applyBackoff(session,r){
  if(r.httpStatus===429||r.applicationCode===1049||r.noticeCategory==='rate-limit')session.backoffUntil=Math.max(session.backoffUntil,Date.now()+60000,r.retryAfterUntil??0);
  else if(r.retryAfterUntil>Date.now())session.backoffUntil=Math.max(session.backoffUntil,r.retryAfterUntil);
  else if(r.applicationCode===1054||r.httpStatus>=500)session.backoffUntil=Math.max(session.backoffUntil,Date.now()+5000);
}
export async function verifyRound(session,ledger,startAt,{cancelled=()=>false,at=startAt+11000,attemptDelays=[0,5000,15000],log=()=>{}}={}){
  const result={state:'not-found',attempts:[],confirmedIds:[],predictedIds:[]};
  for(const offset of attemptDelays){
    await waitUntil(Math.max(at+offset,session.backoffUntil),cancelled);
    if(!session.roomGroupId){result.state='room-unknown';break;}
    let reply;
    try{const prepared=await session.prepare('history');
      reply=await transmit(session.context.request,prepared,{origin:session.origin,kind:'history',onStatus:r=>applyBackoff(session,r)});
    }catch{result.attempts.push({at:new Date(Date.now()).toISOString(),state:'preparation-failed'});continue;}
    applyBackoff(session,reply.record);
    const evidence=historyEvidence(reply.body,{startAt,userGroup:session.userGroup});
    result.attempts.push({at:new Date(Date.now()).toISOString(),state:evidence.state,httpStatus:reply.record.httpStatus,
      applicationCode:reply.record.applicationCode,failure:reply.record.failure});
    for(const item of evidence.evidence)await ledger.confirm(startAt,item);
    if(evidence.evidence.length){result.confirmedIds=evidence.evidence.map(v=>v.redId);result.state=evidence.state;break;}
    if(reply.record.httpStatus===429||reply.record.applicationCode===1049||[401,403].includes(reply.record.httpStatus)){
      result.state='verification-blocked';break;
    }
  }
  if(result.attempts.length&&result.attempts.every(v=>v.state==='preparation-failed'))result.state='preparation-failed';
  log(result.state==='confirmed'?'ID THAT DA DOI CHIEU: '+result.confirmedIds[0]:'CHUA CHOT ID: '+result.state+'; phien sau se cho tin that.');
  return result;
}
export async function runRound(session,{startAt,ledger,bootstrap=false,cancelled=()=>false,leadMs=15000,
  reloadLeadMs=180000,verifyDelayMs=11000,verificationDelays=[0,5000,15000],bootstrapWaitMs=60000,
  pollMs=250,recoveryGraceMs=12000,log=console.log}={}){
  checkSlot(startAt);const {page,origin}=session,anchor=bootstrap?null:ledger.anchorFor(startAt),mode=anchor?'timed-api':'live-bootstrap';
  const report={version:1,build:'toigian3id',release:'1.0.1',startedAt:new Date(Date.now()).toISOString(),mode,
    window:{startAt,sendDeadline:startAt+(anchor?11000:bootstrapWaitMs),enterChatAt:anchor?null:startAt-leadMs},
    anchor,ids:anchor?predictedIds(anchor.redId,ledger.seen()):[],predictionVerifiedBeforeSend:false,
    navigation:[],observation:null,verification:null,api:null,outcome:'not-attempted',endReason:null,
    transport:{type:'direct-authenticated-http',maxRetries:0,maxRedirects:0},cpuBoost:session.cpuBoost?.reportFor(startAt)??{enabled:false}};
  const stopped=()=>cancelled()||page.isClosed(),mark=step=>{report.navigation.push({step,at:new Date(Date.now()).toISOString()});log(step);};
  const reload=createScheduledReload(session,{startAt,enterAt:anchor?startAt-2000:startAt-leadMs,reloadLeadMs,mark,cancelled:stopped,pollMs});
  report.preRunReload=reload.report;let recovery,verificationTask;
  const send=(prepared,id,onStatus)=>transmit(session.context.request,prepared,{origin,id,onStatus:r=>{applyBackoff(session,r);onStatus?.(r);}});
  try{
    session.chatEnabled=!anchor;
    // A real document navigation closes existing sockets. Timed rounds remain
    // at home and block the chat origin learned during the first real event.
    const home=new URL(page.url());home.hash='#/';
    if(anchor){
      await page.evaluate(()=>{location.hash='#/';}).catch(()=>{});
      await page.reload({waitUntil:'domcontentloaded',timeout:30000}).catch(()=>{});mark('home-no-chat');
    }
    else if(session.liveSockets.size===0&&session.chatOrigins.size){await page.reload({waitUntil:'domcontentloaded',timeout:30000}).catch(()=>{});}
    await reload.run();if(stopped())throw Error('STOPPED');
    if(anchor){
      log('API DU DOAN (CHUA XAC NHAN): '+report.ids.join(', '));
      await waitUntil(startAt-60000,stopped);
      const status=await session.probe();if(!status.supported||!status.loggedIn)throw Error('API_NOT_READY');mark('minute59-auth-checked');
      await waitUntil(startAt-1000,stopped);
      const prepared=new Map(await Promise.all(report.ids.map(async id=>[id,await session.prepare('claim',id)])));
      mark('requests-prepared');
      if(!await ledger.reserve(startAt,report.ids)){report.endReason='round-already-dispatched';return report;}
      if(session.backoffUntil>Date.now()){report.endReason='server-backoff';return report;}
      verificationTask=verifyRound(session,ledger,startAt,{cancelled:stopped,at:startAt+verifyDelayMs,attemptDelays:verificationDelays,log});
      // Attach a rejection handler immediately while pending claims are read.
      verificationTask=verificationTask.catch(()=>({state:'verification-interrupted',attempts:[],confirmedIds:[]}));
      report.api=await runPaced({ids:report.ids,startAt,endAt:startAt+11000,cancelled:stopped,
        send:(id,onStatus)=>send(prepared.get(id),id,onStatus),
        onResult:r=>{applyBackoff(session,r);log('API '+r.redId+': '+(r.failure??('HTTP '+r.httpStatus+', code '+r.applicationCode)));}});
      report.outcome=report.api.outcome;report.endReason=report.api.stopReason;
      report.verification=await verificationTask;report.verification.predictedIds=report.ids;
      report.verification.matchesPrediction=report.verification.confirmedIds?.length===1?report.ids.includes(report.verification.confirmedIds[0]):null;
    }else{
      log('PHIEN LAY MOC: cho hong bao that, khong doan ID.');
      await waitUntil(startAt-leadMs,stopped);await page.evaluate(()=>{location.hash='#/chatRoom';});mark('return-chat-requested');
      await session.probe();let chosen=null,signal;
      const observed=new Promise(resolve=>{signal=resolve;});
      session.active={allow:()=>false,envelope(packet,evidence){
        if(chosen||Date.now()<startAt||Date.now()>=startAt+bootstrapWaitMs||!eligible(packet.data,session.userGroup))return;
        const id=redId(packet.data.red_id),serverAt=packetTime(packet.time);
        if(ledger.seen().has(id)||(serverAt!==null&&(serverAt<startAt||serverAt>=startAt+bootstrapWaitMs)))return;
        session.redIdType=typeof packet.data.red_id;
        chosen={...evidence,redId:id,serverAt,chatMessageId:['string','number'].includes(typeof packet.data.chat_id)?String(packet.data.chat_id).slice(0,100):null};signal(chosen);
      }};
      recovery=createChatRecovery({healthy:session.healthy,initiallyReady:false,graceMs:recoveryGraceMs,cooldownMs:15000,maxAttempts:3,
        canObserve:()=>!stopped()&&!chosen,canRecover:()=>!stopped()&&!chosen,
        ready:async connected=>{const status=await session.probe();if(connected&&status.supported&&status.loggedIn){mark('chat-and-api-ready');return true;}return false;},
        recover:async()=>{mark('recovery-reload-requested');session.liveSockets.clear();session.lastFrame=0;
          await page.reload({waitUntil:'domcontentloaded',timeout:15000}).catch(()=>{});await page.evaluate(()=>{location.hash='#/chatRoom';});},log:mark});
      while(!chosen&&!stopped()&&Date.now()<startAt+bootstrapWaitMs){
        await Promise.race([observed,delay(pollMs)]);if(!chosen)await recovery.tick().catch(()=>{});
      }
      if(!chosen){report.endReason=stopped()?'user-stopped':'no-live-event';return report;}
      recovery.stop();report.observation=chosen;report.ids=[chosen.redId];report.predictionVerifiedBeforeSend=true;
      await session.probe();await ledger.confirm(startAt,chosen);
      if(!await ledger.reserve(startAt,report.ids)){report.endReason='round-already-dispatched';return report;}
      if(session.backoffUntil>Date.now()){report.endReason='server-backoff';return report;}
      const prepared=await session.prepare('claim',chosen.redId);
      // The first round establishes one real ID; no three-ID prediction exists yet.
      const {record}=await send(prepared,chosen.redId);applyBackoff(session,record);
      report.api={intervalMs:null,maximumRequests:1,requests:[{number:1,...record}],outcome:record.applicationCode===1?'confirmed-success':
        record.applicationCode===1049||record.httpStatus===429?'rate-limited':record.failure==='REDIRECT_BLOCKED'?'redirect-blocked':record.failure?'unknown-no-response':'not-confirmed'};
      report.outcome=report.api.outcome;report.endReason=record.failure==='REDIRECT_BLOCKED'?'redirect-blocked':'bootstrap-response-finished';
      report.verification={state:'confirmed-live',confirmedIds:[chosen.redId],source:chosen.source};
    }
  }catch(error){report.endReason=stopped()?'user-stopped':[
    'API_NOT_READY','API_PREPARATION_EXPIRED','API_SCOPE_CHANGED','API_ID_MISMATCH','API_HEADERS_INVALID','INVALID_ID_EVIDENCE'].includes(error?.message)?error.message:'round-interrupted';}
  finally{
    session.active=null;recovery?.stop();reload.stop();if(recovery)report.recovery=recovery.snapshot();
    if(verificationTask&&!report.verification)report.verification=await verificationTask;
    report.media={skipped:session.skippedMedia};report.finishedAt=new Date(Date.now()).toISOString();
    report.minimal=sanitizeMinimal(await within(page.evaluate(()=>window.__toigianMinimal?.snapshot()).catch(()=>null),1000,null));
  }
  return report;
}
