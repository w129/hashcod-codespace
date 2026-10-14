# Oferta fundador de Hashcod Pro

Rutas canónicas PHP: `/fundador`, `/fundador/acceso-admin`, `/fundador/admin`, `/api/fundador`. El archivo administrativo directo también exige el ticket administrativo validado en el servidor. Las rutas funcionan bajo los alias existentes `/l8` y `/l8-codespace` y en el runtime loopback de la edición de escritorio, con conexión a la misma base central. No existe contador local ni precio aceptado desde JavaScript.

## Activación

1. Aplicar `supabase/migrations/20261014135639_founder_price.sql` tras la migración de suscripciones existente. Es aditiva; la oferta empieza **cerrada**.
2. Desplegar `hashcod-shared-cloud` con los módulos existentes completos y las versiones nuevas de `index.ts`, `subscription.ts`, `founder.ts`.
3. Desplegar el código PHP/HTML y los recursos de la campaña juntos; reconstruir el instalador `desktop-latest` desde la misma revisión como exige `WEB_DESKTOP_PARITY.md`.
4. Abrir `/fundador/acceso-admin` e introducir la clave administrativa existente. El backend reutiliza `tokenization.auth` y su cookie HttpOnly/ticket HMAC con revisión y vencimiento de 15 minutos.
5. Abrir la oferta desde el panel. Comprobar que el sitio hosted y el escritorio muestran el mismo cupo antes de publicar el carrusel.

No guardar secretos en archivos de campaña. Reutilizar la configuración existente `HASHCOD_SHARED_CLOUD_URL`, claves del servidor y de cookie; sus valores no se devuelven a la interfaz. No se crearon credenciales ni se confirmó ningún pago real durante las pruebas.

## Precio, cupo y pago

El servidor almacena US$10 mensual para fundador y US$20 mensual normal. El plan anual existente conserva su flujo previo; esta campaña no inventa un precio fundador anual. El usuario prepara su referencia/UTM al abrir WhatsApp, sin consumir una plaza. Un administrador confirma el pago y emite un código de seis dígitos enlazado a esa referencia, almacenado únicamente como HMAC. Emisión, cancelación y canje comparten el bloqueo transaccional de la oferta, más el de referencia cuando corresponde.

Un código fundador pendiente reserva capacidad operativa por los 15 minutos del mecanismo existente. **El contador ocupado solo aumenta al canjear**, y jamás supera 50. La disponibilidad para nuevas compras considera reservas pendientes; no se dice que todos los cupos están ocupados mientras solo están pendientes. Un pago con código vencido exige revisión del asesor/reemisión; nunca cambiarlo silenciosamente a precio normal. Si la oferta se cierra, los códigos válidos ya confirmados pueden canjearse, y los fundadores activos pueden renovar.

Las plazas representan los primeros 50 registros efectivamente activados en total, no un cupo que se recicle al cancelar. El descuento se mantiene si se renueva antes del vencimiento, incluso si la oferta está cerrada. Cancelar deja vigente el acceso ya pagado hasta su vencimiento y pierde permanentemente el descuento para esa referencia. La recontratación o una invitación nunca rehabilitan un descuento perdido. El plan anual anterior puede usarse sin inventar un precio fundador anual: mientras no haya interrupción ni cancelación se conserva la elegibilidad al precio mensual fundador al regresar al pago mensual. Emitir un código anual sin canjearlo no modifica la suscripción ni el descuento.

Cada fundador activo puede emitir dos enlaces de invitación en total. Cada enlace admite una referencia nueva y se valida con HMAC, sin revelar tokens de acceso. Crear o aceptar una invitación no consume plaza; el canje posterior participa en el mismo límite de 50. Las invitaciones no garantizan plaza y no funcionan si el fundador dejó de estar activo.

## IA, BYOK y entrada gratuita

`ai-spend-guard.php` conserva límites diarios existentes y su interruptor global. Para solicitudes con clave pagada por el servidor en cuentas Pro se añade un contador PostgreSQL de 25 solicitudes por mes UTC, compartido entre canales/instancias y la edición de escritorio. Los campos del navegador no pueden elevar esta cuota; el servidor decide qué autenticación de proveedor está usando.

`ai-chat.php` invoca el guardia solo para autenticación resuelta `env_*`; las claves/OAuth del usuario conservan su ruta BYOK y el usuario paga al proveedor. BYOK no consume la cuota incluida ni modifica el límite global diario de claves del servidor. El peor caso de solicitudes incluidas de las 50 referencias fundador es 50 × 25 = 1.250/mes; otros clientes o el modo gratuito pueden seguir usando los flujos previos y sus límites respectivos. El límite de la cola de certificación de 25 solicitudes UTC permanece separado.

La acción `trial` de `/api/fundador` llama al modo `period.free` existente de diez días. Conserva el consentimiento y las restricciones gratuitas existentes; no concede Pro ni modifica la renovación técnica del modo gratuito.

## Seguridad y pruebas

Cada mutación PHP valida método, origen, JSON de hasta 4 KiB, CSRF ligado a la identidad firmada y límite de tasa. El Edge valida nuevamente identidad, ticket administrativo/revisión, entradas y tasa. Precio, periodo, fechas y asignación vienen del servidor y del reloj PostgreSQL. Las tablas nuevas tienen RLS sin políticas públicas y permisos revocados a `public`, `anon`, `authenticated`. Los errores 5xx del proveedor se sustituyen por texto público genérico.

Ejecutar `tests/founder-postgres.cjs` contra PGlite aislado (requiere herramientas de desarrollo `@electric-sql/pglite`, `esbuild`) para probar SQL real, privacidad, autorización, precios, invitaciones, cancelación, 50 plazas y cuota mensual. PGlite tiene una única sesión y serializa las transacciones del harness: comprueba SQL y resultados, pero no reemplaza una prueba de concurrencia real entre varias conexiones PostgreSQL ni un ensayo de Redis entre réplicas. Las herramientas no son dependencias del frontend.

## Límites pendientes

El acceso sin cuenta se vincula a una cookie HttpOnly firmada/referencia, no a una identidad humana verificada. Borrar cookies o cambiar de equipo produce una referencia nueva y no permite detectar que una persona anteriormente cancelada es la misma; tampoco hay recuperación entre equipos. Mantener una prohibición por persona requeriría identidad estable verificada por el asesor y una política de privacidad específica. Los códigos y tickets no se deben pegar en repositorios ni logs.

La confirmación de pago sigue siendo manual; este flujo no consulta al banco ni a WhatsApp y no automatiza cobros. La cuota cuenta intentos admitidos antes de contactar al proveedor (los fallos del proveedor pueden consumir una solicitud), para evitar facturación sin control. La construcción/instalación real de Windows y un pago real deben verificarse después de desplegar. El panel y los endpoints fallan cerrados si el servidor central no está disponible; no generan disponibilidad ficticia sin conexión.

Las herramientas reproducibles de prueba pueden instalarse en un directorio temporal: `npm install --prefix /ruta/temporal @electric-sql/pglite@0.5.9 esbuild@0.28.2 @php-wasm/cli@3.1.58`. Desde la raíz del repositorio ejecutar `NODE_PATH=/ruta/temporal/node_modules node tests/founder-postgres.cjs`, `NODE_PATH=/ruta/temporal/node_modules node tests/founder-php.cjs` y `node tests/founder-frontend.cjs`. No son dependencias del navegador.

## Continuidad del instalador cuando Actions no tiene almacenamiento

El workflow de escritorio mantiene todas las compilaciones, verificaciones y comparación de hashes de paridad. Si falla la subida de la imagen Bash a Actions, una transferencia alternativa genera un ZIP de esa misma imagen, lo publica en una prerelease temporal `desktop-build-<run_id>` y Windows valida su SHA-256 antes de extraerlo. Solo funciona para ejecuciones del mismo repositorio, que debe seguir siendo privado; los forks no reciben permisos nuevos. El token del workflow existente basta. Un trabajo final intenta borrar exclusivamente esa release/tag recién creados, comprobando el nombre del run y la marca de propiedad, sin borrar artefactos ni releases anteriores. Una cancelación abrupta o caída de la API puede impedir esa limpieza; el archivo seguiría privado con su tag exacto.

La subida opcional del instalador a Actions puede fallar por cuota sin impedir su publicación estable mediante el mecanismo existente en main, después de que todas las pruebas y la verificación del instalador pasen. Iris también mantiene obligatorios construcción y capturas; solo su subida opcional de evidencia deja de bloquear por cuota. Las pruebas de workflow usan GitHub CLI simulado y nunca crean ni borran recursos reales; la transferencia y compilación reales aún deben observarse en CI.
