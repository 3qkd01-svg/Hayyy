& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

    $desktop = [Environment]::GetFolderPath('Desktop')
    $old = Get-ChildItem -LiteralPath $desktop -Directory -Filter 'dmsol-*' -ErrorAction SilentlyContinue |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'dmsol\start.cmd') } |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1

    $folder = Join-Path $desktop ('dmsol-1.7.1-' + [Guid]::NewGuid().ToString('N').Substring(0,8))
    $zip = $folder + '.zip'
    $url = 'https://raw.githubusercontent.com/3qkd01-svg/Hayyy/4fe32dc01267e6d03004389d4eaf3350cac3025f/downloads/dmsol-1.7.1.zip'
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip -TimeoutSec 180
    $expected = '7d36a2492fd3f972db7677aa281b7cce8a01da0afc5ff21d424d8fa8ccef67ce'
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected) {
        throw 'ZIP khong khop. Chua giai nen hay chay.'
    }
    Expand-Archive -LiteralPath $zip -DestinationPath $folder
    $app = Join-Path $folder 'dmsol'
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
    Start-Process -FilePath (Join-Path $app 'start.cmd') -WorkingDirectory $app
}
