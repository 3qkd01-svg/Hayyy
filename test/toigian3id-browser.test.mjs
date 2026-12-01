import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fixture} from './toigian3id-fixture.mjs';
import {openIdLedger,nextSlot} from '../src/toigian3id/core.mjs';
import {runRound} from '../src/toigian3id/session.mjs';
import {transmit} from '../src/toigian3id/paced-api.mjs';
const slot=Date.parse('2030-01-01T19:00:00+07:00');
const row=(id,time=slot)=>({type:'chat_red',time:time/1000,data:{red_id:id,user_group:['VIP'],limit_deposit:0,limit_turnover:0}});
async function ledger(f){return openIdLedger(await mkdtemp(join(tmpdir(),'three-browser-')),f.origin);}

test('preparation makes no claim; direct HTTP retains native authentication, body and cookies',{timeout:10000},async()=>{
  const f=await fixture();try{
    const prepared=await f.session.prepare('claim','14377');assert.equal(f.claims.length,0);
    const {record}=await transmit(f.context.request,prepared,{origin:f.origin,id:'14377'});
    assert.equal(record.applicationCode,1);assert.equal(f.claims.length,1);
    const claim=f.claims[0];assert.equal(claim.auth,'PRIVATE_AUTH');assert.equal(claim.signature,'PRIVATE_SIGNATURE');
    assert.ok(claim.cookie.includes('PRIVATE_COOKIE'));assert.equal(claim.origin,f.origin);assert.match(claim.agent,/Chrome/);
    assert.ok(!JSON.stringify(record).includes('PRIVATE_'));
  }finally{await f.close();}
});
test('first round waits for a real eligible ID and makes exactly one bootstrap claim',{timeout:10000},async()=>{
  const f=await fixture({untilSlotMs:1400});let tick;
  try{
    const ids=await ledger(f);tick=setInterval(()=>{if(Date.now()>=slot+50)f.emit('14376');},50);
    const report=await runRound(f.session,{startAt:slot,ledger:ids,bootstrap:true,leadMs:500,pollMs:25,bootstrapWaitMs:2000,log:()=>{}});
    assert.equal(report.mode,'live-bootstrap');assert.equal(report.outcome,'confirmed-success',JSON.stringify(report));
    assert.deepEqual(f.claims.map(v=>v.id),['14376']);assert.equal(report.predictionVerifiedBeforeSend,true);
    assert.equal(ids.anchorFor(nextSlot(slot)).redId,'14376');assert.ok(!JSON.stringify(report).includes('PRIVATE_'));
  }finally{clearInterval(tick);await f.close();}
});
test('later round sends three forecast IDs without joining chat and anchors only the real history ID',{timeout:10000},async()=>{
  const f=await fixture({untilSlotMs:1400,codeFor:id=>id==='14378'?1:1030});
  try{
    const ids=await ledger(f);await ids.confirm(slot-7200000,{redId:'14376',source:'live-chat-websocket'});
    // This is the chat endpoint learned during the preceding bootstrap.
    f.session.chatOrigins.add('ws://'+new URL(f.origin).host);f.session.roomGroupId='ROOM';
    f.history([row('14378')]);
    const report=await runRound(f.session,{startAt:slot,ledger:ids,pollMs:25,verifyDelayMs:200,verificationDelays:[0],log:()=>{}});
    assert.equal(report.mode,'timed-api');assert.equal(report.outcome,'confirmed-success',JSON.stringify(report));
    assert.deepEqual([...new Set(f.claims.map(v=>v.id))],['14377','14378','14379']);
    assert.equal(report.predictionVerifiedBeforeSend,false);assert.equal(report.verification.state,'confirmed');
    assert.equal(ids.anchorFor(nextSlot(slot)).redId,'14378');assert.equal(ids.seen().has('14379'),false);
    assert.equal(f.connections.length,0);assert.equal(new URL(f.page.url()).hash,'#/');
    assert.equal(f.historyRequests.length,1);assert.ok(!JSON.stringify(report).includes('PRIVATE_'));
  }finally{await f.close();}
});
test('HTTP success with no matching timestamped chat history cannot advance the next anchor',{timeout:10000},async()=>{
  const f=await fixture({untilSlotMs:1400});
  try{
    const ids=await ledger(f);await ids.confirm(slot-7200000,{redId:'14376',source:'live-chat-websocket'});
    f.session.roomGroupId='ROOM';f.history([row('14377',slot-7200000)]);
    const report=await runRound(f.session,{startAt:slot,ledger:ids,verifyDelayMs:200,verificationDelays:[0],log:()=>{}});
    assert.equal(report.outcome,'confirmed-success');assert.equal(report.verification.state,'not-found');
    assert.equal(ids.anchorFor(nextSlot(slot)),null);assert.deepEqual([...ids.seen()],['14376']);
  }finally{await f.close();}
});
test('a connection reset never silently retries a direct HTTP claim',{timeout:10000},async()=>{
  const f=await fixture({resetClaims:true});try{
    const prepared=await f.session.prepare('claim','14377');
    const {record}=await transmit(f.context.request,prepared,{origin:f.origin,id:'14377'});
    assert.equal(f.claims.length,1);assert.equal(record.failure,'NETWORK_ERROR');assert.equal(record.applicationCode,null);
  }finally{await f.close();}
});
test('an HTTP redirect is reported without transmitting the claim to another URL',{timeout:10000},async()=>{
  const f=await fixture({redirectClaims:true});try{
    const prepared=await f.session.prepare('claim','14377');
    const {record}=await transmit(f.context.request,prepared,{origin:f.origin,id:'14377'});
    assert.equal(f.claims.length,1);assert.equal(record.httpStatus,307);assert.equal(record.failure,'REDIRECT_BLOCKED');
  }finally{await f.close();}
});
test('a full real HTTP window stays below 330 claims, stops new sends at second 11 and verifies afterward',{timeout:20000},async()=>{
  const f=await fixture({untilSlotMs:1400,codeFor:()=>1030});
  try{
    const ids=await ledger(f);await ids.confirm(slot-7200000,{redId:'14376',source:'live-chat-websocket'});
    f.session.roomGroupId='ROOM';f.history([row('14377')]);
    const report=await runRound(f.session,{startAt:slot,ledger:ids,verificationDelays:[0],log:()=>{}});
    assert.ok(f.claims.length>9&&f.claims.length<=330);assert.equal(f.claims.length,report.api.requests.length);
    assert.ok(report.api.requests.every(v=>v.sendOffsetMs>=0&&v.sendOffsetMs<11000));
    assert.equal(report.endReason,'send-window-ended');assert.equal(report.verification.state,'confirmed');
    assert.ok(Date.parse(report.verification.attempts[0].at)>=slot+11000);
    assert.equal(f.connections.length,0);assert.ok(!JSON.stringify(report).includes('PRIVATE_'));
  }finally{await f.close();}
});
test('one running browser advances from its real first ID to HTTP mode, closes chat and confirms the next ID',{timeout:12000},async()=>{
  const f=await fixture({untilSlotMs:1400});let tick;
  try{
    const ids=await ledger(f);tick=setInterval(()=>{if(Date.now()>=slot+50)f.emit(14376);},50);
    const first=await runRound(f.session,{startAt:slot,ledger:ids,bootstrap:true,leadMs:500,pollMs:25,bootstrapWaitMs:2000,log:()=>{}});
    clearInterval(tick);assert.equal(first.outcome,'confirmed-success');assert.equal(f.session.redIdType,'number');
    const count=f.connections.length,later=nextSlot(slot);f.advance(later,1400);f.history([row('14377',later)]);
    const second=await runRound(f.session,{startAt:later,ledger:ids,verifyDelayMs:200,verificationDelays:[0],log:()=>{}});
    assert.equal(second.mode,'timed-api');assert.ok(second.verification,JSON.stringify(second));assert.equal(second.verification.state,'confirmed');
    assert.equal(f.connections.length,count,'the later round must not reconnect chat');
    assert.equal(ids.anchorFor(nextSlot(later)).redId,'14377');assert.ok(!JSON.stringify(second).includes('PRIVATE_'));
  }finally{clearInterval(tick);await f.close();}
});
test('the actual legacy Axios bundle omits baseURL from getUri but preparation targets the native /server endpoint',{timeout:10000},async()=>{
  const f=await fixture({legacyAxios:true});try{
    assert.equal(await f.page.evaluate(()=>window.testNativeRequest.getUri({url:'/chat/grabred'})),'/chat/grabred');
    const prepared=await f.session.prepare('claim','14377');
    assert.equal(new URL(prepared.url).pathname,'/server/chat/grabred');assert.equal(f.claims.length,0);
    const {record}=await transmit(f.context.request,prepared,{origin:f.origin,id:'14377'});
    assert.equal(record.applicationCode,1);assert.equal(record.requestPath,'/server/chat/grabred');assert.equal(f.claims.length,1);
  }finally{await f.close();}
});
test('legacy Axios retains transformed GET data; history preparation keeps query parameters and sends no body',{timeout:10000},async()=>{
  const f=await fixture({legacyAxios:true});try{
    f.session.roomGroupId='ROOM';f.history([row('14377')]);
    const retained=await f.page.evaluate(()=>window.testNativeRequest({url:'/chat/getChatLog',method:'get',data:{group_id:'ROOM',limit:100},
      adapter:config=>Promise.resolve({data:{bodyType:typeof config.data},status:200,headers:{},config})}));
    assert.equal(retained.data.bodyType,'string');
    const prepared=await f.session.prepare('history');assert.equal(prepared.body,null);
    assert.equal(new URL(prepared.url).pathname,'/server/chat/getChatLog');assert.equal(new URL(prepared.url).searchParams.get('group_id'),'ROOM');
    const {record,body}=await transmit(f.context.request,prepared,{origin:f.origin,kind:'history'});
    assert.equal(record.applicationCode,1);assert.equal(body.data.list[0].data.red_id,'14377');assert.equal(f.historyRequests.length,1);
  }finally{await f.close();}
});
