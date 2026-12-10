// Read only the visible side widget. Chat history and WebSocket frames are
// deliberately not sources for this controller.
export function readSideRedbag() {
  const visible = element => {
    if (!element?.isConnected || !element.getClientRects().length) return false;
    const css = getComputedStyle(element);
    return css.display !== 'none' && css.visibility !== 'hidden' && css.pointerEvents !== 'none' &&
      !element.matches(':disabled,[disabled],[aria-disabled="true"]');
  };
  const animation = document.querySelector('.redBagAniBox');
  const control = animation?.querySelector('.aniBox');
  if (!visible(animation) || !visible(control)) return null;
  const data = animation.__vue__?.redNotifyList?.[0];
  if (!data || !['string', 'number'].includes(typeof data.red_id) || !/^[1-9]\d{0,39}$/.test(String(data.red_id)) ||
      typeof data.red_id === 'number' && !Number.isSafeInteger(data.red_id)) return null;
  if (['limit_deposit', 'limit_turnover'].some(key => data[key] != null && Number(data[key]) !== 0)) return null;
  return {redId: String(data.red_id), source: 'visible-side-redbag'};
}

export function installRedbagClicker({key, origin, startAt, endAt, binding, knownIds = []}) {
  window[key]?.stop?.('replaced');
  const known = new Set(knownIds), beforeStart = new Set();
  const state = {source: 'visible-side-redbag', plannedAttempts: 1, intervalMs: 0, pollMs: 100, phase: 'waiting-redbag',
    selectedId: null, observedAt: null, redbagClickedAt: null, firstOpenAt: null,
    redbagClicks: 0, openClicks: 0, attempts: [], finished: false, reason: null};
  let closed = false, choosing = false, selected = null, room = null, nextSearch = 0, firstMono = null;
  let readyObserver = null, readyQueued = false;
  const visible = element => {
    if (!element?.isConnected || !element.getClientRects().length ||
        element.matches(':disabled,[disabled],[aria-disabled="true"]')) return false;
    const css = getComputedStyle(element);
    return css.display !== 'none' && css.visibility !== 'hidden' && css.pointerEvents !== 'none';
  };
  function findRoom() {
    if (room && !room._isDestroyed && room.$el?.isConnected) return room;
    if (performance.now() < nextSearch) return null;
    nextSearch = performance.now() + 250;
    const queue = [document.querySelector('#app')?.__vue__], seen = new Set();
    while (queue.length && seen.size < 1000) {
      const item = queue.pop(); if (!item || seen.has(item)) continue; seen.add(item);
      if (typeof item.getChatGrabred === 'function' && 'redPackDetail' in item && 'showGrabRedPack' in item) return room = item;
      queue.push(...item.$children ?? []);
    }
    return null;
  }
  function finish(reason) {
    if (closed) return;
    closed = true; state.finished = true; state.reason = reason;
    clearInterval(poll); clearTimeout(expiry);
    readyObserver?.disconnect();
    document.removeEventListener('click', manual, true);
  }
  function safe() {
    if (closed) return false;
    if (visible(document.querySelector('#submit-btn')) && document.querySelectorAll('.imgs-container .img-wrapper').length === 6 ||
        [...document.querySelectorAll('.g-recaptcha,.h-captcha,[data-sitekey],iframe[src*="captcha"]')].some(visible)) {
      finish('verification-required'); return false;
    }
    if (location.origin !== origin || !/^#\/chatRoom(?:$|\?)/.test(location.hash) || location.pathname.startsWith('/__verify/')) {
      finish('left-chat-or-verification'); return false;
    }
    if (Date.now() >= endAt) { finish('window-ended'); return false; }
    if (window.__pa1RequestHealth?.blockedUntil > Date.now()) { finish('rate-limited'); return false; }
    return true;
  }
  function manual(event) {
    if (event.isTrusted && event.target?.closest?.('.redBagAniBox .aniBox,.getRedPackImgCon')) finish('manual-click');
  }
  function attempt() {
    if (!safe()) return;
    const vm = findRoom(), button = vm?.$el?.querySelector('.getRedPackImgCon');
    const row = {number: 1, dueOffsetMs: 0,
      actualOffsetMs: Math.round((performance.now() - firstMono) * 100) / 100,
      clicked: false, reason: null};
    state.attempts.push(row);
    if (!vm?.loginStatus) { row.reason = 'login-required'; finish('login-required'); return; }
    if (vm.showHasBeenObtained || vm.showRedPackExpired) { row.reason = 'result-already-shown'; finish('result-already-shown'); return; }
    if (!vm.showGrabRedPack || String(vm.redPackDetail?.red_id) !== selected) row.reason = 'modal-missing-or-id-changed';
    else if (vm.rbIsOpening || button?.classList.contains('rbIsOpening')) row.reason = 'site-busy';
    else if (!visible(button)) row.reason = 'button-disabled-or-hidden';
    else {
      row.clicked = true; state.openClicks++;
      if (!state.firstOpenAt) state.firstOpenAt = new Date().toISOString();
      button.click();
    }
    finish(row.clicked ? 'single-attempt-finished' : row.reason);
  }
  function openWhenReady() {
    if (!safe() || !selected || firstMono !== null) return;
    const vm = findRoom(), button = vm?.$el?.querySelector('.getRedPackImgCon');
    if (!vm?.loginStatus) { finish('login-required'); return; }
    if (vm.showHasBeenObtained || vm.showRedPackExpired) { finish('result-already-shown'); return; }
    if (!vm.showGrabRedPack || String(vm.redPackDetail?.red_id) !== selected || vm.rbIsOpening ||
        button?.classList.contains('rbIsOpening') || !visible(button)) return;
    state.phase = 'opening'; firstMono = performance.now();
    attempt();
  }
  async function choose(vm, animation, control, data) {
    choosing = true;
    const id = String(data.red_id);
    try {
      const approved = await window[binding]?.({redId: id, source: 'visible-side-redbag'});
      if (!safe()) return;
      if (approved !== true) { known.add(id); state.phase = 'waiting-redbag'; return; }
      // Props can change while Node durably reserves the round. Do not click
      // the widget if its native first item has changed in that interval.
      if (!visible(control) || String(animation.__vue__?.redNotifyList?.[0]?.red_id) !== id) {
        finish('redbag-changed-before-click'); return;
      }
      selected = id; state.selectedId = id; state.redbagClicks++;
      state.redbagClickedAt = new Date().toISOString(); state.phase = 'waiting-open-button';
      // Watch button readiness after the side click without reducing the
      // requested 100 ms polling interval for discovering a new redbag.
      readyObserver = new MutationObserver(() => {
        if (closed || readyQueued) return;
        readyQueued = true;
        queueMicrotask(() => { readyQueued = false; openWhenReady(); });
      });
      readyObserver.observe(vm.$el, {subtree: true, childList: true, attributes: true,
        attributeFilter: ['class', 'style', 'disabled', 'aria-disabled', 'hidden']});
      control.click(); queueMicrotask(openWhenReady);
      if (typeof vm.$nextTick === 'function') vm.$nextTick(openWhenReady);
    } catch { finish('authorization-unavailable'); }
    finally { choosing = false; }
  }
  function tick() {
    if (!safe()) return;
    const vm = findRoom(), animation = document.querySelector('.redBagAniBox');
    const list = animation?.__vue__?.redNotifyList;
    if (Date.now() < startAt) {
      if (Array.isArray(list)) for (const item of list) beforeStart.add(String(item.red_id));
      return;
    }
    if (selected) return openWhenReady();
    if (choosing || !vm?.loginStatus || vm.showGrabRedPack || vm.showHasBeenObtained || vm.showRedPackExpired) return;
    const control = animation?.querySelector('.aniBox'), data = list?.[0], id = String(data?.red_id);
    if (!visible(animation) || !visible(control) || !data || !/^[1-9]\d{0,39}$/.test(id) ||
        !['string', 'number'].includes(typeof data.red_id) || typeof data.red_id === 'number' && !Number.isSafeInteger(data.red_id) ||
        known.has(id) || beforeStart.has(id) || ['limit_deposit', 'limit_turnover'].some(k => data[k] != null && Number(data[k]) !== 0)) return;
    state.observedAt = new Date().toISOString(); state.phase = 'authorizing-redbag';
    void choose(vm, animation, control, data);
  }
  const poll = setInterval(tick, 100);
  const expiry = setTimeout(() => finish('window-ended'), Math.max(1, endAt - Date.now()));
  document.addEventListener('click', manual, true);
  Object.defineProperty(window, key, {configurable: true, value: {
    snapshot: () => JSON.parse(JSON.stringify(state)), stop: finish, scan: tick,
    ready: () => ({supported: !!findRoom(), loggedIn: !!findRoom()?.loginStatus})
  }});
  tick(); return true;
}
