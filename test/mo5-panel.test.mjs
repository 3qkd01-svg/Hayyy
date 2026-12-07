import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {createSettings,validate,defaults,nextSlot,slotTimes} from '../src/mo5-panel/config.mjs';
import {createPanel} from '../src/mo5-panel/server.mjs';
import {createRunner,inspectSite} from '../src/mo5-panel/session.mjs';

const source=fileURLToPath(new URL('../src/mo5-panel/',import.meta.url));
const fixtureOrigin='https://panel-target.example.test';
async function settings(){const base=await mkdtemp(join(tmpdir(),'mo5-panel-'));const store=await createSettings(base,{
 secret:async(action,value)=>action==='protect'?Buffer.from(value).toString('base64'):Buffer.from(value,'base64').toString(),canRemember:true});
 return {base,store};}
test('settings keep secret material out of public responses and restore via a secret provider',async()=>{
 const {base,store}=await settings();await store.save({...defaults,username:'fixture-account',password:'fixture-private',remember:true});
 assert.equal(store.public().password,undefined);assert.equal(store.public().passwordSaved,true);
 const text=await readFile(join(base,'private/settings.json'),'utf8');assert.ok(!text.includes('fixture-private'));
 const restored=await createSettings(base,{secret:async(_,value)=>Buffer.from(value,'base64').toString(),canRemember:true});
 assert.equal(restored.get().password,'fixture-private');
 await store.save({...store.public(),remember:false});assert.equal(store.get().password,'fixture-private');
 assert.ok(!(await readFile(join(base,'private/settings.json'),'utf8')).includes('protectedPassword":"'));
});
test('link list, origin scope and Hanoi schedules are validated',()=>{
 for(const url of ['http://example.test/','https://u:p@example.test/','https://example.test/__verify/check'])assert.throws(()=>validate({...defaults,links:[url]}));
 const now=Date.UTC(2030,0,1,14,1);const next=nextSlot(now);assert.equal(new Date(next+7*3600000).getUTCHours(),11);
 const plan=slotTimes(next,{...defaults,chatSecond:55},now);assert.equal(next-plan.chatAt,5000);assert.equal(next-plan.openAt,300000);
 assert.throws(()=>validate({...defaults,hours:[]}));assert.throws(()=>validate({...defaults,chatSecond:60}));
});
function fakeRunner(){const s={active:false,paused:false,phase:'stopped',message:'Chưa chạy lịch',plan:null,balance:null,balanceAt:null,origin:null,ws:{open:0,frames:0},events:[],loggedIn:false};
 return {snapshot:()=>({...s,now:Date.UTC(2030,0,1,3,50)}),start(){s.active=true;s.phase='waiting';},async stop(){s.active=false;s.phase='stopped';},async close(){},async resume(){},async focus(){},async refreshBalance(){}};}
test('panel endpoints reject cross-origin writes and never serve private files',async()=>{
 const {store}=await settings(),runner=fakeRunner();const panel=await createPanel({base:source,settings:store,runner});
 try{
  assert.equal((await fetch(panel.origin+'/api/settings')).status,404);
  assert.equal((await fetch(panel.url+'api/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
  assert.equal((await fetch(panel.url+'private/settings.json')).status,403);
  const headers={'Content-Type':'application/json','X-Panel-Token':panel.token,Origin:panel.origin};
  const save=await fetch(panel.url+'api/settings',{method:'POST',headers,body:JSON.stringify({...defaults,username:'fixture-user',password:'private-test-value'})});
  assert.equal(save.status,200);assert.ok(!(await save.text()).includes('private-test-value'));
  const get=await fetch(panel.url+'api/settings');assert.ok(!(await get.text()).includes('private-test-value'));
  await fetch(panel.url+'api/start',{method:'POST',headers,body:'{}'});
  assert.equal((await fetch(panel.url+'api/settings',{method:'POST',headers,body:JSON.stringify(defaults)})).status,409);
 }finally{await panel.close();}
});
test('control UI renders configuration and start/stop flows at desktop and narrow widths',{timeout:18000},async()=>{
 const {store}=await settings();const panel=await createPanel({base:source,settings:store,runner:fakeRunner()});
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:920}});await page.goto(panel.url);
  await page.locator('#username').fill('fixture-gui-user');await page.locator('#password').fill('fixture-gui-private');
  await page.locator('#links').fill(fixtureOrigin+'/mobile/#/\nhttps://second.example.test/mobile/#/');
  await page.locator('#links').blur();await page.locator('#selected').selectOption('1');
  await page.locator('#settings').evaluate(form=>form.requestSubmit());
  await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('Đã lưu'));
  assert.equal(store.get().links.length,2);assert.equal(store.get().selected,1);
  await page.locator('#start').click();await page.locator('#stop').waitFor({state:'visible'});
  assert.equal(await page.locator('#username').isDisabled(),true);
  await page.locator('#stop').click();await page.locator('#start').waitFor({state:'visible'});
  assert.equal(await page.locator('#balance').textContent(),'Chưa đọc được');
  await page.locator('#username').fill('');await page.screenshot({path:'/tmp/mo5-panel-desktop.png',fullPage:true});
  await page.setViewportSize({width:560,height:900});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:'/tmp/mo5-panel-narrow.png',fullPage:true});
 }finally{await browser.close();await panel.close();}
});
test('target lifecycle honors minute-55 login and 59:55 entry, then pauses at verification without switching domains',{timeout:18000},async()=>{
 const {base,store}=await settings();await store.save({...defaults,links:[fixtureOrigin+'/mobile/#/lottery/48'],username:'fixture-account',password:'fixture-password',remember:false});
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 const create=browser.newContext.bind(browser);let claims=0;
 browser.newContext=async options=>{const context=await create(options);await context.route('**/*',route=>{
  if(route.request().url().includes('/grabred'))claims++;
  return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><div id="app"></div><span id="balance">1.234.567 ₫</span><form method="post" action="/login"><input name="username"><input type="password" name="password"><button>Đăng nhập</button></form><script>document.querySelector("#app").__vue__={$store:{getters:{"user/loginStatus":false}}};document.querySelector("form").onsubmit=e=>{e.preventDefault();document.querySelector("#app").__vue__.$store.getters["user/loginStatus"]=true;};</script>'});});return context;};
 let time=Date.UTC(2030,0,1,3,54,59);const runner=createRunner({browser,settings:store,base,now:()=>time,pollMs:1000000});
 try{
  runner.start();await runner.tick();assert.equal(browser.contexts().length,0);
  time+=1000;await runner.tick();assert.equal(browser.contexts().length,1);
  await runner.tick();await runner.tick();assert.equal(runner.snapshot().loggedIn,true);
  await runner.refreshBalance();assert.equal(runner.snapshot().balance,'1.234.567 ₫');
  time=runner.snapshot().plan.chatAt;await runner.tick();assert.equal(runner.snapshot().phase,'chat');
  const page=browser.contexts()[0].pages()[0];assert.ok(page.url().includes('#/chatRoom'));
  await page.goto(fixtureOrigin+'/__verify/check');await runner.tick();
  assert.equal(runner.snapshot().paused,true);assert.ok(page.url().includes('/__verify/'));
  await assert.rejects(runner.resume());await runner.tick();assert.equal(claims,0);
  assert.ok(!JSON.stringify(runner.snapshot()).includes('fixture-password'));
  await runner.stop();assert.equal(browser.contexts().length,0);
 }finally{await runner.close();await browser.close();}
});
test('balance extraction does not confuse missing or ambiguous amounts with zero',{timeout:7000},async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try{const page=await browser.newPage();await page.setContent('<div id="app"></div><span>Số dư: 0 ₫</span><script>document.querySelector("#app").__vue__={$store:{getters:{"user/loginStatus":true}}}</script>');
  assert.equal((await page.evaluate(inspectSite)).balance,'0 ₫');
  await page.locator('span').evaluate(e=>e.remove());assert.equal((await page.evaluate(inspectSite)).balance,null);
 }finally{await browser.close();}
});
