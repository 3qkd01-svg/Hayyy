import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {redId,checkSlot} from './core.mjs';
import {installNativeBurst} from './native-burst.mjs';
import {prepareConnectionRound,CHAT_LEAD_MS,RELOAD_LEAD_MS} from './round-preparation.mjs';
import {createScheduledReload} from './legacy/scheduled-reload.mjs';
import {createPeakWindow} from './legacy/browser-peak.mjs';
import {createChatRecovery} from './legacy/chat-recovery.mjs';
import {within} from './legacy/startup-link120.mjs';
import {installRequestHealth,readBusinessResult,parseRetryAfter} from './legacy/request-health.mjs';
import {installChatLight,sanitizeChatLightSnapshot} from './legacy/chat-light.mjs';
import {installBrowserPolicy} from './browser-policy.mjs';
import {createBootstrapTracker,createTransportWarmup,packetClock} from './connection-state.mjs';
import {installConnectionPerformance,createLoopMeasurement} from './connection-diagnostics.mjs';
import {createSiteNavigation} from './site-navigation.mjs';
import {createIdleRouteCycle} from './idle-route-cycle.mjs';
import {createResourceMeasurement} from './resource-diagnostics.mjs';

export async function createSession(context,page,origin,{targetUrl,guardOptions={},chatLightOptions={}}={}){
  let envelope=null;
  const session={context,page,origin,liveSockets:new Set(),lastFrame:0,skippedMedia:0,active:null,
    healthEvents:[],claimBackoffUntil:0,chatLightEnabled:true,socketOrigins:new Set(),socketStats:{opens:0,closes:0,errors:0,frames:0}};
  await context.exposeBinding('__pa1HealthNotify',(_source,event)=>{
    if(!event||!['notice','xhr-terminal'].includes(event.kind))return;
    const safe={kind:event.kind,category:['rate-limit','network-no-response','claim-failed'].includes(event.category)?event.category:null};
    session.healthEvents.push(safe);if(session.healthEvents.length>128)session.healthEvents.shift();
    if(safe.category==='rate-limit')session.claimBackoffUntil=Math.max(session.claimBackoffUntil,Date.now()+60000);
    session.active?.health?.(safe);
  });
  await page.addInitScript(installRequestHealth);await page.addInitScript(installChatLight,{enabled:true,...chatLightOptions});
  await page.addInitScript(installConnectionPerformance);
  page.on('websocket',socket=>{
    session.socketStats.opens++;try{session.socketOrigins.add(new URL(socket.url()).origin);}catch{}
    session.active?.connection();socket.on('close',()=>{session.socketStats.closes++;session.liveSockets.delete(socket);});
    socket.on('socketerror',()=>{session.socketStats.errors++;session.liveSockets.delete(socket);session.active?.socketError();});
    socket.on('framereceived',({payload})=>{
      session.socketStats.frames++;
      session.liveSockets.add(socket);session.lastFrame=Date.now();session.active?.frame();envelope=null;if(payload.length>524288)return;
      try{const event=JSON.parse(typeof payload==='string'?payload:payload.toString('utf8'));
        if(event?.type!=='chat_red'||!event.data||typeof event.data!=='object'||Array.isArray(event.data))return;
        const socketOrigin=new URL(socket.url()).origin;if(!/^wss?:\/\//.test(socketOrigin))return;
        envelope={serialized:JSON.stringify(event.data),receivedAt:Date.now(),socketOrigin,...packetClock(event.time)};session.active?.event(event.data);
      }catch{}
    });
  });
  session.navigation=createSiteNavigation(context,page,origin,{targetUrl,...guardOptions,
    canRestore:()=>!session.active||session.active.navigationRestoreAllowed?.()!==false,
    onLeave:()=>{session.liveSockets.clear();session.lastFrame=0;}});
  session.healthy=()=>session.navigation.onTarget()&&new URL(page.url()).hash.startsWith('#/chatRoom')&&
    (!session.captcha||session.captcha.safe())&&session.liveSockets.size>0&&Date.now()-session.lastFrame<60000;
  const bootstrap=createBootstrapTracker({onBackoff:until=>{session.claimBackoffUntil=Math.max(session.claimBackoffUntil,until);}});
  session.connectionTracker=bootstrap;
  page.on('request',request=>{try{
    const url=new URL(request.url()),document=request.resourceType()==='document'&&request.frame()===page.mainFrame();
    if(url.origin!==origin)return;
    const kind=document?'document':/\/chat\/getToken\/?$/i.test(url.pathname)?'token':/\/chat\/getChatLog\/?$/i.test(url.pathname)?'history':null;
    if(kind)bootstrap.start(request,kind);
  }catch{}});
  page.on('response',response=>{try{bootstrap.response(response.request(),response.status(),response.headers()['retry-after']);}catch{}});
  const settled=(request,failed)=>{
    let failure=null,timing=null;try{failure=failed?(request.failure()?.errorText?.match(/ERR_[A-Z_]+/)?.[0]??'NETWORK_ERROR'):null;timing=request.timing();}catch{}
    const row=bootstrap.finish(request,{failure,timing});
    if(!failed&&row?.kind==='token')void(async()=>{try{
      const response=await request.response();if(!response||Number(response.headers()['content-length']??0)>65536)return;
      const bytes=await response.body();if(bytes.length>65536)return;
      bootstrap.business(row,JSON.parse(bytes.toString('utf8'))?.code);
    }catch{}})();
  };
  page.on('requestfinished',r=>settled(r,false));page.on('requestfailed',r=>settled(r,true));
  session.bootstrapBusy=()=>bootstrap.recoveryBlocked()||!!session.captcha?.busy();
  session.browserPolicy=await installBrowserPolicy(context,page,session);
  session.burstKey='__mo5_'+randomUUID().replaceAll('-','');
  await context.exposeBinding(session.burstKey+'_wake',()=>{});
  session.takeEvidence=data=>{
    const value=envelope;envelope=null;
    if(!new URL(page.url()).hash.startsWith('#/chatRoom')||session.captcha&&!session.captcha.safe())return null;
    if(!value||value.serialized!==JSON.stringify(data)||Date.now()-value.receivedAt>1000)return null;
    return {receivedAt:value.receivedAt,socketOrigin:value.socketOrigin,source:'live-chat-websocket',serverAt:value.serverAt,
      serverPrecisionMs:value.serverPrecisionMs,packetTimeMeaning:'chat-message-time-unverified'};
  };
  await context.addInitScript(installNativeBurst,{key:session.burstKey,origin,wakeKey:session.burstKey+'_wake'});
  return session;
}

export async function runRound(session,{startAt,endAt=startAt+60000,leadMs=CHAT_LEAD_MS,pollMs=250,
  knownIds=new Set(),reserve=async()=>true,cancelled=()=>false,initialWarmup=false,
  reloadLeadMs=RELOAD_LEAD_MS,recoveryGraceMs=3000,recoveryCooldownMs=15000,idleCycleOptions={},fastPreparation=true,log=console.log}={}){
  checkSlot(startAt);
  const {page,context,origin,burstKey}=session,records=new Map();
  const transportBefore={...session.browserPolicy.stats};
  const socketsBefore={...session.socketStats},loop=createLoopMeasurement(startAt-leadMs-5000);
  let selected=false,finished=false,dispatching=false,admitted=0,recovery,peak,timer,setup,burstTask;
  let resolve;const completion=new Promise(r=>{resolve=r;});
  let releaseAuthorization;const authorizationReady=new Promise(r=>{releaseAuthorization=r;});
  const earlyRequests=new Map();
  const report={version:1,build:'mo5trong1',release:'1.5.0-ketnoi-captcha',startedAt:new Date().toISOString(),
    window:{startAt,endAt,enterChatAt:startAt-leadMs},observation:null,
    idValidation:{source:'live-chat-websocket',sourceVerified:false,observedId:null,checkedBeforeSend:true,matchingRequests:0,blockedMismatches:0,allSentIdsMatch:null},
    api:{ids:[],perId:5,maximum:5,state:'waiting-event',forwardedCount:0,forwardingStartedAt:null,eventToFirstForwardMs:null},requests:[],navigation:[],
    rateLimit:{detected:false,until:null},ignoredEvents:{noLiveFrame:0,invalidId:0,knownId:0,ineligible:0},
    fastPreparation:{enabled:fastPreparation,armed:false},transportTimingScope:'Node HTTP API call and response; not packet capture',transportTimings:[],
    blockedClaims:0,outcome:'not-attempted',endReason:null,cpuBoost:session.cpuBoost?.reportFor(startAt)??{enabled:false}};
  const stop=reason=>{if(!finished){finished=true;releaseAuthorization(false);report.endReason=reason;recovery?.stop();resolve();}};
  const stopped=()=>finished||cancelled()||page.isClosed()||session.navigation.failed();
  const resources=createResourceMeasurement(session,{startAt,endAt,cancelled:()=>cancelled()||page.isClosed()});
  const mark=step=>{report.navigation.push({step,at:new Date().toISOString()});log(step);};
  const idle=createIdleRouteCycle(session,{...idleCycleOptions,untilAt:startAt-reloadLeadMs,mark,cancelled:stopped});
  report.idleRouteCycle=idle.report;
  const warmup=createTransportWarmup(session,{at:startAt-leadMs-5000,latestAt:startAt-leadMs,cancelled:stopped,pollMs});
  report.connectionWarmup=warmup.report;
  const reload=createScheduledReload(session,{startAt,enterAt:startAt-leadMs,reloadLeadMs,mark,cancelled:stopped,pollMs});
  report.preRunReload=reload.report;
  function limit(until=Date.now()+60000){session.claimBackoffUntil=Math.max(session.claimBackoffUntil??0,until);report.rateLimit={detected:true,until:session.claimBackoffUntil};}
  async function dispatch(data){
    const id=report.observation.redId;
    report.api.ids=[id];
    if(Date.now()<(session.claimBackoffUntil??0)){report.api.state='cooldown';stop('rate-limit-cooldown');return;}
    report.api.state='reserving';const at=performance.now();let reserved;
    try{reserved=await reserve(startAt,id);}catch{report.api.state='reservation-write-failed';stop('reservation-write-failed');return;}
    report.api.reservationMs=Math.round(performance.now()-at);
    if(!reserved){report.api.state='already-reserved';stop('round-or-id-already-dispatched');return;}
    if(stopped()||Date.now()>=endAt){report.api.state='expired-before-dispatch';stop('window-ended');return;}
    knownIds.add(id);dispatching=true;report.api.state='dispatching';report.api.startedAt=new Date().toISOString();
    releaseAuthorization(true);
    log('ID DA KIEM TRA '+id+': gui dong thoi toi da 5 API.');
    const result=await within(page.evaluate(({key,plan})=>window[key]?.dispatch(plan)??{state:'unavailable',reason:'guard-not-installed'},
      {key:burstKey,plan:{epoch:origin+':'+startAt,ids:[id],startAt,latestAt:endAt,redIdType:typeof data.red_id}}),65000,
      {state:'unknown',reason:'browser-response-deadline'});
    report.api.result=result;
    report.idValidation.blockedMismatches+=Number(result.mismatched)||0;
    await delay(50);await within(Promise.all([...records.values()].map(r=>r.done)),65000,null);
    for(const rec of records.values())if(rec.bodyTask)Object.assign(rec.item,await within(rec.bodyTask,10000,{bodyState:'read-timeout'}));
    report.api.state='finished';dispatching=false;stop(report.idValidation.blockedMismatches?'request-id-mismatch':'api-finished');
  }
  const active={connection(){},frame(){},socketError(){},
    navigationRestoreAllowed:()=>!selected&&!dispatching&&!finished,
    forwarded(event){
      if(event.redId!==report.observation?.redId)return;
      for(const [request,value]of earlyRequests)if(value.id===event.redId){earlyRequests.delete(request);recordRequest(request,value);}
      report.api.forwardedCount++;
      if(!report.api.forwardingStartedAt){report.api.forwardingStartedAt=new Date(event.at).toISOString();report.api.eventToFirstForwardMs=event.at-report.observation.observedAt;}
    },
    transportResponse(value){if(value.redId===report.observation?.redId&&report.transportTimings.length<5)report.transportTimings.push({...value,eventToForwardMs:value.startedAt-report.observation.observedAt});},
    async authorize(request){
      if(!dispatching){
        if(!report.fastPreparation.armed||stopped()||Date.now()<startAt||Date.now()>=endAt)return false;
        try{
          if(request.method()!=='POST'||new URL(request.url()).origin!==origin||request.frame()!==page.mainFrame()||Buffer.byteLength(request.postData()||'')>1048576)return false;
          redId(JSON.parse(request.postData()||'{}').red_id);
        }catch{return false;}
        if(!await authorizationReady)return false;
      }
      if(stopped()||session.captcha&&!session.captcha.safe())return false;
      return active.allow(request);
    },
    health(event){if(event.category==='rate-limit'){limit();if(!selected)stop('rate-limited-before-event');}},
    allow(request){
      if(!dispatching){report.blockedClaims++;return false;}
      let id;try{id=redId(JSON.parse(request.postData()||'{}').red_id);}catch{report.blockedClaims++;return false;}
      if(id!==report.observation?.redId){report.blockedClaims++;report.idValidation.blockedMismatches++;return false;}
      const okay=dispatching&&!cancelled()&&Date.now()>=startAt&&Date.now()<endAt&&Date.now()>=(session.claimBackoffUntil??0)&&
        request.method()==='POST'&&new URL(request.url()).origin===origin&&request.frame()===page.mainFrame()&&admitted<5;
      if(!okay){report.blockedClaims++;return false;}admitted++;return true;
    },
    event(data){
      if(stopped()||selected||Date.now()<startAt||Date.now()>=endAt)return;
      try{if(new URL(page.url()).origin!==origin)return;}catch{return;}
      const evidence=session.takeEvidence(data);if(!evidence){report.ignoredEvents.noLiveFrame++;return;}
      if(!data||['limit_deposit','limit_turnover'].some(k=>data[k]!=null&&Number(data[k])!==0)){report.ignoredEvents.ineligible++;return;}
      let id;try{id=redId(data.red_id);}catch{report.ignoredEvents.invalidId++;return;}
      if(knownIds.has(id)){report.ignoredEvents.knownId++;return;}
      selected=true;recovery?.stop();
      report.observation={...evidence,redId:id,observedAt:evidence.receivedAt,
        packetTimeToNodeMs:evidence.serverAt===null?null:evidence.receivedAt-evidence.serverAt,
        chatMessageId:['string','number'].includes(typeof data.chat_id)?String(data.chat_id).slice(0,100):null};
      report.idValidation.observedId=id;
      report.idValidation.sourceVerified=true;
      burstTask=dispatch(data).catch(()=>{report.api.state='dispatch-error';stop('dispatch-error');});
    }
  };
  const isClaim=req=>req.method()==='POST'&&/\/chat\/grabred\/?$/i.test(new URL(req.url()).pathname)&&new URL(req.url()).origin===origin;
  function recordRequest(request,value={at:Date.now(),mono:performance.now()}){
    if(records.has(request)||records.size>=5)return;
    let id;try{id=redId(JSON.parse(request.postData()||'{}').red_id);}catch{return;}
    if(id!==report.observation?.redId)return;
    let settle;const done=new Promise(r=>{settle=r;}),mono=value.mono;
    const item={number:records.size+1,redId:id,sentAt:new Date(value.at).toISOString(),eventToRequestMs:value.at-report.observation.observedAt,
      timingScope:'browser-XHR-observation; upstream API call timings are in transportTimings',
      httpStatus:null,applicationCode:null,applicationMessage:null,responseMs:null,finishedMs:null,state:'pending',bodyState:'pending'};
    report.idValidation.matchingRequests++;records.set(request,{item,mono,done,settle});report.requests.push(item);
  }
  const onRequest=request=>{
    if(!isClaim(request)||records.size>=5)return;
    if(!dispatching){
      if(report.fastPreparation.armed&&earlyRequests.size<10){try{earlyRequests.set(request,{id:redId(JSON.parse(request.postData()||'{}').red_id),at:Date.now(),mono:performance.now()});}catch{}}
      return;
    }
    recordRequest(request);
  };
  const onResponse=response=>{const rec=records.get(response.request());if(!rec)return;
    rec.item.httpStatus=response.status();rec.item.responseMs=Math.round(performance.now()-rec.mono);
    if(response.status()===429)limit(parseRetryAfter(response.headers()['retry-after'])??Date.now()+60000);
  };
  const onFinished=request=>{const rec=records.get(request);if(!rec)return;
    rec.item.state='finished';rec.item.finishedMs=Math.round(performance.now()-rec.mono);
    rec.bodyTask=(async()=>{try{const response=await request.response();if(Number(response.headers()['content-length']||0)>524288)return {bodyState:'too-large'};
      const result=readBusinessResult(await response.body());if(result.noticeCategory==='rate-limit'||result.applicationCode===1049)limit();return result;
    }catch{return {bodyState:'unavailable'};}})();rec.settle();
  };
  const onFailed=request=>{const rec=records.get(request);if(!rec)return;rec.item.state='failed';rec.item.bodyState='no-response';
    rec.item.finishedMs=Math.round(performance.now()-rec.mono);rec.item.failure=request.failure()?.errorText?.match(/ERR_[A-Z_]+/)?.[0]??'NETWORK_ERROR';rec.settle();};
  session.active=active;
  for(const [name,fn]of [['request',onRequest],['response',onResponse],['requestfinished',onFinished],['requestfailed',onFailed]])context.on(name,fn);
  try{
    peak=createPeakWindow(session,{key:burstKey+'_peak',startAt,endAt,leadMs,cancelled:stopped});peak.start();
    recovery=createChatRecovery({healthy:session.healthy,initiallyReady:false,graceMs:recoveryGraceMs,cooldownMs:recoveryCooldownMs,
      maxAttempts:3,canObserve:()=>!stopped()&&!selected,
      canRecover:()=>!stopped()&&!selected&&!session.healthy()&&!session.bootstrapBusy(),
      ready:async connected=>{
        if(!connected||stopped())return false;
        const status=await within(page.evaluate(({key,fast,plan})=>{
          const api=window[key],status=api?.probe()??{supported:false};
          return {...status,fastArmed:fast&&status.supported&&status.loggedIn?api.armFastWindow?.(plan)?.armed===true:false};
        },{key:burstKey,fast:fastPreparation,plan:{epoch:origin+':'+startAt,startAt,latestAt:endAt,knownIds:[...knownIds],socketOrigins:[...session.socketOrigins]}}).catch(()=>({supported:false})),1500,{supported:false});
        report.fastPreparation.armed=status.fastArmed===true;
        if(status.supported&&status.loggedIn&&session.healthy()){mark('chat-and-api-ready');return true;}return false;
      },recover:async()=>{
        if(stopped()||selected)return;mark('recovery-reload-requested');session.liveSockets.clear();session.lastFrame=0;
        const resumeCaptcha=await session.captcha?.pauseNavigation();
        try{
          if(!session.navigation.onTarget())await session.navigation.ensure();
          else await page.reload({waitUntil:'domcontentloaded',timeout:Math.max(1,Math.min(15000,endAt-Date.now()))});
        }
        catch{if(!stopped())await within(session.browserPolicy.stopLoading().catch(()=>false),1000,false);}
        finally{resumeCaptcha?.();}
        if(!stopped())await session.captcha?.ensure({deadlineAt:endAt,cancelled:stopped});
        if(!stopped()&&!selected&&session.navigation.onTarget())await within(page.evaluate(endAt=>{if(Date.now()<endAt)location.hash='#/chatRoom';},endAt).catch(()=>{}),1500,null);
      },log:mark});
    timer=setInterval(()=>{
      if(cancelled()||page.isClosed())return stop(cancelled()?'user-stopped':'page-closed');
      if(session.navigation.failed())return stop('site-navigation-blocked');
      if(!selected&&Date.now()>=endAt)return stop('no-live-event');
      if(selected&&Date.now()>=endAt+75000)return stop('response-deadline');
      if(!selected&&Date.now()>=startAt-leadMs)void recovery.tick().catch(()=>{});
    },Math.min(pollMs,100));
    setup=prepareConnectionRound(session,{startAt,endAt,leadMs,mark,cancelled:stopped,pollMs,
      reloadBeforeEntry:async()=>{
        await idle.run();if(stopped())throw Error('STOPPED');
        if(!session.navigation.onTarget())await session.navigation.ensure();
        if(session.navigation.failed())throw Error('SITE_NAVIGATION_BLOCKED');
        await reload.run();await session.persistence?.checkpoint('before-chat');await warmup.run();
      },
      confirmChat:async()=>{while(!stopped()&&!selected&&Date.now()<endAt){await recovery.tick().catch(()=>{});await delay(pollMs);}}
    }).catch(()=>{if(!selected&&!stopped())mark('setup-not-ready-still-observing');});
    await completion;if(burstTask)await within(burstTask,1500,null);
    const successes=report.requests.filter(r=>r.applicationCode===1);
    report.outcome=successes.length?'confirmed-success':report.idValidation.blockedMismatches?'blocked-request-id-mismatch':
      !report.requests.length?'not-attempted':report.rateLimit.detected?'rate-limited':
      report.requests.some(r=>r.applicationCode===null)?'unknown-no-response':'not-confirmed';
    report.successfulIds=[...new Set(successes.map(r=>r.redId))];report.admittedCount=admitted;
    report.idValidation.allSentIdsMatch=report.requests.length?report.requests.every(r=>r.redId===report.observation?.redId)&&!report.idValidation.blockedMismatches:null;
    report.api.sendSpreadMs=report.requests.length?Math.max(...report.requests.map(r=>Date.parse(r.sentAt)))-Math.min(...report.requests.map(r=>Date.parse(r.sentAt))):null;
    report.fastPreparation.snapshot=await within(page.evaluate(key=>window[key]?.snapshot()?.fastPath??null,burstKey).catch(()=>null),1000,null);
    report.recovery=recovery.snapshot();report.media={skipped:session.skippedMedia};report.finishedAt=new Date().toISOString();
    report.siteNavigation=session.navigation.snapshot();
    report.captcha=session.captcha?.snapshot(startAt-reloadLeadMs-1000)??null;
    report.chatLight=sanitizeChatLightSnapshot(await within(page.evaluate(()=>window.__pa1ChatLight?.snapshot()).catch(()=>null),1000,null));
    report.connection={bootstrap:session.connectionTracker.snapshot(startAt-reloadLeadMs-1000),
      sockets:Object.fromEntries(Object.keys(session.socketStats).map(k=>[k,session.socketStats[k]-socketsBefore[k]])),
      nodeLoop:loop.finish(),browserTasks:await within(page.evaluate(({from,to})=>window.__mo5ConnectionPerformance?.snapshot(from,to),
        {from:startAt-leadMs-5000,to:Date.now()}).catch(()=>null),1000,null)};
    if(session.startup)report.connection.startup={...session.startup};
    report.resources=await resources.finish();
    report.transport={...session.browserPolicy.stats};
    for(const name of ['forwarded','failed','blockedRedirects'])report.transport[name]-=transportBefore[name];
    if(!successes.length&&report.transport.blockedRedirects&&!report.rateLimit.detected){report.outcome='redirect-blocked';report.endReason='api-redirect-blocked';}
    return JSON.parse(JSON.stringify(report));
  }finally{
    clearInterval(timer);finished=true;releaseAuthorization(false);resources.stop();idle.stop();recovery?.stop();reload.stop();warmup.stop();loop.finish();if(session.active===active)session.active=null;
    for(const [name,fn]of [['request',onRequest],['response',onResponse],['requestfinished',onFinished],['requestfailed',onFailed]])context.off(name,fn);
    if(peak)await peak.finish().catch(()=>{});void setup;
  }
}
