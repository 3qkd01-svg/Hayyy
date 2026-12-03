import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run,DEFAULT_LINK} from '../src/mo5trong1-ketnoi/cli.mjs';
import {launchBrowser} from '../src/mo5trong1-ketnoi/browser-start.mjs';

test('Enter uses the provided default, typed links persist, and Chrome opens a 400x900 page without another setup prompt',{timeout:20000},async t=>{
  t.mock.method(console,'log',()=>{});t.mock.method(console,'error',()=>{});
  const base=await mkdtemp(join(tmpdir(),'mo5-defaults-')),custom='https://auth.example.test/mobile/#/chatRoom';
  const cases=[{answer:'',target:DEFAULT_LINK,shown:DEFAULT_LINK,restore:false},{answer:custom,target:custom,shown:DEFAULT_LINK,restore:false},{answer:'',target:custom,shown:custom,restore:true}];
  for(const scenario of cases){
    let resolveStop;const stop=new Promise(resolve=>{resolveStop=resolve;}),prompts=[],calls=[];
    const result=await run({base,holdMs:0,io:{question:async prompt=>{
      prompts.push(prompt);if(prompt.startsWith('Link HTTPS'))return scenario.answer;
      if(prompt.startsWith('Nhan Enter'))return stop;throw Error('Unexpected setup question');
    },close:()=>resolveStop('')},launch:async options=>{
      calls.push(options);assert.equal(options.channel,'chrome');
      const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
      const original=browser.newContext.bind(browser);
      browser.newContext=async settings=>{
        assert.deepEqual(settings.viewport,{width:400,height:900});assert.equal(!!settings.storageState,scenario.restore);
        assert.equal(settings.isMobile,undefined);assert.equal(settings.userAgent,undefined);
        const context=await original(settings);
        await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="app"></div><script>localStorage.setItem("auth","PRIVATE_TOKEN");document.querySelector("#app").__vue__={$store:{getters:{"user/loginStatus":true}},$children:[]};</script>'}));
        return context;
      };return browser;
    },roundRunner:async session=>{
      assert.equal(session.page.url(),scenario.target);
      assert.deepEqual(await session.page.evaluate(()=>({width:innerWidth,height:innerHeight})),{width:400,height:900});
      await session.page.reload();
      assert.deepEqual(await session.page.evaluate(()=>({width:innerWidth,height:innerHeight})),{width:400,height:900});
      assert.ok(!/Android/i.test(await session.page.evaluate(()=>navigator.userAgent)));
      resolveStop('');await new Promise(resolve=>setTimeout(resolve,0));
      return {build:'mo5trong1',outcome:'not-attempted',finishedAt:new Date().toISOString()};
    }});
    assert.equal(result.ok,true);assert.equal(calls.length,1);assert.equal(prompts.length,2);
    assert.ok(prompts[0].includes(scenario.shown));assert.ok(!prompts.some(p=>/chon.*trinh duyet|tep EXE/i.test(p)));
    await assert.rejects(readFile(join(base,'private','mo5trong1.lock')),e=>e.code==='ENOENT');
  }
});
test('missing Chrome stops clearly without asking a browser question or trying Edge',async t=>{
  t.mock.method(console,'log',()=>{});t.mock.method(console,'error',()=>{});
  let prompts=0;const calls=[];
  const result=await run({base:await mkdtemp(join(tmpdir(),'mo5-no-chrome-')),
    io:{question:async prompt=>{prompts++;assert.ok(prompt.startsWith('Link HTTPS'));return '';},close(){}},
    launch:async options=>{calls.push(options);throw Error("Chromium distribution 'chrome' is not found at PRIVATE_PATH");}});
  assert.equal(result.ok,false);assert.equal(result.error.errorCode,'BROWSER_NOT_FOUND');assert.equal(result.error.browser,'chrome');
  assert.equal(prompts,1);assert.ok(calls.length>=1);assert.ok(calls.every(c=>c.channel==='chrome'||c.executablePath&&!/msedge/i.test(c.executablePath)));
  assert.ok(!JSON.stringify(result).includes('PRIVATE_'));
});
test('portable Chrome is discovered automatically when the Chrome channel is missing',async()=>{
  const calls=[];
  const result=await launchBrowser({selection:'chrome',allowFallback:false,base:'/fixture',env:{},log:()=>{},
    isExecutable:async path=>path==='/fixture/chrome-win64/chrome.exe',launch:async options=>{
      calls.push(options);if(options.channel)throw Error("Chromium distribution 'chrome' is not found");return {};
    }});
  assert.equal(result.selection,'chrome');assert.equal(calls[1].executablePath,'/fixture/chrome-win64/chrome.exe');
  assert.equal(calls[1].headless,false);assert.ok(calls.every(c=>c.channel!=='msedge'));
});
test('an invalid replacement link fails before opening a browser',async t=>{
  t.mock.method(console,'error',()=>{});let opened=false;
  const result=await run({base:await mkdtemp(join(tmpdir(),'mo5-bad-link-')),io:{question:async()=> 'http://auth.example.test',close(){}},
    launch:async()=>{opened=true;throw Error('Unexpected browser');}});
  assert.equal(result.ok,false);assert.equal(result.error.errorCode,'PUBLIC_HTTPS_URL_REQUIRED');assert.equal(opened,false);
});
