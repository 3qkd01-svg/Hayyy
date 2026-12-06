Review of the API path, 6 December 2026

The previous path already avoided envelope clicks, but a response to a received
frame crossed Node, disk reservation, renderer execution and HTTP interception.
The local comparison showed that a simulated Vue render could also delay the
protocol frame's delivery to the Node observer. A no-op page binding plus early
native request preparation made that notification arrive before the simulated
render completed. Authentication and request signing remain in the site's
existing request instance; Node's independent frame/ID checks and durable
reservation still precede upstream transmission.

Measured local data is in `mo5-api-fast-comparison.json`. The test includes
artificial renderer and disk delays and does not measure the real website.

The HEAD warmup candidate did not establish confirmed socket reuse in this
runtime. It was removed instead of adding an unproven request to every round.
Changing Windows to Linux also does not itself resolve a server rate limit or
an unknown network route delay.

The release reports Node HTTP call timings separately from browser XHR
observation, recognizes application code 1049 even without a message, and keeps
that known rate-limit result when another request's redirect is blocked.

No live-site opening request, guessed-ID request, additional retry, CAPTCHA
recognition change, or operating-system network bypass was used for this review.

References checked:

- https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API
- https://playwright.dev/docs/api/class-apirequestcontext
- https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/429
