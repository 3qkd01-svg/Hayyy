import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './netfix-fixture.mjs';
import {createSession, runRound} from '../src/dmsol-lockfix/start2-ui-session.mjs';
import {createQuietVerification} from '../src/dmsol-lockfix/quiet-verification.mjs';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run} from '../src/dmsol-lockfix/cli.mjs';
import {installVip6Fixture} from './vip6-fixture.mjs';
import {createChatReloadCycle} from '../src/dmsol-lockfix/start2-reload.mjs';

const slot = Date.parse('2030-01-01T12:00:00+07:00');

test('the default reload grid starts 45 seconds after chat entry', () => {
  const anchorAt = slot - 10000;
  const cycle = createChatReloadCycle({page: {isClosed: () => false}}, {anchorAt, endAt: slot + 480000,
    cancelled: () => true, now: () => anchorAt});
  assert.equal(cycle.report.intervalMs, 45000);
  assert.equal(cycle.report.nextAt, Date.parse('2030-01-01T12:00:35+07:00'));
  assert.equal(cycle.report.anchorAt + 2 * cycle.report.intervalMs, Date.parse('2030-01-01T12:01:20+07:00'));
});

function installSideWidget({disabled = false, wrongId = false, afterLoads = Infinity, envelopeId = 8622} = {}) {
  const app = document.querySelector('#app');
  if (!app || document.querySelector('.redBagAniBox')) return;
  const side = document.createElement('div');
  side.className = 'redBagAniBox';
  side.innerHTML = '<button class="aniBox">Side bag</button>';
  side.__vue__ = {redNotifyList: []};
  window.sideClicks = 0;
  window.setSideId = id => { side.__vue__.redNotifyList = id ? [{red_id: id, limit_deposit: 0, limit_turnover: 0}] : []; };
  const loads = Number(localStorage.getItem('fixture-side-loads') ?? 0) + 1;
  localStorage.setItem('fixture-side-loads', String(loads));
  if (loads >= afterLoads) window.setSideId(envelopeId);
  side.querySelector('button').onclick = () => {
    const room = app.__vue__.$children[0];
    window.sideClicks++;
    room.redPackDetail = {...side.__vue__.redNotifyList[0], ...(wrongId ? {red_id: 99999} : {})};
    room.showGrabRedPack = true;
    document.querySelector('#modal').style.display = 'block';
    document.querySelector('.getRedPackImgCon').disabled = disabled;
  };
  app.append(side);
}

async function setup(t, options = {}) {
  const {sideOptions = {}, ...fixtureOptions} = options;
  const real = Date.now, offset = slot + 100 - real();
  t.mock.method(Date, 'now', () => real() + offset);
  const f = await fixture({sessionFactory: createSession, clockOffset: offset, replyCodes: [1], responseMs: 150, ...fixtureOptions});
  t.after(() => f.close());
  f.session.hourlySchedule = true;
  let apiCalls = 0;
  f.context.request.fetch = async () => { apiCalls++; throw Error('No background API requests in Start2 UI mode'); };
  await f.context.addInitScript(settings => addEventListener('DOMContentLoaded', () => {
    const app = document.querySelector('#app');
    if (app) window.__installSide(settings);
  }), sideOptions);
  // Keep this fixture initializer independent of the production clicker.
  await f.context.addInitScript({content: `window.__installSide = ${installSideWidget.toString()};`});
  await f.page.evaluate(installSideWidget, sideOptions);
  const origin = new URL(f.page.url()).origin;
  const gate = createQuietVerification({page: f.page, origin, waitingUrl: origin + '/#/lottery/48',
    classifierFactory: async () => ({classify() { throw Error('No challenge is used'); }, async dispose() {}})});
  f.session.captcha = gate;
  t.after(() => gate.stop());
  await gate.ensure({deadlineAt: Date.now() + 2000});
  const endAt = Date.now() + 3000;
  return {f, gate, apiCalls: () => apiCalls,
    run: options => runRound(f.session, {startAt: slot, endAt, leadMs: 100, reloadIntervalMs: 180, pollMs: 25, log() {}, ...options})};
}

test('two reload cycles restore the clicker, then one side/Open stops all further F5 calls', {timeout: 12000}, async t => {
  const s = await setup(t, {sideOptions: {afterLoads: 3}});
  let readyCycles = 0;
  const report = await s.run({log(step) {
    if (step === 'cycle-chat-ready') readyCycles++;
  }});
  assert.equal(readyCycles, 2, JSON.stringify(report.reloadCycle));
  assert.equal(report.reloadCycle.cycles.length, 2);
  assert.equal(report.reloadCycle.stopReason, 'redbag-observed');
  assert.equal(report.clicks.redbagClicks, 1);
  assert.equal(report.clicks.openClicks, 1);
  assert.equal(report.outcome, 'confirmed-success');
  assert.equal(report.control.directApiCalls, 0);
  assert.equal(report.requests.length, 1);
  assert.equal(s.f.claims.length, 1);
  assert.equal(s.f.claims[0].id, '8622');
  assert.equal(s.apiCalls(), 0);
  assert.equal(s.f.documents, 3);
  assert.ok(report.reloadCycle.cycles.every(row => row.loadedAt <= row.chatEnteredAt && row.state === 'chat-ready'));
  for (const row of report.reloadCycle.cycles) assert.equal((row.scheduledAt - report.reloadCycle.anchorAt) % 180, 0);
});

test('an already visible new envelope gets one side/Open and no scheduled F5', {timeout: 10000}, async t => {
  const s = await setup(t);
  await s.f.page.evaluate(() => window.setSideId(8623));
  const report = await s.run();
  assert.equal(report.clicks.redbagClicks, 1);
  assert.equal(report.clicks.openClicks, 1);
  assert.equal(s.f.claims.length, 1);
  assert.equal(s.f.documents, 1);
  assert.equal(report.reloadCycle?.cycles.length ?? 0, 0);
});

test('a real chat signal stops F5 while waiting for the matching visible widget', {timeout: 10000}, async t => {
  const s = await setup(t);
  const pending = s.run();
  await s.f.page.waitForFunction(() => location.hash === '#/chatRoom' && window.testSocket?.readyState === 1);
  s.f.emit(8629);
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(s.f.documents, 1);
  assert.equal(s.f.claims.length, 0);
  await s.f.page.evaluate(() => window.setSideId(8800));
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(s.f.claims.length, 0);
  await s.f.page.evaluate(() => window.setSideId(8629));
  const report = await pending;
  assert.equal(report.signal.redId, '8629');
  assert.equal(report.reloadCycle.stopReason, 'chat-red-signal');
  assert.equal(report.clicks.openClicks, 1);
  assert.equal(s.f.claims.length, 1);
  assert.equal(s.f.documents, 1);
});

test('a disabled Open stops reloads after selection and is never forced', {timeout: 10000}, async t => {
  const s = await setup(t);
  await s.f.page.evaluate(() => {
    const side = document.querySelector('.redBagAniBox .aniBox'), original = side.onclick;
    side.onclick = event => { original(event); document.querySelector('.getRedPackImgCon').disabled = true; };
    window.setSideId(8624);
  });
  const report = await s.run();
  assert.equal(report.clicks.redbagClicks, 1);
  assert.equal(report.clicks.openClicks, 0);
  assert.equal(s.f.claims.length, 0);
  assert.equal(s.f.documents, 1);
});

test('slow reloads finish before returning to chat and skip elapsed interval ticks', {timeout: 10000}, async t => {
  const s = await setup(t, {reloadDocumentDelayMs: 380});
  const report = await s.run({endAt: Date.now() + 1600});
  assert.ok(report.reloadCycle.cycles.length >= 1);
  assert.ok(report.reloadCycle.skippedTicks >= 1);
  assert.ok(s.f.documents <= 4);
  for (const row of report.reloadCycle.cycles) {
    if (row.chatEnteredAt) assert.ok(row.chatEnteredAt - row.reloadRequestedAt >= 350);
  }
  assert.equal(s.f.claims.length, 0);
});

test('a full document reload requires fresh application proof during quiet mode', {timeout: 10000}, async t => {
  const s = await setup(t);
  s.gate.suspend();
  assert.equal(s.gate.safe(), true);
  await s.f.page.reload({waitUntil: 'load'});
  assert.equal(s.gate.safe(), false);
  assert.equal(await s.gate.confirmLoadedApplication(), true);
  assert.equal(s.gate.safe(), true);
  await s.f.page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<div class="imgs-container">' + '<div class="img-wrapper"></div>'.repeat(6) + '</div><button id="submit-btn">Verify</button>');
  });
  // A second real document load invalidates the previous proof before testing
  // that a challenge DOM cannot become a newly accepted application page.
  s.f.page.emit('request', {resourceType: () => 'document', frame: () => s.f.page.mainFrame()});
  assert.equal(await s.gate.confirmLoadedApplication(), false);
  assert.equal(s.gate.safe(), false);
});

test('the Start2 CLI selects the native UI engine and does not install the five-request dispatcher', {timeout: 15000}, async t => {
  const base = await mkdtemp(join(tmpdir(), 'dmsol-start2-ui-cli-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  const real = Date.now, offset = slot + 240000 - real();
  t.mock.method(Date, 'now', () => real() + offset);
  const logs = [];
  t.mock.method(console, 'log', (...args) => logs.push(args.join(' ')));
  t.mock.method(console, 'error', (...args) => logs.push(args.join(' ')));
  let stop, fixtureState, uiReport;
  const result = await run({base, hourlySchedule: true, start2Ui: true,
    io: {question(prompt) { return prompt.startsWith('Link HTTPS') ? Promise.resolve('') : new Promise(resolve => { stop = resolve; }); }, close() {}},
    assetPreparer: async () => {},
    classifierFactory: async () => ({source: {model: 'fixture'}, async dispose() {}}),
    launch: async () => {
      const browser = await chromium.launch({executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox']});
      t.after(() => browser.close());
      const create = browser.newContext.bind(browser);
      browser.newContext = async settings => {
        const context = await create(settings);
        await context.addInitScript(offset => {const real = Date.now; Date.now = () => real() + offset;}, offset);
        fixtureState = await installVip6Fixture(context, {redId: '8628', applicationCode: 1});
        await context.route('**/__verify/**', route => route.fulfill({status: 302, headers: {location: '/mobile/'}, body: ''}));
        context.request.fetch = () => { throw Error('No background API calls'); };
        return context;
      };
      return browser;
    },
    roundRunner: async (session, options) => {
      assert.equal(session.claimTransport, 'native-xhr');
      const probe = await session.page.evaluate(key => ({mode: window[key].probe().mode, dispatch: typeof window[key].dispatch}), session.burstKey);
      assert.deepEqual(probe, {mode: 'native-ui', dispatch: 'undefined'});
      uiReport = await runRound(session, {...options, endAt: Date.now() + 1300});
      stop('');
      return uiReport;
    },
  });
  assert.equal(result.ok, true, logs.join('\n'));
  assert.equal(uiReport.control.mode, 'start2-side-redbag-ui');
  assert.equal(uiReport.control.directApiCalls, 0);
  assert.ok(uiReport.clicks, JSON.stringify(uiReport));
  assert.equal(uiReport.clicks.redbagClicks, 1);
  assert.equal(uiReport.clicks.openClicks, 1);
  assert.equal(uiReport.requests.length, 1);
  assert.equal(fixtureState.claims.length, 1);
  assert.equal(uiReport.outcome, 'confirmed-success');
});
