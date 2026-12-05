import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {watchVerification} from '../src/mo5trong1-ketnoi-captcha/captcha/watcher.mjs';
import {animals} from '../src/mo5trong1-ketnoi-captcha/captcha/selection.mjs';
import {applicationUrls,onApplicationPath} from '../src/mo5trong1-ketnoi-captcha/app-routes.mjs';
const flush=async()=>{for(let i=0;i<40;i++)await Promise.resolve();};
test('uncertain challenges keep a five-second wait after every retry without growing to thirty seconds',async t=>{
  t.mock.timers.enable({apis:['Date','setInterval'],now:10000});
  const origin='https://example.test',page=new EventEmitter();let generation=0,reloads=0;
  page.isClosed=()=>false;page.url=()=>origin+'/__verify/check';
  page.evaluate=async()=>({text:'Chọn tất cả con vật Heo trong ảnh',disabled:false,images:Array(6).fill('data:image/png;base64,AA=='),ids:Array.from({length:6},(_,i)=>generation+'-'+i),selected:[]});
  page.goto=async()=>{generation++;reloads++;};
  const uncertain=animals.map(([label])=>({label,score:label==='cat'?0.5:label==='pig'?0.35:0.15/11}));
  const watcher=watchVerification({page,origin,retryChallenges:true,pollMs:1,log:()=>{},classifier:{classify:async()=>Array(6).fill(uncertain)}});
  try{
    for(let round=0;round<3;round++){
      t.mock.timers.tick(1);await flush();assert.equal(watcher.snapshot().retries,round+1);
      assert.equal(watcher.snapshot().nextRetryAt-Date.now(),5000);
      t.mock.timers.tick(4999);await flush();assert.equal(reloads,round);
      t.mock.timers.tick(1);await flush();assert.equal(reloads,round+1);
    }
    assert.equal(watcher.snapshot().automaticRequests,0);
  }finally{await watcher.stop();}
});
test('application routes retain mobile, the configured host and query, and restore the old chat route',()=>{
  const routes=applicationUrls('https://example.test//mobile/?platfrom=app&device=native#/lottery/48');
  assert.equal(routes.chat,'https://example.test//mobile/?platfrom=app&device=native#/chatRoom?firstBackPath=%2Flottery%2F32');
  assert.equal(routes.home,'https://example.test//mobile/?platfrom=app&device=native#/');
  assert.equal(onApplicationPath('https://example.test/#/',routes.chat),false);
  assert.equal(onApplicationPath('https://other.test/mobile/',routes.chat),false);
  assert.equal(onApplicationPath('https://example.test/mobile/',routes.chat),true);
});
