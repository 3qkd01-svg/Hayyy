@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Can cai Node.js 22+ va Edge/Chrome.
  pause
  exit /b 1
)
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)"
if errorlevel 1 (
  echo Can Node.js 22+.
  pause
  exit /b 1
)
call npm ci --ignore-scripts --no-audit --no-fund --cache "%~dp0.npm-cache"
if errorlevel 1 (
  echo Khong cai duoc thu vien. Kiem tra mang npm.
  pause
  exit /b 1
)
node "%~dp0cli.mjs"
pause
