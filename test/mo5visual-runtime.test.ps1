param([string]$RepositoryRoot)
$ErrorActionPreference='Stop'
$setup=Join-Path $RepositoryRoot 'src/mo5trong1-ketnoi-captcha/setup-runtime.ps1'
$text=Get-Content -Raw -LiteralPath $setup
foreach ($form in @($text,$text.Replace("`n","`r`n"))) {
    $tokens=$null;$errors=$null
    $null=[Management.Automation.Language.Parser]::ParseInput($form,[ref]$tokens,[ref]$errors)
    if ($errors.Count) { throw 'Runtime setup parser failed' }
}
. $setup
$global:M5VcReady=$true;$global:M5VcAdmin=$false;$global:M5VcDownloads=0;$global:M5VcInstalls=0
$global:M5VcTrusted=$true;$global:M5VcExit=0;$global:M5VcUpdatesFiles=$true
function Get-Mo5VisualRuntimeState { [PSCustomObject]@{Ready=$global:M5VcReady;Missing=@('msvcp140.dll');Outdated=@()} }
function Test-Mo5Administrator { return $global:M5VcAdmin }
function Invoke-WebRequest {
    param($Uri,$OutFile,$TimeoutSec,[switch]$UseBasicParsing)
    if ($Uri -ne 'https://aka.ms/vs/17/release/vc_redist.x64.exe') { throw 'Unexpected Microsoft URL' }
    $global:M5VcDownloads++;[IO.File]::WriteAllText($OutFile,'fixture-installer')
}
function Get-AuthenticodeSignature {
    param($LiteralPath)
    [PSCustomObject]@{Status=$(if($global:M5VcTrusted){'Valid'}else{'NotTrusted'});SignerCertificate=[PSCustomObject]@{Subject='CN=Microsoft Corporation, O=Microsoft Corporation, C=US'}}
}
function Start-Process {
    param($FilePath,$ArgumentList,[switch]$Wait,[switch]$PassThru)
    $global:M5VcInstalls++
    if ($global:M5VcExit -eq 0 -and $global:M5VcUpdatesFiles) { $global:M5VcReady=$true }
    [PSCustomObject]@{ExitCode=$global:M5VcExit}
}
function Expect-Mo5Error {
    param([string]$Expected)
    $caught=$false
    try { Ensure-Mo5VisualRuntime } catch { if ($_.Exception.Message -ne $Expected) { throw };$caught=$true }
    if (-not $caught) { throw ('Expected failure: '+$Expected) }
}
Ensure-Mo5VisualRuntime
if ($global:M5VcDownloads -ne 0 -or $global:M5VcInstalls -ne 0) { throw 'An existing runtime was needlessly reinstalled' }
$global:M5VcReady=$false
Expect-Mo5Error 'VISUAL_CPP_REQUIRED_RUN_POWERSHELL_AS_ADMIN'
if ($global:M5VcDownloads -ne 0) { throw 'Non-administrator started runtime installation' }
$global:M5VcAdmin=$true
Ensure-Mo5VisualRuntime
if (-not $global:M5VcReady -or $global:M5VcInstalls -ne 1) { throw 'Fresh VPS prerequisite was not installed' }
$global:M5VcReady=$false;$global:M5VcTrusted=$false
Expect-Mo5Error 'MICROSOFT_RUNTIME_SIGNATURE_NOT_VALID'
if ($global:M5VcInstalls -ne 1) { throw 'Untrusted installer ran' }
$global:M5VcTrusted=$true;$global:M5VcExit=3010
Expect-Mo5Error 'VISUAL_CPP_RESTART_REQUIRED_REBOOT_VPS_THEN_OPEN_start.cmd'
$global:M5VcExit=1603
Expect-Mo5Error 'VISUAL_CPP_INSTALL_FAILED_1603'
$global:M5VcExit=0;$global:M5VcUpdatesFiles=$false
Expect-Mo5Error 'VISUAL_CPP_DLL_CHECK_FAILED_AFTER_INSTALL'
[PSCustomObject]@{Passed=$true;ExistingRuntimeSkipped=$true;FreshVpsInstalled=$true;ElevationRequiredOnlyWhenMissing=$true;UntrustedInstallerBlocked=$true;RestartRequiredBlocksLaunch=$true;MissingDllsAfterInstallRejected=$true;NativeWindowsTested=$false} | ConvertTo-Json -Compress
