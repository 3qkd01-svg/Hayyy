import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {chromium} from 'playwright-core';
import {run} from '../src/dmsol-lockfix/cli.mjs';
import {runBrowserOnly} from '../src/dmsol-lockfix/browser-only.mjs';
import {installVerify53Fixture} from './dmsol-verify53-fixture.mjs';

test('an idle scheduled process allows the standalone browser in the same folder and reads its saved session later',{timeout:20000},async t=>{
  const base=await mkdtemp(join(tmpdir(),'dmsol-idle-browser-'));t.after(()=>rm(base,{recursive:true,force:true}));
  await writeFile(join(base,'dang-nhap.txt'),'LocalTestUser7\nFixturePwd123\n');
  const slot=Date.parse('2030-01-01T19:00:00+07:00'),real=Date.now;let offset=slot-600000-real();t.mock.method(Date,'now',()=>real()+offset);
  const logs=[];t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));t.mock.method(console,'error',(...args)=>logs.push(args.join(' ')));
  let stopSchedule,stopManual,manualReady=false,rounds=0,launches=0,callbackError;
  const launch=async()=>{
    launches++;const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});t.after(()=>browser.close());
    const create=browser.newContext.bind(browser);browser.newContext=async settings=>{
      const context=await create(settings);await installVerify53Fixture(context);return context;
    };return browser;
  };
  const result=await run({base,startupTrial:false,firstStartAt:slot,assetPreparer:async()=>{},launch,
    classifierFactory:async()=>({source:{model:'fixture'},async dispose(){}}),loginTimeoutMs:4000,captchaTimeoutMs:3000,
    io:{question(prompt){return prompt.startsWith('Link HTTPS')?Promise.resolve(''):new Promise(resolve=>{stopSchedule=resolve;});},close(){}},
    waitForOpen:async()=>{
      if(rounds){stopSchedule('');return {state:'stopped'};}
      const scheduler=JSON.parse(await readFile(join(base,'private/dmsol-scheduler.lock'),'utf8'));assert.equal(scheduler.mode,'scheduler');
      const manual=await runBrowserOnly({base,launch,pollMs:20,loginTimeoutMs:4000,
        io:{question(prompt){return prompt.startsWith('Link HTTPS')?Promise.resolve(''):new Promise(resolve=>{stopManual=resolve;});},close(){}},
        classifierFactory:async()=>{throw Error('No challenge in this fixture');},
        onReady:async({page})=>{
          try{manualReady=true;assert.equal(await page.evaluate(()=>window.fixtureSubmits),1);}catch(error){callbackError=error;}finally{stopManual('');}
        }});
      assert.equal(manual.ok,true,logs.join('\n'));offset=slot-420000-real();
      return {state:'opening-on-schedule',mode:'scheduled-53',slotAt:slot};
    },
    roundRunner:async session=>{
      rounds++;assert.equal(manualReady,true);assert.equal(await session.page.evaluate(()=>window.fixtureSubmits),0);
      offset=slot+60000-real();return {outcome:'not-attempted'};
    }});
  if(callbackError)throw callbackError;
  assert.equal(result.ok,true,logs.join('\n'));assert.equal(rounds,1);assert.equal(launches,2);
});
