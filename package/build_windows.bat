@echo off
REM Build a standalone WLI Studio.exe (no Python needed to RUN it).
REM Run this ON a Windows machine that has Python 3 installed.
REM   1) pip install pyinstaller
REM   2) double-click this file (or run it in a terminal)
REM Output: package\dist\WLI Studio.exe   (single file; double-click to launch)

cd /d "%~dp0.."

where py >nul 2>nul
if %errorlevel%==0 (set PY=py -3) else (set PY=python)

%PY% -m PyInstaller --noconfirm --clean ^
  --name "WLI Studio" ^
  --onefile ^
  --distpath "package\dist" --workpath "package\build" --specpath "package" ^
  --add-data "web;web" ^
  --add-data "profiles.json;." ^
  --add-data "engine;engine" ^
  --collect-submodules engine ^
  --runtime-tmpdir . ^
  bootstrap.py

echo.
echo Built: package\dist\WLI Studio.exe
pause
