export const CHAT_HASH='#/chatRoom?firstBackPath=%2Flottery%2F32',HOME_HASH='#/',WAITING_HASH='#/lottery/48';
const normalizedPath=value=>value.replace(/\/{2,}/g,'/').replace(/\/?$/,'/');
export function applicationUrls(value){
  const base=new URL(value);
  if(base.pathname.startsWith('/__verify/'))base.pathname='/mobile/';
  const route=hash=>{const url=new URL(base);url.hash=hash;return url.href;};
  return {chat:route(CHAT_HASH),home:route(HOME_HASH),waiting:route(WAITING_HASH)};
}
// Keep the saved application URL intact. Only the initial check uses this
// same-origin endpoint, never /mobile/__verify/check or a saved verify URL.
export function verificationEntryUrl(value){
  const url=new URL(applicationUrls(value).waiting);
  url.pathname='/__verify/check';url.hash='#/';
  return url.href;
}
export function onApplicationPath(value,target){
  try{const current=new URL(value),expected=new URL(target);
    return current.origin===expected.origin&&normalizedPath(current.pathname)===normalizedPath(expected.pathname);
  }catch{return false;}
}
