# Trabajos en segundo plano en C# (`hashcod-jobs/`)

Parte de la migración del backend fuera de PHP: las tareas pesadas que PHP hacía dentro de su único proceso pasan a un
programa en C#, compilado a un binario nativo (NativeAOT, unos 11 MB, sin runtime .NET en la imagen). Corre dentro del
mismo servicio de Railway; no hay servicio nuevo ni proceso fijo en memoria.

## Qué hace hoy

`hashcod-jobs ots-maintenance`: la parte de OpenTimestamps del mantenimiento de las constancias
(`constancia-maintenance.php`):

- confirma en los calendarios las pruebas pendientes (hasta 50 por corrida, las que llevan 30 min sin revisarse);
- ancla las constancias que no tienen prueba (hasta 20 por corrida).

Mismas consultas, mismos límites y las mismas filas que escribe PHP, byte por byte. Antes PHP lo hacía después de una
respuesta, en el mismo proceso que atiende a los visitantes, y cada llamada a un calendario (hasta 15 s) los dejaba
esperando. PHP conserva su mantenimiento horario como respaldo: encuentra la parte de OpenTimestamps ya hecha y sigue con
los reintentos de webhooks.

Solo con el libro en PostgreSQL (`HASHCOD_SEAL_DATABASE_URL`). Con SQLite (un solo escritor) el binario sale sin hacer
nada y PHP sigue como antes.

## Cuándo corre

El servidor en Rust (`rust-gateway/src/jobs.rs`) lo lanza como proceso aparte cuando llega una petición, a lo más una vez
cada `HASHCOD_JOBS_OTS_EVERY` segundos (1200 por defecto), sin retrasar esa petición. Va atado al tráfico a propósito: un
temporizador propio mantendría despierto el servicio de Railway (que se apaga sin tráfico) y subiría el costo. El binario
además reserva su turno en la base (`maintenance_runs`, nombre `ots-dotnet`), así que dos instancias nunca lo corren a la vez.

## Variables

| Variable | Efecto |
|---|---|
| `HASHCOD_JOBS=0` | el servidor en Rust no lo lanza |
| `HASHCOD_JOBS_OTS_EVERY` | segundos entre corridas (mínimo 60, por defecto 1200) |
| `HASHCOD_JOBS_BIN` | ruta del binario (por defecto `/usr/local/bin/hashcod-jobs`) |
| `HASHCOD_MAINTENANCE=off` | lo apaga igual que al mantenimiento de PHP |
| `HASHCOD_OTS_CALENDARS` | los mismos calendarios que usa PHP (`off` = no anclar) |

## Pruebas

- `hashcod-jobs selftest`: vectores de RIPEMD-160 y vuelta completa de una prueba (también corre al construir la imagen).
- `tests/test_hashcod_jobs_parity.php`: C# frente a `constancia-ots.php` en cientos de pruebas, respuestas de calendario y
  entradas dañadas generadas al azar, más el lector de `.cod` y las reglas de la URL de PostgreSQL.
- `tests/test_hashcod_jobs_postgres.php`: de punta a punta en PostgreSQL con calendarios HTTPS locales; la prueba
  confirmada por C# es byte por byte la que escribe PHP.

Las dos corren en GitHub Actions (`.github/workflows/hashcod-jobs.yml`). En local:

```
dotnet publish hashcod-jobs/HashcodJobs.csproj -c Release -r linux-x64 -o hashcod-jobs/out
HASHCOD_JOBS_BIN=hashcod-jobs/out/hashcod-jobs php tests/test_hashcod_jobs_parity.php
CONSTANCIA_TEST_PG=postgres://postgres:postgres@127.0.0.1:5432/postgres HASHCOD_JOBS_BIN=$PWD/hashcod-jobs/out/hashcod-jobs php tests/test_hashcod_jobs_postgres.php
```
