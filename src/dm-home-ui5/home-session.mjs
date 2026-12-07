import {randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {HOURS} from './schedule.mjs';
import {atomicJson, textSetting} from './saved-data.mjs';
import {installHomeWatch} from './home-watch.mjs';

const format = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Ho_Chi_Minh', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3});
const hanoi = at => format.format(at).replace(',', '.');
const labels = {
  appeared: 'Thay popup li xi trang chu', clickable: 'Nut Mo co the bam', clicked: 'Da bam Mo tren trang chu',
  'entered-chat': 'Da vao phong chat', 'request-observed': 'Chrome ghi nhan yeu cau',
  'response-headers': 'Nhan HTTP', 'response-finished': 'Nhan xong phan hoi', 'request-failed': 'Yeu cau loi',
  verification: 'Trang yeu cau xac minh. Hay thao tac truc tiep tren Chrome',
  'invalid-selector': 'Bo chon trong redbag-selector.txt khong hop le', 'rate-limited': 'May chu bao gioi han tan suat',
};

export function nextRound(now) {
  const day = Math.floor((now + 25200000) / 86400000) * 86400000 - 25200000;
  return HOURS.map(h => day + h * 3600000).find(at => now < at + 60000) ?? day + 86400000 + HOURS[0] * 3600000;
}

export async function createHomeSession(record, {root, mode, log = console.log, now = Date.now} = {}) {
  const {page, input} = record;
  const url = new URL(input.url), origin = url.origin;
  const path = url.pathname.replace(/\/{2,}/g, '/').replace(/\/?$/, '/');
  const binding = '__home_' + randomUUID().replaceAll('-', '');
  const controller = new AbortController(), {signal} = controller;
  const selector = await textSetting(join(root, 'redbag-selector.txt'));
  let round = null, task, held = false, cooldown = 0, started = false;
  const stopped = () => signal.aborted || page.isClosed();
  const urlFor = value => { try { return new URL(value); } catch { return null; } };
  const stamp = at => ({utc: new Date(at).toISOString(), hanoi: hanoi(at), epochMs: at});
  function note(run, kind, at = now(), detail = {}) {
    if (run?.milestones[kind]) return;
    if (run) run.milestones[kind] = {...stamp(at), ...detail};
    log(hanoi(at) + '  ' + labels[kind] + (detail.status ? ' ' + detail.status : ''));
  }
  function block(kind) {
    if (kind === 'verification') held = true;
    if (round) {
      note(round, kind);
      void page.evaluate(key => window[key]?.block(), round.key).catch(() => {});
    } else if (kind === 'verification') log(labels.verification);
  }
  function own(request) {
    try { return urlFor(request.url())?.origin === origin && request.frame() === page.mainFrame(); }
    catch { return false; }
  }
  await page.exposeBinding(binding, ({frame}, entry) => {
    if (frame !== page.mainFrame() || urlFor(page.url())?.origin !== origin || !round || !entry ||
        !['appeared', 'clickable', 'clicked', 'entered-chat', 'verification', 'invalid-selector'].includes(entry.kind) ||
        !Number.isSafeInteger(entry.at) || entry.at < round.armedAt - 2000 || entry.at > now() + 2000) return;
    if (entry.kind === 'verification') block('verification');
    else note(round, entry.kind, entry.at);
  });
  function startResponse(request) {
    const run = round;
    if (!run?.milestones.clicked || run.request || request.method() !== 'POST' || !own(request) ||
        !/\/chat\/grabred\/?$/i.test(urlFor(request.url()).pathname)) return;
    run.request = request;
    note(run, 'request-observed');
  }
  function onFrame(frame) {
    if (frame !== page.mainFrame()) return;
    const current = urlFor(frame.url());
    if (current?.origin !== origin) return;
    if (/^\/__verify(?:\/|$)/.test(current.pathname) && !held) block('verification');
    if (round?.milestones.clicked && /^#\/chatRoom(?:$|\?)/.test(current.hash)) note(round, 'entered-chat');
  }
  function onResponse(response) {
    const request = response.request();
    if (!own(request)) return;
    if (response.status() === 475 && !held) block('verification');
    if (request.isNavigationRequest() && response.ok() && path === urlFor(response.url())?.pathname.replace(/\/{2,}/g, '/').replace(/\/?$/, '/')) held = false;
    if (response.status() === 429) {
      const header = response.headers()['retry-after'];
      const seconds = /^\d{1,10}$/.test(header ?? '') ? Number(header) : null;
      cooldown = Math.max(cooldown, now() + 60000, seconds === null ? Date.parse(header ?? '') || 0 : now() + seconds * 1000);
      block('rate-limited');
    }
    if (round?.request === request) note(round, 'response-headers', now(), {status: response.status()});
  }
  async function onFinished(request) {
    const run = round;
    if (run?.request !== request) return;
    const at = now();
    try {
      const response = await request.response(), headers = response?.headers() ?? {};
      const length = Number(headers['content-length']);
      if (headers['content-type']?.includes('application/json') && length > 0 && length <= 16384) {
        const body = await response.body();
        if (body.length <= 16384) {
          const code = JSON.parse(body).code;
          if (Number.isInteger(code) && Math.abs(code) < 100000) run.applicationCode = code;
        }
      }
    } catch {}
    note(run, 'response-finished', at);
  }
  function onFailed(request) {
    if (round?.request === request) note(round, 'request-failed');
  }
  const listeners = [['framenavigated', onFrame], ['request', startResponse], ['response', onResponse],
    ['requestfinished', onFinished], ['requestfailed', onFailed]];
  for (const [name, listener] of listeners) page.on(name, listener);
  const pause = ms => sleep(ms, undefined, {signal}).catch(() => {});
  async function loop() {
    let slot = nextRound(now());
    while (!stopped()) {
      log('Cho tai trang chu. Phien ' + hanoi(slot) + ' gio Ha Noi.');
      while (!stopped() && now() < slot - 15000) await pause(Math.min(1000, slot - 15000 - now()));
      if (stopped()) break;
      if (now() >= slot + 60000) { slot = nextRound(now()); continue; }
      const run = {key: binding + '_' + slot, mode, armedAt: now(), startAt: slot, endAt: slot + 60000,
        milestones: {}, applicationCode: null, request: null};
      round = run;
      let installing = false;
      try {
        while (!stopped()) {
          const m = run.milestones;
          if (m['response-finished'] || m['request-failed']) break;
          if (now() >= run.endAt + (run.request ? 65000 : 0)) break;
          const current = urlFor(page.url());
          if (held || /^\/__verify(?:\/|$)/.test(current?.pathname ?? '')) {
            if (!m.verification) note(run, 'verification');
          } else if (now() < cooldown) {
            if (!m['rate-limited']) note(run, 'rate-limited');
          } else if (!m.verification && !m['rate-limited'] && !installing && now() < run.endAt && current?.origin === origin) {
            installing = true;
            void page.evaluate(installHomeWatch, {key: run.key, binding, origin, path, startAt: slot, endAt: run.endAt,
              clickAlreadyObserved: Boolean(m.clicked), selector}).catch(() => {}).finally(() => { installing = false; });
          }
          await pause(250);
        }
        const {key, request, ...data} = run;
        const m = run.milestones;
        const between = (a, b) => m[a] && m[b] ? m[b].epochMs - m[a].epochMs : null;
        const report = {version: 1, build: 'dm-home-ui5', ...data, finishedAt: stamp(now()),
          outcome: m.verification ? 'verification-required' : m['rate-limited'] ? 'rate-limited' :
            m['response-finished'] ? 'response-received' : m['request-failed'] ? 'request-failed' :
            stopped() ? 'stopped' : request ? 'response-deadline' :
            m.clicked ? 'no-claim-request-observed' : m.appeared ? 'open-button-not-ready' : 'popup-not-observed',
          durationsMs: {appearanceToClickable: between('appeared', 'clickable'), clickableToClick: between('clickable', 'clicked'),
            clickToChat: between('clicked', 'entered-chat'), clickToResponse: between('clicked', 'response-headers'),
            clickToFinished: between('clicked', 'response-finished')}};
        const folder = join(root, 'reports');
        await mkdir(folder, {recursive: true, mode: 0o700});
        await atomicJson(join(folder, 'dm-home-ui5-' + slot + '-' + run.armedAt + '.json'), report);
        log('Ket qua ' + report.outcome + (run.applicationCode === null ? '' : '. Ma ung dung ' + run.applicationCode) + '. Xem thu muc reports.');
      } finally {
        round = null;
        void page.evaluate(key => window[key]?.stop(), run.key).catch(() => {});
      }
      if (!stopped() && !held && /^#\/chatRoom(?:$|\?)/.test(urlFor(page.url())?.hash ?? '')) {
        await pause(300000);
        if (!stopped() && !held) void page.evaluate(({origin, path}) => {
          if (location.origin === origin && location.pathname.replace(/\/{2,}/g, '/').replace(/\/?$/, '/') === path &&
              /^#\/chatRoom(?:$|\?)/.test(location.hash)) location.hash = '#/';
        }, {origin, path}).catch(() => {});
      }
      slot = nextRound(Math.max(now(), slot + 60000));
    }
  }
  return {
    start() { if (!started && !stopped()) { started = true; task = loop().catch(() => log('Khong theo doi duoc phien. Kiem tra Chrome va thu muc reports.')); } },
    canSave: () => !round && !held,
    async stop() {
      if (!signal.aborted) {
        controller.abort();
        if (round) void page.evaluate(key => window[key]?.stop(), round.key).catch(() => {});
        for (const [name, listener] of listeners) page.off(name, listener);
      }
      await task;
    },
  };
}
