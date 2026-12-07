import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {readFile} from 'node:fs/promises';
import {ChromeOpener} from '../src/mo5chap2/browser.mjs';
import {OpeningSchedule, OPENING_GRACE_MS} from '../src/mo5chap2/schedule.mjs';

const target = 'https://saved.example.test/mobile/?device=native#/lottery/48';
const state = {cookies: [], origins: [{origin: 'https://saved.example.test',
  localStorage: [{name: 'session', value: 'SYNTHETIC_TEST_ONLY'}]}]};
const input = {url: target, storageState: state, sourceRoot: null};

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}

class MockPage extends EventEmitter {
  constructor() {
    super();
    this.currentUrl = 'about:blank';
    this.navigations = [];
  }
  async goto(url) { this.navigations.push(url); this.currentUrl = url; }
  url() { return this.currentUrl; }
  isClosed() { return false; }
  async evaluate() { return true; }
}

class MockBrowser extends EventEmitter {
  constructor({rejectStoredState = false} = {}) {
    super();
    this.connected = true;
    this.rejectStoredState = rejectStoredState;
    this.contextOptions = [];
    this.page = new MockPage();
    this.context = {newPage: async () => this.page, storageState: async () => state};
  }
  async newContext(options) {
    this.contextOptions.push(options);
    if (this.rejectStoredState && options.storageState) throw Error('SYNTHETIC_PRIVATE_BROWSER_ERROR');
    return this.context;
  }
  isConnected() { return this.connected; }
  disconnect() {
    if (!this.connected) return;
    this.connected = false;
    this.emit('disconnected');
  }
  async close() { this.disconnect(); }
}

test('a rejected saved session opens its URL in one clean fallback context', async t => {
  const browser = new MockBrowser({rejectStoredState: true});
  const messages = [];
  let launches = 0;
  const opener = new ChromeOpener({root: '/unused-test-root',
    launch: async () => { launches++; return browser; },
    readInput: async () => input, writeState: async () => {}, log: message => messages.push(message)});
  t.after(() => opener.stop());

  const record = await opener.open();

  assert.ok(record);
  assert.equal(launches, 1);
  assert.equal(browser.contextOptions.length, 2);
  assert.equal(browser.contextOptions[0].storageState, state);
  assert.equal(Object.hasOwn(browser.contextOptions[1], 'storageState'), false);
  assert.deepEqual(browser.page.navigations, [target]);
  assert.equal(browser.isConnected(), true);
  assert.equal(messages.join('\n').includes('SYNTHETIC_PRIVATE_BROWSER_ERROR'), false);
  assert.equal(messages.join('\n').includes('SYNTHETIC_TEST_ONLY'), false);
});

test('disconnect during the first save leaves no timer or active browser record', async t => {
  const browser = new MockBrowser();
  const saving = deferred(), finishSave = deferred();
  const opener = new ChromeOpener({root: '/unused-test-root', launch: async () => browser,
    readInput: async () => input, log: () => {}, writeState: async () => {
      saving.resolve();
      await finishSave.promise;
    }});
  let record;
  t.after(async () => {
    finishSave.resolve();
    clearInterval(record?.timer);
    await opener.stop();
  });

  const opening = opener.open();
  await saving.promise;
  record = opener.active;
  assert.ok(record);
  browser.disconnect();
  await record.closed;
  finishSave.resolve();

  assert.equal(await opening, false);
  assert.equal(opener.active, null);
  assert.equal(record.timer, null);
});

test('a sleep beyond the opening grace skips the missed occurrence and retains the next one', async () => {
  let now = Date.parse('2026-12-07T10:54:59+07:00');
  const openings = [], changes = [];
  const scheduler = new OpeningSchedule({now: () => now,
    onDue: target => { openings.push(target); }, onChange: target => changes.push(target)});
  const missed = scheduler.target;

  now = missed.openAt + OPENING_GRACE_MS + 1;
  await scheduler.tick();
  await scheduler.tick();

  assert.equal(openings.length, 0);
  assert.equal(changes.length, 1);
  assert.equal(scheduler.target.openAt, Date.parse('2026-12-07T12:55:00+07:00'));

  now = scheduler.target.openAt + OPENING_GRACE_MS;
  await scheduler.tick();
  await scheduler.tick();
  assert.equal(openings.length, 1);
  assert.equal(openings[0].slotAt, Date.parse('2026-12-07T13:00:00+07:00'));
  scheduler.stop();
});

test('the opener module graph imports only its own modules, Node, and Playwright', async () => {
  const filenames = ['browser.mjs', 'cli.mjs', 'instance.mjs', 'saved-data.mjs', 'schedule.mjs'];
  const allowedLocalImports = new Set(filenames.map(name => './' + name));
  for (const filename of filenames) {
    const source = await readFile(new URL('../src/mo5chap2/' + filename, import.meta.url), 'utf8');
    const imports = [...source.matchAll(/\bimport\s+(?:[^;]*?\s+from\s+)?['"]([^'"]+)['"]/g)];
    assert.ok(imports.length > 0 || filename === 'schedule.mjs');
    for (const [, specifier] of imports) {
      assert.ok(specifier.startsWith('node:') || specifier === 'playwright-core' || allowedLocalImports.has(specifier),
        filename + ' imports a module outside the independent opener: ' + specifier);
    }
    assert.doesNotMatch(source, /\bimport\s*\(/, filename + ' must keep runtime imports reviewable');
  }
});
