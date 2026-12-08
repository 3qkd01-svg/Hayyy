import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run} from '../src/dmsol-autotrial/cli.mjs';
import {installPreparationFixture as installVantFixture} from './dmsol-autotrial-fixture.mjs';

const slot=Date.parse('2030-01-01T19:00:00+07:00');
function clock(t,initial){const real=Date.now;let offset=initial-real();Date.now=()=>real()+offset;
  t.after(()=>{Date.now=real;});return at=>{offset=at-real();};}

test('two scheduled slots each open a fresh Chrome at53, restore login and close without stopping the scheduler',{timeout:20000},async t=>{
  const base=await mkdtemp(join(tmpdir(),'dmsol-clock53-cli-'));t.after(()=>rm(base,{recursive:true,force:true}));
  await writeFile(join(base,'dang-nhap.txt'),'LocalTestUser7\nFixturePwd123\n');
  const setTime=clock(t,slot-600000),logs=[],browsers=[],slots=[],views=[];
  t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));t.mock.method(console,'error',(...args)=>logs.push(args.join(' ')));
  let stop,preparations=0,launchTime;
  const result=await run({startupTrial:false,base,firstStartAt:slot,openImmediately:false,loginTimeoutMs:4000,captchaTimeoutMs:3000,
    io:{question(prompt){return prompt.startsWith('Link HTTPS')?Promise.resolve(''):new Promise(resolve=>{stop=resolve;});},close(){}},
    assetPreparer:async()=>{preparations++;assert.equal(browsers.length,0);},
    waitForOpen:async({startAt,cancelled})=>{
      assert.equal(cancelled(),false);assert.ok(browsers.every(browser=>!browser.isConnected()));
      if(slots.length===2){stop('');return {state:'stopped'};}
      launchTime=startAt-420000;setTime(launchTime);return {mode:'scheduled-53',state:'opening-on-schedule',slotAt:startAt,scheduledAt:launchTime,requestedAt:launchTime};
    },
    classifierFactory:async()=>({source:{model:'fixture'},classify(){throw Error('No challenge is used');},async dispose(){}}),
    launch:async options=>{
      assert.equal(options.channel,'chrome');assert.ok(Date.now()>=launchTime&&Date.now()<launchTime+1000);
      const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});browsers.push(browser);
      const create=browser.newContext.bind(browser);
      browser.newContext=async settings=>{
        views.push(settings.viewport);const context=await create(settings);await installVantFixture(context);
        if(browsers.length===2)assert.ok(settings.storageState?.origins?.length>=1||Array.isArray(settings.storageState?.cookies));
        return context;
      };return browser;
    },
    roundRunner:async(session,{startAt})=>{
      slots.push(startAt);assert.equal(new URL(session.page.url()).hash,'#/lottery/48');
      assert.equal(await session.page.evaluate(()=>window.fixtureSubmits),browsers.length===1?1:0);
      setTime(startAt+60000);return {outcome:'not-attempted',finishedAt:new Date(Date.now()).toISOString()};
    }
  });
  assert.equal(result.ok,true,logs.join('\n'));assert.deepEqual(slots,[slot,slot+7200000]);
  assert.equal(preparations,1);assert.equal(browsers.length,2);assert.ok(browsers.every(browser=>!browser.isConnected()));
  assert.deepEqual(views,[{width:500,height:1200},{width:500,height:1200}]);
  for(const file of await readdir(join(base,'reports'))){
    const text=await readFile(join(base,'reports',file),'utf8');assert.equal(text.includes('FixturePwd123'),false);
    if(file.startsWith('dmsol-')){const report=JSON.parse(text);assert.equal(report.postRound.state,'browser-closed');assert.equal(report.browserSchedule.state,'opening-on-schedule');}
  }
});

test('Stop while awaiting53 never launches Chrome',{timeout:5000},async t=>{
  const base=await mkdtemp(join(tmpdir(),'dmsol-clock53-stop-'));t.after(()=>rm(base,{recursive:true,force:true}));
  clock(t,slot-600000);let stop,launches=0;
  t.mock.method(console,'log',()=>{});t.mock.method(console,'error',()=>{});
  const result=await run({startupTrial:false,base,firstStartAt:slot,openImmediately:false,
    io:{question(prompt){return prompt.startsWith('Link HTTPS')?Promise.resolve(''):new Promise(resolve=>{stop=resolve;});},close(){}},
    assetPreparer:async()=>{},waitForOpen:async()=>{stop('');return {state:'stopped'};},launch:async()=>{launches++;throw Error('No browser should open');}});
  assert.equal(result.ok,true);assert.equal(launches,0);
});

test('manual launcher opens now and then closes the browser after the slot',{timeout:15000},async t=>{
  const base=await mkdtemp(join(tmpdir(),'dmsol-clock53-now-'));t.after(()=>rm(base,{recursive:true,force:true}));
  await writeFile(join(base,'dang-nhap.txt'),'LocalTestUser7\nFixturePwd123\n');
  const setTime=clock(t,slot-600000);let stop,waits=0,opened=0;
  const logs=[];t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));t.mock.method(console,'error',(...args)=>logs.push(args.join(' ')));
  const result=await run({startupTrial:false,base,firstStartAt:slot,openImmediately:true,assetPreparer:async()=>{},
    io:{question(prompt){return prompt.startsWith('Link HTTPS')?Promise.resolve(''):new Promise(resolve=>{stop=resolve;});},close(){}},
    waitForOpen:async()=>{waits++;stop('');return {state:'stopped'};},
    classifierFactory:async()=>({source:{model:'fixture'},classify(){throw Error();},async dispose(){}}),
    launch:async()=>{opened++;assert.ok(Date.now()<slot-420000);const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
      const create=browser.newContext.bind(browser);browser.newContext=async options=>{const context=await create(options);await installVantFixture(context);return context;};return browser;},
    roundRunner:async()=>{setTime(slot+60000);return {outcome:'not-attempted'};}
  });
  assert.equal(result.ok,true,logs.join('\n'));assert.equal(opened,1);assert.equal(waits,1);
});

test('a startup that misses59:50 closes its browser and keeps the next scheduled slot alive',{timeout:15000},async t=>{
  const base=await mkdtemp(join(tmpdir(),'dmsol-clock53-deadline-'));t.after(()=>rm(base,{recursive:true,force:true}));
  const setTime=clock(t,slot-600000),waited=[],logs=[];let stop,browser,rounds=0;
  t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));t.mock.method(console,'error',(...args)=>logs.push(args.join(' ')));
  const result=await run({startupTrial:false,base,firstStartAt:slot,openImmediately:false,assetPreparer:async()=>{},
    io:{question(prompt){return prompt.startsWith('Link HTTPS')?Promise.resolve(''):new Promise(resolve=>{stop=resolve;});},close(){}},
    waitForOpen:async({startAt})=>{
      waited.push(startAt);
      if(waited.length===2){assert.equal(browser.isConnected(),false);stop('');return {state:'stopped'};}
      setTime(startAt-420000);return {mode:'scheduled-53',state:'opening-on-schedule',slotAt:startAt};
    },
    classifierFactory:async()=>{setTime(slot-10000);return {source:{model:'fixture'},async dispose(){}};},
    launch:async()=>{browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});return browser;},
    roundRunner:async()=>{rounds++;throw Error('Unready startup must not enter a claim round');}
  });
  assert.equal(result.ok,true,logs.join('\n'));assert.equal(rounds,0);assert.deepEqual(waited,[slot,slot+7200000]);
  const report=JSON.parse(await readFile(join(base,'reports/startup-error.json'),'utf8'));
  assert.equal(report.errorCode,'STARTUP_DEADLINE');assert.equal(report.slotAt,slot);
});
