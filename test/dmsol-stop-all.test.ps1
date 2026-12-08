$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot '../src/dmsol-lockfix/stop-all.ps1'
$tokens = $null
$parseErrors = $null
[void][System.Management.Automation.Language.Parser]::ParseFile($source, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count) { throw ($parseErrors | Out-String) }
$sandbox = Join-Path ([IO.Path]::GetTempPath()) ('dmsol-stop-test-' + [Guid]::NewGuid().ToString('N'))
$app = Join-Path $sandbox 'App With Spaces'
[void](New-Item -ItemType Directory -Path (Join-Path $app 'private') -Force)
Copy-Item -LiteralPath $source -Destination (Join-Path $app 'stop-all.ps1')
Set-Content -LiteralPath (Join-Path $app 'package.json') -Value '{"name":"dmsol"}'
Set-Content -LiteralPath (Join-Path $app 'cookie-fixture.json') -Value 'KEEP-SESSION'
$global:DmsolFakeProcesses = @{}
$global:DmsolKilled = [Collections.Generic.List[int]]::new()
$global:DmsolFakeProcesses[5001] = [pscustomobject]@{ProcessId=5001;Name='node.exe';CommandLine=('node.exe "' + (Join-Path $app 'browser-only.mjs') + '"')}
$global:DmsolFakeProcesses[5002] = [pscustomobject]@{ProcessId=5002;Name='node.exe';CommandLine='node.exe unrelated-server.mjs'}
$global:DmsolFakeProcesses[6001] = [pscustomobject]@{ProcessId=6001;Name='chrome.exe';CommandLine='chrome.exe --dmsol-owner-pid=4000 --remote-debugging-pipe'}
$global:DmsolFakeProcesses[7001] = [pscustomobject]@{ProcessId=7001;Name='chrome.exe';CommandLine='chrome.exe https://example.org'}
function global:Get-CimInstance { param($ClassName) return @($global:DmsolFakeProcesses.Values) }
function global:Get-Process {
    [CmdletBinding()]param([int]$Id)
    if ($global:DmsolFakeProcesses.ContainsKey($Id)) { return $global:DmsolFakeProcesses[$Id] }
}
function global:taskkill.exe {
    $targetId = [int]$args[1]
    $global:DmsolKilled.Add($targetId)
    $global:DmsolFakeProcesses.Remove($targetId)
    $global:LASTEXITCODE = 0
}
try {
    Set-Content -LiteralPath (Join-Path $app 'private/dmsol.lock') -Value '{"pid":5001}'
    Set-Content -LiteralPath (Join-Path $app 'private/dmsol-scheduler.lock') -Value '{"pid":5001}'
    & (Join-Path $app 'stop-all.ps1') -NoPause
    if (($global:DmsolKilled | Sort-Object) -join ',' -ne '5001,6001') { throw 'Incorrect process targets' }
    if (-not $global:DmsolFakeProcesses.ContainsKey(5002) -or -not $global:DmsolFakeProcesses.ContainsKey(7001)) { throw 'Unrelated process was stopped' }
    if (Test-Path -LiteralPath (Join-Path $app 'private/dmsol.lock')) { throw 'Dead browser lock was not removed' }
    if (Test-Path -LiteralPath (Join-Path $app 'private/dmsol-scheduler.lock')) { throw 'Dead scheduler lock was not removed' }
    if ((Get-Content -LiteralPath (Join-Path $app 'cookie-fixture.json') -Raw).Trim() -ne 'KEEP-SESSION') { throw 'Session data was changed' }
    Set-Content -LiteralPath (Join-Path $app 'private/dmsol.lock') -Value '{"pid":5002}'
    & (Join-Path $app 'stop-all.ps1') -NoPause
    if (-not (Test-Path -LiteralPath (Join-Path $app 'private/dmsol.lock'))) { throw 'A live-owner lock was removed' }
    Write-Host 'PASS: PowerShell syntax, target selection, stale cleanup, session preservation and live-owner protection.'
} finally {
    Remove-Item -LiteralPath $sandbox -Recurse -Force
}
