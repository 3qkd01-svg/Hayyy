import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {registerFileLogin as oldRegister} from '../src/dmsol-login/file-login.mjs';
import {registerFileLogin as fixedRegister} from '../src/dmsol-vant-login/file-login.mjs';

const origin='https://login-entry.fixture.invalid';
const markup=kind=>`<!doctype html><div id="app"><header>${kind==='duplicate'?'<button id="entry">Đăng nhập</button>':'<div class="home-header"><span id="entry">Đăng\n nhập</span></div>'}</header>
  <section id="panel" hidden><input name="username"><input name="password" type="password"><div class="confirm"><span>Đăng nhập</span></div></section>
  ${kind==='duplicate'?'<footer><button id="other">Đăng nhập</button></footer>':''}</div>
  <script>document.querySelector('#app').__vue__={$store:{getters:{'user/loginStatus':false}}};window.opens=0;window.submits=0;window.wrong=0;
  document.querySelector('#entry').onclick=()=>{window.opens++;document.querySelector('#entry').style.display='none';document.querySelector('#panel').hidden=false;};
  document.querySelector('.confirm').onclick=()=>{window.submits++;document.querySelector('#app').__vue__.$store.getters['user/loginStatus']=true;};
  if(document.querySelector('#other'))document.querySelector('#other').onclick=()=>window.wrong++;</script>`;
async function fixture(t,register,kind){
  const base=await mkdtemp(join(tmpdir(),'dmsol-entry-repro-'));t.after(()=>rm(base,{recursive:true,force:true}));
  await writeFile(join(base,'dang-nhap.txt'),'local-user\nlocal-password\n');
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});t.after(()=>browser.close());
  const context=await browser.newContext(),page=await context.newPage();
  await context.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:markup(kind)}));
  await page.goto(origin+'/mobile/#/');
  const logs=[],controller=register(page,{base,origin,pollMs:5,cooldownMs:0,log:m=>logs.push(m)});t.after(()=>controller.stop());
  return {page,controller,logs,async tick(){await controller.run({deadlineAt:Date.now()+2000});await delay(10);}};
}
for(const kind of ['span','duplicate'])test('reproduce 1.2.0 stopping on the home login entry: '+kind,async t=>{
  const f=await fixture(t,oldRegister,kind);await f.tick();await f.tick();
  assert.equal(f.controller.snapshot().config,'ready');
  assert.equal(f.controller.snapshot().phase,'form-not-supported');
  assert.deepEqual(await f.page.evaluate(()=>({opens,submits,wrong})),{opens:0,submits:0,wrong:0});
});
for(const kind of ['span','duplicate'])test('fixed flow opens the home entry, fills both fields and submits exactly once: '+kind,async t=>{
  const f=await fixture(t,fixedRegister,kind);
  const until=Date.now()+3000;
  while(Date.now()<until&&!await f.page.evaluate(()=>window.submits))await f.tick();
  assert.deepEqual(await f.page.evaluate(()=>({opens,submits,wrong})),{opens:1,submits:1,wrong:0});
  assert.equal(await f.page.locator('[name=username]').inputValue(),'local-user');
  assert.equal(await f.page.locator('[name=password]').inputValue(),'local-password');
  await f.tick();assert.equal(await f.page.evaluate(()=>window.submits),1);
});
