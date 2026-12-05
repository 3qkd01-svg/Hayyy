param([string]$RepositoryRoot)
$ErrorActionPreference = 'Stop'
$scriptFile = Join-Path $RepositoryRoot 'downloads/repair-mo5-ketnoi-runtime-1.ps1'
$text = Get-Content -Raw -LiteralPath $scriptFile
foreach ($form in @($text,('& {' + "`n" + $text + "`n}"),($text.Replace("`n","`r`n")))) {
    $tokens = $null; $errors = $null
    $null = [Management.Automation.Language.Parser]::ParseInput($form,[ref]$tokens,[ref]$errors)
    if ($errors.Count) { throw 'PowerShell parser error' }
}
. $scriptFile
$realRedist = (Get-Command Install-Mo5VisualRuntime).ScriptBlock
$realNodeInstall = (Get-Command Install-Mo5PortableNode).ScriptBlock
$testRoot = Join-Path '/tmp' ('mo5-runtime-test-' + [Guid]::NewGuid().ToString('N'))
$app = Join-Path $testRoot 'app with spaces'
New-Item -ItemType Directory -Path $app -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $app 'package.json'),'{"name":"mo5trong1-ketnoi-captcha"}')
[IO.File]::WriteAllText((Join-Path $app 'start.cmd'),'@echo off')
$global:M5TestRoot = $testRoot
$global:M5Launches = 0
$global:M5FailProbe = $false
$global:M5Reboot = $false
$global:M5Signature = 'Valid'
$global:M5Hash = 'bad'
function Get-Mo5RuntimeHost { [PSCustomObject]@{Windows=$true;X64=$true;Administrator=$true} }
function Install-Mo5VisualRuntime { param($WorkDirectory) return (-not $global:M5Reboot) }
function Install-Mo5PortableNode {
    param($PrivateDirectory,$WorkDirectory)
    $bin = Join-Path $global:M5TestRoot 'mock-node'
    New-Item -ItemType Directory -Path $bin -Force | Out-Null
    $exe = Join-Path $bin 'node.exe'
    [IO.File]::WriteAllText($exe,"#!/bin/sh`nexit 0`n")
    & chmod +x $exe
    return $bin
}
function Invoke-Mo5NativeProbe {
    param($NodeExecutable,$Directory)
    [IO.File]::WriteAllText((Join-Path $Directory 'reports/runtime-check.json'),('{"passed":' + (-not $global:M5FailProbe).ToString().ToLowerInvariant() + '}'))
    if ($global:M5FailProbe) { return 1 }; return 0
}
function Start-Process { param($FilePath,$WorkingDirectory,$ArgumentList,[switch]$Wait,[switch]$PassThru)
    $global:M5Launches++; if ($PassThru) { [PSCustomObject]@{ExitCode=0} }
}
Invoke-Mo5RuntimeRepair -Directory $app
$launcher = Join-Path $app 'start-runtime-fixed.cmd'
if ($global:M5Launches -ne 1 -or -not (Test-Path $launcher)) { throw 'Successful probe did not produce exactly one launcher' }
$cmd = Get-Content -Raw -LiteralPath $launcher
if ($cmd -notmatch 'set "PATH=%~dp0private\\runtime\\node-v22\.21\.1-win-x64;%PATH%"' -or $cmd -notmatch 'call "%~dp0start.cmd"') { throw 'Private Node path not used' }
Remove-Item -LiteralPath $launcher
$global:M5FailProbe = $true
$caught = $false
try { Invoke-Mo5RuntimeRepair -Directory $app } catch { if ($_.Exception.Message -notlike '*Bo nhan dien van chua nap duoc*') { throw }; $caught=$true }
if (-not $caught -or $global:M5Launches -ne 1 -or (Test-Path $launcher)) { throw 'Failed probe launched application' }
$global:M5FailProbe = $false; $global:M5Reboot = $true
Invoke-Mo5RuntimeRepair -Directory $app
if ($global:M5Launches -ne 1 -or (Test-Path $launcher)) { throw 'Reboot-required state launched application' }
function Invoke-WebRequest { param($Uri,$OutFile,$TimeoutSec,[switch]$UseBasicParsing) [IO.File]::WriteAllText($OutFile,'mock') }
function Get-AuthenticodeSignature { param($LiteralPath) [PSCustomObject]@{Status=$global:M5Signature;SignerCertificate=[PSCustomObject]@{Subject='CN=Example, O=Not Microsoft'}} }
$caught=$false
try { & $realRedist -WorkDirectory $testRoot } catch { if ($_.Exception.Message -notlike '*chu ky Microsoft*') { throw };$caught=$true }
if (-not $caught -or $global:M5Launches -ne 1) { throw 'Untrusted runtime installer executed' }
function Get-FileHash { param($LiteralPath,$Algorithm) [PSCustomObject]@{Hash=$global:M5Hash} }
$caught=$false
try { & $realNodeInstall -PrivateDirectory (Join-Path $testRoot 'new-private') -WorkDirectory $testRoot } catch {
    if ($_.Exception.Message -notlike '*Node ZIP SHA256*') { throw };$caught=$true
}
if (-not $caught) { throw 'Corrupt Node ZIP was accepted' }
[PSCustomObject]@{Passed=$true;ParserForms=3;SuccessfulProbeLaunches=1;FailedProbeBlocked=$true;RestartRequiredBlocked=$true;UntrustedInstallerBlocked=$true;BadNodeZipBlocked=$true;NativeWindowsTested=$false} | ConvertTo-Json -Compress
