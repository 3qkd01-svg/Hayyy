import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run, VIEWPORT, DEFAULT_LINK} from '../src/dmsol-quiet/cli.mjs';
import {nextSlot} from '../src/dmsol-quiet/core.mjs';
import {roundTimes} from '../src/dmsol-quiet/round-preparation.mjs';

test('DMSOL uses a 500x1200 viewport, its own package identity and the inherited default waiting room', async () => {
  assert.deepEqual(VIEWPORT, {width: 500, height: 1200});
  assert.equal(new URL(DEFAULT_LINK).hash, '#/lottery/48');
  const pkg = JSON.parse(await readFile(new URL('../src/dmsol-quiet/package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(await readFile(new URL('../src/dmsol-quiet/package-lock.json', import.meta.url), 'utf8'));
  assert.equal(pkg.name, 'dmsol');
  assert.equal(pkg.version, '1.1.0');
  assert.equal(lock.packages[''].name, pkg.name);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies);
});

test('the next Hanoi slot, minute57 refresh and second50 chat entry are retained', () => {
  const at = Date.parse('2030-01-01T19:00:00+07:00');
  assert.equal(nextSlot(at - 1), at);
  assert.equal(nextSlot(at), at + 2 * 3600000);
  assert.equal(nextSlot(at + 2 * 3600000), Date.parse('2030-01-02T11:00:00+07:00'));
  assert.deepEqual(roundTimes(at), {reloadAt: at - 180000, enterChatAt: at - 10000});
});

test('the real CLI prepares the inherited image gate and enters the scheduler in the requested Chrome context', {timeout: 15000}, async t => {
  const base = await mkdtemp(join(tmpdir(), 'dmsol-startup-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  let entered = 0, prepareCalls = 0, disposed = 0, stopInput, launched, contextSettings, snapshot;
  const io = {
    question() {
      if (!entered++) return Promise.resolve('');
      return new Promise(resolve => { stopInput = resolve; });
    },
    close() {}
  };
  const result = await run({base, io, loginTimeoutMs: 2000, captchaTimeoutMs: 3000,
    launch: async options => {
      launched = options;
      const browser = await chromium.launch({executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox']});
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async options => {
        contextSettings = options;
        const context = await newContext(options);
        await context.route('**/*', route => route.fulfill({contentType: 'text/html', body: `<!doctype html><div id="app"></div>
          <script>document.querySelector('#app').__vue__ = {$store:{getters:{'user/loginStatus':true}},$children:[]};</script>`}));
        return context;
      };
      return browser;
    },
    classifierFactory: async () => {
      prepareCalls++;
      return {source: {model: 'local-test-model'}, refinementSource: null,
        classify() { throw Error('No verification challenge is used in this startup test'); },
        async dispose() { disposed++; }};
    },
    roundRunner: async session => {
      snapshot = session.captcha.snapshot();
      assert.equal(session.captcha.safe(), true);
      assert.equal(session.claimTransport, 'native-xhr');
      stopInput('');
      return {outcome: 'not-attempted', finishedAt: new Date().toISOString()};
    }
  });
  assert.equal(result.ok, true);
  assert.equal(launched.channel, 'chrome');
  assert.deepEqual(contextSettings.viewport, {width: 500, height: 1200});
  assert.equal(prepareCalls, 1);
  assert.equal(snapshot.model.state, 'ready');
  assert.equal(disposed, 1);
  assert.ok((await readdir(join(base, 'reports'))).some(name => /^dmsol-.*\.json$/.test(name)));
  assert.equal(JSON.parse(await readFile(join(base, 'link-login/link.json'), 'utf8')).version, 1);
});
