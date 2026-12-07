param([string]$RepositoryRoot = (Split-Path -Parent $PSScriptRoot))
$ErrorActionPreference='Stop'
$appSource=Join-Path $RepositoryRoot 'src/mo5trong1-ketnoi-captcha'
$patch=Join-Path $RepositoryRoot 'downloads/mo5-navigation-fix-1.ps1'
$scratch=Join-Path ([IO.Path]::GetTempPath()) ('mo5-nav-patch-test-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch | Out-Null
function Assert-True($condition,$message){if(-not $condition){throw $message}}
function Hash($path){(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash}
function Fresh-App($name){
    $folder=Join-Path $scratch $name
    New-Item -ItemType Directory -Path $folder | Out-Null
    foreach($file in @('package.json','site-navigation.mjs','browser-start.mjs','cli.mjs')){
        Copy-Item -LiteralPath (Join-Path $appSource $file) -Destination (Join-Path $folder $file)
    }
    foreach($folderName in @('captcha','cookie-tai-khoan','link-login','private')){New-Item -ItemType Directory -Path (Join-Path $folder $folderName) | Out-Null}
    foreach($file in @('captcha/vision.mjs','cookie-tai-khoan/session.json','link-login/link.json','private/ledger.json')){
        [IO.File]::WriteAllText((Join-Path $folder $file),'test-only-preserve-this')
    }
    return $folder
}
try{
    foreach($ending in @('LF','CRLF')){
        $script=[IO.File]::ReadAllText($patch).Replace("`r`n","`n")
        if($ending -eq 'CRLF'){$script=$script.Replace("`n","`r`n")}
        $tokens=$null;$errors=$null
        [Management.Automation.Language.Parser]::ParseInput($script,[ref]$tokens,[ref]$errors) | Out-Null
        Assert-True ($errors.Count -eq 0) ('Parser failed: '+$ending)
        $variant=Join-Path $scratch ($ending+'.ps1');[IO.File]::WriteAllText($variant,$script,(New-Object Text.UTF8Encoding($true)))
        $folder=Fresh-App $ending
        $unchanged=@{}
        foreach($file in @('cli.mjs','package.json','captcha/vision.mjs','cookie-tai-khoan/session.json','link-login/link.json','private/ledger.json')){$unchanged[$file]=Hash (Join-Path $folder $file)}
        & $variant -AppDirectory $folder | Out-Null
        Assert-True ((Hash (Join-Path $folder 'site-navigation.mjs')) -eq (Hash (Join-Path $appSource 'site-navigation-recovery.mjs'))) 'Navigation differs'
        Assert-True ((Hash (Join-Path $folder 'browser-start.mjs')) -eq (Hash (Join-Path $RepositoryRoot 'test/fixtures/mo5-browser-start-navigation-fix.mjs'))) 'Diagnostic module differs'
        Assert-True ((Hash (Join-Path $folder 'site-navigation.mjs.before-navigation-fix-1')) -eq (Hash (Join-Path $appSource 'site-navigation.mjs'))) 'Navigation backup differs'
        Assert-True ((Hash (Join-Path $folder 'browser-start.mjs.before-navigation-fix-1')) -eq (Hash (Join-Path $appSource 'browser-start.mjs'))) 'Diagnostic backup differs'
        & $variant -AppDirectory $folder | Out-Null
        foreach($file in $unchanged.Keys){Assert-True ((Hash (Join-Path $folder $file)) -eq $unchanged[$file]) ('Unrelated file changed: '+$file)}
    }
    $folder=Fresh-App 'locked';[IO.File]::WriteAllText((Join-Path $folder 'private/mo5trong1.lock'),'test-only')
    $blocked=$false;try{& $patch -AppDirectory $folder | Out-Null}catch{$blocked=$true}
    Assert-True $blocked 'Existing lock did not block patch'
    Assert-True ((Hash (Join-Path $folder 'site-navigation.mjs')) -eq (Hash (Join-Path $appSource 'site-navigation.mjs'))) 'Locked application changed'
    $folder=Fresh-App 'unknown';[IO.File]::AppendAllText((Join-Path $folder 'browser-start.mjs'),'// unknown code')
    $blocked=$false;try{& $patch -AppDirectory $folder | Out-Null}catch{$blocked=$true}
    Assert-True $blocked 'Unknown module did not block patch'
    Assert-True ((Hash (Join-Path $folder 'site-navigation.mjs')) -eq (Hash (Join-Path $appSource 'site-navigation.mjs'))) 'Unknown application changed'
    $folder=Fresh-App 'rollback';$script:moveCount=0
    function Move-Item {
        param([string]$LiteralPath,[string]$Destination,[switch]$Force)
        $script:moveCount++
        if($script:moveCount -eq 2){throw 'Test-only simulated second-file write failure'}
        Microsoft.PowerShell.Management\Move-Item @PSBoundParameters
    }
    try{
        $blocked=$false;try{& $patch -AppDirectory $folder | Out-Null}catch{$blocked=$true}
        Assert-True $blocked 'Simulated write failure did not fail patch'
        Assert-True ((Hash (Join-Path $folder 'site-navigation.mjs')) -eq (Hash (Join-Path $appSource 'site-navigation.mjs'))) 'Navigation was not restored'
        Assert-True ((Hash (Join-Path $folder 'browser-start.mjs')) -eq (Hash (Join-Path $appSource 'browser-start.mjs'))) 'Diagnostic module changed after rollback'
        Assert-True (@(Get-ChildItem -LiteralPath $folder -Filter '*.tmp').Count -eq 0) 'Temporary files leaked'
    }finally{Remove-Item Function:\Move-Item}
    Write-Host 'PASS: LF/CRLF parser, exact files, backups, idempotence, saved login/CLI/vision/ledger unchanged, lock and unknown-code rejection, rollback.'
}finally{if(Test-Path -LiteralPath $scratch){Remove-Item -LiteralPath $scratch -Recurse -Force}}
