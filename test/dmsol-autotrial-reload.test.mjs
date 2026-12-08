import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createScheduledReload} from '../src/dmsol-autotrial/legacy/scheduled-reload.mjs';
const slot=Date.parse('2030-01-01T19:00:00+07:00');
async function fixture(t, {now, loggedIn = true, mounted = true, gate} = {}) {
  const real = Date.now, offset = now === undefined ? 0 : now - real();
  if (now !== undefined) Date.now = () => real() + offset;
  const browser = await chromium.launch({executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox']});
  t.after(async () => { await browser.close(); Date.now = real; });
  const context = await browser.newContext(), page = await context.newPage();
  const origin = 'https://warm55.fixture.invalid', checks = [], marks = [];
  let reloads = 0;
  await context.route('**/*', route => {
    if (route.request().isNavigationRequest()) reloads++;
    return route.fulfill({contentType: 'text/html; charset=utf-8', body: `<!doctype html>
      <div id="app"><button id="redbag">Bag</button><button id="open">Open</button></div>
      <script>
        const realNow = Date.now.bind(Date); Date.now = () => realNow() + ${offset};
        const app = document.querySelector('#app');
        const root = app.__vue__ = {$store:{getters:{'user/loginStatus':${loggedIn}}}, $children:[], $route:{path:'/lottery/48'}};
        const room = {getChatGrabred(){}, redPackDetail:{}, loginStatus:true, $el:app};
        window.visits = []; window.clicks = 0;
        document.querySelectorAll('button').forEach(button => button.onclick = () => window.clicks++);
        function mount() {
          const path = location.hash.slice(1).split('?')[0] || '/';
          window.visits.push(path); root.$route.path = path;
          root.$children = ${mounted} && path === '/chatRoom' ? [room] : [];
        }
        addEventListener('hashchange', mount); mount();
      </script>`});
  });
  await page.goto(origin + '/mobile/?platfrom=app&device=native#/lottery/48');
  const session = {page, origin, quietMode: false, liveSockets: new Set(), lastFrame: 100,
    browserPolicy: {stopLoading: async () => true},
    healthy: () => mounted,
    captcha: {async ensure(options) {
      checks.push(new URL(page.url()).hash);
      await gate?.(session, options);
      return true;
    }, pauseNavigation: async () => () => {}, snapshot: () => ({ready: true})},
    navigation: {async home({latestAt = Infinity} = {}) {
      return page.evaluate(latestAt => {
        if (Date.now() >= latestAt || window.__dmsolQuietMode) return false;
        location.hash = '#/lottery/48'; return true;
      }, latestAt);
    }}
  };
  return {page, session, checks, marks, mark: step => marks.push(step), get reloads() { return reloads; }};
}

test('minute59 F5 occurs on lottery48 without a chat/home warmup',async t=>{
  const f=await fixture(t,{now:slot-60000-1200});
  await f.page.evaluate(()=>{location.hash='#/';});
  const reload=createScheduledReload(f.session,{startAt:slot,enterAt:slot-10000,pollMs:20,mark:f.mark});
  await reload.run();
  assert.equal(reload.report.scheduledAt,new Date(slot-60000).toISOString());
  assert.equal(reload.report.state,'reloaded');assert.equal(reload.report.routeAtReload,'#/lottery/48');
  assert.equal(reload.report.warmup,null);assert.equal(f.reloads,2);
  assert.deepEqual(await f.page.evaluate(()=>window.visits),['/lottery/48']);
  assert.equal(f.marks.includes('warm-chat-requested'),false);
});

test('a start after59 skips a catch-up F5 near the claim window',async t=>{
  const f=await fixture(t,{now:slot-20000});
  const reload=createScheduledReload(f.session,{startAt:slot,enterAt:slot-10000});await reload.run();
  assert.equal(reload.report.state,'skipped-missed');assert.equal(f.reloads,1);
});

test('verification still active at59 is not replaced by a reload of the wrong page',async t=>{
  const f=await fixture(t,{now:slot-60000-1200});f.session.navigation.home=async()=>false;
  const reload=createScheduledReload(f.session,{startAt:slot,enterAt:slot-10000,pollMs:20});await reload.run();
  assert.equal(reload.report.state,'application-not-ready');assert.equal(f.reloads,1);
});

test('quiet entry cancels the59 verification check before any delayed route change',async t=>{
  let reached,release;const waiting=new Promise(resolve=>{reached=resolve;});
  const f=await fixture(t,{now:slot-60000-1200,gate:async()=>{reached();await new Promise(resolve=>{release=resolve;});}});
  const reload=createScheduledReload(f.session,{startAt:slot,enterAt:slot-10000,pollMs:20,cancelled:()=>f.session.quietMode});
  const pending=reload.run().catch(error=>error.message);await waiting;
  f.session.quietMode=true;reload.stop();await f.page.evaluate(()=>{window.__dmsolQuietMode=true;location.hash='#/chatRoom';});release();
  await pending;assert.equal(reload.report.state,'interrupted');assert.equal(new URL(f.page.url()).hash,'#/chatRoom');
});

test('a delayed verification pause cannot trigger F5 after quiet mode has started',async t=>{
  let reached,release;const paused=new Promise(resolve=>{reached=resolve;});
  const f=await fixture(t,{now:slot-60000-1200});
  f.session.captcha.pauseNavigation=async()=>{reached();await new Promise(resolve=>{release=resolve;});return()=>{};};
  const reload=createScheduledReload(f.session,{startAt:slot,enterAt:slot-10000,pollMs:20,cancelled:()=>f.session.quietMode});
  const pending=reload.run().catch(error=>error.message);await paused;
  f.session.quietMode=true;reload.stop();await f.page.evaluate(()=>{window.__dmsolQuietMode=true;location.hash='#/chatRoom';});release();
  await pending;assert.equal(f.reloads,1);assert.equal(reload.report.state,'interrupted');
  assert.equal(new URL(f.page.url()).hash,'#/chatRoom');
});
