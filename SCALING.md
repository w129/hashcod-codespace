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

## Activar varios procesos (opcional, desactivado por defecto)

`docker-entrypoint.sh` lee `L8_PHP_WORKERS` (entero 2–16; cualquier otro valor se ignora con un aviso). Defínela en Railway → Variables, prueba primero en un entorno de staging con `k6` y vigila errores y memoria. PHP documenta `PHP_CLI_SERVER_WORKERS` como experimental; el reemplazo correcto a largo plazo es PHP-FPM, que exige cambiar la imagen base (`php:*-fpm`) y no se pudo probar sin Docker.

El limitador de tasa y los bloqueos de IP guardan estado en archivos (no en memoria del proceso), así que varios procesos en el mismo contenedor comparten el límite. Una prueba de concurrencia exacta del limitador con varios procesos queda pendiente.

## Por qué todavía no hay varias réplicas

Cada réplica tendría su propio `data_storage/`. Estado que hoy vive ahí y rompería o debilitaría la plataforma (inventario por nombres de ruta; no verifiqué cada caso):

| Estado | Riesgo con réplicas |
|---|---|
| `security/mldsa-replay`, `security/pqc-actions` | La protección anti-replay deja de ser global: se podría repetir una prueba en otra réplica. |
| `security/` (límites de tasa, bloqueos de IP, circuit breakers, telemetría) | Límites y bloqueos por réplica, no globales. |
| `admin-sessions` (sesiones PHP en archivos) | Sesión válida solo en la réplica que la creó, salvo afinidad de sesión. |
| `constancia/` (SQLite + `issuer.seed`) | SQLite admite un solo escritor: numeración y libro se romperían con dos réplicas. Necesita Postgres o una sola instancia. |
| `security/vault.enc`, `.vault_master`, `hashcod_keys` | Secretos y llaves por réplica. |
| `device_usage`, `durable_objects`, `sync_queue`, `diagram`, `tiptap`, `drawdb-share` | Datos de usuario que deben ser compartidos. |
| `repos`, `libreoffice`, cachés (`security/cache`, `threat_cache`) | Aceptable por réplica (se pueden regenerar). |

Orden recomendado: (1) medir con `k6`; (2) `L8_PHP_WORKERS` en una sola instancia más grande; (3) mover anti-replay, límites y sesiones a un almacén compartido (Redis/Postgres) y constancias a Postgres; (4) solo entonces 2+ réplicas; (5) PHP-FPM.

## Monitoreo

`.github/workflows/uptime.yml` comprueba `https://hashcodcodespace.dev/healthz` y `/` cada 10 minutos (200 en menos de 8 s, 3 intentos); si falla, GitHub avisa al dueño del repo. `keepalive.yml` ahora apunta a Railway (dominio y origen `*.up.railway.app`) y también falla si alguno no responde 200.
