& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $mo5Setup = Join-Path $env:TEMP ('mo5-140-' + [Guid]::NewGuid().ToString('N') + '.ps1')
    Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/f18fa151d07ce6bbe3278b5bae5b4fc35a301dc9/downloads/install-mo5-ketnoi-captcha-1.4.0.ps1' -OutFile $mo5Setup -TimeoutSec 120
    if ((Get-FileHash -LiteralPath $mo5Setup -Algorithm SHA256).Hash.ToLowerInvariant() -ne '5563f8f3c88b06a23fdfa74fda8cb6583d5e3fa3240c21aa3fe670e25e5dc25f') { throw 'Tep cai dat tai ve khong khop. Hay thu lai.' }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $mo5Setup
    if ($LASTEXITCODE -ne 0) { throw 'Cai dat chua hoan tat. Xem thong bao loi phia tren.' }
}
