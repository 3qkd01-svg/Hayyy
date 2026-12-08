import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './netfix-fixture.mjs';
import {createSession, runRound} from '../src/dmsol-warm55-recovery/ui-session.mjs';

const slot = Date.parse('2030-01-01T19:00:00+07:00');
async function setup(t, settings = {}) {
  const real = Date.now, offset = slot - 1800 - real();
  Date.now = () => real() + offset;
  let f;
  try { f = await fixture({sessionFactory: createSession, nativeApi: true, clockOffset: offset,
    responseMs: 300, replyCodes: Array(5).fill(1079), ...settings}); }
  catch (error) { Date.now = real; throw error; }
  t.after(async () => { await f.close(); Date.now = real; });
  let apiCalls = 0;
  f.context.request.fetch = async () => { apiCalls++; throw Error('No direct API transport permitted in UI tests'); };
  return {f, get apiCalls() { return apiCalls; },
    run: options => runRound(f.session, {startAt: slot, endAt: slot + 1500, leadMs: 900, pollMs: 25, log: () => {}, ...options})};
}
async function sideWidget(f) {
  await f.page.waitForFunction(() => location.hash === '#/chatRoom', null, {timeout: 4000});
  await f.page.evaluate(() => {
    const app = document.querySelector('#app'), room = app.__vue__.$children[0];
    const side = document.createElement('div'); side.className = 'redBagAniBox';
    side.innerHTML = '<button class="aniBox">Side bag</button>';
    side.__vue__ = {redNotifyList: []}; window.sideClicks = 0;
    side.querySelector('button').onclick = () => {
      window.sideClicks++; room.redPackDetail = side.__vue__.redNotifyList[0];
      room.showGrabRedPack = true; document.querySelector('#modal').style.display = 'block';
    };
    app.appendChild(side);
    const delay = Math.max(1, window.fixtureSlot - Date.now() + 100);
    setTimeout(() => { side.__vue__.redNotifyList = [{red_id: 18001, limit_deposit: 0, limit_turnover: 0}]; }, delay);
  });
}
async function runWithWidget(t, settings, options) {
  const run = await setup(t, settings);
  await run.f.page.evaluate(slot => { window.fixtureSlot = slot; }, slot);
  const pending = run.run(options);
  await sideWidget(run.f);
  const report = await pending;
  return {...run, report};
}

test('UI-only, no chat packet: one redbag click produces exactly one native UI request even when the site stays enabled', {timeout: 12000}, async t => {
  const {f, apiCalls, report} = await runWithWidget(t, {nativeLock: false});
  assert.equal(f.claims.length, 1);
  assert.ok(f.claims.every(row => row.id === '18001'));
  assert.equal(report.clicks.redbagClicks, 1);
  assert.equal(report.clicks.openClicks, 1);
  assert.equal(report.idValidation.source, 'visible-side-redbag');
  assert.equal(report.idValidation.allSentIdsMatch, true);
  assert.equal(report.admittedCount, 1);
  assert.equal(report.transport.transport, 'browser-native-xhr');
  assert.equal(report.control.directApiCalls, 0);
  assert.equal(apiCalls, 0);
  assert.equal(await f.page.evaluate(key => typeof window[key], f.session.burstKey), 'undefined');
  assert.equal(await f.page.evaluate(() => window.cardClicks.length), 0);
  assert.equal(JSON.stringify(report).includes('PRIVATE_'), false);
});

test('a busy native UI sends one request without scheduling any further attempts', {timeout: 12000}, async t => {
  const {f, apiCalls, report} = await runWithWidget(t, {nativeLock: true, responseMs: 350});
  assert.equal(f.claims.length, 1);
  assert.equal(report.clicks.openClicks, 1);
  assert.equal(report.clicks.attempts.length, 1);
  assert.equal(report.admittedCount, 1);
  assert.equal(report.requests.length, 1);
  assert.equal(apiCalls, 0);
});

test('chat packets and chat cards without the side widget never authorize a claim', {timeout: 12000}, async t => {
  const run = await setup(t);
  const timer = setTimeout(() => run.f.emit(18001), Math.max(1, slot - Date.now() + 100));
  t.after(() => clearTimeout(timer));
  const report = await run.run();
  assert.equal(run.f.claims.length, 0);
  assert.equal(report.observation, null);
  assert.equal(report.outcome, 'not-attempted');
  assert.equal(report.endReason, 'no-visible-redbag');
});

test('a stored cooldown blocks the widget before any claim or API call', {timeout: 12000}, async t => {
  const run = await setup(t);
  run.f.session.claimBackoffUntil = slot + 60000;
  await run.f.page.evaluate(slot => { window.fixtureSlot = slot; }, slot);
  const pending = run.run(); await sideWidget(run.f);
  const report = await pending;
  assert.equal(run.f.claims.length, 0);
  assert.equal(report.rateLimit.detected, true);
  assert.equal(report.outcome, 'rate-limited');
  assert.equal(run.apiCalls, 0);
});

test('a failed durable reservation prevents the side click and all outgoing claims', {timeout: 12000}, async t => {
  const {f, report} = await runWithWidget(t, {}, {reserve: async () => { throw Error('PRIVATE_STORAGE_ERROR'); }});
  assert.equal(f.claims.length, 0);
  assert.equal(await f.page.evaluate(() => window.sideClicks), 0);
  assert.equal(report.endReason, 'reservation-write-failed');
  assert.equal(JSON.stringify(report).includes('PRIVATE_STORAGE_ERROR'), false);
});

test('a changed outgoing ID is blocked instead of sending a claim for another envelope', {timeout: 12000}, async t => {
  const run = await setup(t, {nativeLock: false});
  await run.f.page.evaluate(slot => {
    window.fixtureSlot = slot;
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (body) {
      try { const data = JSON.parse(body); if (data.red_id) body = JSON.stringify({...data, red_id: 99999}); } catch {}
      return Reflect.apply(send, this, [body]);
    };
  }, slot);
  const pending = run.run(); await sideWidget(run.f);
  const report = await pending;
  assert.equal(run.f.claims.length, 0);
  assert.equal(report.admittedCount, 0);
  assert.ok(report.idValidation.blockedMismatches > 0);
  assert.equal(report.outcome, 'blocked-request-id-mismatch');
  assert.equal(report.endReason, 'request-id-mismatch');
});

test('HTTP429 retains Retry-After after the single click and sends no further batch', {timeout: 12000}, async t => {
  const {f, report} = await runWithWidget(t, {nativeLock: false, responseMs: 5,
    replyStatuses: Array(5).fill(429), replyCodes: Array(5).fill(1049), retryAfter: '120'});
  assert.equal(f.claims.length, 1);
  assert.equal(report.rateLimit.detected, true);
  assert.ok(f.session.claimBackoffUntil >= slot + 120000);
  assert.equal(report.outcome, 'rate-limited');
  const count = f.claims.length;
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(f.claims.length, count);
});

test('a delayed native send remains observable and records applicationCode 1 without a second click', {timeout: 12000}, async t => {
  const run = await setup(t, {replyCodes: [1], responseMs: 50, nativeLock: false});
  await run.f.page.evaluate(slot => {
    window.fixtureSlot = slot;
    const button = document.querySelector('.getRedPackImgCon'), original = button.onclick;
    button.onclick = function(event) { setTimeout(() => original.call(this, event), 250); };
  }, slot);
  const pending = run.run(); await sideWidget(run.f);
  const report = await pending;
  assert.equal(run.f.claims.length, 1, JSON.stringify(report));
  assert.equal(report.clicks.openClicks, 1);
  assert.equal(report.requests.length, 1);
  assert.equal(report.requests[0].applicationCode, 1);
  assert.equal(report.outcome, 'confirmed-success');
  assert.equal(run.apiCalls, 0);
});

test('an early success remains in quiet mode until the window ends and native chat disconnects do not reload it', {timeout: 12000}, async t => {
  const run = await setup(t, {replyCodes: [1], responseMs: 20});
  await run.f.page.evaluate(slot => { window.fixtureSlot = slot; }, slot);
  let resolved = false;
  const pending = run.run().then(value => { resolved = true; return value; });
  await sideWidget(run.f);
  await run.f.page.waitForFunction(() => window.completedClaims.length === 1);
  assert.equal(resolved, false);
  assert.equal(run.f.session.quietMode, true);
  assert.equal(await run.f.page.evaluate(() => typeof window.__mo5ConnectionPerformance), 'undefined');
  const documents = run.f.documents;
  run.f.disconnect();
  const report = await pending;
  assert.equal(report.outcome, 'confirmed-success');
  assert.equal(report.quiet.automaticRecovery, false);
  assert.ok(report.quiet.resumedAt >= slot + 1500);
  assert.equal(run.f.documents, documents);
  assert.equal(run.f.session.quietMode, false);
  assert.equal(await run.f.page.evaluate(() => window.__dmsolQuietMode), false);
  assert.equal(run.f.claims.length, 1);
});

test('a response still pending at minute01 is unknown rather than incorrectly marked as failure', {timeout: 12000}, async t => {
  const {f, report} = await runWithWidget(t, {responseMs: 3000, replyCodes: [1]});
  assert.equal(f.claims.length, 1);
  assert.equal(report.outcome, 'unknown-no-response');
  assert.equal(report.requests[0].applicationCode, null);
  assert.equal(report.requests[0].state, 'pending');
  assert.ok(report.quiet.resumedAt >= slot + 1500);
});
