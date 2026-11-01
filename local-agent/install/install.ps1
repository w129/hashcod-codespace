# Hashcod — instalador del servidor para Windows (PowerShell 5.1 o superior). La plataforma lo sirve con la dirección y
# el código ya puestos; se ejecuta con el archivo «Instalar-servidor-Hashcod.cmd» o pegando en PowerShell:
#   irm "https://hashcodcodespace.dev/servidor/instalar.ps1?code=HCN-XXXX-XXXX" | iex
# Qué hace (sin permisos de administrador): Node.js portátil si falta (con su huella SHA-256), cloudflared, el agente de
# Hashcod, vincula ESTE equipo (preguntando antes) y lo deja arrancando solo al iniciar sesión, en segundo plano.
# Todo queda en %LOCALAPPDATA%\Hashcod\servidor. Para quitarlo: irm "https://hashcodcodespace.dev/servidor/desinstalar.ps1" | iex

function Install-HashcodServer {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

  $Platform = '__PLATFORM__'
  $Code = '__CODE__'
  $Dir = Join-Path $env:LOCALAPPDATA 'Hashcod\servidor'
  $AgentDir = Join-Path $Dir 'agent'
  $BinDir = Join-Path $Dir 'bin'
  $Config = Join-Path $env:USERPROFILE '.hashcod\server.json'
  $Files = @('agent.js', 'node-link.js', 'gateway.js', 'tunnel.js', 'package.json')

  function Step($text) { Write-Host ''; Write-Host $text -ForegroundColor Cyan }
  function Download($url, $out) { Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing }

  Write-Host ''
  Write-Host 'Hashcod - Instalador del servidor' -ForegroundColor White
  Write-Host "Plataforma: $Platform"
  New-Item -ItemType Directory -Force -Path $Dir, $AgentDir, $BinDir | Out-Null

  # ---- 1. Node.js
  Step '1/5 Node.js'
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
  Write-Host ("Node.js: " + (& $Node --version))

  # ---- 2. cloudflared
  Step '2/5 cloudflared'
  $Cf = $null
  $cfFound = Get-Command cloudflared -ErrorAction SilentlyContinue
  $cfLocal = Join-Path $BinDir 'cloudflared.exe'
  if ($cfFound) { $Cf = $cfFound.Source }
  elseif (Test-Path $cfLocal) { $Cf = $cfLocal }
  else {
    Write-Host 'Descargando cloudflared...'
    Download 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' $cfLocal
    $Cf = $cfLocal
  }
  Write-Host "cloudflared: $Cf"

  # ---- 3. Agent (from the platform itself); stop an earlier copy first
  Step '3/5 Agente de Hashcod'
  $agentJs = Join-Path $AgentDir 'agent.js'
  $old = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($agentJs) }
  foreach ($p in $old) {
    Get-CimInstance Win32_Process -Filter "ParentProcessId=$($p.ProcessId)" -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
  }
  foreach ($f in $Files) { Download "$Platform/servidor/agente/$f" (Join-Path $AgentDir $f) }
  & $Node --check $agentJs
  if ($LASTEXITCODE -ne 0) { throw 'El agente descargado no es valido.' }

  # ---- 4. Link this machine (asked here, in this window)
  Step '4/5 Vincular este equipo'
  $linked = $false
  if (Test-Path $Config) {
    try { $linked = ((Get-Content $Config -Raw | ConvertFrom-Json).platform -eq $Platform) } catch { $linked = $false }
  }
  if ($linked) {
    Write-Host 'Este equipo ya estaba vinculado a tu cuenta: se actualiza el agente (el codigo no se usa).'
  } else {
    if (-not $Code) { throw 'Falta el codigo de vinculacion. Genera uno en «Mis servidores».' }
    & $Node $agentJs --origin $Platform --connect $Code --server-only --link-only
    if ($LASTEXITCODE -ne 0) { throw 'No se vinculo el equipo.' }
  }

  # ---- 5. Start now and at every sign-in, hidden
  Step '5/5 Arranque automatico'
  $runner = Join-Path $Dir 'iniciar.ps1'
  $log = Join-Path $Dir 'agente.log'
  $lines = @(
    '# Starts the Hashcod server agent (written by the installer).',
    "`$env:HASHCOD_CLOUDFLARED = '$($Cf -replace "'", "''")'",
    "`$log = '$($log -replace "'", "''")'",
    'if ((Test-Path $log) -and ((Get-Item $log).Length -gt 1MB)) { Move-Item $log "$log.old" -Force }',
    "& '$($Node -replace "'", "''")' '$($agentJs -replace "'", "''")' --origin '$Platform' --server-only *>> `$log"
  )
  Set-Content -Path $runner -Value $lines -Encoding UTF8
  $psExe = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $runArgs = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$runner`""
  $startup = [Environment]::GetFolderPath('Startup')
  $shell = New-Object -ComObject WScript.Shell
  $lnk = $shell.CreateShortcut((Join-Path $startup 'Hashcod servidor.lnk'))
  $lnk.TargetPath = $psExe
  $lnk.Arguments = $runArgs
  $lnk.WorkingDirectory = $Dir
  $lnk.WindowStyle = 7
  $lnk.Description = 'Servidor de Hashcod'
  $lnk.Save()
  Start-Process -FilePath $psExe -ArgumentList $runArgs -WindowStyle Hidden
  Write-Host 'Arranca solo al iniciar sesion en Windows.'

  Start-Sleep -Seconds 6
  Write-Host ''
  Write-Host 'Listo. Tu servidor de Hashcod esta en marcha en segundo plano.' -ForegroundColor Green
  Write-Host 'Abre «Mis servidores» en la plataforma, elige el puerto de tu app y publicala.'
  Write-Host "Registro del agente: $log"
  if (Test-Path $log) { Write-Host ''; Get-Content $log -Tail 4 }
}

try { Install-HashcodServer }
catch { Write-Host ''; Write-Host ("Error: " + $_.Exception.Message) -ForegroundColor Red; Write-Host 'Si no se resuelve, haz una captura de esta ventana y envíala.' }
