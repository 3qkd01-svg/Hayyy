import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const base=new URL(process.env.MO5_TEST_ROOT??'../src/mo5trong1/',import.meta.url);
const {redId,nextSlot,checkSlot,openLedger}=await import(new URL('core.mjs',base));
const {acquireLock}=await import(new URL('files.mjs',base));
const at=Date.parse('2030-01-01T19:00:00+07:00');

test('IDs must be positive exact integers; large string IDs remain exact',()=>{
  assert.equal(redId(14370),'14370');assert.equal(redId('9007199254740995'),'9007199254740995');
  for(const id of [0,-1,1.5,9007199254740992,'001','1e3',' 1',null,{},true])assert.throws(()=>redId(id),/INVALID_RED_ID/);
});
test('Hanoi schedule advances automatically including overnight rollover',()=>{
  assert.equal(nextSlot(at),Date.parse('2030-01-01T21:00:00+07:00'));
  assert.equal(nextSlot(Date.parse('2030-01-01T21:00:00+07:00')),Date.parse('2030-01-02T11:00:00+07:00'));
  checkSlot(at);assert.throws(()=>checkSlot(at+1),/INVALID_SLOT/);
});
test('the local ledger survives restart and prevents repeating either the round or the observed ID',async()=>{
  const root=await mkdtemp(join(tmpdir(),'mo5-ledger-')),a=await openLedger(root,'https://fixture.example');
  assert.equal(await a.reserve(at,'14370'),true);
  const b=await openLedger(root,'https://fixture.example');assert.equal(b.known.has('14370'),true);
  assert.equal(await b.reserve(at,'14371'),false);assert.equal(await b.reserve(nextSlot(at),'14370'),false);
  assert.equal(await b.reserve(nextSlot(at),'14371'),true);
  const other=await openLedger(root,'https://other.example');assert.equal(await other.reserve(at,'14370'),true);
});
test('a corrupted reservation file fails before allowing another remote attempt',async()=>{
  const root=await mkdtemp(join(tmpdir(),'mo5-bad-ledger-')),ledger=await openLedger(root,'https://fixture.example');
  await ledger.reserve(at,'14370');await writeFile(ledger.file,'PRIVATE_BROKEN');
  await assert.rejects(openLedger(root,'https://fixture.example'),/INVALID_ATTEMPT_LEDGER/);
});
test('only one process can own the same application folder',async()=>{
  const root=await mkdtemp(join(tmpdir(),'mo5-lock-')),release=await acquireLock(root,'mo5trong1');
  await assert.rejects(acquireLock(root,'mo5trong1'),/INSTANCE_ALREADY_RUNNING_OR_STALE_LOCK/);
  await release();const again=await acquireLock(root,'mo5trong1');await again();
  await assert.rejects(readFile(join(root,'mo5trong1.lock')),e=>e.code==='ENOENT');
});
