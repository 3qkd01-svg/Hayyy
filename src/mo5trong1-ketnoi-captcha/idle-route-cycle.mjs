import {setTimeout as delay} from 'node:timers/promises';
import {within} from './legacy/startup-link120.mjs';
import {CHAT_HASH,WAITING_HASH,onApplicationPath} from './app-routes.mjs';

export const IDLE_INTERVAL_MS=300000,IDLE_CHAT_STAY_MS=5000;

// Only hash navigation in the existing tab, outside scheduled preparation.
// Every renderer command carries its own expiry so a stalled evaluation
// cannot navigate later, after the normal round has taken over.
export function createIdleRouteCycle(session,{untilAt,intervalMs=IDLE_INTERVAL_MS,
  chatStayMs=IDLE_CHAT_STAY_MS,routeTimeoutMs=1500,pollMs=250,
  cancelled=()=>false,mark=()=>{},now=Date.now,sleep=delay}={}){
  if(!Number.isFinite(untilAt)||intervalMs<=0||chatStayMs<0||routeTimeoutMs<=0)throw Error('INVALID_IDLE_CYCLE');
  const {page,origin}=session,initialUrl=page.url();
  const report={version:1,intervalMs,chatStayMs,untilAt,state:'waiting',cycles:0,skipped:0,
    routeTimeouts:0,deferredReasons:{},events:[]};
  let stopped=false,task,pending=false,nextAt=now()+intervalMs,lastReason=null;
  const ended=()=>stopped||cancelled()||page.isClosed()||now()>=untilAt||session.navigation.failed();
  const unsafeReason=()=>ended()?'stopped':!onApplicationPath(page.url(),initialUrl)?'outside-application':
    new URL(page.url()).pathname.startsWith('/__verify/')?'verification':session.captcha&&!session.captcha.safe()?'application-not-ready':null;
  const safe=()=>unsafeReason()===null;
  const note=step=>{
    const reason=step.includes('deferred')?lastReason:null;
    if(reason)report.deferredReasons[reason]=(report.deferredReasons[reason]??0)+1;
    report.events.push({step,at:now(),...(reason?{reason}:{})});if(report.events.length>64)report.events.shift();mark(step);
  };
  async function waitUntil(at){while(!ended()&&now()<at)await sleep(Math.max(1,Math.min(pollMs,at-now())));}
  async function route(from,to){
    if(pending||!safe()){lastReason=pending?'previous-route-pending':unsafeReason();return false;}
    const deadlineAt=Math.min(untilAt,now()+routeTimeoutMs);pending=true;
    const operation=Promise.resolve().then(()=>page.evaluate(({origin,from,to,deadlineAt})=>{
      if(Date.now()>=deadlineAt)return {ok:false,reason:'expired-command'};
      if(location.origin!==origin||location.pathname.startsWith('/__verify/'))return {ok:false,reason:'outside-application'};
      if(document.readyState!=='complete')return {ok:false,reason:'document-loading'};
      const app=document.querySelector('#app')?.__vue__,loggedIn=app?.$store?.getters?.['user/loginStatus'];
      const current=location.hash.slice(1).split('?')[0],expected=from.slice(1).split('?')[0];
      if(!app)return {ok:false,reason:'app-missing'};
      if(![true,1].includes(loggedIn))return {ok:false,reason:'not-logged-in'};
      if(current!==expected)return {ok:false,reason:'unexpected-route'};
      if(app.$route?.path&&app.$route.path!==current)return {ok:false,reason:'vue-route-unsettled'};
      location.hash=to;return {ok:true};
    },{origin,from,to,deadlineAt})).catch(()=>({ok:false,reason:'renderer-command-failed'})).finally(()=>{pending=false;});
    const result=await within(operation,routeTimeoutMs,null);
    if(result===null)report.routeTimeouts++;
    lastReason=result?.ok?null:result?.reason??'renderer-timeout';
    return result?.ok===true;
  }
  async function run(){
    while(!ended()){
      await waitUntil(nextAt);if(ended())break;
      // Leave enough room for both bounded navigations and the brief chat visit.
      if(now()+chatStayMs+2*routeTimeoutMs+pollMs>=untilAt){await waitUntil(untilAt);break;}
      report.state='cycling';
      lastReason=unsafeReason()||(session.bootstrapBusy?.()?'bootstrap-pending':now()<(session.claimBackoffUntil??0)?'server-backoff':null);
      const eligible=lastReason===null;
      if(eligible&&new URL(page.url()).hash.split('?')[0]==='#/chatRoom'){
        // A slow chat transition may have deferred the previous return.
        if(await route(CHAT_HASH,WAITING_HASH)){report.cycles++;note('idle-waiting-returned');}
        else{report.skipped++;note('idle-return-deferred');}
      }else if(eligible&&await route(WAITING_HASH,CHAT_HASH)){
        note('idle-chat-entered');await waitUntil(now()+chatStayMs);
        if(await route(CHAT_HASH,WAITING_HASH)){report.cycles++;note('idle-waiting-returned');}
        else{report.skipped++;note('idle-return-deferred');}
      }else{report.skipped++;note('idle-cycle-deferred');}
      nextAt=now()+intervalMs;report.state='waiting';
    }
    report.state=stopped||cancelled()||page.isClosed()||session.navigation.failed()?'interrupted':'completed';
  }
  return {report,run:()=>task??=run(),stop(){stopped=true;},snapshot:()=>JSON.parse(JSON.stringify(report))};
}
