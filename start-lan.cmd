@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required. Install Node 26+ and try again.
  exit /b 1
)
echo Starting ONE Harbor instance in LAN mode ^(this computer and local network^).
echo Only one Harbor at a time. To replace a running instance, run harbor-lan.bat or restart-lan.cmd.
set "HARBOR_HOST=0.0.0.0"
set "HARBOR_REQUIRE_LAN=1"
node server.mjs
if errorlevel 1 (
  echo.
  echo Harbor did not start. Read the message above.
  pause
)
