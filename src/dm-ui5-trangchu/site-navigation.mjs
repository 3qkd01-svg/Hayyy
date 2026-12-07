// Keep the automation's one main page on the configured site. Child frames
// and cross-origin resources are left alone (including verification frames).
export function createSiteNavigation(context,page,origin,{targetUrl=origin+'/#/',homeHash='#/lottery/48',maxRestores=2,
  restoreCooldownMs=5000,restoreDelayMs=250,timeoutMs=15000,canRestore=()=>true,onLeave=()=>{},log=console.log}={}){
  if(new URL(targetUrl).origin!==origin)throw Error('WEB_ORIGIN_CHANGED_USE_FINAL_LINK');
  let lastSafeUrl=targetUrl,active=false,closed=false,busy=null,timer=null,lastAttempt=-Infinity,permanent=false,mode='waiting-policy';
  const events=[],counts={blockedMainNavigations:0,popupsClosed:0,restoreAttempts:0,restoreFailures:0};
  const originOf=value=>{try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)?u.origin:null;}catch{return null;}};
  const onTarget=()=>!page.isClosed()&&originOf(page.url())===origin;
  function note(kind,value){events.push({at:Date.now(),kind,destinationOrigin:originOf(value)});if(events.length>64)events.shift();}
  function schedule(){
    if(closed||permanent||timer||!active)return;
    timer=setTimeout(()=>{timer=null;void restore().catch(()=>{});},restoreDelayMs);
  }
  async function restore(){
    if(closed||page.isClosed()||permanent)return false;if(onTarget())return true;if(busy)return busy;
    if(!canRestore())return false;
    if(Date.now()-lastAttempt<restoreCooldownMs){schedule();return false;}
    if(counts.restoreAttempts>=maxRestores){permanent=true;note('restore-budget-exhausted',page.url());
      log('DUNG: trang roi khoi mien da cau hinh. Kiem tra va doi link trang chat.');return false;}
    lastAttempt=Date.now();counts.restoreAttempts++;onLeave();note('restore-requested',page.url());
    busy=(async()=>{
      try{await page.goto(lastSafeUrl,{waitUntil:'domcontentloaded',timeout:timeoutMs});}
      catch{}
      const okay=onTarget();
      if(okay){note('site-restored',page.url());log('Da quay ve dung trang chat.');}
      else{counts.restoreFailures++;note('restore-failed',page.url());schedule();}
      return okay;
    })();
    try{return await busy;}finally{busy=null;if(!onTarget())schedule();}
  }
  const onFrame=frame=>{
    if(closed||frame!==page.mainFrame())return;
    if(onTarget()){
      active=true;
      if(!/^\/__verify(?:\/|$)/.test(new URL(page.url()).pathname))lastSafeUrl=page.url();
      return;
    }
    if(!active||page.url()==='about:blank')return;
    note('main-page-left-site',page.url());onLeave();schedule();
  };
  const onPage=extra=>{
    if(closed||extra===page)return;
    counts.popupsClosed++;note('extra-page-closed',extra.url());
    void extra.close({runBeforeUnload:false}).catch(()=>{});
  };
  const stop=()=>{if(closed)return;closed=true;clearTimeout(timer);timer=null;
    page.off('framenavigated',onFrame);page.off('close',stop);context.off('page',onPage);};
  page.on('framenavigated',onFrame);page.on('close',stop);context.on('page',onPage);
  return {onTarget,failed:()=>permanent,stop,
    setMode(value){if(['cdp','playwright'].includes(value))mode=value;},
    allowDocument(url,isMain){
      if(!isMain)return true;
      if(originOf(url)===origin){active=true;return true;}
      active=true;counts.blockedMainNavigations++;note('main-navigation-blocked',url);schedule();return false;
    },
    async ensure(){if(onTarget())return true;active=true;return restore();},
    async home({latestAt=null}={}){
      if(!await this.ensure())return false;
      if(new URL(page.url()).pathname.startsWith('/__verify/'))return false;
      if(onTarget())await page.evaluate(({hash,latestAt})=>{if(latestAt===null||Date.now()<latestAt)location.hash=hash;},{hash:homeHash,latestAt});return onTarget();
    },
    snapshot(){return {version:1,configuredOrigin:origin,currentOrigin:originOf(page.url()),state:permanent?'blocked-needs-new-link':
      onTarget()?'on-site':busy?'restoring':active?'off-site':'starting',interception:mode,
      ...counts,maxRestores,restoreCooldownMs,events:events.map(v=>({...v}))};}
  };
}
