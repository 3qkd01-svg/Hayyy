import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {chromium} from 'playwright-core';
import {registerFileLogin} from '../src/dmsol-vant-login/file-login.mjs';

async function fixture(t,body){
  const base=await mkdtemp(join(tmpdir(),'dmsol-login-extra-'));t.after(()=>rm(base,{recursive:true,force:true}));
  await writeFile(join(base,'dang-nhap.txt'),'local-user\nlocal-password\n');
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});t.after(()=>browser.close());
  const context=await browser.newContext(),page=await context.newPage(),requests=[];
  await context.route('**/*',r=>{requests.push(r.request().url());return r.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><div id="app"></div>'+body});});
  await page.goto('https://login-extra.fixture.invalid/mobile/#/');
  const controller=registerFileLogin(page,{base,origin:'https://login-extra.fixture.invalid',pollMs:0,cooldownMs:0,log:()=>{}});t.after(()=>controller.stop());
  return {page,requests,controller};
}
test('a passive SPA form with a div login control is filled without a native GET submission',async t=>{
  const f=await fixture(t,`<form><input name="username"><input type="password" name="password"><div class="confirm"><span>Đăng nhập</span></div></form>
    <script>window.submits=0;document.querySelector('.confirm').onclick=()=>window.submits++;</script>`);
  await f.controller.run({deadlineAt:Date.now()+2000});
  assert.equal(await f.page.evaluate(()=>window.submits),1);
  assert.equal(await f.page.locator('[name=password]').inputValue(),'local-password');
  assert.equal(f.requests.length,1);
  assert.equal(f.requests.some(url=>url.includes('local-password')),false);
});
test('an external login anchor and its matching div/span ancestors are never clicked',async t=>{
  const f=await fixture(t,'<header><div><a href="https://foreign.fixture.invalid/"><span>Đăng nhập</span></a></div></header>');
  await f.controller.run({deadlineAt:Date.now()+2000});
  assert.equal(f.requests.length,1);
  assert.equal(f.controller.snapshot().entryOpens,0);
  assert.equal(new URL(f.page.url()).hostname,'login-extra.fixture.invalid');
});

test('the popup title is not mistaken for its div/span submit control below the password',async t=>{
  const f=await fixture(t,`<div class="login-box"><div class="login-title">Đăng nhập</div><input name="username"><input type="password" name="password">
    <div class="confirm"><span>Đăng nhập</span></div></div><script>window.submits=0;window.titleClicks=0;
    document.querySelector('.confirm').onclick=()=>window.submits++;
    document.querySelector('.login-title').onclick=()=>window.titleClicks++;</script>`);
  await f.controller.run({deadlineAt:Date.now()+2000});
  assert.equal(await f.page.evaluate(()=>window.submits),1);
  assert.equal(await f.page.evaluate(()=>window.titleClicks),0);
});
