import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {installChatLight} from '../src/dmsol-quiet/legacy/chat-light.mjs';

test('quiet chat suppresses 1000 receipt rows, preserves envelope notifications and resumes receipt batching afterward', async t => {
  const browser = await chromium.launch({executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox']});
  t.after(() => browser.close());
  const context = await browser.newContext(), page = await context.newPage();
  await context.route('**/*', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><div id="app"></div>'}));
  await page.goto('https://dmsol.fixture.invalid/mobile/#/chatRoom');
  await page.evaluate(() => {
    const newArray = value => [value];
    const insert = (S,P)=>{500<S.chatLog.length&&S.chatLog.splice(0,400),S.chatLog=S.chatLog.concat(newArray(P)),"chat_red_record"==P.type?S.scrollDown+=2:S.scrollDown+=1};
    const init = (S,P)=>{S.chatLog=P,setTimeout(()=>{S.scrollDown+=1},100)};
    const state = {chatLog: [], scrollDown: 0, redNotifyList: []};
    const store = {state: {chat: state}, _mutations: {},
      _modulesNamespaceMap: {'chat/': {_rawModule: {mutations: {INSERT_CHAT_LOG: insert, INIT_CHAT_LOG: init}}}},
      _withCommit(callback) { callback(); }, commit(key, payload) { this._mutations[key][0](payload); }};
    for (const name of ['INSERT_CHAT_LOG','INIT_CHAT_LOG','CLEAN_CHAT_LOG','LOAD_MORE_CHAT_LOG','INSERT_CHAT_LOG_BY_AT_MSG',
      'ADD_RED_NOTIFY_LIST','DEL_RED_NOTIFY_LIST','WS_IS_RED_PACK']) store._mutations['chat/' + name] = [() => {}];
    store._mutations['chat/INSERT_CHAT_LOG'] = [payload => insert(state, payload)];
    store._mutations['chat/INIT_CHAT_LOG'] = [payload => init(state, payload)];
    store._mutations['chat/ADD_RED_NOTIFY_LIST'] = [payload => state.redNotifyList.push(payload)];
    const grab = function() { return 'chat/chatGrabred showRedPackExpired showRedPackDetail'; };
    document.querySelector('#app').__vue__ = {$el: document.querySelector('#app'), $children: [], $store: store,
      $options: {methods: {getChatGrabred: grab}}, getChatGrabred: grab, redPackDetail: {},
      isShowList() { return true; }, refreshChatLog() {}};
    window.fixtureStore = store;
  });
  await page.evaluate(installChatLight, {enabled: true});
  const quiet = await page.evaluate(() => {
    window.__dmsolQuietMode = true;
    const store = window.fixtureStore;
    for (let i = 0; i < 1000; i++) store.commit('chat/INSERT_CHAT_LOG', {type: 'chat_red_record', data: {chat_id: i}});
    const rowsBeforeEnvelope = store.state.chat.chatLog.length;
    store.commit('chat/ADD_RED_NOTIFY_LIST', {red_id: 777});
    store.commit('chat/INSERT_CHAT_LOG', {type: 'chat_red', data: {red_id: 777}});
    return {rowsBeforeEnvelope, stats: window.__pa1ChatLight.snapshot(),
      rows: store.state.chat.chatLog.length, ids: store.state.chat.redNotifyList.map(x => x.red_id)};
  });
  assert.equal(quiet.stats.state, 'active');
  assert.equal(quiet.rowsBeforeEnvelope, 0);
  assert.equal(quiet.stats.quietReceiptsSuppressed, 1000);
  assert.equal(quiet.stats.receiptsQueued, 0);
  assert.equal(quiet.rows, 1);
  assert.deepEqual(quiet.ids, [777]);
  await page.evaluate(() => {
    window.__dmsolQuietMode = false;
    for (let i = 0; i < 20; i++) window.fixtureStore.commit('chat/INSERT_CHAT_LOG', {type: 'chat_red_record', data: {chat_id: i}});
  });
  await page.waitForFunction(() => window.__pa1ChatLight.snapshot().receiptsApplied === 20);
  assert.equal(await page.evaluate(() => window.fixtureStore.state.chat.chatLog.length), 21);
});
