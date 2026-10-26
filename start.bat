@echo off
setlocal
title GGplay Stremio Addon

echo =======================================================
echo   Starting GGplay Stremio Addon (4K & 1080p HTTP)
echo =======================================================

:: Add local NodeJS path if not already in PATH
if exist "%USERPROFILE%\AppData\Local\Programs\NodeJS\node.exe" (
    set "PATH=%USERPROFILE%\AppData\Local\Programs\NodeJS;%PATH%"
)

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Node.js was not found in PATH or standard location.
    pause
    exit /b 1
)

:: Open the browser dashboard after 1 second
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:7000"

:: Start the server
node server.js

pause
