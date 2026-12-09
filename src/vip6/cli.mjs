import {chromium} from 'playwright-core';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {acquireLock,writeJson} from './files.mjs';
import {launchBrowser,startupDiagnostic} from './browser-start.mjs';
import {normalizeTargetUrl,waitForLogin,within} from './startup-login.mjs';
import {loadSavedLogin,savedStateFor} from './session-store.mjs';
import {saveBrowserLink,saveBrowserState} from './browser-storage.mjs';
import {registerFileLogin} from './file-login.mjs';
import {openLedger} from './ledger.mjs';
import {installUi} from './ui.mjs';
import {observeRequests} from './request-observer.mjs';

export const DEFAULT_LINK='https://ptmrohg0.vipkking6.com/mobile/?platfrom=app&device=native#/chatRoom';
export const POLL_MS=200,HOME_EVERY_MS=120000,HOME_STAY_MS=2000;
const root=fileURLToPath(new URL('./',import.meta.url));
export async function run({base=root,io,launch=options=>chromium.launch(options),browseOnly=process.argv.includes('--browse'),
  pollMs=POLL_MS,homeEveryMs=HOME_EVERY_MS,homeStayMs=HOME_STAY_MS,loginTimeoutMs=120000,
  openTimeoutMs=10000,responseTimeoutMs=30000,onEvent=async()=>{}}={}){
  const abort=new AbortController(),{signal}=abort,stop=()=>abort.abort();
  const stopped=new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
  const rl=io??createInterface({input:process.stdin,output:process.stdout});process.on('SIGINT',stop);
  let browser,context,page,release,login,observer,ledger,target,origin,uiKey,active=null,failure=null,stage='configuration',
    nextHomeAt=null,lastSave=0,lastStatus=null,blockedDocument=null,lastDocument=null,runAt=Date.now(),inspection=null,
    roomMissingSince=null,roomWarning=false,activeMono=null,openMono=null;
  const report={version:1,build:'vip6',release:'0.1.0',startedAt:new Date().toISOString(),
    settings:{mode:browseOnly?'browse-only':'continuous-ui',pollMs,homeEveryMs,homeStayMs,viewport:{width:500,height:1200},
      trafficFiltering:false,chatFiltering:false,imageSolver:false,fixedSchedule:false,directApiCalls:0},
    counters:{scans:0,cycles:0,attempts:0,openClicks:0,confirmedSuccess:0},events:[]};
  const emit=async(kind,detail={})=>{
    const event={kind,at:new Date().toISOString(),...detail};report.events.push(event);if(report.events.length>100)report.events.shift();
    const labels={'route-chat':'Da vao chat.','route-home':'Da ve trang chu.','verification-required':'Trang yeu cau xac minh; hay thao tac thu cong tren Chrome.',
      'off-site':'Trang da sang mien khac; tam dung.','login-required':'Dang cho dang nhap.','login-ready':'Da xac nhan dang nhap.',
      'unsupported-widget':'Chua nhan dien duoc component phong chat cua trang.','app-not-ready':'Dang cho ung dung tai xong.','resumed':'Tiep tuc theo doi.',
      'attempt-finished':'Da ghi ket qua thu mo.','cycle-deferred':'Dang cho phan hoi; chua chuyen trang chu.'};
    console.log(labels[kind]??kind,detail.redId??'');await onEvent(event,{page,context,stop});
  };
  const sleep=async ms=>{try{await delay(Math.max(1,ms),undefined,{signal});}catch(error){if(error.name!=='AbortError')throw error;}};
  const save=async reason=>{if(page&&!page.isClosed()){report.save=await saveBrowserState({base,context,page,target,reason}).catch(()=>({state:'save-failed',reason}));lastSave=performance.now();}};
  const inspect=async()=>{
    if(!inspection)inspection=(async()=>{
      let value=await page.evaluate(key=>window[key]?.inspect()??null,uiKey).catch(()=>null);
      if(!value&&!page.isClosed()){
        await page.evaluate(installUi,{key:uiKey,origin,applicationPath:new URL(target).pathname}).catch(()=>{});
        value=await page.evaluate(key=>window[key]?.inspect()??null,uiKey).catch(()=>null);
      }return value;
    })().finally(()=>{inspection=null;});
    return within(inspection,1000,null);
  };
  const click=async(kind,state,id)=>Promise.race([
    within(page.evaluate(({key,kind,id,documentId})=>window[key]?.click({kind,redId:id,documentId}),
      {key:uiKey,kind,id,documentId:state.documentId}).catch(()=>null),3000,{pending:true}),stopped.then(()=>({pending:true}))
  ]);
  const route=async hash=>{
    if(signal.aborted)return false;
    const changed=await within(page.evaluate(({key,hash})=>{const s=window[key]?.inspect();
      if(!s?.onSite||!s.appPath||!s.appReady||!s.loggedIn||s.verification)return false;location.hash=hash;return true;
    },{key:uiKey,hash}).catch(()=>false),1000,false);
    if(!changed)return false;
    const settled=await Promise.race([page.waitForFunction(hash=>{
      const app=document.querySelector('#app')?.__vue__,path=hash.slice(1).split('?')[0];
      return location.hash===hash&&!!app&&(!app.$route?.path||app.$route.path===path);
    },hash,{timeout:5000,polling:100}).then(()=>true,()=>false),stopped.then(()=>false)]);
    return settled&&!signal.aborted;
  };
  const finishAttempt=async reason=>{
    if(!active)return;const attempt=active;attempt.finalized=true;active=null;
    attempt.finishedAt=new Date().toISOString();attempt.endReason=reason;
    attempt.outcome=attempt.requests.some(r=>r.applicationCode===1)?'confirmed-success':!attempt.openClickedAt?'not-opened':
      !attempt.requests.length||attempt.requests.some(r=>r.applicationCode===null)?'unknown-no-response':'not-confirmed';
    if(attempt.outcome==='confirmed-success')report.counters.confirmedSuccess++;
    const file=join(base,'reports','vip6-'+runAt+'-'+attempt.redId+'.json');await writeJson(file,attempt);
    await emit('attempt-finished',{redId:attempt.redId,outcome:attempt.outcome});
  };
  try{
    release=await acquireLock(join(base,'private'),'vip6',{mode:'manual-browser'});report.instance=release.info;
    const saved=await loadSavedLogin(base);
    target=normalizeTargetUrl(await rl.question('Link HTTPS (Enter de giu '+(saved.url??DEFAULT_LINK)+'): '),saved.url??DEFAULT_LINK);
    const parsed=new URL(target);if(parsed.pathname.startsWith('/__verify/'))parsed.pathname='/mobile/';parsed.hash='#/chatRoom';target=parsed.href;origin=parsed.origin;
    ledger=await openLedger(base,origin);await saveBrowserLink(base,target);
    void rl.question('Nhan Enter de LUU VA DUNG VIP6: ').then(stop).catch(stop);
    console.log('VIP6 0.1.0: '+(browseOnly?'Chrome rieng.':'Quet UI 200ms; ve trang chu moi120 giay, doi2 giay roi vao chat.'));
    stage='browser-launch';browser=(await launchBrowser({selection:'chrome',allowFallback:false,base,
      launch:options=>launch({...options,args:options.args.filter(arg=>arg.startsWith('--vip6-owner-pid='))})})).browser;
    stage='browser-context';const storageState=savedStateFor(saved,target),settings={viewport:{width:500,height:1200}};
    try{context=await browser.newContext({...settings,...(storageState?{storageState}:{})});}
    catch(error){if(!storageState)throw error;context=await browser.newContext(settings);}
    page=await context.newPage();page.on('close',stop);browser.on('disconnected',stop);uiKey='__vip6_'+randomUUID().replaceAll('-','');
    login=registerFileLogin(page,{base,origin,signal,canAct:()=>!blockedDocument&&new URL(page.url()).origin===origin&&!new URL(page.url()).pathname.startsWith('/__verify/')});
    observer=observeRequests({context,page,origin,current:()=>active,onBlocked:()=>{blockedDocument=lastDocument??'unknown';}});
    stage='web-navigation';await Promise.race([page.goto(target,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{console.log('Trang tai cham; van giu Chrome de cho.');}),stopped]);
    while(!signal.aborted&&!page.isClosed()){
      const began=performance.now();stage='page-monitor';const state=await inspect();report.counters.scans++;
      if(!state){await sleep(pollMs);continue;}
      report.lastPage=state;
      lastDocument=state.documentId;
      if(blockedDocument==='unknown')blockedDocument=state.documentId;
      if(blockedDocument&&blockedDocument!==state.documentId&&blockedDocument!=='unknown'&&!state.verification&&state.appReady)blockedDocument=null;
      const pause=state.verification||blockedDocument?'verification-required':!state.onSite||!state.appPath?'off-site':null;
      if(pause){
        if(lastStatus!==pause){lastStatus=pause;await emit(pause);}
        if(active&&performance.now()-activeMono>=responseTimeoutMs)await finishAttempt('page-blocked-or-changed');
        await sleep(pollMs);continue;
      }
      if(!state.appReady){if(lastStatus!=='app-not-ready'){lastStatus='app-not-ready';await emit(lastStatus);}await sleep(pollMs);continue;}
      if(!state.loggedIn){
        if(active)await finishAttempt('login-required');nextHomeAt=null;
        if(lastStatus!=='login-required'){lastStatus='login-required';await emit(lastStatus);}
        stage='web-login';await waitForLogin(page,{timeoutMs:loginTimeoutMs,cancelled:()=>signal.aborted||new URL(page.url()).origin!==origin||new URL(page.url()).pathname.startsWith('/__verify/')}).catch(()=>{});
        await sleep(pollMs);continue;
      }
      if(lastStatus){const was=lastStatus;lastStatus=null;await emit(was==='login-required'?'login-ready':'resumed');}
      if(!lastSave||performance.now()-lastSave>=15000)await save('periodic');
      if(browseOnly){await sleep(pollMs);continue;}
      if(state.inChat&&!state.roomFound){roomMissingSince??=performance.now();
        if(!roomWarning&&performance.now()-roomMissingSince>=10000){roomWarning=true;await emit('unsupported-widget');}
      }else{roomMissingSince=null;roomWarning=false;}
      if(active){
        if(!active.openClickedAt&&state.modalOpen&&state.modalId===active.redId&&state.openVisible&&!state.opening&&!state.resultVisible){
          // Mark before click: a synchronous native request can be observed as
          // soon as the site's event handler executes.
          active.openClickedAt=new Date().toISOString();openMono=performance.now();
          const clicked=await click('open',state,active.redId);
          if(clicked?.clicked){report.counters.openClicks++;await emit('open-clicked',{redId:active.redId});}
          else if(!clicked?.pending){active.openClickedAt=null;await finishAttempt(clicked?.reason??'open-click-failed');}
        }
        if(active){
          const elapsed=performance.now()-(openMono??activeMono);
          if(active.requests.length&&active.requests.every(r=>['finished','failed'].includes(r.state)))await finishAttempt('response-finished');
          else if(!active.openClickedAt&&elapsed>=openTimeoutMs)await finishAttempt('open-button-not-ready');
          else if(active.openClickedAt&&elapsed>=responseTimeoutMs)await finishAttempt('response-timeout');
        }
      }
      if(signal.aborted)break;
      if(!nextHomeAt&&state.inChat)nextHomeAt=performance.now()+homeEveryMs;
      if(nextHomeAt&&performance.now()>=nextHomeAt&&!active){
        await save('before-home');
        if(await route('#/')){report.counters.cycles++;await emit('route-home');await sleep(homeStayMs);
          if(await route('#/chatRoom')){await emit('route-chat');nextHomeAt=performance.now()+homeEveryMs;}else nextHomeAt=null;
        }else nextHomeAt=null;
        continue;
      }
      if(!state.inChat&&!active){if(await route('#/chatRoom')){nextHomeAt=performance.now()+homeEveryMs;await emit('route-chat');}await sleep(pollMs);continue;}
      if(!active&&state.inChat&&state.roomFound&&state.redId&&state.eligible&&!state.modalOpen&&!state.resultVisible&&
        !ledger.known.has(state.redId)&&Date.now()>=observer.cooldownUntil()){
        if(await ledger.reserve(state.redId)){
          if(signal.aborted)break;
          activeMono=performance.now();openMono=null;
          active={version:1,build:'vip6',release:'0.1.0',redId:state.redId,source:'visible-side-redbag',observedAt:Date.now(),
            observedAtISO:new Date().toISOString(),sideClickedAt:null,openClickedAt:null,directApiCalls:0,requests:[],finalized:false};report.counters.attempts++;
          const clicked=await click('side',state,state.redId);
          if(clicked?.clicked){active.sideClickedAt=new Date(clicked.at).toISOString();await emit('side-clicked',{redId:active.redId});}
          else if(!clicked?.pending)await finishAttempt(clicked?.reason??'side-click-failed');
        }
      }
      await sleep(Math.max(1,pollMs-(performance.now()-began)));
    }
  }catch(error){if(!signal.aborted){failure=startupDiagnostic(error,{stage,selection:'chrome'});failure.build='vip6';failure.release='0.1.0';console.error('DUNG ['+failure.stage+']: '+failure.errorCode);
    if(failure.errorCode==='BROWSER_NOT_FOUND')console.error('Khong tim thay Google Chrome. Hay cai Chrome truoc khi chay VIP6.');
    await writeJson(join(base,'reports','startup-error.json'),failure).catch(()=>{});}}
  finally{
    stop();login?.stop();if(active)await finishAttempt('user-stopped').catch(()=>{});observer?.stop();
    if(page&&context&&target)await save('exit');if(login)report.login=login.snapshot();
    report.finishedAt=new Date().toISOString();report.outcome=failure?'startup-error':'stopped';
    await writeJson(join(base,'reports','vip6-run-'+runAt+'.json'),report).catch(()=>{});
    if(browser)await browser.close().catch(()=>{});if(release)await release().catch(()=>{});rl.close();process.off('SIGINT',stop);
  }
  return failure?{ok:false,error:failure}:{ok:true};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const result=await run();if(!result.ok)process.exitCode=1;}
