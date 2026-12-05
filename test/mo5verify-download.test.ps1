param([string]$RepositoryRoot)
$ErrorActionPreference = 'Stop'
$installer = Join-Path $RepositoryRoot 'downloads/install-mo5verify-test-0.1.0.ps1'
$global:VerifyMockZipTest = Join-Path $RepositoryRoot 'dist/mo5verify-test-0.1.0.zip'
$global:VerifyLaunchCountTest = 0
function Invoke-WebRequest {
    param($Uri,$OutFile,$TimeoutSec,[switch]$UseBasicParsing)
    if ($Uri -ne 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/54af90284efe5f6b9b663e3a1790f8999c8c9ea4/downloads/mo5verify-test-0.1.0.zip') { throw 'Unexpected download URL' }
    [IO.File]::Copy($global:VerifyMockZipTest,$OutFile)
}
function Start-Process {
    param($FilePath,$WorkingDirectory)
    if (-not (Test-Path -LiteralPath $FilePath)) { throw 'Missing launcher' }
    if ((Split-Path $FilePath -Parent) -ne $WorkingDirectory) { throw 'Wrong working directory' }
    $global:VerifyLaunchCountTest++
}
$parent = Join-Path ([IO.Path]::GetTempPath()) ('mo5verify-installer-test-' + [Guid]::NewGuid().ToString('N'))
$tokens = $null; $errors = $null
$source = Get-Content -LiteralPath $installer -Raw
foreach ($text in @($source,('& {' + "`n" + $source + "`n}"),($source.Replace("`n","`r`n")))) {
    $null = [Management.Automation.Language.Parser]::ParseInput($text,[ref]$tokens,[ref]$errors)
    if ($errors.Count -ne 0) { throw 'PowerShell parser failed' }
}
$result = & $installer -DestinationParent $parent -SkipLaunch
if ($global:VerifyLaunchCountTest -ne 0) { throw 'SkipLaunch was ignored' }
$sourceRoot = Join-Path $RepositoryRoot 'src/mo5verify-test'
$names = @('.gitignore','HUONG-DAN.txt','browser-start.mjs','cli.mjs','files.mjs','model-assets.mjs','model-source-manifest.json','package.json','package-lock.json','selection.mjs','start.cmd','vision.mjs','watcher.mjs')
foreach ($name in $names) {
    $original = Join-Path $sourceRoot $name
    $extracted = Join-Path $result.Directory $name
    if ((Get-FileHash -LiteralPath $original).Hash -ne (Get-FileHash -LiteralPath $extracted).Hash) { throw ('Extracted bytes differ: ' + $name) }
}
if ((Get-ChildItem -LiteralPath $result.Directory -Recurse -File -Force).Count -ne $names.Count) { throw 'Unexpected ZIP content' }
$launched = & $installer -DestinationParent $parent
if ($global:VerifyLaunchCountTest -ne 1) { throw 'Expected one launcher invocation' }
$badZip = Join-Path $parent 'corrupt.zip'
[IO.File]::WriteAllText($badZip,'corrupted download')
$global:VerifyMockZipTest = $badZip
$caught = $false
try { $null = & $installer -DestinationParent $parent } catch {
    if ($_.Exception.Message -notlike '*ZIP SHA256*') { throw }
    $caught = $true
}
if (-not $caught -or $global:VerifyLaunchCountTest -ne 1) { throw 'Corrupt ZIP reached the launcher' }
[PSCustomObject]@{Passed=$true;ParserForms=3;ExtractedFiles=$names.Count;NativeWindowsLaunchTested=$false} | ConvertTo-Json -Compress
