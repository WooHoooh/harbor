@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required. Install Node 26+ and try again.
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\restart-harbor.ps1" %*
echo.
echo Harbor has stopped. Press any key to close this window.
pause >nul
