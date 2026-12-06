import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {createCaptchaGate} from '../src/mo5trong1-ketnoi-captcha/captcha-gate.mjs';
import {animals} from '../src/mo5trong1-ketnoi-captcha/captcha/selection.mjs';
import {createSession} from '../src/mo5trong1-ketnoi-captcha/session.mjs';
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNqkAAAAASUVORK5CYII=';
const predictions=top=>animals.map(([label])=>({label,score:label===top?0.96:0.04/12}));
const clear=()=>({method:'fixture',passes:Array.from({length:3},()=>({scores:Array.from({length:6},(_,i)=>predictions([1,3,5].includes(i)?'pig':'cat'))}))});
async function until(check,ms=5000){const end=Date.now()+ms;while(!await check()){if(Date.now()>end)throw Error('Condition deadline');await delay(20);}}
async function fixture({reject=false,uncertain=false,unavailable=false,withPolicy=false,slowFirst=false,sticky=false,rateLimit=false,retryDelayMs=20,rootLooksReady=false,
  challengeDocumentDelayMs=0,imageDelayMs=0,rootDelayMs=0,appDelayMs=0,observeLoading=false,clearOnRefresh=false,failClassificationOnce=false,failSelectionOnce=false,modelIdleMs=15000}={}){
  const posts=[],checks=[],navs=[],navEvents=[],reloads=[],loadingChecks=[],challengeLoads=[],mobileRequests=[];
  const logs=[];let generation=0,factories=0,calls=0,disposed=false,disposals=0,allowed=true,rootLoadedAt=0,appLoadedAt=0;
  const server=http.createServer((req,res)=>{
    res.setHeader('Content-Type','text/html; charset=utf-8');
    const slow={'/slow-challenge.png':challengeDocumentDelayMs,'/slow-root.png':rootDelayMs,'/slow-app.png':appDelayMs};
    if(Object.hasOwn(slow,req.url)){
      res.setHeader('Content-Type','image/png');setTimeout(()=>{
        if(req.url==='/slow-challenge.png')challengeLoads.push(Date.now());
        if(req.url==='/slow-root.png')rootLoadedAt=Date.now();
        if(req.url==='/slow-app.png')appLoadedAt=Date.now();
        res.end(Buffer.from(image.split(',')[1],'base64'));
      },slow[req.url]);return;
    }
    if(req.url.startsWith('/__verify/submit')){let body='';req.on('data',b=>body+=b);req.on('end',()=>{
      posts.push(new URLSearchParams(body).get('ct'));const denied=typeof reject==='number'?posts.length<=reject:reject;
      res.writeHead(302,{Location:denied?'/__verify/check':'/'});res.end();});return;}
    if(req.url.startsWith('/__verify/check')){
      checks.push(Date.now());if(!sticky||!generation)generation++;
      if(clearOnRefresh&&generation>1){res.writeHead(302,{Location:'/'});res.end();return;}
      if(rateLimit&&checks.length===1){res.statusCode=429;res.setHeader('Retry-After','1');}
      res.end('<!doctype html><h3>Chọn tất cả con vật Heo trong ảnh</h3><div class="imgs-container" style="display:flex">'+
        Array.from({length:6},(_,i)=>'<div class="img-wrapper" style="width:30px;height:30px"><img class="img" '+(imageDelayMs?'data-src':'src')+'="'+image+'" data-id="nonce-'+generation+'-'+i+'"></div>').join('')+
        '</div><button id="submit-btn">Xác nhận</button>'+(challengeDocumentDelayMs?'<img src="/slow-challenge.png">':'')+
        '<script>'+(imageDelayMs?'setTimeout(()=>document.querySelectorAll("img.img").forEach(i=>i.src=i.dataset.src),'+imageDelayMs+');':'')+
        'document.querySelectorAll(".img-wrapper").forEach((w,i)=>w.onclick=()=>{'+(failSelectionOnce&&generation===1?'if(i===3)return;':'')+'w.classList.toggle("selected");});document.querySelector("#submit-btn").onclick=function(){if(this.disabled)return;this.disabled=true;const f=document.createElement("form");f.method="POST";f.action="/__verify/submit";const i=document.createElement("input");i.name="ct";i.value=[...document.querySelectorAll(".selected img")].map(x=>x.dataset.id).join(",");f.append(i);document.body.append(f);f.submit();};</script>');return;
    }
    if(req.url==='/'){res.end((rootLooksReady?'<div id="app"></div><script>document.querySelector("#app").__vue__={};</script>':'<!doctype html><p>Continue to mobile.</p>')+(rootDelayMs?'<img src="/slow-root.png">':''));return;}
    if(req.url.startsWith('/mobile/'))mobileRequests.push(Date.now());
    res.end('<!doctype html><div id="app"></div><script>document.querySelector("#app").__vue__={$store:{getters:{"user/loginStatus":true}}};localStorage.setItem("token","PRIVATE_TOKEN");</script>'+(appDelayMs?'<img src="/slow-app.png">':''));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
  const context=await browser.newContext(),page=await context.newPage(),directory=await mkdtemp(join(tmpdir(),'mo5captcha-'));
  page.on('framenavigated',frame=>{if(frame===page.mainFrame()){navs.push(page.url());navEvents.push({url:page.url(),at:Date.now()});}});
  const reload=page.reload.bind(page);page.reload=options=>{reloads.push(options);return reload(options);};
  const session=withPolicy?await createSession(context,page,origin,{targetUrl:origin+'/mobile/#/lottery/48'}):null;
  const gate=createCaptchaGate({page,origin,waitingUrl:origin+'/mobile/#/lottery/48',reportDirectory:directory,pollMs:20,watcherPollMs:20,
    retryDelayMs,retryMaxDelayMs:Math.max(retryDelayMs,40),modelRetryMs:20,modelIdleMs,canAct:()=>allowed,log:message=>logs.push(message),
    classifierFactory:async()=>{factories++;if(typeof unavailable==='number'?factories<=unavailable:unavailable)throw Error('PRIVATE_CREDENTIAL');return {source:{model:'fixture'},
      async classify(_images,{signal}={}){calls++;
        if(failClassificationOnce&&calls===1)throw Object.assign(Error('PRIVATE_RUNTIME_ERROR'),{code:'ERR_DLOPEN_FAILED'});
        if(observeLoading)loadingChecks.push({at:Date.now(),state:await page.evaluate(()=>({complete:document.readyState==='complete',images:[...document.querySelectorAll('img.img')].every(i=>i.complete&&i.naturalWidth>0)}))});
        if(slowFirst&&calls===1)await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('STOPPED')),{once:true}));
        const value=clear();if(typeof uncertain==='number'?calls<=uncertain:uncertain)for(const p of value.passes)p.scores[0]=animals.map(([label])=>({label,score:label==='cat'?0.5:label==='pig'?0.35:0.15/11}));return value;},async dispose(){disposed=true;disposals++;}};}});
  if(session)session.captcha=gate;
  return {page,gate,posts,checks,navs,navEvents,reloads,loadingChecks,challengeLoads,mobileRequests,logs,origin,
    get rootLoadedAt(){return rootLoadedAt;},get appLoadedAt(){return appLoadedAt;},get factories(){return factories;},get calls(){return calls;},get disposed(){return disposed;},get disposals(){return disposals;},
    setAllowed(value){allowed=value;},
    setReject(value){reject=value;},async close(){await gate.stop();session?.navigation.stop();await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
test('a redirect to verify is solved without an explicit ensure call, then later episodes work again',{timeout:16000},async()=>{
  const f=await fixture();try{
    await f.page.goto(f.origin+'/mobile/#/lottery/48');await until(()=>f.gate.safe());
    assert.equal(f.factories,0);
    await f.page.goto(f.origin+'/__verify/check');assert.equal(f.gate.safe(),false);
    await until(()=>f.gate.safe(),7000);assert.equal(new URL(f.page.url()).hash,'#/');
    assert.equal(f.posts.length,1);assert.equal(f.posts[0],'nonce-1-1,nonce-1-3,nonce-1-5');
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe(),7000);
    assert.equal(f.posts.length,2);assert.equal(f.factories,1);assert.equal(f.calls,2);
    assert.equal(f.gate.snapshot().episodes.length,2);assert.ok(f.gate.snapshot().episodes.every(e=>e.automaticRequests===1));
    assert.ok(!JSON.stringify(f.gate.snapshot()).includes('PRIVATE_'));assert.ok(!JSON.stringify(f.gate.snapshot()).includes('nonce-'));
  }finally{await f.close();}assert.equal(f.disposed,true);
});
test('the recognition model is released on an idle application and reloads for a later verification',{timeout:16000},async()=>{
  const f=await fixture({modelIdleMs:80});try{
    await f.page.goto(f.origin+'/mobile/#/lottery/48');await until(()=>f.gate.safe());assert.equal(f.factories,0);
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe()&&f.gate.snapshot().model.state==='idle-released',8000);
    assert.equal(f.factories,1);assert.equal(f.disposals,1);assert.equal(f.gate.snapshot().model.releases,1);
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe(),7000);
    assert.equal(f.factories,2);assert.equal(f.posts.length,2);
  }finally{await f.close();}
});
test('uncertain images trigger F5 and recognition waits for the document and all six decoded pictures',{timeout:12000},async()=>{
  const f=await fixture({uncertain:1,challengeDocumentDelayMs:200,imageDelayMs:350,observeLoading:true});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe(),9000);
    assert.equal(f.calls,2);assert.equal(f.posts.length,1);assert.equal(f.reloads.length,1);
    assert.equal(f.reloads[0].waitUntil,'load');assert.equal(f.gate.snapshot().episodes[0].f5Reloads,1);
    assert.equal(f.challengeLoads.length,2);
    assert.ok(f.loadingChecks.every((v,i)=>v.state.complete&&v.state.images&&v.at>=f.challengeLoads[i]));
  }finally{await f.close();}
});
test('return to the old mobile link and home both wait for their documents to finish loading',{timeout:12000},async()=>{
  const f=await fixture({rootLooksReady:true,rootDelayMs:900,appDelayMs:500});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe(),9000);
    assert.ok(f.rootLoadedAt>0);assert.ok(f.appLoadedAt>0);
    assert.ok(f.mobileRequests[0]>=f.rootLoadedAt);
    const home=f.navEvents.find(e=>new URL(e.url).pathname==='/mobile/'&&new URL(e.url).hash==='#/');
    assert.ok(home.at>=f.appLoadedAt);assert.equal(f.posts.length,1);
  }finally{await f.close();}
});
test('F5 returning out of verification without a new submit still waits for load then restores mobile',{timeout:12000},async()=>{
  const f=await fixture({uncertain:true,clearOnRefresh:true,rootDelayMs:900});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe(),9000);
    assert.equal(f.calls,1);assert.equal(f.posts.length,0);assert.equal(f.reloads.length,1);
    assert.ok(f.mobileRequests[0]>=f.rootLoadedAt);assert.equal(new URL(f.page.url()).pathname,'/mobile/');
  }finally{await f.close();}
});
test('verification returning to a Vue page without mobile still restores chat then home',{timeout:10000},async()=>{
  const f=await fixture({rootLooksReady:true});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe(),7000);
    const chat=f.navs.findIndex(url=>new URL(url).pathname==='/mobile/'&&new URL(url).hash==='#/chatRoom?firstBackPath=%2Flottery%2F32');
    const home=f.navs.findIndex((url,i)=>i>chat&&new URL(url).pathname==='/mobile/'&&new URL(url).hash==='#/');
    assert.ok(chat>=0);assert.ok(home>chat);assert.equal(new URL(f.page.url()).pathname,'/mobile/');
    assert.equal(f.posts.length,1);assert.ok(f.gate.snapshot().episodes[0].chatRequestedAt);
    assert.ok(f.gate.snapshot().episodes[0].homeRequestedAt);
  }finally{await f.close();}
});
test('rejected submissions get fresh challenges until the application confirms success',{timeout:12000},async()=>{
  const f=await fixture({reject:2});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe(),9000);
    assert.equal(f.posts.length,3);assert.equal(f.calls,3);
    assert.equal(new Set(f.posts).size,3);assert.ok(f.gate.snapshot().episodes[0].challengeReloads>=2);
  }finally{await f.close();}
});
test('more than two uncertain challenges are replaced and startup waits for a confident accepted one',{timeout:12000},async()=>{
  const f=await fixture({uncertain:3});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.calls>=1);
    await f.gate.ensure({deadlineAt:Date.now()+30,waitForVerification:true});
    assert.equal(f.posts.length,1);assert.equal(f.calls,4);assert.equal(f.gate.safe(),true);
    assert.equal(f.posts[0],'nonce-4-1,nonce-4-3,nonce-4-5');assert.equal(f.gate.snapshot().episodes[0].retries,3);
  }finally{await f.close();}
});
test('unchanged challenges are never submitted twice and stopping cancels further retries',{timeout:10000},async()=>{
  const f=await fixture({reject:true,sticky:true});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.checks.length>=5);
    assert.equal(f.posts.length,1);assert.equal(f.calls,1);assert.equal(f.gate.safe(),false);
    await f.gate.stop();const checks=f.checks.length;await delay(200);assert.equal(f.checks.length,checks);assert.equal(f.posts.length,1);
  }finally{await f.close();}
});
test('Retry-After pauses new verification attempts until the server delay has elapsed',{timeout:12000},async()=>{
  const f=await fixture({rateLimit:true});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe(),9000);
    assert.equal(f.posts.length,1);assert.ok(f.checks[1]-f.checks[0]>=980);
  }finally{await f.close();}
});
test('retry navigation waits while an opening request is in progress',{timeout:12000},async()=>{
  const f=await fixture({uncertain:1});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.snapshot().episodes[0]?.retryReason==='uncertain-images');
    f.setAllowed(false);const count=f.checks.length;await delay(150);
    assert.equal(f.checks.length,count);assert.equal(f.posts.length,0);assert.equal(f.gate.safe(),false);
    f.setAllowed(true);await until(()=>f.gate.safe(),7000);assert.equal(f.posts.length,1);
  }finally{await f.close();}
});
test('a round deadline stays finite even when the background CAPTCHA retry loop continues',{timeout:10000},async()=>{
  const f=await fixture({uncertain:true});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.calls>=1);
    const started=Date.now();await assert.rejects(f.gate.ensure({deadlineAt:Date.now()+80}),/CAPTCHA_OR_APP_NOT_READY/);
    assert.ok(Date.now()-started<1000);assert.equal(f.posts.length,0);assert.equal(f.gate.safe(),false);
  }finally{await f.close();}
});
test('a manual image selection during retry waiting is preserved',{timeout:10000},async()=>{
  const f=await fixture({uncertain:true,retryDelayMs:200});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.snapshot().episodes[0]?.retryReason==='uncertain-images');
    f.setAllowed(false);await f.page.locator('.img-wrapper').first().click();const checks=f.checks.length;f.setAllowed(true);
    await until(()=>f.gate.snapshot().episodes[0]?.phase==='manual-required');await delay(100);
    assert.equal(f.checks.length,checks);assert.equal(f.posts.length,0);assert.equal(await f.page.locator('.img-wrapper.selected').count(),1);
  }finally{await f.close();}
});
test('missing model runtime retries automatically and never claims to be recognizing images',{timeout:10000},async()=>{
  const f=await fixture({unavailable:true});try{
    assert.equal(await f.gate.prepare(),false);await f.page.goto(f.origin+'/mobile/#/lottery/48');await until(()=>f.gate.safe());
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.factories>=3);
    assert.equal(f.posts.length,0);assert.equal(f.gate.safe(),false);assert.ok(!JSON.stringify(f.gate.snapshot()).includes('PRIVATE_'));
    assert.ok(!f.logs.some(message=>message.startsWith('Dang nhan dang anh:')));assert.equal(f.gate.snapshot().episodes[0].phase,'recognizer-recovering');
  }finally{await f.close();}
});
test('a recognizer becomes available after failed starts and completes verification without manual intervention',{timeout:10000},async()=>{
  const f=await fixture({unavailable:2});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe(),7000);
    assert.equal(f.factories,3);assert.equal(f.posts.length,1);assert.equal(f.calls,1);
  }finally{await f.close();}
});
test('an inference runtime error recovers the recognizer then retries a fresh challenge',{timeout:10000},async()=>{
  const f=await fixture({failClassificationOnce:true});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe(),7000);
    assert.equal(f.factories,2);assert.equal(f.calls,2);assert.equal(f.posts.length,1);assert.equal(f.disposals,1);
  }finally{await f.close();}
});
test('verification still works with the actual ketnoi media and navigation policy installed',{timeout:10000},async()=>{
  const f=await fixture({withPolicy:true});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe(),7000);
    assert.equal(f.posts.length,1);assert.equal(new URL(f.page.url()).hash,'#/');
  }finally{await f.close();}
});
test('scheduled navigation cancels an old inference before a new challenge is processed',{timeout:12000},async()=>{
  const f=await fixture({slowFirst:true});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.calls===1);
    const resume=await f.gate.pauseNavigation();await f.page.reload();assert.equal(f.posts.length,0);resume();
    await until(()=>f.gate.safe(),7000);assert.equal(f.posts.length,1);assert.equal(f.calls,2);
    assert.equal(f.posts[0],'nonce-2-1,nonce-2-3,nonce-2-5');
  }finally{await f.close();}
});
test('an unresponsive renderer cannot defeat the gate deadline or prevent shutdown',{timeout:7000},async()=>{
  const f=await fixture();try{
    await f.page.goto(f.origin+'/mobile/#/lottery/48');await until(()=>f.gate.safe());
    await f.page.goto(f.origin+'/__verify/check');
    const evaluate=f.page.evaluate.bind(f.page);f.page.evaluate=()=>new Promise(()=>{});
    const started=Date.now();await assert.rejects(f.gate.ensure({deadlineAt:Date.now()+80}),/CAPTCHA_OR_APP_NOT_READY/);
    assert.ok(Date.now()-started<1000);await f.gate.stop();f.page.evaluate=evaluate;
  }finally{await f.close();}
});

test('an incomplete automatic selection refreshes instead of mistaking its own partial clicks for manual input',{timeout:10000},async()=>{
  const f=await fixture({failSelectionOnce:true});try{
    await f.page.goto(f.origin+'/__verify/check');await until(()=>f.gate.safe(),7000);
    assert.equal(f.calls,2);assert.equal(f.posts.length,1);assert.equal(f.reloads.length,1);
    assert.equal(f.posts[0],'nonce-2-1,nonce-2-3,nonce-2-5');
    assert.ok(f.gate.snapshot().episodes[0].retries>=1);
    assert.ok(!f.logs.some(message=>message.includes('lua chon thu cong')));
  }finally{await f.close();}
});
