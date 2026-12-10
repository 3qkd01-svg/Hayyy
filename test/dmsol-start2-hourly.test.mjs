import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {createInterface} from 'node:readline/promises';
import {PassThrough} from 'node:stream';
import {createHourlySchedule} from '../src/dmsol-lockfix/hourly-schedule.mjs';
import {checkSlot, openLedger} from '../src/dmsol-lockfix/core.mjs';
import {run} from '../src/dmsol-lockfix/cli.mjs';
import {createSession, runRound} from '../src/dmsol-lockfix/api-session.mjs';
import {fixture} from './netfix-fixture.mjs';

const at = clock => Date.parse(`2030-01-01T${clock}+07:00`);

test('thirteen hourly slots cover 10 through 22 and join the current preparation or open window', () => {
  const plan = createHourlySchedule(at('07:00:00'));
  assert.equal(plan.slots.length, 13);
  assert.equal(plan.slots[0], at('10:00:00'));
  assert.equal(plan.slots.at(-1), at('22:00:00'));
  assert.equal(plan.openAt(plan.slots[0]), at('09:50:00'));
  assert.equal(plan.endAt(plan.slots.at(-1)), at('22:08:00'));
  assert.equal(plan.stopAt, at('22:10:00'));
  for (const [now, expected] of [
    ['09:49:59', '10:00:00'], ['09:50:00', '10:00:00'],
    ['10:07:59', '10:00:00'], ['10:08:00', '11:00:00'],
    ['10:50:00', '11:00:00'], ['11:50:00', '12:00:00'],
    ['18:51:00', '19:00:00'], ['18:59:55', '19:00:00'],
    ['19:04:00', '19:00:00'], ['19:08:00', '20:00:00'],
    ['21:50:00', '22:00:00'],
  ]) assert.equal(plan.next(at(now)), at(expected), now);
  assert.equal(plan.next(at('22:08:00')), null);
  assert.equal(plan.next(at('22:10:00')), null);
  assert.equal(plan.next(at('19:02:00'), at('19:00:00')), at('20:00:00'));
  assert.equal(plan.current(at('18:49:59')), null);
  assert.equal(plan.current(at('18:51:00')), at('19:00:00'));
  assert.equal(plan.trialDeadline(at('18:49:30')), at('18:50:00'));
});

test('hourly opening accepts starts after the hour until minute eight without skipping the slot', async () => {
  const plan = createHourlySchedule(at('18:51:00'));
  for (const clock of ['18:51:00', '18:59:55', '19:04:00']) {
    const result = await plan.waitForOpen({startAt: at('19:00:00'), now: () => at(clock)});
    assert.equal(result.state, 'opening-late');
    assert.equal(result.scheduledAt, at('18:50:00'));
  }
  const expired = await plan.waitForOpen({startAt: at('19:00:00'), now: () => at('19:08:00')});
  assert.equal(expired.state, 'missed-slot');
});

test('even-hour reservations persist and remain readable by the original schedule', async t => {
  const base = await mkdtemp(join(tmpdir(), 'dmsol-hourly-ledger-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  assert.throws(() => checkSlot(at('12:00:00')), /INVALID_SLOT/);
  checkSlot(at('12:00:00'), {hourly: true});
  const hourly = await openLedger(base, 'https://fixture.invalid', {hourly: true});
  assert.equal(await hourly.reserve(at('12:00:00'), '12345'), true);
  assert.equal(await hourly.reserve(at('12:00:00'), '12346'), false);
  const original = await openLedger(base, 'https://fixture.invalid');
  assert.equal(original.known.has('12345'), true);
  assert.equal(await original.reserve(at('13:00:00'), '12347'), true);
});

async function browserRun(t, {clock, trial, trialInterrupted = false, expectedRounds = 1}) {
  const base = await mkdtemp(join(tmpdir(), 'dmsol-hourly-cli-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  const realNow = Date.now;
  let offset = at(clock) - realNow();
  t.mock.method(Date, 'now', () => realNow() + offset);
  const setTime = value => { offset = value - realNow(); };
  const logs = [], rounds = [], browsers = [];
  t.mock.method(console, 'log', (...args) => logs.push(args.join(' ')));
  t.mock.method(console, 'error', (...args) => logs.push(args.join(' ')));
  let stop, trials = 0;
  const result = await run({
    base, hourlySchedule: true, startupTrial: true, trialGapMs: 0,
    io: {question(prompt) { return prompt.startsWith('Link HTTPS') ? Promise.resolve('') : new Promise(resolve => { stop = resolve; }); }, close() {}},
    assetPreparer: async () => {},
    classifierFactory: async () => ({source: {model: 'fixture'}, async dispose() {}}),
    waitForOpen: async options => {
      if (rounds.length) { stop(''); return {state: 'stopped'}; }
      const plan = createHourlySchedule();
      if (Date.now() < plan.openAt(options.startAt)) setTime(plan.openAt(options.startAt));
      return plan.waitForOpen(options);
    },
    launch: async () => {
      const browser = await chromium.launch({executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox']});
      browsers.push(browser);
      t.after(() => browser.close());
      const originalCreate = browser.newContext.bind(browser);
      browser.newContext = async settings => {
        const context = await originalCreate(settings);
        await context.route('**/*', route => {
          if (new URL(route.request().url()).pathname === '/__verify/check') {
            return route.fulfill({status: 302, headers: {location: '/mobile/'}, body: ''});
          }
          return route.fulfill({contentType: 'text/html', body: `<!doctype html><div id="app"></div><script>
            const root = {$store:{getters:{'user/loginStatus':true}},$children:[]};
            document.querySelector('#app').__vue__=root;
            root.$children.push({getChatGrabred(){},redPackDetail:{},loginStatus:true,$el:document.querySelector('#app')});
          </script>`});
        });
        return context;
      };
      return browser;
    },
    trialRunner: async (session, {deadlineAt}) => {
      trials++;
      if(clock==='22:09:00'){
        assert.equal(deadlineAt,at('22:10:00'));
        setTime(at('22:10:00'));
      }
      if (trialInterrupted) {
        assert.equal(deadlineAt, at('18:50:00'));
        setTime(at('18:50:01'));
        throw Error('STOPPED');
      }
      return {outcome: 'checks-completed', trialOnly: true};
    },
    roundRunner: async (session, {startAt, endAt, reserve}) => {
      assert.equal(session.hourlySchedule, true);
      assert.equal(endAt, startAt + 480000);
      assert.equal(await reserve(startAt, String(rounds.length + 12345)), true);
      const hash = new URL(session.page.url()).hash;
      assert.equal(hash, Date.now() < startAt - 10000 ? '#/lottery/48' : '#/chatRoom?firstBackPath=%2Flottery%2F32');
      rounds.push({startAt, endAt});
      setTime(endAt);
      return {outcome: 'not-attempted', window: {startAt, endAt}};
    },
  });
  assert.equal(result.ok, true, logs.join('\n'));
  assert.equal(trials, trial ? 1 : 0, logs.join('\n'));
  assert.equal(rounds.length, expectedRounds);
  assert.ok(browsers.every(browser => !browser.isConnected()));
  const files = await readdir(join(base, 'reports'));
  if(!expectedRounds){assert.ok(files.some(file=>file.startsWith('dmsol-trial-')));return;}
  const name = files.find(file => /^dmsol-\d+-\d+\.json$/.test(file));
  const report = JSON.parse(await readFile(join(base, 'reports', name), 'utf8'));
  assert.equal(report.scheduleMode, 'hourly-50');
  assert.equal(report.postRound.state, 'browser-closed');
  return rounds[0];
}

for (const clock of ['18:51:00', '18:59:55', '19:04:00', '12:04:00']) {
  test(`first launch at ${clock} joins the hourly slot without a startup trial`, {timeout: 15000}, async t => {
    const round = await browserRun(t, {clock, trial: false});
    assert.equal(round.startAt, at(clock.startsWith('12') ? '12:00:00' : '19:00:00'));
  });
}

test('an off-window trial completes and closes before the next hourly preparation', {timeout: 15000}, async t => {
  const round = await browserRun(t, {clock: '18:20:00', trial: true});
  assert.equal(round.startAt, at('19:00:00'));
});

test('a trial crossing minute fifty is closed and the current slot still runs', {timeout: 15000}, async t => {
  const round = await browserRun(t, {clock: '18:49:30', trial: true, trialInterrupted: true});
  assert.equal(round.startAt, at('19:00:00'));
});

test('a first launch at 22:09 can finish its off-window check before the 22:10 cutoff', {timeout: 15000}, async t => {
  await browserRun(t, {clock: '22:09:00', trial: true, expectedRounds: 0});
});

test('the final 22h slot accepts a real chat event through the normal API round', {timeout: 12000}, async t => {
  const startAt = at('22:00:00');
  const realNow = Date.now;
  const offset = startAt - 1800 - realNow();
  t.mock.method(Date, 'now', () => realNow() + offset);
  const f = await fixture({sessionFactory: createSession, nativeApi: true, clockOffset: offset, replyCodes: [1, 1079, 1079, 1079, 1079]});
  t.after(() => f.close());
  f.session.hourlySchedule = true;
  const pending = runRound(f.session, {startAt, endAt: startAt + 1300, leadMs: 800, pollMs: 25, log() {}});
  const timer = setTimeout(() => f.emit(18001), Math.max(1, startAt + 100 - Date.now()));
  t.after(() => clearTimeout(timer));
  const report = await pending;
  assert.equal(report.outcome, 'confirmed-success');
  assert.equal(report.api.forwardedCount, 5);
});

test('after 22:10 the hourly program exits without opening a new day or starting a trial', async t => {
  t.mock.method(Date, 'now', () => at('22:10:00'));
  t.mock.method(console, 'log', () => {});
  const result = await run({hourlySchedule: true,
    io: {question() { assert.fail('No configuration prompt after day end'); }, close() {}},
    launch() { assert.fail('No browser after day end'); },
    assetPreparer() { assert.fail('No model preparation after day end'); },
  });
  assert.equal(result.ok, true);
});

test('the 22:10 cutoff also cancels a pending link prompt', {timeout: 5000}, async t => {
  const base = await mkdtemp(join(tmpdir(), 'dmsol-hourly-prompt-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  let now = at('22:09:00');
  t.mock.method(Date, 'now', () => now);
  const input = new PassThrough(), output = new PassThrough();
  const io = createInterface({input, output});
  t.after(() => {io.close(); input.destroy(); output.destroy();});
  const timer = setTimeout(() => {now = at('22:10:00');}, 50);
  t.after(() => clearTimeout(timer));
  const result = await run({base, hourlySchedule: true, io,
    launch() { assert.fail('A browser must not open while waiting for the link'); },
    assetPreparer() { assert.fail('Model preparation must not start while waiting for the link'); },
  });
  assert.equal(result.ok, true);
});
