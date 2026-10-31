# Platform-generated file codes

Files / File vault uploads are protected by a code the **platform generates** — the uploader no longer
types one. Every code is different, forever.

- **Format**: `HC-XXXXX-XXXXX-XXXXX` — 15 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (no 0/O/1/I/L),
  ~74 bits from `random_int()`. Opening a file accepts it in any case and with or without dashes.
- **Never repeated** (`hashcod-file-code-lib.php`): every issued code is recorded under an HMAC of the code
  (never the code itself) with an atomic create-if-absent — Redis `SET NX` with a 10-year TTL when shared
  state is configured, else a local marker created with `fopen('x')`. A collision just draws again.
- **Issued-only, one file per code**: the three upload routes — `/api/hashcod-shared-upload?action=prepare`
  (Files on the platform), `hashcod-file-vault-fast-upload.php` and `hashcod-file-vault.php` upload —
  call `hfcConsume(code, fileId)`: the code must have been issued here (within 48 h, if not yet used) and
  is bound to that file id. Re-sending the same file id (a retried upload) passes; any other file gets
  `file_code_taken`, a typed code gets `file_code_not_issued`.
- **Issue endpoint**: `POST /api/hashcod-file-code {action:"issue"}` → `{code}`; same access as Files
  uploads, rate-limited.
- **Dialog** (`file-vault-totp-build/entry.jsx`): the setup step shows the generated code, a copy button
  with the owner-supplied `dupdo` icon (copy → check), and retries generation if it failed. Upload is
  enabled once a code exists. Older files keep their hand-chosen codes; opening them is unchanged.

Tests: `php tests/test_hashcod_file_code.php` (format, 3 000 distinct codes, registry refusal, issued-only,
retry, reuse refused, stale issuance).

## Uploads reach the cloud (2026-10-31)

Files uploads were landing as "Saved with code protection on this device. Cloud sync is unavailable."
because the browser PUTs the bytes straight to a signed `*.supabase.co` URL and the page CSP only listed
Supabase when `SUPABASE_URL` was set — Railway never set it, so the browser blocked the PUT and the
uploader fell back to the device. Two fixes:

- `security.php` now always allows the Files edge function's project (`HASHCOD_SHARED_CLOUD_URL`, or the
  built-in default) and its `*.storage.supabase.co` origin in `connect-src`.
- If the direct PUT still fails at the network level, `file-vault-fast-upload-v5.js` sends the same bytes
  to `POST /api/hashcod-shared-upload?action=relay` and the server streams them to the same signed URL
  (`hcsRelayUpload`: only signed upload URLs of that project, no traversal, ≤ 95 MB, session required).
  Only if the relay is also unreachable does the file stay on the device.

The cloud list is shared: every device inside the platform sees the uploaded files, and opening,
downloading or deleting one asks for its code. Files that were saved only on a device before this fix
stay on that device; upload them again to put them in the cloud.

Tests: `node tests/e2e/test_shared_cloud_relay.cjs`, `php tests/security/test-csp-origins.php`.

## Datos de contacto de quien sube (solo administrador) — 2026-10-31

El diálogo de subida («Your code for this file») pide ahora **nombre, correo y teléfono** antes de subir. Son
obligatorios y solo los ve el administrador: Negocio › Revisar solicitudes y Negocio › Solicitudes de
tokenización › Archivos subidos muestran, en cada documento, quién lo subió (con enlaces `mailto:`/`tel:` y
búsqueda por nombre, correo o teléfono). Nunca se devuelven a una cuenta ni a quien abre el archivo.

- `POST /api/hashcod-file-code {action:"contact", code, name, email, phone}` (mismo acceso que `issue`): el
  código debe haberlo emitido la plataforma. Se guardan **cifrados (AES-256-GCM)** bajo el HMAC del código.
- Cuando una ruta de subida vincula el código al archivo (`hfcConsume`), los datos pasan a ese archivo
  (`hucAttach`) y ya no se pueden reemplazar.
- Almacenamiento: PostgreSQL compartido (`HASHCOD_STATE_DATABASE_URL`) si está configurado, si no Redis
  (10 años), si no archivos locales en `data_storage/security/uploader-contacts/`. **En Railway conviene tener
  `HASHCOD_STATE_DATABASE_URL` (o Redis)** para que los datos sobrevivan a cada despliegue.
- Archivos subidos antes de este cambio aparecen como «Sin datos de contacto».
- Código: `hashcod-uploader-contact-lib.php`. Pruebas: `php tests/test_uploader_contact.php`,
  `node tests/e2e/test_uploader_contact_browser.cjs`.
