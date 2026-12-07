param([string]$AppDirectory = (Get-Location).Path)
$ErrorActionPreference = 'Stop'
$navFolder = (Resolve-Path -LiteralPath $AppDirectory).Path
$metadataFile = Join-Path $navFolder 'package.json'
if (-not (Test-Path -LiteralPath $metadataFile -PathType Leaf)) { throw 'Mo PowerShell tai thu muc co start.cmd va package.json, roi chay lai.' }
$metadata = Get-Content -LiteralPath $metadataFile -Raw | ConvertFrom-Json
if ($metadata.name -ne 'mo5trong1-ketnoi-captcha') { throw 'Sai thu muc chuong trinh. Chua sua tep nao.' }
$navigationFile = Join-Path $navFolder 'site-navigation.mjs'
$browserFile = Join-Path $navFolder 'browser-start.mjs'
$originalNavSHA = 'ba44903084ebba275c5eae34ff6c65f2d958b809063dae5ad111663e0f976f96'
$patchedNavSHA = 'ef90ffdb73fb52e8f62fe4462e10b95bf20097531dfe42e4bffbc3058e0a7f4b'
$originalBrowserSHA = 'dceff0c0cba1a4f823f5616eab260df699c1d3be95c2649793b45eae60f7c5f1'
$patchedBrowserSHA = '8e068fccaf2c82d9837cb9c56b86a82a25aef990a8fe6ae028facd4ad3e1a78c'
$actualNavSHA = (Get-FileHash -LiteralPath $navigationFile -Algorithm SHA256).Hash.ToLowerInvariant()
$actualBrowserSHA = (Get-FileHash -LiteralPath $browserFile -Algorithm SHA256).Hash.ToLowerInvariant()
if (@($originalNavSHA,$patchedNavSHA) -notcontains $actualNavSHA) { throw 'site-navigation.mjs khong khop ban duoc ho tro. Chua sua tep nao.' }
if (@($originalBrowserSHA,$patchedBrowserSHA) -notcontains $actualBrowserSHA) { throw 'browser-start.mjs khong khop ban duoc ho tro. Chua sua tep nao.' }
if (Test-Path -LiteralPath (Join-Path $navFolder 'private/mo5trong1.lock')) {
    throw 'Nhan Esc neu thay Select, roi Enter trong cua so chuong trinh de dung truoc khi va. Chua xoa lock hay tat tien trinh nao.'
}
$navigationText = @'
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
'@
$navigationText = ($navigationText -replace "`r`n","`n").TrimEnd() + "`n"
$browserText = ([IO.File]::ReadAllText($browserFile) -replace "`r`n","`n")
$browserText = $browserText.Replace('Link da cau hinh lien tuc chuyen sang mien khac. Nhap link HTTPS trang chat con hoat dong; khong dung link Agoda/quang cao.','Chuong trinh da dung sau cac lan khoi phuc trang co gioi han; chua the ket luan website ngung hoat dong hay da doi mien. Xem reports/startup-error.json: siteNavigation.lastDocumentStatus, lastNavigationFailure, lastBlockedOrigin.')
$encoding = New-Object Text.UTF8Encoding($false)
$temporaryNav = $navigationFile + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
$temporaryBrowser = $browserFile + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
$previousNav = [IO.File]::ReadAllBytes($navigationFile)
$previousBrowser = [IO.File]::ReadAllBytes($browserFile)
$movedNav=$false; $movedBrowser=$false
try {
    [IO.File]::WriteAllText($temporaryNav,$navigationText,$encoding)
    [IO.File]::WriteAllText($temporaryBrowser,$browserText,$encoding)
    if ((Get-FileHash -LiteralPath $temporaryNav -Algorithm SHA256).Hash.ToLowerInvariant() -ne $patchedNavSHA) { throw 'SHA256 module dieu huong khong khop; chua kich hoat.' }
    if ((Get-FileHash -LiteralPath $temporaryBrowser -Algorithm SHA256).Hash.ToLowerInvariant() -ne $patchedBrowserSHA) { throw 'SHA256 thong bao loi khong khop; chua kich hoat.' }
    foreach ($item in @(@{Path=$navigationFile;Actual=$actualNavSHA;Original=$originalNavSHA},@{Path=$browserFile;Actual=$actualBrowserSHA;Original=$originalBrowserSHA})) {
        if ($item.Actual -ne $item.Original) { continue }
        $backup = $item.Path + '.before-navigation-fix-1'
        if (Test-Path -LiteralPath $backup) {
            if ((Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash.ToLowerInvariant() -ne $item.Original) { throw 'Tep sao luu co noi dung khac; chua kich hoat.' }
        } else { Copy-Item -LiteralPath $item.Path -Destination $backup }
    }
    Move-Item -LiteralPath $temporaryNav -Destination $navigationFile -Force
    $movedNav=$true
    Move-Item -LiteralPath $temporaryBrowser -Destination $browserFile -Force
    $movedBrowser=$true
} catch {
    if ($movedNav) { [IO.File]::WriteAllBytes($navigationFile,$previousNav) }
    if ($movedBrowser) { [IO.File]::WriteAllBytes($browserFile,$previousBrowser) }
    throw
} finally {
    foreach ($temporary in @($temporaryNav,$temporaryBrowser)) { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force } }
}
Write-Host ('Da va dieu huong: ' + $navFolder)
Write-Host 'Gioi han 2 lan khoi phuc cho moi dot loi. Reset khi trang dung mien on dinh 30 giay.'
Write-Host 'Bao cao tach rieng loi HTTP, loi ket noi va ten mien bi chan. Khong tu nhan mien moi.'
Write-Host 'Ban va chi thay module dieu huong va cau thong bao loi. Mo lai start.cmd.'
[PSCustomObject]@{Directory=$navFolder;Patch='navigation-fix-1';NavigationSHA256=$patchedNavSHA;BrowserSHA256=$patchedBrowserSHA}
