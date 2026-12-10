import {setTimeout as delay} from 'node:timers/promises';
import {createSession as createBaseSession} from './session.mjs';
import {checkSlot,redId} from '../core.mjs';
import {CHAT_LEAD_MS,RELOAD_LEAD_MS} from '../round-preparation.mjs';
import {createScheduledReload} from '../legacy/scheduled-reload.mjs';
import {within,waitForLogin} from '../legacy/startup-link120.mjs';
import {readBusinessResult,parseRetryAfter} from '../legacy/request-health.mjs';
import {createChatReloadCycle} from '../start2-reload.mjs';

// Start2 has its own two-request dispatcher; other launchers keep their engine.
export function createSession(context,page,origin,options={}){
  return createBaseSession(context,page,origin,{...options,uiOnly:false,minimal:true});
}

export async function runRound(session,{startAt,endAt=startAt+60000,leadMs=CHAT_LEAD_MS,
  reloadLeadMs=RELOAD_LEAD_MS,pollMs=100,reloadIntervalMs=45000,knownIds=new Set(),reserve=async()=>true,
  cancelled=()=>false,log=console.log}={}){
  checkSlot(startAt,{hourly:session.hourlySchedule===true});
  const {context,page,origin,burstKey}=session,records=new Map();
  const transportBefore={...session.browserPolicy.stats},socketsBefore={...session.socketStats};
  const enterAt=startAt-leadMs;
  let selected=null,dispatching=false,finished=false,finalized=false,stopReason=null,preparationDone=false,reloadCycle;
  const report={version:1,build:'dmsol',release:'1.7.2',startedAt:new Date().toISOString(),
    window:{startAt,endAt,enterChatAt:enterAt},
    control:{mode:'live-chat-api',engine:'START2-API2-RELOAD45',plannedAttempts:2,maximumEnvelopes:1,uiOpenClicks:0},
    observation:null,idValidation:{source:'live-chat-websocket',sourceVerified:false,observedId:null,
      checkedBeforeSend:true,matchingRequests:0,blockedMismatches:0,allSentIdsMatch:null},
    api:{ids:[],perId:2,maximum:2,state:'waiting-event',forwardedCount:0,forwardingStartedAt:null,eventToFirstForwardMs:null},
    requests:[],navigation:[],admittedCount:0,blockedClaims:0,
    ignoredEvents:{noLiveFrame:0,invalidId:0,knownId:0,ineligible:0},
    rateLimit:{detected:false,until:null},outcome:'not-attempted'};
  const quit=()=>cancelled()||page.isClosed();
  const stopped=()=>finished||quit()||session.navigation.failed();
  const mark=step=>{report.navigation.push({step,at:new Date().toISOString()});log(step);};
  function limit(until=Date.now()+60000){
    session.claimBackoffUntil=Math.max(session.claimBackoffUntil??0,until);
    report.rateLimit={detected:true,until:session.claimBackoffUntil};
  }
  async function dispatch(data){
    const id=selected;report.api.ids=[id];
    if(Date.now()<(session.claimBackoffUntil??0)){report.api.state='cooldown';stopReason='rate-limit-cooldown';return;}
    report.api.state='reserving';const begin=performance.now();let reserved;
    try{reserved=await reserve(startAt,id);}catch{report.api.state='reservation-write-failed';stopReason='reservation-write-failed';return;}
    report.api.reservationMs=Math.round(performance.now()-begin);
    if(!reserved){report.api.state='already-reserved';stopReason='round-or-id-already-dispatched';return;}
    if(stopped()||Date.now()>=endAt){report.api.state='expired-before-dispatch';return;}
    knownIds.add(id);dispatching=true;report.api.state='dispatching';report.api.startedAt=new Date().toISOString();
    log('START2 API ID '+id+': gui dong thoi toi da 2 API/cung ID, mot dot trong phien.');
    const result=await within(page.evaluate(({key,plan})=>window[key]?.dispatch(plan)??
      {state:'unavailable',reason:'guard-not-installed'},
      {key:burstKey,plan:{epoch:origin+':'+startAt,ids:[id],startAt,latestAt:endAt,redIdType:typeof data.red_id}}),
      Math.max(1,endAt-Date.now()),{state:'pending-at-window-end'});
    if(finalized)return;
    report.api.result=result;report.idValidation.blockedMismatches+=Number(result?.mismatched)||0;
    report.api.state=result?.state==='finished'?'finished':result?.state??'unavailable';
    if(result?.state==='unavailable')log('API chua san sang: '+(['guard-not-installed','login-required','native-module-changed'].includes(result.reason)?result.reason:'unavailable'));
  }
  const active={receiveChatEvents:true,connection(){},frame(){},socketError(){},
    navigationRestoreAllowed:()=>!session.quietMode&&!selected&&!records.size,
    health(event){if(event.category==='rate-limit')limit();},
    forwarded(event){
      if(finalized||event.redId!==selected)return;
      report.api.forwardedCount++;
      if(!report.api.forwardingStartedAt){report.api.forwardingStartedAt=new Date(event.at).toISOString();
        report.api.eventToFirstForwardMs=event.at-report.observation.observedAt;}
    },
    allow(request){
      let id;try{const body=request.postData();if(typeof body!=='string'||Buffer.byteLength(body)>1048576)throw Error();id=redId(JSON.parse(body).red_id);}
      catch{report.blockedClaims++;return false;}
      if(id!==selected){report.blockedClaims++;report.idValidation.blockedMismatches++;return false;}
      const okay=dispatching&&!stopped()&&(!session.captcha||session.captcha.safe())&&
        Date.now()>=startAt&&Date.now()<endAt&&Date.now()>=(session.claimBackoffUntil??0)&&
        request.method()==='POST'&&new URL(request.url()).origin===origin&&new URL(page.url()).origin===origin&&
        request.frame()===page.mainFrame()&&report.admittedCount<2;
      if(!okay){report.blockedClaims++;return false;}report.admittedCount++;return true;
    },
    event(data){
      if(stopped()||selected||!session.quietMode||Date.now()<startAt||Date.now()>=endAt)return;
      if(new URL(page.url()).origin!==origin)return;
      const evidence=session.takeEvidence(data);if(!evidence){report.ignoredEvents.noLiveFrame++;return;}
      if(!data||['limit_deposit','limit_turnover'].some(k=>data[k]!=null&&Number(data[k])!==0)){report.ignoredEvents.ineligible++;return;}
      let id;try{id=redId(data.red_id);}catch{report.ignoredEvents.invalidId++;return;}
      if(knownIds.has(id)){report.ignoredEvents.knownId++;return;}
      selected=id;active.receiveChatEvents=false;
      reloadCycle?.stop('chat-red-signal');mark('chat-red-signal');
      report.observation={...evidence,redId:id,observedAt:evidence.receivedAt,
        packetTimeToNodeMs:evidence.serverAt===null?null:evidence.receivedAt-evidence.serverAt,
        chatMessageId:['string','number'].includes(typeof data.chat_id)?String(data.chat_id).slice(0,100):null};
      report.idValidation.observedId=id;report.idValidation.sourceVerified=true;
      void dispatch(data).catch(()=>{if(!finalized){report.api.state='dispatch-error';stopReason='dispatch-error';}});
    }
  };
  session.active=active;
  const isClaim=request=>{
    try{return request.method()==='POST'&&new URL(request.url()).origin===origin&&/\/chat\/grabred\/?$/i.test(new URL(request.url()).pathname);}
    catch{return false;}
  };
  const onRequest=request=>{
    if(finalized||!dispatching||!isClaim(request)||records.size>=2)return;
    let id;try{id=redId(JSON.parse(request.postData()??'{}').red_id);}catch{return;}if(id!==selected)return;
    let settle;const completed=new Promise(resolve=>{settle=resolve;});
    const row={number:records.size+1,redId:id,sentAt:new Date().toISOString(),eventToRequestMs:Date.now()-report.observation.observedAt,
      state:'pending',httpStatus:null,applicationCode:null,responseMs:null,finishedMs:null,bodyState:'pending'};
    records.set(request,{row,mono:performance.now(),completed,settle});report.requests.push(row);report.idValidation.matchingRequests++;
  };
  const onResponse=response=>{
    if(finalized)return;const record=records.get(response.request());if(!record)return;
    record.row.httpStatus=response.status();record.row.responseMs=Math.round(performance.now()-record.mono);
    if(response.status()===429)limit(parseRetryAfter(response.headers()['retry-after'])??Date.now()+60000);
  };
  const onFinished=request=>{
    if(finalized)return;const record=records.get(request);if(!record)return;
    record.row.state='finished';record.row.finishedMs=Math.round(performance.now()-record.mono);
    record.bodyTask=(async()=>{
      let result;
      try{const response=await request.response();result=Number(response.headers()['content-length']??0)>524288?
        {bodyState:'too-large'}:readBusinessResult(await response.body());}
      catch{result={bodyState:'unavailable'};}
      if(!finalized){Object.assign(record.row,result);if(result.applicationCode===1049||result.noticeCategory==='rate-limit')limit();}
    })().finally(record.settle);
  };
  const onFailed=request=>{
    if(finalized)return;const record=records.get(request);if(!record)return;
    Object.assign(record.row,{state:'failed',bodyState:'no-response',finishedMs:Math.round(performance.now()-record.mono),
      failure:request.failure()?.errorText?.match(/ERR_[A-Z_]+/)?.[0]??'NETWORK_ERROR'});record.settle();
  };
  const listeners=[['request',onRequest],['response',onResponse],['requestfinished',onFinished],['requestfailed',onFailed]];
  for(const [name,fn]of listeners)context.on(name,fn);
  session.loginCutoffAt=enterAt;
  const reload=createScheduledReload(session,{startAt,enterAt,reloadLeadMs,pollMs:Math.max(100,pollMs),mark,
    cancelled:()=>quit()||session.quietMode});report.preRunReload=reload.report;
  report.quiet={enterAt,endAt,enteredAt:null,resumedAt:null,enteredChat:false,
    periodicDiagnostics:false,automaticRecovery:false,cpuHelper:false,essentialChatEvents:true};
  const waitUntil=async at=>{while(!quit()&&Date.now()<at)await delay(Math.max(1,Math.min(500,at-Date.now())));};
  const preparation=(async()=>{
    await reload.run();if(quit()||session.quietMode||Date.now()>=enterAt)return;
    await session.captcha?.ensure({deadlineAt:enterAt-100,cancelled:()=>quit()||session.quietMode});
    if(quit()||session.quietMode||Date.now()>=enterAt)return;
    await waitForLogin(page,{timeoutMs:Math.max(1,Math.min(120000,enterAt-Date.now())),cancelled:()=>quit()||session.quietMode,pollMs:250});
    if(!session.quietMode)await session.navigation.home({latestAt:enterAt});
  })().catch(()=>{if(!quit()&&!session.quietMode)mark('preparation-not-ready');}).finally(()=>{preparationDone=true;});
  try{
    await waitUntil(enterAt);
    if(!quit()){
      session.quietMode=true;session.captcha?.suspend?.();reload.stop();
      report.quiet.enteredAt=Date.now();mark('quiet-start');
      const allowed=!session.captcha||session.captcha.safe();
      const routed=await within(page.evaluate(({allowed,enterAt,endAt})=>{
        if(Date.now()<enterAt||Date.now()>=endAt)return false;window.__dmsolQuietMode=true;
        if(allowed&&!location.pathname.startsWith('/__verify/'))location.hash='#/chatRoom';
        return allowed&&/^#\/chatRoom(?:$|\?)/.test(location.hash);
      },{allowed,enterAt,endAt}).catch(()=>false),1000,false);
      if(routed&&!quit()&&Date.now()<endAt){
        report.quiet.enteredChat=true;mark('return-chat-entered');
        report.api.probe=await within(page.evaluate(key=>window[key]?.probe()??{supported:false},burstKey).catch(()=>({supported:false})),1000,{supported:false});
      }else mark('quiet-chat-not-ready');
      if(routed&&!quit()&&!selected&&Date.now()<endAt){
        reloadCycle=createChatReloadCycle(session,{key:null,endAt,intervalMs:reloadIntervalMs,
          anchorAt:report.quiet.enteredAt,cancelled:()=>stopped()||selected!==null,
          onChatReady:async()=>{report.api.probe=await within(page.evaluate(key=>window[key]?.probe()??
            {supported:false},burstKey).catch(()=>({supported:false})),1000,{supported:false});},mark});
        report.reloadCycle=reloadCycle.report;
        await reloadCycle.run();
      }
      await waitUntil(endAt);
    }
    finished=true;
    await within(Promise.all([...records.values()].filter(record=>record.row.state!=='pending').map(record=>record.completed)),250,null);
    report.outcome=report.requests.some(row=>row.applicationCode===1)?'confirmed-success':
      report.idValidation.blockedMismatches?'blocked-request-id-mismatch':report.rateLimit.detected?'rate-limited':
      !report.requests.length?'not-attempted':report.requests.some(row=>row.applicationCode===null)?'unknown-no-response':'not-confirmed';
    report.endReason=quit()?'user-stopped-or-page-closed':stopReason??(!selected?'no-live-event':
      report.requests.some(row=>row.state==='pending')?'response-pending-at-window-end':'window-ended');
    report.successfulIds=[...new Set(report.requests.filter(row=>row.applicationCode===1).map(row=>row.redId))];
    report.idValidation.allSentIdsMatch=report.requests.length?report.requests.every(row=>row.redId===selected)&&!report.idValidation.blockedMismatches:null;
    report.api.sendSpreadMs=report.requests.length?Math.max(...report.requests.map(row=>Date.parse(row.sentAt)))-Math.min(...report.requests.map(row=>Date.parse(row.sentAt))):null;
    report.finishedAt=new Date().toISOString();report.media={skipped:session.skippedMedia};
    report.siteNavigation=session.navigation.snapshot();report.captcha=session.captcha?.snapshot(startAt-reloadLeadMs-1000)??null;
    report.connection={periodicDiagnostics:false,recoveryDuringQuiet:false,
      sockets:Object.fromEntries(Object.keys(session.socketStats).map(name=>[name,session.socketStats[name]-socketsBefore[name]]))};
    report.transport={...session.browserPolicy.stats};
    for(const name of ['forwarded','failed','blockedRedirects'])report.transport[name]-=transportBefore[name];
    if(report.outcome!=='confirmed-success'&&report.transport.blockedRedirects){report.outcome='redirect-blocked';report.endReason='api-redirect-blocked';}
  }finally{
    finished=true;finalized=true;dispatching=false;reload.stop();reloadCycle?.stop('window-ended');session.quietMode=false;session.loginCutoffAt=null;
    await within(page.evaluate(()=>{window.__dmsolQuietMode=false;}).catch(()=>{}),500,null);
    if(session.active===active)session.active=null;
    if(!quit())session.captcha?.resume?.();report.quiet.resumedAt=Date.now();
    for(const [name,fn]of listeners)context.off(name,fn);
    if(!preparationDone)await within(preparation,1000,null);
  }
  return JSON.parse(JSON.stringify(report));
}
