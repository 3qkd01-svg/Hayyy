import {chromium} from 'playwright-core';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {acquireLock,writeJson} from './files.mjs';
import {launchBrowser,startupDiagnostic} from './browser-start.mjs';
import {normalizeTargetUrl,waitForLogin,within} from './legacy/startup-link120.mjs';
import {loadSavedLogin,savedStateFor} from './legacy/session-store.mjs';
import {registerFileLogin} from './file-login.mjs';
import {createQuietVerification} from './quiet-verification.mjs';
import {createVision} from './captcha/vision.mjs';
import {applicationUrls} from './app-routes.mjs';
import {saveBrowserLink,saveBrowserState} from './browser-storage.mjs';

const root=fileURLToPath(new URL('./',import.meta.url));
const DEFAULT_LINK='https://oy2kd3ez.wssjdy8.com//mobile/?platfrom=app&device=native#/lottery/48';

export async function runBrowserOnly({base=root,io,launch=options=>chromium.launch(options),
  classifierFactory=createVision,loginTimeoutMs=120000,verificationTimeoutMs=120000,
  pollMs=1000,saveEveryMs=15000,onReady=async()=>{}}={}){
  const controller=new AbortController(),{signal}=controller;
  const stopped=new Promise(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));
  const rl=io??createInterface({input:process.stdin,output:process.stdout}),stop=()=>controller.abort();
  process.on('SIGINT',stop);
  let browser,page,context,gate,login,release,target,origin,saveTask,failure=null,stage='configuration',readySeen=false;
  const report={version:1,build:'dmsol-browser',release:'1.7.2',startedAt:new Date().toISOString(),
    mode:'normal-chrome',features:{imageVerification:true,autoLogin:true,savedSession:true,
      trafficFiltering:false,chatFiltering:false,scheduler:false,envelopeAutomation:false},save:null,
    monitor:{errors:0,lastErrorCode:null}};
  const onSite=()=>{try{return !page.isClosed()&&new URL(page.url()).origin===origin;}catch{return false;}};
  const save=reason=>saveTask??=(saveBrowserState({base,context,page,target,reason})
    .catch(()=>({state:'save-failed',reason})).then(result=>{report.save=result;return result;}).finally(()=>{saveTask=null;}));
  try{
    // Only actual browser use shares the account lock. An idle scheduler has
    // its own lock and does not prevent this separate window from opening.
    release=await acquireLock(join(base,'private'),'dmsol',{mode:'manual-browser'});report.instance=release.info;
    const saved=await loadSavedLogin(base),suggested=saved.url??DEFAULT_LINK;
    const entered=await rl.question('Link HTTPS (Enter de giu '+suggested+'): ');
    target=normalizeTargetUrl(entered,suggested);
    if(new URL(target).pathname.startsWith('/__verify/'))target=applicationUrls(target).waiting;
    origin=new URL(target).origin;
    await saveBrowserLink(base,target);
    void rl.question('Nhan Enter de LUU VA DONG CHROME: ').then(stop).catch(stop);
    await mkdir(join(base,'reports'),{recursive:true,mode:0o700});
    console.log('DMSOL CHROME RIENG 1.7.2: tai trang day du; luu link/phien va tu dang nhap/xac minh.');
    stage='browser-launch';
    browser=(await launchBrowser({selection:'chrome',allowFallback:false,base,
      launch:options=>launch({...options,args:options.args.filter(arg=>arg.startsWith('--dmsol-owner-pid='))})})).browser;
    const stored=savedStateFor(saved,target),settings={viewport:{width:500,height:1200}};
    stage='browser-context';
    try{context=await browser.newContext({...settings,...(stored?{storageState:stored}:{})});}
    catch(error){if(!stored)throw error;context=await browser.newContext(settings);}
    page=await context.newPage();page.on('close',stop);browser.on('disconnected',stop);
    const modelDirectory=process.platform==='win32'&&process.env.LOCALAPPDATA?
      join(process.env.LOCALAPPDATA,'MO5VERIFY','models','clip-6b7c523703ae'):join(base,'.models','base');
    // No native claim dispatcher, request interception, media filter, chat
    // filter, CPU helper, schedule or startup-trial code is installed here.
    gate=createQuietVerification({page,origin,waitingUrl:target,signal,reportDirectory:join(base,'reports'),
      canAct:()=>onSite(),classifierFactory:phaseSignal=>classifierFactory({directory:modelDirectory,signal:phaseSignal})});
    login=registerFileLogin(page,{base,origin,signal,canAct:()=>onSite()&&!gate.busy()});
    stage='web-navigation';
    const navigation=page.goto(target,{waitUntil:'domcontentloaded',timeout:60000})
      .catch(()=>{if(!signal.aborted)console.log('Trang tai cham; giu Chrome de tiep tuc cho.');});
    await Promise.race([navigation,stopped]);
    let lastSave=0;
    while(!signal.aborted&&!page.isClosed()){
      if(!onSite()){readySeen=false;await delay(pollMs);continue;}
      const cancelled=()=>signal.aborted||!onSite();
      try{
        stage='captcha-check';await gate.ensure({deadlineAt:Date.now()+verificationTimeoutMs,waitForVerification:true,cancelled});
        if(cancelled())continue;
        stage='web-login';
        const authenticated=await within(page.evaluate(()=>[true,1].includes(document.querySelector('#app')?.__vue__?.$store?.getters?.['user/loginStatus'])),1000,null);
        if(!authenticated)readySeen=false;
        await waitForLogin(page,{timeoutMs:loginTimeoutMs,cancelled});
        if(cancelled())continue;
        if(!readySeen||Date.now()-lastSave>=saveEveryMs){await save(readySeen?'periodic':'authenticated');lastSave=Date.now();}
        if(!readySeen){readySeen=true;console.log('Da dang nhap. Chrome giu mo de ban su dung.');await onReady({browser,context,page,gate,login});}
      }catch(error){
        if(signal.aborted||page.isClosed())break;
        report.monitor.errors++;report.monitor.lastErrorCode=startupDiagnostic(error,{stage,selection:'chrome'}).errorCode;
        if(error.message==='LOGIN_TIMEOUT')console.log('Chua xac nhan dang nhap; van giu Chrome va tiep tuc theo doi.');
      }
      await delay(pollMs);
    }
  }catch(error){if(!signal.aborted){
    failure=startupDiagnostic(error,{stage,selection:'chrome'});failure.build='dmsol-browser';failure.release='1.7.2';
    console.error('DUNG ['+failure.stage+']: '+failure.errorCode);
    if(failure.errorCode==='INSTANCE_ALREADY_RUNNING')console.error('Chrome DMSOL dang duoc dung boi PID '+failure.lock?.ownerPid+'. Dung bang Enter hoac STOP-TAT-CA.cmd.');
    if(failure.errorCode==='INSTANCE_LOCK_INVALID')console.error('Tep khoa khong doc duoc. Chay STOP-TAT-CA.cmd de kiem tra va don khoa.');
    try{await writeJson(join(base,'reports','browser-only-startup-error.json'),failure);}catch{}
  }}finally{
    stop();login?.stop();if(gate){report.captcha=gate.snapshot();await gate.stop().catch(()=>{});}
    if(page&&context&&target)await save('exit');
    if(login)report.login=login.snapshot();report.finishedAt=new Date().toISOString();report.outcome=failure?'startup-error':'closed';
    try{await writeJson(join(base,'reports','browser-only-'+Date.now()+'.json'),report);}catch{}
    if(browser)await browser.close().catch(()=>{});
    if(release)await release().catch(()=>{});rl.close();process.off('SIGINT',stop);
  }
  return failure?{ok:false,error:failure}:{ok:true};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const result=await runBrowserOnly();if(!result.ok)process.exitCode=1;}
