@echo off
rem yt-dlp and ytmusicapi break when YouTube changes; updating them fixes most "download failed" and album search errors. Restart Blackcoat afterwards.
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Run setup.bat first.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" -m pip install --upgrade yt-dlp ytmusicapi
pause
