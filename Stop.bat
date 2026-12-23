@echo off
setlocal
cd /d "%~dp0"
"%~dp0runtime\python\python.exe" "%~dp0launcher.py" stop
set "VENUE_EXIT=%ERRORLEVEL%"
if not "%VENUE_EXIT%"=="0" pause
exit /b %VENUE_EXIT%
