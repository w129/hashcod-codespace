# GitDock en Hashcod

Hashcod habla el protocolo de **gitdock** (el programa de escritorio `gitdock.exe` con su base SQLite sin conexión y su consola TUI):
la plataforma es el servidor HTTPS + WSS, así que gitdock se sincroniza con tu cuenta sin montar otro servidor. Cada cuenta tiene su
bóveda de recursos Markdown; en el MCSI skill-creation, el botón **Dock** de la barra de Markdown (la computadora retro, a la
derecha del traductor) abre la ventana completa: sube el archivo abierto, abre lo que gitdock subió y hace todo lo demás de gitdock.

## Todo gitdock dentro del MCSI (sin gitdock.exe)

El botón de la barra abre directamente la ventana completa con todo lo que hace gitdock, sin instalar nada (ya no hay ventanita
intermedia). Por pedido del dueño, su título es **solo el icono** (la computadora retro), sin nombre a la vista; el nombre accesible
queda en `aria-label` («Dock»). En la cabecera, **Subir este archivo** sube el `.md` abierto tal como está en el editor (también lo no guardado);
abrir algo en el editor desde la ventana la cierra para que se vea el archivo.

| Sección | Qué hace |
|---|---|
| Bóveda | Lista con los modos de memoria de LongMemory (Estricto, Histórico con fecha, Asociativo, Con fuente) y «lo que este modo deja fuera» con la razón en español. Lector con el Markdown pintado y saneado (DOMPurify, el mismo de la vista previa), vista Markdown con frontmatter, datos del recurso, abrir en el editor, copiar, descargar `.md`, editar y borrar. |
| Sello | Un recurso privado o sensible se puede **sellar** al guardarlo: `happier-e2ee` (PBKDF2-SHA256 600 000 iteraciones + AES-256-GCM) en el navegador; a Hashcod solo llega el sobre. Se abre en el lector con la frase, en memoria. Compatible con `audit.jar unseal` de gitdock (mismos campos y parámetros). |
| Buscar | BM25 como el de gitdock (título doble, etiquetas, contenido) con facetas, barra de relevancia y términos resaltados. Lo sellado se busca solo por su parte pública. |
| Nuevo / Editar | Todos los campos de `resource.schema.json`: categoría, lenguaje, origen, enlace https, etiquetas, modo de memoria, confianza, fuente verificada, exige fuente, vigencia, reemplazado por, privacidad; nombre, descripción, autor y versión si es una skill. Si alguien cambió el recurso mientras lo editabas (409 `stale`), no se pisa: «Guardar mi versión igual» o «Ver la versión actual». |
| Skills | `mercury-agent-skills/v1`: cada skill como SKILL.md portable (ver, copiar, descargar, abrir en el editor). |
| Contexto IA | Junta lo más útil para una pregunta sin pasar del tope de tokens (250–8000), respeta el modo y nunca incluye lo sellado. |
| Resumen | Recursos, sellados, palabras y tamaño; barras por categoría, modo y privacidad; actividad (crear, cambiar, borrar, tokens) con su origen (MCSI, biblioteca inicial o el token de gitdock.exe). |
| Conectar | Tokens (hasta 5, cada uno se ve una sola vez) y los comandos de PowerShell ya rellenados. |

Bóveda vacía: **Cargar la biblioteca inicial** añade los 17 recursos de `resources/` de gitdock (`gitdock-seed.json`), sin reemplazar
nada. **Sin red**, lo guardado espera en una bandeja de este navegador (`localStorage`, separada por cuenta con `owner_tag`) y se sube
sola al volver la conexión o con «Subir ahora»; cada cambio lleva la huella de su versión de partida, así que un choque queda marcado
para decidir («Subir mi versión» o «Descartar»), como la cola `pendiente_de_subir` de gitdock.

## Conectar gitdock.exe

1. En el editor, abre un `.md`, pulsa **Dock**, ve a **Conectar** y crea un token («Crear token»). Cópialo: se muestra **una sola vez**; aquí solo se
   guarda su huella SHA-256.
2. En la carpeta de gitdock, en PowerShell (la ventana trae estos comandos con tu dirección y tu token):

```powershell
$env:PYTHONPATH = "services\python-ingestor"
python -m ingestor sync-config --db data\local_sync.db --url "https://hashcodcodespace.dev/gitdock" --token "gdk_…"
python -m ingestor sync-once --db data\local_sync.db
python -m ingestor tui --db data\local_sync.db
```

Revocar el token en la ventana deja fuera a ese equipo al instante (HTTPS → 401, WSS → cierre 1008). Hasta 5 tokens por cuenta.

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
  API de la ventana del MCSI (`/api/gitdock`, con la sesión de la cuenta, no para visitas): `create-token`, `revoke-token`, `push`, `pull`,
  `delete`.
- `ai-relay/gitdock_ws.go`: el WSS. PHP (`php -S`) no mantiene conexiones abiertas, así que el relevo en Go (solo biblioteca estándar,
  RFC 6455 a mano) sostiene el WebSocket y le pregunta a PHP por los eventos nuevos cada 3 s con el mismo token. Caddy le pasa
  `/gitdock/api/ws` (bloque propio, sin comprimir); el resto de `/gitdock/*` va a PHP y nunca al servidor de archivos.
- `gitdock-engine.php`: lo que gitdock calcula, portado a PHP: compuertas de LongMemory (Kotlin), BM25 y fragmentos (Rust), contexto
  para agentes y skills (puente TS). La API de la cuenta lo expone como acciones de solo lectura: `get`, `recall`, `search`, `skills`,
  `export-skill`, `context`, `audit`; y de escritura: `save` (con `base_sha256`), `import-seed`.
- Interfaz: `first-screen-branched-menu-build/code-editor/MarkdownGitDockButton.tsx` (el botón) y `MarkdownGitDockIcon.jsx` (la
  computadora retro redibujada lineal, 24×24, a partir del SVG que nos pasaron); la ventana grande en `code-editor/gitdock/`
  (`GitDockWindow.jsx`, `GitDockTools.jsx`, `GitDockForm.jsx`, `Connect.jsx`, `seal.mjs`, `api.mjs` con la bandeja, `gitdock.css`).

## Pruebas

- `node tests/test_gitdock_api.js` — protocolo y API de la cuenta contra `router.php` por HTTPS (100 comprobaciones: campos, compuertas,
  BM25 contra una fórmula independiente, skills, contexto, actividad, biblioteca inicial).
- `node tests/test_gitdock_seal.mjs` — el sello del navegador lo abren un programa Java (javax.crypto, como gitdock) y otro Python
  (cryptography), y lo sellado en Python lo abre el navegador; frase mala, sobre alterado y bloques rotos se rechazan.
- `cd ai-relay && go test ./...` — el WSS con conexiones TCP reales y un PHP falso: apretón de manos, eventos en vivo, ping/pong,
  marcos sin máscara (1002), mensajes gigantes (1009), topes por token y por IP, revocación (1008).
- `node tests/e2e/test_code_editor_gitdock_browser.js` — Chromium + `router.php` por HTTPS + el relevo compilado detrás de `wss://`:
  crear token, subir, recibir eventos en vivo, abrir lo de gitdock, borrar y revocar.
- `node tests/e2e/test_code_editor_gitdock_window_browser.js` — Chromium + `router.php` por HTTPS: título solo con el icono, biblioteca
  inicial, lector saneado, crear sellado (el servidor guarda solo el sobre), abrir con la frase, modo estricto con razones, búsqueda igual
  a la del servidor, SKILL.md y contexto idénticos, actividad, choque de versiones, bandeja sin red y token para gitdock.exe.
