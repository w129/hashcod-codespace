# File tokenization requests

> **Área de solicitudes solo en el admin (2026-10-31).** Las cuentas ya no ven el botón «Área de solicitudes ↗»:
> desde Files solo **envían** la solicitud de tokenización. El área privada (clave, contactos, estados,
> certificados) vive únicamente en el panel de administración, **Negocio › Solicitudes de tokenización**
> (`center-empty-state-build/admin/TokenizationRequestsView.jsx`, que monta `TokenizationTool admin` en línea).
> En el servidor, `/api/hashcod-tokenization` responde 403 `admin_required` a `auth`, `list`, `update` y
> `logout` sin la credencial de administrador (`adminCredentialAuthorized()`), además de la clave del área.
> `submit` sigue exigiendo el período de la plataforma y Pro. Pruebas: `test_tokenization_proxy.js`,
> `test_tokenization_ui.js`, `test_tokenization_browser.js`.
>
> **Sin bloqueo para el administrador.** La vista ya no pide clave: al abrirla llama a `action: open`, y el
> servidor desbloquea el área con la clave guardada en Railway, **`HASHCOD_TOKENIZATION_AREA_KEY`** (la misma
> «Clave del área de solicitudes»); el ticket queda en la cookie HttpOnly y se renueva solo. Debajo aparece
> **Archivos subidos**: los documentos que los usuarios suben a Files, que el administrador abre sin código
> (mismo listado que Revisar solicitudes). Si esa variable falta, los archivos se ven igual y la tabla de
> solicitudes explica qué agregar; queda un botón «Usar la clave una vez» como respaldo.
>
> **Sin «Inicia la sesión» en el admin.** El panel no tiene período de plataforma (no es una cuenta), y el
> servicio de solicitudes solo responde a un período vivo. Para las acciones del administrador el servidor usa
> su **propio período técnico** (`tokenizationServicePeriodToken()` en `tokenization-lib.php`): lo crea y lo
> renueva con `period.free`, igual que «Entrar Gratis», lo guarda en PostgreSQL/Redis/archivo privado y nunca lo
> envía al navegador. La ruta ya no pasa por `platformPeriodGuard` en el router; el controlador exige el período
> solo a `submit` (cuentas) y la credencial de administrador al resto. Si algo falla, la vista muestra un estado
> tranquilo con «Reintentar» (nunca se queda en «Abriendo las solicitudes»).

The first toolbar action opens a file table using the supplied Beautiful UI
DiffTable layout. Sending a request asks for phone, email and the original file
code. The private RecordsTable-style queue requires its administrator key.
Requests start **pending**; this feature submits files for review and does not
mint blockchain tokens or send email/SMS.

## Boundaries and persistence

- `/api/hashcod-tokenization` (and its guarded PHP alias) requires an active
  platform period, same-origin AJAX POST and rate limits.
- `hashcod-tokenization.php` launches `tools/tokenization/backend.py` through
  an argument-array process, with bounded JSON on stdin/stdout and a 30-second
  deadline. The worker uses pinned **psf/requests**, verified HTTPS, timeouts,
  no redirects, no ambient `.netrc`/proxy credentials and an action allowlist.
- The shared Supabase Edge function independently verifies the period token,
  uploader file code, contacts, administrator session and rate limits. Request
  metadata comes from the canonical file ledger. Retries are idempotent for
  the same file and access period. The uploader code is never stored in the queue.
- Contacts live only in `hashcod_shared.tokenization_requests`, with RLS enabled
  and no public/anonymous/authenticated grants. The public files/state index
  never returns these records. Only authenticated administrator list actions do.
  Administrators may set Pending, In progress, Delayed, Awaiting payment or
  Completed. The dropdown saves immediately through the same signed session;
  updates compare the previously read status and reject stale changes with 409.
  Completion is a queue status, not blockchain minting or proof of payment.
- Administrator sessions last 15 minutes, use signed HttpOnly/SameSite=Strict,
  host-bound cookies, and are also checked in the Edge function. Browser-supplied
  period tokens or administrative tickets are ignored by PHP. Rotating the
  private verifier's revision invalidates existing Edge tickets.
- The existing workspace is anonymous and shared. Possession of the original
  file code authorizes submission; the platform does not pretend to know an
  account-based uploader identity. Files saved only on one device are shown but
  require successful cloud storage before they can be submitted for review.
- Deleting a source file keeps the request's metadata/contact snapshot, and the
  private queue labels the source as unavailable. Existing code-protected file
  preview/download/delete paths are unchanged.

## Deployment and Windows

Apply the tokenization requests and tokenization request statuses migrations, then deploy the existing
`hashcod-shared-cloud` Edge function with the new tokenization modules. Preserve
its existing custom-auth/`verify_jwt=false` configuration. Privately provision row
`id=1` in `hashcod_shared.tokenization_config` with a SHA-256 administrator-key
verifier. Never commit or log the key or its verifier. Rotate through an operator
secret workflow and update `revision` with `gen_random_uuid()`; no browser config
or hosting dashboard is required.

The hosted image installs `tools/tokenization/requirements.txt` into `/opt/l8-py`.
Windows packages the same worker as `tools/tokenization/hashcod-tokenization.exe`
using pinned PyInstaller, including Requests, its CA bundle and dependency
license/NOTICE metadata. The desktop
workflow tests the packaged executable, PHP facade, cookie security and React
UI before refreshing `desktop-latest` from main. An explicitly configured
`HASHCOD_TOKENIZATION_PYTHON` path can select another server Python interpreter;
this configuration is never accepted from browser input.

`HASHCOD_SHARED_CLOUD_URL` must be an HTTPS Supabase Edge endpoint. Loopback HTTP
is permitted only for isolated tests with both `APP_ENV=test` and
`HASHCOD_TOKENIZATION_ALLOW_TEST_HTTP=1`.

## Verification

- `python tests/security/test_tokenization_worker.py`
- `php tests/security/test-tokenization.php`
- `node tests/e2e/test_tokenization_proxy.js`
- `node tests/e2e/test_tokenization_edge.js`
- `node tests/e2e/test_tokenization_ui.js`
- `node tests/e2e/test_tokenization_browser.js`

UI tests need the built center bundle and jsdom; browser tests need Playwright
Chromium. The facade tests use an isolated loopback upstream and never touch
production contacts or files. Existing platform-period regressions also run.

## Data processing policy

`/privacy#data-processing-license` renders the template-adapted DPA from
`data-processing-addendum.php`, including the shared Files metadata boundary,
private request contacts, manual privacy requests and retention after access
expiry or source-file deletion. The document has its own version and SHA-256;
publishing it does not rewrite the registration contract or establish that a
customer accepted it. A contractual engagement must explicitly incorporate the
relevant DPA version. Keep provider locations and stated safeguards consistent
with the active infrastructure when updating it. The common PHP source is
packaged for desktop, and policy-route checks run against both web routers and
the Windows PHP runtime.

## Procedencia de IA en la solicitud (2026-11-05)

Al enviar la solicitud desde Files, la persona puede abrir **«¿Se creó con IA?»** (opcional) y declarar el uso
(asistido/generado), el modelo o herramienta, su aporte y el prompt. **El prompt no sale del navegador**: solo viaja su
SHA-512. PHP reenvía únicamente las claves conocidas (`aiUse`, `generator`, `humanContribution`, `promptSha512`, ≤ 2 KB)
y la función Edge las valida otra vez (`aiProvenance()` en `tokenization-validation.ts`) antes de guardarlas en
`tokenization_requests.ai_provenance` (jsonb, ≤ 2048 bytes, RLS sin cambios). El panel del admin las muestra bajo el
archivo («IA: Generado con IA · modelo · prompt …»), listas para emitir la constancia con procedencia; la vista
`mine` de la cuenta no cambia.

**Despliegue (orden libre):** aplicar `supabase/migrations/20261105120000_tokenization_ai_provenance.sql` y
redesplegar la función (`npx supabase functions deploy hashcod-shared-cloud --project-ref azzzmfwoqcbvsfjvmqyz --no-verify-jwt`).
Si la función llega antes que la migración, la solicitud se guarda igual, sin la procedencia (savepoint + reintento
ante `42703`); la lista lee la columna con `to_jsonb(r)->'ai_provenance'`, que da `null` si aún no existe.
Pruebas: `test_tokenization_edge.js`, `test_tokenization_proxy.js`, `test_tokenization_ui.js`, `test_tokenization_browser.js`.

**De la solicitud a la constancia (2026-11-05):** cada solicitud del panel tiene **«Emitir constancia»**. Abre
Negocio › Constancias (PSOT) con el nombre del archivo, el correo de contacto como cuenta destinataria, el uso de IA, el
modelo, el aporte y la **huella del prompt** ya cargados (el texto del prompt nunca existió en el servidor: se firma la
huella tal cual, o el admin la quita). El administrador elige el archivo para el hash, revisa el titular y emite. El
traspaso vive solo en memoria y se usa una vez (`center-empty-state-build/seal-prefill.js`).

**Constancia vinculada (2026-11-05):** al emitir desde una solicitud, el panel llama `action: link`
(`/api/hashcod-tokenization`, solo administrador). PHP comprueba en el registro del emisor que la constancia existe
y está **vigente** antes de reenviarla; la Edge guarda el número en `tokenization_requests.constancia_number`
(migración `20261105130000_tokenization_constancia.sql`; sin ella responde 503 «falta aplicar la migración» y la
constancia sigue emitida). El admin ve «Constancia HC-… · Verificar» en la fila y la cuenta, en «Proceso de tus
solicitudes» (`/api/platform-requests` → `constanciaNumber`). Desplegar: aplicar la migración en el SQL Editor y
redesplegar `hashcod-shared-cloud`.
