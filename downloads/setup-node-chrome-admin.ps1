param(
    [Parameter(Mandatory=$true)]
    [Security.SecureString]$AdministratorPassword
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Assert-SetupEnvironment {
    if ($PSVersionTable.PSVersion.Major -lt 5 -or $env:OS -ne 'Windows_NT' -or -not [Environment]::Is64BitProcess) {
        throw 'Can Windows PowerShell 5.1 ban 64-bit tren Windows x64.'
    }
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal -ArgumentList $identity
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Mo PowerShell bang Run as administrator roi dan lai lenh.'
    }
    $osInfo = Get-CimInstance Win32_OperatingSystem
    if ([version]$osInfo.Version -lt [version]'10.0.17763' -or $osInfo.ProductType -eq 2) {
        throw 'Can Windows Server 2019/Windows 10 1809 tro len; khong chay tren Domain Controller.'
    }
    foreach ($command in @('Get-LocalUser','Set-LocalUser','Rename-LocalUser','Enable-LocalUser')) {
        if (-not (Get-Command $command -ErrorAction SilentlyContinue)) { throw ('Thieu lenh Windows: ' + $command) }
    }
}

function Get-SetupAdministrator {
    $users = @(Get-LocalUser)
    $builtIn = @($users | Where-Object { $_.SID.Value -match '-500$' })
    if ($builtIn.Count -ne 1) { throw 'Khong xac dinh duoc tai khoan Administrator cuc bo (RID 500).' }
    $collision = @($users | Where-Object { $_.Name -ieq 'Administrator' -and $_.SID.Value -ne $builtIn[0].SID.Value })
    if ($collision.Count -ne 0) { throw 'Ten Administrator dang thuoc tai khoan khac; chua doi tai khoan hay mat khau.' }
    return $builtIn[0]
}

function Get-SetupNodeVersion {
    param([string]$File)
    try {
        $versionText = [string](& $File --version 2>$null)
        if ($LASTEXITCODE -eq 0 -and $versionText.Trim() -match '^v(\d+)\.\d+\.\d+$' -and [int]$Matches[1] -ge 22) {
            return $versionText.Trim()
        }
    } catch {}
    return $null
}

function Find-SetupNode {
    $candidates = @()
    $command = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($command) { $candidates += $command.Source }
    foreach ($base in @($env:ProgramFiles,${env:ProgramFiles(x86)})) {
        if ($base) { $candidates += Join-Path $base 'nodejs\node.exe' }
    }
    if ($env:ProgramData) {
        $portable = Join-Path $env:ProgramData 'PA1-Tools\nodejs'
        if (Test-Path -LiteralPath $portable -PathType Container) {
            $candidates += Join-Path $portable 'node.exe'
            foreach ($dir in @(Get-ChildItem -LiteralPath $portable -Directory | Sort-Object LastWriteTime -Descending)) {
                $candidates += Join-Path $dir.FullName 'node.exe'
            }
        }
    }
    foreach ($file in @($candidates | Select-Object -Unique)) {
        if ((Test-Path -LiteralPath $file -PathType Leaf) -and (Get-SetupNodeVersion $file)) { return $file }
    }
    return $null
}

function Find-SetupChrome {
    $candidates = @()
    $command = Get-Command chrome.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($command) { $candidates += $command.Source }
    foreach ($base in @($env:ProgramFiles,${env:ProgramFiles(x86)},$env:LOCALAPPDATA)) {
        if ($base) { $candidates += Join-Path $base 'Google\Chrome\Application\chrome.exe' }
    }
    foreach ($key in @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe',
                        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe')) {
        if (Test-Path -LiteralPath $key) {
            $value = (Get-ItemProperty -LiteralPath $key).'(default)'
            if ($value) { $candidates += ([string]$value).Trim('"') }
        }
    }
    foreach ($file in @($candidates | Select-Object -Unique)) {
        if (Test-Path -LiteralPath $file -PathType Leaf) { return $file }
    }
    return $null
}

function Get-SetupText {
    param([string]$Url)
    $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 60
    if ($response.Content -is [byte[]]) { return [Text.Encoding]::UTF8.GetString($response.Content) }
    return [string]$response.Content
}

function Save-SetupDownload {
    param([string]$Url,[string]$File)
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        try { Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $File -TimeoutSec 900; return }
        catch { if ($attempt -eq 3) { throw }; Write-Host 'Tai bi gian doan; thu lai...'; Start-Sleep -Seconds 2 }
    }
}

function Add-SetupMachinePath {
    param([string]$Directory)
    $oldPath = [string][Environment]::GetEnvironmentVariable('Path','Machine')
    if (@($oldPath -split ';') -notcontains $Directory) {
        [Environment]::SetEnvironmentVariable('Path',($Directory + ';' + $oldPath).TrimEnd(';'),'Machine')
    }
    $env:Path = $Directory + ';' + $env:Path
}

function Install-SetupNode {
    param([string]$Root)
    $manifest = Get-SetupText 'https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt'
    $entry = [regex]::Match($manifest,'(?m)^([a-fA-F0-9]{64})\s+(node-(v24\.\d+\.\d+)-win-x64\.zip)\r?$')
    if (-not $entry.Success) { throw 'Khong tim thay Node.js 24 x64 chinh thuc.' }
    $version = $entry.Groups[3].Value
    $work = Join-Path $Root ('node-download-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $work -Force | Out-Null
    $zip = Join-Path $work $entry.Groups[2].Value
    Save-SetupDownload -Url ('https://nodejs.org/dist/' + $version + '/' + $entry.Groups[2].Value) -File $zip
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ine $entry.Groups[1].Value) { throw 'SHA256 Node.js khong khop; chua giai nen.' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $unpacked = Join-Path $work 'unpacked'
    [IO.Compression.ZipFile]::ExtractToDirectory($zip,$unpacked)
    $source = Join-Path $unpacked ('node-' + $version + '-win-x64')
    $file = Join-Path $source 'node.exe'
    if (-not (Test-Path -LiteralPath $file -PathType Leaf) -or (Get-SetupNodeVersion $file) -ne $version) { throw 'Node.js sau giai nen khong chay dung phien ban.' }
    $parent = Join-Path $Root 'nodejs'
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
    $destination = Join-Path $parent ('node-' + $version + '-' + [guid]::NewGuid().ToString('N').Substring(0,8))
    Move-Item -LiteralPath $source -Destination $destination
    Add-SetupMachinePath $destination
    return (Join-Path $destination 'node.exe')
}

function Get-SetupChromeArchiveMetadata {
    param([string]$Url)
    if ($Url -notmatch '^https://storage\.googleapis\.com/chrome-for-testing-public/\d+\.\d+\.\d+\.\d+/win64/chrome-win64\.zip$') {
        throw 'CHROME_METADATA_URL_INVALID'
    }
    $response = Invoke-WebRequest -UseBasicParsing -Method Head -Uri $Url -MaximumRedirection 0 -TimeoutSec 60
    $hashHeader = @($response.Headers['x-goog-hash']) -join ','
    $match = [regex]::Match($hashHeader,'(?:^|,)\s*md5=([A-Za-z0-9+/]+={0,2})(?:\s*,|$)')
    $base64 = if ($match.Success) { $match.Groups[1].Value } else { [string]$response.Headers['Content-MD5'] }
    try {
        $bytes = [Convert]::FromBase64String($base64)
        $size = [long]([string]$response.Headers['Content-Length'])
        if ($response.StatusCode -ne 200 -or $bytes.Length -ne 16 -or $size -le 0) { throw 'Invalid archive metadata' }
    } catch { throw 'CHROME_METADATA_MISSING: Google khong tra MD5/kich thuoc hop le; chua giai nen.' }
    return [pscustomobject]@{Url=$Url;MD5=([BitConverter]::ToString($bytes).Replace('-',''));Size=$size}
}

function Test-SetupChromeArchive {
    param([string]$File,$Metadata)
    if (-not (Test-Path -LiteralPath $File -PathType Leaf)) { return $false }
    if ((Get-Item -LiteralPath $File).Length -ne $Metadata.Size) { return $false }
    return ((Get-FileHash -LiteralPath $File -Algorithm MD5).Hash -ieq $Metadata.MD5)
}

function Get-SetupCachedChromeZip {
    param([string]$Root,$Metadata)
    if (-not (Test-Path -LiteralPath $Root -PathType Container)) { return $null }
    foreach ($dir in @(Get-ChildItem -LiteralPath $Root -Directory -Filter 'chrome-download-*' | Sort-Object LastWriteTime -Descending | Select-Object -First 10)) {
        $file = Join-Path $dir.FullName 'chrome-win64.zip'
        if (Test-SetupChromeArchive -File $file -Metadata $Metadata) { return $file }
    }
    return $null
}

function Test-SetupGoogleSignature {
    param([string]$File,[bool]$VerifiedGoogleArchive=$false)
    if (-not $VerifiedGoogleArchive) { throw 'CHROME_ARCHIVE_NOT_VERIFIED: Chua doi chieu ZIP voi Google.' }
    try { $signature = Get-AuthenticodeSignature -LiteralPath $File; $status = [string]$signature.Status }
    catch { $signature = $null; $status = 'UnknownError' }
    $publisher = if ($signature.SignerCertificate) { [string]$signature.SignerCertificate.Subject } else { $null }
    if ($status -eq 'Valid') {
        if ($publisher -notmatch '(^|[,;\r\n]\s*)O\s*=\s*"?Google (LLC|Inc\.?)"?\s*([,;\r\n]|$)') {
            throw ('CHROME_SIGNER_UNEXPECTED: Status=Valid; Publisher=' + $publisher)
        }
    } elseif ($status -notin @('NotSigned','NotTrusted','UnknownError')) {
        throw ('CHROME_SIGNATURE_REJECTED: Status=' + $status + '; Publisher=' + $publisher)
    }
    # CfT is distributed as a ZIP over Google's authenticated HTTPS endpoint.
    # Its server-provided digest and byte length are mandatory even if Windows
    # cannot establish Authenticode trust. Never ignore a PE HashMismatch.
    Write-Host ('Chrome ZIP: MD5/kich thuoc khop Google. Windows Authenticode: ' + $status)
    return [pscustomobject]@{Status=$status;Publisher=$publisher;GoogleArchiveVerified=$true}
}

function Install-SetupChrome {
    param([string]$Root)
    $manifest = (Get-SetupText 'https://raw.githubusercontent.com/GoogleChromeLabs/chrome-for-testing/gh-pages/last-known-good-versions-with-downloads.json') | ConvertFrom-Json
    $stable = $manifest.channels.Stable
    if ($stable.version -notmatch '^\d+\.\d+\.\d+\.\d+$') { throw 'Phien ban Chrome khong hop le.' }
    $entry = @($stable.downloads.chrome | Where-Object { $_.platform -eq 'win64' })
    $expected = 'https://storage.googleapis.com/chrome-for-testing-public/' + $stable.version + '/win64/chrome-win64.zip'
    if ($entry.Count -ne 1 -or $entry[0].url -cne $expected) { throw 'Link ZIP Chrome khong phai nguon Google du kien.' }
    $destination = Join-Path $env:ProgramFiles 'Google\Chrome\Application'
    if ((Test-Path -LiteralPath $destination) -and @(Get-ChildItem -LiteralPath $destination -Force).Count -gt 0) {
        throw 'Thu muc Chrome da co du lieu nhung thieu chrome.exe. Can kiem tra thu muc truoc khi giai nen.'
    }
    $metadata = Get-SetupChromeArchiveMetadata $expected
    $cachedZip = Get-SetupCachedChromeZip -Root $Root -Metadata $metadata
    $work = Join-Path $Root ('chrome-download-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $work -Force | Out-Null
    if ($cachedZip) { $zip = $cachedZip; Write-Host 'ZIP Chrome da tai van khop Google: dung lai, khong tai lai.' }
    else {
        $zip = Join-Path $work 'chrome-win64.zip'
        Save-SetupDownload -Url $expected -File $zip
    }
    if (-not (Test-SetupChromeArchive -File $zip -Metadata $metadata)) {
        throw 'CHROME_ZIP_HASH_OR_SIZE_MISMATCH: ZIP khong khop may chu Google; chua giai nen hay doi mat khau.'
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $unpacked = Join-Path $work 'unpacked'
    [IO.Compression.ZipFile]::ExtractToDirectory($zip,$unpacked)
    $source = Join-Path $unpacked 'chrome-win64'
    $file = Join-Path $source 'chrome.exe'
    if (-not (Test-Path -LiteralPath $file -PathType Leaf) -or -not (Test-Path -LiteralPath (Join-Path $source 'chrome.dll') -PathType Leaf)) {
        throw 'ZIP Chrome thieu tep; chua thay doi thu muc Chrome.'
    }
    $verification = Test-SetupGoogleSignature -File $file -VerifiedGoogleArchive $true
    [pscustomobject]@{Version=$stable.version;Source=$expected;ZipMD5=$metadata.MD5;ZipBytes=$metadata.Size;
        ArchiveVerified=$true;Authenticode=$verification} | ConvertTo-Json -Depth 4 |
        Set-Content -LiteralPath (Join-Path $work 'chrome-verification.json') -Encoding UTF8
    New-Item -ItemType Directory -Path (Split-Path $destination -Parent) -Force | Out-Null
    if (Test-Path -LiteralPath $destination) { Remove-Item -LiteralPath $destination }
    Move-Item -LiteralPath $source -Destination $destination
    return (Join-Path $destination 'chrome.exe')
}

function Invoke-SetupNodeChromeAdministrator {
    param([Security.SecureString]$Password)
    Assert-SetupEnvironment
    $account = Get-SetupAdministrator
    $node = Find-SetupNode
    $chrome = Find-SetupChrome
    $root = Join-Path $env:ProgramData 'PA1-Tools'
    if ($node) { Write-Host ('Da co Node.js 22+: bo qua tai/giai nen. ' + $node) }
    else { Write-Host 'Chua co Node.js 22+: tai va giai nen Node.js 24...'; $node = Install-SetupNode $root }
    if ($chrome) { Write-Host ('Da co Chrome: bo qua tai/giai nen. ' + $chrome) }
    else { Write-Host 'Chua co Chrome: tai va giai nen ZIP Chrome...'; $chrome = Install-SetupChrome $root }
    Set-LocalUser -SID $account.SID -Password $Password
    if ($account.Name -ine 'Administrator') { Rename-LocalUser -SID $account.SID -NewName 'Administrator' }
    if (-not $account.Enabled) { Enable-LocalUser -SID $account.SID }
    Write-Host 'XONG: tai khoan Windows cuc bo Administrator; mat khau da doi theo yeu cau.' -ForegroundColor Green
    Write-Host 'Phien RDP hien tai khong bi tu ngat. Lan dang nhap sau dung .\Administrator va mat khau moi.'
    Write-Host 'Neu vua them Node.js: dong va mo lai cua so chuong trinh PA1.'
}

Invoke-SetupNodeChromeAdministrator -Password $AdministratorPassword
