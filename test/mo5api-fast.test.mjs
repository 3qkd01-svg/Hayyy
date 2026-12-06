import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {writeFile} from 'node:fs/promises';
import {fixture} from './netfix-fixture.mjs';
import {createSession,runRound} from '../src/mo5trong1-ketnoi-captcha/session.mjs';

const slot=Date.parse('2030-01-01T19:00:00+07:00');
async function setup(options={}){
  const real=Date.now,offset=slot-2400-real();Date.now=()=>real()+offset;
  const f=await fixture({nativeApi:true,clockOffset:offset,sessionFactory:createSession,replyCodes:Array(5).fill(1),...options});
  return {f,close:async()=>{await f.close();Date.now=real;},
    run:options=>runRound(f.session,{startAt:slot,endAt:slot+2300,leadMs:1600,pollMs:20,log:()=>{},...options})};
}
function emit(t,id=15501){return setTimeout(()=>{t.emittedAt=Date.now();t.f.emit(id);},Math.max(1,slot-Date.now()+160));}
test('early preparation still waits for independent source evidence and durable authorization',{timeout:12000},async()=>{
  const t=await setup();let timer,reservedAt;
  try{
    timer=emit(t);const report=await t.run({reserve:async()=>{await delay(100);assert.equal(t.f.claims.length,0);reservedAt=Date.now();return true;}});
    assert.equal(t.f.claims.length,5);assert.ok(t.f.claims.every(c=>c.id==='15501'&&c.at>=reservedAt));
    assert.equal(report.fastPreparation.armed,true);assert.equal(report.fastPreparation.snapshot.candidates,1);assert.equal(report.fastPreparation.snapshot.joined,1);
    assert.equal(report.admittedCount,5);assert.equal(report.outcome,'confirmed-success');
    assert.equal(report.transportTimings.length,5);
    assert.ok(report.transportTimings.every(v=>v.eventToForwardMs>=0));
    assert.ok(!JSON.stringify(report).includes('PRIVATE_'));
  }finally{clearTimeout(timer);await t.close();}
});
test('failed reservation rejects already-prepared requests before they reach the server',{timeout:12000},async()=>{
  const t=await setup();let timer;
  try{
    timer=emit(t);const report=await t.run({reserve:async()=>{await delay(80);throw Error('PRIVATE_DISK_FAILURE');}});
    await delay(100);assert.equal(t.f.claims.length,0);assert.equal(report.endReason,'reservation-write-failed');
  }finally{clearTimeout(timer);await t.close();}
});
test('known and ineligible packets never trigger the early-preparation budget',{timeout:12000},async()=>{
  const t=await setup();const timers=[];
  try{
    const wait=slot-Date.now();timers.push(setTimeout(()=>t.f.emit(15500),wait+40));
    timers.push(setTimeout(()=>t.f.emitData({red_id:15502,limit_deposit:10}),wait+80));
    timers.push(setTimeout(()=>t.f.emit(15501),wait+180));
    const report=await t.run({knownIds:new Set(['15500'])});
    assert.equal(t.f.claims.length,5);assert.ok(t.f.claims.every(c=>c.id==='15501'));
    assert.equal(report.fastPreparation.snapshot.candidates,1);assert.equal(report.idValidation.allSentIdsMatch,true);
  }finally{timers.forEach(clearTimeout);await t.close();}
});
test('a provisional ID rejected by Node falls back to the different authoritative live ID without extra upstream requests',{timeout:12000},async()=>{
  const t=await setup();const known=new Set(),timers=[];
  try{
    const wait=slot-Date.now();timers.push(setTimeout(()=>{known.add('15500');t.f.emit(15500);},wait+50));
    timers.push(setTimeout(()=>t.f.emit(15501),wait+180));
    const report=await t.run({knownIds:known});
    assert.equal(t.f.claims.length,5);assert.ok(t.f.claims.every(c=>c.id==='15501'));
    assert.equal(report.fastPreparation.snapshot.mismatches,1);assert.equal(report.admittedCount,5);
  }finally{timers.forEach(clearTimeout);await t.close();}
});
test('a forged wake call and synthetic browser message do not authorize a claim',{timeout:12000},async()=>{
  const t=await setup();const timers=[];
  try{
    const wait=slot-Date.now();
    timers.push(setTimeout(()=>{void t.f.page.evaluate(key=>{
      void window[key+'_wake']();
      window.testSocket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({type:'chat_red',data:{red_id:99999}})}));
    },t.f.session.burstKey);t.f.session.active.event({red_id:99999,limit_deposit:0,limit_turnover:0});},wait+30));
    timers.push(setTimeout(()=>{assert.equal(t.f.claims.length,0);t.f.emit(15501);},wait+200));
    const report=await t.run();assert.equal(t.f.claims.length,5);assert.ok(t.f.claims.every(c=>c.id==='15501'));
    assert.equal(report.fastPreparation.snapshot.candidates,1);assert.equal(report.ignoredEvents.noLiveFrame,1);
  }finally{timers.forEach(clearTimeout);await t.close();}
});
test('business rate limiting remains the reported outcome when another response redirects',{timeout:12000},async()=>{
  const t=await setup({replyCodes:Array(5).fill(1049),replyStatuses:[200,200,307,200,200],redirectTo:'https://different.example/grabred'});let timer;
  try{
    timer=emit(t);const report=await t.run();assert.equal(t.f.claims.length,5);
    assert.equal(report.rateLimit.detected,true);assert.equal(report.transport.blockedRedirects,1);assert.equal(report.outcome,'rate-limited');
  }finally{clearTimeout(timer);await t.close();}
});
test('an account logged out before the live event cannot prepare or send requests',{timeout:12000},async()=>{
  const t=await setup();const timers=[];
  try{
    const wait=slot-Date.now();
    timers.push(setTimeout(()=>{void t.f.page.evaluate(()=>{document.querySelector('#app').__vue__.$store.getters['user/loginStatus']=false;});},wait-100));
    timers.push(setTimeout(()=>t.f.emit(15501),wait+160));
    const report=await t.run();assert.equal(t.f.claims.length,0);assert.equal(report.outcome,'not-attempted');
  }finally{timers.forEach(clearTimeout);await t.close();}
});
test('local comparison prepares requests before the simulated Vue render and reduces time to actual upstream send',{timeout:18000},async()=>{
  const rows=[];
  for(const fastPreparation of [false,true]){
    const t=await setup({renderBlockMs:350});let timer;
    try{
      timer=emit(t);const report=await t.run({fastPreparation,reserve:async()=>{await delay(90);return true;}});
      assert.equal(t.f.claims.length,5);assert.equal(report.outcome,'confirmed-success');
      rows.push({mode:fastPreparation?'early-preparation':'previous-roundtrip',eventToFirstForwardMs:report.api.eventToFirstForwardMs,
        observedAt:report.observation.observedAt,forwardingStartedAt:report.api.forwardingStartedAt,reservationMs:report.api.reservationMs,
        emittedAt:t.emittedAt,emissionToServerMs:t.f.claims[0].at-t.emittedAt,
        serverReceivedAt:t.f.claims[0].at,renderer:await t.f.page.evaluate(()=>({startedAt:window.busyStartedAt,finishedAt:window.busyEndedAt})),
        maximumUpstreamResponseMs:Math.max(...report.transportTimings.map(v=>v.responseMs))});
    }finally{clearTimeout(timer);await t.close();}
  }
  assert.ok(rows[0].emissionToServerMs-rows[1].emissionToServerMs>120,JSON.stringify(rows));
  assert.ok(rows[1].serverReceivedAt<rows[1].renderer.finishedAt,JSON.stringify(rows));
  await writeFile(new URL('../experiments/results/mo5-api-fast-comparison.json',import.meta.url),JSON.stringify({
    mode:'local authenticated mock; 350 ms simulated Vue render, 90 ms simulated durable reservation; not a live peak-hour benchmark',rows
  },null,2)+'\n');
});
