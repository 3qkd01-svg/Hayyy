import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,unlink,mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';

test('patched startup acknowledges only 475, waits for a manual completion, preserves login and resumes the schedule',{timeout:16000},async t=>{
  const logs=[];t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));t.mock.method(console,'error',(...args)=>logs.push(args.join(' ')));
  const runtime=new URL('../src/mo5trong1-ketnoi-captcha/.manual475-cli-'+randomUUID()+'.mjs',import.meta.url);
  await writeFile(runtime,await readFile(new URL('./fixtures/mo5-network475-manual-cli.mjs',import.meta.url)),{flag:'wx'});
  let resolveStop;const stopped=new Promise(r=>{resolveStop=r;}),base=await mkdtemp(join(tmpdir(),'manual475-login-'));
  const deadline=setTimeout(()=>resolveStop(''),12000);t.after(()=>clearTimeout(deadline));
  let first=true,manualAction,roundError,scheduled=false,recognizers=0,verificationDocuments=0,verificationPosts=0;
  const target='https://manual475.example/mobile/#/lottery/48';
  try{
    const {run}=await import(runtime.href);
    const result=await run({base,holdMs:0,io:{question:prompt=>prompt.startsWith('Link HTTPS')?Promise.resolve(target):stopped,close(){resolveStop('');}},
      classifierFactory(){recognizers++;throw Error('Must not load an automatic verifier');},
      launch:async options=>{
        assert.equal(options.channel,'chrome');
        const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
        const newContext=browser.newContext.bind(browser);browser.newContext=async settings=>{
          const context=await newContext(settings);
          context.on('page',page=>page.on('framenavigated',frame=>{
            if(frame!==page.mainFrame()||!page.url().includes('/__verify/'))return;
            manualAction=(async()=>{
              await delay(180);assert.equal(verificationDocuments,1);assert.equal(verificationPosts,0);
              // The local test driver performs this manual completion explicitly.
              await page.locator('#complete').click();
            })();manualAction.catch(()=>resolveStop(''));
          }));
          await context.route('**/*',route=>{
            const request=route.request(),url=new URL(request.url());
            if(url.pathname.startsWith('/__verify/')){
              verificationDocuments++;if(request.method()==='POST')verificationPosts++;
              return route.fulfill({contentType:'text/html',body:'<!doctype html><h1>Manual fixture only</h1><button id="complete" onclick="location.href=\'/mobile/#/\'">Complete manual fixture</button>'});
            }
            const app='<div id="app"></div><script>document.querySelector("#app").__vue__={$store:{getters:{"user/loginStatus":true}},$children:[]};localStorage.setItem("auth","PRIVATE_FIXTURE");</script>';
            const popup=first?'<div role="dialog"><p>Lỗi mạng, vui lòng thử lại [475]</p><button onclick="location.href=\'/__verify/check\'">Chắc chắn</button></div>':'';first=false;
            return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html>'+app+popup});
          });return context;
        };return browser;
      },roundRunner:async session=>{
        try{
        scheduled=true;await manualAction;await session.captcha.ensure({deadlineAt:Date.now()+2500});
        assert.equal(session.captcha.safe(),true);assert.equal(session.captcha.snapshot().mode,'manual-verification');
        assert.equal(session.page.url(),target);assert.equal(recognizers,0);assert.equal(verificationPosts,0);
        assert.ok(session.captcha.snapshot().events.some(e=>e.kind==='network-475-confirmed'));
        resolveStop('');await delay(0);return {outcome:'not-attempted',finishedAt:new Date().toISOString()};
        }catch(error){roundError=error;throw error;}
      }});
    if(manualAction)await manualAction;
    if(roundError)throw roundError;
    assert.equal(result.ok,true,logs.join('\n'));assert.equal(scheduled,true,logs.join('\n'));
    assert.equal(JSON.parse(await readFile(join(base,'link-login','link.json'),'utf8')).url,target);
    assert.equal(recognizers,0);assert.equal(verificationDocuments,1);
  }finally{resolveStop('');await unlink(runtime);}
});
