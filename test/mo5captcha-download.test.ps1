param([string]$RepositoryRoot)
$ErrorActionPreference = 'Stop'
$installer = Join-Path $RepositoryRoot 'downloads/install-mo5-ketnoi-captcha-1.2.1.ps1'
$global:M5cMockZip = Join-Path $RepositoryRoot 'dist/mo5trong1-ketnoi-captcha-1.2.1.zip'
$global:M5cLaunches = 0
function Invoke-WebRequest {
    param($Uri,$OutFile,$TimeoutSec,[switch]$UseBasicParsing)
    if ($Uri -ne 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/932afddb36e3cd9bcb3b02c868de5d31c4a20c1b/downloads/mo5trong1-ketnoi-captcha-1.2.1.zip') { throw 'Unexpected URL' }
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
$result = & $installer -DestinationParent $parent -SkipLaunch
if ($global:M5cLaunches -ne 0) { throw 'SkipLaunch was ignored' }
$names = @(Get-Content -Raw -LiteralPath (Join-Path $RepositoryRoot 'downloads/mo5-ketnoi-captcha-1.2.1-files.json') | ConvertFrom-Json)
foreach ($name in $names) {
    $original = Join-Path (Join-Path $RepositoryRoot 'src/mo5trong1-ketnoi-captcha') $name
    $extracted = Join-Path $result.Directory $name
    if ((Get-FileHash -LiteralPath $original).Hash -ne (Get-FileHash -LiteralPath $extracted).Hash) { throw ('Extracted bytes differ: ' + $name) }
}
if ((Get-ChildItem -LiteralPath $result.Directory -File -Force -Recurse).Count -ne 37) { throw 'Wrong file count' }
$launched = & $installer -DestinationParent $parent
if ($global:M5cLaunches -ne 1) { throw 'Expected one launcher' }
$bad = Join-Path $parent 'bad.zip';[IO.File]::WriteAllText($bad,'bad download');$global:M5cMockZip = $bad
$caught = $false
try { $null = & $installer -DestinationParent $parent } catch {
    if ($_.Exception.Message -notlike '*ZIP SHA256*') { throw };$caught = $true
}
if (-not $caught -or $global:M5cLaunches -ne 1) { throw 'Corrupt ZIP reached launcher' }
[PSCustomObject]@{Passed=$true;ParserForms=3;ExtractedFiles=$names.Count;CorruptZipRejected=$true;NativeWindowsLaunchTested=$false} | ConvertTo-Json -Compress
