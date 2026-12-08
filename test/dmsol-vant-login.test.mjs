import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createVantFixture} from './dmsol-vant-fixture.mjs';
import {registerFileLogin as oldRegister} from '../src/dmsol-login-fix/file-login.mjs';
import {registerFileLogin as newRegister} from '../src/dmsol-vant-login/file-login.mjs';
import {waitForLogin} from '../src/dmsol-vant-login/legacy/startup-link120.mjs';

async function setup(t, register, options = {}) {
  const base = await mkdtemp(join(tmpdir(), 'dmsol-vant-login-')); t.after(() => rm(base, {recursive: true, force: true}));
  await writeFile(join(base, 'dang-nhap.txt'), 'LocalTestUser7\nFixturePwd123\n');
  const f = await createVantFixture(options); t.after(f.close);
  const logs = [], controller = register(f.page, {base, origin: 'https://vant.fixture.invalid', pollMs: 5, cooldownMs: 0, log: text => logs.push(text)});
  t.after(() => controller.stop());
  return {...f, controller, logs, async tick() { await controller.run({deadlineAt: Date.now() + 3000}); await delay(10); }};
}
for (const label of ['Click để đăng nhập', 'Đăng nhập']) test('1.2.1 reproduces the uploaded ready/entry1/attempts0 failure with the captured Vant Form: ' + label, async t => {
  const f = await setup(t, oldRegister, {label});
  await f.tick(); await f.page.waitForSelector('form'); await f.tick();
  const value = f.controller.snapshot();
  assert.equal(value.config, 'ready'); assert.equal(value.entryOpens, 1); assert.equal(value.attempts, 0);
  assert.equal(value.phase, 'form-not-supported');
  assert.equal(await f.page.evaluate(() => window.fixtureSubmits), 0);
});
for (const label of ['Click để đăng nhập', 'Đăng nhập', '点击登入']) test('the captured Vant Field/Form/Button completes one native login submission: ' + label, async t => {
  const f = await setup(t, newRegister, {label});
  const end = Date.now() + 4000;
  while (Date.now() < end && !await f.page.evaluate(() => window.fixtureSubmits)) await f.tick();
  assert.equal(await f.page.evaluate(() => window.fixtureEntryOpens), 1);
  assert.equal(await f.page.evaluate(() => window.fixtureSubmits), 1);
  assert.equal(await f.page.evaluate(() => window.fixtureRoot.username), 'LocalTestUser7');
  assert.equal(await f.page.evaluate(() => window.fixtureRoot.password), 'FixturePwd123');
  await waitForLogin(f.page,{timeoutMs:1000});
  assert.equal(f.controller.snapshot().phase, 'authenticated');
  assert.equal(f.controller.snapshot().attempts, 1);
  assert.equal(f.requests.some(r => r.url.includes('FixturePwd123') || r.url.includes('LocalTestUser7')), false);
  assert.equal(JSON.stringify({report: f.controller.snapshot(), logs: f.logs}).includes('FixturePwd123'), false);
});
test('a van-form CSS class without its verified Vue submit handler is not treated as a supported native GET form', async t => {
  const f = await setup(t, newRegister, {visible: true});
  await f.page.evaluate(() => { document.querySelector('form').__vue__ = null; });
  await f.tick();
  assert.equal(f.controller.snapshot().phase, 'form-not-supported');
  assert.equal(f.controller.snapshot().formDiagnostic.reason, 'unsupported-form-submit');
  assert.equal(f.controller.snapshot().attempts, 0);
  assert.equal(await f.page.locator('input[type=password]').inputValue(), '');
});
test('a changed external form action stops password entry even on a recognized Vant form', async t => {
  const f = await setup(t, newRegister, {visible: true});
  await f.page.evaluate(() => document.querySelector('input[type=text]').addEventListener('input', () => {
    document.querySelector('form').action = 'https://foreign.fixture.invalid/login';
  }));
  await f.tick();
  assert.equal(await f.page.locator('input[type=password]').inputValue(), '');
  assert.equal(f.controller.snapshot().attempts, 0);
  assert.equal(f.requests.some(r => r.url.startsWith('https://foreign.fixture.invalid/')), false);
});

test('remembered Vant fields matching the local file can submit once without being mistaken for different manual input', async t => {
  const f = await setup(t, newRegister, {visible: true});
  await f.page.evaluate(async () => { window.fixtureRoot.username='LocalTestUser7';window.fixtureRoot.password='FixturePwd123';await window.fixtureRoot.$nextTick(); });
  await f.tick(); await f.page.waitForFunction(() => window.fixtureSubmits === 1);
  await waitForLogin(f.page,{timeoutMs:1000});
  assert.equal(f.controller.snapshot().attempts,1);
  assert.equal(f.controller.snapshot().phase,'authenticated');
});

test('a different account manually filled in the Vant fields is preserved', async t => {
  const f = await setup(t, newRegister, {visible: true});
  await f.page.evaluate(async () => { window.fixtureRoot.username='ManualAccount3';window.fixtureRoot.password='OtherPwd456';await window.fixtureRoot.$nextTick(); });
  await f.tick();
  assert.equal(await f.page.evaluate(() => window.fixtureRoot.username),'ManualAccount3');
  assert.equal(await f.page.evaluate(() => window.fixtureRoot.password),'OtherPwd456');
  assert.equal(f.controller.snapshot().attempts,0);
  assert.equal(f.controller.snapshot().phase,'manual-input-present');
});
