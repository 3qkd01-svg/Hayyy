import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {installRedbagClicker} from '../src/dm-ui5/redbag-click.mjs';

async function fixture(t, {busyAfterFirst = false, sideVisible = true, knownIds = []} = {}) {
  const browser = await chromium.launch({executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox']});
  t.after(() => browser.close());
  const context = await browser.newContext();
  await context.route('**/*', route => route.fulfill({contentType: 'text/html', body: `<!doctype html><div id="app">
    <div class="redBagAniBox"><button class="aniBox">Side bag</button></div>
    <div id="modal" style="display:none"><button class="getRedPackImgCon">Open</button></div>
    <button class="redBag redBagPending">Chat card</button></div>`}));
  const page = await context.newPage();
  await page.goto('https://ui.fixture.invalid/mobile/#/chatRoom');
  await page.evaluate(({busyAfterFirst, sideVisible}) => {
    const app = document.querySelector('#app'), animation = app.querySelector('.redBagAniBox'), modal = app.querySelector('#modal');
    const room = {loginStatus: true, rbIsOpening: false, showGrabRedPack: false, showHasBeenObtained: false,
      showRedPackExpired: false, redPackDetail: {}, getChatGrabred() {}, $el: app, $children: []};
    app.__vue__ = room; animation.__vue__ = {redNotifyList: [{red_id: 17201, limit_deposit: 0, limit_turnover: 0}]};
    if (!sideVisible) animation.style.display = 'none';
    window.fixtureClicks = {redbag: 0, open: 0, chat: 0};
    app.querySelector('.aniBox').onclick = () => {
      window.fixtureClicks.redbag++; room.redPackDetail = animation.__vue__.redNotifyList[0];
      room.showGrabRedPack = true; modal.style.display = 'block';
    };
    app.querySelector('.getRedPackImgCon').onclick = () => {
      if (room.rbIsOpening) return;
      window.fixtureClicks.open++;
      if (busyAfterFirst) { room.rbIsOpening = true; app.querySelector('.getRedPackImgCon').classList.add('rbIsOpening'); }
    };
    app.querySelector('.redBagPending').onclick = () => { window.fixtureClicks.chat++; };
  }, {busyAfterFirst, sideVisible});
  let authorizations = 0;
  await context.exposeBinding('__fixtureAuthorize', () => { authorizations++; return true; });
  await page.evaluate(installRedbagClicker, {key: '__fixtureClicker', origin: 'https://ui.fixture.invalid',
    startAt: Date.now() - 1, endAt: Date.now() + 1500, binding: '__fixtureAuthorize', knownIds});
  return {page, get authorizations() { return authorizations; }};
}

test('visible side bag starts five UI attempts without chat packets or chat-card clicks', async t => {
  const f = await fixture(t);
  await f.page.waitForFunction(() => window.__fixtureClicker.snapshot().finished);
  const state = await f.page.evaluate(() => ({clicks: window.fixtureClicks, report: window.__fixtureClicker.snapshot()}));
  assert.deepEqual(state.clicks, {redbag: 1, open: 5, chat: 0});
  assert.equal(f.authorizations, 1);
  assert.equal(state.report.attempts.length, 5);
  for (let i = 1; i < 5; i++) assert.ok(state.report.attempts[i].actualOffsetMs - state.report.attempts[i - 1].actualOffsetMs >= 18);
});

test('the native busy flag stays locked: four later attempts are skipped', async t => {
  const f = await fixture(t, {busyAfterFirst: true});
  await f.page.waitForFunction(() => window.__fixtureClicker.snapshot().finished);
  const state = await f.page.evaluate(() => ({clicks: window.fixtureClicks, report: window.__fixtureClicker.snapshot(), busy: document.querySelector('#app').__vue__.rbIsOpening}));
  assert.deepEqual(state.clicks, {redbag: 1, open: 1, chat: 0});
  assert.equal(state.busy, true);
  assert.equal(state.report.attempts.filter(row => row.reason === 'site-busy').length, 4);
});

test('chat cards alone and known widget IDs do not start UI clicks', async t => {
  for (const options of [{sideVisible: false}, {knownIds: ['17201']}]) {
    const f = await fixture(t, options);
    await f.page.waitForFunction(() => window.__fixtureClicker.snapshot().finished);
    assert.deepEqual(await f.page.evaluate(() => window.fixtureClicks), {redbag: 0, open: 0, chat: 0});
    assert.equal(f.authorizations, 0);
  }
});
