param(
    [string]$DestinationParent = [Environment]::GetFolderPath('Desktop'),
    [switch]$SkipLaunch
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$toigianUrl = 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/28695a4c36339650f53ea9fb524165f26b790db1/downloads/toigian3id-1.0.1.zip'
$toigianSha = 'f36d7f87641869c58e7348f7732e9a8579b6aa271682629609e06e947965dc6e'
if ([string]::IsNullOrWhiteSpace($DestinationParent)) {
    $DestinationParent = [Environment]::GetFolderPath('UserProfile')
}
$toigianName = 'toigian3id-1.0.1-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$toigianRoot = Join-Path $DestinationParent $toigianName
New-Item -ItemType Directory -Path $toigianRoot -Force | Out-Null
$toigianZip = Join-Path $toigianRoot 'toigian3id.zip'
Invoke-WebRequest -UseBasicParsing -Uri $toigianUrl -OutFile $toigianZip -TimeoutSec 60
$toigianActual = (Get-FileHash -LiteralPath $toigianZip -Algorithm SHA256).Hash.ToLowerInvariant()
if ($toigianActual -ne $toigianSha) { throw 'ZIP SHA256 khong khop; chua chay chuong trinh.' }
Expand-Archive -LiteralPath $toigianZip -DestinationPath $toigianRoot
$toigianApp = Join-Path $toigianRoot 'toigian3id'
$toigianStart = Join-Path $toigianApp 'start.cmd'
if (-not (Test-Path -LiteralPath $toigianStart -PathType Leaf)) { throw 'Thieu start.cmd; chua chay chuong trinh.' }
Write-Host ('Da tai va giai nen: ' + $toigianApp)
if (-not $SkipLaunch) { Start-Process -FilePath $toigianStart -WorkingDirectory $toigianApp }
[PSCustomObject]@{Directory=$toigianApp;Zip=$toigianZip;SHA256=$toigianActual}
