import {chromium} from 'playwright-core';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {nextSlot,display,openLedger} from './core.mjs';
import {writeJson,acquireLock} from './files.mjs';
import {createSession,runRound} from './api-session.mjs';
import {normalizeTargetUrl,waitForLogin} from './legacy/startup-link120.mjs';
import {loadSavedLogin,savedStateFor,createLoginPersistence} from './legacy/session-store.mjs';
import {createCpuBoost} from './legacy/cpu-boost.mjs';
import {launchBrowser,startupDiagnostic,startupHint} from './browser-start.mjs';
import {createQuietVerification} from './quiet-verification.mjs';
import {createVision} from './captcha/vision.mjs';
import {CHAT_LEAD_MS,RELOAD_LEAD_MS,WAITING_HASH} from './round-preparation.mjs';
import {applicationUrls} from './app-routes.mjs';
import {registerFileLogin} from './file-login.mjs';
import {browserOpenAt,waitForBrowserOpen,prepareVisionAssets} from './launch-schedule.mjs';

const root=fileURLToPath(new URL('./',import.meta.url));
export const DEFAULT_LINK='https://oy2kd3ez.wssjdy8.com//mobile/?platfrom=app&device=native#/lottery/48';
export const VIEWPORT={width:500,height:1200};
export async function returnToWaiting(session,{signal}={}){
  const report={requestedAt:new Date().toISOString(),state:'checking-application',reloaded:false};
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
  classifierFactory=createVision,assetPreparer=prepareVisionAssets,waitForOpen=waitForBrowserOpen,
  openImmediately=process.env.DMSOL_OPEN_NOW==='1'}={}){
  const controller=new AbortController(),{signal}=controller,rl=io??createInterface({input:process.stdin,output:process.stdout});
  const stop=()=>controller.abort();process.on('SIGINT',stop);
  let browser,session,persistence,cpu,release,failure=null,stage='configuration',closingBrowser=false;
  async function closeCycle(){
    closingBrowser=true;
    session?.fileLogin?.stop();
    if(cpu)await cpu.stop().catch(()=>{});
    if(session?.captcha)await session.captcha.stop().catch(()=>{});
    if(persistence){await persistence.checkpoint('exit',{force:true}).catch(()=>{});await persistence.finish().catch(()=>{});}
    session?.navigation?.stop();
    if(browser)await browser.close().catch(()=>{});
    browser=null;session=null;persistence=null;cpu=null;
  }
  function diagnostic(error){
    const data=startupDiagnostic(error,{stage,selection:'chrome'});data.build='dmsol';data.release='dmsol-1.5.0';
    if(error.message==='STARTUP_DEADLINE')data.errorCode='STARTUP_DEADLINE';
    if(error.message==='CAPTCHA_OR_APP_NOT_READY'){data.stage='captcha-check';data.errorCode=error.message;}
    if(session?.fileLogin)data.login=session.fileLogin.snapshot();
    if(session?.captcha)data.captcha=session.captcha.snapshot();
    if(session?.navigation){data.siteNavigation=session.navigation.snapshot();if(session.navigation.failed())data.errorCode='SITE_NAVIGATION_BLOCKED';}
    if(session?.connectionTracker)data.connection={bootstrap:session.connectionTracker.snapshot(),startup:session.startup??null};
    return data;
  }
  try{
    release=await acquireLock(join(base,'private'),'dmsol');
    const saved=await loadSavedLogin(base),suggested=saved.url??DEFAULT_LINK;
    const entered=await rl.question('Link HTTPS (Enter de giu '+suggested+'): ');
    const link=new URL(normalizeTargetUrl(entered,suggested));link.hash=WAITING_HASH;
    const routes=applicationUrls(link.href),target=routes.waiting,origin=link.origin;
    const ledger=await openLedger(base,origin);
    void rl.question('Nhan Enter de DUNG: ').then(stop).catch(stop);
    await mkdir(join(base,'reports'),{recursive:true,mode:0o700});
    const modelDirectory=process.platform==='win32'&&process.env.LOCALAPPDATA?
      join(process.env.LOCALAPPDATA,'MO5VERIFY','models','clip-6b7c523703ae'):join(base,'.models','base');
    console.log('DMSOL 1.5.0: Chrome 500x1200; bo MO5 1.1.1 gui toi da 5 API/cung ID.');
    console.log('HH:53:00 mo Chrome, xac minh/login -> loto48; HH:59:00 F5 tai loto48; HH:59:50 vao chat.');
    console.log('Sau HH:01:00: ghi ket qua, luu phien va dong Chrome. Giu cua so lenh de doi phien sau.');
    console.log('Chuan bi tep mo hinh truoc khi hen Chrome. Tep da duoc kiem tra se dung lai.');
    stage='captcha-assets';
    try{await assetPreparer({directory:modelDirectory,signal});}
    catch(error){if(signal.aborted)return {ok:true};console.log('Tep mo hinh chua san sang; bo xac minh se thu lai khi mo Chrome.');}
    if(signal.aborted)return {ok:true};
    let startAt=firstStartAt??nextSlot(),firstCycle=true;
    while(!signal.aborted){
      stage='schedule';let browserSchedule;
      console.log('Hien tai: '+display(Date.now())+' gio Ha Noi.');
      console.log('Phien: '+display(startAt)+'; mo Chrome: '+display(browserOpenAt(startAt))+
        '; F5 loto48: '+display(startAt-RELOAD_LEAD_MS)+'; vao chat: '+display(startAt-CHAT_LEAD_MS));
      if(firstCycle&&openImmediately)browserSchedule={mode:'immediate',slotAt:startAt,scheduledAt:browserOpenAt(startAt),state:'opening-now',requestedAt:Date.now()};
      else browserSchedule=await waitForOpen({startAt,cancelled:()=>signal.aborted});
      if(signal.aborted||browserSchedule.state==='stopped')break;
      if(browserSchedule.state==='missed-slot'){console.log('Da lo moc gio; chuyen sang phien ke tiep.');startAt=nextSlot();continue;}
      firstCycle=false;closingBrowser=false;
      let report=null,file=null,cycleFailure=null;
      const endAt=startAt+60000,loginDeadline=startAt-CHAT_LEAD_MS;
      const startupStopped=()=>signal.aborted||session?.navigation?.failed()||Date.now()>=loginDeadline;
      const checkStartup=()=>{if(signal.aborted)throw Error('STOPPED');if(Date.now()>=loginDeadline)throw Error('STARTUP_DEADLINE');};
      try{
        const currentSaved=await loadSavedLogin(base),stored=savedStateFor(currentSaved,target);
        stage='browser-launch';browser=(await launchBrowser({launch,selection:'chrome',allowFallback:false,base})).browser;
        browserSchedule.openedAt=Date.now();const thisBrowser=browser;
        stage='browser-context';const settings={viewport:{...VIEWPORT},serviceWorkers:'block',acceptDownloads:false,ignoreHTTPSErrors:false};let context;
        try{context=await browser.newContext({...settings,...(stored?{storageState:stored}:{})});}
        catch(error){if(!stored)throw error;console.log('Phien luu khong nap duoc; se dang nhap lai.');context=await browser.newContext(settings);}
        stage='browser-page';const page=await context.newPage();
        stage='browser-session';session=await createSession(context,page,origin,{targetUrl:target});const live=session;
        persistence=createLoginPersistence({root:base,context,page,target,restoreStatus:stored?'loaded':currentSaved.status});live.persistence=persistence;
        cpu=await createCpuBoost({browser,enabled:false});live.cpuBoost=cpu;live.loginCutoffAt=loginDeadline;
        page.on('close',()=>{if(!closingBrowser&&session===live)stop();});
        thisBrowser.on('disconnected',()=>{if(!closingBrowser&&browser===thisBrowser)stop();});
        live.captcha=createQuietVerification({page,origin,waitingUrl:target,signal,reportDirectory:join(base,'reports'),
          canAct:()=>!live.active||live.active.navigationRestoreAllowed?.()!==false,
          classifierFactory:phaseSignal=>classifierFactory({directory:modelDirectory,signal:phaseSignal})});
        live.fileLogin=registerFileLogin(page,{base,origin,signal,
          canAct:()=>!live.quietMode&&!live.navigation.failed()&&!live.captcha.busy(),latestAt:()=>live.loginCutoffAt??Infinity});
        console.log('Da mo Chrome. Doc dang-nhap.txt neu can; khoi phuc phien da luu truoc.');
        stage='captcha-model';await live.captcha.prepare();checkStartup();
        stage='web-navigation';live.startup={navigationStartedAt:Date.now(),navigationMs:null,loginWaitMs:null,browserSchedule};
        const navigationMono=performance.now();
        try{await page.goto(routes.home,{waitUntil:'domcontentloaded',timeout:Math.max(1,Math.min(60000,loginDeadline-Date.now()))});}
        catch{checkStartup();console.log('Trang dang tai cham; tiep tuc cho ung dung.');}
        live.startup.navigationMs=Math.round(performance.now()-navigationMono);checkStartup();
        stage='captcha-check';
        await live.captcha.ensure({deadlineAt:Math.min(Date.now()+captchaTimeoutMs,loginDeadline),waitForVerification:true,cancelled:startupStopped});checkStartup();
        stage='web-login';const loginMono=performance.now();
        await waitForLogin(page,{timeoutMs:Math.max(1,Math.min(loginTimeoutMs,loginDeadline-Date.now())),cancelled:startupStopped});checkStartup();
        live.startup.loginWaitMs=Math.round(performance.now()-loginMono);
        if(new URL(page.url()).origin!==origin)throw Error('WEB_ORIGIN_CHANGED_USE_FINAL_LINK');
        stage='waiting-room';await live.navigation.home();
        stage='session-save';await persistence.checkpoint('login');
        persistence.setWindow({startAt,endAt});await cpu.schedule(startAt);
        stage='round';report=await roundRunner(live,{startAt,endAt,knownIds:ledger.known,reserve:ledger.reserve,cancelled:()=>signal.aborted});
        report.login=live.fileLogin.snapshot();report.browserSchedule=browserSchedule;
        file=join(base,'reports','dmsol-'+startAt+'-'+Date.now()+'.json');await writeJson(file,report);
        console.log('Ket qua: '+report.outcome+'; bao cao '+file);
        if(live.navigation.failed())throw Error('SITE_NAVIGATION_BLOCKED');
        persistence.endWindow();await persistence.checkpoint('after-round',{force:true});
        report.postRound={requestedAt:new Date().toISOString(),state:'closing-browser',reloaded:false};
        // Do not start another verification/model cycle after minute01 when
        // this browser is about to close. Save its state and use a fresh one.
        if(!signal.aborted&&!page.isClosed()){
          const waiting=await live.navigation.home();
          report.postRound.waitingRoom=waiting&&new URL(page.url()).hash===WAITING_HASH;
        }
      }catch(error){
        if(!signal.aborted){
          cycleFailure=diagnostic(error);
          if(['captcha-check','web-login','waiting-room'].includes(stage)&&Date.now()>=loginDeadline)cycleFailure.errorCode='STARTUP_DEADLINE';
          if(['STARTUP_DEADLINE','LOGIN_TIMEOUT','CAPTCHA_OR_APP_NOT_READY'].includes(cycleFailure.errorCode)){
            cycleFailure.browserSchedule=browserSchedule;cycleFailure.slotAt=startAt;
            await writeJson(join(base,'reports','startup-error.json'),cycleFailure);
            await writeJson(join(base,'reports','dmsol-startup-'+startAt+'-'+Date.now()+'.json'),cycleFailure);
            console.log('Phien chua san sang: '+cycleFailure.errorCode+'. Dong Chrome va doi phien ke tiep.');
          }else{failure=cycleFailure;throw error;}
        }
      }finally{
        await closeCycle();
        if(report&&file){report.postRound??={reloaded:false};report.postRound.state='browser-closed';
          report.postRound.closedAt=new Date().toISOString();await writeJson(file,report);}
      }
      if(signal.aborted)break;
      startAt=nextSlot(Math.max(startAt,Date.now()));
    }
  }catch(error){if(!signal.aborted){
    failure??=diagnostic(error);console.error('DUNG ['+failure.stage+']: '+failure.errorCode);
    const hint=failure.errorCode==='BROWSER_NOT_FOUND'?'Khong tim thay Google Chrome. Cai Chrome hoac dat chrome.exe canh chuong trinh.':startupHint(failure.errorCode,failure.stage);if(hint)console.error(hint);
    try{await writeJson(join(base,'reports','startup-error.json'),failure);console.error('Bao cao loi: reports/startup-error.json');}catch{}
  }}finally{
    stop();rl.close();process.off('SIGINT',stop);await closeCycle();if(release)await release().catch(()=>{});
  }
  return failure?{ok:false,error:failure}:{ok:true};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const result=await run();if(!result?.ok)process.exitCode=1;}
