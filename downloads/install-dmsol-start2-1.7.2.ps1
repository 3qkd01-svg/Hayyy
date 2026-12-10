param([string]$AppDirectory = '')

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Test-Dmsol172([string]$Directory) {
    try {
        $manifest = Get-Content -LiteralPath (Join-Path $Directory 'package.json') -Raw | ConvertFrom-Json
        return $manifest.name -eq 'dmsol' -and $manifest.version -eq '1.7.2' -and
            (Test-Path -LiteralPath (Join-Path $Directory 'cli.mjs') -PathType Leaf) -and
            (Test-Path -LiteralPath (Join-Path $Directory 'start.cmd') -PathType Leaf)
    } catch { return $false }
}

if (-not $AppDirectory) {
    if (Test-Dmsol172 (Get-Location).Path) {
        $AppDirectory = (Get-Location).Path
    } else {
        $desktop = [Environment]::GetFolderPath('Desktop')
        if ($desktop -and (Test-Path -LiteralPath $desktop)) {
            $candidates = foreach ($folder in @(Get-ChildItem -LiteralPath $desktop -Directory)) {
                foreach ($candidate in @($folder.FullName, (Join-Path $folder.FullName 'dmsol'))) {
                    if (Test-Dmsol172 $candidate) { Get-Item -LiteralPath $candidate }
                }
            }
            $selected = $candidates | Sort-Object LastWriteTime -Descending | Select-Object -First 1
            if ($selected) { $AppDirectory = $selected.FullName }
        }
    }
}
if (-not $AppDirectory) {
    $AppDirectory = (Read-Host 'Dan duong dan thu muc DMSOL 1.7.2 co start.cmd').Trim().Trim('"')
}
if (-not (Test-Dmsol172 $AppDirectory)) { throw 'Khong tim thay DMSOL 1.7.2 trong thu muc da chon.' }
$app = (Resolve-Path -LiteralPath $AppDirectory).Path

foreach ($name in @('dmsol-scheduler.lock', 'dmsol.lock')) {
    $lockFile = Join-Path $app ('private\' + $name)
    if (Test-Path -LiteralPath $lockFile) {
        $owner = Get-Content -LiteralPath $lockFile -Raw | ConvertFrom-Json
        if ($owner.pid -and (Get-Process -Id $owner.pid -ErrorAction SilentlyContinue)) {
            throw 'DMSOL dang chay. Nhan Enter trong cua so DMSOL de luu/dung, roi dan lai lenh cai.'
        }
    }
}

$originalHash = 'd811b69f9362a86985519fc181eef8154241856ad367ff3d89da049a10bba710'
$updatedHash = 'fa56a9763287433bf572a582b70d44b8497ddf60cf36406cca923c487e438dcc'
$cliPath = Join-Path $app 'cli.mjs'
$currentHash = (Get-FileHash -LiteralPath $cliPath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($currentHash -ne $originalHash -and $currentHash -ne $updatedHash) {
    throw 'cli.mjs da khac ban 1.7.2 goc. Chua ghi de. Hay chon thu muc 1.7.2 goc.'
}

$temporary = Join-Path ([IO.Path]::GetTempPath()) ('dmsol-start2-' + [Guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $temporary)
try {
    $zip = Join-Path $temporary 'start2.zip'
    $url = 'https://raw.githubusercontent.com/3qkd01-svg/Hayyy/c429ea26b840633c7c6e59946e628f9d10d12023/downloads/dmsol-start2-1.7.2.zip'
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip -TimeoutSec 180
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -ne '3ef948c39cb240ffedcd7fb16df99369f38ac7cd249f9165433c85e091c57a55') {
        throw 'ZIP tai ve khong khop. Chua cap nhat.'
    }
    $extracted = Join-Path $temporary 'files'
    Expand-Archive -LiteralPath $zip -DestinationPath $extracted
    if ((Get-FileHash -LiteralPath (Join-Path $extracted 'cli.mjs') -Algorithm SHA256).Hash.ToLowerInvariant() -ne $updatedHash) {
        throw 'cli.mjs tai ve khong khop.'
    }
    if ((Get-FileHash -LiteralPath (Join-Path $extracted 'start2.cmd') -Algorithm SHA256).Hash.ToLowerInvariant() -ne 'ed8a9641ab9a775ac0d46e0bb9d35a9fde81370d1ba85b08cf0fef22135e8b07') {
        throw 'start2.cmd tai ve khong khop.'
    }

    $backup = Join-Path $app ('private\start2-backup-' + [Guid]::NewGuid().ToString('N'))
    [void](New-Item -ItemType Directory -Path $backup)
    $previousLauncher = Test-Path -LiteralPath (Join-Path $app 'start2.cmd')
    Copy-Item -LiteralPath $cliPath -Destination (Join-Path $backup 'cli.mjs')
    if ($previousLauncher) { Copy-Item -LiteralPath (Join-Path $app 'start2.cmd') -Destination (Join-Path $backup 'start2.cmd') }
    try {
        Copy-Item -LiteralPath (Join-Path $extracted 'cli.mjs') -Destination $cliPath -Force
        Copy-Item -LiteralPath (Join-Path $extracted 'start2.cmd') -Destination (Join-Path $app 'start2.cmd') -Force
    } catch {
        Copy-Item -LiteralPath (Join-Path $backup 'cli.mjs') -Destination $cliPath -Force
        if ($previousLauncher) { Copy-Item -LiteralPath (Join-Path $backup 'start2.cmd') -Destination (Join-Path $app 'start2.cmd') -Force }
        elseif (Test-Path -LiteralPath (Join-Path $app 'start2.cmd')) { Remove-Item -LiteralPath (Join-Path $app 'start2.cmd') -Force }
        throw
    }
    Write-Host ('Da them start2.cmd vao: ' + $app)
    Write-Host 'start2.cmd cho tu HH:00:00 den HH:08:00. start.cmd dung moc HH:01:00.'
    Start-Process -FilePath (Join-Path $app 'start2.cmd') -WorkingDirectory $app
} finally {
    Remove-Item -LiteralPath $temporary -Recurse -Force -ErrorAction SilentlyContinue
}
