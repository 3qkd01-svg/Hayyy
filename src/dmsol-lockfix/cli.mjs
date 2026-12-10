import {chromium} from 'playwright-core';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {nextSlot,display,openLedger} from './core.mjs';
import {writeJson,acquireLock} from './files.mjs';
import {waitForBrowserLock} from './instance-lock.mjs';
import {createSession,runRound} from './api-session.mjs';
import {normalizeTargetUrl,waitForLogin} from './legacy/startup-link120.mjs';
import {loadSavedLogin,savedStateFor,createLoginPersistence} from './legacy/session-store.mjs';
import {createCpuBoost} from './legacy/cpu-boost.mjs';
import {launchBrowser,startupDiagnostic,startupHint} from './browser-start.mjs';
import {createQuietVerification} from './quiet-verification.mjs';
import {createVision} from './captcha/vision.mjs';
import {CHAT_LEAD_MS,RELOAD_LEAD_MS,WAITING_HASH} from './round-preparation.mjs';
import {applicationUrls,verificationEntryUrl} from './app-routes.mjs';
import {registerFileLogin} from './file-login.mjs';
import {browserOpenAt,waitForBrowserOpen,prepareVisionAssets} from './launch-schedule.mjs';
import {chatThenWaiting,createStepRecorder,runStartupTrial,visitApplicationRoute,visitChat} from './preparation.mjs';
import {createHourlySchedule} from './hourly-schedule.mjs';
import {createSession as createStart2Session, runRound as runStart2Round} from './start2-ui-session.mjs';
import {createSession as createStart2ApiSession, runRound as runStart2ApiRound} from './start2-api/api-session.mjs';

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
  openImmediately=process.env.DMSOL_OPEN_NOW==='1',startupTrial=process.env.DMSOL_SKIP_TRIAL!=='1',
  trialRunner=runStartupTrial,trialGapMs=2000,trialTimeoutMs=900000,
  eightMinuteRound=process.argv.includes('--eight-minute-round'),
  hourlySchedule=process.argv.includes('--hourly-start2'),
  start2Ui=process.argv.includes('--start2-ui'),
  start2Api=process.argv.includes('--start2-api')}={}){
  if(start2Api&&roundRunner===runRound)roundRunner=runStart2ApiRound;
  else if(start2Ui&&roundRunner===runRound)roundRunner=runStart2Round;
  const sessionFactory=start2Api?createStart2ApiSession:start2Ui?createStart2Session:createSession;
  const roundMinutes=hourlySchedule||eightMinuteRound?8:1;
  const hourly=hourlySchedule?createHourlySchedule():null;
  const openingAt=hourly?hourly.openAt:browserOpenAt;
  const waitToOpen=hourly&&waitForOpen===waitForBrowserOpen?hourly.waitForOpen:waitForOpen;
  const controller=new AbortController(),{signal}=controller,rl=io??createInterface({input:process.stdin,output:process.stdout});
  const stop=()=>controller.abort();process.on('SIGINT',stop);
  let browser,session,persistence,cpu,release,browserRelease,failure=null,stage='configuration',closingBrowser=false,dayMonitor;
  async function closeCycle(){
    closingBrowser=true;
    session?.fileLogin?.stop();
    if(cpu)await cpu.stop().catch(()=>{});
    if(session?.captcha)await session.captcha.stop().catch(()=>{});
    if(persistence){await persistence.checkpoint('exit',{force:true}).catch(()=>{});await persistence.finish().catch(()=>{});}
    session?.navigation?.stop();
    if(browser)await browser.close().catch(()=>{});
    browser=null;session=null;persistence=null;cpu=null;
    if(browserRelease){await browserRelease();browserRelease=null;}
  }
  function diagnostic(error){
    const data=startupDiagnostic(error,{stage,selection:'chrome'});data.build='dmsol';data.release='dmsol-1.7.2';
    if(error.message==='STARTUP_DEADLINE')data.errorCode='STARTUP_DEADLINE';
    if(error.message==='CAPTCHA_OR_APP_NOT_READY'){data.stage='captcha-check';data.errorCode=error.message;}
    if(session?.fileLogin)data.login=session.fileLogin.snapshot();
    if(session?.captcha)data.captcha=session.captcha.snapshot();
    if(session?.navigation){data.siteNavigation=session.navigation.snapshot();if(session.navigation.failed())data.errorCode='SITE_NAVIGATION_BLOCKED';}
    if(session?.connectionTracker)data.connection={bootstrap:session.connectionTracker.snapshot(),startup:session.startup??null};
    return data;
  }
  try{
    if(hourly){
      if(Date.now()>=hourly.stopAt){console.log('Da qua 22:10 gio Ha Noi. Lich hom nay da ket thuc.');return {ok:true};}
      dayMonitor=setInterval(()=>{if(Date.now()>=hourly.stopAt)stop();},250);
    }
    release=await acquireLock(join(base,'private'),'dmsol-scheduler',{mode:'scheduler'});
    const saved=await loadSavedLogin(base),suggested=saved.url??DEFAULT_LINK;
    const entered=await rl.question('Link HTTPS (Enter de giu '+suggested+'): ',hourly?{signal}:undefined);
    const link=new URL(normalizeTargetUrl(entered,suggested));link.hash=WAITING_HASH;
    const routes=applicationUrls(link.href),target=routes.waiting,origin=link.origin,entryUrl=verificationEntryUrl(target);
    const ledger=await openLedger(base,origin,{hourly:hourlySchedule});
    void rl.question('Nhan Enter de DUNG: ').then(stop).catch(stop);
    await mkdir(join(base,'reports'),{recursive:true,mode:0o700});
    const modelDirectory=process.platform==='win32'&&process.env.LOCALAPPDATA?
      join(process.env.LOCALAPPDATA,'MO5VERIFY','models','clip-6b7c523703ae'):join(base,'.models','base');
    console.log(start2Api?'START2: red ID that tu chat -> toi da 2 API/cung ID, mot dot/phien; F5 loto48 moi45 giay khi chua co tin hieu.':
      start2Ui?'START2: Chrome 500x1200; bam bieu tuong va nut Mo mot lan; F5 loto48 moi45 giay khi chua co bao.':
      'DMSOL 1.7.2: Chrome 500x1200; bo MO5 1.1.1 gui toi da 5 API/cung ID.');
    console.log('HH:'+(hourly?'50':'53')+':00 mo /__verify/check tren mien da luu -> xac minh/login -> chat -> loto48.');
    console.log('HH:59:00 F5 tai loto48; HH:59:50 vao chat.');
    console.log((hourly?'50':'53')+':00 sau xac minh/login: vao chat mot lan roi tro ve loto48 neu chua den 59:50.');
    if(hourly)console.log('Moi gio mot phien: 10/11/12/13/14/15/16/17/18/19/20/21/22. Dung luc 22:10 gio Ha Noi.');
    if(startupTrial)console.log(hourly?'Trong khung phien: vao lich that ngay. Ngoai khung: thu truy cap roi dong Chrome; tu chuyen sang lich khi den phut50.':
      'Truoc lich that: thu luong truy cap NGAY, moi buoc cach 2 giay; KHONG gui API mo that.');
    console.log('Sau HH:'+String(roundMinutes).padStart(2,'0')+':00: ghi ket qua, luu phien va dong Chrome. Giu cua so lenh de doi phien sau.');
    console.log('Chuan bi tep mo hinh truoc khi hen Chrome. Tep da duoc kiem tra se dung lai.');
    stage='captcha-assets';
    try{await assetPreparer({directory:modelDirectory,signal});}
    catch(error){if(signal.aborted)return {ok:true};console.log('Tep mo hinh chua san sang; bo xac minh se thu lai khi mo Chrome.');}
    if(signal.aborted)return {ok:true};
    let startAt=firstStartAt??(hourly?hourly.next():nextSlot()),firstCycle=true,trialPending=startupTrial,completedSlot=-Infinity;
    while(!signal.aborted){
      stage='schedule';let browserSchedule;
      if(hourly){
        const current=hourly.current();
        if(trialPending&&current!==null&&current>completedSlot)trialPending=false;
        startAt=hourly.next(Date.now(),completedSlot);
        if(startAt===null){
          if(trialPending&&Date.now()<hourly.stopAt)startAt=hourly.slots.at(-1);
          else{await hourly.waitUntil(hourly.stopAt,{cancelled:()=>signal.aborted});break;}
        }
      }
      const isTrial=trialPending;
      console.log('Hien tai: '+display(Date.now())+' gio Ha Noi.');
      if(isTrial)console.log('PHIEN THU: mo ngay, kiem tra tung buoc; khong nhan li xi that.');
      else console.log('Phien: '+display(startAt)+'; mo Chrome: '+display(openingAt(startAt))+
        '; F5 loto48: '+display(startAt-RELOAD_LEAD_MS)+'; vao chat: '+display(startAt-CHAT_LEAD_MS));
      if(isTrial){trialPending=false;browserSchedule={mode:'startup-trial',slotAt:null,scheduledAt:null,state:'opening-now',requestedAt:Date.now()};}
      else if(!hourly&&firstCycle&&openImmediately)browserSchedule={mode:'immediate',slotAt:startAt,scheduledAt:openingAt(startAt),state:'opening-now',requestedAt:Date.now()};
      else browserSchedule=await waitToOpen({startAt,cancelled:()=>signal.aborted});
      if(signal.aborted||browserSchedule.state==='stopped')break;
      if(browserSchedule.state==='missed-slot'){console.log('Da lo moc gio; chuyen sang phien ke tiep.');
        if(hourly)completedSlot=startAt;else startAt=nextSlot();continue;}
      if(!isTrial)firstCycle=false;closingBrowser=false;
      let report=null,file=null,cycleFailure=null;
      const endAt=startAt+roundMinutes*60000;
      const loginDeadline=isTrial?(hourly?hourly.trialDeadline(Date.now(),trialTimeoutMs):Date.now()+trialTimeoutMs):
        hourly?endAt:startAt-CHAT_LEAD_MS;
      const startupStopped=()=>signal.aborted||session?.navigation?.failed()||Date.now()>=loginDeadline;
      const checkStartup=()=>{if(signal.aborted)throw Error('STOPPED');if(Date.now()>=loginDeadline)throw Error('STARTUP_DEADLINE');};
      const recorder=createStepRecorder({gapMs:isTrial?trialGapMs:0,deadlineAt:loginDeadline,cancelled:startupStopped});
      try{
        stage='browser-lock';browserRelease=await waitForBrowserLock(join(base,'private'),{deadlineAt:loginDeadline,cancelled:()=>signal.aborted,
          onBusy:owner=>console.log('Chrome cua DMSOL dang mo (PID '+owner.ownerPid+'). Dang cho luu/dong Chrome rieng de tiep tuc lich.')});
        const currentSaved=await loadSavedLogin(base),stored=savedStateFor(currentSaved,target);
        stage='browser-launch';browser=(await launchBrowser({launch,selection:'chrome',allowFallback:false,base})).browser;
        browserSchedule.openedAt=Date.now();const thisBrowser=browser;
        stage='browser-context';const settings={viewport:{...VIEWPORT},serviceWorkers:'block',acceptDownloads:false,ignoreHTTPSErrors:false};let context;
        try{context=await browser.newContext({...settings,...(stored?{storageState:stored}:{})});}
        catch(error){if(!stored)throw error;console.log('Phien luu khong nap duoc; se dang nhap lai.');context=await browser.newContext(settings);}
        stage='browser-page';const page=await context.newPage();
        stage='browser-session';session=await sessionFactory(context,page,origin,{targetUrl:target});const live=session;
        live.hourlySchedule=hourlySchedule;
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
        stage='web-navigation';live.startup={navigationStartedAt:Date.now(),navigationMs:null,loginWaitMs:null,browserSchedule,
          entryPath:'/__verify/check',applicationReachedAt:null};
        const navigationMono=performance.now();
        try{await page.goto(entryUrl,{waitUntil:'domcontentloaded',timeout:Math.max(1,Math.min(60000,loginDeadline-Date.now()))});}
        catch{checkStartup();console.log('Trang dang tai cham; tiep tuc cho ung dung.');}
        live.startup.navigationMs=Math.round(performance.now()-navigationMono);checkStartup();
        await recorder.completed('verification-link-opened');
        stage='captcha-check';
        await live.captcha.ensure({deadlineAt:Math.min(Date.now()+captchaTimeoutMs,loginDeadline),waitForVerification:true,cancelled:startupStopped});checkStartup();
        live.startup.applicationReachedAt=Date.now();
        stage='web-login';const loginMono=performance.now();
        const authenticated=await page.evaluate(()=>{const flag=document.querySelector('#app')?.__vue__?.$store?.getters?.['user/loginStatus'];return flag===true||flag===1;});
        if(!authenticated){
          await visitApplicationRoute(live,routes.home,{deadlineAt:loginDeadline,cancelled:startupStopped});
          await live.captcha.ensure({deadlineAt:loginDeadline,cancelled:startupStopped});
          await recorder.completed('login-home-entered');
        }
        await waitForLogin(page,{timeoutMs:Math.max(1,Math.min(loginTimeoutMs,loginDeadline-Date.now())),cancelled:startupStopped});checkStartup();
        live.startup.loginWaitMs=Math.round(performance.now()-loginMono);
        await recorder.completed('verification-login-checked');
        if(new URL(page.url()).origin!==origin)throw Error('WEB_ORIGIN_CHANGED_USE_FINAL_LINK');
        stage='waiting-room';let preflight;
        if(hourly&&!isTrial){
          preflight=await visitChat(live,{deadlineAt:loginDeadline,cancelled:startupStopped});
          await recorder.completed('preflight-chat-visited',preflight);
          if(Date.now()<startAt-CHAT_LEAD_MS){
            await visitApplicationRoute(live,routes.waiting,{deadlineAt:loginDeadline,cancelled:startupStopped});
            await recorder.completed('preflight-lottery-waiting');
          }
        }else preflight=await chatThenWaiting(live,{deadlineAt:loginDeadline,cancelled:startupStopped,recorder});
        if(!isTrial&&!preflight.roomMounted)throw Error('CHAT_NOT_READY');
        stage='session-save';await persistence.checkpoint('login');
        if(isTrial){
          stage='trial';report=await trialRunner(live,{preflight,recorder,deadlineAt:loginDeadline,cancelled:startupStopped,loginTimeoutMs});
        }else{
          persistence.setWindow({startAt,endAt});await cpu.schedule(startAt);
          stage='round';report=await roundRunner(live,{startAt,endAt,knownIds:ledger.known,reserve:ledger.reserve,cancelled:()=>signal.aborted});
        }
        if(!isTrial){report.roundMinutes=roundMinutes;if(hourly)report.scheduleMode='hourly-50';}
        report.login=live.fileLogin.snapshot();report.browserSchedule=browserSchedule;report.preflight=preflight;report.browserLock=browserRelease.info;
        const prefix=isTrial?'dmsol-trial':'dmsol-'+startAt;
        file=join(base,'reports',prefix+'-'+Date.now()+'.json');await writeJson(file,report);
        console.log('Ket qua: '+report.outcome+'; bao cao '+file);
        if(live.navigation.failed())throw Error('SITE_NAVIGATION_BLOCKED');
        persistence.endWindow();await persistence.checkpoint('after-round',{force:true});
        report.postRound={requestedAt:new Date().toISOString(),state:'closing-browser',reloaded:false};
        // Do not start another verification/model cycle after the round when
        // this browser is about to close. Save its state and use a fresh one.
        if(!isTrial&&!signal.aborted&&!page.isClosed()){
          const waiting=await live.navigation.home();
          report.postRound.waitingRoom=waiting&&new URL(page.url()).hash===WAITING_HASH;
        }
      }catch(error){
        if(!signal.aborted){
          cycleFailure=diagnostic(error);
          if(hourly&&isTrial&&Date.now()>=loginDeadline)cycleFailure.errorCode='STARTUP_DEADLINE';
          if(['captcha-check','web-login','waiting-room'].includes(stage)&&Date.now()>=loginDeadline)cycleFailure.errorCode='STARTUP_DEADLINE';
          if(['STARTUP_DEADLINE','LOGIN_TIMEOUT','CAPTCHA_OR_APP_NOT_READY','CHAT_NOT_READY'].includes(cycleFailure.errorCode)){
            cycleFailure.browserSchedule=browserSchedule;cycleFailure.slotAt=isTrial?null:startAt;cycleFailure.trialOnly=isTrial;
            await writeJson(join(base,'reports','startup-error.json'),cycleFailure);
            await writeJson(join(base,'reports',(isTrial?'dmsol-trial-error':'dmsol-startup-'+startAt)+'-'+Date.now()+'.json'),cycleFailure);
            console.log('Phien chua san sang: '+cycleFailure.errorCode+'. Dong Chrome va doi phien ke tiep.');
          }else{failure=cycleFailure;throw error;}
        }
      }finally{
        await closeCycle();
        if(report&&file){report.postRound??={reloaded:false};report.postRound.state='browser-closed';
          report.postRound.closedAt=new Date().toISOString();await writeJson(file,report);}
      }
      if(signal.aborted)break;
      if(isTrial)console.log('Da dong phien thu. Chuyen sang lich Chrome '+(hourly?'50':'53')+':00.');
      if(hourly){if(!isTrial)completedSlot=startAt;}
      else{
        startAt=isTrial?(firstStartAt??nextSlot()):nextSlot(Math.max(startAt,Date.now()));
        if(isTrial&&!firstStartAt&&!openImmediately&&browserOpenAt(startAt)<Date.now())startAt=nextSlot(startAt);
      }
    }
  }catch(error){if(!signal.aborted){
    failure??=diagnostic(error);console.error('DUNG ['+failure.stage+']: '+failure.errorCode);
    const hint=failure.errorCode==='BROWSER_NOT_FOUND'?'Khong tim thay Google Chrome. Cai Chrome hoac dat chrome.exe canh chuong trinh.':startupHint(failure.errorCode,failure.stage);if(hint)console.error(hint);
    try{await writeJson(join(base,'reports','startup-error.json'),failure);console.error('Bao cao loi: reports/startup-error.json');}catch{}
  }}finally{
    stop();clearInterval(dayMonitor);rl.close();process.off('SIGINT',stop);await closeCycle();if(release)await release().catch(()=>{});
  }
  return failure?{ok:false,error:failure}:{ok:true};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const result=process.argv.includes('--start4')
    ?await (await import('./start4/cli.mjs')).run({base:root})
    :process.argv.includes('--start3')
      ?await (await import('./start3/cli.mjs')).run({base:root})
      :await run();
  if(!result?.ok)process.exitCode=1;
}
