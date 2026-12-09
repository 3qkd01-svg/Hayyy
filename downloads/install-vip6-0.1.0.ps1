& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

    $desktop = [Environment]::GetFolderPath('Desktop')
    $old = Get-ChildItem -LiteralPath $desktop -Directory -Filter 'vip6-*' -ErrorAction SilentlyContinue |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'vip6\start.cmd') } |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1

    $folder = Join-Path $desktop ('vip6-0.1.0-' + [Guid]::NewGuid().ToString('N').Substring(0,8))
    $zip = $folder + '.zip'
    $url = 'https://raw.githubusercontent.com/3qkd01-svg/Hayyy/dcf9098731887f3c48f728ff6c867e0dd4171ae1/downloads/vip6-0.1.0.zip'
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip -TimeoutSec 180
    $expected = '0d7697f4e563fd156bccdede79c327977dff627c1ac125be3368d26edbb54a21'
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected) {
        throw 'ZIP khong khop. Chua giai nen hay chay.'
    }
    Expand-Archive -LiteralPath $zip -DestinationPath $folder
    $app = Join-Path $folder 'vip6'
    Write-Host 'Dung cac phien VIP6 cu va don khoa truoc khi chay ban moi.'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $app 'stop-all.ps1') -NoPause
    if ($LASTEXITCODE -ne 0) { throw 'Chua dung duoc VIP6 cu. Chay STOP-TAT-CA.cmd bang Run as administrator.' }
    $copiedAccount = $false
    if ($old) {
        $oldApp = Join-Path $old.FullName 'vip6'
        foreach ($name in @('dang-nhap.txt', 'link-login', 'cookie-tai-khoan')) {
            $source = Join-Path $oldApp $name
            if (Test-Path -LiteralPath $source) {
                Copy-Item -LiteralPath $source -Destination $app -Recurse -Force
                if ($name -eq 'dang-nhap.txt') { $copiedAccount = $true }
            }
        }
    }
    if (-not $copiedAccount) {
        $account = Join-Path $app 'dang-nhap.txt'
        Write-Host 'Dong 1: tai khoan. Dong 2: mat khau. Luu va dong Notepad de chay.'
        Start-Process -FilePath notepad.exe -ArgumentList ('"' + $account + '"') -Wait
    }
    Write-Host ('Da san sang: ' + $app)
    Start-Process -FilePath (Join-Path $app 'start.cmd') -WorkingDirectory $app
}
