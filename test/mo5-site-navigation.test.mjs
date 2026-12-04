import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {createSiteNavigation} from '../src/mo5trong1-ketnoi/site-navigation.mjs';
import {installBrowserPolicy} from '../src/mo5trong1-ketnoi/browser-policy.mjs';

async function until(check,ms=4000){const end=Date.now()+ms;while(!await check()){if(Date.now()>end)throw Error('Condition deadline');await delay(20);}}
async function fixture({fallback=false,canRestore=()=>true}={}){
  let foreignHits=0,cachedHits=0,redirect=false;
  const foreign=http.createServer((_req,res)=>{foreignHits++;res.end('<!doctype html><title>foreign</title>');});
  await new Promise(r=>foreign.listen(0,'127.0.0.1',r));const outside='http://127.0.0.1:'+foreign.address().port;
  const server=http.createServer((req,res)=>{
    if(redirect||req.url.startsWith('/redirect')){res.writeHead(302,{Location:outside+'/?PRIVATE_QUERY'});res.end();return;}
    if(req.url==='/cached'){cachedHits++;res.setHeader('Cache-Control','max-age=3600');res.end('cached');return;}
    res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>original</title><div id="app"></div>');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
  const context=await browser.newContext(),page=await context.newPage();
  if(fallback)context.newCDPSession=async()=>{throw Error('Fixture no CDP');};
  const navigation=createSiteNavigation(context,page,origin,{targetUrl:origin+'/#/',restoreDelayMs:20,restoreCooldownMs:60,timeoutMs:500,canRestore,log:()=>{}});
  const policy=await installBrowserPolicy(context,page,{origin,skippedMedia:0,navigation});
  await page.goto(origin+'/#/');
  return {page,context,navigation,policy,origin,outside,get foreignHits(){return foreignHits;},get cachedHits(){return cachedHits;},
    redirect(){redirect=true;},async close(){navigation.stop();await browser.close();server.closeAllConnections();foreign.closeAllConnections();
      await Promise.all([new Promise(r=>server.close(r)),new Promise(r=>foreign.close(r))]);}};
}
for(const fallback of [false,true])test('blocks foreign main navigation and restores the configured site ('+(fallback?'fallback':'CDP')+')',{timeout:10000},async()=>{
  const f=await fixture({fallback});try{
    await f.page.evaluate(url=>{location.href=url;},f.outside+'/?PRIVATE_QUERY');
    await until(()=>f.navigation.snapshot().blockedMainNavigations>=1&&f.navigation.onTarget());
    assert.equal(f.foreignHits,0);assert.equal(f.navigation.failed(),false);
    assert.equal(f.navigation.snapshot().interception,fallback?'playwright':'cdp');
    assert.ok(!JSON.stringify(f.navigation.snapshot()).includes('PRIVATE_'));
  }finally{await f.close();}
});
test('blocks an external HTTP redirect without requesting its destination',{timeout:10000},async()=>{
  const f=await fixture();try{
    await f.page.goto(f.origin+'/redirect').catch(()=>{});
    await until(()=>f.navigation.snapshot().blockedMainNavigations>=1&&f.navigation.onTarget());
    assert.equal(f.foreignHits,0);assert.ok(f.navigation.snapshot().restoreAttempts<=2);
  }finally{await f.close();}
});
test('same-origin routes, verification iframes and the browser HTTP cache continue working',{timeout:10000},async()=>{
  const f=await fixture();try{
    await f.page.goto(f.origin+'/other#/chatRoom');
    await f.page.evaluate(async url=>{await new Promise(resolve=>{const frame=document.createElement('iframe');frame.onload=resolve;frame.src=url;document.body.append(frame);});},f.outside+'/verification');
    assert.equal(f.foreignHits,1);assert.equal(f.navigation.snapshot().blockedMainNavigations,0);
    await f.page.evaluate(async()=>{await fetch('/cached').then(r=>r.text());await fetch('/cached').then(r=>r.text());});
    assert.equal(f.cachedHits,1);assert.equal(f.policy.stats.httpCacheEnabled,true);
    await f.navigation.home();assert.equal(f.page.url(),f.origin+'/other#/');
  }finally{await f.close();}
});
test('closes an unsolicited popup while retaining the main page',{timeout:10000},async()=>{
  const f=await fixture();try{
    await f.page.evaluate(url=>{window.open(url,'_blank');},f.outside+'/?PRIVATE_QUERY');
    await until(()=>f.navigation.snapshot().popupsClosed===1&&f.context.pages().length===1);
    assert.equal(f.navigation.onTarget(),true);assert.ok(!JSON.stringify(f.navigation.snapshot()).includes('PRIVATE_'));
  }finally{await f.close();}
});
test('a link that continually redirects stops after two restoration attempts',{timeout:10000},async()=>{
  const f=await fixture();try{
    f.redirect();await f.page.reload().catch(()=>{});
    await until(()=>f.navigation.failed());const snapshot=f.navigation.snapshot();
    assert.equal(snapshot.restoreAttempts,2);assert.equal(snapshot.state,'blocked-needs-new-link');assert.equal(f.foreignHits,0);
    await delay(200);assert.equal(f.navigation.snapshot().restoreAttempts,2);
  }finally{await f.close();}
});
test('restoration waits during a pending claim instead of navigating away',{timeout:10000},async()=>{
  let allowed=false;const f=await fixture({canRestore:()=>allowed});try{
    // Simulate a navigation that bypassed interception; exercise the secondary watchdog.
    const original=f.navigation.allowDocument;f.navigation.allowDocument=()=>true;
    await f.page.goto(f.outside+'/?PRIVATE_QUERY');f.navigation.allowDocument=original;
    await delay(120);assert.equal(f.navigation.snapshot().restoreAttempts,0);
    allowed=true;await until(()=>f.navigation.onTarget());assert.equal(f.navigation.snapshot().restoreAttempts,1);
  }finally{await f.close();}
});
