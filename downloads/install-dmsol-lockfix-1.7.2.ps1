& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

    $desktop = [Environment]::GetFolderPath('Desktop')
    $old = Get-ChildItem -LiteralPath $desktop -Directory -Filter 'dmsol-*' -ErrorAction SilentlyContinue |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'dmsol\start.cmd') } |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1

    $folder = Join-Path $desktop ('dmsol-1.7.2-' + [Guid]::NewGuid().ToString('N').Substring(0,8))
    $zip = $folder + '.zip'
    $url = 'https://raw.githubusercontent.com/3qkd01-svg/Hayyy/6f052ee484350c4a82ceed90b0fe8a29e17764c2/downloads/dmsol-1.7.2.zip'
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip -TimeoutSec 180
    $expected = 'e21e8f155d477d8f4b672235e80a63f6cf4add79d825c704fffe9de477c80757'
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected) {
        throw 'ZIP khong khop. Chua giai nen hay chay.'
    }
    Expand-Archive -LiteralPath $zip -DestinationPath $folder
    $app = Join-Path $folder 'dmsol'
    Write-Host 'Dung cac phien DMSOL cu va don khoa truoc khi chay ban moi.'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $app 'stop-all.ps1') -NoPause
    if ($LASTEXITCODE -ne 0) { throw 'Chua dung duoc DMSOL cu. Chay STOP-TAT-CA.cmd bang Run as administrator.' }
    $copiedAccount = $false
    if ($old) {
        $oldApp = Join-Path $old.FullName 'dmsol'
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
    Start-Process -FilePath (Join-Path $app 'mo-chrome.cmd') -WorkingDirectory $app
}
