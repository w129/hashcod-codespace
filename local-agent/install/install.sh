#!/bin/sh
# Hashcod — instalador del servidor (Mac y Linux). Lo sirve la plataforma con la dirección y el código ya puestos:
#   curl -fsSL "https://hashcodcodespace.dev/servidor/instalar.sh?code=HCN-XXXX-XXXX" | sh
# Qué hace: Node.js portátil si falta (con su huella SHA-256), cloudflared, el agente de Hashcod, vincula ESTE equipo
# (preguntando aquí antes) y lo deja arrancando solo al iniciar sesión, en segundo plano. Todo en ~/.hashcod/servidor.
# Para quitarlo: curl -fsSL "https://hashcodcodespace.dev/servidor/desinstalar.sh" | sh
set -eu

PLATFORM='__PLATFORM__'
CODE='__CODE__'
DIR="$HOME/.hashcod/servidor"
CONFIG="$HOME/.hashcod/server.json"
FILES="agent.js node-link.js gateway.js tunnel.js package.json"

say() { printf '%s\n' "$*"; }
step() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31mError: %s\033[0m\n' "$*" >&2; exit 1; }
fetch() { curl -fsSL --retry 2 "$1" -o "$2" || fail "No se pudo descargar $1"; }
sha256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

say ''
say 'Hashcod · Instalador del servidor'
say "Plataforma: $PLATFORM"
command -v curl >/dev/null 2>&1 || fail 'Hace falta curl.'
mkdir -p "$DIR/agent" "$DIR/bin"

case "$(uname -s)" in Linux) OS=linux ;; Darwin) OS=darwin ;; *) fail "Sistema no soportado: $(uname -s)" ;; esac
case "$(uname -m)" in x86_64|amd64) NARCH=x64; CARCH=amd64 ;; aarch64|arm64) NARCH=arm64; CARCH=arm64 ;; *) fail "Procesador no soportado: $(uname -m)" ;; esac

step '1/5 Node.js'
NODE=''
if command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 18 ]; then NODE="$(command -v node)"; fi
if [ -z "$NODE" ] && [ -x "$DIR/node/bin/node" ]; then NODE="$DIR/node/bin/node"; fi
if [ -z "$NODE" ]; then
  VER="$(curl -fsSL https://nodejs.org/dist/index.json | tr '{' '\n' | grep '"lts":"' | head -n1 | sed 's/.*"version":"\([^"]*\)".*/\1/')"
  [ -n "$VER" ] || fail 'No se pudo consultar la versión de Node.js.'
  FILE="node-$VER-$OS-$NARCH.tar.gz"
  say "Descargando Node.js $VER (portátil)…"
  fetch "https://nodejs.org/dist/$VER/$FILE" "$DIR/$FILE"
  WANT="$(curl -fsSL "https://nodejs.org/dist/$VER/SHASUMS256.txt" | grep " $FILE\$" | cut -d' ' -f1)"
  [ -n "$WANT" ] && [ "$(sha256 "$DIR/$FILE")" = "$WANT" ] || { rm -f "$DIR/$FILE"; fail 'La descarga de Node.js no coincide con su huella SHA-256.'; }
  rm -rf "$DIR/node" && mkdir -p "$DIR/node" && tar xzf "$DIR/$FILE" -C "$DIR/node" --strip-components=1 && rm -f "$DIR/$FILE"
  NODE="$DIR/node/bin/node"
fi
say "Node.js: $("$NODE" --version)"

step '2/5 cloudflared'
CF=''
if command -v cloudflared >/dev/null 2>&1; then CF="$(command -v cloudflared)"
elif [ -x "$DIR/bin/cloudflared" ]; then CF="$DIR/bin/cloudflared"
elif [ "${HASHCOD_SKIP_CLOUDFLARED:-}" = 1 ]; then CF="$DIR/bin/cloudflared"
else
  say 'Descargando cloudflared…'
  BASE='https://github.com/cloudflare/cloudflared/releases/latest/download'
  if [ "$OS" = linux ]; then fetch "$BASE/cloudflared-linux-$CARCH" "$DIR/bin/cloudflared"
  else fetch "$BASE/cloudflared-darwin-$CARCH.tgz" "$DIR/bin/cloudflared.tgz" && tar xzf "$DIR/bin/cloudflared.tgz" -C "$DIR/bin" && rm -f "$DIR/bin/cloudflared.tgz"; fi
  chmod +x "$DIR/bin/cloudflared"
  CF="$DIR/bin/cloudflared"
fi
say "cloudflared: $CF"

step '3/5 Agente de Hashcod'
for f in $FILES; do fetch "$PLATFORM/servidor/agente/$f" "$DIR/agent/$f"; done
"$NODE" --check "$DIR/agent/agent.js" || fail 'El agente descargado no es válido.'
# An earlier copy of the agent may be running: stop it before starting the new one.
pkill -f "$DIR/agent/agent.js" >/dev/null 2>&1 || true

step '4/5 Vincular este equipo'
if [ -f "$CONFIG" ] && grep -q "\"platform\": \"$PLATFORM\"" "$CONFIG"; then
  say 'Este equipo ya estaba vinculado a tu cuenta: se actualiza el agente (el código no se usa).'
else
  [ -n "$CODE" ] || fail 'Falta el código de vinculación. Genera uno en «Mis servidores».'
  YES=''; [ "${HASHCOD_INSTALL_YES:-}" = 1 ] && YES='--yes'
  if [ -z "$YES" ] && [ -r /dev/tty ]; then
    "$NODE" "$DIR/agent/agent.js" --origin "$PLATFORM" --connect "$CODE" --server-only --link-only < /dev/tty || fail 'No se vinculó el equipo.'
  else
    "$NODE" "$DIR/agent/agent.js" --origin "$PLATFORM" --connect "$CODE" --server-only --link-only $YES || fail 'No se vinculó el equipo.'
  fi
fi

step '5/5 Arranque automático'
cat > "$DIR/iniciar.sh" <<EOF
#!/bin/sh
# Starts the Hashcod server agent (written by the installer).
export HASHCOD_CLOUDFLARED="$CF"
LOG="$DIR/agente.log"
if [ -f "\$LOG" ] && [ "\$(wc -c < "\$LOG")" -gt 1048576 ]; then mv -f "\$LOG" "\$LOG.old"; fi
exec "$NODE" "$DIR/agent/agent.js" --origin "$PLATFORM" --server-only >> "\$LOG" 2>&1
EOF
chmod +x "$DIR/iniciar.sh"

STARTED=''
if [ "${HASHCOD_INSTALL_NO_AUTOSTART:-}" = 1 ]; then
  say 'Arranque automático omitido (HASHCOD_INSTALL_NO_AUTOSTART=1).'
elif [ "$OS" = darwin ]; then
  PLIST="$HOME/Library/LaunchAgents/dev.hashcod.servidor.plist"
  mkdir -p "$HOME/Library/LaunchAgents"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>dev.hashcod.servidor</string>
  <key>ProgramArguments</key><array><string>$DIR/iniciar.sh</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
EOF
  launchctl unload "$PLIST" >/dev/null 2>&1 || true
  launchctl load "$PLIST" && STARTED=1 && say 'Arranca solo al iniciar sesión (LaunchAgent).'
elif command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
  mkdir -p "$HOME/.config/systemd/user"
  cat > "$HOME/.config/systemd/user/hashcod-servidor.service" <<EOF
[Unit]
Description=Hashcod server agent
After=network-online.target

[Service]
ExecStart=$DIR/iniciar.sh
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload && systemctl --user enable --now hashcod-servidor.service >/dev/null 2>&1 && STARTED=1 && say 'Arranca solo al iniciar sesión (systemd).'
elif command -v crontab >/dev/null 2>&1; then
  { crontab -l 2>/dev/null | grep -v 'hashcod-servidor' || true; echo "@reboot $DIR/iniciar.sh # hashcod-servidor"; } | crontab - && say 'Arranca solo al reiniciar el equipo (crontab).'
else
  say 'No se pudo configurar el arranque automático: ejecuta tú mismo ~/.hashcod/servidor/iniciar.sh cuando quieras publicar.'
fi
if [ -z "$STARTED" ]; then nohup "$DIR/iniciar.sh" >/dev/null 2>&1 & fi

sleep 4
say ''
say '¡Listo! Tu servidor de Hashcod está en marcha en segundo plano.'
say 'Abre «Mis servidores» en la plataforma, elige el puerto de tu app y publícala.'
say "Registro del agente: $DIR/agente.log"
