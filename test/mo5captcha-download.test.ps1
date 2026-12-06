param([string]$RepositoryRoot)
$ErrorActionPreference = 'Stop'
$installer = Join-Path $RepositoryRoot 'downloads/install-mo5-ketnoi-captcha-1.5.0.ps1'
$global:M5cMockZip = Join-Path $RepositoryRoot 'dist/mo5trong1-ketnoi-captcha-1.5.0.zip'
$global:M5cLaunches = 0
function Invoke-WebRequest {
    param($Uri,$OutFile,$TimeoutSec,[switch]$UseBasicParsing)
    if ($Uri -ne 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/31f1aef8c5b3decfef14188657fef73277f3a7ef/downloads/mo5trong1-ketnoi-captcha-1.5.0.zip') { throw 'Unexpected URL' }
    [IO.File]::Copy($global:M5cMockZip,$OutFile)
}
function Start-Process {
    param($FilePath,$WorkingDirectory)
    if (-not (Test-Path -LiteralPath $FilePath) -or (Split-Path $FilePath -Parent) -ne $WorkingDirectory) { throw 'Invalid launcher' }
    $global:M5cLaunches++
}
$parent = Join-Path ([IO.Path]::GetTempPath()) ('m5c-installer-test-' + [Guid]::NewGuid().ToString('N'))
$source = Get-Content -LiteralPath $installer -Raw
$tokens = $null; $errors = $null
foreach ($text in @($source,('& {' + "`n" + $source + "`n}"),($source.Replace("`n","`r`n")))) {
    $null = [Management.Automation.Language.Parser]::ParseInput($text,[ref]$tokens,[ref]$errors)
    if ($errors.Count -ne 0) { throw 'PowerShell parser failed' }
}
$result = & $installer -DestinationParent $parent -SkipRuntimeSetup -SkipLaunch -SkipRestore
if ($global:M5cLaunches -ne 0) { throw 'SkipLaunch was ignored' }
$names = @(Get-Content -Raw -LiteralPath (Join-Path $RepositoryRoot 'downloads/mo5-ketnoi-captcha-1.5.0-files.json') | ConvertFrom-Json)
foreach ($name in $names) {
    $original = Join-Path (Join-Path $RepositoryRoot 'src/mo5trong1-ketnoi-captcha') $name
    $extracted = Join-Path $result.Directory $name
    if ((Get-FileHash -LiteralPath $original).Hash -ne (Get-FileHash -LiteralPath $extracted).Hash) { throw ('Extracted bytes differ: ' + $name) }
}
if ((Get-ChildItem -LiteralPath $result.Directory -File -Force -Recurse).Count -ne 46) { throw 'Wrong file count' }
$launched = & $installer -DestinationParent $parent -SkipRuntimeSetup
if ($global:M5cLaunches -ne 1) { throw 'Expected one launcher' }
$runtimeFailureBlocked=$false
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    try { $null = & $installer -DestinationParent $parent -SkipRestore } catch {
        if ($_.Exception.Message -ne 'WINDOWS_X64_REQUIRED') { throw };$runtimeFailureBlocked=$true
    }
    if (-not $runtimeFailureBlocked -or $global:M5cLaunches -ne 1) { throw 'Runtime setup failure reached application launch' }
}
$old = Join-Path $parent 'mo5-ketnoi-captcha-1.2.1-old/mo5trong1-ketnoi-captcha'
$oldNode = Join-Path $old 'private/runtime/node-v22.21.1-win-x64'
New-Item -ItemType Directory -Path (Join-Path $old 'link-login'),(Join-Path $old 'cookie-tai-khoan'),(Join-Path $oldNode 'node_modules/npm/bin') -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $old 'package.json'),'{"name":"mo5trong1-ketnoi-captcha"}')
[IO.File]::WriteAllText((Join-Path $old 'link-login/link.json'),'fake-saved-link')
[IO.File]::WriteAllText((Join-Path $old 'cookie-tai-khoan/session.json'),'fake-saved-session')
[IO.File]::WriteAllText((Join-Path $oldNode 'node.exe'),'fake-private-node')
[IO.File]::WriteAllText((Join-Path $oldNode 'node_modules/npm/bin/npm-cli.js'),'fake-private-npm')
[IO.File]::WriteAllText((Join-Path $old 'private/mo5trong1.lock'),'do-not-copy-this-lock')
$restored = & $installer -DestinationParent $parent -SkipRuntimeSetup -SkipLaunch
foreach ($name in @('link-login/link.json','cookie-tai-khoan/session.json')) {
    if ([IO.File]::ReadAllText((Join-Path $old $name)) -cne [IO.File]::ReadAllText((Join-Path $restored.Directory $name))) { throw ('Migration differs: ' + $name) }
}
if ((Test-Path -LiteralPath (Join-Path $restored.Directory 'private/runtime')) -or (Test-Path -LiteralPath (Join-Path $restored.Directory 'private/mo5trong1.lock')) -or $global:M5cLaunches -ne 1) { throw 'Migration copied an old lock or launched unexpectedly' }
$bad = Join-Path $parent 'bad.zip';[IO.File]::WriteAllText($bad,'bad download');$global:M5cMockZip = $bad
$caught = $false
try { $null = & $installer -DestinationParent $parent -SkipRuntimeSetup } catch {
    if ($_.Exception.Message -notlike '*ZIP SHA256*') { throw };$caught = $true
}
if (-not $caught -or $global:M5cLaunches -ne 1) { throw 'Corrupt ZIP reached launcher' }
[PSCustomObject]@{Passed=$true;ParserForms=3;ExtractedFiles=$names.Count;CorruptZipRejected=$true;LoginRestored=$true;UncheckedPrivateRuntimeNotCopied=$true;OldLockNotCopied=$true;NativeWindowsLaunchTested=$false} | ConvertTo-Json -Compress
