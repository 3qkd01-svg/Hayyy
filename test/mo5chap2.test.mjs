import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {nextOpening, OpeningSchedule, hanoiTime} from '../src/mo5chap2/schedule.mjs';
import {loadPair, cleanState, resolveInput, saveOwnState, validUrl, DEFAULT_URL} from '../src/mo5chap2/saved-data.mjs';
import {ChromeOpener} from '../src/mo5chap2/browser.mjs';
import {acquireInstance} from '../src/mo5chap2/instance.mjs';

const target = 'https://saved.example/mobile/?platfrom=app&device=native#/lottery/48';
const cookie = (domain = 'saved.example') => ({name: 'session', value: 'SYNTHETIC-TEST-ONLY', domain, path: '/',
  expires: -1, httpOnly: true, secure: true, sameSite: 'Lax'});
const state = () => ({cookies: [cookie()], origins: [{origin: 'https://saved.example', localStorage: [{name: 'login', value: 'SYNTHETIC'}]}]});
const ms = value => Date.parse(value);
async function scratch(t) {
  const root = await mkdtemp(join(tmpdir(), 'mo5chap2-test-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  return root;
}
async function pair(root, url = target, storageState = state()) {
  await saveOwnState(root, {url, sourceRoot: null}, storageState);
}

test('Hanoi six slots, exact boundary, late startup, midnight and host timezone independence', () => {
  for (const hour of [11, 13, 15, 17, 19, 21]) {
    const slotAt = ms(`2026-12-07T${String(hour).padStart(2, '0')}:00:00+07:00`);
    const openAt = slotAt - 300000;
    assert.deepEqual(nextOpening(openAt - 1), {slotAt, openAt});
    assert.deepEqual(nextOpening(openAt), {slotAt, openAt});
    assert.ok(nextOpening(openAt + 1).openAt > openAt);
  }
  const nextDay = ms('2026-12-08T10:55:00+07:00');
  assert.equal(nextOpening(ms('2026-12-07T21:00:00+07:00')).openAt, nextDay);
  assert.equal(nextOpening(ms('2026-12-08T00:00:00+07:00')).openAt, nextDay);
  assert.match(hanoiTime(ms('2026-12-07T03:55:00Z')), /10:55:00/);
  assert.throws(() => nextOpening(NaN));
});

test('scheduler coalesces ticks, consumes failed openings, handles rollback, sleep and stop', async () => {
  let now = ms('2026-12-07T10:54:59+07:00');
  let calls = 0, finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const scheduler = new OpeningSchedule({now: () => now, onDue: async () => { calls++; await pending; }});
  await scheduler.tick(); assert.equal(calls, 0);
  now += 1000;
  const first = scheduler.tick();
  await scheduler.tick(); assert.equal(calls, 1);
  finish(); await first;
  now -= 2000; await scheduler.tick(); assert.equal(calls, 1);
  now = ms('2026-12-07T15:03:00+07:00');
  await scheduler.tick(); assert.equal(calls, 1); // sleep skipped the stale slot
  assert.equal(scheduler.target.openAt, ms('2026-12-07T16:55:00+07:00'));
  scheduler.stop(); now = scheduler.target.openAt; await scheduler.tick(); assert.equal(calls, 1);
  const failed = new OpeningSchedule({now: () => now, onDue: () => { throw Error('test'); }});
  await assert.rejects(failed.tick());
  assert.ok(failed.target.openAt > now);
});

test('saved-data validation, link marker requirement, mismatched origin and URL-only fallback', async t => {
  const root = await scratch(t);
  await mkdir(join(root, 'cookie-tai-khoan'));
  await writeFile(join(root, 'cookie-tai-khoan/session.json'), JSON.stringify({version: 1, targetOrigin: 'https://saved.example', storageState: state()}));
  assert.equal((await loadPair(root)).status, 'missing-link');
  await pair(root);
  assert.equal((await loadPair(root)).status, 'available');
  await writeFile(join(root, 'cookie-tai-khoan/session.json'), JSON.stringify({version: 1, targetOrigin: 'https://other.example', storageState: state()}));
  assert.deepEqual(await loadPair(root), {url: target, storageState: null, status: 'url-only'});
  await writeFile(join(root, 'cookie-tai-khoan/session.json'), 'bad json');
  assert.equal((await loadPair(root)).url, target);
  await writeFile(join(root, 'link-login/link.json'), JSON.stringify({version: 2, url: target}));
  assert.equal((await loadPair(root)).url, null);
  for (const url of ['http://example.com/', 'https://user:pass@example.com/', 'file:///tmp/x']) assert.throws(() => validUrl(url));
  assert.equal(validUrl(target.replaceAll('&', '\\&')), target);
});

test('storage filtering excludes unrelated domains/origins without leaking unknown fields', () => {
  const data = state();
  data.cookies.push(cookie('other.example'), {...cookie('.saved.example'), extra: 'DROP'});
  data.origins.push({origin: 'https://other.example', localStorage: [{name: 'other', value: 'DROP'}]});
  const cleaned = cleanState(data, 'https://saved.example');
  assert.equal(cleaned.cookies.length, 2);
  assert.equal(cleaned.origins.length, 1);
  assert.equal(cleaned.cookies[1].extra, undefined);
  assert.throws(() => cleanState({cookies: [{}], origins: []}, 'https://saved.example'));
});

test('source imported once, own updates retained, changed source respected and source files unchanged', async t => {
  const parent = await scratch(t), root = join(parent, 'new'), source = join(parent, 'old'), second = join(parent, 'other');
  await Promise.all([mkdir(root), mkdir(source), mkdir(second)]);
  await pair(source); await pair(second, target, {cookies: [{...cookie(), value: 'SECOND-TEST-ACCOUNT'}], origins: []});
  const before = await readFile(join(source, 'cookie-tai-khoan/session.json'));
  await writeFile(join(root, 'nguon-ban-cu.txt'), source);
  let input = await resolveInput(root);
  assert.equal(input.status, 'imported-session');
  await saveOwnState(root, input, {cookies: [{...cookie(), value: 'UPDATED-TEST-ACCOUNT'}], origins: []});
  input = await resolveInput(root);
  assert.equal(input.status, 'own-session');
  assert.equal(input.storageState.cookies[0].value, 'UPDATED-TEST-ACCOUNT');
  await writeFile(join(root, 'nguon-ban-cu.txt'), '');
  input = await resolveInput(root);
  assert.equal(input.status, 'own-session');
  assert.equal(input.url, target);
  await writeFile(join(root, 'nguon-ban-cu.txt'), second);
  input = await resolveInput(root);
  assert.equal(input.status, 'imported-session');
  assert.equal(input.storageState.cookies[0].value, 'SECOND-TEST-ACCOUNT');
  assert.deepEqual(await readFile(join(source, 'cookie-tai-khoan/session.json')), before);
  await writeFile(join(root, 'link.txt'), 'https://unrelated.example/mobile/#/');
  assert.equal((await resolveInput(root)).storageState, undefined);
});

test('blank settings fallback and malformed, oversized or non-file sources', async t => {
  const root = await scratch(t);
  assert.equal((await resolveInput(root)).url, DEFAULT_URL);
  await writeFile(join(root, 'link.txt'), 'https://one.example/\nhttps://two.example/');
  await assert.rejects(resolveInput(root), /SETTING_ONE_LINE_REQUIRED/);
  await writeFile(join(root, 'link.txt'), '');
  await pair(root);
  await writeFile(join(root, 'link-login/link.json'), ' '.repeat(8 * 1024 * 1024 + 1));
  assert.equal((await loadPair(root)).status, 'missing-link');
  await rm(join(root, 'link-login/link.json'));
  await mkdir(join(root, 'link-login/link.json'));
  assert.equal((await loadPair(root)).status, 'missing-link');
});

test('single-instance listener rejects duplicate, releases without stale lock', async t => {
  const root = await scratch(t);
  const release = await acquireInstance(root);
  try { await assert.rejects(acquireInstance(root), /MO5CHAP2_DANG_CHAY/); }
  finally { await release(); }
  const releaseAgain = await acquireInstance(root); await releaseAgain();
});

test('failed or verification navigation never overwrites a good saved session', async t => {
  const root = await scratch(t);
  let writes = 0;
  const opener = new ChromeOpener({root, launch: null, log: () => {}, writeState: async () => { writes++; }});
  for (const url of ['about:blank', 'https://other.example/', 'https://saved.example/__verify/check']) {
    const record = {input: {url: target}, browser: {isConnected: () => true},
      page: {url: () => url, evaluate: async () => true}, context: {storageState: async () => ({cookies: [], origins: []})}};
    assert.equal(await opener.save(record), false);
  }
  assert.equal(writes, 0);
});

test('real Chromium restores synthetic state, opens once, saves new session and leaves source untouched', async t => {
  const parent = await scratch(t), root = join(parent, 'new'), source = join(parent, 'old');
  await Promise.all([mkdir(root), mkdir(source)]);
  await pair(source);
  await writeFile(join(root, 'nguon-ban-cu.txt'), source);
  const before = await readFile(join(source, 'cookie-tai-khoan/session.json'));
  let launches = 0;
  const log = [];
  const opener = new ChromeOpener({root, log: message => log.push(message), launch: async () => {
    launches++;
    const real = await chromium.launch({executablePath: process.env.MO5_TEST_CHROME || '/usr/bin/chromium', headless: true, args: ['--no-sandbox']});
    return new Proxy(real, {get(object, key) {
      if (key === 'newContext') return async options => {
        const context = await object.newContext(options);
        await context.route('**/*', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Local test fixture</title><p>Fixture only</p>'}));
        return context;
      };
      return typeof object[key] === 'function' ? object[key].bind(object) : object[key];
    }});
  }});
  t.after(() => opener.stop());
  const [a, b] = await Promise.all([opener.open(), opener.open()]);
  assert.equal(a, b); assert.equal(launches, 1);
  assert.equal(await opener.open(), false);
  assert.deepEqual(a.page.viewportSize(), {width: 500, height: 1200});
  assert.equal(await a.page.evaluate(() => localStorage.getItem('login')), 'SYNTHETIC');
  assert.equal((await a.context.cookies())[0].value, 'SYNTHETIC-TEST-ONLY');
  await a.page.evaluate(() => localStorage.setItem('login', 'UPDATED-ON-LOCAL-FIXTURE'));
  assert.equal(await opener.save(), true);
  const own = await loadPair(root);
  assert.equal(own.storageState.origins[0].localStorage[0].value, 'UPDATED-ON-LOCAL-FIXTURE');
  await opener.stop(); await a.closed;
  assert.deepEqual(await readFile(join(source, 'cookie-tai-khoan/session.json')), before);
  assert.ok(!log.join('\n').includes('SYNTHETIC-TEST-ONLY'));
});

test('stopping during delayed launch closes new browser without creating a page', async t => {
  const root = await scratch(t);
  let finish, began, closes = 0;
  const ready = new Promise(resolve => { began = resolve; });
  const wait = new Promise(resolve => { finish = resolve; });
  const opener = new ChromeOpener({root, log: () => {}, launch: async () => {
    began(); await wait;
    return {close: async () => { closes++; }, newContext: () => { throw Error('Must not create context'); }};
  }});
  const opening = opener.open(); await ready;
  const stopping = opener.stop(); finish();
  assert.equal(await opening, false); await stopping;
  assert.equal(closes, 1);
});
