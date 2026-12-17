@echo off
rem Opens Chrome for the STS Dev sign-in (company PingOne / myapps since 2026-12-09), on debug port 9222 so the
rem automation can save the session. Same Chrome profile as the production sign-in (the passkey lives in Google Password Manager).
rem This window then saves the accounts by itself (save-dev-session.ts auto). Sign in the accounts one after another,
rem in any order (main, +1, +2, +3):
rem   sign in on myapps (username, password, passkey PIN), click the "Stock Transfer System - Dev" tile and wait until
rem   STS Dev shows its menu. The account is recognised by its roles, saved, and Chrome forgets it so the next one can sign in.
rem Close Chrome when all are saved: port 9222 is open only while it runs (this laptop only).
rem Check / keep the saved sessions warm later: npx tsx tests/data-setup/check-dev-sessions.ts [--every 30]

set "CHROME=C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" (
  echo Chrome was not found. Edit the CHROME path in this file.
  pause
  exit /b 1
)

start "" "%CHROME%" --remote-debugging-port=9222 --remote-allow-origins=http://127.0.0.1:9222 --user-data-dir="%USERPROFILE%\chrome-sts-prod" "https://myapps.aboitizpower.com/myapps/#"

cd /d "%~dp0"
call npx tsx tests/data-setup/save-dev-session.ts auto
pause
