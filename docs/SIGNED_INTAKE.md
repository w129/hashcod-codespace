# Entrega firmada (D5), versión 2

Desde «Inicia sesión», sin cuenta, cualquiera puede mandar archivos al administrador con sus datos. El botón está en la fila de
«Entrar», junto a WhatsApp y el ticket. Abre una ventana con el logotipo de Hashcod Codespace y el de OpencriptG. En ella se elige
la cara (8 caras Notionists), si envía una persona o una empresa, los datos y los archivos. El pie fijo muestra «Cifrar y enviar» para
entregar los archivos y «Volver al inicio» para cerrar la ventana. Si el servidor acepta la entrega, la ventana muestra el recibo firmado.

**El navegador de quien envía cifra** los datos personales y cada archivo con ML-KEM-1024 + HKDF-SHA256 + AES-256-GCM, para la
**llave de entregas del administrador**. El servidor solo recibe lo cifrado: no puede leerlo. Lo **firma** con Dilithium-5 (ML-DSA-87)
y lo guarda. La firma no cifra nada: prueba que nada cambió. El administrador descifra **en su navegador**, en
**Negocio › Entregas firmadas (D5)**, con el archivo de su llave.

## La llave de entregas del administrador

1. En el panel, «Crear llave de entregas» genera un par ML-KEM-1024 en el navegador (`@noble/post-quantum`, MIT).
2. Se descarga `llave-entregas-<huella>.json` con la pública y la privada. **Ese archivo es la única copia de la privada.**
3. Solo la pública va a `POST /api/admin/intake/key` (con la prueba de acción `intake-key` si la doble entrada está armada).
4. Mientras no haya llave registrada, el buzón está cerrado: la ventana lo dice y no deja enviar.
5. Para leer envíos, «Cargar llave» con ese archivo. La privada queda solo en la memoria de la pestaña; al recargar, se vuelve a cargar.
   Al cargarla, se prueba que la privada y la pública son pareja (encapsular y abrir).
6. «Crear otra llave…» reemplaza la registrada para los envíos nuevos. Los ya guardados siguen necesitando el archivo anterior;
   el panel avisa cuando un envío se cifró para otra llave.

**Paso desde la versión 1.** Antes, el servidor cifraba al llegar con su propia llave ML-KEM-1024 (guardada cifrada con
`L8_DATA_ENCRYPTION_KEY`). Al registrar la llave del administrador, el servidor abre una última vez cada envío v1, lo vuelve a cifrar
para la llave del administrador (mismo número D5 y misma fecha, `encryption.by = server-migration`), lo firma y **borra su llave
privada ML-KEM**. Si algún envío v1 no se pudo pasar (por ejemplo, alterado), la llave se queda y el panel lo avisa.

## Qué pasa con un envío

```
navegador:
  GET /api/intake → llave pública del administrador (y su huella SHA3-256), clave de firma, límites
  valida: nombre, teléfono, cédula (dígito verificador de la JCE) y, para empresa, razón social y RNC (9 u 11 dígitos)
  eid = 16 bytes al azar (base64url)
  ML-KEM-1024 encapsular(llave pública) → secreto → HKDF-SHA256 (sal vacía, info "hashcod-intake-v2|aes-256-gcm|<eid>") → clave AES-256
  AES-256-GCM: cada archivo (AAD "<eid>|file|<n>") y los datos en JSON (AAD "<eid>|personal"): tipo, nombre, teléfono, cédula,
               empresa, RNC, mensaje y, por archivo, nombre, tipo, tamaño y SHA-512 del original
──HTTPS (multipart: envelope + files[] ya cifrados, con nombres neutros)──▶ POST /api/intake
  límite: 6 envíos por hora por IP · Turnstile si está activo · hasta 8 archivos, 10 MB cada uno, 25 MB en total
servidor (no puede leer nada):
  1. comprueba la forma: huella de la llave = la registrada (si no, 409), tamaños del encapsulado (1568 B), nonces, límites, cara
  2. manifiesto: id, eid, fecha, cara, algoritmos, huella de la llave destino, SHA-512 del encapsulado, de los datos cifrados y de cada archivo cifrado
  3. ML-DSA-87 firma "hashcod-intake-v1\n" + manifiesto en JSON canónico
  4. guarda los trozos cifrados (4 MB) y el registro; devuelve el recibo
navegador: compara la huella de cada archivo cifrado del recibo con la suya («Idéntico a lo que cifró tu navegador»)
```

El **recibo** (`D5-XXXXXXXXXXXX`) lleva el mensaje firmado, la firma, la clave pública de firma y la huella SHA-512 de cada archivo
cifrado. No lleva datos personales. La copia que descarga quien envía añade `yourFiles`: nombre, tamaño y SHA-512 de sus originales
(solo en su copia). Con el recibo, cualquiera puede comprobar la firma sin el servidor:

```bash
python3 -I -c 'import base64,json,sys; from pqcrypto.sign import ml_dsa_87 as m; r=json.load(open(sys.argv[1])); m.verify(base64.b64decode(r["publicKey"]), r["signedMessage"].encode(), base64.b64decode(r["signature"])); print("firma válida", r["id"])' recibo.json
```

## El administrador

| Ruta | Qué hace |
|---|---|
| `GET /api/admin/intake` | Lista sin datos personales (id, fecha, cara, número y tamaño de archivos cifrados, visto o nuevo, llave destino), la llave registrada y si el servidor aún guarda la llave v1 |
| `GET /api/admin/intake/open?id=` | Verifica la firma y cada huella, lo marca como visto y entrega lo **cifrado** (encapsulado y datos) |
| `GET /api/admin/intake/file?id=&n=` | Un archivo **cifrado**, solo si su firma y su huella cuadran (si no, 409) |
| `POST /api/admin/intake/key {publicKey}` | Registra la llave pública ML-KEM-1024 (prueba de acción `intake-key`) y pasa los envíos v1 |
| `POST /api/admin/intake/delete {id}` | Borra el registro y sus trozos (prueba de acción `intake-delete`) |

Las cinco van detrás de `adminRequire()`. El panel descifra en el navegador: datos, y cada archivo al pulsar «Descifrar y bajar», que
además comprueba el SHA-512 del original con el que puso el remitente. Si un byte guardado cambia (el mensaje, el manifiesto, la firma,
los datos cifrados, el encapsulado o un trozo de archivo), la vista lo marca «No cuadra» y el archivo alterado no se entrega.

En «Comparar con el original», el administrador elige el archivo de referencia de la entrega y una copia local. Con la firma
comprobada y la llave cargada, el navegador recupera el original cifrado por la ruta administrativa, lo descifra y compara
los bytes. El nombre y el formato declarado de la copia no influyen. La copia solo se lee en el navegador.

## Claves y almacenamiento

- **Firma (ML-DSA-87):** la genera el servidor una vez y la guarda cifrada con `L8_DATA_ENCRYPTION_KEY` (`secretsEncrypt`).
- **Cifrado (ML-KEM-1024):** la privada solo existe en el archivo del administrador. El servidor guarda la pública y su huella.
- Los datos van al espacio `intake` de shared-kv: PostgreSQL `hc_kv` en producción. Sin base de datos, van a una carpeta local:
  `HASHCOD_INTAKE_DIR` o, si no está, `data_storage`.
- El tope es de 2000 envíos. A partir de ahí, se rechazan los nuevos hasta que el administrador borre alguno.

## Archivos

| Archivo | Qué hace |
|---|---|
| `signed-intake-lib.php` | Comprobar el sobre, firmar, recibo, verificar, lista, abrir, archivo, llave del administrador, paso de v1, borrar |
| `signed-intake-api.php` | Las rutas públicas y del administrador |
| `center-empty-state-build/intake-crypto.js` | Cifrar (ventana), crear y cargar la llave, descifrar (panel): noble ML-KEM-1024 + WebCrypto |
| `scripts/mlkem1024_access.py` | ML-KEM-1024 (pqcrypto) en el servidor, solo para pasar los envíos v1 |
| `scripts/mldsa87_access.py` | ML-DSA-87: firma y verificación |
| `router.php` | `/api/intake` antes del candado de cuenta; `/api/admin/intake*` después de `adminRequire()` |
| `center-empty-state-build/IntakeWindow.jsx`, `intake-window.css` | La ventana (claro, oscuro, móvil, movimiento reducido, colores forzados) |
| `center-empty-state-build/IntakeIcon.jsx` | El icono: documento que sube con un sello de visto bueno, keyline V-Rect 16×20, radio 2 / 1, trazo 1,8 |
| `center-empty-state-build/notionist-face.js` | Las 8 caras sin `style=""` (CSP estricto) y con máscaras propias por instancia |
| `first-screen-branched-menu-build/lib/notionists-faces.js` | El arte de las caras (Notionists, CC0): las dos de «Tu límite» y seis más, armadas con su misma plantilla |
| `center-empty-state-build/admin/IntakeView.jsx`, `intake-admin.css` | Negocio › Entregas firmadas (D5): llave, lista, detalle, descifrar y bajar |
| `tests/test_signed_intake.php` | Prueba real con un cliente Python (pqcrypto + cryptography) que cifra como el navegador |
| `tests/e2e/test_signed_intake_browser.js` | Router por HTTPS + Chromium: buzón cerrado, llave creada en el panel, envío cifrado, nada en claro por la red ni en disco, firma aparte, descifrado en Python y en el panel, llave ajena, borrar |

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

- **El servidor no puede validar el contenido.** Solo comprueba la forma, los tamaños y la llave destino. La validación de nombre,
  cédula y RNC la hace el navegador; alguien que llame a la API directamente puede mandar datos mal escritos (cifrados).
- **Si se pierde el archivo de la llave, los envíos cifrados para ella no se pueden abrir.** Nadie más tiene copia.
- La firma la pone el servidor: prueba que el envío no cambió desde que llegó, no quién lo mandó.
- Quien controle el servidor podría servir una llave pública falsa a la ventana. La ventana muestra la huella SHA3-256 de la llave
  y el panel la del administrador, para compararlas.
- Las seis caras nuevas usan el mismo arte CC0 de Notionists (DiceBear 9.2.2), leído como texto y armado con un script propio.
- La e2e de navegador necesita los bundles recién compilados. Por eso no corre en el CI, que corre la prueba PHP.
