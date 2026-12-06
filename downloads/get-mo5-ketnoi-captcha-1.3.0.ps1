& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $mo5Setup = Join-Path $env:TEMP ('mo5-130-' + [Guid]::NewGuid().ToString('N') + '.ps1')
    Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/abbb0b2c5492fe67246360ca1786843b9e23fd6a/downloads/install-mo5-ketnoi-captcha-1.3.0.ps1' -OutFile $mo5Setup -TimeoutSec 120
    if ((Get-FileHash -LiteralPath $mo5Setup -Algorithm SHA256).Hash.ToLowerInvariant() -ne '8929ed099a6d8d2f05e5689d26a20f971f2d5cba0ef36c48540a33e6b80851b4') { throw 'Tep cai dat tai ve khong khop. Hay thu lai.' }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $mo5Setup
    if ($LASTEXITCODE -ne 0) { throw 'Cai dat chua hoan tat. Xem thong bao loi phia tren.' }
}
