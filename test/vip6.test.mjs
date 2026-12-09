import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run,POLL_MS,HOME_EVERY_MS,HOME_STAY_MS} from '../src/vip6/cli.mjs';
import {installVip6Fixture,TARGET} from './vip6-fixture.mjs';

async function setup(t,options={}){
  const base=await mkdtemp(join(tmpdir(),'vip6-test-'));t.after(()=>rm(base,{recursive:true,force:true}));
  const logs=[];t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));t.mock.method(console,'error',(...args)=>logs.push(args.join(' ')));
  let stop,state,browserRef;
  const app={base,logs,pollMs:20,homeEveryMs:100000,homeStayMs:40,openTimeoutMs:250,responseTimeoutMs:2000,loginTimeoutMs:4000,
    io:{question(prompt){return prompt.startsWith('Link HTTPS')?Promise.resolve(TARGET):new Promise(resolve=>{stop=()=>resolve('');});},close(){}},
    launch:async settings=>{
      assert.equal(settings.channel,'chrome');assert.deepEqual(settings.args,['--vip6-owner-pid='+process.pid]);
      const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox',...settings.args]});browserRef=browser;t.after(()=>browser.close());
      const create=browser.newContext.bind(browser);browser.newContext=async settings=>{
        assert.ok(Object.keys(settings).every(key=>['viewport','storageState'].includes(key)));
        const context=await create(settings);state=await installVip6Fixture(context,options);
        context.route=()=>{throw Error('VIP6 must not filter requests');};context.newCDPSession=()=>{throw Error('VIP6 must not intercept requests');};
        context.addInitScript=()=>{throw Error('VIP6 must not inject chat or API dispatchers');};return context;
      };return browser;
    }};
  return {app,stop:()=>stop(),state:()=>state,browser:()=>browserRef};
}
async function reports(base){const names=await readdir(join(base,'reports'));return Promise.all(names.filter(name=>/^vip6-\d+-\d+\.json$/.test(name)).map(async name=>JSON.parse(await readFile(join(base,'reports',name),'utf8'))));}

test('defaults scan every200ms and cycle home120s/chat2s without fixed clock slots',()=>{
  assert.equal(POLL_MS,200);assert.equal(HOME_EVERY_MS,120000);assert.equal(HOME_STAY_MS,2000);
});

test('new visible side ID gets exactly one native side click and one Open; same ID is not repeated',{timeout:15000},async t=>{
  const f=await setup(t);let clicks,result;
  const runResult=await run({...f.app,onEvent:async(event,{page})=>{
    if(event.kind==='attempt-finished'){result=event;await page.waitForTimeout(150);clicks=await page.evaluate(()=>window.fixtureClicks);f.stop();}
  }});
  assert.equal(runResult.ok,true,f.app.logs.join('\n'));assert.deepEqual(clicks,{side:1,open:1});
  assert.deepEqual(f.state().claims,['12345']);assert.equal(result.outcome,'confirmed-success');
  const [report]=await reports(f.app.base);assert.equal(report.directApiCalls,0);assert.equal(report.requests.length,1);assert.equal(report.requests[0].applicationCode,1);
  assert.equal(f.browser().isConnected(),false);
});

test('home/chat cycle repeats and waits for an outstanding response before changing route',{timeout:15000},async t=>{
  const f=await setup(t,{responseMs:400});let cycles=0,routes;
  const result=await run({...f.app,homeEveryMs:150,onEvent:async(event,{page})=>{
    if(event.kind==='route-home'){assert.equal(f.state().finished,1);cycles++;}
    if(event.kind==='route-chat'&&cycles>=2){routes=await page.evaluate(()=>window.fixtureRoutes);f.stop();}
  }});
  assert.equal(result.ok,true,f.app.logs.join('\n'));assert.equal(cycles,2);assert.equal(f.state().claims.length,1);
  assert.deepEqual(routes.map(row=>row.hash),['#/chatRoom','#/','#/chatRoom','#/','#/chatRoom']);
  assert.ok(routes[2].at-routes[1].at>=40);
});

test('saved attempted ID survives a restart and does not get clicked again',{timeout:15000},async t=>{
  const f=await setup(t);
  assert.equal((await run({...f.app,onEvent:async event=>{if(event.kind==='attempt-finished')f.stop();}})).ok,true);
  let cycles=0;
  const result=await run({...f.app,homeEveryMs:80,onEvent:async event=>{if(event.kind==='route-home'&&++cycles===2)f.stop();}});
  assert.equal(result.ok,true,f.app.logs.join('\n'));assert.equal(f.state().claims.length,0);
});

test('disabled Open or a changed modal ID is left alone without forcing the site state',{timeout:15000},async t=>{
  for(const options of [{disabledOpen:true},{changeModalId:true}]){
    const f=await setup(t,options);let outcome;
    const result=await run({...f.app,onEvent:async event=>{if(event.kind==='attempt-finished'){outcome=event.outcome;f.stop();}}});
    assert.equal(result.ok,true,f.app.logs.join('\n'));assert.equal(outcome,'not-opened');assert.equal(f.state().claims.length,0);
  }
});

test('image verification pauses automation with zero clicks and zero solver or reload actions',{timeout:10000},async t=>{
  const f=await setup(t,{verification:true});let notified=false;
  const result=await run({...f.app,homeEveryMs:30,onEvent:async event=>{if(event.kind==='verification-required'){notified=true;f.stop();}}});
  assert.equal(result.ok,true,f.app.logs.join('\n'));assert.equal(notified,true);assert.equal(f.state().claims.length,0);
  assert.equal(f.state().requests.length,0);
});

test('two-line account login is retained; normal images load; reports exclude credentials',{timeout:15000},async t=>{
  const f=await setup(t,{loggedIn:false});await writeFile(join(f.app.base,'dang-nhap.txt'),'LocalTestUser7\nFixturePwd123\n');
  let loginCount,resourceStatus;
  const result=await run({...f.app,onEvent:async(event,{page})=>{
    if(event.kind==='attempt-finished'){
      loginCount=await page.evaluate(()=>window.fixtureSubmits);
      resourceStatus=await page.evaluate(async()=>{const response=await fetch('/photo.png');return response.status;});f.stop();
    }
  }});
  assert.equal(result.ok,true,f.app.logs.join('\n'));assert.equal(loginCount,1);assert.equal(resourceStatus,200);
  for(const name of await readdir(join(f.app.base,'reports'))){const text=await readFile(join(f.app.base,'reports',name),'utf8');assert.equal(text.includes('FixturePwd123'),false);assert.equal(text.includes('LocalTestUser7'),false);}
  assert.equal(JSON.parse(await readFile(join(f.app.base,'link-login/link.json'),'utf8')).url,TARGET);
});

test('browse-only mode neither opens an envelope nor runs home cycles',{timeout:10000},async t=>{
  const f=await setup(t);let timer;
  const launch=f.app.launch;
  const result=await run({...f.app,browseOnly:true,homeEveryMs:30,launch:async settings=>{
    const browser=await launch(settings);timer=setTimeout(()=>f.stop(),900);return browser;
  }});clearTimeout(timer);
  assert.equal(result.ok,true,f.app.logs.join('\n'));assert.equal(f.state().claims.length,0);
  const names=await readdir(join(f.app.base,'reports'));
  const report=JSON.parse(await readFile(join(f.app.base,'reports',names.find(name=>name.startsWith('vip6-run-'))),'utf8'));
  assert.equal(report.counters.cycles,0);assert.equal(report.counters.openClicks,0);
});

test('Enter stops a stalled browser UI action and releases the program without replaying it',{timeout:10000},async t=>{
  const f=await setup(t),launch=f.app.launch;let stalled=false;
  const started=performance.now();
  const result=await run({...f.app,launch:async settings=>{
    const browser=await launch(settings),create=browser.newContext.bind(browser);
    browser.newContext=async options=>{
      const context=await create(options);context.on('page',page=>{
        const evaluate=page.evaluate.bind(page);
        page.evaluate=(fn,arg)=>{
          if(arg?.kind==='open'){stalled=true;setTimeout(()=>f.stop(),30);return new Promise(()=>{});}
          return evaluate(fn,arg);
        };
      });return context;
    };return browser;
  }});
  assert.equal(result.ok,true,f.app.logs.join('\n'));assert.equal(stalled,true);assert.equal(f.state().claims.length,0);
  assert.ok(performance.now()-started<8000);assert.equal(f.browser().isConnected(),false);
});

test('relative home cycles continue when the system wall clock is corrected backwards',{timeout:10000},async t=>{
  const f=await setup(t),real=Date.now;let offset=0,cycles=0;
  t.mock.method(Date,'now',()=>real()+offset);
  const result=await run({...f.app,homeEveryMs:100,onEvent:async event=>{
    if(event.kind==='attempt-finished')offset=-3600000;
    if(event.kind==='route-home'&&++cycles===2)f.stop();
  }});
  assert.equal(result.ok,true,f.app.logs.join('\n'));assert.equal(cycles,2);assert.equal(f.state().claims.length,1);
});
