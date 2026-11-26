# Auditoría de OpencriptG · noviembre de 2026

Revisión a fondo, al estilo **Thermos** (github.com/cursor/plugins, MIT), con el skill propio `auditoria-opencriptg`
(`.claude/skills/`).

**Alcance:**
- el candado de entrada y el bootstrap (`opencriptg-web/cmd/desktop/lock.go`);
- la Consigna (`hashcod-consigna-lib.php`, `scripts/consigna.php`, `/api/admin/consigna`, `/c/<código>.<firma>`);
- los Avisos (`hashcod-notify-lib.php`, `scripts/apprise_send.py`, `/api/admin/notify`).

Cada hallazgo se comprobó de punta a punta. Los de prioridad media se corrigieron escribiendo primero la prueba que fallaba.

## Corregidos

### Media · Candado de entrada: los intentos simultáneos se saltaban la espera entre fallos

- **Dónde:** `lock.go`, en `unlock` y `resume`.
- **Qué pasaba:** la espera tras un fallo (1 s, 2 s… 32 s) se comprobaba antes de calcular el Argon2id (64 MiB) y sin bloquear.
  - N intentos a la vez pasaban todos la comprobación, y la prueba lo reprodujo: 8 de 8 llegaron a comprobar el code.
  - Eso anulaba el freno a la fuerza bruta.
  - Además permitía agotar la memoria con muchos Argon2id en paralelo.
  - El riesgo era acotado: el panel exige antes la sesión de administrador, y los codes tienen 128 bits o más.
- **Corrección:**
  - un intento a la vez (`lockGate.try`), así la espera vale para todos;
  - lo mismo en `lockCreate`, donde dos «crear» simultáneos dejaban guardado un archivo cuyo code ya no abría.
- **Prueba:** `TestLockConcurrentAttemptsAreThrottled`.

### Media · Avisos: SSRF hacia la red interna

- **Dónde:** `notifyUrlProblem` y `apprise_send.py`.
- **Qué pasaba:** un destino autoalojado (`jsons://`, `ntfys://`, `mailtos://`…) podía apuntar a sitios internos, y el servidor
  les enviaba peticiones:
  - `127.0.0.1:8097` (FileCodeBox);
  - `169.254.169.254` (metadatos de la nube);
  - la red privada de Railway (`*.railway.internal`, `fd12::/16`).
- **Corrección:** se rechazan las IP privadas, locales, reservadas, de CGNAT o multicast, y los nombres internos.
  - También un nombre que resuelva a una de ellas.
  - Se comprueba al guardar y otra vez justo antes de enviar, por si el nombre cambia de IP después.
  - `HASHCOD_NOTIFY_ALLOW_PRIVATE=1` lo permite a propósito (pruebas, o un webhook interno).
- **Prueba:** `tests/test_notify.php`, sección «sin SSRF».

### Baja · Avisos: un destino que no se podía descifrar se saltaba en silencio

- **Qué pasaba:** si cambiaba la clave de datos, ese destino dejaba de recibir avisos sin que nada lo indicara.
- **Corrección:** ahora queda marcado como fallido, con el motivo.
- **Prueba:** `tests/test_notify.php`.

### Baja · Consigna: el token de FileCodeBox quedaba un instante legible por otros

- **Qué pasaba:** el archivo de sesión en `/tmp` se creaba con la `umask` por defecto y luego pasaba a `0600`.
- **Corrección:** se crea directamente con `umask 0077`.

## Anotados, sin cambiar

Son de prioridad baja y no son explotables en el despliegue actual.

- **Consigna, copia cifrada:**
  - el AAD de AES-GCM es el mismo para todos los trozos;
  - quien pudiera escribir en la base compartida podría intercambiar dos trozos cifrados entre sí (no leerlos ni falsificarlos);
  - atarlo a la clave del trozo exige volver a cifrar toda la copia: queda para una migración propia.
- **Consigna, subida por trozos:**
  - dos peticiones simultáneas del mismo trozo pueden duplicarlo;
  - `finish` lo detecta, porque el tamaño no coincide, y la subida se repite;
  - sin corrupción silenciosa.
- **Consigna, enlace público:**
  - sin `HASHCOD_PUBLIC_ORIGIN`, el host del enlace sale de la cabecera `Host` de la petición del administrador;
  - recomendado definirla en Railway (`https://…`).
- **Consigna, duplicados simultáneos:** dos guardados idénticos a la vez pueden dejar una copia huérfana en FileCodeBox. El
  índice sigue teniendo una sola entrada.

## Comprobado, sin hallazgos

- **Candado de entrada y bootstrap:**
  - del archivo inicial solo hay en el programa su huella Argon2id (sal + hash);
  - su contenido no está en el repositorio;
  - el registro de acceso de producción tampoco;
  - el pase de 24 h solo lleva la clave de datos cifrada con una clave que no sale del servidor, y queda ligado al registro actual.
- **Rutas `/api/admin/consigna` y `/api/admin/notify`:**
  - `adminRequire` las cubre todas (`adminProtectedPath`);
  - los POST exigen el mismo origen y `X-Requested-With`;
  - los cuerpos tienen tamaño máximo;
  - los errores no dan detalles internos.
- **Enlace público `/c/`:**
  - la firma HMAC de 80 bits se compara en tiempo constante;
  - una firma mala da 404 sin consultar FileCodeBox;
  - la descarga lleva CSP `sandbox` y `nosniff`.
- **FileCodeBox:** solo por HTTPS en 127.0.0.1, con el certificado fijado (CA y clave pública), y nunca expuesto (Caddy y el
  router lo niegan).
- **Avisos:**
  - las direcciones van cifradas (AES-256-GCM, AAD de dominio) y no vuelven al navegador;
  - Apprise corre en su propio proceso, sin shell, con entorno mínimo y los datos por la entrada estándar;
  - los errores no muestran el token.
