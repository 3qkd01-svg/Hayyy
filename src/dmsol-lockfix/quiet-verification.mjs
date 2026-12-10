import {createCaptchaGate} from './captcha-gate.mjs';
import {applicationUrls, onApplicationPath} from './app-routes.mjs';
import {within} from './legacy/startup-link120.mjs';

// Own the lifetime of the unchanged verification implementation. No model or
// challenge-selection rules are changed here. Quiet mode has no polling gate.
export function createQuietVerification(options, {gateFactory = createCaptchaGate} = {}) {
  const {page, origin, waitingUrl, signal, classifierFactory} = options;
  const jobs = new Set(), routes = applicationUrls(waitingUrl);
  let mode = 'active', gate, generation, proof = null, last = null, modelState, navigationEpoch = 0, applicationCheck;
  const documentKey = () => { try { const u = new URL(page.url()); return u.origin + u.pathname + u.search; } catch { return null; } };
  function spawn() {
    generation = new AbortController();
    modelState = {released: true};
    const state = modelState;
    const generationSignal = signal ? AbortSignal.any([signal, generation.signal]) : generation.signal;
    gate = gateFactory({...options, signal: generationSignal,
      classifierFactory: async () => {
        state.released = false;
        let provider;
        try { provider = await classifierFactory(generationSignal); }
        catch (error) { state.released = true; throw error; }
        return {...provider, classify: (...args) => provider.classify(...args),
          async dispose() { try { await provider.dispose?.(); } finally { state.released = true; } }};
      },
      canAct: () => mode === 'active' && (options.canAct?.() ?? true)});
  }
  function retire() {
    if (!gate) return;
    const previous = gate; gate = null;
    generation.abort();
    const job = previous.stop().catch(() => {}).finally(() => { jobs.delete(job); });
    jobs.add(job);
  }
  function invalidate(request) {
    try { if (mode === 'quiet' && request.resourceType() === 'document' && request.frame() === page.mainFrame()) { proof = null; navigationEpoch++; } } catch {}
  }
  const api = {
    prepare: () => mode === 'active' ? gate.prepare() : Promise.resolve(false),
    safe() {
      if (mode === 'active') return gate.safe();
      return mode === 'quiet' && !!proof && !page.isClosed() && documentKey() === proof &&
        new URL(page.url()).origin === origin && !new URL(page.url()).pathname.startsWith('/__verify/') &&
        onApplicationPath(page.url(), routes.waiting);
    },
    busy: () => mode === 'active' ? gate.busy() : !api.safe(),
    async confirmLoadedApplication() {
      if (mode !== 'quiet' || signal?.aborted || page.isClosed()) return false;
      if (!applicationCheck) {
        const epoch = navigationEpoch, document = documentKey();
        applicationCheck = page.evaluate(({origin, pathname}) => {
          const normalize = value => value.replace(/\/{2,}/g, '/').replace(/\/?$/, '/');
          const visible = element => !!element?.getClientRects().length && getComputedStyle(element).visibility !== 'hidden';
          const challenge = location.pathname.startsWith('/__verify/') ||
            visible(document.querySelector('#submit-btn')) && document.querySelectorAll('.imgs-container .img-wrapper').length === 6 ||
            [...document.querySelectorAll('.g-recaptcha,.h-captcha,[data-sitekey],iframe[src*="captcha"]')].some(visible);
          const root = document.querySelector('#app')?.__vue__;
          return location.origin === origin && normalize(location.pathname) === normalize(pathname) && !challenge &&
            document.readyState === 'complete' && !!root && [true, 1].includes(root.$store?.getters?.['user/loginStatus']);
        }, {origin, pathname: new URL(routes.waiting).pathname}).then(ready => {
          if (ready && mode === 'quiet' && epoch === navigationEpoch && document === documentKey()) proof = document;
          return ready && api.safe();
        }).catch(() => false).finally(() => { applicationCheck = null; });
      }
      return within(applicationCheck, 1000, false);
    },
    async ensure(settings) {
      if (mode === 'active') return gate.ensure(settings);
      if (api.safe()) return true;
      throw Error('CAPTCHA_OR_APP_NOT_READY');
    },
    async pauseNavigation() {
      if (mode === 'active') return gate.pauseNavigation();
      proof = null; return () => {};
    },
    suspend() {
      if (mode !== 'active') return;
      last = gate.snapshot(); proof = gate.safe() ? documentKey() : null;
      mode = 'quiet'; retire();
    },
    resume() {
      if (mode !== 'quiet' || signal?.aborted) return;
      proof = null; mode = 'active'; spawn();
    },
    snapshot(from = 0) {
      if (mode === 'active') return {...gate.snapshot(from), mode};
      return {...last, ready: api.safe(), mode, model: {...last?.model, state: modelState.released ? 'released' : 'releasing'}};
    },
    async stop() {
      if (mode === 'closed') return;
      if (gate) last = gate.snapshot();
      mode = 'closed'; proof = null; retire(); page.off('request', invalidate);
      await within(Promise.allSettled([...jobs]), 3000, null);
    }
  };
  page.on('request', invalidate); spawn();
  return api;
}
