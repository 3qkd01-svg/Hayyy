import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {runBrowserOnly} from '../src/dmsol-lockfix/browser-only.mjs';
import {saveBrowserLink,saveBrowserState} from '../src/dmsol-lockfix/browser-storage.mjs';
import {loadSavedLogin,savedStateFor} from '../src/dmsol-lockfix/legacy/session-store.mjs';
import {acquireLock} from '../src/dmsol-lockfix/files.mjs';
import {installVantFixture} from './dmsol-vant-fixture.mjs';

const target='https://browser.fixture.invalid/mobile/?platfrom=app&device=native#/lottery/48';
const origin=new URL(target).origin;
const credentials='LocalTestUser7\nFixturePwd123\n';

async function setup(t){
  const base=await mkdtemp(join(tmpdir(),'dmsol-browser-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const logs=[];
  t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));
  t.mock.method(console,'error',(...args)=>logs.push(args.join(' ')));
  let stop;
  const io={question(prompt){return prompt.startsWith('Link HTTPS')?Promise.resolve(target):new Promise(resolve=>{stop=()=>resolve('');});},close(){}};
  return {base,logs,io,stop:()=>stop()};
}
async function fixtureLaunch(t,{beforeGuard=async()=>{},afterContext=()=>{},contexts=[]}={}){
  return async options=>{
    assert.equal(options.channel,'chrome');assert.equal(options.headless,false);assert.deepEqual(options.args,['--dmsol-owner-pid='+process.pid]);
    const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--dmsol-owner-pid='+process.pid]});
    t.after(()=>browser.close());
    const create=browser.newContext.bind(browser);
    browser.newContext=async settings=>{
      assert.deepEqual(settings.viewport,{width:500,height:1200});
      assert.ok(Object.keys(settings).every(key=>['viewport','storageState'].includes(key)));
      const context=await create(settings);contexts.push(context);
      await installVantFixture(context);
      await beforeGuard(context,settings);
      // These are used by normal claim/traffic-reduction code. None may be
      // installed by the separate browsing entry point.
      context.route=()=>{throw Error('Browser-only mode must not filter traffic');};
      context.newCDPSession=()=>{throw Error('Browser-only mode must not intercept native requests');};
      context.addInitScript=()=>{throw Error('Browser-only mode must not inject claim/chat scripts');};
      afterContext(context,settings);
      return context;
    };
    return browser;
  };
}
function noModel(){throw Error('No model should load without a verification page');}

test('separate Chrome auto-logs in via Vant, loads full resources and saves only its account',{timeout:15000},async t=>{
  const app=await setup(t);await writeFile(join(app.base,'dang-nhap.txt'),credentials);
  const requested=[];let callbackError,browserRef;
  const launch=await fixtureLaunch(t,{beforeGuard:async context=>{
    await context.addCookies([{name:'foreign',value:'foreignSecret',domain:'unrelated.invalid',path:'/'},
      {name:'account',value:'localSecret',domain:new URL(origin).hostname,path:'/'}]);
    await context.route('**/full-resource.*',route=>{
      requested.push(new URL(route.request().url()).pathname);
      return route.fulfill({status:200,contentType:'application/octet-stream',body:'full-resource'});
    });
  }});
  const result=await runBrowserOnly({...app,launch,classifierFactory:noModel,loginTimeoutMs:4000,pollMs:20,
    onReady:async({page,browser,gate})=>{
      browserRef=browser;
      try{
        assert.equal(browser.isConnected(),true);assert.equal(gate.snapshot().mode,'active');
        assert.equal(await page.evaluate(()=>window.fixtureSubmits),1);
        assert.equal(await page.evaluate(()=>window.fixtureRoot.username),'LocalTestUser7');
        const loaded=await page.evaluate(async()=>{
          localStorage.setItem('session-token','fixtureToken');
          return Promise.all(['png','mp4','woff2','json'].map(async suffix=>{
            const response=await fetch('/full-resource.'+suffix);return response.status;
          }));
        });
        assert.deepEqual(loaded,[200,200,200,200]);
        assert.equal(await page.evaluate(()=>Object.keys(window).some(key=>/^__mo5|^__pa1|^__dmsol/.test(key))),false);
      }catch(error){callbackError=error;}finally{app.stop();}
    }});
  if(callbackError)throw callbackError;
  assert.equal(result.ok,true,app.logs.join('\n'));assert.equal(browserRef.isConnected(),false);
  assert.equal(requested.length,4);
  const saved=await loadSavedLogin(app.base),storage=savedStateFor(saved,target);
  assert.equal(saved.url,target);assert.ok(storage);
  assert.deepEqual(storage.cookies.map(cookie=>cookie.name),['account']);
  assert.ok(storage.origins[0].localStorage.some(item=>item.name==='session-token'&&item.value==='fixtureToken'));
  for(const name of await readdir(join(app.base,'reports'))){
    assert.equal(name.startsWith('browser-only-'),true,name);
    const text=await readFile(join(app.base,'reports',name),'utf8');
    for(const secret of ['FixturePwd123','LocalTestUser7','localSecret','foreignSecret','fixtureToken'])assert.equal(text.includes(secret),false);
    const report=JSON.parse(text);
    assert.equal(report.features.scheduler,false);assert.equal(report.features.envelopeAutomation,false);
    assert.equal(report.features.trafficFiltering,false);assert.equal(report.save.state,'saved');
    assert.equal(report.login.attempts,1);assert.equal(report.captcha.mode,'active');
  }
  const unlock=await acquireLock(join(app.base,'private'),'dmsol');await unlock();
});

test('saved link and session are restored without submitting the account file again',{timeout:15000},async t=>{
  const app=await setup(t);await writeFile(join(app.base,'dang-nhap.txt'),credentials);
  await saveBrowserLink(app.base,target);
  // Write the exact portable schema used by both existing launchers.
  const {writeJson}=await import('../src/dmsol-lockfix/files.mjs');
  await writeJson(join(app.base,'cookie-tai-khoan','session.json'),{version:1,targetOrigin:origin,
    savedAt:new Date().toISOString(),storageState:{cookies:[],origins:[{origin,localStorage:[{name:'fixture-auth',value:'1'}]}]}});
  let callbackError,restored=false,retainedLink=false;
  const io={question(prompt){if(prompt.startsWith('Link HTTPS')){retainedLink=prompt.includes(target);return Promise.resolve('');}return app.io.question(prompt);},close(){}};
  const launch=await fixtureLaunch(t,{beforeGuard:async(context,settings)=>{
    restored=settings.storageState?.origins?.[0]?.origin===origin;
    await context.addInitScript(()=>addEventListener('DOMContentLoaded',()=>{
      if(localStorage.getItem('fixture-auth')==='1')window.fixtureRoot.$store.getters['user/loginStatus']=true;
    }));
  }});
  const result=await runBrowserOnly({...app,io,launch,classifierFactory:noModel,loginTimeoutMs:3000,pollMs:20,
    onReady:async({page})=>{try{assert.equal(await page.evaluate(()=>window.fixtureSubmits),0);}catch(error){callbackError=error;}finally{app.stop();}}});
  if(callbackError)throw callbackError;
  assert.equal(result.ok,true,app.logs.join('\n'));assert.equal(restored,true);assert.equal(retainedLink,true);
});

test('after a later refresh logs out, the open browser runs the existing login flow again',{timeout:15000},async t=>{
  const app=await setup(t);await writeFile(join(app.base,'dang-nhap.txt'),credentials);
  const realNow=Date.now;let offset=0,ready=0,callbackError;
  t.mock.method(Date,'now',()=>realNow()+offset);
  const launch=await fixtureLaunch(t);
  const result=await runBrowserOnly({...app,launch,classifierFactory:noModel,loginTimeoutMs:4000,pollMs:20,
    onReady:async({page,login})=>{
      try{
        ready++;
        assert.equal(login.snapshot().attempts,ready);
        if(ready===1){offset=16000;await page.reload({waitUntil:'load'});}
        else app.stop();
      }catch(error){callbackError=error;app.stop();}
    }});
  if(callbackError)throw callbackError;
  assert.equal(result.ok,true,app.logs.join('\n'));assert.equal(ready,2);
});

test('Enter can stop a pending navigation without waiting for its 60-second deadline',{timeout:10000},async t=>{
  const app=await setup(t);let browserRef;
  const launch=await fixtureLaunch(t,{afterContext(context){
    context.once('page',page=>{
      const goto=page.goto.bind(page);
      page.goto=()=>new Promise(()=>{});
      setTimeout(()=>{page.goto=goto;app.stop();},50);
    });
  }});
  const started=performance.now();
  const result=await runBrowserOnly({...app,launch:async options=>{browserRef=await launch(options);return browserRef;},classifierFactory:noModel,pollMs:20});
  assert.equal(result.ok,true,app.logs.join('\n'));assert.equal(browserRef.isConnected(),false);
  assert.ok(performance.now()-started<8000);
});

test('missing credentials allow manual login and keep Chrome open beyond the login timeout',{timeout:15000},async t=>{
  const app=await setup(t);let callbackError,manualLogin;
  const launch=await fixtureLaunch(t,{afterContext(context){
    context.once('page',page=>{
      manualLogin=(async()=>{
        await page.waitForFunction(()=>window.fixtureRoot);
        await new Promise(resolve=>setTimeout(resolve,800));
        assert.equal(page.isClosed(),false);
        await page.evaluate(()=>{window.fixtureRoot.$store.getters['user/loginStatus']=true;});
      })().catch(error=>{callbackError=error;app.stop();});
    });
  }});
  const result=await runBrowserOnly({...app,launch,classifierFactory:noModel,loginTimeoutMs:300,pollMs:20,
    onReady:async()=>app.stop()});
  await manualLogin;if(callbackError)throw callbackError;
  assert.equal(result.ok,true,app.logs.join('\n'));assert.ok(app.logs.some(line=>line.includes('van giu Chrome')));
});

test('same-folder active browser instance is respected and never launches a second browser',{timeout:5000},async t=>{
  const app=await setup(t);const unlock=await acquireLock(join(app.base,'private'),'dmsol');t.after(unlock);
  let launches=0;
  const result=await runBrowserOnly({...app,launch:async()=>{launches++;throw Error();}});
  assert.equal(result.ok,false);assert.equal(result.error.errorCode,'INSTANCE_ALREADY_RUNNING');assert.equal(launches,0);
});

test('browsing another origin cannot overwrite the configured session',{timeout:10000},async t=>{
  const app=await setup(t);
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--dmsol-owner-pid='+process.pid]});t.after(()=>browser.close());
  const context=await browser.newContext();await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<div id="app"></div><script>document.querySelector("#app").__vue__={$store:{getters:{"user/loginStatus":true}}};localStorage.setItem("auth","private");</script>'}));
  const page=await context.newPage();await page.goto(target);
  assert.equal((await saveBrowserState({base:app.base,page,context,target})).state,'saved');
  const before=await readFile(join(app.base,'cookie-tai-khoan','session.json'),'utf8');
  await page.goto('https://other.fixture.invalid/mobile/#/');
  assert.equal((await saveBrowserState({base:app.base,page,context,target})).state,'not-logged-in-on-configured-site');
  assert.equal(await readFile(join(app.base,'cookie-tai-khoan','session.json'),'utf8'),before);
  await page.goto(origin+'/__verify/check');
  assert.equal((await saveBrowserState({base:app.base,page,context,target})).state,'not-logged-in-on-configured-site');
  assert.equal(await readFile(join(app.base,'cookie-tai-khoan','session.json'),'utf8'),before);
});
