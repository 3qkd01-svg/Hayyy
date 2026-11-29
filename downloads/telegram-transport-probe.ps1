& {
$ErrorActionPreference = 'Stop'
$VerbosePreference = 'SilentlyContinue'
$DebugPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$tgDesktop = [Environment]::GetFolderPath('Desktop')
if ([string]::IsNullOrWhiteSpace($tgDesktop)) { $tgDesktop = [Environment]::GetFolderPath('UserProfile') }
$tgFolder = Join-Path $tgDesktop 'PA1-Telegram'
$tgConfigFile = Join-Path $tgFolder 'chat.json'
$tgOutput = Join-Path $tgFolder 'transport-probe.json'
$tgSecret = $null
$tgToken = $null
$tgApi = $null
$tgPinned = @()
$tgResult = @{ version = 1; build = 'pa1-telegram-probe-1'; startedAt = [DateTime]::UtcNow.ToString('o'); status = 'pending'; reportPinEvent = $false; sharedCommandRead = $false; cleanupOk = $true; errorCode = $null }
try {
    if (-not [IO.File]::Exists($tgConfigFile)) { throw 'CHAT_CONFIG_NOT_FOUND' }
    $tgConfig = [IO.File]::ReadAllText($tgConfigFile) | ConvertFrom-Json
    if ($tgConfig.version -ne 1 -or [string]$tgConfig.chatId -notmatch '^-?[1-9]\d{0,18}$' -or [string]$tgConfig.botId -notmatch '^[1-9]\d{0,18}$') { throw 'INVALID_CHAT_CONFIG' }
    $tgSecret = Read-Host 'Dan token bot tren VPS nay roi Enter (nhap an)' -AsSecureString
    $tgPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($tgSecret)
    try { $tgToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tgPointer).Trim() }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tgPointer) }
    if ($tgToken -notmatch '^\d+:[A-Za-z0-9_-]{20,}$') { throw 'INVALID_BOT_TOKEN' }
    $tgApi = 'https://api.telegram.org/bot' + $tgToken
    function Invoke-Pa1Probe([string]$Action, [hashtable]$Data = @{}) {
        try { $reply = Invoke-RestMethod -Uri ($tgApi + '/' + $Action) -Method Post -Body $Data -TimeoutSec 25 }
        catch {
            $status = 0
            try { if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode } } catch { }
            throw ('TG_' + $Action.ToUpperInvariant() + '_HTTP_' + $status)
        }
        if (-not $reply.ok) { throw ('TG_' + $Action.ToUpperInvariant() + '_REJECTED') }
        return $reply.result
    }
    $tgMe = Invoke-Pa1Probe 'getMe'
    if ([string]$tgMe.id -ne [string]$tgConfig.botId) { throw 'WRONG_BOT_FOR_CHAT_CONFIG' }
    $tgHook = Invoke-Pa1Probe 'getWebhookInfo'
    if ($tgHook.url) { throw 'WEBHOOK_ALREADY_CONFIGURED' }
    $tgNonce = [Guid]::NewGuid().ToString('N')
    $tgReportText = '{"kind":"pa1-transport-probe-report","nonce":"' + $tgNonce + '"}'
    $tgReport = Invoke-Pa1Probe 'sendMessage' @{ chat_id = [string]$tgConfig.chatId; text = $tgReportText; disable_notification = $true }
    if ([string]$tgReport.chat.id -ne [string]$tgConfig.chatId -or [long]$tgReport.message_id -le 0) { throw 'REPORT_MESSAGE_MISMATCH' }
    if ((Invoke-Pa1Probe 'pinChatMessage' @{ chat_id = [string]$tgConfig.chatId; message_id = $tgReport.message_id; disable_notification = $true }) -ne $true) { throw 'REPORT_PIN_FAILED' }
    $tgPinned += [long]$tgReport.message_id
    Write-Host 'Dang kiem tra bao cao -> may dieu phoi (toi da khoang 15 giay)...'
    $tgDeadline = [DateTime]::UtcNow.AddSeconds(15)
    $tgOffset = [long]0
    while (-not $tgResult.reportPinEvent -and [DateTime]::UtcNow -lt $tgDeadline) {
        $tgUpdates = @(Invoke-Pa1Probe 'getUpdates' @{ offset = $tgOffset; timeout = 2; allowed_updates = '["message"]' })
        foreach ($tgUpdate in $tgUpdates) {
            $tgOffset = [Math]::Max($tgOffset, ([long]$tgUpdate.update_id + 1))
            $tgEvent = $tgUpdate.message
            if ($tgEvent -and [string]$tgEvent.chat.id -eq [string]$tgConfig.chatId -and
                [long]$tgEvent.pinned_message.message_id -eq [long]$tgReport.message_id -and
                [string]$tgEvent.pinned_message.from.id -eq [string]$tgMe.id -and
                $tgEvent.pinned_message.text -ceq $tgReportText) { $tgResult.reportPinEvent = $true }
        }
    }
    $tgCommandText = '{"kind":"pa1-transport-probe-command","nonce":"' + $tgNonce + '","command":"test-only"}'
    $tgCommand = Invoke-Pa1Probe 'sendMessage' @{ chat_id = [string]$tgConfig.chatId; text = $tgCommandText; disable_notification = $true }
    if ([string]$tgCommand.chat.id -ne [string]$tgConfig.chatId -or [long]$tgCommand.message_id -le 0) { throw 'COMMAND_MESSAGE_MISMATCH' }
    if ((Invoke-Pa1Probe 'pinChatMessage' @{ chat_id = [string]$tgConfig.chatId; message_id = $tgCommand.message_id; disable_notification = $true }) -ne $true) { throw 'COMMAND_PIN_FAILED' }
    $tgPinned += [long]$tgCommand.message_id
    $tgChat = Invoke-Pa1Probe 'getChat' @{ chat_id = [string]$tgConfig.chatId }
    $tgResult.sharedCommandRead = [string]$tgChat.id -eq [string]$tgConfig.chatId -and
        [long]$tgChat.pinned_message.message_id -eq [long]$tgCommand.message_id -and
        [string]$tgChat.pinned_message.from.id -eq [string]$tgMe.id -and
        $tgChat.pinned_message.text -ceq $tgCommandText
    $tgResult.status = if ($tgResult.reportPinEvent -and $tgResult.sharedCommandRead) { 'passed' } else { 'not-confirmed' }
} catch {
    $tgResult.status = 'error'
    $code = $_.Exception.Message
    $tgResult.errorCode = if ($code -cmatch '^[A-Z][A-Z0-9_]{0,100}$') { $code } else { 'LOCAL_ERROR' }
} finally {
    # Remove only the pins created by this probe. Never unpin all messages.
    [array]::Reverse($tgPinned)
    foreach ($messageId in $tgPinned) {
        try { Invoke-Pa1Probe 'unpinChatMessage' @{ chat_id = [string]$tgConfig.chatId; message_id = $messageId } | Out-Null }
        catch { $tgResult.cleanupOk = $false }
    }
    $tgResult.finishedAt = [DateTime]::UtcNow.ToString('o')
    try {
        [IO.Directory]::CreateDirectory($tgFolder) | Out-Null
        [IO.File]::WriteAllText($tgOutput, ($tgResult | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
    } catch { $tgResult.status = 'error'; $tgResult.errorCode = 'REPORT_FILE_WRITE_FAILED' }
    Write-Host ('RESULT: status=' + $tgResult.status + '; reportPinEvent=' + $tgResult.reportPinEvent + '; sharedCommandRead=' + $tgResult.sharedCommandRead + '; cleanupOk=' + $tgResult.cleanupOk)
    if ($tgResult.errorCode) { Write-Host ('ERROR: ' + $tgResult.errorCode) -ForegroundColor Red }
    Write-Host ('Bao cao: ' + $tgOutput)
    Write-Host 'Chi thu Telegram; khong gui API nhan hong bao. Khong luu token.'
    $tgToken = $null
    $tgApi = $null
    if ($tgSecret) { $tgSecret.Dispose() }
}
}
