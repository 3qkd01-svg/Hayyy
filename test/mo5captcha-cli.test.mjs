import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run,DEFAULT_LINK} from '../src/mo5trong1-ketnoi-captcha/cli.mjs';
import {animals} from '../src/mo5trong1-ketnoi-captcha/captcha/selection.mjs';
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
  assert.equal(result.ok,true);assert.equal(modelPrepared,0);assert.equal(disposed,0);assert.equal(prompts.length,2);
  assert.equal(JSON.parse(await readFile(join(base,'link-login','link.json'),'utf8')).url,DEFAULT_LINK);
  await assert.rejects(readFile(join(base,'private','mo5trong1.lock')),e=>e.code==='ENOENT');
});
test('successful verification visits mobile chat then home, logs in, and only then enters lottery48',{timeout:15000},async t=>{
  const trace=[];t.mock.method(console,'log',(...args)=>trace.push(args.join(' ')));t.mock.method(console,'error',(...args)=>trace.push(args.join(' ')));
  const base=await mkdtemp(join(tmpdir(),'mo5captcha-login-flow-'));let resolveStop,firstMobile=true,submissions=0;
  const targetLink='https://mo5-flow.example//mobile/?platfrom=app&device=native#/lottery/48';
  const stopped=new Promise(r=>{resolveStop=r;});
  let scheduled=false;const guard=setTimeout(()=>resolveStop(''),8000);t.after(()=>clearTimeout(guard));
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNqkAAAAASUVORK5CYII=';
  const challenge='<h3>Chọn tất cả con vật Heo trong ảnh</h3><div class="imgs-container">'+Array.from({length:6},(_,i)=>'<div class="img-wrapper" style="display:inline-block;width:30px;height:30px"><img class="img" src="'+image+'" data-id="'+i+'"></div>').join('')+'</div><button id="submit-btn">Xác nhận</button><script>document.querySelectorAll(".img-wrapper").forEach(w=>w.onclick=()=>w.classList.toggle("selected"));document.querySelector("#submit-btn").onclick=()=>{const f=document.createElement("form");f.method="POST";f.action="/__verify/submit";document.body.append(f);f.submit();};</script>';
  const app='<div id="app"></div><script>const getters={"user/loginStatus":false};document.querySelector("#app").__vue__={$store:{getters},$children:[]};function note(v){const a=JSON.parse(localStorage.getItem("flow")||"[]");a.push(v);localStorage.setItem("flow",JSON.stringify(a));}function routed(){note(location.hash);if(location.hash==="#/")setTimeout(()=>{getters["user/loginStatus"]=true;localStorage.setItem("auth","PRIVATE_TOKEN");note("logged-in");},80);}addEventListener("hashchange",routed);routed();</script>';
  const result=await run({base,holdMs:0,captchaTimeoutMs:8000,
    io:{async question(prompt){return prompt.startsWith('Link HTTPS')?targetLink:stopped;},close(){resolveStop('');}},
    classifierFactory:async()=>({source:{model:'fixture'},classify:async()=>Array.from({length:6},(_,i)=>animals.map(([label])=>({label,score:label===(i===2?'pig':'cat')?0.96:0.04/12}))),dispose:async()=>{}}),
    launch:async()=>{
      const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
      const original=browser.newContext.bind(browser);browser.newContext=async options=>{
        const context=await original(options);
        context.on('page',page=>{page.on('framenavigated',frame=>{if(frame===page.mainFrame())trace.push('NAV '+page.url());});page.on('requestfailed',request=>trace.push('FAILED '+request.url()+' '+request.failure()?.errorText));});
        await context.route('**/*',async route=>{
          const url=new URL(route.request().url());
          trace.push('REQ '+route.request().method()+' '+url.pathname);
          if(url.pathname==='/__verify/submit') {submissions++;return route.fulfill({contentType:'text/html',body:'<script>location.replace("/")</script>'});}
          if(url.pathname==='/__verify/check')return route.fulfill({contentType:'text/html; charset=utf-8',body:challenge});
          if(url.pathname.replace(/\/{2,}/g,'/')==='/mobile/'&&firstMobile){firstMobile=false;return route.fulfill({contentType:'text/html',body:'<script>location.replace("/__verify/check")</script>'});}
          return route.fulfill({contentType:'text/html',body:url.pathname==='/'?'<div id="app"></div><script>document.querySelector("#app").__vue__={};</script>':app});
        });return context;
      };return browser;
    },roundRunner:async session=>{
      scheduled=true;
      assert.equal(session.page.url(),targetLink);assert.equal(submissions,1);
      const flow=await session.page.evaluate(()=>JSON.parse(localStorage.getItem('flow')));
      const chat=flow.indexOf('#/chatRoom?firstBackPath=%2Flottery%2F32'),home=flow.indexOf('#/'),login=flow.indexOf('logged-in'),waiting=flow.indexOf('#/lottery/48');
      assert.ok(chat>=0&&home>chat&&login>home&&waiting>login,JSON.stringify(flow));
      resolveStop('');await new Promise(r=>setTimeout(r,0));return {outcome:'not-attempted',finishedAt:new Date().toISOString()};
    }});
  assert.equal(result.ok,true);
  assert.equal(scheduled,true,trace.join('\n'));
});
test('bad links fail before the browser or model is opened',async t=>{
  t.mock.method(console,'error',()=>{});
  const result=await run({base:await mkdtemp(join(tmpdir(),'mo5captcha-invalid-')),io:{async question(){return 'http://invalid.test';},close(){}},
    launch(){throw Error('Unexpected browser');},classifierFactory(){throw Error('Unexpected model');}});
  assert.equal(result.ok,false);assert.equal(result.error.errorCode,'PUBLIC_HTTPS_URL_REQUIRED');
});
