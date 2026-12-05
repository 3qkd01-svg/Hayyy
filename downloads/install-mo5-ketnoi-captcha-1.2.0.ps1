param(
    [string]$DestinationParent = [Environment]::GetFolderPath('Desktop'),
    [switch]$SkipLaunch
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$m5cUrl = 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/17df10dd73988a1bbe7209f180b66aa8ed4ee4e8/downloads/mo5trong1-ketnoi-captcha-1.2.0.zip'
$m5cSha = 'f9f84dcf16f7f8f672fb400aab9d56bf7b29d96ad56eb7c22c74be033ad39072'
if ([string]::IsNullOrWhiteSpace($DestinationParent)) {
    $DestinationParent = [Environment]::GetFolderPath('UserProfile')
}
$m5cName = 'mo5-ketnoi-captcha-1.2.0-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$m5cRoot = Join-Path $DestinationParent $m5cName
New-Item -ItemType Directory -Path $m5cRoot -Force | Out-Null
$m5cZip = Join-Path $m5cRoot 'mo5trong1-ketnoi-captcha-1.2.0.zip'
Invoke-WebRequest -UseBasicParsing -Uri $m5cUrl -OutFile $m5cZip -TimeoutSec 120
$m5cActual = (Get-FileHash -LiteralPath $m5cZip -Algorithm SHA256).Hash.ToLowerInvariant()
if ($m5cActual -ne $m5cSha) { throw 'ZIP SHA256 khong khop; chua chay chuong trinh.' }
Expand-Archive -LiteralPath $m5cZip -DestinationPath $m5cRoot
$m5cApp = Join-Path $m5cRoot 'mo5trong1-ketnoi-captcha'
$m5cStart = Join-Path $m5cApp 'start.cmd'
if (-not (Test-Path -LiteralPath $m5cStart -PathType Leaf)) { throw 'Thieu start.cmd; chua chay chuong trinh.' }
Write-Host ('Da tai va giai nen: ' + $m5cApp)
Write-Host 'Phut55 reload; phong cho lottery/48; HH:59:50 vao chat; tu xu ly trang xac minh.'
Write-Host 'Lan dau can tai mo hinh; cac tep hop le trong cache se duoc dung lai.'
if (-not $SkipLaunch) { Start-Process -FilePath $m5cStart -WorkingDirectory $m5cApp }
[PSCustomObject]@{Directory=$m5cApp;Zip=$m5cZip;SHA256=$m5cActual}
