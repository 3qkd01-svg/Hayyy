import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,access} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {acquireInstanceLock,waitForBrowserLock} from '../src/dmsol-lockfix/instance-lock.mjs';
import {startupDiagnostic} from '../src/dmsol-lockfix/browser-start.mjs';

async function setup(t){const folder=await mkdtemp(join(tmpdir(),'dmsol-lock-'));t.after(()=>rm(folder,{recursive:true,force:true}));return folder;}
async function child(t,source){
  const process=spawn(globalThis.process.execPath,['--input-type=module','-e',source],{stdio:['ignore','pipe','pipe']});
  t.after(()=>process.kill());let output='';
  const ready=new Promise((resolve,reject)=>{
    process.stdout.on('data',data=>{output+=data;if(output.includes('READY'))resolve();});
    process.once('error',reject);process.once('exit',()=>{if(!output.includes('READY'))reject(Error('Fixture exited: '+output));});
  });
  await ready;return process;
}

test('legacy lock left by a genuinely terminated process is recovered automatically',{timeout:10000},async t=>{
  const folder=await setup(t),worker=await child(t,'console.log("READY");setInterval(()=>{},1000);');
  await writeFile(join(folder,'dmsol.lock'),JSON.stringify({pid:worker.pid,startedAt:new Date().toISOString()}));
  const gone=once(worker,'exit');worker.kill();await gone;
  const release=await acquireInstanceLock(folder,'dmsol',{mode:'manual-browser'});
  assert.equal(release.info.recovered,true);await release();await assert.rejects(access(join(folder,'dmsol.lock')));
});

test('a live owner is never removed and its PID/mode are included in the diagnostic',async t=>{
  const folder=await setup(t),release=await acquireInstanceLock(folder,'dmsol',{mode:'manual-browser'});t.after(release);
  await assert.rejects(acquireInstanceLock(folder,'dmsol'),error=>{
    assert.equal(error.message,'INSTANCE_ALREADY_RUNNING');
    const diagnostic=startupDiagnostic(error,{stage:'configuration',selection:'chrome'});
    assert.deepEqual(diagnostic.lock,{ownerPid:process.pid,ownerMode:'manual-browser'});return true;
  });
});

test('concurrent processes recovering the same stale lock admit only one browser owner',{timeout:15000},async t=>{
  const folder=await setup(t),dead=await child(t,'console.log("READY");setInterval(()=>{},1000);');
  const gone=once(dead,'exit');dead.kill();await gone;
  await writeFile(join(folder,'dmsol.lock'),JSON.stringify({pid:dead.pid}));
  const moduleUrl=new URL('../src/dmsol-lockfix/instance-lock.mjs',import.meta.url).href;
  const workers=await Promise.all(Array.from({length:6},()=>child(t,
    'import {acquireInstanceLock} from '+JSON.stringify(moduleUrl)+';'+
    'try{const release=await acquireInstanceLock('+JSON.stringify(folder)+',"dmsol");console.log("OWNER READY");setInterval(()=>{},1000);}'+
    'catch(error){console.log(error.message+" READY");setInterval(()=>{},1000);}'
  )));
  const owner=JSON.parse(await readFile(join(folder,'dmsol.lock'),'utf8'));
  assert.ok(workers.some(worker=>worker.pid===owner.pid));
  // All other attempts must still see this same live owner's lock.
  for(let i=0;i<10;i++)await assert.rejects(acquireInstanceLock(folder,'dmsol'),/INSTANCE_ALREADY_RUNNING/);
  assert.equal(JSON.parse(await readFile(join(folder,'dmsol.lock'),'utf8')).pid,owner.pid);
  const exits=workers.map(worker=>once(worker,'exit'));workers.forEach(worker=>worker.kill());await Promise.all(exits);
});

test('a crashed short recovery guard is reclaimed without touching a replacement owner',async t=>{
  const folder=await setup(t),dead=await child(t,'console.log("READY");setInterval(()=>{},1000);');
  const gone=once(dead,'exit');dead.kill();await gone;
  const guard=join(folder,'dmsol.lock.guard');await mkdir(guard);
  await writeFile(join(guard,'owner-1234-abcd.json'),JSON.stringify({pid:dead.pid}));
  const release=await acquireInstanceLock(folder,'dmsol');await release();
});

test('waiting for a browser lock resumes after save/close and cancels without forcing the live owner',async t=>{
  const folder=await setup(t),release=await acquireInstanceLock(folder,'dmsol',{mode:'manual-browser'});let notices=0;
  const waiting=waitForBrowserLock(folder,{deadlineAt:Date.now()+3000,pollMs:10,onBusy:()=>notices++});
  setTimeout(()=>release(),80);
  const next=await waiting;assert.equal(notices,1);await next();
  const active=await acquireInstanceLock(folder,'dmsol');let stopped=false;
  const cancellation=waitForBrowserLock(folder,{deadlineAt:Date.now()+3000,pollMs:10,cancelled:()=>stopped});
  setTimeout(()=>{stopped=true;},30);await assert.rejects(cancellation,/STOPPED/);await active();
});

test('release is idempotent and cannot remove a lock written by another owner',async t=>{
  const folder=await setup(t),release=await acquireInstanceLock(folder,'dmsol');
  await writeFile(join(folder,'dmsol.lock'),JSON.stringify({pid:process.pid,token:'replacement-owner',mode:'manual-browser'}));
  await release();await release();assert.equal(JSON.parse(await readFile(join(folder,'dmsol.lock'),'utf8')).token,'replacement-owner');
});

test('malformed lock and filesystem errors are reported distinctly instead of looking like a running instance',async t=>{
  const folder=await setup(t);await writeFile(join(folder,'dmsol.lock'),'not JSON');
  await assert.rejects(acquireInstanceLock(folder,'dmsol'),/INSTANCE_LOCK_INVALID/);
  const diagnostic=startupDiagnostic(Object.assign(Error('denied'),{code:'EACCES'}),{stage:'configuration'});
  assert.equal(diagnostic.errorCode,'LOCAL_EACCES');
  await writeFile(join(folder,'file-not-folder'),'x');
  await assert.rejects(acquireInstanceLock(join(folder,'file-not-folder'),'dmsol'),error=>['EEXIST','ENOTDIR'].includes(error.code));
});
