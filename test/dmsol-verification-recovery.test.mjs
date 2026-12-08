import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {setTimeout as delay} from 'node:timers/promises';
import {watchVerification, verificationFailure} from '../src/dmsol-warm55-recovery/captcha/watcher.mjs';
import {createCaptchaGate} from '../src/dmsol-warm55-recovery/captcha-gate.mjs';

const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNqkAAAAASUVORK5CYII=';
const predictions=['dog','cat','pig','dog','cat','horse'].map(label=>[
  {label,score:0.96},{label:label==='dog'?'cat':'dog',score:0.01}
]);
async function until(check, timeout=6000) {
  const end=Date.now()+timeout;
  while(!check()){if(Date.now()>=end)throw Error('Fixture condition timeout');await delay(15);}
}
async function fixture(t,{classify,canAct=()=>true,retryDelayMs=40,useGate=false,factoryFailures=0}={}) {
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
  const context=await browser.newContext(),page=await context.newPage(),origin='https://verification.fixture.invalid';
  let generation=0,calls=0,factories=0,disposals=0;const posts=[],logs=[];
  await context.route('**/*',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(path==='/__verify/submit'){
      posts.push(new URLSearchParams(request.postData()).get('ct'));
      return route.fulfill({status:302,headers:{location:'/mobile/'},body:''});
    }
    if(path==='/mobile/')return route.fulfill({contentType:'text/html',body:'<!doctype html><div id="app"></div><script>document.querySelector("#app").__vue__={};</script>'});
    generation++;
    return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><h3>Chọn tất cả con vật Chó trong ảnh</h3><div class="imgs-container">'+Array.from({length:6},(_,i)=>'<div class="img-wrapper"><img class="img" src="'+png+'" data-id="batch-'+generation+'-'+i+'"></div>').join('')+'</div><button id="submit-btn">Xác nhận</button><script>document.querySelectorAll(".img-wrapper").forEach(el=>el.onclick=()=>el.classList.toggle("selected"));document.querySelector("#submit-btn").onclick=function(){if(this.disabled)return;this.disabled=true;const f=document.createElement("form");f.method="POST";f.action="/__verify/submit";const i=document.createElement("input");i.name="ct";i.value=[...document.querySelectorAll(".img-wrapper.selected img")].map(el=>el.dataset.id).join(",");f.append(i);document.body.append(f);f.submit();};</script>'});
  });
  const classifier={async classify(){calls++;return classify?classify({page,calls}):predictions;},async dispose(){disposals++;}};
  const settings={page,origin,retryDelayMs,retryMaxDelayMs:retryDelayMs,pollMs:10,canAct,log:line=>logs.push(line)};
  const watcher=useGate?null:watchVerification({...settings,retryChallenges:true,resumeUrl:origin+'/mobile/',classifier});
  const gate=useGate?createCaptchaGate({...settings,watcherPollMs:10,modelRetryMs:40,waitingUrl:origin+'/mobile/#/lottery/48',
    classifierFactory:async()=>{
      factories++;
      if(factories<=factoryFailures)throw Object.assign(Error('PRIVATE_RUNTIME_PATH'),{code:'ERR_DLOPEN_FAILED'});
      return {...classifier,source:{model:'fixture'}};
    }}):null;
  t.after(async()=>{await(watcher??gate).stop();await browser.close();});
  return {page,posts,watcher,gate,logs,open:()=>page.goto(origin+'/__verify/check'),get calls(){return calls;},get generations(){return generation;},
    get factories(){return factories;},get disposals(){return disposals;}};
}

test('a navigation error during classification retries a fresh challenge and completes verification',async t=>{
  const f=await fixture(t,{classify:({calls})=>{
    if(calls===1)throw Error('Execution context was destroyed; PRIVATE_URL_AND_PASSWORD');
    return predictions;
  }});
  await f.open();await until(()=>f.watcher.snapshot().cleared);
  const state=f.watcher.snapshot();
  assert.equal(f.posts.length,1);assert.equal(f.posts[0],'batch-2-0,batch-2-3');
  assert.equal(state.flowErrors,1);assert.equal(state.lastFlowError.code,'PAGE_CHANGED');
  assert.equal(state.lastFlowError.stage,'classifying');assert.equal(state.f5Reloads,1);
  assert.equal(state.automaticRequests,1);assert.equal(state.clearedBy,'program-submission');
  assert.equal(JSON.stringify(state).includes('PRIVATE_'),false);
  assert.equal(f.logs.join('\n').includes('thu cong tren Chrome'),false);
});

test('a failed second image click retries its own partial selection instead of treating it as a user selection',async t=>{
  const f=await fixture(t),locate=f.page.locator.bind(f.page);
  let failed=false;
  f.page.locator=(selector,...args)=>{
    const locator=locate(selector,...args);
    if(selector!=='.imgs-container .img-wrapper')return locator;
    const nth=locator.nth.bind(locator);
    locator.nth=index=>{
      const cell=nth(index);
      if(index===3&&!failed)cell.click=async()=>{failed=true;const error=Error('fixture click timeout');error.name='TimeoutError';throw error;};
      return cell;
    };
    return locator;
  };
  await f.open();await until(()=>f.watcher.snapshot().cleared);
  const state=f.watcher.snapshot();
  assert.equal(f.posts.length,1);assert.equal(f.posts[0],'batch-2-0,batch-2-3');
  assert.equal(state.lastFlowError.code,'FLOW_TIMEOUT');assert.equal(state.lastFlowError.stage,'selecting-images');
  assert.equal(state.f5Reloads,1);assert.equal(state.attempts,1);
  assert.equal(state.events.some(e=>e.kind==='user-selection-present'),false);
});

test('manual selections made during a failed classification are retained without F5 or submission',async t=>{
  const f=await fixture(t,{classify:async({page})=>{
    await page.locator('.imgs-container .img-wrapper').nth(1).click();
    throw Error('Execution context was destroyed in fixture');
  }});
  await f.open();await until(()=>f.watcher.snapshot().phase==='manual-required');await delay(100);
  assert.equal(f.generations,1);assert.equal(f.posts.length,0);
  assert.equal(await f.page.locator('.img-wrapper.selected').count(),1);
  assert.equal(f.watcher.snapshot().challengeReloads,0);
});

test('an ignored native image click triggers a fresh challenge instead of stopping with its own partial selection',async t=>{
  const f=await fixture(t),locate=f.page.locator.bind(f.page);let ignored=false;
  f.page.locator=(selector,...args)=>{
    const locator=locate(selector,...args);
    if(selector!=='.imgs-container .img-wrapper')return locator;
    const nth=locator.nth.bind(locator);
    locator.nth=index=>{
      const cell=nth(index);
      if(index===3&&!ignored)cell.click=async()=>{ignored=true;};
      return cell;
    };
    return locator;
  };
  await f.open();await until(()=>f.watcher.snapshot().cleared);
  const state=f.watcher.snapshot();assert.equal(f.posts.length,1);
  assert.equal(f.posts[0],'batch-2-0,batch-2-3');assert.equal(state.f5Reloads,1);
  assert.ok(state.events.some(event=>event.reason==='selection-not-confirmed'));
});

test('an unavailable inference runtime is diagnosed distinctly and is never retried by endlessly reloading',async t=>{
  const f=await fixture(t,{classify:()=>{const error=Error('PRIVATE_PATH');error.code='ERR_DLOPEN_FAILED';throw error;}});
  await f.open();await until(()=>f.watcher.snapshot().phase==='manual-required');await delay(120);
  const state=f.watcher.snapshot();
  assert.equal(state.lastFlowError.code,'MODEL_RUNTIME_UNAVAILABLE');assert.equal(state.lastFlowError.retryable,false);
  assert.equal(f.posts.length,0);assert.equal(f.calls,1);assert.equal(state.challengeReloads,0);
  assert.equal(JSON.stringify(state).includes('PRIVATE_PATH'),false);
  assert.ok(f.logs.some(line=>line.includes('Can sua runtime/model')));
});

test('an exception after the native confirmation went out does not produce a duplicate submission',async t=>{
  const f=await fixture(t),locate=f.page.locator.bind(f.page);
  f.page.locator=(selector,...args)=>{
    const locator=locate(selector,...args);
    if(selector==='#submit-btn'){
      const click=locator.click.bind(locator);
      locator.click=async options=>{await click(options);const error=Error('fixture timeout after navigation');error.name='TimeoutError';throw error;};
    }
    return locator;
  };
  await f.open();await until(()=>f.watcher.snapshot().cleared);await delay(100);
  assert.equal(f.posts.length,1);assert.equal(f.watcher.snapshot().automaticRequests,1);
  assert.equal(f.watcher.snapshot().challengeReloads,0);assert.equal(f.watcher.snapshot().attempts,1);
});

test('a suspended watcher does not reload or switch to manual when a pending inference is cancelled',async t=>{
  let active=true,release;
  const f=await fixture(t,{canAct:()=>active,classify:()=>new Promise((_,reject)=>{release=()=>reject(Error('STOPPED'));})});
  await f.open();await until(()=>f.calls===1);active=false;release();await delay(100);
  assert.equal(f.posts.length,0);assert.equal(f.watcher.snapshot().retries,0);
  assert.equal(f.watcher.snapshot().flowErrors,0);assert.notEqual(f.watcher.snapshot().phase,'manual-required');
});

test('failure diagnostics retain only allowlisted categories and never arbitrary exception text',()=>{
  assert.deepEqual(verificationFailure(Error('PRIVATE_URL_PASSWORD'),'classifying'),
    {code:'VERIFICATION_FLOW_ERROR',stage:'classifying',retryable:true});
  assert.equal(verificationFailure({code:'ECONNRESET'},'classifying').code,'TRANSIENT_NETWORK_ERROR');
  assert.equal(verificationFailure(Error('UNSUPPORTED_CHALLENGE_IMAGE'),'classifying').code,'IMAGE_DECODE_FAILED');
  assert.equal(verificationFailure(Error('MODEL_UNAVAILABLE'),'classifying').retryable,false);
});

test('the gate automatically retries a failed model startup and verifies once the model becomes available',async t=>{
  const f=await fixture(t,{useGate:true,factoryFailures:2});
  await f.open();await until(()=>f.gate.safe());
  assert.equal(f.factories,3);assert.equal(f.calls,1);assert.equal(f.posts.length,1);
  assert.equal(f.gate.snapshot().model.lastError,'ERR_DLOPEN_FAILED');
  assert.equal(f.gate.snapshot().model.state,'ready');
  assert.equal(JSON.stringify(f.gate.snapshot()).includes('PRIVATE_'),false);
});

test('an inference runtime fault disposes the broken provider, loads it again, and completes verification automatically',async t=>{
  const f=await fixture(t,{useGate:true,classify:({calls})=>{
    if(calls===1)throw Object.assign(Error('PRIVATE_INFERENCE_ERROR'),{code:'ERR_DLOPEN_FAILED'});
    return predictions;
  }});
  await f.open();await until(()=>f.gate.safe());
  assert.equal(f.factories,2);assert.equal(f.disposals,1);assert.equal(f.calls,2);assert.equal(f.posts.length,1);
  assert.equal(f.gate.snapshot().model.restarts,1);assert.equal(f.gate.snapshot().model.lastError,'ERR_DLOPEN_FAILED');
  assert.equal(f.logs.some(line=>line.includes('thu cong')),false);
});

test('when the model stays unavailable, retries are throttled and no images are clicked or falsely reported as recognized',async t=>{
  const f=await fixture(t,{useGate:true,factoryFailures:100});
  await f.open();await until(()=>f.factories>=3);
  assert.equal(f.calls,0);assert.equal(f.posts.length,0);assert.equal(f.gate.safe(),false);
  assert.equal(f.generations,1);assert.equal(await f.page.locator('.img-wrapper.selected').count(),0);
  assert.equal(f.logs.some(line=>line.startsWith('Dang nhan dang anh:')),false);
  assert.ok(f.gate.snapshot().model.nextAttemptAt||f.gate.snapshot().model.state==='loading');
});
