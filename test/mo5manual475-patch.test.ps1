param([string]$RepositoryRoot = (Split-Path -Parent $PSScriptRoot))
$ErrorActionPreference = 'Stop'
$patch = Join-Path $RepositoryRoot 'downloads/mo5-network475-manual-1.ps1'
$original = Join-Path $RepositoryRoot 'src/mo5trong1-ketnoi-captcha/cli.mjs'
$expected = Join-Path $RepositoryRoot 'test/fixtures/mo5-network475-manual-cli.mjs'
$expectedModule = Join-Path $RepositoryRoot 'src/mo5trong1-ketnoi-captcha/manual-verification-gate.mjs'
$scratch = Join-Path ([IO.Path]::GetTempPath()) ('mo5-manual475-test-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch | Out-Null
function Assert-True($condition,$message) { if (-not $condition) { throw $message } }
function Hash($path) { (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash }
function Fresh-App($name) {
    $folder = Join-Path $scratch $name
    New-Item -ItemType Directory -Path $folder | Out-Null
    Copy-Item -LiteralPath $original -Destination (Join-Path $folder 'cli.mjs')
    return $folder
}
try {
    foreach ($ending in @('LF','CRLF')) {
        $text = [IO.File]::ReadAllText($patch).Replace("`r`n","`n")
        if ($ending -eq 'CRLF') { $text = $text.Replace("`n","`r`n") }
        $tokens=$null; $errors=$null
        [Management.Automation.Language.Parser]::ParseInput($text,[ref]$tokens,[ref]$errors) | Out-Null
        Assert-True ($errors.Count -eq 0) ('Parser failed: '+$ending)
        $variant = Join-Path $scratch ($ending+'.ps1')
        [IO.File]::WriteAllText($variant,$text,(New-Object Text.UTF8Encoding($true)))
        $folder = Fresh-App $ending
        & $variant -AppDirectory $folder | Out-Null
        Assert-True ((Hash (Join-Path $folder 'cli.mjs')) -eq (Hash $expected)) ('CLI bytes differ: '+$ending)
        Assert-True ((Hash (Join-Path $folder 'manual-verification-gate.mjs')) -eq (Hash $expectedModule)) ('Module bytes differ: '+$ending)
        Assert-True ((Hash (Join-Path $folder 'cli.mjs.before-network475-manual-1')) -eq (Hash $original)) 'Original backup differs'
        & $variant -AppDirectory $folder | Out-Null
        Assert-True ((Hash (Join-Path $folder 'cli.mjs')) -eq (Hash $expected)) 'Idempotent patch changed CLI'
    }
    $locked = Fresh-App 'locked'
    New-Item -ItemType Directory -Path (Join-Path $locked 'private') | Out-Null
    [IO.File]::WriteAllText((Join-Path $locked 'private/mo5trong1.lock'),'test-only')
    $blocked=$false; try { & $patch -AppDirectory $locked | Out-Null } catch { $blocked=$true }
    Assert-True $blocked 'Existing lock must block patch'
    Assert-True ((Hash (Join-Path $locked 'cli.mjs')) -eq (Hash $original)) 'Locked CLI was changed'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $locked 'manual-verification-gate.mjs'))) 'Locked module was written'
    $unknown = Fresh-App 'unknown'
    [IO.File]::AppendAllText((Join-Path $unknown 'cli.mjs'),'// unknown modification')
    $beforeUnknown=Hash (Join-Path $unknown 'cli.mjs')
    $blocked=$false; try { & $patch -AppDirectory $unknown | Out-Null } catch { $blocked=$true }
    Assert-True $blocked 'Unknown CLI must block patch'
    Assert-True ((Hash (Join-Path $unknown 'cli.mjs')) -eq $beforeUnknown) 'Unknown CLI was changed'
    $badBackup = Fresh-App 'bad-backup'
    [IO.File]::WriteAllText((Join-Path $badBackup 'cli.mjs.before-network475-manual-1'),'different backup')
    $blocked=$false; try { & $patch -AppDirectory $badBackup | Out-Null } catch { $blocked=$true }
    Assert-True $blocked 'Mismatched backup must block patch'
    Assert-True ((Hash (Join-Path $badBackup 'cli.mjs')) -eq (Hash $original)) 'CLI changed after bad backup'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $badBackup 'manual-verification-gate.mjs'))) 'Module activated after bad backup'
    Assert-True (@(Get-ChildItem -LiteralPath $badBackup -Filter '*.tmp').Count -eq 0) 'Temporary files leaked'
    Write-Host 'PASS: LF/CRLF parser, exact module/CLI bytes, idempotence, backup, lock/unknown-version rejection, temporary cleanup.'
} finally {
    if (Test-Path -LiteralPath $scratch) { Remove-Item -LiteralPath $scratch -Recurse -Force }
}
