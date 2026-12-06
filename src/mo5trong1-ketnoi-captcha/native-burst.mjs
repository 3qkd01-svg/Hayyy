// Runs only inside the user's authenticated page. The site's request instance
// keeps its own interceptors, cookies, signatures and native XHR adapter.
export function installNativeBurst({key,origin,wakeKey}){
  if(location.origin!==origin)return false;
  if(window[key])return true;
  let request=null,adapter=null,plan=null,permit=0,inFlight=0,blocked=0,mismatched=0;
  const completed=new Set(),counts=new Map(),selected=new WeakMap();
  let armed=null,fastFlight=null,socketHook=false;
  const fastStats={armed:false,candidates:0,joined:0,mismatches:0};
  function probe(){
    if(!request){
      const chunks=window.webpackJsonp;if(!Array.isArray(chunks)||chunks.push===Array.prototype.push)return {supported:false};
      let load;const temp=key+'_entry';
      try{
        chunks.push([[temp],{[temp]:(_m,_e,r)=>{load=r;}},[[temp]]]);
        if(load?.m)delete load.m[temp];if(load?.c)delete load.c[temp];
        const claim=load?.('d800')?.d,instance=load?.('b775')?.a,native=instance?.defaults?.adapter;
        if(typeof claim!=='function'||!/\/chat\/grabred/.test(String(claim))||typeof instance!=='function'||
          typeof native!=='function'||!/XMLHttpRequest/.test(String(native)))return {supported:false};
        request=instance;adapter=native;
      }catch{return {supported:false};}
    }
    const login=document.querySelector('#app')?.__vue__?.$store?.getters?.['user/loginStatus'];
    return {supported:true,loggedIn:login===true||login===1};
  }
  const proto=XMLHttpRequest.prototype,open=proto.open,send=proto.send;
  proto.open=function(...args){
    const result=Reflect.apply(open,this,args);let match=false;
    try{const u=new URL(args[1],location.href);match=String(args[0]).toUpperCase()==='POST'&&u.origin===origin&&/\/chat\/grabred\/?$/i.test(u.pathname);}catch{}
    selected.set(this,match);return result;
  };
  proto.send=function(...args){
    if(selected.get(this)){
      let id;try{id=String(JSON.parse(args[0]).red_id);}catch{}
      const allowed=permit>0&&plan&&Date.now()>=plan.startAt&&Date.now()<plan.latestAt&&plan.ids.includes(id)&&(counts.get(id)??0)<5;
      if(!allowed){blocked++;if(plan&&!plan.ids.includes(id))mismatched++;try{this.abort();}catch{}throw new DOMException('mo5trong1 unplanned claim blocked','InvalidStateError');}
      counts.set(id,(counts.get(id)??0)+1);
    }
    return Reflect.apply(send,this,args);
  };
  function observe(event,socket){
    if(!armed||fastFlight||Date.now()<armed.startAt||Date.now()>=armed.latestAt||!/^#\/chatRoom(?:$|\?)/.test(location.hash))return;
    try{
      if(!event.isTrusted||location.origin!==origin||!armed.socketOrigins.has(new URL(socket.url).origin)||typeof event.data!=='string'||event.data.length>524288)return;
      const packet=JSON.parse(event.data),data=packet?.data;
      if(packet?.type!=='chat_red'||!data||typeof data!=='object'||Array.isArray(data))return;
      if(['limit_deposit','limit_turnover'].some(k=>data[k]!=null&&Number(data[k])!==0))return;
      const id=String(data.red_id);
      if(!/^[1-9]\d{0,39}$/.test(id)||typeof data.red_id==='number'&&!Number.isSafeInteger(data.red_id)||armed.known.has(id))return;
      if(!probe().loggedIn)return;
      // A no-op binding flushes the browser protocol notification promptly.
      // It never supplies an ID or authorizes transmission: Node still uses
      // its independently observed WebSocket frame and durable reservation.
      if(typeof window[wakeKey]==='function')void window[wakeKey]().catch(()=>{});
      const flight={epoch:armed.epoch,id,task:null};fastFlight=flight;fastStats.candidates++;
      flight.task=api.dispatch({epoch:armed.epoch,ids:[id],startAt:armed.startAt,latestAt:armed.latestAt,redIdType:typeof data.red_id});
      void flight.task.catch(()=>{});
    }catch{}
  }
  try{
    const Native=window.WebSocket;
    const Wrapped=new Proxy(Native,{construct(target,args,newTarget){
      const socket=Reflect.construct(target,args,newTarget);
      socket.addEventListener('message',event=>observe(event,socket),{capture:true});return socket;
    }});
    window.WebSocket=Wrapped;socketHook=window.WebSocket===Wrapped;
  }catch{}
  const api={
    probe,
    snapshot:()=>({counts:Object.fromEntries(counts),blocked,mismatched,inFlight,fastPath:{...fastStats}}),
    armFastWindow({epoch,startAt,latestAt,knownIds=[],socketOrigins=[]}){
      if(!socketHook||!probe().loggedIn||!Number.isSafeInteger(startAt)||!Number.isSafeInteger(latestAt)||latestAt<=startAt||
        Date.now()>=latestAt||typeof epoch!=='string'||!Array.isArray(knownIds)||knownIds.length>50000||!Array.isArray(socketOrigins)||!socketOrigins.length)return {armed:false};
      if(armed?.epoch===epoch)return {armed:true};
      if(inFlight)return {armed:false};
      fastFlight=null;armed={epoch,startAt,latestAt,known:new Set(knownIds.map(String)),socketOrigins:new Set(socketOrigins)};
      fastStats.armed=true;return {armed:true};
    },
    disarmFastWindow(){armed=null;fastStats.armed=false;},
    async dispatch({epoch,ids,startAt,latestAt,redIdType}){
      if(fastFlight?.epoch===epoch&&fastFlight.task){
        if(ids?.length===1&&fastFlight.id===ids[0]){fastStats.joined++;return fastFlight.task;}
        // A different packet order can select another ID in Node. The Node
        // gate rejects the provisional ID before any upstream transmission.
        // Wait for those rejected XHRs, then use the normal validated path.
        fastStats.mismatches++;await fastFlight.task.catch(()=>{});fastFlight=null;completed.delete(epoch);
      }
      const status=probe();
      if(!status.supported||!status.loggedIn||location.origin!==origin)return {state:'unavailable',reason:status.supported?'login-required':'native-module-changed'};
      if(inFlight||completed.has(epoch)||!Array.isArray(ids)||ids.length!==1||new Set(ids).size!==ids.length||
        ids.some(id=>typeof id!=='string'||!/^[1-9]\d{0,39}$/.test(id))||!Number.isSafeInteger(startAt)||!Number.isSafeInteger(latestAt)||
        Date.now()<startAt||Date.now()>=latestAt)return {state:'skipped',reason:'invalid-or-replayed-plan'};
      completed.add(epoch);plan={ids,startAt,latestAt};counts.clear();blocked=0;mismatched=0;
      const results=await Promise.all(ids.flatMap(id=>Array.from({length:5},async()=>{
        let value=id;if(redIdType==='number'){value=Number(id);if(!Number.isSafeInteger(value))return {id,state:'unsafe-numeric-id'};}
        inFlight++;
        try{
          await request({url:'/chat/grabred',method:'post',data:{red_id:value},timeout:60000,
            adapter(config){permit++;try{return adapter(config);}finally{permit--;}}});
          return {id,state:'returned'};
        }catch{return {id,state:'returned-with-error'};}
        finally{inFlight--;}
      })));
      plan=null;return {state:'finished',results,counts:Object.fromEntries(counts),blocked,mismatched};
    }
  };
  Object.defineProperty(window,key,{value:api});
  return true;
}
