# Network 475 manual verification patch

The user reported that the site's “Lỗi mạng, vui lòng thử lại [475]” dialog
leads to CAPTCHA after pressing “Chắc chắn”. The screenshot does not establish
that 475 is an HTTP status, a universal verification code, or a slow network.
The patch records matching UI notices and actual HTTP 475 as separate signals.

This is a patch for the exact published 1.5.0 CLI, not a new reward-claim build.
It replaces that CLI's automatic verification handler with a manual interlock.
It does not contain an image recognizer, CAPTCHA submissions, challenge reloads,
ID guessing, additional requests, or modifications to native request signing.

When a signal appears, the interlock withholds application readiness. Existing
readiness checks then defer idle routing, recovery reloads, and new claim
admission. Requests already forwarded cannot be unsent. If the exact network
dialog is present and existing in-flight work permits navigation, its enabled
“Chắc chắn” button may be acknowledged once. Other confirmation dialogs are
left alone. Verification itself is performed by the user in Chrome.

Closing the dialog, hiding the form, and hash navigation in the old document do
not clear the hold. A later successful top-level application document must be
fully loaded and have a settled Vue route across two observations. If the site
returns to a path missing `/mobile/`, the user must reopen the configured mobile
link. Login checks remain separate. A successful document load is not proof of
a successful claim, and the patch never replays an earlier claim.

Apply the PowerShell patch in the application directory containing `start.cmd`,
after stopping the old process. It verifies the original CLI hash, preserves a
CLI backup, verifies the two replacement files before activation, and rejects
an existing lock or an unknown application version. It preserves saved login
and existing claim ledgers. It does not install browsers, runtimes, or models.

Validation uses local HTTP fixtures and Linux Chromium, plus PowerShell 7.4.6
on Linux for parser/byte/backup/idempotence checks. No live site, CAPTCHA, or
reward claim is exercised, and Windows Server execution is not verified.

```sh
python3 scripts/package-mo5-network475-manual.py
node --test --test-concurrency=1 test/mo5manual475.test.mjs test/mo5manual475-cli.test.mjs
pwsh -NoProfile -File test/mo5manual475-patch.test.ps1 -RepositoryRoot "$PWD"
```
