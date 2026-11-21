@echo off
setlocal
title OpencriptG Desktop
cd /d "%~dp0"

rem OpencriptG Desktop - lanzador.
rem Un archivo .bat no puede tener icono propio en Windows; por eso este lanzador
rem crea accesos directos "OpencriptG" con el icono real del software
rem (OpencriptG.ico): uno en esta carpeta y otro en el Escritorio.

if not exist "%~dp0OpencriptG-Desktop.exe" (
  echo No se encontro OpencriptG-Desktop.exe en esta carpeta:
  echo   %~dp0
  echo Manten este .bat junto al ejecutable.
  pause
  exit /b 1
)

set "OCG_ICON=%~dp0OpencriptG.ico"
if not exist "%OCG_ICON%" set "OCG_ICON=%~dp0web\OpencriptG.ico"

rem Los accesos directos se crean en segundo plano para que el programa arranque al instante.
start "" /b powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command ^
  "$ws = New-Object -ComObject WScript.Shell;" ^
  "$dirs = @('%~dp0', [Environment]::GetFolderPath('Desktop'));" ^
  "foreach ($d in $dirs) { if (-not $d) { continue }; $p = Join-Path $d 'OpencriptG.lnk'; if (Test-Path -LiteralPath $p) { continue };" ^
  "  $s = $ws.CreateShortcut($p); $s.TargetPath = '%~dp0INICIAR-OpencriptG.bat'; $s.WorkingDirectory = '%~dp0';" ^
  "  $s.IconLocation = '%OCG_ICON%,0'; $s.Description = 'OpencriptG Desktop - laboratorio criptografico local'; $s.Save() }" >nul 2>&1

echo.
echo  OpencriptG Desktop
echo  ------------------
echo  Iniciando el servidor local y la interfaz...
echo  Manten esta ventana abierta mientras usas el software.
echo  Para salir, cierra esta ventana.
echo  Si la ventana se queda en blanco o su titulo empieza por "Seleccionar", pulsa Esc.
echo.

"%~dp0OpencriptG-Desktop.exe"

echo.
echo OpencriptG se ha detenido.
pause
endlocal
