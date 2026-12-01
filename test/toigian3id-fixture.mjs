import http from 'node:http';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createSession} from '../src/toigian3id/session.mjs';

export async function fixture({slot=Date.parse('2030-01-01T19:00:00+07:00'),untilSlotMs=700,
  codeFor=()=>1,resetClaims=false,redirectClaims=false}={}){
  const real=Date.now;let offset=slot-untilSlotMs-real();Date.now=()=>real()+offset;
  const claims=[],clients=new Set(),sockets=new Set(),historyRequests=[],connections=[];
  let history=[];
  const html=()=>`<!doctype html><div id="app"></div><script>
    {const real=Date.now;Date.now=()=>real()+${offset};}
    const app=document.querySelector('#app'),root=app.__vue__={$store:{getters:{'user/loginStatus':true,'user/userInfo':{group_id:'VIP'}}},$children:[]};
    const room={group_id:'ROOM',getChatLog(){},$children:[]};let socket;
    function render(){const chat=location.hash==='#/chatRoom';root.$children=chat?[room]:[];
      if(chat&&!socket)socket=new WebSocket('ws://'+location.host+'/socket');
      if(!chat&&socket){socket.close();socket=null;}}
    addEventListener('hashchange',render);render();
    const request=async config=>{config={...config,baseURL:location.origin+'/server',headers:{'content-type':'application/json','x-native-auth':'PRIVATE_AUTH'}};
      if(config.method==='get'){config.params=config.data;config.data=undefined;}else config.data=JSON.stringify({...config.data,signature:'PRIVATE_SIGNATURE'});
      return (await config.adapter(config)).data;};
    request.getUri=config=>config.baseURL+'/'+config.url.replace(/^\\//,'')+(config.params?'?'+new URLSearchParams(config.params):'');
    const modules={d800:{d:function claim(data){return request({url:'/chat/grabred',method:'post',data});},
      j:function history(data){return request({url:'/chat/getChatLog',method:'get',data});}},b775:{a:request}};
    const load=name=>modules[name];load.m={};load.c={};window.webpackJsonp=[];
    window.webpackJsonp.push=chunk=>{for(const e of chunk[2]||[])chunk[1][e[0]]({},{},load);return 1;};
    localStorage.setItem('auth','PRIVATE_TOKEN');
  </script>`;
  const server=http.createServer((req,res)=>{
    if(req.url.startsWith('/server/chat/getChatLog')){
      historyRequests.push(req.url);res.setHeader('content-type','application/json');res.end(JSON.stringify({code:1,data:{list:history},token:'PRIVATE_TOKEN'}));return;
    }
    if(req.url==='/server/chat/grabred'){
      let body='';req.on('data',b=>body+=b);req.on('end',()=>{
        const payload=JSON.parse(body);claims.push({id:String(payload.red_id),at:Date.now(),auth:req.headers['x-native-auth'],signature:payload.signature,
          cookie:req.headers.cookie,origin:req.headers.origin,agent:req.headers['user-agent']});
        if(resetClaims){req.socket.destroy();return;}
        if(redirectClaims){res.statusCode=307;res.setHeader('location','/another-claim');res.end();return;}
        res.setHeader('content-type','application/json');res.end(JSON.stringify({code:codeFor(String(payload.red_id)),msg:'test result',token:'PRIVATE_TOKEN'}));
      });return;
    }
    res.setHeader('content-type','text/html');res.end(html());
  });
  const emit=packet=>{
    const bytes=Buffer.from(JSON.stringify(packet)),header=bytes.length<126?Buffer.from([0x81,bytes.length]):Buffer.from([0x81,126,bytes.length>>8,bytes.length&255]);
    for(const socket of clients)if(!socket.destroyed)socket.write(Buffer.concat([header,bytes]));
  };
  server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
  server.on('upgrade',(req,socket)=>{
    clients.add(socket);connections.push(Date.now());socket.on('error',()=>{});socket.on('data',()=>{});socket.on('close',()=>clients.delete(socket));
    const accept=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
    setTimeout(()=>emit({type:'ping'}),5);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']}),context=await browser.newContext();
  await context.addCookies([{name:'session',value:'PRIVATE_COOKIE',url:origin}]);const page=await context.newPage();
  const session=await createSession(context,page,origin);await page.goto(origin+'/#/');
  return {browser,context,page,session,origin,claims,connections,historyRequests,
    advance(next,until=500){slot=next;offset=slot-until-real();},
    history(rows){history=rows;},
    emit(id,fields={}){emit({type:'chat_red',time:slot/1000,data:{red_id:id,chat_id:'100',user_group:['VIP'],limit_deposit:0,limit_turnover:0,...fields}});},
    async close(){Date.now=real;await browser.close();for(const socket of sockets)socket.destroy();await new Promise(r=>server.close(r));}
  };
}
