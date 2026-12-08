import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {warmChatAndHome} from '../src/dmsol-warm55-recovery/warmup-navigation.mjs';
import {createScheduledReload} from '../src/dmsol-warm55-recovery/legacy/scheduled-reload.mjs';
import {roundTimes} from '../src/dmsol-warm55-recovery/round-preparation.mjs';
import {nextSlot} from '../src/dmsol-warm55-recovery/core.mjs';
import {returnToWaiting} from '../src/dmsol-warm55-recovery/cli.mjs';

const slot = Date.parse('2030-01-01T19:00:00+07:00');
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

test('Hanoi schedule reloads at 18:55 and enters chat at 18:59:50 before the 19h slot', () => {
  const times = roundTimes(slot);
  assert.equal(times.reloadAt, Date.parse('2030-01-01T18:55:00+07:00'));
  assert.equal(times.enterChatAt, Date.parse('2030-01-01T18:59:50+07:00'));
  assert.equal(nextSlot(slot + 60000), slot + 2 * 3600000);
  assert.equal(nextSlot(slot + 2 * 3600000 + 60000), Date.parse('2030-01-02T11:00:00+07:00'));
});

test('warmup mounts chat, visits the real homepage, checks it, then waits in lottery48 without clicking', async t => {
  const f = await fixture(t);
  const report = await warmChatAndHome(f.session, {latestAt: Date.now() + 5000, mark: f.mark});
  assert.equal(report.state, 'completed');
  assert.equal(report.roomReady, true); assert.equal(report.connectionObserved, true);
  assert.deepEqual(await f.page.evaluate(() => window.visits), ['/lottery/48', '/chatRoom', '/', '/lottery/48']);
  assert.deepEqual(f.checks.map(hash => hash.split('?')[0]), ['#/lottery/48', '#/chatRoom', '#/']);
  assert.deepEqual(f.marks, ['warm-chat-requested', 'warm-chat-entered', 'warm-home-requested', 'warm-home-checked', 'warm-waiting-entered']);
  assert.equal(await f.page.evaluate(() => window.clicks), 0);
  assert.equal(f.reloads, 1);
});

test('an unmounted room is recorded as unconfirmed rather than announced as ready', async t => {
  const f = await fixture(t, {mounted: false});
  const report = await warmChatAndHome(f.session, {latestAt: Date.now() + 5000, roomTimeoutMs: 200, mark: f.mark});
  assert.equal(report.state, 'chat-unconfirmed');
  assert.equal(report.roomReady, false); assert.equal(report.connectionObserved, false);
  assert.ok(f.marks.includes('warm-chat-unconfirmed'));
  assert.equal(new URL(f.page.url()).hash, '#/lottery/48');
});

test('warmup waits for the existing verification gate at home before returning to lottery48', async t => {
  let release, homeReached;
  const blocked = new Promise(resolve => { homeReached = resolve; });
  const f = await fixture(t, {gate: async (session, {deadlineAt}) => {
    if (new URL(session.page.url()).hash !== '#/') return;
    assert.ok(deadlineAt > Date.now()); homeReached();
    await new Promise(resolve => { release = resolve; });
  }});
  let completed = false;
  const pending = warmChatAndHome(f.session, {latestAt: Date.now() + 5000}).then(value => { completed = true; return value; });
  await blocked;
  assert.equal(completed, false); assert.equal(new URL(f.page.url()).hash, '#/');
  release();
  assert.equal((await pending).state, 'completed');
  assert.equal(new URL(f.page.url()).hash, '#/lottery/48');
});

test('an unresolved verification check leaves the page in place and reports not-ready', async t => {
  const f = await fixture(t, {gate: async session => {
    if (new URL(session.page.url()).hash === '#/') throw Error('CAPTCHA_OR_APP_NOT_READY');
  }});
  const report = await warmChatAndHome(f.session, {latestAt: Date.now() + 5000});
  assert.equal(report.state, 'not-ready'); assert.equal(report.failure, 'CAPTCHA_OR_APP_NOT_READY');
  assert.equal(report.waitingAt, null); assert.equal(new URL(f.page.url()).hash, '#/');
});

test('entering quiet mode cancels unfinished warmup and prevents late navigation away from chat', async t => {
  let release, reached;
  const waiting = new Promise(resolve => { reached = resolve; });
  const f = await fixture(t, {gate: async session => {
    if (!new URL(session.page.url()).hash.startsWith('#/chatRoom')) return;
    reached(); await new Promise(resolve => { release = resolve; });
  }});
  const pending = warmChatAndHome(f.session, {latestAt: Date.now() + 5000});
  await waiting;
  f.session.quietMode = true;
  await f.page.evaluate(() => { window.__dmsolQuietMode = true; location.hash = '#/chatRoom'; });
  release();
  const report = await pending;
  assert.equal(report.state, 'interrupted'); assert.equal(report.homeRequestedAt, null);
  assert.equal(new URL(f.page.url()).hash, '#/chatRoom');
});

test('the scheduled minute55 refresh executes once and completes the chat-home-lottery cycle', async t => {
  const f = await fixture(t, {now: slot - 300000 - 1200});
  const reload = createScheduledReload(f.session, {startAt: slot, enterAt: slot - 10000, pollMs: 20, mark: f.mark});
  assert.equal(reload.report.scheduledAt, new Date(slot - 300000).toISOString());
  await Promise.all([reload.run(), reload.run()]);
  assert.equal(reload.report.state, 'reloaded');
  assert.equal(reload.report.warmup.state, 'completed');
  assert.equal(f.reloads, 2); // initial navigation plus exactly one scheduled reload
  assert.deepEqual(await f.page.evaluate(() => window.visits), ['/lottery/48', '/chatRoom', '/', '/lottery/48']);
  assert.equal(await f.page.evaluate(() => window.clicks), 0);
});

test('starting after minute55 skips both catch-up reload and warmup', async t => {
  const f = await fixture(t, {now: slot - 100000});
  const reload = createScheduledReload(f.session, {startAt: slot, enterAt: slot - 10000});
  await reload.run();
  assert.equal(reload.report.state, 'skipped-missed');
  assert.equal(reload.report.warmup, null); assert.equal(f.reloads, 1);
  assert.deepEqual(await f.page.evaluate(() => window.visits), ['/lottery/48']);
});

test('after minute01 return checks verification/login and changes route without a full reload', async t => {
  const f = await fixture(t); f.session.fileLogin = {};
  await f.page.evaluate(() => { location.hash = '#/chatRoom'; });
  const report = await returnToWaiting(f.session);
  assert.equal(report.state, 'waiting-room'); assert.equal(report.reloaded, false);
  assert.equal(f.reloads, 1); assert.equal(new URL(f.page.url()).hash, '#/lottery/48');
  assert.equal(f.checks.at(-1), '#/chatRoom');
});

test('an expired warmup deadline never changes route or clicks a control', async t => {
  const f = await fixture(t);
  const report = await warmChatAndHome(f.session, {latestAt: Date.now() - 1});
  assert.equal(report.state, 'interrupted'); assert.equal(f.checks.length, 0);
  assert.deepEqual(await f.page.evaluate(() => window.visits), ['/lottery/48']);
  assert.equal(await f.page.evaluate(() => window.clicks), 0);
});
