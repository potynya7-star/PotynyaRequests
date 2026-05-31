@echo off
setlocal
cd /d "%~dp0"

echo Building project...
call npm run build
if errorlevel 1 goto :end

echo Starting production server...
call npm run start

:end
endlocal
