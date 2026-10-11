# Backend runtime (inspirado en Farm.js)

Tres primitivas de [Farm.js](https://github.com/farming-labs/farm.js) (MIT) reimplementadas en PHP, en `backend-runtime.php`. No añaden dependencias.

## 1. `hashcodAfter()` — trabajo tras la respuesta
Para trabajo corto y no crítico (copias, limpieza, auditoría) que no debe retrasar al cliente. Registra el callback con `hashcodAfter(fn)` y responde con `hashcodJsonResponse()` (pone `Content-Length` y cierra la conexión; con php-fpm usa `fastcgi_finish_request`). Un callback que falla se registra en el log y no afecta a la respuesta. Lo correcto para la corrección del resultado se queda en el handler. Uso actual: la copia externa de las constancias (`constanciaMirrorLater`), con la cola en disco por si el proceso muere antes de terminar. Prueba: `node tests/e2e/test_backend_runtime.js`.

## 2. Health — `/health/live`, `/health/ready`, `/health/startup`
- `live`: el proceso responde HTTP (no toca dependencias).
- `ready`: comprueba almacenamiento escribible, espacio en disco (>50 MB), cripto (sodium/openssl) como **obligatorias** (fallo → `503`), y la base de constancias y el circuito de Supabase como **opcionales** (fallo → `degraded`, `200`).
- `startup`: como `ready`, pero una vez superado en el proceso no vuelve a fallar.
Solo `GET`/`HEAD` (otro método → `405` con `Allow`), siempre `Cache-Control: no-store`, y solo devuelven `ok|degraded|unavailable` por nombre de comprobación (sin rutas ni errores). `/healthz` de Caddy no cambia; apunta tu monitor externo o el health check de Railway a `/health/ready` si quieres que también cuenten las dependencias. Se añaden comprobaciones en `hashcodHealthChecks()`.

## 3. Cron — `/_cron/{tarea}`
Tareas idempotentes y cortas (`hashcodCronTasks()`): `constancia-mirror` (vacía la cola de copias externas) y `diagram-cleanup` (previews y trabajos caducados). Se llaman con `Authorization: Bearer $HASHCOD_CRON_SECRET` (≥ 24 caracteres). **Sin esa variable la ruta no existe (404).** Nombres de tarea en lista blanca.

Railway: crea un servicio *Cron* (o un cron externo) con, por ejemplo cada 15 minutos:
`curl -fsS -H "Authorization: Bearer $HASHCOD_CRON_SECRET" https://<tu-dominio>/_cron/constancia-mirror`
y una vez al día `…/_cron/diagram-cleanup`. En local o en el escritorio: `php scripts/cron.php <tarea>` (sin secreto, corre en el propio equipo).

Paridad web ↔ escritorio: el mismo código corre en ambas ediciones (servidor PHP integrado); el escritorio no tiene planificador, así que usa el CLI.

## Panel «Backend» en el Toolbook (tercer círculo, slot 1-3)
`BackendTool.jsx` muestra en vivo las comprobaciones de dependencias (se actualiza cada 15 s), las URL de las sondas, el estado del cron externo y de la cola de copias de constancias, y permite **ejecutar ahora** cada tarea. API (detrás del periodo Pro): `GET /api/backend-runtime/status` y `POST /api/backend-runtime/run {task}` (cabecera `X-Requested-With` + mismo origen, 10 ejecuciones por minuto). Pruebas: `node tests/e2e/test_backend_tool_browser.js`. Local (escritorio): mismo código y mismas rutas; la prueba `127.0.0.1`/Electron queda pendiente.
