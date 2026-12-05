param(
    [string]$DestinationParent = [Environment]::GetFolderPath('Desktop'),
    [switch]$SkipLaunch
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$m5cUrl = 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/932afddb36e3cd9bcb3b02c868de5d31c4a20c1b/downloads/mo5trong1-ketnoi-captcha-1.2.1.zip'
$m5cSha = 'c1780880febaf7e661ff910751046a7a69bbd36a8a4080f7f3d6742cb782e990'
if ([string]::IsNullOrWhiteSpace($DestinationParent)) {
    $DestinationParent = [Environment]::GetFolderPath('UserProfile')
}
$m5cName = 'mo5-ketnoi-captcha-1.2.1-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$m5cRoot = Join-Path $DestinationParent $m5cName
New-Item -ItemType Directory -Path $m5cRoot -Force | Out-Null
$m5cZip = Join-Path $m5cRoot 'mo5trong1-ketnoi-captcha-1.2.1.zip'
Invoke-WebRequest -UseBasicParsing -Uri $m5cUrl -OutFile $m5cZip -TimeoutSec 120
$m5cActual = (Get-FileHash -LiteralPath $m5cZip -Algorithm SHA256).Hash.ToLowerInvariant()
if ($m5cActual -ne $m5cSha) { throw 'ZIP SHA256 khong khop; chua chay chuong trinh.' }
Expand-Archive -LiteralPath $m5cZip -DestinationPath $m5cRoot
$m5cApp = Join-Path $m5cRoot 'mo5trong1-ketnoi-captcha'
$m5cStart = Join-Path $m5cApp 'start.cmd'
if (-not (Test-Path -LiteralPath $m5cStart -PathType Leaf)) { throw 'Thieu start.cmd; chua chay chuong trinh.' }
Write-Host ('Da tai va giai nen: ' + $m5cApp)
Write-Host 'Phut55 reload; phong cho lottery/48; HH:59:50 vao chat; tu xu ly trang xac minh.'
Write-Host 'CAPTCHA chua chac/bi tu choi: doi anh va thu tiep den khi vao duoc ung dung.'
Write-Host 'Lan dau can tai mo hinh; cac tep hop le trong cache se duoc dung lai.'
if (-not $SkipLaunch) { Start-Process -FilePath $m5cStart -WorkingDirectory $m5cApp }
[PSCustomObject]@{Directory=$m5cApp;Zip=$m5cZip;SHA256=$m5cActual}
