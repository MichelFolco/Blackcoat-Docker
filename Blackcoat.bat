@echo off
rem Starts Blackcoat in the system tray: no console window, opens the app in the browser when ready.
rem Uses the .venv made by setup.bat; without one it falls back to the Python on PATH.
cd /d "%~dp0"
if exist ".venv\Scripts\pythonw.exe" (
  set "PATH=%~dp0.venv\Scripts;%PATH%"
  start "" ".venv\Scripts\pythonw.exe" tray_launcher.py --open
  exit /b 0
)
where pythonw >nul 2>nul
if %errorlevel%==0 (
  start "" pythonw tray_launcher.py --open
  exit /b 0
)
where python >nul 2>nul
if %errorlevel%==0 (
  start "" /min python tray_launcher.py --open
  exit /b 0
)
echo Blackcoat is not set up yet. Run setup.bat first.
pause
