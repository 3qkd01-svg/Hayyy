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
    "sha256": "256a53f3dfc5571c8b36e7d7ebb2c65d6da158f3c958c1920c56a21327091264",
    "allowed": [
      "256a53f3dfc5571c8b36e7d7ebb2c65d6da158f3c958c1920c56a21327091264",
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
    "name": "quiet-verification.mjs",
    "sha256": "4d5df2661cd02711137509653fe58ec29a9d83db82eda73e9e664f51a6503085",
    "allowed": [
      "4d5df2661cd02711137509653fe58ec29a9d83db82eda73e9e664f51a6503085",
      "50b34cdd9985520b00ec5e59580c0b8a89726fbcf285d6111d09a0d2314fd962"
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
    "sha256": "ae89c65188d45afe73fd0206789b50054ce26b74506d3f0fcb8367814fb2849c",
    "allowed": [
      "3d9bada332ae3d49953327cf11afee9beec261c1b7fd5699ac0b5e374c2f2265",
      "ae89c65188d45afe73fd0206789b50054ce26b74506d3f0fcb8367814fb2849c",
      "ed8a9641ab9a775ac0d46e0bb9d35a9fde81370d1ba85b08cf0fef22135e8b07"
    ],
    "required": false
  },
  {
    "name": "start2-ui-session.mjs",
    "sha256": "f57d3acff7152188084198a02088820ba40273816089661ba9485d02cc364503",
    "allowed": [
      "f57d3acff7152188084198a02088820ba40273816089661ba9485d02cc364503"
    ],
    "required": false
  },
  {
    "name": "start2-clicker.mjs",
    "sha256": "004f6fb9f42b48a185f7587dd640c665043dae15bb680188b5e39b8a73e4ddf4",
    "allowed": [
      "004f6fb9f42b48a185f7587dd640c665043dae15bb680188b5e39b8a73e4ddf4"
    ],
    "required": false
  },
  {
    "name": "start2-reload.mjs",
    "sha256": "765c1f6dca82c4c93bf698d65b875106fc769024a6378e23fc006aef727ac868",
    "allowed": [
      "765c1f6dca82c4c93bf698d65b875106fc769024a6378e23fc006aef727ac868"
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

$temporary = Join-Path ([IO.Path]::GetTempPath()) ('dmsol-start2-ui45-' + [Guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $temporary)
try {
    $zip = Join-Path $temporary 'start2.zip'
    $url = 'https://raw.githubusercontent.com/3qkd01-svg/Hayyy/10e5fbb30b3eb3141e204556e60153cd98e7e26c/downloads/dmsol-start2-ui45-1.7.2.zip'
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip -TimeoutSec 180
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -ne '9e918d5a0f67699216843a425c803bd1a5c03f7a108afcc29ce49939b2072247') {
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

    $backup = Join-Path $app ('private\start2-ui45-backup-' + [Guid]::NewGuid().ToString('N'))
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
    Write-Host 'Moi45 giay: loto48 -> F5 -> doi tai xong -> chat. Co tin hieu: dung F5 va bam Mo MOT lan.'
    Start-Process -FilePath (Join-Path $app 'start2.cmd') -WorkingDirectory $app
} finally {
    Remove-Item -LiteralPath $temporary -Recurse -Force -ErrorAction SilentlyContinue
}
