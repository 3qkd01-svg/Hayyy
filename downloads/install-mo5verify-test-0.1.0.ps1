param(
    [string]$DestinationParent = [Environment]::GetFolderPath('Desktop'),
    [switch]$SkipLaunch
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$verifyZipUrl = 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/54af90284efe5f6b9b663e3a1790f8999c8c9ea4/downloads/mo5verify-test-0.1.0.zip'
$verifyExpectedSha = 'da66337d7725c1a0c91c187e764f83a92f424459a4ef3192f22a2c147a42cd97'
if ([string]::IsNullOrWhiteSpace($DestinationParent)) {
    $DestinationParent = [Environment]::GetFolderPath('UserProfile')
}
$verifyName = 'mo5verify-test-0.1.0-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$verifyRoot = Join-Path $DestinationParent $verifyName
New-Item -ItemType Directory -Path $verifyRoot -Force | Out-Null
$verifyZip = Join-Path $verifyRoot 'mo5verify-test-0.1.0.zip'
Invoke-WebRequest -UseBasicParsing -Uri $verifyZipUrl -OutFile $verifyZip -TimeoutSec 120
$verifyActual = (Get-FileHash -LiteralPath $verifyZip -Algorithm SHA256).Hash.ToLowerInvariant()
if ($verifyActual -ne $verifyExpectedSha) { throw 'ZIP SHA256 khong khop; chua chay chuong trinh.' }
Expand-Archive -LiteralPath $verifyZip -DestinationPath $verifyRoot
$verifyApp = Join-Path $verifyRoot 'mo5verify-test'
$verifyStart = Join-Path $verifyApp 'start.cmd'
if (-not (Test-Path -LiteralPath $verifyStart -PathType Leaf)) { throw 'Thieu start.cmd; chua chay chuong trinh.' }
Write-Host ('Da tai ban THU CAPTCHA rieng: ' + $verifyApp)
Write-Host 'Ban nay KHONG tu mo hong bao. Giu nguyen ban 5trong1 hien tai.'
if (-not $SkipLaunch) { Start-Process -FilePath $verifyStart -WorkingDirectory $verifyApp }
[PSCustomObject]@{Directory=$verifyApp;Zip=$verifyZip;SHA256=$verifyActual}
