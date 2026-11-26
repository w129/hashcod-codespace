# OpencriptG › Consigna: lo que genera el laboratorio, guardado para siempre, con un QR que lo descarga

Menú **Consigna → Guardar para siempre (QR)** de OpencriptG (solo en el panel de administración). Guarda códigos, firmas, etiquetas,
certificados y cualquier resultado del laboratorio en **FileCodeBox** (https://github.com/vastsa/FileCodeBox, LGPL-3.0). Cada elemento
guardado tiene un **QR**: al escanearlo, se descarga lo guardado.

## Qué hace la ventana

- **Laboratorio:** todos los resultados de OpencriptG (`/api/outbox`: códigos `.coffee`, etiquetas firmadas, CipherLine, PDF, bóveda,
  CEV, conversiones…). Cada fila dice si ya está guardada y con qué código. **Guardar** guarda uno; **Guardar todo lo nuevo** guarda
  los que faltan. Lo que pasa de 95 MB aparece como «Supera 95 MB».
- **Códigos:** el historial de códigos generados (catálogo, lotes, PSOT…). Cada uno se guarda como `.txt`, con su tipo, variante,
  fecha y valor.
- **Guardado:** lo que ya está en la consigna, con buscador. Al elegir uno se ve su **QR**, su código de recogida, su SHA-256 y su
  enlace. Botones: **Copiar enlace**, **Descargar** y **QR en PNG** (imagen para imprimir o enviar). **Enviar QR** lo manda por Avisos (Telegram, Discord, correo con TLS, webhook HTTPS…;
  ver `docs/OPENCRIPTG_AVISOS.md`).
- **Guardar automáticamente:** mientras OpencriptG está abierto en el panel, cada 90 s guarda lo nuevo del laboratorio.
- **Sin duplicados:** un archivo idéntico (mismo SHA-256) no se guarda dos veces. Se devuelve el que ya estaba y se anota el nuevo
  origen, para que el guardado automático no lo repita.

## Cómo funciona

- **FileCodeBox sin modificar** en `third_party/filecodebox/` (commit fijado en `HASHCOD-NOTICE.md`). Corre como programa aparte:
  su propio venv (`/opt/l8-fcb-py`) y su propio proceso (`docker-entrypoint.sh`), en `127.0.0.1:8097`. Nunca se expone: Caddy y el
  router niegan `/third_party/filecodebox/`, también lo guardado con extensión de imagen o script.
- **Solo HTTPS, también por dentro.**
  - FileCodeBox solo sirve TLS, con un certificado propio (EC P-256 para la IP 127.0.0.1, creado al primer arranque en
    `data_storage/consigna-tls`).
  - La plataforma lo verifica como única CA, con verificación de peer y host y **fijado de la clave pública**
    (`CURLOPT_PINNEDPUBLICKEY`). Solo se permite el protocolo HTTPS.
  - Una dirección `http://` se rechaza (`consigna_https_only`), y los enlaces públicos son siempre `https://`.
- **Configuración automática.** En su primer arranque se configura solo, por su API:
  - subidas cerradas: solo el administrador de la plataforma puede subir;
  - caducidad «para siempre» como única opción;
  - 95 MB por archivo.

  Su contraseña de administrador se deriva de la clave de datos de la plataforma: no se guarda en ningún sitio.
- **Enlace del QR:** `https://<dominio>/c/<código>.<firma>`. El código de recogida de FileCodeBox tiene 5 caracteres (36⁵), demasiado
  corto para un enlace público permanente, así que el enlace lleva además una **firma HMAC-SHA-256 de 80 bits** que solo la plataforma
  sabe calcular. Con otra firma, `/c/` responde 404 sin consultar a FileCodeBox. El archivo se entrega tal cual, como descarga.
- **Nunca desaparece**, aunque Railway borre el contenedor en cada despliegue (sin Volume):
  - la base SQLite y los archivos de FileCodeBox se copian cifrados (AES-256-GCM, clave derivada de la clave de datos) al **almacén
    PostgreSQL compartido** (`hc_kv`, espacio `consigna-backup`) **justo después de cada guardado**, y cada minuto por si acaso;
  - cada archivo se copia una sola vez: hay un manifiesto con su tamaño y fecha;
  - al arrancar, si la carpeta está vacía, se restaura todo antes de que FileCodeBox empiece, y **los mismos enlaces y QR siguen
    funcionando**;
  - el índice de lo guardado (nombre, herramienta, tamaño, SHA-256, código, fecha) vive en el mismo almacén (espacio `consigna`).

  **Si la clave de datos de la plataforma cambia, la copia ya no se puede descifrar.**
- **API** (`router.php`, solo administrador y del mismo origen):
  - `GET /api/admin/consigna` devuelve lo guardado y el estado;
  - `POST {action: begin|chunk|finish}` guarda un archivo por trozos de 4 MB;
  - `POST {action: text}` guarda un texto.

  Tiene su propio límite de peticiones (900 por minuto), porque «Guardar todo lo nuevo» hace tres por archivo.
- **Código:** `hashcod-consigna-lib.php`, `scripts/consigna.php` (`tls`, `pull`, `setup` y `push`) y `opencriptg-web/src/consigna.ts`.

## Pruebas

`CONSIGNA_TEST_PYTHON=/opt/l8-fcb-py/bin/python HASHCOD_STATE_DATABASE_URL=… php tests/test_consigna.php` arranca FileCodeBox de
verdad por HTTPS. Comprueba:

- que por HTTP no responde y que, con otro certificado, la plataforma no se conecta;
- la configuración, las subidas cerradas y que solo se admite «para siempre»;
- un archivo de 9 MB guardado por trozos;
- que un duplicado no se guarda dos veces;
- que el enlace firmado descarga el archivo exacto y que uno con otra firma da 404;
- **borrar toda la carpeta de FileCodeBox, restaurarla de la copia y que el mismo enlace siga descargando el archivo exacto**.

En local, por la cadena completa:

- «Guardar todo lo nuevo» guardó 88 resultados sin errores;
- el QR de un elemento, fotografiado de la pantalla y leído con `zbarimg`, da el enlace `https://…/c/…`;
- la descarga es idéntica byte a byte al original del laboratorio.
