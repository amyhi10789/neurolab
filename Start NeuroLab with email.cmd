@echo off
cd /d "%~dp0"
".venv\Scripts\python.exe" start_mail.py
if errorlevel 1 pause
