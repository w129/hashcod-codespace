# GitDock en Hashcod

Hashcod habla el protocolo de **gitdock** (el programa de escritorio `gitdock.exe` con su base SQLite sin conexión y su consola TUI):
la plataforma es el servidor HTTPS + WSS, así que gitdock se sincroniza con tu cuenta sin montar otro servidor. Cada cuenta tiene su
bóveda de recursos Markdown; en el MCSI skill-creation, el botón **GitDock** de la barra de Markdown (la computadora retro, a la
derecha del traductor) sube el archivo abierto y abre lo que gitdock subió.

## Conectar gitdock.exe

1. En el editor, abre un `.md`, pulsa **GitDock** y crea un token («Crear token»). Cópialo: se muestra **una sola vez**; aquí solo se
   guarda su huella SHA-256.
2. En la carpeta de gitdock, en PowerShell (la ventanita trae estos comandos con tu dirección y tu token):

```powershell
$env:PYTHONPATH = "services\python-ingestor"
python -m ingestor sync-config --db data\local_sync.db --url "https://hashcodcodespace.dev/gitdock" --token "gdk_…"
python -m ingestor sync-once --db data\local_sync.db
python -m ingestor tui --db data\local_sync.db
```

Revocar el token en la ventanita deja fuera a ese equipo al instante (HTTPS → 401, WSS → cierre 1008). Hasta 5 tokens por cuenta.

## Protocolo (base `https://<dominio>/gitdock`)

Los mismos contratos que `platform_server.py` del paquete «gitdock-https-platform». Credencial: `Authorization: Bearer <token>` o
`X-API-Key: <token>` (nunca cookies; CORS abierto como la referencia).

| Método | Ruta | Respuesta |
|---|---|---|
| GET | `/api/health` | `status`, `tls`, `resource_count` (0 sin token), `server_time` — sin token |
| GET | `/api/resources?category=&language=&repo=&mode=` | `items` (resumen + `gate_decision`), `total`, `mode` |
| POST | `/api/resources` | 201 `created` con `path`, `sha256`, `event_id`; 409 si existe; 400 `invalid_id`; 422 como pydantic |
| GET | `/api/resources/{id}` | `frontmatter`, `body`, `raw_markdown`, `integrity` (sha256, crc32, líneas, palabras sobre LF), `gate_decision`, `unsealed` |
| PUT | `/api/resources/{id}` | crea o reemplaza: `updated` |
| DELETE | `/api/resources/{id}` | `deleted` o 404 |
| GET | `/api/sync/changes?since=RFC3339` | cambios desde esa fecha (UTC); `since` malo → 400 `invalid_since` |
| GET | `/api/events?after=N` | eventos después del número N (lo usa el relevo WSS) |
| WSS | `/api/ws` | `sync.welcome`, `sync.heartbeat` (responde a cada mensaje con `echo`), `resource.upserted`, `resource.deleted` |

Ids: `^[a-z0-9][a-z0-9-]{1,79}$`. Límites: 300 recursos y 6 MiB por bóveda, 256 KiB por recurso, enlaces `source_url` solo `https://`.
Frenos: 300 peticiones/min por IP, 600/min por token, 30 tokens malos cada 10 min por IP.

El WSS acepta el token en la cabecera o, para clientes que no pueden poner cabeceras, en `?token=`. Sin token da bienvenida y latidos,
sin eventos. Hasta 4 conexiones en vivo por token, 8 por IP y 128 en total.

## Cómo está hecho

- `gitdock-lib.php`: bóvedas, tokens (índice `huella → cuenta`), eventos y validación. Guarda en el PostgreSQL compartido
  (`shared-kv.php`) si está; si no, en `data_storage/gitdock/` con bloqueo de archivo.
- `gitdock-api.php`: el protocolo (`/gitdock/api/*`, antes de la puerta VPN de `router.php`: lo llama un programa de escritorio) y la
  API de la ventanita (`/api/gitdock`, con la sesión de la cuenta, no para visitas): `create-token`, `revoke-token`, `push`, `pull`,
  `delete`.
- `ai-relay/gitdock_ws.go`: el WSS. PHP (`php -S`) no mantiene conexiones abiertas, así que el relevo en Go (solo biblioteca estándar,
  RFC 6455 a mano) sostiene el WebSocket y le pregunta a PHP por los eventos nuevos cada 3 s con el mismo token. Caddy le pasa
  `/gitdock/api/ws` (bloque propio, sin comprimir); el resto de `/gitdock/*` va a PHP y nunca al servidor de archivos.
- Interfaz: `first-screen-branched-menu-build/code-editor/MarkdownGitDockButton.jsx` (ventanita) y `MarkdownGitDockIcon.jsx` (la
  computadora retro redibujada lineal, 24×24, a partir del SVG que nos pasaron).

## Pruebas

- `node tests/test_gitdock_api.js` — protocolo y ventanita contra `router.php` por HTTPS (54 comprobaciones).
- `cd ai-relay && go test ./...` — el WSS con conexiones TCP reales y un PHP falso: apretón de manos, eventos en vivo, ping/pong,
  marcos sin máscara (1002), mensajes gigantes (1009), topes por token y por IP, revocación (1008).
- `node tests/e2e/test_code_editor_gitdock_browser.js` — Chromium + `router.php` por HTTPS + el relevo compilado detrás de `wss://`:
  crear token, subir, recibir eventos en vivo, abrir lo de gitdock, borrar y revocar.
