# Plan: ampliar la integración de Supabase en el backend de Hashcod Codespace

Estado: **plan, nada implementado**. Pedido del propietario: Auth (acceso obligatorio y guardado en Supabase), Realtime, Cron + Queues y Vector (pgvector). Se avanza por fases, con interruptor (flag) y reversión en cada una.

## Punto de partida (leído del repositorio)
- **Ya usa:** Postgres vía REST/RPC (`supabase.php`: `supabaseRequest`, con circuit breaker), Storage (buckets y subidas firmadas: `hashcod-file-vault*.php`, `hashcod-workspace-blob.php`) y Edge Functions (`supabase/functions/hashcod-shared-cloud`: periodo/prueba gratis, suscripción, almacenamiento, tokenización, revisión, etc.).
- **Migraciones:** `supabase/migrations/*` (la última, `20261014120000_free_trial.sql`). La mayoría de tablas ya activan RLS.
- **Acceso hoy:** compuerta de entrada (`mldsa-access.php`, cookie sellada `hashcod_platform_period_v1`, consentimiento de políticas) con modo gratis/Pro; el registro/login propio de `auth.php` guarda usuarios en `data_storage/auth/users.json` (local, no en Supabase).
- **No usa todavía:** Supabase Auth, Realtime, pg_cron/colas, pgvector.
- Supabase se llama **solo desde el servidor** (claves en variables de entorno); eso no cambia.

## Fase 0 — Línea base y endurecimiento (antes de añadir nada)
- Auditar RLS tabla por tabla, uso de la clave de servicio (`SUPABASE_SECRET_KEY`) y qué endpoints la reciben; confirmar que el navegador nunca ve secretos.
- Medir tiempos y fallos actuales (circuit breaker, errores 5xx) para comparar después.
- Entregable: informe corto + correcciones de lo urgente. Riesgo: bajo.

## Fase 1 — Supabase Auth: iniciar sesión antes de entrar
Objetivo: nadie entra a la plataforma sin cuenta; la cuenta vive en Supabase.
- **Diseño:** el navegador pide el acceso a un endpoint PHP propio (nunca guarda secretos); PHP valida el JWT de Supabase en el servidor (clave pública/JWKS), fija una cookie de sesión sellada HttpOnly y la compuerta existente pasa a exigirla. La interfaz solo muestra, el servidor decide.
- **Métodos:** correo + contraseña y enlace mágico; proveedores sociales (p. ej. Google) como opción. A decidir por el propietario.
- **Se conecta con lo que ya existe:** el mes gratis y la suscripción pasan a colgar del `user_id` (hoy dependen de una identidad anónima con tope por red), manteniendo Turnstile, límites de tasa y consentimiento de políticas.
- **No se toca:** autorización de administración y Windows Hello/WebAuthn; el acceso de administrador sigue su propio camino.
- **Migración:** usuarios actuales de `auth.php` (users.json) a Supabase con restablecimiento de contraseña; sin copiar contraseñas.
- **Pruebas:** tests PHP de validación de JWT (expirado, firma errónea, audiencia), E2E de entrada, regresión de la compuerta y del mes gratis.
- **Riesgos:** bloqueo de usuarios existentes; correo transaccional (el SMTP por defecto de Supabase es limitado: hará falta un SMTP propio); coste por usuarios activos según el plan de Supabase; abuso del mes gratis con cuentas múltiples (mantener el tope por red/dispositivo).
- **Paridad con escritorio:** la edición local (127.0.0.1/Electron) necesita una política explícita: exigir sesión en línea o permitir uso sin conexión con período de gracia. A decidir.
- **Reversión:** flag `HASHCOD_REQUIRE_LOGIN`; apagado vuelve a la compuerta actual.

## Fase 2 — Cron + Queues (pg_cron y colas en Postgres)
- Sustituir tareas sueltas (`cleanup-platform-registration.php`, limpiezas, recordatorios) por trabajos programados dentro de Postgres.
- Cola para pedidos y trabajos diferidos (p. ej. los pedidos de la mini red neuronal), con reintentos y registro.
- **Pruebas:** idempotencia y reintentos; **riesgo:** trabajos duplicados, coste de ejecución. Reversión: desactivar el trabajo programado.

## Fase 3 — Realtime
- Primer caso: sincronizar el autoguardado de Hashcod Craft y los espacios compartidos entre pestañas/dispositivos del mismo usuario.
- Canales por usuario con RLS (nadie escucha datos de otro); presencia solo si se justifica.
- **Riesgos:** fuga entre usuarios por una política mal escrita (prueba obligatoria con dos cuentas), coste por conexiones simultáneas.

## Fase 4 — pgvector
- Primer caso: búsqueda semántica sobre contenido **público** (ayuda y documentación). Los documentos del usuario solo entrarían con su consentimiento explícito.
- Requiere un proveedor de embeddings en el servidor (clave en servidor, tiempos de espera, límite de gasto) y decidir su coste y privacidad.

## Reglas transversales
- Cada fase: migración versionada en `supabase/migrations/`, RLS activo, pruebas ejecutadas antes de fusionar, documentación en este archivo y en `WEB_DESKTOP_PARITY.md`, y revisión de seguridad.
- Variables de entorno nuevas se documentan; ningún secreto en el repositorio.
- Los despliegues de migraciones y funciones de Supabase los aplica el propietario (o se le indica el paso exacto).

## Decisiones pendientes del propietario
1. Métodos de acceso (correo/contraseña, enlace mágico, Google).
2. Qué pasa con los usuarios actuales y con quien ya usa el modo gratis anónimo.
3. Política del escritorio sin conexión.
4. Plan de Supabase y límite de gasto aceptable (Auth, Realtime y embeddings tienen coste).
5. Proveedor de embeddings para la Fase 4.

## Nota sobre REA
REA (ver sección 14 de `AGENTS.md`) es una herramienta de ingeniería inversa y no es necesaria para integrar un servicio con documentación pública como Supabase; este plan se hizo leyendo el código propio.
