import {within} from './startup-login.mjs';

// Passive observation of the single native UI action. Never route, intercept,
// forward, replay or create a network request here.
export function observeRequests({context,page,origin,current,onBlocked=()=>{}}){
  const records=new WeakMap();let closed=false,cooldownUntil=0;
  const limit=response=>{
    const value=response.headers()['retry-after'];let ms=60000;
    if(/^\d+$/.test(value??''))ms=Math.max(ms,Number(value)*1000);
    else if(value&&Number.isFinite(Date.parse(value)))ms=Math.max(ms,Date.parse(value)-Date.now());
    cooldownUntil=Math.max(cooldownUntil,Date.now()+ms);
  };
  const onRequest=request=>{
    try{
      const attempt=current(),url=new URL(request.url());
      if(!attempt?.openClickedAt||request.method()!=='POST'||url.origin!==origin||!/\/chat\/grabred\/?$/i.test(url.pathname)||request.frame()!==page.mainFrame())return;
      const body=request.postData();if(!body||body.length>1048576||String(JSON.parse(body).red_id)!==attempt.redId)return;
      const row={number:attempt.requests.length+1,sentAt:new Date().toISOString(),httpStatus:null,applicationCode:null,state:'pending',responseMs:null};
      attempt.requests.push(row);records.set(request,{attempt,row,mono:performance.now()});
    }catch{}
  };
  const onResponse=response=>{
    try{
      const url=new URL(response.url());if(url.origin===origin&&response.status()===475)onBlocked();
      if(url.origin===origin&&response.status()===429)limit(response);
      const rec=records.get(response.request());if(!rec||rec.attempt.finalized)return;
      rec.row.httpStatus=response.status();rec.row.responseMs=Math.round(performance.now()-rec.mono);
    }catch{}
  };
  const onFinished=request=>{
    const rec=records.get(request);if(!rec||rec.attempt.finalized)return;
    rec.row.state='reading-response';
    void(async()=>{
      let code=null;
      try{
        const response=await request.response();
        if(Number(response.headers()['content-length']??0)<=524288){
          const bytes=await within(response.body(),3000,null);
          if(bytes&&bytes.length<=524288){const value=JSON.parse(bytes.toString('utf8')).code;
            if(['number','string'].includes(typeof value)&&/^\d{1,9}$/.test(String(value)))code=Number(value);}
        }
      }catch{}
      if(closed||rec.attempt.finalized)return;
      rec.row.applicationCode=code;rec.row.state='finished';rec.row.finishedMs=Math.round(performance.now()-rec.mono);
      if(code===1049)cooldownUntil=Math.max(cooldownUntil,Date.now()+60000);
      if(code===475)onBlocked();
    })();
  };
  const onFailed=request=>{
    const rec=records.get(request);if(!rec||rec.attempt.finalized)return;
    rec.row.state='failed';rec.row.finishedMs=Math.round(performance.now()-rec.mono);
    rec.row.failure=request.failure()?.errorText?.match(/ERR_[A-Z_]+/)?.[0]??'NETWORK_ERROR';
  };
  const listeners=[['request',onRequest],['response',onResponse],['requestfinished',onFinished],['requestfailed',onFailed]];
  for(const [name,fn]of listeners)context.on(name,fn);
  return {cooldownUntil:()=>cooldownUntil,stop(){closed=true;for(const [name,fn]of listeners)context.off(name,fn);}};
}
