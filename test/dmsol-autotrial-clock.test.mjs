import test from 'node:test';
import assert from 'node:assert/strict';
import {browserOpenAt,waitForBrowserOpen} from '../src/dmsol-autotrial/launch-schedule.mjs';
import {roundTimes} from '../src/dmsol-autotrial/round-preparation.mjs';
import {nextSlot} from '../src/dmsol-autotrial/core.mjs';

const slot=Date.parse('2030-01-01T19:00:00+07:00');
test('Hanoi slot19 opens Chrome18:53, reloads18:59 and enters chat18:59:50',()=>{
  assert.equal(browserOpenAt(slot),Date.parse('2030-01-01T18:53:00+07:00'));
  assert.equal(roundTimes(slot).reloadAt,Date.parse('2030-01-01T18:59:00+07:00'));
  assert.equal(roundTimes(slot).enterChatAt,Date.parse('2030-01-01T18:59:50+07:00'));
  assert.equal(browserOpenAt(nextSlot(slot+7200000+60000)),Date.parse('2030-01-02T10:53:00+07:00'));
});
test('waiting stays idle until53 and never sleeps more than500ms at once',async()=>{
  let now=browserOpenAt(slot)-1250;const waits=[];
  const result=await waitForBrowserOpen({startAt:slot,now:()=>now,sleep:async ms=>{waits.push(ms);now+=ms;}});
  assert.deepEqual(waits,[500,500,250]);assert.equal(result.requestedAt,browserOpenAt(slot));
  assert.equal(result.state,'opening-on-schedule');
});
test('a program started after53 opens immediately for the upcoming slot',async()=>{
  const now=slot-120000;
  const result=await waitForBrowserOpen({startAt:slot,now:()=>now,sleep:async()=>{throw Error('Must not wait for another day');}});
  assert.equal(result.state,'opening-late');assert.equal(result.requestedAt,now);
});
test('Stop cancels the pending launch before a browser can be created',async()=>{
  let stopped=false,now=browserOpenAt(slot)-1000;
  const result=await waitForBrowserOpen({startAt:slot,now:()=>now,cancelled:()=>stopped,sleep:async ms=>{now+=ms;stopped=true;}});
  assert.equal(result.state,'stopped');assert.equal(result.requestedAt,null);
});
test('resuming Windows after the slot has passed does not launch an obsolete round',async()=>{
  let now=browserOpenAt(slot)-100;
  const result=await waitForBrowserOpen({startAt:slot,now:()=>now,sleep:async()=>{now=slot+60000;}});
  assert.equal(result.state,'missed-slot');assert.equal(result.requestedAt,null);
});
