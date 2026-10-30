# Enviar archivos (Hashcod Send) — Toolbook circle 18

Circle 18 is slot `5-2`. It moves files from one device to another through the platform with a short
code. Same Toolbook access rules as every other tool (Pro, free month or invited guest).

## How it works

1. **Enviar**: drop/pick/paste up to 20 files (50 MB each, 200 MB per package) and an optional message.
   The browser creates a package, uploads each file with real progress, then closes it. The sender gets
   a code like `K7Q-4MP`, a link `https://<host>/#hashcod-send=K7Q4MP` and a QR of that link.
2. **Recibir**: on any other device inside the platform, open circle 18 → Recibir and type the code
   (case and dash optional), or open the link/QR, which opens straight into Recibir with the code filled.
   Images, video, audio, PDF and plain text preview inline; everything downloads with its original name
   and exact bytes (`X-Content-SHA256` header).
3. The sender sees the download count, can delete the package early, and keeps a "last 24 hours" list
   (codes + owner tokens in that browser's `localStorage` only). Packages expire after 24 hours.

## Backend

`/api/hashcod-send` → `hashcod-send-api.php` + `hashcod-send-lib.php`.

| Action | Who | What |
| --- | --- | --- |
| `create` (POST JSON) | sender | declares files; returns `code`, `ownerToken` (only its SHA-256 is stored) |
| `upload` (POST multipart) | sender | one file per call into its declared slot; size must match |
| `finish` / `delete` (POST JSON) | sender | close the package / remove it and its blobs |
| `status` (GET) | sender | package + download count |
| `open` (GET) | receiver | public view of the package (never the owner hash) |
| `file` (GET) | receiver | the bytes; `disposition=inline` only for safe preview types |

- **Codes**: 6 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (~10⁹ values). Lookups are limited per
  client (60 / 10 min) and wrong codes harder (15 / 10 min).
- **Storage**: package metadata in shared state (Redis) with its own TTL, else a local file whose expiry
  is enforced on read. Blobs in the private Supabase Storage bucket when `SUPABASE_URL` + secret key are
  set (object paths are hashes, never the code), else `data_storage/hashcod-send/`. With several
  instances and no Supabase, local blobs are only on the instance that received them.
- **Safety**: the type served inline is the sniffed type (finfo), not the sender's claim; SVG/HTML/JS
  are never inline; responses carry `nosniff`, a sandbox CSP (except PDF, which Chrome's viewer refuses
  to render sandboxed) and `Cross-Origin-Resource-Policy: same-origin`. POSTs require same origin.

## Tests

- `node tests/e2e/test_hashcod_send_browser.cjs` — real PHP router + Chromium: desktop sends 3 files,
  a separate phone-sized browser opens the link, previews image and text, downloads exact bytes, tries
  a wrong code; the sender sees the download and deletes the package.
- `php tests/test_hashcod_send.php` — code format/normalisation, limits, owner token, expiry.
