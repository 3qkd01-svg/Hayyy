import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {readLinkFile,readAccountFile,registerFileLogin,runFileLogin,fileLoginAuthenticated} from '../src/dmsol-vant-login/file-login.mjs';

const user='fixture-user',pass='fixture-password=has symbols';
const account=user+'\n'+pass+'\n';
const origin='https://filelogin.example.test';
const form='<form method="post" action="/auth/login"><input name="username" autocomplete="username"><input type="password" name="password" autocomplete="current-password"><button>Đăng nhập</button></form>';
const app='<div id="app"></div><script>document.querySelector("#app").__vue__={$store:{getters:{"user/loginStatus":false}}};window.submits=0;document.addEventListener("submit",event=>{event.preventDefault();window.submits++;});</script>';
async function until(check,ms=2500){const end=Date.now()+ms;while(!await check()){if(Date.now()>end)throw Error('Condition deadline');await delay(15);}}
async function fixture({body=form,credentials=account}={}){
  const base=await mkdtemp(join(tmpdir(),'mo5-filelogin-'));
  if(credentials!==null)await writeFile(join(base,'dang-nhap.txt'),credentials);
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
  const context=await browser.newContext(),page=await context.newPage(),logs=[],requests=[];
  await context.route('**/*',route=>{const url=new URL(route.request().url());requests.push({method:route.request().method(),origin:url.origin});return route.fulfill({contentType:'text/html; charset=utf-8',body:url.pathname==='/captcha'?'<title>Local verification frame</title>':'<!doctype html>'+app+body});});
  await page.goto(origin+'/mobile/#/');
  const controller=registerFileLogin(page,{base,origin,pollMs:10,cooldownMs:0,log:m=>logs.push(m)});
  const attempt=()=>controller.run({deadlineAt:Date.now()+2000});
  return {base,page,context,controller,attempt,logs,requests,async close(){controller.stop();await browser.close();}};
}
test('optional files support empty/missing fallback, UTF-8 and Windows UTF-16, and passwords containing equals',async()=>{
  const base=await mkdtemp(join(tmpdir(),'mo5-file-settings-'));
  assert.equal((await readLinkFile(base)).status,'missing');assert.equal((await readAccountFile(base)).status,'missing');
  await writeFile(join(base,'dang-nhap.txt'),'\uFEFF\n\n');assert.equal((await readAccountFile(base)).status,'empty');
  await writeFile(join(base,'dang-nhap.txt'),Buffer.concat([Buffer.from([255,254]),Buffer.from(account,'utf16le')]));
  assert.deepEqual(await readAccountFile(base),{status:'ready',username:user,password:pass});
  await writeFile(join(base,'link.txt'),'\uFEFF'+origin+'/mobile/#/chatRoom\r\n');
  assert.deepEqual(await readLinkFile(base),{status:'ready',url:origin+'/mobile/#/chatRoom'});
});
test('multiple links, verification destinations, credential-bearing URLs and malformed accounts fall back without disclosing input',async()=>{
  const base=await mkdtemp(join(tmpdir(),'mo5-file-invalid-'));
  for(const value of ['http://insecure.example/','https://u:secret@example.test/','https://example.test/__verify/check','https://a.example/\nhttps://b.example/']){
    await writeFile(join(base,'link.txt'),value);assert.deepEqual(await readLinkFile(base),{status:'invalid',url:null});
  }
  for(const value of ['u\np\nextra','u\np\0','x'.repeat(9000)]){
    await writeFile(join(base,'dang-nhap.txt'),value);const parsed=await readAccountFile(base);assert.equal(parsed.status,'invalid');assert.ok(!JSON.stringify(parsed).includes('secret'));
  }
  const path=join(base,'alias.txt');await writeFile(path,account);
  const aliased=await mkdtemp(join(tmpdir(),'mo5-file-alias-'));await symlink(path,join(aliased,'dang-nhap.txt'));
  assert.deepEqual(await readAccountFile(aliased),{status:'invalid'});
});
test('a normal same-origin login fills and submits once; reports and logs contain no credentials',async()=>{
  const f=await fixture();try{
    await Promise.all(Array.from({length:8},()=>f.attempt()));
    assert.equal(await f.page.evaluate(()=>submits),1);
    assert.equal(await f.page.locator('[name=username]').inputValue(),user);
    assert.equal(await f.page.locator('[name=password]').inputValue(),pass);
    await delay(15);await f.attempt();assert.equal(await f.page.evaluate(()=>submits),1);
    assert.equal(f.controller.snapshot().attempts,1);
    const report=JSON.stringify({snapshot:f.controller.snapshot(),logs:f.logs});assert.ok(!report.includes(user));assert.ok(!report.includes(pass));
  }finally{await f.close();}
});
test('credentials can be filled in after startup, and an edited credential pair permits one new attempt',async()=>{
  const f=await fixture({credentials:null});try{
    await f.attempt();assert.equal(await f.page.evaluate(()=>submits),0);
    await writeFile(join(f.base,'dang-nhap.txt'),account);await delay(15);await f.attempt();assert.equal(await f.page.evaluate(()=>submits),1);
    await writeFile(join(f.base,'dang-nhap.txt'),account.replace(user,'edited-fixture-user'));await delay(15);await f.attempt();
    assert.equal(await f.page.evaluate(()=>submits),2);assert.equal(f.controller.snapshot().attempts,2);
    assert.equal(await f.page.locator('[name=username]').inputValue(),'edited-fixture-user');
  }finally{await f.close();}
});
test('confirmation of a login allows the same credentials after a later logout',async()=>{
  const f=await fixture();try{
    await f.attempt();fileLoginAuthenticated(f.page);
    await f.page.locator('[name=username]').fill('');await f.page.locator('[name=password]').fill('');
    await delay(15);await runFileLogin(f.page,{deadlineAt:Date.now()+1500});assert.equal(await f.page.evaluate(()=>submits),2);
  }finally{await f.close();}
});
test('a login entry can open a form, without repeated toggling or any unrelated button click',async()=>{
  const body='<button id="other" onclick="window.wrong=true">Tham gia</button><button id="login">Đăng nhập</button><div id="container"></div><script>document.querySelector("#login").onclick=()=>{document.querySelector("#login").remove();document.querySelector("#container").innerHTML='+JSON.stringify(form)+';};</script>';
  const f=await fixture({body});try{
    await f.attempt();await delay(15);await f.attempt();assert.equal(await f.page.evaluate(()=>submits),1);
    assert.equal(f.controller.snapshot().entryOpens,1);assert.equal(await f.page.evaluate(()=>window.wrong),undefined);
  }finally{await f.close();}
});
for(const challenge of ['<input name="captcha">','<input autocomplete="one-time-code">','<iframe src="/captcha"></iframe>'])test('visible verification or OTP leaves credentials and submission untouched: '+challenge,async()=>{
  const f=await fixture({body:form+challenge});try{
    await f.attempt();assert.equal(await f.page.evaluate(()=>submits),0);
    assert.equal(await f.page.locator('[name=password]').inputValue(),'');assert.equal(f.controller.snapshot().phase,'verification-required');
  }finally{await f.close();}
});
test('verification paths and different origins never receive automatic input or navigation',async()=>{
  const f=await fixture();try{
    await f.page.goto(origin+'/__verify/check');const count=f.requests.length;await f.attempt();
    assert.equal(f.requests.length,count);assert.equal(await f.page.locator('[name=password]').inputValue(),'');
    await f.page.goto('https://foreign.example.test/login');await delay(15);await f.attempt();
    assert.equal(await f.page.locator('[name=password]').inputValue(),'');assert.equal(await f.page.evaluate(()=>submits),0);
  }finally{await f.close();}
});
test('foreign form actions and unsafe GET forms are not filled',async()=>{
  for(const body of [form.replace('action="/auth/login"','action="https://foreign.example.test/login"'),form.replace('method="post"','method="get"')]){
    const f=await fixture({body});try{await f.attempt();assert.equal(await f.page.locator('[name=password]').inputValue(),'');assert.equal(await f.page.evaluate(()=>submits),0);}finally{await f.close();}
  }
});
test('a form action changed while typing prevents the password and submit steps',async()=>{
  const f=await fixture({body:form+'<script>document.querySelector("[name=username]").oninput=()=>document.querySelector("form").action="https://foreign.example.test/login";</script>'});try{
    await f.attempt();assert.equal(await f.page.locator('[name=password]').inputValue(),'');assert.equal(await f.page.evaluate(()=>submits),0);
  }finally{await f.close();}
});
test('manual input, expired deadlines, and cancellation suppress automatic changes',async()=>{
  const f=await fixture();try{
    await f.page.locator('[name=password]').fill('manual-fixture');await f.attempt();assert.equal(await f.page.locator('[name=password]').inputValue(),'manual-fixture');
    assert.equal(await f.page.evaluate(()=>submits),0);
    await f.page.locator('[name=password]').fill('');await delay(15);
    await f.controller.run({deadlineAt:Date.now()-1});await delay(15);await f.controller.run({cancelled:()=>true});
    assert.equal(await f.page.locator('[name=username]').inputValue(),'');assert.equal(await f.page.evaluate(()=>submits),0);
  }finally{await f.close();}
});

test('the quiet-window flag and the scheduled login cutoff both prevent credential entry',async()=>{
  const f=await fixture();try{
    await f.page.evaluate(()=>{window.__dmsolQuietMode=true;});
    await f.attempt();
    assert.equal(await f.page.locator('[name=username]').inputValue(),'');
    assert.equal(await f.page.locator('[name=password]').inputValue(),'');
    f.controller.stop();
    await f.page.evaluate(()=>{window.__dmsolQuietMode=false;});
    const controller=registerFileLogin(f.page,{base:f.base,origin,latestAt:()=>Date.now()-1});
    await controller.run({deadlineAt:Date.now()+10000});
    assert.equal(await f.page.locator('[name=password]').inputValue(),'');
    assert.equal(await f.page.evaluate(()=>submits),0);
    controller.stop();
  }finally{await f.close();}
});
