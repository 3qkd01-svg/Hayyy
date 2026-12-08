import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run} from '../src/dmsol-vant-login/cli.mjs';

const user='dmsol-local-test-account', password='dmsol-local-test-password=with symbols';
async function scenario(t,{late=false,manual=false,alreadyLoggedIn=false,homePopup=false,routeTransition=false}={}){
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
          ${homePopup?'<header><span id="home-login">Đăng nhập</span></header>':''}<form method="post" action="/auth/login" ${homePopup?'hidden':''}><input name="username"><input type="password" name="password"><button>Đăng nhập</button></form>
          <script>document.querySelector('#app').__vue__={$store:{getters:{'user/loginStatus':${alreadyLoggedIn}}},$children:[]};
          if(document.querySelector('#home-login'))document.querySelector('#home-login').onclick=()=>{document.querySelector('#home-login').style.display='none';document.querySelector('form').hidden=false;${routeTransition?"document.querySelector('#app').__vue__.$route={path:'/login-pending'};":''}};
          window.submits=0;document.querySelector('form').onsubmit=e=>{e.preventDefault();window.submits++;document.querySelector('#app').__vue__.$store.getters['user/loginStatus']=true;delete document.querySelector('#app').__vue__.$route;};</script>`}));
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

test('after verification the home span opens the login popup and the real CLI completes login',{timeout:15000},t=>scenario(t,{homePopup:true}));
test('a routing transition after opening login does not leave the login stage waiting for chat readiness',{timeout:15000},t=>scenario(t,{homePopup:true,routeTransition:true}));
