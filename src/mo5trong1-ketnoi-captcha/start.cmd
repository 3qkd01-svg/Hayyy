@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
if exist "%~dp0private\runtime\node-v22.21.1-win-x64\node.exe" set "PATH=%~dp0private\runtime\node-v22.21.1-win-x64;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo Can Node.js 22+ va Google Chrome.
  pause
  exit /b 1
)
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)"
if errorlevel 1 (
  echo Can Node.js 22+.
  pause
  exit /b 1
)
node -e "try {process.exit(require('./node_modules/playwright-core/package.json').version === '1.63.0' && require('./node_modules/@huggingface/transformers/package.json').version === '3.8.1' && require('./node_modules/sharp/package.json').version === '0.34.5' ? 0 : 1)} catch {process.exit(1)}"
if errorlevel 1 call npm ci --ignore-scripts --no-audit --no-fund --cache "%~dp0.npm-cache"
if errorlevel 1 (
  echo Khong cai duoc thu vien. Kiem tra mang npm.
  pause
  exit /b 1
)
node "%~dp0cli.mjs"
pause
