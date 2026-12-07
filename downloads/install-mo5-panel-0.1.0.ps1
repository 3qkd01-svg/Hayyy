param(
    [string]$DestinationParent = [Environment]::GetFolderPath('Desktop'),
    [switch]$SkipLaunch
)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
if([string]::IsNullOrWhiteSpace($DestinationParent)){$DestinationParent=[Environment]::GetFolderPath('UserProfile')}
$panelName='MO5-Panel-0.1.0-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[Guid]::NewGuid().ToString('N').Substring(0,6)
$panelRoot=Join-Path $DestinationParent $panelName
New-Item -ItemType Directory -Path $panelRoot -Force | Out-Null
$panelZIP=Join-Path $panelRoot 'mo5-panel-0.1.0.zip'
Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/9ab4075cbfe77ff182e2b074031e22d147cd9ab7/downloads/mo5-panel-0.1.0.zip' -OutFile $panelZIP -TimeoutSec 120
$actual=(Get-FileHash -LiteralPath $panelZIP -Algorithm SHA256).Hash.ToLowerInvariant()
if($actual -ne 'f1e5e8c4f7baa15e3edcc3f060a4b31fcf5b2f27ddce4c33f35097194c8dc346'){throw 'ZIP tai ve khong khop SHA256; chua giai nen hay chay chuong trinh.'}
Expand-Archive -LiteralPath $panelZIP -DestinationPath $panelRoot
$panelApp=Join-Path $panelRoot 'mo5-panel'
foreach($required in @('start.cmd','start.ps1','server.mjs','public/index.html','HUONG-DAN.txt')){
    if(-not (Test-Path -LiteralPath (Join-Path $panelApp $required) -PathType Leaf)){throw 'ZIP thieu tep can thiet; chua chay chuong trinh.'}
}
Write-Host ('Da tai va giai nen: '+$panelApp)
Write-Host 'MO5 Panel 0.1.0: giao dien dang nhap, danh sach link, lich, nhat ky va so du.'
Write-Host 'Day la bang dieu khien theo doi; khong tu mo hong bao, giai CAPTCHA hay xoay mien.'
Write-Host 'Lan dau co the can tai Node/thu vien; can Google Chrome da cai tren may.'
Write-Host 'Tat ban cu truoc khi chay. Tai khoan va mat khau se dien trong giao dien.'
if(-not $SkipLaunch){Start-Process -FilePath (Join-Path $panelApp 'start.cmd') -WorkingDirectory $panelApp}
[PSCustomObject]@{Directory=$panelApp;ZIP=$panelZIP;SHA256=$actual}
