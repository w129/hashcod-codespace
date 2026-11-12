#!/usr/bin/env bash
# Real Dokploy, end to end, on a throwaway machine (the GitHub Actions runner of .github/workflows/dokploy-e2e.yml).
# Never run this on a server you care about: it installs Docker Swarm, Postgres, Traefik and Dokploy on the machine.
#
#   1. installs Dokploy with its official installer (pinned version)
#   2. creates its first administrator (the same call its /register page makes)
#   3. creates an API key for that administrator's organization (Settings › API Keys, through its API)
#   4. puts an https front (self-signed, loopback only) before the panel: the platform only talks to Dokploy over https
#
# Writes $OUT/dokploy.env with DOKPLOY_URL, DOKPLOY_API_KEY and the CA file to trust. Nothing here is a real secret:
# the machine, the password and the key are thrown away with the runner.
set -euo pipefail
OUT="${OUT:-$PWD/dokploy-e2e-out}"
DOKPLOY_VERSION="${DOKPLOY_VERSION:-v0.31.0}"
mkdir -p "$OUT"
log() { printf '\n== %s\n' "$*"; }

log "1. Dokploy $DOKPLOY_VERSION con su instalador oficial"
curl -fsSL https://dokploy.com/install.sh -o "$OUT/install.sh"
sudo DOKPLOY_VERSION="$DOKPLOY_VERSION" sh "$OUT/install.sh" | tee "$OUT/install.log"
for i in $(seq 1 120); do
  if curl -fsS -o /dev/null http://127.0.0.1:3000/api/health 2>/dev/null || curl -fsS -o /dev/null http://127.0.0.1:3000/ 2>/dev/null; then break; fi
  sleep 5
done
curl -fsS -o /dev/null http://127.0.0.1:3000/ || { echo "Dokploy no respondió en el puerto 3000"; sudo docker service ls; sudo docker service logs dokploy --tail 80 || true; exit 1; }
PANEL=$(grep -oE 'http://[0-9.]+:3000' "$OUT/install.log" | tail -1 || true)
echo "panel: ${PANEL:-desconocido}"

log "2. Primer administrador"
EMAIL="admin@e2e.hashcod.test"
PASSWORD="$(openssl rand -hex 16)"
JAR="$OUT/cookies.txt"
signup() {   # better-auth checks the Origin: try the panel's own address first, then without it
  local origin="$1"
  curl -sS -c "$JAR" -o "$OUT/signup.json" -w '%{http_code}' -X POST http://localhost:3000/api/auth/sign-up/email \
    -H 'Content-Type: application/json' ${origin:+-H "Origin: $origin"} \
    --data "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"name\":\"Hashcod\",\"lastName\":\"E2E\"}"
}
code=$(signup "$PANEL"); [ "$code" = 200 ] || code=$(signup "http://localhost:3000"); [ "$code" = 200 ] || code=$(signup "")
[ "$code" = 200 ] || { echo "No se pudo crear el administrador ($code):"; cat "$OUT/signup.json"; exit 1; }
echo "administrador creado"

log "3. Clave de API"
ORG=$(curl -fsS -b "$JAR" http://localhost:3000/api/organization.all | python3 -c 'import json,sys; d=json.load(sys.stdin); d=d.get("json",d) if isinstance(d,dict) else d; print(d[0]["id"])')
echo "organización: $ORG"
curl -fsS -b "$JAR" -X POST http://localhost:3000/api/user.createApiKey -H 'Content-Type: application/json' \
  ${PANEL:+-H "Origin: $PANEL"} --data "{\"name\":\"hashcod-e2e\",\"metadata\":{\"organizationId\":\"$ORG\"}}" -o "$OUT/apikey.json"
KEY=$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); d=d.get("json",d); print(d["key"])' "$OUT/apikey.json")
echo "::add-mask::$KEY" 2>/dev/null || true
[ -n "$KEY" ] || { echo "Dokploy no devolvió la clave"; exit 1; }
curl -fsS -H "x-api-key: $KEY" http://127.0.0.1:3000/api/settings.getDokployVersion && echo " ← la clave funciona"

log "4. Frente https (solo 127.0.0.1)"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -addext 'subjectAltName=DNS:localhost' \
  -keyout "$OUT/tls.key" -out "$OUT/tls.crt" 2>/dev/null
nohup node "$(dirname "$0")/tls-front.cjs" "$OUT/tls.key" "$OUT/tls.crt" 3443 3000 > "$OUT/tls-front.log" 2>&1 &
for i in $(seq 1 20); do curl -fsS --cacert "$OUT/tls.crt" -o /dev/null https://localhost:3443/ && break; sleep 0.5; done
curl -fsS --cacert "$OUT/tls.crt" -H "x-api-key: $KEY" https://localhost:3443/api/settings.getDokployVersion && echo " ← por https"

cat > "$OUT/dokploy.env" <<EOF
DOKPLOY_URL=https://localhost:3443
DOKPLOY_API_KEY=$KEY
DOKPLOY_CA=$OUT/tls.crt
DOKPLOY_PANEL=${PANEL:-http://127.0.0.1:3000}
EOF
rm -f "$JAR"
echo "listo: $OUT/dokploy.env"
