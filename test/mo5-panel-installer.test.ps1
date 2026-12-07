param([string]$RepositoryRoot=(Split-Path -Parent $PSScriptRoot))
$ErrorActionPreference='Stop'
$installer=Join-Path $RepositoryRoot 'downloads/install-mo5-panel-0.1.0.ps1'
$zipFile=Join-Path $RepositoryRoot 'downloads/mo5-panel-0.1.0.zip'
$source=Join-Path $RepositoryRoot 'src/mo5-panel'
$scratch=Join-Path ([IO.Path]::GetTempPath()) ('mo5-panel-installer-test-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch | Out-Null
$corruptionBox=@{Enabled=$false}
function Invoke-WebRequest {
    param([switch]$UseBasicParsing,[string]$Uri,[string]$OutFile,[int]$TimeoutSec)
    Copy-Item -LiteralPath $zipFile -Destination $OutFile
    if($corruptionBox.Enabled){[IO.File]::AppendAllText($OutFile,'corrupt-test-only')}
}
try{
    $lf=[string][char]10;$cr=[string][char]13
    foreach($ending in @('LF','CRLF')){
        $text=[IO.File]::ReadAllText($installer).Replace($cr+$lf,$lf)
        if($ending -eq 'CRLF'){$text=$text.Replace($lf,$cr+$lf)}
        $tokens=$null;$errors=$null
        [Management.Automation.Language.Parser]::ParseInput($text,[ref]$tokens,[ref]$errors)|Out-Null
        if($errors.Count){throw 'Installer syntax error'}
        $scriptFile=Join-Path $scratch ($ending+'.ps1')
        [IO.File]::WriteAllText($scriptFile,$text,(New-Object Text.UTF8Encoding($true)))
        $result=& $scriptFile -DestinationParent $scratch -SkipLaunch
        $files=@(Get-ChildItem -LiteralPath $result.Directory -Recurse -File -Force)
        if($files.Count -ne 16){throw 'Unexpected ZIP file count'}
        foreach($file in $files){
            $relative=$file.FullName.Substring($result.Directory.Length).TrimStart([IO.Path]::DirectorySeparatorChar)
            if((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath (Join-Path $source $relative) -Algorithm SHA256).Hash){throw 'Extracted payload differs'}
        }
        if(Test-Path -LiteralPath (Join-Path $result.Directory 'private')){throw 'Private data was bundled'}
    }
    $corruptionBox.Enabled=$true;$blocked=$false
    try{& $installer -DestinationParent $scratch -SkipLaunch|Out-Null}catch{$blocked=$true}
    if(-not $blocked){throw 'Corrupt ZIP was accepted'}
    Write-Host 'PASS: LF/CRLF parser, exact 16 extracted files, no private data, corrupt ZIP rejection; Windows launch skipped.'
}finally{
    Remove-Item Function:\Invoke-WebRequest
    if(Test-Path -LiteralPath $scratch){Remove-Item -LiteralPath $scratch -Recurse -Force}
}
