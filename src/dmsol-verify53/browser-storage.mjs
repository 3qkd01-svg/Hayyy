import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {writeJson} from './files.mjs';
import {normalizeTargetUrl,within} from './legacy/startup-link120.mjs';

export async function saveBrowserLink(base,target){
  target=normalizeTargetUrl(target);
  await mkdir(join(base,'link-login'),{recursive:true,mode:0o700});
  await writeJson(join(base,'link-login','link.json'),{version:1,url:target,savedAt:new Date().toISOString()});
}

// A full browser may visit other sites. Never serialize their storage or
// cookies into the configured account's file, even if they also use Vue.
export async function saveBrowserState({base,context,page,target,reason='periodic'}){
  const origin=new URL(target).origin,host=new URL(target).hostname;
  const proof=await within(page.evaluate(origin=>{
    const flag=document.querySelector('#app')?.__vue__?.$store?.getters?.['user/loginStatus'];
    if(location.origin!==origin||location.pathname.startsWith('/__verify/')||![true,1].includes(flag))return null;
    return {documentId:performance.timeOrigin};
  },origin).catch(()=>null),1000,null);
  if(!proof)return {state:'not-logged-in-on-configured-site',reason};
  const cookies=await context.cookies();
  const local=await within(page.evaluate(({origin,documentId})=>{
    const flag=document.querySelector('#app')?.__vue__?.$store?.getters?.['user/loginStatus'];
    if(location.origin!==origin||performance.timeOrigin!==documentId||![true,1].includes(flag))return null;
    return {origin,localStorage:Object.keys(localStorage).map(name=>({name,value:localStorage.getItem(name)}))};
  },{origin,documentId:proof.documentId}).catch(()=>null),1000,null);
  if(!local)return {state:'page-changed',reason};
  const filtered=cookies.filter(cookie=>{
    const domain=cookie.domain.replace(/^\./,'').toLowerCase();return host===domain||host.endsWith('.'+domain);
  });
  const storageState={cookies:filtered,origins:[local]};
  if(Buffer.byteLength(JSON.stringify(storageState))>8*1024*1024)return {state:'too-large',reason};
  const savedAt=new Date().toISOString();
  await mkdir(join(base,'cookie-tai-khoan'),{recursive:true,mode:0o700});
  await writeJson(join(base,'cookie-tai-khoan','session.json'),{version:1,targetOrigin:origin,savedAt,storageState});
  await saveBrowserLink(base,target);
  return {state:'saved',reason,savedAt};
}
