& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $mo5Setup = Join-Path $env:TEMP ('mo5-131-' + [Guid]::NewGuid().ToString('N') + '.ps1')
    Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/513d9d78b565f8a6daa7830e03a662ac5f562c8f/downloads/install-mo5-ketnoi-captcha-1.3.1.ps1' -OutFile $mo5Setup -TimeoutSec 120
    if ((Get-FileHash -LiteralPath $mo5Setup -Algorithm SHA256).Hash.ToLowerInvariant() -ne 'f1a610b9f133c7b8dbfdce02514ff700ccefc4cac462152cccc6c720737bfd54') { throw 'Tep cai dat tai ve khong khop. Hay thu lai.' }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $mo5Setup
    if ($LASTEXITCODE -ne 0) { throw 'Cai dat chua hoan tat. Xem thong bao loi phia tren.' }
}
