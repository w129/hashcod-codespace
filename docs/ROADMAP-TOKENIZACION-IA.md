# Hoja de ruta: tokenización de lo creado con IA

Estado al 5 de noviembre de 2026 (22:30 UTC). Objetivo: que Hashcod Codespace sea la plataforma esencial para **registrar,
probar y verificar** lo que se crea con IA, y para **integrarlo en sistemas y procesos** de otros, sin eliminar nada
de lo que ya existe.

## 1. Lo que ya existe

| Pieza | Qué hace | Dónde |
|---|---|---|
| Constancias PSOT | Credencial W3C firmada (Ed25519, `eddsa-jcs-2022`), sello de tiempo RFC 3161, libro de solo-anexión, PDF/A con el `.cod` dentro | `constancia-lib.php`, `docs/CONSTANCIA.md` |
| Procedencia de IA | Modelo/herramienta, aporte humano y **huella del prompt** (el prompt nunca sale del navegador), firmados dentro de la credencial | Formulario del admin, `/verify`, PDF, `hcod verify --prompt` |
| Lotes de creaciones | Una constancia Merkle con procedencia **por archivo** | Formulario del admin, `/verify`, `hcod` |
| Solicitudes → constancia | Files → solicitud con procedencia → «Emitir constancia» con todo precargado → vínculo HC-… visible para la cuenta | `TokenizationTool.jsx`, Edge `tokenization.ts` |
| Prueba portable | JSON-LD firmado, idéntico byte a byte; pasos para verificar sin la plataforma | `/api/constancia/public/{N}.jsonld`, `/verify` |
| API por lotes | Hasta 50 verificaciones por consulta, CORS abierto, privadas nunca revelan coincidencias | `POST /api/constancia/public/verify-batch` |
| Verificar lote (web) | Arrastrar archivos, huellas en el navegador, tabla y CSV | `/verificar-lote` |
| Webhooks firmados | `constancia.issued` / `revoked`, HMAC-SHA256, anti-SSRF, reintentos, registro | Admin › Constancias › Integraciones |
| Guía para desarrolladores | Ejemplos copiables (curl, Node, Python, PHP); el ejemplo PHP se prueba de verdad | `/integraciones` |
| Insignia embebible | «Constancia Hashcod · HC-… · vigente/revocada», se puede incrustar en cualquier web | `/badge/HC-….svg`, «Muéstralo en tu web» |
| Accesos del creador | JSON-LD, enlace, insignia y procedencia en «Mis constancias» | `SealTool.jsx` |
| Métricas | Emitidas por mes, % con procedencia de IA, verificaciones públicas (sin datos personales), webhooks | Admin › Constancias › Resumen |
| Auditoría | Corregidos: coste de la API por lotes, bloqueo del contador, entregas duplicadas, NAT64 | `docs/CONSTANCIA.md` |
| Anclaje en Bitcoin | Prueba OpenTimestamps por constancia, «Confirmada en Bitcoin, bloque N» | `/verify`, `.ots` |
| Transparencia | Cabeza del libro firmada, historial de anclas y cadena comprobada en vivo | `/transparencia` |
| SDK | Verificación sin dependencias (Node.js y Python), descargable desde el dominio | `sdk/`, `/sdk/…`, `/integraciones#sdk` |
| Credencial de contenido | Manifiesto firmado inspirado en C2PA (origen digital IPTC, procedencia, constancia), también **dentro del PDF/A** | `HC-….content-credential.json`, `/verify` |
| Comprobar manifiesto | PDF o `.json` verificado en el navegador, con el archivo original opcional | `/verificar-manifiesto` |
| Página pública | Qué es tokenizar con IA en Hashcod y todas las herramientas | `/constancias` |
| Lotes de autoservicio | Hasta 200 archivos con procedencia por archivo desde «Mis constancias» | `SealRequests.jsx` |
| Novedades | Aviso de solicitudes emitidas/rechazadas y punto en el botón del sello | «Mis constancias» |
| Cola y CSV del admin | Pendientes, tiempo hasta emitir, semanas; exportación CSV de cada gráfico | Admin › Constancias › Resumen |
| Accesibilidad | Auditoría automática (contraste, nombres, encabezados, teclado, foco) de público, cuenta y admin | `tests/e2e/test_constancia_a11y.js` |

## 2. Lo que necesito de ti (Emil)

| Acción | Para qué | Cómo |
|---|---|---|
| **Aplicar 2 migraciones de Supabase** (si no lo hiciste) | Procedencia de IA en solicitudes y vínculo solicitud↔constancia | SQL Editor: `20261105120000_tokenization_ai_provenance.sql` y `20261105130000_tokenization_constancia.sql`; luego `npx supabase functions deploy hashcod-shared-cloud --project-ref azzzmfwoqcbvsfjvmqyz --no-verify-jwt` |
| ~~Cron de webhooks~~ (ya no hace falta: mantenimiento automático cada hora) | Que los reintentos salgan puntuales aunque nadie abra el panel | Railway › Cron: `php scripts/constancia-webhooks-deliver.php` cada 5 min |
| ~~Cron de Bitcoin~~ (ya no hace falta: mantenimiento automático cada hora) | Confirmar los anclajes aunque el dueño no abra «Mis constancias» | Railway › Cron: `php scripts/constancia-ots-upgrade.php` cada hora; una vez: `php scripts/constancia-ots-stamp.php` para las constancias anteriores |
| **Monitor externo gratuito** (opcional) | Vigilar la caída cada pocos minutos sin gastar minutos de GitHub | UptimeRobot o Better Stack (plan gratis) sobre `https://hashcodcodespace.dev/healthz` |
| **Decidir la licencia del SDK** | Hoy los dos paquetes dicen MIT (uso libre por terceros) | Confirmar o indicar otra |
| **Cuentas en npm y PyPI** (opcional) | Publicar el SDK en los registros oficiales además de en el dominio | Crear las cuentas; las claves irían en GitHub Secrets, nunca en el chat |
| **Enlace de «Beautiful UI»** | Estudiar la biblioteca correcta como referencia de diseño | Pasar el enlace |
| **Volumen persistente** | Que el SQLite de constancias sobreviva a los despliegues | Railway › Volume en `/var/www/html/data_storage` (o `HASHCOD_SEAL_DATABASE_URL` a PostgreSQL) |

## 3. Propuestas priorizadas (próximas semanas)

| Prioridad | Propuesta | Impacto | Esfuerzo | Riesgo |
|---|---|---|---|---|
| **1** | **Anclaje en Bitcoin con OpenTimestamps** para cada constancia (gratis, sin cripto propia) — **hecho** | Muy alto: prueba pública e independiente de la fecha, verificable con `ots verify` | Medio | Los calendarios tardan horas en confirmar; hay que «actualizar» la prueba |
| 2 | **Solicitud de constancia de autoservicio** desde «Mis constancias» con pago (Pro) y revisión del admin — **hecho** | Alto: el creador no depende de un mensaje | Medio | Abuso → mantener revisión humana |
| 3 | **Credenciales de contenido (C2PA)** incrustadas en imágenes/PDF emitidos — **manifiesto lateral hecho** (`HC-….content-credential.json`); falta incrustarlo | Alto para medios y agencias | Alto | Formato complejo; empezar por un manifiesto lateral |
| 4 | **Claves de API por integrador** con cuotas propias para la API por lotes — **hecho** | Medio-alto para empresas | Bajo-medio | Gestión de secretos |
| 5 | **Registro público de transparencia** (cabeza del libro firmada y publicada a diario) — **hecho** (`/transparencia`) | Medio | Bajo | Ninguno relevante |
| 6 | **SDK mínimo** (npm/pip) que verifique JSON-LD + firma de webhooks — **hecho** (`sdk/`, descarga en `/sdk/…`) | Medio | Medio | Mantenimiento |

**Siguientes propuestas** (aún no hechas):

| Prioridad | Propuesta | Impacto | Esfuerzo | Riesgo |
|---|---|---|---|---|
| 7 | **C2PA dentro de imágenes** (JUMBF en JPEG/PNG), además del PDF | Alto para medios y agencias | Alto | Formato complejo; validar con herramientas C2PA |
| 8 | **Avisos por correo** de solicitudes emitidas/rechazadas | Medio | Bajo-medio | Hoy no hay proveedor de correo: Emil decide cuál |
| 9 | **Llave del emisor en un KMS/HSM** en lugar del servidor | Alto (seguridad) | Medio | Migración de claves; las retiradas siguen en `did.json` |
| 10 | **Pruebas e2e de constancias en CI** (HTTP, Chromium, accesibilidad) | Medio | Bajo | Minutos gratis de GitHub limitados: ejecutarlas solo al tocar constancias |

Riesgos generales: la llave del emisor vive en el servidor (no HSM); el CI de GitHub está limitado a los minutos
gratis (ya reducido); la cola de webhooks depende del volumen persistente.

## 4. En curso

**Prioridad 1 — OpenTimestamps.** Cada constancia se envía a los calendarios públicos de OpenTimestamps (solo un
SHA-256 de la credencial firmada; nada privado). La prueba `.ots` se descarga junto al JSON-LD y se verifica con el
cliente estándar (`ots verify HC-….credential.jsonld.ots`) en cuanto Bitcoin confirme el bloque. **Hecho:** anclaje al emitir
y actualización automática a «Confirmada en Bitcoin, bloque N» (cron y al abrir «Mis constancias»).
