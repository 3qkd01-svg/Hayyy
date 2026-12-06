param([string]$RepositoryRoot)
$ErrorActionPreference = 'Stop'
$file = Join-Path $RepositoryRoot 'src/mo5trong1-ketnoi-captcha/disable-quickedit.ps1'
$tokens=$null; $errors=$null
$null=[Management.Automation.Language.Parser]::ParseFile($file,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw 'QuickEdit script parser failed' }
. $file
$global:M5ConsoleInputMode=[uint32]503
$global:M5ConsoleAvailable=$true
$global:M5ConsoleSetOk=$true
$global:M5ConsoleWritten=$null
function Get-Mo5ConsoleState {
    if (-not $global:M5ConsoleAvailable) { return $null }
    [PSCustomObject]@{Handle=123;Mode=$global:M5ConsoleInputMode}
}
function Set-Mo5ConsoleFlags {
    param($Handle,[uint32]$Mode)
    if ($Handle -ne 123) { throw 'Wrong console handle' }
    $global:M5ConsoleWritten=$Mode
    return $global:M5ConsoleSetOk
}
$result=Disable-Mo5QuickEdit
if (-not $result.Applied -or ($global:M5ConsoleWritten -band 64) -ne 0 -or ($global:M5ConsoleWritten -band 128) -eq 0) { throw 'QuickEdit is still active' }
if (($global:M5ConsoleWritten -band 1) -ne ($global:M5ConsoleInputMode -band 1)) { throw 'Ctrl+C mode changed' }
if (($global:M5ConsoleWritten -bor 192) -ne ($global:M5ConsoleInputMode -bor 192)) { throw 'Unrelated console flags changed' }
$global:M5ConsoleAvailable=$false
if ((Disable-Mo5QuickEdit).State -ne 'no-classic-console') { throw 'A missing console was not handled' }
$global:M5ConsoleAvailable=$true;$global:M5ConsoleSetOk=$false
if ((Disable-Mo5QuickEdit).Applied) { throw 'Failed console update was reported as applied' }
[PSCustomObject]@{Passed=$true;QuickEditDisabled=$true;CtrlCPreserved=$true;UnrelatedFlagsPreserved=$true;NoConsoleHandled=$true;NativeWindowsTested=$false} | ConvertTo-Json -Compress
