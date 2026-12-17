@echo off
rem Opens Chrome for the STS production sign-in (own profile, debug port 9222 so Claude can attach after you sign in).
rem 1) 1st tab: sign in to Chrome / your Google account (needed once; the passkey lives in Google Password Manager).
rem 2) 2nd tab: myapps - username, biometrics, passkey PIN. Stop at the app list, then tell Claude "ready".
rem Close that Chrome window when done: port 9222 is open only while it runs (this laptop only).

set "CHROME=C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" (
  echo Chrome was not found. Edit the CHROME path in this file.
  pause
  exit /b 1
)

start "" "%CHROME%" --remote-debugging-port=9222 --remote-allow-origins=http://127.0.0.1:9222 --user-data-dir="%USERPROFILE%\chrome-sts-prod" "https://accounts.google.com/" "https://myapps.aboitizpower.com/myapps/#"
