param([string]$RepositoryRoot = (Split-Path -Parent $PSScriptRoot))
$ErrorActionPreference='Stop'
$source=Join-Path $RepositoryRoot 'src/mo5trong1-ketnoi-captcha'
$patch=Join-Path $RepositoryRoot 'downloads/mo5-file-login-1.ps1'
$scratch=Join-Path ([IO.Path]::GetTempPath()) ('mo5-files-patch-test-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch | Out-Null
function Assert-True($condition,$message){if(-not $condition){throw $message}}
function Hash($path){(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash}
function Fresh-App($name,$variant='original'){
    $folder=Join-Path $scratch $name;New-Item -ItemType Directory -Path $folder | Out-Null
    foreach($directory in @('legacy','captcha','private','cookie-tai-khoan')){New-Item -ItemType Directory -Path (Join-Path $folder $directory) | Out-Null}
    Copy-Item -LiteralPath (Join-Path $source 'package.json') -Destination $folder
    $cli=if($variant -eq 'original'){Join-Path $source 'cli.mjs'}else{Join-Path $RepositoryRoot 'test/fixtures/mo5-network475-manual-cli.mjs'}
    Copy-Item -LiteralPath $cli -Destination (Join-Path $folder 'cli.mjs')
    Copy-Item -LiteralPath (Join-Path $source 'legacy/startup-link120.mjs') -Destination (Join-Path $folder 'legacy/startup-link120.mjs')
    foreach($file in @('captcha/vision.mjs','site-navigation.mjs','private/ledger.json','cookie-tai-khoan/session.json')){[IO.File]::WriteAllText((Join-Path $folder $file),'untouched-test-fixture')}
    return $folder
}
try{
    foreach($ending in @('LF','CRLF')){
        $text=[IO.File]::ReadAllText($patch).Replace("`r`n","`n");if($ending -eq 'CRLF'){$text=$text.Replace("`n","`r`n")}
        $tokens=$null;$errors=$null;[Management.Automation.Language.Parser]::ParseInput($text,[ref]$tokens,[ref]$errors)|Out-Null
        Assert-True ($errors.Count -eq 0) ('Parser failed '+$ending)
        $script=Join-Path $scratch ($ending+'.ps1');[IO.File]::WriteAllText($script,$text,(New-Object Text.UTF8Encoding($true)))
        foreach($variant in @('original','manual475')){
            $folder=Fresh-App ($ending+'-'+$variant) $variant
            $preserve=@{};foreach($file in @('captcha/vision.mjs','site-navigation.mjs','private/ledger.json','cookie-tai-khoan/session.json')){$preserve[$file]=Hash (Join-Path $folder $file)}
            & $script -AppDirectory $folder | Out-Null
            Assert-True ((Hash (Join-Path $folder 'cli.mjs')) -eq (Hash (Join-Path $RepositoryRoot ('test/fixtures/mo5-file-login-cli-'+$variant+'.mjs')))) 'CLI differs'
            Assert-True ((Hash (Join-Path $folder 'legacy/startup-link120.mjs')) -eq (Hash (Join-Path $RepositoryRoot 'test/fixtures/mo5-file-login-startup.mjs'))) 'Startup differs'
            Assert-True ((Hash (Join-Path $folder 'file-login.mjs')) -eq (Hash (Join-Path $source 'file-login.mjs'))) 'Helper differs'
            Assert-True ([IO.File]::ReadAllText((Join-Path $folder 'tai-khoan.txt')) -match 'username=\r?\npassword=') 'Account template missing'
            Assert-True (Test-Path -LiteralPath (Join-Path $folder 'link.txt')) 'Link template missing'
            [IO.File]::WriteAllText((Join-Path $folder 'tai-khoan.txt'),'existing-user-content-test-only')
            [IO.File]::WriteAllText((Join-Path $folder 'link.txt'),'existing-link-test-only')
            $accountHash=Hash (Join-Path $folder 'tai-khoan.txt');$linkHash=Hash (Join-Path $folder 'link.txt')
            & $script -AppDirectory $folder | Out-Null
            Assert-True ((Hash (Join-Path $folder 'tai-khoan.txt')) -eq $accountHash) 'User account file overwritten'
            Assert-True ((Hash (Join-Path $folder 'link.txt')) -eq $linkHash) 'User link file overwritten'
            foreach($file in $preserve.Keys){Assert-True ((Hash (Join-Path $folder $file)) -eq $preserve[$file]) ('Unrelated file changed: '+$file)}
            $ignore=[IO.File]::ReadAllText((Join-Path $folder '.gitignore')) -split '\r?\n'
            Assert-True (@($ignore | Where-Object {$_ -eq 'tai-khoan.txt'}).Count -eq 1) 'Credential ignore missing or repeated'
            Assert-True (@($ignore | Where-Object {$_ -eq 'link.txt'}).Count -eq 1) 'Link ignore missing or repeated'
        }
    }
    $folder=Fresh-App 'locked';[IO.File]::WriteAllText((Join-Path $folder 'private/mo5trong1.lock'),'test-only')
    $blocked=$false;try{& $patch -AppDirectory $folder|Out-Null}catch{$blocked=$true}
    Assert-True $blocked 'Lock did not block patch';Assert-True (-not (Test-Path -LiteralPath (Join-Path $folder 'file-login.mjs'))) 'Locked application changed'
    $folder=Fresh-App 'unknown';[IO.File]::AppendAllText((Join-Path $folder 'cli.mjs'),'// modified')
    $blocked=$false;try{& $patch -AppDirectory $folder|Out-Null}catch{$blocked=$true}
    Assert-True $blocked 'Unknown CLI did not block patch'
    $folder=Fresh-App 'rollback';$script:moveCount=0
    function Move-Item {param([string]$LiteralPath,[string]$Destination,[switch]$Force)
        $script:moveCount++;if($script:moveCount -eq 3){throw 'Test-only CLI activation failure'}
        Microsoft.PowerShell.Management\Move-Item @PSBoundParameters
    }
    try{
        $blocked=$false;try{& $patch -AppDirectory $folder|Out-Null}catch{$blocked=$true}
        Assert-True $blocked 'Activation failure not reported'
        Assert-True ((Hash (Join-Path $folder 'cli.mjs')) -eq (Hash (Join-Path $source 'cli.mjs'))) 'CLI not restored'
        Assert-True ((Hash (Join-Path $folder 'legacy/startup-link120.mjs')) -eq (Hash (Join-Path $source 'legacy/startup-link120.mjs'))) 'Startup not restored'
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $folder 'file-login.mjs'))) 'New helper not removed on rollback'
    }finally{Remove-Item Function:\Move-Item}
    Write-Host 'PASS: LF/CRLF, both CLI variants, exact payloads, blank templates, existing account/link/session/vision/navigation preserved, ignores, idempotence, lock/unknown rejection, rollback.'
}finally{if(Test-Path -LiteralPath $scratch){Remove-Item -LiteralPath $scratch -Recurse -Force}}
