param([string]$RepositoryRoot)
$ErrorActionPreference = 'Stop'
$installer = Join-Path $RepositoryRoot 'downloads/install-mo5-ketnoi-1.1.1.ps1'
$global:ToigianMockZipTest = Join-Path $RepositoryRoot 'dist/mo5trong1-ketnoi-1.1.1.zip'
$global:ToigianLaunchCountTest = 0
function Invoke-WebRequest {
    param($Uri,$OutFile,$TimeoutSec,[switch]$UseBasicParsing)
    if (-not $Uri.StartsWith('https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/')) { throw 'Unexpected download URL' }
    [IO.File]::Copy($global:ToigianMockZipTest,$OutFile)
}
function Start-Process {
    param($FilePath,$WorkingDirectory)
    if (-not (Test-Path -LiteralPath $FilePath)) { throw 'Missing launcher' }
    if ((Split-Path $FilePath -Parent) -ne $WorkingDirectory) { throw 'Wrong working directory' }
    $global:ToigianLaunchCountTest++
}
$parent = Join-Path ([IO.Path]::GetTempPath()) ('mo5-ketnoi-installer-test-' + [Guid]::NewGuid().ToString('N'))
$tokens = $null; $errors = $null
$source = Get-Content -LiteralPath $installer -Raw
foreach ($text in @($source,('& {' + "`n" + $source + "`n}"),($source.Replace("`n","`r`n")))) {
    $null = [Management.Automation.Language.Parser]::ParseInput($text,[ref]$tokens,[ref]$errors)
    if ($errors.Count -ne 0) { throw 'PowerShell parser failed' }
}
$result = & $installer -DestinationParent $parent -SkipLaunch
if ($global:ToigianLaunchCountTest -ne 0) { throw 'SkipLaunch was ignored' }
$sourceRoot = Join-Path $RepositoryRoot 'src/mo5trong1-ketnoi'
foreach ($file in (Get-ChildItem -LiteralPath $sourceRoot -Recurse -File -Force)) {
    $relative = $file.FullName.Substring($sourceRoot.Length + 1)
    $extracted = Join-Path $result.Directory $relative
    if ((Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $extracted).Hash) { throw ('Extracted bytes differ: ' + $relative) }
}
$launched = & $installer -DestinationParent $parent
if ($global:ToigianLaunchCountTest -ne 1) { throw 'Expected one launcher invocation' }
$badZip = Join-Path $parent 'corrupt.zip'
[IO.File]::WriteAllText($badZip,'corrupted download')
$global:ToigianMockZipTest = $badZip
$caught = $false
try { $null = & $installer -DestinationParent $parent } catch {
    if ($_.Exception.Message -notlike '*ZIP SHA256*') { throw }
    $caught = $true
}
if (-not $caught -or $global:ToigianLaunchCountTest -ne 1) { throw 'Corrupt ZIP reached the launcher' }
[PSCustomObject]@{Passed=$true;ParserForms=3;ExtractedFiles=(Get-ChildItem -LiteralPath $result.Directory -Recurse -File -Force).Count;NativeWindowsLaunchTested=$false} | ConvertTo-Json -Compress
