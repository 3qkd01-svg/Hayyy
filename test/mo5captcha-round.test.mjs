import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './netfix-fixture.mjs';
import {createSession,runRound} from '../src/mo5trong1-ketnoi-captcha/session.mjs';
import {roundTimes} from '../src/mo5trong1-ketnoi-captcha/round-preparation.mjs';
const slot=Date.parse('2030-01-01T19:00:00+07:00');
test('real schedule refreshes at minute55 and enters chat at59:50',()=>{
  assert.deepEqual(roundTimes(slot),{reloadAt:Date.parse('2030-01-01T18:55:00+07:00'),enterChatAt:Date.parse('2030-01-01T18:59:50+07:00')});
});
test('waiting route and scheduled refresh retain exactly five native signed requests for one live ID',{timeout:18000},async()=>{
  const real=Date.now,offset=slot-8000-real();Date.now=()=>real()+offset;let f,timer;
  try{
    f=await fixture({nativeApi:true,clockOffset:offset,sessionFactory:createSession,replyCodes:Array(5).fill(1)});
    await f.session.navigation.home();
    timer=setTimeout(()=>f.emit(15151),slot-Date.now()+200);
    const report=await runRound(f.session,{startAt:slot,endAt:slot+2500,leadMs:3000,reloadLeadMs:4500,pollMs:25,idleCycleOptions:{intervalMs:300,chatStayMs:80,routeTimeoutMs:100,pollMs:20},log:()=>{}});
    assert.equal(f.claims.length,5);assert.ok(f.claims.every(c=>c.id==='15151'));assert.equal(report.outcome,'confirmed-success');
    assert.equal(report.idValidation.allSentIdsMatch,true);assert.equal(f.documents,2);
    assert.ok(report.idleRouteCycle.cycles>=1);
    assert.ok(report.idleRouteCycle.events.every(e=>e.at<slot-4500));
    const navs=await f.page.evaluate(()=>window.navs);
    assert.ok(navs.some(n=>n.hash==='#/lottery/48'));
    assert.ok(navs.filter(n=>n.hash==='#/chatRoom').every(n=>n.at>=slot-3000));
    assert.ok(report.navigation.some(e=>e.step==='scheduled-reload-requested'));
    assert.ok(!JSON.stringify(report).includes('PRIVATE_'));
  }finally{clearTimeout(timer);await f?.close();Date.now=real;}
});
test('a CAPTCHA blocks stale socket evidence and only a later fresh envelope can open',{timeout:18000},async()=>{
  const real=Date.now,offset=slot-6000-real();Date.now=()=>real()+offset;let f;const timers=[];
  try{
    f=await fixture({nativeApi:true,clockOffset:offset,sessionFactory:createSession,replyCodes:Array(5).fill(1)});
    let ready=false,release;const pending=new Promise(r=>{release=r;});
    f.session.captcha={safe:()=>ready,busy:()=>!ready,pauseNavigation:async()=>()=>{},snapshot:()=>({ready}),ensure:async()=>{if(!ready)await pending;return true;}};
    const until=slot-Date.now();timers.push(setTimeout(()=>f.emit(15152),until+100));
    timers.push(setTimeout(()=>{ready=true;release();},until+300));timers.push(setTimeout(()=>f.emit(15153),until+650));
    const report=await runRound(f.session,{startAt:slot,endAt:slot+2800,leadMs:3000,reloadLeadMs:4500,pollMs:25,log:()=>{}});
    assert.equal(f.claims.length,5);assert.ok(f.claims.every(c=>c.id==='15153'));assert.equal(report.outcome,'confirmed-success');
    assert.ok(report.ignoredEvents.noLiveFrame>=1);assert.equal(report.captcha.ready,true);
  }finally{for(const timer of timers)clearTimeout(timer);await f?.close();Date.now=real;}
});
