# Enviar archivos (Hashcod Send) — Toolbook circle 18

Circle 18 is slot `5-2`. It moves files from one device to another through the platform with a short
code. Same Toolbook access rules as every other tool (Pro, free month or invited guest).

## How it works

1. **Enviar**: drop/pick/paste files **or whole folders** of any type — up to 200 files, 2 GB each, 5 GB
   per package — and an optional message. Files travel as resumable chunks (below) with real progress,
   speed and time left; a dropped connection resumes from the last confirmed byte. The sender gets a
   code like `K7Q-4MP`, a link `https://<host>/#hashcod-send=K7Q4MP` and a QR of that link.
2. **Recibir**: on any other device inside the platform, open circle 18 → Recibir and type the code
   (case and dash optional), or open the link/QR, which opens straight into Recibir with the code filled.
   Images show as tiles; everything else as rows with its folder path. **Source/data files** (JSON, JS/TS,
   Python, YAML, SQL, Markdown, shell, … up to 5 MB) get the *Ver código* button (owner-supplied
   `escaneo-qr` icon) that opens the **code viewer**: Prism highlighting (the platform's Control UI
   setup), line numbers, search with match count, wrap toggle, JSON validation + *Formatear*, copy and
   download. **PDFs** get the *Ver PDF* button (owner-supplied `archivo-pdf` icon) that opens the **PDF
   viewer** on the platform's PDF.js engine: page navigation/jump, zoom, ←/→ keys. Video/audio play
   inline with HTTP Range seeking. Everything downloads with its original name and exact bytes.
3. **Package note** (owner-supplied `editar` icon): after (or during) the upload the sender taps
   *Agregar nota* / *Editar nota* and writes a Markdown note (up to 4 000 characters) in an animated note
   card: *Escribir* / *Vista previa* tabs (Animate UI Highlight pill), a formatting toolbar (bold, italic,
   heading, list, task, link, code; Ctrl+B / Ctrl+I, Ctrl+Enter saves), a character counter that turns
   into a ring near the limit, a saving → saved morph and an unsaved-changes guard. The receiver sees a
   preview card and *Ver nota* with a green dot while there is a revision they have not read; the package
   view refreshes every 12 s, so edits arrive live. Notes render through the platform's Control UI
   Markdown (Streamdown: raw HTML dropped, only http/https/mailto links, external images blocked).
   Saves are revision-checked: a stale tab gets 409 plus the current note instead of overwriting it.
4. The sender sees the download count, can delete the package early, and keeps a "last 24 hours" list
   (codes + owner tokens in that browser's `localStorage` only). Packages expire after 24 hours.

## Backend

`/api/hashcod-send` → `hashcod-send-api.php` + `hashcod-send-lib.php`.

| Action | Who | What |
| --- | --- | --- |
| `create` (POST JSON) | sender | declares files; returns `code`, `ownerToken` (only its SHA-256 is stored) |
| `chunk` (POST multipart) | sender | one chunk: `index`, byte `offset`, bytes; answers `received` (409 + resume point if ahead) |
| `finish` / `delete` (POST JSON) | sender | close the package / remove it and its blobs |
| `note` (POST JSON) | sender | `note`, `baseRevision` → new `noteRevision`/`noteUpdatedAt`; 409 `stale_note` with the current note |
| `status` (GET) | sender | package + download count |
| `open` (GET) | receiver | public view of the package (never the owner hash) |
| `file` (GET) | receiver | streamed bytes; `inline` only for safe preview types (with `Range`), `text` for the code viewer (text/plain), else attachment |

- **Codes**: 6 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (~10⁹ values). Lookups are limited per
  client (60 / 10 min) and wrong codes harder (15 / 10 min).
- **Chunks** (tus-style, https://tus.io/protocols/resumable-upload): 8 MiB, lowered automatically to fit
  `upload_max_filesize`/`post_max_size` (a default php.ini gets 2 MiB); the size is stored per package.
  The server accepts only the next expected offset or a re-send of one it has; the client retries
  transient failures with backoff (1–30 s) and waits for `online`. Each chunk is its own stored object,
  so no object exceeds Supabase's per-object limit, and downloads stream part by part.
- **Storage**: package metadata in shared state (Redis) with its own TTL, else a local file whose expiry
  is enforced on read. Blobs in the private Supabase Storage bucket when `SUPABASE_URL` + secret key are
  set (object paths are hashes, never the code), else `data_storage/hashcod-send/`. With several
  instances and no Supabase, local blobs are only on the instance that received them.
- **Safety**: the type served inline is the sniffed type (finfo), not the sender's claim; SVG/HTML/JS
  are never inline; responses carry `nosniff`, a sandbox CSP (except PDF, which Chrome's viewer refuses
  to render sandboxed) and `Cross-Origin-Resource-Policy: same-origin`. POSTs require same origin.

## Tests

- `node tests/e2e/test_hashcod_send_browser.cjs` — real PHP router (production upload limits) +
  Chromium: desktop sends 7 files incl. a folder and a 20 MB file in 3 chunks while one chunk is
  dropped (resumes, no restart); a separate phone-sized browser opens the link, opens JSON and Python in
  the code viewer (highlighting, format, search, Escape), the PDF in the PDF viewer (text drawn, page 2),
  checks a Range request across parts, previews the image and downloads exact bytes; wrong code; delete.
  Needs the PDF.js assets built (`npm run build` in center-empty-state-build, or its pdf steps).
- `php tests/test_hashcod_send.php` — codes, limits, folder paths, chunk rules (alignment, ahead-of-offset
  refusal with resume point, idempotent re-send, exact remainder), multi-part reads and ranges, viewers,
  expiry and delete. Passes with any php.ini upload limit.

## Markdown Container (editor)

El icono suministrado por el propietario, situado inmediatamente después del cohete en la barra Markdown, abre el mismo `HashcodSendTool` en modo Markdown. Precarga una instantánea UTF-8 del documento activo (incluye Trace y cambios no guardados); no se sube hasta pulsar «Enviar y obtener código». Los selectores, arrastre y pegado aceptan solo extensiones `.md` y `.markdown`. Recibir valida que todos los archivos del paquete tengan una de esas extensiones; los paquetes mixtos siguen disponibles en Enviar archivos del Toolbook. La restricción de extensión es de interfaz, no una nueva política de seguridad del servidor. El backend, límites, códigos, enlaces, QR, notas, caducidad, acceso Toolbook y registro RaaS `5-2` son los existentes. Los documentos `.md` y `.markdown` se abren en el visor Markdown renderizado, utilizando el mismo motor que la vista previa del editor (también al recibirlos mediante el Toolbook general). En Markdown Container, el remitente puede visualizar cada archivo antes de enviarlo; al abrir un paquete con un único documento ya subido, se abre directamente su visualización. Trace conserva iconos, colores, diferencias y plegado interactivo sin alterar el documento; las casillas son de solo lectura. Los archivos originales se conservan y pueden descargarse. El visor respeta el límite existente de 5 MiB por documento; las imágenes enlazadas requieren que sus recursos estén disponibles. No se transmite HTML ejecutable ni se cambia el formato de almacenamiento del paquete. Prueba de integración del modelo: `node tests/e2e/test_editor_markdown_send.cjs`.
