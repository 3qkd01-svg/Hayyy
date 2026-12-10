import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {chooseSlot, browserOpenAt, canPromoteTrial, waitForBrowserOpen} from '../src/dmsol-lockfix/start3/schedule.mjs';
import {run} from '../src/dmsol-lockfix/start3/cli.mjs';
import {createSession, runRound} from '../src/dmsol-lockfix/start3/api-session.mjs';
import {fixture} from './netfix-fixture.mjs';
import {installVerify53Fixture} from './dmsol-verify53-fixture.mjs';

const slot = Date.parse('2030-01-01T19:00:00+07:00');
const classifier = async () => ({source: {model: 'fixture'}, async dispose() {}});
function fakeClock(t, initial) {
  const realNow = Date.now;
  let offset = initial - realNow();
  t.mock.method(Date, 'now', () => realNow() + offset);
  return at => { offset = at - realNow(); };
}
function quietLogs(t) {
  const logs = [];
  for (const name of ['log', 'error']) t.mock.method(console, name, (...args) => logs.push(args.join(' ')));
  return logs;
}
async function testBase(t) {
  const base = await mkdtemp(join(tmpdir(), 'dmsol-start3-test-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  await writeFile(join(base, 'dang-nhap.txt'), 'LocalTestUser7\nFixturePwd123\n');
  return base;
}
async function fixtureBrowser(t, inspect = () => {}) {
  const browser = await chromium.launch({executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox']});
  t.after(() => browser.close());
  const original = browser.newContext.bind(browser);
  browser.newContext = async settings => {
    assert.equal(Object.hasOwn(settings, 'storageState'), false);
    assert.deepEqual(settings.viewport, {width: 500, height: 1200});
    const context = await original(settings);
    await installVerify53Fixture(context);
    await inspect(context, settings);
    return context;
  };
  return browser;
}

test('Start3 retains odd-hour slots, joins until minute01 and prepares at48', () => {
  assert.equal(browserOpenAt(slot), slot - 12 * 60000);
  assert.equal(chooseSlot(slot - 11 * 60000), slot);
  assert.equal(chooseSlot(slot + 59999), slot);
  assert.equal(chooseSlot(slot + 60000), slot + 7200000);
  assert.equal(chooseSlot(slot - 60000, slot), slot + 7200000);
  const last = Date.parse('2030-01-01T21:00:00+07:00');
  assert.equal(chooseSlot(last + 60000), Date.parse('2030-01-02T11:00:00+07:00'));
  assert.equal(canPromoteTrial(slot, slot - 11 * 60000 - 1), false);
  assert.equal(canPromoteTrial(slot, slot - 11 * 60000), true);
  assert.equal(canPromoteTrial(slot, slot + 59999), true);
  assert.equal(canPromoteTrial(slot, slot + 60000), false);
});

test('Start3 opening timer waits for48 and does not launch after cancellation', async () => {
  let now = slot - 12 * 60000 - 750;
  const result = await waitForBrowserOpen({startAt: slot, now: () => now, sleep: async ms => { now += ms; }});
  assert.equal(result.scheduledAt, slot - 12 * 60000);
  assert.equal(result.requestedAt, result.scheduledAt);
  assert.equal(result.state, 'opening-on-schedule');
  assert.equal((await waitForBrowserOpen({startAt: slot, now: () => now, cancelled: () => true})).state, 'stopped');
});

test('Start3 reloads twice, then forwards only ten requests for one actual live ID', {timeout: 15000}, async t => {
  const setTime = fakeClock(t, slot - 5000);
  const offset = Date.now() - new Date().getTime();
  const f = await fixture({sessionFactory: createSession, nativeApi: true, clockOffset: offset,
    replyCodes: [1079, 1, 1079], responseMs: 30});
  t.after(() => f.close());
  const reservations = [], pending = runRound(f.session, {startAt: slot, endAt: slot + 60000,
    leadMs: 100, reloadLeadTimesMs: [3500, 1500], pollMs: 25, log() {},
    reserve: async (...args) => { reservations.push(args); return true; }});
  await f.page.waitForFunction(() => location.hash === '#/chatRoom', null, {timeout: 6500});
  while (Date.now() < slot + 50) await delay(20);
  f.emit(27001);
  await f.page.waitForFunction(() => window.nativeRequests.length === 10 && window.nativeRequests.every(r => r.readyState === 4), null, {timeout: 4000});
  f.emit(27001); f.emit(27002);
  await delay(100);
  assert.equal(f.claims.length, 10);
  assert.deepEqual(f.claims.map(item => item.id), Array(10).fill('27001'));
  assert.deepEqual(reservations, [[slot, '27001']]);
  setTime(slot + 60000);
  const report = await pending;
  assert.equal(report.api.maximum, 10);
  assert.equal(report.control.engine, 'START3-NATIVE-10');
  assert.equal(report.control.plannedAttempts, 10);
  assert.equal(report.admittedCount, 10);
  assert.equal(report.api.forwardedCount, 10);
  assert.equal(report.outcome, 'confirmed-success');
  assert.equal(report.requests.filter(row => row.applicationCode === 1).length, 1);
  assert.equal(report.idValidation.allSentIdsMatch, true);
  assert.equal(report.quiet.periodicDiagnostics, false);
  assert.deepEqual(report.preRunReload.reloads.map(row => row.state), ['reloaded', 'reloaded']);
  assert.equal(f.documents, 3);
  assert.ok(report.preRunReload.reloads.every(row => Date.parse(row.requestedAt) < report.quiet.enteredAt));
});

test('Start3 HTTP200 without application code1 is not marked successful', {timeout: 12000}, async t => {
  const setTime = fakeClock(t, slot - 3500);
  const f = await fixture({sessionFactory: createSession, nativeApi: true,
    clockOffset: Date.now() - new Date().getTime(), replyCodes: [1079, 1079, 1079]});
  t.after(() => f.close());
  const pending = runRound(f.session, {startAt: slot, endAt: slot + 60000, leadMs: 300, pollMs: 25, log() {}});
  await f.page.waitForFunction(() => location.hash === '#/chatRoom', null, {timeout: 5000});
  while (Date.now() < slot + 50) await delay(20);
  f.emit(27003);
  await f.page.waitForFunction(() => window.nativeRequests.length === 10 && window.nativeRequests.every(r => r.readyState === 4), null, {timeout: 4000});
  setTime(slot + 60000);
  const report = await pending;
  assert.equal(report.outcome, 'not-confirmed');
  assert.deepEqual(report.successfulIds, []);
  assert.ok(report.requests.every(row => row.httpStatus === 200));
  assert.deepEqual(report.preRunReload.reloads.map(row => row.state), ['skipped-missed', 'skipped-missed']);
  assert.equal(f.documents, 1);
});

test('Start3 dispatches at most ten concurrently and does not repeat a rate-limited batch', {timeout: 15000}, async t => {
  const setTime = fakeClock(t, slot - 3500);
  const f = await fixture({sessionFactory: createSession, nativeApi: true,
    clockOffset: Date.now() - new Date().getTime(), responseMs: 450,
    replyCodes: [...Array(9).fill(1049), 1010]});
  t.after(() => f.close());
  const reserved = [];
  const pending = runRound(f.session, {startAt: slot, endAt: slot + 60000, leadMs: 300, pollMs: 25, log() {},
    reserve: async (...args) => { reserved.push(args); return true; }});
  await f.page.waitForFunction(() => location.hash === '#/chatRoom', null, {timeout: 5000});
  while (Date.now() < slot + 50) await delay(20);
  f.emit(27004);
  await f.page.waitForFunction(() => window.nativeRequests.length === 10, null, {timeout: 4000});
  f.emit(27004); f.emit(27005);
  await f.page.waitForFunction(() => window.nativeRequests.every(r => r.readyState === 4), null, {timeout: 4000});
  await delay(100);
  assert.equal(f.claims.length, 10);
  assert.deepEqual(f.claims.map(row => row.id), Array(10).fill('27004'));
  assert.deepEqual(reserved, [[slot, '27004']]);
  setTime(slot + 60000);
  const report = await pending;
  assert.equal(report.admittedCount, 10);
  assert.equal(report.api.forwardedCount, 10);
  assert.equal(report.requests.length, 10);
  assert.equal(report.rateLimit.detected, true);
  assert.equal(report.outcome, 'rate-limited');
  assert.deepEqual(report.successfulIds, []);
  const firstResponse = Math.min(...report.requests.map(row => Date.parse(row.sentAt) + row.responseMs));
  assert.ok(report.requests.every(row => Date.parse(row.sentAt) < firstResponse),
    'All ten requests should start before any reply is received');
});

test('one code1 wins over nine rate-limit replies and reports success before the window closes', {timeout: 15000}, async t => {
  const setTime = fakeClock(t, slot - 3500), logs = [];
  const f = await fixture({sessionFactory: createSession, nativeApi: true,
    clockOffset: Date.now() - new Date().getTime(),
    replyCodes: [...Array(9).fill(1049), 1], replyDelays: [...Array(9).fill(120), 450]});
  t.after(() => f.close());
  const pending = runRound(f.session, {startAt: slot, endAt: slot + 60000, leadMs: 300, pollMs: 25,
    log: message => logs.push(message)});
  await f.page.waitForFunction(() => location.hash === '#/chatRoom', null, {timeout: 5000});
  while (Date.now() < slot + 50) await delay(20);
  f.emit(27006);
  await f.page.waitForFunction(() => window.nativeRequests.length === 10 && window.nativeRequests.every(r => r.readyState === 4), null, {timeout: 4000});
  const logDeadline = performance.now() + 2000;
  while (!logs.some(line => line.includes('THANH CONG')) && performance.now() < logDeadline) await delay(10);
  assert.equal(logs.filter(line => line.includes('THANH CONG')).length, 1);
  assert.ok(Date.now() < slot + 60000);
  assert.equal(f.claims.length, 10);
  setTime(slot + 60000);
  const report = await pending;
  assert.equal(report.rateLimit.detected, true);
  assert.equal(report.requests.filter(row => row.applicationCode === 1).length, 1);
  assert.equal(report.outcome, 'confirmed-success');
  assert.deepEqual(report.successfulIds, ['27006']);
});

test('Start3 logs in again for each fresh context and leaves old-mode files intact', {timeout: 22000}, async t => {
  const base = await testBase(t), logs = quietLogs(t);
  await mkdir(join(base, 'cookie-tai-khoan'));
  const oldSession = '{"oldModeOnly":"keep this file unchanged"}\n';
  await writeFile(join(base, 'cookie-tai-khoan/session.json'), oldSession);
  await writeFile(join(base, 'proxy.txt'), 'proxy.fixture.invalid:3128:ProxyUser1:ProxyPwd1\n');
  const setTime = fakeClock(t, slot - 12 * 60000), browsers = [], slots = [];
  let stop;
  const result = await run({base, firstStartAt: slot, startupTrial: false,
    io: {question: prompt => prompt.startsWith('Link HTTPS') ? Promise.resolve('') : new Promise(resolve => { stop = resolve; }), close() {}},
    assetPreparer: async () => {}, classifierFactory: classifier, loginTimeoutMs: 4000, captchaTimeoutMs: 3000,
    waitForOpen: async ({startAt}) => {
      assert.ok(browsers.every(browser => !browser.isConnected()));
      if (slots.length === 2) { stop(''); return {state: 'stopped'}; }
      setTime(startAt - 12 * 60000);
      return {state: 'opening-on-schedule', scheduledAt: startAt - 12 * 60000};
    },
    launch: async options => {
      assert.equal(options.channel, 'chrome');
      assert.deepEqual(options.proxy, {server: 'http://proxy.fixture.invalid:3128',
        username: browsers.length === 0 ? 'ProxyUser1' : 'ProxyUser2', password: browsers.length === 0 ? 'ProxyPwd1' : 'ProxyPwd2'});
      const browser = await fixtureBrowser(t, async context => assert.deepEqual(await context.cookies(), []));
      browsers.push(browser); return browser;
    },
    roundRunner: async (session, {startAt, endAt}) => {
      slots.push(startAt);
      assert.equal(endAt, startAt + 60000);
      assert.equal(await session.page.evaluate(() => window.fixtureSubmits), 1);
      assert.equal(await session.page.evaluate(() => localStorage.getItem('previous-start3-marker')), null);
      await session.page.evaluate(() => localStorage.setItem('previous-start3-marker', '1'));
      await session.context.addCookies([{name: 'start3marker', value: '1', url: session.origin}]);
      await writeFile(join(base, 'proxy.txt'), 'proxy.fixture.invalid:3128:ProxyUser2:ProxyPwd2\n');
      assert.equal(session.persistence, undefined);
      setTime(endAt); return {outcome: 'not-attempted'};
    }});
  assert.equal(result.ok, true, logs.join('\n'));
  assert.deepEqual(slots, [slot, slot + 7200000]);
  assert.equal(browsers.length, 2);
  assert.ok(browsers.every(browser => !browser.isConnected()));
  assert.equal(await readFile(join(base, 'cookie-tai-khoan/session.json'), 'utf8'), oldSession);
  assert.equal(await readFile(join(base, 'dang-nhap.txt'), 'utf8'), 'LocalTestUser7\nFixturePwd123\n');
  const reports = (await readdir(join(base, 'reports'))).filter(name => /^start3-\d/.test(name));
  assert.equal(reports.length, 2);
  for (const name of reports) {
    const text = await readFile(join(base, 'reports', name), 'utf8'), report = JSON.parse(text);
    assert.equal(text.includes('FixturePwd123'), false);
    assert.equal(text.includes('ProxyPwd'), false);
    assert.equal(text.includes('ProxyUser'), false);
    assert.equal(text.includes('proxy.fixture.invalid'), false);
    assert.deepEqual(report.proxy, {enabled: true, source: 'proxy.txt', protocol: 'http', authenticated: true});
    assert.equal(report.browserData.sessionDiscarded, true);
    assert.equal(report.browserData.restoredState, false);
    assert.equal(report.browserData.savedState, false);
    assert.equal(report.postRound.state, 'browser-closed');
  }
  assert.equal((await readdir(join(base, 'private'))).some(name => name.endsWith('.lock')), false);
});

for (const during of ['preparation', 'trial']) test('Start3 promotes a first check crossing49 during ' + during, {timeout: 15000}, async t => {
  const base = await testBase(t), logs = quietLogs(t);
  const setTime = fakeClock(t, slot - 12 * 60000), browsers = [];
  let stop, trials = 0, rounds = 0, waits = 0;
  const result = await run({base, firstStartAt: slot, trialGapMs: 0,
    io: {question: prompt => prompt.startsWith('Link HTTPS') ? Promise.resolve('') : new Promise(resolve => { stop = resolve; }), close() {}},
    assetPreparer: async () => {}, loginTimeoutMs: 4000, captchaTimeoutMs: 3000,
    classifierFactory: async () => { if (during === 'preparation') setTime(slot - 11 * 60000); return classifier(); },
    launch: async () => { const browser = await fixtureBrowser(t); browsers.push(browser); return browser; },
    waitForOpen: async ({startAt}) => { waits++; assert.equal(startAt, slot + 7200000); stop(''); return {state: 'stopped'}; },
    trialRunner: async () => { trials++; setTime(slot - 11 * 60000); return {trialOnly: true, outcome: 'trial-passed'}; },
    roundRunner: async (_session, {startAt, endAt}) => { rounds++; assert.equal(startAt, slot); setTime(endAt); return {outcome: 'not-attempted'}; }});
  assert.equal(result.ok, true, logs.join('\n'));
  assert.equal(trials, during === 'trial' ? 1 : 0);
  assert.equal(rounds, 1); assert.equal(waits, 1); assert.equal(browsers.length, 1);
  const name = (await readdir(join(base, 'reports'))).find(name => /^start3-\d/.test(name));
  const report = JSON.parse(await readFile(join(base, 'reports', name), 'utf8'));
  assert.equal(report.trialOnly, false);
  assert.equal(report.browserSchedule.mode, 'start3-initial-check-promoted');
  assert.equal(report.browserData.sessionDiscarded, true);
});

test('Enter stops Start3 during a real slot and releases its browser and locks', {timeout: 15000}, async t => {
  const base = await testBase(t), logs = quietLogs(t);
  fakeClock(t, slot - 10 * 60000);
  let stop, browser;
  const result = await run({base, firstStartAt: slot, startupTrial: false,
    io: {question: prompt => prompt.startsWith('Link HTTPS') ? Promise.resolve('') : new Promise(resolve => { stop = resolve; }), close() {}},
    assetPreparer: async () => {}, classifierFactory: classifier, loginTimeoutMs: 4000, captchaTimeoutMs: 3000,
    waitForOpen: async () => ({state: 'opening-late'}),
    launch: async () => browser = await fixtureBrowser(t),
    roundRunner: async (_session, {cancelled}) => { stop(''); while (!cancelled()) await delay(5); return {outcome: 'not-attempted', endReason: 'user-stopped'}; }});
  assert.equal(result.ok, true, logs.join('\n'));
  assert.equal(browser.isConnected(), false);
  assert.equal((await readdir(join(base, 'private'))).some(name => name.endsWith('.lock')), false);
  const name = (await readdir(join(base, 'reports'))).find(name => /^start3-\d/.test(name));
  const report = JSON.parse(await readFile(join(base, 'reports', name), 'utf8'));
  assert.equal(report.endReason, 'user-stopped');
  assert.equal(report.browserData.sessionDiscarded, true);
});

test('the actual initial trial checks login and API availability without opening a real envelope', {timeout: 15000}, async t => {
  const base = await testBase(t), logs = quietLogs(t);
  fakeClock(t, slot - 3600000);
  let stop, browser;
  const result = await run({base, firstStartAt: slot, trialGapMs: 20,
    io: {question: prompt => prompt.startsWith('Link HTTPS') ? Promise.resolve('') : new Promise(resolve => { stop = resolve; }), close() {}},
    assetPreparer: async () => {}, classifierFactory: classifier, loginTimeoutMs: 4000, captchaTimeoutMs: 3000,
    launch: async () => browser = await fixtureBrowser(t),
    waitForOpen: async () => { assert.equal(browser.isConnected(), false); stop(''); return {state: 'stopped'}; },
    roundRunner: async () => { throw Error('An off-window trial must not run a real round'); }});
  assert.equal(result.ok, true, logs.join('\n'));
  const name = (await readdir(join(base, 'reports'))).find(name => name.startsWith('start3-trial-'));
  const report = JSON.parse(await readFile(join(base, 'reports', name), 'utf8'));
  assert.equal(report.trialOnly, true);
  assert.equal(report.outcome, 'checks-completed');
  assert.equal(report.actualOpenRequests, 0);
  assert.equal(report.api.probe.supported, true);
  assert.equal(report.api.probe.loggedIn, true);
  assert.equal(report.control.maximumApiCalls, 0);
  assert.equal(report.browserData.sessionDiscarded, true);
});

test('invalid proxy configuration stops Start3 before browser launch and produces a redacted diagnostic', {timeout: 5000}, async t => {
  const base = await testBase(t), logs = quietLogs(t);
  fakeClock(t, slot - 10 * 60000);
  await writeFile(join(base, 'proxy.txt'), 'http://User7:PROXY_PRIVATE_VALUE@proxy.example:99999\n');
  let launches = 0;
  const result = await run({base, firstStartAt: slot, startupTrial: false,
    io: {question: prompt => prompt.startsWith('Link HTTPS') ? Promise.resolve('') : new Promise(() => {}), close() {}},
    assetPreparer: async () => {}, waitForOpen: async () => ({state: 'opening-late'}),
    launch: async () => { launches++; throw Error('Invalid proxy must not open a direct browser'); }});
  assert.equal(result.ok, false);
  assert.equal(launches, 0);
  const diagnostic = await readFile(join(base, 'reports/start3-startup-error.json'), 'utf8');
  assert.equal(JSON.parse(diagnostic).errorCode, 'PROXY_CONFIG_INVALID');
  assert.equal((diagnostic + logs.join('\n')).includes('PROXY_PRIVATE_VALUE'), false);
  assert.equal((await readdir(join(base, 'private'))).some(name => name.endsWith('.lock')), false);
});
