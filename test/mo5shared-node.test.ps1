param([string]$RepositoryRoot,[string]$NodeZip)
$ErrorActionPreference='Stop'
$scriptPath=Join-Path $RepositoryRoot 'src/mo5trong1-ketnoi-captcha/setup-runtime.ps1'
$text=Get-Content -Raw -LiteralPath $scriptPath
foreach ($form in @($text,$text.Replace("`n","`r`n"))) {
    $tokens=$null; $errors=$null
    $null=[Management.Automation.Language.Parser]::ParseInput($form,[ref]$tokens,[ref]$errors)
    if ($errors.Count) { throw 'Setup PowerShell parse failed' }
}
. $scriptPath
$global:M5NodeZip=$NodeZip
$global:M5Health=Join-Path $RepositoryRoot 'src/mo5trong1-ketnoi-captcha/npm-health.cjs'
$global:M5HostNode=(Get-Command node -CommandType Application).Source
$global:M5Downloads=0
function Invoke-WebRequest {
    param($Uri,$OutFile,$TimeoutSec,[switch]$UseBasicParsing)
    if ($Uri -ne 'https://nodejs.org/dist/v22.21.1/node-v22.21.1-win-x64.zip') { throw 'Unexpected Node URL' }
    $global:M5Downloads++;[IO.File]::Copy($global:M5NodeZip,$OutFile)
}
function Test-Mo5Npm {
    param($Directory,$HealthScript)
    # The actual npm JS from the Windows ZIP runs on the host Node; no Windows executable is run.
    $output=& $global:M5HostNode $global:M5Health $Directory
    return $LASTEXITCODE -eq 0 -and ($output | ConvertFrom-Json).ok
}
$root=Join-Path '/tmp' ('mo5-shared-node-'+[Guid]::NewGuid().ToString('N'))
$runtime=Join-Path $root 'node-v22.21.1-win-x64'
New-Item -ItemType Directory -Path (Join-Path $runtime 'node_modules/npm/bin') -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $runtime 'node.exe'),'old-partial-node')
[IO.File]::WriteAllText((Join-Path $runtime 'node_modules/npm/bin/npm-cli.js'),'old-partial-npm')
$first=Install-Mo5SharedNode -ParentDirectory $root -HealthScript $global:M5Health
if ($first -ne $runtime -or $global:M5Downloads -ne 1 -or -not (Test-Mo5RuntimeFiles $runtime)) { throw 'Incomplete runtime was reused' }
$index=Get-Content -Raw -LiteralPath (Join-Path $runtime 'mo5-node-index.json') | ConvertFrom-Json
if ($index.files.Count -ne 2313) { throw 'Unexpected official Node file count' }
$second=Install-Mo5SharedNode -ParentDirectory $root -HealthScript $global:M5Health
if ($second -ne $runtime -or $global:M5Downloads -ne 1) { throw 'Complete runtime was not reused' }
Remove-Item -LiteralPath (Join-Path $runtime 'node_modules/npm/node_modules/semver/functions/satisfies.js')
if (Test-Mo5RuntimeFiles $runtime) { throw 'Missing npm dependency passed integrity validation' }
$fixed=Install-Mo5SharedNode -ParentDirectory $root -HealthScript $global:M5Health
if ($fixed -ne $runtime -or $global:M5Downloads -ne 2 -or -not (Test-Mo5RuntimeFiles $runtime)) { throw 'Broken npm tree was not replaced' }
$bad=Join-Path $root 'bad.zip';[IO.File]::WriteAllText($bad,'bad archive');$global:M5NodeZip=$bad
$badParent=Join-Path $root 'bad-cache';$badRuntime=Join-Path $badParent 'node-v22.21.1-win-x64'
New-Item -ItemType Directory -Path $badRuntime -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $badRuntime 'keep.txt'),'keep-old-runtime')
$caught=$false
try { $null=Install-Mo5SharedNode -ParentDirectory $badParent -HealthScript $global:M5Health } catch {
    if ($_.Exception.Message -ne 'NODE_ZIP_SHA256_MISMATCH') { throw };$caught=$true
}
if (-not $caught -or [IO.File]::ReadAllText((Join-Path $badRuntime 'keep.txt')) -ne 'keep-old-runtime') { throw 'Bad download replaced the old runtime' }
[PSCustomObject]@{Passed=$true;OfficialNodeFiles=2313;ActualNpmVersion='10.9.4';PartialCacheRejected=$true;MissingDependencyRepaired=$true;CompleteCacheReused=$true;BadZipPreservedOldRuntime=$true;NativeWindowsTested=$false} | ConvertTo-Json -Compress
