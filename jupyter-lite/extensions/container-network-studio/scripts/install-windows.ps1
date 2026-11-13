# Container Network Studio — instalador para Windows. Usa el Python donde ya está tu JupyterLab 4 (no instala Docker, no descarga nada,
# no recompila JupyterLab, no pide permisos de administrador, no instala controladores de red). Si la misma versión ya está
# instalada, no hace nada. Tus ajustes, notebooks y proyectos no se tocan. Sin Docker Desktop: el modo local (diseño, validación,
# simulación y exportación) funciona completo en Windows.
#   powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1 [-Python C:\ruta\a\python.exe]
param([string]$Python = "")
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $Python) {
  foreach ($candidate in @("$env:VIRTUAL_ENV\Scripts\python.exe", ".venv\Scripts\python.exe", "python", "py")) {
    if ($candidate -and (Get-Command $candidate -ErrorAction SilentlyContinue)) {
      & $candidate -c "import jupyterlab" 2>$null
      if ($LASTEXITCODE -eq 0) { $Python = $candidate; break }
    }
  }
}
if (-not $Python) { Write-Error "No se encontró un Python con JupyterLab 4. Pásalo con -Python C:\ruta\python.exe"; exit 2 }
& $Python "$here\install.py" --source "$here\..\labextension" --manifest "$here\..\install-manifest.json"
exit $LASTEXITCODE
