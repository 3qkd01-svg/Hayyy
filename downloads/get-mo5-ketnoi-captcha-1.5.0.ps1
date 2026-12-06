& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $mo5Setup = Join-Path $env:TEMP ('mo5-150-' + [Guid]::NewGuid().ToString('N') + '.ps1')
    Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/c70053b4a3a6568e0341af22de6beaab33016aa6/downloads/install-mo5-ketnoi-captcha-1.5.0.ps1' -OutFile $mo5Setup -TimeoutSec 120
    if ((Get-FileHash -LiteralPath $mo5Setup -Algorithm SHA256).Hash.ToLowerInvariant() -ne '8dbb824cd7bd4a48f910874470ec006714ee30e586f6e6b3b4661771f61468bf') { throw 'Tep cai dat tai ve khong khop. Hay thu lai.' }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $mo5Setup
    if ($LASTEXITCODE -ne 0) { throw 'Cai dat chua hoan tat. Xem thong bao loi phia tren.' }
}
