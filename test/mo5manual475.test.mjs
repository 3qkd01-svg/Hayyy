import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {createCaptchaGate} from '../src/mo5trong1-ketnoi-captcha/manual-verification-gate.mjs';
import {createIdleRouteCycle} from '../src/mo5trong1-ketnoi-captcha/idle-route-cycle.mjs';

async function until(check,ms=3000){const deadline=Date.now()+ms;while(!await check()){if(Date.now()>deadline)throw Error('Condition deadline');await delay(10);}}
async function fixture(){
  const requests=[],logs=[];let appStatus=200,canAcknowledge=false;
  const server=http.createServer((req,res)=>{
    requests.push({method:req.method,path:new URL(req.url,'http://localhost').pathname});
    if(req.url==='/favicon.ico'){res.writeHead(204);res.end();return;}
    res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Access-Control-Allow-Origin','*');
    if(req.url==='/api/blocked'){res.writeHead(475);res.end('');return;}
    if(req.url==='/__verify/check'){
      res.end('<!doctype html><h1>Local manual verification fixture</h1><button id="complete" onclick="location.href=\'/mobile/#/lottery/48\'">Complete manual fixture</button>');return;
    }
    res.statusCode=appStatus;
    res.end('<!doctype html><div id="app"></div><script>document.querySelector("#app").__vue__={$store:{getters:{"user/loginStatus":true}}};</script>');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
  const context=await browser.newContext(),page=await context.newPage();let models=0;
  const gate=createCaptchaGate({page,origin,waitingUrl:origin+'/mobile/#/lottery/48',pollMs:20,canAct:()=>canAcknowledge,log:m=>logs.push(m),classifierFactory(){models++;throw Error('Must never load a recognizer');}});
  await page.goto(origin+'/mobile/#/lottery/48');await until(()=>gate.safe());
  return {origin,page,gate,requests,logs,get models(){return models;},setStatus(s){appStatus=s;},allowConfirmation(){canAcknowledge=true;},
    async close(){await gate.stop();await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
async function show475(page,custom=false){await page.evaluate(custom=>{
  const dialog=document.createElement('div');dialog.id='network-popup';
  if(!custom)dialog.setAttribute('role','dialog');
  dialog.innerHTML='<p>Lỗi mạng, vui lòng thử lại [ 475 ]</p><button onclick="this.parentElement.remove()">Chắc chắn</button>';
  document.body.append(dialog);
},custom);}

test('475 popup pauses readiness; closing it or changing hash cannot resume the old document',async()=>{
  const f=await fixture();try{
    await show475(f.page);await until(()=>f.gate.busy());assert.equal(f.gate.safe(),false);
    assert.deepEqual(f.gate.snapshot().pending.sources,['ui-network-475']);
    await f.page.locator('#network-popup button').click();await f.page.evaluate(()=>location.hash='#/chatRoom');
    await delay(120);assert.equal(f.gate.safe(),false);
    await assert.rejects(f.gate.pauseNavigation(),/CAPTCHA_OR_APP_NOT_READY/);
    assert.equal(f.requests.filter(r=>r.method==='POST').length,0);assert.equal(f.models,0);
  }finally{await f.close();}
});
test('custom confirmation popup is detected without pressing its button',async()=>{
  const f=await fixture();try{
    await show475(f.page,true);await until(()=>f.gate.busy());await delay(100);
    assert.equal(await f.page.locator('#network-popup').count(),1);assert.equal(f.gate.safe(),false);
  }finally{await f.close();}
});
test('exact network-475 acknowledgement waits for in-flight work, opens verification once, then waits for the user',async()=>{
  const f=await fixture();try{
    await show475(f.page);await f.page.evaluate(()=>{
      document.querySelector('#network-popup button').onclick=()=>location.href='/__verify/check';
    });await until(()=>f.gate.busy());await delay(80);
    assert.ok(f.page.url().includes('/mobile/'));assert.equal(f.gate.snapshot().pending.confirmationAttempted,false);
    f.allowConfirmation();await until(()=>f.page.url().includes('/__verify/'));await delay(160);
    assert.equal(f.requests.filter(r=>r.path==='/__verify/check').length,1);
    assert.equal(f.gate.snapshot().events.filter(e=>e.kind==='network-475-confirmed').length,1);
    assert.equal(f.requests.filter(r=>r.method==='POST').length,0);assert.equal(f.models,0);assert.equal(f.gate.safe(),false);
  }finally{await f.close();}
});
test('other confirmation dialogs and disabled network buttons are not acknowledged',async()=>{
  const f=await fixture();try{
    f.allowConfirmation();await f.page.evaluate(()=>{
      const dialog=document.createElement('div');dialog.setAttribute('role','dialog');dialog.innerHTML='<p>Xác nhận thao tác</p><button onclick="window.unwanted=true">Chắc chắn</button>';document.body.append(dialog);
    });await delay(100);assert.equal(await f.page.evaluate(()=>window.unwanted),undefined);
    await show475(f.page);await f.page.evaluate(()=>document.querySelector('#network-popup button').disabled=true);await until(()=>f.gate.busy());await delay(100);
    assert.equal(await f.page.locator('#network-popup').count(),1);
    assert.equal(f.gate.snapshot().events.filter(e=>e.kind==='network-475-confirmed').length,0);
  }finally{await f.close();}
});
test('HTTP 475 is a distinct signal and a fresh successful application document resumes readiness',async()=>{
  const f=await fixture();try{
    await f.page.evaluate(()=>fetch('/api/blocked'));await until(()=>f.gate.busy());
    assert.deepEqual(f.gate.snapshot().pending.sources,['http-status-475']);assert.equal(f.gate.safe(),false);
    await f.page.reload();await until(()=>f.gate.safe());
    assert.equal(f.gate.snapshot().events.at(-1).kind,'application-restored');assert.equal(f.models,0);
  }finally{await f.close();}
});
test('verification pages wait for manual action without clicks, reloads, models, or submissions',async()=>{
  const f=await fixture();try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.busy());
    const actions=()=>f.requests.filter(r=>r.path!=='/favicon.ico');const before=actions().length;
    await delay(180);assert.equal(actions().length,before);assert.equal(f.models,0);assert.equal(f.gate.safe(),false);
    assert.equal(f.gate.snapshot().pending.challengeSeen,true);
    // This explicit test-driver action simulates the user, not the guard.
    await f.page.locator('#complete').click();await until(()=>f.gate.safe());
    assert.equal(f.requests.filter(r=>r.method==='POST').length,0);assert.equal(f.gate.snapshot().model.state,'disabled-manual-verification');
  }finally{await f.close();}
});
test('hiding a verification form inside the old application does not establish recovery',async()=>{
  const f=await fixture();try{
    await f.page.evaluate(()=>{
      const form=document.createElement('div');form.id='challenge';form.innerHTML='<div class="imgs-container">'+Array(6).fill('<div class="img-wrapper"></div>').join('')+'</div><button id="submit-btn">Xác nhận</button>';document.body.append(form);
    });await until(()=>f.gate.busy());await f.page.evaluate(()=>document.querySelector('#challenge').remove());
    await delay(120);assert.equal(f.gate.safe(),false);
    await f.page.reload();await until(()=>f.gate.safe());assert.equal(f.models,0);
  }finally{await f.close();}
});
test('hidden text and foreign or child-frame HTTP 475 cannot trigger the first-party interlock',async()=>{
  const f=await fixture();try{
    await f.page.evaluate(()=>{const hidden=document.createElement('div');hidden.setAttribute('role','dialog');hidden.style.display='none';hidden.textContent='Lỗi mạng [475]';document.body.append(hidden);});await delay(120);
    assert.equal(f.gate.busy(),false);
    await f.page.evaluate(()=>{const frame=document.createElement('iframe');frame.src='/api/blocked';document.body.append(frame);});await delay(120);
    assert.equal(f.gate.busy(),false);
    const otherOrigin=f.origin.replace('127.0.0.1','localhost');
    await f.page.evaluate(url=>fetch(url).catch(()=>{}),otherOrigin+'/api/blocked');await delay(120);
    assert.equal(f.gate.busy(),false);assert.equal(f.gate.safe(),true);
  }finally{await f.close();}
});
test('HTTP 500 with a superficially ready Vue page cannot clear a pending 475',async()=>{
  const f=await fixture();try{
    await show475(f.page);await until(()=>f.gate.busy());f.setStatus(500);await f.page.reload();await delay(120);
    assert.equal(f.gate.safe(),false);assert.equal(f.gate.busy(),true);
    f.setStatus(200);await f.page.reload();await until(()=>f.gate.safe());
  }finally{await f.close();}
});
test('idle route cycling is deferred while the 475 interlock is waiting',async()=>{
  const f=await fixture();try{
    await show475(f.page);await until(()=>f.gate.busy());const url=f.page.url();
    const cycle=createIdleRouteCycle({page:f.page,origin:f.origin,captcha:f.gate,navigation:{failed:()=>false}},
      {untilAt:Date.now()+220,intervalMs:20,chatStayMs:5,routeTimeoutMs:20,pollMs:5});
    await cycle.run();assert.equal(f.page.url(),url);assert.ok(cycle.report.skipped>0);assert.equal(cycle.report.cycles,0);
    assert.ok(cycle.report.deferredReasons['application-not-ready']>0);
  }finally{await f.close();}
});
test('round deadlines and shutdown remain finite with an unresponsive renderer',async()=>{
  const f=await fixture();try{
    await show475(f.page);await until(()=>f.gate.busy());f.page.evaluate=()=>new Promise(()=>{});
    const start=Date.now();await assert.rejects(f.gate.ensure({deadlineAt:Date.now()+60}),/CAPTCHA_OR_APP_NOT_READY/);
    assert.ok(Date.now()-start<700);await f.gate.stop();
  }finally{await f.close();}
});
