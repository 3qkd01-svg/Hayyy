param(
    [string]$DestinationParent = [Environment]::GetFolderPath('Desktop'),
    [switch]$SkipLaunch
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$mo5Url = 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/295aa791896a781935787eb088c772cdbd6235af/downloads/mo5trong1-ketnoi-1.1.0.zip'
$mo5Sha = '0941e03aba2f690d89078c0139c170df64a589f3943a8bd33dd3dbedbdac3812'
if ([string]::IsNullOrWhiteSpace($DestinationParent)) {
    $DestinationParent = [Environment]::GetFolderPath('UserProfile')
}
$mo5Name = 'mo5trong1-ketnoi-1.1.0-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$mo5Root = Join-Path $DestinationParent $mo5Name
New-Item -ItemType Directory -Path $mo5Root -Force | Out-Null
$mo5Zip = Join-Path $mo5Root 'mo5trong1-ketnoi.zip'
Invoke-WebRequest -UseBasicParsing -Uri $mo5Url -OutFile $mo5Zip -TimeoutSec 60
$mo5Actual = (Get-FileHash -LiteralPath $mo5Zip -Algorithm SHA256).Hash.ToLowerInvariant()
if ($mo5Actual -ne $mo5Sha) { throw 'ZIP SHA256 khong khop; chua chay chuong trinh.' }
Expand-Archive -LiteralPath $mo5Zip -DestinationPath $mo5Root
$mo5App = Join-Path $mo5Root 'mo5trong1-ketnoi'
$mo5Start = Join-Path $mo5App 'start.cmd'
if (-not (Test-Path -LiteralPath $mo5Start -PathType Leaf)) { throw 'Thieu start.cmd; chua chay chuong trinh.' }
Write-Host ('Da tai va giai nen: ' + $mo5App)
if (-not $SkipLaunch) { Start-Process -FilePath $mo5Start -WorkingDirectory $mo5App }
[PSCustomObject]@{Directory=$mo5App;Zip=$mo5Zip;SHA256=$mo5Actual}
