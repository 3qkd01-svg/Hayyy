param([string]$AppDirectory = (Get-Location).Path)
$ErrorActionPreference='Stop'
$folder=(Resolve-Path -LiteralPath $AppDirectory).Path
$packageFile=Join-Path $folder 'package.json'
if(-not (Test-Path -LiteralPath $packageFile -PathType Leaf)){throw 'Mo PowerShell trong thu muc chuong trinh co start.cmd va package.json.'}
$metadata=Get-Content -LiteralPath $packageFile -Raw | ConvertFrom-Json
if($metadata.name -ne 'mo5trong1-ketnoi-captcha' -or $metadata.version -ne '1.5.0'){throw 'Ban va nay danh cho mo5trong1-ketnoi-captcha 1.5.0.'}
$cliFile=Join-Path $folder 'cli.mjs'
$startupFile=Join-Path $folder 'legacy/startup-link120.mjs'
$moduleFile=Join-Path $folder 'file-login.mjs'
$cliVersions=@(
  @{Before='f59b20d41db42afabc6829a1bc4770bcddb4dacbb32bcd20d8d18081f1c240a8';After='805921f0e6725e0d2f4530647c15d64defccf597e2883a09ff3ee19fc52a8f73'},
  @{Before='a8bd448bf391cb552cdb73de27939f8037930d6408fbcff13b05eb3da82d79b2';After='6245da22a3deacb57ffbf4d7810ce79aab3a8ef3e547bcfbc1cced05aad97e92'}
)
$actualCLI=(Get-FileHash -LiteralPath $cliFile -Algorithm SHA256).Hash.ToLowerInvariant()
$selected=@($cliVersions | Where-Object {$_.Before -eq $actualCLI -or $_.After -eq $actualCLI})
if($selected.Count -ne 1){throw 'CLI 1.5.0 da thay doi khac ban duoc ho tro. Chua sua tep nao.'}
$selected=$selected[0]
$startupBefore='5c37d0b97ed3748390f496821b2033c8d1f5b4b52c117048473c850521b3363d';$startupAfter='9e58abf3355e0681e68a4b8631cc749c96fd70ca37c1a17490cd531f69b91921';$moduleSHA='405d3c5a2398d1789a38bd8448b919a62a31fca0eb3f86e777b43be2fd6d0678'
$actualStartup=(Get-FileHash -LiteralPath $startupFile -Algorithm SHA256).Hash.ToLowerInvariant()
if(@($startupBefore,$startupAfter) -notcontains $actualStartup){throw 'Module cho dang nhap khong khop. Chua sua tep nao.'}
if((Test-Path -LiteralPath $moduleFile) -and (Get-FileHash -LiteralPath $moduleFile -Algorithm SHA256).Hash.ToLowerInvariant() -ne $moduleSHA){throw 'file-login.mjs da ton tai voi noi dung khac. Chua sua tep nao.'}
if(Test-Path -LiteralPath (Join-Path $folder 'private/mo5trong1.lock')){throw 'Dung chuong trinh cu bang Enter truoc khi va. Neu CMD hien Select thi nhan Esc truoc.'}
$cliText=([IO.File]::ReadAllText($cliFile) -replace "`r`n","`n")
if($actualCLI -eq $selected.Before){
$before = @'
import {applicationUrls} from './app-routes.mjs';
'@
$after = @'
import {applicationUrls} from './app-routes.mjs';
import {readLinkFile,registerFileLogin} from './file-login.mjs';
'@
$cliText=$cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))
$before = @'
const entered=await rl.question('Link HTTPS (Enter de giu '+suggested+'): ');
'@
$after = @'
const fileLink=await readLinkFile(base);
    if(fileLink.url)console.log('Dung link tu link.txt; sua link co hieu luc o lan khoi dong tiep theo.');
    else if(!['missing','empty'].includes(fileLink.status))console.log('link.txt chua hop le; nhap link theo cach cu.');
    const entered=fileLink.url??await rl.question('Link HTTPS (Enter de giu '+suggested+'): ');
'@
$cliText=$cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))
$before = @'
classifierFactory:()=>classifierFactory({directory:modelDirectory,signal})});
'@
$after = @'
classifierFactory:()=>classifierFactory({directory:modelDirectory,signal})});
    session.fileLogin=registerFileLogin(page,{base,origin,signal,canAct:()=>session.captcha.safe()&&(!session.active||session.active.navigationRestoreAllowed?.()!==false)});
    console.log('Tai khoan tu tai-khoan.txt: tep thieu/trong thi dang nhap nhu cu; khong tu doi mien khi gap xac minh.');
'@
$cliText=$cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))
$before = @'
const file=join(base,'reports','mo5trong1-ketnoi-'+startAt+'-'+Date.now()+'.json');
'@
$after = @'
report.fileLogin=session.fileLogin.snapshot();
      const file=join(base,'reports','mo5trong1-ketnoi-'+startAt+'-'+Date.now()+'.json');
'@
$cliText=$cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))
$before = @'
if(session?.captcha)failure.captcha=session.captcha.snapshot();
'@
$after = @'
if(session?.captcha)failure.captcha=session.captcha.snapshot();
    if(session?.fileLogin)failure.fileLogin=session.fileLogin.snapshot();
'@
$cliText=$cliText.Replace($before.Replace("`r`n","`n"),$after.Replace("`r`n","`n"))
}
$startupText = @'
import { setTimeout as delay } from 'node:timers/promises';
import {runFileLogin,fileLoginAuthenticated} from '../file-login.mjs';

export const LOGIN_TIMEOUT_MS = 120000;
export function normalizeTargetUrl(input, fallback = 'https://hay8888.ink/mobile/?platfrom=app&device=native#/') {
  try {
    const url = new URL((input.trim() || fallback).replaceAll('\\&', '&').replaceAll('&amp;', '&'));
    if (url.protocol !== 'https:' || url.username || url.password) throw Error();
    if (!url.hash) url.hash = '#/';
    return url.href;
  } catch { throw Error('PUBLIC_HTTPS_URL_REQUIRED'); }
}

export async function within(promise, ms = 1000, fallback = null) {
  let timer;
  try { return await Promise.race([promise, new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms); })]); }
  finally { clearTimeout(timer); }
}

// Bound manual login independently of renderer responsiveness. Never export
// a password, cookie or token; only read the page's existing login flag.
export async function waitForLogin(page, { timeoutMs = LOGIN_TIMEOUT_MS, cancelled = () => false, pollMs = 250 } = {}) {
  let finished = false, timer, monitor;
  const started = performance.now(), loginDeadlineAt = Date.now() + timeoutMs;
  function check() {
    if (cancelled()) throw Error('STOPPED');
    if (page.isClosed()) throw Error('PAGE_CLOSED');
    if (performance.now() - started >= timeoutMs) throw Error('LOGIN_TIMEOUT');
  }
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('LOGIN_TIMEOUT')), timeoutMs);
    monitor = setInterval(() => { try { check(); } catch (error) { reject(error); } }, Math.min(pollMs, 100));
  });
  const detect = (async () => {
    while (!finished) {
      check(); let loggedIn = false;
      try { loggedIn = await page.evaluate(() => {
        const flag = document.querySelector('#app')?.__vue__?.$store?.getters?.['user/loginStatus'];
        return flag === true || flag === 1;
      }); } catch {}
      if (finished) return;
      check(); if (loggedIn) { fileLoginAuthenticated(page); return; }
      void runFileLogin(page,{deadlineAt:loginDeadlineAt,cancelled}).catch(()=>{});
      await delay(Math.min(pollMs, Math.max(1, timeoutMs - (performance.now() - started))));
    }
  })();
  try { await Promise.race([detect, limit]); }
  finally { finished = true; clearTimeout(timer); clearInterval(monitor); }
}
'@
$moduleText = @'
import {open,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

const controllers=new WeakMap();
export const ACCOUNT_FILE='tai-khoan.txt',LINK_FILE='link.txt';
async function localText(path){
  let handle;
  try{
    const entry=await lstat(path);
    if(!entry.isFile()||entry.isSymbolicLink()||entry.size>8192)return {status:'invalid'};
    handle=await open(path,'r');const info=await handle.stat();
    if(!info.isFile()||info.size>8192)return {status:'invalid'};
    const buffer=Buffer.alloc(8193),{bytesRead}=await handle.read(buffer,0,buffer.length,0);
    if(bytesRead>8192)return {status:'invalid'};
    const bytes=buffer.subarray(0,bytesRead);
    const text=bytes[0]===0xff&&bytes[1]===0xfe?bytes.subarray(2).toString('utf16le'):bytes.toString('utf8').replace(/^\uFEFF/,'');
    return {status:'available',text};
  }catch(error){return {status:error?.code==='ENOENT'?'missing':'unavailable'};}
  finally{await handle?.close().catch(()=>{});}
}
export async function readLinkFile(base){
  const file=await localText(join(base,LINK_FILE));
  if(file.status!=='available')return {status:file.status,url:null};
  const lines=file.text.split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!s.startsWith('#'));
  if(!lines.length)return {status:'empty',url:null};
  try{
    if(lines.length!==1||/[\u0000-\u0020]/.test(lines[0]))throw Error();
    const url=new URL(lines[0].replaceAll('\\&','&').replaceAll('&amp;','&'));
    if(url.protocol!=='https:'||url.username||url.password||url.pathname.startsWith('/__verify/'))throw Error();
    return {status:'ready',url:url.href};
  }catch{return {status:'invalid',url:null};}
}
export async function readAccountFile(base){
  const file=await localText(join(base,ACCOUNT_FILE));
  if(file.status!=='available')return {status:file.status};
  const values=new Map();
  for(const line of file.text.split(/\r?\n/)){
    if(!line.trim()||line.trimStart().startsWith('#'))continue;
    const split=line.indexOf('=');if(split<0)return {status:'invalid'};
    const key=line.slice(0,split).trim();
    if(!['username','password'].includes(key)||values.has(key))return {status:'invalid'};
    values.set(key,line.slice(split+1));
  }
  const username=(values.get('username')??'').trim(),password=values.get('password')??'';
  if(!username||!password)return {status:'empty'};
  if(username.length>256||password.length>1024||/[\u0000\r\n]/.test(username+password))return {status:'invalid'};
  return {status:'ready',username,password};
}

// DOM handles remain attached to the inspected document. They cannot retarget a
// similarly named password input after a cross-origin navigation.
function inspectLogin(expectedOrigin){
  const normal=text=>String(text??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/Đ/g,'D').trim().toLowerCase();
  const visible=el=>!!el&&!!el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden'&&getComputedStyle(el).display!=='none';
  const enabled=el=>visible(el)&&!el.disabled&&el.getAttribute('aria-disabled')!=='true';
  if(location.origin!==expectedOrigin||document.readyState!=='complete')return {state:'page-not-ready'};
  const blocked=()=>location.pathname.startsWith('/__verify/')||
    visible(document.querySelector('#submit-btn'))&&document.querySelectorAll('.imgs-container .img-wrapper').length===6||
    [...document.querySelectorAll('.g-recaptcha,.h-captcha,[data-sitekey],iframe[src*="captcha"],input[name*="captcha" i],input[name*="otp" i],input[autocomplete="one-time-code"]')].some(visible);
  if(blocked())return {state:'verification-required'};
  if([true,1].includes(document.querySelector('#app')?.__vue__?.$store?.getters?.['user/loginStatus']))return {state:'authenticated'};
  const isLogin=el=>/^(dang nhap|log ?in|sign ?in|登录)$/.test(normal(el.textContent));
  const passwords=[...document.querySelectorAll('input[type="password"]')].filter(el=>enabled(el)&&!el.readOnly&&el.autocomplete!=='new-password');
  if(!passwords.length){
    const entries=[...document.querySelectorAll('button,a,[role="button"],.login-btn,.loginBtn')].filter(el=>enabled(el)&&isLogin(el));
    if(entries.length!==1)return {state:'form-not-supported'};
    const entry=entries[0];
    if(entry.tagName==='A'){
      try{if(new URL(entry.href,location.href).origin!==expectedOrigin||entry.target==='_blank')return {state:'form-not-supported'};}catch{return {state:'form-not-supported'};}
    }
    return {state:'entry',entry,documentId:performance.timeOrigin};
  }
  if(passwords.length!==1)return {state:'form-not-supported'};
  const password=passwords[0];let scope=password.form??password.parentElement;
  for(let depth=0;scope&&scope!==document.body&&depth<7;depth++,scope=scope.parentElement){
    const users=[...scope.querySelectorAll('input')].filter(el=>enabled(el)&&!el.readOnly&&['text','email','tel'].includes(el.type)&&el.autocomplete!=='one-time-code');
    const buttons=[...scope.querySelectorAll('button,input[type="submit"],[role="button"]')].filter(el=>enabled(el)&&isLogin(el.tagName==='INPUT'?{textContent:el.value}:el));
    if(users.length===1&&buttons.length===1){
      const form=password.form??users[0].form;
      if(form){
        try{if(new URL(form.action||location.href,location.href).origin!==expectedOrigin||form.method.toLowerCase()!=='post')return {state:'form-not-supported'};}catch{return {state:'form-not-supported'};}
      }
      return {state:'form',user:users[0],password,submit:buttons[0],documentId:performance.timeOrigin};
    }
    if(scope.id==='app'||scope.tagName==='FORM')break;
  }
  return {state:'form-not-supported'};
}
export function registerFileLogin(page,{base,origin,signal,canAct=()=>true,log=console.log,pollMs=1000,cooldownMs=15000}={}){
  let closed=false,active=null,nextCheck=0,lastFingerprint=null,lastSubmit=-Infinity,entryDocument=null,lastUserDigest=null,lastPasswordDigest=null;
  const report={version:1,source:ACCOUNT_FILE,config:'not-read',phase:'waiting',attempts:0,entryOpens:0,lastAttemptAt:null};
  const allowed=(cancelled,deadlineAt)=>!closed&&!signal?.aborted&&!cancelled()&&!page.isClosed()&&Date.now()<deadlineAt&&canAct()&&
    (()=>{try{const url=new URL(page.url());return url.origin===origin&&!url.pathname.startsWith('/__verify/');}catch{return false;}})();
  const digest=value=>createHash('sha256').update(value).digest('hex');
  const authenticated=()=>{lastFingerprint=null;lastUserDigest=null;lastPasswordDigest=null;entryDocument=null;report.phase='authenticated';};
  async function attempt({deadlineAt=Date.now()+120000,cancelled=()=>false}={}){
    if(!allowed(cancelled,deadlineAt)){report.phase='page-not-ready';return;}
    const account=await readAccountFile(base);report.config=account.status;
    if(account.status!=='ready'){report.phase='manual-login';return;}
    const fingerprint=createHash('sha256').update(account.username+'\0'+account.password).digest('hex');
    if(fingerprint===lastFingerprint||Date.now()-lastSubmit<cooldownMs){report.phase='waiting-result-or-manual';return;}
    let object,properties;
    try{
      object=await page.evaluateHandle(inspectLogin,origin);properties=await object.getProperties();
      const state=await properties.get('state').jsonValue();report.phase=state;
      if(state==='authenticated'){authenticated();return;}
      if(!['entry','form'].includes(state)||!allowed(cancelled,deadlineAt))return;
      const documentId=await properties.get('documentId').jsonValue();
      const preflight=async element=>allowed(cancelled,deadlineAt)&&await element.evaluate((el,{origin,documentId,deadlineAt})=>{
        if(Date.now()>=deadlineAt||location.origin!==origin||performance.timeOrigin!==documentId||el.ownerDocument!==document||!el.isConnected)return false;
        if(location.pathname.startsWith('/__verify/')||document.readyState!=='complete')return false;
        const visible=e=>!!e&&!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';
        if(visible(document.querySelector('#submit-btn'))&&document.querySelectorAll('.imgs-container .img-wrapper').length===6)return false;
        if([...document.querySelectorAll('.g-recaptcha,.h-captcha,[data-sitekey],iframe[src*="captcha"],input[name*="captcha" i],input[name*="otp" i],input[autocomplete="one-time-code"]')].some(visible))return false;
        if(!visible(el)||el.disabled||el.getAttribute('aria-disabled')==='true')return false;
        const form=el.form;
        return !form||(new URL(form.action||location.href,location.href).origin===origin&&form.method.toLowerCase()==='post');
      },{origin,documentId,deadlineAt}).catch(()=>false);
      const timeout=()=>Math.max(1,Math.min(2000,deadlineAt-Date.now()));
      if(state==='entry'){
        const entry=properties.get('entry')?.asElement();
        if(!entry||entryDocument===documentId||!await preflight(entry))return;
        entryDocument=documentId;await entry.click({timeout:timeout()});report.entryOpens++;report.phase='login-opened';return;
      }
      const user=properties.get('user')?.asElement(),password=properties.get('password')?.asElement(),submit=properties.get('submit')?.asElement();
      if(!user||!password||!submit||!await preflight(user))return;
      const existing=await user.inputValue(),existingPassword=await password.inputValue();
      const ownedUser=!!existing&&digest(existing)===lastUserDigest;
      const ownedPassword=!!existingPassword&&ownedUser&&digest(existingPassword)===lastPasswordDigest;
      if(existingPassword&&!ownedPassword||existing&&existing!==account.username&&!ownedUser){report.phase='manual-input-present';return;}
      // Reserve before any input. An uncertain or rejected submission is not
      // repeated with the same credentials until a confirmed login or edit.
      lastFingerprint=fingerprint;lastSubmit=Date.now();lastUserDigest=digest(account.username);lastPasswordDigest=digest(account.password);
      await user.fill(account.username,{timeout:timeout()});
      if(!await preflight(password))return;
      if(await password.inputValue()!==existingPassword){report.phase='manual-input-present';return;}
      await password.fill(account.password,{timeout:timeout()});
      if(!await preflight(submit))return;
      if(await user.inputValue()!==account.username||await password.inputValue()!==account.password){report.phase='manual-input-present';return;}
      report.attempts++;report.lastAttemptAt=new Date().toISOString();
      await submit.click({timeout:timeout()});report.phase='submitted';
      log('Da bam Dang nhap mot lan tu tai-khoan.txt; dang cho trang xac nhan.');
    }catch{report.phase='manual-login';}
    finally{
      if(properties)await Promise.allSettled([...properties.values()].map(h=>h.dispose()));
      await object?.dispose().catch(()=>{});
    }
  }
  const controller={
    run(options){
      if(closed)return Promise.resolve();if(active)return active;if(Date.now()<nextCheck)return Promise.resolve();
      nextCheck=Date.now()+pollMs;
      active=attempt(options).catch(()=>{report.phase='manual-login';}).finally(()=>{active=null;});return active;
    },authenticated,snapshot:()=>({...report}),stop(){closed=true;controllers.delete(page);}
  };
  controllers.set(page,controller);page.once('close',()=>controller.stop());return controller;
}
export function runFileLogin(page,options){return controllers.get(page)?.run(options)??Promise.resolve();}
export function fileLoginAuthenticated(page){controllers.get(page)?.authenticated();}
'@
$startupText=($startupText -replace "`r`n","`n").TrimEnd()+"`n"
$moduleText=($moduleText -replace "`r`n","`n").TrimEnd()+"`n"
$encoding=New-Object Text.UTF8Encoding($false)
$writes=@(
  @{Path=$moduleFile;Text=$moduleText;Expected=$moduleSHA;Backup=$false},
  @{Path=$startupFile;Text=$startupText;Expected=$startupAfter;Backup=($actualStartup -eq $startupBefore)},
  @{Path=$cliFile;Text=$cliText;Expected=$selected.After;Backup=($actualCLI -eq $selected.Before)}
)
try{
  foreach($item in $writes){
    $item.Previous=if(Test-Path -LiteralPath $item.Path){[IO.File]::ReadAllBytes($item.Path)}else{$null}
    $item.Temp=$item.Path+'.'+[Guid]::NewGuid().ToString('N')+'.tmp'
    $item.Moved=$false
    [IO.File]::WriteAllText($item.Temp,$item.Text,$encoding)
    if((Get-FileHash -LiteralPath $item.Temp -Algorithm SHA256).Hash.ToLowerInvariant() -ne $item.Expected){throw 'SHA256 ban va khong khop; chua kich hoat.'}
    if($item.Backup){
      $backup=$item.Path+'.before-file-login-1'
      if(Test-Path -LiteralPath $backup){
        if((Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $item.Path -Algorithm SHA256).Hash){throw 'Tep sao luu da ton tai voi noi dung khac.'}
      }else{Copy-Item -LiteralPath $item.Path -Destination $backup}
    }
  }
  foreach($item in $writes){Move-Item -LiteralPath $item.Temp -Destination $item.Path -Force;$item.Moved=$true}
  $ignoreFile=Join-Path $folder '.gitignore'
  $ignoreText=if(Test-Path -LiteralPath $ignoreFile){[IO.File]::ReadAllText($ignoreFile)}else{''}
  foreach($name in @('tai-khoan.txt','link.txt')){if(($ignoreText -split '\r?\n') -notcontains $name){$ignoreText=$ignoreText.TrimEnd()+"`n"+$name+"`n"}}
  [IO.File]::WriteAllText($ignoreFile,$ignoreText,$encoding)
  foreach($template in @(@{Name='tai-khoan.txt';Text="username=`r`npassword=`r`n"},@{Name='link.txt';Text="# Dan mot link HTTPS vao dong duoi. De trong: nhap link nhu cu.`r`n"})){
    $path=Join-Path $folder $template.Name
    if(Test-Path -LiteralPath $path){continue}
    $stream=$null
    try{
      $stream=[IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
      $bytes=(New-Object Text.UTF8Encoding($true)).GetPreamble()+[Text.Encoding]::UTF8.GetBytes($template.Text)
      $stream.Write($bytes,0,$bytes.Length)
    }catch{if($stream -or -not (Test-Path -LiteralPath $path)){throw}}finally{if($stream){$stream.Dispose()}}
  }
}catch{
  foreach($item in $writes){if($item.Moved){if($null -ne $item.Previous){[IO.File]::WriteAllBytes($item.Path,$item.Previous)}elseif(Test-Path -LiteralPath $item.Path){Remove-Item -LiteralPath $item.Path -Force}}}
  throw
}finally{foreach($item in $writes){if($item.Temp -and (Test-Path -LiteralPath $item.Temp)){Remove-Item -LiteralPath $item.Temp -Force}}}
Write-Host ('Da va doc 2 tep: '+$folder)
Write-Host 'tai-khoan.txt: dien username= va password=. Khong in mat khau ra bao cao.'
Write-Host 'link.txt: mot link HTTPS. Tep thieu/trong -> nhap link va dang nhap theo cach cu.'
Write-Host 'Sua link co hieu luc lan khoi dong tiep theo. Tai khoan doc lai khi can dang nhap.'
Write-Host 'Khong tu doi mien khi gap CAPTCHA/OTP; dang nhap tu dong tam dung tai buoc xac minh.'
Write-Host 'Dien tep tren VPS, sau do mo lai start.cmd.'
[PSCustomObject]@{Directory=$folder;Patch='file-login-1';CLI=$selected.After;Module=$moduleSHA}
