@echo off
rem KRONOS (kronos.abj) day book on 127.0.0.1:43350
rem Opens in the ROM DECK Deck Host when it sits beside this ROM in a Pocket ROM
rem collection; otherwise starts standalone and opens in your browser.
setlocal
set ABUJO_PORT=43350
rem Windows lets a second python bind a port that is already listening, so never start a twin.
netstat -ano -p tcp | findstr /R /C:":%ABUJO_PORT% .*LISTENING" >nul && (
  echo KRONOS: port %ABUJO_PORT% already has a listener, not starting a second one.
  exit /b 0
)
cd /d "%~dp0"
python run-in-deck-host.py %*
if errorlevel 1 pause
