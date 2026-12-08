import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run} from '../src/dmsol-autotrial/cli.mjs';
import {createStepRecorder,chatThenWaiting,runStartupTrial} from '../src/dmsol-autotrial/preparation.mjs';
import {createSession} from '../src/dmsol-autotrial/api-session.mjs';
import {fixture} from './netfix-fixture.mjs';
import {installPreparationFixture} from './dmsol-autotrial-fixture.mjs';

const slot=Date.parse('2030-01-01T19:00:00+07:00');
test('the two-second step interval is honored after each completed action',{timeout:7000},async()=>{
  const recorder=createStepRecorder({gapMs:2000,log:()=>{}});
  await recorder.completed('first');await recorder.completed('second');
  assert.equal(recorder.gapMs,2000);assert.ok(recorder.steps[1].at-recorder.steps[0].at>=2000);
});

test('trial traverses chat/lottery/reload/chat/probe in order and sends zero claims even with a live red ID',{timeout:10000},async t=>{
  const f=await fixture({sessionFactory:createSession,nativeApi:true});t.after(()=>f.close());
  function attachRoom(){
    addEventListener('hashchange',()=>setTimeout(()=>{
      if(!location.hash.startsWith('#/chatRoom'))return;
      const app=document.querySelector('#app');app.__vue__.$children=[{getChatGrabred(){},redPackDetail:{},loginStatus:true,$el:app}];
    },0));
  }
  await f.context.addInitScript(attachRoom);await f.page.evaluate(attachRoom);
  f.session.captcha={safe:()=>true,ensure:async()=>true,pauseNavigation:async()=>()=>{}};
  const deadlineAt=Date.now()+7000,recorder=createStepRecorder({gapMs:30,deadlineAt,log:()=>{}});
  const timer=setInterval(()=>f.emit(18001),25);t.after(()=>clearInterval(timer));
  const preflight=await chatThenWaiting(f.session,{deadlineAt,recorder});
  const report=await runStartupTrial(f.session,{deadlineAt,recorder,preflight});
  assert.equal(report.trialOnly,true);assert.equal(report.outcome,'checks-completed');
  assert.equal(report.api.probe.supported,true);assert.equal(report.api.probe.loggedIn,true);
  assert.equal(report.actualOpenRequests,0);assert.equal(f.claims.length,0);assert.equal(report.control.plannedAttempts,0);
  assert.equal(f.documents,2);assert.equal(new URL(f.page.url()).hash,'#/lottery/48');
  assert.deepEqual(report.steps.map(row=>row.step),['preflight-chat-visited','preflight-lottery-waiting','trial-lottery-reloaded',
    'trial-verification-login-rechecked','trial-chat-visited','trial-api-module-checked','trial-ready-to-close']);
  for(let index=1;index<report.steps.length;index++)assert.ok(report.steps[index].at-report.steps[index-1].at>=30);
});

test('each program activation performs one trial, closes it, waits for53, then prepares chat before the real round',{timeout:20000},async t=>{
  const base=await mkdtemp(join(tmpdir(),'dmsol-autotrial-cli-'));t.after(()=>rm(base,{recursive:true,force:true}));
  await writeFile(join(base,'dang-nhap.txt'),'LocalTestUser7\nFixturePwd123\n');
  const real=Date.now;let offset=slot-600000-real();Date.now=()=>real()+offset;t.after(()=>{Date.now=real;});
  const setTime=at=>{offset=at-real();};const browsers=[],waits=[],logs=[];let stop,rounds=0;
  t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));t.mock.method(console,'error',(...args)=>logs.push(args.join(' ')));
  t.after(()=>stop?.(''));
  const result=await run({base,firstStartAt:slot,startupTrial:true,trialGapMs:30,openImmediately:false,
    loginTimeoutMs:5000,captchaTimeoutMs:3000,trialTimeoutMs:15000,
    assetPreparer:async()=>{},
    io:{question(prompt){return prompt.startsWith('Link HTTPS')?Promise.resolve(''):new Promise(resolve=>{stop=resolve;});},close(){}},
    waitForOpen:async({startAt,cancelled})=>{
      assert.equal(cancelled(),false);assert.ok(browsers.every(browser=>!browser.isConnected()));waits.push(startAt);
      if(rounds===1){stop('');return {state:'stopped'};}
      const reports=await readdir(join(base,'reports'));assert.equal(reports.filter(name=>/^dmsol-trial-\d/.test(name)).length,1);
      setTime(startAt-420000);return {mode:'scheduled-53',state:'opening-on-schedule',slotAt:startAt};
    },
    classifierFactory:async()=>({source:{model:'fixture'},classify(){throw Error('No image challenge in fixture');},async dispose(){}}),
    launch:async()=>{
      const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});browsers.push(browser);
      const create=browser.newContext.bind(browser);
      browser.newContext=async options=>{const context=await create(options);await installPreparationFixture(context);return context;};return browser;
    },
    roundRunner:async(session,{startAt})=>{
      rounds++;assert.equal(startAt,slot);assert.equal(browsers.length,2);
      assert.equal(new URL(session.page.url()).hash,'#/lottery/48');
      assert.equal(await session.page.evaluate(()=>window.fixtureNativeCalls),0);
      setTime(slot+60000);return {outcome:'not-attempted'};
    }
  });
  assert.equal(result.ok,true,logs.join('\n'));assert.equal(rounds,1);assert.equal(browsers.length,2);
  assert.deepEqual(waits,[slot,slot+7200000]);assert.ok(browsers.every(browser=>!browser.isConnected()));
  const files=await readdir(join(base,'reports')),trial=JSON.parse(await readFile(join(base,'reports',files.find(name=>/^dmsol-trial-\d/.test(name))),'utf8'));
  assert.equal(trial.outcome,'checks-completed');assert.equal(trial.actualOpenRequests,0);
  assert.equal(trial.postRound.state,'browser-closed');assert.equal(trial.browserSchedule.slotAt,null);
  assert.equal(trial.steps[0].step,'saved-link-opened');
  for(const file of files){const text=await readFile(join(base,'reports',file),'utf8');assert.equal(text.includes('FixturePwd123'),false);}
});

test('cancelled or expired trial steps cannot continue to reload or enter another route',async()=>{
  const expired=createStepRecorder({deadlineAt:Date.now()-1,log:()=>{}});
  await assert.rejects(expired.completed('must-not-run'),/STARTUP_DEADLINE/);assert.equal(expired.steps.length,0);
  const stopped=createStepRecorder({cancelled:()=>true,log:()=>{}});
  await assert.rejects(stopped.completed('must-not-run'),/STOPPED/);assert.equal(stopped.steps.length,0);
});

test('a trial completed after the upcoming53 waits for the following53 instead of opening a second browser immediately',{timeout:15000},async t=>{
  const base=await mkdtemp(join(tmpdir(),'dmsol-autotrial-late-'));t.after(()=>rm(base,{recursive:true,force:true}));
  await writeFile(join(base,'dang-nhap.txt'),'LocalTestUser7\nFixturePwd123\n');
  const real=Date.now;let offset=slot-600000-real();Date.now=()=>real()+offset;t.after(()=>{Date.now=real;});
  let stop,opens=0;const logs=[];t.after(()=>stop?.(''));
  t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));t.mock.method(console,'error',(...args)=>logs.push(args.join(' ')));
  const result=await run({base,startupTrial:true,trialGapMs:0,openImmediately:false,assetPreparer:async()=>{},
    loginTimeoutMs:4000,captchaTimeoutMs:3000,
    io:{question(prompt){return prompt.startsWith('Link HTTPS')?Promise.resolve(''):new Promise(resolve=>{stop=resolve;});},close(){}},
    waitForOpen:async({startAt})=>{assert.equal(startAt,slot+7200000);stop('');return {state:'stopped'};},
    classifierFactory:async()=>({source:{model:'fixture'},async dispose(){}}),
    launch:async()=>{opens++;const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
      const create=browser.newContext.bind(browser);browser.newContext=async options=>{const context=await create(options);await installPreparationFixture(context);return context;};return browser;},
    trialRunner:async()=>{offset=slot-120000-real();return {trialOnly:true,outcome:'checks-completed',requests:[]};},
    roundRunner:async()=>{throw Error('No real round should run before the next53');}
  });
  assert.equal(result.ok,true,logs.join('\n'));assert.equal(opens,1);
});

test('observed475 prevents a completed trial being labelled checks-completed',{timeout:10000},async t=>{
  const f=await fixture({sessionFactory:createSession,nativeApi:true});t.after(()=>f.close());
  function install(){addEventListener('hashchange',()=>setTimeout(()=>{
    if(!location.hash.startsWith('#/chatRoom'))return;const app=document.querySelector('#app');
    app.__vue__.$children=[{getChatGrabred(){},redPackDetail:{},loginStatus:true,$el:app}];
  },0));}
  await f.context.addInitScript(install);await f.page.evaluate(install);
  f.session.captcha={safe:()=>true,ensure:async()=>true,pauseNavigation:async()=>()=>{}};
  f.session.connectionTracker.snapshot=()=>({requests:[{kind:'token',httpStatus:475,applicationCode:null}]});
  const deadlineAt=Date.now()+7000,recorder=createStepRecorder({gapMs:10,deadlineAt,log:()=>{}});
  const preflight=await chatThenWaiting(f.session,{deadlineAt,recorder});
  const report=await runStartupTrial(f.session,{deadlineAt,recorder,preflight});
  assert.equal(report.outcome,'checks-incomplete');assert.equal(report.connection.access475Observed,true);
  assert.equal(f.claims.length,0);assert.equal(report.actualOpenRequests,0);
});
