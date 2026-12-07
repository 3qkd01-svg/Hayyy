import {chromium} from 'playwright-core';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdir,lstat,readFile} from 'node:fs/promises';
import {nextSlot,display} from './core.mjs';
import {writeJson,acquireLock} from './files.mjs';
import {createSession,runRound,HOME_LEAD_MS} from './ui-session.mjs';
import {normalizeTargetUrl,waitForLogin,within} from './legacy/startup-link120.mjs';
import {loadSavedLogin,savedStateFor,createLoginPersistence} from './legacy/session-store.mjs';
import {createCpuBoost} from './legacy/cpu-boost.mjs';
import {launchBrowser,startupDiagnostic,startupHint} from './browser-start.mjs';
import {createVerificationGate} from './verification.mjs';
import {RELOAD_LEAD_MS} from './legacy/scheduled-reload.mjs';
import {applicationUrls} from './app-routes.mjs';

const root=fileURLToPath(new URL('./',import.meta.url));
export const DEFAULT_LINK='https://oy2kd3ez.wssjdy8.com//mobile/?platfrom=app&device=native#/';
export const VIEWPORT={width:400,height:900};
async function waitUntil(at,signal){while(Date.now()<at){if(signal.aborted)return;await delay(Math.max(1,Math.min(500,at-Date.now())),undefined,{signal}).catch(()=>{});}}

export async function run({base=root,launch=options=>chromium.launch(options),io,
  roundRunner=runRound,loginTimeoutMs=120000,verificationTimeoutMs=120000,holdMs=300000,firstStartAt}={}){
  const controller=new AbortController(),{signal}=controller,rl=io??createInterface({input:process.stdin,output:process.stdout});
  const stop=()=>controller.abort();process.on('SIGINT',stop);
  let browser,session,persistence,cpu,release,failure=null,stage='configuration',browserChoice=null;
  try{
    release=await acquireLock(join(base,'private'),'dm-ui5-trangchu');
    let saved=await loadSavedLogin(base);
    if(!saved.url){
      const source=(await rl.question('Thu muc DM UI5 cu de doc link/phien (Enter de dang nhap moi): ')).trim().replace(/^"(.*)"$/,'$1');
      if(source)saved=await loadSavedLogin(source);
    }
    const suggested=saved.url??DEFAULT_LINK;
    const entered=await rl.question('Link HTTPS (Enter de giu '+suggested+'): ');
    const link=new URL(normalizeTargetUrl(entered,suggested));link.hash='#/';
    const routes=applicationUrls(link.href),target=routes.home,origin=link.origin,stored=savedStateFor(saved,target);
    const selectorFile=join(base,'redbag-selector.txt');
    const selectorInfo=await lstat(selectorFile).catch(()=>null);
    const selector=selectorInfo?.isFile()&&selectorInfo.size<=4096?(await readFile(selectorFile,'utf8')).trim():'';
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
    session.captcha=createVerificationGate({page,origin,waitingUrl:target,signal});
    console.log('DM UI5 TRANG CHU: 400x900. Tai lai phut 55, cho popup tai #/, bam nut Mo mot lan.');
    console.log('Tu dang nhap tren Chrome. Neu co xac minh, hay hoan tat tren trang.');
    stage='web-navigation';session.startup={navigationStartedAt:Date.now(),navigationMs:null,loginWaitMs:null};const navigationMono=performance.now();
    try{await page.goto(routes.home,{waitUntil:'domcontentloaded',timeout:60000});}
    catch{if(signal.aborted)return {ok:true};console.log('Trang dang tai cham; tiep tuc cho dang nhap.');}
    session.startup.navigationMs=Math.round(performance.now()-navigationMono);
    stage='captcha-check';await session.captcha.ensure({deadlineAt:Date.now()+verificationTimeoutMs,waitForVerification:true,cancelled:()=>signal.aborted||session.navigation.failed()});
    stage='web-login';const loginMono=performance.now();await waitForLogin(page,{timeoutMs:loginTimeoutMs,cancelled:()=>signal.aborted||session.navigation.failed()});session.startup.loginWaitMs=Math.round(performance.now()-loginMono);
    if(new URL(page.url()).origin!==origin)throw Error('WEB_ORIGIN_CHANGED_USE_FINAL_LINK');
    stage='waiting-room';await session.navigation.home();
    stage='session-save';await persistence.checkpoint('login');
    stage='schedule';let startAt=firstStartAt??nextSlot(Date.now()-60000);
    while(!signal.aborted){
      const endAt=startAt+60000;
      console.log('Hien tai: '+display(Date.now())+' gio Ha Noi.');
      console.log('Phien tiep: '+display(startAt)+'; tai lai: '+display(startAt-RELOAD_LEAD_MS)+'; quan sat trang chu: '+display(startAt-HOME_LEAD_MS));
      persistence.setWindow({startAt,endAt});await cpu.schedule(startAt);
      stage='round';const report=await roundRunner(session,{startAt,endAt,selector,cancelled:()=>signal.aborted});
      const file=join(base,'reports','dm-ui5-trangchu-'+startAt+'-'+Date.now()+'.json');await writeJson(file,report);
      console.log('Ket qua: '+report.outcome+'; bao cao '+file);
      if(session.navigation.failed())throw Error('SITE_NAVIGATION_BLOCKED');
      persistence.endWindow();await persistence.checkpoint('after-round',{force:true});
      if(signal.aborted)break;
      await waitUntil(Date.parse(report.finishedAt)+holdMs,signal);if(signal.aborted)break;
      if(!page.isClosed()&&session.captcha.safe()&&await within(session.navigation.home().catch(()=>false),2000,false))
        console.log('Da ve trang chu.');
      startAt=nextSlot(Math.max(startAt,Date.now()));
    }
  }catch(error){if(!signal.aborted){
    failure=startupDiagnostic(error,{stage,selection:browserChoice});failure.release='1.2.5-home.1';failure.build='dm-ui5-trangchu';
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
    if(session?.captcha)await session.captcha.stop().catch(()=>{});
    if(persistence){await persistence.checkpoint('exit',{force:true}).catch(()=>{});await persistence.finish().catch(()=>{});}
    session?.navigation?.stop();
    if(browser)await browser.close().catch(()=>{});if(release)await release().catch(()=>{});
  }
  return failure?{ok:false,error:failure}:{ok:true};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const result=await run();if(!result?.ok)process.exitCode=1;}
