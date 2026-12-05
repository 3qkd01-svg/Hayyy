param([string]$AppDirectory)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Get-Mo5RuntimeHost {
    $windows = [Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT
    $admin = $false
    if ($windows) {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object Security.Principal.WindowsPrincipal($identity)
        $admin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    }
    [PSCustomObject]@{Windows=$windows;X64=[Environment]::Is64BitOperatingSystem;Administrator=$admin}
}

function Get-Mo5RuntimeTarget {
    param([string]$RequestedDirectory)
    if ($RequestedDirectory) {
        $candidates = @($RequestedDirectory)
    } elseif ((Test-Path -LiteralPath (Join-Path (Get-Location).Path 'cli.mjs')) -and
              (Test-Path -LiteralPath (Join-Path (Get-Location).Path 'start.cmd'))) {
        $candidates = @((Get-Location).Path)
    } else {
        $desktop = [Environment]::GetFolderPath('Desktop')
        $candidates = @(Get-ChildItem -LiteralPath $desktop -Directory -Filter 'mo5-ketnoi-captcha-*' |
            Sort-Object LastWriteTime -Descending | ForEach-Object {Join-Path $_.FullName 'mo5trong1-ketnoi-captcha'})
    }
    foreach ($candidate in $candidates) {
        $package = Join-Path $candidate 'package.json'
        if ((Test-Path -LiteralPath $package) -and (Test-Path -LiteralPath (Join-Path $candidate 'start.cmd'))) {
            $metadata = Get-Content -Raw -LiteralPath $package | ConvertFrom-Json
            if ($metadata.name -eq 'mo5trong1-ketnoi-captcha') { return (Resolve-Path -LiteralPath $candidate).Path }
        }
    }
    throw 'Khong tim thay chuong trinh. Mo PowerShell tai thu muc co start.cmd roi chay lai lenh nay.'
}

function Install-Mo5VisualRuntime {
    param([string]$WorkDirectory)
    $file = Join-Path $WorkDirectory 'vc_redist.x64.exe'
    Invoke-WebRequest -UseBasicParsing -Uri 'https://aka.ms/vs/17/release/vc_redist.x64.exe' -OutFile $file -TimeoutSec 180
    $signature = Get-AuthenticodeSignature -LiteralPath $file
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(?:^|,\s*)O=Microsoft Corporation(?:,|$)') {
        throw 'Khong xac nhan duoc chu ky Microsoft; chua chay bo cai Runtime.'
    }
    $process = Start-Process -FilePath $file -ArgumentList '/install /passive /norestart' -Wait -PassThru
    if ($process.ExitCode -eq 3010) { return $false }
    if ($process.ExitCode -notin @(0,1638)) { throw ('Visual C++ Runtime tra ma loi: ' + $process.ExitCode) }
    return $true
}

function Install-Mo5PortableNode {
    param([string]$PrivateDirectory,[string]$WorkDirectory)
    $name = 'node-v22.21.1-win-x64'
    $nodeDirectory = Join-Path (Join-Path $PrivateDirectory 'runtime') $name
    $exe = Join-Path $nodeDirectory 'node.exe'
    if ((Test-Path -LiteralPath $exe) -and (Test-Path -LiteralPath (Join-Path $nodeDirectory 'node_modules/npm/bin/npm-cli.js'))) {
        $version = & $exe --version
        if ($LASTEXITCODE -eq 0 -and $version -eq 'v22.21.1') { return $nodeDirectory }
    }
    $zip = Join-Path $WorkDirectory ($name + '.zip')
    Invoke-WebRequest -UseBasicParsing -Uri ('https://nodejs.org/dist/v22.21.1/' + $name + '.zip') -OutFile $zip -TimeoutSec 180
    $expected = '3c624e9fbe07e3217552ec52a0f84e2bdc2e6ffa7348f3fdfb9fbf8f42e23fcf'
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected) {
        throw 'Node ZIP SHA256 khong khop; chua giai nen hay chay.'
    }
    Expand-Archive -LiteralPath $zip -DestinationPath $WorkDirectory
    $runtimeParent = Split-Path $nodeDirectory -Parent
    New-Item -ItemType Directory -Path $runtimeParent -Force | Out-Null
    if (Test-Path -LiteralPath $nodeDirectory) {
        Move-Item -LiteralPath $nodeDirectory -Destination ($nodeDirectory + '.previous-' + [Guid]::NewGuid().ToString('N'))
    }
    Move-Item -LiteralPath (Join-Path $WorkDirectory $name) -Destination $nodeDirectory
    return $nodeDirectory
}

function Invoke-Mo5NativeProbe {
    param([string]$NodeExecutable,[string]$Directory)
    $code = @'
import {writeFile} from 'node:fs/promises';
const output={version:1,kind:'mo5-runtime-check',at:new Date().toISOString(),node:process.version,platform:process.platform,arch:process.arch,modules:[],passed:false};
for(const name of ['onnxruntime-node','sharp','@huggingface/transformers']){
  try{await import(name);output.modules.push({name,ok:true});}
  catch(error){output.modules.push({name,ok:false,errorCode:error.code??'IMPORT_FAILED',message:String(error.message).slice(0,2000)});break;}
}
output.passed=output.modules.length===3&&output.modules.every(item=>item.ok);
await writeFile('reports/runtime-check.json',JSON.stringify(output,null,2));
console.log(JSON.stringify(output));
if(!output.passed)process.exitCode=1;
'@
    Push-Location -LiteralPath $Directory
    try {
        & $NodeExecutable --input-type=module -e $code
        return $LASTEXITCODE
    } finally { Pop-Location }
}

function Write-Mo5RuntimeLauncher {
    param([string]$Directory)
    $lines = @(
        '@echo off',
        'setlocal DisableDelayedExpansion',
        'cd /d "%~dp0"',
        'set "PATH=%~dp0private\runtime\node-v22.21.1-win-x64;%PATH%"',
        'call "%~dp0start.cmd"'
    )
    $path = Join-Path $Directory 'start-runtime-fixed.cmd'
    [IO.File]::WriteAllText($path,($lines -join "`r`n") + "`r`n",[Text.Encoding]::ASCII)
    return $path
}

function Invoke-Mo5RuntimeRepair {
    param([string]$Directory)
    $hostInfo = Get-Mo5RuntimeHost
    if (-not $hostInfo.Windows -or -not $hostInfo.X64) { throw 'Lenh nay chi danh cho Windows x64.' }
    if (-not $hostInfo.Administrator) { throw 'Hay mo Windows PowerShell bang Run as administrator roi dan lai lenh.' }
    $app = Get-Mo5RuntimeTarget -RequestedDirectory $Directory
    Write-Host ('Thu muc sua: ' + $app)
    $private = Join-Path $app 'private'
    $reports = Join-Path $app 'reports'
    New-Item -ItemType Directory -Path $private,$reports -Force | Out-Null
    $lock = Join-Path $private 'mo5trong1.lock'
    if (Test-Path -LiteralPath $lock) {
        try { $owner = Get-Content -Raw -LiteralPath $lock | ConvertFrom-Json } catch { $owner = $null }
        if ($owner.pid -and (Get-Process -Id $owner.pid -ErrorAction SilentlyContinue)) {
            throw 'Chuong trinh dang chay. Dong cua so cu truoc khi sua Runtime.'
        }
    }
    $work = Join-Path ([IO.Path]::GetTempPath()) ('mo5-runtime-repair-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $work | Out-Null
    try {
        Write-Host '1/4 Cai/kiem tra Visual C++ Runtime x64 tu Microsoft...'
        if (-not (Install-Mo5VisualRuntime -WorkDirectory $work)) {
            Write-Host 'Windows yeu cau restart. Hay khoi dong lai VPS, sau do chay lai lenh sua nay.'
            return
        }
        Write-Host '2/4 Chuan bi Node.js 22.21.1 rieng cho chuong trinh...'
        $nodeDirectory = Install-Mo5PortableNode -PrivateDirectory $private -WorkDirectory $work
        $node = Join-Path $nodeDirectory 'node.exe'
        $npm = Join-Path $nodeDirectory 'node_modules/npm/bin/npm-cli.js'
        Write-Host '3/4 Cai lai dung thu vien trong package-lock.json...'
        Push-Location -LiteralPath $app
        try {
            & $node $npm ci --ignore-scripts --no-audit --no-fund --cache (Join-Path $private 'npm-runtime-cache')
            if ($LASTEXITCODE -ne 0) { throw ('npm ci khong thanh cong: ' + $LASTEXITCODE) }
        } finally { Pop-Location }
        Write-Host '4/4 Kiem tra ONNX, sharp va Transformers...'
        $probe = @(Invoke-Mo5NativeProbe -NodeExecutable $node -Directory $app)
        $exitCode = $probe[-1]
        foreach ($line in $probe | Select-Object -SkipLast 1) { Write-Host $line }
        if ($exitCode -ne 0) { throw 'Bo nhan dien van chua nap duoc. Xem reports/runtime-check.json; chua mo chuong trinh.' }
        $launcher = Write-Mo5RuntimeLauncher -Directory $app
        Write-Host 'ONNX + sharp + Transformers: OK. Tu nay mo start-runtime-fixed.cmd de dung Node 22 rieng.'
        Start-Process -FilePath $launcher -WorkingDirectory $app
    } finally {
        if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
    }
}

if ($MyInvocation.InvocationName -ne '.') { Invoke-Mo5RuntimeRepair -Directory $AppDirectory }
