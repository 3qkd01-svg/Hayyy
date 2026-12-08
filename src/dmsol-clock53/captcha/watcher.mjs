import {createHash} from 'node:crypto';
import {targetFromText,targetSelection,multiViewSelection,MATCH_POLICY} from './selection.mjs';
import {onApplicationPath} from '../app-routes.mjs';

// Never retain arbitrary exception messages: inference/Playwright exceptions
// may contain paths, URLs or page content. Only these categories enter reports.
export function verificationFailure(error, phase) {
  const message = typeof error?.message === 'string' ? error.message : '';
  if (message === 'STOPPED' || error?.name === 'AbortError') return {code:'STOPPED',stage:phase,retryable:false};
  if (['MODEL_UNAVAILABLE','ERR_DLOPEN_FAILED','MODULE_NOT_FOUND','ERR_MODULE_NOT_FOUND'].includes(error?.code) ||
      ['MODEL_UNAVAILABLE','ERR_DLOPEN_FAILED'].includes(message) ||
      /onnxruntime_binding|DLL initialization|dynamic link library|Unable to find.*backend|no available backend/i.test(message))
    return {code:'MODEL_RUNTIME_UNAVAILABLE',stage:phase,retryable:false};
  if (error?.name === 'TimeoutError') return {code:'FLOW_TIMEOUT',stage:phase,retryable:true};
  if (/Execution context was destroyed|Cannot find context|frame was detached|navigation.*interrupted/i.test(message))
    return {code:'PAGE_CHANGED',stage:phase,retryable:true};
  if (['INVALID_IMAGE_BATCH','UNSUPPORTED_CHALLENGE_IMAGE'].includes(message) || /unsupported image|corrupt.*image|Input buffer/i.test(message))
    return {code:'IMAGE_DECODE_FAILED',stage:phase,retryable:true};
  if (['ECONNRESET','ETIMEDOUT','ENOTFOUND','EAI_AGAIN','UND_ERR_CONNECT_TIMEOUT'].includes(error?.code))
    return {code:'TRANSIENT_NETWORK_ERROR',stage:phase,retryable:true};
  return {code:'VERIFICATION_FLOW_ERROR',stage:phase,retryable:true};
}

export function retryDelayFromHeader(value){
  if(!value)return 0;
  if(/^\d+$/.test(value))return Number(value)*1000;
  const at=Date.parse(value);return Number.isFinite(at)?Math.max(0,at-Date.now()):0;
}

export async function captureChallenge(page,origin){
  try{const url=new URL(page.url());if(url.origin!==origin||!url.pathname.startsWith('/__verify/'))return null;}catch{return null;}
  const value=await page.evaluate(()=>{
    if(document.readyState!=='complete')return null;
    const button=document.querySelector('#submit-btn'),header=document.querySelector('h3');
    const wrappers=[...document.querySelectorAll('.imgs-container .img-wrapper')];
    if(!button||!header||wrappers.length!==6||!button.getClientRects().length)return null;
    if(wrappers.some(w=>{const image=w.querySelector('img.img');return !image||!image.complete||image.naturalWidth<1||image.naturalHeight<1;}))return null;
    return {text:header.textContent,disabled:button.disabled,
      images:wrappers.map(w=>w.querySelector('img.img')?.getAttribute('src')),
      ids:wrappers.map(w=>w.querySelector('img.img')?.getAttribute('data-id')),
      selected:wrappers.flatMap((w,i)=>w.classList.contains('selected')?[i]:[])};
  }).catch(()=>null);
  if(!value||value.images.some(v=>typeof v!=='string'||!v.startsWith('data:image/')))return null;
  return {...value,fingerprint:createHash('sha256').update(JSON.stringify([value.text,value.images,value.ids])).digest('hex')};
}

export function watchVerification({page,origin,classifier,reportDirectory,log=console.log,pollMs=500,maxSubmissions=1,
  resumeUrl=null,resumeDelayMs=500,retryChallenges=false,retryDelayMs=5000,retryMaxDelayMs=5000,
  submissionTimeoutMs=15000,challengeTimeoutMs=15000,documentLoadTimeoutMs=30000,canAct=()=>true,initialRetryAt=0,
  screenshot=async file=>page.locator('.imgs-container').screenshot({path:file,timeout:1000,animations:'disabled'})}={}){
  let stopped=false,busy=null,seen=null,manual=false,pending=null,pendingAt=0,programRequestUntil=0,resumeAt=0,retry=null,missingSince=Date.now(),ownedSelection=null;
  let documentMethod='GET',documentRequest=null,documentRequestedAt=0;
  const submitted=new Set();
  let resumeTarget=null;try{const value=new URL(resumeUrl);if(value.origin===origin&&!value.pathname.startsWith('/__verify/'))resumeTarget=value;}catch{}
  const report={version:4,observed:0,attempts:0,requests:0,automaticRequests:0,pageRequests:0,resumeAttempts:0,flowErrors:0,lastFlowError:null,
    retryUntilCleared:retryChallenges,retries:0,challengeReloads:0,f5Reloads:0,loadTimeouts:0,nextRetryAt:null,retryReason:null,snapshots:0,
    phase:'watching',cleared:false,clearedBy:null,events:[]};
  const event=(kind,data={})=>{report.events.push({at:Date.now(),kind,...data});if(report.events.length>80)report.events.shift();};
  const sameIndices=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  function ownsSelection(challenge){
    if(!ownedSelection||ownedSelection.fingerprint!==challenge.fingerprint)return false;
    const owned=new Set([...ownedSelection.indices,...(ownedSelection.pending===null?[]:[ownedSelection.pending])]);
    return challenge.selected.every(index=>owned.has(index));
  }
  function manualSelection(reason){manual=true;retry=null;report.nextRetryAt=null;report.phase='manual-required';event(reason);}
  function scheduleRetry(reason,minimumDelay=0){
    if(stopped||manual||retry)return;
    if(!retryChallenges){manual=true;report.phase='manual-required';event(reason);return;}
    report.retries++;
    const backoff=Math.min(retryMaxDelayMs,retryDelayMs*2**Math.min(20,report.retries-1));
    const waitMs=Math.max(1,backoff,minimumDelay);
    retry={at:Date.now()+waitMs,reason};pending=null;pendingAt=0;
    report.nextRetryAt=retry.at;report.retryReason=reason;report.phase='retry-wait';
    event('challenge-retry-scheduled',{reason,waitMs});
    log('CAPTCHA chua thong ('+reason+'). Doi '+Math.ceil(waitMs/1000)+' giay, doi bo anh va thu tiep.');
  }
  const onResponse=response=>{try{
    const url=new URL(response.url()),request=response.request();
    if(url.origin===origin&&request.isNavigationRequest()&&request.frame()===page.mainFrame())event('document-response',{path:url.pathname,status:response.status()});
    if(url.origin!==origin)return;
    if(response.status()===429&&url.pathname.startsWith('/__verify/')){
      event('rate-limit');scheduleRetry('rate-limit',retryDelayFromHeader(response.headers()['retry-after']));return;
    }
    if(response.status()>=500&&url.pathname.startsWith('/__verify/')&&request.isNavigationRequest()){
      scheduleRetry('verification-server-error');return;
    }
    if(url.pathname.startsWith('/__verify/')&&request.isNavigationRequest()&&request.frame()===page.mainFrame()&&response.status()>=200&&response.status()<400){
      const location=response.headers().location,redirect=location?new URL(location,response.url()):null;
      if(!redirect||redirect.origin===origin&&!redirect.pathname.startsWith('/__verify/'))resumeAt=Date.now()+resumeDelayMs;
    }
    if(url.pathname!=='/__verify/submit'||request.method()!=='POST')return;
    const location=response.headers().location;
    const redirect=location?new URL(location,response.url()):null,redirectPath=redirect?.pathname??null;
    event('server-response',{status:response.status(),redirectPath,redirectSameOrigin:redirect?.origin===origin});
    if(response.status()>=200&&response.status()<400&&(!redirect||redirect.origin===origin&&!redirectPath.startsWith('/__verify/')))resumeAt=Date.now()+resumeDelayMs;
    if(redirectPath?.startsWith('/__verify/'))scheduleRetry('returned-to-verification');
  }catch{}};
  const onRequest=request=>{try{const u=new URL(request.url());
    if(request.isNavigationRequest()&&request.frame()===page.mainFrame()){
      documentMethod=request.method();documentRequest=request;documentRequestedAt=Date.now();
    }
    if(u.origin===origin&&u.pathname==='/__verify/submit'&&request.method()==='POST'){
    const programAttempt=!!programRequestUntil&&Date.now()<=programRequestUntil;programRequestUntil=0;
    report.requests++;report[programAttempt?'automaticRequests':'pageRequests']++;event('verification-request',{programAttempt});}}catch{}};
  page.on('response',onResponse);
  page.on('request',onRequest);
  const documentFinished=request=>{if(request===documentRequest)documentRequest=null;};
  page.on('requestfinished',documentFinished);page.on('requestfailed',documentFinished);
  async function tick(){
    if(stopped||page.isClosed()||!canAct())return;
    if(documentRequest&&Date.now()-documentRequestedAt<documentLoadTimeoutMs){report.phase='waiting-page-load';return;}
    if(retry&&Date.now()>=retry.at){
      const current=new URL(page.url());
      if(current.origin===origin&&current.pathname.startsWith('/__verify/')){
        report.phase='waiting-page-load';
        await page.waitForLoadState('load',{timeout:documentLoadTimeoutMs}).catch(()=>{
          if(!stopped){report.loadTimeouts++;event('document-load-timeout',{stage:'before-reload'});}
        });
        if(stopped||!canAct()||page.url()!==current.href)return;
        const visible=await captureChallenge(page,origin);
        if(visible?.selected.length&&!submitted.has(visible.fingerprint)&&!ownsSelection(visible)){
          manualSelection('user-selection-present');return;
        }
        if(!canAct()||stopped||page.url()!==current.href)return;
        // F5 the current GET challenge. A POST document instead needs a fresh
        // GET so refreshing cannot resubmit its verification form.
        const useF5=documentMethod==='GET'&&current.pathname.replace(/\/+$/,'')==='/__verify/check';
        current.pathname='/__verify/check';report.challengeReloads++;
        if(useF5)report.f5Reloads++;
        report.phase='challenge-reloading';event('challenge-reload',{reason:retry.reason,mode:useF5?'f5':'fresh-get'});
        retry=null;report.nextRetryAt=null;ownedSelection=null;
        try{
          if(useF5)await page.reload({waitUntil:'load',timeout:documentLoadTimeoutMs});
          else await page.goto(current.href,{waitUntil:'load',timeout:documentLoadTimeoutMs});
          if(!stopped)event('challenge-document-loaded');
        }catch{
          if(!stopped){report.loadTimeouts++;scheduleRetry('challenge-navigation-error');}
        }
        missingSince=Date.now();
        if(!retry&&!stopped)report.phase='watching';return;
      }
    }
    const challenge=await captureChallenge(page,origin);
    if(stopped||!canAct())return;
    if(!challenge){
      if(retryChallenges&&!manual&&new URL(page.url()).origin===origin&&new URL(page.url()).pathname.startsWith('/__verify/')&&Date.now()-missingSince>=challengeTimeoutMs){
        scheduleRetry('challenge-not-ready');
      }
      if(report.observed){
        const onApp=await page.evaluate(expected=>document.readyState==='complete'&&location.origin===expected&&!location.pathname.startsWith('/__verify/')&&!!document.querySelector('#app')?.__vue__,origin).catch(()=>false);
        const correctApp=onApp&&(!resumeTarget||onApplicationPath(page.url(),resumeTarget.href));
        if(correctApp&&!report.cleared){retry=null;report.nextRetryAt=null;report.cleared=true;report.phase='application-reached';report.clearedBy=pending&&!manual?'program-submission':'user-or-site';event('application-reached');log('DA TOI TRANG UNG DUNG. Can dang nhap neu trang yeu cau.');}
        if(!correctApp&&canAct()&&resumeTarget&&resumeAt&&Date.now()>=resumeAt&&!report.resumeAttempts){
          const current=new URL(page.url());
          if(current.origin===origin&&!current.pathname.startsWith('/__verify/')&&!onApplicationPath(current.href,resumeTarget.href)){
            report.phase='waiting-return-page-load';
            const loaded=await page.waitForLoadState('load',{timeout:documentLoadTimeoutMs}).then(()=>true,()=>false);
            if(stopped||!canAct()||page.url()!==current.href)return;
            if(!loaded){report.loadTimeouts++;event('document-load-timeout',{stage:'before-resume'});return;}
            report.resumeAttempts++;event('resume-application',{path:resumeTarget.pathname});log('Da xac minh. Mo lai link chat co duong dan /mobile/.');
            await page.goto(resumeTarget.href,{waitUntil:'load',timeout:documentLoadTimeoutMs}).catch(()=>event('resume-navigation-error'));
          }
        }
      }
      return;
    }
    missingSince=Date.now();
    if(retry)return;
    if(pending){
      if(challenge.fingerprint!==pending)scheduleRetry('returned-to-verification');
      else if(retryChallenges&&Date.now()-pendingAt>=submissionTimeoutMs)scheduleRetry('verification-response-timeout');
      return;
    }
    if(challenge.disabled)return;
    if(challenge.fingerprint===seen||submitted.has(challenge.fingerprint)){
      if(retryChallenges&&!manual)scheduleRetry('unchanged-challenge');return;
    }
    seen=challenge.fingerprint;report.observed++;report.cleared=false;
    if(manual||!retryChallenges&&report.attempts>=maxSubmissions)return;
    if(challenge.selected.length){manualSelection('user-selection-present');return;}
    let target;try{target=targetFromText(challenge.text);}catch{scheduleRetry('unsupported-target');return;}
    report.phase='classifying';event('challenge-observed',{target,challenge:seen.slice(0,16)});log('Dang nhan dang anh: '+target+'...');
    const started=performance.now();const classification=await classifier.classify(challenge.images,{target});
    if(stopped)return;
    if(!canAct()){seen=null;report.phase='watching';return;}
    const passes=Array.isArray(classification)?null:classification.passes;
    const scores=passes?passes[0].scores:classification;
    const selection=passes?multiViewSelection(target,passes,{reviewVetoIndices:classification.reviewVetoIndices??[]}):targetSelection(target,scores);
    event('classification',{target,ms:Math.round(performance.now()-started),selection,predictions:scores,
      ...(passes?{method:classification.method,policy:MATCH_POLICY,passes,refinement:classification.refinement??null}:{})});
    if(reportDirectory&&report.snapshots<8){
      const filename='captcha-'+Date.now()+'.png';
      report.snapshots++;await screenshot(reportDirectory+'/'+filename).then(()=>event('captcha-snapshot-saved',{file:filename})).catch(()=>{});
    }
    if(!selection.ready){
      scheduleRetry('uncertain-images');
      return;
    }
    const current=await captureChallenge(page,origin);
    if(!current||current.disabled||current.fingerprint!==challenge.fingerprint){event('challenge-changed');report.phase='watching';return;}
    if(current.selected.length){manualSelection('user-selection-during-classification');return;}
    report.phase='selecting-images';ownedSelection={fingerprint:challenge.fingerprint,indices:[],pending:null};
    for(const index of selection.indices){
      if(stopped||!canAct())return;
      const before=await captureChallenge(page,origin);
      if(stopped||!canAct()||!before||before.fingerprint!==challenge.fingerprint){event('challenge-changed');return;}
      if(!sameIndices(before.selected,ownedSelection.indices)){
        if(ownsSelection(before))scheduleRetry('selection-not-confirmed');
        else manualSelection('user-selection-during-selection');return;
      }
      ownedSelection.pending=index;
      await page.locator('.imgs-container .img-wrapper').nth(index).click({timeout:5000});
      ownedSelection.indices.push(index);ownedSelection.pending=null;
    }
    const last=await captureChallenge(page,origin);
    if(stopped||!canAct()||!last||last.disabled||last.fingerprint!==challenge.fingerprint){event('challenge-changed-before-submit');return;}
    const selected=await page.locator('.imgs-container .img-wrapper').evaluateAll(els=>els.flatMap((el,i)=>el.classList.contains('selected')?[i]:[]));
    if(!sameIndices(selected,selection.indices)){
      if(ownsSelection({...last,selected}))scheduleRetry('selection-not-confirmed');
      else manualSelection('selection-changed');return;
    }
    report.attempts++;report.phase='submit-clicked';pending=challenge.fingerprint;pendingAt=Date.now();
    submitted.add(pending);if(submitted.size>256)submitted.delete(submitted.values().next().value);
    programRequestUntil=Date.now()+5000;event('submit-click-requested',{indices:selection.indices});
    log('Chon o '+selection.indices.map(i=>i+1).join(', ')+'; bam Xac nhan MOT lan.');
    await page.locator('#submit-btn').click({timeout:5000});
  }
  if(initialRetryAt>Date.now())scheduleRetry('rate-limit',initialRetryAt-Date.now());
  async function handleFlowError(error){
    if(stopped||page.isClosed())return;
    const failure=verificationFailure(error,report.phase);
    if(failure.code==='STOPPED'||!canAct()){seen=null;report.phase='watching';return;}
    report.flowErrors++;report.lastFlowError={at:Date.now(),...failure};event('verification-flow-error',failure);
    log('Loi xac minh: '+failure.code+'; buoc '+failure.stage+'.');
    if(!failure.retryable){
      manualSelection('recognizer-runtime-unavailable');
      log('Bo nhan dang khong chay duoc. Can sua runtime/model; F5 khong sua duoc loi nay.');return;
    }
    // A timed-out confirmation may already have reached the server. Preserve
    // its pending state and the existing response deadline; never click twice.
    if(pending){report.phase='waiting-verification-response';return;}
    const current=await captureChallenge(page,origin);
    if(stopped||!canAct())return;
    if(current?.selected.length&&!ownsSelection(current)){manualSelection('user-selection-present');return;}
    scheduleRetry('temporary-'+failure.code.toLowerCase().replaceAll('_','-'));
  }
  const timer=setInterval(()=>{
    if(stopped||busy)return;
    busy=tick().catch(handleFlowError).catch(()=>{
      if(!stopped&&canAct())scheduleRetry('flow-recovery-not-ready');
    }).finally(()=>{busy=null;});
  },pollMs);
  return {snapshot:()=>JSON.parse(JSON.stringify(report)),async stop(){stopped=true;clearInterval(timer);page.off('response',onResponse);page.off('request',onRequest);
    page.off('requestfinished',documentFinished);page.off('requestfailed',documentFinished);await busy?.catch(()=>{});}};
}
