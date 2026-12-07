[CmdletBinding()]
param([string]$RepositoryRoot = (Split-Path -Parent $PSScriptRoot))

$ErrorActionPreference = 'Stop'
$sourceRoot = Join-Path $RepositoryRoot 'src/mo5chap2'
$launcherPath = Join-Path $sourceRoot 'start.ps1'
$launcherText = [IO.File]::ReadAllText($launcherPath)
$parseTokens = $null
$parseErrors = $null
[void][System.Management.Automation.Language.Parser]::ParseFile($launcherPath, [ref]$parseTokens, [ref]$parseErrors)
if ($parseErrors.Count) { throw ($parseErrors | Out-String) }

function Assert-Test {
    param([bool]$Condition, [string]$Message)
    if (-not $Condition) { throw $Message }
}

foreach ($name in @('start.ps1', 'start.cmd', 'MO-NGAY.cmd', 'CHO-PHUT-55.cmd')) {
    $nonAscii = @([IO.File]::ReadAllBytes((Join-Path $sourceRoot $name)) | Where-Object { $_ -gt 127 })
    Assert-Test ($nonAscii.Count -eq 0) ($name + ' must remain ASCII for Windows PowerShell 5.1.')
}
foreach ($pair in @(@('start.cmd', 'menu'), @('MO-NGAY.cmd', 'now'), @('CHO-PHUT-55.cmd', 'schedule'))) {
    $commandText = [IO.File]::ReadAllText((Join-Path $sourceRoot $pair[0]))
    Assert-Test ($commandText.Contains('-Mode ' + $pair[1])) ($pair[0] + ' has the wrong mode.')
}

# Instrument native calls in a temporary copy, retaining launcher control flow.
# The mocks below never execute Node, npm, Chrome, or a network download.
$instrumented = $launcherText.Replace('& $NodePath', '& Invoke-MockNode $NodePath').Replace('& $nodeRuntime.Node', '& Invoke-MockNode $nodeRuntime.Node')
Assert-Test ($instrumented -ne $launcherText) 'Launcher native call instrumentation failed.'
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('mo5chap2-launcher-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testRoot -Force | Out-Null
$powerShell = Join-Path $PSHOME 'powershell.exe'
if (-not (Test-Path -LiteralPath $powerShell)) { $powerShell = Join-Path $PSHOME 'pwsh.exe' }
if (-not (Test-Path -LiteralPath $powerShell)) { $powerShell = Join-Path $PSHOME 'pwsh' }
$environmentNames = @('LOCALAPPDATA', 'MO5_LAUNCHER_TEST_FILE', 'MO5_LAUNCHER_TEST_MODE', 'MO5_LAUNCHER_TEST_SCENARIO', 'MO5_LAUNCHER_TEST_LOG', 'MO5_LAUNCHER_TEST_DOWNLOAD')
$previousEnvironment = @{}
foreach ($name in $environmentNames) { $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }

try {
    $wrapperPath = Join-Path $testRoot 'mock-runner.ps1'
    $wrapperText = @'
$ErrorActionPreference = 'Stop'
function Get-Command { return @() }
function Invoke-MockNode {
    $mockArgs = @($args)
    if ($mockArgs[1] -eq '-p') {
        $global:LASTEXITCODE = 0
        if ($env:MO5_LAUNCHER_TEST_SCENARIO -eq 'old-node') { return '21.0.0' }
        return '22.21.1'
    }
    if ($mockArgs.Count -gt 2 -and $mockArgs[2] -eq '--version') {
        if ($env:MO5_LAUNCHER_TEST_SCENARIO -eq 'broken-npm') {
            $global:LASTEXITCODE = 1
            return
        }
        $global:LASTEXITCODE = 0
        return '10.9.4'
    }
    [IO.File]::AppendAllText($env:MO5_LAUNCHER_TEST_LOG, (ConvertTo-Json -InputObject $mockArgs -Compress) + "`n")
    $global:LASTEXITCODE = 0
}
function Invoke-WebRequest {
    param([switch]$UseBasicParsing, [string]$Uri, [string]$OutFile, [int]$TimeoutSec)
    [IO.File]::WriteAllText($env:MO5_LAUNCHER_TEST_DOWNLOAD, $Uri)
    [IO.File]::WriteAllText($OutFile, 'corrupt mock archive')
}
function Expand-Archive { throw 'Unverified archive must never be expanded.' }
& $env:MO5_LAUNCHER_TEST_FILE -Mode $env:MO5_LAUNCHER_TEST_MODE
exit $LASTEXITCODE
'@
    [IO.File]::WriteAllText($wrapperPath, $wrapperText)

    foreach ($case in @(
        @{Name = 'menu'; Mode = 'menu'; Dependency = $true; Scenario = 'healthy'},
        @{Name = 'now'; Mode = 'now'; Dependency = $true; Scenario = 'healthy'},
        @{Name = 'schedule'; Mode = 'schedule'; Dependency = $false; Scenario = 'healthy'},
        @{Name = 'invalid-mode'; Mode = 'invalid'; Dependency = $true; Scenario = 'healthy'},
        @{Name = 'missing-node'; Mode = 'now'; Dependency = $true; Scenario = 'no-node'},
        @{Name = 'old-node'; Mode = 'now'; Dependency = $true; Scenario = 'old-node'},
        @{Name = 'broken-npm'; Mode = 'now'; Dependency = $true; Scenario = 'broken-npm'}
    )) {
        $caseRoot = Join-Path $testRoot $case.Name
        $appFolder = Join-Path $caseRoot 'app with spaces'
        $localData = Join-Path $caseRoot 'local app data'
        New-Item -ItemType Directory -Path $appFolder -Force | Out-Null
        New-Item -ItemType Directory -Path $localData -Force | Out-Null
        $copyPath = Join-Path $appFolder 'start.ps1'
        [IO.File]::WriteAllText($copyPath, $instrumented)
        [IO.File]::WriteAllText((Join-Path $appFolder 'cli.mjs'), '// fixture only')
        if ($case.Dependency) {
            $dependencyFolder = Join-Path $appFolder 'node_modules/playwright-core'
            New-Item -ItemType Directory -Path $dependencyFolder -Force | Out-Null
            [IO.File]::WriteAllText((Join-Path $dependencyFolder 'package.json'), '{}')
        }
        if ($case.Scenario -ne 'no-node') {
            $nodeFolder = Join-Path $localData 'MO5Chap2Runtime/node-v22.21.1-win-x64'
            $npmFolder = Join-Path $nodeFolder 'node_modules/npm/bin'
            New-Item -ItemType Directory -Path $npmFolder -Force | Out-Null
            [IO.File]::WriteAllText((Join-Path $nodeFolder 'node.exe'), 'mock only')
            [IO.File]::WriteAllText((Join-Path $npmFolder 'npm-cli.js'), '// mock only')
        }
        $env:LOCALAPPDATA = $localData
        $env:MO5_LAUNCHER_TEST_FILE = $copyPath
        $env:MO5_LAUNCHER_TEST_MODE = $case.Mode
        $env:MO5_LAUNCHER_TEST_SCENARIO = $case.Scenario
        $env:MO5_LAUNCHER_TEST_LOG = Join-Path $caseRoot 'calls.jsonl'
        $env:MO5_LAUNCHER_TEST_DOWNLOAD = Join-Path $caseRoot 'download-url.txt'
        $previousPreference = $ErrorActionPreference
        try {
            # Windows PowerShell 5.1 turns native stderr into ErrorRecord objects.
            $ErrorActionPreference = 'Continue'
            $output = & $powerShell -NoLogo -NoProfile -ExecutionPolicy Bypass -File $wrapperPath 2>&1
            $status = $LASTEXITCODE
        }
        finally { $ErrorActionPreference = $previousPreference }

        if ($case.Name -eq 'invalid-mode') {
            Assert-Test ($status -ne 0) 'Invalid mode was accepted.'
        }
        elseif ($case.Scenario -ne 'healthy') {
            Assert-Test ($status -ne 0) ($case.Name + ': corrupt archive was accepted.')
            Assert-Test (($output | Out-String).Contains('SHA256')) ($case.Name + ': SHA256 error missing.')
            $downloadUrl = [IO.File]::ReadAllText($env:MO5_LAUNCHER_TEST_DOWNLOAD)
            Assert-Test ($downloadUrl -eq 'https://nodejs.org/dist/v22.21.1/node-v22.21.1-win-x64.zip') 'Wrong fallback URL.'
            $leftovers = @(Get-ChildItem -LiteralPath (Join-Path $localData 'MO5Chap2Runtime') -Filter '*.zip')
            Assert-Test ($leftovers.Count -eq 0) 'Rejected archive was not cleaned up.'
            Assert-Test (-not (Test-Path -LiteralPath $env:MO5_LAUNCHER_TEST_LOG)) 'Unhealthy Node launched the app.'
        }
        else {
            Assert-Test ($status -eq 0) ($case.Name + ': ' + ($output | Out-String))
            $calls = @([IO.File]::ReadAllLines($env:MO5_LAUNCHER_TEST_LOG))
            $expectedCalls = 1
            if (-not $case.Dependency) { $expectedCalls = 2 }
            Assert-Test ($calls.Count -eq $expectedCalls) ($case.Name + ': wrong npm/app call count.')
            $appCall = @($calls[-1] | ConvertFrom-Json)
            Assert-Test ($appCall[1] -eq (Join-Path $appFolder 'cli.mjs')) 'Wrong CLI target.'
            Assert-Test ($appCall[2] -eq '--mode' -and $appCall[3] -eq $case.Mode) 'Mode forwarding failed.'
            if (-not $case.Dependency) {
                $npmCall = @($calls[0] | ConvertFrom-Json)
                Assert-Test (($npmCall[2..4] -join ' ') -eq 'ci --no-audit --no-fund') 'Wrong dependency installation command.'
            }
            Assert-Test (-not (Test-Path -LiteralPath $env:MO5_LAUNCHER_TEST_DOWNLOAD)) 'Healthy Node triggered a download.'
        }
        Write-Output ($case.Name + ': passed')
    }
    Write-Output 'PowerShell syntax, ASCII launchers, CMD mappings, and seven isolated launcher cases passed.'
}
finally {
    foreach ($name in $environmentNames) { [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process') }
    Remove-Item -LiteralPath $testRoot -Recurse -Force
}
