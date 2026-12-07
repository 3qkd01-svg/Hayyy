import {createCaptchaGate} from './captcha-gate.mjs';
import {applicationUrls, onApplicationPath} from './app-routes.mjs';
import {within} from './legacy/startup-link120.mjs';

// Own the lifetime of the unchanged verification implementation. No model or
// challenge-selection rules are changed here. Quiet mode has no polling gate.
export function createQuietVerification(options, {gateFactory = createCaptchaGate} = {}) {
  const {page, origin, waitingUrl, signal, classifierFactory} = options;
  const jobs = new Set(), routes = applicationUrls(waitingUrl);
  let mode = 'active', gate, generation, proof = null, last = null, modelState;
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
    try { if (mode === 'quiet' && request.resourceType() === 'document' && request.frame() === page.mainFrame()) proof = null; } catch {}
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
