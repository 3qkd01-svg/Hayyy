import {installVantFixture} from './dmsol-vant-fixture.mjs';

export async function installPreparationFixture(context){
  const requests=await installVantFixture(context);
  await context.addInitScript(()=>{
    function room(){
      const root=window.fixtureRoot;if(!root)return;
      root.getChatGrabred=()=>{};root.redPackDetail={};
      Object.defineProperty(root,'loginStatus',{configurable:true,get:()=>root.$store.getters['user/loginStatus']});
    }
    addEventListener('hashchange',room);
    addEventListener('DOMContentLoaded',()=>{
      room();window.fixtureNativeCalls=0;
      const root=window.fixtureRoot;
      if(localStorage.getItem('fixture-auth')==='1')root.$store.getters['user/loginStatus']=true;
      document.addEventListener('submit',()=>setTimeout(()=>{
        if(root.$store.getters['user/loginStatus'])localStorage.setItem('fixture-auth','1');
      },20),true);
      const nativeAdapter=function(){window.fixtureNativeCalls++;const native=XMLHttpRequest;throw Error('No real claim is allowed in this fixture');};
      const request=config=>Promise.resolve().then(()=>(config.adapter??nativeAdapter)(config));request.defaults={adapter:nativeAdapter};
      const modules={d800:{d:function claim(params){return request({url:'/chat/grabred',data:params});}},b775:{a:request}};
      const load=name=>modules[name];load.m={};load.c={};
      const old=window.webpackJsonp.push;
      window.webpackJsonp.push=function(payload){old.call(this,payload);for(const entry of payload[2]??[])payload[1][entry[0]]({}, {}, load);return 1;};
    });
  });
  return requests;
}
