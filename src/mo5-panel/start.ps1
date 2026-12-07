$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$panelFolder=$PSScriptRoot
$panelRuntime=if($env:LOCALAPPDATA){Join-Path $env:LOCALAPPDATA 'MO5PanelRuntime'}else{Join-Path $panelFolder 'private/runtime'}
$nodeFile=$null
$nodeCandidates=@((Join-Path $panelRuntime 'node-v22.21.1-win-x64/node.exe'))
if($env:LOCALAPPDATA){$nodeCandidates+=Join-Path $env:LOCALAPPDATA 'MO5Runtime/node-v22.21.1-win-x64/node.exe'}
$nodeCandidates+=Join-Path $panelFolder 'private/runtime/node-v22.21.1-win-x64/node.exe'
try{$nodeCandidates+=(Get-Command node.exe -ErrorAction Stop).Source}catch{}
foreach($candidate in $nodeCandidates){
    if(-not (Test-Path -LiteralPath $candidate -PathType Leaf)){continue}
    try{
        $major=& $candidate -p 'parseInt(process.versions.node)'
        if($LASTEXITCODE -ne 0 -or [int]$major -lt 22){continue}
        $candidateNpm=Join-Path (Split-Path -Parent $candidate) 'node_modules/npm/bin/npm-cli.js'
        if(-not (Test-Path -LiteralPath $candidateNpm)){continue}
        $npmVersion=& $candidate $candidateNpm --version 2>$null
        if($LASTEXITCODE -eq 0 -and $npmVersion){$nodeFile=$candidate;break}
    }catch{}
}
if(-not $nodeFile){
    $runtime=$panelRuntime
    New-Item -ItemType Directory -Path $runtime -Force | Out-Null
    $archive=Join-Path $runtime ('node-'+[Guid]::NewGuid().ToString('N')+'.zip')
    Invoke-WebRequest -UseBasicParsing -Uri 'https://nodejs.org/dist/v22.21.1/node-v22.21.1-win-x64.zip' -OutFile $archive -TimeoutSec 180
    if((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne '3c624e9fbe07e3217552ec52a0f84e2bdc2e6ffa7348f3fdfb9fbf8f42e23fcf'){throw 'Node ZIP khong khop SHA256; chua chay.'}
    Expand-Archive -LiteralPath $archive -DestinationPath $runtime -Force
    $nodeFile=Join-Path $runtime 'node-v22.21.1-win-x64/node.exe'
}
$npmCLI=Join-Path (Split-Path -Parent $nodeFile) 'node_modules/npm/bin/npm-cli.js'
if(-not (Test-Path -LiteralPath (Join-Path $panelFolder 'node_modules/playwright-core/package.json'))){
    if(-not (Test-Path -LiteralPath $npmCLI)){throw 'Thieu npm trong ban Node hien tai. Can cai lai Node nguyen ven.'}
    Push-Location $panelFolder
    try{& $nodeFile $npmCLI ci --no-audit --no-fund;if($LASTEXITCODE -ne 0){throw 'Khong cai duoc playwright-core.'}}finally{Pop-Location}
}
& $nodeFile (Join-Path $panelFolder 'server.mjs')
if($LASTEXITCODE -ne 0){throw 'Bang dieu khien chua mo duoc. Kiem tra Chrome va thong bao phia tren.'}
