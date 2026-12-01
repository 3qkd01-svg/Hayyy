import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
const base=new URL(process.env.TOIGIAN3ID_TEST_ROOT??'../src/toigian3id/',import.meta.url);
const {run}=await import(new URL('cli.mjs',base));
const {launchBrowser,startupDiagnostic}=await import(new URL('browser-start.mjs',base));
const {loadSavedLogin}=await import(new URL('legacy/session-store.mjs',base));
const target='https://auth.example.test/mobile/#/';

test('CLI needs no bot/config file and restores its saved URL and cookies on the next run',{timeout:15000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'toigian-cli-'));t.mock.method(console,'log',()=>{});t.mock.method(console,'error',()=>{});
  const prompts=[],restores=[],requests=[];let rounds=0;
  for(let attempt=0;attempt<2;attempt++){
    let stop;const stopping=new Promise(r=>{stop=r;}),answers=[attempt?'':target,'1'];
    const result=await run({base:root,io:{question:async prompt=>{prompts.push(prompt);return answers.length?answers.shift():stopping;},close:()=>stop('')},
      launch:async()=>{
        const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
        const newContext=browser.newContext.bind(browser);
        browser.newContext=async settings=>{
          restores.push(!!settings.storageState);const context=await newContext(settings);
          if(!settings.storageState)await context.addCookies([{name:'session',value:'PRIVATE_COOKIE',domain:'auth.example.test',path:'/',httpOnly:true,secure:true,sameSite:'Lax'}]);
          context.on('request',req=>requests.push(new URL(req.url()).hostname));
          await context.route('https://auth.example.test/**',route=>route.fulfill({contentType:'text/html',body:`<div id="app"></div><script>localStorage.setItem('auth','PRIVATE_TOKEN');document.querySelector('#app').__vue__={$store:{getters:{'user/loginStatus':true}},$children:[]};</script>`}));
          return context;
        };return browser;
      },roundRunner:async session=>{
        rounds++;assert.equal((await session.context.cookies()).find(c=>c.name==='session').value,'PRIVATE_COOKIE');
        stop('');await new Promise(r=>setTimeout(r,0));return {build:'toigian3id',outcome:'not-attempted',finishedAt:new Date().toISOString()};
      },holdMs:0});
    assert.equal(result.ok,true);
  }
  assert.equal(rounds,2);assert.deepEqual(restores,[false,true]);
  assert.ok(!prompts.some(p=>/telegram|bot|token|agent/i.test(p)));assert.ok(!requests.includes('api.telegram.org'));
  const saved=await loadSavedLogin(root);assert.equal(saved.url,target);assert.equal(saved.status,'available');
  await assert.rejects(readFile(join(root,'private','toigian3id.lock')),e=>e.code==='ENOENT');
});
test('a missing browser gives a safe startup report and releases the local lock',async t=>{
  const root=await mkdtemp(join(tmpdir(),'toigian-cli-fail-')),answers=[target,'1',''];
  t.mock.method(console,'log',()=>{});t.mock.method(console,'error',()=>{});
  const result=await run({base:root,io:{question:async()=>answers.shift(),close(){}},launch:async()=>{throw Error("Chromium distribution 'msedge' is not found at PRIVATE_PATH");}});
  assert.equal(result.ok,false);assert.equal(result.error.errorCode,'BROWSER_NOT_FOUND');assert.equal(result.error.build,'toigian3id');
  const text=await readFile(join(root,'reports','startup-error.json'),'utf8');assert.ok(!text.includes('PRIVATE_'));
  await assert.rejects(readFile(join(root,'private','toigian3id.lock')),e=>e.code==='ENOENT');
});
test('browser discovery falls back from missing Edge to Chrome without losing launch settings',async()=>{
  const calls=[];const result=await launchBrowser({selection:'msedge',env:{},isExecutable:async()=>false,log:()=>{},launch:async options=>{
    calls.push(options);if(options.channel==='msedge')throw Error("Chromium distribution 'msedge' is not found");return {};}});
  assert.equal(result.selection,'chrome');assert.equal(calls.length,2);assert.equal(calls[1].headless,false);
  assert.ok(calls[1].args.includes('--disable-background-timer-throttling'));
});
test('unknown startup exceptions never put raw keys, cookies or URLs in diagnostics',()=>{
  const error=Object.assign(Error('PRIVATE_COOKIE_TOKEN_URL'),{cause:Error('PRIVATE_PASSWORD'),code:'EACCES'});
  const record=startupDiagnostic(error,{stage:'browser-page',selection:'chrome'});
  assert.equal(record.errorCode,'LOCAL_EACCES');assert.ok(!JSON.stringify(record).includes('PRIVATE_'));
});
