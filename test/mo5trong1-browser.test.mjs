import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fixture} from './netfix-fixture.mjs';
const base=new URL(process.env.MO5_TEST_ROOT??'../src/mo5trong1/',import.meta.url);
const {createSession,runRound}=await import(new URL('session.mjs',base));
const {openLedger,nextSlot}=await import(new URL('core.mjs',base));
const slot=Date.parse('2030-01-01T19:00:00+07:00');
async function setup({untilSlotMs=1600,...settings}={}){
  const real=Date.now,offset=slot-untilSlotMs-real();Date.now=()=>real()+offset;let f;
  try{f=await fixture({nativeApi:true,clockOffset:offset,sessionFactory:createSession,...settings});
    return {f,offset,restore:()=>{Date.now=real;},run:options=>runRound(f.session,{startAt:slot,endAt:slot+3000,leadMs:600,pollMs:25,log:()=>{},...options})};
  }catch(error){Date.now=real;if(f)await f.close();throw error;}
}
async function close(t){await t.f.close();t.restore();}
function emit(t,id=14370,ms=1720){return setTimeout(()=>t.f.emit(id),ms);}

test('five actual-ID requests are concurrent, authenticated and source-verified without UI clicks',{timeout:12000},async()=>{
  const t=await setup({responseMs:700,replyCodes:[1030,1,1030,1030,1030]});let timer;
  try{
    timer=emit(t);const pending=t.run();await delay(1950);
    assert.equal(t.f.claims.length,5);assert.ok(t.f.claims.every(v=>v.id==='14370'));
    assert.ok(await t.f.page.evaluate(()=>window.nativeRequests.every(r=>r.readyState<4)),'all five were sent before the first reply');
    const r=await pending;
    assert.equal(r.outcome,'confirmed-success');assert.equal(r.requests.length,5);assert.equal(r.admittedCount,5);
    assert.equal(r.api.forwardedCount,5);assert.ok(r.api.eventToFirstForwardMs>=0);
    assert.equal(r.idValidation.matchingRequests,5);assert.equal(r.idValidation.blockedMismatches,0);
    assert.equal(r.idValidation.sourceVerified,true);assert.equal(r.idValidation.allSentIdsMatch,true);
    assert.equal(r.observation.source,'live-chat-websocket');assert.equal(r.api.maximum,5);
    assert.equal((await t.f.page.evaluate(()=>window.nativeOpenClicks)).length,0);
    assert.ok(!JSON.stringify(r).includes('PRIVATE_'));
  }finally{clearTimeout(timer);await close(t);}
});
test('a changed outgoing red_id is blocked before any claim reaches the server',{timeout:12000},async()=>{
  const t=await setup({nativeClaimIdOverride:99999});let timer;
  try{timer=emit(t);const r=await t.run();assert.equal(t.f.claims.length,0);
    assert.equal(r.observation.redId,'14370');assert.equal(r.endReason,'request-id-mismatch');
    assert.equal(r.idValidation.blockedMismatches,5);assert.equal(r.outcome,'blocked-request-id-mismatch');
  }finally{clearTimeout(timer);await close(t);}
});
test('a direct event callback without its original WebSocket frame cannot authorize a claim',{timeout:12000},async()=>{
  const t=await setup();let fake,timer;
  try{fake=setTimeout(()=>t.f.session.active.event({red_id:99999,limit_deposit:0,limit_turnover:0}),1660);
    timer=emit(t,14370,1850);const r=await t.run();assert.equal(r.ignoredEvents.noLiveFrame,1);
    assert.equal(t.f.claims.length,5);assert.ok(t.f.claims.every(v=>v.id==='14370'));
  }finally{clearTimeout(fake);clearTimeout(timer);await close(t);}
});
test('invalid IDs and deposit-restricted events are ignored before selecting one valid ID',{timeout:12000},async()=>{
  const t=await setup();const timers=[];
  try{
    timers.push(setTimeout(()=>t.f.emitData({red_id:9007199254740992}),1650));
    timers.push(setTimeout(()=>t.f.emitData({red_id:'001'}),1690));
    timers.push(setTimeout(()=>t.f.emitData({red_id:14369,limit_deposit:1,limit_turnover:0}),1730));
    timers.push(emit(t,14370,1820));const r=await t.run();
    assert.equal(r.ignoredEvents.invalidId,2);assert.equal(r.ignoredEvents.ineligible,1);
    assert.equal(t.f.claims.length,5);assert.ok(t.f.claims.every(v=>v.id==='14370'));
  }finally{timers.forEach(clearTimeout);await close(t);}
});
test('large string IDs stay exact instead of being rounded through Number conversion',{timeout:12000},async()=>{
  const t=await setup();let timer;const id='9007199254740995';
  try{timer=emit(t,id);const r=await t.run();assert.equal(r.observation.redId,id);
    assert.equal(t.f.claims.length,5);assert.ok(t.f.claims.every(v=>v.id===id));
  }finally{clearTimeout(timer);await close(t);}
});
test('duplicate events and a later envelope cannot start a second burst',{timeout:12000},async()=>{
  const t=await setup({responseMs:500});const timers=[];
  try{timers.push(emit(t),emit(t,14370,1780),emit(t,14371,1850));const r=await t.run();
    assert.equal(t.f.claims.length,5);assert.deepEqual(r.api.ids,['14370']);
  }finally{timers.forEach(clearTimeout);await close(t);}
});
test('the same browser sends five in the next slot while skipping an already recorded chat ID',{timeout:15000},async()=>{
  const t=await setup();let timer;const more=[];const root=await mkdtemp(join(tmpdir(),'mo5-round-ledger-'));
  try{
    const ledger=await openLedger(root,t.f.session.origin);
    timer=emit(t);const first=await t.run({knownIds:ledger.known,reserve:ledger.reserve});assert.equal(first.requests.length,5);
    const second=nextSlot(slot),before=Date.now,delta=second-1600-Date.now();Date.now=()=>before()+delta;
    await t.f.page.evaluate(delta=>{const before=Date.now;Date.now=()=>before()+delta;},delta);
    more.push(emit(t,14370,1670),emit(t,14371,1820));
    const r=await t.run({startAt:second,endAt:second+3000,knownIds:ledger.known,reserve:ledger.reserve});
    assert.equal(r.ignoredEvents.knownId,1);assert.equal(r.requests.length,5);
    assert.equal(t.f.claims.length,10);assert.ok(t.f.claims.slice(5).every(v=>v.id==='14371'));
    const reopened=await openLedger(root,t.f.session.origin);assert.equal(await reopened.reserve(second,'14372'),false);
  }finally{clearTimeout(timer);more.forEach(clearTimeout);await close(t);}
});
test('an unavailable native module does not invent an API request',{timeout:12000},async()=>{
  const t=await setup({nativeApi:false});let timer;
  try{timer=emit(t);const r=await t.run();assert.equal(t.f.claims.length,0);
    assert.equal(r.api.result.reason,'native-module-changed');assert.equal(r.outcome,'not-attempted');
  }finally{clearTimeout(timer);await close(t);}
});
test('no live envelope means zero claim requests',{timeout:12000},async()=>{
  const t=await setup();try{const r=await t.run({endAt:slot+600});assert.equal(t.f.claims.length,0);assert.equal(r.endReason,'no-live-event');}
  finally{await close(t);}
});
test('rate limit responses do not produce another batch and a success remains successful',{timeout:12000},async()=>{
  const t=await setup({replyCodes:[1049,1030,1,1049,1030],replyMessages:['Thao tác trên hệ thống của bạn lặp lại quá thường xuyên'],responseMs:80});let timer;
  try{timer=emit(t);const r=await t.run();assert.equal(t.f.claims.length,5);assert.equal(r.outcome,'confirmed-success');
    assert.equal(r.rateLimit.detected,true);await delay(150);assert.equal(t.f.claims.length,5);
  }finally{clearTimeout(timer);await close(t);}
});
test('an existing server cooldown prevents a new batch',{timeout:12000},async()=>{
  const t=await setup();let timer;
  try{t.f.session.claimBackoffUntil=slot+60000;timer=emit(t);const r=await t.run();assert.equal(t.f.claims.length,0);assert.equal(r.endReason,'rate-limit-cooldown');}
  finally{clearTimeout(timer);await close(t);}
});
test('HTTP 429 respects Retry-After and never schedules another group of five',{timeout:12000},async()=>{
  const t=await setup({replyStatuses:Array(5).fill(429),replyCodes:Array(5).fill(1049),retryAfter:'120',responseMs:80});let timer;
  try{timer=emit(t);const r=await t.run();assert.equal(r.rateLimit.detected,true);assert.equal(r.outcome,'rate-limited');
    assert.equal(t.f.claims.length,5);assert.ok(t.f.session.claimBackoffUntil>=slot+120000);
    await delay(150);assert.equal(t.f.claims.length,5);
  }finally{clearTimeout(timer);await close(t);}
});
test('connection resets never retransmit the five requests in three independent browser runs',{timeout:16000},async()=>{
  for(let i=0;i<3;i++){
    const t=await setup({serverErrors:['14370']});let timer;
    try{timer=emit(t);const r=await t.run();assert.equal(t.f.claims.length,5,JSON.stringify({serverRequests:t.f.claims.length,logicalRequests:r.requests.length,admitted:r.admittedCount,nativeXHRs:await t.f.page.evaluate(()=>window.nativeRequests.length)}));assert.equal(r.outcome,'unknown-no-response');
      assert.ok(r.requests.every(v=>v.state==='failed'));assert.equal(r.successfulIds.length,0);
      assert.equal(r.transport.maxRetries,0);assert.equal(r.transport.forwarded,5);assert.equal(r.transport.failed,5);
    }finally{clearTimeout(timer);await close(t);}
  }
});
test('forwarding preserves browser authentication headers/cookies and applies response cookies',{timeout:12000},async()=>{
  const t=await setup({captureRequestMetadata:true,responseCookie:'claim_session=PRIVATE_CLAIM; Path=/; HttpOnly'});let timer;
  try{
    await t.f.context.addCookies([{name:'mock_session',value:'PRIVATE_SESSION',url:t.f.session.origin}]);
    timer=emit(t);const r=await t.run();assert.equal(t.f.claims.length,5);
    assert.ok(t.f.claims.every(v=>v.cookiePresent&&v.browserAgent&&v.originPresent));
    assert.equal((await t.f.context.cookies()).find(c=>c.name==='claim_session').value,'PRIVATE_CLAIM');
    assert.ok(!JSON.stringify(r).includes('PRIVATE_'));
  }finally{clearTimeout(timer);await close(t);}
});
test('an API redirect is blocked without sending a second POST to the new address',{timeout:12000},async()=>{
  const t=await setup({replyStatuses:Array(5).fill(307),redirectTo:'https://different.example/server/chat/grabred'});let timer;const hosts=[];
  try{t.f.context.on('request',req=>hosts.push(new URL(req.url()).hostname));timer=emit(t);const r=await t.run();
    assert.equal(t.f.claims.length,5);assert.equal(r.transport.blockedRedirects,5);assert.equal(r.outcome,'redirect-blocked');
    assert.equal(hosts.includes('different.example'),false);
  }finally{clearTimeout(timer);await close(t);}
});
test('a failed durable reservation prevents sending',{timeout:12000},async()=>{
  const t=await setup();let timer;
  try{timer=emit(t);const r=await t.run({reserve:async()=>{throw Error('PRIVATE_DISK_ERROR');}});
    assert.equal(t.f.claims.length,0);assert.equal(r.endReason,'reservation-write-failed');assert.ok(!JSON.stringify(r).includes('PRIVATE_'));
  }finally{clearTimeout(timer);await close(t);}
});
test('entry remains fifteen seconds before the scheduled hour',{timeout:24000},async()=>{
  const t=await setup({untilSlotMs:16000});let timer;
  try{timer=emit(t,14370,16150);const r=await t.run({leadMs:15000});
    const entry=r.navigation.find(v=>v.step==='return-chat-requested');assert.ok(entry);
    assert.ok(Math.abs(Date.parse(entry.at)+t.offset-(slot-15000))<750);assert.equal(t.f.claims.length,5);
  }finally{clearTimeout(timer);await close(t);}
});
test('a failed initial chat token recovers before dispatch without duplicating requests',{timeout:14000},async()=>{
  const t=await setup({untilSlotMs:4000,tokenGatesSocket:true,tokenFailures:1,tokenTimeoutMs:50});let timer;
  try{timer=emit(t,14370,4150);const r=await t.run({leadMs:3500,recoveryGraceMs:80,recoveryCooldownMs:180});
    assert.equal(r.recovery.attempts,1);assert.equal(t.f.documents,2);assert.equal(t.f.claims.length,5);
  }finally{clearTimeout(timer);await close(t);}
});
