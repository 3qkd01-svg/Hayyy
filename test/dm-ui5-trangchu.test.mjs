import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {chromium} from 'playwright-core';
import {run} from '../src/dm-ui5-trangchu/cli.mjs';
import {runRound} from '../src/dm-ui5-trangchu/ui-session.mjs';

const profileName = 'RedEnvRainAniPop';
const slot = Date.parse('2030-01-01T11:00:00+07:00');
const origin = 'https://home-fixture.invalid';

async function simulate(t, {verify = false} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dm-ui5-trangchu-test-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const browser = await chromium.launch({headless: true, executablePath: process.env.MO5_TEST_CHROME ?? '/usr/bin/chromium'});
  const realNow = Date.now, shift = slot - realNow() - 4400;
  let documents = 0, claimRequests = 0, stop;
  Date.now = () => realNow() + shift;
  let prompts = 0;
  const io = {question: () => {
    if (prompts++ === 0) return Promise.resolve('');
    if (prompts === 2) return Promise.resolve(origin + '/mobile/#/lottery/48');
    return new Promise(resolve => { stop = resolve; });
  }, close() {}};
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async options => {
    const context = await newContext(options);
    assert.deepEqual(options.viewport, {width: 400, height: 900});
    await context.addInitScript(offset => { const real = Date.now; Date.now = () => real() + offset; }, shift);
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/fixture/chat/grabred') {
        claimRequests++;
        const body = '{"code":1,"private":"test-secret-should-not-be-in-report"}';
        return route.fulfill({contentType: 'application/json', headers: {'content-length': String(Buffer.byteLength(body))}, body});
      }
      if (request.isNavigationRequest()) documents++;
      return route.fulfill({status: verify && documents >= 2 ? 475 : 200, contentType: 'text/html', body: `<!doctype html>
        <meta charset="utf-8"><main id="app"><button id="unrelated">Mở</button>
        <div id="popup" style="display:none"><button id="claim" disabled>Mở</button></div></main><script>
        const popup=document.getElementById('popup'), claim=document.getElementById('claim');
        const vm={$el:popup, $options:{name:${JSON.stringify(profileName)}}, type:'chat', isShowRedEnvPop:false};
        document.getElementById('app').__vue__={$children:[vm],$store:{getters:{'user/loginStatus':true}}};
        document.getElementById('unrelated').onclick=()=>{throw Error('unrelated click');};
        claim.onclick=()=>{location.hash='#/chatRoom';fetch('/fixture/chat/grabred',{method:'POST'});};
        setTimeout(()=>{vm.isShowRedEnvPop=true;popup.style.display='block';},Math.max(0,${slot}-Date.now()-180));
        setTimeout(()=>{claim.disabled=false;},Math.max(0,${slot}-Date.now()+100));
        </script>`});
    });
    return context;
  };
  try {
    const status = await run({base: root, io, launch: async () => browser, firstStartAt: slot, loginTimeoutMs: 5000,
      roundRunner: async (session, options) => {
        const report = await runRound(session, {...options, leadMs: 900, reloadLeadMs: 1850, endAt: slot + 750, log: () => {}});
        stop();
        return report;
      }});
    assert.equal(status.ok, true);
    const reports = join(root, 'reports'), files = (await readdir(reports)).filter(name => name.startsWith('dm-ui5-trangchu-'));
    assert.equal(files.length, 1);
    const raw = await readFile(join(reports, files[0]), 'utf8');
    return {documents, claimRequests, report: JSON.parse(raw), raw, root};
  } finally { Date.now = realNow; await browser.close().catch(() => {}); }
}

test('start.cmd entrypoint logic keeps the DM reload and reports a single homepage click', {timeout: 14000}, async t => {
  const {documents, claimRequests, report, raw, root} = await simulate(t);
  assert.equal(documents, 2);
  assert.equal(claimRequests, 1);
  assert.equal(report.outcome, 'confirmed-success');
  assert.equal(report.preRunReload.state, 'reloaded');
  assert.equal(report.requests[0].httpStatus, 200);
  assert.equal(report.requests[0].applicationCode, 1);
  assert.ok(report.connection.bootstrap.requests.some(row => row.kind === 'document'));
  assert.ok(report.connection.nodeLoop.samples > 0);
  assert.ok(report.cpuBoost.state);
  assert.doesNotMatch(raw, /test-secret-should-not-be-in-report/);
  for (const key of ['appeared', 'clickable', 'clicked', 'entered-chat', 'response-headers', 'response-finished']) {
    assert.match(report.milestones[key]?.hanoi ?? '', /\d\d:\d\d:\d\d\.\d{3}/, key);
  }
  assert.ok(report.milestones.clicked.epochMs >= slot);
  assert.ok(report.durationsMs.appearanceToClickable >= 0);
  const link = JSON.parse(await readFile(join(root, 'link-login/link.json'), 'utf8'));
  assert.equal(link.url, origin + '/mobile/#/');
});

test('a 475 after the scheduled refresh holds the run even if the popup becomes interactive', {timeout: 14000}, async t => {
  const {documents, claimRequests, report} = await simulate(t, {verify: true});
  assert.equal(documents, 2);
  assert.equal(claimRequests, 0);
  assert.equal(report.outcome, 'verification-required');
  assert.equal(report.milestones.clicked, undefined);
  assert.ok(report.verification.pending.sources.includes('http-status-475'));
});
