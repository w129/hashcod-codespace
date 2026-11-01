# Hashcod — desinstalar el servidor de este equipo (Windows):
#   irm "https://hashcodcodespace.dev/servidor/desinstalar.ps1" | iex
# Detiene el agente, quita el arranque automatico, olvida el token y borra %LOCALAPPDATA%\Hashcod\servidor.
# El servidor sigue apareciendo en tu cuenta hasta que lo elimines en «Mis servidores».
function Uninstall-HashcodServer {
  $ErrorActionPreference = 'Continue'
  $Dir = Join-Path $env:LOCALAPPDATA 'Hashcod\servidor'
  $agentJs = Join-Path $Dir 'agent\agent.js'
  Write-Host 'Hashcod - Desinstalar el servidor de este equipo'
  $lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'Hashcod servidor.lnk'
  if (Test-Path $lnk) { Remove-Item $lnk -Force }
  $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($agentJs) }
  foreach ($p in $procs) {
    Get-CimInstance Win32_Process -Filter "ParentProcessId=$($p.ProcessId)" -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
  }
  Start-Sleep -Seconds 1
  $config = Join-Path $env:USERPROFILE '.hashcod\server.json'
  if (Test-Path $config) { Remove-Item $config -Force }
  if (Test-Path $Dir) { Remove-Item $Dir -Recurse -Force -ErrorAction SilentlyContinue }
  Write-Host 'Listo: el agente se detuvo y se borro de este equipo.' -ForegroundColor Green
  Write-Host 'Si quieres, elimina tambien el servidor en «Mis servidores» en la plataforma.'
}
Uninstall-HashcodServer
