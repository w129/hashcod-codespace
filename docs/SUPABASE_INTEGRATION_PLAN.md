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

## Estado de la Fase 1 (implementada, desactivada por defecto)
Decisiones del propietario: plan gratuito de Supabase para Auth; correo + contraseña y GitHub; los usuarios del modo gratis ven la pantalla de cuenta para registrarse; escritorio fuera de esta fase.
Hecho: API `/api/platform-auth` (signup, login, logout, session, GitHub con PKCE), cookie de sesión firmada HttpOnly, pantalla de cuenta con el logo de la plataforma, exigencia en el servidor (`platformPeriodActive()`), migración de perfiles, pruebas (ver `WEB_DESKTOP_PARITY.md`).
**Pasos que hace el propietario, en este orden (la variable va al final):**
1. Supabase › Authentication › Providers › Email: activo. Decide «Confirm email»: con la opción activa el SMTP por defecto de Supabase envía muy pocos correos por hora (usa tu propio SMTP) y la cuenta no entra hasta confirmar; desactivada, entra al registrarse.
2. GitHub (https://github.com/settings/developers › New OAuth App): en «Authorization callback URL» pon la URL de callback que Supabase muestra en Authentication › Providers › GitHub (`https://<tu-proyecto>.supabase.co/auth/v1/callback`); copia el Client ID y genera un Client Secret; pégalos en Supabase y guarda. La pantalla solo muestra el botón si GitHub está activado en Supabase.
3. Supabase › Authentication › URL Configuration: Site URL `https://hashcodcodespace.dev` y, en Redirect URLs, `https://hashcodcodespace.dev/api/platform-auth?action=callback` (y cualquier otro dominio con el que se entre).
4. Aplicar la migración `supabase/migrations/20261016120000_account_profiles.sql`.
5. Railway: crear `HASHCOD_AUTH_SUPABASE_URL` (`https://<tu-proyecto>.supabase.co`) y `HASHCOD_AUTH_SUPABASE_KEY` (la clave **publishable**/anon, nunca la service-role) y confirmar que `L8_ACCESS_GATE_COOKIE_SECRET` es estable. **No definas `SUPABASE_URL`** solo para esto: con ella definida el resto de la plataforma (claves de acceso, estado del editor, durable objects) pasaría a guardar en Supabase en lugar del almacén actual (ver `SCALING.md`); **al final** crear `HASHCOD_REQUIRE_LOGIN=1`. Con la variable activa y Supabase Auth sin configurar, la entrada queda cerrada (falla cerrada) y la pantalla avisa de que el servicio de cuentas no responde. Para volver atrás basta quitar la variable.
**Segunda entrega (2026-10-16):** botón de cerrar sesión siempre visible; firma de recuperación ML-DSA-87 única por cuenta (se muestra una vez y rota al usarse); sesiones revocables (cuenta borrada, bloqueada o con recuperación); mes gratis atado a la cuenta; Fase 0 hecha (`SUPABASE_AUDIT_PHASE0.md`). **Paso nuevo tuyo para recuperación, sesiones revocables:** crear en Railway `HASHCOD_AUTH_SUPABASE_SERVICE_KEY` con la clave **secret/service_role** del proyecto (Project Settings › API Keys); sin ella esas dos funciones quedan apagadas (el mes atado a la cuenta no la necesita).
**Límites conocidos:** la firma de recuperación se muestra una sola vez (si se pierde no hay recuperación: se restablece desde el panel de Supabase); una sesión revocada termina en cuanto cada instancia vuelve a comprobarla (10 min por defecto); sin Turnstile en el registro (solo límite de intentos); escritorio sin cambios.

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
