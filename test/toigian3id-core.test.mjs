import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openIdLedger,predictedIds,historyEvidence,nextSlot,redId} from '../src/toigian3id/core.mjs';
import {runPaced,validatePrepared} from '../src/toigian3id/paced-api.mjs';
const slot=Date.parse('2030-01-01T19:00:00+07:00'),previous=slot-7200000;
test('three positive successors skip only confirmed IDs and preserve large exact integers',()=>{
  assert.deepEqual(predictedIds('14376',new Set()),['14377','14378','14379']);
  assert.deepEqual(predictedIds('14376',new Set(['14378'])),['14377','14379','14380']);
  assert.deepEqual(predictedIds('9007199254740995',new Set()),['9007199254740996','9007199254740997','9007199254740998']);
  for(const x of [9007199254740992,'001','1e3',0,null])assert.throws(()=>redId(x));
});
test('attempts are not confirmations; lower real IDs replace a higher older anchor',async()=>{
  const base=await mkdtemp(join(tmpdir(),'three-ids-')),ledger=await openIdLedger(base,'https://fixture.example');
  await ledger.confirm(previous,{redId:'14376',source:'live-chat-websocket'});
  assert.equal(ledger.anchorFor(slot).redId,'14376');
  assert.equal(await ledger.reserve(slot,['14377','14378','14379']),true);
  assert.equal(ledger.seen().has('14377'),false);assert.equal(ledger.anchorFor(nextSlot(slot)),null);
  await ledger.confirm(slot,{redId:'14091',source:'history',serverAt:slot+500});
  const reloaded=await openIdLedger(base,'https://fixture.example');
  assert.equal(reloaded.anchorFor(nextSlot(slot)).redId,'14091');
  assert.deepEqual(predictedIds('14091',reloaded.seen()),['14092','14093','14094']);
  assert.equal(await reloaded.reserve(slot,['14377']),false);
  assert.equal((await openIdLedger(base,'https://other.example')).seen().size,0);
});
test('two real IDs in one slot stay ambiguous and a missing slot never advances the anchor',async()=>{
  const base=await mkdtemp(join(tmpdir(),'three-ambiguous-')),ledger=await openIdLedger(base,'https://fixture.example');
  for(const id of ['111','113'])await ledger.confirm(previous,{redId:id,source:'live-chat-websocket'});
  assert.equal(ledger.anchorFor(slot),null);
  await ledger.confirm(slot,{redId:'114',source:'history',serverAt:slot});
  assert.equal(ledger.anchorFor(nextSlot(nextSlot(slot))),null);
  await assert.rejects(ledger.confirm(slot,{redId:'115',source:'http-200'}),/INVALID_ID_EVIDENCE/);
  await assert.rejects(ledger.confirm(slot,{redId:'115',source:'history',serverAt:previous}),/INVALID_ID_EVIDENCE/);
});
test('history must contain the right message type, time window and eligible group',()=>{
  const row=(id,time=slot/1000,data={})=>({type:'chat_red',time,data:{red_id:id,user_group:['VIP'],limit_deposit:0,limit_turnover:0,...data}});
  const body={code:1,data:{list:[row('111',(slot-7200000)/1000),row('112'),row('113',slot/1000,{user_group:['OTHER']}),
    row('114',slot/1000,{limit_turnover:1}),{type:'chat_red_record',time:slot/1000,data:{red_id:'115'}},row('116',null)],red_notify:[{red_id:'117'}]}};
  const result=historyEvidence(body,{startAt:slot,userGroup:'VIP'});
  assert.equal(result.state,'confirmed');assert.deepEqual(result.evidence.map(v=>v.redId),['112']);
  assert.equal(historyEvidence({code:1049,data:body.data},{startAt:slot,userGroup:'VIP'}).state,'invalid-history');
  body.data.list.push(row('118'));assert.equal(historyEvidence(body,{startAt:slot,userGroup:'VIP'}).state,'ambiguous');
});
test('a corrupted ledger fails before planning new remote attempts',async()=>{
  const base=await mkdtemp(join(tmpdir(),'three-corrupt-')),ledger=await openIdLedger(base,'https://fixture.example');
  await ledger.reserve(slot,['111']);await writeFile(ledger.file,'PRIVATE_BROKEN');
  await assert.rejects(openIdLedger(base,'https://fixture.example'),/INVALID_ATTEMPT_LEDGER/);
});
test('the full window sends exactly three concurrent requests per tick and stops before second 11',async()=>{
  let now=0;const pending=[],calls=[];
  const result=await runPaced({ids:['111','112','113'],startAt:0,now:()=>now,
    sleep:async ms=>{now+=ms;},
    send:id=>{calls.push({id,at:now});return new Promise(resolve=>{pending.push(resolve);
      if(calls.length===330)queueMicrotask(()=>pending.splice(0).forEach(r=>r({record:{httpStatus:200,applicationCode:1030}})));});}});
  assert.equal(calls.length,330);assert.equal(result.maximumRequests,330);
  assert.deepEqual(calls.slice(0,3),[{id:'111',at:0},{id:'112',at:0},{id:'113',at:0}]);
  assert.equal(calls.at(-1).at,10900);assert.equal(result.stopReason,'send-window-ended');
});
test('late execution skips missed ticks rather than creating a catch-up burst',async()=>{
  let now=0,first=true;const pending=[],calls=[];
  const r=await runPaced({ids:['111','112','113'],startAt:0,endAt:500,now:()=>now,
    sleep:async ms=>{now+=first?350:ms;first=false;},
    send:id=>{calls.push({id,at:now});return new Promise(r=>{pending.push(r);
      if(calls.length===9)queueMicrotask(()=>pending.splice(0).forEach(resolve=>resolve({record:{applicationCode:1030}})));});}});
  assert.equal(r.skippedTicks,2);assert.deepEqual(calls.filter(v=>v.id==='111').map(v=>v.at),[0,350,400]);
});
for(const [code,status,reason]of [[1,200,'confirmed-success'],[1049,200,'rate-limited'],[null,429,'rate-limited'],[1054,200,'server-backoff'],[null,403,'login-or-verification-required']]){
  test('a server reply stops new groups: '+reason+' '+code,async()=>{
    let now=0,calls=0;
    const r=await runPaced({ids:['111','112','113'],startAt:0,now:()=>now,sleep:async ms=>{now+=ms;},
      send:async()=>{calls++;return {record:{httpStatus:status,applicationCode:code}};}});
    assert.equal(calls,3);assert.equal(r.stopReason,reason);
  });
}
test('a later successful in-flight reply remains successful after an earlier limit notice',async()=>{
  let now=0;const resolvers=[];
  const r=await runPaced({ids:['111','112','113'],startAt:0,now:()=>now,
    sleep:async ms=>{now+=ms;resolvers.splice(0).forEach((resolve,n)=>resolve({record:{httpStatus:200,applicationCode:n===2?1:1049}}));},
    send:()=>new Promise(resolve=>resolvers.push(resolve))});
  assert.equal(r.requests.length,3);assert.equal(r.outcome,'confirmed-success');
});
test('prepared authentication is bound to origin, ID and a short validity period',()=>{
  const origin='https://fixture.example',p={state:'prepared',kind:'claim',url:origin+'/server/chat/grabred',method:'POST',
    headers:{authorization:'PRIVATE_TOKEN'},redId:'111',body:'{"red_id":"111"}',preparedAt:10000};
  assert.equal(validatePrepared(p,{origin,id:'111',now:11000}),p);
  assert.throws(()=>validatePrepared({...p,url:'https://other.example/server/chat/grabred'},{origin,id:'111',now:11000}),/API_SCOPE_CHANGED/);
  assert.throws(()=>validatePrepared({...p,body:'{"red_id":"112"}'},{origin,id:'111',now:11000}),/API_ID_MISMATCH/);
  assert.throws(()=>validatePrepared(p,{origin,id:'111',now:40000}),/API_PREPARATION_EXPIRED/);
});
