@echo off
cd /d "%~dp0"
set PY_CMD=python
where python >nul 2>&1
if errorlevel 1 (
  if exist "C:\Program Files\Python315\python.exe" (
    set "PY_CMD=C:\Program Files\Python315\python.exe"
  )
)
start "StudySpace Server" /min "%PY_CMD%" server.py
timeout /t 1 /nobreak >nul
start "" "http://127.0.0.1:8000/login.html"
