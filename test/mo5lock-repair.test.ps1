param([string]$RepositoryRoot)
$ErrorActionPreference='Stop'
$scriptPath=Join-Path $RepositoryRoot 'downloads/unlock-mo5-stale-lock-1.ps1'
$text=Get-Content -Raw -LiteralPath $scriptPath
foreach ($form in @($text,('& {'+"`n"+$text+"`n}"),$text.Replace("`n","`r`n"))) {
    $tokens=$null;$errors=$null
    $null=[Management.Automation.Language.Parser]::ParseInput($form,[ref]$tokens,[ref]$errors)
    if ($errors.Count) { throw 'Lock repair parser failed' }
}
. $scriptPath
$root=Join-Path '/tmp' ('mo5-lock-repair-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $root 'package.json'),'{"name":"mo5trong1-ketnoi-captcha"}')
[IO.File]::WriteAllText((Join-Path $root 'start.cmd'),'@echo off')
if ((Find-Mo5LockApplication -Directory $root) -ne $root) { throw 'Wrong application selected' }
$first=Clear-Mo5OrphanLock -Directory $root
if ($first.Status -ne 'no-lock') { throw 'Missing lock failed' }
$lock=Join-Path $root 'private/mo5trong1.lock'
[IO.File]::WriteAllText($lock,'{"pid":1234}')
$orphan=Clear-Mo5OrphanLock -Directory $root
if ($orphan.Status -ne 'unlocked' -or (Test-Path $lock)) { throw 'Orphan lock was not removed' }
[IO.File]::WriteAllText($lock,'{"pid":1234}')
$active=[IO.FileStream]::new($lock,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
try {
    $busy=Clear-Mo5OrphanLock -Directory $root
    if ($busy.Status -ne 'blocked' -or -not (Test-Path $lock)) { throw 'A held lock was removed' }
} finally { $active.Dispose() }
[IO.File]::WriteAllText($lock,'')
$empty=Clear-Mo5OrphanLock -Directory $root
if ($empty.Status -ne 'unlocked' -or (Test-Path $lock)) { throw 'Empty orphan lock failed' }
if ((Get-ChildItem -LiteralPath (Join-Path $root 'private') -Force).Count -ne 0) { throw 'Permission probe left files behind' }
[PSCustomObject]@{Passed=$true;ParserForms=3;OrphanLockRemoved=$true;HeldLockPreserved=$true;EmptyOrphanRemoved=$true;UnrelatedProcessesStopped=0;NativeWindowsNodeHandleTested=$false} | ConvertTo-Json -Compress
