// Runs only inside the user's authenticated page. The site's request instance
// keeps its own interceptors, cookies, signatures and native XHR adapter.
export function installNativeBurst({key,origin}){
  if(location.origin!==origin)return false;
  if(window[key])return true;
  let request=null,adapter=null,plan=null,permit=0,inFlight=0,blocked=0,mismatched=0;
  const completed=new Set(),counts=new Map(),selected=new WeakMap();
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
  Object.defineProperty(window,key,{value:{
    probe,
    snapshot:()=>({counts:Object.fromEntries(counts),blocked,mismatched,inFlight}),
    async dispatch({epoch,ids,startAt,latestAt,redIdType}){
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
  }});
  return true;
}
