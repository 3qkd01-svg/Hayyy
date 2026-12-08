import {open,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

const controllers=new WeakMap();
export const ACCOUNT_FILE='dang-nhap.txt',LINK_FILE='link.txt';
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
  const lines=file.text.split(/\r\n|\n|\r/);
  if(lines.slice(2).some(line=>line.trim()))return {status:'invalid'};
  const username=(lines[0]??'').trim(),password=lines[1]??'';
  if(!username||!password)return {status:'empty'};
  if(username.length>256||password.length>1024||/[\u0000\r\n]/.test(username+password))return {status:'invalid'};
  return {status:'ready',username,password};
}

// DOM handles remain attached to the inspected document. They cannot retarget a
// similarly named password input after a cross-origin navigation.
function inspectLogin(expectedOrigin){
  const normal=text=>String(text??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/Đ/g,'D').replace(/\s+/g,' ').trim().toLowerCase();
  const visible=el=>!!el&&!!el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden'&&getComputedStyle(el).display!=='none';
  const enabled=el=>visible(el)&&!el.disabled&&el.getAttribute('aria-disabled')!=='true'&&
    !el.closest('[disabled],[aria-disabled="true"],[inert]')&&getComputedStyle(el).pointerEvents!=='none';
  if(location.origin!==expectedOrigin||document.readyState!=='complete')return {state:'page-not-ready'};
  const blocked=()=>location.pathname.startsWith('/__verify/')||
    visible(document.querySelector('#submit-btn'))&&document.querySelectorAll('.imgs-container .img-wrapper').length===6||
    [...document.querySelectorAll('.g-recaptcha,.h-captcha,[data-sitekey],iframe[src*="captcha"],input[name*="captcha" i],input[name*="otp" i],input[autocomplete="one-time-code"]')].some(visible);
  if(blocked())return {state:'verification-required'};
  if([true,1].includes(document.querySelector('#app')?.__vue__?.$store?.getters?.['user/loginStatus']))return {state:'authenticated'};
  const isLogin=el=>[el.innerText??el.textContent,el.getAttribute?.('aria-label'),el.tagName==='INPUT'?el.value:null]
    .some(value=>/^(dang nhap|click de dang nhap|log ?in|sign ?in|登录|点击登入)$/.test(normal(value)));
  const knownVantForm=form=>{
    const vm=form?.__vue__,method=vm?.$options?.methods?.onSubmit;
    return !!form?.classList.contains('van-form')&&vm?.$el===form&&vm?.$options?.name==='van-form'&&
      typeof vm.onSubmit==='function'&&typeof vm.submit==='function'&&typeof vm._vnode?.data?.on?.submit==='function'&&
      typeof method==='function'&&/\.preventDefault\s*\(/.test(Function.prototype.toString.call(method))&&
      /\.submit\s*\(/.test(Function.prototype.toString.call(method));
  };
  const elements='button,a,[role="button"],input[type="button"],input[type="submit"],div,span';
  const choose=(entries,after=null)=>{
    if(after){const below=entries.filter(el=>el.getBoundingClientRect().top>=after.getBoundingClientRect().top);if(below.length)entries=below;}
    const semantic=entries.filter(el=>el.matches('button,a,[role="button"],input'));
    const pool=semantic.length?semantic:entries.filter(el=>!entries.some(child=>child!==el&&el.contains(child)));
    const rank=el=>!after&&el.closest('header,nav,[role="navigation"],.header,.home-header')?0:1;
    return pool.sort((a,b)=>rank(a)-rank(b)||a.getBoundingClientRect().top-b.getBoundingClientRect().top||a.getBoundingClientRect().left-b.getBoundingClientRect().left)[0];
  };
  const safeEntry=el=>{
    const anchors=[el.closest('a'),...el.querySelectorAll('a')].filter(Boolean);
    try{return anchors.every(anchor=>new URL(anchor.href,location.href).origin===expectedOrigin&&anchor.target!=='_blank');}catch{return false;}
  };
  const passwords=[...document.querySelectorAll('input[type="password"]')].filter(el=>enabled(el)&&!el.readOnly&&el.autocomplete!=='new-password');
  const unsupported=(reason,extra={})=>({state:'form-not-supported',diagnostic:{reason,passwordFields:passwords.length,...extra}});
  if(!passwords.length){
    const entries=[...document.querySelectorAll(elements)].filter(el=>enabled(el)&&isLogin(el)&&!el.querySelector('input')&&safeEntry(el)&&!el.closest('form'));
    const entry=choose(entries);if(!entry)return unsupported('no-login-entry-or-password');
    return {state:'entry',entry,documentId:performance.timeOrigin};
  }
  if(passwords.length!==1)return unsupported('multiple-password-fields');
  const password=passwords[0];let scope=password.form??password.parentElement;
  let controls={usernameFields:0,submitCandidates:0};
  for(let depth=0;scope&&scope!==document.body&&depth<7;depth++,scope=scope.parentElement){
    const users=[...scope.querySelectorAll('input')].filter(el=>enabled(el)&&!el.readOnly&&['text','email','tel'].includes(el.type)&&el.autocomplete!=='one-time-code');
    const submits=[...scope.querySelectorAll(elements)].filter(el=>enabled(el)&&isLogin(el)&&!el.querySelector('input')&&safeEntry(el));
    const submit=choose(submits,password);controls={usernameFields:users.length,submitCandidates:submits.length};
    if(users.length===1&&submit){
      const form=password.form??users[0].form;
      const nativeSubmit=submit.tagName==='BUTTON'&&submit.type==='submit'||submit.tagName==='INPUT'&&submit.type==='submit';
      const frameworkForm=!!form&&knownVantForm(form);
      const passiveForm=!!form&&!form.getAttribute('method')&&!form.getAttribute('action')&&(!nativeSubmit||frameworkForm);
      if(form){
        try{if(new URL(form.action||location.href,location.href).origin!==expectedOrigin||form.method.toLowerCase()!=='post'&&!passiveForm)return unsupported('unsupported-form-submit',{...controls,method:form.method.toLowerCase(),frameworkForm});}catch{return unsupported('invalid-form-action',controls);}
      }
      return {state:'form',user:users[0],password,submit,passiveForm,frameworkForm,documentId:performance.timeOrigin};
    }
    if(scope.id==='app'||scope.tagName==='FORM')break;
  }
  return unsupported('form-controls-not-found',controls);
}

export function registerFileLogin(page,{base,origin,signal,canAct=()=>true,log=console.log,pollMs=1000,cooldownMs=15000,latestAt=()=>Infinity}={}){
  let closed=false,active=null,nextCheck=0,lastFingerprint=null,lastSubmit=-Infinity,entryDocument=null,lastUserDigest=null,lastPasswordDigest=null,lastHint=null;
  const report={version:1,source:ACCOUNT_FILE,config:'not-read',phase:'waiting',attempts:0,entryOpens:0,lastAttemptAt:null,lastErrorCode:null,formDiagnostic:null};
  function announce(){
    if(closed)return;
    const key=report.config+'|'+report.phase+'|'+report.lastErrorCode;if(key===lastHint)return;lastHint=key;
    const config={missing:'Khong tim thay dang-nhap.txt canh start.cmd.',empty:'dang-nhap.txt chua du tai khoan dong 1 va mat khau dong 2.',invalid:'dang-nhap.txt sai dinh dang hai dong.',unavailable:'Khong doc duoc dang-nhap.txt.'};
    const phase={'form-not-supported':'Chua nhan dien duoc nut/bang Dang nhap. Xem muc login trong startup-error.json.',
      'login-opened':'Da mo bang Dang nhap; dang cho hai o nhap.',
      'manual-input-present':'Phat hien noi dung ban da tu nhap; khong ghi de.',
      'verification-required':'Dang nhap dang cho buoc xac minh/OTP.',
      'page-not-ready':'Trang chua san sang de tu dang nhap; dang cho tai/xac minh.',
      'authenticated':'Da xac nhan dang nhap.',
      'waiting-result-or-manual':'Da thu cap thong tin nay; dang cho ket qua hoac thao tac cua ban.'};
    const text=report.phase==='authenticated'?phase.authenticated:config[report.config]??phase[report.phase]??(report.lastErrorCode?'Khong thao tac duoc bieu mau ('+report.lastErrorCode+').':null);
    if(text)log('TU DANG NHAP: '+text+(report.phase==='form-not-supported'&&report.formDiagnostic?.reason?' ('+report.formDiagnostic.reason+')':''));
  }
  const allowed=(cancelled,deadlineAt)=>!closed&&!signal?.aborted&&!cancelled()&&!page.isClosed()&&Date.now()<deadlineAt&&canAct()&&
    (()=>{try{const url=new URL(page.url());return url.origin===origin&&!url.pathname.startsWith('/__verify/');}catch{return false;}})();
  const digest=value=>createHash('sha256').update(value).digest('hex');
  const authenticated=()=>{lastFingerprint=null;lastUserDigest=null;lastPasswordDigest=null;entryDocument=null;report.phase='authenticated';announce();};
  async function attempt({deadlineAt=Date.now()+120000,cancelled=()=>false}={}){
    deadlineAt=Math.min(deadlineAt,latestAt());
    if(!allowed(cancelled,deadlineAt)){report.phase='page-not-ready';return;}
    const account=await readAccountFile(base);report.config=account.status;
    if(account.status!=='ready'){report.phase='manual-login';return;}
    report.lastErrorCode=null;
    const fingerprint=createHash('sha256').update(account.username+'\0'+account.password).digest('hex');
    if(fingerprint===lastFingerprint||Date.now()-lastSubmit<cooldownMs){report.phase='waiting-result-or-manual';return;}
    let object,properties;
    try{
      object=await page.evaluateHandle(inspectLogin,origin);properties=await object.getProperties();
      const state=await properties.get('state').jsonValue();report.phase=state;
      report.formDiagnostic=properties.has('diagnostic')?await properties.get('diagnostic').jsonValue():null;
      if(state==='authenticated'){authenticated();return;}
      if(!['entry','form'].includes(state)||!allowed(cancelled,deadlineAt))return;
      const documentId=await properties.get('documentId').jsonValue();
      const passiveForm=properties.has('passiveForm')?await properties.get('passiveForm').jsonValue():false;
      const frameworkForm=properties.has('frameworkForm')?await properties.get('frameworkForm').jsonValue():false;
      const preflight=async element=>allowed(cancelled,deadlineAt)&&await element.evaluate((el,{origin,documentId,deadlineAt,passiveForm,frameworkForm})=>{
        if(Date.now()>=deadlineAt||location.origin!==origin||performance.timeOrigin!==documentId||el.ownerDocument!==document||!el.isConnected)return false;
        if(window.__dmsolQuietMode===true||location.pathname.startsWith('/__verify/')||document.readyState!=='complete')return false;
        const visible=e=>!!e&&!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';
        if(visible(document.querySelector('#submit-btn'))&&document.querySelectorAll('.imgs-container .img-wrapper').length===6)return false;
        if([...document.querySelectorAll('.g-recaptcha,.h-captcha,[data-sitekey],iframe[src*="captcha"],input[name*="captcha" i],input[name*="otp" i],input[autocomplete="one-time-code"]')].some(visible))return false;
        if(!visible(el)||el.disabled||el.getAttribute('aria-disabled')==='true')return false;
        const form=el.form??el.closest('form');
        const vm=form?.__vue__,method=vm?.$options?.methods?.onSubmit;
        const knownVant=!!form?.classList.contains('van-form')&&vm?.$el===form&&vm?.$options?.name==='van-form'&&
          typeof vm.onSubmit==='function'&&typeof vm.submit==='function'&&typeof vm._vnode?.data?.on?.submit==='function'&&
          typeof method==='function'&&/\.preventDefault\s*\(/.test(Function.prototype.toString.call(method))&&/\.submit\s*\(/.test(Function.prototype.toString.call(method));
        return !form||(new URL(form.action||location.href,location.href).origin===origin&&
          (form.method.toLowerCase()==='post'||passiveForm&&!form.getAttribute('method')&&!form.getAttribute('action')&&(!frameworkForm||knownVant)));
      },{origin,documentId,deadlineAt,passiveForm,frameworkForm}).catch(()=>false);
      const timeout=()=>Math.max(1,Math.min(2000,deadlineAt-Date.now()));
      if(state==='entry'){
        const entry=properties.get('entry')?.asElement();
        if(!entry||entryDocument===documentId||!await preflight(entry))return;
        await entry.click({timeout:timeout()});entryDocument=documentId;report.entryOpens++;report.phase='login-opened';return;
      }
      const user=properties.get('user')?.asElement(),password=properties.get('password')?.asElement(),submit=properties.get('submit')?.asElement();
      if(!user||!password||!submit||!await preflight(user))return;
      const existing=await user.inputValue(),existingPassword=await password.inputValue();
      const ownedUser=!!existing&&digest(existing)===lastUserDigest;
      const ownedPassword=!!existingPassword&&ownedUser&&digest(existingPassword)===lastPasswordDigest;
      const matchesFile=existing===account.username&&existingPassword===account.password;
      if(!matchesFile&&(existingPassword&&!ownedPassword||existing&&existing!==account.username&&!ownedUser)){report.phase='manual-input-present';return;}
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
      await submit.click({timeout:timeout()});if(report.phase!=='authenticated')report.phase='submitted';
      log('Da bam Dang nhap mot lan tu dang-nhap.txt; dang cho trang xac nhan.');
    }catch(error){report.phase='manual-login';report.lastErrorCode=error?.name==='TimeoutError'?'ELEMENT_TIMEOUT':'FORM_INTERACTION_FAILED';}
    finally{
      if(properties)await Promise.allSettled([...properties.values()].map(h=>h.dispose()));
      await object?.dispose().catch(()=>{});
    }
  }
  const controller={
    run(options){
      if(closed)return Promise.resolve();if(active)return active;if(Date.now()<nextCheck)return Promise.resolve();
      nextCheck=Date.now()+pollMs;
      active=attempt(options).catch(()=>{report.phase='manual-login';report.lastErrorCode='FORM_INTERACTION_FAILED';}).finally(()=>{active=null;announce();});return active;
    },authenticated,snapshot:()=>({...report}),stop(){closed=true;controllers.delete(page);}
  };
  controllers.set(page,controller);page.once('close',()=>controller.stop());return controller;
}
export function runFileLogin(page,options){return controllers.get(page)?.run(options)??Promise.resolve();}
export function fileLoginAuthenticated(page){controllers.get(page)?.authenticated();}
