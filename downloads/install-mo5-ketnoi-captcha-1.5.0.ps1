param(
    [string]$DestinationParent = [Environment]::GetFolderPath('Desktop'),
    [switch]$SkipLaunch,
    [switch]$SkipRestore,
    [switch]$SkipRuntimeSetup
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$m5cUrl = 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/31f1aef8c5b3decfef14188657fef73277f3a7ef/downloads/mo5trong1-ketnoi-captcha-1.5.0.zip'
$m5cSha = '1def51446002a557ac5c50756f918c7a65455cd381c483c9352df74043f29c04'
if ([string]::IsNullOrWhiteSpace($DestinationParent)) {
    $DestinationParent = [Environment]::GetFolderPath('UserProfile')
}
$m5cName = 'mo5-ketnoi-captcha-1.5.0-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$m5cRoot = Join-Path $DestinationParent $m5cName
New-Item -ItemType Directory -Path $m5cRoot -Force | Out-Null
$m5cZip = Join-Path $m5cRoot 'mo5trong1-ketnoi-captcha-1.5.0.zip'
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
        if ($m5cRestoredLogin) { break }
    }
}
if (-not $SkipRuntimeSetup) {
    & (Join-Path $m5cApp 'setup-runtime.ps1') -AppDirectory $m5cApp -SkipLaunch | ForEach-Object { Write-Host $_ }
}
Write-Host ('Da tai va giai nen: ' + $m5cApp)
Write-Host '1.5.0: nhan tin som, chuan bi API truoc dot dung giao dien; Node van kiem tra ID/luu trang thai truoc khi gui.'
Write-Host 'Them moc HTTP rieng; ma 1049 duoc ghi dung la gioi han tan suat.'
Write-Host 'Loc dong nguoi nhan/minigame truoc khi ve; toi da 80 dong hien thi.'
Write-Host 'Mo hinh chi nap khi gap CAPTCHA, giai phong sau 15 giay khi trang da san sang.'
Write-Host 'Tu tat QuickEdit cua cua so CMD. Neu dang thay Select tren tieu de, nhan Esc.'
Write-Host 'Khi cho: moi 5 phut vao chat 5 giay roi ve loto48. Dung chu ky tu phut55.'
Write-Host 'Phut55 reload; phong cho lottery/48; HH:59:50 vao chat; tu xu ly trang xac minh.'
Write-Host 'F5 doi anh; cho trang va du 6 anh tai xong; khong tro link cu khi trang con tai.'
Write-Host 'CAPTCHA: cho 5 giay giua cac luot; thanh cong -> chat /mobile/ -> trang chu -> dang nhap -> lottery/48.'
Write-Host 'Loi DLL Native -> tu dung Chrome WebAssembly; loi bo nhan dang -> tu khoi phuc sau 5 giay.'
Write-Host 'Anh chua chac/loi thao tac -> F5 va doi tai xong; tiep tuc den khi ung dung that san sang.'
Write-Host 'Chrome du phong chay an, can them CPU/RAM. Cache mo hinh hop le se duoc dung lai.'
if (-not $SkipLaunch) { Start-Process -FilePath $m5cStart -WorkingDirectory $m5cApp }
[PSCustomObject]@{Directory=$m5cApp;Zip=$m5cZip;SHA256=$m5cActual}
