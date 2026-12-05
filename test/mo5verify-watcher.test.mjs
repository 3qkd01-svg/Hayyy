import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {watchVerification} from '../src/mo5verify-test/watcher.mjs';
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNqkAAAAASUVORK5CYII=';
const labels=['cat','chicken','pig','pig','cat','pig'];
const prediction=label=>label==='pig'?[{label:'pig',score:0.96},{label:'dog',score:0.02}]:[{label,score:0.95},{label:'pig',score:0.01}];
async function until(test,ms=5000){const end=Date.now()+ms;while(!test()){if(Date.now()>end)throw Error('Condition deadline');await delay(20);}}
async function fixture({reject=false,slow=false}={}){
  const posts=[],pending=[];let calls=0,challengeNumber=0;
  const server=http.createServer((req,res)=>{
    if(req.url==='/__verify/submit'){
      let body='';req.on('data',chunk=>{body+=chunk;});req.on('end',()=>{posts.push(new URLSearchParams(body).get('ct'));
        res.writeHead(302,{Location:reject?'/__verify/check':'/app'});res.end();});return;
    }
    res.setHeader('content-type','text/html; charset=utf-8');
    if(req.url==='/app'){res.end('<!doctype html><div id="app"></div><script>document.querySelector("#app").__vue__={};</script>');return;}
    challengeNumber++;
    res.end('<!doctype html><h3>Chọn tất cả con vật Heo trong ảnh</h3><div class="imgs-container">'+labels.map((_,i)=>'<div class="img-wrapper"><img class="img" src="'+png+'" data-id="nonce-'+challengeNumber+'-'+i+'"></div>').join('')+'</div><button id="submit-btn">Xác nhận</button><script>document.querySelectorAll(".img-wrapper").forEach(el=>el.onclick=()=>el.classList.toggle("selected"));document.querySelector("#submit-btn").onclick=function(){if(this.disabled)return;this.disabled=true;const f=document.createElement("form");f.method="POST";f.action="/__verify/submit";const i=document.createElement("input");i.name="ct";i.value=[...document.querySelectorAll(".img-wrapper.selected img")].map(el=>el.dataset.id).join(",");f.append(i);document.body.append(f);f.submit();};</script>');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']}),context=await browser.newContext(),page=await context.newPage();
  const origin='http://127.0.0.1:'+server.address().port;
  let current=labels.map(prediction);
  const classifier={async classify(){calls++;if(slow)await new Promise(r=>pending.push(r));return current;}};
  const reportDirectory=await mkdtemp(join(tmpdir(),'verify-watcher-'));
  const watcher=watchVerification({page,origin,classifier,reportDirectory,pollMs:20,log:()=>{}});
  return {page,posts,watcher,get calls(){return calls;},setScores(value){current=value;},release(){for(const r of pending.splice(0))r();},origin,
    async open(path='/__verify/check'){await page.goto(origin+path);},async close(){for(const r of pending.splice(0))r();await watcher.stop();await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
test('the normal button submits all three selected image IDs and recognizes only the application as cleared',{timeout:10000},async()=>{
  const f=await fixture();try{await f.open();await until(()=>f.watcher.snapshot().cleared);
    assert.equal(f.posts.length,1);assert.match(f.posts[0],/^nonce-1-2,nonce-1-3,nonce-1-5$/);
    const state=f.watcher.snapshot();assert.equal(state.requests,1);assert.equal(state.attempts,1);assert.equal(state.clearedBy,'program-submission');
    assert.ok(state.events.some(e=>e.kind==='server-response'&&e.status===302&&e.redirectPath==='/app'));
    assert.ok(!JSON.stringify(state).includes('nonce-1-'));
  }finally{await f.close();}
});
test('an uncertain picture produces no submission and keeps the page available for manual verification',{timeout:10000},async()=>{
  const f=await fixture();try{const scores=labels.map(prediction);scores[0]=[{label:'cat',score:0.51},{label:'pig',score:0.46}];f.setScores(scores);
    await f.open();await until(()=>f.watcher.snapshot().phase==='manual-required');await delay(100);
    assert.equal(f.posts.length,0);assert.equal(f.calls,1);assert.equal(f.watcher.snapshot().cleared,false);
  }finally{await f.close();}
});
test('a server redirect back to the CAPTCHA is never considered success or retried automatically',{timeout:10000},async()=>{
  const f=await fixture({reject:true});try{await f.open();await until(()=>f.watcher.snapshot().phase==='manual-required');await delay(150);
    assert.equal(f.posts.length,1);assert.equal(f.watcher.snapshot().cleared,false);assert.equal(f.calls,1);
    assert.ok(f.watcher.snapshot().events.some(e=>e.kind==='returned-to-verification'));
  }finally{await f.close();}
});
test('a challenge replaced during classification is not clicked or submitted',{timeout:10000},async()=>{
  const f=await fixture({slow:true});try{await f.open();await until(()=>f.calls===1);await f.page.goto(f.origin+'/app');f.release();
    await until(()=>f.watcher.snapshot().cleared);assert.equal(f.posts.length,0);assert.equal(f.watcher.snapshot().clearedBy,'user-or-site');
  }finally{await f.close();}
});
test('user selections made while the model is busy are respected',{timeout:10000},async()=>{
  const f=await fixture({slow:true});try{await f.open();await until(()=>f.calls===1);await f.page.locator('.img-wrapper').nth(0).click();f.release();
    await until(()=>f.watcher.snapshot().phase==='manual-required');assert.equal(f.posts.length,0);
    assert.equal(await f.page.locator('.img-wrapper.selected').count(),1);
  }finally{await f.close();}
});
test('an ordinary application page never triggers image classification',{timeout:10000},async()=>{
  const f=await fixture();try{await f.open('/app');await delay(150);assert.equal(f.calls,0);assert.equal(f.posts.length,0);assert.equal(f.watcher.snapshot().observed,0);
  }finally{await f.close();}
});
