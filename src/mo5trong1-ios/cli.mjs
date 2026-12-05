import {chromium} from 'playwright-core';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {nextSlot,display,openLedger} from './core.mjs';
import {writeJson,acquireLock} from './files.mjs';
import {createSession,runRound} from './session.mjs';
import {normalizeTargetUrl,waitForLogin} from './legacy/startup-link120.mjs';
import {loadSavedLogin,savedStateFor,createLoginPersistence} from './legacy/session-store.mjs';
import {createCpuBoost} from './legacy/cpu-boost.mjs';
import {launchBrowser,startupDiagnostic,startupHint} from './browser-start.mjs';
import {openMobileIdentity,applyMobileProfile,mobileProfileSummary} from './mobile-profile.mjs';

const root=fileURLToPath(new URL('./',import.meta.url));
export const DEFAULT_LINK='https://oy2kd3ez.wssjdy8.com//mobile/?platfrom=app&device=native#/chatRoom?firstBackPath=%2Flottery%2F32';
async function waitUntil(at,signal){while(Date.now()<at){if(signal.aborted)return;await delay(Math.max(1,Math.min(500,at-Date.now())),undefined,{signal}).catch(()=>{});}}

export async function run({base=root,launch=options=>chromium.launch(options),io,
  roundRunner=runRound,loginTimeoutMs=120000,holdMs=300000,firstStartAt}={}){
  const controller=new AbortController(),{signal}=controller,rl=io??createInterface({input:process.stdin,output:process.stdout});
  const stop=()=>controller.abort();process.on('SIGINT',stop);
  let browser,session,persistence,cpu,release,mobile,profile,failure=null,stage='configuration',browserChoice=null;
  try{
    release=await acquireLock(join(base,'private'),'mo5trong1');
    const saved=await loadSavedLogin(base),suggested=saved.url??DEFAULT_LINK;
    const entered=await rl.question('Link HTTPS (Enter de giu '+suggested+'): ');
    const target=normalizeTargetUrl(entered,suggested),origin=new URL(target).origin,stored=savedStateFor(saved,target);
    const ledger=await openLedger(base,origin);
    profile=await openMobileIdentity(base);
    browserChoice='chrome';stage='browser-launch';
    console.log('Ho so iPhone #'+profile.machineNumber+': '+profile.model+'; iOS '+profile.iosVersion+'; '+profile.context.viewport.width+'x'+profile.context.viewport.height+'.');
    console.log('Ho so da cap: '+profile.profileId+'. Moi VPS dung mot thu muc VPS rieng.');
    console.log('Giu ho so khi khoi dong lai. Chrome Windows van dung nhan Chromium.');
    browser=(await launchBrowser({launch,selection:'chrome',allowFallback:false,base})).browser;
    stage='browser-context';const settings={...profile.context,serviceWorkers:'block',acceptDownloads:false};let context;
    try{context=await browser.newContext({...settings,...(stored?{storageState:stored}:{})});}
    catch(error){if(!stored)throw error;console.log('Phien luu khong nap duoc; se dang nhap lai.');context=await browser.newContext(settings);}
    stage='browser-page';const page=await context.newPage();
    mobile=await applyMobileProfile(context,page,profile);
    stage='browser-session';session=await createSession(context,page,origin,{targetUrl:target});
    session.deviceProfile=mobile.summary;
    persistence=createLoginPersistence({root:base,context,page,target,restoreStatus:stored?'loaded':saved.status});session.persistence=persistence;
    stage='cpu-helper';cpu=await createCpuBoost({browser});session.cpuBoost=cpu;
    page.on('close',stop);browser.on('disconnected',stop);
    console.log('mo5trong1 IOS 1.2.0: ho so iPhone/Safari; ID that tu chat; toi da 5 API/mot ID/phien.');
    console.log('Tu dang nhap/xac minh tren web. Cho toi da 120 giay sau buoc mo trang.');
    stage='web-navigation';session.startup={navigationStartedAt:Date.now(),navigationMs:null,loginWaitMs:null};const navigationMono=performance.now();
    try{await page.goto(target,{waitUntil:'domcontentloaded',timeout:60000});}
    catch{if(signal.aborted)return {ok:true};console.log('Trang dang tai cham; tiep tuc cho dang nhap.');}
    session.startup.navigationMs=Math.round(performance.now()-navigationMono);
    stage='web-login';const loginMono=performance.now();await waitForLogin(page,{timeoutMs:loginTimeoutMs,cancelled:()=>signal.aborted||session.navigation.failed()});session.startup.loginWaitMs=Math.round(performance.now()-loginMono);
    if(new URL(page.url()).origin!==origin)throw Error('WEB_ORIGIN_CHANGED_USE_FINAL_LINK');
    stage='session-save';await persistence.checkpoint('login');
    void rl.question('Nhan Enter de DUNG: ').then(stop).catch(stop);
    stage='schedule';let first=true,startAt=firstStartAt??nextSlot();
    while(!signal.aborted){
      const endAt=startAt+60000;
      console.log('Hien tai: '+display(Date.now())+' gio Ha Noi.');
      console.log('Phien tiep: '+display(startAt)+'; vao chat: '+display(startAt-15000));
      persistence.setWindow({startAt,endAt});await cpu.schedule(startAt);
      stage='round';const report=await roundRunner(session,{startAt,endAt,knownIds:ledger.known,reserve:ledger.reserve,
        cancelled:()=>signal.aborted,initialWarmup:first});first=false;
      const file=join(base,'reports','mo5trong1-ios-'+startAt+'-'+Date.now()+'.json');await writeJson(file,report);
      console.log('Ket qua: '+report.outcome+'; bao cao '+file);
      if(session.navigation.failed())throw Error('SITE_NAVIGATION_BLOCKED');
      persistence.endWindow();await persistence.checkpoint('after-round',{force:true});
      if(signal.aborted)break;
      await waitUntil(Date.parse(report.finishedAt)+holdMs,signal);if(signal.aborted)break;
      if(!page.isClosed())await session.navigation.home();
      console.log('Da ve trang chu.');startAt=nextSlot(Math.max(startAt,Date.now()));
    }
  }catch(error){if(!signal.aborted){
    failure=startupDiagnostic(error,{stage,selection:browserChoice});failure.release='1.2.0-ios';
    if(profile)failure.deviceProfile=mobileProfileSummary(profile);
    if(session?.navigation){failure.siteNavigation=session.navigation.snapshot();if(session.navigation.failed())failure.errorCode='SITE_NAVIGATION_BLOCKED';}
    console.error('DUNG ['+failure.stage+']: '+failure.errorCode);
    if(session?.connectionTracker)failure.connection={bootstrap:session.connectionTracker.snapshot(),startup:session.startup??null};
    const hint=failure.errorCode==='BROWSER_NOT_FOUND'?'Khong tim thay Google Chrome. Cai Chrome hoac dat chrome.exe trong thu muc chrome-win64 canh chuong trinh.':startupHint(failure.errorCode,failure.stage);if(hint)console.error(hint);
    try{await writeJson(join(base,'reports','startup-error.json'),failure);console.error('Bao cao loi: reports/startup-error.json');}
    catch{console.error('Khong ghi duoc bao cao. Kiem tra quyen ghi thu muc.');}
  }}finally{
    stop();rl.close();process.off('SIGINT',stop);
    if(cpu)await cpu.stop().catch(()=>{});
    if(persistence){await persistence.checkpoint('exit',{force:true}).catch(()=>{});await persistence.finish().catch(()=>{});}
    session?.navigation?.stop();
    await mobile?.stop().catch(()=>{});
    if(browser)await browser.close().catch(()=>{});if(release)await release().catch(()=>{});
  }
  return failure?{ok:false,error:failure}:{ok:true};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const result=await run();if(!result?.ok)process.exitCode=1;}
