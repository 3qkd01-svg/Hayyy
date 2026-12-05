import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {chromium} from 'playwright-core';
import {run,DEFAULT_LINK} from '../src/mo5trong1-ios/cli.mjs';
import {openMobileIdentity} from '../src/mo5trong1-ios/mobile-profile.mjs';

test('the iPhone CLI uses Chrome, keeps saved login and its unique assigned profile over restarts',{timeout:15000},async t=>{
  t.mock.method(console,'log',()=>{});t.mock.method(console,'error',()=>{});
  const base=await mkdtemp(join(tmpdir(),'mo5-ios-cli-')),fingerprints=[];
  await openMobileIdentity(base,{machineNumber:1});
  for(let attempt=0;attempt<2;attempt++){
    let resolveStop;const stop=new Promise(r=>{resolveStop=r;}),prompts=[];
    const result=await run({base,holdMs:0,io:{question:async prompt=>{
      prompts.push(prompt);if(prompt.startsWith('Link HTTPS'))return '';if(prompt.startsWith('Nhan Enter'))return stop;throw Error('Unexpected prompt');
    },close:()=>resolveStop('')},launch:async options=>{
      assert.equal(options.channel,'chrome');const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
      const original=browser.newContext.bind(browser);browser.newContext=async settings=>{
        assert.equal(settings.isMobile,true);assert.equal(settings.hasTouch,true);assert.match(settings.userAgent,/iPhone/);
        assert.equal(!!settings.storageState,attempt>0);const context=await original(settings);
        await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="app"></div><script>localStorage.setItem("auth","PRIVATE_TOKEN");document.querySelector("#app").__vue__={$store:{getters:{"user/loginStatus":true}},$children:[]};</script>'}));
        return context;
      };return browser;
    },roundRunner:async session=>{
      assert.equal(session.page.url(),DEFAULT_LINK);fingerprints.push(session.deviceProfile.fingerprint);
      const snapshot=await session.page.evaluate(()=>({ua:navigator.userAgent,platform:navigator.platform,touch:navigator.maxTouchPoints}));
      assert.equal(snapshot.platform,'iPhone',JSON.stringify(snapshot));assert.equal(snapshot.touch,5,JSON.stringify(snapshot));assert.match(snapshot.ua,/Safari/);assert.doesNotMatch(snapshot.ua,/Windows/);
      resolveStop('');await new Promise(r=>setTimeout(r,0));return {outcome:'not-attempted',finishedAt:new Date().toISOString()};
    }});
    assert.equal(result.ok,true,JSON.stringify(result));assert.equal(prompts.length,2);
    await assert.rejects(readFile(join(base,'private','mo5trong1.lock')),e=>e.code==='ENOENT');
  }
  assert.equal(new Set(fingerprints).size,1);
});
