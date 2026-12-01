// Display-only optimization. Do not change WebSocket.send, login, heartbeat,
// native request signing, or the stream observed independently through CDP.
export function installMinimalChat({enabled:initialEnabled=true}={}){
  if(window.__toigianMinimal)return;
  const ordinary=new Set(['string','img','share_order','chat_game_invite','chat_dragon','chat_mini_dragon']);
  const stats={version:1,enabled:initialEnabled===true,state:initialEnabled===true?'waiting-room':'disabled',socketFilter:'waiting',socketsWrapped:0,
    displayPacketsSuppressed:0,receiptsSuppressed:0,envelopesPassed:0,controlPacketsPassed:0,
    nonJsonPassed:0,roomsMinimized:0,renderCalls:0,authRendersPreserved:0,restores:0};
  let enabled=initialEnabled===true,stopped=false,hook=null,timer=null,observer=null,until=Date.now()+120000;
  const inChat=()=>/^#\/chatRoom(?:$|\?)/.test(location.hash);
  const root=()=>document.querySelector('#app')?.__vue__;
  const loggedIn=()=>{const value=root()?.$store?.getters?.['user/loginStatus'];return value===true||value===1;};
  function verification(vm){
    const data=vm?.$data??{};
    const names=new Set([...Object.keys(data),...Object.keys(vm?.$options?.computed??{})]);
    for(const name of names)if(/captcha|verification|verify|challenge|otp/i.test(name)){
      try{if((Object.hasOwn(data,name)?data[name]:vm[name])===true)return true;}catch{return true;}
    }
    return false;
  }
  function filter(event){
    if(stopped||!enabled||!loggedIn()||verification(hook?.vm))return;
    if(typeof event.data!=='string'||event.data.length>524288){stats.nonJsonPassed++;return;}
    try{
      const item=JSON.parse(event.data);if(!item||typeof item!=='object'||Array.isArray(item)){stats.nonJsonPassed++;return;}
      const displayRow=item.data&&typeof item.data==='object'&&!Array.isArray(item.data)&&Object.hasOwn(item.data,'chat_id');
      let suppress=displayRow&&item.type==='chat_red_record';
      if(displayRow&&ordinary.has(item.type)){
        const id=item.data?.red_id;
        suppress=id==null||id===''||id===0||id==='0'||id===false;
      }
      if(suppress){
        event.stopImmediatePropagation();stats.displayPacketsSuppressed++;
        if(item.type==='chat_red_record')stats.receiptsSuppressed++;return;
      }
      if(item.type==='chat_red')stats.envelopesPassed++;else stats.controlPacketsPassed++;
    }catch{stats.nonJsonPassed++;}
  }
  const NativeWebSocket=window.WebSocket;
  let WrappedWebSocket;
  try{
    if(typeof NativeWebSocket!=='function')throw Error();
    WrappedWebSocket=new Proxy(NativeWebSocket,{construct(target,args,newTarget){
      const socket=Reflect.construct(target,args,newTarget);
      socket.addEventListener('message',filter,{capture:true});stats.socketsWrapped++;return socket;
    }});
    window.WebSocket=WrappedWebSocket;
    if(window.WebSocket!==WrappedWebSocket)throw Error();stats.socketFilter='installed';
  }catch{stats.socketFilter='unsupported';}

  function restore(){
    const previous=hook;hook=null;if(!previous)return;
    if(previous.vm.$options.render===previous.replacement){
      previous.vm.$options.render=previous.original;stats.restores++;
      if(!previous.vm._isDestroyed)previous.vm.$forceUpdate();
    }
  }
  function findRoom(){
    const stack=[root()],seen=new Set();
    while(stack.length&&seen.size<1000){const vm=stack.pop();if(!vm||seen.has(vm))continue;seen.add(vm);
      if(typeof vm.getChatGrabred==='function'&&'redPackDetail'in vm)return vm;
      stack.push(...(vm.$children||[]));}
    return null;
  }
  function supported(vm){
    const methods=vm?.$options?.methods??{},version=root()?.$options?._base?.version??'';
    return /^2\./.test(version)&&typeof vm?.$options?.render==='function'&&typeof vm.$forceUpdate==='function'&&
      !vm._isDestroyed&&vm.$el?.isConnected&&
      /chat\/chatGrabred/.test(String(methods.getChatGrabred))&&/showRedPackExpired/.test(String(methods.getChatGrabred))&&
      /chat\/getChatLog/.test(String(methods.getChatLog))&&/chatLogLastId/.test(String(methods.getChatLog))&&
      /chatLogScroll/.test(String(methods.goBottom))&&/scrollToEnd/.test(String(methods.goBottom));
  }
  function minimize(vm){
    if(!supported(vm)){stats.state='unsupported-room';observer?.disconnect();observer=null;return false;}
    const original=vm.$options.render;
    const replacement=function(h){
      if(!enabled||stopped||!loggedIn()||verification(this)){
        stats.authRendersPreserved++;return Reflect.apply(original,this,[h]);
      }
      stats.renderCalls++;
      return h('section',{attrs:{id:'toigian-chat-panel'},style:{padding:'24px',fontFamily:'sans-serif',lineHeight:'1.6'}},[
        h('h2','toigian'),h('p','Da giam phan hien thi tin nhan.'),
        h('p','Xem ket noi, ID va ket qua trong cua so chuong trinh.'),
        h('button',{attrs:{type:'button'},on:{click:()=>api.setEnabled(false)}},'Hien lai giao dien chat')]);
    };
    hook={vm,original,replacement};vm.$options.render=replacement;vm.$forceUpdate();
    stats.roomsMinimized++;stats.state='active';observer?.disconnect();observer=null;return true;
  }
  function discover(){
    clearTimeout(timer);timer=null;if(stopped||!enabled)return;
    if(hook&&(hook.vm._isDestroyed||!hook.vm.$el?.isConnected||hook.vm.$options.render!==hook.replacement))restore();
    if(!inChat()){stats.state='waiting-room';return;}
    if(loggedIn()&&!hook){const vm=findRoom();if(vm){if(minimize(vm))return;if(stats.state==='unsupported-room')return;}}
    if(hook)return;
    if(Date.now()<until)timer=setTimeout(discover,100);
  }
  function route(){
    if(stopped)return;restore();until=Date.now()+20000;
    if(enabled){stats.state='waiting-room';discover();}
  }
  const api={version:1,setEnabled(value){
    enabled=value===true;stats.enabled=enabled;clearTimeout(timer);restore();
    if(!enabled){stats.state='disabled';return;}
    until=Date.now()+20000;discover();
  },stop(){
    stopped=true;enabled=false;stats.enabled=false;stats.state='stopped';clearTimeout(timer);observer?.disconnect();restore();
    window.removeEventListener('hashchange',route);if(window.WebSocket===WrappedWebSocket)window.WebSocket=NativeWebSocket;
  },snapshot(){
    return {...stats,roomRetained:!!hook&&!hook.vm._isDestroyed&&!!hook.vm.$el?.isConnected,
      verificationVisible:verification(hook?.vm),scope:'current-document'};
  }};
  window.__toigianMinimal=api;window.addEventListener('hashchange',route);
  observer=new MutationObserver(()=>{if(!hook&&inChat()&&enabled)discover();});
  if(document.documentElement)observer.observe(document.documentElement,{childList:true,subtree:true});
  discover();
}

export function sanitizeMinimal(value){
  const states=['waiting-room','active','unsupported-room','disabled','stopped'];
  const out={enabled:value?.enabled===true,state:states.includes(value?.state)?value.state:'snapshot-unavailable',
    roomRetained:value?.roomRetained===true,verificationVisible:value?.verificationVisible===true};
  out.socketFilter=['waiting','installed','unsupported'].includes(value?.socketFilter)?value.socketFilter:'unknown';
  for(const field of ['socketsWrapped','displayPacketsSuppressed','receiptsSuppressed','envelopesPassed','controlPacketsPassed','nonJsonPassed','roomsMinimized','renderCalls','authRendersPreserved','restores'])
    if(Number.isSafeInteger(value?.[field])&&value[field]>=0)out[field]=value[field];
  return out;
}
