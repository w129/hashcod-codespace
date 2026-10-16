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
4. Pegas la firma y pulsas **Entrar**: sesión de administrador de 10 minutos.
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
- Siguiente paso recomendado: añadir una passkey (WebAuthn) para un modo híbrido clásico + post-cuántico.

## La ventana
La ventana de entrada es un componente React (`center-empty-state-build/AdminKeyDialog.jsx`) hecho con **React Bits** (`DecryptedText`, `ShinyText`: `center-empty-state-build/react-bits/`), **Animate UI** (`Progress` para la cuenta atrás del reto y `Accordion` para la ayuda: `center-empty-state-build/animate-ui/`) y los átomos de **Beautiful UI** que ya usa la tarjeta de recomendación (chip, pastilla, botones). Licencias: React Bits y Animate UI son MIT + Commons Clause y se usan como parte de la aplicación (ver sus `LICENSE.md` y `UPSTREAM.md`); no se redistribuyen como colección de componentes.
- Cuenta atrás de 2:00 con barra que pasa a naranja en los últimos 20 s; al caducar pide un reto nuevo solo.
- `components/admin-device.js` solo hace las llamadas de red y entrega a esa ventana `challenge()` y `submit()`. En páginas donde no está el bundle del centro, usa su propia ventana sencilla (misma lógica).

## La página de administración (`/hashcod-admin`)
Al terminar la ventana del reto, el navegador abre `/hashcod-admin`. Es un panel con la estructura del dashboard de comercio de [akveo/ngx-admin](https://github.com/akveo/ngx-admin) (MIT; ver `center-empty-state-build/admin/UPSTREAM.md`) rehecho en React con componentes de Animate UI y la paleta blanco y negro de la plataforma: cabecera con "Salir", menú lateral (Accordion + Highlight), dos tarjetas de cifras, tráfico, gráfica con pestañas y leyenda (Checkbox), país con mapa y barras (Progress) y columna de progreso.
- **Seguridad:** `admin-dashboard.php` comprueba en el servidor la red autorizada y el ticket firmado; sin ellos redirige a `/`. La página no lleva datos privados. Los datos reales irán por `/api/admin/*`, que sigue protegido con `adminRequire()`. La ruta es `/hashcod-admin` y no `/admin` porque `/admin` es una ruta señuelo del filtro anti-escáneres (`securityIsProbePath`).
- **Datos de ejemplo:** todas las cifras son ficticias (`admin/data.js`) y la cabecera lo indica ("Vista previa · datos de ejemplo"). Las secciones del menú (Usuarios, Negocio, Seguridad) están como "pronto" hasta definir el contenido real.
- **Compilación:** `npm run build` en `center-empty-state-build` genera `components/admin-dashboard.bundle.{js,css}` (no se versionan); el Dockerfile comprueba que existan.
- **Móvil:** el menú lateral pasa a un cajón que se abre con el botón de la cabecera; sin scroll horizontal a 390 px.
