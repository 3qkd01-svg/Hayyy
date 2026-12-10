import {chromium} from 'playwright-core';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {readJson, writeJson, acquireLock} from '../files.mjs';
import {waitForBrowserLock} from '../instance-lock.mjs';
import {openLedger, display} from '../core.mjs';
import {launchBrowser, startupDiagnostic, startupHint} from '../browser-start.mjs';
import {normalizeTargetUrl, waitForLogin} from '../legacy/startup-link120.mjs';
import {saveBrowserLink} from '../browser-storage.mjs';
import {registerFileLogin} from '../file-login.mjs';
import {createQuietVerification} from '../quiet-verification.mjs';
import {createVision} from '../captcha/vision.mjs';
import {prepareVisionAssets} from '../launch-schedule.mjs';
import {applicationUrls} from '../app-routes.mjs';
import {createStepRecorder, runStartupTrial, chatThenWaiting, visitChat, visitApplicationRoute} from '../preparation.mjs';
import {createSession, runRound} from '../start3/api-session.mjs';
import {browserOpenAt, canPromoteTrial, chooseSlot, waitForBrowserOpen, ROUND_MS} from '../start3/schedule.mjs';
import {prepareBrowserProxy, proxyNavigationError} from '../browser-proxy.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const DEFAULT_LINK = 'https://oy2kd3ez.wssjdy8.com//mobile/?platfrom=app&device=native#/lottery/48';
const recoverable = new Set(['STARTUP_DEADLINE', 'LOGIN_TIMEOUT', 'CAPTCHA_OR_APP_NOT_READY', 'CHAT_NOT_READY']);

async function savedLink(base) {
  try {
    const value = await readJson(join(base, 'link-login', 'link.json'));
    if (value.version === 1 && typeof value.url === 'string') return normalizeTargetUrl(value.url);
  } catch { /* First use asks for a link and stores only that configuration. */ }
  return DEFAULT_LINK;
}

export async function run({base = root, io, launch = options => chromium.launch(options),
  assetPreparer = prepareVisionAssets, classifierFactory = createVision,
  waitForOpen = waitForBrowserOpen, roundRunner = runRound, trialRunner = runStartupTrial,
  startupTrial = true, firstStartAt, trialGapMs = 2000, trialTimeoutMs = 900000,
  loginTimeoutMs = 120000, captchaTimeoutMs = 120000} = {}) {
  const controller = new AbortController(), {signal} = controller;
  const rl = io ?? createInterface({input: process.stdin, output: process.stdout});
  const stop = () => controller.abort();
  process.on('SIGINT', stop);
  let schedulerLock, browserLock, browser, context, session, browserData;
  let closing = false, failure = null, stage = 'configuration', proxySummary = {enabled: false, source: 'proxy.txt'};

  async function closeCycle() {
    closing = true;
    session?.fileLogin?.stop();
    if (session?.captcha) await session.captcha.stop().catch(() => {});
    session?.navigation?.stop();
    if (context) {
      try { await context.close(); if (browserData) browserData.contextClosed = true; }
      catch { if (browserData) browserData.contextClosed = false; }
    }
    if (browser) {
      await browser.close().catch(() => {});
      if (browserData) browserData.browserClosed = !browser.isConnected();
    }
    if (browserData) browserData.sessionDiscarded = browserData.contextClosed || browserData.browserClosed;
    browser = null; context = null; session = null;
    if (browserLock) { await browserLock(); browserLock = null; }
  }

  function diagnostic(error) {
    const data = startupDiagnostic(error, {stage, selection: 'chrome'});
    data.build = 'dmsol-start4'; data.release = '1.7.2';
    if (recoverable.has(error.message)) data.errorCode = error.message;
    if (session?.fileLogin) data.login = session.fileLogin.snapshot();
    if (session?.captcha) data.captcha = session.captcha.snapshot();
    data.browserData = browserData;
    data.proxy = proxySummary;
    return data;
  }

  try {
    schedulerLock = await acquireLock(join(base, 'private'), 'dmsol-scheduler', {mode: 'scheduler'});
    const suggested = await savedLink(base);
    const entered = await rl.question('Link HTTPS (Enter de giu ' + suggested + '): ', {signal});
    const routes = applicationUrls(normalizeTargetUrl(entered, suggested));
    const target = routes.waiting, origin = new URL(target).origin;
    const entryUrl = target;
    await saveBrowserLink(base, target);
    const ledger = await openLedger(base, origin);
    void rl.question('Nhan Enter de DUNG START4: ').then(stop).catch(stop);
    const modelDirectory = process.platform === 'win32' && process.env.LOCALAPPDATA ?
      join(process.env.LOCALAPPDATA, 'MO5VERIFY', 'models', 'clip-6b7c523703ae') : join(base, '.models', 'base');
    console.log('START4: Chrome 500x1200; 11/13/15/17/19/21 gio Ha Noi; toi da 10 API/cung red ID that.');
    console.log('Mo phut 48; F5 loto48 luc 55:00 va 59:20; vao chat 59:50; dong sau phut 01.');
    console.log('Moi phien la Chrome moi; dang nhap tu dang-nhap.txt. Dong phien de huy cookie/du lieu phien.');
    console.log('Luot kiem tra dau di qua phut 49 se tiep tuc thanh phien that trong cung Chrome.');
    stage = 'captcha-assets';
    try { await assetPreparer({directory: modelDirectory, signal}); }
    catch { if (!signal.aborted) console.log('Tep mo hinh chua san sang; kiem tra lai khi mo Chrome.'); }
    let trialPending = startupTrial, afterSlot = -Infinity;
    let startAt = firstStartAt ?? chooseSlot();
    while (!signal.aborted) {
      stage = 'schedule';
      let isTrial = trialPending && !canPromoteTrial(startAt);
      trialPending = false;
      let schedule;
      if (isTrial) schedule = {mode: 'startup-trial', state: 'opening-now', slotAt: null, requestedAt: Date.now()};
      else schedule = await waitForOpen({startAt, cancelled: () => signal.aborted});
      if (schedule.mode === 'start3-48') schedule.mode = 'start4-48';
      if (signal.aborted || schedule.state === 'stopped') break;
      if (schedule.state === 'missed-slot') { afterSlot = startAt; startAt = chooseSlot(Date.now(), afterSlot); continue; }
      closing = false;
      console.log((isTrial ? 'KIEM TRA BAN DAU; ' : 'PHIEN THAT; ') + display(startAt) + '; mo Chrome: ' + display(browserOpenAt(startAt)));
      const endAt = startAt + ROUND_MS;
      const deadlineAt = isTrial ? Math.min(Date.now() + trialTimeoutMs, endAt) : endAt;
      const cancelled = () => signal.aborted || Date.now() >= deadlineAt || session?.navigation?.failed();
      const check = () => {
        if (signal.aborted) throw Error('STOPPED');
        if (Date.now() >= deadlineAt) throw Error('STARTUP_DEADLINE');
        if (session?.navigation?.failed()) throw Error('SITE_NAVIGATION_BLOCKED');
      };
      const recorder = createStepRecorder({gapMs: isTrial ? trialGapMs : 0, deadlineAt, cancelled});
      browserData = {mode: 'fresh-per-session', restoredState: false, savedState: false,
        contextClosed: false, browserClosed: false, sessionDiscarded: false};
      let report, reportFile;
      function promote() {
        if (!isTrial || !canPromoteTrial(startAt)) return false;
        isTrial = false;
        schedule.mode = 'start4-initial-check-promoted'; schedule.promotedAt = Date.now();
        console.log('Da qua phut 49: tiep tuc phien that, giu Chrome dang dang nhap.');
        return true;
      }
      try {
        stage = 'browser-lock';
        browserLock = await waitForBrowserLock(join(base, 'private'), {deadlineAt, cancelled: () => signal.aborted,
          onBusy: owner => console.log('Dang cho Chrome DMSOL PID ' + owner.ownerPid + ' luu/dong.')});
        stage = 'browser-launch';
        proxySummary = {enabled: false, source: 'proxy.txt'};
        let configuredProxy;
        try { configuredProxy = await prepareBrowserProxy(base, {signal, deadlineAt}); }
        catch (error) { if (error.proxySummary) proxySummary = error.proxySummary; throw error; }
        proxySummary = configuredProxy.summary;
        console.log(proxySummary.enabled ? 'Proxy: da bat ' + proxySummary.protocol.toUpperCase() + (proxySummary.authenticated ? ' (co xac thuc).' : '.') : 'Proxy: khong cau hinh; dung mang hien tai.');
        if (proxySummary.rotation) console.log('API xoay proxy da chap nhan yeu cau. Giu cung endpoint proxy trong phien nay.');
        browser = (await launchBrowser({launch, selection: 'chrome', allowFallback: false, base, proxy: configuredProxy.proxy})).browser;
        schedule.openedAt = Date.now(); const currentBrowser = browser;
        stage = 'browser-context';
        context = await browser.newContext({viewport: {width: 500, height: 1200}, serviceWorkers: 'block', acceptDownloads: false, ignoreHTTPSErrors: false});
        stage = 'browser-page'; const page = await context.newPage();
        stage = 'browser-session'; session = await createSession(context, page, origin, {targetUrl: target, proxy: configuredProxy.proxy}); const live = session;
        live.loginCutoffAt = deadlineAt;
        page.on('close', () => { if (!closing && session === live) stop(); });
        currentBrowser.on('disconnected', () => { if (!closing && browser === currentBrowser) stop(); });
        live.captcha = createQuietVerification({page, origin, waitingUrl: target, signal, reportDirectory: join(base, 'reports'),
          canAct: () => !live.active || live.active.navigationRestoreAllowed?.() !== false,
          classifierFactory: phaseSignal => classifierFactory({directory: modelDirectory, signal: phaseSignal})});
        live.fileLogin = registerFileLogin(page, {base, origin, signal,
          canAct: () => !live.quietMode && !live.navigation.failed() && !live.captcha.busy(), latestAt: () => live.loginCutoffAt ?? Infinity});
        stage = 'captcha-model'; await live.captcha.prepare(); check();
        stage = 'web-navigation';
        try { await page.goto(entryUrl, {waitUntil: 'domcontentloaded', timeout: Math.max(1, Math.min(60000, deadlineAt - Date.now()))}); }
        catch (error) {
          if (proxySummary.enabled && (proxyNavigationError(error) || live.proxyAuthFailed)) throw Error('PROXY_CONNECTION_FAILED');
          check(); console.log('Trang tai cham; tiep tuc cho ung dung.');
        }
        await recorder.completed('saved-link-opened');
        stage = 'captcha-check';
        await live.captcha.ensure({deadlineAt: Math.min(Date.now() + captchaTimeoutMs, deadlineAt), waitForVerification: true, cancelled}); check();
        stage = 'web-login';
        const authenticated = await page.evaluate(() => [true, 1].includes(document.querySelector('#app')?.__vue__?.$store?.getters?.['user/loginStatus']));
        if (!authenticated) {
          await visitApplicationRoute(live, routes.home, {deadlineAt, cancelled});
          await live.captcha.ensure({deadlineAt, cancelled});
          await recorder.completed('login-home-entered');
        }
        await waitForLogin(page, {timeoutMs: Math.max(1, Math.min(loginTimeoutMs, deadlineAt - Date.now())), cancelled}); check();
        await recorder.completed('verification-login-checked');
        stage = 'waiting-room';
        let preflight;
        if (Date.now() >= startAt - 10000) {
          preflight = await visitChat(live, {deadlineAt, cancelled});
          await recorder.completed('preflight-chat-visited', preflight);
        } else preflight = await chatThenWaiting(live, {deadlineAt, cancelled, recorder});
        if (!preflight.roomMounted) throw Error('CHAT_NOT_READY');
        promote();
        let initialCheck;
        if (isTrial) {
          stage = 'trial';
          initialCheck = await trialRunner(live, {preflight, recorder, deadlineAt, cancelled, loginTimeoutMs});
          if (!promote()) report = initialCheck;
        }
        if (!isTrial) {
          stage = 'round';
          report = await roundRunner(live, {startAt, endAt, knownIds: ledger.known, reserve: ledger.reserve, cancelled: () => signal.aborted,
            log: message => console.log(String(message).replace(/^START3(?=\s)/, 'START4'))});
          if (initialCheck) report.initialCheck = initialCheck;
          report.trialOnly = false;
        }
        report.build = 'dmsol-start4'; report.release = '1.7.2';
        report.browserSchedule = schedule; report.preflight = preflight;
        report.login = live.fileLogin.snapshot(); report.browserLock = browserLock.info;
        report.browserData = browserData;
        report.proxy = proxySummary;
        const prefix = isTrial ? 'start4-trial' : 'start4-' + startAt;
        reportFile = join(base, 'reports', prefix + '-' + Date.now() + '.json');
      } catch (error) {
        if (!signal.aborted) {
          const data = diagnostic(error);
          if (Date.now() >= deadlineAt) data.errorCode = 'STARTUP_DEADLINE';
          data.browserSchedule = schedule;
          await writeJson(join(base, 'reports', 'start4-startup-error.json'), data);
          if (!recoverable.has(data.errorCode)) throw error;
          console.log('Phien chua san sang: ' + data.errorCode + '. Dong Chrome va tiep tuc lich.');
        }
      } finally {
        await closeCycle();
        if (report && reportFile) {
          report.postRound = {state: 'browser-closed', closedAt: new Date().toISOString()};
          await writeJson(reportFile, report);
          console.log('Bao cao: ' + reportFile);
        }
      }
      if (signal.aborted) break;
      if (!isTrial) afterSlot = startAt;
      startAt = chooseSlot(Date.now(), afterSlot);
    }
  } catch (error) {
    if (!signal.aborted) {
      failure = diagnostic(error);
      console.error('DUNG START4 [' + failure.stage + ']: ' + failure.errorCode);
      const hint = startupHint(failure.errorCode, failure.stage); if (hint) console.error(hint);
      await writeJson(join(base, 'reports', 'start4-startup-error.json'), failure).catch(() => {});
    }
  } finally {
    stop(); rl.close(); process.off('SIGINT', stop);
    await closeCycle();
    if (schedulerLock) await schedulerLock().catch(() => {});
  }
  return failure ? {ok: false, error: failure} : {ok: true};
}
