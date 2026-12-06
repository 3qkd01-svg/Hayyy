param([string]$AppDirectory)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'

function Find-Mo5LockApplication {
    param([string]$Directory)
    if ($Directory) { $candidates=@($Directory) }
    elseif (Test-Path -LiteralPath (Join-Path (Get-Location).Path 'start.cmd')) { $candidates=@((Get-Location).Path) }
    else {
        $desktop=[Environment]::GetFolderPath('Desktop')
        $candidates=@(Get-ChildItem -LiteralPath $desktop -Directory -Filter 'mo5-ketnoi-captcha-*' |
            Sort-Object LastWriteTime -Descending | ForEach-Object {Join-Path $_.FullName 'mo5trong1-ketnoi-captcha'})
    }
    foreach ($candidate in $candidates) {
        $package=Join-Path $candidate 'package.json'
        if (-not (Test-Path -LiteralPath $package) -or -not (Test-Path -LiteralPath (Join-Path $candidate 'start.cmd'))) { continue }
        try { $metadata=Get-Content -Raw -LiteralPath $package | ConvertFrom-Json } catch { continue }
        if ($metadata.name -eq 'mo5trong1-ketnoi-captcha') { return (Resolve-Path -LiteralPath $candidate).Path }
    }
    throw 'Khong tim thay ban MO5. Mo PowerShell trong thu muc co start.cmd roi dan lai lenh.'
}

function Clear-Mo5OrphanLock {
    param([string]$Directory)
    $private=Join-Path $Directory 'private'
    New-Item -ItemType Directory -Path $private -Force | Out-Null
    $lock=Join-Path $private 'mo5trong1.lock'
    if (-not (Test-Path -LiteralPath $lock)) {
        # Verify write/delete permission without leaving a lock behind.
        $probe=Join-Path $private ('.lock-probe-'+[Guid]::NewGuid().ToString('N'))
        $stream=[IO.FileStream]::new($probe,[IO.FileMode]::CreateNew,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None,1,[IO.FileOptions]::DeleteOnClose)
        $stream.Dispose()
        return [PSCustomObject]@{Status='no-lock';OwnerProcessId=$null;ErrorCode=$null}
    }
    $ownerProcessId=$null
    try { $ownerProcessId=(Get-Content -Raw -LiteralPath $lock | ConvertFrom-Json).pid } catch {}
    $stream=$null
    try {
        # Windows denies this open while Node (or another process) holds the
        # file. Delete-on-close avoids a close/unlink race with another start.
        $stream=[IO.FileStream]::new($lock,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None,1,[IO.FileOptions]::DeleteOnClose)
        $stream.Dispose();$stream=$null
        return [PSCustomObject]@{Status='unlocked';OwnerProcessId=$ownerProcessId;ErrorCode=$null}
    } catch {
        if ($stream) { $stream.Dispose() }
        if (-not (Test-Path -LiteralPath $lock)) { return [PSCustomObject]@{Status='no-lock';OwnerProcessId=$ownerProcessId;ErrorCode=$null} }
        $errorObject=$_.Exception
        while ($errorObject.InnerException) { $errorObject=$errorObject.InnerException }
        return [PSCustomObject]@{Status='blocked';OwnerProcessId=$ownerProcessId;ErrorCode=($errorObject.HResult -band 65535)}
    }
}

function Invoke-Mo5LockRepair {
    param([string]$Directory)
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'WINDOWS_REQUIRED' }
    $app=Find-Mo5LockApplication -Directory $Directory
    Write-Host ('Kiem tra: '+$app)
    $result=Clear-Mo5OrphanLock -Directory $app
    if ($result.Status -eq 'blocked') {
        Write-Host ('Chua giai phong khoa. PID ghi trong khoa: '+$result.OwnerProcessId+'; ma Windows: '+$result.ErrorCode)
        if ($result.ErrorCode -in @(32,33)) {
            Write-Host 'Tep dang duoc giu boi mot tien trinh. Neu ban cu van dang chay, tiep tuc dung cua so do.'
            Write-Host 'Muon khoi dong lai: nhan Enter trong cua so ban cu de dung han, sau do chay lai lenh nay.'
        } else {
            Write-Host 'Windows khong cho mo khoa doc quyen. Giu nguyen tep; kiem tra quyen thu muc hoac tien trinh dang giu tep.'
        }
        return
    }
    Write-Host 'Khoa cu da duoc giai phong hoac khong con. Mo chuong trinh mot lan...'
    Start-Process -FilePath (Join-Path $app 'start.cmd') -WorkingDirectory $app
}

if ($MyInvocation.InvocationName -ne '.') { Invoke-Mo5LockRepair -Directory $AppDirectory }
