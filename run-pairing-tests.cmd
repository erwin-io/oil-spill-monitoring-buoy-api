@echo off
setlocal
cd /d "%~dp0"
node scripts\run-pairing-tests.mjs
exit /b %ERRORLEVEL%
