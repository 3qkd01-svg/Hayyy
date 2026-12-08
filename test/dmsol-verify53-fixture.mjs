import {installPreparationFixture} from './dmsol-autotrial-fixture.mjs';

const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNqkAAAAASUVORK5CYII=';
export const fixturePredictions=['dog','cat','pig','dog','cat','horse'].map(label=>[
  {label,score:0.96},{label:label==='dog'?'cat':'dog',score:0.01}
]);

// Only local routed HTML is used. No requests reach a real verification or
// account service. Vant login itself uses the captured framework fixture.
export async function installVerify53Fixture(context,{challenge=false,returnWithoutMobile=false}={}){
  const appRequests=await installPreparationFixture(context);
  const state={checks:0,submissions:[],appRequests,verified:!challenge};
  await context.route('**/__verify/**',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.pathname==='/__verify/submit'){
      state.submissions.push(new URLSearchParams(request.postData()).get('ct'));
      state.verified=true;
      return route.fulfill({status:302,headers:{location:returnWithoutMobile?'/':'/mobile/'},body:''});
    }
    state.checks++;
    if(state.verified)return route.fulfill({status:302,headers:{location:'/mobile/'},body:''});
    return route.fulfill({contentType:'text/html; charset=utf-8',body:
      '<!doctype html><h3>Chọn tất cả con vật Chó trong ảnh</h3><div class="imgs-container">'+
      Array.from({length:6},(_,i)=>'<div class="img-wrapper"><img class="img" src="'+image+'" data-id="cell-'+i+'"></div>').join('')+
      '</div><button id="submit-btn">Xác nhận</button><script>'+
      'document.querySelectorAll(".img-wrapper").forEach(el=>el.onclick=()=>el.classList.toggle("selected"));'+
      'document.querySelector("#submit-btn").onclick=function(){if(this.disabled)return;this.disabled=true;'+
      'const f=document.createElement("form");f.method="POST";f.action="/__verify/submit";const i=document.createElement("input");'+
      'i.name="ct";i.value=[...document.querySelectorAll(".img-wrapper.selected img")].map(el=>el.dataset.id).join(",");'+
      'f.append(i);document.body.append(f);f.submit();};</script>'});
  });
  return state;
}
