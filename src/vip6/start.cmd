@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
set "VIP6_RUNTIME=%LOCALAPPDATA%\MO5Runtime\node-v22.21.1-win-x64"
set "VIP6_NODE=%VIP6_RUNTIME%\node.exe"
if not exist "%VIP6_NODE%" goto setup
"%VIP6_NODE%" "%~dp0npm-health.cjs" "%VIP6_RUNTIME%" >nul 2>nul
if errorlevel 1 goto setup
goto dependencies
:setup
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-runtime.ps1" -AppDirectory "%~dp0." -SkipLaunch
if errorlevel 1 goto failed
:dependencies
"%VIP6_NODE%" -e "try {process.exit(require('./node_modules/playwright-core/package.json').version === '1.63.0' ? 0 : 1)} catch {process.exit(1)}"
if errorlevel 1 "%VIP6_NODE%" "%VIP6_RUNTIME%\node_modules\npm\bin\npm-cli.js" ci --ignore-scripts --no-audit --no-fund --cache "%LOCALAPPDATA%\MO5Runtime\npm-cache"
if errorlevel 1 goto failed
"%VIP6_NODE%" "%~dp0cli.mjs" %*
pause
exit /b %errorlevel%
:failed
echo Chua chuan bi duoc Node/Playwright. Doc ma loi phia tren.
pause
exit /b 1
