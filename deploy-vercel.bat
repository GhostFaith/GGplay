@echo off
setlocal
title Deploy GGplay to Vercel

echo =======================================================
echo   Deploying GGplay Stremio Addon to Vercel
echo =======================================================

:: Ensure NodeJS is in PATH
if exist "%USERPROFILE%\AppData\Local\Programs\NodeJS\node.exe" (
    set "PATH=%USERPROFILE%\AppData\Local\Programs\NodeJS;%PATH%"
)

echo Starting Vercel deployment...
echo (If this is your first time, Vercel will ask you to log in in your browser)
echo.

npx --yes vercel

echo.
echo =======================================================
echo To deploy to production, run: npx vercel --prod
echo =======================================================
pause
