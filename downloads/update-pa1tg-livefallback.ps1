& {
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$desktop = [Environment]::GetFolderPath("Desktop")
if ([string]::IsNullOrWhiteSpace($desktop)) { $desktop = [Environment]::GetFolderPath("UserProfile") }
$candidates = @(Get-ChildItem -LiteralPath $desktop -Directory -Filter "pa1tg-*" | ForEach-Object {
    $p = Join-Path $_.FullName "pa1tg"
    if (Test-Path -LiteralPath (Join-Path $p "cli.mjs") -PathType Leaf) { $p }
})
if ($candidates.Count -eq 1) { $app = $candidates[0] }
elseif ($candidates.Count -gt 1) {
    for ($i = 0; $i -lt $candidates.Count; $i++) { Write-Host (($i + 1).ToString() + ": " + $candidates[$i]) }
    $pick = 0
    if (-not [int]::TryParse((Read-Host "Chon so thu muc PA1TG dang dung"), [ref]$pick) -or $pick -lt 1 -or $pick -gt $candidates.Count) { throw "Chua chon dung thu muc." }
    $app = $candidates[$pick - 1]
} else { $app = (Read-Host "Dan duong dan thu muc cu chua start-master.cmd/start-agent.cmd").Trim().Trim('"') }
$manifest = Join-Path $app "package.json"
if (-not (Test-Path -LiteralPath $manifest -PathType Leaf)) { throw "Khong tim thay chuong trinh PA1TG cu." }
if ((Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).name -ne "pa1tg") { throw "Thu muc nay khong phai PA1TG." }
$private = Join-Path $app "private"
if ((Test-Path -LiteralPath $private) -and @(Get-ChildItem -LiteralPath $private -Filter "*.lock" -Recurse -File).Count -gt 0) { throw "Hay dong PA1TG cu truoc. Khong xoa lock khi chuong trinh van chay." }
$bundle = Join-Path $desktop ("pa1tg-livefallback-download-" + [Guid]::NewGuid().ToString("N").Substring(0,8))
[IO.Directory]::CreateDirectory($bundle) | Out-Null
$zip = Join-Path $bundle "pa1tg.zip"
Write-Host "Dang tai PA1TG 0.1.2-livefallback..."
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/b19caa34b93e8874123c646a3c871289487212c6/downloads/pa1tg.zip" -OutFile $zip -UseBasicParsing
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -ne "2c81a6c776b47e595bb3c7e5b97cc1f9cd4f3da060d4dc628d93c3f4eb042a7e") { throw "ZIP khong khop. Chua sua chuong trinh cu." }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$stage = Join-Path ([IO.Path]::GetTempPath()) ("pa1tg-unpack-" + [Guid]::NewGuid().ToString("N"))
$changes = @()
try {
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $stage)
    $source = Join-Path $stage "pa1tg"
    $backup = Join-Path $app ("backup-livefallback-" + [Guid]::NewGuid().ToString("N").Substring(0,8))
    [IO.Directory]::CreateDirectory($backup) | Out-Null
    foreach ($file in Get-ChildItem -LiteralPath $source -File -Recurse -Force) {
        $relative = $file.FullName.Substring($source.Length).TrimStart([char[]]"\/")
        $target = Join-Path $app $relative
        $old = Join-Path $backup $relative
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($old)) | Out-Null
        $existed = Test-Path -LiteralPath $target -PathType Leaf
        if ($existed) { Copy-Item -LiteralPath $target -Destination $old -Force }
        $changes += [pscustomobject]@{ Path = $target; Old = $old; Existed = $existed }
        Copy-Item -LiteralPath $file.FullName -Destination $target -Force
    }
} catch {
    foreach ($change in $changes) {
        if ($change.Existed) { Copy-Item -LiteralPath $change.Old -Destination $change.Path -Force }
        elseif (Test-Path -LiteralPath $change.Path -PathType Leaf) { Remove-Item -LiteralPath $change.Path -Force }
    }
    throw
} finally { if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force } }
Write-Host ("DA CAP NHAT: " + $app) -ForegroundColor Green
Write-Host "Da giu nguyen nhom, agent.json, private va dang nhap cu."
Write-Host "Mo lai start-master.cmd tren may dieu phoi; start-agent.cmd tren may con."
Start-Process -FilePath "explorer.exe" -ArgumentList ('"' + $app + '"')
}
