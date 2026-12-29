@echo off
REM Double-click launcher for Windows. Starts WLI Studio and opens the browser.
REM Requires Python 3 installed (python.org). For a no-Python standalone .exe see package\build_windows.bat
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 server.py 8787 --open
) else (
  python server.py 8787 --open
)
pause
