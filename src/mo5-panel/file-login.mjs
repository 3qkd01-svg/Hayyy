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
export function registerFileLogin(page,{base,origin,signal,canAct=()=>true,log=console.log,pollMs=1000,cooldownMs=15000,accountProvider=()=>readAccountFile(base)}={}){
  let closed=false,active=null,nextCheck=0,lastFingerprint=null,lastSubmit=-Infinity,entryDocument=null,lastUserDigest=null,lastPasswordDigest=null;
  const report={version:1,source:ACCOUNT_FILE,config:'not-read',phase:'waiting',attempts:0,entryOpens:0,lastAttemptAt:null};
  const allowed=(cancelled,deadlineAt)=>!closed&&!signal?.aborted&&!cancelled()&&!page.isClosed()&&Date.now()<deadlineAt&&canAct()&&
    (()=>{try{const url=new URL(page.url());return url.origin===origin&&!url.pathname.startsWith('/__verify/');}catch{return false;}})();
  const digest=value=>createHash('sha256').update(value).digest('hex');
  const authenticated=()=>{lastFingerprint=null;lastUserDigest=null;lastPasswordDigest=null;entryDocument=null;report.phase='authenticated';};
  async function attempt({deadlineAt=Date.now()+120000,cancelled=()=>false}={}){
    if(!allowed(cancelled,deadlineAt)){report.phase='page-not-ready';return;}
    const account=await accountProvider();report.config=account.status;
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
