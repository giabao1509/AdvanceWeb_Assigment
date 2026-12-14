@echo off
setlocal
title briefly. - Block 09
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1" %*
if errorlevel 1 (
  echo Startup failed. Read the error above.
  pause
  exit /b 1
)
endlocal
