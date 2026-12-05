param(
    [ValidateRange(1,70)][int]$Count = 10,
    [string]$DestinationParent = [Environment]::GetFolderPath('Desktop'),
    [string]$RegistryDirectory = '',
    [switch]$SkipOpen
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$nodeCommand = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $nodeCommand) { throw 'Can Node.js 22+ tren may tao ho so; cai Node roi mo lai PowerShell.' }
$nodeExe = $nodeCommand.Source
$nodeVersion = [string](& $nodeExe --version)
if ($LASTEXITCODE -ne 0 -or $nodeVersion.Trim() -notmatch '^v(\d+)\.\d+\.\d+$' -or [int]$Matches[1] -lt 22) { throw 'Can Node.js 22+.' }
if ([string]::IsNullOrWhiteSpace($DestinationParent)) { $DestinationParent = [Environment]::GetFolderPath('UserProfile') }
if ([string]::IsNullOrWhiteSpace($RegistryDirectory)) {
    $mo5Local = [Environment]::GetFolderPath('LocalApplicationData')
    if ([string]::IsNullOrWhiteSpace($mo5Local)) { throw 'Khong tim thay LocalApplicationData de luu lich su cap ho so.' }
    $RegistryDirectory = Join-Path $mo5Local 'MO5-IOS/issued-profiles'
}
$mo5Url = 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/48f7d37d6d5c8c50e0b3955b8fde47eeab97dfd8/downloads/mo5trong1-ios-1.2.0.zip'
$mo5Sha = '02b6a53750b6f8df08e1295813b8846231b4b238212cf9fd71d306600f74297f'
$mo5Root = Join-Path $DestinationParent ('MO5-IOS-1.2.0-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Path $mo5Root -Force | Out-Null
$mo5Zip = Join-Path $mo5Root 'mo5trong1-ios.zip'
Invoke-WebRequest -UseBasicParsing -Uri $mo5Url -OutFile $mo5Zip -TimeoutSec 60
$mo5Actual = (Get-FileHash -LiteralPath $mo5Zip -Algorithm SHA256).Hash.ToLowerInvariant()
if ($mo5Actual -ne $mo5Sha) { throw 'ZIP SHA256 khong khop; chua tao ho so hay chay chuong trinh.' }
Expand-Archive -LiteralPath $mo5Zip -DestinationPath $mo5Root
$mo5Template = Join-Path $mo5Root 'mo5trong1-ios'
$mo5Generator = Join-Path $mo5Template 'profile-generator.mjs'
if (-not (Test-Path -LiteralPath $mo5Generator -PathType Leaf)) { throw 'ZIP thieu bo tao ho so.' }
$mo5Batch = Join-Path $mo5Root 'CHIA-CHO-VPS'
& $nodeExe $mo5Generator --count $Count --destination $mo5Batch --registry $RegistryDirectory | ForEach-Object { Write-Host $_ }
if ($LASTEXITCODE -ne 0) { throw 'Bo tao ho so dung; chua hoan tat. Giu nguyen kho ho so da cap.' }
$mo5Report = Get-Content -LiteralPath (Join-Path $mo5Batch 'BATCH-REPORT.json') -Raw | ConvertFrom-Json
if ($mo5Report.count -ne $Count -or $mo5Report.uniqueFingerprints -ne $Count) { throw 'So ho so/so bo thong so khong khop.' }
Write-Host ('XONG: ' + $Count + ' thu muc VPS voi ' + $Count + ' bo thong so khac nhau.') -ForegroundColor Green
Write-Host ('Thu muc: ' + $mo5Batch)
Write-Host ('Kho cap ho so: ' + $RegistryDirectory)
Write-Host 'Cac dot cap sau dung cung may/tai khoan/kho nay; khong xoa kho.'
Write-Host 'Chep MOI thu muc VPS-01, VPS-02... sang MOT VPS rieng, roi chay start.cmd.'
Write-Host 'Day la gia lap iPhone tren Chromium Windows; khong phai Safari iOS that.'
if (-not $SkipOpen) { Start-Process -FilePath 'explorer.exe' -ArgumentList ('"' + $mo5Batch + '"') }
[pscustomobject]@{Directory=$mo5Batch;Count=$Count;Registry=$RegistryDirectory;SHA256=$mo5Actual}
