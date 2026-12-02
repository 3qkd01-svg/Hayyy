import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run} from '../src/mo5trong1-ketnoi/cli.mjs';

test('a failed initial page connection produces a sanitized startup network report',{timeout:10000},async t=>{
  t.mock.method(console,'log',()=>{});t.mock.method(console,'error',()=>{});
  const answers=['https://auth.example.test/mobile/#/','1'];
  const result=await run({base:await mkdtemp(join(tmpdir(),'mo5-connect-cli-')),loginTimeoutMs:150,
    io:{question:async()=>answers.shift(),close(){}},launch:async()=>{
      const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
      const original=browser.newContext.bind(browser);
      browser.newContext=async options=>{const context=await original(options);
        await context.route('https://auth.example.test/**',route=>route.abort('connectionrefused'));return context;};
      return browser;
    }});
  assert.equal(result.ok,false);assert.equal(result.error.errorCode,'LOGIN_TIMEOUT');
  assert.ok(result.error.connection.bootstrap.requests.some(r=>r.kind==='document'&&r.state==='failed'));
  assert.ok(result.error.connection.startup.navigationMs>=0);assert.ok(!JSON.stringify(result.error).includes('PRIVATE_'));
});
