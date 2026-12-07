import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {createQuietVerification} from '../src/dmsol-quiet/quiet-verification.mjs';
import {returnToWaiting} from '../src/dmsol-quiet/cli.mjs';

class Page extends EventEmitter {
  address = 'https://dmsol.fixture.invalid/mobile/?platfrom=app#/lottery/48';
  evaluations = 0;
  frame = {};
  url() { return this.address; }
  isClosed() { return false; }
  mainFrame() { return this.frame; }
  async evaluate() { this.evaluations++; return {app: true, challenge: false, documentId: 1}; }
}

test('quiet mode stops polling, releases a model and restores the original gate without eagerly loading it again', async () => {
  const page = new Page();
  let created = 0, disposed = 0;
  const gate = createQuietVerification({page, origin: 'https://dmsol.fixture.invalid', waitingUrl: page.url(), pollMs: 10,
    classifierFactory: async () => ({source: {model: 'test-' + (++created)}, classify() {}, async dispose() { disposed++; }})});
  try {
    await gate.prepare(); await gate.ensure({deadlineAt: Date.now() + 1000});
    assert.equal(gate.safe(), true);
    gate.suspend();
    assert.equal(gate.snapshot().mode, 'quiet');
    assert.equal(gate.safe(), true);
    await delay(30);
    const count = page.evaluations;
    await delay(50);
    assert.equal(page.evaluations, count);
    assert.equal(disposed, 1);
    assert.equal(gate.snapshot().model.state, 'released');
    page.address = page.address.replace('#/lottery/48', '#/chatRoom');
    assert.equal(gate.safe(), true);
    gate.resume(); await gate.ensure({deadlineAt: Date.now() + 1000});
    assert.equal(gate.snapshot().mode, 'active');
    assert.equal(created, 1);
    await gate.prepare();
    assert.equal(created, 2);
  } finally { await gate.stop(); }
  assert.equal(disposed, 2);
});

test('a full document request or verification path never reuses stale readiness during quiet mode', async () => {
  const page = new Page();
  const gate = createQuietVerification({page, origin: 'https://dmsol.fixture.invalid', waitingUrl: page.url(), pollMs: 10,
    classifierFactory: async () => ({classify() {}, async dispose() {}})});
  try {
    await gate.ensure({deadlineAt: Date.now() + 1000}); gate.suspend();
    assert.equal(gate.safe(), true);
    page.emit('request', {resourceType: () => 'document', frame: () => page.mainFrame()});
    assert.equal(gate.safe(), false);
    await assert.rejects(gate.ensure({}), /CAPTCHA_OR_APP_NOT_READY/);
    page.address = 'https://dmsol.fixture.invalid/__verify/check';
    assert.equal(gate.safe(), false);
    assert.equal(gate.busy(), true);
  } finally { await gate.stop(); }
});

test('post-round order is reload, verification check and lottery48 without holding chat for five minutes', async () => {
  const events = [];
  const page = {address: 'https://dmsol.fixture.invalid/mobile/#/chatRoom', isClosed: () => false,
    async reload() { events.push('reload'); }, url() { return this.address; }};
  const session = {page, captcha: {
    async pauseNavigation() { events.push('pause'); return () => events.push('resume'); },
    async ensure() { events.push('verification-check'); }
  }, navigation: {async home() { events.push('lottery48'); page.address = 'https://dmsol.fixture.invalid/mobile/#/lottery/48'; return true; }}};
  const report = await returnToWaiting(session);
  assert.deepEqual(events, ['pause', 'reload', 'resume', 'verification-check', 'lottery48']);
  assert.equal(report.state, 'waiting-room');
});
