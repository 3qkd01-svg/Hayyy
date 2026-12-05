import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,copyFile,mkdir,writeFile,access} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {issueProfileBatch,createDeviceBatch} from '../src/mo5trong1-ios/profile-generator.mjs';
import {openMobileIdentity} from '../src/mo5trong1-ios/mobile-profile.mjs';
const source=fileURLToPath(new URL('../src/mo5trong1-ios/',import.meta.url));
const allocation=JSON.parse(await readFile(join(source,'ios-allocations.json'),'utf8'));

test('seven random batches issue seventy distinct configurations and then stop without resetting history',async()=>{
  const root=await mkdtemp(join(tmpdir(),'mo5-ios-issued-')),records=[];
  for(let i=0;i<7;i++)records.push(...await issueProfileBatch({registry:root,allocation,count:10}));
  assert.equal(new Set(records.map(r=>r.fingerprint)).size,70);assert.equal(new Set(records.map(r=>r.issueId)).size,70);
  await assert.rejects(issueProfileBatch({registry:root,allocation,count:1}),/IOS_PROFILE_POOL_EXHAUSTED/);
  assert.equal((await readdir(root)).length,70);
});
test('concurrent generators sharing a registry never issue a duplicate profile',async()=>{
  const root=await mkdtemp(join(tmpdir(),'mo5-ios-parallel-'));
  const batches=await Promise.all(Array.from({length:5},()=>issueProfileBatch({registry:root,allocation,count:10})));
  assert.equal(new Set(batches.flat().map(r=>r.fingerprint)).size,50);
});
test('one generator builds ten independent ready-to-run app folders with saved distinct identities',async()=>{
  const root=await mkdtemp(join(tmpdir(),'mo5-ios-batch-')),destination=join(root,'CHIA-CHO-VPS');
  const result=await createDeviceBatch({source,destination,registry:join(root,'issued'),count:10});
  assert.equal(result.count,10);assert.equal(result.uniqueFingerprints,10);
  const profiles=[];
  for(let i=1;i<=10;i++){
    const folder=join(destination,'VPS-'+String(i).padStart(2,'0'));
    const profile=await openMobileIdentity(folder);profiles.push(profile);
    await access(join(folder,'start.cmd'));
    assert.deepEqual(await readdir(join(folder,'private')),['ios-identity.json']);
    await assert.rejects(access(join(folder,'node_modules')),e=>e.code==='ENOENT');
    await assert.rejects(access(join(folder,'cookie-tai-khoan')),e=>e.code==='ENOENT');
  }
  assert.equal(new Set(profiles.map(p=>p.fingerprint)).size,10);
  const report=JSON.parse(await readFile(join(destination,'BATCH-REPORT.json'),'utf8'));assert.equal(report.uniqueFingerprints,10);
  await assert.rejects(createDeviceBatch({source,destination,registry:join(root,'issued'),count:10}),/IOS_BATCH_OUTPUT_EXISTS/);
});
test('the template allowlist excludes login data and rejects an added private path',async()=>{
  const root=await mkdtemp(join(tmpdir(),'mo5-ios-allowlist-')),fake=join(root,'template');
  const manifest=JSON.parse(await readFile(join(source,'distribution-files.json'),'utf8'));
  for(const file of manifest.files){await mkdir(dirname(join(fake,file)),{recursive:true});await copyFile(join(source,file),join(fake,file));}
  await mkdir(join(fake,'cookie-tai-khoan'));await writeFile(join(fake,'cookie-tai-khoan','secret'),'PRIVATE_COOKIE');
  await createDeviceBatch({source:fake,destination:join(root,'valid'),registry:join(root,'issued'),count:1});
  await assert.rejects(access(join(root,'valid','VPS-01','cookie-tai-khoan')),e=>e.code==='ENOENT');
  manifest.files.push('cookie-tai-khoan/secret');await writeFile(join(fake,'distribution-files.json'),JSON.stringify(manifest));
  await assert.rejects(createDeviceBatch({source:fake,destination:join(root,'invalid'),registry:join(root,'issued'),count:1}),/IOS_DISTRIBUTION_INVALID/);
});
