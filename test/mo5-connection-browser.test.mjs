import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './netfix-fixture.mjs';
import {createSession,runRound} from '../src/mo5trong1-ketnoi/session.mjs';
const slot=Date.parse('2030-01-01T19:00:00+07:00');
async function setup(settings={}){
  const real=Date.now,offset=slot-4000-real();Date.now=()=>real()+offset;
  try{const f=await fixture({nativeApi:true,clockOffset:offset,sessionFactory:createSession,...settings});
    return {f,restore:()=>{Date.now=real;},run:()=>runRound(f.session,{startAt:slot,endAt:slot+2500,leadMs:3500,pollMs:25,
      recoveryCooldownMs:180,log:()=>{}})};
  }catch(error){Date.now=real;throw error;}
}
test('failed token recovers before the real envelope even while history remains hung',{timeout:15000},async()=>{
  const t=await setup({historyDelayMs:10000,tokenGatesSocket:true,tokenFailures:1,tokenTimeoutMs:50,replyCodes:Array(5).fill(1)});let timer;
  try{
    timer=setTimeout(()=>t.f.emit(14370),4150);const report=await t.run();
    assert.equal(report.recovery.graceMs,3000);assert.equal(report.recovery.attempts,1);assert.equal(t.f.claims.length,5);assert.equal(report.outcome,'confirmed-success');
    assert.ok(report.connection.bootstrap.requests.some(r=>r.kind==='token'&&r.state==='failed'));
    assert.ok(report.connection.bootstrap.requests.some(r=>r.kind==='history'));
    assert.ok(!JSON.stringify(report).includes('PRIVATE_'));
  }finally{clearTimeout(timer);await t.f.close();t.restore();}
});
test('healthy chat is retained despite slow history, with no extra token requests from warming',{timeout:15000},async()=>{
  const t=await setup({historyDelayMs:10000,replyCodes:Array(5).fill(1)});let timer;
  try{
    timer=setTimeout(()=>t.f.emit(14370),4150);const report=await t.run();
    assert.equal(report.recovery.attempts,0);assert.equal(t.f.documents,1);assert.equal(t.f.tokenRequests.length,1);
    assert.equal(t.f.claims.length,5);assert.equal(report.idValidation.allSentIdsMatch,true);
    assert.equal(report.connectionWarmup.advisoryOnly,true);assert.equal(report.connectionWarmup.state,'requested');
    assert.ok(report.connection.nodeLoop.samples>0);assert.ok(!JSON.stringify(report).includes('PRIVATE_'));
  }finally{clearTimeout(timer);await t.f.close();t.restore();}
});
test('recovery still runs when preparation fails before the chat confirmation loop',{timeout:15000},async()=>{
  const t=await setup({tokenGatesSocket:true,tokenFailures:1,tokenTimeoutMs:50,replyCodes:Array(5).fill(1)});let timer;
  try{
    t.f.session.persistence={checkpoint:async()=>{throw Error('Fixture preparation failure');}};
    timer=setTimeout(()=>t.f.emit(14371),4300);const report=await t.run();
    assert.ok(report.navigation.some(v=>v.step==='setup-not-ready-still-observing'));
    assert.equal(report.recovery.attempts,1);assert.equal(t.f.claims.length,5);
    assert.equal(report.outcome,'confirmed-success');assert.equal(report.idValidation.allSentIdsMatch,true);
  }finally{clearTimeout(timer);await t.f.close();t.restore();}
});
