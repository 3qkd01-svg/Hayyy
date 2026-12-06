import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {createIdleRouteCycle,IDLE_INTERVAL_MS,IDLE_CHAT_STAY_MS} from '../src/mo5trong1-ketnoi-captcha/idle-route-cycle.mjs';

async function fixture(){
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
  const context=await browser.newContext();
  await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><div id="app"></div><script>
    const app=document.querySelector('#app');app.__vue__={$store:{getters:{'user/loginStatus':true}}};
    window.navs=[];function note(){navs.push({hash:location.hash,at:Date.now()});}
    addEventListener('hashchange',note);note();</script>`}));
  const page=await context.newPage(),origin='https://idle.example';
  await page.goto(origin+'/mobile/#/lottery/48');
  return {page,origin,captcha:{safe:()=>!new URL(page.url()).pathname.startsWith('/__verify/')},
    navigation:{failed:()=>false},bootstrapBusy:()=>false,close:()=>browser.close()};
}
async function until(check){const end=Date.now()+2000;while(!await check()){if(Date.now()>end)throw Error('Condition deadline');await delay(5);}}
test('idle visits alternate chat and lottery in one tab, and stop before scheduled preparation',{timeout:6000},async()=>{
  assert.equal(IDLE_INTERVAL_MS,300000);assert.equal(IDLE_CHAT_STAY_MS,5000);
  const f=await fixture();try{
    const untilAt=Date.now()+600;
    const cycle=createIdleRouteCycle(f,{untilAt,intervalMs:60,chatStayMs:30,routeTimeoutMs:60,pollMs:5});
    await cycle.run();const navs=await f.page.evaluate(()=>window.navs);
    assert.ok(cycle.report.cycles>=2);assert.equal(cycle.report.state,'completed');
    assert.ok(navs.slice(1).every((n,i)=>n.hash===(i%2===0?'#/chatRoom?firstBackPath=%2Flottery%2F32':'#/lottery/48')));
    assert.ok(navs.every(n=>n.at<untilAt));assert.equal(new URL(f.page.url()).hash,'#/lottery/48');
  }finally{await f.close();}
});
test('a verification redirect defers idle navigation without leaving the verification document',{timeout:6000},async()=>{
  const f=await fixture();try{
    const cycle=createIdleRouteCycle(f,{untilAt:Date.now()+600,intervalMs:40,chatStayMs:100,routeTimeoutMs:60,pollMs:5});
    const task=cycle.run();await until(()=>new URL(f.page.url()).hash.startsWith('#/chatRoom'));
    await f.page.goto(f.origin+'/__verify/check');await task;
    assert.equal(new URL(f.page.url()).pathname,'/__verify/check');assert.equal(cycle.report.cycles,0);assert.ok(cycle.report.skipped>0);
  }finally{await f.close();}
});
test('a delayed renderer command expires and cannot overwrite the later scheduled route',{timeout:6000},async()=>{
  const f=await fixture();let release;try{
    const evaluate=f.page.evaluate.bind(f.page);f.page.evaluate=(fn,data)=>new Promise(resolve=>{release=()=>resolve(evaluate(fn,data));});
    const cycle=createIdleRouteCycle(f,{untilAt:Date.now()+300,intervalMs:30,chatStayMs:20,routeTimeoutMs:40,pollMs:5});
    await cycle.run();assert.equal(cycle.report.routeTimeouts,1);assert.ok(release);
    f.page.evaluate=evaluate;await evaluate(()=>{location.hash='#/scheduled';});release();await delay(30);
    assert.equal(new URL(f.page.url()).hash,'#/scheduled');
  }finally{await f.close();}
});
test('expired login and server backoff both defer idle visits',{timeout:6000},async()=>{
  const f=await fixture();try{
    await f.page.evaluate(()=>{document.querySelector('#app').__vue__.$store.getters['user/loginStatus']=false;});
    const first=createIdleRouteCycle(f,{untilAt:Date.now()+220,intervalMs:25,chatStayMs:10,routeTimeoutMs:30,pollMs:5});
    await first.run();assert.equal(first.report.cycles,0);assert.ok(first.report.skipped>0);assert.ok(first.report.deferredReasons['not-logged-in']>0);
    await f.page.evaluate(()=>{document.querySelector('#app').__vue__.$store.getters['user/loginStatus']=true;});
    f.claimBackoffUntil=Date.now()+1000;
    const second=createIdleRouteCycle(f,{untilAt:Date.now()+220,intervalMs:25,chatStayMs:10,routeTimeoutMs:30,pollMs:5});
    await second.run();assert.equal(second.report.cycles,0);assert.ok(second.report.skipped>0);assert.ok(second.report.deferredReasons['server-backoff']>0);
    assert.equal((await f.page.evaluate(()=>window.navs)).length,1);
  }finally{await f.close();}
});
test('a deferred return is retried after the chat transition becomes ready',{timeout:6000},async()=>{
  const f=await fixture();let readyAt=0;try{
    f.captcha.safe=()=>Date.now()>=readyAt;
    const cycle=createIdleRouteCycle(f,{untilAt:Date.now()+650,intervalMs:45,chatStayMs:20,routeTimeoutMs:50,pollMs:5,
      mark:step=>{if(step==='idle-chat-entered')readyAt=Date.now()+100;}});
    await cycle.run();assert.ok(cycle.report.cycles>=1);
    const deferred=cycle.report.events.find(e=>e.step==='idle-return-deferred');
    assert.ok(deferred);assert.ok(cycle.report.events.some(e=>e.step==='idle-waiting-returned'&&e.at>deferred.at));
  }finally{await f.close();}
});
