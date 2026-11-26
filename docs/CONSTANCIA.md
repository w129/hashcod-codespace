# Constancias de integridad de activos de IA

Herramienta de la plataforma (botón de la fila bajo *Open Hatch*, junto a Formularios) que emite una **constancia verificable**
de un activo (modelo, pesos, dataset, prompt, agente, skill, código, output): credencial W3C firmada con Ed25519, sello de tiempo
RFC 3161, libro de solo-anexión, PDF con el paquete `.cod` incrustado, página pública de verificación y `hcod verify`.

## Qué hay que configurar (variables de Railway)

| Variable | Obligatoria | Para qué |
|---|---|---|
| `HASHCOD_SEAL_ED25519_SEED_B64` | sí | Semilla Ed25519 (32 bytes, base64) del emisor. Se genera con `php scripts/seal-keygen.php` y **solo** vive aquí. |
| `HASHCOD_SEAL_KEY_ID` | no (`key-2026-01`) | ID de la llave: `did:web:<dominio>#<id>`. Cámbialo al rotar. |
| `HASHCOD_SEAL_DOMAIN` | no (`hashcodcodespace.dev`) | Dominio del DID (`did:web`), del QR y de `/.well-known/did.json`. Si no se define, se toma el host público HTTPS desde el que se sirve la plataforma (no IP/localhost) y se fija en `data_storage/constancia/domain.txt` la primera vez, para que el DID no cambie. Un `did:web` solo resuelve si su dominio es el host HTTPS real: la herramienta avisa si no coincide con el sitio. |
| `HASHCOD_TSA_URL` / `HASHCOD_TSA2_URL` | no | TSA RFC 3161 principal (DigiCert) y segundo anclaje independiente (Sectigo, `off` lo desactiva). Solo se envía el SHA-512 de la credencial firmada. |
| `HASHCOD_TSA_CA_FILE` | no | CA para verificar la cadena del TSA (por defecto el bundle del sistema). |
| `HASHCOD_SEAL_DB` | no | Ruta del SQLite (por defecto `data_storage/constancia/constancias.sqlite`). |

**Persistencia (imprescindible):** la base de datos asigna los números (`HC-AAAA-NNNNNN`) y guarda la cadena del libro. Monta un
**Volume de Railway** en `/var/www/html/data_storage` (o apunta `HASHCOD_SEAL_DB` a un volumen). Sin volumen, un redeploy reinicia
la numeración y pierde el historial. La cédula/RNC se cifra con `L8_DATA_ENCRYPTION_KEY` (conserva esa clave: sin ella no se puede descifrar).

La herramienta se niega a emitir (con un aviso claro) mientras falte la llave, el TSA o algún componente del servidor.

## Quién usa qué (2026-10-31)

* **Cuentas (libre, sin firma):** el botón de constancias de la plataforma abre **Mis constancias**: solo las constancias
  **aprobadas (vigentes)** que el administrador destinó a esa cuenta, con vista del PDF, descarga del PDF y del `.cod`, y el enlace
  público de verificación. Nada que fabricar. `GET /api/constancia/mine` y `GET /api/constancia/mine/file/{N}.pdf|.cod` exigen la
  sesión de la cuenta (`hashcod_auth_v1`); otra cuenta recibe 404. Una constancia revocada deja de aparecer.
* **Administrador (sellado y fabricación):** solo en el panel, **Negocio › Constancias (PSOT)**. Ya no se pide firma: `status`, `seal`,
  `list`, `file`, `revoke` y `assign` exigen la credencial de administrador (`adminCredentialAuthorized()`); cualquier otra persona
  recibe 403 `admin_required`. El formulario pide la **cuenta destinataria** (correo, con sugerencias de las cuentas existentes): el
  servidor la comprueba **antes** de firmar (si el servicio de cuentas responde y no existe, no se gasta número) y la guarda en
  `constancia_owners` (número → correo + id de la cuenta). En *Emitidas* se ve la cuenta de cada constancia y se puede **cambiar**
  (`POST /api/constancia/assign {number, ownerEmail}`).
* **Plantilla v5 (2026-11-26):** cabecera compartida Hashcod Codespace | OpencriptG, guilloché y microtexto propios de cada certificado, rejilla de datos, sellos de integridad, ficha del laboratorio con la huella DVC-FP/1 del activo (comprobada por el servidor) y procedencia de cada código. Ver `docs/OPENCRIPTG_PSOT.md`.
* **Códigos del certificado (2026-11-26):** QR, código de texto y Code 128 (hasta 6), firmados en `credentialSubject.codes` y dibujados en una página 3 del PDF. Se emiten desde **OpencriptG › PSOT**; ver `docs/OPENCRIPTG_PSOT.md`.
* Las rutas `/api/constancia/*` ya no pasan por el período de la plataforma en el router: el controlador hace sus propias
  comprobaciones (cuenta o administrador). Las públicas (`public/…`, `ledger-head`, `/verify/…`, `did.json`) no cambian.
* `HASHCOD_SEAL_ACCESS_SIGNATURE_SHA256` ya no se usa.
* Pruebas: `node tests/e2e/test_constancia_http.js`, `node tests/e2e/test_seal_tool_browser.js`.

## Qué hace al emitir (el orden importa)
1. Valida los campos (el archivo del activo **nunca se sube**: el navegador calcula SHA-512, o un árbol Merkle si hay varios archivos).
2. Un único `BEGIN IMMEDIATE` en SQLite cubre todo el proceso: si algo falla (p. ej. el TSA no responde) se revierte y **no se gasta número**.
3. Número atómico → credencial W3C VC v2 → JCS (RFC 8785) → firma `DataIntegrityProof` / `eddsa-jcs-2022` (Ed25519).
4. Huella = SHA-512 de la credencial firmada canonicalizada → se sella en el TSA (RFC 3161). La hora impresa es el `genTime` del token, nunca el reloj del servidor.
5. Segundo anclaje (otro TSA), asiento en el libro encadenado por hash (triggers + cadena: editar o borrar se nota), paquete `.cod` (zip: `credential.json`, `receipt.json`, `timestamp.tsr`, `anchors.json`, `anchor-2.tsr`, `manifest.json`).
6. PDF A4 de 2 páginas con QR (corrección Q, 4 módulos de zona blanca, sin guilloché detrás), sello visual determinista derivado de la huella y el `.cod` incrustado como adjunto (AFRelationship=Data).

Merkle: hoja = `SHA-512(ruta UTF-8 ‖ SHA-512(archivo))`, rutas ordenadas por bytes, nodo impar sube sin duplicarse. El servidor recalcula la raíz del manifiesto.

## Verificación
* `https://<dominio>/verify/HC-AAAA-NNNNNN?h=<32 hex>`: dominio visible, aviso si `h` no coincide, estado vigente/revocada, las comprobaciones, sello visual y arrastrar el archivo (SHA-512 en el navegador). Las constancias *privadas* solo muestran estado, sello y comprobaciones.
* `GET /api/constancia/public/{N}` (JSON) y `/{N}.cod` (solo públicas). `GET /.well-known/did.json`. Ninguna requiere periodo Pro.
* `php bin/hcod verify HC-AAAA-NNNNNN [--base URL] [--cod archivo] [--asset archivo] [--ca ca.pem]`: las cinco comprobaciones (firma, hash JCS, compromiso reproducible, sello de tiempo, separación de roles) + la del anclaje externo; código de salida 0 solo si todo pasa.

## Rotación de llaves
Genera otra con `seal-keygen.php <nuevo-id>`, cambia las dos variables y añade la llave **anterior** (id + `publicKeyMultibase`) a `config/seal-did-keys.json`
(`[{"id":"key-2026-01","publicKeyMultibase":"z6Mk…","active":false}]`) para que las constancias previas sigan verificando. Publica y sella el historial de `did.json` fuera del dominio.

## Pruebas
`php tests/test_constancia.php` (primitivas, TSA local real con `openssl ts`, manipulación, libro, PDF; `VERAPDF=…` valida PDF/A-3b),
`node tests/e2e/test_constancia_http.js`, `node tests/e2e/test_seal_tool_browser.js`, `node tests/test_sha512_stream.cjs`,
`CONSTANCIA_LIVE_TSA=1 php tests/test_constancia_live_tsa.php` (TSAs reales, necesita internet).

## Límites conocidos
* La llave de firma vive en el entorno del servidor, no en un HSM ni en una máquina aislada; si se quiere separar, el firmador debe moverse a otro proceso.
* No hay anclaje OpenTimestamps; el segundo anclaje es otro TSA RFC 3161.
* PDF/A-3b se validó con veraPDF 1.30.3 en desarrollo, no en CI.
* Escritorio (Windows): faltan el comando `openssl` y Python con reportlab; la herramienta lo detecta y avisa en vez de fallar. Pendiente empaquetarlos.


**Archivo tokenizado:** al elegirlo y al emitir, la herramienta lo muestra (imagen, texto, audio/vídeo, o nombre, tamaño y hash) desde la memoria del navegador; nunca se sube. La constancia solo guarda su huella SHA-512.

**Llave y DID automáticos:** si no defines `HASHCOD_SEAL_ED25519_SEED_B64`, la plataforma genera una llave Ed25519 la primera vez (`data_storage/constancia/issuer.seed`, 0600), publica su clave pública en `/.well-known/did.json` y conserva todas las claves públicas que haya generado (`keys.json`) para que las constancias antiguas sigan verificando. Si defines la variable, esa llave tiene prioridad (más seguro: la semilla no vive en disco).

**Copia externa (siempre guardadas):** con Supabase configurado, cada constancia emitida o revocada y el libro (ledger) se copian a Storage (`constancia/…`); la semilla automática se copia **cifrada** con la clave de datos de la plataforma (`L8_DATA_ENCRYPTION_KEY`: fíjala, o la copia no se podrá descifrar tras un redeploy). Si el servidor arranca con la base vacía (sin volumen), se reconstruye desde la copia —libro primero, comprobando su cadena de hashes— y la numeración continúa. Si Storage no responde, la constancia queda en cola (`mirror-pending.json`) y se reintenta. Pruebas: `php tests/test_constancia_store.php`.

## Ancla pública del libro (verificable sin este servidor)

El libro de solo-anexión solo prueba el orden ante quien confía en el servidor. Por eso, tras cada emisión o revocación (y con `php scripts/ledger-anchor.php`, idempotente, apto para cron) la plataforma firma la **cabeza del libro** (cantidad, última posición y hash; sin titulares ni activos) con la llave del emisor (`eddsa-jcs-2022`, igual que las credenciales) y la sella con RFC 3161 en el TSA principal y el externo. Se guarda en `ledger_anchors` (solo-anexión, con triggers).

- Público: `GET /api/constancia/ledger-head` devuelve la cabeza firmada, la huella SHA-512, los tokens `.tsr` (base64) y la URL del `did.json`.
- Verificación offline: `php scripts/ledger-anchor.php --verify anchor.json --did did.json --ca <bundle TSA> [--ledger copia.sqlite]`. Sale con 0 solo si firma, huella y token del TSA (con cadena a la CA) son válidos; con `--ledger` comprueba además que la copia del libro contiene esa cabeza y que su cadena de hashes está íntegra.
- Si el TSA no responde, la emisión no falla: el ancla queda pendiente y el siguiente intento (próxima emisión o cron) la crea. Nunca se usa el reloj del servidor.
- Límites: el ancla aún vive en el mismo volumen que el libro (el espejo de Supabase no la replica); quien quiera conservarla debe guardar el JSON publicado. Los TSA son autoridades de sellado de terceros, pero eso no equivale a una firma o sello cualificado eIDAS ni a un registro en blockchain.
- Prueba: `php tests/test_constancia_ledger_anchor.php` (TSA local real, adulteraciones, CLI).

## Base de datos compartida (PostgreSQL) para 2+ instancias

Por defecto el libro vive en SQLite (`constancias.sqlite`), que admite **un solo escritor**: con dos réplicas la numeración y la cadena de hashes se romperían. Con `HASHCOD_SEAL_DATABASE_URL=postgres://usuario:clave@host:5432/base[?sslmode=require]` todo pasa a PostgreSQL (el servicio Postgres de Railway sirve; usa su URL de **red privada**).

- **Solo esa variable** activa PostgreSQL. Un `DATABASE_URL` genérico se ignora a propósito (para que un valor por defecto de la plataforma nunca mueva la evidencia). Si la variable existe pero falta la extensión `pdo_pgsql`, abrir la base **falla con un error claro**; nunca vuelve a SQLite en silencio (eso partiría el libro en dos).
- **Escritores en serie:** cada emisión, revocación y restauración toma un candado consultivo de transacción (`pg_advisory_xact_lock`), de modo que la numeración (`HC-AAAA-NNNNNN`) y la cadena de hashes avanzan estrictamente en orden, sin huecos, desde cualquier número de instancias. El candado se mantiene mientras se llama al TSA (unos segundos); la emisión es poco frecuente, así que se acepta.
- **Solo-anexión impuesto por la propia base:** triggers rechazan `UPDATE`, `DELETE` y `TRUNCATE` en `ledger` y `ledger_anchors` (también para quien conecte directo a Postgres sin pasar por la aplicación; un superusuario aún podría desactivarlos, igual que en SQLite).
- Columnas binarias (`.cod`, tokens de sello) se guardan como base64 en TEXT; la aplicación siempre ve los bytes exactos.
- **Llave del emisor y dominio compartidos:** con varias instancias define `HASHCOD_SEAL_ED25519_SEED_B64` (si no, cada instancia generaría su propia llave automática) y `HASHCOD_SEAL_DOMAIN`.
- Los PDF se regeneran de forma determinista a partir de la fila (la caché en disco de cada instancia es solo un atajo). La cola de espejo a Supabase es por instancia y sigue siendo una copia de respaldo; con PostgreSQL ya no es la fuente de verdad.

**Migrar desde SQLite (una vez, con las escrituras detenidas):**

```bash
HASHCOD_SEAL_DATABASE_URL=postgres://... php scripts/constancia-migrate-to-postgres.php --dry-run   # cuenta lo que migrará
HASHCOD_SEAL_DATABASE_URL=postgres://... php scripts/constancia-migrate-to-postgres.php             # copia y verifica la cadena
```

Copia libro (con sus posiciones y hashes originales), certificados, contadores y anclas; verifica la cadena en PostgreSQL; se niega si el libro de origen está dañado o si PostgreSQL ya tiene filas. El SQLite no se toca (consérvalo como respaldo). Después define `HASHCOD_SEAL_DATABASE_URL` en el servicio y haz Redeploy.

**Imagen:** `Dockerfile` instala `libpq-dev` y `pdo_pgsql`. **No pude construir la imagen en este entorno**: si el build de Railway falla en esa línea, quita `pdo_pgsql`/`libpq-dev` y la plataforma sigue funcionando con SQLite.

Pruebas: `CONSTANCIA_TEST_PG=postgres://... php tests/test_constancia_postgres.php` (borra el esquema `public` de esa base: usa una desechable). Las tres suites de constancias (`test_constancia.php`, `test_constancia_store.php`, `test_constancia_ledger_anchor.php`) también corren contra PostgreSQL con esa misma variable. Verificado con PostgreSQL 16.

## Procedencia de IA (2026-11-04)

Cuando el uso de IA es **Asistido** o **Generado**, el formulario del administrador muestra un bloque opcional
*Procedencia de IA*: **modelo o herramienta** (≤120), **aporte humano** (≤500) y el **prompt**. El prompt nunca se
envía: el navegador calcula su SHA-512 (UTF-8, saltos de línea LF) y solo esa huella viaja. Todo va en
`credentialSubject.declaration.aiProvenance` (`generator`, `promptDigest {alg, value}`, `humanContribution`), dentro de
la credencial firmada: cambiar el modelo declarado rompe la firma. Con uso «Ninguno» se ignora.

La página pública `/verify/…` (solo constancias públicas) muestra la procedencia y deja pegar el prompt para comprobarlo
en el navegador; `GET /api/constancia/public/{N}` devuelve `aiUse` y `aiProvenance`. Constancias antiguas: sin cambios.
Pruebas: `php tests/test_constancia.php`, `node tests/e2e/test_constancia_http.js`, `node tests/e2e/test_seal_tool_browser.js`.

**CLI y PDF (2026-11-05):** `hcod verify HC-… --prompt prompt.txt` compara el archivo (UTF-8, CRLF→LF) con la huella
firmada del prompt y lo cuenta como comprobación (salida 1 si no coincide); `hcod verify` imprime siempre la procedencia
de IA si existe. El anexo del PDF muestra «Uso de IA · modelo», el aporte humano y la huella del prompt; los textos
libres largos (aporte humano, descripción) se recortan a una línea con «… (ver en línea)» para no invadir el QR ni el
sello: el texto completo sigue firmado en la credencial y visible en `/verify/…`.

## Lote de creaciones de IA (2026-11-05)

Con varios archivos (constancia Merkle) y uso de IA, el formulario ofrece **Procedencia por archivo del lote**: modelo,
aporte humano y prompt (solo su huella) para cada archivo que lo necesite. Va firmado en
`credentialSubject.declaration.aiProvenanceFiles` (`[{path, generator?, promptDigest?, humanContribution?}]`,
ordenado por ruta; solo rutas del manifiesto; las entradas vacías se descartan; máx. 500).
- `/verify/…`: lista por archivo; al soltar un archivo del lote se resalta su fila, y el prompt pegado dice a qué
  archivo pertenece. `GET /api/constancia/public/{N}` devuelve `aiProvenanceFiles`.
- `hcod verify --prompt` acepta también el prompt de cualquier archivo del lote e indica cuál; imprime la lista.
- PDF: una línea de resumen («N archivos con procedencia propia firmada (ver en línea)»); con muchas filas el número
  y el comando CLI comparten fila para que el texto no invada el QR ni el sello.

## Procedencia portable (2026-11-05)

`GET /api/constancia/public/{N}.jsonld` (solo constancias públicas) entrega la **credencial W3C firmada, byte a byte**
(`credential.json` del `.cod`, ya en JCS): su SHA-512 es la huella de la constancia y lleva `@context`, `proof`
(`eddsa-jcs-2022`) y la procedencia de IA. `Content-Type: application/vc+ld+json`, CORS abierto. La página `/verify/…`
ofrece «Descargar procedencia (JSON-LD firmado)» y «Descargar paquete .cod», y un desplegable **«Cómo verificarlo sin
esta plataforma»** (did.json, firma JCS/Ed25519, SHA-512 del archivo, `openssl ts -verify`, `hcod verify --cod`).

## API de verificación por lotes para integradores (2026-11-05)

`POST /api/constancia/public/verify-batch` — sin sesión, CORS abierto (`Access-Control-Allow-Origin: *`, sin
cookies), 10 lotes por minuto e IP, 1–50 elementos por lote. Cada elemento es un número o `{number, sha512}` (SHA-512
del archivo en hex). Por cada uno responde `found`, `status`, `valid` (firma, huella, compromiso, sello de tiempo,
separación de roles **y** libro intacto **y** vigente), `checks` (`id`/`ok`), `genTimeUtc`, `fingerprint`,
`verifyUrl`, y en las públicas `fileMatch` (el archivo es el activo o una hoja de su manifiesto Merkle) y
`aiProvenance`. Las **privadas nunca dicen si un archivo coincide** (`fileMatch: null`). Elementos mal formados se
informan (`invalid_number`, `invalid_sha512`) sin tumbar el lote.

```bash
curl -s https://hashcodcodespace.dev/api/constancia/public/verify-batch \
  -H 'Content-Type: application/json' \
  -d '{"items":["HC-2026-000001",{"number":"HC-2026-000002","sha512":"'"$(sha512sum contrato.pdf | cut -d" " -f1)"'"}]}'
```

**Página pública `/verificar-lote` (2026-11-05):** arrastra archivos (el número se toma del nombre si contiene
`HC-AAAA-NNNNNN`) y/o pega números; el navegador calcula los SHA-512 (nada se sube) y llama a `verify-batch`. Tabla
con resultado (Válida / Archivo distinto / Revocada / No encontrada), coincidencia y comprobaciones; en móvil, una
tarjeta por fila. **Exportar CSV** (BOM UTF-8, celdas protegidas contra fórmulas). Enlazada desde cada `/verify/…`.
Prueba: `tests/e2e/test_seal_tool_browser.js` (390 px y 1280 px).

## Webhooks firmados para integradores (2026-11-05)

Negocio › Constancias › **Integraciones** (solo admin): registra URL que reciben `constancia.issued` y
`constancia.revoked` (y `ping` con «Enviar prueba»). Cada envío: `POST` JSON con `X-Hashcod-Event`,
`X-Hashcod-Delivery`, `X-Hashcod-Timestamp` y `X-Hashcod-Signature: sha256=HMAC-SHA256(secreto, "<timestamp>.<cuerpo>")`.
Cuerpo: `{id, event, createdAt, data:{number, status, fingerprint, genTimeUtc, visibility, revokedAt, verifyUrl}}`
(sin datos del titular). El secreto (`whsec_…`) se muestra **una sola vez** y se guarda cifrado (AES-256-GCM).

- **SSRF:** solo `https` en el puerto 443, nombre de dominio (no IP) que resuelva únicamente a direcciones públicas;
  la conexión se fija a la IP comprobada (`CURLOPT_RESOLVE`), sin redirecciones, respuesta leída ≤ 4 KB.
- **Reintentos:** 1 min, 5 min, 30 min, 2 h, 6 h; al sexto fallo queda «Fallido». Se entregan tras la respuesta, al
  abrir la pestaña y con `php scripts/constancia-webhooks-deliver.php` (apto para cron). Máx. 20 webhooks.
- Verificación en el receptor (Node): `crypto.createHmac('sha256', secreto).update(ts + '.' + cuerpo).digest('hex')`.
- Pruebas: `php tests/test_constancia_webhooks.php`, `node tests/e2e/test_constancia_http.js`, `node tests/e2e/test_seal_tool_browser.js`.

**Guía pública `/integraciones` (2026-11-05):** documentación para desarrolladores con ejemplos copiables: API por
lotes (petición y respuesta), JSON-LD firmado (descarga y huella), formato de los webhooks y verificación de la
firma en Node.js (Express), Python (Flask) y PHP, y `hcod verify`. Misma CSP estricta que `/verify`; enlazada desde
`/verify/…` y `/verificar-lote`. La prueba `tests/e2e/test_integrations_page.js` ejecuta el ejemplo PHP publicado
como receptor real (acepta firma válida; rechaza cuerpo modificado y marca de tiempo vieja).

## Resumen (métricas, 2026-11-05)

Negocio › Constancias › **Resumen** (`GET /api/constancia/summary`, solo admin): emitidas (vigentes/revocadas), % con
procedencia de IA firmada (y cuántas declaran uso de IA), verificaciones públicas de 30 días, entregas de webhooks de
30 días (sin pings); gráficos de constancias por mes (12) y verificaciones por día (30) con tooltip al pasar el ratón
o con el teclado y vista de tabla; solicitudes de tokenización por estado (primera página del área privada).
El contador de verificaciones públicas (`public_hits`: día, tipo, cantidad) **no guarda IP, número consultado ni
navegador**; cuenta `/verify/…`, `/verificar-lote` y los elementos de `verify-batch`.
Pruebas: `php tests/test_constancia_metrics.php`, `node tests/e2e/test_seal_tool_browser.js`.

**Sello embebible (2026-11-05):** `GET /badge/HC-AAAA-NNNNNN.svg` dibuja «Constancia Hashcod | HC-… · vigente»
(verde), «· revocada» (rojo) o «· no encontrada» (gris, 404). Sin datos del titular ni del activo, también en las
privadas. `Cross-Origin-Resource-Policy: cross-origin` (cualquier web puede mostrarlo), `Cache-Control: max-age=300`
(una revocación se ve en minutos), CSP propia. La página `/verify/…` ofrece «Muéstralo en tu web» con vista previa y
el código `<a href=".../verify/HC-…"><img src=".../badge/HC-….svg" …></a>` para copiar.

## Auditoría de seguridad (2026-11-05)

Revisión de lo añadido hoy (verify-batch, JSON-LD, insignia, vínculo con solicitudes, webhooks, métricas, guía,
procedencia de IA en tokenización). Corregido:
1. **Amplificación de coste en `verify-batch`:** sin APCu, cada elemento recorría el libro entero y lanzaba `openssl`
   (50 por petición). Ahora el libro se recorre una vez por petición, cada constancia se verifica una vez aunque se
   repita y el límite baja a 10 lotes por minuto e IP. Prueba: 50 repeticiones cuestan lo mismo que una.
2. **Bloqueo de páginas públicas por el contador:** la escritura podía esperar hasta 30 s al bloqueo de SQLite durante
   un sellado. Ahora espera como máximo 250 ms y, si no puede, no cuenta la visita.
3. **Entregas duplicadas de webhooks:** el envío tras la respuesta, la pestaña del admin y el cron podían tomar la
   misma entrega. Ahora cada entrega se reclama de forma atómica antes de enviarse (prueba incluida).
4. **SSRF:** se bloquean también NAT64 (`64:ff9b::/96`, que puede traducir a IPv4 privadas) y `198.18.0.0/15`.

Revisado sin cambios: escapado de la insignia SVG y del fragmento HTML, CORS (solo datos públicos y sin cookies),
datos de constancias privadas (sin procedencia de IA, sin `fileMatch`, sin JSON-LD), validación del vínculo
(constancia existente y vigente; solo admin) y de la procedencia de IA (PHP filtra claves; la Edge valida).

**Mis constancias del creador (2026-11-05):** cada constancia aprobada ofrece, además de Ver/PDF/.cod/Verificar,
**JSON-LD** (`/api/constancia/mine/file/{N}.jsonld`, solo el dueño; también en privadas), «Copiar enlace de
verificación», «Copiar insignia para tu web» (con vista previa) y un desplegable con la **procedencia de IA** firmada
(modelo, aporte, huella del prompt y, en lotes, por archivo). `GET /api/constancia/mine` añade `aiUseLabel`,
`aiProvenance`, `aiProvenanceFiles` y `badgeSnippet`.

## Anclaje en Bitcoin con OpenTimestamps (2026-11-05)

Tras emitir, la plataforma envía el **SHA-256 de la credencial firmada** (los bytes exactos del JSON-LD; nada más) a
los calendarios públicos de OpenTimestamps (`alice` y `bob`), que lo incluyen en una transacción de Bitcoin en unas
horas. La prueba se guarda en `ots_proofs` y se descarga en `/api/constancia/public/{N}.ots` (públicas) o en «Mis
constancias» (dueño), con el nombre `HC-….credential.jsonld.ots`. Verificación con el cliente estándar:
`ots upgrade HC-….credential.jsonld.ots` y `ots verify HC-….credential.jsonld.ots` junto al JSON-LD.
Gratis y sin cripto propia. `HASHCOD_OTS_CALENDARS` (URLs separadas por comas; `off` lo desactiva).
Constancias anteriores: `php scripts/constancia-ots-stamp.php` (re-ejecutable).
**Actualización automática:** el servidor recorre el árbol `.ots`, pregunta a los calendarios conocidos (nunca a una URI
escrita dentro de la prueba) `GET /timestamp/<commitment>` y fusiona la atestación de Bitcoin como hace el cliente
oficial; la prueba pasa a `complete` con el bloque. Lo hace `php scripts/constancia-ots-upgrade.php` (cron, p. ej. cada
hora) y, tras la respuesta, cuando el dueño abre «Mis constancias». `/verify` muestra «Confirmada en Bitcoin, bloque N»
(enlace a mempool.space) y «Mis constancias», «Bitcoin · bloque N».
Pruebas: `php tests/test_constancia_ots.php` (con `OTS_BIN=…/ots` también la valida el cliente oficial).

## Solicitud de constancia de autoservicio (2026-11-05)

En «Mis constancias», **Solicitar una constancia** (cuenta con Hashcod Pro): el creador elige su archivo (o varios, lote
Merkle) — **la huella SHA-512 se calcula en su navegador; el archivo no se sube** —, el nombre, versión, tipo, titular,
uso y procedencia de IA (prompt solo como huella), visibilidad y la declaración de autoría. `POST
/api/constancia/mine/requests` (mismo origen, Pro, 10/hora por cuenta, máx. 5 pendientes y 20 al mes; misma validación
que el formulario del admin; se guarda lo validado, no el JSON del navegador). La cuenta ve sus solicitudes y su estado.

El admin las ve en Constancias › **Solicitudes**: **Emitir** rellena el formulario (cuenta destinataria incluida) y la
constancia se emite **sobre la huella enviada por la cuenta** (si el admin elige el archivo, se usa la suya); al emitir,
la solicitud se cierra sola (`POST /api/constancia/requests {action:'issued'}` solo acepta una constancia vigente cuya
huella coincida). **Rechazar** pide un motivo que la cuenta verá. Pruebas: `test_constancia_http.js`,
`test_seal_tool_browser.js`.

**Mantenimiento automático (sin cron, 2026-11-05):** una vez por hora, la primera petición a `/api/constancia/…` reclama
de forma atómica el turno (`maintenance_runs`) y, **después de responder**, confirma las pruebas OpenTimestamps
pendientes, ancla hasta 20 constancias sin prueba (también las anteriores a esta función) y entrega los reintentos de
webhooks. En producción todo sale por **HTTPS** (calendarios `https://…opentimestamps.org`, webhooks `https://` al 443);
`http://127.0.0.1` solo se admite en pruebas (`APP_ENV=test`). El chequeo de disponibilidad (`uptime.yml`) llama además a
`https://hashcodcodespace.dev/api/constancia/ledger-head`, así que corre aunque no haya visitas.
`HASHCOD_MAINTENANCE=off` lo desactiva. Los scripts `constancia-ots-upgrade.php`/`-stamp.php` siguen sirviendo a mano.

## Claves de API para integradores (2026-11-05)

Constancias › Integraciones › **Claves de API**: el admin crea una clave (nombre y cuota de 10 a 600 consultas por
minuto); se muestra **una vez** (`hck_` + 48 hex) y se guarda solo su SHA-256. `verify-batch` con
`Authorization: Bearer hck_…` usa la cuota de la clave (por clave, no por IP; el límite general de la API por IP no
la recorta) y responde `X-RateLimit-Limit`; una clave desconocida o revocada da **401** (sin volver a la cuota
anónima) y los intentos con claves inválidas tienen su propio límite por IP. Se cuenta el uso diario (peticiones y
constancias verificadas), nunca qué se consultó. Revocar la desactiva al instante. Documentado en `/integraciones`.

## Registro público de transparencia

`https://<dominio>/transparencia` (HTML, CSP estricta) y `GET /api/constancia/public/transparency` (JSON, CORS abierto)
publican la cabeza firmada y sellada del libro de solo-anexión, sus comprobaciones (firma Ed25519, huella SHA-512,
sellos RFC 3161), la verificación en vivo de la cadena, el historial de las últimas 60 anclas y los recuentos
(emitidas, revocadas, ancladas y confirmadas en Bitcoin). No contiene datos de titulares, archivos ni cuentas.
Cualquiera puede guardar la cabeza cada día y comprobar que el historial solo crece (mismo hash para cada ancla anterior).

## SDK de verificación (Node.js y Python)

`sdk/js` y `sdk/python` (ver `sdk/README.md`) verifican sin la plataforma la firma `eddsa-jcs-2022` de la credencial
con la clave de `did.json`, que los bytes descargados sean los canónicos y la firma de los webhooks. No tienen
dependencias (Python incluye su propio Ed25519 de solo verificación, RFC 8032). La plataforma los sirve desde su dominio,
construidos a partir del código del repositorio y de forma determinista:

- `https://<dominio>/sdk/hashcod-constancia-<v>.tgz` (`npm install <url>`)
- `https://<dominio>/sdk/hashcod_constancia-<v>-py3-none-any.whl` (`pip install <url>`)
- `https://<dominio>/sdk/hashcod-constancia.js` (módulo de un solo archivo)

Pruebas: `node tests/test_constancia_sdk.js` (firma con el código de la plataforma y verifica con ambos SDK, incluida la
manipulación) y `tests/e2e/test_integrations_page.js` (instala las descargas con npm y pip).

## Credencial de contenido (manifiesto lateral, inspirado en C2PA)

`GET https://<dominio>/api/constancia/public/{N}.content-credential.json` (constancias públicas; el titular la descarga
también desde «Mis constancias» › Manifiesto) entrega una credencial W3C `HashcodContentCredential` firmada con la
misma clave del emisor (`eddsa-jcs-2022`). Enlaza:

- **el contenido**: SHA-512 del archivo, o de cada archivo del lote, con su raíz Merkle;
- **cómo se hizo**: tipo de origen digital con los términos de IPTC que usa C2PA (`digitalCreation`,
  `compositeWithTrainedAlgorithmicMedia`, `trainedAlgorithmicMedia`), publicados en
  `https://<dominio>/vocab/digital-source-type`; una acción `c2pa.created` con su fecha y herramienta; y la
  procedencia de IA firmada, por archivo si la hay;
- **la constancia**: número, huella y enlaces `https://` de verificación y del JSON-LD.

No contiene datos del titular. Se deriva solo del paquete `.cod` y se firma con `proof.created` igual a la fecha de la
constancia, así que cada descarga es idéntica byte a byte. Todas las URL son `https://` y derivan del dominio de la
plataforma. Se verifica con el SDK como cualquier credencial (`verifyCredential` / `--file … --did did.json`).
Todavía no se incrusta en el binario (JUMBF); viaja junto al archivo.

**Dentro del PDF/A.** Desde el renderizador `v2`, el PDF de la constancia lleva dos archivos asociados (`/AF`): el
paquete `HC-….cod` (`AFRelationship /Data`) y `HC-….content-credential.json` (`/Supplement`, `application/json`),
idéntico byte a byte a la descarga pública. Se extraen con `pdfdetach -saveall constancia.pdf` o desde el panel de
adjuntos del lector, y el manifiesto se verifica con el SDK. Los PDF ya generados por el renderizador anterior se
conservan en disco; las descargas nuevas se generan con la versión `v2`.

## Comprobar una credencial de contenido en el navegador (`/verificar-manifiesto`)

`https://<dominio>/verificar-manifiesto` acepta el **PDF de una constancia** (extrae en el navegador el adjunto
`HC-….content-credential.json`, sin o con FlateDecode) o el propio `.content-credential.json`. Verifica la firma
`eddsa-jcs-2022` con `/.well-known/did.json` (Ed25519 por WebCrypto; si el navegador no lo tiene, una implementación
propia de RFC 8032 con BigInt), que el emisor sea este dominio y el estado actual de la constancia (vigente/revocada;
si no se puede consultar, lo dice en lugar de darla por válida). Con el archivo original opcional, su SHA-512 se calcula
en el navegador y se compara con el del manifiesto (o con el de cada archivo del lote). No se sube nada; CSP estricta.
Código: `components/constancia-manifest.js` (el núcleo sin DOM también se prueba en Node).

**Caché de PDF.** El nombre del PDF en caché incluye la huella de la constancia
(`HC-….v2.<16 hex>.pdf`), así que, si la base de datos se recrea y un número se reutiliza, nunca se entrega el PDF de
otra constancia con el mismo número.

## Página pública `/constancias`

`https://<dominio>/constancias` explica a creadores y empresas qué es tokenizar lo creado con IA en Hashcod (cómo
funciona en 4 pasos, qué se recibe, para quién, límites) y enlaza todas las herramientas públicas. Muestra cifras en
vivo sin datos personales (emitidas, con procedencia de IA, confirmadas en Bitcoin), CSP estricta, modo oscuro y está en
`sitemap.xml` junto a `/verificar-manifiesto`, `/verificar-lote`, `/transparencia` e `/integraciones`. El botón
«Solicitar una constancia» lleva a `https://<dominio>/#constancias`, que abre «Mis constancias» en la plataforma.

## Solicitudes por lote y «Novedades» (cuentas)

- **Lote con procedencia por archivo.** En «Mis constancias › Solicitar una constancia» la cuenta puede arrastrar hasta
  **200 archivos** (aviso claro si pasa del límite, resumen del lote, vista previa local y «Vaciar lote»). Cada archivo
  puede llevar su modelo o herramienta, su aporte humano y la huella de su prompt; solo viajan huellas. El administrador
  ve esa procedencia antes de emitir y se firma tal cual (las huellas de prompt por archivo se conservan al emitir).
  El cuerpo de la solicitud admite hasta 1 MB.
- **Novedades.** Cuando el administrador emite o rechaza una solicitud, la cuenta ve al entrar un aviso con cada cambio
  (número HC-… y «Ver constancia», o el motivo del rechazo). «Marcar como visto» se guarda en el servidor
  (`POST /api/constancia/mine/requests/seen`, mismo origen), así que no reaparece en otro dispositivo.
- **Punto en el botón del sello.** Si hay novedades sin ver, el botón del sello muestra un punto y su nombre accesible
  dice cuántas. Solo se consulta con sesión iniciada (`GET /api/constancia/mine/requests/unseen`, un número, caché
  privada de 60 s con `Vary: Cookie`) y se apaga al instante al marcar como visto.

## Resumen del administrador: cola de solicitudes y CSV

- **Solicitudes de las cuentas:** pendientes, la más antigua sin revisar (ámbar a partir de 48 h), tiempo medio hasta
  emitir (90 días), emitidas y rechazadas este mes, y un gráfico de solicitudes recibidas por semana (8 semanas) con
  vista de tabla.
- **Exportar CSV** en cada gráfico (constancias por mes, verificaciones por día con una columna por tipo, solicitudes por
  semana): se genera en el navegador, con `;`, BOM UTF-8 y CRLF para Excel en español y la fecha UTC en el nombre.

## Accesibilidad

`tests/e2e/test_constancia_a11y.js` audita, en claro y oscuro, las páginas públicas (`/constancias`, `/verify/HC-…`,
`/verificar-lote`, `/verificar-manifiesto`, `/transparencia`, `/integraciones`), las herramientas de la cuenta («Mis
constancias» con novedades, «Solicitar una constancia») y las pestañas del administrador: contraste WCAG AA, nombres
accesibles, un solo `h1` y sin saltos de encabezado, `lang` y título, todo alcanzable con Tab y foco visible. Correcciones
que trajo: campos de archivo ocultos fuera del orden de tabulación y con nombre, anillo de foco en las zonas de arrastre,
nombre para el código de la insignia y, en todas las herramientas `.htk-shell`, el gris secundario `#858585` → `#6e6e6e`
(3,7:1 → 5,1:1).

## Revisión de seguridad (2026-11-05, tarde)

Revisado lo añadido hoy: CSRF (las escrituras de cuenta exigen mismo origen y sesión), autorización por cuenta, que las
respuestas públicas no lleven datos del titular, cabeceras de caché (solo las respuestas públicas son cacheables en
público; `constanciaJson` respeta la política que fija cada ruta) y límites. Corregido: neutralización de fórmulas en los
dos CSV (`= + - @`, tabulador y retorno de carro; `tests/test_csv_injection.js`), `Vary: Cookie` en el contador privado,
límite de 60 MB para el archivo que lee `/verificar-manifiesto` y cuerpo de 1 MB para lotes con procedencia por archivo.

## HSC por constancia PSOT

Cada constancia emitida en **Admin → Negocio → Constancias** tiene un único HSC con el mismo número. Se usa el asiento original de emisión del libro de solo anexión, incluso para constancias anteriores. Una constancia pública ofrece la descarga en su ficha y en `GET /api/constancia/public/hsc/{N}`. Las constancias privadas quedan fuera de esta API.

Para recomputar el hash del asiento, concatena el valor textual de `previousHash` y `canonicalEvent` tal como se entregan y aplica SHA-256. La credencial firmada y la prueba OpenTimestamps permiten comprobar la firma y el anclaje temporal. El enlace al encabezado firmado del libro sirve como referencia adicional. Una prueba de inclusión necesitaría la cadena entre el asiento y ese encabezado.

### Titularidad y transferencias HSC

En **Admin → Negocio → Constancias → Red y billetera HSC**, consulta el número PSOT y asigna una dirección inicial `hsc1-` derivada de SHA-256 de una clave pública Ed25519. Cada constancia vigente admite una sola asignación inicial. Para transferirla, el navegador abre el respaldo cifrado y firma localmente. El servidor exige la firma de la billetera titular y el hash del último asiento de titularidad. Una constancia revocada queda bloqueada para nuevas operaciones.

Los eventos `hsc-assigned` y `hsc-transferred` se incorporan bajo el mismo bloqueo de escritura del libro PSOT. El JSON público de un HSC incluye el asiento de titularidad actual en `ownership`, o `null` si todavía no tiene asignación. Los HSC privados mantienen su consulta autenticada. Para comprobar una firma de transferencia, usa la clave y firma Ed25519 en Base64 del evento y la secuencia UTF-8 `hashcod-hsc-transfer-v1`, `network`, `number`, `previousOwnership`, `from`, `to`, separada por saltos de línea LF, sin salto final. La red se identifica con el DID configurado del emisor.

El libro es permisionado y Hashcod publica sus asientos. La titularidad de billetera registra el control del HSC en ese libro. El acceso por cuenta al archivo y los derechos comerciales del activo tienen sus propios mecanismos.

### Moneda fungible HSC

En **Red y billetera HSC → Moneda HSC**, la administración puede emitir una sola unidad por PSOT vigente con billetera asignada. La emisión es explícita. El saldo se contabiliza en unidades enteras de una millonésima de HSC. Los pagos se firman en el navegador y se registran bajo el mismo bloqueo de escritura que la emisión. La revocación del PSOT o el cambio de su titular impiden una nueva emisión de ese PSOT cuando corresponda y no revierten saldos ya emitidos.

Los eventos `hsc-coin-minted` y `hsc-coin-paid` pertenecen al libro permisionado de Hashcod. Un pago firma, en UTF-8 separados por LF, sin salto final: `hashcod-hsc-payment-v1`, DID de red, remitente, destinatario, importe en unidades enteras y hash de la última salida (64 ceros para la primera). La comprobación del saldo y del hash sucede dentro de la transacción de escritura.

### Nodos verificadores de HSC

**Admin → Negocio → Constancias → Red y billetera HSC → Descargar réplica firmada** exporta el diario de la moneda. La réplica incluye direcciones, importes, firmas, identificadores opacos y un compromiso de cada emisión. No contiene archivos, nombres, motivos de revocación, números de PSOT ni sus huellas originales. Maneja las réplicas como datos privados.

Cada operador ejecuta `scripts/hsc-node.mjs` con Node.js 22 o posterior. Fija primero el PEM Ed25519 del emisor por un canal confiable. El campo `issuerPublicKeyPem` del archivo sirve para extraer el PEM y cotejarlo con la llave del emisor publicada en su DID, sin confiar automáticamente en la llave del propio archivo.

```sh
node scripts/hsc-node.mjs verify hsc-snapshot.json issuer.pem did:web:hashcodcodespace.dev
openssl genpkey -algorithm Ed25519 -out validator.pem
openssl pkey -in validator.pem -pubout -out validator.pub.pem
node scripts/hsc-node.mjs attest hsc-snapshot.json issuer.pem did:web:hashcodcodespace.dev validator.pem > vote.json
node scripts/hsc-node.mjs quorum hsc-snapshot.json issuer.pem did:web:hashcodcodespace.dev 2 validator1.pub.pem vote1.json validator2.pub.pem vote2.json
```

Para sincronizar periódicamente, configura en el servidor `HASHCOD_HSC_REPLICA_TOKEN_SHA256` con el SHA-256 hexadecimal de un token aleatorio Base64URL de al menos 32 bytes. Solo los nodos autorizados reciben el token original en `HASHCOD_HSC_REPLICA_TOKEN`. Apunta cada nodo a `https://hashcodcodespace.dev/api/constancia/hsc/network/replica` con el comando `sync SNAPSHOT ISSUER.pem did:web:hashcodcodespace.dev URL`. Usa el mismo archivo en cada ejecución. El nodo verifica las firmas, saldos, emisiones duplicadas y continuidad con su réplica anterior. El quórum usa solo las llaves públicas que el operador fija y cuenta cada llave una sola vez.

El formato de réplica completa admite hasta 20,000 operaciones y aplica un límite de descarga. Conserva la réplica anterior y la llave del emisor al coordinar una rotación. Un bloqueo local `.lock` que sobreviva a una parada de proceso debe retirarse solo después de confirmar que el proceso terminó.

Los validadores pueden auditar y atestiguar independientemente. Hashcod todavía ordena y publica las operaciones y afirma la elegibilidad de cada PSOT para emitir. Un quórum certifica la copia examinada, no reemplaza el escritor ni prueba que el emisor publicó todas las operaciones.

### Confirmación de operaciones por quórum HSC

En una red con operadores independientes, activa `HASHCOD_HSC_VALIDATORS_JSON` con un arreglo de 3 a 15 claves públicas Ed25519 distintas, en Base64 de los 32 bytes de cada clave pública. Conserva las claves privadas de cada operador fuera de Railway. El umbral es estrictamente superior a dos tercios. Con cuatro claves, se requieren tres firmas. Un conjunto inválido bloquea las emisiones y pagos mientras se corrige.

En **Moneda HSC**, iniciar una emisión o un pago con el quórum activo prepara una propuesta firmada. Conserva una réplica finalizada anterior, descarga la propuesta y entrega el archivo a los operadores. Cada operador debe fijar por un canal confiable tanto el PEM del emisor como el identificador del conjunto de validadores.

```sh
node scripts/hsc-node.mjs vote hsc-snapshot.json issuer.pem did:web:hashcodcodespace.dev hsc-proposal.json validator.pem validator-state.json SET_DIGEST > vote.json
```

Sube los votos JSON en **Confirmar con quórum**. Hashcod vuelve a calcular el candidato y verifica las firmas bajo el bloqueo de escritura que confirma el saldo. Cada operación confirmada conserva los votos y su conjunto. El nodo comprueba esas firmas al reproducir la réplica y rechaza una propuesta si se presenta como una réplica finalizada.

Cada operador conserva su archivo de estado entre ejecuciones y comprueba la operación antes de firmar. Solo se puede firmar una propuesta por conjunto y asiento anterior. Si los operadores votan por propuestas incompatibles, el avance puede detenerse. Esta versión usa una ronda por asiento. No hay un protocolo de cambio de ronda ni rotación de validadores por consenso. No borres el estado para solucionar un bloqueo. Sin un conjunto aprovisionado se mantiene el modo de escritor único.
