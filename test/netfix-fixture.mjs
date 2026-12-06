import assert from 'node:assert/strict';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
let fallback;
const legacyFixtureModule=async()=>fallback??=await import(process.env.PA1NETFIX_TEST_MODULE??'../src/pa1netfix/pa1retry500.mjs');
const browserOptions={executablePath:process.env.PROBE_TEST_BROWSER??'/usr/bin/chromium',headless:true,args:['--no-sandbox']};
export async function fixture({nativeLock=true,responseMs=40,abortIds=[],login=true,firstWarmUnavailable=false,reloadDocumentDelayMs=0,replyCodes=[1079,1079],replyDelays=null,keepSecondDisabled=false,refuseBusyClear=false,removeCardOnFirst=false,abortFirstAfterMs=0,nativeTimeoutMs=10000,replyMessages=[],replyStatuses=[],retryAfter=null,serverErrors=[],tokenGatesSocket=false,tokenFailures=0,tokenTimeoutMs=10000,nativeApi=false,nativeClaimIdOverride=null,clockOffset=0,sessionFactory=null,redirectTo=null,captureRequestMetadata=false,responseCookie=null,historyDelayMs=0,contextOptions={},renderBlockMs=0}={}){
  const sockets=new Set(),clients=new Set(),claims=[],documentRequests=[],tokenRequests=[];let documents=0;
  const html=`<!doctype html><div id="app"><div id="cards"></div><div id="modal" style="display:none"><button class="getRedPackImgCon">Open</button></div></div><script>
  if(${clockOffset}){const realNow=Date.now.bind(Date);Date.now=()=>realNow()+${clockOffset};}
  const app=document.querySelector('#app'),modal=document.querySelector('#modal');
  const root={$store:{getters:{'user/loginStatus':${login}}},$children:[]};app.__vue__=root;
  window.roomAvailableAt=0;const room={loginStatus:${login},showGrabRedPack:false,showHasBeenObtained:false,showRedPackExpired:false,rbIsOpening:false,redPackDetail:{},getChatGrabred(){},$el:app,$children:[]};
  window.cardClicks=[];window.nativeOpenClicks=[];window.completedClaims=[];window.failedClaims=[];window.nativeRequests=[];
  const openButton=document.querySelector('.getRedPackImgCon');let busy=false;
  Object.defineProperty(room,'rbIsOpening',{get:()=>busy,set(value){
    if(${refuseBusyClear}&&busy&&!value)return;busy=!!value;
    queueMicrotask(()=>{openButton.classList.toggle('rbIsOpening',busy);openButton.disabled=busy||(${keepSecondDisabled}&&window.nativeOpenClicks.length>0);});
  }});
  const history=[];function addCard(event){const card=document.createElement('button');card.className='redBag redBagPending';card.__vue__={logItem:event,redStatus:false};card.onclick=()=>{if(room.rbIsOpening)return;window.cardClicks.push({id:String(event.data.red_id),at:Date.now()});room.redPackDetail=event.data;room.showGrabRedPack=true;modal.style.display='block';};document.querySelector('#cards').append(card);}
  let visits=0;window.navs=[];window.timeouts=[];function render(){window.navs.push({hash:location.hash,at:Date.now()});if(location.hash==='#/chatRoom')visits++;root.$children=location.hash==='#/chatRoom'&&Date.now()>=window.roomAvailableAt&&(!${firstWarmUnavailable}||visits>1)?[room]:[];document.querySelector('#cards').replaceChildren();if(location.hash==='#/'){room.showGrabRedPack=false;room.rbIsOpening=false;modal.style.display='none';}else if(location.hash==='#/chatRoom'){for(const e of history)addCard(e);}}
  addEventListener('hashchange',render);render();
  function connect(){window.testSocket=new WebSocket('ws://'+location.host+'/socket');window.testSocket.onmessage=e=>{const event=JSON.parse(e.data);if(event.type!=='chat_red')return;history.push(event);if(location.hash==='#/chatRoom')addCard(event);if(${renderBlockMs}>0)queueMicrotask(()=>{window.busyStartedAt=Date.now();const end=performance.now()+${renderBlockMs};while(performance.now()<end){}window.busyEndedAt=Date.now();});};}
  const token=new XMLHttpRequest();token.open('GET','/server/chat/getToken');token.timeout=${tokenTimeoutMs};
  token.onload=()=>{if(${tokenGatesSocket}&&JSON.parse(token.responseText).code===1)connect();};
  token.send();window.timeouts.push({kind:'token',ms:token.timeout});if(!${tokenGatesSocket})connect();
  if(${historyDelayMs}>0){const historyRequest=new XMLHttpRequest();historyRequest.open('GET','/server/chat/getChatLog');historyRequest.send();}
  if(${nativeApi}){
    const nativeAdapter=function(config){return new Promise((resolve,reject)=>{
      const r=new XMLHttpRequest();window.nativeRequests.push(r);r.open('POST','/server'+config.url);r.timeout=config.timeout;
      r.setRequestHeader('content-type','application/json');r.setRequestHeader('x-native-auth','PRIVATE_AUTH');
      r.onload=()=>resolve(JSON.parse(r.responseText));r.onerror=r.onabort=r.ontimeout=()=>reject(Error('network'));
      r.send(JSON.stringify({...config.data,...(${JSON.stringify(nativeClaimIdOverride)}===null?{}:{red_id:${JSON.stringify(nativeClaimIdOverride)}}),signature:'PRIVATE_SIGNATURE'}));
    });};
    const nativeRequest=config=>Promise.resolve().then(()=>(config.adapter||nativeAdapter)(config));nativeRequest.defaults={adapter:nativeAdapter};
    const modules={d800:{d:function claim(params){return nativeRequest({url:'/chat/grabred',method:'post',data:params});}},b775:{a:nativeRequest}};
    const requireModule=name=>modules[name];requireModule.m={};requireModule.c={};
    window.webpackJsonp=[];window.webpackJsonp.push=function(chunk){for(const entry of chunk[2]||[])chunk[1][entry[0]]({}, {}, requireModule);return 1;};
  }
  openButton.onclick=()=>{if(room.rbIsOpening||openButton.disabled)return;const number=window.nativeOpenClicks.length;
    window.nativeOpenClicks.push({id:String(room.redPackDetail.red_id),at:Date.now()});room.rbIsOpening=${nativeLock};
    const r=new XMLHttpRequest();window.nativeRequests.push(r);r.open('POST','/server/chat/grabred');r.setRequestHeader('content-type','application/json');r.setRequestHeader('x-native-auth','PRIVATE_AUTH');r.timeout=${nativeTimeoutMs};
    r.onload=()=>{window.completedClaims.push(number);room.rbIsOpening=false;if(JSON.parse(r.responseText).code===1){room.showHasBeenObtained=true;room.showGrabRedPack=false;modal.style.display='none';}};
    r.onabort=()=>window.failedClaims.push(number);r.send(JSON.stringify({red_id:room.redPackDetail.red_id,signature:'PRIVATE_SIGNATURE'}));window.timeouts.push({kind:'open',ms:r.timeout});
    if(${removeCardOnFirst}&&number===0)document.querySelector('#cards').replaceChildren();
    if(${abortFirstAfterMs}>0&&number===0)setTimeout(()=>r.abort(),${abortFirstAfterMs});
  };
  </script><img src="/banner.png"><img src="/captcha/image.png">`;
  const server=http.createServer((req,res)=>{
    if(historyDelayMs>0&&req.url==='/server/chat/getChatLog'){
      const timer=setTimeout(()=>{res.setHeader('content-type','application/json');res.end('{"code":1,"data":{"list":[]}}');},historyDelayMs);
      res.on('close',()=>clearTimeout(timer));return;
    }
    if(req.url==='/server/chat/getToken'){
      tokenRequests.push({at:Date.now()});
      if(tokenRequests.length<=tokenFailures){const timer=setTimeout(()=>res.end('{}'),tokenTimeoutMs+1500);res.on('close',()=>clearTimeout(timer));return;}
      res.setHeader('content-type','application/json');res.end(JSON.stringify({code:1}));return;
    }
    if(req.url==='/server/chat/grabred'){let body='';req.on('data',x=>body+=x);req.on('end',()=>{
      const data=JSON.parse(body);assert.equal(req.headers['x-native-auth'],'PRIVATE_AUTH');assert.equal(data.signature,'PRIVATE_SIGNATURE');
      const index=claims.length;claims.push({id:String(data.red_id),at:Date.now(),...(captureRequestMetadata?{
        cookiePresent:(req.headers.cookie||'').includes('mock_session=PRIVATE_SESSION'),browserAgent:/Chrome\//.test(req.headers['user-agent']||''),
        originPresent:req.headers.origin==='http://'+req.headers.host}:{} )});if(serverErrors.includes(String(data.red_id))){req.socket.destroy();return;}
      setTimeout(()=>{res.statusCode=replyStatuses[index]??200;res.setHeader('content-type','application/json');if(retryAfter)res.setHeader('Retry-After',retryAfter);
        if(redirectTo)res.setHeader('Location',redirectTo);if(responseCookie)res.setHeader('Set-Cookie',responseCookie);
        res.end(JSON.stringify({code:replyCodes[index]??1079,msg:replyMessages[index],token:'PRIVATE_TOKEN'}));},replyDelays?.[index]??responseMs);
    });return;}
    if(req.url.endsWith('.png')){res.end();return;}
    documents++;documentRequests.push({url:req.url,dest:req.headers['sec-fetch-dest'],at:Date.now(),cookiePresent:(req.headers.cookie||'').includes('mock_session=PRIVATE_SESSION')});res.setHeader('content-type','text/html');
    if(documents>1&&reloadDocumentDelayMs){const t=setTimeout(()=>res.end(html),reloadDocumentDelayMs);res.on('close',()=>clearTimeout(t));}else res.end(html);
  });
  server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});
  const send=(s,event)=>{const b=Buffer.from(JSON.stringify(event)),h=b.length<126?Buffer.from([0x81,b.length]):Buffer.from([0x81,126,b.length>>8,b.length&255]);if(!s.destroyed)s.write(Buffer.concat([h,b]));};
  server.on('upgrade',(req,s)=>{s.on('error',()=>{});clients.add(s);s.on('close',()=>clients.delete(s));const accept=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');send(s,{type:'ping'});});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch(browserOptions),context=await browser.newContext(contextOptions),page=await context.newPage();
  const origin='http://127.0.0.1:'+server.address().port,session=await(sessionFactory??(await legacyFixtureModule()).createRetrySession)(context,page,origin);
  if(abortIds.length){
    let current;
    Object.defineProperty(session,'active',{get:()=>current,set(value){
      current=value;if(!value)return;const allow=value.allow;
      value.allow=request=>abortIds.includes(String(JSON.parse(request.postData()||'{}').red_id))?false:allow(request);
    }});
  }
  await page.goto(origin+'/#/');
  const ping=setInterval(()=>{for(const s of clients)send(s,{type:'ping'});},100);
  return {browser,context,page,session,claims,documentRequests,tokenRequests,get documents(){return documents;},disconnect(){for(const s of clients)s.destroy();},emit(id){for(const s of clients)send(s,{type:'chat_red',data:{red_id:id,limit_deposit:0,limit_turnover:0}});},
    emitData(data,type='chat_red'){for(const s of clients)send(s,{type,data});},
    async round({id=111,noEvent=false,observeOnly=false,initialWarmup=false,cancelled=()=>false,loginTimeoutMs=120000,bodyReadTimeoutMs=10000}={}){
      const {runRetryRound}=await legacyFixtureModule();
      const startAt=Date.now()+1600,endAt=startAt+3000,timer=noEvent?null:setTimeout(()=>this.emit(id),1720);
      try{return await runRetryRound(session,{startAt,endAt,leadMs:600,pollMs:25,initialWarmup,observeOnly,cancelled,loginTimeoutMs,bodyReadTimeoutMs,warmupTimeoutMs:firstWarmUnavailable?60:20000});}finally{clearTimeout(timer);}
    },async close(){clearInterval(ping);await browser.close();for(const s of sockets)s.destroy();await new Promise(r=>server.close(r));}};
}

