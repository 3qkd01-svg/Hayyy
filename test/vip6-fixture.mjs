import {installVantFixture} from './dmsol-vant-fixture.mjs';
export const TARGET='https://vip6.fixture.invalid/mobile/?platfrom=app&device=native#/chatRoom';
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNqkAAAAASUVORK5CYII=';
export async function installVip6Fixture(context,{loggedIn=true,redId='12345',responseMs=0,applicationCode=1,
  disabledOpen=false,changeModalId=false,verification=false}={}){
  const requests=await installVantFixture(context),state={claims:[],finished:0,requests};
  await context.route('**/chat/grabred',async route=>{
    state.claims.push(JSON.parse(route.request().postData()).red_id);
    if(responseMs)await new Promise(resolve=>setTimeout(resolve,responseMs));
    await route.fulfill({contentType:'application/json',body:JSON.stringify({code:applicationCode})}).catch(()=>{});state.finished++;
  });
  await context.route('**/photo.png',route=>route.fulfill({contentType:'image/png',body:Buffer.from(png,'base64')}));
  if(verification)await context.route('**/mobile/**',route=>route.fulfill({contentType:'text/html',body:
    '<h3>Verification fixture</h3><div class="imgs-container">'+Array.from({length:6},()=>'<div class="img-wrapper"></div>').join('')+'</div><button id="submit-btn">Confirm</button>'}));
  await context.addInitScript(({loggedIn,redId,disabledOpen,changeModalId})=>{
    addEventListener('DOMContentLoaded',()=>{
      const root=window.fixtureRoot;if(!root)return;
      if(loggedIn||localStorage.getItem('fixture-auth')==='1')root.$store.getters['user/loginStatus']=true;
      document.addEventListener('submit',()=>setTimeout(()=>{
        if(root.$store.getters['user/loginStatus'])localStorage.setItem('fixture-auth','1');
      },20),true);
      const portal=document.createElement('div');portal.innerHTML='<div class="redBagAniBox"><button class="aniBox">Side bag</button></div>'+
        '<div id="modal" style="display:none"><button class="getRedPackImgCon">Mở</button></div>';
      document.body.append(portal);
      const modal=portal.querySelector('#modal'),widget=portal.querySelector('.redBagAniBox'),button=portal.querySelector('.getRedPackImgCon');
      const room={getChatGrabred(){},redPackDetail:{},showGrabRedPack:false,rbIsOpening:false,showHasBeenObtained:false,showRedPackExpired:false,$el:portal,$children:[]};
      Object.defineProperty(room,'loginStatus',{get:()=>root.$store.getters['user/loginStatus']});root.$children.push(room);
      window.fixtureClicks={side:0,open:0};window.fixtureRoutes=[{hash:location.hash,at:Date.now()}];
      function reset(){room.showGrabRedPack=false;room.rbIsOpening=false;room.showHasBeenObtained=false;room.showRedPackExpired=false;modal.style.display='none';}
      window.fixtureSetId=id=>{reset();widget.__vue__={redNotifyList:id?[{red_id:id,limit_deposit:0,limit_turnover:0}]:[]};};
      window.fixtureSetId(redId);
      portal.querySelector('.aniBox').onclick=()=>{
        window.fixtureClicks.side++;room.redPackDetail={red_id:changeModalId?'99999':widget.__vue__.redNotifyList[0].red_id};
        room.showGrabRedPack=true;modal.style.display='block';button.disabled=disabledOpen;
      };
      button.onclick=()=>{
        if(room.rbIsOpening)return;window.fixtureClicks.open++;room.rbIsOpening=true;
        fetch('/chat/grabred',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({red_id:room.redPackDetail.red_id})})
          .then(response=>response.json()).then(()=>{room.rbIsOpening=false;room.showGrabRedPack=false;modal.style.display='none';});
      };
      addEventListener('hashchange',()=>{window.fixtureRoutes.push({hash:location.hash,at:Date.now()});if(location.hash==='#/')reset();});
    });
  },{loggedIn,redId,disabledOpen,changeModalId});
  return state;
}
