import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {run,DEFAULT_LINK} from '../src/mo5verify-test/cli.mjs';

test('the CLI selects Chrome, preserves TLS checks and reaches chat without making claim requests',{timeout:12000},async()=>{
  const base=await mkdtemp(join(tmpdir(),'mo5verify-cli-'));
  let stopAnswer,page,disposed=false,closed=false,questions=0;
  const io={question:async()=>{questions++;if(questions===1)return '';return new Promise(resolve=>{stopAnswer=resolve;});},close(){closed=true;}};
  const requests=[];
  const task=run({base,io,visionFactory:async()=>({source:{model:'test',revision:'fixture'},classify(){throw Error('Unexpected classification');},async dispose(){disposed=true;}}),
    launch:async options=>{
      assert.equal(options.channel,'chrome');assert.equal(options.headless,false);
      const {channel,...rest}=options;
      const browser=await chromium.launch({...rest,executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
      const createContext=browser.newContext.bind(browser);
      browser.newContext=async options=>{
        assert.equal(options.ignoreHTTPSErrors,false);assert.deepEqual(options.viewport,{width:400,height:900});
        const context=await createContext(options);
        await context.route('**/*',async route=>{
          requests.push({method:route.request().method(),url:route.request().url()});
          await route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><div id="app"></div><script>document.querySelector("#app").__vue__={$store:{getters:{"user/loginStatus":true}},$children:[{getChatGrabred(){},redPackDetail:null}]};</script>'});
        });
        context.on('page',value=>{page=value;});return context;
      };
      return browser;
    }});
  try{
    const deadline=Date.now()+7000;
    while(!page||!await page.evaluate(()=>location.hash==='#/chatRoom').catch(()=>false)){
      if(Date.now()>deadline)throw Error('Chat navigation deadline');await delay(20);
    }
    stopAnswer('');const result=await task;
    assert.equal(result.ok,true);assert.equal(result.report.targetOrigin,new URL(DEFAULT_LINK).origin);
    assert.deepEqual(result.report.readiness,{app:true,login:true,chat:true});
    assert.equal(result.report.verification.observed,0);assert.equal(result.report.verification.requests,0);
    assert.equal(result.report.outcome,'verification-not-observed');
    assert.equal(requests[0].url,DEFAULT_LINK.split('#')[0]);assert.ok(requests.every(r=>r.method==='GET'));
    assert.equal(disposed,true);assert.equal(closed,true);
    assert.deepEqual(JSON.parse(await readFile(join(base,'private','link.json'),'utf8')),{url:DEFAULT_LINK});
    assert.equal(JSON.parse(await readFile(result.reportFile,'utf8')).error,null);
  }finally{stopAnswer?.('');await task;}
});

test('an invalid link stops before loading the model or opening a browser',async()=>{
  const base=await mkdtemp(join(tmpdir(),'mo5verify-link-'));
  const result=await run({base,io:{async question(){return 'http://user:secret@example.com';},close(){}},
    visionFactory(){throw Error('Model should not start');},launch(){throw Error('Browser should not start');}});
  assert.equal(result.ok,false);assert.equal(result.report.error.code,'INVALID_LINK');
  assert.ok(!JSON.stringify(result.report).includes('secret'));
});

test('a missing Chrome produces a useful safe error and releases the model',async()=>{
  const base=await mkdtemp(join(tmpdir(),'mo5verify-missing-chrome-'));
  let questions=0,disposed=false;
  const result=await run({base,io:{async question(){if(questions++===0)return '';return new Promise(()=>{});},close(){}},
    visionFactory:async()=>({source:{},async dispose(){disposed=true;}}),
    launch:async()=>{throw Error('Executable not found: private local path');}});
  assert.equal(result.ok,false);assert.equal(result.report.error.code,'BROWSER_NOT_FOUND');assert.equal(disposed,true);
  assert.ok(!JSON.stringify(result.report).includes('private local path'));
});
