import {setTimeout as delay} from 'node:timers/promises';
import {within} from './legacy/startup-link120.mjs';

export function installStart2Probe({key, origin}) {
  if (location.origin !== origin || window[key]) return;
  Object.defineProperty(window, key, {value: {probe() {
    const root = document.querySelector('#app')?.__vue__, queue = [root], seen = new Set();
    let room = false;
    while (queue.length && seen.size < 1000) {
      const item = queue.pop();
      if (!item || seen.has(item)) continue;
      seen.add(item);
      if (typeof item.getChatGrabred === 'function' && 'redPackDetail' in item && 'showGrabRedPack' in item) { room = true; break; }
      queue.push(...item.$children ?? []);
    }
    return {supported: room, loggedIn: [true, 1].includes(root?.$store?.getters?.['user/loginStatus']), mode: 'native-ui'};
  }}});
}

export function createChatReloadCycle(session, {key, endAt, intervalMs = 45000, anchorAt = Date.now(),
  cancelled = () => false, onChatReady, mark = () => {}, now = Date.now} = {}) {
  if (!Number.isFinite(intervalMs) || intervalMs < 1) throw Error('INVALID_RELOAD_INTERVAL');
  const {page, origin} = session;
  const controller = new AbortController();
  const timerOrigin = performance.now() - (now() - anchorAt);
  const elapsed = () => performance.now() - timerOrigin;
  const report = {enabled: true, intervalMs, anchorAt, nextAt: anchorAt + intervalMs,
    skippedTicks: 0, cycles: [], stoppedAt: null, stopReason: null};
  let task, nextOffset = intervalMs;
  const stopped = () => controller.signal.aborted || cancelled() || page.isClosed() || now() >= endAt;
  const timeout = () => Math.max(1, Math.min(15000, endAt - now()));
  const sleep = async ms => {
    try { await delay(Math.max(1, ms), undefined, {signal: controller.signal}); }
    catch (error) { if (error.name !== 'AbortError') throw error; }
  };
  function stop(reason = 'stopped') {
    if (!controller.signal.aborted) {
      report.stoppedAt = now(); report.stopReason = reason; controller.abort();
    }
  }

  async function applicationReady() {
    if (session.captcha) return session.captcha.confirmLoadedApplication?.() ?? false;
    return within(page.evaluate(origin => {
      const root = document.querySelector('#app')?.__vue__;
      return location.origin === origin && !location.pathname.startsWith('/__verify/') &&
        document.readyState === 'complete' && !!root && [true, 1].includes(root.$store?.getters?.['user/loginStatus']);
    }, origin).catch(() => false), 1000, false);
  }

  async function reloadOnce(row) {
    const began = await within(page.evaluate(({key, origin, endAt}) => {
      if (location.origin !== origin || Date.now() >= endAt) return 'page-unavailable';
      const visible = element => !!element?.getClientRects().length && getComputedStyle(element).visibility !== 'hidden';
      if (location.pathname.startsWith('/__verify/') ||
          visible(document.querySelector('#submit-btn')) && document.querySelectorAll('.imgs-container .img-wrapper').length === 6 ||
          [...document.querySelectorAll('.g-recaptcha,.h-captcha,[data-sitekey],iframe[src*="captcha"]')].some(visible)) return 'verification-required';
      const clicker = key ? window[key] : null;
      clicker?.scan?.();
      const state = clicker?.snapshot();
      if (state?.selectedId || state?.phase === 'authorizing-redbag') return 'envelope-pending';
      const root = document.querySelector('#app')?.__vue__;
      if (document.readyState !== 'complete' || ![true, 1].includes(root?.$store?.getters?.['user/loginStatus'])) return 'page-unavailable';
      clicker?.stop('reload-cycle');
      location.hash = '#/lottery/48';
      return 'lottery-requested';
    }, {key, origin, endAt}).catch(() => 'page-unavailable'), 1000, 'page-unavailable');
    row.state = began;
    if (!['lottery-requested', 'verification-required'].includes(began) || stopped()) return;
    if (began === 'lottery-requested') {
      mark('cycle-lottery-requested');
      const lottery = await page.waitForFunction(() => {
        const root = document.querySelector('#app')?.__vue__;
        return location.hash === '#/lottery/48' && !!root && (!root.$route?.path || root.$route.path === '/lottery/48');
      }, null, {timeout: timeout(), polling: 100}).then(() => true, () => false);
      if (!lottery || stopped()) return;
      row.reloadRequestedAt = now(); mark('cycle-reload-requested');
      try { await page.reload({waitUntil: 'load', timeout: timeout()}); }
      catch { row.loadError = 'LOAD_TIMEOUT_OR_NETWORK_ERROR'; }
    } else mark('cycle-verification-required');
    if (stopped()) return;
    row.state = 'waiting-application';
    while (!stopped() && !await applicationReady()) await sleep(250);
    if (stopped()) return;
    row.loadedAt = now(); mark('cycle-application-loaded');
    const routed = await within(page.evaluate(({origin, endAt}) => {
      if (location.origin !== origin || location.pathname.startsWith('/__verify/') || Date.now() >= endAt) return false;
      window.__dmsolQuietMode = true;
      location.hash = '#/chatRoom';
      return true;
    }, {origin, endAt}).catch(() => false), 1000, false);
    if (!routed || stopped()) return;
    const chat = await page.waitForFunction(() => {
      if (location.hash !== '#/chatRoom') return false;
      const queue = [document.querySelector('#app')?.__vue__], seen = new Set();
      while (queue.length && seen.size < 1000) {
        const item = queue.pop();
        if (!item || seen.has(item)) continue;
        seen.add(item);
        if (typeof item.getChatGrabred === 'function' && 'redPackDetail' in item && item.loginStatus && item.$el?.isConnected) return true;
        queue.push(...item.$children ?? []);
      }
      return false;
    }, null, {timeout: timeout(), polling: 100}).then(() => true, () => false);
    if (!chat || stopped()) return;
    row.chatEnteredAt = now(); row.state = 'chat-ready';
    await onChatReady();
    mark('cycle-chat-ready');
  }

  async function run() {
    try {
      while (!stopped()) {
        while (!stopped() && elapsed() < nextOffset) await sleep(Math.min(250, nextOffset - elapsed()));
        if (stopped()) break;
        const row = {scheduledAt: report.nextAt, startedAt: now(), state: 'starting'};
        report.cycles.push(row);
        try { await reloadOnce(row); }
        catch { row.state = 'reload-interrupted'; }
        row.finishedAt = now();
        if (row.state === 'envelope-pending') {
          while (!stopped()) await sleep(100);
          break;
        }
        const next = (Math.floor(elapsed() / intervalMs) + 1) * intervalMs;
        report.skippedTicks += Math.max(0, Math.round((next - nextOffset) / intervalMs) - 1);
        nextOffset = next;
        report.nextAt = anchorAt + nextOffset;
      }
    } finally {
      stop(cancelled() ? 'cancelled-or-envelope-selected' : now() >= endAt ? 'window-ended' : 'stopped');
    }
  }

  return {report, stop, run: () => task ??= run()};
}
