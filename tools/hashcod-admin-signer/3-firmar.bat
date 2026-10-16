@echo off
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (
  py hashcod_admin_signer.py sign
) else (
  python hashcod_admin_signer.py sign
)
echo.
pause
