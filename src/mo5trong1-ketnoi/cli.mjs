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

const root=fileURLToPath(new URL('./',import.meta.url));
async function waitUntil(at,signal){while(Date.now()<at){if(signal.aborted)return;await delay(Math.max(1,Math.min(500,at-Date.now())),undefined,{signal}).catch(()=>{});}}

export async function run({base=root,launch=options=>chromium.launch(options),io,
  roundRunner=runRound,loginTimeoutMs=120000,holdMs=300000,firstStartAt}={}){
  const controller=new AbortController(),{signal}=controller,rl=io??createInterface({input:process.stdin,output:process.stdout});
  const stop=()=>controller.abort();process.on('SIGINT',stop);
  let browser,session,persistence,cpu,release,failure=null,stage='configuration',browserChoice=null;
  try{
    release=await acquireLock(join(base,'private'),'mo5trong1');
    const saved=await loadSavedLogin(base),suggested=saved.url??'';
    const entered=await rl.question(suggested?'Link HTTPS (Enter='+suggested+'): ':'Nhap link HTTPS trang web: ');
    const target=normalizeTargetUrl(entered,suggested),origin=new URL(target).origin,stored=savedStateFor(saved,target);
    const ledger=await openLedger(base,origin);
    stage='browser-choice';
    const choice=(await rl.question('Trinh duyet 1=Edge, 2=Chrome, 3=chon tep EXE [1]: ')).trim();
    if(!['','1','2','3'].includes(choice))throw Error('BROWSER_EXE_INVALID');
    browserChoice=choice==='3'?'custom':choice==='2'?'chrome':'msedge';
    const open=path=>launchBrowser({launch,selection:browserChoice,base,executablePath:path});
    const path=browserChoice==='custom'?await rl.question('Duong dan day du den chrome.exe/msedge.exe: '):undefined;
    stage='browser-launch';
    try{const opened=await open(path);browser=opened.browser;browserChoice=opened.selection;}
    catch(error){
      if(error.message!=='BROWSER_NOT_FOUND'||browserChoice==='custom')throw error;
      console.log(startupHint(error.message,stage));
      const path=(await rl.question('Duong dan tep EXE (Enter de dung): ')).trim();if(!path)throw error;
      browserChoice='custom';browser=(await open(path)).browser;
    }
    stage='browser-context';const settings={viewport:null,serviceWorkers:'block',acceptDownloads:false};let context;
    try{context=await browser.newContext({...settings,...(stored?{storageState:stored}:{})});}
    catch(error){if(!stored)throw error;console.log('Phien luu khong nap duoc; se dang nhap lai.');context=await browser.newContext(settings);}
    stage='browser-page';const page=await context.newPage();
    stage='browser-session';session=await createSession(context,page,origin);
    persistence=createLoginPersistence({root:base,context,page,target,restoreStatus:stored?'loaded':saved.status});session.persistence=persistence;
    stage='cpu-helper';cpu=await createCpuBoost({browser});session.cpuBoost=cpu;
    page.on('close',stop);browser.on('disconnected',stop);
    console.log('mo5trong1 KET NOI 1.1.0: 1 tab; ID that tu chat; toi da 5 API dong thoi cho mot ID moi phien.');
    console.log('Tu dang nhap/xac minh tren web. Cho toi da 120 giay sau buoc mo trang.');
    stage='web-navigation';session.startup={navigationStartedAt:Date.now(),navigationMs:null,loginWaitMs:null};const navigationMono=performance.now();
    try{await page.goto(target,{waitUntil:'domcontentloaded',timeout:60000});}
    catch{if(signal.aborted)return {ok:true};console.log('Trang dang tai cham; tiep tuc cho dang nhap.');}
    session.startup.navigationMs=Math.round(performance.now()-navigationMono);
    stage='web-login';const loginMono=performance.now();await waitForLogin(page,{timeoutMs:loginTimeoutMs,cancelled:()=>signal.aborted});session.startup.loginWaitMs=Math.round(performance.now()-loginMono);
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
      const file=join(base,'reports','mo5trong1-ketnoi-'+startAt+'-'+Date.now()+'.json');await writeJson(file,report);
      console.log('Ket qua: '+report.outcome+'; bao cao '+file);
      persistence.endWindow();await persistence.checkpoint('after-round',{force:true});
      if(signal.aborted)break;
      await waitUntil(Date.parse(report.finishedAt)+holdMs,signal);if(signal.aborted)break;
      if(!page.isClosed())await page.evaluate(()=>{location.hash='#/';});
      console.log('Da ve trang chu.');startAt=nextSlot(Math.max(startAt,Date.now()));
    }
  }catch(error){if(!signal.aborted){
    failure=startupDiagnostic(error,{stage,selection:browserChoice});failure.release='1.1.0-ketnoi';console.error('DUNG ['+failure.stage+']: '+failure.errorCode);
    if(session?.connectionTracker)failure.connection={bootstrap:session.connectionTracker.snapshot(),startup:session.startup??null};
    const hint=startupHint(failure.errorCode,failure.stage);if(hint)console.error(hint);
    try{await writeJson(join(base,'reports','startup-error.json'),failure);console.error('Bao cao loi: reports/startup-error.json');}
    catch{console.error('Khong ghi duoc bao cao. Kiem tra quyen ghi thu muc.');}
  }}finally{
    stop();rl.close();process.off('SIGINT',stop);
    if(cpu)await cpu.stop().catch(()=>{});
    if(persistence){await persistence.checkpoint('exit',{force:true}).catch(()=>{});await persistence.finish().catch(()=>{});}
    if(browser)await browser.close().catch(()=>{});if(release)await release().catch(()=>{});
  }
  return failure?{ok:false,error:failure}:{ok:true};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const result=await run();if(!result?.ok)process.exitCode=1;}
