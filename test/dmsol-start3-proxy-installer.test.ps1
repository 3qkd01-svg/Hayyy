param([string]$Root)
$ErrorActionPreference = 'Stop'
$installer = Join-Path $Root 'downloads/install-dmsol-start3-api10-proxy-full.ps1'
$tokens = $null
$errors = $null
[void][System.Management.Automation.Language.Parser]::ParseFile($installer, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
$global:fullLaunches = New-Object 'System.Collections.Generic.List[string]'
$global:fullDownloads = 0
$global:corruptFullZip = $false
function Invoke-WebRequest {
    param([switch]$UseBasicParsing, [string]$Uri, [string]$OutFile, [int]$TimeoutSec)
    if ($Uri -notmatch '^https://raw\.githubusercontent\.com/3qkd01-svg/Hayyy/[0-9a-f]{40}/downloads/dmsol-start3-api10-proxy-full\.zip$') { throw 'Invalid or mutable full package URL' }
    $global:fullDownloads++
    if ($global:corruptFullZip) { [IO.File]::WriteAllText($OutFile, 'corrupt'); return }
    Copy-Item -LiteralPath (Join-Path $Root 'downloads/dmsol-start3-api10-proxy-full.zip') -Destination $OutFile
}
function Start-Process {
    param([string]$FilePath, [string]$WorkingDirectory)
    if ($FilePath -ne (Join-Path $WorkingDirectory 'start3.cmd') -or -not (Test-Path -LiteralPath $FilePath)) { throw 'Wrong launcher' }
    $count = @(Get-ChildItem -LiteralPath $WorkingDirectory -Recurse -File -Force).Count
    if ($count -lt 73) { throw 'Full application files are missing' }
    foreach ($name in @('cli.mjs', 'package.json', 'package-lock.json', 'setup-runtime.ps1', 'browser-proxy.mjs', 'proxy.txt', 'HUONG-DAN-PROXY.txt', 'start3/cli.mjs', 'start3/api-session.mjs', 'start3/session.mjs', 'start3/native-burst.mjs', 'start3/schedule.mjs')) {
        if (-not (Test-Path -LiteralPath (Join-Path $WorkingDirectory $name))) { throw ('Missing standalone file ' + $name) }
    }
    $global:fullLaunches.Add($WorkingDirectory)
}
$testWorking = Join-Path ([IO.Path]::GetTempPath()) ('start3-api10-proxy-installer-test-' + [Guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $testWorking)
$fresh = Join-Path $testWorking 'fresh'
& $installer -DestinationDirectory $fresh
if ($global:fullLaunches.Count -ne 1) { throw 'Fresh install did not launch' }
$newApp = $global:fullLaunches[0]
if ((Get-Content -LiteralPath (Join-Path $newApp 'dang-nhap.txt') -Raw).Trim()) { throw 'Account template contains a value' }
if ((Get-Item -LiteralPath (Join-Path $newApp 'proxy.txt')).Length -ne 0) { throw 'Proxy template contains a value' }
if (Test-Path -LiteralPath (Join-Path $newApp 'cookie-tai-khoan')) { throw 'Fresh package contains user sessions' }

$destination = Join-Path $testWorking 'migration'
$oldApp = Join-Path $destination 'dmsol-existing/dmsol'
[void](New-Item -ItemType Directory -Path (Join-Path $oldApp 'link-login') -Force)
[void](New-Item -ItemType Directory -Path (Join-Path $oldApp 'cookie-tai-khoan'))
[void](New-Item -ItemType Directory -Path (Join-Path $oldApp 'private'))
[void](New-Item -ItemType Directory -Path (Join-Path $oldApp 'reports'))
Set-Content -LiteralPath (Join-Path $oldApp 'package.json') -Value '{"name":"dmsol","version":"1.7.2"}'
Set-Content -LiteralPath (Join-Path $oldApp 'start.cmd') -Value '@echo off'
Set-Content -LiteralPath (Join-Path $oldApp 'dang-nhap.txt') -Value "FixtureUser`nFixturePassword"
Set-Content -LiteralPath (Join-Path $oldApp 'link-login/link.json') -Value '{"version":1,"url":"https://fixture.invalid/mobile/#/"}'
Set-Content -LiteralPath (Join-Path $oldApp 'cookie-tai-khoan/session.json') -Value '{"version":1,"storageState":{"cookies":[],"origins":[]}}'
Set-Content -LiteralPath (Join-Path $oldApp 'private/attempts-fixture.json') -Value '{"version":1,"attempts":[]}'
Set-Content -LiteralPath (Join-Path $oldApp 'private/dmsol.lock') -Value '{"pid":999999999}'
Set-Content -LiteralPath (Join-Path $oldApp 'reports/old.json') -Value '{}'
Set-Content -LiteralPath (Join-Path $oldApp 'proxy.txt') -Value "https://rotate.fixture.invalid/change?key=FixtureKey`nproxy.fixture.invalid:3128:FixtureUser:FixturePassword"
$accountHash = (Get-FileHash -LiteralPath (Join-Path $oldApp 'dang-nhap.txt')).Hash
& $installer -DestinationDirectory $destination
if ($global:fullLaunches.Count -ne 2) { throw 'Migration install did not launch' }
$migrated = $global:fullLaunches[1]
foreach ($name in @('dang-nhap.txt','proxy.txt','link-login/link.json','cookie-tai-khoan/session.json','private/attempts-fixture.json')) {
    if ((Get-FileHash -LiteralPath (Join-Path $migrated $name)).Hash -ne (Get-FileHash -LiteralPath (Join-Path $oldApp $name)).Hash) { throw ('Migration mismatch for ' + $name) }
}
if (Test-Path -LiteralPath (Join-Path $migrated 'private/dmsol.lock')) { throw 'Old lock was copied' }
if (Test-Path -LiteralPath (Join-Path $migrated 'reports')) { throw 'Old reports were copied' }
if ((Get-FileHash -LiteralPath (Join-Path $oldApp 'dang-nhap.txt')).Hash -ne $accountHash) { throw 'Old account data changed' }

$beforeDownloads = $global:fullDownloads
@{pid=$PID} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $oldApp 'private/dmsol.lock')
$refused = $false
try { & $installer -DestinationDirectory $destination -PreviousAppDirectory $oldApp } catch { $refused = $_.Exception.Message.Contains('Ban DMSOL cu dang chay') }
if (-not $refused -or $global:fullDownloads -ne $beforeDownloads) { throw 'Live old process was ignored' }

$global:corruptFullZip = $true
$bad = Join-Path $testWorking 'bad-download'
$refused = $false
try { & $installer -DestinationDirectory $bad } catch { $refused = $_.Exception.Message.Contains('ZIP tai ve khong khop') }
if (-not $refused -or $global:fullLaunches.Count -ne 2) { throw 'Corrupt download was launched' }
if (@(Get-ChildItem -LiteralPath $bad -Force).Count) { throw 'Failed install left a partial app' }
Write-Host 'FULL_INSTALLER_PARSE_FRESH_NO_PRIOR_APP_MIGRATION_NO_OLD_LOCKS_ACTIVE_OWNER_AND_CORRUPT_ZIP_CHECKS_PASSED'

Remove-Item -LiteralPath $testWorking -Recurse -Force
