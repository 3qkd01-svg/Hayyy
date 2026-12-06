$ErrorActionPreference = 'Stop'

function Get-Mo5ConsoleState {
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { return $null }
    if (-not ('Mo5ConsoleNative' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Mo5ConsoleNative {
    [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr GetStdHandle(int handle);
    [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetConsoleMode(IntPtr handle, out uint mode);
    [DllImport("kernel32.dll", SetLastError=true)] public static extern bool SetConsoleMode(IntPtr handle, uint mode);
}
'@
    }
    $handle = [Mo5ConsoleNative]::GetStdHandle(-10)
    [uint32]$mode = 0
    if (-not [Mo5ConsoleNative]::GetConsoleMode($handle,[ref]$mode)) { return $null }
    [PSCustomObject]@{Handle=$handle;Mode=$mode}
}

function Set-Mo5ConsoleFlags {
    param($Handle,[uint32]$Mode)
    return [Mo5ConsoleNative]::SetConsoleMode($Handle,$Mode)
}

function Disable-Mo5QuickEdit {
    $state = Get-Mo5ConsoleState
    if ($null -eq $state) { return [PSCustomObject]@{Applied=$false;State='no-classic-console'} }
    # ENABLE_EXTENDED_FLAGS must be present when changing QuickEdit. Preserve
    # processed input (Ctrl+C), line editing and every unrelated mode bit.
    [uint32]$mode = ($state.Mode -bor 128) -band ([uint32]::MaxValue -bxor 64)
    $ok = Set-Mo5ConsoleFlags -Handle $state.Handle -Mode $mode
    [PSCustomObject]@{Applied=$ok;State=$(if($ok){'quickedit-disabled'}else{'console-mode-not-changed'})}
}

if ($MyInvocation.InvocationName -ne '.') {
    try {
        $result = Disable-Mo5QuickEdit
        if ($result.Applied) { Write-Host 'QuickEdit da tat trong cua so nay: tranh dung chuong trinh khi click chon chu.' }
        else { Write-Host 'QuickEdit: khong doi duoc che do console. Neu thay Select tren tieu de CMD, nhan Esc.' }
    } catch { Write-Host 'QuickEdit: khong doi duoc che do console. Neu thay Select tren tieu de CMD, nhan Esc.' }
}
