# Navigation recovery patch

The old `SITE_NAVIGATION_BLOCKED` hint asserted that a configured URL kept
moving to another domain. That is a program stop condition, not evidence that
the website is down. A pathname such as `/__verify/check` is not a hostname;
when its origin is unchanged, the navigation guard already permits it.

The existing guard also used lifetime restoration attempts as its stop budget.
Two independent successful recoveries could therefore exhaust the budget and
cause a later incident to stop the program. The local regression reproduces
that behavior against the unchanged original module.

`site-navigation-recovery.mjs` uses an episode budget while retaining lifetime
counters for reporting. A continuous redirect loop still stops after two
restorations. An application page on the configured origin must remain stable
for 30 seconds, without a recorded HTTP or connection error, before an episode
budget is reset. Restoration still waits for in-flight work. Popups and
unapproved external main-frame destinations remain blocked; no new domains are
automatically accepted.

Reports add `consecutiveRestores`, `lastDocumentStatus`,
`lastNavigationFailure`, `lastBlockedOrigin`, and `stopReason`. Only bounded
error codes and origins are retained, never full redirect URLs, query strings,
headers, cookies, or response bodies. The hint is revised to describe limited
recovery failure without asserting a cause.

The PowerShell patch targets the exact two original modules shared by published
captcha-app versions 1.2.0–1.5.0. It changes only `site-navigation.mjs` and one
diagnostic string in `browser-start.mjs`. The CLI, authentication state, request
signing, claim limits, and verification handler are not modified. This patch
does not solve a challenge, evade a block, or authorize a different hostname.

The installer verifies source and output hashes, refuses an active/stale lock
or unknown module, preserves backups, and restores prior files after an
activation failure. Parser and byte tests cover LF/CRLF and idempotence.

Local Chromium tests cover CDP and fallback interception, continuous vs isolated
failures, same-origin verification paths, HTTP 475, connection failure, and
privacy. No local test submits a CAPTCHA or claims a real reward. Windows
Server execution is not verified.

During diagnosis, one ordinary unauthenticated GET of the last configured
default link returned HTTP 200 from the Codex environment without an HTTP
redirect. That does not establish room readiness on the user's VPS. An isolated
Linux Chromium check stopped at `ERR_CERT_AUTHORITY_INVALID` before receiving
a document response; TLS validation was not disabled. This is a limitation of
that check, not a diagnosis of the user's Windows VPS.

```sh
python3 scripts/package-mo5-navigation-fix.py
node --test --test-concurrency=1 test/mo5-navigation-recovery.test.mjs
pwsh -NoProfile -File test/mo5-navigation-patch.test.ps1 -RepositoryRoot "$PWD"
```
