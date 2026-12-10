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
$temporary = Join-Path ([IO.Path]::GetTempPath()) ('start2-api2-full-' + $id)
$stage = Join-Path $destination ('.start2-api2-install-' + $id)
$folder = Join-Path $destination ('dmsol-start2-api2-full-' + $id.Substring(0,8))
[void](New-Item -ItemType Directory -Path $temporary)
try {
    $zip = Join-Path $temporary 'program.zip'
    $url = 'https://raw.githubusercontent.com/3qkd01-svg/Hayyy/7031fcc4e5423f41803dc8fa4c527a9f6eeba731/downloads/dmsol-start2-api2-full.zip'
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip -TimeoutSec 180
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -ne '1981b2ffafa0797e94d0e2f718abb5ef0fff9201937c9d27d03e6e8d75aeb7a3') {
        throw 'ZIP tai ve khong khop. Chua giai nen hay chay.'
    }
    Expand-Archive -LiteralPath $zip -DestinationPath $stage
    $newApp = Join-Path $stage 'dmsol'
    foreach ($name in @('start2.cmd', 'cli.mjs', 'package.json', 'package-lock.json', 'setup-runtime.ps1', 'npm-health.cjs', 'start2-reload.mjs', 'start2-api/api-session.mjs', 'start2-api/session.mjs', 'start2-api/native-burst.mjs')) {
        if (-not (Test-Path -LiteralPath (Join-Path $newApp $name) -PathType Leaf)) { throw ('Giai nen thieu tep: ' + $name) }
    }
    if (-not (Test-DmsolApp $newApp)) { throw 'Giai nen chuong trinh chua day du.' }

    if ($PreviousAppDirectory) {
        foreach ($name in @('dang-nhap.txt', 'link-login', 'cookie-tai-khoan')) {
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
        Write-Host 'Da chep TXT/link/phien dang nhap va du lieu ID tu ban cu neu co.'
    }

    Move-Item -LiteralPath $stage -Destination $folder
    $app = Join-Path $folder 'dmsol'
    Write-Host ('Da tai TRON BO vao: ' + $app)
    Write-Host 'Mo start2.cmd de chay. Lan dau se chuan bi Node va thu vien neu thieu.'
    Write-Host 'Can Windows x64 va Google Chrome da cai. Neu yeu cau Visual C++, chay bang Administrator.'
    Start-Process -FilePath (Join-Path $app 'start2.cmd') -WorkingDirectory $app
} finally {
    Remove-Item -LiteralPath $temporary -Recurse -Force -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
}
