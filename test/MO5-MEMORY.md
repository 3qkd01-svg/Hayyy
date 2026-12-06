Local browser checks for the 1.4.0 display and memory changes use Chromium on
Linux and the archived public Vuex display module in `experiments/results`.
They do not contact the target website or claim real rewards.

```bash
npm ci
npm ci --prefix src/mo5trong1-ketnoi-captcha --ignore-scripts
npm install --prefix /tmp/mo5-render-libs --cache /tmp/mo5-npm-cache --ignore-scripts --no-audit --no-fund vue@2.7.16 vuex@3.6.2
PA1LIGHT_TEST_LIB_ROOT=/tmp/mo5-render-libs/node_modules node --test --test-concurrency=1 test/mo5chat-memory.test.mjs test/mo5captcha-cli.test.mjs test/mo5captcha-gate.test.mjs test/mo5captcha-round.test.mjs test/mo5idle-route-cycle.test.mjs
```

The comparison records retained heap after an explicit test-only garbage
collection. The shipped application never forces garbage collection. JavaScript
heap is not the browser's total resident memory. Results are local measurements,
not a success rate or peak-hour latency measurement on Windows VPS.

`mo5quickedit.test.ps1` verifies console mode flags using mocks. Applying those
flags to a real Windows console still requires native Windows validation.
