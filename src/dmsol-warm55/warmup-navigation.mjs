import {applicationUrls} from './app-routes.mjs';
import {waitForLogin} from './legacy/startup-link120.mjs';

// Navigation only: no envelope control is clicked during the minute55 warmup.
function chatMounted() {
  if (!/^#\/chatRoom(?:$|\?)/.test(location.hash) || location.pathname.startsWith('/__verify/')) return false;
  const queue = [document.querySelector('#app')?.__vue__], seen = new Set();
  while (queue.length && seen.size < 1000) {
    const vm = queue.pop(); if (!vm || seen.has(vm)) continue; seen.add(vm);
    if (typeof vm.getChatGrabred === 'function' && 'redPackDetail' in vm && vm.loginStatus && vm.$el?.isConnected) return true;
    queue.push(...(vm.$children ?? []));
  }
  return false;
}

export async function warmChatAndHome(session, {latestAt, cancelled = () => false, mark = () => {}, roomTimeoutMs = 10000} = {}) {
  const {page, origin} = session;
  const report = {state: 'starting', chatRequestedAt: null, roomReady: false, connectionObserved: false,
    homeRequestedAt: null, homeCheckedAt: null, waitingAt: null, failure: null};
  const stopped = () => cancelled() || session.quietMode || page.isClosed() || Date.now() >= latestAt;
  const check = () => { if (stopped()) throw Error('WARMUP_STOPPED'); };
  const ensure = async () => { check(); await session.captcha?.ensure({deadlineAt: latestAt, cancelled: stopped}); check(); };
  async function visit(url, step) {
    check();
    const changed = await page.evaluate(({origin, hash, latestAt}) => {
      if (location.origin !== origin || location.pathname.startsWith('/__verify/') || window.__dmsolQuietMode || Date.now() >= latestAt) return false;
      location.hash = hash; return location.hash === hash;
    }, {origin, hash: new URL(url).hash, latestAt});
    check(); if (!changed) throw Error('WARMUP_ROUTE_NOT_READY');
    mark(step);
    // Wait for the SPA router, rather than changing the hash again before the
    // requested screen has mounted. Verification redirects are checked next.
    const settled = await page.waitForFunction(({hash, latestAt}) => {
      if (Date.now() >= latestAt || window.__dmsolQuietMode) return true;
      if (location.pathname.startsWith('/__verify/')) return true;
      const path = hash.slice(1).split('?')[0] || '/';
      const app = document.querySelector('#app')?.__vue__;
      return location.hash === hash && !!app && (!app.$route?.path || app.$route.path === path);
    }, {hash: new URL(url).hash, latestAt}, {polling: 100,
      timeout: Math.max(1, Math.min(10000, latestAt - Date.now()))}).then(() => true, () => false);
    check(); if (!settled) throw Error('WARMUP_ROUTE_NOT_READY');
  }
  try {
    check(); const routes = applicationUrls(page.url());
    await ensure();
    report.chatRequestedAt = new Date().toISOString();
    await visit(routes.chat, 'warm-chat-requested');
    report.roomReady = await page.waitForFunction(chatMounted, null, {polling: 100,
      timeout: Math.max(1, Math.min(roomTimeoutMs, latestAt - Date.now()))}).then(() => true, () => false);
    check();
    report.connectionObserved = !!session.healthy?.();
    mark(report.roomReady ? 'warm-chat-entered' : 'warm-chat-unconfirmed');
    await ensure();
    report.homeRequestedAt = new Date().toISOString();
    await visit(routes.home, 'warm-home-requested');
    await ensure();
    await waitForLogin(page, {timeoutMs: Math.max(1, Math.min(120000, latestAt - Date.now())), cancelled: stopped, pollMs: 250});
    check(); report.homeCheckedAt = new Date().toISOString(); mark('warm-home-checked');
    await session.navigation.home({latestAt}); check();
    if (new URL(page.url()).hash !== new URL(routes.waiting).hash) throw Error('WARMUP_ROUTE_NOT_READY');
    report.waitingAt = new Date().toISOString();
    report.state = report.roomReady ? 'completed' : 'chat-unconfirmed'; mark('warm-waiting-entered');
  } catch (error) {
    report.state = stopped() ? 'interrupted' : 'not-ready';
    report.failure = ['WARMUP_STOPPED', 'WARMUP_ROUTE_NOT_READY', 'LOGIN_TIMEOUT', 'CAPTCHA_OR_APP_NOT_READY'].includes(error?.message) ? error.message : 'WARMUP_NOT_READY';
  }
  return report;
}
