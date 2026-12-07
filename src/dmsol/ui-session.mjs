import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createSession as createBaseSession} from './session.mjs';
import {checkSlot, redId} from './core.mjs';
import {installRedbagClicker, readSideRedbag} from './redbag-click.mjs';
import {prepareConnectionRound, CHAT_LEAD_MS, RELOAD_LEAD_MS} from './round-preparation.mjs';
import {createScheduledReload} from './legacy/scheduled-reload.mjs';
import {createChatRecovery} from './legacy/chat-recovery.mjs';
import {createPeakWindow} from './legacy/browser-peak.mjs';
import {within} from './legacy/startup-link120.mjs';
import {readBusinessResult, parseRetryAfter} from './legacy/request-health.mjs';
import {createTransportWarmup} from './connection-state.mjs';
import {createLoopMeasurement} from './connection-diagnostics.mjs';

export async function createSession(context, page, origin, options = {}) {
  const session = await createBaseSession(context, page, origin, {...options, uiOnly: true});
  session.uiBinding = '__dmUi_' + randomUUID().replaceAll('-', '');
  await context.exposeBinding(session.uiBinding, (source, candidate) => session.uiActive?.candidate(source, candidate) ?? false);
  return session;
}

export async function runRound(session, {startAt, endAt = startAt + 60000, leadMs = CHAT_LEAD_MS,
  reloadLeadMs = RELOAD_LEAD_MS, pollMs = 100, knownIds = new Set(), reserve = async () => true,
  cancelled = () => false, recoveryGraceMs = 3000, recoveryCooldownMs = 15000, log = console.log} = {}) {
  checkSlot(startAt);
  const {context, page, origin} = session, key = '__dmClicks_' + randomUUID().replaceAll('-', '');
  const records = new Map(), transportBefore = {...session.browserPolicy.stats};
  const socketsBefore = {...session.socketStats}, loop = createLoopMeasurement(startAt - leadMs - 5000);
  let selected = null, authorized = false, finished = false, timer, recovery, peak, stoppedReason = null;
  let resolveDone; const done = new Promise(resolve => { resolveDone = resolve; });
  const report = {version: 1, build: 'dmsol', release: '1.0.0', startedAt: new Date().toISOString(),
    window: {startAt, endAt, enterChatAt: startAt - leadMs},
    control: {mode: 'side-redbag-ui', pollMs: 100, intervalMs: 0, plannedAttempts: 1, directApiCalls: 0},
    observation: null, idValidation: {source: 'visible-side-redbag', sourceVerified: false, observedId: null,
      matchingRequests: 0, blockedMismatches: 0, allSentIdsMatch: null}, requests: [], navigation: [],
    admittedCount: 0, blockedClaims: 0, rateLimit: {detected: false, until: null}, clicks: null, outcome: 'not-attempted'};
  const stopped = () => finished || cancelled() || page.isClosed() || session.navigation.failed();
  const stop = reason => { if (!finished) { finished = true; stoppedReason = reason; resolveDone(); } };
  const mark = step => { report.navigation.push({step, at: new Date().toISOString()}); log(step); };
  function limit(until = Date.now() + 60000) {
    session.claimBackoffUntil = Math.max(session.claimBackoffUntil ?? 0, until);
    report.rateLimit = {detected: true, until: session.claimBackoffUntil};
    void page.evaluate(key => window[key]?.stop('rate-limited'), key).catch(() => {});
    if (!records.size) stop('rate-limited');
  }
  const active = {
    event() {}, frame() {}, connection() {}, socketError() {},
    navigationRestoreAllowed: () => !selected && !records.size,
    health(event) { if (event.category === 'rate-limit') limit(); },
    allow(request) {
      let id;
      try {
        const body = request.postData();
        if (typeof body !== 'string' || Buffer.byteLength(body) > 1048576) throw Error('INVALID_BODY');
        id = redId(JSON.parse(body).red_id);
      } catch { report.blockedClaims++; return false; }
      if (id !== selected) { report.blockedClaims++; report.idValidation.blockedMismatches++; return false; }
      const okay = authorized && !stopped() && (!session.captcha || session.captcha.safe()) && Date.now() >= startAt &&
        Date.now() < endAt && Date.now() >= session.claimBackoffUntil && request.method() === 'POST' &&
        new URL(request.url()).origin === origin && new URL(page.url()).origin === origin &&
        request.frame() === page.mainFrame() && report.admittedCount < 1;
      if (!okay) { report.blockedClaims++; return false; }
      report.admittedCount++; return true;
    },
    async candidate(source, value) {
      if (stopped() || selected || Date.now() < startAt || Date.now() >= endAt ||
          source.page !== page || source.frame !== page.mainFrame() || new URL(page.url()).origin !== origin ||
          session.captcha && !session.captcha.safe() || value?.source !== 'visible-side-redbag') return false;
      if (Date.now() < session.claimBackoffUntil) { limit(session.claimBackoffUntil); return false; }
      const current = await page.evaluate(readSideRedbag).catch(() => null);
      if (!current || current.redId !== value.redId || stopped()) return false;
      let id; try { id = redId(current.redId); } catch { return false; }
      if (knownIds.has(id)) return false;
      selected = id;
      report.observation = {source: 'visible-side-redbag', redId: id, observedAt: Date.now()};
      report.idValidation.observedId = id; report.idValidation.sourceVerified = true;
      try { if (!await reserve(startAt, id)) { stop('round-or-id-already-reserved'); return false; } }
      catch { stop('reservation-write-failed'); return false; }
      if (stopped() || Date.now() >= endAt) return false;
      knownIds.add(id); authorized = true; recovery?.stop();
      log('DMSOL REDBAG ID ' + id + ': bam Mo MOT lan khi nut san sang.'); return true;
    }
  };
  session.active = active; session.uiActive = active;
  const isClaim = request => {
    try { return request.method() === 'POST' && new URL(request.url()).origin === origin && /\/chat\/grabred\/?$/i.test(new URL(request.url()).pathname); }
    catch { return false; }
  };
  const onRequest = request => {
    if (!isClaim(request) || !selected || records.size >= 1) return;
    let id; try { id = redId(JSON.parse(request.postData() ?? '{}').red_id); } catch { return; }
    if (id !== selected) return;
    let settle; const completed = new Promise(resolve => { settle = resolve; });
    const row = {number: records.size + 1, redId: id, sentAt: new Date().toISOString(), state: 'pending',
      httpStatus: null, applicationCode: null, responseMs: null, finishedMs: null, bodyState: 'pending'};
    records.set(request, {row, mono: performance.now(), completed, settle});
    report.requests.push(row); report.idValidation.matchingRequests++;
  };
  const onResponse = response => {
    const record = records.get(response.request()); if (!record) return;
    record.row.httpStatus = response.status(); record.row.responseMs = Math.round(performance.now() - record.mono);
    if (response.status() === 429) limit(parseRetryAfter(response.headers()['retry-after']) ?? Date.now() + 60000);
  };
  const onFinished = request => {
    const record = records.get(request); if (!record) return;
    record.row.state = 'finished'; record.row.finishedMs = Math.round(performance.now() - record.mono);
    record.bodyTask = (async () => {
      try {
        const response = await request.response();
        if (Number(response.headers()['content-length'] ?? 0) > 524288) { record.row.bodyState = 'too-large'; return; }
        const result = readBusinessResult(await response.body());
        Object.assign(record.row, result);
        if (result.applicationCode === 1049 || result.noticeCategory === 'rate-limit') limit();
      } catch { record.row.bodyState = 'unavailable'; }
    })().finally(record.settle);
  };
  const onFailed = request => {
    const record = records.get(request); if (!record) return;
    Object.assign(record.row, {state: 'failed', bodyState: 'no-response', finishedMs: Math.round(performance.now() - record.mono),
      failure: request.failure()?.errorText?.match(/ERR_[A-Z_]+/)?.[0] ?? 'NETWORK_ERROR'}); record.settle();
  };
  for (const [name, fn] of [['request', onRequest], ['response', onResponse], ['requestfinished', onFinished], ['requestfailed', onFailed]]) context.on(name, fn);
  const reload = createScheduledReload(session, {startAt, enterAt: startAt - leadMs, reloadLeadMs, pollMs, mark, cancelled: stopped});
  report.preRunReload = reload.report;
  const warmup = createTransportWarmup(session, {at: startAt - leadMs - 5000,
    latestAt: startAt - leadMs, pollMs, cancelled: stopped});
  report.connectionWarmup = warmup.report;
  let installing = false, lastSnapshot = null, firstClickObservedMono = null;
  async function ensureController() {
    if (installing || stopped() || !/^#\/chatRoom(?:$|\?)/.test(new URL(page.url()).hash) || session.captcha && !session.captcha.safe()) return false;
    installing = true;
    try {
      const present = await page.evaluate(key => !!window[key], key).catch(() => false);
      if (!present) await page.evaluate(installRedbagClicker, {key, origin, startAt, endAt, binding: session.uiBinding, knownIds: [...knownIds]});
      const ready = await page.evaluate(key => window[key]?.ready(), key).catch(() => null);
      return !!ready?.supported && !!ready?.loggedIn;
    } finally { installing = false; }
  }
  try {
    peak = createPeakWindow(session, {key: key + '_peak', startAt, endAt, leadMs, cancelled: stopped}); peak.start();
    recovery = createChatRecovery({healthy: () => authorized || session.healthy(), initiallyReady: false,
      graceMs: recoveryGraceMs, cooldownMs: recoveryCooldownMs, maxAttempts: 3,
      canObserve: () => !stopped() && !selected,
      canRecover: () => !stopped() && !selected && !session.bootstrapBusy(),
      ready: async () => ensureController(),
      recover: async () => {
        if (stopped() || selected || session.captcha && !session.captcha.safe()) return;
        mark('recovery-reload-requested'); session.liveSockets.clear(); session.lastFrame = 0;
        const resume = await session.captcha?.pauseNavigation();
        try { await page.reload({waitUntil: 'domcontentloaded', timeout: Math.min(15000, Math.max(1, endAt - Date.now()))}); }
        catch {} finally { resume?.(); }
        if (stopped()) return;
        await session.captcha?.ensure({deadlineAt: endAt, cancelled: stopped});
        if (!stopped()) await page.evaluate(() => { location.hash = '#/chatRoom'; });
      }, log: mark});
    void prepareConnectionRound(session, {startAt, endAt, leadMs, pollMs, mark, cancelled: stopped,
      reloadBeforeEntry: async () => { await reload.run(); await session.persistence?.checkpoint('before-chat'); await warmup.run(); },
      confirmChat: async () => { while (!stopped() && !selected && Date.now() < endAt) { await ensureController(); await recovery.tick(); await delay(pollMs); } }
    }).catch(() => { if (!stopped()) mark('setup-not-ready-still-observing'); });
    let polling = false;
    timer = setInterval(() => {
      if (stopped()) return stop(cancelled() ? 'user-stopped' : 'page-closed-or-site-unavailable');
      if (!selected && Date.now() >= endAt) return stop('no-visible-redbag');
      if (selected && Date.now() >= endAt + 65000) return stop('response-deadline');
      if (Date.now() < startAt - leadMs || polling) return;
      polling = true;
      void (async () => {
        await ensureController();
        if (!selected) await recovery.tick().catch(() => {});
        lastSnapshot = await within(page.evaluate(key => window[key]?.snapshot(), key).catch(() => null), 750, null);
        // A native click can start its XHR asynchronously. Do not close the
        // request gate while the site's first send is still being scheduled.
        if (lastSnapshot?.openClicks > 0 && firstClickObservedMono === null) firstClickObservedMono = performance.now();
        const awaitingFirstRequest = !records.size && firstClickObservedMono !== null &&
          performance.now() - firstClickObservedMono < 2000;
        if (lastSnapshot?.finished && !awaitingFirstRequest && (!records.size || [...records.values()].every(r => r.row.state !== 'pending' && r.row.bodyState !== 'pending'))) stop(lastSnapshot.reason);
      })().catch(() => {}).finally(() => { polling = false; });
    }, Math.min(pollMs, 100));
    await done;
    report.clicks = lastSnapshot ?? await within(page.evaluate(key => window[key]?.snapshot(), key).catch(() => null), 750, null);
    report.outcome = report.requests.some(r => r.applicationCode === 1) ? 'confirmed-success' :
      report.idValidation.blockedMismatches ? 'blocked-request-id-mismatch' : report.rateLimit.detected ? 'rate-limited' :
      !report.requests.length ? 'not-attempted' :
      report.requests.some(r => r.applicationCode === null) ? 'unknown-no-response' : 'not-confirmed';
    report.endReason = report.idValidation.blockedMismatches ? 'request-id-mismatch' :
      !selected && stoppedReason === 'window-ended' ? 'no-visible-redbag' : stoppedReason;
    report.finishedAt = new Date().toISOString();
    report.idValidation.allSentIdsMatch = report.requests.length ? report.requests.every(r => r.redId === selected) && !report.idValidation.blockedMismatches : null;
    report.recovery = recovery.snapshot(); report.media = {skipped: session.skippedMedia};
    report.cpuBoost = session.cpuBoost?.reportFor(startAt) ?? {enabled: false};
    report.siteNavigation = session.navigation.snapshot();
    report.captcha = session.captcha?.snapshot(startAt - reloadLeadMs - 1000) ?? null;
    report.connection = {bootstrap: session.connectionTracker.snapshot(startAt - reloadLeadMs - 1000),
      sockets: Object.fromEntries(Object.keys(session.socketStats).map(name => [name, session.socketStats[name] - socketsBefore[name]])),
      nodeLoop: loop.finish(), browserTasks: await within(page.evaluate(({from, to}) => window.__mo5ConnectionPerformance?.snapshot(from, to),
        {from: startAt - leadMs - 5000, to: Date.now()}).catch(() => null), 1000, null)};
    report.transport = {...session.browserPolicy.stats, forwarded: session.browserPolicy.stats.forwarded - transportBefore.forwarded};
    return JSON.parse(JSON.stringify(report));
  } finally {
    clearInterval(timer); finished = true; reload.stop(); warmup.stop(); recovery?.stop(); loop.finish();
    await within(page.evaluate(key => window[key]?.stop('round-finished'), key).catch(() => null), 750, null);
    if (session.active === active) session.active = null;
    if (session.uiActive === active) session.uiActive = null;
    for (const [name, fn] of [['request', onRequest], ['response', onResponse], ['requestfinished', onFinished], ['requestfailed', onFailed]]) context.off(name, fn);
    await peak?.finish().catch(() => {});
  }
}
