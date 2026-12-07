# MO5 Panel 0.1.0

Standalone local dashboard for credentials, manual selection among configured
links, a Hanoi-time schedule, ordinary UI login, chat display filtering,
connection status, visible wallet balance, and activity logs.

This is an observation/control panel, not the requested full claim automation.
It does not solve challenges, rotate origins in response to blocking, guess
claim IDs from receipts, click reward envelopes, or send claim bursts.
These limitations are stated in the UI and the included instructions.

Settings APIs bind to 127.0.0.1 on a random port, require an unguessable URL,
and require same-origin requests plus an explicit token for writes. Secrets
are not returned in settings or state JSON. Remembered passwords use Windows
CurrentUser DPAPI through a local helper with UTF-8 stdin/stdout; browser
session files are scoped to origin and username. Private data is not bundled.

The minute-55 option applies to the target-site tab; the control UI opens when
the program starts. Default entry is HH:59:55 at 11/13/15/17/19/21 Hanoi.
Verification or HTTP 475/429 pauses automatic login/routing. User-controlled
resume checks the page. Unapproved external main-frame destinations are
blocked, rather than automatically adopted. Target contexts close after the
round when the minute-55 option is enabled, releasing target-page resources.

Chat filtering preserves WebSocket connections and envelope events. It
requires the exact supported Vuex mutation profile, otherwise does not change
the unknown store. Missing balance is displayed as unknown, never as zero.
The low-cost balance observation is kept outside the immediate peak window.
No measured claim-time or peak-network improvement is asserted.

Validation: six Node/Chromium local tests cover secrets/settings, schedule
math, API origin protections, real UI save/start/stop flows and responsive
layout, minute-55/59:55 target lifecycle and verification pause, and balance
extraction. The preview image uses local synthetic data, not a real account.
PowerShell scripts are syntax checked on PowerShell 7.4.6/Linux. Windows
Server/DPAPI/real-site login are not executed or verified here.

The launcher reuses an existing healthy Node 22+ with npm, otherwise downloads
the official Node 22.21.1 Windows x64 ZIP after SHA256 verification into a
short local application-data directory. Chrome must already be installed;
the launcher discovers the Chrome channel and known/portable paths. The only
npm dependency is pinned playwright-core 1.63.0.
