import {randomUUID} from 'node:crypto';
import {installNativeBurst} from './native-burst.mjs';
import {installRequestHealth} from '../legacy/request-health.mjs';
import {installChatLight} from '../legacy/chat-light.mjs';
import {installBrowserPolicy} from '../browser-policy.mjs';
import {createBootstrapTracker,packetClock} from '../connection-state.mjs';
import {installConnectionPerformance} from '../connection-diagnostics.mjs';
import {createSiteNavigation} from '../site-navigation.mjs';

export async function createSession(context,page,origin,{targetUrl,guardOptions={},uiOnly=false,minimal=false,proxy}={}){
  let envelope=null;
  const session={context,page,origin,liveSockets:new Set(),lastFrame:0,skippedMedia:0,active:null,quietMode:false,
    claimTransport:uiOnly?'native-xhr':'forward-once',healthEvents:[],claimBackoffUntil:0,chatLightEnabled:true,socketOrigins:new Set(),socketStats:{opens:0,closes:0,errors:0,frames:0}};
  await context.exposeBinding('__pa1HealthNotify',(_source,event)=>{
    if(!event||!['notice','xhr-terminal'].includes(event.kind))return;
    const safe={kind:event.kind,category:['rate-limit','network-no-response','claim-failed'].includes(event.category)?event.category:null};
    session.healthEvents.push(safe);if(session.healthEvents.length>128)session.healthEvents.shift();
    if(safe.category==='rate-limit')session.claimBackoffUntil=Math.max(session.claimBackoffUntil,Date.now()+60000);
    session.active?.health?.(safe);
  });
  await page.addInitScript(installRequestHealth,{observeNotices:!minimal});await page.addInitScript(installChatLight,{enabled:true});
  if(!minimal)await page.addInitScript(installConnectionPerformance);
  page.on('websocket',socket=>{
    session.socketStats.opens++;try{session.socketOrigins.add(new URL(socket.url()).origin);}catch{}
    session.active?.connection();socket.on('close',()=>{session.socketStats.closes++;session.liveSockets.delete(socket);});
    socket.on('socketerror',()=>{session.socketStats.errors++;session.liveSockets.delete(socket);session.active?.socketError();});
    socket.on('framereceived',({payload})=>{
      if(session.quietMode&&!session.active?.receiveChatEvents)return;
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
    isSuspended:()=>session.quietMode,
    canRestore:()=>!session.active||session.active.navigationRestoreAllowed?.()!==false,
    onLeave:()=>{session.liveSockets.clear();session.lastFrame=0;}});
  session.healthy=()=>session.navigation.onTarget()&&new URL(page.url()).hash.startsWith('#/chatRoom')&&
    (!session.captcha||session.captcha.safe())&&session.liveSockets.size>0&&Date.now()-session.lastFrame<60000;
  const bootstrap=createBootstrapTracker({onBackoff:until=>{session.claimBackoffUntil=Math.max(session.claimBackoffUntil,until);}});
  session.connectionTracker=bootstrap;
  page.on('request',request=>{try{
    if(session.quietMode)return;
    const url=new URL(request.url()),document=request.resourceType()==='document'&&request.frame()===page.mainFrame();
    if(url.origin!==origin)return;
    const kind=document?'document':/\/chat\/getToken\/?$/i.test(url.pathname)?'token':/\/chat\/getChatLog\/?$/i.test(url.pathname)?'history':null;
    if(kind)bootstrap.start(request,kind);
  }catch{}});
  page.on('response',response=>{if(session.quietMode)return;try{bootstrap.response(response.request(),response.status(),response.headers()['retry-after']);}catch{}});
  const settled=(request,failed)=>{
    if(session.quietMode){bootstrap.finish(request,{failure:failed?'NETWORK_ERROR':null});return;}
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
  session.browserPolicy=await installBrowserPolicy(context,page,session,{proxy});
  session.burstKey='__mo5_'+randomUUID().replaceAll('-','');
  session.takeEvidence=data=>{
    const value=envelope;envelope=null;
    if(!new URL(page.url()).hash.startsWith('#/chatRoom')||session.captcha&&!session.captcha.safe())return null;
    if(!value||value.serialized!==JSON.stringify(data)||Date.now()-value.receivedAt>1000)return null;
    return {receivedAt:value.receivedAt,socketOrigin:value.socketOrigin,source:'live-chat-websocket',serverAt:value.serverAt,
      serverPrecisionMs:value.serverPrecisionMs,packetTimeMeaning:'chat-message-time-unverified'};
  };
  if(!uiOnly)await context.addInitScript(installNativeBurst,{key:session.burstKey,origin});
  return session;
}
