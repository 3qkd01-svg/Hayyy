param([string]$AppDirectory = $PSScriptRoot,[switch]$SkipLaunch,[switch]$PrerequisitesOnly)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Get-Mo5VisualRuntimeState {
    $system = Join-Path $env:WINDIR 'System32'
    if ([Environment]::Is64BitOperatingSystem -and -not [Environment]::Is64BitProcess) { $system = Join-Path $env:WINDIR 'Sysnative' }
    $missing = @(); $outdated = @()
    foreach ($name in @('msvcp140.dll','msvcp140_1.dll','vcruntime140.dll','vcruntime140_1.dll','ucrtbase.dll')) {
        $path = Join-Path $system $name
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { $missing += $name;continue }
        if ($name -ne 'ucrtbase.dll') {
            $info = (Get-Item -LiteralPath $path -Force).VersionInfo
            if ($info.FileMajorPart -lt 14 -or ($info.FileMajorPart -eq 14 -and $info.FileMinorPart -lt 40)) { $outdated += $name }
        }
    }
    [PSCustomObject]@{Ready=($missing.Count -eq 0 -and $outdated.Count -eq 0);Missing=$missing;Outdated=$outdated}
}

function Test-Mo5Administrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Ensure-Mo5VisualRuntime {
    $state = Get-Mo5VisualRuntimeState
    if ($state.Ready) { Write-Host 'Visual C++ x64: da co DLL can thiet.';return }
    if (-not (Test-Mo5Administrator)) { throw 'VISUAL_CPP_REQUIRED_RUN_POWERSHELL_AS_ADMIN' }
    $file = Join-Path ([IO.Path]::GetTempPath()) ('mo5-vc-' + [Guid]::NewGuid().ToString('N').Substring(0,8) + '.exe')
    try {
        Write-Host ('Cai Visual C++ x64. DLL thieu/cu: ' + (($state.Missing + $state.Outdated) -join ', '))
        Invoke-WebRequest -UseBasicParsing -Uri 'https://aka.ms/vs/17/release/vc_redist.x64.exe' -OutFile $file -TimeoutSec 180
        $signature = Get-AuthenticodeSignature -LiteralPath $file
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(?:^|,\s*)O=Microsoft Corporation(?:,|$)') { throw 'MICROSOFT_RUNTIME_SIGNATURE_NOT_VALID' }
        $installed = Start-Process -FilePath $file -ArgumentList '/install /passive /norestart' -Wait -PassThru
        if ($installed.ExitCode -eq 3010) { throw 'VISUAL_CPP_RESTART_REQUIRED_REBOOT_VPS_THEN_OPEN_start.cmd' }
        if ($installed.ExitCode -notin @(0,1638)) { throw ('VISUAL_CPP_INSTALL_FAILED_' + $installed.ExitCode) }
        if (-not (Get-Mo5VisualRuntimeState).Ready) { throw 'VISUAL_CPP_DLL_CHECK_FAILED_AFTER_INSTALL' }
        Write-Host 'Visual C++ x64: da cai va kiem tra DLL.'
    } finally { if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue } }
}

function Test-Mo5RuntimeFiles {
    param([string]$Directory)
    try {
        $index = Get-Content -Raw -LiteralPath (Join-Path $Directory 'mo5-node-index.json') | ConvertFrom-Json
        if ($index.zipSHA256 -ne '3c624e9fbe07e3217552ec52a0f84e2bdc2e6ffa7348f3fdfb9fbf8f42e23fcf' -or $index.files.Count -ne 2313) { return $false }
        foreach ($file in $index.files) {
            if ($file.path -match '(^|[\\/])\.\.([\\/]|$)' -or [IO.Path]::IsPathRooted($file.path)) { return $false }
            $item = Get-Item -LiteralPath (Join-Path $Directory $file.path) -Force -ErrorAction Stop
            if ($item.PSIsContainer -or $item.Length -ne $file.bytes) { return $false }
        }
        return $true
    } catch { return $false }
}

function Test-Mo5Npm {
    param([string]$Directory,[string]$HealthScript)
    try {
        $node = Join-Path $Directory 'node.exe'
        $version = & $node --version 2>$null
        if ($LASTEXITCODE -ne 0 -or $version -ne 'v22.21.1') { return $false }
        $health = & $node $HealthScript $Directory 2>$null
        return $LASTEXITCODE -eq 0 -and ($health | ConvertFrom-Json).ok -eq $true
    } catch { return $false }
}

function Install-Mo5SharedNode {
    param([string]$ParentDirectory,[string]$HealthScript)
    $name = 'node-v22.21.1-win-x64'
    $runtime = Join-Path $ParentDirectory $name
    if ((Test-Mo5RuntimeFiles -Directory $runtime) -and (Test-Mo5Npm -Directory $runtime -HealthScript $HealthScript)) {
        Write-Host 'Node 22 + npm da kiem tra: dung lai bo day du.'
        return $runtime
    }
    New-Item -ItemType Directory -Path $ParentDirectory -Force | Out-Null
    $stage = Join-Path $ParentDirectory ('.s-' + [Guid]::NewGuid().ToString('N').Substring(0,8))
    New-Item -ItemType Directory -Path $stage | Out-Null
    $previous = $null
    try {
        $zip = Join-Path $stage 'node.zip'
        Write-Host 'Tai lai Node 22 + npm day du tu nodejs.org...'
        Invoke-WebRequest -UseBasicParsing -Uri ('https://nodejs.org/dist/v22.21.1/' + $name + '.zip') -OutFile $zip -TimeoutSec 180
        $expected = '3c624e9fbe07e3217552ec52a0f84e2bdc2e6ffa7348f3fdfb9fbf8f42e23fcf'
        if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected) { throw 'NODE_ZIP_SHA256_MISMATCH' }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($zip,$stage)
        $newNode = Join-Path $stage $name
        $archive = [IO.Compression.ZipFile]::OpenRead($zip)
        try {
            $files = @($archive.Entries | Where-Object { -not $_.FullName.EndsWith('/') } | ForEach-Object {
                if (-not $_.FullName.StartsWith($name + '/')) { throw 'UNEXPECTED_NODE_ARCHIVE_PATH' }
                [PSCustomObject]@{path=$_.FullName.Substring($name.Length+1);bytes=$_.Length}
            })
        } finally { $archive.Dispose() }
        [PSCustomObject]@{zipSHA256=$expected;files=$files} | ConvertTo-Json -Depth 5 |
            Set-Content -LiteralPath (Join-Path $newNode 'mo5-node-index.json') -Encoding UTF8
        if (-not (Test-Mo5RuntimeFiles -Directory $newNode)) { throw 'NODE_EXTRACTION_INCOMPLETE' }
        if (-not (Test-Mo5Npm -Directory $newNode -HealthScript $HealthScript)) { throw 'CLEAN_NODE_NPM_CHECK_FAILED' }
        if (Test-Path -LiteralPath $runtime) {
            $previous = $runtime + '.old-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
            Move-Item -LiteralPath $runtime -Destination $previous
        }
        Move-Item -LiteralPath $newNode -Destination $runtime
        Write-Host 'Da kiem tra 2313 tep va npm chay thanh cong.'
        return $runtime
    } catch {
        if ($previous -and -not (Test-Path -LiteralPath $runtime)) { Move-Item -LiteralPath $previous -Destination $runtime }
        throw
    } finally { if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue } }
}

function Invoke-Mo5RuntimeSetup {
    param([string]$Directory,[switch]$NoLaunch,[switch]$CheckPrerequisitesOnly)
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or -not [Environment]::Is64BitOperatingSystem) { throw 'WINDOWS_X64_REQUIRED' }
    Ensure-Mo5VisualRuntime
    if ($CheckPrerequisitesOnly) { return }
    $directory = (Resolve-Path -LiteralPath $Directory).Path
    $health = Join-Path $directory 'npm-health.cjs'
    if (-not (Test-Path -LiteralPath $health)) { throw 'MISSING_NPM_HEALTH_SCRIPT' }
    $local = [Environment]::GetFolderPath('LocalApplicationData')
    $runtime = Install-Mo5SharedNode -ParentDirectory (Join-Path $local 'MO5Runtime') -HealthScript $health
    $node = Join-Path $runtime 'node.exe'
    $npm = Join-Path $runtime 'node_modules/npm/bin/npm-cli.js'
    New-Item -ItemType Directory -Path (Join-Path $directory 'reports') -Force | Out-Null
    Push-Location -LiteralPath $directory
    try {
        Write-Host 'Cai dung thu vien chuong trinh bang Node/npm da kiem tra...'
        & $node $npm ci --ignore-scripts --no-audit --no-fund --cache (Join-Path $local 'MO5Runtime/npm-cache')
        if ($LASTEXITCODE -ne 0) { throw ('APPLICATION_NPM_CI_FAILED_' + $LASTEXITCODE) }
        $probe = @'
import {writeFile,stat} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {createRequire} from 'node:module';
const report={version:1,kind:'mo5-runtime-check',node:process.version,platform:process.platform,arch:process.arch,at:new Date().toISOString(),modules:[],passed:false};
if(process.platform==='win32'){
  const require=createRequire(join(process.cwd(),'package.json'));
  const native=join(dirname(require.resolve('onnxruntime-node')),'..','bin','napi-v3','win32','x64');
  const system=join(process.env.WINDIR??'C:\\Windows','System32');
  report.dllFiles=[];
  for(const [folder,names] of [[native,['onnxruntime_binding.node','onnxruntime.dll','DirectML.dll']],[system,['msvcp140.dll','msvcp140_1.dll','vcruntime140.dll','vcruntime140_1.dll','ucrtbase.dll','d3d12.dll']]])for(const name of names){
    const value=await stat(join(folder,name)).catch(()=>null);report.dllFiles.push({name,present:!!value,bytes:value?.size??null,source:folder===native?'package':'system'});
  }
}
for(const name of ['onnxruntime-node','sharp','@huggingface/transformers']){try{await import(name);report.modules.push({name,ok:true});}catch(e){report.modules.push({name,ok:false,errorCode:e.code??'IMPORT_FAILED',message:String(e.message).slice(0,2000)});break;}}
report.passed=report.modules.length===3&&report.modules.every(m=>m.ok);
await writeFile('reports/runtime-check.json',JSON.stringify(report,null,2));
console.log(JSON.stringify(report));if(!report.passed)process.exitCode=1;
'@
        & $node --input-type=module -e $probe
        if ($LASTEXITCODE -ne 0) { throw 'INFERENCE_RUNTIME_CHECK_FAILED_SEE_reports/runtime-check.json' }
    } finally { Pop-Location }
    Write-Host ('Node + npm + ONNX: OK. Runtime dung chung: ' + $runtime)
    if (-not $NoLaunch) { Start-Process -FilePath (Join-Path $directory 'start.cmd') -WorkingDirectory $directory }
}

if ($MyInvocation.InvocationName -ne '.') { Invoke-Mo5RuntimeSetup -Directory $AppDirectory -NoLaunch:$SkipLaunch -CheckPrerequisitesOnly:$PrerequisitesOnly }
