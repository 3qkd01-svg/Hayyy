// Keep the automation's one main page on the configured site. Child frames
// and cross-origin resources are left alone (including verification frames).
export function createSiteNavigation(context,page,origin,{targetUrl=origin+'/#/',homeHash='#/lottery/48',maxRestores=2,
  restoreCooldownMs=5000,restoreDelayMs=250,stableRestoreMs=30000,timeoutMs=15000,canRestore=()=>true,onLeave=()=>{},log=console.log}={}){
  if(new URL(targetUrl).origin!==origin)throw Error('WEB_ORIGIN_CHANGED_USE_FINAL_LINK');
  let lastSafeUrl=targetUrl,active=false,closed=false,busy=null,timer=null,lastAttempt=-Infinity,permanent=false,mode='waiting-policy';
  let consecutiveRestores=0,stableTimer=null,lastDocumentStatus=null,lastBlockedOrigin=null,lastNavigationFailure=null,lastDocumentRequest=null;
  const events=[],counts={blockedMainNavigations:0,popupsClosed:0,restoreAttempts:0,restoreFailures:0};
  const originOf=value=>{try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)?u.origin:null;}catch{return null;}};
  const onTarget=()=>!page.isClosed()&&originOf(page.url())===origin;
  function note(kind,value,details={}){events.push({at:Date.now(),kind,destinationOrigin:originOf(value),...details});if(events.length>64)events.shift();}
  function cancelStable(){clearTimeout(stableTimer);stableTimer=null;}
  function observeStable(){
    if(closed||permanent||busy||stableTimer||!consecutiveRestores||!onTarget()||lastDocumentStatus>=400||lastNavigationFailure)return;
    stableTimer=setTimeout(()=>{
      stableTimer=null;
      if(closed||permanent||busy||!onTarget()||lastDocumentStatus>=400||lastNavigationFailure)return;
      consecutiveRestores=0;note('recovery-budget-reset',page.url());
    },stableRestoreMs);stableTimer.unref?.();
  }
  function schedule(){
    if(closed||permanent||timer||!active)return;
    timer=setTimeout(()=>{timer=null;void restore().catch(()=>{});},restoreDelayMs);
  }
  async function restore(){
    if(closed||page.isClosed()||permanent)return false;if(onTarget()){observeStable();return true;}if(busy)return busy;
    if(!canRestore()){schedule();return false;}
    if(Date.now()-lastAttempt<restoreCooldownMs){schedule();return false;}
    if(consecutiveRestores>=maxRestores){permanent=true;cancelStable();note('restore-budget-exhausted',page.url());
      log('DUNG: khong khoi phuc duoc trang sau '+maxRestores+' lan trong dot nay. Xem siteNavigation trong reports/startup-error.json; chua the ket luan website ngung hoat dong.');return false;}
    cancelStable();lastAttempt=Date.now();counts.restoreAttempts++;consecutiveRestores++;onLeave();note('restore-requested',page.url());
    busy=(async()=>{
      try{await page.goto(lastSafeUrl,{waitUntil:'domcontentloaded',timeout:timeoutMs});}
      catch{}
      const okay=onTarget();
      if(okay){note('site-restored',page.url());log(lastDocumentStatus>=400?'Da ve mien cau hinh nhung trang tra HTTP '+lastDocumentStatus+'.':'Da quay ve mien da cau hinh; can xac nhan ung dung/chat rieng.');}
      else{counts.restoreFailures++;note('restore-failed',page.url());schedule();}
      return okay;
    })();
    try{return await busy;}finally{busy=null;if(!onTarget())schedule();else observeStable();}
  }
  const onFrame=frame=>{
    if(closed||frame!==page.mainFrame())return;
    if(onTarget()){active=true;lastSafeUrl=page.url();observeStable();return;}
    if(!active||page.url()==='about:blank')return;
    cancelStable();note('main-page-left-site',page.url());onLeave();schedule();
  };
  const onResponse=response=>{
    try{
      const request=response.request();
      if(!request.isNavigationRequest()||request.frame()!==page.mainFrame()||originOf(response.url())!==origin)return;
      if(lastDocumentRequest&&request!==lastDocumentRequest)return;
      lastDocumentStatus=response.status();lastNavigationFailure=null;
      if(lastDocumentStatus>=400){cancelStable();note('document-http-error',response.url(),{httpStatus:lastDocumentStatus});}
      else observeStable();
    }catch{}
  };
  const onRequest=request=>{
    try{if(request.isNavigationRequest()&&request.frame()===page.mainFrame()&&originOf(request.url())===origin){
      lastDocumentRequest=request;lastDocumentStatus=null;lastNavigationFailure=null;cancelStable();
    }}catch{}
  };
  const onFailed=request=>{
    try{if(request!==lastDocumentRequest)return;
      lastNavigationFailure=request.failure()?.errorText?.match(/ERR_[A-Z_]+/)?.[0]??'DOCUMENT_REQUEST_FAILED';
      cancelStable();note('document-request-failed',request.url(),{errorCode:lastNavigationFailure});
    }catch{}
  };
  const onPage=extra=>{
    if(closed||extra===page)return;
    counts.popupsClosed++;note('extra-page-closed',extra.url());
    void extra.close({runBeforeUnload:false}).catch(()=>{});
  };
  const stop=()=>{if(closed)return;closed=true;clearTimeout(timer);timer=null;cancelStable();
    page.off('framenavigated',onFrame);page.off('request',onRequest);page.off('response',onResponse);page.off('requestfailed',onFailed);page.off('close',stop);context.off('page',onPage);};
  page.on('framenavigated',onFrame);page.on('request',onRequest);page.on('response',onResponse);page.on('requestfailed',onFailed);page.on('close',stop);context.on('page',onPage);
  return {onTarget,failed:()=>permanent,stop,
    setMode(value){if(['cdp','playwright'].includes(value))mode=value;},
    allowDocument(url,isMain){
      if(!isMain)return true;
      if(originOf(url)===origin){active=true;return true;}
      active=true;lastBlockedOrigin=originOf(url);counts.blockedMainNavigations++;note('main-navigation-blocked',url);schedule();return false;
    },
    async ensure(){if(onTarget())return true;active=true;return restore();},
    async home({latestAt=null}={}){
      if(!await this.ensure())return false;
      if(new URL(page.url()).pathname.startsWith('/__verify/'))return false;
      if(onTarget())await page.evaluate(({hash,latestAt})=>{if(latestAt===null||Date.now()<latestAt)location.hash=hash;},{hash:homeHash,latestAt});return onTarget();
    },
    snapshot(){return {version:1,configuredOrigin:origin,currentOrigin:originOf(page.url()),state:permanent?'blocked-needs-new-link':
      onTarget()?'on-site':busy?'restoring':active?'off-site':'starting',interception:mode,
      ...counts,maxRestores,restoreCooldownMs,consecutiveRestores,stableRestoreMs,lastDocumentStatus,lastNavigationFailure,lastBlockedOrigin,
      stopReason:permanent?(lastDocumentStatus>=400?'document-http-error':lastBlockedOrigin?'external-main-navigation':lastNavigationFailure?'document-request-failed':'page-not-restored'):null,
      events:events.map(v=>({...v}))};}
  };
}
