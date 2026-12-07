[CmdletBinding()]
param(
    [ValidateSet('menu', 'now', 'schedule')]
    [string]$Mode = 'menu'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Get-HealthyNode {
    param([string]$NodePath)

    if (-not $NodePath -or -not (Test-Path -LiteralPath $NodePath -PathType Leaf)) {
        return $null
    }

    try {
        $nodeVersion = & $NodePath -p 'process.versions.node' 2>$null
        if ($LASTEXITCODE -ne 0 -or [version]([string]$nodeVersion) -lt [version]'22.0.0') {
            return $null
        }

        $npmPath = Join-Path (Split-Path -Parent $NodePath) 'node_modules/npm/bin/npm-cli.js'
        if (-not (Test-Path -LiteralPath $npmPath -PathType Leaf)) {
            return $null
        }
        $npmVersion = & $NodePath $npmPath --version 2>$null
        if ($LASTEXITCODE -ne 0 -or -not $npmVersion) {
            return $null
        }

        return [PSCustomObject]@{ Node = $NodePath; Npm = $npmPath }
    }
    catch {
        return $null
    }
}

try {
    $appFolder = $PSScriptRoot
    $localAppData = $env:LOCALAPPDATA
    if (-not $localAppData) {
        $localAppData = [Environment]::GetFolderPath('LocalApplicationData')
    }
    if (-not $localAppData) {
        throw 'Khong tim thay LOCALAPPDATA de luu Node rieng cua DM HOME UI5.'
    }

    $runtimeFolder = Join-Path $localAppData 'DmHomeUi5Runtime'
    $bundledNode = Join-Path $runtimeFolder 'node-v22.21.1-win-x64/node.exe'
    $nodeCandidates = @($bundledNode)
    $installedNodes = @(Get-Command node.exe -All -ErrorAction SilentlyContinue)
    foreach ($installedNode in $installedNodes) {
        if ($installedNode.Source) {
            $nodeCandidates += $installedNode.Source
        }
    }

    $nodeRuntime = $null
    foreach ($candidate in ($nodeCandidates | Select-Object -Unique)) {
        $nodeRuntime = Get-HealthyNode -NodePath $candidate
        if ($nodeRuntime) { break }
    }

    if (-not $nodeRuntime) {
        Write-Host 'Dang tai Node 22.21.1 chinh thuc cho DM HOME UI5...'
        New-Item -ItemType Directory -Path $runtimeFolder -Force | Out-Null
        $archivePath = Join-Path $runtimeFolder ('node-' + [Guid]::NewGuid().ToString('N') + '.zip')
        try {
            Invoke-WebRequest -UseBasicParsing -Uri 'https://nodejs.org/dist/v22.21.1/node-v22.21.1-win-x64.zip' -OutFile $archivePath -TimeoutSec 180
            $archiveHash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($archiveHash -ne '3c624e9fbe07e3217552ec52a0f84e2bdc2e6ffa7348f3fdfb9fbf8f42e23fcf') {
                throw 'Node ZIP khong khop SHA256. Tep nay se khong duoc chay.'
            }
            Expand-Archive -LiteralPath $archivePath -DestinationPath $runtimeFolder -Force
        }
        finally {
            if (Test-Path -LiteralPath $archivePath -PathType Leaf) {
                Remove-Item -LiteralPath $archivePath -Force
            }
        }
        $nodeRuntime = Get-HealthyNode -NodePath $bundledNode
        if (-not $nodeRuntime) {
            throw 'Node vua tai khong chay duoc hoac thieu npm. Hay kiem tra Windows va phan mem bao ve.'
        }
    }

    $env:Path = (Split-Path -Parent $nodeRuntime.Node) + [IO.Path]::PathSeparator + $env:Path
    Push-Location -LiteralPath $appFolder
    try {
        if (-not (Test-Path -LiteralPath (Join-Path $appFolder 'node_modules/playwright-core/package.json') -PathType Leaf)) {
            Write-Host 'Dang cai thu vien cua DM HOME UI5...'
            & $nodeRuntime.Node $nodeRuntime.Npm ci --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) {
                throw 'Khong cai duoc playwright-core. Kiem tra ket noi mang roi mo lai.'
            }
        }

        & $nodeRuntime.Node (Join-Path $appFolder 'cli.mjs') --mode $Mode
        $appExitCode = $LASTEXITCODE
    }
    finally {
        Pop-Location
    }
    exit $appExitCode
}
catch {
    [Console]::Error.WriteLine('DM HOME UI5: ' + $_.Exception.Message)
    exit 1
}
