#!/bin/sh
# Hashcod — desinstalar el servidor de este equipo (Mac y Linux):
#   curl -fsSL "https://hashcodcodespace.dev/servidor/desinstalar.sh" | sh
# Detiene el agente, quita el arranque automático, olvida el token y borra ~/.hashcod/servidor.
# El servidor sigue apareciendo en tu cuenta hasta que lo elimines en «Mis servidores».
set -u
DIR="$HOME/.hashcod/servidor"
say() { printf '%s\n' "$*"; }
say 'Hashcod · Desinstalar el servidor de este equipo'
if [ "$(uname -s)" = Darwin ]; then
  PLIST="$HOME/Library/LaunchAgents/dev.hashcod.servidor.plist"
  [ -f "$PLIST" ] && launchctl unload "$PLIST" >/dev/null 2>&1; rm -f "$PLIST"
fi
if command -v systemctl >/dev/null 2>&1; then
  systemctl --user disable --now hashcod-servidor.service >/dev/null 2>&1 || true
  rm -f "$HOME/.config/systemd/user/hashcod-servidor.service"
  systemctl --user daemon-reload >/dev/null 2>&1 || true
fi
if command -v crontab >/dev/null 2>&1 && crontab -l 2>/dev/null | grep -q 'hashcod-servidor'; then
  crontab -l 2>/dev/null | grep -v 'hashcod-servidor' | crontab -
fi
pkill -f "$DIR/agent/agent.js" >/dev/null 2>&1 || true
NODE="$(command -v node 2>/dev/null || true)"; [ -x "$DIR/node/bin/node" ] && NODE="$DIR/node/bin/node"
if [ -n "$NODE" ] && [ -f "$DIR/agent/agent.js" ]; then "$NODE" "$DIR/agent/agent.js" --forget-server --server-only >/dev/null 2>&1 || true; fi
rm -f "$HOME/.hashcod/server.json"
rm -rf "$DIR"
say 'Listo: el agente se detuvo y se borró de este equipo.'
say 'Si quieres, elimina también el servidor en «Mis servidores» en la plataforma.'
