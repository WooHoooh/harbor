@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required. Install Node 26+ and try again.
  exit /b 1
)
echo Starting ONE Harbor instance ^(this computer only: http://127.0.0.1:5573^).
echo Only one Harbor at a time. Run restart-lan.cmd to replace a running instance.
node server.mjs
if errorlevel 1 (
  echo.
  echo Harbor did not start. Read the message above.
  pause
)
