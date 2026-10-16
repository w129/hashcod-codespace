@echo off
cd /d "%~dp0"
echo Instalando la libreria de firma post-cuantica (solo hace falta una vez)...
where py >nul 2>nul && (py -m pip install --upgrade pqcrypto) || (python -m pip install --upgrade pqcrypto)
echo.
echo Si arriba no hay errores, sigue con 2-crear-claves.bat
pause
