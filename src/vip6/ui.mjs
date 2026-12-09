// Inspect the real visible widget and modal already rendered by the site.
// There is no chat injection, request interception, guessing or direct API.
export function installUi({key,origin,applicationPath}){
  const visible=el=>!!el?.isConnected&&!!el.getClientRects().length&&getComputedStyle(el).display!=='none'&&
    getComputedStyle(el).visibility!=='hidden'&&getComputedStyle(el).pointerEvents!=='none'&&
    !el.matches(':disabled,[disabled],[aria-disabled="true"]');
  const valid=id=>['string','number'].includes(typeof id)&&/^[1-9]\d{0,39}$/.test(String(id))&&
    (typeof id!=='number'||Number.isSafeInteger(id));
  const path=value=>value.replace(/\/{2,}/g,'/').replace(/\/?$/,'/');
  function inspect(){
    const root=document.querySelector('#app')?.__vue__,queue=[root],seen=new Set();let room=null;
    while(queue.length&&seen.size<1000){const vm=queue.pop();if(!vm||seen.has(vm))continue;seen.add(vm);
      if(typeof vm.getChatGrabred==='function'&&'redPackDetail'in vm&&'showGrabRedPack'in vm){room=vm;break;}
      queue.push(...(vm.$children??[]));}
    const widget=document.querySelector('.redBagAniBox'),control=widget?.querySelector('.aniBox');
    const data=widget?.__vue__?.redNotifyList?.[0],button=room?.$el?.querySelector('.getRedPackImgCon');
    const verification=location.pathname.startsWith('/__verify/')||
      visible(document.querySelector('#submit-btn'))&&document.querySelectorAll('.imgs-container .img-wrapper').length===6||
      [...document.querySelectorAll('.g-recaptcha,.h-captcha,[data-sitekey],iframe[src*="captcha"]')].some(visible);
    const state={documentId:performance.timeOrigin,onSite:location.origin===origin,
      appPath:path(location.pathname)===path(applicationPath),appReady:document.readyState==='complete'&&!!root,
      verification,loggedIn:[true,1].includes(root?.$store?.getters?.['user/loginStatus']),
      inChat:/^#\/chatRoom(?:$|\?)/.test(location.hash),roomFound:!!room,
      modalOpen:!!room?.showGrabRedPack,modalId:valid(room?.redPackDetail?.red_id)?String(room.redPackDetail.red_id):null,
      resultVisible:!!(room?.showHasBeenObtained||room?.showRedPackExpired),
      opening:!!room?.rbIsOpening||!!button?.classList.contains('rbIsOpening'),openVisible:visible(button),
      redId:visible(widget)&&visible(control)&&valid(data?.red_id)?String(data.red_id):null,
      eligible:!!data&&!['limit_deposit','limit_turnover'].some(k=>data[k]!=null&&Number(data[k])!==0)};
    return {state,control,button};
  }
  Object.defineProperty(window,key,{configurable:true,value:{
    inspect:()=>inspect().state,
    click({kind,redId,documentId}){
      const {state,control,button}=inspect();
      if(state.documentId!==documentId||!state.onSite||!state.appPath||!state.appReady||!state.loggedIn||
        !state.inChat||state.verification||!state.roomFound||state.resultVisible)return {clicked:false,reason:'page-not-ready'};
      if(kind==='side'){
        if(state.modalOpen||state.redId!==redId||!state.eligible)return {clicked:false,reason:'widget-changed'};
        control.click();return {clicked:true,at:Date.now()};
      }
      if(kind==='open'&&state.modalOpen&&state.modalId===redId&&!state.opening&&state.openVisible){
        button.click();return {clicked:true,at:Date.now()};
      }
      return {clicked:false,reason:'open-not-ready-or-id-changed'};
    }
  }});
}
