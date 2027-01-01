@echo off
title Three heroes
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is missing. It is free at nodejs.org. & pause & exit /b 1)
node local.mjs --home --open
if errorlevel 1 pause
