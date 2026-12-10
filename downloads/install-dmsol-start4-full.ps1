param([string]$DestinationDirectory = '', [string]$PreviousAppDirectory = '')

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Test-DmsolApp([string]$Directory) {
    try {
        $manifest = Get-Content -LiteralPath (Join-Path $Directory 'package.json') -Raw | ConvertFrom-Json
        return $manifest.name -eq 'dmsol' -and $manifest.version -eq '1.7.2' -and
            (Test-Path -LiteralPath (Join-Path $Directory 'start.cmd') -PathType Leaf)
    } catch { return $false }
}

if (-not $DestinationDirectory) { $DestinationDirectory = [Environment]::GetFolderPath('Desktop') }
if (-not $DestinationDirectory) { throw 'Khong xac dinh duoc Desktop. Chon DestinationDirectory de tai.' }
[void](New-Item -ItemType Directory -Path $DestinationDirectory -Force)
$destination = (Resolve-Path -LiteralPath $DestinationDirectory).Path

if (-not $PreviousAppDirectory) {
    $candidates = foreach ($folder in @(Get-ChildItem -LiteralPath $destination -Directory -Filter 'dmsol-*')) {
        $candidate = Join-Path $folder.FullName 'dmsol'
        if (Test-DmsolApp $candidate) { Get-Item -LiteralPath $candidate }
    }
    $old = $candidates | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($old) { $PreviousAppDirectory = $old.FullName }
}
if ($PreviousAppDirectory -and -not (Test-DmsolApp $PreviousAppDirectory)) {
    throw 'Thu muc du lieu cu da chon khong phai DMSOL 1.7.2.'
}
if ($PreviousAppDirectory) {
    foreach ($name in @('dmsol-scheduler.lock', 'dmsol.lock')) {
        $lock = Join-Path $PreviousAppDirectory ('private\' + $name)
        if (Test-Path -LiteralPath $lock) {
            $owner = Get-Content -LiteralPath $lock -Raw | ConvertFrom-Json
            if ($owner.pid -and (Get-Process -Id $owner.pid -ErrorAction SilentlyContinue)) {
                throw 'Ban DMSOL cu dang chay. Nhan Enter de luu/dung ban cu, roi dan lai lenh tai.'
            }
        }
    }
}

$id = [Guid]::NewGuid().ToString('N')
$temporary = Join-Path ([IO.Path]::GetTempPath()) ('start4-full-' + $id)
$stage = Join-Path $destination ('.start4-install-' + $id)
$folder = Join-Path $destination ('dmsol-start4-full-' + $id.Substring(0,8))
[void](New-Item -ItemType Directory -Path $temporary)
try {
    $zip = Join-Path $temporary 'program.zip'
    $url = 'https://raw.githubusercontent.com/3qkd01-svg/Hayyy/8ad29d3c856f9644679e9719bf906ba5e828b757/downloads/dmsol-start4-full.zip'
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip -TimeoutSec 180
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -ne '092534d08485e6508f2b2babee43d9345688e0a5bc55785d1596c9104fb3d1b1') {
        throw 'ZIP tai ve khong khop. Chua giai nen hay chay.'
    }
    Expand-Archive -LiteralPath $zip -DestinationPath $stage
    $newApp = Join-Path $stage 'dmsol'
    foreach ($name in @('start4.cmd', 'cli.mjs', 'package.json', 'package-lock.json', 'setup-runtime.ps1', 'npm-health.cjs', 'browser-proxy.mjs', 'proxy.txt', 'HUONG-DAN-PROXY.txt', 'start4/cli.mjs', 'start3/cli.mjs', 'start3/api-session.mjs', 'start3/session.mjs', 'start3/native-burst.mjs', 'start3/schedule.mjs')) {
        if (-not (Test-Path -LiteralPath (Join-Path $newApp $name) -PathType Leaf)) { throw ('Giai nen thieu tep: ' + $name) }
    }
    if (-not (Test-DmsolApp $newApp)) { throw 'Giai nen chuong trinh chua day du.' }

    if ($PreviousAppDirectory) {
        foreach ($name in @('dang-nhap.txt', 'proxy.txt', 'link-login', 'cookie-tai-khoan')) {
            $source = Join-Path $PreviousAppDirectory $name
            if (Test-Path -LiteralPath $source) { Copy-Item -LiteralPath $source -Destination $newApp -Recurse -Force }
        }
        $previousPrivate = Join-Path $PreviousAppDirectory 'private'
        if (Test-Path -LiteralPath $previousPrivate -PathType Container) {
            $ledgerFiles = @(Get-ChildItem -LiteralPath $previousPrivate -File -Filter 'attempts-*.json')
            if ($ledgerFiles.Count) {
                $newPrivate = Join-Path $newApp 'private'
                [void](New-Item -ItemType Directory -Path $newPrivate -Force)
                foreach ($ledger in $ledgerFiles) { Copy-Item -LiteralPath $ledger.FullName -Destination $newPrivate }
            }
        }
        Write-Host 'Da chep TXT/link/du lieu ID. Cookie cu chi danh cho Start/Start2; Start4 luon dang nhap lai.'
    }

    Move-Item -LiteralPath $stage -Destination $folder
    $app = Join-Path $folder 'dmsol'
    Write-Host ('Da tai TRON BO vao: ' + $app)
    Write-Host 'Mo proxy.txt: dong1 link xoay, dong2 IP:PORT:USER:PASS. Dien truoc khi nhan Enter o cau hoi Link cua Start4.'
    Write-Host 'Mo start4.cmd de chay. Lan dau se chuan bi Node va thu vien neu thieu.'
    Write-Host 'Can Windows x64 va Google Chrome da cai. Neu yeu cau Visual C++, chay bang Administrator.'
    Start-Process -FilePath (Join-Path $app 'start4.cmd') -WorkingDirectory $app
} finally {
    Remove-Item -LiteralPath $temporary -Recurse -Force -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
}
