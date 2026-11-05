# Escala y fiabilidad

Estado real y plan. Las cifras de "medido" salen de `tests/load/` en un contenedor de 4 núcleos, servidor y generador de carga en la misma máquina, sin red ni Supabase de por medio: sirven para comparar configuraciones entre sí, **no** para prometer capacidad en producción.

## Cómo medir

```bash
php -S 127.0.0.1:8099 router.php &
node tests/load/load-test.mjs --base http://127.0.0.1:8099 --paths / /components/platform-tools.js --concurrency 64 --duration 10
k6 run -e BASE=https://staging.example tests/load/k6.js     # escalones 20 → 50 → 100 usuarios con umbrales (p95 < 800 ms, errores < 1 %)
```

No lances carga contra producción sin avisar: es tráfico real y el limitador de tasa devolverá 429 (comportamiento correcto, no un fallo). `/api/constancia/ledger-head` y otras rutas limitadas se miden mal por eso.

## Medido (local, `/` = pantalla de acceso, 64 conexiones simultáneas)

| Servidor PHP | peticiones/s | p50 | p95 |
|---|---|---|---|
| `php -S` (1 proceso, como hoy) | ~773 | 80 ms | 105 ms |
| `php -S` con `PHP_CLI_SERVER_WORKERS=4` | ~2018 | 29 ms | 57 ms |

Con 4 procesos, ≈2.6× más peticiones y la mitad de latencia. Esas rutas son ligeras; las que llaman a Supabase o ejecutan procesos (clonar, OCR en servidor, TSA) se comportan distinto y no se midieron.

## Medido en producción (2026-10-13, carga baja desde un solo cliente, 10 s por ruta)

| Ruta | Conexiones | peticiones/s | p50 | p95 |
|---|---|---|---|---|
| `/healthz` | 5 → 15 | 58 → 209 | 68 ms | 83 ms |
| `/components/platform-tools.js` (estático) | 5 → 15 | 71 → 214 | 68 ms | 81 ms |
| `/` (página PHP) | 5 → 15 | **41 → 47** | 108 → 309 ms | 204 → 367 ms |

Los 68 ms mínimos son la latencia de red hasta el servidor. Lo importante: lo estático y `/healthz` suben con la carga; **`/` se estanca en ~45 peticiones/s** y su latencia crece en proporción a las conexiones, que es el comportamiento de una cola detrás de un único proceso PHP. Con 15 usuarios simultáneos ya espera ~300 ms. 0 errores en todas las rutas. Es un cliente y un momento; repite la medición tras activar `L8_PHP_WORKERS`.

## Medido en producción con `L8_PHP_WORKERS=4` (2026-10-13, un solo cliente, 10 s por ruta)

| `/` (página PHP) | Un proceso (inicio de la sesión) | Un proceso (Redis y Postgres activos) | **4 procesos** |
|---|---|---|---|
| 5 conexiones | 41 pet/s, p50 108 ms | 54 pet/s, p50 83 ms | 59 pet/s, p50 82 ms |
| 15 conexiones | 47 pet/s, p50 309 ms, p95 367 ms | 97 pet/s, p50 151 ms, p95 169 ms | **174 pet/s, p50 82 ms, p95 100 ms** |
| 40 conexiones | no medido | no medido | **458 pet/s, p50 83 ms, p95 112 ms** |

Con 4 procesos la latencia de `/` se queda plana (~82 ms, casi todo es la red hasta el servidor) aunque suban las conexiones: ya no hay cola. Sin errores. Límite de la medición: desde un solo cliente con ~68 ms de latencia de red, 40 conexiones no pueden pasar de ~590 pet/s, así que a 40 conexiones el cliente, no el servidor, es el techo; la capacidad real es mayor y no está medida. Tampoco se midió memoria/CPU por proceso (míralo en la pestaña Metrics de Railway) ni rutas pesadas (Supabase, clonado, OCR).

## Activar varios procesos (opcional, desactivado por defecto)

`docker-entrypoint.sh` lee `L8_PHP_WORKERS` (entero 2–16; cualquier otro valor se ignora con un aviso). Defínela en Railway → Variables, prueba primero en un entorno de staging con `k6` y vigila errores y memoria. PHP documenta `PHP_CLI_SERVER_WORKERS` como experimental; el reemplazo correcto a largo plazo es PHP-FPM, que exige cambiar la imagen base (`php:*-fpm`) y no se pudo probar sin Docker.

El limitador de tasa y los bloqueos de IP guardan estado en archivos (no en memoria del proceso), así que varios procesos en el mismo contenedor comparten el límite. Una prueba de concurrencia exacta del limitador con varios procesos queda pendiente.

## Estado compartido (Redis) — implementado, desactivado hasta que definas `REDIS_URL`

`shared-state.php` mueve a Redis lo que debe ser global con 2+ instancias. Sin `REDIS_URL` (o `L8_REDIS_URL`) todo sigue exactamente como hoy (archivos/APCu locales). Sin extensión PHP: cliente RESP mínimo; `rediss://` = TLS; `L8_REDIS_PREFIX` (por defecto `hashcod:`) permite compartir un Redis entre staging y producción.

| Estado | Con Redis |
|---|---|
| Anti-replay de desafíos ML-DSA (`mldsaConsumeJti`) | `SET NX EX`: solo una instancia gana. |
| Límites de tasa (pasan por la capa `cache.php`) | Contador atómico global (`INCRBY` + `EXPIRE` en un script Lua). |
| Bloqueos de IP | Se escriben también en Redis; cualquier instancia los ve. |
| Sesiones PHP (administrador, cupones) | En Redis, ver abajo. |
| Caché (`l8Cache*`) | Compartida. |

Si Redis no responde, se abre un circuito de 10 s (las peticiones no esperan el timeout) y cada instancia degrada a su estado local, salvo con `L8_SHARED_STATE_STRICT=1`: entonces el anti-replay **rechaza** el desafío (más seguro con varias réplicas, pero una caída de Redis bloquea los accesos).

Probado (`php tests/security/test-shared-state.php`, 28 comprobaciones con un `redis-server` real): 12 instancias compitiendo por un mismo desafío → gana exactamente una; contador exacto con 8×50 incrementos concurrentes; y dos instancias con código y `data_storage` propios, con control negativo: **sin Redis ambas aceptan el mismo desafío y cada una tiene su propio límite y bloqueos; con Redis no**. También AUTH, contraseña incorrecta, Redis caído (fallback y modo estricto) y el circuito.

**Costo medido** (local, Redis en loopback, 32 conexiones, un proceso PHP): `/` 798 → 649 peticiones/s (−19 %), ruta con límite de tasa 1529 → 1348 (−12 %). Cada petición abre una conexión TCP a Redis; con Redis en la red privada de Railway la latencia añadida será mayor que en loopback. Es el precio de tener estado global; se compensa con varios procesos o réplicas.

**Cómo activarlo en Railway:** añade el plugin Redis al proyecto, referencia su `REDIS_URL` en las variables del servicio de la plataforma y haz Redeploy. Mantén `L8_SHARED_STATE_STRICT` sin definir hasta que tengas 2+ réplicas y confíes en la disponibilidad de Redis. Cada petición que toca estado compartido abre una conexión TCP: usa la URL de red privada de Railway.

## Lo que todavía impide varias réplicas

| Estado | Situación |
|---|---|
| `constancia/` (SQLite + `issuer.seed`) | **Resuelto con PostgreSQL** (`HASHCOD_SEAL_DATABASE_URL`): candado de escritores, triggers de solo-anexión, migración verificada desde SQLite. Con varias instancias define también `HASHCOD_SEAL_ED25519_SEED_B64` y `HASHCOD_SEAL_DOMAIN`. Ver `CONSTANCIA.md`. La imagen necesita `pdo_pgsql` (cambio en `Dockerfile` **sin construir en este entorno**). |
| Sesiones PHP (administrador y cupones) | **Resuelto con Redis** (`sharedStateUseSessions`): la sesión vale en todas las instancias, con bloqueo por sesión (sin escrituras perdidas), modo estricto, TTL deslizante y respaldo a archivos si Redis cae. Prueba: `php tests/security/test-shared-state-sessions.php` (10 comprobaciones; con control sin Redis y prueba de mutación del bloqueo). Las sesiones de acciones PQC son cookies selladas con HMAC: sin estado local, pero exigen el mismo secreto en todas las instancias. |
| `device_usage`, `durable_objects`, `tiptap`, `text_editor`, `hashcod_keys` | **Revisado en el código (corrijo lo que dije antes):** guardan en Supabase como fuente de verdad (`l8_app_states`, `l8_durable_objects`, documentos, Storage); el disco local es caché o respaldo. No bloquean las réplicas **solo si** `SUPABASE_URL` y las claves de Supabase están definidas. **Comprobado en producción (2026-10-13, log de arranque): no lo están en el servicio de la plataforma**, así que hoy esos datos (claves de acceso `hashcod_keys`, `device_usage`, `durable_objects`, estado del editor/espacio de trabajo, comentarios) van solo al disco local de cada instancia: **bloqueaban la segunda réplica**. **Resuelto sin Supabase** (`user-state-store.php`): si el almacén PostgreSQL compartido está activo y Supabase **no** está configurado, `device_usage`, claves de acceso (`hashcod_keys`, siguen cifradas con la clave de la bóveda), editor de texto, chat/comentarios, estado del espacio de trabajo y durable objects usan ese almacén en vez de archivos locales (mismo contenido y formato; el chat añade líneas de forma atómica; cada alarma de un durable object se dispara una sola vez aunque varias réplicas ejecuten el despachador). Con Supabase configurado, o sin ninguno de los dos, el comportamiento no cambia (edición de escritorio: archivos locales). Si el almacén está activo pero no responde, las lecturas devuelven «ausente» y las escrituras fallan (se registra el motivo). Prueba: `CONSTANCIA_TEST_PG=… php tests/security/test-user-state-shared.php` (24 comprobaciones con instancias reales: proceso con copia propia del código y de `data_storage`, control sin almacén para cada módulo y prueba de mutación de la alarma). Los datos que ya estén en los archivos locales de la instancia actual se importan solos al almacén la primera vez que se leen (comprobado); los durable objects que solo existan en archivos locales no aparecen en `/api/do/list` hasta que se carguen una vez. |
| `drawdb-share` (enlaces compartidos), OpenCriptG (registro de unicidad de códigos), Diagramas (vistas previas y trabajos) | **Resuelto con el almacén compartido** (`shared-kv.php`, tabla `hc_kv` en PostgreSQL): lo crea una instancia y lo ven todas; OpenCriptG pasa a unicidad atómica global (`INSERT … ON CONFLICT`); las actualizaciones concurrentes usan bloqueo de fila. Se activa con `HASHCOD_STATE_DATABASE_URL` o, si falta, con `HASHCOD_SEAL_DATABASE_URL`; `HASHCOD_STATE_DATABASE_URL=off` lo desactiva. Con la base caída responde 503 (no usa estado local que otras instancias no ven). Prueba: `CONSTANCIA_TEST_PG=… php tests/test_shared_kv.php`. |
| `sync_queue`, `activity_logs`, `command_logs` | Cola de reintentos y registros por instancia: se pierden al reiniciar, no rompen la coherencia entre instancias. |
| `streamlit`, `openclaw`, `libreoffice`, `execution/workspace` | Espacios de trabajo del servidor, locales por instancia; solo administrador/ejecución aislada. |
| `security/vault.enc` | **Verificado y resuelto.** No se escribe desde la interfaz, pero la plataforma genera sola en ejecución tres secretos si no los configuras: `HASHCOD_PQC_ACTION_HMAC_SECRET` (solo si no hay `L8_DATA_ENCRYPTION_KEY`/clave maestra), `L8_ACCESS_GATE_COOKIE_SECRET` y el par ML-DSA-87 de acciones (`HASHCOD_ACTION_MLDSA87_*`). Con 2+ réplicas cada una habría generado los suyos (cookies y firmas inválidas entre réplicas). Con el almacén compartido PostgreSQL activo (`HASHCOD_STATE_DATABASE_URL` o `HASHCOD_SEAL_DATABASE_URL`) esos secretos se guardan allí cifrados (AES-256-GCM con la clave de la bóveda), el primero en escribir gana (INSERT atómico), el par ML-DSA es **una sola entrada** (nunca pk de una réplica con sk de otra) y un valor local ya existente se promociona al almacén. Variables de entorno siempre tienen prioridad: lo más simple es definir esos secretos en Railway. Prueba: `CONSTANCIA_TEST_PG=… php tests/security/test-secrets-shared.php` (14 comprobaciones, instancias = procesos con copia propia del código y de `vault.enc`, con control sin almacén). Requisito: la **misma** `L8_VAULT_MASTER_KEY` en todas las réplicas. |
| `repos`, `libreoffice`, cachés | Aceptable por instancia (se regeneran). |

Orden recomendado: (1) `REDIS_URL` + `L8_PHP_WORKERS` en una sola instancia; (2) constancias a Postgres (hecho en el código; falta migrar y activar `HASHCOD_SEAL_DATABASE_URL`); (3) verificar `vault.enc`; (4) solo entonces 2+ réplicas; (5) PHP-FPM.

## Monitoreo

`.github/workflows/uptime.yml` comprueba `https://hashcodcodespace.dev/healthz` y `/` cada 3 horas (200 en menos de 8 s, 3 intentos); si falla, GitHub avisa al dueño del repo. Antes corría cada 10 minutos junto con `keepalive.yml` (ahora solo manual): eso eran ~8.600 min/mes y agotaba los 2.000 min/mes gratis de Actions de un repo privado, bloqueando todo el CI. Para vigilar cada pocos minutos a coste cero, usar un monitor externo gratuito (p. ej. UptimeRobot o Better Stack, plan gratis) sobre `/healthz`. Las pruebas pesadas (imagen de producción, Windows, macOS) corren por cambios de Docker, por etiqueta `v*`, semanal/mensualmente o a mano.
