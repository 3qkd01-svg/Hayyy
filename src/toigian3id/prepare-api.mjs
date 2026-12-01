// The native Axios request interceptors prepare authentication and signatures.
// A private adapter captures their output without transmitting a claim.
export function installApiPreparation({key,origin}){
  if(location.origin!==origin||window[key])return;
  let request;
  function probe(){
    if(!request){
      const chunks=window.webpackJsonp;if(!Array.isArray(chunks)||chunks.push===Array.prototype.push)return {supported:false};
      try{let load;const temp=key+'_entry';chunks.push([[temp],{[temp]:(_m,_e,r)=>{load=r;}},[[temp]]]);
        if(load?.m)delete load.m[temp];if(load?.c)delete load.c[temp];
        const module=load?.('d800'),instance=load?.('b775')?.a;
        if(typeof module?.d!=='function'||!/\/chat\/grabred/.test(String(module.d))||
          typeof module?.j!=='function'||!/\/chat\/getChatLog/.test(String(module.j))||
          typeof instance!=='function'||typeof instance.getUri!=='function')return {supported:false};
        request=instance;
      }catch{return {supported:false};}
    }
    const store=document.querySelector('#app')?.__vue__?.$store;
    const login=store?.getters?.['user/loginStatus'],group=store?.getters?.['user/userInfo']?.group_id;
    let roomGroupId=null;const visit=vm=>{if(!vm||roomGroupId)return;
      if(typeof vm.getChatLog==='function'&&typeof vm.group_id==='string')roomGroupId=vm.group_id;
      for(const child of vm.$children??[])visit(child);};visit(document.querySelector('#app')?.__vue__);
    return {supported:true,loggedIn:login===true||login===1,
      userGroup:['string','number'].includes(typeof group)?String(group):null,roomGroupId};
  }
  Object.defineProperty(window,key,{value:{probe,
    async prepare({kind,redId,roomGroupId,redIdType}){
      const status=probe();if(!status.supported||!status.loggedIn)return {state:'unavailable'};
      if(kind!=='claim'&&kind!=='history')return {state:'invalid-kind'};
      if(kind==='claim'&&(typeof redId!=='string'||!/^[1-9]\d{0,39}$/.test(redId)))return {state:'invalid-id'};
      if(kind==='history'&&(typeof roomGroupId!=='string'||!roomGroupId||roomGroupId.length>200))return {state:'room-unknown'};
      const value=redIdType==='number'?Number(redId):redId;
      if(kind==='claim'&&redIdType==='number'&&(!Number.isSafeInteger(value)||String(value)!==redId))return {state:'unsafe-numeric-id'};
      let captured;
      try{await request({url:kind==='claim'?'/chat/grabred':'/chat/getChatLog',method:kind==='claim'?'post':'get',
        data:kind==='claim'?{red_id:value}:{group_id:roomGroupId,limit:100,noLoading:true},noLoading:true,timeout:60000,
        adapter(config){
          // Legacy Axios getUri() serializes params but does NOT combine its
          // baseURL. Resolve it first, as the native XHR adapter does. Passing
          // the resulting absolute URL also works with newer Axios versions.
          const relative=!/^([a-z][a-z\d+.-]*:)?\/\//i.test(config.url);
          const full=config.baseURL&&relative?config.baseURL.replace(/\/+$/,'')+'/'+config.url.replace(/^\/+/, ''):config.url;
          const uri=request.getUri({...config,url:full}),url=new URL(uri,location.href);
          const path=kind==='claim'?/\/chat\/grabred\/?$/i:/\/chat\/getChatLog\/?$/i;
          if(url.origin!==origin||!path.test(url.pathname)||url.username||url.password)throw Error('PREPARE_SCOPE');
          const method=String(config.method).toUpperCase();if(method!==(kind==='claim'?'POST':'GET'))throw Error('PREPARE_METHOD');
          let body=config.data;
          if(kind==='claim'&&(typeof body!=='string'||String(JSON.parse(body).red_id)!==redId))throw Error('PREPARE_ID');
          // XHR sends no body for GET even when Axios retains transformed data.
          // The site's interceptors already supply the actual query params.
          const raw=config.headers?.toJSON?.()??config.headers??{},headers={};
          for(const [name,value]of Object.entries(raw))if(value!=null&&!/^(host|cookie|content-length|connection|transfer-encoding|origin|referer|user-agent)$/i.test(name)){
            if(typeof value!=='string'&&typeof value!=='number')throw Error('PREPARE_HEADER');headers[name]=String(value);
          }
          headers['user-agent']=navigator.userAgent;headers.origin=origin;headers.referer=location.href;
          captured={state:'prepared',kind,url:url.href,method,headers,body:kind==='claim'?body:null,redId:kind==='claim'?redId:null,preparedAt:Date.now()};
          // This response is private to preparation, never a claim result.
          return Promise.resolve({data:{code:1,data:{}},status:200,statusText:'OK',headers:{},config});
        }});
      }catch{}
      return captured??{state:'preparation-failed'};
    }
  }});
}
