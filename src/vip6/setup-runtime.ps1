param([string]$AppDirectory = $PSScriptRoot,[switch]$SkipLaunch)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Test-Mo5RuntimeFiles {
    param([string]$Directory)
    try {
        $index = Get-Content -Raw -LiteralPath (Join-Path $Directory 'mo5-node-index.json') | ConvertFrom-Json
        if ($index.zipSHA256 -ne '3c624e9fbe07e3217552ec52a0f84e2bdc2e6ffa7348f3fdfb9fbf8f42e23fcf' -or $index.files.Count -ne 2313) { return $false }
        foreach ($file in $index.files) {
            if ($file.path -match '(^|[\\/])\.\.([\\/]|$)' -or [IO.Path]::IsPathRooted($file.path)) { return $false }
            $item = Get-Item -LiteralPath (Join-Path $Directory $file.path) -Force -ErrorAction Stop
            if ($item.PSIsContainer -or $item.Length -ne $file.bytes) { return $false }
        }
        return $true
    } catch { return $false }
}

function Test-Mo5Npm {
    param([string]$Directory,[string]$HealthScript)
    try {
        $node = Join-Path $Directory 'node.exe'
        $version = & $node --version 2>$null
        if ($LASTEXITCODE -ne 0 -or $version -ne 'v22.21.1') { return $false }
        $health = & $node $HealthScript $Directory 2>$null
        return $LASTEXITCODE -eq 0 -and ($health | ConvertFrom-Json).ok -eq $true
    } catch { return $false }
}

function Install-Mo5SharedNode {
    param([string]$ParentDirectory,[string]$HealthScript)
    $name = 'node-v22.21.1-win-x64'
    $runtime = Join-Path $ParentDirectory $name
    if ((Test-Mo5RuntimeFiles -Directory $runtime) -and (Test-Mo5Npm -Directory $runtime -HealthScript $HealthScript)) {
        Write-Host 'Node 22 + npm da kiem tra: dung lai bo day du.'
        return $runtime
    }
    New-Item -ItemType Directory -Path $ParentDirectory -Force | Out-Null
    $stage = Join-Path $ParentDirectory ('.s-' + [Guid]::NewGuid().ToString('N').Substring(0,8))
    New-Item -ItemType Directory -Path $stage | Out-Null
    $previous = $null
    try {
        $zip = Join-Path $stage 'node.zip'
        Write-Host 'Tai lai Node 22 + npm day du tu nodejs.org...'
        Invoke-WebRequest -UseBasicParsing -Uri ('https://nodejs.org/dist/v22.21.1/' + $name + '.zip') -OutFile $zip -TimeoutSec 180
        $expected = '3c624e9fbe07e3217552ec52a0f84e2bdc2e6ffa7348f3fdfb9fbf8f42e23fcf'
        if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected) { throw 'NODE_ZIP_SHA256_MISMATCH' }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($zip,$stage)
        $newNode = Join-Path $stage $name
        $archive = [IO.Compression.ZipFile]::OpenRead($zip)
        try {
            $files = @($archive.Entries | Where-Object { -not $_.FullName.EndsWith('/') } | ForEach-Object {
                if (-not $_.FullName.StartsWith($name + '/')) { throw 'UNEXPECTED_NODE_ARCHIVE_PATH' }
                [PSCustomObject]@{path=$_.FullName.Substring($name.Length+1);bytes=$_.Length}
            })
        } finally { $archive.Dispose() }
        [PSCustomObject]@{zipSHA256=$expected;files=$files} | ConvertTo-Json -Depth 5 |
            Set-Content -LiteralPath (Join-Path $newNode 'mo5-node-index.json') -Encoding UTF8
        if (-not (Test-Mo5RuntimeFiles -Directory $newNode)) { throw 'NODE_EXTRACTION_INCOMPLETE' }
        if (-not (Test-Mo5Npm -Directory $newNode -HealthScript $HealthScript)) { throw 'CLEAN_NODE_NPM_CHECK_FAILED' }
        if (Test-Path -LiteralPath $runtime) {
            $previous = $runtime + '.old-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
            Move-Item -LiteralPath $runtime -Destination $previous
        }
        Move-Item -LiteralPath $newNode -Destination $runtime
        Write-Host 'Da kiem tra 2313 tep va npm chay thanh cong.'
        return $runtime
    } catch {
        if ($previous -and -not (Test-Path -LiteralPath $runtime)) { Move-Item -LiteralPath $previous -Destination $runtime }
        throw
    } finally { if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue } }
}

if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or -not [Environment]::Is64BitOperatingSystem) { throw 'WINDOWS_X64_REQUIRED' }
$directory = (Resolve-Path -LiteralPath $AppDirectory).Path
$health = Join-Path $directory 'npm-health.cjs'
$local = [Environment]::GetFolderPath('LocalApplicationData')
$runtime = Install-Mo5SharedNode -ParentDirectory (Join-Path $local 'MO5Runtime') -HealthScript $health
$node = Join-Path $runtime 'node.exe'
$npm = Join-Path $runtime 'node_modules/npm/bin/npm-cli.js'
Push-Location -LiteralPath $directory
try {
    & $node $npm ci --ignore-scripts --no-audit --no-fund --cache (Join-Path $local 'MO5Runtime/npm-cache')
    if ($LASTEXITCODE -ne 0) { throw 'VIP6_NPM_CI_FAILED' }
    & $node --input-type=module -e "await import('playwright-core'); console.log('VIP6: Node + Playwright OK');"
    if ($LASTEXITCODE -ne 0) { throw 'VIP6_PLAYWRIGHT_CHECK_FAILED' }
} finally { Pop-Location }
if (-not $SkipLaunch) { Start-Process -FilePath (Join-Path $directory 'start.cmd') -WorkingDirectory $directory }
