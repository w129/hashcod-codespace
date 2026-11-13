# Comprueba que JupyterLab ve Container Network Studio (jupyter labextension list: enabled OK).
#   powershell -ExecutionPolicy Bypass -File scripts\verify-installation.ps1 [-Python C:\ruta\a\python.exe]
param([string]$Python = "python")
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
& $Python "$here\install.py" --check
exit $LASTEXITCODE
