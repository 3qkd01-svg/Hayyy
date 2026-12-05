param([string]$RepositoryRoot)
$ErrorActionPreference = 'Stop'
$sourceFile = Join-Path $RepositoryRoot 'downloads/setup-node-chrome-admin.ps1'
$tokens = $null; $parseErrors = $null
$source = Get-Content -LiteralPath $sourceFile -Raw
$ast = [Management.Automation.Language.Parser]::ParseFile($sourceFile,[ref]$tokens,[ref]$parseErrors)
if ($parseErrors.Count) { throw 'Script parser failed' }
if ($ast.ScriptRequirements -and $ast.ScriptRequirements.RequiredPSVersion.Major -gt 5) { throw 'Requires newer PowerShell' }
foreach ($definition in $ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst]},$false)) {
    . ([scriptblock]::Create($definition.Extent.Text))
}
$password = ConvertTo-SecureString 'Fixture-only-password-123!' -AsPlainText -Force
$script:events = New-Object 'Collections.Generic.List[string]'
$script:nodePresent = $true; $script:chromePresent = $true; $script:failPassword = $false
$script:fakeUsers = @()
function Assert-SetupEnvironment {}
function Get-LocalUser { return $script:fakeUsers }
function Find-SetupNode { if ($script:nodePresent) { return 'fixture-node.exe' }; return $null }
function Find-SetupChrome { if ($script:chromePresent) { return 'fixture-chrome.exe' }; return $null }
$realNodeInstaller = ${function:Install-SetupNode}
$realChromeInstaller = ${function:Install-SetupChrome}
$realSignatureCheck = ${function:Test-SetupGoogleSignature}
function Install-SetupNode { param($Root) $script:events.Add('download-node'); return 'downloaded-node.exe' }
function Install-SetupChrome { param($Root) $script:events.Add('download-chrome'); return 'downloaded-chrome.exe' }
function Set-LocalUser {
    param($SID,$Password)
    if ($Password -isnot [Security.SecureString]) { throw 'Password was not SecureString' }
    if ($SID.Value -ne 'S-1-5-21-123-500') { throw 'Wrong account SID' }
    if ($script:failPassword) { throw 'Fixture password policy rejected' }
    $script:events.Add('password')
}
function Rename-LocalUser { param($SID,$NewName) if ($NewName -cne 'Administrator') { throw 'Wrong account name' }; $script:events.Add('rename') }
function Enable-LocalUser { param($SID) $script:events.Add('enable') }
function Assert-Events { param([string]$Expected) if (($script:events -join ',') -cne $Expected) { throw ('Unexpected actions: ' + ($script:events -join ',')) } }
function Reset-Fixture {
    $script:events.Clear(); $script:failPassword = $false
    $script:fakeUsers = @([pscustomobject]@{Name='Administrator';SID=[pscustomobject]@{Value='S-1-5-21-123-500'};Enabled=$true})
}
$previousProgramData = $env:ProgramData; $previousProgramFiles = $env:ProgramFiles
$root = Join-Path ([IO.Path]::GetTempPath()) ('pa1-tools-test-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root | Out-Null
$env:ProgramData = $root; $env:ProgramFiles = Join-Path $root 'ProgramFiles'
$passed = 0
try {
    Reset-Fixture; Invoke-SetupNodeChromeAdministrator $password; Assert-Events 'password'; $passed++
    Reset-Fixture; $script:nodePresent=$false
    Invoke-SetupNodeChromeAdministrator $password; Assert-Events 'download-node,password'; $passed++
    Reset-Fixture; $script:nodePresent=$true; $script:chromePresent=$false
    Invoke-SetupNodeChromeAdministrator $password; Assert-Events 'download-chrome,password'; $passed++
    Reset-Fixture; $script:nodePresent=$false
    Invoke-SetupNodeChromeAdministrator $password; Assert-Events 'download-node,download-chrome,password'; $passed++
    Reset-Fixture; $script:nodePresent=$true; $script:chromePresent=$true
    $script:fakeUsers[0].Name='RenamedAdmin'; $script:fakeUsers[0].Enabled=$false
    Invoke-SetupNodeChromeAdministrator $password; Assert-Events 'password,rename,enable'; $passed++
    Reset-Fixture; $script:fakeUsers[0].Name='OtherBuiltIn'
    $script:fakeUsers += [pscustomobject]@{Name='Administrator';SID=[pscustomobject]@{Value='S-1-5-21-123-1001'};Enabled=$true}
    $caught=$false; try { Invoke-SetupNodeChromeAdministrator $password } catch { if ($_.Exception.Message -notlike '*Ten Administrator*') { throw }; $caught=$true }
    if (-not $caught) { throw 'Name collision was ignored' }; Assert-Events ''; $passed++
    Reset-Fixture; $script:failPassword=$true; $script:fakeUsers[0].Name='OtherBuiltIn'; $script:fakeUsers[0].Enabled=$false
    $caught=$false; try { Invoke-SetupNodeChromeAdministrator $password } catch { if ($_.Exception.Message -notlike '*Fixture password policy*') { throw }; $caught=$true }
    if (-not $caught) { throw 'Password failure was ignored' }; Assert-Events ''; $passed++

    ${function:Install-SetupNode} = $realNodeInstaller
    ${function:Install-SetupChrome} = $realChromeInstaller
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $script:nodeZip = Join-Path $root 'node.zip'; $nodeTree=Join-Path $root 'node-tree'
    $dir = Join-Path $nodeTree 'node-v24.1.2-win-x64'; New-Item -ItemType Directory -Path $dir -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $dir 'node.exe'),'mock node executable')
    [IO.Compression.ZipFile]::CreateFromDirectory($nodeTree,$script:nodeZip)
    $script:nodeHash = (Get-FileHash -LiteralPath $script:nodeZip -Algorithm SHA256).Hash
    $script:badHash=$false
    function Get-SetupText {
        param($Url)
        if ($Url -eq 'https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt') {
            $hash=$script:nodeHash; if ($script:badHash) { $hash='0'*64 }; return ($hash+'  node-v24.1.2-win-x64.zip')
        }
        if ($Url -like 'https://raw.githubusercontent.com/GoogleChromeLabs/chrome-for-testing/*') {
            return '{"channels":{"Stable":{"version":"130.0.1.2","downloads":{"chrome":[{"platform":"win64","url":"https://storage.googleapis.com/chrome-for-testing-public/130.0.1.2/win64/chrome-win64.zip"}]}}}}'
        }
        throw 'Unexpected metadata URL'
    }
    function Save-SetupDownload {
        param($Url,$File)
        if ($Url -eq 'https://nodejs.org/dist/v24.1.2/node-v24.1.2-win-x64.zip') { [IO.File]::Copy($script:nodeZip,$File); return }
        if ($Url -eq 'https://storage.googleapis.com/chrome-for-testing-public/130.0.1.2/win64/chrome-win64.zip') { $script:chromeDownloads++; [IO.File]::Copy($script:chromeZip,$File); return }
        throw 'Unexpected binary URL'
    }
    function Get-SetupNodeVersion { param($File) if (-not (Test-Path -LiteralPath $File)) { throw 'Node missing' }; return 'v24.1.2' }
    function Add-SetupMachinePath { param($Directory) if (-not (Test-Path -LiteralPath (Join-Path $Directory 'node.exe'))) { throw 'PATH target missing' } }
    $installedNode = Install-SetupNode (Join-Path $root 'tools')
    if (-not (Test-Path -LiteralPath $installedNode -PathType Leaf)) { throw 'Node extraction failed' }; $passed++
    $script:badHash=$true; $caught=$false
    try { $null = Install-SetupNode (Join-Path $root 'tools') } catch { if ($_.Exception.Message -notlike '*SHA256 Node.js*') { throw }; $caught=$true }
    if (-not $caught) { throw 'Bad Node hash accepted' }; $passed++

    $script:chromeZip = Join-Path $root 'chrome.zip'; $chromeTree=Join-Path $root 'chrome-tree'
    $dir = Join-Path $chromeTree 'chrome-win64'; New-Item -ItemType Directory -Path $dir -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $dir 'chrome.exe'),'mock signed Chrome executable'); [IO.File]::WriteAllText((Join-Path $dir 'chrome.dll'),'mock Chrome dll')
    [IO.Compression.ZipFile]::CreateFromDirectory($chromeTree,$script:chromeZip)
    ${function:Test-SetupGoogleSignature} = $realSignatureCheck
    $script:chromeDownloads=0; $script:signatureStatus='HashMismatch'; $script:publisher='CN=Google LLC, O=Google LLC, L=Mountain View'
    $script:metadataMissing=$false; $script:metadataWrongSize=$false; $script:metadataWrongHash=$false; $script:contentMd5=$false
    function Invoke-WebRequest {
        param($Uri,$Method,$TimeoutSec,$MaximumRedirection,[switch]$UseBasicParsing)
        if ($Method -ne 'Head' -or $MaximumRedirection -ne 0 -or $Uri -cne 'https://storage.googleapis.com/chrome-for-testing-public/130.0.1.2/win64/chrome-win64.zip') { throw 'Unexpected metadata request' }
        $digest=(Get-FileHash -LiteralPath $script:chromeZip -Algorithm MD5).Hash
        $bytes=New-Object byte[] 16
        for ($index=0;$index -lt 16;$index++) { $bytes[$index]=[Convert]::ToByte($digest.Substring($index*2,2),16) }
        $base64=[Convert]::ToBase64String($bytes)
        if ($script:metadataWrongHash) { $base64=[Convert]::ToBase64String((New-Object byte[] 16)) }
        $size=(Get-Item -LiteralPath $script:chromeZip).Length; if ($script:metadataWrongSize) { $size++ }
        $headers=@{'Content-Length'=[string]$size}
        if (-not $script:metadataMissing) {
            if ($script:contentMd5) { $headers['Content-MD5']=$base64 }
            else { $headers['x-goog-hash']=@('crc32c=AAAAAA==',('md5='+$base64)) }
        }
        return [pscustomobject]@{StatusCode=200;Headers=$headers}
    }
    function Get-AuthenticodeSignature { param($LiteralPath) return [pscustomobject]@{Status=$script:signatureStatus;SignerCertificate=[pscustomobject]@{Subject=$script:publisher}} }
    $googleUrl='https://storage.googleapis.com/chrome-for-testing-public/130.0.1.2/win64/chrome-win64.zip'
    $metadata=Get-SetupChromeArchiveMetadata $googleUrl
    if (-not (Test-SetupChromeArchive $script:chromeZip $metadata)) { throw 'Valid archive digest rejected' }; $passed++
    $script:contentMd5=$true; $metadata2=Get-SetupChromeArchiveMetadata $googleUrl
    if ($metadata2.MD5 -ne $metadata.MD5) { throw 'Content-MD5 fallback failed' }; $script:contentMd5=$false; $passed++
    $script:metadataMissing=$true; $caught=$false
    try { $null=Get-SetupChromeArchiveMetadata $googleUrl } catch { if ($_.Exception.Message -notlike 'CHROME_METADATA_MISSING*') { throw }; $caught=$true }
    if (-not $caught) { throw 'Missing MD5 accepted' }; $script:metadataMissing=$false; $passed++
    $script:metadataWrongSize=$true; $bad=Get-SetupChromeArchiveMetadata $googleUrl
    if (Test-SetupChromeArchive $script:chromeZip $bad) { throw 'Wrong byte size accepted' }; $script:metadataWrongSize=$false; $passed++
    $script:metadataWrongHash=$true; $bad=Get-SetupChromeArchiveMetadata $googleUrl
    if (Test-SetupChromeArchive $script:chromeZip $bad) { throw 'Wrong Google digest accepted' }; $script:metadataWrongHash=$false; $passed++
    $script:metadataWrongHash=$true; $caught=$false
    try { $null=Install-SetupChrome (Join-Path $root 'tools') } catch { if ($_.Exception.Message -notlike 'CHROME_ZIP_HASH_OR_SIZE_MISMATCH*') { throw }; $caught=$true }
    if (-not $caught -or (Test-Path -LiteralPath (Join-Path $env:ProgramFiles 'Google/Chrome/Application/chrome.exe'))) { throw 'Tampered ZIP deployed' }
    $script:metadataWrongHash=$false; $passed++
    $caught=$false; try { $null = Install-SetupChrome (Join-Path $root 'tools') } catch { if ($_.Exception.Message -notlike 'CHROME_SIGNATURE_REJECTED: Status=HashMismatch*') { throw }; $caught=$true }
    if (-not $caught -or (Test-Path -LiteralPath (Join-Path $env:ProgramFiles 'Google/Chrome/Application/chrome.exe'))) { throw 'PE signature hash mismatch ignored' }; $passed++
    $beforeDownloads=$script:chromeDownloads; $script:signatureStatus='NotSigned'
    $installedChrome=Install-SetupChrome (Join-Path $root 'tools')
    if (-not (Test-Path -LiteralPath $installedChrome -PathType Leaf)) { throw 'Chrome extraction failed' }
    if ($script:chromeDownloads -ne $beforeDownloads) { throw 'Verified cache was downloaded again' }; $passed++
    $before=[IO.File]::ReadAllText($installedChrome)
    $caught=$false; try { $null=Install-SetupChrome (Join-Path $root 'tools') } catch { if ($_.Exception.Message -notlike '*Thu muc Chrome da co du lieu*') { throw }; $caught=$true }
    if (-not $caught -or [IO.File]::ReadAllText($installedChrome) -cne $before) { throw 'Existing Chrome was overwritten' }; $passed++
    $caught=$false; try { $null=Test-SetupGoogleSignature -File $installedChrome } catch { if ($_.Exception.Message -notlike 'CHROME_ARCHIVE_NOT_VERIFIED*') { throw }; $caught=$true }
    if (-not $caught) { throw 'Authenticode fallback used without Google archive verification' }; $passed++
    $script:signatureStatus='Valid'; $script:publisher='CN=Google LLC, O="Google LLC", L=Mountain View'
    $result=Test-SetupGoogleSignature -File $installedChrome -VerifiedGoogleArchive $true
    if ($result.Status -ne 'Valid') { throw 'Quoted Google publisher rejected' }; $passed++
    $script:publisher='CN=Other Vendor, O=Other Vendor'; $caught=$false
    try { $null=Test-SetupGoogleSignature -File $installedChrome -VerifiedGoogleArchive $true } catch { if ($_.Exception.Message -notlike 'CHROME_SIGNER_UNEXPECTED*') { throw }; $caught=$true }
    if (-not $caught) { throw 'Unexpected trusted publisher accepted' }; $passed++
    foreach ($status in @('NotTrusted','UnknownError')) {
        $script:signatureStatus=$status
        $result=Test-SetupGoogleSignature -File $installedChrome -VerifiedGoogleArchive $true
        if ($result.Status -ne $status) { throw 'Expected Windows certificate fallback failed' }; $passed++
    }
    [pscustomobject]@{Passed=$true;Checks=$passed;ParserPassed=$true;NativeWindowsAccountChangeTested=$false;ActualGoogleSignatureOnWindowsTested=$false} | ConvertTo-Json -Compress
} finally { $env:ProgramData=$previousProgramData; $env:ProgramFiles=$previousProgramFiles }
