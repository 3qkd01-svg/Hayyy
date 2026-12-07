import {chromium} from 'playwright-core';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdir} from 'node:fs/promises';
import {nextSlot,display,openLedger} from './core.mjs';
import {writeJson,acquireLock} from './files.mjs';
import {createSession,runRound} from './session.mjs';
import {normalizeTargetUrl,waitForLogin} from './legacy/startup-link120.mjs';
import {loadSavedLogin,savedStateFor,createLoginPersistence} from './legacy/session-store.mjs';
import {createCpuBoost} from './legacy/cpu-boost.mjs';
import {launchBrowser,startupDiagnostic,startupHint} from './browser-start.mjs';
import {createCaptchaGate} from './manual-verification-gate.mjs';
import {CHAT_LEAD_MS,RELOAD_LEAD_MS,WAITING_HASH} from './round-preparation.mjs';
import {applicationUrls} from './app-routes.mjs';
import {readLinkFile,registerFileLogin} from './file-login.mjs';

const root=fileURLToPath(new URL('./',import.meta.url));
export const DEFAULT_LINK='https://oy2kd3ez.wssjdy8.com//mobile/?platfrom=app&device=native#/lottery/48';
export const VIEWPORT={width:400,height:900};
async function waitUntil(at,signal){while(Date.now()<at){if(signal.aborted)return;await delay(Math.max(1,Math.min(500,at-Date.now())),undefined,{signal}).catch(()=>{});}}

export async function run({base=root,launch=options=>chromium.launch(options),io,
  roundRunner=runRound,loginTimeoutMs=120000,captchaTimeoutMs=120000,holdMs=300000,firstStartAt,
  classifierFactory=()=>null}={}){
  const controller=new AbortController(),{signal}=controller,rl=io??createInterface({input:process.stdin,output:process.stdout});
  const stop=()=>controller.abort();process.on('SIGINT',stop);
  let browser,session,persistence,cpu,release,failure=null,stage='configuration',browserChoice=null;
  try{
    release=await acquireLock(join(base,'private'),'mo5trong1');
    const saved=await loadSavedLogin(base),suggested=saved.url??DEFAULT_LINK;
    const fileLink=await readLinkFile(base);
    if(fileLink.url)console.log('Dung link tu link.txt; sua link co hieu luc o lan khoi dong tiep theo.');
    else if(!['missing','empty'].includes(fileLink.status))console.log('link.txt chua hop le; nhap link theo cach cu.');
    const entered=fileLink.url??await rl.question('Link HTTPS (Enter de giu '+suggested+'): ');
    const link=new URL(normalizeTargetUrl(entered,suggested));link.hash=WAITING_HASH;
    const routes=applicationUrls(link.href),target=routes.waiting,origin=link.origin,stored=savedStateFor(saved,target);
    const ledger=await openLedger(base,origin);
    browserChoice='chrome';stage='browser-launch';
    console.log('Tu dong dung Google Chrome; khung trang 400x900.');
    browser=(await launchBrowser({launch,selection:'chrome',allowFallback:false,base})).browser;
    stage='browser-context';const settings={viewport:{...VIEWPORT},serviceWorkers:'block',acceptDownloads:false,ignoreHTTPSErrors:false};let context;
    try{context=await browser.newContext({...settings,...(stored?{storageState:stored}:{})});}
    catch(error){if(!stored)throw error;console.log('Phien luu khong nap duoc; se dang nhap lai.');context=await browser.newContext(settings);}
    stage='browser-page';const page=await context.newPage();
    stage='browser-session';session=await createSession(context,page,origin,{targetUrl:target});
    persistence=createLoginPersistence({root:base,context,page,target,restoreStatus:stored?'loaded':saved.status});session.persistence=persistence;
    stage='cpu-helper';cpu=await createCpuBoost({browser});session.cpuBoost=cpu;
    page.on('close',stop);browser.on('disconnected',stop);
    void rl.question('Nhan Enter de DUNG: ').then(stop).catch(stop);
    await mkdir(join(base,'reports'),{recursive:true,mode:0o700});
    const modelDirectory=process.platform==='win32'&&process.env.LOCALAPPDATA?
      join(process.env.LOCALAPPDATA,'MO5VERIFY','models','clip-6b7c523703ae'):join(base,'.models','base');
    session.captcha=createCaptchaGate({page,origin,waitingUrl:target,signal,reportDirectory:join(base,'reports'),
      canAct:()=>!session.active||session.active.navigationRestoreAllowed?.()!==false,
      classifierFactory:()=>classifierFactory({directory:modelDirectory,signal})});
    session.fileLogin=registerFileLogin(page,{base,origin,signal,canAct:()=>session.captcha.safe()&&(!session.active||session.active.navigationRestoreAllowed?.()!==false)});
    console.log('Tai khoan tu tai-khoan.txt: tep thieu/trong thi dang nhap nhu cu; khong tu doi mien khi gap xac minh.');
    console.log('mo5trong1 1.5.0 + NETWORK475 MANUAL: Chrome; 400x900; ID that tu chat; toi da 5 API/mot ID/phien.');
    console.log('Nhan tin som: tu bat khi chat da xac nhan; gui sau khi kiem tra ID va luu trang thai.');
    console.log('Khi cho: moi 5 phut vao chat 5 giay roi ve loto48. Dung chu ky tu phut55.');
    console.log('Phut 55 tai lai; HH:59:50 vao chat. Gap [475]/CAPTCHA: tam dung, cho xac minh thu cong.');
    console.log('CAPTCHA thu cong: khong nap mo hinh, khong tu chon anh, khong tu F5.');
    console.log('Chi xac nhan dung hop loi [475] mot lan de mo trang xac minh; khong bam hop thoai khac.');
    if(signal.aborted)return {ok:true};
    await writeJson(join(base,'reports','vision-startup.json'),{version:1,at:new Date().toISOString(),model:session.captcha.snapshot().model});
    console.log('Tu dang nhap/OTP/CAPTCHA tren Chrome. Neu thieu /mobile/, mo lai link. Cho login 120 giay sau khi trang san sang.');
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
      report.fileLogin=session.fileLogin.snapshot();
      const file=join(base,'reports','mo5trong1-ketnoi-'+startAt+'-'+Date.now()+'.json');await writeJson(file,report);
      console.log('Ket qua: '+report.outcome+'; bao cao '+file);
      if(session.navigation.failed())throw Error('SITE_NAVIGATION_BLOCKED');
      persistence.endWindow();await persistence.checkpoint('after-round',{force:true});
      if(signal.aborted)break;
      await waitUntil(Date.parse(report.finishedAt)+holdMs,signal);if(signal.aborted)break;
      if(!page.isClosed()&&session.captcha.safe())await session.navigation.home();
      console.log(session.captcha.busy()?'Dang cho xac minh; chua tu chuyen phong.':'Da ve phong cho /lottery/48.');startAt=nextSlot(Math.max(startAt,Date.now()));
    }
  }catch(error){if(!signal.aborted){
    failure=startupDiagnostic(error,{stage,selection:browserChoice});failure.release='1.5.0-ketnoi-captcha';
    if(error.message==='CAPTCHA_OR_APP_NOT_READY'){failure.stage='captcha-check';failure.errorCode='CAPTCHA_OR_APP_NOT_READY';}
    if(session?.captcha)failure.captcha=session.captcha.snapshot();
    if(session?.fileLogin)failure.fileLogin=session.fileLogin.snapshot();
    if(session?.navigation){failure.siteNavigation=session.navigation.snapshot();if(session.navigation.failed())failure.errorCode='SITE_NAVIGATION_BLOCKED';}
    console.error('DUNG ['+failure.stage+']: '+failure.errorCode);
    if(session?.connectionTracker)failure.connection={bootstrap:session.connectionTracker.snapshot(),startup:session.startup??null};
    const hint=failure.errorCode==='BROWSER_NOT_FOUND'?'Khong tim thay Google Chrome. Cai Chrome hoac dat chrome.exe trong thu muc chrome-win64 canh chuong trinh.':startupHint(failure.errorCode,failure.stage);if(hint)console.error(hint);
    try{await writeJson(join(base,'reports','startup-error.json'),failure);console.error('Bao cao loi: reports/startup-error.json');}
    catch{console.error('Khong ghi duoc bao cao. Kiem tra quyen ghi thu muc.');}
  }}finally{
    stop();rl.close();process.off('SIGINT',stop);
    if(cpu)await cpu.stop().catch(()=>{});
    if(session?.captcha)await session.captcha.stop().catch(()=>{});
    if(persistence){await persistence.checkpoint('exit',{force:true}).catch(()=>{});await persistence.finish().catch(()=>{});}
    session?.navigation?.stop();
    if(browser)await browser.close().catch(()=>{});if(release)await release().catch(()=>{});
  }
  return failure?{ok:false,error:failure}:{ok:true};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const result=await run();if(!result?.ok)process.exitCode=1;}
