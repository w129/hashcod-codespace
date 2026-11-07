#!/bin/sh
# Hashcod — terminal local (Mac y Linux). La usan «Ubuntu» y Hashcod Bash › «Terminal: este equipo». La plataforma lo sirve
# con su dirección ya puesta:
#   curl -fsSL "https://hashcodcodespace.dev/servidor/terminal.sh" | sh
# Qué hace: Node.js portátil si falta (con su huella SHA-256), descarga la terminal local de Hashcod desde la plataforma,
# instala sus dependencias y la deja abierta EN ESTA VENTANA (aquí pregunta si permites la conexión). Solo escucha en
# 127.0.0.1. Ctrl+C para cerrarla. Todo en ~/.hashcod/terminal (bórrala para quitarla).
set -eu

PLATFORM='__PLATFORM__'
DIR="$HOME/.hashcod/terminal"
FILES="agent.js node-link.js terminal-server.js gateway.js tunnel.js package.json package-lock.json"

say() { printf '%s\n' "$*"; }
step() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31mError: %s\033[0m\n' "$*" >&2; exit 1; }
fetch() { curl -fsSL --retry 2 "$1" -o "$2" || fail "No se pudo descargar $1"; }
sha256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

say ''
say 'Hashcod · Terminal local'
say "Plataforma: $PLATFORM"
command -v curl >/dev/null 2>&1 || fail 'Hace falta curl.'
mkdir -p "$DIR/agent"

case "$(uname -s)" in Linux) OS=linux ;; Darwin) OS=darwin ;; *) fail "Sistema no soportado: $(uname -s)" ;; esac
case "$(uname -m)" in x86_64|amd64) NARCH=x64 ;; aarch64|arm64) NARCH=arm64 ;; *) fail "Procesador no soportado: $(uname -m)" ;; esac

step '1/3 Node.js'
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
NPM="$(dirname "$NODE")/npm"
[ -x "$NPM" ] || NPM="$(command -v npm || true)"
[ -n "$NPM" ] || fail 'No se encontró npm junto a Node.js.'
export PATH="$(dirname "$NODE"):$PATH"
say "Node.js: $("$NODE" --version)"

step '2/3 Terminal local de Hashcod'
for f in $FILES; do fetch "$PLATFORM/servidor/agente/$f" "$DIR/agent/$f"; done
"$NODE" --check "$DIR/agent/agent.js" || fail 'La terminal descargada no es válida.'
( cd "$DIR/agent" && { "$NPM" ci --omit=dev --no-audit --no-fund --loglevel=error || { say 'Reintentando sin el TTY completo (node-pty)…'; "$NPM" ci --omit=dev --omit=optional --no-audit --no-fund --loglevel=error; }; } ) \
  || fail 'No se pudieron instalar las dependencias de la terminal.'

step '3/3 En marcha'
say 'Deja esta ventana abierta. Vuelve a la plataforma y pulsa «Buscar de nuevo».'
say 'Cuando aquí pregunte si permites la conexión, escribe s y pulsa Intro.'
# the approval question needs the keyboard: with `curl | sh` stdin is the script, so read from the terminal itself
if (exec 3</dev/tty) 2>/dev/null; then exec "$NODE" "$DIR/agent/agent.js" --origin "$PLATFORM" --terminal-only < /dev/tty
else exec "$NODE" "$DIR/agent/agent.js" --origin "$PLATFORM" --terminal-only; fi
