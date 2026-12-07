import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,readFile,writeFile,mkdir,copyFile,rm} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';

const app=fileURLToPath(new URL('../src/mo5trong1-ketnoi-captcha/',import.meta.url));
const repository=fileURLToPath(new URL('../',import.meta.url));
async function copyCode(source,target){
  await mkdir(target,{recursive:true});
  for(const entry of await readdir(source,{withFileTypes:true})){
    if(entry.isDirectory()&&['legacy','captcha'].includes(entry.name))await copyCode(join(source,entry.name),join(target,entry.name));
    else if(entry.isFile()&&!entry.name.startsWith('.')&&/\.(mjs|json)$/.test(entry.name))await copyFile(join(source,entry.name),join(target,entry.name));
  }
}
async function scenario(t,{link='file',account='file'}={}){
  const log=[];t.mock.method(console,'log',(...args)=>log.push(args.join(' ')));t.mock.method(console,'error',(...args)=>log.push(args.join(' ')));
  const base=await mkdtemp(join(repository,'.file-login-cli-test-'));await copyCode(app,base);
  // Login-only fixtures never import or initialize an inference runtime.
  await writeFile(join(base,'captcha/vision.mjs'),'export function createVision(){throw Error("Unexpected verifier initialization in login-only fixture");}\n');
  await copyFile(new URL('./fixtures/mo5-file-login-cli-original.mjs',import.meta.url),join(base,'cli.mjs'));
  await copyFile(new URL('./fixtures/mo5-file-login-startup.mjs',import.meta.url),join(base,'legacy/startup-link120.mjs'));
  const url='https://file-login-cli.example.test/mobile/#/lottery/48';
  if(link==='file')await writeFile(join(base,'link.txt'),url);
  if(link==='invalid')await writeFile(join(base,'link.txt'),'https://first.example/\nhttps://second.example/');
  const content='username=synthetic-user\npassword=synthetic-private-password\n';
  if(account==='file')await writeFile(join(base,'tai-khoan.txt'),content);
  const prompts=[];let resolveStop,scheduled=false,submits=0,modelLoads=0;
  const stopped=new Promise(r=>{resolveStop=r;}),timers=[];
  const timeout=setTimeout(()=>resolveStop(''),11000);
  const body='<!doctype html><div id="app"></div><form method="post" action="/auth/login"><input name="username"><input type="password" name="password"><button>Đăng nhập</button></form><script>document.querySelector("#app").__vue__={$store:{getters:{"user/loginStatus":false}},$children:[]};document.querySelector("form").onsubmit=e=>{e.preventDefault();window.count=(window.count||0)+1;document.querySelector("#app").__vue__.$store.getters["user/loginStatus"]=true;};</script>';
  try{
    const {run}=await import(pathToFileURL(join(base,'cli.mjs')).href);
    const result=await run({base,holdMs:0,loginTimeoutMs:4000,io:{question:async prompt=>{prompts.push(prompt);return prompt.startsWith('Link HTTPS')?url:stopped;},close(){resolveStop('');}},
      classifierFactory(){modelLoads++;throw Error('No verifier should be loaded in login tests');},
      launch:async options=>{
        assert.equal(options.channel,'chrome');
        const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
        const create=browser.newContext.bind(browser);browser.newContext=async options=>{
          assert.deepEqual(options.viewport,{width:400,height:900});assert.equal(options.ignoreHTTPSErrors,false);
          const context=await create(options);
          context.on('page',page=>{
            page.once('load',()=>{
              if(account==='late')timers.push(setTimeout(()=>{void writeFile(join(base,'tai-khoan.txt'),content);},1200));
              if(account==='missing')timers.push(setTimeout(()=>{void page.evaluate(()=>{document.querySelector('#app').__vue__.$store.getters['user/loginStatus']=true;}).catch(()=>{});},1000));
            });
          });
          await context.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body}));return context;
        };return browser;
      },roundRunner:async session=>{
        scheduled=true;assert.equal(session.page.url(),url);submits=await session.page.evaluate(()=>window.count||0);
        assert.equal(session.fileLogin.snapshot().phase,'authenticated');
        resolveStop('');await delay(0);return {outcome:'not-attempted',finishedAt:new Date().toISOString()};
      }});
    assert.equal(result.ok,true,log.join('\n'));assert.equal(scheduled,true,log.join('\n'));
    assert.equal(modelLoads,0);assert.equal(submits,account==='missing'?0:1);
    assert.equal(prompts.filter(p=>p.startsWith('Link HTTPS')).length,link==='file'?0:1);
    assert.ok(!JSON.stringify(log).includes('synthetic-private-password'));assert.ok(!JSON.stringify(log).includes('synthetic-user'));
    const reports=await readdir(join(base,'reports'));
    for(const name of reports){const text=await readFile(join(base,'reports',name),'utf8');assert.ok(!text.includes('synthetic-private-password'));assert.ok(!text.includes('synthetic-user'));}
    assert.equal(JSON.parse(await readFile(join(base,'link-login/link.json'),'utf8')).url,url);
  }finally{clearTimeout(timeout);timers.forEach(clearTimeout);resolveStop('');await rm(base,{recursive:true,force:true});}
}
test('configured link skips the setup prompt and a file account completes startup',{timeout:16000},t=>scenario(t));
test('missing files preserve manual link entry and manual login',{timeout:16000},t=>scenario(t,{link:'missing',account:'missing'}));
test('a malformed link file falls back to the existing prompt',{timeout:16000},t=>scenario(t,{link:'invalid'}));
test('a credential file created during the login wait is picked up',{timeout:16000},t=>scenario(t,{account:'late'}));
