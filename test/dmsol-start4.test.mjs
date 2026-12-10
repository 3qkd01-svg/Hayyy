import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {run} from '../src/dmsol-lockfix/start4/cli.mjs';
import {installVerify53Fixture} from './dmsol-verify53-fixture.mjs';

const slot = Date.parse('2030-01-01T19:00:00+07:00');
const application = 'https://start4.fixture.invalid/mobile/?platfrom=app&device=native#/lottery/48';

for (const scenario of [
  {name: 'scheduled application entry', trial: false},
  {name: 'a previously saved verify URL', savedVerify: true, trial: false},
  {name: 'initial read-only trial', trial: true},
  {name: 'an application-side verification redirect', redirected: true, trial: false},
]) test('Start4 opens the application directly for ' + scenario.name, {timeout: 20000}, async t => {
  const base = await mkdtemp(join(tmpdir(), 'dmsol-start4-test-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  await mkdir(join(base, 'link-login'));
  await writeFile(join(base, 'link-login/link.json'), JSON.stringify({version: 1,
    url: scenario.savedVerify ? 'https://start4.fixture.invalid/__verify/check?platfrom=app&device=native#/' : application}));
  await writeFile(join(base, 'dang-nhap.txt'), 'LocalTestUser7\nFixturePwd123\n');
  await writeFile(join(base, 'proxy.txt'), 'proxy.fixture.invalid:3128:ProxyUser7:ProxyPwd7\n');
  const realNow = Date.now;
  let offset = slot - (scenario.trial ? 3600000 : 720000) - realNow();
  t.mock.method(Date, 'now', () => realNow() + offset);
  const setTime = at => { offset = at - realNow(); };
  const logs = [], gotos = [], navigations = [];
  for (const name of ['log', 'error']) t.mock.method(console, name, (...args) => logs.push(args.join(' ')));
  let stop, browser, state, rounds = 0, contexts = 0;
  const result = await run({base, firstStartAt: slot, startupTrial: scenario.trial, trialGapMs: 0,
    loginTimeoutMs: 4000, captchaTimeoutMs: 3000,
    io: {question: prompt => prompt.startsWith('Link HTTPS') ? Promise.resolve('') : new Promise(resolve => { stop = resolve; }), close() {}},
    assetPreparer: async () => {},
    classifierFactory: async () => ({source: {model: 'fixture'}, classify() { throw Error('No image challenge is used'); }, async dispose() {}}),
    waitForOpen: async () => {
      if (scenario.trial || rounds) { stop(''); return {state: 'stopped'}; }
      return {state: 'opening-on-schedule', mode: 'start3-48', scheduledAt: slot - 720000};
    },
    launch: async options => {
      assert.equal(options.channel, 'chrome');
      assert.deepEqual(options.proxy, {server: 'http://proxy.fixture.invalid:3128', username: 'ProxyUser7', password: 'ProxyPwd7'});
      browser = await chromium.launch({executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox']});
      t.after(() => browser.close());
      const create = browser.newContext.bind(browser);
      browser.newContext = async settings => {
        contexts++;
        assert.deepEqual(settings.viewport, {width: 500, height: 1200});
        assert.equal(Object.hasOwn(settings, 'storageState'), false);
        const context = await create(settings);
        state = await installVerify53Fixture(context);
        if (scenario.redirected) {
          let redirect = true;
          await context.route('**/mobile/**', route => {
            if (redirect && route.request().isNavigationRequest()) {
              redirect = false;
              return route.fulfill({contentType: 'text/html', body: '<!doctype html><script>location.replace("/__verify/check");</script>'});
            }
            return route.fallback();
          });
        }
        context.on('request', request => {
          if (request.isNavigationRequest() && !request.frame().parentFrame()) navigations.push(new URL(request.url()).pathname);
        });
        const newPage = context.newPage.bind(context);
        context.newPage = async () => {
          const page = await newPage(), goto = page.goto.bind(page);
          page.goto = async (url, settings) => { gotos.push(url); return goto(url, settings); };
          return page;
        };
        return context;
      };
      return browser;
    },
    roundRunner: async (session, options) => {
      rounds++;
      assert.equal(scenario.trial, false);
      assert.equal(options.startAt, slot); assert.equal(options.endAt, slot + 60000);
      assert.equal(new URL(session.page.url()).hash, '#/lottery/48');
      assert.equal(await session.page.evaluate(() => window.fixtureSubmits), 1);
      assert.equal(await session.page.evaluate(() => window.fixtureNativeCalls), 0);
      options.log('START3 ID fixture: shared native engine');
      setTime(slot + 60000);
      return {outcome: 'not-attempted', requests: []};
    }});
  assert.equal(result.ok, true, logs.join('\n'));
  assert.equal(contexts, 1); assert.equal(browser.isConnected(), false);
  assert.equal(rounds, scenario.trial ? 0 : 1);
  assert.equal(new URL(gotos[0]).pathname, '/mobile/');
  assert.equal(new URL(gotos[0]).hash, '#/lottery/48');
  assert.ok(gotos.every(url => !new URL(url).pathname.startsWith('/__verify/')));
  assert.equal(navigations[0], '/mobile/');
  assert.equal(state.checks, scenario.redirected ? 1 : 0);
  const name = (await readdir(join(base, 'reports'))).find(name => scenario.trial ? name.startsWith('start4-trial-') : /^start4-\d/.test(name));
  const text = await readFile(join(base, 'reports', name), 'utf8'), report = JSON.parse(text);
  assert.equal(report.build, 'dmsol-start4');
  assert.equal(report.browserData.sessionDiscarded, true);
  assert.equal(report.proxy.enabled, true);
  assert.equal(report.login.phase, 'authenticated');
  assert.equal(text.includes('ProxyPwd7'), false);
  assert.equal(text.includes('FixturePwd123'), false);
  if (scenario.trial) {
    assert.equal(report.trialOnly, true); assert.equal(report.actualOpenRequests, 0);
    assert.ok(report.steps.some(step => step.step === 'saved-link-opened'));
    assert.equal(report.steps.some(step => step.step === 'verification-link-opened'), false);
  } else {
    assert.equal(report.browserSchedule.mode, 'start4-48');
    assert.ok(logs.some(line => line.startsWith('START4 ID fixture:')));
  }
  assert.equal((await readdir(join(base, 'private'))).some(name => name.endsWith('.lock')), false);
});

test('Start4 launcher delegates through the existing root entry so Stop-All still recognizes it', async () => {
  const [before, after, entry] = await Promise.all([
    readFile(new URL('../src/dmsol-lockfix/start3.cmd', import.meta.url)),
    readFile(new URL('../src/dmsol-lockfix/start4.cmd', import.meta.url)),
    readFile(new URL('../src/dmsol-lockfix/cli.mjs', import.meta.url), 'utf8'),
  ]);
  assert.deepEqual(after, Buffer.from(before.toString().replace('--start3', '--start4')));
  assert.ok(entry.includes("process.argv.includes('--start4')"));
  assert.ok(entry.includes("import('./start4/cli.mjs')"));
});
