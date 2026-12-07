import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {createHomeSession, nextRound} from '../src/dm-home-ui5/home-session.mjs';
import {installHomeWatch} from '../src/dm-home-ui5/home-watch.mjs';

const slot = Date.parse('2030-01-01T11:00:00+07:00');
const link = 'https://home-fixture.invalid/mobile/#/';
const fixture = `<!doctype html><meta charset="utf-8"><main id="app">
  <button id="unrelated">Mở</button>
  <div id="rain" style="display:none"><button id="open" disabled>Mở</button></div>
  </main><script>
  const rain = document.getElementById('rain');
  const open = document.getElementById('open');
  const popup = {$el:rain,$options:{name:'RedEnvRainAniPop'},type:'chat',isShowRedEnvPop:false};
  document.getElementById('app').__vue__ = {$children:[popup],$store:{getters:{'user/loginStatus':true}}};
  window.actualClicks = 0; window.otherClicks = 0;
  document.getElementById('unrelated').onclick = () => window.otherClicks++;
  window.appear = () => {popup.isShowRedEnvPop=true;rain.style.display='block';};
  window.enable = () => {open.disabled=false;};
  open.onclick = () => {
    window.actualClicks++;
    location.hash = '#/chatRoom';
    fetch('/test/chat/grabred', {method:'POST'});
  };
  </script>`;

test('rounds remain on Hanoi time at startup and roll over at midnight', () => {
  assert.equal(nextRound(slot - 1), slot);
  assert.equal(nextRound(slot + 59999), slot);
  assert.equal(nextRound(slot + 60000), slot + 7200000);
  assert.equal(nextRound(slot + 36000000 + 60000), slot + 86400000);
});

test('homepage Mở waits for readiness, clicks once and records the resulting Chrome request', {timeout: 12000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'dm-home-test-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const browser = await chromium.launch({headless: true, executablePath: process.env.MO5_TEST_CHROME ?? '/usr/bin/chromium'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  let requests = 0;
  await page.route('**/*', async route => {
    if (route.request().url().endsWith('/test/chat/grabred')) {
      requests++;
      await sleep(80);
      const body = '{"code":1,"mockSecret":"NEVER_EXPORT_THIS"}';
      return route.fulfill({contentType: 'application/json', headers: {'content-length': String(Buffer.byteLength(body))}, body});
    }
    return route.fulfill({contentType: 'text/html', body: fixture});
  });
  const delta = slot - Date.now() - 600;
  await page.addInitScript(offset => { const real = Date.now; Date.now = () => real() + offset; }, delta);
  const lines = [];
  const monitor = await createHomeSession({page, input: {url: link}}, {root, mode: 'now',
    now: () => Date.now() + delta, log: entry => lines.push(entry)});
  try {
    await page.goto(link);
    monitor.start();
    await page.evaluate(() => window.appear());
    await sleep(350);
    assert.equal(await page.evaluate(() => window.actualClicks), 0);
    await page.evaluate(() => window.enable());
    let files = [];
    const deadline = Date.now() + 4000, reports = join(root, 'reports');
    while (!files.length && Date.now() < deadline) {
      files = (await readdir(reports).catch(() => [])).filter(name => name.endsWith('.json'));
      if (!files.length) await sleep(60);
    }
    assert.equal(files.length, 1, lines.join('\n'));
    const raw = await readFile(join(reports, files[0]), 'utf8'), result = JSON.parse(raw);
    assert.equal(requests, 1);
    assert.equal(await page.evaluate(() => window.otherClicks), 0);
    assert.equal(result.outcome, 'response-received');
    assert.equal(result.applicationCode, 1);
    assert.doesNotMatch(raw, /NEVER_EXPORT_THIS/);
    const m = result.milestones;
    for (const key of ['appeared', 'clickable', 'clicked', 'entered-chat', 'request-observed', 'response-headers', 'response-finished']) {
      assert.match(m[key]?.hanoi ?? '', /\d\d:\d\d:\d\d\.\d{3}/, key);
    }
    assert.ok(m.clicked.epochMs >= slot);
    assert.ok(m['response-finished'].epochMs >= m['request-observed'].epochMs);
  } finally { await monitor.stop(); }
});

test('a verification page leaves an otherwise matching Mở control alone', {timeout: 6000}, async t => {
  const browser = await chromium.launch({headless: true, executablePath: process.env.MO5_TEST_CHROME ?? '/usr/bin/chromium'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/*', route => route.fulfill({contentType: 'text/html', body: fixture}));
  await page.goto('https://home-fixture.invalid/__verify/check#/');
  const events = [];
  await page.exposeBinding('fixtureNotice', (_, event) => { events.push(event.kind); });
  await page.evaluate(() => { window.appear(); window.enable(); });
  await page.evaluate(installHomeWatch, {key: 'fixtureWatch', binding: 'fixtureNotice', origin: 'https://home-fixture.invalid',
    path: '/mobile/', startAt: Date.now() - 10, endAt: Date.now() + 700});
  await sleep(200);
  assert.deepEqual(events, ['verification']);
  assert.equal(await page.evaluate(() => window.actualClicks), 0);
});
