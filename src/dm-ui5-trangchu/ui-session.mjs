import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {checkSlot} from './core.mjs';
import {createBootstrapTracker, createTransportWarmup} from './connection-state.mjs';
import {createLoopMeasurement, installConnectionPerformance} from './connection-diagnostics.mjs';
import {createSiteNavigation} from './site-navigation.mjs';
import {installChatLight, sanitizeChatLightSnapshot} from './legacy/chat-light.mjs';
import {createPeakWindow, installBrowserPolicy} from './legacy/browser-peak.mjs';
import {createScheduledReload, RELOAD_LEAD_MS} from './legacy/scheduled-reload.mjs';
import {parseRetryAfter, readBusinessResult} from './legacy/request-health.mjs';
import {within} from './legacy/startup-link120.mjs';
import {installHomeWatch} from './home-watch.mjs';

export const HOME_LEAD_MS = 15000;
const formatter = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Ho_Chi_Minh', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3});
export const hanoi = at => formatter.format(at).replace(',', '.');
const parse = value => { try { return new URL(value); } catch { return null; } };
const normalizedPath = value => value.replace(/\/{2,}/g, '/').replace(/\/?$/, '/');
const labels = {appeared: 'Thay popup li xi trang chu', clickable: 'Nut Mo co the bam', clicked: 'Da bam Mo',
  'entered-chat': 'Da vao phong chat', 'request-observed': 'Chrome ghi nhan yeu cau',
  'response-headers': 'Nhan HTTP', 'response-finished': 'Nhan xong phan hoi', 'request-failed': 'Yeu cau loi',
  verification: 'Cho xac minh thu cong tren Chrome', 'rate-limited': 'May chu bao gioi han tan suat',
  'invalid-selector': 'Kiem tra redbag-selector.txt'};

export async function createSession(context, page, origin, {targetUrl} = {}) {
  const session = {context, page, origin, targetUrl, socketOrigins: new Set(), liveSockets: new Set(),
    socketStats: {opens: 0, closes: 0, errors: 0, frames: 0}, lastFrame: 0, skippedMedia: 0,
    claimBackoffUntil: 0, active: null};
  await page.addInitScript(installChatLight, {enabled: true});
  await page.addInitScript(installConnectionPerformance);
  session.navigation = createSiteNavigation(context, page, origin, {targetUrl, homeHash: '#/',
    canRestore: () => !session.captcha?.busy() && !session.active?.clicked(),
    onLeave: () => { session.liveSockets.clear(); session.lastFrame = 0; }});
  session.sameFrame = request => {
    try { return parse(request.url())?.origin === origin && request.frame() === page.mainFrame(); }
    catch { return false; }
  };
  const backoff = until => { session.claimBackoffUntil = Math.max(session.claimBackoffUntil, until); };
  const bootstrap = createBootstrapTracker({onBackoff: backoff});
  session.connectionTracker = bootstrap;
  page.on('websocket', socket => {
    session.socketStats.opens++;
    try { session.socketOrigins.add(new URL(socket.url()).origin); } catch {}
    socket.on('close', () => { session.socketStats.closes++; session.liveSockets.delete(socket); });
    socket.on('socketerror', () => { session.socketStats.errors++; session.liveSockets.delete(socket); });
    socket.on('framereceived', () => { session.socketStats.frames++; session.liveSockets.add(socket); session.lastFrame = Date.now(); });
  });
  page.on('request', request => {
    if (!session.sameFrame(request)) return;
    const path = new URL(request.url()).pathname;
    const kind = request.isNavigationRequest() ? 'document' : /\/chat\/getToken\/?$/i.test(path) ? 'token' :
      /\/chat\/getChatLog\/?$/i.test(path) ? 'history' : null;
    if (kind) bootstrap.start(request, kind);
  });
  page.on('response', response => {
    if (!session.sameFrame(response.request())) return;
    const retryAfter = response.headers()['retry-after'];
    bootstrap.response(response.request(), response.status(), retryAfter);
    if (response.status() === 429) {
      backoff(parseRetryAfter(retryAfter) ?? Date.now() + 60000);
      session.active?.block('rate-limited');
    }
  });
  function settled(request, failed) {
    if (!session.sameFrame(request)) return;
    const failure = failed ? request.failure()?.errorText?.match(/ERR_[A-Z_]+/)?.[0] ?? 'NETWORK_ERROR' : null;
    bootstrap.finish(request, {failure, timing: request.timing()});
  }
  page.on('requestfinished', request => settled(request, false));
  page.on('requestfailed', request => settled(request, true));
  session.bootstrapBusy = () => bootstrap.recoveryBlocked() || !!session.captcha?.busy();
  session.browserPolicy = await installBrowserPolicy(context, page, session);
  session.homeBinding = '__dmHome_' + randomUUID().replaceAll('-', '');
  await page.exposeBinding(session.homeBinding, ({frame}, event) => {
    if (frame === page.mainFrame() && parse(page.url())?.origin === origin) session.active?.observe(event);
  });
  return session;
}

export async function runRound(session, {startAt, endAt = startAt + 60000, leadMs = HOME_LEAD_MS,
  reloadLeadMs = RELOAD_LEAD_MS, cancelled = () => false, log = console.log, selector = ''} = {}) {
  checkSlot(startAt);
  const {page, origin} = session;
  const armAt = startAt - leadMs, key = '__dmRound_' + randomUUID().replaceAll('-', '');
  const startedAt = Date.now(), milestones = {}, requests = [];
  const socketsBefore = {...session.socketStats}, skippedBefore = session.skippedMedia;
  const loop = createLoopMeasurement(armAt - 5000);
  let finished = false, installing = false, trackedRequest = null, pendingBody = null;
  const stopped = () => finished || cancelled() || page.isClosed() || session.navigation.failed();
  const report = {version: 1, build: 'dm-ui5-trangchu', release: '1.2.5-home.1',
    startedAt: new Date(startedAt).toISOString(), window: {startAt, endAt, armAt, reloadAt: startAt - reloadLeadMs},
    mode: 'home-popup-ui', milestones, requests, navigation: []};
  function stamp(kind, at = Date.now(), detail = {}) {
    if (milestones[kind]) return;
    milestones[kind] = {at: new Date(at).toISOString(), hanoi: hanoi(at), epochMs: at, ...detail};
    log(hanoi(at) + ' ' + labels[kind] + (detail.status ? ' ' + detail.status : ''));
  }
  const mark = step => { report.navigation.push({step, at: new Date().toISOString()}); log(step); };
  function block(kind) {
    if (milestones[kind]) return;
    stamp(kind);
    void page.evaluate(key => window[key]?.block(), key).catch(() => {});
  }
  const active = {clicked: () => !!milestones.clicked, block, observe(event) {
    if (!event || stopped() || !['appeared', 'clickable', 'clicked', 'entered-chat', 'verification', 'rate-limited', 'invalid-selector'].includes(event.kind) ||
        !Number.isSafeInteger(event.at) || event.at < startedAt - 1000 || event.at > Date.now() + 2000) return;
    if (event.kind === 'verification') block('verification');
    else if (event.kind === 'rate-limited') {
      session.claimBackoffUntil = Math.max(session.claimBackoffUntil, Date.now() + 60000);
      block('rate-limited');
    }
    else if (event.kind !== 'clicked' || !milestones.verification && !milestones['rate-limited']) stamp(event.kind, event.at);
  }};
  session.active = active;
  function onRequest(request) {
    if (trackedRequest || !milestones.clicked || !session.sameFrame(request) || request.method() !== 'POST') return;
    if (!/\/chat\/grabred\/?$/i.test(new URL(request.url()).pathname)) return;
    trackedRequest = request;
    stamp('request-observed');
    requests.push({sentAt: milestones['request-observed'].at, state: 'pending', httpStatus: null, applicationCode: null});
  }
  function onResponse(response) {
    if (response.request() !== trackedRequest) return;
    stamp('response-headers', Date.now(), {status: response.status()});
    requests[0].httpStatus = response.status();
  }
  function onFinished(request) {
    if (request !== trackedRequest) return;
    const at = Date.now();
    requests[0].state = 'finished';
    pendingBody = (async () => {
      try {
        const response = await request.response();
        const length = Number(response?.headers()['content-length']);
        if (length > 0 && length <= 524288) {
          const {applicationCode, bodyState, noticeCategory} = readBusinessResult(await response.body());
          Object.assign(requests[0], {applicationCode: applicationCode ?? null, bodyState});
          if (applicationCode === 1049 || noticeCategory === 'rate-limit') {
            session.claimBackoffUntil = Math.max(session.claimBackoffUntil, Date.now() + 60000);
            block('rate-limited');
          }
        }
      } catch {}
    })();
    stamp('response-finished', at);
  }
  function onFailed(request) {
    if (request !== trackedRequest) return;
    stamp('request-failed');
    Object.assign(requests[0], {state: 'failed', failure: request.failure()?.errorText?.match(/ERR_[A-Z_]+/)?.[0] ?? 'NETWORK_ERROR'});
  }
  function onFrame(frame) {
    if (frame !== page.mainFrame() || !milestones.clicked) return;
    const url = parse(frame.url());
    if (url?.origin === origin && /^#\/chatRoom(?:\?|$)/.test(url.hash)) stamp('entered-chat');
  }
  const listeners = [['request', onRequest], ['response', onResponse], ['requestfinished', onFinished],
    ['requestfailed', onFailed], ['framenavigated', onFrame]];
  for (const [event, handler] of listeners) page.on(event, handler);
  const reload = createScheduledReload(session, {startAt, enterAt: armAt, reloadLeadMs, mark, cancelled: stopped});
  const peak = createPeakWindow(session, {key: key + '_peak', startAt, endAt, leadMs, cancelled: stopped});
  const warmup = createTransportWarmup(session, {at: armAt - 5000, latestAt: armAt,
    cancelled: () => stopped() || !!session.captcha?.busy()});
  try {
    peak.start();
    void reload.run().then(() => session.persistence?.checkpoint('before-home-watch')).catch(() => {
      if (!stopped()) mark('scheduled-reload-not-ready');
    });
    void warmup.run().catch(() => {});
    const path = normalizedPath(new URL(session.targetUrl).pathname);
    while (!stopped() && Date.now() < endAt + (trackedRequest ? 65000 : 0)) {
      const now = Date.now();
      if (milestones['response-finished'] || milestones['request-failed']) break;
      if (now >= armAt) {
        if (session.captcha?.busy()) block('verification');
        if (now < session.claimBackoffUntil) block('rate-limited');
        if (!installing && now < endAt && !milestones.verification && !milestones['rate-limited'] &&
            (!session.captcha || session.captcha.safe()) && session.navigation.onTarget()) {
          installing = true;
          void page.evaluate(installHomeWatch, {key, binding: session.homeBinding, origin, path, selector,
            startAt, endAt, clickAlreadyObserved: !!milestones.clicked}).catch(() => {}).finally(() => { installing = false; });
        }
      }
      await delay(now < armAt ? Math.min(250, armAt - now) : 100);
    }
    await within(pendingBody, 1000, null);
    report.finishedAt = new Date().toISOString();
    report.outcome = requests[0]?.applicationCode === 1 ? 'confirmed-success' : milestones.verification ? 'verification-required' :
      milestones['rate-limited'] ? 'rate-limited' : milestones['response-finished'] ? 'response-received' :
      milestones['request-failed'] ? 'request-failed' : stopped() ? 'stopped' : trackedRequest ? 'response-deadline' :
      milestones.clicked ? 'no-claim-request-observed' : milestones.appeared ? 'open-button-not-ready' : 'popup-not-observed';
    const gap = (a, b) => milestones[a] && milestones[b] ? milestones[b].epochMs - milestones[a].epochMs : null;
    report.durationsMs = {appearanceToClickable: gap('appeared', 'clickable'), clickableToClick: gap('clickable', 'clicked'),
      clickToChat: gap('clicked', 'entered-chat'), clickToResponse: gap('clicked', 'response-headers'),
      clickToFinished: gap('clicked', 'response-finished')};
    report.connection = {startup: session.startup ?? null, bootstrap: session.connectionTracker.snapshot(startAt - reloadLeadMs - 1000),
      sockets: Object.fromEntries(Object.keys(session.socketStats).map(key => [key, session.socketStats[key] - socketsBefore[key]])),
      nodeLoop: loop.finish(), browserTasks: await within(page.evaluate(({from, to}) => window.__mo5ConnectionPerformance?.snapshot(from, to),
        {from: armAt - 5000, to: Date.now()}).catch(() => null), 750, null)};
    report.preRunReload = reload.report;
    report.connectionWarmup = warmup.report;
    report.media = {skipped: session.skippedMedia, skippedDuringRound: session.skippedMedia - skippedBefore};
    report.transport = {...session.browserPolicy.stats, transport: 'browser-native'};
    report.browserPeak = await peak.finish().catch(() => null);
    report.rateLimit = {detected: Boolean(milestones['rate-limited']), until: session.claimBackoffUntil || null};
    report.cpuBoost = session.cpuBoost?.reportFor(startAt) ?? {enabled: false};
    report.siteNavigation = session.navigation.snapshot();
    report.verification = session.captcha?.snapshot(startAt - reloadLeadMs - 1000) ?? null;
    report.chatLight = sanitizeChatLightSnapshot(await within(page.evaluate(() => window.__pa1ChatLight?.snapshot()).catch(() => null), 750, null));
    return structuredClone(report);
  } finally {
    finished = true;
    reload.stop(); warmup.stop(); loop.finish();
    if (session.active === active) session.active = null;
    for (const [event, handler] of listeners) page.off(event, handler);
    await within(page.evaluate(key => window[key]?.stop(), key).catch(() => null), 750, null);
    await peak.finish().catch(() => {});
  }
}
