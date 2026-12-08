param([switch]$NoPause)
$ErrorActionPreference = 'Stop'

function Get-DmsolEntry([string]$CommandLine) {
    if (-not $CommandLine) { return $null }
    $pattern = '(?i)(?:"([^"\r\n]+[\\/](?:cli|browser-only)\.mjs)"|(\S+[\\/](?:cli|browser-only)\.mjs))'
    foreach ($match in [regex]::Matches($CommandLine, $pattern)) {
        $entry = $match.Groups[1].Value
        if (-not $entry) { $entry = $match.Groups[2].Value }
        $directory = Split-Path -Parent $entry
        $manifest = Join-Path $directory 'package.json'
        try {
            if ((Test-Path -LiteralPath $manifest) -and (Get-Item -LiteralPath $manifest).Length -lt 65536) {
                if ((Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).name -eq 'dmsol') { return $directory }
            }
        } catch { }
    }
    return $null
}

try {
    $processes = @(Get-CimInstance Win32_Process)
    $roots = @{}
    $appFolders = @{}
    $appFolders[$PSScriptRoot] = $true
    foreach ($process in $processes) {
        if ($process.Name -ine 'node.exe') { continue }
        $entry = Get-DmsolEntry $process.CommandLine
        if ($entry) { $roots[[int]$process.ProcessId] = $true; $appFolders[$entry] = $true }
    }
    # The marker identifies Chrome started by this release, including an
    # orphaned browser whose Node parent was already terminated.
    foreach ($process in $processes) {
        if ($process.Name -ieq 'chrome.exe' -and $process.CommandLine -match '(?:^|\s)--dmsol-owner-pid=\d+(?:\s|$)') {
            $roots[[int]$process.ProcessId] = $true
        }
    }
    $desktop = [Environment]::GetFolderPath('Desktop')
    if ($desktop -and (Test-Path -LiteralPath $desktop)) {
        foreach ($folder in @(Get-ChildItem -LiteralPath $desktop -Directory -Filter 'dmsol-*' -ErrorAction SilentlyContinue)) {
            $app = Join-Path $folder.FullName 'dmsol'
            if (Test-Path -LiteralPath (Join-Path $app 'package.json')) { $appFolders[$app] = $true }
        }
    }
    foreach ($processId in @($roots.Keys)) {
        if (Get-Process -Id $processId -ErrorAction SilentlyContinue) {
            Write-Host ('Dung DMSOL/Chrome cua cong cu: PID ' + $processId)
            & taskkill.exe /PID $processId /T /F 2>$null | Out-Null
            if ($LASTEXITCODE -ne 0 -and (Get-Process -Id $processId -ErrorAction SilentlyContinue)) {
                throw ('Khong dung duoc PID ' + $processId + '. Hay chay STOP-TAT-CA.cmd bang Run as administrator.')
            }
        }
    }
    $remaining = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -ieq 'node.exe' -and (Get-DmsolEntry $_.CommandLine) })
    if ($remaining.Count -gt 0) { throw 'Van con DMSOL dang chay. Chay STOP-TAT-CA.cmd bang Run as administrator.' }
    foreach ($app in @($appFolders.Keys)) {
        $private = Join-Path $app 'private'
        foreach ($name in @('dmsol.lock', 'dmsol-scheduler.lock')) {
            $lockFile = Join-Path $private $name
            if (-not (Test-Path -LiteralPath $lockFile -PathType Leaf)) { continue }
            $ownerPid = $null
            try { $ownerPid = (Get-Content -LiteralPath $lockFile -Raw | ConvertFrom-Json).pid } catch { }
            if ($ownerPid -and (Get-Process -Id $ownerPid -ErrorAction SilentlyContinue)) {
                Write-Host ('Giu khoa vi PID ' + $ownerPid + ' van ton tai: ' + $lockFile)
                continue
            }
            Remove-Item -LiteralPath $lockFile -Force
            Write-Host ('Da don khoa cu: ' + $lockFile)
        }
    }
    Write-Host 'DA DUNG cac phien DMSOL va Chrome cua cong cu nhan dien duoc. Link/cookie/tai khoan duoc giu lai.'
    if (-not $NoPause) { [void](Read-Host 'Nhan Enter de dong') }
} catch {
    Write-Host ('LOI: ' + $_.Exception.Message) -ForegroundColor Red
    if (-not $NoPause) { [void](Read-Host 'Nhan Enter de dong') }
    exit 1
}
