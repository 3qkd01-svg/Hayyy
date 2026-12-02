import test from 'node:test';
import assert from 'node:assert/strict';
import {createBootstrapTracker,packetClock} from '../src/mo5trong1-ketnoi/connection-state.mjs';

test('a failed token does not wait behind a hanging history request',()=>{
  let now=0;const tracker=createBootstrapTracker({now:()=>now}),token={},history={};
  tracker.start(token,'token');tracker.start(history,'history');now=1000;
  tracker.finish(token,{failure:'ERR_ABORTED'});assert.equal(tracker.recoveryBlocked(),true);
  now=1249;assert.equal(tracker.recoveryBlocked(),true);now=1250;assert.equal(tracker.recoveryBlocked(),false);
  assert.equal(tracker.snapshot().requests.find(r=>r.kind==='history').state,'pending');
});
test('a token in flight and a document in flight protect their own bootstrap work',()=>{
  let now=0;const tracker=createBootstrapTracker({now:()=>now}),token={},document={};
  tracker.start(token,'token');now=19000;assert.equal(tracker.recoveryBlocked(),true);
  tracker.start(document,'document');now=21000;assert.equal(tracker.recoveryBlocked(),true);
  tracker.finish(document);now=22000;assert.equal(tracker.recoveryBlocked(),false);
});
test('a successful token leaves time for the socket handshake before recovery',()=>{
  let now=0;const tracker=createBootstrapTracker({now:()=>now}),token={};tracker.start(token,'token');
  tracker.response(token,200);now=1000;const row=tracker.finish(token);tracker.business(row,1);
  now=2499;assert.equal(tracker.recoveryBlocked(),true);now=2500;assert.equal(tracker.recoveryBlocked(),false);
});
test('token rate limits preserve Retry-After and notify the claim cooldown',()=>{
  let now=1000,until=null;const tracker=createBootstrapTracker({now:()=>now,onBackoff:value=>{until=value;}}),token={};
  tracker.start(token,'token');tracker.response(token,429,'120');tracker.finish(token);now=10000;
  assert.equal(until,121000);assert.equal(tracker.recoveryBlocked(),true);now=121000;assert.equal(tracker.recoveryBlocked(),false);
});
test('application-level token limits are not treated as a working connection',()=>{
  let now=0;const tracker=createBootstrapTracker({now:()=>now}),token={};tracker.start(token,'token');tracker.response(token,200);
  tracker.business(tracker.finish(token),1049);now=10000;assert.equal(tracker.recoveryBlocked(),true);
});
test('HTTP phase measurements omit unavailable values and export no request objects',()=>{
  let now=100;const tracker=createBootstrapTracker({now:()=>now}),request={secret:'PRIVATE_TOKEN'};
  tracker.start(request,'token');tracker.response(request,200);now=400;
  tracker.finish(request,{timing:{domainLookupStart:-1,domainLookupEnd:-1,connectStart:2,connectEnd:12,secureConnectionStart:5,requestStart:15,responseStart:250}});
  const snapshot=tracker.snapshot();assert.equal(snapshot.requests[0].timing.dnsMs,null);
  assert.equal(snapshot.requests[0].timing.tlsMs,7);assert.equal(snapshot.requests[0].timing.ttfbMs,235);
  assert.ok(!JSON.stringify(snapshot).includes('PRIVATE_'));
});
test('packet times retain second precision and reject timezone-ambiguous strings',()=>{
  assert.deepEqual(packetClock(1796097601),{serverAt:1796097601000,serverPrecisionMs:1000});
  assert.equal(packetClock('2026-12-01 11:00:00').serverAt,null);
  assert.equal(packetClock('2026-12-01T04:00:00Z').serverAt,1796097600000);
});
