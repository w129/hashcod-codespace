# Hashcod Codespace — Virtual / Desktop Parity Policy

## Product invariant

The hosted Hashcod Codespace platform and the downloadable Windows desktop application are two distributions of the same product.

**Default rule:** when a feature, bug fix, UI improvement, route, API, translation, asset, security correction, storage change, or workflow improvement is added to the virtual platform, the downloadable local desktop build must ship the same behavior unless there is a documented technical reason that makes the feature intentionally cloud-only.

## Canonical source

The repository root is the canonical application source. The desktop shell under `local-app/desktop` packages the current application source; it is not a separate fork of the platform.

Avoid copying or reimplementing ordinary web features inside the Electron shell. Desktop-only code should be limited to responsibilities such as:

- starting and stopping the local runtime;
- desktop window behavior;
- installer/update packaging;
- local resource paths;
- desktop-specific security or OS integration;
- graceful handling of capabilities that only exist in the hosted environment.

## Automatic desktop freshness

`.github/workflows/desktop-release.yml` runs for pull requests and on every push to `main`.

On a successful push to `main`, the workflow must:

1. stage the current repository application source into the desktop payload;
2. verify that tracked application files in the payload match the source repository;
3. record the exact source commit in the packaged payload;
4. build and validate `Hashcod-Codespace-Setup.exe`;
5. publish/replace the stable `desktop-latest` installer asset.

This means a normal feature merged into `main` should not require a second manual copy operation to reach the downloadable edition.

## Required review for future changes

For every runtime/user-facing change, contributors must check:

- Does the change work in the hosted environment?
- Does the same source work through the desktop `127.0.0.1` runtime?
- Does it depend on Render, Cloudflare, a hosted-only secret, a remote filesystem, or another cloud-only capability?
- If environment variables changed, is `.env.example` and local handling updated?
- If the database/schema changed, can the desktop runtime use the required schema or fail safely?
- If browser assets changed, does cache/version handling keep both distributions current?
- If routes or APIs changed, does local routing still resolve them correctly?
- If authentication/security changed, are desktop-specific boundaries preserved?

## Cloud-only exceptions

A feature may remain cloud-only only when the exception is intentional and documented in the relevant pull request or maintenance documentation.

The exception must identify:

- why the feature cannot or should not run locally;
- what the desktop user sees instead;
- whether a later desktop implementation is planned;
- any security, privacy, storage, licensing, or provider constraint involved.

### Parity note: Icons8 library (`icons8-library/`) — repository-only

- `icons8-library/` is the full Icons8 extraction (PNG 48/96 + SVG per icon) kept only in the private repository as a design source. It is **not a runtime feature**: it is excluded from the hosted image (`.dockerignore`) and from the desktop payload and its parity check (`.github/workflows/desktop-release.yml`).
- Reason: licensing. Icons8 assets may be used inside the platform, not redistributed as a collection, so the library must not be served by either edition.
- What both editions use instead: the icons the interface actually needs, copied into `assets/icons/icons8/` (identical in both editions). Nothing changes for the desktop user.

### Parity note: full-screen welcome (platform intro)

- `components/platform-intro.js|css`, `components/platform-intro-terrain.js` (Originkit Wire Terrain, WebGL) and `assets/intro/hashcod-logo.webp` are loaded by `mldsaGateHtml()` for every edition, so the Windows desktop shows the same welcome before the platform.
- The background is the Wire Terrain flight animation (white wireframe on black); the white logo sits top-left and the enter button bottom-right. It always animates, even with `prefers-reduced-motion`; without WebGL the plain black welcome remains.
- Automated browsers (`navigator.webdriver`) skip it so end-to-end suites keep exercising the platform; `?intro=1` forces it (see `tests/e2e/test_platform_intro_browser.js`).

### Parity note: Cuaderno de IA (Toolbook 1-1)

- Same source on both editions: `notebook-ai.php` calls the chosen provider (Anthropic, OpenAI or OpenRouter) over HTTPS with the user's own API key, so the desktop edition needs internet access but no extra runtime.
- The key is never stored on disk: it lives encrypted in an HttpOnly cookie for 30 minutes. On the desktop loopback runtime the cookie is non-Secure (http) and host-bound to `127.0.0.1:<port>`.
- Files are read in the browser after the usual file-code verification; only the extracted text of the sources the user selects is sent to the provider.

### Documented exception: PDF analyzer (OpenDataLoader PDF)

- **Why:** `pdf-extract.php` runs the OpenDataLoader PDF CLI jar, which needs a Java 11+ runtime. The hosted Docker image installs both; the Windows installer does not bundle a JRE.
- **Desktop user sees:** the same button and panel (same source). Analysis answers "El extractor de PDF no está disponible en este entorno." until a JRE is on `PATH` (or `JAVA_BIN`) and `OPENDATALOADER_JAR` points to `opendataloader-pdf-cli.jar` (see `.env.example`).
- **Later plan:** bundle a JRE and the jar in the desktop payload.
- **Privacy:** the PDF is processed in a private temp directory and removed before the response; nothing leaves the machine in the desktop edition.

An undocumented missing desktop feature is considered a parity regression.

## Release acceptance

A change that affects product behavior is considered complete only when one of these is true:

- hosted and desktop behavior are both verified; or
- the desktop behavior is covered by the shared implementation and CI packaging checks, with any remaining real-device/local verification explicitly called out; or
- a documented cloud-only exception has been approved by the repository owner.

The objective is simple: **a user downloading the latest Hashcod Codespace desktop installer should receive the current product behavior from `main`, not an older local edition.**

### Parity note: PSOT forms library
- `center-empty-state-build/{FormsTool,FormsIcon}.jsx`, `forms-data.js` (catalog), `forms-tool.css`, `forms-library.php` (`GET /api/forms-library/{ID}[?download=1]`, whitelisted by code, Pro period enforced by the `/api/` guard) and the 100 PDFs in `assets/forms/` are ordinary tracked runtime files, so the desktop edition gets them from the same source; no cloud-only dependency (the PDFs are static and need no external service).
- Tests: `php tests/test_forms_library.php`, `node tests/e2e/test_forms_tool_browser.js`. Adding a form = drop `<CODE>_<Name>.pdf` in `assets/forms/`, add its row in `forms-data.js`, bump the bundle `?v=`.

### Parity note: asset constancias (see `CONSTANCIA.md`)
- Same source for both editions: `constancia-lib.php`, `constancia.php` (`/api/constancia/*`, `/verify/*`, `/.well-known/did.json` routed in `router.php`), `scripts/constancia_render.py`, `components/{sha512-stream,constancia-verify}.{js,css}`, the `SealTool` React island and `assets/constancia/`.
- **Documented desktop exception:** the Windows package has no `openssl` CLI (RFC 3161 requests/verification) and no Python with `reportlab/pypdf/Pillow` (PDF rendering). `constanciaCapabilities()` detects this and the tool shows what is missing instead of failing; sealing is effectively hosted-only until those two are packaged (e.g. a PyInstaller renderer like the tokenization worker + `openssl.exe`). The desktop workflow now also enables `pdo_sqlite`/`sqlite3` so the registry code loads. Local `127.0.0.1` run of the tool: pending.
- The public verification surfaces and `hcod verify` only need PHP (`sodium`, `zip`, `curl`) plus `openssl` for the time-stamp check.

### Parity note: Diagramas (Toolbook slot 1-2, skill `diagram-design`)
- Same source in both editions: `diagram-design.php` (`/api/diagram-design/*`), `scripts/diagram_worker.php`, the vendored skill in `assets/diagram-design/`, `DiagramTool` and `diagram-types.js|diagram-export.js` in the React island. Gallery, editor, sandboxed preview and HTML/SVG/PNG export need nothing but PHP and the browser, so they work on the Windows desktop too.
- **"Construir" needs no AI and no Python:** `center-empty-state-build/diagram-builder.js` (engine for architecture/flowchart, sequence, timeline, bar, quadrant, layers, pyramid) plus `diagram-kinds-{graphs,lanes,data,charts,analysis}.js` (the other 36 types, registered by `diagram-kinds.js`) draw **all 44 types** of the skill from elements with its exact tokens, node boxes, connectors and legend, and pour them into the skill's own templates (served by `GET /api/diagram-design/template/{light|dark|full}`). `DiagramBuilder.jsx` edits them (bespoke editors for the first 8, a declarative generic editor for the rest). Pure browser JS, so identical on the Windows desktop. Known simplifications are documented at the top of each kinds file (e.g. exploded/axonometric-plan use fixed presets). Test: `node tests/test_diagram_builder.mjs [id…]` (runs the skill's checkers over every type x variant plus seeded random graphs; needs Python, dev/CI only).
- AI generation (optional) uses the user's own key (shared with the Cuaderno) and needs outbound HTTPS to the provider. On hosted/Linux it runs in a background `php` process polled by the UI (Caddy's 120 s write timeout cannot cut it); where no background process can be started (the Windows desktop) it falls back to running inside the request.
- **Documented desktop limit:** the skill's checks (`self_check.py`, `verify-geometry.py`) and the Mermaid/draw.io/Excalidraw extractors are Python scripts; the desktop package has no general Python, so there the checks are skipped (never looped on) and imports report that Python is required. Local `127.0.0.1` run: pending.
- Static output only: scripts and event handlers are stripped (the skill's motion mode is not offered). Tests: `php tests/test_diagram_design.php`, `node tests/e2e/test_diagram_tool_browser.js`.

### Parity note: drawDB (Toolbook slot 1-4)
- Same source in both editions: `third_party/drawdb/` (vendored, AGPL-3.0; changes listed in its `HASHCOD_PATCHES.md`), `drawdb-app.php` (serves `/apps/drawdb/` under a Pro-period guard and its own strict CSP), `drawdb-share.php` (the Share / Versions backend at `/api/drawdb-share`, stored in `data_storage/drawdb-share/`), `DrawdbTool.jsx`. The hosted image builds the app in the `Dockerfile`; the desktop workflow builds it with the same `scripts/build.sh` (step "Build drawDB" in `desktop-release.yml`) so the installer ships `apps/drawdb/`.
- Diagrams live in the user's IndexedDB, per origin, so the hosted and the desktop edition do not share them. The tool's **Copia en Files** / **Restaurar copia** buttons move them through Files (which follow the account); a diagram *shared* with a link lives on the server of the edition that created it.
- `/apps/drawdb/source.tar.gz` (AGPL-3.0 §13) uses `tar` when present and PHP's `PharData` otherwise (Windows without tar). drawDB is **not a Pro benefit** (it is AGPL-3.0 software): the app and its share API need only an active platform period, free or Pro, and the Toolbook circle opens it without Pro (a free session gets «Descargar copia» instead of «Copia en Files»). Every other Toolbook tool keeps its Pro guard.
- Tests: `node tests/e2e/test_drawdb_tool_browser.js` (hosted path on `127.0.0.1`: app, share API, backup/restore, locale). Windows/Electron run of the installer: pending.

### Parity note: Empaquetador (Toolbook circle 5, slot 2-1)
- Pure browser feature: `pack-engine.js` (pure functions), `PackTool.jsx`, `PackIcon.jsx`; no server route, so the same source runs unchanged in the hosted and the desktop edition. It reads the user's own Files through the vault's code prompt (`window.HashcodFileVaultTotp.preview`: one code per file, never bypassed), packs them in the browser (XML / Markdown / plain text, summary + directory tree + contents, optional instructions, comment stripping, structure-only compression, secret redaction) and offers copy, download and «Guardar en Files». Pro-only like Files. Tests: `node tests/test_pack_engine.mjs`, `node tests/e2e/test_pack_tool_browser.js`. Windows/Electron run: pending.

### Parity note: Espacio de agentes (Toolbook circle 6, slot 2-2)
- **Scope (decided with the owner):** the Espacio de agentes reproduces the PI-Desktop renderer's design exactly (LGPL-3.0: its CSS, i18n catalogs, icons, UI kit and brand assets are vendored unmodified in `pi-workspace-build/vendor/pi-desktop/`, with its `LICENSE`; components are ports whose data layer is this platform's store instead of Electron IPC). The Electron + Rust host and the shell/terminal tools are NOT included: they cannot run inside the platform and must never run on its server, and features without a web equivalent (plugins, MCP, voice, remote hosts) are omitted rather than imitated. Same source in both editions: `pi-workspace-build/` (built to `/apps/pi/`, served by `pi-app.php` in its own strict CSP and frame), `pi-engine.js` (virtual project, tools, plan, sub-agents, agent loop), `pi-store.js` (projects and sessions in the user's IndexedDB), `PiTool.jsx` (full-screen frame) and the relay `pi-agent.php` (`/api/pi-agent/status|key|chat`: one model turn per request with the user's own key). The hosted image builds it in the `Dockerfile`; the desktop workflow builds it with the same `build.mjs` (step «Build Espacio de agentes»). Source offer: `/apps/pi/source.tar.gz`.
- **Open to free and Pro periods** (the user pays their own provider): `router.php` exempts `/api/pi-agent/` and `/apps/pi/` from the Pro requirement (an active period is still required). Files are imported from and exported to the device inside the app (no Files/Pro coupling).
- Providers: Anthropic, OpenAI and OpenRouter (hundreds of models). The key is the same sealed 30-minute cookie as the Cuaderno / Diagramas (never returned to JavaScript). Tests: `php tests/test_pi_agent.php`, `node tests/test_pi_engine.mjs`, `node tests/e2e/test_pi_tool_browser.js`. Windows/Electron run: pending.

### Parity note: Hashcod Bash (Toolbook circle 7, slot 2-3)
- **What it is:** a real Bash 5 with bash-it (and composure: `draft`, `revise`, `reference`, `glossary`) running in a Linux VM **inside the user's browser** (v86, an x86 emulator in WebAssembly; Alpine userland; a kernel built by the v86 project). The platform only serves static files from `/apps/bash/` (`bash-app.php`, own strict CSP, `'wasm-unsafe-eval'` only). **Nothing typed in the terminal, no file and no output reaches the server**: there is no `/api/bash/*` involvement (the older `bash-engine.php` / `execution-security.php` read-only command runner is unchanged and unrelated), no network inside the VM and no access to Files, accounts, keys or certificates. A command can only affect the VM and what the user imports into `/workspace`.
- **Same source in both editions:** `bash-vm-build/` (`build-image.sh` builds the image: pinned bash-it commit in `BASH_IT_COMMIT`, kernel checksum in `KERNEL_SHA256`; `guest/` has the init, `.bashrc` and OSC 133 hooks; `src/` is the UI; `vendor/bios/` the SeaBIOS files) → `/apps/bash/`. The hosted image builds it in the `Dockerfile`; the desktop workflow builds the Linux image in the `build-bash-image` job (apk/cpio need Linux) and bundles it in the Windows job («Build Hashcod Bash»), so the installer ships `apps/bash/`.
- **Open to free and Pro periods** (it uses no server resources): `router.php` serves `/apps/bash/` behind any active platform period. Toolbook slot `2-3`, `BashTool.jsx` (full-screen frame, same pattern as the Espacio de agentes), icon `BashIcon.jsx` (the supplied hexagon mark).
- **State** lives in the browser's IndexedDB (`hashcod-bash`): `/workspace`, `~/.bash_history`, the enabled bash-it components and the user's commands (composure's git-versioned folder). The guest refreshes a `state.tgz` on a 9p share after commands that changed files; the page stores it. «Borrar lo guardado» wipes it. Export: `/workspace` as `.tgz`, commands as `.bash`, a starter `.bashrc`.
- **Limits and how each one is handled:**
  - *Slower than native bash* (it is an emulator): inherent. Mitigated with a **quick start**: after the first boot the page keeps a compressed snapshot of the booted machine in IndexedDB (key `snap:<image>:<memory>:<pack>`, ≈ 40 MB, one at a time) and restores it (≈ 2 s) instead of booting Linux again (≈ 15 s → ≈ 5 s measured in headless Chromium). Memory is selectable (256 / 512 / 1024 MB) in the tool's Ajustes.
  - *No network*: kept **off on purpose**. v86's `fetch` backend only reaches CORS-enabled HTTP(S) endpoints (no `git clone`, no package mirrors), would let anything run in the VM call any origin (including this platform with the user's cookies, unless filtered), and a relay server would put a public proxy on the platform. Not shipped; files come in through import. If it is ever added it must be opt-in, block same-origin and private ranges, and be tested against a local server.
  - *No access to the user's files*: the user can **import a folder** of their computer (File System Access API in Chrome/Edge, a folder picker elsewhere; `node_modules`/`.git` skipped; ≤ 3000 files / 80 MB) into `/workspace` and **copy `/workspace` back** into a folder they pick (Chrome/Edge; `.tgz` download elsewhere). The browser asks for permission each time; nothing is mounted persistently.
  - *First load ≈ 25 MB*: content-hashed, immutable names (cached after the first visit); wasm/js are compressed by Caddy; the Toolbook **warms the cache when the user points at the circle** (`manifest.json`, skipped on Save-Data/2G/3G, aborted when the tool opens). The kernel and initramfs are already compressed, so ≈ 25 MB is the floor of this design.
  - *Not for big projects*: an optional **development pack** (Python 3, make, tcc + musl-dev; ≈ 13 MB, built as a second initramfs that the page appends, needs ≥ 512 MB) enables scripts and small C/Python programs. No gcc/node (hundreds of MB in RAM). Settings are applied on restart and kept in IndexedDB (`settings`).
  - Other: imports ≤ 20 MB per file, one tab, no per-command block UI yet (the status bar shows the last exit code and duration), no use of the desktop's native Bash.
- **Corrects an earlier note:** composure's `write` only prints a function as a script; persistence of user commands comes from `draft`/`revise` (git-versioned folder, which the image initialises) and from the page editor.
- Tests: `node tests/e2e/test_bash_vm_browser.js` (hosted path on `127.0.0.1`: slot, free period, Bash/bash-it/composure, editor, catalog, folder import/export, quick start snapshot, development pack + memory, persistence across reload, same-origin only, CSP, source offer, no period → not served). Needs `apps/bash/` built and the Toolbook bundle. Windows/Electron run of the installer: pending.

### Parity note: cloud storage quota and Biscuit unlock
- Same source in both editions: the quota is enforced by the shared Supabase Edge Function (`supabase/functions/hashcod-shared-cloud/storage-quota.ts`, `biscuit.ts`, migration `20261012120000_storage_quota_unlock.sql`); PHP (`hashcod-shared-cloud.php` route `/api/hashcod-shared-storage`, `platform-subscription-api.php`) and the UI (`StorageQuota.jsx`, `StorageUnlockAdmin.jsx`, the `hashcod:storage-locked` event from `file-vault-fast-upload-v5.js`, cache version `20261012-storage1`) are root runtime files that the installer packages, so the desktop edition behaves the same whenever it uses the shared cloud. No separate local implementation exists or is needed: cloud Files are a hosted service.
- Deployment order: migration → Edge Function with `HASHCOD_BISCUIT_PRIVATE_KEY` (and optionally `HASHCOD_STORAGE_INCLUDED_BYTES`) → PHP/frontend. See `SHARED_CLOUD_STORAGE.md`.
- Not metered by design: anything stored only in the user's browser (Bash terminal, drawDB, Espacio de agentes).

### Parity note: Tortoise button (Machina Speculatrix)
- **What it is:** a button to the right of the constancias tool (`#d5TortoiseTrigger`, supplied ghost-head icon: both shapes use currentColor so it stays readable while the face goes black → white) whose face is the battery of a Grey Walter «tortoise» (`center-empty-state-build/tortoise-machine.js`, `TortoiseButton.jsx`, `TortoiseIcon.jsx`, `tortoise.css`). New it is almost black with a light icon; the more the platform is used, the lighter it gets, until it matches the neighbouring white buttons (icon turns dark past 52 % lightness). A click opens a small panel with the tortoise's current behaviour, charge and counters.
- **Control law (Walter, 1948–49):** every interaction is «light» that fades with a 6 s half-life. *Seek* (no light: the scanning eye sweeps, nothing charges), *approach* (moderate light: positive phototaxis, charges the battery by `0.012·(1 − charge)`: diminishing returns, ceiling 1), *retreat* (too much light at once: negative phototaxis, no charge, so clicking in bursts cannot inflate it; the «too bright» threshold is lower when the battery is full than when it is hungry) and *obstacle* (touch reflex on `hashcod:storage-locked` / `hashcod:pro-required`: it flinches for 4 s, charge untouched). Stimuli: trusted clicks on controls and the tool/entry events (`hashcod:*-open`, `platform-entered`, `storage-unlocked`).
- **State** is per browser (`localStorage` key `hashcod-tortoise-v1`; nothing is sent to a server, so web and desktop each keep their own). It is cosmetic: it grants nothing and is not a usage meter for billing (that is the device-usage / storage quota).
- Layout: the first-screen tools row is a 2-column grid; `tortoise.css` makes it 3 columns so the new button sits on the right of the constancias button. Bundle cache version `20261012-nb24`; a small English caption under it reads «The more I degrade, the worse I get.».
- Tests: `node tests/test_tortoise_machine.mjs` (the control law), `node tests/e2e/test_tortoise_button_ui.js` (JSDOM: placement, lighter with use, burst retreat, obstacle flinch, popover, persistence). Windows/Electron run: pending.


### Parity note: Constructor visual (Toolbook circle 8, slot 2-4)
- **What it is:** an original drag-and-drop page builder (React, `builder-build/`, built to `apps/builder/`, served by `builder-app.php` at `/apps/builder/` behind any active period). Palette of elements and ready-made sections, layers, pages, design tokens, per-breakpoint (desktop / tablet / mobile) and hover styles, undo/redo, autosave, publish with 3 earlier versions, export to HTML / ZIP / editable JSON. Its layout follows the editor shown in Kaleta's own README screenshot (top bar with pages / device switch / zoom / undo-redo / versions / share / preview / publish; Add + Structure panel with icon tiles and search; the page as a card on a warm canvas with a red selection marker and a size badge; Content / Style / Advanced panel on the right), redrawn with its own CSS and icons. It is *inspired by* the Kaleta CMS page builder (GPL-2.0, https://github.com/phprs-cms/kaletacms) but contains none of its code (it is a PHP/MySQL CMS; this one runs on the platform's own PHP + Supabase). See `builder-build/NOTICES.txt`.
- **Data:** sites live in the platform database (`/api/hashcod-builder` → Edge Function `builder.ts`) and count against the shared storage quota (`SHARED_CLOUD_STORAGE.md`). The desktop edition uses the same cloud endpoints as the hosted one (same origin proxy through the loopback PHP runtime); offline it shows the editor's connection error and keeps a browser backup. No separate local schema is needed.
- **Security:** the document is a whitelisted JSON tree (tags, attributes, CSS properties and URL schemes), re-sanitised on the server on every write and rendered with escaping; exports contain no scripts; the app has its own strict CSP (`img-src` additionally allows `https:`).
- Desktop packaging: `.github/workflows/desktop-release.yml` builds `builder-build` to `apps/builder`; Dockerfile does the same for Railway. Bundle cache version `20261012-nb25`. Tests: `node tests/e2e/test_builder_ui.cjs` (Chromium, real PHP). Windows/Electron run: pending.
- **Palette (≥ 50 elements and sections):** layout (section, container, 2/3/4 columns, carousel with buttons), content (headings, text, image, buttons, lists, quote, divider, spacer, icon, badge, alert, card, tabs, accordion, gallery, timeline, breadcrumbs, animated counter, progress bars, hotspots with pop-overs, before/after slider, logos), **video**, **map**, **embed (any https page or `<iframe>` snippet)** and ready-made sections.
- **No user scripts, one fixed runtime:** a site never contains code written by a user. Interactive elements (tabs, counter, slider, hotspots, carousel buttons) carry whitelisted `data-b` attributes and the exported page includes ONE constant script, `RUNTIME_JS` in `builder-model.ts` (no network, storage, cookies, `eval` or HTML strings; a test enforces it), only when the page uses those elements. The builder app's CSP allows that exact script by hash (`apps/builder/runtime.sha256`, written by `build.mjs`). Pages without interactive elements have no script at all.
- **«Probar» (test mode) and «Vista previa»:** render the page as exported, in a sandboxed frame (`allow-scripts`, no `allow-same-origin`: its origin is opaque), with real embeds (`frame-src https:` in the builder's CSP) and the runtime. The editing canvas stays a script-less frame and shows a box for embeds; the user's own embeds are the only third-party content ever loaded, and only in test mode, preview or the exported page.
- **Embeds:** `https://` URLs with a plain host name (no credentials, IPs or `localhost`, no quotes/spaces); YouTube links become `youtube-nocookie.com/embed/…`, Vimeo `player.vimeo.com`, OpenStreetMap links a map frame. Exported iframes are sandboxed (`allow-scripts allow-same-origin allow-popups allow-forms allow-presentation`: relative to the embedded site's own origin) with `referrerpolicy=strict-origin-when-cross-origin`. The platform never hosts or proxies them.
- **Comments and review links:** threaded comments on elements (owner and reviewers, `@mentions` highlighted, resolve/reopen, delete) stored in `hashcod_shared.builder_comments`; review links (`/builder-review/#<token>`) let people **without an account** read the **draft** and comment, read-only otherwise. The token is 32 random bytes shown once; only its keyed hash is stored; links expire (1–60 days), can be revoked and are capped (10 active per site; 400 comments per site; 100 per link; 500 characters each; rate limited). The public page is static, noindex, has its own CSP without frames or runtime, and the only public API is `/api/hashcod-builder-review` (`view`, `comment`). Comments never appear in exports. Migration `20261013120000_builder_review.sql` and `builder-review.ts` must be deployed with the new `index.ts`/`builder.ts`/`builder-model.ts`.
- **Desktop edition:** a review link created on the desktop app points to `127.0.0.1`, which nobody else can open (the dialog warns about it); collaborative review needs the hosted platform. Everything else (editing, test mode, export) works offline except saving to the cloud. Windows/Electron run: pending.

### Parity note: Mouse de teclado (`components/keyboard-mouse.{js,css}`)
- **What it is:** a virtual pointer moved with the arrow keys, block by block (the page is a grid of 40 px blocks; at the edge of the screen the page scrolls one block north/south). A hand-drawn, black-ink keyboard sits in the white space on the right, **below the mascot** (same width and right offset, so it is centred with it, 28 px gap): five squares on top and a cross `^ / < O > / v` below, following the owner's notebook sketch. Style inspired by drawably.dev's hand-drawn controls (pen strokes, pencil hatching); the strokes are generated by this component's own code, nothing is copied.
- **Behaviour:** `F2` (or touching a drawn key) turns it on/off; while on, arrows move the pointer (and no longer scroll or type), `Enter`/`Space`/the O click what is under the pointer, **double tap** on an arrow makes the pointer keep going by itself (its square 1–4 — ↑ ↓ ← → — stays shaded), any arrow, square 5 or `X` stops it; it also stops at the edge. Every touched key is shaded on the drawn keyboard. It never acts inside text fields (`Esc` leaves the field), never with Ctrl/Alt/Meta, and it only dispatches ordinary mouse events in the user's own browser.
- **Parity:** it is part of the shared runtime (`l8-html.php` and the entry in `mldsa-access.php`), so the hosted platform and the desktop edition get it from the same files; nothing is sent to a server. Cache version `20261013-kbmouse1`. Tests: `node tests/e2e/test_keyboard_mouse_browser.js` (Chromium + real PHP router). Windows/Electron run: pending.

### Parity note: Escáner OCR (Toolbook circle 9, slot 3-1)
- **What it is:** photos, scans, **existing PDFs** and **live camera captures** → a **searchable PDF** (the picture of each page with an invisible, selectable text layer) plus the plain text. Engine: **Tesseract** (https://github.com/tesseract-ocr/tesseract, Apache-2.0) compiled to WebAssembly by `tesseract.js-core` and driven by `tesseract.js` 7.0.0 in a Web Worker **inside the user's browser** (the C++ engine cannot run in a browser as is; this is the standard WebAssembly build of that same repository). `ocr-build/` (React app, built to `apps/ocr/`, served by `ocr-app.php` at `/apps/ocr/` behind any active period, free or Pro).
- **Inputs:** image files (JPG, PNG, WebP…, 25 MB), **PDFs** (60 MB; each page is drawn with pdf.js in the browser and recognised like a photo; password-protected files are refused with a clear message), drag and drop, paste, the phone's camera app («Foto con el móvil») and the **live camera** («Cámara en vivo»: preview, capture as many pages as needed, camera choice). Up to 40 pages.
- **Languages (14):** Español, Inglés, Francés, Alemán, Portugués, Italiano, Griego, Ruso, Ucraniano, Chino simplificado y tradicional, Japonés, Coreano, Árabe (tessdata_best, ~50 MB bundled, fetched only when chosen). Choose one script per run for best accuracy (mixing Greek, Cyrillic and CJK models confuses look-alike letters).
- **PDF text layer is Unicode:** like Tesseract's own PDF writer, a glyph-less font with identity `ToUnicode`, so Latin, Greek, Cyrillic, Chinese, Japanese, Korean and Arabic text can be searched, copied and extracted exactly (`tests/test_ocr_pdf_unicode.mjs`). Right-to-left words are stored in visual order, as PDF extractors expect. Characters outside the Basic Multilingual Plane are carried as UTF-16 pairs.
- **Privacy / security:** images, text and PDFs never reach the server; the worker, cores, language models and pdf.js (worker, fonts, character maps, wasm) are static, versioned, immutable assets copied from npm by `build.mjs`: no CDN, no third-party host (a test asserts it). CSP: workers from `'self'`/`blob:`, WebAssembly allowed, `connect-src 'self'`.
- **Camera policy:** hosted pages now answer `Permissions-Policy: camera=(self)` (was `camera=()`): only this origin may ask for the camera, the browser still asks the user, the OCR frame carries `allow="camera"`, and the microphone, geolocation, payment and USB stay blocked. The desktop shell already allowed `camera=(self)` and grants `media` to the loopback origin only.
- **Design:** hand-drawn controls (buttons, cards, badges, steps, checkboxes, selects, dividers, underline, arrows, kbd; pen/pencil/marker strokes redrawn on hover) in the style of drawably.dev (own SVG stroke code, nothing copied), on grid notebook paper, plus **Animate UI** components already vendored in the platform (Accordion, Checkbox, Progress; MIT + Commons Clause licence kept in `ocr-build/src/animate-ui/LICENSE.md`, used inside the application) and `motion` (page transitions, reorder).
- **Desktop edition:** same files and the same local runtime, offline once installed (all models are bundled). **Verified in the real desktop shell** (`local-app/desktop/main.js` in Electron 37 on Linux under Xvfb, loopback PHP, desktop permission policy and download handling): `node tests/e2e/test_ocr_electron.js`. That test found and fixed a desktop-only bug: pdf.js 6 calls `Uint8Array.prototype.toHex` and `Math.sumPrecise`, which Electron 37 lacks; both the OCR app and the File Vault PDF engine now load `pdf-polyfill.js` into the page and into the pdf.js worker. **Not run on Windows**: the Windows installer job builds the app (`ocr-build`) but has no Windows-side OCR test, so Windows-specific behaviour (file dialogs, the installed Windows runtime) is still unverified.
- Bundle cache version `20261013-nb26`. Tests: `node tests/e2e/test_ocr_browser.js` (Chromium + real PHP router; fake camera; needs `pdftotext` or pypdf), `node tests/test_ocr_pdf_unicode.mjs`, `node tests/e2e/test_ocr_electron.js` (needs electron, playwright and xvfb).

### Parity note: Agente local de terminal (opt-in, `local-agent/`)
- **Cloud-only by design, documented exception (AGENTS.md §11.3):** the hosted platform cannot run a shell on the visitor's machine, so the real local terminal exists only when the user runs `local-agent/`. Hosted and desktop editions keep working without it and fall back to the in-browser Bash (`/apps/bash/`). The agent is a standalone Node program (not part of the Electron package yet), so it does not change what the desktop installer ships.
- Security model, protocol and limits: `local-agent/README.md`. The Bash page has the switch «Terminal: navegador / este equipo» (opt-in; its CSP may reach only `127.0.0.1:47615-47624`). Sessions persist across disconnects while the user's machine and the agent stay on (`local-agent/README.md`). Tests: `node tests/e2e/test_local_agent.js` (agent gates), `node tests/e2e/test_local_agent_persistence.js` (persistent sessions) and `node tests/e2e/test_local_agent_client.js` (real Chromium from the production origin). Linux/Chromium only so far; Windows, macOS and other browsers pending.

### Parity note: Espacio de trabajo alojado por usuario (opt-in, `hosted-workspace.php`)
- **Cloud-only by design, documented exception (AGENTS.md §11.3):** needs Linux namespaces (bubblewrap) on the server. The Windows desktop edition reports `unavailable` (`hwAvailable()` is false off Linux) and runs nothing; its local alternatives are the in-browser Bash and the local agent. Off by default (`L8_HOSTED_WORKSPACE=1`). Model, limits and honest gaps: `HOSTED_WORKSPACE.md`.

### Parity note: public documentation (`docs-src/`, `docs-site/`, `/docs`) — shared code

Static HTML built by `scripts/build-docs.mjs`; served by `router.php` at `/docs` in both editions (no network or platform period needed, strict CSP, no JavaScript), so the desktop app shows the same documentation offline. Details in `docs-src/README.md`.

### Parity note: mini neural net (`neural-net.php`, `hashcod-neural.php`, `components/neural-*.js`) — shared code

Same source in both editions. The desktop edition keeps the model and sessions in local files (`data_storage/neural`), `/api/neural/sesion` and `/estado` work over loopback inside a platform period, and `/api/neural/webhook` is disabled (no `HASHCOD_NEURAL_WEBHOOK_SECRET`), so N0/N5 stay 0 there. Details in `NEURAL_NET.md`.

### Parity note: entry gate (`abuse-gate.php`) — shared code, hosted-only effect

The gate ships in both editions (same source, same rules file). On the desktop edition every request comes from loopback, and loopback/private addresses are never judged, so the gate is a no-op there by design (no history is kept, nothing is blocked or logged). Nothing else differs; no local alternative is needed. Details in `ABUSE_GATE.md`.

### Parity note: WordCraft (Toolbook circle 10, slot 3-2)
- **What it is:** the Word-style word processor **WordCraft** (https://github.com/storytold/wordcraft, v0.7.0, MIT OR Apache-2.0), written in Rust and compiled to WebAssembly, opened full-screen from the Toolbook under a slim platform bar. Ribbon, styles gallery, Navigation pane, rulers, tables, track changes, `.docx`. Documents stay in the browser; nothing typed there reaches the server.
- **Same files on web and desktop:** the prebuilt engine is **committed** in `wordcraft-build/dist/` (the 53 MB `.wasm` is stored gzipped, ~15 MB, and sent with `Content-Encoding: gzip` by `wordcraft-app.php`), so the hosted platform, the Docker image and the Windows desktop package serve identical files with no Rust toolchain in any build. Rebuild from upstream plus one patch (`wordcraft-build/patches/hashcod-ui.patch`, the Hashcod Craft lockup inside the editor's own title bar, drawn from `hashcod-lockup.a8`; the platform adds no bar outside the editor, only a small close button over the title bar's reserved right end) with `sh wordcraft-build/build.sh`.
- **Route and security:** `/apps/wordcraft/` (router.php, before OCR), behind any active platform period (free or Pro) and policy consent; own strict CSP from `drawdbHeaders()` (self only, `wasm-unsafe-eval`, no network beyond the origin). The iframe is sandboxed (`allow-scripts allow-same-origin allow-downloads allow-modals allow-popups`).
- **Branding:** the ArtCraft name/logos are trademarks outside the MIT/Apache grant; the served build ships none (no favicon from upstream). The upstream sample document's «Discord» button is part of the upstream UI and opens an external link only on click.
- **Requirement:** a browser with WebGPU or WebGL2 (software WebGL works, slower); otherwise the page shows a clear message.
- **Verified:** `node tests/e2e/test_wordcraft_browser.js` (Chromium + software WebGL against the real PHP router): opens from slot 3-2 in a free period, 403 without a period cookie, renders the UI, reacts to typing, only same-origin requests. **Pending:** run in the Electron desktop shell and open/save a real `.docx` round trip.
- **300 extra typefaces:** `wordcraft-build/dist/fonts/` holds 300 distinct Latin-subset WOFF2 families (≈165 sans, 100 serif, 35 mono; OFL-1.1 / Apache-2.0 from Fontsource, notices in `FONTS-NOTICES.txt`, list in `manifest.json`). On the first visit `assets/loader-rel0705.js` copies them into WordCraft's own IndexedDB font store (`wordcraft`/`fonts`, key `hc-<file>`, marker `__hashcod_fonts_seed_v1`) before starting; the app installs them at start-up through its existing user-font path (no engine rebuild), so they appear in the font list next to Inter, JetBrains Mono and Source. Later visits skip the copy. Same files on web and desktop. Regular weight only; fonts the user removes from the app come back only if site data is cleared.
- **Rulers (same patch):** the vertical ruler sits against the page's left edge and follows it (centred or zoomed); both rulers draw their scale and numbers over the text area only (margins stay plain), with larger numbers (11 pt) and a hairline under the horizontal one; the ruler bar is 26 px (was 22). Margin and indent handles keep working (same hit areas, moved with the bars).
- **Faster start (same files):** the engine and the first-visit font copy now download in parallel with a real percentage («Cargando Hashcod Craft… n %»); pointing at the Toolbook circle (hover / focus / touch) warms the browser cache with the engine (`warmWordcraft`, same pattern as Hashcod Bash); asset names carry a release tag and `?v=` (`wordcraft_bg-rel0705.wasm?v=0705`) so Caddy sends them `immutable` for a year; in the Docker image Caddy serves the precompressed `.wasm.gz` as is (`precompressed gzip` in `@static`) instead of compressing ~53 MB on every request. When the engine is rebuilt, change the release tag in `build.sh`, the loader, `index.html` and `WordcraftTool.jsx` together.
- **AutoSave in the cloud (same patch + `craft-api.php`):** the title-bar AutoSave switch is **off by default and only saves while it is on**. On, the editor writes the document (`.docx`) to the platform database a couple of seconds after the last change, and the view state (caret/selection and scroll) a couple of seconds after it last moved; turning it on saves at once, turning it off tells the server (the last copy stays). On the next visit the loader fetches the copy and the editor opens it where it was left (selection, scroll, AutoSave switch). Server: `GET/POST /api/hashcod-craft` (`craft-api.php`, wired in `api.php`; open to free and Pro periods like the other editor tools; same-origin POST, 120 writes/min, `.docx` ≤ 4 MB, view state ≤ 16 KB, ZIP magic checked). **One document per platform session**: the key is the hash of the signed period cookie's token, so clearing the browser's session (or a new 10-day session) starts empty. Storage: the shared PostgreSQL KV when enabled (every replica), otherwise `data_storage/craft/<key>.json` (desktop edition and local runs; `HASHCOD_CRAFT_DIR` overrides). The page bridge is `window.__hashcodCraft` in the loader; saves are coalesced and a failed save shows a toast. **Not covered:** edits made after the last save when the tab closes within ~2.5 s, and a document over 4 MB (the toast says so). **Verified:** `node tests/e2e/test_craft_cloud_browser.js` (off → nothing sent; on → saved; edits and scroll saved; close and reopen → restored; off → no more saves; clear). Pending: the PostgreSQL path (only the file store was exercised locally) and Electron.
