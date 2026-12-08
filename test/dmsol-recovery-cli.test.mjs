import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run} from '../src/dmsol-warm55-recovery/cli.mjs';
import {installVantFixture} from './dmsol-vant-fixture.mjs';

for(const visible of [false,true])test('real CLI completes the captured Vant login '+(visible?'from the open form':'from the home entry'),{timeout:15000},async t=>{
  const base=await mkdtemp(join(tmpdir(),'dmsol-vant-cli-'));t.after(()=>rm(base,{recursive:true,force:true}));
  await writeFile(join(base,'dang-nhap.txt'),'LocalTestUser7\nFixturePwd123\n');
  const logs=[];t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));t.mock.method(console,'error',(...args)=>logs.push(args.join(' ')));
  let stop,scheduled=false,report;
  const result=await run({base,loginTimeoutMs:5000,captchaTimeoutMs:3000,
    io:{question(prompt){return prompt.startsWith('Link HTTPS')?Promise.resolve(''):new Promise(resolve=>{stop=resolve;});},close(){}},
    classifierFactory:async()=>({source:{model:'test-fixture'},classify(){throw Error('No verification challenge is used in the login regression');},async dispose(){}}),
    launch:async()=>{
      const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
      const create=browser.newContext.bind(browser);
      browser.newContext=async options=>{const context=await create(options);await installVantFixture(context,{visible});return context;};
      return browser;
    },
    roundRunner:async session=>{
      scheduled=true;report=session.fileLogin.snapshot();
      assert.equal(await session.page.evaluate(()=>window.fixtureSubmits),1);
      assert.equal(await session.page.evaluate(()=>window.fixtureEntryOpens),visible?0:1);
      assert.equal(await session.page.evaluate(()=>window.fixtureRoot.username),'LocalTestUser7');
      assert.equal(await session.page.evaluate(()=>window.fixtureRoot.password),'FixturePwd123');
      stop('');return {outcome:'not-attempted',finishedAt:new Date().toISOString()};
    }
  });
  assert.equal(result.ok,true,logs.join('\n'));assert.equal(scheduled,true);
  assert.equal(report.phase,'authenticated');assert.equal(report.attempts,1);
  for(const file of await readdir(join(base,'reports'))){
    const content=await readFile(join(base,'reports',file),'utf8');
    assert.equal(content.includes('FixturePwd123'),false);assert.equal(content.includes('LocalTestUser7'),false);
  }
  assert.equal(logs.join('\n').includes('FixturePwd123'),false);
  assert.equal(JSON.parse(await readFile(join(base,'link-login/link.json'),'utf8')).version,1);
});

test('after minute01 the CLI returns to lottery48 without F5 and schedules the next slot', {timeout:15000}, async t => {
  const base = await mkdtemp(join(tmpdir(), 'dmsol-warm55-loop-'));
  t.after(() => rm(base, {recursive:true, force:true}));
  await writeFile(join(base, 'dang-nhap.txt'), 'LocalTestUser7\nFixturePwd123\n');
  const real = Date.now, first = Date.parse('2030-01-01T19:00:00+07:00');
  let offset = first - 1000 - real(); Date.now = () => real() + offset;
  t.after(() => { Date.now = real; });
  const logs = [], slots = [];
  t.mock.method(console, 'log', (...args) => logs.push(args.join(' ')));
  t.mock.method(console, 'error', (...args) => logs.push(args.join(' ')));
  let stop, documentCount = 0;
  const result = await run({base, firstStartAt:first, loginTimeoutMs:5000, captchaTimeoutMs:3000,
    io:{question(prompt){return prompt.startsWith('Link HTTPS') ? Promise.resolve('') : new Promise(resolve => {stop=resolve;});},close(){}},
    classifierFactory:async()=>({source:{model:'test-fixture'},classify(){throw Error('No challenge in scheduler fixture');},async dispose(){}}),
    launch:async()=>{
      const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
      const create=browser.newContext.bind(browser);
      browser.newContext=async options=>{
        const context=await create(options); await installVantFixture(context);
        context.on('request', request => { if(request.isNavigationRequest())documentCount++; });
        return context;
      };
      return browser;
    },
    roundRunner:async(session,{startAt})=>{
      assert.equal(new URL(session.page.url()).hash,'#/lottery/48'); slots.push(startAt);
      offset=startAt+60000-real();
      if(slots.length===2)stop('');
      return {outcome:'not-attempted',finishedAt:new Date().toISOString()};
    }
  });
  assert.equal(result.ok,true,logs.join('\n'));
  assert.deepEqual(slots,[first,first+2*3600000]); assert.equal(documentCount,1);
  const reports=await readdir(join(base,'reports'));
  const firstReport=reports.find(name=>name.startsWith('dmsol-'+first+'-'));
  const report=JSON.parse(await readFile(join(base,'reports',firstReport),'utf8'));
  assert.equal(report.postRound.state,'waiting-room'); assert.equal(report.postRound.reloaded,false);
});
