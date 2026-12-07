param(
    [string]$DestinationParent = [Environment]::GetFolderPath('Desktop'),
    [switch]$SkipLaunch
)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
if([string]::IsNullOrWhiteSpace($DestinationParent)){$DestinationParent=[Environment]::GetFolderPath('UserProfile')}
$folderName='mo5chap2-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[Guid]::NewGuid().ToString('N').Substring(0,6)
$installRoot=Join-Path $DestinationParent $folderName
New-Item -ItemType Directory -Path $installRoot -Force | Out-Null
$archive=Join-Path $installRoot 'mo5chap2-0.1.0.zip'
Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/cb598083165a28d58187b6c549b90fc4de300ffe/downloads/mo5chap2-0.1.0.zip' -OutFile $archive -TimeoutSec 120
$actual=(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
if($actual -ne '287d20c5337d71b2df231ef314aae0bd06bcc9c5b65a23b0d5c0fb93751c726c'){throw 'ZIP tai ve khong khop SHA256; chua giai nen hay chay chuong trinh.'}
Expand-Archive -LiteralPath $archive -DestinationPath $installRoot
$app=Join-Path $installRoot 'mo5chap2'
foreach($required in @('start.cmd','start.ps1','MO-NGAY.cmd','CHO-PHUT-55.cmd','cli.mjs','package-lock.json','link.txt','nguon-ban-cu.txt','HUONG-DAN.txt')){
    if(-not (Test-Path -LiteralPath (Join-Path $app $required) -PathType Leaf)){throw 'ZIP thieu tep can thiet; chua chay chuong trinh.'}
}
Write-Host ('Da tai va giai nen: '+$app)
Write-Host 'mo5chap2 0.1.0: ban mo Chrome rieng, khung 500 x 1200.'
Write-Host 'MO-NGAY.cmd = mo trang ngay. CHO-PHUT-55.cmd = cho cac moc phut 55 theo gio Ha Noi.'
Write-Host 'Lan dau dan duong dan thu muc ban cu de DOC link/phien; Enter de dang nhap moi.'
Write-Host 'Co the sua link.txt va nguon-ban-cu.txt. Ban cu duoc giu nguyen.'
Write-Host 'Can Google Chrome da cai. Lan dau tu tai Node/thu vien neu thieu.'
if(-not $SkipLaunch){Start-Process -FilePath (Join-Path $app 'start.cmd') -WorkingDirectory $app}
[PSCustomObject]@{Directory=$app;ZIP=$archive;SHA256=$actual}
