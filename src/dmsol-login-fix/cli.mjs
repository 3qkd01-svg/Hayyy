import {chromium} from 'playwright-core';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {nextSlot,display,openLedger} from './core.mjs';
import {writeJson,acquireLock} from './files.mjs';
import {createSession,runRound} from './ui-session.mjs';
import {normalizeTargetUrl,waitForLogin} from './legacy/startup-link120.mjs';
import {loadSavedLogin,savedStateFor,createLoginPersistence} from './legacy/session-store.mjs';
import {createCpuBoost} from './legacy/cpu-boost.mjs';
import {launchBrowser,startupDiagnostic,startupHint} from './browser-start.mjs';
import {createQuietVerification} from './quiet-verification.mjs';
import {createVision} from './captcha/vision.mjs';
import {CHAT_LEAD_MS,RELOAD_LEAD_MS,WAITING_HASH} from './round-preparation.mjs';
import {applicationUrls} from './app-routes.mjs';
import {registerFileLogin} from './file-login.mjs';

const root=fileURLToPath(new URL('./',import.meta.url));
export const DEFAULT_LINK='https://oy2kd3ez.wssjdy8.com//mobile/?platfrom=app&device=native#/lottery/48';
export const VIEWPORT={width:500,height:1200};
export async function returnToWaiting(session,{signal,timeoutMs=15000}={}){
  const report={requestedAt:new Date().toISOString(),state:'reloading',reloadFailure:null};
  const resume=await session.captcha?.pauseNavigation();
  try{await session.page.reload({waitUntil:'domcontentloaded',timeout:timeoutMs});}
  catch{report.reloadFailure='RELOAD_FAILED_OR_TIMEOUT';}
  finally{resume?.();}
  if(signal?.aborted||session.page.isClosed()){report.state='stopped';return report;}
  try{
    await session.captcha?.ensure({deadlineAt:Date.now()+120000,waitForVerification:true,cancelled:()=>!!signal?.aborted});
    if(signal?.aborted){report.state='stopped';return report;}
    if(session.fileLogin)await waitForLogin(session.page,{timeoutMs:120000,cancelled:()=>!!signal?.aborted});
    const okay=await session.navigation.home();
    report.state=okay&&new URL(session.page.url()).hash===WAITING_HASH?'waiting-room':'not-ready';
  }catch{report.state='not-ready';}
  report.finishedAt=new Date().toISOString();return report;
}

export async function run({base=root,launch=options=>chromium.launch(options),io,
  roundRunner=runRound,loginTimeoutMs=120000,captchaTimeoutMs=120000,firstStartAt,
  classifierFactory=createVision}={}){
  const controller=new AbortController(),{signal}=controller,rl=io??createInterface({input:process.stdin,output:process.stdout});
  const stop=()=>controller.abort();process.on('SIGINT',stop);
  let browser,session,persistence,cpu,release,failure=null,stage='configuration',browserChoice=null;
  try{
    release=await acquireLock(join(base,'private'),'dmsol');
    const saved=await loadSavedLogin(base),suggested=saved.url??DEFAULT_LINK;
    const entered=await rl.question('Link HTTPS (Enter de giu '+suggested+'): ');
    const link=new URL(normalizeTargetUrl(entered,suggested));link.hash=WAITING_HASH;
    const routes=applicationUrls(link.href),target=routes.waiting,origin=link.origin,stored=savedStateFor(saved,target);
    const ledger=await openLedger(base,origin);
    browserChoice='chrome';stage='browser-launch';
    console.log('DMSOL: tu dong dung Google Chrome; khung trang 500x1200.');
    browser=(await launchBrowser({launch,selection:'chrome',allowFallback:false,base})).browser;
    stage='browser-context';const settings={viewport:{...VIEWPORT},serviceWorkers:'block',acceptDownloads:false,ignoreHTTPSErrors:false};let context;
    try{context=await browser.newContext({...settings,...(stored?{storageState:stored}:{})});}
    catch(error){if(!stored)throw error;console.log('Phien luu khong nap duoc; se dang nhap lai.');context=await browser.newContext(settings);}
    stage='browser-page';const page=await context.newPage();
    stage='browser-session';session=await createSession(context,page,origin,{targetUrl:target});
    persistence=createLoginPersistence({root:base,context,page,target,restoreStatus:stored?'loaded':saved.status});session.persistence=persistence;
    stage='cpu-helper';cpu=await createCpuBoost({browser,enabled:false});session.cpuBoost=cpu;
    page.on('close',stop);browser.on('disconnected',stop);
    void rl.question('Nhan Enter de DUNG: ').then(stop).catch(stop);
    await mkdir(join(base,'reports'),{recursive:true,mode:0o700});
    const modelDirectory=process.platform==='win32'&&process.env.LOCALAPPDATA?
      join(process.env.LOCALAPPDATA,'MO5VERIFY','models','clip-6b7c523703ae'):join(base,'.models','base');
    session.captcha=createQuietVerification({page,origin,waitingUrl:target,signal,reportDirectory:join(base,'reports'),
      canAct:()=>!session.active||session.active.navigationRestoreAllowed?.()!==false,
      classifierFactory:phaseSignal=>classifierFactory({directory:modelDirectory,signal:phaseSignal})});
    session.fileLogin=registerFileLogin(page,{base,origin,signal,
      canAct:()=>!session.quietMode&&!session.navigation.failed()&&!session.captcha.busy(),
      latestAt:()=>session.loginCutoffAt??Infinity});
    console.log('DMSOL 1.2.1: Chrome; 500x1200; redbag 100ms; bam redbag va Mo MOT lan.');
    console.log('dang-nhap.txt: dong 1 tai khoan, dong 2 mat khau. Thieu/trong tep thi dang nhap thu cong.');
    console.log('Phut 57 tai lai/kiem tra xac minh. 59:50 vao chat va tam dung tac vu nen den 01:00.');
    console.log('Chuan bi mo hinh: khoang 156 MB co ban + 434 MB bo sung lan dau; tep hop le duoc dung lai.');
    stage='captcha-model';await session.captcha.prepare();if(signal.aborted)return {ok:true};
    console.log('Tu dang nhap/xac minh tren web. Cho toi da 120 giay sau buoc mo trang.');
    stage='web-navigation';session.startup={navigationStartedAt:Date.now(),navigationMs:null,loginWaitMs:null};const navigationMono=performance.now();
    try{await page.goto(routes.home,{waitUntil:'domcontentloaded',timeout:60000});}
    catch{if(signal.aborted)return {ok:true};console.log('Trang dang tai cham; tiep tuc cho dang nhap.');}
    session.startup.navigationMs=Math.round(performance.now()-navigationMono);
    stage='captcha-check';await session.captcha.ensure({deadlineAt:Date.now()+captchaTimeoutMs,waitForVerification:true,cancelled:()=>signal.aborted||session.navigation.failed()});
    stage='web-login';const loginMono=performance.now();await waitForLogin(page,{timeoutMs:loginTimeoutMs,cancelled:()=>signal.aborted||session.navigation.failed()});session.startup.loginWaitMs=Math.round(performance.now()-loginMono);
    if(new URL(page.url()).origin!==origin)throw Error('WEB_ORIGIN_CHANGED_USE_FINAL_LINK');
    stage='waiting-room';await session.navigation.home();
    stage='session-save';await persistence.checkpoint('login');
    stage='schedule';let first=true,startAt=firstStartAt??nextSlot();
    while(!signal.aborted){
      const endAt=startAt+60000;
      console.log('Hien tai: '+display(Date.now())+' gio Ha Noi.');
      console.log('Phien tiep: '+display(startAt)+'; tai lai: '+display(startAt-RELOAD_LEAD_MS)+'; vao chat: '+display(startAt-CHAT_LEAD_MS));
      persistence.setWindow({startAt,endAt});await cpu.schedule(startAt);
      stage='round';const report=await roundRunner(session,{startAt,endAt,knownIds:ledger.known,reserve:ledger.reserve,
        cancelled:()=>signal.aborted,initialWarmup:first});first=false;
      report.login=session.fileLogin.snapshot();
      const file=join(base,'reports','dmsol-'+startAt+'-'+Date.now()+'.json');await writeJson(file,report);
      console.log('Ket qua: '+report.outcome+'; bao cao '+file);
      if(session.navigation.failed())throw Error('SITE_NAVIGATION_BLOCKED');
      persistence.endWindow();await persistence.checkpoint('after-round',{force:true});
      if(signal.aborted)break;
      report.postRound=await returnToWaiting(session,{signal});await writeJson(file,report);
      await persistence.checkpoint('after-refresh',{force:true});
      console.log('Sau phien: '+report.postRound.state+'; phong cho /lottery/48.');startAt=nextSlot(Math.max(startAt,Date.now()));
    }
  }catch(error){if(!signal.aborted){
    failure=startupDiagnostic(error,{stage,selection:browserChoice});failure.build='dmsol';failure.release='dmsol-1.2.1';
    if(session?.fileLogin)failure.login=session.fileLogin.snapshot();
    if(error.message==='CAPTCHA_OR_APP_NOT_READY'){failure.stage='captcha-check';failure.errorCode='CAPTCHA_OR_APP_NOT_READY';}
    if(session?.captcha)failure.captcha=session.captcha.snapshot();
    if(session?.navigation){failure.siteNavigation=session.navigation.snapshot();if(session.navigation.failed())failure.errorCode='SITE_NAVIGATION_BLOCKED';}
    console.error('DUNG ['+failure.stage+']: '+failure.errorCode);
    if(session?.connectionTracker)failure.connection={bootstrap:session.connectionTracker.snapshot(),startup:session.startup??null};
    const hint=failure.errorCode==='BROWSER_NOT_FOUND'?'Khong tim thay Google Chrome. Cai Chrome hoac dat chrome.exe trong thu muc chrome-win64 canh chuong trinh.':startupHint(failure.errorCode,failure.stage);if(hint)console.error(hint);
    try{await writeJson(join(base,'reports','startup-error.json'),failure);console.error('Bao cao loi: reports/startup-error.json');}
    catch{console.error('Khong ghi duoc bao cao. Kiem tra quyen ghi thu muc.');}
  }}finally{
    stop();rl.close();process.off('SIGINT',stop);
    if(cpu)await cpu.stop().catch(()=>{});
    session?.fileLogin?.stop();
    if(session?.captcha)await session.captcha.stop().catch(()=>{});
    if(persistence){await persistence.checkpoint('exit',{force:true}).catch(()=>{});await persistence.finish().catch(()=>{});}
    session?.navigation?.stop();
    if(browser)await browser.close().catch(()=>{});if(release)await release().catch(()=>{});
  }
  return failure?{ok:false,error:failure}:{ok:true};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const result=await run();if(!result?.ok)process.exitCode=1;}
