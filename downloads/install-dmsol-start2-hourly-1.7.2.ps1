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

$files = @'
[
  {
    "name": "cli.mjs",
    "sha256": "52c292a941ffb0695538c9549b410df8c9b294fae84315acdc1569b858ba7a90",
    "allowed": [
      "52c292a941ffb0695538c9549b410df8c9b294fae84315acdc1569b858ba7a90",
      "d811b69f9362a86985519fc181eef8154241856ad367ff3d89da049a10bba710",
      "fa56a9763287433bf572a582b70d44b8497ddf60cf36406cca923c487e438dcc"
    ],
    "required": true
  },
  {
    "name": "core.mjs",
    "sha256": "da92b4412c8bb51eedfb4d54c17ea8149f67b5fd21515bafe1ba19f46985a68f",
    "allowed": [
      "d8e381cfadc3459816504e26b3cfae0ef9130488bdf3095984086cd20dfa8cb8",
      "da92b4412c8bb51eedfb4d54c17ea8149f67b5fd21515bafe1ba19f46985a68f"
    ],
    "required": true
  },
  {
    "name": "api-session.mjs",
    "sha256": "d2f2c7e1dcf0b19ba52907c21c9d716e0aed286fd21425dd7c1237a608c030dd",
    "allowed": [
      "7cdf884ee3db8838ff0724cee48fcf834481f26a1ad73718621e703afa8696d9",
      "d2f2c7e1dcf0b19ba52907c21c9d716e0aed286fd21425dd7c1237a608c030dd"
    ],
    "required": true
  },
  {
    "name": "hourly-schedule.mjs",
    "sha256": "3b63e6de53043ab2e2eed014ae2fa5c1e89c6f087505ffbdc26b8166276583d4",
    "allowed": [
      "3b63e6de53043ab2e2eed014ae2fa5c1e89c6f087505ffbdc26b8166276583d4"
    ],
    "required": false
  },
  {
    "name": "start2.cmd",
    "sha256": "3d9bada332ae3d49953327cf11afee9beec261c1b7fd5699ac0b5e374c2f2265",
    "allowed": [
      "3d9bada332ae3d49953327cf11afee9beec261c1b7fd5699ac0b5e374c2f2265",
      "ed8a9641ab9a775ac0d46e0bb9d35a9fde81370d1ba85b08cf0fef22135e8b07"
    ],
    "required": false
  }
]
'@ | ConvertFrom-Json
foreach ($entry in $files) {
    $path = Join-Path $app $entry.name
    if (Test-Path -LiteralPath $path) {
        $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($entry.allowed -notcontains $hash) { throw ($entry.name + ' da khac ban duoc ho tro. Chua ghi de.') }
    } elseif ($entry.required) { throw ('Thieu tep can thiet: ' + $entry.name) }
}

$temporary = Join-Path ([IO.Path]::GetTempPath()) ('dmsol-start2-hourly-' + [Guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $temporary)
try {
    $zip = Join-Path $temporary 'start2.zip'
    $url = 'https://raw.githubusercontent.com/3qkd01-svg/Hayyy/9fed705fed010ec85dc861728f30e10d56073817/downloads/dmsol-start2-hourly-1.7.2.zip'
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip -TimeoutSec 180
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -ne '36ac3103f126be28bb70b96e2ac6ac0f423a057a5401617665408c0474126ad9') {
        throw 'ZIP tai ve khong khop. Chua cap nhat.'
    }
    $extracted = Join-Path $temporary 'files'
    Expand-Archive -LiteralPath $zip -DestinationPath $extracted
    foreach ($entry in $files) {
        $path = Join-Path $extracted $entry.name
        if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() -ne $entry.sha256) {
            throw ('Tep tai ve khong khop: ' + $entry.name)
        }
    }

    $backup = Join-Path $app ('private\start2-hourly-backup-' + [Guid]::NewGuid().ToString('N'))
    [void](New-Item -ItemType Directory -Path $backup)
    $existed = @{}
    foreach ($entry in $files) {
        $path = Join-Path $app $entry.name
        $existed[$entry.name] = Test-Path -LiteralPath $path
        if ($existed[$entry.name]) { Copy-Item -LiteralPath $path -Destination (Join-Path $backup $entry.name) }
    }
    $changed = New-Object 'System.Collections.Generic.List[string]'
    try {
        foreach ($entry in $files) {
            $changed.Add($entry.name)
            Copy-Item -LiteralPath (Join-Path $extracted $entry.name) -Destination (Join-Path $app $entry.name) -Force
        }
    } catch {
        foreach ($name in $changed) {
            $destination = Join-Path $app $name
            if ($existed[$name]) { Copy-Item -LiteralPath (Join-Path $backup $name) -Destination $destination -Force }
            elseif (Test-Path -LiteralPath $destination) { Remove-Item -LiteralPath $destination -Force }
        }
        throw
    }
    Write-Host ('Da cap nhat start2.cmd: ' + $app)
    Write-Host '13 phien: 10/11/12/13/14/15/16/17/18/19/20/21/22 gio Ha Noi.'
    Write-Host 'Mo phut50, F5 phut59, vao chat59:50, dong phien sau phut08. Dung lich luc22:10.'
    Start-Process -FilePath (Join-Path $app 'start2.cmd') -WorkingDirectory $app
} finally {
    Remove-Item -LiteralPath $temporary -Recurse -Force -ErrorAction SilentlyContinue
}
