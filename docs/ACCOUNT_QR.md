# QR de cuenta (validación de usuario)

Debajo del panel del puntero (las teclas, «F2: activar mouse» y Hashcod Cloud) hay una tarjeta con el **QR de la cuenta**, un
código de 8 caracteres y una cuenta atrás. Los dos cambian cada **2 minutos**. Tocar el QR lo amplía para escanearlo con el móvil.
Solo se muestra con una sesión iniciada (no a invitados).

## Qué pasa al escanearlo

1. Se abre `https://<plataforma>/validar#<token>`, una página en fondo blanco (sin frameworks ni CDN, CSP estricta, iconos
   Icons8 del repositorio). El token va en el fragmento (`#`), que el navegador no envía; la página lo cambia por un **ticket de
   10 minutos** y lo borra de la barra de direcciones.
2. Para ver el resultado hay que **iniciar sesión con el xu.dni** de esa cuenta (la llave ML-DSA-87 + Ed448 con la que se abren
   las cuentas): así se comprueba el DNI. La página muestra el mismo código que la tarjeta, para compararlos.
3. Con la sesión de la **misma** cuenta, el servidor responde:
   - **Usuario válido**: cuenta registrada con Hashcod Pro: «No es una cuenta de prueba», con el DNI enmascarado, el plan y su
     vencimiento, el código y la hora.
   - **Cuenta de prueba** o **de invitado**: existe, pero no se valida como usuario completo.
   - **Otra cuenta**: el QR no es de la sesión iniciada; se puede cerrar sesión y usar otro xu.dni.

## Criptografía (account-qr-lib.php)

| Pieza | Cómo |
| --- | --- |
| Token del QR | AES-256-GCM (nonce de 12 bytes, etiqueta de 16) sobre 16 bytes de la cuenta + 4 de la ventana de 2 minutos; clave HKDF-SHA256 del secreto del servidor; datos asociados: propósito y host. No deja ver de quién es; un token alterado no abre. |
| Validez | Ventana actual y anterior (hasta 4 minutos). Después, «El QR caducó». |
| Ticket | Mismo cifrado con otra clave y propósito (un token de escaneo no sirve como ticket), 10 minutos. |
| Código visible | HMAC-SHA256(cuenta ‖ ventana) → 40 bits en Base32 Crockford, `XXXX-XXXX`. |

Nada se guarda: ni tokens, ni tickets, ni códigos. Límites: emitir 90 cada 10 minutos por cuenta; abrir 30 por minuto y validar
20 por minuto por IP. Mismo origen (`Origin` + `X-Requested-With`).

API: `GET /api/account-qr?action=issue`, `POST {action:"open", token}`, `POST {action:"verify", ticket}`.

La tarjeta sigue el diseño de TipJarQR / TipJarCompact de jalco-ui (MIT) y dibuja el QR con `uqr` (MIT), como el original.

Prueba: `node tests/e2e/test_account_qr_browser.js` (HTTPS real con router.php + php-cgi y un Supabase simulado: API, token
alterado, otra cuenta, cuenta de prueba, página /validar y tarjeta bajo el panel del puntero).
