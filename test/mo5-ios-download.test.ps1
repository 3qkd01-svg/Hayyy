param([string]$RepositoryRoot)
$ErrorActionPreference = 'Stop'
$installer=Join-Path $RepositoryRoot 'downloads/install-mo5-ios-1.2.0.ps1'
$global:Mo5IosMockZip=Join-Path $RepositoryRoot 'dist/mo5trong1-ios-1.2.0.zip'
$global:Mo5IosOpenCount=0
function Invoke-WebRequest {
    param($Uri,$OutFile,$TimeoutSec,[switch]$UseBasicParsing)
    if (-not $Uri.StartsWith('https://raw.githubusercontent.com/3qkd01-svg/t-ng-ng-nh-p/')) { throw 'Unexpected download URL' }
    [IO.File]::Copy($global:Mo5IosMockZip,$OutFile)
}
function Start-Process { param($FilePath,$ArgumentList) if ($FilePath -ne 'explorer.exe') { throw 'Unexpected process' }; $global:Mo5IosOpenCount++ }
$root=Join-Path ([IO.Path]::GetTempPath()) ('mo5-ios-installer-'+[guid]::NewGuid().ToString('N'))
$registry=Join-Path $root 'issued'; $tokens=$null; $errors=$null
$source=Get-Content -LiteralPath $installer -Raw
foreach ($text in @($source,('& {'+"`n"+$source+"`n}"),$source.Replace("`n","`r`n"))) {
    $null=[Management.Automation.Language.Parser]::ParseInput($text,[ref]$tokens,[ref]$errors)
    if ($errors.Count) { throw 'Installer parser failed' }
}
$result=& $installer -DestinationParent $root -RegistryDirectory $registry -Count 3 -SkipOpen
if ($result.Count -ne 3 -or $global:Mo5IosOpenCount -ne 0) { throw 'Count/SkipOpen failed' }
$template=Join-Path $RepositoryRoot 'src/mo5trong1-ios'
$manifest=Get-Content -LiteralPath (Join-Path $template 'distribution-files.json') -Raw | ConvertFrom-Json
$folders=@(Get-ChildItem -LiteralPath $result.Directory -Directory)
foreach ($folder in $folders) {
    foreach ($file in $manifest.files) {
        if ((Get-FileHash -LiteralPath (Join-Path $template $file)).Hash -ne (Get-FileHash -LiteralPath (Join-Path $folder.FullName $file)).Hash) { throw 'Copied file differs' }
    }
    if (-not (Test-Path -LiteralPath (Join-Path $folder.FullName 'private/ios-identity.json'))) { throw 'Profile missing' }
}
$second=& $installer -DestinationParent $root -RegistryDirectory $registry -Count 2
if ($second.Count -ne 2 -or $global:Mo5IosOpenCount -ne 1) { throw 'Second batch or folder opening failed' }
if (@(Get-ChildItem -LiteralPath $registry -File).Count -ne 5) { throw 'Issued registry did not persist' }
$bad=Join-Path $root 'corrupt.zip'; [IO.File]::WriteAllText($bad,'bad download'); $global:Mo5IosMockZip=$bad
$caught=$false
try { $null=& $installer -DestinationParent $root -RegistryDirectory $registry -Count 1 -SkipOpen } catch {
    if ($_.Exception.Message -notlike '*ZIP SHA256*') { throw }; $caught=$true
}
if (-not $caught -or @(Get-ChildItem -LiteralPath $registry -File).Count -ne 5) { throw 'Corrupt ZIP reached profile generator' }
[pscustomobject]@{Passed=$true;ParserForms=3;GeneratedFolders=5;FilesPerApp=$manifest.files.Count;CorruptZipRejected=$true;NativeWindowsTested=$false} | ConvertTo-Json -Compress
