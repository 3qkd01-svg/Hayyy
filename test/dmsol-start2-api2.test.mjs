import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {fixture} from './netfix-fixture.mjs';
import {createSession, runRound} from '../src/dmsol-lockfix/start2-api/api-session.mjs';
import {createQuietVerification} from '../src/dmsol-lockfix/quiet-verification.mjs';
import {run} from '../src/dmsol-lockfix/cli.mjs';
import {installVerify53Fixture} from './dmsol-verify53-fixture.mjs';

const slot = Date.parse('2030-01-01T12:00:00+07:00');
async function setup(t, options = {}) {
  const realNow = Date.now, offset = slot + 100 - realNow();
  t.mock.method(Date, 'now', () => realNow() + offset);
  const f = await fixture({sessionFactory: createSession, nativeApi: true,
    clockOffset: offset, replyCodes: [1, 1079], ...options});
  t.after(() => f.close());
  f.session.hourlySchedule = true;
  const gate = createQuietVerification({page: f.page, origin: f.session.origin,
    waitingUrl: f.session.origin + '/#/lottery/48',
    classifierFactory: async () => ({async dispose() {}, classify() { throw Error('No challenge is used'); }})});
  t.after(() => gate.stop()); f.session.captcha = gate;
  await gate.ensure({deadlineAt: Date.now() + 2000});
  return {f, run: options => runRound(f.session, {startAt: slot, endAt: Date.now() + 2200,
    leadMs: 100, log() {}, ...options})};
}

test('Start2 opens one actual chat ID with two concurrent API calls before any visible side widget', {timeout: 12000}, async t => {
  const s = await setup(t, {responseMs: 450}), reservations = [];
  const pending = s.run({reserve: async (...args) => { reservations.push(args); return true; }});
  await s.f.page.waitForFunction(() => location.hash === '#/chatRoom' && window.testSocket?.readyState === 1);
  assert.equal(await s.f.page.locator('.redBagAniBox').count(), 0);
  s.f.emit(8701);
  await s.f.page.waitForFunction(() => window.nativeRequests.length === 2, null, {timeout: 4000});
  s.f.emit(8701); s.f.emit(8702);
  const report = await pending;
  assert.deepEqual(s.f.claims.map(row => row.id), ['8701', '8701']);
  assert.deepEqual(reservations, [[slot, '8701']]);
  assert.equal(report.control.engine, 'START2-API2-RELOAD45');
  assert.equal(report.control.plannedAttempts, 2);
  assert.equal(report.api.maximum, 2);
  assert.equal(report.api.forwardedCount, 2);
  assert.equal(report.admittedCount, 2);
  assert.equal(report.idValidation.sourceVerified, true);
  assert.equal(report.idValidation.allSentIdsMatch, true);
  assert.equal(report.observation.redId, '8701');
  assert.equal(report.outcome, 'confirmed-success');
  assert.ok(Date.parse(report.requests[1].sentAt) < Date.parse(report.requests[0].sentAt) + report.requests[0].responseMs,
    'The second request must start while the first response is pending');
  assert.deepEqual(await s.f.page.evaluate(() => [window.cardClicks.length, window.nativeOpenClicks.length]), [0, 0]);
  assert.equal(report.control.uiOpenClicks, 0);
  assert.equal(s.f.documents, 1);
});

test('Start2 rejects direct, invalid, restricted and already-seen IDs before accepting a fresh chat ID', {timeout: 12000}, async t => {
  const s = await setup(t), known = new Set(['8703']);
  const pending = s.run({knownIds: known});
  await s.f.page.waitForFunction(() => location.hash === '#/chatRoom' && window.testSocket?.readyState === 1);
  s.f.session.active.event({red_id: 8704});
  s.f.emit(8703);
  s.f.emitData({red_id: 'bad-id'});
  s.f.emitData({red_id: 8705, limit_deposit: 1});
  await delay(150);
  assert.equal(s.f.claims.length, 0);
  s.f.emit(8706);
  const report = await pending;
  assert.deepEqual(s.f.claims.map(row => row.id), ['8706', '8706']);
  assert.equal(report.ignoredEvents.noLiveFrame, 1);
  assert.equal(report.ignoredEvents.invalidId, 1);
  assert.equal(report.ignoredEvents.ineligible, 1);
  assert.equal(report.ignoredEvents.knownId, 1);
  assert.ok(known.has('8703') && known.has('8706'));
});

test('Start2 retains reload cycles, sends from the restored document and stops F5 on a real signal', {timeout: 12000}, async t => {
  const s = await setup(t), steps = [];
  const pending = s.run({reloadIntervalMs: 400, log(step) {
    steps.push(step);
    if (step === 'cycle-chat-ready' && steps.filter(value => value === 'cycle-chat-ready').length === 2) s.f.emit(8707);
  }});
  const report = await pending;
  assert.equal(report.reloadCycle.cycles.length, 2, JSON.stringify(report.reloadCycle));
  assert.equal(report.reloadCycle.stopReason, 'chat-red-signal');
  assert.ok(report.reloadCycle.cycles.every(row => row.state === 'chat-ready' && row.loadedAt <= row.chatEnteredAt));
  assert.equal(report.api.forwardedCount, 2);
  assert.equal(report.requests.length, 2);
  assert.deepEqual(s.f.claims.map(row => row.id), ['8707', '8707']);
  assert.equal(s.f.documents, 3);
  assert.equal(report.outcome, 'confirmed-success');
  assert.ok(steps.includes('chat-red-signal'));
});

test('a mismatched native request ID never reaches the claim service', {timeout: 12000}, async t => {
  const s = await setup(t, {nativeClaimIdOverride: '99999'});
  const pending = s.run();
  await s.f.page.waitForFunction(() => location.hash === '#/chatRoom' && window.testSocket?.readyState === 1);
  s.f.emit(8708);
  const report = await pending;
  assert.equal(s.f.claims.length, 0);
  assert.equal(report.api.forwardedCount, 0);
  assert.ok(report.idValidation.blockedMismatches >= 1);
  assert.equal(report.outcome, 'blocked-request-id-mismatch');
});

test('HTTP200 with a rate-limit code is reported honestly and never creates a second batch', {timeout: 12000}, async t => {
  const s = await setup(t, {replyCodes: [1049, 1079]});
  const pending = s.run();
  await s.f.page.waitForFunction(() => location.hash === '#/chatRoom' && window.testSocket?.readyState === 1);
  s.f.emit(8709);
  await s.f.page.waitForFunction(() => window.nativeRequests.length === 2 && window.nativeRequests.every(row => row.readyState === 4));
  s.f.emit(8710); s.f.emit(8709);
  const report = await pending;
  assert.equal(s.f.claims.length, 2);
  assert.equal(report.rateLimit.detected, true);
  assert.equal(report.outcome, 'rate-limited');
  assert.deepEqual(report.successfulIds, []);
  assert.ok(report.requests.every(row => row.httpStatus === 200));
});

test('a persisted slot reservation prevents Start2 from submitting another batch', {timeout: 12000}, async t => {
  const s = await setup(t);
  const pending = s.run({reserve: async () => false});
  await s.f.page.waitForFunction(() => location.hash === '#/chatRoom' && window.testSocket?.readyState === 1);
  s.f.emit(8711);
  const report = await pending;
  assert.equal(s.f.claims.length, 0);
  assert.equal(report.api.state, 'already-reserved');
  assert.equal(report.endReason, 'round-or-id-already-dispatched');
});

test('start2.cmd chooses the API2 engine while retaining hourly eight-minute sessions', {timeout: 15000}, async t => {
  const base = await mkdtemp(join(tmpdir(), 'start2-api2-cli-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  await writeFile(join(base, 'dang-nhap.txt'), 'LocalTestUser7\nFixturePwd123\n');
  const realNow = Date.now, offset = slot + 240000 - realNow();
  t.mock.method(Date, 'now', () => realNow() + offset);
  const logs = [];
  for (const name of ['log', 'error']) t.mock.method(console, name, (...args) => logs.push(args.join(' ')));
  let stop, rounds = 0;
  const result = await run({base, hourlySchedule: true, eightMinuteRound: true, start2Api: true,
    io: {question: prompt => prompt.startsWith('Link HTTPS') ? Promise.resolve('') : new Promise(resolve => { stop = resolve; }), close() {}},
    assetPreparer: async () => {}, classifierFactory: async () => ({source: {model: 'fixture'}, async dispose() {}}),
    launch: async options => {
      assert.equal(options.channel, 'chrome');
      const browser = await chromium.launch({executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox']});
      t.after(() => browser.close());
      const original = browser.newContext.bind(browser);
      browser.newContext = async settings => { const context = await original(settings); await installVerify53Fixture(context); return context; };
      return browser;
    },
    roundRunner: async (session, options) => {
      rounds++;
      assert.equal(options.startAt, slot);
      assert.equal(options.endAt, slot + 480000);
      assert.equal(session.hourlySchedule, true);
      assert.equal(session.claimTransport, 'forward-once');
      assert.equal(session.uiBinding, undefined);
      const probe = await session.page.evaluate(key => ({dispatch: typeof window[key]?.dispatch, ...window[key]?.probe()}), session.burstKey);
      assert.equal(probe.dispatch, 'function'); assert.equal(probe.supported, true); assert.equal(probe.loggedIn, true);
      stop(''); return {outcome: 'not-attempted'};
    }});
  assert.equal(result.ok, true, logs.join('\n'));
  assert.equal(rounds, 1);
  const launcher = await readFile(new URL('../src/dmsol-lockfix/start2.cmd', import.meta.url), 'utf8');
  assert.ok(launcher.includes('--eight-minute-round --hourly-start2 --start2-api'));
  assert.equal(launcher.includes('--start2-ui'), false);
  assert.ok(logs.some(line => line.includes('toi da 2 API/cung ID')));
});
