#!/bin/sh
set -eu

echo "[l8] starting container…"

# Ephemeral production instances must never invent replacement signing keys.
if [ -n "${RAILWAY_ENVIRONMENT_ID:-}" ]; then
  for key in L8_VAULT_MASTER_KEY L8_ACCESS_GATE_COOKIE_SECRET L8_COUPON_SIGNING_KEY; do
    eval "val=\${$key-}"
    if [ "${#val}" -lt 32 ]; then
      echo "[l8] required stable key missing: $key" >&2
      exit 1
    fi
  done
fi

# Diagnóstico seguro: solo indica si existen las vars (no imprime valores)
for key in HASHCOD_ADMIN_PUBKEY_B64 SUPABASE_URL SUPABASE_PUBLISHABLE_KEY SUPABASE_SECRET_KEY SUPABASE_STORAGE_BUCKET GITHUB_TOKEN ORIGINKIT_API_KEY RAILWAY_ENVIRONMENT_ID RAILWAY_PUBLIC_DOMAIN RAILWAY_PRIVATE_DOMAIN; do
  eval "val=\${$key-}"
  if [ -n "$val" ]; then
    echo "[l8] env $key = SET (len=${#val})"
  else
    echo "[l8] env $key = MISSING"
  fi
done

if command -v bun >/dev/null 2>&1; then
  echo "[l8] bun = $(bun --version 2>/dev/null || echo present)"
else
  echo "[l8] bun = MISSING"
fi

if [ -x /opt/l8-py/bin/python ]; then
  echo "[l8] python = $(/opt/l8-py/bin/python --version 2>&1 || echo present)"
else
  echo "[l8] python = MISSING"
fi

if [ -x /opt/l8-py/bin/streamlit ]; then
  echo "[l8] streamlit = $(/opt/l8-py/bin/streamlit --version 2>&1 | head -n1 || echo present)"
else
  echo "[l8] streamlit = MISSING"
fi

if command -v caddy >/dev/null 2>&1; then
  echo "[l8] caddy = $(caddy version 2>/dev/null | head -n1 || echo present)"
else
  echo "[l8] caddy = MISSING"
fi

if command -v agent-browser >/dev/null 2>&1; then
  echo "[l8] agent-browser = $(agent-browser --version 2>/dev/null | head -n1 || echo present)"
else
  echo "[l8] agent-browser = MISSING"
fi

if [ -d /etc/secrets ]; then
  echo "[l8] /etc/secrets present:"
  ls -1 /etc/secrets 2>/dev/null | sed 's/^/[l8]   secretfile /' || true
fi

mkdir -p /var/www/html/data_storage /var/www/html/uploads /var/www/html/data_storage/security /var/www/html/data_storage/auth /home/l8user/.ssh
touch /tmp/l8-php.log /tmp/l8-registration-cleanup.log
chmod 666 /tmp/l8-php.log /tmp/l8-registration-cleanup.log || true

if [ "$(id -u)" = "0" ]; then
  chown -R l8user:l8group /var/www/html/data_storage /var/www/html/uploads /home/l8user
  chmod 700 /var/www/html/data_storage/security /var/www/html/data_storage/auth /home/l8user/.ssh || true
fi

# Railway normally injects PORT. If a custom port was selected but PORT is not
# present, default Caddy to 8080 so the service matches Railway public routing.
if [ -z "${PORT:-}" ] && [ -n "${RAILWAY_ENVIRONMENT_ID:-}" ]; then
  export PORT=8080
else
  export PORT="${PORT:-8000}"
fi
echo "[l8] public PORT=${PORT}"

# Database move (scripts/db-move.php, docs/DATABASE_MOVE.md): with HASHCOD_DB_MOVE_FROM (the old database: a postgres:// URL, or
# «sqlite») and HASHCOD_SEAL_DATABASE_URL (the new one), everything is copied and verified BEFORE PHP starts. Already moved: no-op.
# If the move fails, this start keeps using the old database, so nothing is lost and the platform stays up.
if [ -n "${HASHCOD_DB_MOVE_FROM:-}" ] && [ -n "${HASHCOD_SEAL_DATABASE_URL:-}" ] && [ -f /var/www/html/scripts/db-move.php ]; then
  echo "[l8] database move: checking"
  if [ "$(id -u)" = "0" ]; then move_cmd="gosu l8user php"; else move_cmd="php"; fi
  if timeout 140 $move_cmd /var/www/html/scripts/db-move.php --from-env; then
    echo "[l8] database move: using the new database"
    ( sleep 300; $move_cmd /var/www/html/scripts/db-move.php --from-env --verify ) 2>&1 | sed 's/^/[l8] /' &
  else
    echo "[l8] database move FAILED: this start keeps using the old database"
    case "$HASHCOD_DB_MOVE_FROM" in
      postgres://*|postgresql://*) export HASHCOD_SEAL_DATABASE_URL="$HASHCOD_DB_MOVE_FROM" ;;
      *) unset HASHCOD_SEAL_DATABASE_URL ;;
    esac
  fi
fi

# Same for the mini network (schema hashcod_minired): HASHCOD_MINIRED_DB_MOVE_FROM (old) → HASHCOD_MINIRED_DATABASE_URL (new).
if [ -n "${HASHCOD_MINIRED_DB_MOVE_FROM:-}" ] && [ -n "${HASHCOD_MINIRED_DATABASE_URL:-}" ] && [ -f /var/www/html/scripts/db-move.php ]; then
  echo "[l8] mini network database move: checking"
  if [ "$(id -u)" = "0" ]; then move_cmd="gosu l8user php"; else move_cmd="php"; fi
  if timeout 140 $move_cmd /var/www/html/scripts/db-move.php --minired --from-env; then
    echo "[l8] mini network database move: using the new database"
    ( sleep 300; $move_cmd /var/www/html/scripts/db-move.php --minired --from-env --verify ) 2>&1 | sed 's/^/[l8] /' &
  else
    echo "[l8] mini network database move FAILED: this start keeps using the old database"
    export HASHCOD_MINIRED_DATABASE_URL="$HASHCOD_MINIRED_DB_MOVE_FROM"
  fi
fi

# Relevo del chat de IA (ai-relay/, docs/AI_CHAT.md): solo en 127.0.0.1:8095; Caddy le pasa /api/ai-chat/*. Va aparte de PHP para
# que una respuesta larga de una IA no detenga la plataforma. Antes de cada petición pregunta a PHP (/api/ai-chat-gate) por la sesión.
if [ -x /usr/local/bin/hashcod-ai-relay ]; then
  if [ "$(id -u)" = "0" ]; then air_run="gosu l8user"; else air_run=""; fi
  (
    while true; do
      AI_RELAY_GATE=http://127.0.0.1:8001/api/ai-chat-gate $air_run /usr/local/bin/hashcod-ai-relay -addr 127.0.0.1:8095
      echo "[l8] ai-relay exited ($?); restarting in 3s"
      sleep 3
    done
  ) >/tmp/l8-ai-relay.log 2>&1 &
  echo "[l8] ai-relay on 127.0.0.1:8095 (/api/ai-chat/)"
fi

# Notas (notes-engine/, docs/NOTES.md): motor en Go solo en 127.0.0.1:8096 y solo por https con TLS mutuo (Caddy presenta su
# certificado de cliente). Los certificados se crean en cada arranque y la clave de la CA se borra. Las notas van a PostgreSQL
# (HASHCOD_STATE_DATABASE_URL) o, sin base de datos, a data_storage/notes.
# Caddy carga estos certificados al arrancar: deben existir siempre, aunque el motor no esté, o Caddy (y toda la plataforma)
# no arrancaría. Si la carpeta de datos no deja escribir, se usan en /tmp y se avisa a Caddy y al gateway con la variable.
ntls=/var/www/html/data_storage/security/notes-tls
if ! sh /var/www/html/scripts/notes-tls.sh "$ntls"; then
  ntls=/tmp/l8-notes-tls
  if sh /var/www/html/scripts/notes-tls.sh "$ntls"; then
    echo "[l8] AVISO: certificados de Notas en $ntls (data_storage no dejó escribir)." >&2
  else
    echo "[l8] ERROR: no se pudieron crear los certificados de Notas (¿falta openssl?)." >&2
  fi
fi
export HASHCOD_NOTES_TLS_DIR="$ntls"
if [ "$(id -u)" = "0" ] && [ -d "$ntls" ]; then chown -R l8user:l8group "$ntls"; fi
if [ -x /usr/local/bin/hashcod-notes-engine ]; then
  if [ -s "$ntls/server.pem" ]; then
    if [ "$(id -u)" = "0" ]; then notes_run="gosu l8user"; else notes_run=""; fi
    mkdir -p /var/www/html/data_storage/notes
    if [ "$(id -u)" = "0" ]; then chown l8user:l8group /var/www/html/data_storage/notes; chmod 700 /var/www/html/data_storage/notes; fi
    (
      while true; do
        $notes_run /usr/local/bin/hashcod-notes-engine -addr 127.0.0.1:8096 \
          -tls-cert "$ntls/server.pem" -tls-key "$ntls/server.key" -client-ca "$ntls/ca.pem"
        echo "[l8] notes-engine exited ($?); restarting in 3s"
        sleep 3
      done
    ) >/tmp/l8-notes-engine.log 2>&1 &
    echo "[l8] notes-engine on https://127.0.0.1:8096 (/api/notes/, TLS mutuo)"
  else
    echo "[l8] AVISO: no se pudieron crear los certificados de Notas; Notas queda apagado." >&2
  fi
fi

# OpencriptG (opencriptg-web/, docs/OPENCRIPTG_ADMIN.md): el programa de escritorio en modo web, solo en 127.0.0.1:8090.
# Caddy lo sirve en /admin/opencriptg/ únicamente a administradores (forward_auth → /api/admin/opencriptg-gate).
# Sus datos viven en data_storage/opencriptg. Sin Railway Volume, scripts/opencriptg-backup.php los restaura al arrancar desde el
# almacén PostgreSQL compartido (o Supabase Storage), copia cifrada con la clave de datos de la plataforma, y guarda una nueva cada minuto si algo cambió.
if [ -x /usr/local/bin/opencriptg-server ]; then
  ocg_ws=/var/www/html/data_storage/opencriptg
  mkdir -p "$ocg_ws/descargas"
  if [ "$(id -u)" = "0" ]; then chown -R l8user:l8group "$ocg_ws"; ocg_run="gosu l8user"; else ocg_run=""; fi
  ocg_backup="php /var/www/html/scripts/opencriptg-backup.php"
  timeout 120 $ocg_run $ocg_backup pull "$ocg_ws" >>/tmp/l8-opencriptg-backup.log 2>&1 || echo "[l8] opencriptg: restore skipped (see /tmp/l8-opencriptg-backup.log)"
  (
    while true; do
      sleep "${OPENCRIPTG_BACKUP_INTERVAL:-60}"
      timeout 300 $ocg_run $ocg_backup push "$ocg_ws"
    done
  ) >>/tmp/l8-opencriptg-backup.log 2>&1 &
  (
    while true; do
      HOME=/home/l8user OCG_WEB_BASE=/admin/opencriptg OCG_WEB_ORIGIN="${OPENCRIPTG_WEB_ORIGIN:-https://hashcodcodespace.dev}" \
        OCG_DOWNLOADS_DIR="$ocg_ws/descargas" $ocg_run /usr/local/bin/opencriptg-server -no-browser -port 8090 -workspace "$ocg_ws"
      echo "[l8] opencriptg exited ($?); restarting in 5s"
      sleep 5
    done
  ) >/tmp/l8-opencriptg.log 2>&1 &
  echo "[l8] opencriptg on 127.0.0.1:8090 (/admin/opencriptg/)"
fi

# CRSM (/CRSM): servidor Go + núcleo Rust Dilithium-5 en 127.0.0.1:8088.
# Sus datos viven en data_storage/ccs-botica. Sin Railway Volume, scripts/ccs-botica-backup.php los restaura al arrancar desde
# el almacén PostgreSQL compartido (o Supabase Storage), cifrados con AES-256-GCM, y sincroniza cada 15s si hubo cambios.
if [ -x /usr/local/bin/ccs-botica-server ] && [ -d /var/www/html/ccs-botica ]; then
  ccs_data=/var/www/html/data_storage/ccs-botica
  mkdir -p "$ccs_data/exports"
  if [ "$(id -u)" = "0" ]; then chown -R l8user:l8group "$ccs_data"; ccs_run="gosu l8user"; else ccs_run=""; fi
  touch /tmp/l8-ccs-botica.log /tmp/l8-ccs-botica-backup.log
  chmod 666 /tmp/l8-ccs-botica.log /tmp/l8-ccs-botica-backup.log
  ccs_backup="php /var/www/html/scripts/ccs-botica-backup.php"
  timeout 120 $ccs_run $ccs_backup pull "$ccs_data" >>/tmp/l8-ccs-botica-backup.log 2>&1 || echo "[l8] ccs-botica: restore skipped (see /tmp/l8-ccs-botica-backup.log)"
  if [ -f /var/www/html/ccs-botica/vault_public_seed.json ]; then
    cp /var/www/html/ccs-botica/vault_public_seed.json "$ccs_data/ccs_botica_vault.json"
    if [ "$(id -u)" = "0" ]; then chown l8user:l8group "$ccs_data/ccs_botica_vault.json"; fi
  fi
  (
    while true; do
      sleep "${CCS_BOTICA_BACKUP_INTERVAL:-15}"
      timeout 300 $ccs_run $ccs_backup push "$ccs_data"
    done
  ) >>/tmp/l8-ccs-botica-backup.log 2>&1 &
  (
    while true; do
      HOME=/home/l8user CCS_RUST_BIN=/usr/local/bin/ccs-botica-core CCS_PYTHON_BIN=/opt/l8-py/bin/python \
        CCS_BOTICA_DB="$ccs_data/ccs_botica.db" \
        CCS_BACKUP_CMD="php /var/www/html/scripts/ccs-botica-backup.php push $ccs_data >>/tmp/l8-ccs-botica-backup.log 2>&1" \
        $ccs_run /usr/local/bin/ccs-botica-server \
        -port 8088 -http \
        -root /var/www/html/ccs-botica \
        -data-dir "$ccs_data" \
        -base-path /CRSM \
        -public \
        -public-host "hashcodcodespace.dev,www.hashcodcodespace.dev"
      echo "[l8] ccs-botica exited ($?); restarting in 5s"
      sleep 5
    done
  ) >>/tmp/l8-ccs-botica.log 2>&1 &
  echo "[l8] ccs-botica on 127.0.0.1:8088 (/CRSM/)"
fi

# OpencriptG › Consigna (docs/OPENCRIPTG_CONSIGNA.md): FileCodeBox (third_party/filecodebox, LGPL-3.0, sin modificar) en 127.0.0.1:8097,
# solo por HTTPS (certificado propio en data_storage/consigna-tls, que la plataforma fija y verifica) y nunca expuesto: la plataforma lo usa por HTTPS y entrega lo guardado en /c/<código>.<firma>. Sus datos (base SQLite + archivos) viven en
# data_storage/filecodebox; sin Railway Volume, scripts/consigna.php los restaura al arrancar desde el almacén compartido (copia cifrada) y
# los vuelve a copiar cada minuto (además de justo después de cada guardado). La primera vez se configura solo: subidas cerradas y
# caducidad «para siempre».
if [ -x /opt/l8-fcb-py/bin/python ] && [ -f /var/www/html/third_party/filecodebox/main.py ]; then
  fcb_dir=/var/www/html/third_party/filecodebox
  fcb_data=/var/www/html/data_storage/filecodebox
  mkdir -p "$fcb_data"
  ln -sfn "$fcb_data" "$fcb_dir/data"
  if [ "$(id -u)" = "0" ]; then chown -R l8user:l8group "$fcb_data"; fcb_run="gosu l8user"; else fcb_run=""; fi
  touch /tmp/l8-consigna.log; chmod 666 /tmp/l8-consigna.log
  mkdir -p /var/www/html/data_storage/consigna-tls
  if [ "$(id -u)" = "0" ]; then chown l8user:l8group /var/www/html/data_storage/consigna-tls; chmod 700 /var/www/html/data_storage/consigna-tls; fi
  $fcb_run php /var/www/html/scripts/consigna.php tls >>/tmp/l8-consigna.log 2>&1
  timeout 180 $fcb_run php /var/www/html/scripts/consigna.php pull >>/tmp/l8-consigna.log 2>&1 || echo "[l8] consigna: restore skipped (see /tmp/l8-consigna.log)"
  (
    cd "$fcb_dir"
    while true; do
      APP_ENV=production PYTHONDONTWRITEBYTECODE=1 $fcb_run /opt/l8-fcb-py/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8097 --no-access-log \
        --ssl-keyfile /var/www/html/data_storage/consigna-tls/key.pem --ssl-certfile /var/www/html/data_storage/consigna-tls/cert.pem
      echo "[l8] filecodebox exited ($?); restarting in 5s"
      sleep 5
    done
  ) >>/tmp/l8-consigna.log 2>&1 &
  (
    timeout 120 $fcb_run php /var/www/html/scripts/consigna.php setup
    while true; do
      sleep "${CONSIGNA_BACKUP_INTERVAL:-60}"
      timeout 300 $fcb_run php /var/www/html/scripts/consigna.php push
    done
  ) >>/tmp/l8-consigna.log 2>&1 &
  echo "[l8] consigna (FileCodeBox) on https://127.0.0.1:8097 (/c/<código>.<firma>)"
fi

# Internal market runner: mandatory chroot, dedicated unprivileged UID,
# no inherited secrets, private Unix socket. Never fall back to host execution.
if [ "$(id -u)" = "0" ] && [ -f /opt/hashcod-market-jail/opt/runner/serve.py ]; then
  (while true; do
    env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin chroot --userspec=53221:10001 --groups=10001 /opt/hashcod-market-jail /usr/bin/python3 -I -B -u /opt/runner/serve.py
    sleep 2
  done) &
fi

# El backend PHP es obligatorio. Arráncalo siempre antes del proceso principal,
# independientemente de cómo el PaaS reemplace el CMD de una imagen preconstruida.
if [ "${HASHCOD_SKIP_PHP_ROUTER:-0}" != "1" ] && [ -f /var/www/html/router.php ]; then
  php_router=/var/www/html/router.php
  if [ -n "${RAILWAY_ENVIRONMENT_ID:-}" ] && [ -f /var/www/html/railway-router.php ]; then
    php_router=/var/www/html/railway-router.php
  fi

  # Opcional (por defecto desactivado): L8_PHP_WORKERS=2..16 arranca el servidor PHP con varios procesos
  # (PHP_CLI_SERVER_WORKERS). Medido en local: ~2.6x más peticiones/s con 4 procesos. Ver docs/SCALING.md.
  php_workers="${L8_PHP_WORKERS:-}"
  case "$php_workers" in ''|*[!0-9]*) php_workers="" ;; esac
  if [ -n "$php_workers" ] && [ "$php_workers" -ge 2 ] && [ "$php_workers" -le 16 ]; then
    export PHP_CLI_SERVER_WORKERS="$php_workers"
    echo "[l8] PHP workers: ${php_workers}"
  elif [ -n "${L8_PHP_WORKERS:-}" ]; then
    echo "[l8] ignoring L8_PHP_WORKERS=${L8_PHP_WORKERS} (use an integer from 2 to 16)"
  fi

  echo "[l8] starting PHP router on 127.0.0.1:8001 via ${php_router} (as l8user)"
  if [ "$(id -u)" = "0" ]; then
    gosu l8user php -S 127.0.0.1:8001 "$php_router" >/tmp/l8-php.log 2>&1 &
  else
    php -S 127.0.0.1:8001 "$php_router" >/tmp/l8-php.log 2>&1 &
  fi
  php_pid=$!
  echo "[l8] php pid=$php_pid"

  # Servidor en Rust delante de PHP (rust-gateway/, docs/RUST_GATEWAY.md) en 127.0.0.1:8002. Caddy le manda las peticiones de la
  # plataforma y, si no responde, vuelve solo a PHP (127.0.0.1:8001), así que nunca deja la plataforma sin servicio.
  # HASHCOD_GATEWAY=0 lo apaga, y con él Notas: la puerta /api/notes-gate y el aviso de Hashcod Send → Notas viven aquí
  # (rust-gateway/src/notes.rs; usa los certificados de notes-tls/gateway.* que creó el bloque de Notas de arriba).
  if [ -x /usr/local/bin/hashcod-gateway ] && [ "${HASHCOD_GATEWAY:-1}" != "0" ]; then
    if [ "$(id -u)" = "0" ]; then gw_run="gosu l8user"; else gw_run=""; fi
    (
      while true; do
        HASHCOD_GATEWAY_LISTEN=127.0.0.1:8002 HASHCOD_GATEWAY_UPSTREAM=127.0.0.1:8001 $gw_run /usr/local/bin/hashcod-gateway
        echo "[l8] rust gateway exited ($?); restarting in 2s"
        sleep 2
      done
    ) >/tmp/l8-gateway.log 2>&1 &
    echo "[l8] rust gateway on 127.0.0.1:8002 (in front of PHP)"
  fi

  # Do not block startup waiting for PHP. Caddy must bind the public PORT
  # immediately; /healthz below is proxied to PHP and becomes healthy only when
  # the backend is actually ready.
  echo "[l8] PHP router launched; readiness delegated to Caddy /healthz"

  if [ -f /var/www/html/cleanup-platform-registration.php ]; then
    echo "[l8] scheduling non-blocking registration cleanup"
    (
      sleep 2
      if command -v timeout >/dev/null 2>&1; then
        if [ "$(id -u)" = "0" ]; then
          timeout 25s gosu l8user php /var/www/html/cleanup-platform-registration.php
        else
          timeout 25s php /var/www/html/cleanup-platform-registration.php
        fi
      else
        if [ "$(id -u)" = "0" ]; then
          gosu l8user php /var/www/html/cleanup-platform-registration.php
        else
          php /var/www/html/cleanup-platform-registration.php
        fi
      fi
    ) >/tmp/l8-registration-cleanup.log 2>&1 &
    echo "[l8] registration cleanup pid=$!"
  fi
fi

# Conector de proveedores del Mercado (scripts/market-provider.php, docs/HASHCOD_MARKET.md): cotizaciones reales de
# Coinbase Exchange en tiempo real para los índices conectados, y mantiene arrancados y guardados los índices Python.
# Necesita el ejecutor aislado (arriba) y el almacenamiento compartido; si falta, espera y lo vuelve a intentar.
if [ -f /var/www/html/scripts/market-provider.php ] && [ -f /opt/hashcod-market-jail/opt/runner/serve.py ] && [ "${HASHCOD_MARKET_PROVIDER:-1}" != "0" ]; then
  (
    sleep 5
    while true; do
      if [ "$(id -u)" = "0" ]; then
        gosu l8user php /var/www/html/scripts/market-provider.php
      else
        php /var/www/html/scripts/market-provider.php
      fi
      sleep 5
    done
  ) >/tmp/l8-market-provider.log 2>&1 &
  echo "[l8] market provider connector pid=$!"
fi

if [ -n "${HASHCOD_MINIRED_DATABASE_URL:-}" ]; then
  touch /tmp/l8-minired.log
  chmod 666 /tmp/l8-minired.log
  (
    while true; do
      if [ "$(id -u)" = "0" ]; then
        gosu l8user /opt/l8-minired-py/bin/python /var/www/html/minired-runtime/serve.py
      else
        /opt/l8-minired-py/bin/python /var/www/html/minired-runtime/serve.py
      fi
      sleep 2
    done
  ) >/tmp/l8-minired.log 2>&1 &
  # Mini redes es un servicio aparte: si no arranca (p. ej. su base de datos no responde), la plataforma arranca igual y el
  # bucle de arriba lo sigue reintentando; aquí solo se deja el motivo (sin secretos) en los logs del despliegue.
  minired_check() {
    if [ "$(id -u)" = "0" ]; then
      gosu l8user /opt/l8-minired-py/bin/python /var/www/html/minired-runtime/serve.py --check
    else
      /opt/l8-minired-py/bin/python /var/www/html/minired-runtime/serve.py --check
    fi
  }
  if ! minired_check; then
    echo "[l8] AVISO: mini redes (MRN) no arrancó; la plataforma sigue sin ese servicio y se reintenta en segundo plano." >&2
    grep '^\[minired\]' /tmp/l8-minired.log 2>/dev/null | tail -n 3 >&2 || true
  fi
fi

if [ "$(id -u)" = "0" ]; then
  exec gosu l8user "$@"
else
  exec "$@"
fi

