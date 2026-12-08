import {setTimeout as delay} from 'node:timers/promises';
import {applicationUrls} from './app-routes.mjs';
import {waitForLogin} from './legacy/startup-link120.mjs';

export function createStepRecorder({steps=[],gapMs=0,cancelled=()=>false,deadlineAt=Infinity,log=console.log}={}){
  const labels={'saved-link-opened':'Da mo link da luu.','verification-link-opened':'Da mo /__verify/check tren mien da luu.',
    'login-home-entered':'Da vao trang chu de dang nhap.',
    'verification-login-checked':'Da kiem tra xac minh va dang nhap.','preflight-chat-visited':'Da vao phong chat chuan bi.',
    'preflight-lottery-waiting':'Da tro ve loto48.','trial-lottery-reloaded':'Phien thu: da F5 loto48 MOT lan.',
    'trial-verification-login-rechecked':'Phien thu: da kiem tra lai xac minh/dang nhap.',
    'trial-chat-visited':'Phien thu: da vao chat lan cuoi.','trial-api-module-checked':'Phien thu: da kiem tra bo API; KHONG mo that.',
    'trial-ready-to-close':'Phien thu: chuan bi luu phien va dong Chrome.'};
  function check(){if(cancelled())throw Error('STOPPED');if(Date.now()>=deadlineAt)throw Error('STARTUP_DEADLINE');}
  return {steps,gapMs,check,async completed(step,detail={}){
    check();steps.push({step,at:Date.now(),...detail});log(labels[step]??step);
    const next=Date.now()+gapMs;
    while(Date.now()<next){check();await delay(Math.max(1,Math.min(100,next-Date.now())));}
    check();
  }};
}

export async function visitApplicationRoute(session,url,{deadlineAt,cancelled=()=>false}={}){
  if(cancelled()||session.quietMode||session.page.isClosed()||Date.now()>=deadlineAt)throw Error('STARTUP_DEADLINE');
  const hash=new URL(url).hash;
  const changed=await session.page.evaluate(({origin,hash,deadlineAt})=>{
    if(location.origin!==origin||location.pathname.startsWith('/__verify/')||window.__dmsolQuietMode||Date.now()>=deadlineAt)return false;
    location.hash=hash;return true;
  },{origin:session.origin,hash,deadlineAt});
  if(!changed)throw Error('CHAT_NOT_READY');
  const settled=await session.page.waitForFunction(({hash,deadlineAt})=>{
    if(Date.now()>=deadlineAt||window.__dmsolQuietMode)return false;
    const app=document.querySelector('#app')?.__vue__,path=hash.slice(1).split('?')[0]||'/';
    return location.hash===hash&&!!app&&(!app.$route?.path||app.$route.path===path);
  },{hash,deadlineAt},{polling:100,timeout:Math.max(1,Math.min(10000,deadlineAt-Date.now()))}).then(()=>true,()=>false);
  if(cancelled()||session.quietMode||Date.now()>=deadlineAt)throw Error('STARTUP_DEADLINE');
  if(!settled)throw Error('CHAT_NOT_READY');
}

export async function visitChat(session,{deadlineAt,cancelled=()=>false}={}){
  const routes=applicationUrls(session.page.url());await visitApplicationRoute(session,routes.chat,{deadlineAt,cancelled});
  const roomMounted=await session.page.waitForFunction(()=>{
    const queue=[document.querySelector('#app')?.__vue__],seen=new Set();
    while(queue.length&&seen.size<1000){const vm=queue.pop();if(!vm||seen.has(vm))continue;seen.add(vm);
      if(typeof vm.getChatGrabred==='function'&&'redPackDetail'in vm&&vm.loginStatus&&vm.$el?.isConnected)return true;
      queue.push(...(vm.$children??[]));}
    return false;
  },null,{polling:100,timeout:Math.max(1,Math.min(10000,deadlineAt-Date.now()))}).then(()=>true,()=>false);
  if(cancelled()||session.quietMode||Date.now()>=deadlineAt)throw Error('STARTUP_DEADLINE');
  return {roomMounted,socketActivityObserved:!!session.healthy?.()};
}

export async function chatThenWaiting(session,{deadlineAt,cancelled=()=>false,recorder=createStepRecorder({deadlineAt,cancelled})}={}){
  recorder.check();await session.captcha?.ensure({deadlineAt,cancelled});recorder.check();
  const chat=await visitChat(session,{deadlineAt,cancelled});await recorder.completed('preflight-chat-visited',chat);
  await session.captcha?.ensure({deadlineAt,cancelled});recorder.check();
  await visitApplicationRoute(session,applicationUrls(session.page.url()).waiting,{deadlineAt,cancelled});
  await recorder.completed('preflight-lottery-waiting');return chat;
}

export async function runStartupTrial(session,{preflight,recorder,deadlineAt,cancelled=()=>false,loginTimeoutMs=120000}={}){
  const {page}=session;const transportBefore={...session.browserPolicy.stats};
  recorder.check();
  const resume=await session.captcha?.pauseNavigation();
  try{recorder.check();await page.reload({waitUntil:'domcontentloaded',timeout:Math.max(1,Math.min(30000,deadlineAt-Date.now()))});}
  finally{resume?.();}
  await recorder.completed('trial-lottery-reloaded');
  await session.captcha?.ensure({deadlineAt,cancelled,waitForVerification:true});recorder.check();
  const authenticated=await page.evaluate(()=>{const flag=document.querySelector('#app')?.__vue__?.$store?.getters?.['user/loginStatus'];return flag===true||flag===1;});
  if(!authenticated){await visitApplicationRoute(session,applicationUrls(page.url()).home,{deadlineAt,cancelled});
    await session.captcha?.ensure({deadlineAt,cancelled});recorder.check();}
  await waitForLogin(page,{timeoutMs:Math.max(1,Math.min(loginTimeoutMs,deadlineAt-Date.now())),cancelled});
  await recorder.completed('trial-verification-login-rechecked');
  const chat=await visitChat(session,{deadlineAt,cancelled});await recorder.completed('trial-chat-visited',chat);
  const probe=await page.evaluate(key=>window[key]?.probe()??{supported:false,loggedIn:false},session.burstKey);
  await recorder.completed('trial-api-module-checked',{supported:probe.supported===true,loggedIn:probe.loggedIn===true});
  await visitApplicationRoute(session,applicationUrls(page.url()).waiting,{deadlineAt,cancelled});
  await recorder.completed('trial-ready-to-close');
  const forwarded=session.browserPolicy.stats.forwarded-transportBefore.forwarded;
  const bootstrap=session.connectionTracker?.snapshot()??null;
  const access475Observed=!!bootstrap?.requests?.some(row=>row.httpStatus===475||row.applicationCode===475);
  return {version:1,build:'dmsol',release:'1.7.2',trialOnly:true,
    control:{mode:'startup-trial-read-only',plannedAttempts:0,maximumApiCalls:0,gapMs:recorder.gapMs},
    preflight,steps:recorder.steps,api:{probe,forwardedCount:forwarded},requests:[],
    outcome:forwarded?'unexpected-claim-transmission':!access475Observed&&preflight.roomMounted&&chat.roomMounted&&probe.supported&&probe.loggedIn?'checks-completed':'checks-incomplete',
    actualOpenRequests:forwarded,connection:{socketActivityObserved:chat.socketActivityObserved,
      access475Observed,bootstrap},finishedAt:new Date().toISOString()};
}
