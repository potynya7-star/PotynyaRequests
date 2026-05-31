@echo off
setlocal
cd /d "%~dp0"

set "LISTEN_PID="
for /f "tokens=5" %%P in ('netstat -ano ^| findstr /R /C:":8787 .*LISTENING"') do set "LISTEN_PID=%%P"
if not "%LISTEN_PID%"=="" (
	echo Port 8787 is in use by PID %LISTEN_PID%. Closing previous process...
	taskkill /PID %LISTEN_PID% /F >nul 2>&1
	if errorlevel 1 (
		echo Failed to stop PID %LISTEN_PID%.
		echo Close it manually and run this file again.
		pause
		goto :end
	)
)

echo Starting development server...
npm run dev
if errorlevel 1 (
	echo.
	echo Server failed to start.
	pause
)

:end
endlocal
