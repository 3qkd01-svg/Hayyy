param(
    [string]$DestinationParent = [Environment]::GetFolderPath('Desktop'),
    [switch]$SkipLaunch,
    [switch]$SkipRestore
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$m5cUrl = 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/363b321219e901105f4927d37d0fe1310df44174/downloads/mo5trong1-ketnoi-captcha-1.2.3.zip'
$m5cSha = '07a1c6c1003f7c1e2abfbb7a2436bbae1486399f04ecd2e6cdb54384a7d530cb'
if ([string]::IsNullOrWhiteSpace($DestinationParent)) {
    $DestinationParent = [Environment]::GetFolderPath('UserProfile')
}
$m5cName = 'mo5-ketnoi-captcha-1.2.3-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$m5cRoot = Join-Path $DestinationParent $m5cName
New-Item -ItemType Directory -Path $m5cRoot -Force | Out-Null
$m5cZip = Join-Path $m5cRoot 'mo5trong1-ketnoi-captcha-1.2.3.zip'
Invoke-WebRequest -UseBasicParsing -Uri $m5cUrl -OutFile $m5cZip -TimeoutSec 120
$m5cActual = (Get-FileHash -LiteralPath $m5cZip -Algorithm SHA256).Hash.ToLowerInvariant()
if ($m5cActual -ne $m5cSha) { throw 'ZIP SHA256 khong khop; chua chay chuong trinh.' }
Expand-Archive -LiteralPath $m5cZip -DestinationPath $m5cRoot
$m5cApp = Join-Path $m5cRoot 'mo5trong1-ketnoi-captcha'
$m5cStart = Join-Path $m5cApp 'start.cmd'
if (-not (Test-Path -LiteralPath $m5cStart -PathType Leaf)) { throw 'Thieu start.cmd; chua chay chuong trinh.' }
if (-not $SkipRestore) {
    $m5cCandidates = @((Get-Location).Path)
    $m5cCandidates += @(Get-ChildItem -LiteralPath $DestinationParent -Directory -Filter 'mo5-ketnoi-captcha-*' |
        Sort-Object LastWriteTime -Descending | ForEach-Object {Join-Path $_.FullName 'mo5trong1-ketnoi-captcha'})
    $m5cRestoredLogin = $false
    $m5cRestoredNode = $false
    foreach ($m5cPrevious in $m5cCandidates) {
        if ($m5cPrevious -eq $m5cApp) { continue }
        $m5cPackage = Join-Path $m5cPrevious 'package.json'
        if (-not (Test-Path -LiteralPath $m5cPackage -PathType Leaf)) { continue }
        try { $m5cMetadata = Get-Content -Raw -LiteralPath $m5cPackage | ConvertFrom-Json } catch { continue }
        if ($m5cMetadata.name -ne 'mo5trong1-ketnoi-captcha') { continue }
        $m5cLink = Join-Path $m5cPrevious 'link-login'
        $m5cCookies = Join-Path $m5cPrevious 'cookie-tai-khoan'
        if (-not $m5cRestoredLogin -and (Test-Path -LiteralPath $m5cLink -PathType Container) -and (Test-Path -LiteralPath $m5cCookies -PathType Container)) {
            Copy-Item -LiteralPath $m5cLink -Destination $m5cApp -Recurse
            Copy-Item -LiteralPath $m5cCookies -Destination $m5cApp -Recurse
            $m5cRestoredLogin = $true
            Write-Host 'Da chuyen link va phien dang nhap tu cung mot ban cu.'
        }
        $m5cOldNode = Join-Path $m5cPrevious 'private/runtime/node-v22.21.1-win-x64'
        if (-not $m5cRestoredNode -and (Test-Path -LiteralPath (Join-Path $m5cOldNode 'node.exe')) -and
            (Test-Path -LiteralPath (Join-Path $m5cOldNode 'node_modules/npm/bin/npm-cli.js'))) {
            $m5cRuntimeParent = Join-Path $m5cApp 'private/runtime'
            New-Item -ItemType Directory -Path $m5cRuntimeParent -Force | Out-Null
            Copy-Item -LiteralPath $m5cOldNode -Destination $m5cRuntimeParent -Recurse
            $m5cRestoredNode = $true
            Write-Host 'Da giu Node 22 rieng tu ban da sua Runtime.'
        }
        if ($m5cRestoredLogin -and $m5cRestoredNode) { break }
    }
}
Write-Host ('Da tai va giai nen: ' + $m5cApp)
Write-Host 'Phut55 reload; phong cho lottery/48; HH:59:50 vao chat; tu xu ly trang xac minh.'
Write-Host 'F5 doi anh; cho trang va du 6 anh tai xong; khong tro link cu khi trang con tai.'
Write-Host 'CAPTCHA: cho 5 giay giua cac luot; thanh cong -> chat /mobile/ -> trang chu -> dang nhap -> lottery/48.'
Write-Host 'Lan dau can tai mo hinh; cac tep hop le trong cache se duoc dung lai.'
if (-not $SkipLaunch) { Start-Process -FilePath $m5cStart -WorkingDirectory $m5cApp }
[PSCustomObject]@{Directory=$m5cApp;Zip=$m5cZip;SHA256=$m5cActual}
