import {mkdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {defaults,nextSlot,slotTimes,atomicJson} from './config.mjs';
import {registerFileLogin,fileLoginAuthenticated} from './file-login.mjs';
import {installChatLight,sanitizeChatLightSnapshot} from './chat-light.mjs';

export function inspectSite({includeBalance=true}={}){
 const visible=e=>!!e&&!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';
 const verify=location.pathname.replace(/\/{2,}/g,'/').startsWith('/__verify/')||
   visible(document.querySelector('#submit-btn'))&&document.querySelectorAll('.imgs-container .img-wrapper').length===6||
   [...document.querySelectorAll('.g-recaptcha,.h-captcha,iframe[src*="captcha"],input[autocomplete="one-time-code"]')].some(visible);
 const loggedIn=[true,1].includes(document.querySelector('#app')?.__vue__?.$store?.getters?.['user/loginStatus']);
 let balance=null;
 if(includeBalance&&loggedIn&&!verify){
  const direct=[...document.querySelectorAll('[data-balance],#balance,.user-balance,.wallet-balance')].filter(visible);
  const values=new Set(direct.map(e=>(e.textContent??'').trim()).filter(s=>s.length<80&&/\d/.test(s)));
  if(values.size===1)balance=[...values][0];
  if(!balance){
   const labels=[...document.querySelectorAll('span,label,p')].slice(0,500).filter(visible);
   const amounts=new Set();
   for(const e of labels){const text=(e.textContent??'').trim();
    const match=/^(?:số dư(?: tài khoản)?|balance|余额)\s*[:：]?\s*([0-9][0-9.,\s]*(?:VNĐ|VND|đ|₫)?)$/iu.exec(text);
    if(match&&text.length<90)amounts.add(match[1].trim());
   }
   if(amounts.size===1)balance=[...amounts][0];
  }
 }
 return {ready:document.readyState==='complete'&&!!document.querySelector('#app')?.__vue__,verify,loggedIn,balance};
}
const bounded=(promise,ms,fallback)=>new Promise(resolve=>{
 const timer=setTimeout(()=>resolve(fallback),ms);
 Promise.resolve(promise).then(v=>{clearTimeout(timer);resolve(v);},()=>{clearTimeout(timer);resolve(fallback);});
});
export function createRunner({browser,settings,base,now=Date.now,pollMs=1000}){
 let context=null,page=null,helper=null,controller=null,busy=null,generation=0,cdp=null,configuration=null,loginDeadline=0;
 let entered=false,waitingRouted=false,lastBalanceRead=0,site={verify:false,loggedIn:false},httpBlocked=false;
 const state={active:false,paused:false,phase:'stopped',message:'Chưa chạy lịch',plan:null,balance:null,balanceAt:null,
   origin:null,loggedIn:false,ws:{open:0,frames:0,lastFrame:null},chatLight:null,events:[],lastHTTP:null};
 function note(message){state.message=message;state.events.unshift({at:now(),message});state.events=state.events.slice(0,60);}
 const savePath=()=>join(base,'private','session-'+createHash('sha256').update((state.origin??'')+'\0'+(configuration?.username??'')).digest('hex').slice(0,16)+'.json');
 async function saveSession(){if(!context||!site.loggedIn||site.verify)return;
  const current=context;const storage=await bounded(current.storageState(),2000,null);if(storage)await atomicJson(savePath(),{origin:state.origin,storage}).catch(()=>{});
 }
 async function closeTarget(){helper?.stop();helper=null;const previous=context;context=null;page=null;cdp=null;await previous?.close().catch(()=>{});}
 function pause(message){state.paused=true;state.phase='paused';note(message);}
 const onOrigin=()=>{try{return new URL(page.url()).origin===state.origin;}catch{return false;}};
 async function openTarget(epoch){
  state.phase='opening';note('Đang mở Chrome và tải trang');
  const origin=state.origin;let storageState;
  try{const saved=JSON.parse(await readFile(savePath(),'utf8'));if(saved.origin===origin)storageState=saved.storage;}catch{}
  const created=await browser.newContext({viewport:{width:400,height:900},serviceWorkers:'block',ignoreHTTPSErrors:false,...(storageState?{storageState}:{})});
  if(epoch!==generation||!state.active){await created.close();return;}
  context=created;if(configuration.lightChat)await context.addInitScript(installChatLight,{enabled:true,dropReceipts:true,maxRows:40});
  page=await context.newPage();const target=page;
  context.on('page',extra=>{if(extra!==target)void extra.close().catch(()=>{});});
  target.on('response',response=>{try{if(response.request().isNavigationRequest()&&response.request().frame()===target.mainFrame()){
   state.lastHTTP=response.status();if(response.status()===475||response.status()===429){httpBlocked=true;pause('Trang trả HTTP '+response.status()+'. Tạm dừng để bạn kiểm tra trên trang.');}
  }}catch{}});
  target.on('websocket',socket=>{
   state.ws.open++;socket.on('framereceived',()=>{state.ws.frames++;state.ws.lastFrame=now();});
   socket.on('close',()=>{state.ws.open=Math.max(0,state.ws.open-1);});
  });
  try{
   cdp=await context.newCDPSession(target);await cdp.send('Page.enable');
   const frameId=(await cdp.send('Page.getFrameTree')).frameTree.frame.id;
   cdp.on('Fetch.requestPaused',event=>{void(async()=>{
    const main=event.resourceType==='Document'&&event.frameId===frameId;
    if(main&&new URL(event.request.url).origin!==origin){
     pause('Trang muốn chuyển sang miền khác. Kiểm tra link trước khi chạy lại.');
     return cdp.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'BlockedByClient'});
    }
    await cdp.send('Fetch.continueRequest',{requestId:event.requestId});
   })().catch(()=>{});});
   await cdp.send('Fetch.enable',{patterns:[{resourceType:'Document',requestStage:'Request'}]});
   await cdp.send('Network.setBlockedURLs',{urls:['*.mp4*','*.webm*','*.m3u8*','*://*.doubleclick.net/*']});
  }catch{
   await target.route('**/*',route=>{
    const request=route.request();
    if(request.isNavigationRequest()&&request.frame()===target.mainFrame()&&new URL(request.url()).origin!==origin){
     pause('Trang muốn chuyển sang miền khác. Kiểm tra link trước khi chạy lại.');return route.abort('blockedbyclient');
    }return route.continue();
   });
  }
  controller=new AbortController();
  helper=registerFileLogin(target,{origin,signal:controller.signal,canAct:()=>state.active&&!state.paused&&!site.verify&&!httpBlocked,
   accountProvider:async()=>configuration.username&&configuration.password?{status:'ready',username:configuration.username,password:configuration.password}:{status:'empty'},
   log:()=>note('Đã bấm đăng nhập một lần; đang chờ trang xác nhận')});
  loginDeadline=now()+120000;
  const home=new URL(configuration.links[configuration.selected]);home.hash='#/';
  try{await target.goto(home.href,{waitUntil:'domcontentloaded',timeout:20000});}catch{
   if(epoch===generation&&state.active&&!state.paused)note('Trang tải chậm; tiếp tục kiểm tra trong thời gian đăng nhập');
  }
 }
 async function route(hash){const target=page,origin=state.origin;return bounded(target.evaluate(({origin,hash,deadlineAt})=>{
  if(Date.now()>deadlineAt||location.origin!==origin||location.pathname.startsWith('/__verify/'))return false;
  if(document.readyState!=='complete')return false;location.hash=hash;return true;
 },{origin,hash,deadlineAt:now()+1500}),1600,false);}
 async function tick(){
  if(!state.active||state.paused)return;
  const epoch=generation,time=now();
  if(!page){if(time>=state.plan.openAt)await openTarget(epoch);return;}
  if(page.isClosed()){pause('Cửa sổ trang đã đóng. Dừng lịch rồi bắt đầu lại khi cần.');return;}
  if(!onOrigin()){pause('Trang không còn ở miền đã chọn.');return;}
  const includeBalance=(!state.plan||time<state.plan.startAt-5000||time>state.plan.startAt+60000)&&time-lastBalanceRead>15000;
  const snapshot=await bounded(page.evaluate(inspectSite,{includeBalance}),1500,null);
  if(epoch!==generation||!state.active)return;
  if(!snapshot){note('Giao diện phản hồi chậm; chưa báo sẵn sàng');return;}
  site=snapshot;state.loggedIn=site.loggedIn;
  if(site.verify){pause('Trang yêu cầu xác minh. Hoàn tất trên Chrome rồi bấm Tiếp tục.');return;}
  if(includeBalance){lastBalanceRead=time;if(snapshot.balance!==null){state.balance=snapshot.balance;state.balanceAt=time;}
   if(configuration.lightChat)state.chatLight=await bounded(page.evaluate(()=>window.__pa1ChatLight?.snapshot()),600,null).then(s=>sanitizeChatLightSnapshot(s));
  }
  if(!site.loggedIn){
   state.phase='login';if(time>=loginDeadline){pause('Chưa đăng nhập sau 120 giây. Kiểm tra tài khoản hoặc đăng nhập trên trang.');return;}
   await bounded(helper.run({deadlineAt:loginDeadline,cancelled:()=>!state.active||state.paused}),1000,null);return;
  }
  fileLoginAuthenticated(page);
  if(!waitingRouted){waitingRouted=true;await saveSession();await route('#/lottery/48');note('Đã đăng nhập. Đang chờ lịch vào phòng chat');}
  if(!entered&&time>=state.plan.chatAt&&time<state.plan.startAt+60000){
   entered=true;if(await route('#/chatRoom?firstBackPath=%2Flottery%2F32')){state.phase='chat';note('Đã mở phòng chat. Theo dõi và thao tác trên trang.');}
   else pause('Chưa mở được phòng chat; kiểm tra cửa sổ trang.');
  }
  if(!entered)state.phase='waiting-chat';
  if(time>=state.plan.endAt){
   await saveSession();await route('#/lottery/48');
   state.plan=slotTimes(nextSlot(time,configuration.hours),configuration,time);entered=false;waitingRouted=false;
   if(configuration.openAt55)await closeTarget();
   state.phase='waiting';note('Đã kết thúc phiên. Chờ mốc tiếp theo.');
  }
 }
 const api={
  snapshot:()=>JSON.parse(JSON.stringify({...state,now:now(),fileLogin:helper?.snapshot()??null})),
  start(){if(state.active)throw Error('Lịch đang chạy.');configuration=settings.get();generation++;state.active=true;state.paused=false;
   state.origin=new URL(configuration.links[configuration.selected]).origin;state.plan=slotTimes(nextSlot(now(),configuration.hours),configuration,now());
   state.balance=null;state.balanceAt=null;state.loggedIn=false;state.lastHTTP=null;state.ws={open:0,frames:0,lastFrame:null};
   state.phase='waiting';entered=false;waitingRouted=false;httpBlocked=false;site={verify:false,loggedIn:false};note('Đã bắt đầu lịch');},
  async stop(){state.active=false;state.paused=false;generation++;controller?.abort();await saveSession();await closeTarget();state.phase='stopped';note('Đã dừng lịch');},
  async resume(){if(!state.active||!page||page.isClosed())throw Error('Chưa có trang để tiếp tục.');
   const result=await bounded(page.evaluate(inspectSite),1500,null);
   if(!onOrigin()||!result?.ready||result.verify)throw Error('Trang chưa sẵn sàng hoặc vẫn yêu cầu xác minh.');
   site=result;httpBlocked=false;state.paused=false;loginDeadline=now()+120000;note('Đã kiểm tra trang. Tiếp tục lịch.');},
  async focus(){if(!page||page.isClosed())throw Error('Tab trang đích chưa mở.');await page.bringToFront();},
  async refreshBalance(){if(!page||page.isClosed())throw Error('Tab trang đích chưa mở.');const s=await bounded(page.evaluate(inspectSite),1500,null);
   if(!s?.loggedIn||s.verify)throw Error('Chỉ đọc số dư khi trang đã đăng nhập và không yêu cầu xác minh.');
   state.balance=s.balance;state.balanceAt=s.balance===null?null:now();return state.balance;},
  tick(){if(busy)return busy;busy=tick().catch(()=>{if(state.active)pause('Không hoàn tất được thao tác. Kiểm tra trang rồi tiếp tục.');}).finally(()=>{busy=null;});return busy;},
  async close(){clearInterval(timer);await this.stop();}
 };
 const timer=setInterval(()=>{void api.tick();},pollMs);timer.unref?.();return api;
}
