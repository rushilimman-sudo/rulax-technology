@echo off
title Rulax Device Bridge
cd /d "%~dp0"
echo Starting Rulax Device Bridge...
node src\index.js
if errorlevel 1 (
  echo.
  echo Rulax Device Bridge stopped with an error. Ensure Node.js 18+ is installed.
  pause
)
