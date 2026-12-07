@echo off
rem Opens the AWS pages on this computer at http://localhost:8001 (PURPLE's preview uses 8000)
cd /d "%~dp0"
echo Serving AWS at http://localhost:8001/  (close this window to stop)
start "" "http://localhost:8001/"
python -m http.server 8001 || py -m http.server 8001
pause
