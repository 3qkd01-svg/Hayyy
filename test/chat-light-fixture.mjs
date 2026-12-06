import http from 'node:http';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
const target=new URL(process.env.PA1LIGHT_TEST_MODULE??'../src/pa1light/pa1retry500.mjs',import.meta.url);
let legacyPromise;
const legacy=()=>legacyPromise??=import(target);
const factory=await readFile(new URL('../experiments/results/chat-store-factory-nov19.txt',import.meta.url),'utf8');
const methods=JSON.parse(await readFile(new URL('../experiments/results/chat-room-methods-nov19.json',import.meta.url),'utf8'));
const libraryRoot=process.env.PA1LIGHT_TEST_LIB_ROOT??'/tmp/pa1light-test-libs/node_modules';
const vue=await readFile(libraryRoot+'/vue/dist/vue.runtime.js');
const vuex=await readFile(libraryRoot+'/vuex/dist/vuex.js');

export const packet=(type,id=1)=>({type,time:'2026-11-19T04:00:00Z',data:{chat_id:id,red_id:type==='chat_red'?id:undefined,nickname:'test',money:4,text:'test message',limit_deposit:0,limit_turnover:0,device_type:0}});
export function defaultHistory(){return Array.from({length:100},(_,i)=>packet(i===40?'chat_red':i===60?'future-control':'string',i+1));}
export async function lightFixture({enabled=true,history=defaultHistory(),replyCode=1,unsupported=false,sessionFactory=null}={}){
  const claims=[],apiCalls=[],sockets=new Set(),clients=new Set();
  const browser=await chromium.launch({executablePath:process.env.PROBE_TEST_BROWSER??'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
  const context=await browser.newContext(),page=await context.newPage();
  const setup=`
    Vue.config.productionTip=false;Vue.config.devtools=false;Vue.use(Vuex);
    window.testMetrics={updates:0,addedNodes:0,scrolls:0,pullFinished:0,opens:0};
    const publicFactory=(${factory}),moduleExports={};
    const api={j(params){return fetch('/mock/history'+(params.chat_id?'?more=1':'')).then(r=>r.json()).then(value=>{window.testHistoryResponse=value;return value;});},
      d(params){return new Promise((resolve,reject)=>{const r=new XMLHttpRequest();r.open('POST','/server/chat/grabred');r.setRequestHeader('content-type','application/json');r.setRequestHeader('x-native-auth','PRIVATE_AUTH');r.timeout=10000;r.onload=()=>resolve(JSON.parse(r.responseText));r.onerror=r.onabort=r.ontimeout=()=>reject(Error('network'));r.send(JSON.stringify({...params,signature:'PRIVATE_SIGNATURE'}));});}};
    const remove=(list,predicate)=>{const result=[];for(let i=list.length-1;i>=0;i--)if(predicate(list[i]))result.unshift(...list.splice(i,1));return result;};
    const requirePublic=name=>name==='2b0e'?{default:Vue}:name==='c04c'?remove:name==='d800'?api:{};
    requirePublic.r=object=>Object.defineProperty(object,'__esModule',{value:true});
    requirePublic.n=value=>{const get=()=>value;get.a=value;return get;};
    publicFactory({},moduleExports,requirePublic);
    if(${unsupported})moduleExports.default.mutations.INSERT_CHAT_LOG=(state,item)=>{state.chatLog=state.chatLog.concat(item);state.scrollDown++;};
    const store=new Vuex.Store({state:{socketMessage:null},getters:{socketMessage:state=>state.socketMessage},mutations:{SOCKET_MESSAGE(state,value){state.socketMessage=value;}},
      modules:{chat:moduleExports.default,user:{namespaced:true,state:{},getters:{loginStatus:()=>true}},userCenter:{namespaced:true,actions:{getUserBalance:()=>Promise.resolve({})}}}});
    window.testStore=store;window.testOriginalInsert=store._mutations['chat/INSERT_CHAT_LOG'][0];
    const nativeMethods={${Object.values(methods).join(',')}};
    const Card={props:['logItem','chatGrabredIdList'],computed:{redStatus(){return this.chatGrabredIdList.includes(String(this.logItem.data.red_id));}},
      render(h){return h('button',{class:'redBag redBagPending',on:{click:()=>this.$emit('open',this.logItem)}},'envelope');}};
    const Room={data:()=>({loginStatus:true,isMember:true,showGrabRedPack:false,showHasBeenObtained:false,showRedPackExpired:false,showAppDownloadPrompt:false,
      rbIsOpening:false,redPackDetail:{},chattGrabredObjs:{},chatGrabredErrorObj:{},redTimeDownClear:{},curTime:{},isShowRedBagAni:false,
      isChatLogLoading:false,hasMoreChatLog:true,chatLogLastId:0,befor100LogId:0,autoScroll:true,scrolled:true,
      chatMsgTypeArr:['string','share_order','chat_red','img','chat_dragon','chat_mini_dragon','minigame_jackpot','mission_reward']}),
      computed:{socketMessage(){return store.state.socketMessage;},chatLog(){return store.state.chat.chatLog;},scrollDown(){return store.state.chat.scrollDown;},redNotifyList(){return store.state.chat.redNotifyList;},
        chatLogDeleteList(){return store.state.chat.chatLogDeleteList;},clientId(){return store.state.chat.client_id;},privateMsgLists(){return [];},chatGrabredIdList(){return Object.keys(this.chattGrabredObjs);},groupId(){return 'fixture';},shieldShareOrder(){return false;},autoShareOrder(){return true;}},
      watch:{socketMessage:nativeMethods.socketMessage,scrollDown:nativeMethods.scrollDown},
      methods:{getChatGrabred:nativeMethods.getChatGrabred,getChatLog:nativeMethods.getChatLog,loadMoreChatlog:nativeMethods.loadMoreChatlog,
        refreshChatLog:nativeMethods.refreshChatLog,isShowList:nativeMethods.isShowList,goBottom:nativeMethods.goBottom,
        showRedPackDetail(data){this.redPackDetail=data;this.showHasBeenObtained=true;},saveChatGrabredIdToObj(id,data){this.$set(this.chattGrabredObjs,String(id),data);},
        saveChatGrabredErrorId(id,data){this.$set(this.chatGrabredErrorObj,String(id),data);},$t:key=>key,
        selectCard(item){if(!this.rbIsOpening){this.redPackDetail=item.data;this.showGrabRedPack=true;}}},
      mounted(){window.testRoom=this;this.$refs.chatLogScroll={scrollRefresh(){},scrollToEnd(){window.testMetrics.scrolls++;},scroll:{finishPullDown(){window.testMetrics.pullFinished++;}}};this.getChatLog();},
      updated(){window.testMetrics.updates++;},
      render(h){return h('section',[
        h('ul',{class:'chatLogContentUL'},this.chatLog.map((item,index)=>h('li',{key:index,class:'logItemLI',style:{display:this.isShowList(item)?'':'none'}},
          item.type==='chat_red'?[h(Card,{props:{logItem:item,chatGrabredIdList:this.chatGrabredIdList},on:{open:this.selectCard}})]:
          item.type==='chat_red_record'?[h('span','winner'),h('span','received'),h('span','4')]:
          [h('div',{class:'message'},[h('span','avatar'),h('b','name'),h('div',Array.from({length:12},(_,n)=>h('span','text '+n)))])]))),
        h('div',{style:{display:this.showGrabRedPack?'':'none'}},[h('button',{class:'getRedPackImgCon',attrs:{disabled:this.rbIsOpening},on:{click:()=>{window.testMetrics.opens++;this.getChatGrabred();}}},'Open')]),
        this.showHasBeenObtained?h('div',{class:'own-result'},'received'):null]);}
    };
    new Vue({el:'#app',store,data:{hash:location.hash},created(){window.addEventListener('hashchange',()=>{this.hash=location.hash;});},
      render(h){return h('div',{attrs:{id:'app'}},[this.hash.startsWith('#/chatRoom')?h(Room):h('div','home')]);}});
    new MutationObserver(records=>{for(const r of records)window.testMetrics.addedNodes+=r.addedNodes.length;}).observe(document.querySelector('#app'),{childList:true,subtree:true});
    const socket=new WebSocket('ws://'+location.host+'/socket');socket.onmessage=message=>{const event=JSON.parse(message.data);if(event.type!=='ping')store.commit('SOCKET_MESSAGE',event);};
  `;
  const server=http.createServer((req,res)=>{
    apiCalls.push(req.url.split('?')[0]);
    if(req.url==='/vue.js'){res.setHeader('content-type','application/javascript');res.end(vue);return;}
    if(req.url==='/vuex.js'){res.setHeader('content-type','application/javascript');res.end(vuex);return;}
    if(req.url==='/setup.js'){res.setHeader('content-type','application/javascript');res.end(setup);return;}
    if(req.url.startsWith('/mock/history')){res.setHeader('content-type','application/json');res.end(JSON.stringify({code:1,data:{list:history,pinned_msg:{list:[]},red_notify:[],private_msg_list:{list:[],unread_count:0}}}));return;}
    if(req.url==='/server/chat/grabred'){
      let body='';req.on('data',data=>body+=data);req.on('end',()=>{const value=JSON.parse(body);
        assert.equal(req.headers['x-native-auth'],'PRIVATE_AUTH');assert.equal(value.signature,'PRIVATE_SIGNATURE');claims.push(value.red_id);
        res.setHeader('content-type','application/json');res.end(JSON.stringify({code:replyCode,msg:'test result',data:{red_id:value.red_id,money:4,is_done:1}}));});return;
    }
    res.setHeader('content-type','text/html');res.end('<!doctype html><div id="app"></div><script src="/vue.js"></script><script src="/vuex.js"></script><script src="/setup.js"></script>');
  });
  server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
  const send=(socket,value)=>{const body=Buffer.from(JSON.stringify(value)),header=body.length<126?Buffer.from([0x81,body.length]):Buffer.from([0x81,126,body.length>>8,body.length&255]);if(!socket.destroyed)socket.write(Buffer.concat([header,body]));};
  server.on('upgrade',(request,socket)=>{socket.on('error',()=>{});clients.add(socket);socket.on('close',()=>clients.delete(socket));
    const accept=createHash('sha1').update(request.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');send(socket,{type:'ping'});
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort('blockedbyclient'));
  const create=sessionFactory??(await legacy()).createRetrySession;
  const session=await create(context,page,origin,{chatLightEnabled:enabled});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+'/#/');await page.waitForFunction(()=>!!window.testStore);
  const ping=setInterval(()=>{for(const socket of clients)send(socket,{type:'ping'});},100);
  return {browser,context,page,session,origin,claims,apiCalls,errors,emit(event){for(const socket of clients)send(socket,event);},
    async enter(){await page.evaluate(()=>{location.hash='#/chatRoom';});await page.waitForFunction(()=>window.testRoom&&!window.testRoom._isDestroyed&&window.testStore.state.chat.chatLog.length>0);await page.waitForTimeout(1250);},
    async round(id=111){const {runRetryRound}=await legacy();const startAt=Date.now()+1600,timer=setTimeout(()=>this.emit(packet('chat_red',id)),1720);
      try{return await runRetryRound(session,{startAt,endAt:startAt+3000,leadMs:600,pollMs:25,initialWarmup:false});}finally{clearTimeout(timer);}},
    async close(){clearInterval(ping);await browser.close();for(const socket of sockets)socket.destroy();await new Promise(r=>server.close(r));}};
}
