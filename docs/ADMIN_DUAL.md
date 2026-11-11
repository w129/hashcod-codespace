# Entrada de administrador con doble prueba

Extiende `docs/ADMIN_KEY.md`. Código: `admin-passkey-lib.php`, `admin-device.php`, `components/admin-device.js`,
`center-empty-state-build/admin/{adminPasskey.js,SecurityView.jsx}`, `tools/hashcod-admin-signer/hashcod_admin_shamir.py`.

## Qué cambia
| | Antes | Ahora |
|---|---|---|
| Entrar | red autorizada + **una** de: firma ML-DSA-87, o CodeKey | red autorizada + firma ML-DSA-87 **y** llave de hardware (cuando hay una registrada) |
| Acciones destructivas | bastaba la sesión | prueba nueva de la llave para **esa acción y ese destino** |
| Sesión | atada a la red /24 | atada a la dirección exacta que la abrió |
| Registro | archivo de texto por instancia | cadena de hashes en la base compartida, verificable |
| Respaldo de la clave | copia en un USB | reparto de secreto de Shamir 2 de 3 |

Nada se activa solo: mientras no haya ninguna llave registrada la entrada funciona como antes, así que el despliegue no deja
fuera a nadie.

## Las dos pruebas
1. **Firma ML-DSA-87** (Dilithium-5, FIPS 204) sobre un reto de un solo uso. Seguridad basada en retículos (Module-LWE/SIS),
   resistente a ordenadores cuánticos. La clave es un archivo que el administrador usa sin conexión.
2. **Passkey WebAuthn / FIDO2**: ECDSA sobre la curva P-256 (problema del logaritmo discreto en curva elíptica). La clave se
   genera dentro del autenticador y no se puede exportar; el navegador solo la deja responder a `hashcodcodespace.dev`
   (resistente al phishing) y exige verificación de usuario (huella, rostro o PIN).

Un atacante necesita robar el archivo **y** el dispositivo, y romper dos problemas matemáticos sin relación entre sí.

Flujo con doble prueba activa:
`key-challenge → key` (firma válida) ⇒ cookie firmada de «mitad» (3 min, atada a la IP), **sin acceso** →
`passkey-challenge → passkey` (aserción válida) ⇒ sesión y ticket con `via: dual`. Un ticket `via: key` o `via: codekey` deja de
contar en cuanto existe una llave. La CodeKey Jupyter deja de abrir la administración.

WebAuthn está implementado directamente (sin bibliotecas de terceros): decodificador CBOR, clave COSE → PEM con comprobación de
que el punto está en la curva, datos del autenticador (hash del RP, presencia y verificación de usuario, contador), y firma
ES256 con OpenSSL sobre `authenticatorData ‖ SHA-256(clientDataJSON)`. Se rechaza: otro origen, otro reto, un reto repetido,
una credencial no registrada, la credencial correcta firmada con otra clave, falta de verificación de usuario, un contador que
retrocede (credencial clonada) y una dirección distinta de la que pidió el reto. Cinco fallos bloquean esa IP 15 minutos.

## Prueba por acción
`account-delete`, `pro-grant`, `pro-revoke` y `passkey-remove` responden **428** si la petición no trae en
`X-Hashcod-Admin-Action` un token de un solo uso (60 s). El token se obtiene con una aserción de la llave sobre un reto que
compromete la acción y el destino: `SHA-256("HASHCOD-ADMIN-PASSKEY-V1|action|{a,t}|ip|nonce|exp")`. Una sesión robada no puede
borrar ni conceder nada, y una prueba para una cuenta no sirve para otra.

## Registro encadenado
Cada evento (entradas, rechazos, altas y bajas de llaves, acciones, y lo que ya registraba `adminAccountsAudit`) es un eslabón
`h_i = SHA-256(h_{i-1} | i | t | evento | datos)` con un sello HMAC. Editar o borrar un registro rompe todos los siguientes;
`POST /api/admin-device/audit` recorre la cadena y dice dónde se rompe. Se ve en Seguridad › Entradas de administrador.

## Respaldo de la clave: Shamir 2 de 3
`hashcod_admin_shamir.py` (solo Python, sin conexión): cada byte del secreto es el término independiente de un polinomio
aleatorio de grado 1 sobre GF(2⁸); la parte *i* guarda `f(i)`. Dos partes determinan el polinomio (interpolación de Lagrange
en x = 0); una sola es compatible con cualquier secreto: no revela nada. Incluye una huella para detectar partes dañadas o
de claves distintas.

## Cómo activarlo
1. Entra al admin con tu firma, como siempre.
2. Seguridad › **Entradas de administrador** › «Registrar llave de hardware». La sesión se cierra: vuelve a entrar con las dos.
3. Registra una **segunda** llave de respaldo.
4. En tu equipo: `4-partir-clave.bat` y guarda las tres partes en lugares distintos.

**Emergencia** (perdiste todas las llaves): pon `HASHCOD_ADMIN_DUAL=off` en las variables del servidor. Vuelve la entrada solo
con la firma; quita la variable cuando hayas registrado una llave nueva. Quien puede cambiar variables ya controla el servidor.

## Almacenamiento
Base de constancias (compartida entre réplicas): `admin_passkeys` (solo claves públicas), `admin_nonces` (un solo uso),
`admin_audit`. Retos y medias sesiones son tokens HMAC sin estado, así que funciona con varias réplicas.

## Pruebas
- `node tests/e2e/test_admin_dual_http.js`: protocolo completo por el router real con un autenticador de software.
- `node tests/e2e/test_admin_passkey_browser.js`: Chromium con su autenticador virtual; el código del servidor verifica lo que
  produce un navegador real.
- `python3 tools/hashcod-admin-signer/hashcod_admin_shamir.py selftest`.
- No probado: una llave física real ni Safari/Firefox; el modo escritorio (puente loopback) no cambia.
