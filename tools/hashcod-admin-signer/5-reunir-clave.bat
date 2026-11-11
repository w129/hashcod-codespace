@echo off
cd /d "%~dp0"
echo Pon 2 archivos parte-N.txt en esta carpeta para recuperar mi-clave-secreta.txt.
echo.
where py >nul 2>nul
if %errorlevel%==0 (
  py hashcod_admin_shamir.py combine
) else (
  python hashcod_admin_shamir.py combine
)
echo.
pause
