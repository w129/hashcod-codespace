# Entrega firmada (D5)

Desde «Inicia sesión», sin cuenta, cualquiera puede mandar archivos al administrador con sus datos. El botón está en la fila de
«Entrar», junto a WhatsApp y el ticket. Abre una ventana con el logotipo de Hashcod Codespace y el de OpencriptG. En ella se elige
la cara (Notionists), si envía una persona o una empresa, los datos y los archivos. Abajo, «Continuar (Crear desde 0)» cierra la
ventana y vuelve al inicio de sesión.

Al llegar al servidor, los datos personales y cada archivo se **cifran** con ML-KEM-1024, HKDF-SHA256 y AES-256-GCM. El envío
completo se **firma** con Dilithium-5 (ML-DSA-87). La firma no cifra nada: prueba que nada cambió. El cifrado es lo que
impide leer los datos. El administrador los ve en **Negocio › Entregas firmadas (D5)**.

## Qué pasa con un envío

```
navegador ──HTTPS (multipart: data + files[])──▶ POST /api/intake
  límite: 6 envíos por hora por IP · Turnstile si está activo · hasta 8 archivos, 10 MB cada uno, 25 MB en total
servidor:
  1. valida: nombre, teléfono, cédula (dígito verificador de la JCE) y, para empresa, razón social y RNC (9 u 11 dígitos)
  2. ML-KEM-1024 encaps(clave pública) → secreto compartido → HKDF-SHA256 (info: hashcod-intake-v1|aes-256-gcm|<id>) → clave AES-256
  3. AES-256-GCM: los datos personales (y los nombres de los archivos), y cada archivo en trozos de 4 MB, con su id como AAD
  4. manifiesto: id, fecha, tipo, cara, algoritmos y huellas (SHA-512 del original y del cifrado de cada archivo, SHA-512 del encapsulado)
  5. ML-DSA-87 firma "hashcod-intake-v1\n" + manifiesto en JSON canónico
  6. guarda los trozos cifrados y el registro; devuelve el recibo
```

El **recibo** (`D5-XXXXXXXXXXXX`) lleva el mensaje firmado, la firma, la clave pública y las huellas SHA-512 de los archivos.
No lleva datos personales. Con él, cualquiera puede comprobar la firma sin el servidor:

```bash
python3 -I -c 'import base64,json,sys; from pqcrypto.sign import ml_dsa_87 as m; r=json.load(open(sys.argv[1])); m.verify(base64.b64decode(r["publicKey"]), r["signedMessage"].encode(), base64.b64decode(r["signature"])); print("firma válida", r["id"])' recibo.json
```

## El administrador

| Ruta | Qué hace |
|---|---|
| `GET /api/admin/intake` | Lista sin datos personales: id, fecha, persona/empresa, cara, número y tamaño de archivos, visto o nuevo |
| `GET /api/admin/intake/open?id=` | Verifica la firma y cada huella, descifra los datos y los nombres, y lo marca como visto |
| `GET /api/admin/intake/file?id=&n=` | Un archivo descifrado, solo si su firma y su cifrado cuadran (si no, 409). Se entrega como adjunto, con `nosniff` y CSP `sandbox` |
| `POST /api/admin/intake/delete {id}` | Borra el registro y sus trozos (con la prueba de acción `intake-delete` si la doble entrada está armada) |

Las cuatro van detrás de `adminRequire()`. Si un byte guardado cambia (el mensaje, el manifiesto, la firma, los datos cifrados,
el encapsulado o un trozo de archivo), la vista lo marca «No cuadra». El archivo alterado no se entrega.

## Claves y almacenamiento

- Las claves (ML-DSA-87 y ML-KEM-1024) se generan una vez. Se guardan cifradas con la clave de datos de la plataforma
  (`L8_DATA_ENCRYPTION_KEY`, `secretsEncrypt`). Quien tenga esa clave y el almacén puede descifrar los envíos.
- Los datos van al espacio `intake` de shared-kv: PostgreSQL `hc_kv` en producción. Sin base de datos, van a una carpeta local:
  `HASHCOD_INTAKE_DIR` o, si no está, `data_storage`.
- El tope es de 2000 envíos. A partir de ahí, se rechazan los nuevos hasta que el administrador borre alguno.

## Archivos

| Archivo | Qué hace |
|---|---|
| `signed-intake-lib.php` | Validación, cifrado, firma, recibo, verificación, lista, abrir, archivo, borrar |
| `signed-intake-api.php` | Las rutas públicas y del administrador |
| `scripts/mlkem1024_access.py` | ML-KEM-1024 (pqcrypto): `keygen-json`, `encaps-json`, `decaps-json` |
| `scripts/mldsa87_access.py` | ML-DSA-87 (ya existía): firma y verificación |
| `router.php` | `/api/intake` antes del candado de cuenta; `/api/admin/intake*` después de `adminRequire()` |
| `center-empty-state-build/IntakeWindow.jsx`, `intake-window.css` | La ventana (claro, oscuro, móvil, movimiento reducido, colores forzados) |
| `center-empty-state-build/IntakeIcon.jsx` | El icono: documento que sube con un sello de visto bueno, keyline V-Rect 16×20, radio 2 / 1, trazo 1,8 |
| `center-empty-state-build/notionist-face.js` | Las dos caras Notionists sin `style=""` (CSP estricto) y con su máscara propia |
| `center-empty-state-build/admin/IntakeView.jsx`, `intake-admin.css` | Negocio › Entregas firmadas (D5) |
| `tests/test_signed_intake.php` | Prueba real: validación, nada en claro en lo guardado, firma verificada aparte, 6 manipulaciones detectadas |
| `tests/e2e/test_signed_intake_browser.js` | Router por HTTPS + Chromium: ventana, envío, recibo, verificación aparte, panel, descargas, borrar |

```bash
php tests/test_signed_intake.php
```

```bash
cd center-empty-state-build && npm run -s build
```

```bash
NODE_PATH=$(npm root -g) node tests/e2e/test_signed_intake_browser.js
```

## Límites honestos

- Se cifra y se firma **en el servidor, al llegar**. El navegador no cifra: el envío viaja por HTTPS y queda cifrado desde que
  llega. No es cifrado de extremo a extremo.
- Las caras son las dos Notionists que ya tenía la plataforma: «Original» y «Mujer».
- La e2e de navegador necesita el bundle recién compilado. Por eso no corre en el CI, que solo corre la prueba PHP.
