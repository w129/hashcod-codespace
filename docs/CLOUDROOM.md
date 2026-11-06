# Cloudroom en Hashcod: sala de agentes

El botón **Cloudroom** (`#d5CloudroomTrigger`, a la derecha de Constancias) abre `center-empty-state-build/CloudroomTool.jsx`:
varios agentes de IA (Claude Code, Codex, Pi, OpenCode, Cursor…) trabajando **en la misma sala**, es decir, en la misma
carpeta. Lo que escriben se guarda en **Files**.

Se basa en [Cloudroom](https://github.com/davidondrej/cloudroom) (Apache-2.0). La plataforma no ejecuta los agentes: se
conecta al **core de Cloudroom del propio usuario** (el servicio en Rust que los ejecuta, instalado en su servidor Ubuntu
y publicado por https) mediante su API HTTP (`core/docs/api.md`).

## Cómo funciona
- **Conectar.** El usuario pega la dirección `https://` de su core y su `CLOUDROOM_TOKEN`. El servidor comprueba
  `/v1/health` con ese token y lo guarda **cifrado** (AES-256-GCM, `secrets.php`) en la tabla `cloudroom_links` de la base
  de constancias, que comparten todas las réplicas. El token nunca vuelve al navegador. «Desconectar» lo borra.
- **Sala.** «Añadir a la sala» crea una sesión (`POST /v1/sessions`). Le pasa como `workspace` la carpeta de un agente que
  ya esté en la sala, para que todos trabajen en la misma carpeta, y como `system_prompt` las instrucciones de la sala
  (`CLOUDROOM_ROOM_PROMPT`). Cada agente tiene su tarjeta: transcripción en vivo (eventos cada 2 s, `text_delta`), estado,
  mensaje, «Detener» y «Cerrar».
- **Files.** Cada archivo que un agente escribe con su herramienta de archivos (eventos `item_started`/`item_completed` con
  `input {file_path, content}`, como el `Write` de Claude Code) se guarda en Files **de uno en uno**. Files protege cada
  archivo con su propio código y lo pide al guardarlo. Solo se marca «en Files ✓» cuando Files confirma. Si falla, aparece
  «Reintentar». Las respuestas se pueden guardar como `.md` con «Guardar respuesta en Files». El guardado automático se
  activa y desactiva con un interruptor, que se recuerda en el navegador.

## Seguridad del intermediario (`cloudroom-lib.php`, `/api/cloudroom`)
- **Direcciones:** solo `https://`, sin rutas ni usuario. El nombre debe resolver **solo** a direcciones públicas: se
  rechazan loopback, redes privadas, link-local, CGNAT, metadatos de la nube (169.254.169.254), multicast, reservadas e
  IPv6 internas. La dirección resuelta se **fija** para la conexión (`CURLOPT_RESOLVE`), sin redirecciones.
- **Operaciones:** solo las que necesita la herramienta, con rutas construidas en el servidor e IDs validados
  (`cr_…`, `request_id`).
- **Límites:** respuestas de hasta 2 MiB, tiempo máximo de 25 s y 120 acciones por minuto por cuenta.
- **Acceso:** sesión iniciada, mismo origen y `X-Requested-With`.
- **Pruebas:** solo con `APP_ENV=test` y `HASHCOD_CLOUDROOM_ALLOW_TEST_LOOPBACK=1` se admite `https://127.0.0.1`, el core
  falso `tests/fixtures/cloudroom-fake.php`.

## Diseño
Paleta de Cloudroom: lima `#BFFF00` sobre negro `#0a0a0a`, con texto negro sobre el lima y gris claro sobre el negro (AA).
Las tarjetas de agente y las pastillas de estado están adaptadas de Beautiful UI y Spectrum UI, con las animaciones de
`motion/react`. Funciona en el móvil y respeta el movimiento reducido. La ventana empieza por debajo de la isla flotante de
la plataforma.

## Pruebas
- `tests/test_cloudroom.php` (31 comprobaciones): direcciones bloqueadas, token cifrado y llamadas reales por https al
  core falso.
- `tests/e2e/test_cloudroom_tool.js`: Chromium por https, en escritorio y móvil.
  - Recorrido: token equivocado, conexión, dos agentes en la misma carpeta y respuestas.
  - Files: los archivos llegan a Files, de uno en uno; luego se comprueba cerrar y desconectar.
