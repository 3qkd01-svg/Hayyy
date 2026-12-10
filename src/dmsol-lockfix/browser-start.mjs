import {access,stat} from 'node:fs/promises';
import {join,win32} from 'node:path';

const missing=/executable.*(?:doesn.t exist|not found)|distribution.*not found|ENOENT/i;
const allowedCodes=new Set(['ENOENT','EACCES','EPERM','ENOSPC','ENOMEM','EMFILE','ETIMEDOUT','ECONNRESET','ECONNREFUSED','ENOTFOUND']);
const browserCodes=new Set(['BROWSER_NOT_FOUND','BROWSER_ACCESS_DENIED','BROWSER_START_FAILED','BROWSER_EXE_INVALID']);
const proxyCodes=new Set(['PROXY_CONFIG_INVALID','PROXY_FILE_UNREADABLE','PROXY_SOCKS_AUTH_UNSUPPORTED','PROXY_CONNECTION_FAILED','PROXY_ROTATION_FAILED']);
const protocolCodes=new Set(['STOPPED','WEB_ORIGIN_CHANGED_USE_FINAL_LINK','INVALID_ATTEMPT_LEDGER',
  'FILE_TOO_LARGE','INSTANCE_ALREADY_RUNNING_OR_STALE_LOCK','INSTANCE_ALREADY_RUNNING','INSTANCE_LOCK_INVALID','INSTANCE_LOCK_RECOVERY_BUSY','PUBLIC_HTTPS_URL_REQUIRED',
  'PAGE_CLOSED','LOGIN_TIMEOUT','WINDOW_ENDED','CHAT_NOT_READY','INVALID_RED_ID','INVALID_SLOT','SITE_NAVIGATION_BLOCKED']);
const stages=new Set(['configuration','browser-choice','browser-launch','browser-context','browser-page','browser-session',
  'cpu-helper','browser-lock','web-navigation','web-login','session-save','schedule','round','shutdown']);
const labels={msedge:'Microsoft Edge',chrome:'Google Chrome',custom:'tep EXE da chon'};

export function localErrorCode(error,stage){
  if(proxyCodes.has(error?.message))return error.message;
  if(browserCodes.has(error?.message))return error.message;
  if(stage==='browser-launch'){
    if(missing.test(error?.message??''))return 'BROWSER_NOT_FOUND';
    if(['EACCES','EPERM'].includes(error?.code)||/access is denied|permission denied/i.test(error?.message??''))return 'BROWSER_ACCESS_DENIED';
    return 'BROWSER_START_FAILED';
  }
  // Keep known protocol errors, but never store arbitrary exception text: it
  // may contain a token, URL, private key, response body or local user path.
  if(protocolCodes.has(error?.message))return error.message;
  if(allowedCodes.has(error?.code))return 'LOCAL_'+error.code;
  return 'LOCAL_STARTUP_ERROR';
}

export function startupDiagnostic(error,{stage,selection,now=Date.now(),platform=process.platform}={}){
  const record={version:1,build:'mo5trong1',release:'1.1.2-ketnoi',at:new Date(now).toISOString(),
    stage:stages.has(stage)?stage:'unknown',errorCode:localErrorCode(error,stage),platform,
    nodeMajor:Number(process.versions.node.split('.')[0]),browser:['msedge','chrome','custom'].includes(selection)?selection:null};
  if(allowedCodes.has(error?.code))record.osCode=error.code;
  if(error?.lock&&Number.isSafeInteger(error.lock.ownerPid))record.lock={ownerPid:error.lock.ownerPid,
    ownerMode:['scheduler','scheduled-browser','manual-browser','legacy'].includes(error.lock.ownerMode)?error.lock.ownerMode:'legacy'};
  if(Array.isArray(error?.attempts))record.browserAttempts=error.attempts.slice(0,24).map(item=>({
    browser:['msedge','chrome','custom'].includes(item.browser)?item.browser:'unknown',
    source:['channel','known-path','custom-path'].includes(item.source)?item.source:'unknown',
    errorCode:['BROWSER_NOT_FOUND','BROWSER_ACCESS_DENIED','BROWSER_START_FAILED'].includes(item.errorCode)?item.errorCode:'BROWSER_START_FAILED'}));
  return record;
}

export function startupHint(code,stage){
  if(code==='PROXY_CONFIG_INVALID')return 'proxy.txt khong hop le. Dien MOT proxy theo dang host:port, host:port:user:pass hoac URL proxy.';
  if(code==='PROXY_FILE_UNREADABLE')return 'Khong doc duoc proxy.txt. Kiem tra tep va quyen doc.';
  if(code==='PROXY_SOCKS_AUTH_UNSUPPORTED')return 'Chrome chua ho tro SOCKS5 co user/pass. Dung HTTP proxy co xac thuc hoac SOCKS5 khong user/pass.';
  if(code==='PROXY_CONNECTION_FAILED')return 'Khong ket noi/xac thuc duoc proxy. Kiem tra proxy.txt, quyen IP va dich vu proxy. Chuong trinh khong tu chuyen sang mang truc tiep.';
  if(code==='PROXY_ROTATION_FAILED')return 'API xoay proxy khong chap nhan/khong phan hoi. Kiem tra dong1 proxy.txt va thoi gian cho giua cac lan xoay. Chua mo Chrome bang proxy cu hay mang truc tiep.';
  if(code==='BROWSER_NOT_FOUND')return 'Khong tim thay Edge/Chrome. Cai trinh duyet hoac chon 3 va nhap duong dan chrome.exe/msedge.exe.';
  if(code==='BROWSER_ACCESS_DENIED')return 'Windows chan mo tep trinh duyet. Kiem tra quyen chay tep va chinh sach Windows/antivirus.';
  if(code==='BROWSER_START_FAILED')return 'Trinh duyet khong khoi dong duoc. Thu mo no thu cong, hoac chon trinh duyet con lai/tep EXE khac.';
  if(code==='BROWSER_EXE_INVALID')return 'Nhap duong dan day du den chrome.exe, msedge.exe hoac chromium.exe; khong nhap thu muc hay tham so.';
  if(code==='LOGIN_TIMEOUT')return 'Chua xac nhan dang nhap trong 120 giay. Mo lai chuong trinh va dang nhap/xac minh tren trang.';
  if(code==='SITE_NAVIGATION_BLOCKED')return 'Link da cau hinh lien tuc chuyen sang mien khac. Nhap link HTTPS trang chat con hoat dong; khong dung link Agoda/quang cao.';
  if(code==='LOCAL_EACCES'||code==='LOCAL_EPERM')return 'Khong ghi/doc duoc tep. Giai nen vao thu muc ban co quyen ghi.';
  if(stage?.startsWith('browser-'))return 'Gui tep reports/startup-error.json de xac dinh buoc loi; khong gui token hay agent.json.';
  return null;
}

export function browserPaths(browser,{base,env=process.env,platform=process.platform}={}){
  const path=platform==='win32'?win32:{join};
  const parts=browser==='msedge'?['Microsoft','Edge','Application','msedge.exe']:['Google','Chrome','Application','chrome.exe'];
  const paths=[];
  if(platform==='win32')for(const dir of [env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA])if(dir)paths.push(path.join(dir,...parts));
  if(base){
    const exe=browser==='msedge'?'msedge.exe':'chrome.exe';
    const short=browser==='msedge'?'edge':'chrome';
    for(const parent of [base,path.join(base,'..')])for(const sub of [short,`${short}-win64`,path.join('browsers',short),path.join('browsers',`${short}-win64`)])paths.push(path.join(parent,sub,exe));
  }
  return [...new Set(paths)];
}

const isFile=async path=>{try{await access(path);return (await stat(path)).isFile();}catch{return false;}};
const launchArgs=['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--dmsol-owner-pid='+process.pid];
export async function launchBrowser({launch,selection='msedge',base,env=process.env,platform=process.platform,
  executablePath,isExecutable=isFile,log=console.log,allowFallback=true,proxy}={}){
  if(!['msedge','chrome','custom'].includes(selection))throw Error('BROWSER_EXE_INVALID');
  const attempts=[];
  const attempt=async(browser,source,options)=>{
    log('Dang mo '+labels[browser]+' ('+source+')...');
    try{return {browser:await launch({headless:false,timeout:30000,args:[...launchArgs],...options,...(proxy?{proxy}:{})}),selection:browser};}
    catch(error){
      const code=localErrorCode(error,'browser-launch');attempts.push({browser,source,errorCode:code});
      if(code!=='BROWSER_NOT_FOUND')throw Object.assign(Error(code),{attempts});
      return null;
    }
  };
  if(selection==='custom'){
    const path=String(executablePath??'').trim().replace(/^"(.*)"$/,'$1');
    const paths=platform==='win32'?win32:{isAbsolute:value=>value.startsWith('/'),basename:value=>value.split('/').pop()};
    if(!paths.isAbsolute(path)||! /^(?:chrome|msedge|chromium)(?:\.exe)?$/i.test(paths.basename(path)))throw Error('BROWSER_EXE_INVALID');
    if(!await isExecutable(path))throw Object.assign(Error('BROWSER_NOT_FOUND'),{attempts});
    const result=await attempt('custom','custom-path',{executablePath:path});if(result)return result;
  }else{
    const other=selection==='msedge'?'chrome':'msedge';
    for(const browser of allowFallback?[selection,other]:[selection]){
      const fromChannel=await attempt(browser,'channel',{channel:browser});if(fromChannel)return fromChannel;
      for(const path of browserPaths(browser,{base,env,platform}))if(await isExecutable(path)){
        const fromPath=await attempt(browser,'known-path',{executablePath:path});if(fromPath)return fromPath;
      }
      if(browser===selection&&allowFallback)log('Khong tim thay '+labels[browser]+'; dang kiem tra trinh duyet con lai.');
    }
  }
  throw Object.assign(Error('BROWSER_NOT_FOUND'),{attempts});
}
