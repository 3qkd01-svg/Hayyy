// Runs in Chrome so the measured times do not include polling from Node.
export function installHomeWatch({key, binding, origin, path, startAt, endAt, clickAlreadyObserved, selector}) {
  if (window[key]) return;
  const seen = new Set();
  const normalize = value => String(value ?? '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/\s+/g, ' ').trim();
  const normalizePath = value => value.replace(/\/{2,}/g, '/').replace(/\/?$/, '/');
  const caption = element => normalize(element.getAttribute('aria-label') || element.textContent);
  const visible = element => {
    const box = element?.getBoundingClientRect?.();
    if (!box || box.width <= 0 || box.height <= 0 || !element.isConnected) return false;
    const style = getComputedStyle(element);
    return style.visibility === 'visible' && style.display !== 'none' && Number(style.opacity) > 0;
  };
  const clickable = element => {
    if (!visible(element) || element.closest('[inert], :disabled, [disabled], [aria-disabled="true"]') ||
        getComputedStyle(element).pointerEvents === 'none') return false;
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return hit === element || element.contains(hit);
  };
  let active = true, clicked = clickAlreadyObserved, blocked = false, frame = 0, nextScan = 0, control = null;
  function report(kind, extra = {}) {
    if (seen.has(kind)) return;
    seen.add(kind);
    void window[binding]?.({kind, at: Date.now(), ...extra})?.catch(() => {});
  }
  function homePopup(root) {
    // Inspect the mounted Vue component and its rendered controls. No store
    // writes and no calls to the component's internal actions.
    const pending = [root], visited = new Set();
    while (pending.length && visited.size < 600) {
      const vm = pending.pop();
      if (!vm || visited.has(vm) || vm._isDestroyed) continue;
      visited.add(vm);
      const tag = String(vm.$vnode?.componentOptions?.tag ?? vm.$options?.name ?? '').replace(/-/g, '').toLowerCase();
      const props = vm.$props ?? vm.$vnode?.data?.attrs ?? {};
      if (tag === 'redenvrainanipop' && (vm.isShowRedEnvPop ?? props.isShowRedEnvPop) &&
          (vm.type ?? props.type) === 'chat' && visible(vm.$el)) return vm.$el;
      pending.push(...(vm.$children ?? []));
    }
    return null;
  }
  function findButton(popup) {
    if (selector) {
      try {
        const buttons = [...popup.querySelectorAll(selector)].filter(visible);
        return buttons.length === 1 ? buttons[0] : null;
      } catch { report('invalid-selector'); return null; }
    }
    const matches = [...popup.querySelectorAll('button, a, [role="button"], .aniBox, div, span')].slice(0, 450)
      .filter(element => visible(element) && /^(mo|mo bao li xi|lay mot phong bi mau do|vao phong chat)$/.test(caption(element)));
    const actionable = matches.filter(element => element.matches('button, a, [role="button"], .aniBox') ||
      ![...element.children].some(child => caption(child) === caption(element)));
    const unique = actionable.filter(element => !actionable.some(other => other !== element && other.contains(element)));
    return unique.length === 1 ? unique[0] : null;
  }
  function tick(mono) {
    if (!active) return;
    const now = Date.now();
    if (now >= endAt || location.origin !== origin) { stop(); return; }
    frame = requestAnimationFrame(tick);
    if (mono < nextScan) return;
    nextScan = mono + 16;
    if (/^\/__verify(?:\/|$)/.test(location.pathname)) { report('verification'); blocked = true; return; }
    if (normalizePath(location.pathname) !== path) return;
    if (clicked) {
      if (/^#\/chatRoom(?:$|\?)/.test(location.hash)) report('entered-chat');
      return;
    }
    if (blocked || !['', '#/'].includes(location.hash.split('?')[0])) return;
    control = null;
    const root = document.querySelector('#app')?.__vue__;
    const login = root?.$store?.getters?.['user/loginStatus'];
    if (login !== true && login !== 1) return;
    // A native error popup can precede the verification navigation.
    for (const element of [...document.querySelectorAll('[role="dialog"],.van-dialog,.van-toast,.van-notify,.van-popup,.dialog,.modal')].slice(0, 80)) {
      if (!visible(element)) continue;
      const message = normalize((element.textContent ?? '').slice(0, 512));
      if (/\[\s*475\s*\]/.test(message)) { blocked = true; report('verification'); return; }
      if (/lap lai qua thuong xuyen|qua nhieu yeu cau|too many requests/.test(message)) {
        blocked = true; report('rate-limited'); return;
      }
    }
    const popup = homePopup(root);
    if (!popup) return;
    report('appeared');
    const button = findButton(popup);
    if (!clickable(button) || button.classList.contains('rbIsOpening') || button.getAttribute('aria-busy') === 'true') return;
    control = button;
    report('clickable');
    if (now >= startAt && Date.now() < endAt && typeof button.click === 'function') {
      clicked = true;
      report('clicked');
      button.click();
    }
  }
  function onClick(event) {
    if (blocked || clicked || !control?.contains(event.target)) return;
    if (location.origin !== origin || !['', '#/'].includes(location.hash.split('?')[0])) return;
    clicked = true;
    report('clicked');
  }
  function stop() {
    active = false;
    cancelAnimationFrame(frame);
    document.removeEventListener('click', onClick, true);
  }
  window[key] = {stop, block: () => { blocked = true; }};
  document.addEventListener('click', onClick, true);
  frame = requestAnimationFrame(tick);
}
