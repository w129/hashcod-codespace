# Entrada de administrador: reto-respuesta ML-DSA-87 (post-cuántica)

Sustituye a la clave fija (y antes a la voz). Para entrar se **firma un texto de un solo uso** con tu clave secreta ML-DSA-87 (FIPS 204, NIST Categoría 5). El servidor solo guarda tu **clave pública**: no hay ningún secreto en Railway ni nada reutilizable.

## Cómo se entra
1. En la red autorizada (`38.196.115.0/24`) aparece la pestaña **Admin** (llave) a la derecha de "Crear cuenta". Fuera de esa red no aparece.
2. Se muestra un texto como `HASHCOD-ADMIN-V1|<tu IP>|<nonce>|<caducidad>`: atado a tu IP, vale 2 minutos y se acepta **una sola vez**.
3. Lo firmas en tu equipo con tu clave secreta (nunca sale de ahí):
   ```
   python3 scripts/mldsa87_access.py sign --secret mi-clave-secreta.txt --challenge "HASHCOD-ADMIN-V1|..."
   ```
   (o con tu firmador local ML-DSA-87; la firma es el base64 de la firma del texto en UTF-8).
4. Pegas la firma y pulsas **Entrar**: sesión de administrador de 1 hora (`ADMIN_SESSION_TTL` en `admin-device.php`).
5. Si falla, se emite un reto nuevo (el usado queda quemado). 5 fallos en 15 minutos bloquean esa IP.

## Preparar tu clave (una vez, en tu equipo)
```
python3 scripts/mldsa87_access.py keygen-json
```
Devuelve `public_key_b64` y `secret_key_b64`.
- **Clave secreta** → guárdala en un archivo `mi-clave-secreta.txt` solo en tu equipo, cifrado/con copia de respaldo. Nunca en Railway, chats ni capturas.
- **Clave pública** → en Railway, variable `HASHCOD_ADMIN_PUBKEY_B64` (no es secreta).

Sin esa variable la entrada no existe (no se ofrece y las rutas responden 404). Las variables anteriores (`HASHCOD_ADMIN_KEY_SHA256`, `DILITHIUM5_ADMIN_SIGNATURE`) **ya no se usan para esta entrada**: bórralas cuando compruebes que funciona.

## Seguridad
- Atado a la red autorizada, al IP que pidió el reto, a su caducidad y a un solo uso (Redis compartido entre réplicas si hay `REDIS_URL`; si no, por instancia).
- El servidor responde siempre el mismo mensaje al fallar (no dice si fue el reto, la repetición o la firma).
- Quien robe tu clave secreta y esté en la red autorizada entra: guárdala cifrada. Si la pierdes o se filtra, se pone una clave pública nueva.
- Sigue existiendo la CodeKey Jupyter ("Increase the HVV") como otra vía, sin cambios. La edición de escritorio (puente loopback) no cambia.
- **Hecho (2026-11-11):** doble prueba con passkey WebAuthn, prueba por acción, registro encadenado y respaldo de Shamir. Ver `docs/ADMIN_DUAL.md`. Con una llave registrada, la CodeKey deja de abrir la administración.

## La ventana
La ventana de entrada es un componente React (`center-empty-state-build/AdminKeyDialog.jsx`) hecho con **React Bits** (`DecryptedText`, `ShinyText`: `center-empty-state-build/react-bits/`), **Animate UI** (`Progress` para la cuenta atrás del reto y `Accordion` para la ayuda: `center-empty-state-build/animate-ui/`) y los átomos de **Beautiful UI** que ya usa la tarjeta de recomendación (chip, pastilla, botones). Licencias: React Bits y Animate UI son MIT + Commons Clause y se usan como parte de la aplicación (ver sus `LICENSE.md` y `UPSTREAM.md`); no se redistribuyen como colección de componentes.
- Cuenta atrás de 2:00 con barra que pasa a naranja en los últimos 20 s; al caducar pide un reto nuevo solo.
- `components/admin-device.js` solo hace las llamadas de red y entrega a esa ventana `challenge()` y `submit()`. En páginas donde no está el bundle del centro, usa su propia ventana sencilla (misma lógica).

## La página de administración (`/hashcod-admin`)
Al terminar la ventana del reto, el navegador abre `/hashcod-admin`: un panel con la estructura del dashboard de comercio de [akveo/ngx-admin](https://github.com/akveo/ngx-admin) (MIT; ver `center-empty-state-build/admin/UPSTREAM.md`) rehecho en React con componentes de Animate UI y la paleta blanco y negro de la plataforma.
- **Solo estadísticas reales de usuarios registrados.** Salen de `GET /api/admin/user-stats` (`admin-stats-lib.php`), que lee las cuentas de Supabase Auth con la clave de servicio (solo en el servidor) y devuelve **únicamente agregados**: total, nuevos hoy/7/30 días y los periodos anteriores, correo confirmado, activas en 7 y 30 días, suspendidas, cuentas por método de acceso y la serie diaria de 90 días. Nunca correos ni identificadores. Resultado en caché 60 s. Hasta 20.000 cuentas (si hubiera más, la página avisa).
- **Sin datos inventados:** si no se pueden leer las cuentas (falta la clave de servicio o Supabase no responde), el panel muestra el error y "Reintentar", sin cifras.
- **Qué cuenta como "registrado":** las cuentas de Supabase (el inicio de sesión actual de la plataforma). Las cuentas locales antiguas de `auth.php` no se incluyen.
- **Seguridad:** `admin-dashboard.php` comprueba en el servidor la red autorizada y el ticket firmado (sin ellos redirige a `/`); la API está bajo `/api/admin/*`, protegida con `adminRequire()`, y exenta solo del candado de "periodo de plataforma" para que el admin pueda verla antes de pulsar "Entrar gratis". La ruta es `/hashcod-admin` y no `/admin` porque `/admin` es una ruta señuelo del filtro anti-escáneres (`securityIsProbePath`).
- **Menú:** Usuarios, Negocio y Seguridad aparecen como "pronto" hasta definir su contenido.
- **Compilación:** `npm run build` en `center-empty-state-build` genera `components/admin-dashboard.bundle.{js,css}` (no se versionan); el Dockerfile comprueba que existan.
- **Móvil:** el menú lateral pasa a un cajón; sin scroll horizontal a 390 px.

## Usuarios › Cuentas
Menú **Usuarios › Cuentas** (`#cuentas`): todas las cuentas registradas en orden de pila (la más reciente arriba), con correo, método de acceso, estado (confirmada, suspendida), fecha de creación y último acceso; buscador por correo y «Mostrar más» de 50 en 50. Datos: `GET /api/admin/accounts` (`admin-accounts-lib.php`, mismas puertas que el resto del admin).
- **Contraseñas: no se muestran, ni es posible.** Supabase guarda solo un hash bcrypt que nadie puede leer; la API no lo devuelve y la prueba comprueba que nunca sale del servidor.
- **Eliminar (icono de papelera):** abre una ventana con casilla de confirmación (Animate UI) y envía `POST /api/admin/account-delete {id, email}`. El servidor vuelve a leer la cuenta y exige que el correo coincida (409 si no) antes de borrarla en Supabase; escribe una línea en `data_storage/security/admin-audit.log` (admin con IP en hash, id de la cuenta, correo enmascarado) e invalida la caché de estadísticas. No se puede deshacer.
- **Entrar a la cuenta (icono de entrada):** el botón está en la lista pero **desactivado**: entrar como otra persona exige crear una sesión de plataforma para esa cuenta, un cambio en el núcleo del inicio de sesión que necesita la autorización expresa del dueño. Pendiente de esa decisión.

## Usuarios › Sesiones
Menú **Usuarios › Sesiones** (`#sesiones`): cuántas veces entró cada cuenta y cuándo.
- **Resumen:** entradas de hoy, de los últimos 7 días (con las cuentas distintas) y registradas en total.
- **Por cuenta:** la lista (más reciente arriba) con el número de entradas y una barra relativa a la cuenta que más entra; cada fila se despliega (Accordion de Animate UI) con las fechas de sus últimas 10 entradas y el método (correo o GitHub).
- **Actividad reciente:** las últimas 100 entradas de todas las cuentas, agrupadas por día. Hay buscador por correo.
- **De dónde sale:** cada inicio de sesión con credenciales (contraseña, GitHub, o el que cierra el alta/recuperación) lo anota `hashcodAuthRecordLogin()` en el propio usuario de Supabase (`app_metadata.hashcod_logins`: contador exacto + las últimas 30 entradas con hora y método). No hay tabla nueva y sobrevive a los despliegues. Es de mejor esfuerzo: si Supabase tarda o falla, el inicio de sesión no se bloquea (cuesta como mucho unos segundos más).
- **Límites honestos:** el registro empieza cuando se despliega este cambio. De las cuentas anteriores Supabase solo recuerda la última entrada, y así se muestra («sin registro»). Se anota el inicio de sesión, no cada visita con la sesión ya abierta. API: `GET /api/admin/sessions` (`admin-sessions-lib.php`); no devuelve identificadores ni hashes.

## Negocio › Suscripciones

Tres herramientas en una sola vista (`#suscripciones`):

- **Pro por cuenta.** Se busca una cuenta por correo y se le asigna *Mensual* (30 días), *Anual* (365) o *A medida* (1–3650 días); si ya tenía Pro, el tiempo nuevo se suma al que le quedaba. Se puede quitar con confirmación. Rutas: `POST /api/admin/pro-grant` y `/api/admin/pro-revoke` (ticket de administrador; el correo debe coincidir con el id de la cuenta; cada cambio queda en `data_storage/security/admin-audit.log` con el correo enmascarado). La lista sale de `GET /api/admin/accounts` (campo `pro`).
- **Dónde se guarda y cómo se aplica.** En `app_metadata.hashcod_pro = {until, plan, by, at}` de la cuenta en Supabase (el usuario no puede escribir `app_metadata`). `platform-period-api.php` lo lee con la clave de servicio (`account-pro-lib.php`, caché de 60 s por instancia) y eleva la suscripción de esa sesión a Pro hasta `until`, en cualquier dispositivo; el cookie del periodo se reescribe en la siguiente carga, así que quitarlo tarda como máximo ese tiempo más una recarga. Requiere `HASHCOD_REQUIRE_LOGIN=1` y la clave de servicio de Supabase (sin ellas no se concede nada).
- **Pagos** (antes «Administrar pagos»): pegar el pedido de WhatsApp, confirmar el pago recibido y emitir el código de 6 dígitos (`/api/platform-subscription`, con la clave privada de solicitudes).
- **Solicitudes** (antes «Área privada de solicitudes»): lista de solicitudes de tokenización y cambio de estado (`/api/hashcod-tokenization`).

Pagos y Solicitudes conservan sus protecciones originales: la clave privada y el periodo de plataforma **de este navegador**. Si el administrador aún no entró a la plataforma con «Entrar gratis» en ese navegador, la vista lo dice.

## Acceso para IA (pestaña «IA» y Negocio › Solicitudes de IA)

Un agente de IA no entra por su cuenta: cada acceso lo aprueba el administrador.

1. La IA crea su cuenta con «Crear cuenta» (correo y contraseña normales).
2. En la pestaña **IA** (a la derecha de «Admin», visible para todos) envía una solicitud: nombre del agente, correo de esa cuenta, plan (`monthly`/`yearly`), tarea, referencia de pago y contacto opcionales. Recibe un `id` y un `secret` (solo se guarda su hash) con los que consulta el estado: `pending`, `approved` o `rejected` (con motivo).
3. La solicitud aparece en **Negocio › Solicitudes de IA** (pila, la más reciente primero; pestañas Pendientes/Resueltas). **Aprobar** da Pro a la cuenta con ese correo (plan de la solicitud o a medida) y exige que la cuenta exista; **Rechazar** guarda un motivo. Comprueba el pago antes de aprobar.

Para agentes que leen la API en lugar de la página: `GET /api/ai-access` devuelve la guía en JSON; `POST /api/ai-access/request` (5 por hora y dirección, un pendiente por correo, máx. 200 pendientes, cuerpo ≤ 4 KB) y `POST /api/ai-access/status` (30 por minuto). Son públicos y no conceden nada por sí mismos. El texto que escribe la IA es no confiable: se guarda acotado (sin caracteres de control) y se muestra siempre como texto plano. Las rutas del administrador (`/api/admin/ai-requests`, `/api/admin/ai-request-decide`) exigen el ticket de administrador y cada decisión queda en `admin-audit.log`.

Las solicitudes se guardan en `data_storage/security/ai-requests.json` (bloqueo de archivo; variable `HASHCOD_AI_REQUESTS_FILE` solo para pruebas). Si el despliegue no conserva `data_storage`, las pendientes se pierden al redesplegar.
