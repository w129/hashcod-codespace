@echo off
cd /d "%~dp0"
where py >nul 2>nul && (py hashcod_admin_signer.py sign) || (python hashcod_admin_signer.py sign)
echo.
pause
