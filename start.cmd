@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 18.17 or newer is required: https://nodejs.org/
  pause
  exit /b 1
)

node server.js
if errorlevel 1 (
  echo.
  echo Server exited with an error. See the message above.
  pause
)

endlocal
