# Telegram transport probe 0.1

Checks whether the user's paired bot can support a report queue through pin service messages and a shared control state through getChat.pinned_message. Ordinary bot sendMessage output is not treated as a getUpdates message. This is a capability probe, not a working multi-VPS coordinator or a website API sender.

Run on one Windows VPS with Desktop/PA1-Telegram/chat.json from the pairing step. Enter the token locally through hidden input; it is not stored. The bot must match the saved bot ID. An existing webhook is left untouched and stops the probe. Stop other getUpdates consumers before testing.

The probe sends two explicitly labelled test messages to the paired chat, pins them, waits about 15 seconds for the report's pin service update, and reads the exact new command through getChat. It removes only the pins it created, leaves older pins untouched, and retains the test messages. The result is saved as Desktop/PA1-Telegram/transport-probe.json without the token.

passed means reportPinEvent and sharedCommandRead were both observed in that run. not-confirmed requires investigation or a different chat setup; it is not proof that the API can never support the flow. cleanupOk is reported separately. No website claim API is called.

Three parser forms and eleven scenarios passed with PowerShell 7.4.6 and mocked HTTP: success, missing event, stale command, wrong bot, existing webhook, wrong chat, pin failure, polling failure, cleanup failure, invalid token and missing config. Live Telegram behavior and native Windows execution remain to be checked on the user's VPS. The official tdlib/telegram-bot-api Client.cpp implementation was read to check getChat pinned-message output and outgoing pin-service-update handling.
