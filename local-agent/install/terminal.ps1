# Hashcod — terminal local para Windows (PowerShell 5.1 o superior). La usan «Ubuntu» y Hashcod Bash › «Terminal: este equipo».
# Se ejecuta pegando en PowerShell (la plataforma lo sirve con su dirección ya puesta):
#   irm "https://hashcodcodespace.dev/servidor/terminal.ps1" | iex
# Qué hace (sin permisos de administrador): Node.js portátil si falta (con su huella SHA-256), descarga la terminal local de
# Hashcod desde la plataforma, instala sus dependencias y la deja abierta EN ESTA VENTANA: aquí te preguntará si permites que
# la plataforma abra una terminal en este equipo. Solo escucha en 127.0.0.1. Para cerrarla: Ctrl+C o cerrar la ventana.
# Todo queda en %LOCALAPPDATA%\Hashcod\terminal (bórrala para quitarla).

function Start-HashcodTerminal {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

  $Platform = '__PLATFORM__'
  $Dir = Join-Path $env:LOCALAPPDATA 'Hashcod\terminal'
  $AgentDir = Join-Path $Dir 'agent'
  $Files = @('agent.js', 'node-link.js', 'terminal-server.js', 'gateway.js', 'tunnel.js', 'package.json', 'package-lock.json')

  function Step($text) { Write-Host ''; Write-Host $text -ForegroundColor Cyan }
  function Download($url, $out) { Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing }

  Write-Host ''
  Write-Host 'Hashcod - Terminal local' -ForegroundColor White
  Write-Host "Plataforma: $Platform"
  New-Item -ItemType Directory -Force -Path $Dir, $AgentDir | Out-Null

  # ---- 1. Node.js (and its npm)
  Step '1/3 Node.js'
  $Node = $null
  $found = Get-Command node -ErrorAction SilentlyContinue
  if ($found) {
    try { if ([int](& $found.Source -p "process.versions.node.split('.')[0]") -ge 18) { $Node = $found.Source } } catch { }
  }
  $portable = Join-Path $Dir 'node\node.exe'
  if (-not $Node -and (Test-Path $portable)) { $Node = $portable }
  if (-not $Node) {
    $arch = $env:PROCESSOR_ARCHITECTURE
    if ($env:PROCESSOR_ARCHITEW6432) { $arch = $env:PROCESSOR_ARCHITEW6432 }
    $narch = 'x64'; if ($arch -eq 'ARM64') { $narch = 'arm64' }
    $release = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -UseBasicParsing | Where-Object { $_.lts } | Select-Object -First 1
    $ver = $release.version
    $file = "node-$ver-win-$narch.zip"
    Write-Host "Descargando Node.js $ver (portatil)..."
    $zip = Join-Path $Dir $file
    Download "https://nodejs.org/dist/$ver/$file" $zip
    $sums = (Invoke-WebRequest -Uri "https://nodejs.org/dist/$ver/SHASUMS256.txt" -UseBasicParsing).Content -split "`n"
    $want = ($sums | Where-Object { $_ -match ("\s" + [regex]::Escape($file) + "$") } | Select-Object -First 1) -replace '\s.*$', ''
    $got = (Get-FileHash -Algorithm SHA256 -Path $zip).Hash.ToLower()
    if (-not $want -or $got -ne $want.Trim().ToLower()) { Remove-Item $zip -Force; throw 'La descarga de Node.js no coincide con su huella SHA-256.' }
    $tmp = Join-Path $Dir 'node-tmp'
    if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
    Expand-Archive -Path $zip -DestinationPath $tmp -Force
    $inner = Get-ChildItem $tmp -Directory | Select-Object -First 1
    $nodeDir = Join-Path $Dir 'node'
    if (Test-Path $nodeDir) { Remove-Item $nodeDir -Recurse -Force }
    Move-Item $inner.FullName $nodeDir
    Remove-Item $tmp -Recurse -Force; Remove-Item $zip -Force
    $Node = $portable
  }
  $Npm = Join-Path (Split-Path $Node) 'npm.cmd'
  if (-not (Test-Path $Npm)) { $n = Get-Command npm.cmd -ErrorAction SilentlyContinue; if ($n) { $Npm = $n.Source } else { throw 'No se encontro npm junto a Node.js.' } }
  Write-Host ("Node.js: " + (& $Node --version))

  # ---- 2. The terminal agent (from the platform itself) and its dependencies (ws; node-pty for a real TTY)
  Step '2/3 Terminal local de Hashcod'
  foreach ($f in $Files) { Download "$Platform/servidor/agente/$f" (Join-Path $AgentDir $f) }
  & $Node --check (Join-Path $AgentDir 'agent.js')
  if ($LASTEXITCODE -ne 0) { throw 'La terminal descargada no es valida.' }
  Push-Location $AgentDir
  try {
    & $Npm ci --omit=dev --no-audit --no-fund --loglevel=error
    if ($LASTEXITCODE -ne 0) { Write-Host 'Reintentando sin el TTY completo (node-pty)...'; & $Npm ci --omit=dev --omit=optional --no-audit --no-fund --loglevel=error }
    if ($LASTEXITCODE -ne 0) { throw 'No se pudieron instalar las dependencias de la terminal.' }
  } finally { Pop-Location }

  # ---- 3. Run it here, in this window: the approval question appears here
  Step '3/3 En marcha'
  Write-Host 'Deja esta ventana abierta. Vuelve a la plataforma y pulsa «Buscar de nuevo».' -ForegroundColor Green
  Write-Host 'Cuando aqui pregunte si permites la conexion, escribe s y pulsa Intro.'
  Write-Host 'La proxima vez basta con volver a pegar el mismo comando.'
  & $Node (Join-Path $AgentDir 'agent.js') --origin $Platform --terminal-only
}

try { Start-HashcodTerminal }
catch { Write-Host ''; Write-Host ("Error: " + $_.Exception.Message) -ForegroundColor Red; Write-Host 'Si no se resuelve, haz una captura de esta ventana y enviala.' }
