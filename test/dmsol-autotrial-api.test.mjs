import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './netfix-fixture.mjs';
import {createSession,runRound} from '../src/dmsol-autotrial/api-session.mjs';

const slot=Date.parse('2030-01-01T19:00:00+07:00');
async function setup(t,settings={}){
  const real=Date.now,offset=slot-1800-real();Date.now=()=>real()+offset;
  let f;try{f=await fixture({sessionFactory:createSession,nativeApi:true,clockOffset:offset,
    responseMs:150,replyCodes:Array(5).fill(1079),...settings});}
  catch(error){Date.now=real;throw error;}
  t.after(async()=>{await f.close();Date.now=real;});
  const timers=[];t.after(()=>timers.forEach(clearTimeout));
  return {f,at:(at,fn)=>timers.push(setTimeout(fn,Math.max(1,at-Date.now()))),
    run:options=>runRound(f.session,{startAt:slot,endAt:slot+1500,leadMs:900,pollMs:25,log:()=>{},...options})};
}
async function armed(run){
  const pending=run.run();
  await run.f.page.waitForFunction(()=>location.hash==='#/chatRoom',null,{timeout:4000});
  return {pending};
}

test('real live chat ID sends five concurrent authenticated MO5 requests without any UI click', {timeout:12000},async t=>{
  const run=await setup(t,{replyCodes:[1049,1030,1,1049,1030],responseMs:300});
  const {pending}=await armed(run);run.at(slot+100,()=>run.f.emit(18001));
  const report=await pending;
  assert.equal(run.f.claims.length,5);assert.ok(run.f.claims.every(row=>row.id==='18001'));
  assert.equal(report.api.forwardedCount,5);assert.equal(report.admittedCount,5);
  assert.equal(report.control.engine,'MO5TRONG1-KETNOI-1.1.1');assert.equal(report.control.uiOpenClicks,0);
  assert.equal(report.outcome,'confirmed-success');assert.equal(report.idValidation.allSentIdsMatch,true);
  assert.equal(report.observation.source,'live-chat-websocket');
  assert.equal(await run.f.page.evaluate(()=>window.cardClicks.length+window.nativeOpenClicks.length),0);
  assert.ok(report.api.sendSpreadMs<300,JSON.stringify(report.api));
  assert.equal(report.transport.maxRetries,0);assert.equal(report.transport.maxRedirects,0);
  assert.equal(JSON.stringify(report).includes('PRIVATE_'),false);
});

test('duplicate events and a later ID cannot schedule a second batch in one round', {timeout:12000},async t=>{
  const run=await setup(t);let reservations=0;
  const pending=run.run({reserve:async()=>{reservations++;return true;}});
  run.at(slot+100,()=>{run.f.emit(18001);run.f.emit(18001);run.f.emit(18002);});
  run.at(slot+400,()=>run.f.emit(18003));
  const report=await pending;
  assert.equal(reservations,1);assert.equal(run.f.claims.length,5);
  assert.ok(run.f.claims.every(row=>row.id==='18001'));assert.equal(report.api.ids.length,1);
});

test('a visible redbag without a live chat event never sends a request', {timeout:12000},async t=>{
  const run=await setup(t),{pending}=await armed(run);
  await run.f.page.evaluate(()=>{
    const bag=document.createElement('div');bag.className='redBagAniBox';bag.innerHTML='<button class="aniBox">Bag</button>';
    bag.__vue__={redNotifyList:[{red_id:18001,limit_deposit:0,limit_turnover:0}]};document.querySelector('#app').append(bag);
  });
  const report=await pending;assert.equal(run.f.claims.length,0);assert.equal(report.observation,null);
  assert.equal(report.outcome,'not-attempted');assert.equal(report.endReason,'no-live-event');
});

test('known, ineligible, invalid and non-envelope chat data are skipped before selecting one real ID', {timeout:12000},async t=>{
  const run=await setup(t);const pending=run.run({knownIds:new Set(['18000'])});
  run.at(slot+100,()=>{
    run.f.emit(18000);run.f.emitData({red_id:18002,limit_deposit:1});
    run.f.emitData({red_id:'invalid'});run.f.emitData({red_id:18003},'message');run.f.emit(18001);
  });
  const report=await pending;assert.equal(run.f.claims.length,5);
  assert.ok(run.f.claims.every(row=>row.id==='18001'));
  assert.equal(report.ignoredEvents.knownId,1);assert.equal(report.ignoredEvents.ineligible,1);assert.equal(report.ignoredEvents.invalidId,1);
});

test('calling the event handler without matching live-frame evidence cannot authorize an ID', {timeout:12000},async t=>{
  const run=await setup(t);const pending=run.run();
  run.at(slot+100,()=>run.f.session.active?.event({red_id:18001,limit_deposit:0,limit_turnover:0}));
  const report=await pending;assert.equal(run.f.claims.length,0);assert.equal(report.ignoredEvents.noLiveFrame,1);
});

test('failed durable reservation prevents all five outgoing requests', {timeout:12000},async t=>{
  const run=await setup(t);const pending=run.run({reserve:async()=>{throw Error('PRIVATE_STORAGE_ERROR');}});
  run.at(slot+100,()=>run.f.emit(18001));const report=await pending;
  assert.equal(run.f.claims.length,0);assert.equal(report.endReason,'reservation-write-failed');
  assert.equal(JSON.stringify(report).includes('PRIVATE_STORAGE_ERROR'),false);
});

test('a persisted round reservation suppresses the whole batch', {timeout:12000},async t=>{
  const run=await setup(t);const pending=run.run({reserve:async()=>false});
  run.at(slot+100,()=>run.f.emit(18001));const report=await pending;
  assert.equal(run.f.claims.length,0);assert.equal(report.endReason,'round-or-id-already-dispatched');
});

test('an ID changed by the native client is blocked before transmission', {timeout:12000},async t=>{
  const run=await setup(t,{nativeClaimIdOverride:99999});const pending=run.run();
  run.at(slot+100,()=>run.f.emit(18001));const report=await pending;
  assert.equal(run.f.claims.length,0);assert.equal(report.outcome,'blocked-request-id-mismatch');
  assert.ok(report.idValidation.blockedMismatches>0);assert.equal(report.admittedCount,0);
});

test('a stored cooldown prevents a batch and HTTP429 never starts another batch', {timeout:12000},async t=>{
  const run=await setup(t);run.f.session.claimBackoffUntil=slot+60000;
  const pending=run.run();run.at(slot+100,()=>run.f.emit(18001));const report=await pending;
  assert.equal(run.f.claims.length,0);assert.equal(report.endReason,'rate-limit-cooldown');
  assert.equal(report.api.state,'cooldown');
});

test('HTTP429 is retained with Retry-After and at most the initial five calls go out', {timeout:12000},async t=>{
  const run=await setup(t,{replyStatuses:Array(5).fill(429),replyCodes:Array(5).fill(1049),retryAfter:'120'});
  const pending=run.run();run.at(slot+100,()=>run.f.emit(18001));run.at(slot+700,()=>run.f.emit(18002));
  const report=await pending;assert.equal(run.f.claims.length,5);assert.equal(report.rateLimit.detected,true);
  assert.ok(run.f.session.claimBackoffUntil>=slot+120000);assert.equal(report.outcome,'rate-limited');
});

test('a reset connection is not retried by the transport and never exceeds five server requests', {timeout:12000},async t=>{
  const run=await setup(t,{serverErrors:['18001']});const pending=run.run();
  run.at(slot+100,()=>run.f.emit(18001));const report=await pending;
  assert.equal(run.f.claims.length,5);assert.equal(report.transport.forwarded,5);
  assert.equal(report.transport.failed,5);assert.equal(report.transport.maxRetries,0);
  assert.equal(report.outcome,'unknown-no-response');
});

test('blocked redirects are reported without following another origin or pretending success', {timeout:12000},async t=>{
  const run=await setup(t,{replyStatuses:Array(5).fill(302),redirectTo:'https://outside.invalid/verify'});
  const pending=run.run();run.at(slot+100,()=>run.f.emit(18001));const report=await pending;
  assert.equal(run.f.claims.length,5);assert.equal(report.transport.blockedRedirects,5);
  assert.equal(report.outcome,'redirect-blocked');assert.equal(report.endReason,'api-redirect-blocked');
});

test('an early successful batch stays quiet until minute01 and returns a fixed report', {timeout:12000},async t=>{
  const run=await setup(t,{replyCodes:[1,1030,1049,1049,1030],responseMs:20});let resolved=false;
  const pending=run.run().then(report=>{resolved=true;return report;});run.at(slot+100,()=>run.f.emit(18001));
  await run.f.page.waitForFunction(()=>window.nativeRequests.length===5&&window.nativeRequests.every(r=>r.readyState===4));
  assert.equal(resolved,false);assert.equal(run.f.session.quietMode,true);
  assert.equal(await run.f.page.evaluate(()=>typeof window.__mo5ConnectionPerformance),'undefined');
  const documents=run.f.documents;run.f.disconnect();const report=await pending;
  assert.equal(report.outcome,'confirmed-success');assert.equal(run.f.documents,documents);
  assert.ok(report.quiet.resumedAt>=slot+1500);assert.equal(run.f.session.quietMode,false);
  assert.equal(await run.f.page.evaluate(()=>window.__dmsolQuietMode),false);
});

test('responses still pending at minute01 are unknown and do not extend the quiet window', {timeout:12000},async t=>{
  const run=await setup(t,{replyCodes:Array(5).fill(1),responseMs:4000});const pending=run.run();
  run.at(slot+100,()=>run.f.emit(18001));const report=await pending;
  assert.equal(run.f.claims.length,5);assert.equal(report.outcome,'unknown-no-response');
  assert.ok(report.requests.every(row=>row.state==='pending'&&row.applicationCode===null));
  assert.ok(report.quiet.resumedAt>=slot+1500);assert.ok(report.quiet.resumedAt<slot+2500);
  const serialized=JSON.stringify(report);await new Promise(resolve=>setTimeout(resolve,100));assert.equal(JSON.stringify(report),serialized);
});

test('an envelope before the scheduled window is not replayed into that window', {timeout:12000},async t=>{
  const run=await setup(t);const pending=run.run();run.at(slot-200,()=>run.f.emit(18001));
  const report=await pending;assert.equal(run.f.claims.length,0);assert.equal(report.observation,null);
});

test('an unverified application cannot enter chat or authorize a batch', {timeout:12000},async t=>{
  const run=await setup(t);
  run.f.session.captcha={safe:()=>false,busy:()=>true,ensure:async()=>{throw Error('CAPTCHA_OR_APP_NOT_READY');},
    suspend(){},resume(){},snapshot:()=>({ready:false})};
  const pending=run.run();run.at(slot+100,()=>run.f.emit(18001));const report=await pending;
  assert.equal(run.f.claims.length,0);assert.equal(report.quiet.enteredChat,false);
  assert.equal(report.outcome,'not-attempted');assert.equal(report.observation,null);
});

test('a logged-out native client reports login-required and never sends a claim', {timeout:12000},async t=>{
  const run=await setup(t,{login:false});const pending=run.run();run.at(slot+100,()=>run.f.emit(18001));
  const report=await pending;assert.equal(run.f.claims.length,0);
  assert.equal(report.api.result.reason,'login-required');assert.equal(report.outcome,'not-attempted');
});
