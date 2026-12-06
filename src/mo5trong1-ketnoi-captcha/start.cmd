@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0disable-quickedit.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-runtime.ps1" -AppDirectory "%~dp0." -PrerequisitesOnly
if errorlevel 1 (
  echo Can sua Visual C++ Runtime. Mo PowerShell bang Run as administrator roi chay lai bo cai.
  pause
  exit /b 1
)
set "MO5_RUNTIME=%LOCALAPPDATA%\MO5Runtime\node-v22.21.1-win-x64"
set "MO5_NODE=%MO5_RUNTIME%\node.exe"
if not exist "%MO5_NODE%" goto setup
"%MO5_NODE%" "%~dp0npm-health.cjs" "%MO5_RUNTIME%" >nul 2>nul
if errorlevel 1 goto setup
goto dependencies
:setup
echo Chuan bi bo Node va npm day du. Khong dung lai npm thieu tep.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-runtime.ps1" -AppDirectory "%~dp0." -SkipLaunch
if errorlevel 1 (
  echo Khong chuan bi duoc Runtime. Xem thong bao loi phia tren.
  pause
  exit /b 1
)
:dependencies
"%MO5_NODE%" -e "try {process.exit(require('./node_modules/playwright-core/package.json').version === '1.63.0' && require('./node_modules/@huggingface/transformers/package.json').version === '3.8.1' && require('./node_modules/sharp/package.json').version === '0.34.5' ? 0 : 1)} catch {process.exit(1)}"
if errorlevel 1 "%MO5_NODE%" "%MO5_RUNTIME%\node_modules\npm\bin\npm-cli.js" ci --ignore-scripts --no-audit --no-fund --cache "%LOCALAPPDATA%\MO5Runtime\npm-cache"
if errorlevel 1 (
  echo npm ci khong thanh cong. Doc ma loi phia tren; khong mac dinh la loi mang.
  pause
  exit /b 1
)
if not defined MO5_VISION_BACKEND set "MO5_VISION_BACKEND=auto"
if /I "%MO5_VISION_BACKEND%"=="browser-wasm" goto application
"%MO5_NODE%" "%~dp0vision-native-probe.mjs" >nul 2>nul
if errorlevel 1 set "MO5_VISION_BACKEND=browser-wasm"
:application
echo Bo nhan dang: %MO5_VISION_BACKEND%
"%MO5_NODE%" "%~dp0cli.mjs"
pause
