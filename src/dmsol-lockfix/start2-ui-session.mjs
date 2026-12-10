import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createSession as createBaseSession} from './session.mjs';
import {checkSlot, redId} from './core.mjs';
import {installRedbagClicker, readSideRedbag} from './start2-clicker.mjs';
import {CHAT_LEAD_MS, RELOAD_LEAD_MS} from './round-preparation.mjs';
import {createScheduledReload} from './legacy/scheduled-reload.mjs';
import {within, waitForLogin} from './legacy/startup-link120.mjs';
import {readBusinessResult, parseRetryAfter} from './legacy/request-health.mjs';
import {createChatReloadCycle, installStart2Probe} from './start2-reload.mjs';

export async function createSession(context, page, origin, options = {}) {
  const session = await createBaseSession(context, page, origin, {...options, uiOnly: true, minimal: true});
  session.uiBinding = '__dmUi_' + randomUUID().replaceAll('-', '');
  await context.exposeBinding(session.uiBinding, (source, candidate) => session.uiActive?.candidate(source, candidate) ?? false);
  await context.addInitScript(installStart2Probe, {key: session.burstKey, origin});
  return session;
}

export async function runRound(session, {startAt, endAt = startAt + 60000, leadMs = CHAT_LEAD_MS,
  reloadLeadMs = RELOAD_LEAD_MS, pollMs = 100, reloadIntervalMs = 45000, knownIds = new Set(), reserve = async () => true,
  cancelled = () => false, log = console.log} = {}) {
  checkSlot(startAt, {hourly: session.hourlySchedule === true});
  const {context, page, origin} = session, key = '__dmClicks_' + randomUUID().replaceAll('-', '');
  const records = new Map(), transportBefore = {...session.browserPolicy.stats};
  const socketsBefore = {...session.socketStats};
  let selected = null, authorized = false, finished = false, stoppedReason = null, lastSnapshot = null, reloadCycle, signalId = null;
  const report = {version: 1, build: 'dmsol', release: '1.7.2', startedAt: new Date().toISOString(),
    window: {startAt, endAt, enterChatAt: startAt - leadMs},
    control: {mode: 'start2-side-redbag-ui', engine: 'start2-ui-reload45', maximumEnvelopes: 1, pollMs: 100, intervalMs: 0, plannedAttempts: 1, directApiCalls: 0},
    observation: null, idValidation: {source: 'visible-side-redbag', sourceVerified: false, observedId: null,
      matchingRequests: 0, blockedMismatches: 0, allSentIdsMatch: null}, requests: [], navigation: [],
    admittedCount: 0, blockedClaims: 0, rateLimit: {detected: false, until: null}, clicks: null, outcome: 'not-attempted'};
  const stopped = () => finished || cancelled() || page.isClosed() || session.navigation.failed();
  const stop = reason => { if (!finished) { finished = true; stoppedReason = reason; } };
  const mark = step => { report.navigation.push({step, at: new Date().toISOString()}); log(step); };
  function limit(until = Date.now() + 60000) {
    session.claimBackoffUntil = Math.max(session.claimBackoffUntil ?? 0, until);
    report.rateLimit = {detected: true, until: session.claimBackoffUntil};
    void page.evaluate(key => window[key]?.stop('rate-limited'), key).catch(() => {});
    if (!records.size) stop('rate-limited');
  }
  const active = {
    receiveChatEvents: true,
    event(data) {
      if (stopped() || selected || signalId || Date.now() < startAt || Date.now() >= endAt) return;
      const evidence = session.takeEvidence(data);
      if (!evidence || !data || ['limit_deposit', 'limit_turnover'].some(name => data[name] != null && Number(data[name]) !== 0)) return;
      let id; try { id = redId(data.red_id); } catch { return; }
      if (knownIds.has(id)) return;
      signalId = id; active.receiveChatEvents = false;
      report.signal = {...evidence, redId: id,
        packetTimeToNodeMs: evidence.serverAt === null ? null : evidence.receivedAt - evidence.serverAt};
      reloadCycle?.stop('chat-red-signal');
      mark('chat-red-signal');
    },
    frame() {}, connection() {}, socketError() {},
    navigationRestoreAllowed: () => !session.quietMode && !selected && !records.size,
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
      if (signalId && signalId !== id) return false;
      if (knownIds.has(id)) return false;
      selected = id; reloadCycle?.stop('redbag-observed');
      active.receiveChatEvents = false;
      report.observation = {source: 'visible-side-redbag', redId: id, observedAt: Date.now()};
      report.idValidation.observedId = id; report.idValidation.sourceVerified = true;
      try { if (!await reserve(startAt, id)) { stop('round-or-id-already-reserved'); return false; } }
      catch { stop('reservation-write-failed'); return false; }
      if (stopped() || Date.now() >= endAt) return false;
      knownIds.add(id); authorized = true;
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
      eventToRequestMs: Date.now() - report.observation.observedAt,
      signalToRequestMs: report.signal ? Date.now() - report.signal.receivedAt : null,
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
  const enterAt = startAt - leadMs;
  session.loginCutoffAt = enterAt;
  const quit = () => cancelled() || page.isClosed();
  const reload = createScheduledReload(session, {startAt, enterAt, reloadLeadMs, pollMs: Math.max(100, pollMs),
    mark, cancelled: () => quit() || session.quietMode});
  report.preRunReload = reload.report;
  report.quiet = {enterAt, endAt, enteredAt: null, resumedAt: null, enteredChat: false,
    periodicDiagnostics: false, automaticRecovery: false, cpuHelper: false};
  const waitUntil = async at => {
    while (!quit() && Date.now() < at) await delay(Math.max(1, Math.min(500, at - Date.now())));
  };
  let preparationDone = false;
  const preparation = (async () => {
    await reload.run();
    if (quit() || session.quietMode || Date.now() >= enterAt) return;
    await session.captcha?.ensure({deadlineAt: enterAt - 100, cancelled: () => quit() || session.quietMode});
    if (quit() || session.quietMode || Date.now() >= enterAt) return;
    await waitForLogin(page, {timeoutMs: Math.max(1, Math.min(120000, enterAt - Date.now())),
      cancelled: () => quit() || session.quietMode, pollMs: 250});
    if (!session.quietMode) await session.navigation.home({latestAt: enterAt});
  })().catch(() => { if (!quit() && !session.quietMode) mark('preparation-not-ready'); })
    .finally(() => { preparationDone = true; });
  try {
    await waitUntil(enterAt);
    if (!quit()) {
      session.quietMode = true;
      session.captcha?.suspend?.();
      reload.stop();
      report.quiet.enteredAt = Date.now(); mark('quiet-start');
      const allowed = !session.captcha || session.captcha.safe();
      const routed = await within(page.evaluate(({allowed, enterAt, endAt}) => {
        if (Date.now() < enterAt || Date.now() >= endAt) return false;
        window.__dmsolQuietMode = true;
        if (allowed && !location.pathname.startsWith('/__verify/')) location.hash = '#/chatRoom';
        return allowed && /^#\/chatRoom(?:$|\?)/.test(location.hash);
      }, {allowed, enterAt, endAt}).catch(() => false), 1000, false);
      if (routed && !quit() && Date.now() < endAt) {
        report.quiet.enteredChat = true; mark('return-chat-entered');
        await within(page.evaluate(installRedbagClicker, {key, origin, startAt, endAt,
          binding: session.uiBinding, knownIds: [...knownIds]}).catch(() => false), 1000, false);
      } else mark('quiet-chat-not-ready');
      if (routed && !quit() && Date.now() < endAt) {
        reloadCycle = createChatReloadCycle(session, {
          key, endAt, intervalMs: reloadIntervalMs, anchorAt: report.quiet.enteredAt,
          cancelled: () => stopped() || selected !== null || signalId !== null,
          onChatReady: async () => {
            await page.evaluate(installRedbagClicker, {key, origin, startAt, endAt,
              binding: session.uiBinding, knownIds: [...knownIds]});
          }, mark,
        });
        report.reloadCycle = reloadCycle.report;
        await reloadCycle.run();
      }
      await waitUntil(endAt);
    }
    finished = true;
    lastSnapshot = await within(page.evaluate(key => {
      window[key]?.stop('window-ended'); return window[key]?.snapshot();
    }, key).catch(() => null), 1000, null);
    await within(Promise.all([...records.values()].filter(r => r.row.state !== 'pending').map(r => r.completed)), 250, null);
    report.clicks = lastSnapshot;
    report.outcome = report.requests.some(r => r.applicationCode === 1) ? 'confirmed-success' :
      report.idValidation.blockedMismatches ? 'blocked-request-id-mismatch' : report.rateLimit.detected ? 'rate-limited' :
      !report.requests.length ? 'not-attempted' :
      report.requests.some(r => r.applicationCode === null) ? 'unknown-no-response' : 'not-confirmed';
    report.endReason = quit() ? 'user-stopped-or-page-closed' : report.idValidation.blockedMismatches ? 'request-id-mismatch' :
      stoppedReason ?? (!selected ? 'no-visible-redbag' : lastSnapshot?.reason ?? 'window-ended');
    report.finishedAt = new Date().toISOString();
    report.idValidation.allSentIdsMatch = report.requests.length ? report.requests.every(r => r.redId === selected) && !report.idValidation.blockedMismatches : null;
    report.media = {skipped: session.skippedMedia};
    report.siteNavigation = session.navigation.snapshot();
    report.captcha = session.captcha?.snapshot(startAt - reloadLeadMs - 1000) ?? null;
    report.connection = {periodicDiagnostics: false, recoveryDuringQuiet: false,
      sockets: Object.fromEntries(Object.keys(session.socketStats).map(name => [name, session.socketStats[name] - socketsBefore[name]]))};
    report.transport = {...session.browserPolicy.stats, forwarded: session.browserPolicy.stats.forwarded - transportBefore.forwarded};
    return report;
  } finally {
    finished = true; reload.stop(); reloadCycle?.stop('window-ended');
    session.quietMode = false;
    session.loginCutoffAt = null;
    await within(page.evaluate(() => { window.__dmsolQuietMode = false; }).catch(() => {}), 500, null);
    if (session.active === active) session.active = null;
    if (session.uiActive === active) session.uiActive = null;
    if (!quit()) session.captcha?.resume?.();
    report.quiet.resumedAt = Date.now();
    for (const [name, fn] of [['request', onRequest], ['response', onResponse], ['requestfinished', onFinished], ['requestfailed', onFailed]]) context.off(name, fn);
    if (!preparationDone) await within(preparation, 1000, null);
  }
}
