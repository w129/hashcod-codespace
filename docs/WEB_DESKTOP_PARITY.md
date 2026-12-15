# Hashcod Codespace — Virtual / Desktop Parity Policy

### Parity note: NinjaTrader 8 / Risk Control Cash

- `/ninjatrader8` serves the `Scriptscode>` page, `TraderAssistant.cs`, the 3 base RCC indicators (`RccPriorDay.cs`, `RccApertura.cs`, `RccContratos.cs`), and the 200 library indicators under `ninjatrader8/scripts/` indexed by the Serde-validated manifest `ninjatrader8/scripts-catalog.json` (204 total) from `router.php` and `ninjatrader8-page.php`. `tools/nt8-serde-catalog/` is a dev-time Rust + `serde-rs/serde` generator with zero runtime coupling. The React/Motion/Radix/Lucide interface (`center-empty-state-build/ninjatrader8/` → `ninjatrader8/panel.bundle.js`) builds in both `Dockerfile` and `.github/workflows/desktop-release.yml`; hosted and local desktop use the exact same tracked files. See `docs/NINJATRADER8.md`.

### Native Markdown editing tools

- Shared `MarkdownEditingTools` and library integration build into the same hosted/loopback bundle. `markdown-tools-api.php` and `tools/markdown-edit/` are canonical runtime sources. Docker builds Go and installs pinned original Ruby mdl, Python MarkItDown and Rust Presenterm; Windows runs `build-desktop.ps1`, packages the same engines, and checks Go and the PHP bridge before staging the installer.
- Processing copies are temporary and opt-in; document storage remains account-partitioned browser IndexedDB. No server sync or cloud AI key is introduced. Both distributions enforce the same authentication, plan, origin and input guards.
- Verified Linux/loopback Chromium workflows and actual engines, Go Windows cross-compilation and Windows Python dependency resolution. Native Windows installer execution remains pending.


### Parity note: local Markdown library

- Toolbar page 2 now opens `MarkdownLibrary` with the supplied database/cloud SVG. Shared `entry.jsx` builds the same UI for hosted and loopback distributions.
- `npm run build` also runs `build-markdown-assets.cjs`: it bundles the local PGlite worker and stages pinned WASM/data/vector assets plus licenses under `components/markdown/`. Docker and the Windows release workflow already run this canonical build before staging the site; no separate desktop implementation or cloud database is introduced.
- Documents live in account-partitioned IndexedDB in each browser/profile/origin. Hosted and loopback editions do not share browser storage automatically; `.md` import/export moves documents deliberately.
- Caddy and PHP explicitly allow the two PGlite data/vector runtime bundles; the same exact paths work on hosted and desktop loopback servers. Browser quota detection runs independently of model/database initialization and persistence permission checks.
- Verified through the compiled production bundle on Chromium at `127.0.0.1`: persistence, real worker/pgvector queries, multiple tabs, account isolation, strict CSP and responsive UI. Native Windows installer execution remains unverified in this session.


### Parity note: paged tool icon preview

- Magpie's connected header now includes Roles and Skills shortcuts to the instance's original Library. The shared PHP controller injects the same private `magpie-build/library.js` adapter in hosted and loopback builds. Original definitions and agent configuration remain on the personal instance; the desktop package does not bundle or launch Magpie. Loopback transport is covered by the real-runtime browser fixture; the rebuilt Windows installer still needs its native smoke test.

- `ToolIconPager.jsx` and `tool-icon-pager.css` in `center-empty-state-build/` extend the shared Files toolbar with three numbered SVG previews and an exit/entry transition. The current Files, PDF, HIN and Analysis actions remain available. Page 1 opens the personal Magpie connection; page 2 opens the local Markdown library and page 3 remains a preview. The existing account/plan gates are unchanged.
- The compiled entry is shared by hosted and loopback editions. Chromium checks include the production mobile stylesheet, page bounds, keyboard, rapid selection, reduced motion and the existing analysis action. The packaged Windows installer remains a separate smoke test.

### Parity note: login help FAQ

- `AuthScreen.jsx`, `AuthFaq.jsx`, `platform-auth.css` and `auth-faq.css` in `center-empty-state-build/` share the same compiled entry in hosted and loopback editions. The four Spanish questions use the installed Radix accordion and Lucide SVGs; no endpoint, account behavior or storage changes are required.
- The real bundle is checked in Chromium over loopback for keyboard interaction, responsive layout, retained login fields and absence of auth/consent submissions. A packaged Windows installer smoke test remains separate from this browser check.

### Parity note: WebMCP and the visual MCP companion

- `components/hashcod-webmcp.js`, the shared `mldsa-access.php` entry and `center-empty-state-build/WebMCPStatus.jsx` run from the same source in hosted and loopback editions. Feature detection reports native support honestly; the visual companion works without native WebMCP.
- `mcp/hashcod-agent` is an optional external client, not a platform backend service or a bundled Chromium installation. It can target the desktop runtime's exact loopback origin through `HASHCOD_PLATFORM_ORIGIN`. It uses the existing account/period/API paths and the same UI controls, without a privileged bypass. Its source is denied by both Caddy and PHP static serving.
- The bridge and companion are tested with real Chromium over loopback. The packaged Windows/Electron installer and a real signed-in production AI account remain separate smoke tests. See `WEBMCP.md` and `mcp/hashcod-agent/README.md` for setup and limits.

### Parity note: analysis library (first stage)

- `center-empty-state-build/AnalysisLibrary.jsx`, `AnalysisIcon.jsx`, `analysis-store.js`, `analysis-library.css` and the shared `components/center-empty-state.bundle.js|css` provide the same interface in hosted and local editions. No external service or new route is required.
- Cards persist in the current browser/origin's IndexedDB. The UI explicitly labels device-local storage. Web and desktop origins have separate collections; cloud/account synchronization and the analysis engine are outside this first stage. See `ANALYSIS_LIBRARY.md`.
- `tests/test_analysis_store.cjs` checks validation and transaction completion; `tests/e2e/test_analysis_library_browser.cjs` exercises the real bundle and IndexedDB over `127.0.0.1`, including mobile and keyboard dialogs. A Windows/Electron installer smoke test is still pending. Existing desktop CI continues to package the canonical tracked runtime sources and bundles.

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

- `components/platform-intro.js|css`, `components/platform-intro-map.mjs`, `components/platform-intro-map-data.mjs`, `assets/intro/hashcod-logo.webp`, `assets/intro/tree-branch-left.webp`, `assets/intro/tree-branch-right.webp` and `assets/intro/ai/*.svg` are shared by both hosted and local desktop (`127.0.0.1`) editions through `mldsaGateHtml()` and `entry-assets.php`. The entry asset content hashes refresh `platform-intro.js` and `platform-intro.css` automatically.
- The welcome uses the monochrome **Charcoal Black** palette (`#F7F7F7`, `#C8C8C8`, `#7E7E7E`, `#2B2B2B`) with a sweeping SVG diagonal S-curve silk backdrop, fine editorial film grain, and bilateral asymmetric black-leaf tree branches (`tree-branch-left.webp` and `tree-branch-right.webp`, transparent alpha, local-only, `pointer-events: none`) framing the black Hashcod logo, backgroundless topbar HSC ticker and version controls, `Tokenization` title and interactive dotted world map. The lower `#2B2B2B` charcoal wave carries the alabaster AI logo marquee and the black enter button with a light rim. Reduced motion disables the subtle branch sway and entrance fade while preserving the static composition and keyboard/pointer accessibility. No WebGL or external service connections are required, and a missing decorative module or image never blocks entry.
- Automated browsers (`navigator.webdriver`) skip it so end-to-end suites keep exercising the platform; `?intro=1` forces it (see `tests/e2e/test_platform_intro_browser.js`).
- `tests/e2e/test_platform_intro_integrations.cjs` and `tests/e2e/test_platform_intro_browser.js` verify the real assets under strict CSP across desktop, mobile and short landscape viewports, reduced motion, keyboard navigation, cleanup, entry and policy-lock preservation. Native Windows/Electron installer execution remains a separate smoke test handled by `.github/workflows/desktop-release.yml`.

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
- **Removed on 2026-12-02 at the owner's request:** the button and its code are gone from both editions; the notes below are history.
- **What it is:** a button to the right of the constancias tool (`#d5TortoiseTrigger`, supplied ghost-head icon: both shapes use currentColor so it stays readable while the face goes black → white) whose face is the battery of a Grey Walter «tortoise» (`center-empty-state-build/tortoise-machine.js`, `TortoiseButton.jsx`, `To

### Parity note: Career 4 below the request process

- `center-empty-state-build/Career4.jsx` and `career4.css` render immediately below `RequestFlowchart` in the shared workspace. The block preserves the owner-provided Watermelon Career 4 example: its English heading, description, five sample jobs, metadata, grouped selectors, search and rows. Its compact bordered card follows the same width and alignment as the request diagram, keeping the side navigation and other tools unobstructed. The header, filter grid, rows and footer use the platform’s smaller type and spacing.
- Location and job-type filters combine with case-insensitive title search and A–Z/Z–A sorting. Existing Radix Select supplies keyboard navigation and focus restoration. Each sample Apply button shows the supplied `Applying: …` alert; it does not submit an application. The footer clears filters, sort and search and returns to the complete list. No new dependencies, provider connections, persistence or backend endpoints are needed.
- Both editions build the same `entry.jsx` and scoped stylesheet into `components/center-empty-state.bundle.js|css`; entry content hashes refresh both assets. `tests/e2e/test_career4_browser.cjs` exercises the actual full bundle through a local loopback fixture. Native Windows installer rebuilding and its smoke test remain pending the existing GitHub Actions build failure.

### Parity note: Yuque export import

The shared Markdown library accepts folders and Markdown files produced by atian25/yuque-exporter 1.0.1. The user runs the original exporter on their own machine; Hashcod imports the local result with preview/selection and a transactional PGlite insert. No Yuque API/token handling, native dependency, schema migration or separate desktop implementation is added. Both Docker and the Windows workflow rebuild the canonical `center-empty-state-build` bundle. The folder input has a multiple-file fallback. Tests use the full bundle and IndexedDB/Worker on a local loopback fixture; native Windows/Electron execution and live Yuque account export remain unverified.

### Parity note: 1000 local Markdown fonts

Both editions build the same Markdown font picker, FontFace loader and scoped Tailwind Typography CSS. The committed font archive parts are reconstructed and extracted offline by `scripts/build-markdown-fonts.cjs` using Python3 and SHA256-checked before bundling; the broad desktop payload staging includes all generated WOFF2 and license files. No native font installation, cloud font service, document schema or separate desktop implementation is required. Font preferences are per-account/per-origin browser settings, not part of Markdown exports. Loopback Chromium tests cover all1000 fonts; native Windows/Electron installer execution remains unverified.

### Parity note: permanent Markdown highlighting

The shared runtime source now includes the always-on editable source overlay, local bounded highlighting Worker, Prism preview, Rainbow fallback languages, manual marks, literal find and browser diff view. The existing package build appends `build-highlighting.cjs`, and both Docker and Windows build the same assets into components/markdown. It adds no server endpoint, native runtime, schema or API token. Kapeli's macOS WebView code is a visual search reference, not a bundled Windows/macOS dependency. Browser tests cover the real full bundle on loopback, actual Inter font metrics and the Worker; native Windows/Electron installer execution remains unverified.

### Parity note: formulas and 2000 mathematical characters

The canonical Markdown runtime includes local KaTeX formulas, an exactly-2000 Unicode symbol catalog with the unmodified STIX Two Math font, WIRIS open-source MathML annotation exchange and a bounded Formula.js calculator Worker. The original proprietary MathType editor/service is not bundled or contacted. Shared builds verify the committed symbol font, copy pinned KaTeX fonts, and compile the calculator Worker; desktop's broad payload staging includes the generated assets. No new endpoint, key, database or native library is required. Real Chromium tests on loopback cover insertion, fonts, XML roundtrip, calculation, persistence and mobile. Native Windows/Electron installer execution remains unverified.


# OpenDesign — Toolbook circle 13

The canonical OpenDesign connector (`OpenDesignTool.jsx`, `open-design-{app,lib}.php`, scoped wrapper routes and original SVG) is shared by hosted and loopback builds. Both connect to a personal public HTTPS instance; the original Node24 privileged daemon is not installed in the shared Hashcod container or silently bundled in Windows. A running personal instance is required. Browser API/crypto/UI checks cover the connector; a native Windows installer and real remote AI generation are separate checks. See `OPEN_DESIGN.md`.



### Hashcod Command language

The canonical Hatch/Hashcod Command editor now includes a bounded browser DSL with autocomplete, validation, explicit execution/cancellation and memory-only history. Fixed commands open existing tools, read minired status, predict roles through the existing account-authorized API, and search the existing account-partitioned browser Markdown database. The same React modules and worker assets are packaged on hosted and loopback builds; no new server, secret, model, schema migration or MPS/Java runtime is installed. `openMarkdownStore` accepts an optional AbortSignal for startup without changing existing callers. Native Windows installer execution and live production ONNX inference remain separate verification steps. See `docs/HASHCOD_COMMAND.md`.



### con.dat editor import

The canonical Command source and generated frontend bundle include `con.dat { code }` routing to the same six browser code panes. Desktop payload copying already includes these modules. Detection, ambiguity selection, overwrite confirmation and preview reset use the shared frontend; no platform-specific backend or native command executor was added. Chromium integration is verified; native Windows installer execution remains unverified.

### st-net code workspace

The shared Command runtime now includes `st-net (...)` batch code routing, with standalone-line semicolon separators, per-fragment language resolution, one overwrite confirmation and a temporary active-pane filter. Desktop packaging consumes these canonical frontend modules and the generated bundle through its existing source-copy workflow. Full Chromium integration uses local loopback HTTP; native Windows installer execution remains unverified. This prepares source panes and does not train or export a minired model.


### NabyScape browser island

The same canonical React island, ported timer/LRC logic, MIT notice and original local logo are included in hosted and loopback desktop payloads through the existing broad source/asset copy. It is a browser adaptation, including inside Electron; the original .NET/WPF NabyScape executable and Windows system-media/credential/hardware integrations are not installed or emulated. Actual full-bundle Chromium tests cover playback, workspace coexistence, account changes, auth/consent gates and mobile layout. A native Windows installer run remains unverified. See `docs/NABYSCAPE.md`.

### Stable subscription startup

Hosted and loopback runtimes use the shared subscription snapshot and server-rendered Pro/trial bootstrap. Unknown verification no longer becomes a free-role cookie or transient free layout; technical renewal is applied once complete and burst refreshes are coalesced. PHP status/provider boundaries and browser refresh/expiry/revocation tests use the same canonical source. No native installer execution or production database mutation was used. See `docs/SUBSCRIPTION_STABILITY.md`.



### Three-day guest ticket

The login ticket, guest account helper, bounded auth session and shared Pro status use the canonical root runtime/frontend. The existing desktop workflow copies the PHP helper and rebuilds the frontend. `GuestTicketIcon.jsx` inlines the exact Icons8 repository geometry because desktop deliberately excludes the full `icons8-library` catalogue. No separate desktop fork or runtime dependency is needed. When account login is enabled, guest entry requires the existing server-side Auth configuration/connectivity and otherwise reports an unavailable-service error; an offline desktop with login disabled retains its current flow. See `GUEST_ACCESS.md` for boundaries and verification. Native Windows installer execution remains unverified in this session.


### Twenty additional Hashcod Command languages

The twenty new editor profiles, scoped draft hook, routing/tokenizer changes and rebuilt bundle are canonical frontend sources. The desktop workflow already rebuilds and copies them. Badges use text/CSS and need no omitted icon catalogue. Browser editing/copy/download and per-account local drafts work on loopback; generated run commands target Bash/WSL with separately installed compiler toolchains. Carbon is editor/export-only. Full browser fixtures exercise loopback origin, mobile layout and persistence/failure paths; native Windows installer/compiler execution remains unverified. See `HASHCOD_COMMAND_MODERN_LANGUAGES.md`.


## 2026-11-04 — Hashcod Command workspace and typed AI tools

- Shared canonical React source adds a searchable block catalogue, workspace summary commands and four typed Command tools to the existing WebMCP page bridge and stdio companion. Generated `components/center-empty-state.bundle.js` and `.css` are rebuilt together; no existing editor or icon catalogue is removed.
- The code-read switch is human-only, default-off and scoped to this opening/account. Command jobs retain UI confirmation and cancellation. Model inference and all backend requests use the existing same-origin session paths; no secrets or new server endpoints are added.
- All source is packaged through the existing desktop release workflow; no manual Electron fork or cloud-only runtime is introduced. The separate `mcp/hashcod-agent` client still needs installation/configuration on the machine that operates the browser, with `HASHCOD_PLATFORM_ORIGIN=http://127.0.0.1:PORT` for desktop.
- Verification uses Chromium against loopback HTTP fixtures, the production bundle, prior Command/con.dat/st-net/modern-language suites and stdio MCP tests. Native Windows installer/Electron and production-account login are not exercised in this environment. Existing Windows release workflow remains responsible for refreshing `desktop-latest` from main.

### Portable Command workspace copies

The shared React editor now exports/restores versioned JSON copies of its mounted code blocks, including all 58 when the full view is open. The file flow uses standard Blob downloads/File APIs and existing local session endpoints, so the hosted and loopback editions receive the same implementation. No native filesystem path, Node runtime or cloud-only storage is added. Real Chromium/loopback tests verify restoration and preview safety. Native Windows/Electron packaging remains subject to the existing desktop workflow; source parity does not establish that a failed GitHub Actions installer run succeeded.


El cursor visual de IA se carga desde la entrada PHP canónica junto al puente
WebMCP, también en el runtime loopback de escritorio. No depende de APIs nativas
ni servicios externos. La prueba de navegador cubre `127.0.0.1`; la publicación
del instalador Windows sigue dependiendo del workflow de desktop de `main`.

### Parity note: Per-plan 5-minute rotating rental codes (`5h`, `15h`, `24h`)

- Same canonical source in both hosted and local desktop (`127.0.0.1`) editions: `rental-codes-lib.php` uses pure PHP `hash_hmac('sha3-256', ...)` with zero Python/`pqcrypto` or shared-disk dependencies, falling back automatically from optional `HASHCOD_RENTAL_CODE_SECRET` to a domain-separated derivation of `secretsVaultMasterKey()` (`L8_VAULT_MASTER_KEY` on Railway, persisted `data_storage/security/.vault_master` on Windows Desktop).
- `GET /api/admin/rental-codes` is whitelisted in `$periodBootstrapRoute` and guarded by `adminRequire()`, working identically with hosted admin tickets/passkeys and the desktop loopback bridge (`HASHCOD_DESKTOP=1` + `X-Hashcod-Desktop-Token`).
- The signup WhatsApp callout (`"To rent, call"` + `WhatsAppMark` linking to `https://wa.me/18294721257?text=...`) uses standard `target="_blank" rel="noopener noreferrer"`, which Electron opens externally via `shell.openExternal`.
- Verified with `php tests/security/test-rental-codes.php` and Playwright E2E `tests/e2e/test_rental_plan_signup_browser.js` against `127.0.0.1`; native Windows installer execution remains covered by `.github/workflows/desktop-release.yml`.

