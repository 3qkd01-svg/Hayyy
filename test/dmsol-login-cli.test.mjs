import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run} from '../src/dmsol-login/cli.mjs';

const user='dmsol-local-test-account', password='dmsol-local-test-password=with symbols';
async function scenario(t,{late=false,manual=false,alreadyLoggedIn=false}={}){
  const base=await mkdtemp(join(tmpdir(),'dmsol-login-cli-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const logs=[];t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));
  t.mock.method(console,'error',(...args)=>logs.push(args.join(' ')));
  if(!late&&!manual)await writeFile(join(base,'dang-nhap.txt'),user+'\r\n'+password+'\r\n');
  let stopInput,view,summary,submits,filled,scheduled=false;
  const timers=[];
  t.after(()=>timers.forEach(clearTimeout));
  const result=await run({base,loginTimeoutMs:4500,captchaTimeoutMs:2500,
    io:{question(prompt){if(prompt.startsWith('Link HTTPS'))return Promise.resolve('');return new Promise(resolve=>{stopInput=resolve;});},close(){}},
    classifierFactory:async()=>({source:{model:'local-fixture'},classify(){throw Error('No challenge in login-only fixture');},async dispose(){}}),
    launch:async options=>{
      assert.equal(options.channel,'chrome');
      const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
      const create=browser.newContext.bind(browser);
      browser.newContext=async options=>{
        view=options.viewport;
        const context=await create(options);
        context.on('page',page=>page.once('load',()=>{
          if(late)timers.push(setTimeout(()=>{void writeFile(join(base,'dang-nhap.txt'),user+'\n'+password+'\n');},900));
          if(manual)timers.push(setTimeout(()=>{void page.evaluate(()=>{document.querySelector('#app').__vue__.$store.getters['user/loginStatus']=true;}).catch(()=>{});},900));
        }));
        await context.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><div id="app"></div>
          <form method="post" action="/auth/login"><input name="username"><input type="password" name="password"><button>Đăng nhập</button></form>
          <script>document.querySelector('#app').__vue__={$store:{getters:{'user/loginStatus':${alreadyLoggedIn}}},$children:[]};
          window.submits=0;document.querySelector('form').onsubmit=e=>{e.preventDefault();window.submits++;document.querySelector('#app').__vue__.$store.getters['user/loginStatus']=true;};</script>`}));
        return context;
      };
      return browser;
    },
    roundRunner:async session=>{
      scheduled=true;summary=session.fileLogin.snapshot();
      submits=await session.page.evaluate(()=>window.submits);
      filled=await session.page.locator('[name=username]').inputValue();
      stopInput('');
      return {outcome:'not-attempted',finishedAt:new Date().toISOString()};
    }
  });
  assert.equal(result.ok,true,logs.join('\n'));
  assert.equal(scheduled,true);
  assert.deepEqual(view,{width:500,height:1200});
  assert.equal(summary.phase,'authenticated');
  assert.equal(submits,manual||alreadyLoggedIn?0:1);
  assert.equal(filled,manual||alreadyLoggedIn?'':user);
  assert.equal(logs.join('\n').includes(user),false);
  assert.equal(logs.join('\n').includes(password),false);
  for(const file of await readdir(join(base,'reports'))){
    const value=await readFile(join(base,'reports',file),'utf8');
    assert.equal(value.includes(password),false);
    assert.equal(value.includes(user),false);
  }
}
test('two-line file completes login through the real CLI and saves the resulting session',{timeout:15000},t=>scenario(t));
test('a file filled during the 120-second login stage is picked up without restarting',{timeout:15000},t=>scenario(t,{late:true}));
test('a missing file retains the manual login path',{timeout:15000},t=>scenario(t,{manual:true}));
test('an already valid login is used before attempting the credential file',{timeout:15000},t=>scenario(t,{alreadyLoggedIn:true}));
