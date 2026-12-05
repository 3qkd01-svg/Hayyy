import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import http from 'node:http';
import {chromium} from 'playwright-core';
import {profilePool,assignedMobileProfile,openMobileIdentity,applyMobileProfile} from '../src/mo5trong1-ios/mobile-profile.mjs';
import {fixture} from './netfix-fixture.mjs';
import {createSession,runRound} from '../src/mo5trong1-ios/session.mjs';

test('the iPhone pool has seventy distinct observable settings and coherent mobile dimensions',()=>{
  const pool=profilePool();assert.equal(pool.length,70);assert.equal(new Set(pool.map(p=>p.fingerprint)).size,70);
  for(const {context:c}of pool){
    assert.match(c.userAgent,/iPhone; CPU iPhone OS 18_/);assert.match(c.userAgent,/Version\/18\.[567] Mobile\/15E148 Safari\/604\.1$/);
    assert.doesNotMatch(c.userAgent,/Windows|Android|Chrome\//);
    assert.equal(c.hasTouch,true);assert.equal(c.isMobile,true);
    assert.ok(c.viewport.width<=c.screen.width&&c.viewport.height<=c.screen.height);
    assert.ok([2,3].includes(c.deviceScaleFactor));
  }
});
test('all seventy VPS numbers receive distinct settings even without a shared online store',async()=>{
  const profiles=await Promise.all(Array.from({length:70},(_,i)=>assignedMobileProfile(i+1)));
  assert.equal(new Set(profiles.map(p=>p.fingerprint)).size,70);assert.equal(new Set(profiles.map(p=>p.profileId)).size,70);
  assert.equal(new Set(profiles.map(p=>p.allocationSetId)).size,1);
  assert.equal((await assignedMobileProfile(3)).fingerprint,profiles[2].fingerprint);
  await assert.rejects(assignedMobileProfile(71),/IOS_VPS_NUMBER_INVALID/);
});
test('an assigned identity persists over restarts and different VPS numbers remain different',async()=>{
  const root=await mkdtemp(join(tmpdir(),'mo5-ios-identity-'));
  const first=await openMobileIdentity(root,{machineNumber:1});
  const restored=await openMobileIdentity(root,{ask:async()=>{throw Error('Must not ask again');}});
  assert.equal(restored.fingerprint,first.fingerprint);assert.equal(restored.profileId,first.profileId);
  await assert.rejects(openMobileIdentity(root,{machineNumber:2}),/IOS_PROFILE_IDENTITY_INVALID/);
  assert.notEqual((await assignedMobileProfile(2)).fingerprint,first.fingerprint);
});
test('invalid allocation data or an invalid VPS number cannot silently select a random identity',async()=>{
  const root=await mkdtemp(join(tmpdir(),'mo5-ios-invalid-')),file=join(root,'bad-allocation.json');await writeFile(file,'{}');
  await assert.rejects(assignedMobileProfile(1,{allocationFile:file}),/IOS_ALLOCATION_INVALID/);
  await assert.rejects(openMobileIdentity(root),/IOS_PROFILE_NOT_PROVISIONED/);
  const profile=await openMobileIdentity(root,{machineNumber:1});assert.ok(profile);
  await writeFile(join(root,'private','ios-identity.json'),'PRIVATE_BAD_JSON');
  await assert.rejects(openMobileIdentity(root,{machineNumber:1}),/IOS_PROFILE_IDENTITY_INVALID/);
});
test('iPhone UA, platform, screen, touch and request headers persist after a full page reload',{timeout:12000},async()=>{
  const seen=[];const server=http.createServer((req,res)=>{seen.push(req.headers);res.setHeader('content-type','text/html');
    res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>mobile</title>');});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
  try{
    const profile=profilePool()[25];browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
    const context=await browser.newContext(profile.context),page=await context.newPage();
    const mobile=await applyMobileProfile(context,page,profile);
    const origin='http://127.0.0.1:'+server.address().port;
    await createSession(context,page,origin);
    await page.goto(origin);await page.reload();
    const actual=await page.evaluate(()=>({ua:navigator.userAgent,platform:navigator.platform,touch:navigator.maxTouchPoints,
      screen:{width:screen.width,height:screen.height},viewport:{width:innerWidth,height:innerHeight},dpr:devicePixelRatio,
      zone:Intl.DateTimeFormat().resolvedOptions().timeZone,pointer:matchMedia('(pointer:coarse)').matches}));
    assert.equal(actual.ua,profile.context.userAgent);assert.equal(actual.platform,'iPhone');assert.equal(actual.touch,5);
    assert.deepEqual(actual.screen,profile.context.screen);assert.deepEqual(actual.viewport,profile.context.viewport);
    assert.equal(actual.dpr,profile.context.deviceScaleFactor);assert.equal(actual.pointer,true);assert.ok(/Ho_Chi_Minh|Saigon/.test(actual.zone));
    assert.ok(seen.length>=2);for(const header of seen){assert.equal(header['user-agent'],profile.context.userAgent);assert.doesNotMatch(header['sec-ch-ua-platform']??'',/Windows/);}
    assert.equal(mobile.summary.actualEngine,'Chromium');assert.equal(mobile.summary.emulation,true);await mobile.stop();
  }finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('a failed CDP emulation stops instead of silently launching a desktop identity',async()=>{
  await assert.rejects(applyMobileProfile({newCDPSession:async()=>{throw Error('fixture');}},{},profilePool()[0]),/IOS_PROFILE_CDP_FAILED/);
});
test('mobile emulation keeps the actual-ID authenticated five-request burst and reports its profile',{timeout:12000},async()=>{
  const slot=Date.parse('2030-01-01T19:00:00+07:00'),real=Date.now,offset=slot-1700-real();Date.now=()=>real()+offset;
  const profile={...profilePool()[35],profileId:'fixture-profile'},handles=[];let f,timer;
  try{
    f=await fixture({nativeApi:true,clockOffset:offset,contextOptions:profile.context,replyCodes:[1030,1,1030,1049,1030],
      captureRequestMetadata:true,sessionFactory:async(context,page,origin)=>{
        const mobile=await applyMobileProfile(context,page,profile);handles.push(mobile);
        const session=await createSession(context,page,origin);session.deviceProfile=mobile.summary;return session;
      }});
    timer=setTimeout(()=>f.emit(14370),1820);
    const report=await runRound(f.session,{startAt:slot,endAt:slot+3000,leadMs:600,pollMs:25,log:()=>{}});
    assert.equal(f.claims.length,5);assert.equal(report.outcome,'confirmed-success');assert.equal(report.idValidation.allSentIdsMatch,true);
    assert.ok(f.claims.every(c=>!c.browserAgent));assert.equal(report.deviceProfile.profileId,'fixture-profile');assert.equal(report.deviceProfile.actualEngine,'Chromium');
    assert.equal(report.api.forwardedCount,5);assert.ok(!JSON.stringify(report).includes('PRIVATE_'));
  }finally{clearTimeout(timer);for(const handle of handles)await handle.stop();await f?.close();Date.now=real;}
});
