@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required. Install Node 26+ and try again.
  exit /b 1
)
set "HARBOR_REQUIRE_LAN=1"
echo Restarting Harbor in LAN mode...
echo After Harbor starts, open the http:// address in the "Harbor listening on" line.
echo If you need this computer's IPv4 address, run ipconfig and look for IPv4 Address.
echo.
call "%~dp0restart-lan.cmd" %*
exit /b %errorlevel%
