import {chromium} from 'playwright-core';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {launchBrowser,localErrorCode} from './browser-start.mjs';
import {readJson,writeJson} from './files.mjs';
import {createVision} from './vision.mjs';
import {watchVerification} from './watcher.mjs';

export const DEFAULT_LINK='https://oy2kd3ez.wssjdy8.com/mobile/?platfrom=app&device=native#/chatRoom?firstBackPath=%2Flottery%2F32';
const defaultBase=fileURLToPath(new URL('./',import.meta.url));
const safeCodes=new Set(['INVALID_LINK','STOPPED','MODEL_MISSING_OR_UNVERIFIED','MODEL_SOURCE_INVALID','MODEL_INTEGRITY_FAILED']);
export async function run({base=defaultBase,io,launch=options=>chromium.launch(options),visionFactory=createVision,modelDirectory}={}){
  const rl=io??createInterface({input:process.stdin,output:process.stdout}),controller=new AbortController();
  const stop=()=>controller.abort();let end;const stopped=new Promise(r=>{end=r;});controller.signal.addEventListener('abort',end,{once:true});
  process.on('SIGINT',stop);let browser,classifier,watcher,timer,stage='configuration',failure=null;
  const report={version:1,build:'mo5verify-test',release:'0.1.0',startedAt:Date.now(),targetOrigin:null,model:null,readiness:{app:false,login:false,chat:false},verification:null,navigationFailures:[],error:null};
  const reportDir=join(base,'reports'),reportFile=join(reportDir,'verify-test-'+Date.now()+'-'+randomUUID().slice(0,8)+'.json');
  try{
    await mkdir(reportDir,{recursive:true,mode:0o700});
    let suggested=DEFAULT_LINK;try{const saved=await readJson(join(base,'private','link.json'));if(typeof saved.url==='string')suggested=saved.url;}catch{}
    const answer=await rl.question('Link HTTPS (Enter de giu '+suggested+'): ',{signal:controller.signal});let target;
    try{target=new URL(String(answer).trim()||suggested);if(target.protocol!=='https:'||target.username||target.password)throw Error();}catch{throw Error('INVALID_LINK');}
    report.targetOrigin=target.origin;await writeJson(join(base,'private','link.json'),{url:target.href});
    console.log('MO5VERIFY TEST 0.1.0: thu rieng CAPTCHA; khong tu mo hong bao.');
    console.log('Lan dau tai khoang 156 MB mo hinh; cac lan sau kiem tra va dung lai tep da tai.');
    void rl.question('Nhan Enter de DUNG va ghi bao cao: ',{signal:controller.signal}).then(stop).catch(stop);
    stage='model';const modelStarted=performance.now();
    const directory=modelDirectory??(process.platform==='win32'&&process.env.LOCALAPPDATA?join(process.env.LOCALAPPDATA,'MO5VERIFY','models','clip-'+ '6b7c523703ae'):join(base,'models'));
    classifier=await visionFactory({directory,signal:controller.signal});
    report.model={name:classifier.source?.model??null,revision:classifier.source?.revision??null,loadMs:Math.round(performance.now()-modelStarted)};
    if(controller.signal.aborted)throw Error('STOPPED');
    stage='browser-launch';browser=(await launchBrowser({launch,selection:'chrome',allowFallback:false,base})).browser;
    const context=await browser.newContext({viewport:{width:400,height:900},serviceWorkers:'block',acceptDownloads:false,ignoreHTTPSErrors:false});
    const page=await context.newPage();page.on('close',stop);browser.on('disconnected',stop);
    page.on('requestfailed',request=>{try{if(request.isNavigationRequest()&&request.frame()===page.mainFrame()){
      report.navigationFailures.push({at:Date.now(),code:request.failure()?.errorText?.match(/ERR_[A-Z_]+/)?.[0]??'NETWORK_ERROR'});
      if(report.navigationFailures.length>12)report.navigationFailures.shift();}}catch{}});
    watcher=watchVerification({page,origin:target.origin,classifier,reportDirectory:reportDir});
    stage='navigation';await page.goto(target.href,{waitUntil:'domcontentloaded',timeout:30000}).catch(()=>{console.log('Trang dang tai cham/loi ket noi; xem thong bao tren Chrome.');});
    let checking=false,requestedChat=false;
    timer=setInterval(()=>{
      if(checking||controller.signal.aborted)return;checking=true;
      void page.evaluate(origin=>{
        if(location.origin!==origin)return {app:false,login:false,chat:false};
        const root=document.querySelector('#app')?.__vue__,login=root?.$store?.getters?.['user/loginStatus'];
        const queue=root?[root]:[],seen=new Set();let chat=false;
        while(queue.length&&seen.size<700){const item=queue.pop();if(!item||seen.has(item))continue;seen.add(item);
          if(typeof item.getChatGrabred==='function'&&'redPackDetail' in item){chat=true;break;}queue.push(...(item.$children??[]));}
        return {app:!!root,login:login===true||login===1,chat};
      },target.origin).then(async state=>{
        report.readiness=state;
        if(state.login&&!requestedChat){requestedChat=true;await page.evaluate(()=>{location.hash='#/chatRoom';});console.log('Da dang nhap: dang vao phong chat.');}
      }).catch(()=>{}).finally(()=>{checking=false;});
    },1000);
    stage='observing';console.log('Tu dang nhap neu can. Bo nhan dang se xu ly CAPTCHA ro rang; anh mo ho can ban chon thu cong.');
    await stopped;
  }catch(error){if(!controller.signal.aborted&&error.message!=='STOPPED'){
    failure=safeCodes.has(error.message)?error.message:stage==='browser-launch'?localErrorCode(error,stage):stage==='model'?'MODEL_RUNTIME_OR_DOWNLOAD_FAILED':'LOCAL_TEST_ERROR';
    report.error={stage,code:failure,nativeCode:typeof error.code==='string'&&/^[A-Z0-9_]+$/.test(error.code)?error.code:null};console.error('DUNG: '+failure);
  }}finally{
    stop();clearInterval(timer);if(watcher){await watcher.stop();report.verification=watcher.snapshot();}
    await browser?.close().catch(()=>{});await classifier?.dispose().catch(()=>{});
    report.finishedAt=Date.now();
    report.outcome=report.verification?.cleared?'application-reached':report.verification?.phase==='manual-required'?'manual-required':report.navigationFailures.length?'navigation-error':report.verification?.observed?'verification-not-completed':'verification-not-observed';
    try{await writeJson(reportFile,report);console.log('Bao cao: '+reportFile);}catch{console.error('Khong ghi duoc bao cao.');}
    rl.close();process.off('SIGINT',stop);
  }
  return {ok:!failure,report,reportFile};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const result=await run();if(!result.ok)process.exitCode=1;}
