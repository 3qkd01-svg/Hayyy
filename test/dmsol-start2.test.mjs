import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run} from '../src/dmsol-lockfix/cli.mjs';
import {createSession, runRound} from '../src/dmsol-lockfix/api-session.mjs';
import {installVerify53Fixture} from './dmsol-verify53-fixture.mjs';
import {fixture} from './netfix-fixture.mjs';

const slot = Date.parse('2030-01-01T19:00:00+07:00');

test('start2 carries the eight-minute deadline through persistence, reporting and browser shutdown', {timeout: 20000}, async t => {
  const base = await mkdtemp(join(tmpdir(), 'dmsol-start2-cli-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  await writeFile(join(base, 'dang-nhap.txt'), 'LocalTestUser7\nFixturePwd123\n');
  const realNow = Date.now;
  let offset = slot - 600000 - realNow();
  t.mock.method(Date, 'now', () => realNow() + offset);
  const setTime = at => { offset = at - realNow(); };
  const logs = [];
  t.mock.method(console, 'log', (...args) => logs.push(args.join(' ')));
  t.mock.method(console, 'error', (...args) => logs.push(args.join(' ')));
  let stop, browser, rounds = 0, waits = 0;

  const result = await run({
    base, firstStartAt: slot, eightMinuteRound: true, startupTrial: false, openImmediately: false,
    io: {
      question(prompt) { return prompt.startsWith('Link HTTPS') ? Promise.resolve('') : new Promise(resolve => { stop = resolve; }); },
      close() {},
    },
    assetPreparer: async () => {},
    classifierFactory: async () => ({source: {model: 'fixture'}, async dispose() {}}),
    waitForOpen: async ({startAt}) => {
      if (++waits === 2) {
        assert.equal(startAt, slot + 7200000);
        assert.equal(browser.isConnected(), false);
        stop('');
        return {state: 'stopped'};
      }
      setTime(startAt - 420000);
      return {state: 'opening-on-schedule', slotAt: startAt, scheduledAt: startAt - 420000};
    },
    launch: async options => {
      assert.equal(options.channel, 'chrome');
      browser = await chromium.launch({executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox']});
      t.after(() => browser.close());
      const originalCreate = browser.newContext.bind(browser);
      browser.newContext = async settings => {
        const context = await originalCreate(settings);
        await installVerify53Fixture(context);
        return context;
      };
      return browser;
    },
    roundRunner: async (session, {startAt, endAt}) => {
      rounds++;
      assert.equal(startAt, slot);
      assert.equal(endAt, slot + 480000);
      setTime(startAt + 300000);
      assert.equal((await session.persistence.checkpoint('during-eight-minute-round')).state, 'deferred-near-round');
      assert.equal(new URL(session.page.url()).hash, '#/lottery/48');
      setTime(endAt);
      return {outcome: 'not-attempted', window: {startAt, endAt}};
    },
  });

  assert.equal(result.ok, true, logs.join('\n'));
  assert.equal(rounds, 1);
  const reportFile = (await readdir(join(base, 'reports'))).find(name => name.startsWith(`dmsol-${slot}-`));
  const report = JSON.parse(await readFile(join(base, 'reports', reportFile), 'utf8'));
  assert.equal(report.roundMinutes, 8);
  assert.equal(report.window.endAt, slot + 480000);
  assert.equal(report.postRound.state, 'browser-closed');
  assert.ok(logs.some(line => line.includes('HH:08:00')));
});

test('a live event at minute five is accepted and the round stays open until minute eight', {timeout: 15000}, async t => {
  const realNow = Date.now;
  let offset = slot - 1000 - realNow();
  t.mock.method(Date, 'now', () => realNow() + offset);
  const f = await fixture({sessionFactory: createSession, nativeApi: true, clockOffset: offset,
    responseMs: 30, replyCodes: [1079, 1079, 1, 1079, 1079]});
  t.after(() => f.close());
  const endAt = slot + 480000;
  const pending = runRound(f.session, {startAt: slot, endAt, leadMs: 900, pollMs: 25, log() {}});
  await f.page.waitForFunction(() => location.hash === '#/chatRoom', null, {timeout: 4000});

  offset = slot + 300000 - realNow();
  await f.page.evaluate(at => {
    const original = Date.now;
    const delta = at - original();
    Date.now = () => original() + delta;
  }, slot + 300000);
  f.emit(18001);
  await f.page.waitForFunction(() => window.nativeRequests.length === 5 && window.nativeRequests.every(r => r.readyState === 4), null, {timeout: 6000});
  assert.equal(f.claims.length, 5);
  assert.equal(f.session.quietMode, true);
  assert.equal(f.browser.isConnected(), true);

  offset = endAt - realNow();
  const report = await pending;
  assert.equal(report.window.endAt, endAt);
  assert.equal(report.quiet.endAt, endAt);
  assert.equal(report.outcome, 'confirmed-success');
  assert.ok(report.observation.observedAt >= slot + 300000);
  assert.equal(report.api.forwardedCount, 5);
  assert.equal(f.session.quietMode, false);
});
