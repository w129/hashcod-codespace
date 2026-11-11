@echo off
cd /d "%~dp0"
echo Parte tu clave secreta en 3 partes. Con 2 se recupera; con 1 sola no se obtiene nada.
echo.
where py >nul 2>nul
if %errorlevel%==0 (
  py hashcod_admin_shamir.py split
) else (
  python hashcod_admin_shamir.py split
)
echo.
pause
