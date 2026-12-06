param([string]$AppDirectory = (Get-Location).Path)
$ErrorActionPreference = 'Stop'
$mo5Folder = (Resolve-Path -LiteralPath $AppDirectory).Path
$cliFile = Join-Path $mo5Folder 'cli.mjs'
$moduleFile = Join-Path $mo5Folder 'manual-verification-gate.mjs'
if (-not (Test-Path -LiteralPath $cliFile -PathType Leaf)) {
    throw 'Hay mo PowerShell trong thu muc mo5trong1-ketnoi-captcha co start.cmd, roi chay lai.'
}
$cliOriginalSha = 'f59b20d41db42afabc6829a1bc4770bcddb4dacbb32bcd20d8d18081f1c240a8'
$cliPatchedSha = 'a8bd448bf391cb552cdb73de27939f8037930d6408fbcff13b05eb3da82d79b2'
$moduleSha = '3a1476920265f3f29f7c95186828782d9525e89e5f998e2f2cf5c5ff3aa064e8'
$actual = (Get-FileHash -LiteralPath $cliFile -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -ne $cliOriginalSha -and $actual -ne $cliPatchedSha) {
    throw 'Ban va nay chi dung cho 1.5.0 nguyen goc hoac ban da va MANUAL475. Chua sua tep nao.'
}
if (Test-Path -LiteralPath (Join-Path $mo5Folder 'private/mo5trong1.lock')) {
    throw 'Hay nhan Esc (neu co Select), roi Enter trong cua so chuong trinh de dung truoc khi va. Chua xoa lock hay tat tien trinh nao.'
}
$moduleText = @'
import {setTimeout as delay} from 'node:timers/promises';

// Manual verification interlock. Acknowledge only the exact network-475 popup;
// never select challenge images, submit verification, or reload the page.
// A popup code and a transport status are deliberately recorded separately.
export function createCaptchaGate({page,origin,waitingUrl,signal,canAct=()=>true,log=console.log,pollMs=500}={}){
  const application=new URL(waitingUrl);
  if(application.origin!==origin)throw Error('WEB_ORIGIN_CHANGED_USE_FINAL_LINK');
  const applicationPath=application.pathname.replace(/\/{2,}/g,'/');
  let closed=false,paused=0,checking=null,pending=null,documentSerial=0,lastDocumentStatus=null;
  let ready=false,stable=0,stableKey=null,lastAppDocument=null;
  const events=[];
  const parse=value=>{try{return new URL(value);}catch{return null;}};
  const isVerification=url=>url?.origin===origin&&url.pathname.startsWith('/__verify/');
  const onApplication=url=>url?.origin===origin&&url.pathname.replace(/\/{2,}/g,'/')===applicationPath;
  const note=(kind,details={})=>{events.push({at:Date.now(),kind,...details});if(events.length>32)events.shift();};
  function hold(source){
    ready=false;stable=0;stableKey=null;
    if(!pending){
      pending={at:Date.now(),documentSerial,documentId:lastAppDocument,sources:[],challengeSeen:false};
      log('TAM DUNG: loi [475] hoac trang xac minh. Khong gui yeu cau moi, khong tu F5.');
      log('Hay xac minh thu cong tren Chrome; sau do mo lai link /mobile/ neu can.');
    }
    pending.documentSerial=documentSerial;pending.documentId=lastAppDocument;
    if(!pending.sources.includes(source)){pending.sources.push(source);note(source);}
    if(source==='verification-page'||source==='verification-form')pending.challengeSeen=true;
  }
  const safe=()=>!closed&&!signal?.aborted&&!paused&&!pending&&ready&&!page.isClosed()&&onApplication(parse(page.url()));
  async function refresh(){
    if(closed||signal?.aborted||page.isClosed())return;
    const url=parse(page.url());
    if(isVerification(url))hold('verification-page');
    const state=await page.evaluate(()=>{
      const visible=el=>!!el&&!!el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden'&&getComputedStyle(el).display!=='none';
      const errorText=el=>{
        const text=(el?.textContent??'').slice(0,768).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
        return /\[\s*475\s*\]/.test(text)&&/loi mang|network error/.test(text);
      };
      const containers=document.querySelectorAll('[role="dialog"],.van-dialog,.van-popup,.van-toast,.van-notify,.el-message-box,.el-message,.ant-modal-content,.ant-message-notice-content,.uni-modal,.uni-modal__bd,.modal,.dialog,.popup');
      let network475=[...containers].slice(0,80).some(el=>visible(el)&&errorText(el));
      // Some site releases use a custom modal with no stable CSS class.
      // Inspect only the short ancestry of visible confirmation buttons.
      if(!network475)for(const button of [...document.querySelectorAll('button')].slice(0,80)){
        const caption=(button.textContent??'').trim();
        if(!visible(button)||!/^Chắc chắn$|^OK$|^Confirm$/i.test(caption))continue;
        let el=button;for(let depth=0;el&&depth<5;depth++,el=el.parentElement){if(visible(el)&&errorText(el)){network475=true;break;}}
        if(network475)break;
      }
      const app=document.querySelector('#app')?.__vue__,path=location.hash.slice(1).split('?')[0]||'/';
      return {documentId:performance.timeOrigin,href:location.href,
        app:document.readyState==='complete'&&!!app&&(!app.$route?.path||app.$route.path===path),
        challenge:visible(document.querySelector('#submit-btn'))&&document.querySelectorAll('.imgs-container .img-wrapper').length===6,
        network475};
    }).catch(()=>null);
    if(closed||signal?.aborted||!state)return;
    if(state.href!==url?.href||page.url()!==state.href){ready=false;return;}
    if(state.network475)hold('ui-network-475');
    if(state.challenge)hold('verification-form');
    if(state.network475&&pending&&!pending.confirmationAttempted&&!paused&&onApplication(url)&&canAct()){
      pending.confirmationAttempted=true;
      const confirmed=await page.evaluate(({documentId,deadlineAt,expectedOrigin})=>{
        if(Date.now()>deadlineAt||performance.timeOrigin!==documentId||location.origin!==expectedOrigin)return false;
        if(document.readyState!=='complete'||location.pathname.startsWith('/__verify/'))return false;
        for(const button of [...document.querySelectorAll('button')].slice(0,80)){
          if(!/^Chắc chắn$/i.test((button.textContent??'').trim())||button.disabled||!button.getClientRects().length)continue;
          if(getComputedStyle(button).visibility==='hidden'||getComputedStyle(button).display==='none')continue;
          let el=button.parentElement;
          for(let depth=0;el&&el!==document.body&&depth<4;depth++,el=el.parentElement){
            if(el.id==='app')break;
            const text=(el.textContent??'').slice(0,768).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
            if(/^\s*loi mang,?\s*vui long thu lai\s*\[\s*475\s*\]\s*chac chan\s*$/.test(text)){
              button.click();return true;
            }
          }
        }
        return false;
      },{documentId:state.documentId,deadlineAt:Date.now()+500,expectedOrigin:origin}).catch(()=>false);
      if(confirmed)note('network-475-confirmed');
      return;
    }
    if(onApplication(url)&&state.app)lastAppDocument=state.documentId;
    const appReady=onApplication(url)&&state.app&&!state.challenge&&!state.network475&&!paused;
    if(!appReady){ready=false;stable=0;stableKey=null;return;}
    const key=documentSerial+':'+state.documentId+':'+url.hash;
    stable=key===stableKey?stable+1:1;stableKey=key;
    if(stable<2)return;
    if(pending){
      // Dismissing a popup or changing a hash in the old document cannot clear
      // the latch. Require a later successful top-level application document.
      const freshDocument=documentSerial>pending.documentSerial&&lastDocumentStatus>=200&&lastDocumentStatus<300&&
        state.documentId!==pending.documentId;
      if(!freshDocument)return;
      note('application-restored',{afterVerification:pending.challengeSeen});pending=null;
      log('TRANG UNG DUNG DA SAN SANG LAI. Tiep tuc lich; khong gui lai yeu cau cu.');
    }
    ready=true;
  }
  function tick(){
    if(closed||checking)return checking;
    checking=refresh().catch(()=>{ready=false;}).finally(()=>{checking=null;});return checking;
  }
  const onFrame=frame=>{
    if(frame!==page.mainFrame())return;
    // Hash changes fire this event too. Only invalidate cached readiness;
    // successful document responses, below, advance documentSerial.
    ready=false;stable=0;stableKey=null;
    if(isVerification(parse(page.url())))hold('verification-page');
    void tick();
  };
  const onResponse=response=>{
    try{
      const url=parse(response.url()),request=response.request();
      if(url?.origin!==origin||request.frame()!==page.mainFrame())return;
      if(request.isNavigationRequest()){
        documentSerial++;lastDocumentStatus=response.status();ready=false;stable=0;stableKey=null;
      }
      if(response.status()===475)hold('http-status-475');
    }catch{}
  };
  page.on('response',onResponse);page.on('framenavigated',onFrame);
  const timer=setInterval(tick,pollMs);timer.unref?.();
  return {
    prepare:async()=>false,safe,busy:()=>!!pending||!!paused||isVerification(parse(page.url())),
    async pauseNavigation(){
      if(pending||isVerification(parse(page.url())))throw Error('CAPTCHA_OR_APP_NOT_READY');
      paused++;ready=false;stable=0;stableKey=null;
      let resumed=false;return ()=>{if(resumed)return;resumed=true;paused=Math.max(0,paused-1);void tick();};
    },
    snapshot(from=0){return {version:1,mode:'manual-verification',patch:'network475-manual-1',ready:safe(),
      pending:pending?{at:pending.at,sources:[...pending.sources],challengeSeen:pending.challengeSeen,confirmationAttempted:pending.confirmationAttempted===true}:null,
      model:{state:'disabled-manual-verification',backend:null,attempts:0},episodes:[],
      events:events.filter(e=>e.at>=from).map(e=>({...e}))};},
    async ensure({deadlineAt=Date.now()+120000,cancelled=()=>false,waitForVerification=false}={}){
      while(!closed&&!signal?.aborted&&!cancelled()&&!page.isClosed()){
        // Never let an unresponsive renderer defeat a round deadline.
        void tick();if(safe())return true;
        if(Date.now()>=deadlineAt&&!(waitForVerification&&pending))throw Error('CAPTCHA_OR_APP_NOT_READY');
        await delay(Math.max(1,Math.min(pollMs,Date.now()<deadlineAt?deadlineAt-Date.now():pollMs)));
      }
      throw Error('STOPPED');
    },
    async stop(){if(closed)return;closed=true;ready=false;clearInterval(timer);page.off('response',onResponse);page.off('framenavigated',onFrame);}
  };
}
'@
$moduleText = ($moduleText -replace "`r`n","`n").TrimEnd() + "`n"
$encoding = New-Object System.Text.UTF8Encoding($false)
$cliText = ([IO.File]::ReadAllText($cliFile) -replace "`r`n","`n")
if ($actual -eq $cliOriginalSha) {
$before = @'
import {createCaptchaGate} from './captcha-gate.mjs';
'@
$after = @'
import {createCaptchaGate} from './manual-verification-gate.mjs';
'@
$cliText = $cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))
$before = @'
import {createVision} from './captcha/vision.mjs';
'@
$after = @'

'@
$before += "`n"
$cliText = $cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))
$before = @'
classifierFactory=createVision
'@
$after = @'
classifierFactory=()=>null
'@
$cliText = $cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))
$before = @'
mo5trong1 KET NOI CAPTCHA 1.5.0:
'@
$after = @'
mo5trong1 1.5.0 + NETWORK475 MANUAL:
'@
$cliText = $cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))
$before = @'
Phut 55 tai lai; phong cho /lottery/48; HH:59:50 vao chat. Theo doi /__verify/check lien tuc.
'@
$after = @'
Phut 55 tai lai; HH:59:50 vao chat. Gap [475]/CAPTCHA: tam dung, cho xac minh thu cong.
'@
$cliText = $cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))
$before = @'
Mo hinh CAPTCHA chi nap khi gap xac minh; giai phong sau 15 giay khi trang da san sang.
'@
$after = @'
CAPTCHA thu cong: khong nap mo hinh, khong tu chon anh, khong tu F5.
'@
$cliText = $cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))
$before = @'
Lan dau gap CAPTCHA can tai mo hinh; cac tep hop le duoc dung lai.
'@
$after = @'
Chi xac nhan dung hop loi [475] mot lan de mo trang xac minh; khong bam hop thoai khac.
'@
$cliText = $cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))
$before = @'
Tu dang nhap/OTP neu can. CAPTCHA duoc theo doi tu dong; cho dang nhap toi da 120 giay sau khi xac minh xong.
'@
$after = @'
Tu dang nhap/OTP/CAPTCHA tren Chrome. Neu thieu /mobile/, mo lai link. Cho login 120 giay sau khi trang san sang.
'@
$cliText = $cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))
$before = @'
if(!page.isClosed())await session.navigation.home();
      console.log('Da ve phong cho /lottery/48.');
'@
$after = @'
if(!page.isClosed()&&session.captcha.safe())await session.navigation.home();
      console.log(session.captcha.busy()?'Dang cho xac minh; chua tu chuyen phong.':'Da ve phong cho /lottery/48.');
'@
$cliText = $cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))
}
$temporaryModule = $moduleFile + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
$temporaryCli = $cliFile + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
try {
    [IO.File]::WriteAllText($temporaryModule,$moduleText,$encoding)
    [IO.File]::WriteAllText($temporaryCli,$cliText,$encoding)
    if ((Get-FileHash -LiteralPath $temporaryModule -Algorithm SHA256).Hash.ToLowerInvariant() -ne $moduleSha) { throw 'Module SHA256 khong khop. Chua kich hoat.' }
    if ((Get-FileHash -LiteralPath $temporaryCli -Algorithm SHA256).Hash.ToLowerInvariant() -ne $cliPatchedSha) { throw 'CLI SHA256 khong khop. Chua kich hoat.' }
    $backup = $cliFile + '.before-network475-manual-1'
    if ($actual -eq $cliOriginalSha) {
        if (Test-Path -LiteralPath $backup) {
            if ((Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash.ToLowerInvariant() -ne $cliOriginalSha) { throw 'Tep sao luu da ton tai nhung khong khop; chua kich hoat.' }
        } else { Copy-Item -LiteralPath $cliFile -Destination $backup }
    }
    Move-Item -LiteralPath $temporaryModule -Destination $moduleFile -Force
    Move-Item -LiteralPath $temporaryCli -Destination $cliFile -Force
} finally {
    foreach ($temporary in @($temporaryModule,$temporaryCli)) {
        if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
    }
}
Write-Host ('Da va MANUAL475: ' + $mo5Folder)
Write-Host 'Mo lai start.cmd. Gap [475]: dung chuyen phong/gui lenh mo moi, xac nhan dung hop loi mot lan.'
Write-Host 'CAPTCHA can ban xac minh thu cong tren Chrome. Khong tu giai hay F5 doi anh.'
Write-Host 'Neu trang ve duong dan thieu /mobile/, mo lai link cu. Cho trang tai on dinh roi tiep tuc lich.'
Write-Host 'Khong gui lai lenh mo cu. Link, cookie va lich su duoc giu nguyen.'
[PSCustomObject]@{Directory=$mo5Folder;Patch='network475-manual-1';Verification='manual';CLI_SHA256=$cliPatchedSha;Module_SHA256=$moduleSha}
