@echo off
rem Debug launch: server in this console window with auto-reload, no tray icon. Close the window to stop it.
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" (
  set "PATH=%~dp0.venv\Scripts;%PATH%"
  ".venv\Scripts\python.exe" -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8005
) else (
  python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8005
)
pause
