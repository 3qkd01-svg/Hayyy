API dispatch checks for 1.5.0

The early path listens to trusted WebSocket messages in the page, prepares
requests with the site's existing request instance and native XHR adapter, and
emits a no-op local binding notification. That notification carries no ID and
does not authorize a request. Node still selects the independently observed
WebSocket frame and waits for the durable reservation before forwarding any
prepared request. Failed validation, cancellation and reservation errors reject
the held requests. The existing upstream budget remains five per round/ID.

Run the local browser cases with Chromium installed at `/usr/bin/chromium`, or
set `PROBE_TEST_BROWSER` to an installed compatible executable:

```bash
node --test --test-concurrency=1 test/mo5api-fast.test.mjs
MO5_TEST_ROOT=../src/mo5trong1-ketnoi-captcha/ node --test --test-concurrency=1 test/mo5trong1-browser.test.mjs
```

The comparison uses the same mock website and authentication implementation in
both modes, a simulated 350 ms Vue render, and a simulated 90 ms durable write.
It measures publication at the mock server to receipt of the POST at that
server. It is not a Windows VPS or live peak-hour benchmark. Server emission
and receipt share the same test clock. The API event and browser XHR timestamps
are separate observations and must not be substituted for this server-side
measurement.

Tests cover independently verified source frames, forged wake notifications,
untrusted synthetic MessageEvents, rejected reservations, known/invalid IDs,
provisional ID disagreement, logout, HTTP/application rate limiting, connection
reset without retransmission, authentication/cookie preservation and redirects.

Live diagnostic `transportTimings` records the Node API call and completed
response. It is not a packet capture or a remote server receipt timestamp.
`requests[].sentAt` observes browser XHR preparation; in the early path it may
precede Node authorization. Neither field proves a successful claim without a
successful application response.

The read-only HEAD connection warmup was investigated separately. Reuse was not
confirmed in the local runtime, so no such extra request ships in this release.
