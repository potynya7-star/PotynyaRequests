@echo off
setlocal
cd /d "%~dp0"

set EVENTSUB_ENABLED=false
set CHAT_ENABLED=true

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

if "%TWITCH_CHAT_CHANNEL%"=="" (
  if exist ".env" (
    for /f "usebackq tokens=1,* delims==" %%A in (`findstr /B /I "TWITCH_CHAT_CHANNEL=" ".env"`) do (
      set "TWITCH_CHAT_CHANNEL=%%B"
    )
  )
)

if "%TWITCH_CHAT_CHANNEL%"=="" (
  echo TWITCH_CHAT_CHANNEL is not set.
  set /p TWITCH_CHAT_CHANNEL=Enter channel login ^(without #^): 
)

if "%TWITCH_CHAT_CHANNEL%"=="" (
  echo Channel login is empty, cannot start chat mode.
  pause
  goto :end
)

echo Starting development server in chat mode...
echo EVENTSUB_ENABLED=%EVENTSUB_ENABLED%
echo CHAT_ENABLED=%CHAT_ENABLED%
echo TWITCH_CHAT_CHANNEL=%TWITCH_CHAT_CHANNEL%
npm run dev
if errorlevel 1 (
  echo.
  echo Server failed to start.
  pause
)

:end
endlocal
