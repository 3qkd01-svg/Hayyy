import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run,DEFAULT_LINK} from '../src/mo5trong1-ketnoi-captcha/cli.mjs';
test('the new default is exact, and startup keeps Chrome, saved login, waiting route and native schedule',{timeout:15000},async t=>{
  t.mock.method(console,'log',()=>{});t.mock.method(console,'error',()=>{});
  assert.equal(DEFAULT_LINK,'https://oy2kd3ez.wssjdy8.com//mobile/?platfrom=app&device=native#/lottery/48');
  const base=await mkdtemp(join(tmpdir(),'mo5captcha-cli-'));let resolveStop,modelPrepared=0,disposed=0;
  const stopped=new Promise(r=>{resolveStop=r;});const prompts=[];
  const result=await run({base,holdMs:0,io:{async question(prompt){prompts.push(prompt);return prompt.startsWith('Link HTTPS')?'':stopped;},close(){resolveStop('');}},
    classifierFactory:async()=>{modelPrepared++;return {source:{model:'fixture'},async dispose(){disposed++;}};},
    launch:async options=>{
      assert.equal(options.channel,'chrome');assert.equal(options.headless,false);
      const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
      const original=browser.newContext.bind(browser);browser.newContext=async options=>{
        assert.deepEqual(options.viewport,{width:400,height:900});assert.equal(options.ignoreHTTPSErrors,false);
        const context=await original(options);
        await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><div id="app"></div><script>localStorage.setItem("auth","PRIVATE_TOKEN");document.querySelector("#app").__vue__={$store:{getters:{"user/loginStatus":true}},$children:[]};</script>'}));return context;
      };return browser;
    },roundRunner:async session=>{
      assert.equal(session.page.url(),DEFAULT_LINK);assert.equal(session.captcha.safe(),true);
      await session.navigation.home();assert.equal(new URL(session.page.url()).hash,'#/lottery/48');
      resolveStop('');await new Promise(r=>setTimeout(r,0));return {outcome:'not-attempted',finishedAt:new Date().toISOString()};
    }});
  assert.equal(result.ok,true);assert.equal(modelPrepared,1);assert.equal(disposed,1);assert.equal(prompts.length,2);
  assert.equal(JSON.parse(await readFile(join(base,'link-login','link.json'),'utf8')).url,DEFAULT_LINK);
  await assert.rejects(readFile(join(base,'private','mo5trong1.lock')),e=>e.code==='ENOENT');
});
test('bad links fail before the browser or model is opened',async t=>{
  t.mock.method(console,'error',()=>{});
  const result=await run({base:await mkdtemp(join(tmpdir(),'mo5captcha-invalid-')),io:{async question(){return 'http://invalid.test';},close(){}},
    launch(){throw Error('Unexpected browser');},classifierFactory(){throw Error('Unexpected model');}});
  assert.equal(result.ok,false);assert.equal(result.error.errorCode,'PUBLIC_HTTPS_URL_REQUIRED');
});
