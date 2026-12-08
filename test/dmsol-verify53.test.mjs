import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run} from '../src/dmsol-verify53/cli.mjs';
import {applicationUrls,verificationEntryUrl} from '../src/dmsol-verify53/app-routes.mjs';
import {installVerify53Fixture,fixturePredictions} from './dmsol-verify53-fixture.mjs';

const slot=Date.parse('2030-01-01T19:00:00+07:00');
const target='https://entry.fixture.invalid//mobile/?platfrom=app&device=native#/lottery/48';
const account='LocalTestUser7\nFixturePwd123\n';
async function setup(t){
  const base=await mkdtemp(join(tmpdir(),'dmsol-verify53-'));t.after(()=>rm(base,{recursive:true,force:true}));
  await writeFile(join(base,'dang-nhap.txt'),account);
  const logs=[];t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));t.mock.method(console,'error',(...args)=>logs.push(args.join(' ')));
  const realNow=Date.now;let offset=slot-600000-realNow();t.mock.method(Date,'now',()=>realNow()+offset);
  let stop;
  return {base,logs,stop:()=>stop(''),setTime:at=>{offset=at-realNow();},
    io:{question(prompt){return prompt.startsWith('Link HTTPS')?Promise.resolve(target):new Promise(resolve=>{stop=resolve;});},close(){}}};
}
const provider=()=>({source:{model:'fixture'},classify:async()=>fixturePredictions,async dispose(){}});

test('verification entry keeps saved origin/query, replaces the path and does not mutate the app URL',()=>{
  const entry=new URL(verificationEntryUrl(target));
  assert.equal(entry.origin,new URL(target).origin);assert.equal(entry.pathname,'/__verify/check');
  assert.equal(entry.search,'?platfrom=app&device=native');assert.equal(entry.hash,'#/');
  assert.equal(applicationUrls(target).waiting,target);
  const savedVerification='https://entry.fixture.invalid/__verify/check?platfrom=app&device=native#/chatRoom';
  assert.equal(applicationUrls(savedVerification).waiting,'https://entry.fixture.invalid/mobile/?platfrom=app&device=native#/lottery/48');
});

test('each scheduled53 opens verification first, restores auth, visits chat and returns to lottery before the round',{timeout:20000},async t=>{
  const app=await setup(t),cycles=[],browsers=[],rounds=[],waits=[];
  const result=await run({...app,startupTrial:false,firstStartAt:slot,assetPreparer:async()=>{},
    classifierFactory:async()=>provider(),loginTimeoutMs:5000,captchaTimeoutMs:4000,
    waitForOpen:async({startAt})=>{
      waits.push(startAt);
      if(rounds.length===2){app.stop();return {state:'stopped'};}
      app.setTime(startAt-420000);return {mode:'scheduled-53',state:'opening-on-schedule',slotAt:startAt,requestedAt:Date.now()};
    },
    launch:async()=>{
      const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});browsers.push(browser);t.after(()=>browser.close());
      const create=browser.newContext.bind(browser);
      browser.newContext=async options=>{
        const context=await create(options),state=await installVerify53Fixture(context);state.documents=[];cycles.push(state);
        context.on('request',request=>{if(request.isNavigationRequest()&&request.frame()===context.pages()[0]?.mainFrame())state.documents.push(new URL(request.url()).pathname);});
        return context;
      };return browser;
    },
    roundRunner:async(session,{startAt})=>{
      rounds.push(startAt);const state=cycles.at(-1);
      assert.equal(state.documents[0],'/__verify/check');assert.equal(state.checks,1);assert.equal(state.submissions.length,0);
      assert.equal(new URL(session.page.url()).hash,'#/lottery/48');
      assert.equal(session.page.url().includes('/__verify/'),false);
      assert.equal(await session.page.evaluate(()=>window.fixtureSubmits),rounds.length===1?1:0);
      assert.equal(await session.page.evaluate(()=>window.fixtureNativeCalls),0);
      assert.ok(session.startup.applicationReachedAt>=session.startup.navigationStartedAt);
      app.setTime(startAt+60000);return {outcome:'not-attempted'};
    }});
  assert.equal(result.ok,true,app.logs.join('\n'));assert.deepEqual(rounds,[slot,slot+7200000]);
  assert.deepEqual(waits,[slot,slot+7200000,Date.parse('2030-01-02T11:00:00+07:00')]);assert.ok(browsers.every(browser=>!browser.isConnected()));
  const link=JSON.parse(await readFile(join(app.base,'link-login/link.json'),'utf8'));assert.equal(link.url,target);
  for(const name of await readdir(join(app.base,'reports'))){
    const text=await readFile(join(app.base,'reports',name),'utf8');assert.equal(text.includes('FixturePwd123'),false);
    const report=JSON.parse(text);assert.equal(report.preflight.roomMounted,true);assert.equal(report.postRound.state,'browser-closed');
  }
});

test('the unchanged image gate returns from a non-mobile redirect, then auto-login precedes chat/lottery',{timeout:20000},async t=>{
  const app=await setup(t);let state,rounds=0,classifications=0,reportPage;
  const result=await run({...app,startupTrial:false,firstStartAt:slot,openImmediately:true,assetPreparer:async()=>{},
    classifierFactory:async()=>({...provider(),classify:async()=>{classifications++;return fixturePredictions;}}),loginTimeoutMs:5000,captchaTimeoutMs:8000,
    waitForOpen:async()=>{app.stop();return {state:'stopped'};},
    launch:async()=>{
      const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});t.after(()=>browser.close());
      const create=browser.newContext.bind(browser);browser.newContext=async options=>{
        const context=await create(options);state=await installVerify53Fixture(context,{challenge:true,returnWithoutMobile:true});return context;
      };return browser;
    },
    roundRunner:async session=>{
      rounds++;reportPage=await session.page.evaluate(()=>({path:location.pathname,hash:location.hash,submits:window.fixtureSubmits,native:window.fixtureNativeCalls,
        loggedIn:window.fixtureRoot.$store.getters['user/loginStatus']}));
      assert.equal(session.captcha.safe(),true);assert.equal(session.captcha.snapshot().episodes[0].phase,'application-ready');
      app.setTime(slot+60000);return {outcome:'not-attempted'};
    }});
  assert.equal(result.ok,true,app.logs.join('\n'));assert.equal(rounds,1);assert.equal(classifications,1);
  assert.deepEqual(state.submissions,['cell-0,cell-3']);
  assert.deepEqual(reportPage,{path:'/mobile/',hash:'#/lottery/48',submits:1,native:0,loggedIn:true});
  const link=JSON.parse(await readFile(join(app.base,'link-login/link.json'),'utf8'));assert.equal(link.url,target);
});

test('Stop while image verification is pending never starts login or a claim round',{timeout:10000},async t=>{
  const app=await setup(t);let rounds=0,state;
  const result=await run({...app,startupTrial:false,firstStartAt:slot,openImmediately:true,assetPreparer:async()=>{},
    classifierFactory:async()=>({...provider(),classify:async()=>{app.stop();return fixturePredictions;}}),
    launch:async()=>{
      const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});t.after(()=>browser.close());
      const create=browser.newContext.bind(browser);browser.newContext=async options=>{const context=await create(options);state=await installVerify53Fixture(context,{challenge:true});return context;};return browser;
    },
    roundRunner:async()=>{rounds++;throw Error('Verification is not complete');}});
  assert.equal(result.ok,true,app.logs.join('\n'));assert.equal(rounds,0);assert.equal(state.submissions.length,0);
  assert.equal(state.appRequests.filter(request=>new URL(request.url).pathname.includes('mobile')).length,0);
});

test('default startup trial still checks verification/chat/API without sending a real open, then waits for53',{timeout:20000},async t=>{
  const app=await setup(t),browsers=[],states=[];let rounds=0;
  const result=await run({...app,startupTrial:true,trialGapMs:20,trialTimeoutMs:15000,firstStartAt:slot,
    assetPreparer:async()=>{},classifierFactory:async()=>provider(),loginTimeoutMs:5000,captchaTimeoutMs:4000,
    waitForOpen:async({startAt})=>{
      assert.ok(browsers.every(browser=>!browser.isConnected()));
      if(rounds){app.stop();return {state:'stopped'};}
      assert.equal(startAt,slot);app.setTime(slot-420000);
      return {mode:'scheduled-53',state:'opening-on-schedule',slotAt:startAt};
    },
    launch:async()=>{
      const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});browsers.push(browser);t.after(()=>browser.close());
      const create=browser.newContext.bind(browser);browser.newContext=async options=>{
        const context=await create(options);states.push(await installVerify53Fixture(context));return context;
      };return browser;
    },
    roundRunner:async session=>{
      rounds++;assert.equal(browsers.length,2);assert.equal(await session.page.evaluate(()=>window.fixtureNativeCalls),0);
      app.setTime(slot+60000);return {outcome:'not-attempted'};
    }});
  assert.equal(result.ok,true,app.logs.join('\n'));assert.equal(rounds,1);
  assert.deepEqual(states.map(state=>state.checks),[1,1]);
  const names=await readdir(join(app.base,'reports'));
  const trial=JSON.parse(await readFile(join(app.base,'reports',names.find(name=>/^dmsol-trial-\d/.test(name))),'utf8'));
  assert.equal(trial.outcome,'checks-completed');assert.equal(trial.actualOpenRequests,0);
  assert.equal(trial.steps[0].step,'verification-link-opened');assert.equal(trial.postRound.state,'browser-closed');
});
