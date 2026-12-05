import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {createCaptchaGate} from '../src/mo5trong1-ketnoi-captcha/captcha-gate.mjs';
import {animals} from '../src/mo5trong1-ketnoi-captcha/captcha/selection.mjs';
import {createSession} from '../src/mo5trong1-ketnoi-captcha/session.mjs';
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNqkAAAAASUVORK5CYII=';
const predictions=top=>animals.map(([label])=>({label,score:label===top?0.96:0.04/12}));
const clear=()=>({method:'fixture',passes:Array.from({length:3},()=>({scores:Array.from({length:6},(_,i)=>predictions([1,3,5].includes(i)?'pig':'cat'))}))});
async function until(check,ms=5000){const end=Date.now()+ms;while(!await check()){if(Date.now()>end)throw Error('Condition deadline');await delay(20);}}
async function fixture({reject=false,uncertain=false,unavailable=false,withPolicy=false,slowFirst=false}={}){
  const posts=[];let generation=0,factories=0,calls=0,disposed=false;
  const server=http.createServer((req,res)=>{
    res.setHeader('Content-Type','text/html; charset=utf-8');
    if(req.url.startsWith('/__verify/submit')){let body='';req.on('data',b=>body+=b);req.on('end',()=>{
      posts.push(new URLSearchParams(body).get('ct'));res.writeHead(302,{Location:reject?'/__verify/check':'/'});res.end();});return;}
    if(req.url.startsWith('/__verify/check')){
      generation++;res.end('<!doctype html><h3>Chọn tất cả con vật Heo trong ảnh</h3><div class="imgs-container" style="display:flex">'+
        Array.from({length:6},(_,i)=>'<div class="img-wrapper" style="width:30px;height:30px"><img class="img" src="'+image+'" data-id="nonce-'+generation+'-'+i+'"></div>').join('')+
        '</div><button id="submit-btn">Xác nhận</button><script>document.querySelectorAll(".img-wrapper").forEach(w=>w.onclick=()=>w.classList.toggle("selected"));document.querySelector("#submit-btn").onclick=function(){if(this.disabled)return;this.disabled=true;const f=document.createElement("form");f.method="POST";f.action="/__verify/submit";const i=document.createElement("input");i.name="ct";i.value=[...document.querySelectorAll(".selected img")].map(x=>x.dataset.id).join(",");f.append(i);document.body.append(f);f.submit();};</script>');return;
    }
    if(req.url==='/'){res.end('<!doctype html><p>Continue to mobile.</p>');return;}
    res.end('<!doctype html><div id="app"></div><script>document.querySelector("#app").__vue__={$store:{getters:{"user/loginStatus":true}}};localStorage.setItem("token","PRIVATE_TOKEN");</script>');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
  const context=await browser.newContext(),page=await context.newPage(),directory=await mkdtemp(join(tmpdir(),'mo5captcha-'));
  const session=withPolicy?await createSession(context,page,origin,{targetUrl:origin+'/mobile/#/lottery/48'}):null;
  const gate=createCaptchaGate({page,origin,waitingUrl:origin+'/mobile/#/lottery/48',reportDirectory:directory,pollMs:20,watcherPollMs:20,log:()=>{},
    classifierFactory:async()=>{factories++;if(unavailable)throw Error('PRIVATE_CREDENTIAL');return {source:{model:'fixture'},
      async classify(_images,{signal}={}){calls++;if(slowFirst&&calls===1)await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('STOPPED')),{once:true}));
        const value=clear();if(uncertain)for(const p of value.passes)p.scores[0]=animals.map(([label])=>({label,score:label==='cat'?0.5:label==='pig'?0.35:0.15/11}));return value;},async dispose(){disposed=true;}};}});
  if(session)session.captcha=gate;
  return {page,gate,posts,origin,get factories(){return factories;},get calls(){return calls;},get disposed(){return disposed;},
    setReject(value){reject=value;},async close(){await gate.stop();session?.navigation.stop();await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
test('a redirect to verify is solved without an explicit ensure call, then later episodes work again',{timeout:16000},async()=>{
  const f=await fixture();try{
    await f.page.goto(f.origin+'/mobile/#/lottery/48');await until(()=>f.gate.safe());
    await f.page.goto(f.origin+'/__verify/check');assert.equal(f.gate.safe(),false);
    await until(()=>f.gate.safe(),7000);assert.equal(new URL(f.page.url()).hash,'#/lottery/48');
    assert.equal(f.posts.length,1);assert.equal(f.posts[0],'nonce-1-1,nonce-1-3,nonce-1-5');
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe(),7000);
    assert.equal(f.posts.length,2);assert.equal(f.factories,1);assert.equal(f.calls,2);
    assert.equal(f.gate.snapshot().episodes.length,2);assert.ok(f.gate.snapshot().episodes.every(e=>e.automaticRequests===1));
    assert.ok(!JSON.stringify(f.gate.snapshot()).includes('PRIVATE_'));assert.ok(!JSON.stringify(f.gate.snapshot()).includes('nonce-'));
  }finally{await f.close();}assert.equal(f.disposed,true);
});
test('a rejection stops automatic confirmation for the episode and never reports ready',{timeout:10000},async()=>{
  const f=await fixture({reject:true});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.snapshot().episodes.some(e=>e.phase==='manual-required'));
    await delay(200);assert.equal(f.posts.length,1);assert.equal(f.calls,1);assert.equal(f.gate.safe(),false);
  }finally{await f.close();}
});
test('uncertain images keep the gate closed and produce no submission',{timeout:10000},async()=>{
  const f=await fixture({uncertain:true});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.snapshot().episodes.some(e=>e.phase==='manual-required'));
    await assert.rejects(f.gate.ensure({deadlineAt:Date.now()+60}),/CAPTCHA_OR_APP_NOT_READY/);
    assert.equal(f.posts.length,0);assert.equal(f.calls,1);assert.equal(f.gate.safe(),false);
  }finally{await f.close();}
});
test('missing model runtime permits ordinary app use but holds CAPTCHA for manual completion',{timeout:10000},async()=>{
  const f=await fixture({unavailable:true});try{
    assert.equal(await f.gate.prepare(),false);await f.page.goto(f.origin+'/mobile/#/lottery/48');await until(()=>f.gate.safe());
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.snapshot().episodes.some(e=>e.phase==='manual-required'));
    assert.equal(f.posts.length,0);assert.equal(f.gate.safe(),false);assert.ok(!JSON.stringify(f.gate.snapshot()).includes('PRIVATE_'));
  }finally{await f.close();}
});
test('verification still works with the actual ketnoi media and navigation policy installed',{timeout:10000},async()=>{
  const f=await fixture({withPolicy:true});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe(),7000);
    assert.equal(f.posts.length,1);assert.equal(new URL(f.page.url()).hash,'#/lottery/48');
  }finally{await f.close();}
});
test('scheduled navigation cancels an old inference before a new challenge is processed',{timeout:12000},async()=>{
  const f=await fixture({slowFirst:true});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.calls===1);
    const resume=await f.gate.pauseNavigation();await f.page.reload();assert.equal(f.posts.length,0);resume();
    await until(()=>f.gate.safe(),7000);assert.equal(f.posts.length,1);assert.equal(f.calls,2);
    assert.equal(f.posts[0],'nonce-2-1,nonce-2-3,nonce-2-5');
  }finally{await f.close();}
});
test('an unresponsive renderer cannot defeat the gate deadline or prevent shutdown',{timeout:7000},async()=>{
  const f=await fixture();try{
    await f.page.goto(f.origin+'/mobile/#/lottery/48');await until(()=>f.gate.safe());
    await f.page.goto(f.origin+'/__verify/check');
    const evaluate=f.page.evaluate.bind(f.page);f.page.evaluate=()=>new Promise(()=>{});
    const started=Date.now();await assert.rejects(f.gate.ensure({deadlineAt:Date.now()+80}),/CAPTCHA_OR_APP_NOT_READY/);
    assert.ok(Date.now()-started<1000);await f.gate.stop();f.page.evaluate=evaluate;
  }finally{await f.close();}
});
