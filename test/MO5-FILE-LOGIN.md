# Optional file settings and normal UI login for 1.5.0

This patch implements the account-file and link-file portions of the request.
It does not implement switching domains to evade CAPTCHA, verification, or
server blocking. The existing verification handler, claim paths, request
limits, navigation policy, and session persistence are not changed.

The installer creates two blank local files beside `start.cmd` if absent. It
never replaces an existing account or link file. These files are ignored by
the application's `.gitignore` and are not part of the published payload.

`tai-khoan.txt`:

```text
username=
password=
```

Fill values after `=` and save the file in Notepad. Password values retain
spaces and additional equals signs. UTF-8 (with/without BOM) and Windows
UTF-16LE with BOM are supported. Missing, blank, incomplete, or invalid files
fall back to the existing manual login wait rather than failing startup.

`link.txt` contains one HTTPS URL. Blank lines and `#` comments are ignored.
A valid URL replaces the startup link question. An absent, empty, or invalid
file preserves the existing prompt and saved/default URL. A changed link is
used at the next startup; the running session never adopts a new origin in
response to a verification challenge. Saved sessions remain origin-bound.

The account file is read on demand during the existing login waits, including
scheduled reloads. A saved authenticated session is reused without reading the
password. Files may be filled after startup within the login wait. Changing
credentials permits another attempt after the minimum 15-second cooldown;
unchanged rejected or uncertain credentials are not repeatedly submitted.

Automatic login uses only the normal visible UI. It recognizes an unambiguous
username/password form and login button, or a single login entry. Actual HTML
forms must use POST with a same-origin action. Unsupported or ambiguous forms,
manual input, OTP, CAPTCHA, a different origin, cancellation, and an expired
deadline stop the automatic input sequence. Existing UI values from a previous
helper attempt may be replaced after a file edit if they still match the
helper's recorded digests; other manual input is preserved. Element handles
remain attached to the inspected document and cannot retarget a new origin.
Form origin and verification status are checked before each step.

Reports contain only configuration state, phase, attempt counters, and timing.
They contain no username, password, credential fingerprints, or form values.
Unfiltered Playwright and file-parser errors are never logged. There are no
new production dependencies and no direct login API calls.

The patch supports the original 1.5.0 CLI and the previously published
MANUAL475 CLI. It preserves either existing verification configuration. It
changes only the CLI integration, login-wait integration, and new helper,
plus adding local file ignore rules/templates. Original source/output hashes
are verified; backups and activation rollback are provided. An existing lock
or unknown module causes a refusal before activation.

Validation uses 17 local tests with synthetic credentials and isolated
Chromium fixtures, plus PowerShell 7.4.6 tests for LF/CRLF parsing, both CLI
variants, exact output bytes, existing file preservation, rollback, and
idempotence. No real account login, live CAPTCHA, or reward claim is attempted.
The target site's current login UI and Windows Server execution are not
verified. Unsupported login UI remains usable manually.

```sh
python3 scripts/package-mo5-file-login.py
node --test --test-concurrency=1 test/mo5-file-login.test.mjs test/mo5-file-login-cli.test.mjs
pwsh -NoProfile -File test/mo5-file-login-patch.test.ps1 -RepositoryRoot "$PWD"
```
