# Third-Party Notices

## Mac Duo

Hashcod Codespace includes a browser-based page transition inspired by the visual model of **Mac Duo**.

- Project: Mac Duo
- Source: https://github.com/sumimakito/Mac-Duo
- Copyright: 2026 Makito
- Notice: Originally developed by Makito.
- License: Apache License 2.0

The Hashcod browser adaptation uses the same high-level visual principles described by Mac Duo—bottom-edge hinge perspective, recession, blur progression, and dimming progression—translated to standard web animation. It does not include the original macOS lid-angle sensor, ScreenCaptureKit, Metal renderer, or native application code.

## Spectrum UI

The ML-DSA-87 access card adapts the interaction and visual structure of Spectrum UI's `AccountAccessCard` component for Hashcod's post-quantum challenge/signature workflow.

- Project: Spectrum UI
- Source: https://github.com/arihantcodes/spectrum-ui
- Components: `AccountAccessCard`, `FAQTabsCard`, `NavListCard`, `NumberTicker`, `NumberTickerDemo`, `ScratchCard`, `ScratchCardDemo`, `TiltCard`, `TiltCardDemo`, `BeamCard`, `BeamCardDemo`, `AnimatedCard`, and `AnimatedCardDemo`
- License: Apache License 2.0
- Modifications: the account card fields were replaced by ML-DSA-87 challenge/signature controls; the FAQTabsCard, NavListCard, NumberTicker, ScratchCard, TiltCard, BeamCard, and AnimatedCard stack were translated from React/Motion into native HTML/CSS/JavaScript, with Tailwind CSS replaced by the user-provided Spotlight Code SVG/title/description, Next.js replaced by the user-provided Pit Barriers SVG/title/description, Shadcn UI replaced by the user-provided Single bed base SVG/title/description, and Aceternity UI replaced by the user-provided Tokenized certification SVG/title/description.

## pqcrypto

Hashcod uses pqcrypto as the server-side verifier for NIST FIPS 204 ML-DSA-87 signatures.

- Project: pqcrypto
- Source: https://github.com/backbone-hq/pqcrypto
- Version: 1.0.0
- License: Apache License 2.0

## TagSpaces editorText

Hashcod Codespace adapts the edit/save lifecycle of the archived TagSpaces `editorText` extension for the liquid-glass text editor shown beneath the access FAQ.

- Project: TagSpaces editorText
- Source: https://github.com/tagspaces/editorText
- Original role: text-document editing extension using CodeMirror
- License: MIT
- Modifications: Hashcod uses its own Spectrum-style liquid-glass AutosizeTextarea interface and its own PHP + Supabase/local persistence backend. The integration preserves the editorText concepts of content loading, change tracking, save behavior, and Ctrl+S semantics rather than embedding the legacy TagSpaces UI.

## PMX-VMD-Scripting-Tools

Hashcod Codespace's liquid text-editor tools are informed by the robust text/file handling patterns in Nuthouse01's PMX/VMD Scripting Tools, including persistent editor state, Unicode/encoding awareness, validated text input, word-wrapped text handling, and safe text transformations.

- Project: PMX-VMD-Scripting-Tools
- Source: https://github.com/Nuthouse01/PMX-VMD-Scripting-Tools
- Copyright: © 2020 Nuthouse01
- License: MIT
- Hashcod adaptation: browser-side UTF-8 / Shift-JIS import, NFKC normalization, control-character cleanup, TXT export, richer counters, and server-side text sanitation. PMX/VMD model-editing logic is not embedded into the Hashcod text editor.


## Banger Editor

Hashcod Codespace's Markdown command layer in the initial text editor is inspired by the editor capabilities exposed by **Banger Editor**.

- Project: Banger Editor
- Source: https://github.com/bangle-io/banger-editor
- Copyright: © 2020 bangle-io
- License: MIT
- Hashcod adaptation: the existing textarea/autosave architecture is retained while adding Markdown formatting, history, headings, blockquotes, code/code-blocks, lists, links, horizontal rules, and slash-command suggestions modeled on the capabilities represented by Banger Editor modules. The ProseMirror runtime itself is not vendored into Hashcod.


## page-mascot

Hashcod Codespace uses a native JavaScript adaptation of **page-mascot** for the interactive panda shown in the upper-right corner of the main platform.

- Project: page-mascot
- Source: https://github.com/nilbuild/page-mascot
- Copyright: © Kamran Ahmed
- License: MIT
- Hashcod adaptation: preserves the original 3×3 direction/reaction sprite model, fine-pointer tracking, dead zone and hysteresis, click reactions, four-click dizzy state, and reduced-motion behavior. Hashcod's main UI is native PHP/JavaScript rather than React, so the interaction logic is adapted without adding a React runtime.
- Panda atlases: verified against upstream Git blob SHAs 6f3f42dcf066c2b1c01e85913d2ea8828215f474 and aaecccbcc7aaeb646aeb2a10145d31701ada5e9e.

## agenttrail

Hashcod Codespace's page mascot walker adapts ideas from **agenttrail**: its dotted, round-capped session trail (dashed polyline at 55% opacity) and its rule that visualizations only illustrate activity that is actually observed. No agenttrail source code is bundled or executed.

- Project: agenttrail
- Source: https://github.com/sodiumsun/agenttrail
- Copyright: © 2026 Kelly Sun
- License: MIT

## React Bits — RotatingText

Hashcod Codespace uses a native JavaScript adaptation of **React Bits RotatingText** on the first entry screen.

- Project: React Bits
- Source: https://github.com/DavidHDev/react-bits
- Component: `RotatingText`
- License: MIT
- Hashcod adaptation: preserves the requested four-text loop (`code`, `dev`, `programing`, `llm`, `deeplearming`, plus data-structure terms such as `data structures`, `algorithms`, `schemas`, `vectors`, `graphs`, `trees`, and `hash maps`), 2000 ms rotation interval, character-level reveal, last-to-first 25 ms staggering, vertical 100% entry / -120% exit motion, reduced-motion handling, and imperative next/previous/jump/reset controls. The first entry page is native PHP/JavaScript, so this adaptation does not add a React/Motion runtime. The demo accent background is replaced with Hashcod black.


## Animate UI — Cursor

Hashcod Codespace uses a native JavaScript/CSS adaptation of **Animate UI Cursor** as the global desktop cursor.

- Project: Animate UI
- Source: https://github.com/imskyleen/animate-ui
- Component: `CursorProvider`, `Cursor`, and `CursorFollow`
- License: MIT
- Hashcod adaptation: the previous WebGL smoke cursor is retired. The cursor is global on fine-pointer desktop devices, suppresses the native pointer, follows pointer movement with spring-inspired motion, and renders the requested branch-style SVG icon as the follow element using the requested defaults: `side="bottom"`, `sideOffset={15}`, `align="end"`, and `alignOffset={5}`. Touch/coarse-pointer devices fall back to their normal pointer behavior.

## Toolbook BranchedMenu / Hugeicons React island

Hashcod Codespace mounts the supplied BranchedMenu as an isolated React island from `toolbook-branched-menu-build/`.

- Runtime source: React JSX + CSS
- Icon renderer: `@hugeicons/react`
- Icon data: `@hugeicons/core-free-icons`
- Hugeicons license: MIT
- The code editor's title icons (`first-screen-branched-menu-build/code-editor/title-icons.mjs`) use ~100 Hugeicons free line icons;
  the «african-tree» trigger icon is the pulsoicon SVG supplied by the owner.
- Integration: the native Toolbook screen creates a dedicated mount point; the React island is built with esbuild and receives an always-loaded copy of the supplied BranchedMenu CSS as a rendering fail-safe.


## Ponytail (agent skills and role)

Hashcod Codespace vendors the Ponytail skills under `.claude/skills/ponytail*` for development tooling only; there is no runtime dependency.

- Source: https://github.com/DietrichGebert/ponytail (v5.1.0)
- License: MIT, Copyright (c) 2026 DietrichGebert

## OpenDataLoader PDF (PDF extraction tool)

The Docker image installs the OpenDataLoader PDF CLI from npm (`@opendataloader/pdf`) and runs it on the server; it is not vendored in the repository.

- Source: https://github.com/opendataloader-project/opendataloader-pdf
- License: Apache-2.0

## Open Notebook (ideas for the Cuaderno de IA)

The Toolbook "Cuaderno de IA" adapts the product ideas of Open Notebook: chat grounded on chosen sources with citations, one-click transformations (summary, key points, study guide, glossary), notes saved as files, and a user-chosen model/provider. No source code was copied; it is a new implementation (`notebook-ai.php`, `center-empty-state-build/NotebookTool.tsx`).

- Source: https://github.com/lfnovo/open-notebook
- License: MIT, Copyright (c) 2024 Luis Novo


## Asset constancias
- **DejaVu fonts** (`assets/constancia/fonts/`, Bitstream Vera / DejaVu license, see `DEJAVU-LICENSE.txt`): embedded in the constancia PDF. The two Mono files carry a one-unit tweak on an unused glyph advance so ReportLab's subsetter keeps the real widths (PDF/A rule 6.2.11.5).
- **ReportLab** (BSD-3-Clause) and **pypdf** (BSD-3-Clause) render and post-process the PDF; **Pillow** (HPND) supplies the sRGB profile.
- Time-stamping uses the system `openssl ts` and the public RFC 3161 services of DigiCert and Sectigo (only a hash is sent).

## Diagramas (Toolbook slot 1-2)
- The no-AI builder (`center-empty-state-build/diagram-builder.js`) is original code that re-implements, from the skill's published rules and templates, the markup patterns of **diagram-design** (MIT, © 2025 Cathryn Lavery); the skill's templates are used unmodified.
- **diagram-design** v2.6 (MIT, © 2025 Cathryn Lavery, https://github.com/cathrynlavery/diagram-design, commit 7a2e221): the skill (`SKILL.md`, `references/`, templates, 200+ example diagrams and its verification scripts `self_check.py`, `verify-geometry.py`, `*_extract.py`) is vendored unchanged in `assets/diagram-design/` together with its `LICENSE`. `diagram-design.php` feeds that text to the user's own AI model and runs the skill's own checks on the result; the Spanish type descriptions in `center-empty-state-build/diagram-types.js` are ours.

## Backend runtime
- **Farm.js** (MIT, © Farming Labs, https://github.com/farming-labs/farm.js): sus patrones de `after()` (trabajo posterior a la respuesta), `@farm.js/health` (sondas live/ready/startup) y Cron (tareas programadas como rutas GET) se reimplementaron desde cero en PHP en `backend-runtime.php`. No se copió código.

## drawDB (Toolbook slot 1-4)
- **drawDB** (GNU AGPL-3.0, https://github.com/drawdb-io/drawdb): the database diagram editor is vendored in `third_party/drawdb/` with the licence text unchanged (`LICENSE`) and a short list of modifications (`HASHCOD_PATCHES.md`: base path, no analytics, no CDN requests, Monaco served locally, a locale fix and the share backend URL). It is built to `/apps/drawdb/` and runs entirely in the user's browser from the platform's own files, in its own frame, as a separate program that communicates with the platform only through that frame. **The AGPL applies to drawDB (and any change to it) only; the rest of the platform keeps its own licence.** drawDB is available to every active platform period, free or Pro (it is not offered as a paid benefit). Network users get the Corresponding Source of the served build at `/apps/drawdb/source.tar.gz` (AGPL-3.0 §13) and the licence at `/apps/drawdb/LICENSE`; both are linked in the tool footer. Any further change to `third_party/drawdb/` must keep `HASHCOD_PATCHES.md` current.

## Empaquetador
- **Repomix** (MIT, https://github.com/yamadashy/repomix): the idea (one AI-ready document with a summary, a directory tree, the files, comment/whitespace removal, structure-only compression and secret detection) comes from Repomix; `pack-engine.js` is an original JavaScript implementation, no code copied.

## Espacio de agentes
- **PI-Desktop** (GNU LGPL-3.0, https://github.com/vastsa/PI-Desktop): the renderer's stylesheets (`apps/desktop/src/styles/*.css`), English/Spanish catalogs, UI kit/icon wrappers and brand assets are included **unmodified** in `pi-workspace-build/vendor/pi-desktop/` and `pi-workspace-build/src/{components,assets}` with the licence text (`LICENSE`, also served at `/apps/pi/LICENSE`); the remaining React components are ports that replace PI-Desktop's Electron IPC with this platform's store. The Electron/Rust/Node host is not included. Everything is bundled at build time into `/apps/pi/`; the complete source of the served build (so it can be rebuilt or modified) is offered at `/apps/pi/source.tar.gz`. `pi-engine.js`, `pi-store.js` and `pi-agent.php` are original.

## Hashcod Bash
- **bash-it** (MIT, https://github.com/Bash-it/bash-it) and **composure** (MIT, https://github.com/erichs/composure): installed unmodified in the VM image at the commit pinned in `bash-vm-build/BASH_IT_COMMIT`.
- **v86** (BSD-2-Clause, https://github.com/copy/v86): x86 emulator (WebAssembly) served as `/apps/bash/assets/v86-*.wasm` and bundled into the page script. **SeaBIOS / SeaVGABIOS** (LGPL-3.0 / LGPL-2.1, https://www.seabios.org) as distributed by v86 in `bash-vm-build/vendor/bios/`.
- **Linux kernel 6.8** (GPL-2.0, built by the v86 project, image `buildroot-bzimage68`, checksum in `bash-vm-build/KERNEL_SHA256`) and the **Alpine Linux** userland (musl, BusyBox GPL-2.0, GNU Bash GPL-3.0, coreutils, grep, sed, gawk, findutils, less, ncurses, nano, procps-ng, git GPL-2.0; optional development pack: Python 3 (PSF), GNU make (GPL-3.0), tcc (LGPL-2.1), musl-dev (MIT); https://alpinelinux.org). Their source is available from https://git.alpinelinux.org/aports and https://dl-cdn.alpinelinux.org/alpine/ ; the recipe that assembles the image (`build-image.sh`, `guest/`) and the page source are offered at `/apps/bash/source.tar.gz`; the licence list is served at `/apps/bash/NOTICES.txt`.
- **xterm.js** (MIT, https://github.com/xtermjs/xterm.js): the terminal widget.
- The GPL components run as a separate program inside the emulated machine and communicate with the page only through the serial line and a 9p file share; the rest of the platform keeps its own licence.

## Biscuit tokens (storage unlock)
- The unlock tokens follow the **Biscuit 3.x specification** (https://www.biscuitsec.org, https://github.com/biscuit-auth/biscuit, spec text under CC BY-SA/Apache terms of that project). `supabase/functions/hashcod-shared-cloud/biscuit.ts` is an original implementation of the needed subset (no Biscuit source code is copied or bundled). The official `biscuit-python` binding (Apache-2.0, https://github.com/biscuit-auth/biscuit-python) is used **only in the test suite** (`tests/tools/biscuit_oracle.py`) to cross-check compatibility; it is not part of the runtime.

## Icons8

Hashcod Codespace includes PNG icons from Icons8 (iOS Filled style) for interface elements.

- Provider: Icons8
- Source: https://icons8.com
- Location: `assets/icons/icons8/` (icons) and `assets/illustrations/icons8/` (illustrations)
- Attribution: Icons by Icons8 (https://icons8.com)
- Terms: used under the Icons8 license as interface elements of this platform; not owned by DIKTATCART; no rights granted; third-party use is at the user's own risk. See `assets/icons/icons8/LICENSE-ICONS8.md`.

## Constructor visual (builder-build/)
- Original code. Its page-builder concept is inspired by **Kaleta CMS** (GPL-2.0, https://github.com/phprs-cms/kaletacms); no Kaleta source, template or asset is included or copied. Corresponding source of the served build: `/apps/builder/source.tar.gz`; notice in `builder-build/NOTICES.txt`.
- Bundles **React** and **React DOM** 19.1.0 (MIT), built with **esbuild** (MIT).

## Mouse de teclado (components/keyboard-mouse.js)
- Original code. Its hand-drawn look is inspired by the ideas shown at https://www.drawably.dev/ (pen/pencil strokes, hatching); no drawably code, asset or font is included.

## Escáner OCR (ocr-build/)
- **Tesseract OCR** (Apache-2.0, https://github.com/tesseract-ocr/tesseract), compiled to WebAssembly in **tesseract.js-core** (Apache-2.0) and used through **tesseract.js** 7.0.0 (Apache-2.0, https://github.com/naptha/tesseract.js). Language models: **tessdata_best** (Apache-2.0, https://github.com/tesseract-ocr/tessdata_best) as packaged in `@tesseract.js-data/*` (MIT). The worker, cores and models are served unmodified from `/apps/ocr/assets/tesseract-<version>/`; licence texts: `/apps/ocr/LICENSE-tesseract.js*.txt` and `/apps/ocr/NOTICES.txt`.
- **pdf.js** (`pdfjs-dist`, Apache-2.0; worker, character maps, standard fonts and wasm decoders served as static assets), **pdf-lib** (MIT), **React** and **motion** (MIT). **GlyphLessFont**: the tiny glyph-less TrueType program used by Tesseract's PDF renderer (Apache-2.0), embedded in the OCR PDFs for the invisible text layer. **Animate UI** components (Accordion, Checkbox, Progress, Highlight, strict-context, controlled-state; MIT + Commons Clause, copyright Elliot Sutton; see `ocr-build/src/animate-ui/LICENSE.md`), incorporated into the Hashcod application and not distributed as a standalone component library.
- The hand-drawn controls are original code inspired by https://www.drawably.dev/ (no drawably code or assets).


## WordCraft (Toolbook circle 10)
Hashcod Codespace serves **WordCraft** (https://github.com/storytold/wordcraft, v0.7.0, Copyright (c) 2026 ArtCraft Team and the WordCraft contributors), a Word-style word processor written in Rust and compiled to WebAssembly, at `/apps/wordcraft/`. Licensed MIT OR Apache-2.0 (`wordcraft-build/dist/LICENSE-MIT`, `LICENSE-APACHE`, `NOTICE`, which lists its third-party components). The ArtCraft name, wordmark and logos are trademarks of the ArtCraft Team and are not covered by that license: the build served here ships none of them. Built from upstream with `wordcraft-build/build.sh` plus one small modification (`wordcraft-build/patches/hashcod-ui.patch`: the Hashcod Craft lockup in the title bar, with the right end of the title bar kept free for the platform's close button; permitted by MIT/Apache-2.0); the prebuilt files are committed in `wordcraft-build/dist/` so the hosted platform and the desktop edition serve identical files.

## Magpie

The first tool-pager button includes Magpie's original SVG icon. The integration displays the connected personal server's original Magpie web UI; the independent Docker recipe builds its original Go backend.

- Project: Magpie
- Source: https://github.com/yetone/magpie
- Reference revision: `822f2b30427a4fac55d265335e3be326b486e279`
- Copyright (c) 2026 yetone
- License: MIT; preserved in `third_party/magpie/LICENSE`.
- Icon source: `internal/gui/assets/icons/magpie.svg` at that revision.

See `docs/MAGPIE.md` for transport adaptations and browser limitations.

## Watermelon UI — Career 4

The workspace career section adapts the Career 4 source supplied by the owner and its live preview at https://ui.watermelon.sh/block/career-4. It retains the example copy, job metadata and list/filter design. The implementation uses scoped CSS and the existing React, Radix Select and Lucide packages, with no new runtime dependency or external service. Sample Apply actions retain the provided confirmation alert; the footer restores the full list.

## Markdown editing tools

- markdownlint / mdl 0.18.1, https://github.com/markdownlint/markdownlint — MIT; original notice in `tools/markdown-edit/ruby/MARKDOWNLINT-LICENSE`.
- Microsoft MarkItDown 0.1.9, https://github.com/microsoft/markitdown — MIT; notice in `tools/markdown-edit/python/MARKITDOWN-LICENSE`. Python dependencies are pinned and their licenses/metadata copied into the Windows payload.
- Presenterm 0.16.1, https://github.com/mfontanini/presenterm — BSD-2-Clause; notice in `tools/markdown-edit/rust/PRESENTERM-LICENSE`. Official Rust release archives are SHA256-verified before installation.
- Goldmark 1.8.6, https://github.com/yuin/goldmark — MIT; notice in `tools/markdown-edit/go/GOLDMARK-LICENSE`. Used by the Go coordinator for presentation input policy.

## Yuque exporter — local export compatibility

- Upstream: https://github.com/atian25/yuque-exporter (npm `yuque-exporter` 1.0.1).
- Copyright (c) 2022 TZ | 天猪; MIT.
- The integrated guide invokes the original exporter on the user's computer. Hashcod's importer independently reads its Markdown/frontmatter output; no upstream executable or source is bundled into the web runtime. Its MIT notice is retained in `third_party/yuque-exporter/LICENSE` for attribution.

## Tailwind CSS Typography and Fontsource fonts

- Original plugin: https://github.com/tailwindlabs/tailwindcss-typography, `@tailwindcss/typography@0.5.20`, MIT. Its license is preserved in `center-empty-state-build/control-ui/TAILWIND-TYPOGRAPHY-LICENSE`. Tailwind CSS 3.4.19 compiles its editor-scoped output at build time.
- Font files: 1000 unmodified WOFF2 Latin families from the original `@fontsource/*` npm packages. `center-empty-state-build/markdown-fonts.json` records each family, exact package version, SHA256 and license checksum. Individual copyright/license texts accompany the binaries in the split archive under `tools/markdown-fonts/` and are distributed with the generated assets. The UI offers the complete license notices as a download. Individual font licenses govern redistribution; these fonts are not licensed by the typography plugin.

## Markdown highlighting and diff references

- Prism React Renderer 2.4.1 (MIT): https://github.com/FormidableLabs/prism-react-renderer. Original Prism namespace and Highlight renderer are used; license in `center-empty-state-build/highlighting/PRISM-REACT-RENDERER-LICENSE`.
- PrismJS 1.30.0 (MIT): original extra grammars and notice in `center-empty-state-build/highlighting/`; copied grammars receive the local Prism namespace instead of a browser global.
- Rainbow 2.1.7 (Apache-2.0), https://github.com/ccampbell/rainbow: original core/utilities and selected language patterns adapted to scoped modules. License and exact revision/adaptations are preserved in `highlighting/UPSTREAM.md` (under center-empty-state-build) and `highlighting/RAINBOW-LICENSE`. DOM scanning and HTML insertion are not used.
- git-split-diffs (MIT), https://github.com/banga/git-split-diffs: browser adaptation of unified-hunk alignment; original terminal/Git/ANSI execution is not bundled. See `center-empty-state-build/control-ui/HIGHLIGHTING-UPSTREAM.md` and its GIT-SPLIT-DIFFS-LICENSE.
- Kapeli/HighlightedWebView: https://github.com/Kapeli/HighlightedWebView. Browser search/position indicators are adapted conceptually; Objective-C WebView code is not embedded. Original permission and revision in `center-empty-state-build/control-ui/HIGHLIGHTED-WEBVIEW-NOTICE.md`.

## Mathematical formulas and symbols

- WIRIS html-integrations, MIT, https://github.com/wiris/html-integrations. The original MathML addAnnotation/removeSemantics/isEmpty algorithms are scoped in `wiris-mathml.js`; exact source revision and adaptations are documented in `center-empty-state-build/math-licenses/UPSTREAM.md`, with its WIRIS-LICENSE. MathType's proprietary editor, handwriting and remote services are not included.
- Formula.js 4.6.1, MIT, https://github.com/formulajs/formulajs. Original functions execute in the local calculator Worker; the license, including third-party notices, is preserved in `center-empty-state-build/math-licenses/FORMULAJS-LICENSE`.
- KaTeX 0.19.1 and remark-math 6.0.0, MIT: local formula rendering and Markdown parsing. KaTeX fonts/notice are copied from the pinned npm package by build-math-assets.cjs; notices reside in `math-licenses`.
- STIX Two Math, original @fontsource/stix-two-math 5.3.0, OFL-1.1. The unmodified WOFF2 and license are in `components/markdown/math-fonts/`; its full notice is also embedded in math-symbols.css. Manifest `math-symbol-fonts.json` records the font and license hashes. The exactly-2000-character catalog derives from Unicode 17 Math data and conventional Greek notation, with assigned names from Python Unicode data. The pinned generation script verifies source tarball SHA512; no font family or binary was modified.


# OpenDesign integration

**OpenDesign** — https://github.com/nexu-io/open-design, Apache-2.0, reviewed original revision `c6bb5a8b8190e17b7e9c546c731814ffe10d4f67` (0.25.1). Original `apps/web/public/brand-icon.svg` is retained unchanged in `components/open-design/icon.svg`; `OpenDesignIcon.jsx` preserves its SVG path/viewBox and original inherited `currentColor` behavior. Full license: `components/open-design/LICENSE.txt` and `open-design-build/LICENSE`. The original application runs on a separate user-owned instance; Hashcod's connector does not replace its interface or backend. `open-design-build/` contains installation helpers and provenance; the build uses immutable upstream source. Upstream skills/templates retain their own licenses. No root NOTICE file exists at the reviewed revision. No affiliation, paid credits or hosted service is implied.

## TwinDesk (Toolbook slot 4-2)
- **TwinDesk** (GNU GPL-3.0, https://github.com/InukaAsith/TwinDesk): the idea of pairing a phone to a computer for remote screen/input control comes from TwinDesk; `TwinDeskTool.jsx`/`TwinDeskIcon.jsx`, `twindesk-lib.php`/`twindesk-api.php`/`twindesk-pair-page.php` and the `twindesk-android/` Kotlin project skeleton are an original implementation against this platform's own pairing protocol and Android APIs — no TwinDesk code is copied or vendored, so the GPL does not apply to any of it. The icon used for this tool was supplied by the platform owner, not taken from TwinDesk's own assets.

## Enviar archivos / Hashcod Send (Toolbook slot 5-2)
- **Watermelon UI** (MIT, Copyright (c) 2026 Watermelon Platform Contributors, https://github.com/WatermelonCorp/watermelon-platform): the upload card with progress (`alert-7`), copy-to-check button (`button-34`), link field with attached copy (`button-15`) and joined segmented code (`split-to-edit`) are re-expressed as plain React + CSS in `HashcodSendTool.jsx` / `hashcod-send-tool.css` (the originals are Tailwind/base-ui; no source file is vendored). MIT permission notice applies to those adapted patterns.
- **Hallmark** (MIT, Together AI, https://github.com/Nutlope/hallmark): its "Floor" rules (tokens for every colour, no `transition: all`, instant focus-visible, reduced-motion fallback, no eyebrows or middle-dot meta strings, phone layout) guided the tool's UI; no Hallmark file is included.
- **assistant-ui** (MIT, https://github.com/assistant-ui/assistant-ui): the received-files layout follows its `MessageAttachments` design (images as filled thumbnail tiles with a name/size swatch, documents as icon rows); re-implemented, no source vendored.
- **Animate UI** (already vendored under `center-empty-state-build/animate-ui/`, see its UPSTREAM.md/LICENSE.md): its Radix `Progress` is used for upload progress and its `Highlight` for the note editor's tab pill.
- **Streamdown** (vercel/streamdown, Apache-2.0) via the vendored **Control UI** Markdown component: renders package notes safely (raw HTML dropped, link and image filtering).
- **Control UI** Markdown code highlighting (already vendored, see `control-ui/` and `highlighting/`): the code viewer reuses its prism-react-renderer + Prism grammar setup and token palette.
- **PDF.js** (pdfjs-dist, Apache-2.0, already the File Vault's engine): the PDF viewer renders through `file-vault-pdf.bundle.js`.
- **tus resumable-upload protocol** (https://tus.io, MIT-licensed spec): the chunk/offset/resume model of `hashcod-send-lib.php` and `hashcod-send/upload.js` follows it; no tus library is bundled.
- The folder-with-arrow icon (`HashcodSendIcon.jsx`) and the viewer/note icons (`hashcod-send/icons.jsx`: escaneo-qr for the code viewer, archivo-pdf for the PDF viewer, editar for the package note) were supplied by the platform owner.


## Floci and Kornia-RS

Hashcod Cloud Services integrates the original Floci UI/API with Hashcod branding and isolated per-account emulator instances. The MIT licenses of Floci UI, Floci AWS, Floci AZ, Floci GCP and Floci CLI are preserved in `services/floci-console/licenses/`. The image preview processor uses the Apache-2.0 Kornia-RS Rust crates; its license is preserved in `services/floci-console/licenses/kornia-Apache-2.0.txt`; native code is in `services/floci-console/thumbnail/`. See `docs/CLOUD_SERVICES.md` and the worker README for pinned versions, deployment boundaries and verification limits.

## Magic UI — DitherField

- Project: https://github.com/magicuidesign/magicui
- Original source: apps/www/registry/magicui/dither-field.tsx
- Adaptation: center-empty-state-build/DitherField.tsx (CSS utility classes replaced to fit Hashcod esbuild).
- Copyright (c) Magic UI
- License: MIT, https://github.com/magicuidesign/magicui/blob/main/LICENSE.md

MIT License

Copyright (c) Magic UI

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

## ChatGPT brand mark on the welcome page

- The inline monochrome mark is used only to identify ChatGPT.
- Source: https://thesvg.org/icon/openai-chatgpt (MIT).
- ChatGPT and OpenAI are trademarks of their respective owner; this use does not imply endorsement.

## FileCodeBox (OpencriptG › Consigna)

- Source: https://github.com/vastsa/FileCodeBox, version 2.9.0, commit `42b2c29ccb56686847d075aebb3ce1893733f7b0`.
- License: GNU Lesser General Public License v3.0 (LGPL-3.0). Full text in `third_party/filecodebox/LICENSE`.
- Copyright its authors. Included **unmodified** in `third_party/filecodebox/`: only its runtime files (`main.py`, `apps/`, `core/`,
  `requirements*.txt` and metadata), copied as they are from that commit. Its tests, docs and deployment files are left out. Complete
  source at the link above; see `third_party/filecodebox/HASHCOD-NOTICE.md`.
- It runs as a separate program (its own Python process, HTTPS on 127.0.0.1 inside the container). The platform talks to it only through
  its HTTP API (`hashcod-consigna-lib.php`) and does not link to it, so it can be replaced with any other FileCodeBox version.

## Apprise (OpencriptG › Avisos)

- Source: https://github.com/caronc/apprise, version 2.3.0, installed from PyPI (`pip install apprise==2.3.0`) into its own venv
  (`/opt/l8-apprise-py`, see the Dockerfile). Not vendored: nothing of it is copied into this repository.
- License: BSD 2-Clause. Copyright (c) 2026, Chris Caron. All rights reserved. The full license text ships with the installed
  package (`apprise-2.3.0.dist-info/licenses/LICENSE`) and is reproduced from there in every image.
- It runs as a separate program: `hashcod-notify-lib.php` starts `scripts/apprise_send.py` in its own Python process and talks to it
  over stdin/stdout. Only encrypted destinations (HTTPS/TLS) are accepted.

## RAGFlow (OpencriptG › MRN, opcional)

- Source: https://github.com/infiniflow/ragflow. License: Apache License 2.0.
- Not included in this repository or in the image: the platform only calls a RAGFlow server's HTTPS API
  (`hashcod-mrn-lib.php`, `/api/v1/datasets`, `/api/v1/datasets/{id}/documents`, `/api/v1/datasets/{id}/chunks`,
  `/api/v1/retrieval`) when `RAGFLOW_URL` (https only) and `RAGFLOW_API_KEY` are set.

## Lobe Icons (AI logos in the platform welcome)

- Source: https://github.com/lobehub/lobe-icons, npm `@lobehub/icons-static-svg` 1.106.0. License: MIT, Copyright (c) LobeHub.
- Monochrome icons copied unmodified to `assets/intro/ai/` (see `assets/intro/ai/NOTICE.md`, with the license text). The names and
  logos are trademarks of their owners and are shown only to name those AI services; this use does not imply endorsement.

## LazaScope (Hashcod Command › `hashcod ver`: revisión del archivo)

- Source: https://github.com/kimineechan/LazaScope (v1.0.1). License: MIT, Copyright (c) 2026 LazaScope contributors.
- `opencriptg-web/internal/filereview/` is derived from its `internal/scripts` (the script signs, the clean-up of words split
  with `^` and `` ` ``, reading UTF-16 text) and from the SHA-256 fingerprint of `internal/files`, translated to Spanish and
  extended (Linux scripts, a program hidden under a document's name). The license text is in
  `opencriptg-web/internal/filereview/LICENSE-LazaScope`. The Windows program itself (WMI, registry, services) is not included.

## superfile (Hashcod Command › visor de `hashcod ver`: solo diseño)

- Source: https://github.com/yorukot/superfile. License: MIT, Copyright (c) 2024 - Yorukot.
- No code is copied: `center-empty-state-build/FileTextViewer.tsx` and `file-command.css` take the layout of its preview and
  metadata panels (rounded borders with the title set into the border, dimmed line numbers, a key/value metadata list).

## jalco-ui (menú «Inicio» › Centro de información; Hashcod Command)

- Source: https://ui.justinlevine.me (jalco-ui, by Justin Levine). License: MIT.
- Ported to plain React + CSS (no Tailwind): `first-screen-branched-menu-build/jalco-ui.tsx` (StatusIndicator, Kbd, Stepper; styles
  in `info-center.css`) and `center-empty-state-build/CodeBlockCommand.tsx` (CodeBlockCommand, used by the file command cards).
  Same anatomy, states and sizes as the originals; Spanish labels; reduced motion respected.
- The account QR card (`first-screen-branched-menu-build/AccountQrCard.tsx`) follows its TipJarQR / TipJarCompact layout.
- The Files terminal pill (`center-empty-state-build/FilesTerminal.tsx`) follows its NpmBadge row and card layouts (npm icon path included).
- The internet speed next to «Inicio» (`first-screen-branched-menu-build/InternetSpeed.tsx`, `internet-speed.css`) ports its
  DownloadSparkline (line/area/bar geometry, endpoint dot, dashed average baseline, emerald/red trend arrow) to plain React + CSS,
  fed with real speed measurements instead of npm downloads.
- The version badge on the start page (`components/platform-intro.js`, `platform-intro.css`) ports its ReleaseBadge (inline «outline»
  variant and «card» layout, tag and calendar icon paths, relative date) to plain JavaScript, with the version history instead of a GitHub link.
- The code editor's file explorer (`first-screen-branched-menu-build/code-editor/FileTree.tsx`) ports its FileTree («colored» icon style:
  13 px rows, 20 px indent per level, rotating chevron, #54aeff folder, per-extension color badges, tree keyboard handling) to plain
  React + CSS, with open-on-click, the current file highlighted and per-folder create/delete actions.

## uqr (QR de cuenta)

- Source: https://github.com/unjs/uqr, npm `uqr` 0.1.2. License: MIT, Copyright (c) Project Nayuki, Copyright (c) 2023 Anthony Fu.
- Bundled into `components/first-screen-branched-menu.bundle.js` to draw the account QR as SVG (as jalco-ui's Tip Jar does).

## Editor de código (debajo de la bitácora)

- **CodeMirror 6** — https://codemirror.net (`codemirror`, `@codemirror/*`, `@lezer/*` from npm, exact versions in
  `first-screen-branched-menu-build/package.json`). License: MIT, Copyright (C) 2018-2021 by Marijn Haverbeke and others.
  Bundled into `components/code-editor/` (built by the Dockerfile).
- **shadcn/ui CodeBlock** — https://ui.shadcn.com. License: MIT, Copyright (c) 2023 shadcn. No code is copied:
  `first-screen-branched-menu-build/CodeEditor.tsx` follows its anatomy (header with file icon and title, ghost icon actions for wrap,
  download and copy, line numbers and highlighted lines) and its sample file.

## Kibo UI Ticker (página de comienzo)

- Source: https://www.kibo-ui.com/components/ticker (Kibo UI, by Hayden Bleasel). License: MIT.
- Ported to plain JavaScript + CSS in `components/platform-intro.js` / `platform-intro.css` (no React on that page): round 28 px icon
  with border, medium-weight symbol, muted price, green change with its 12 px triangle path. The icon is the platform's own `favicon.svg`.
- **Prettier** 3.10.1 — https://prettier.io. License: MIT, Copyright © James Long and contributors. Bundled (standalone + plugins) into
  `components/code-editor/` chunks; formats code in the browser.
- **marked** 18.3.0 — https://marked.js.org. License: MIT, Copyright (c) 2018+ MarkedJS, Copyright (c) 2011-2018 Christopher Jeffrey.
- **DOMPurify** 3.5.0 — https://github.com/cure53/DOMPurify. License: Apache-2.0 OR MPL-2.0 (used under Apache-2.0), Copyright Cure53 and contributors.
- **GitHub mark** (Octicon «mark-github») — https://github.com/primer/octicons. License: MIT, Copyright (c) GitHub Inc. Used only to
  identify the GitHub integration (`code-editor/GitHubPanel.jsx`).
- Language icons of the language picker are the platform's own Hashcod Command icons (`code-editor/language-icons.jsx`) and the same
  Icons8 PNG links used by its blocks.

## Document token counter
- **gpt-tokenizer** 3.4.0 (MIT; Bazyli Brzoska), https://github.com/niieani/gpt-tokenizer — local BPE document token count using `o200k_base`; bundled as a lazy-loaded editor chunk. See package LICENSE for terms.

## LobeHub Icons (barra de IA de la página de comienzo)

- Source: https://github.com/lobehub/lobe-icons, npm `@lobehub/icons-static-svg` 1.107.0. License: MIT, Copyright (c) LobeHub.
- Ten SVG files copied unmodified into `components/ai-orbit/` (claude, chatgpt←openai, gemini, mistral, deepseek, grok, meta, perplexity,
  qwen, copilot) and shown by `components/ai-orbit.js`. Checked to contain only drawing (no scripts, handlers or external links).
- The logos themselves are trademarks of their owners (Anthropic, OpenAI, Google, Mistral AI, DeepSeek, xAI, Meta, Perplexity AI,
  Alibaba Cloud, Microsoft); they are used only to identify each service.

## KokonutUI (chat de IA)

- Source: https://kokonutui.com (github.com/kokonut-labs/kokonutui). License: MIT.
- The AI chat (`first-screen-branched-menu-build/ai-chat/`) adapts the patterns of its AI components — AI Input Selector, AI Model
  Selector, AI Context Meter, AI State Loading, AI Tool Calls, AI Tool Approval, AI Diff Review and AI Inline Citations — to the
  platform's own React + CSS (no Tailwind, no `motion`), with Spanish copy, dark mode and reduced motion. No source file was copied.

## Bergamot translator and the Firefox Translations Spanish → English model

The "Traducir al inglés mientras escribes" button of the MCSI skill-creation Markdown bar runs Mozilla's Bergamot translation engine
in the browser (WebAssembly in a Web Worker). The engine files and the `esen` model are copied/downloaded at build time by
`first-screen-branched-menu-build/build-translator.mjs` and served unmodified from `components/translator/` (not committed).

- Engine: bergamot-translator 0.4.9 (`@browsermt/bergamot-translator`), https://github.com/browsermt/bergamot-translator
- Model: `esen` (model.esen.intgemm.alphas.bin, lex.50.50.esen.s2t.bin, vocab.esen.spm), Project Bergamot / Firefox Translations, https://github.com/mozilla/firefox-translations-models
- Copyright: Mozilla Foundation and the Bergamot project contributors
- License: Mozilla Public License 2.0 (https://mozilla.org/MPL/2.0/); source code available at the links above

## Lucide icons and the Simple Icons Notion logo (Notas)

The Notas tool (`center-empty-state-build/notes/`) draws its icons from Iconify's JSON data — the same data the Icônes explorer
(https://github.com/made-in-common/icones, MIT) shows. `scripts/notes-icons.py` turns the selected icons into typed element trees in
`notes/iconData.ts` (no HTML); nothing from the packages is executed.

- Lucide, via `@iconify-json/lucide` 1.2.168, https://github.com/lucide-icons/lucide — License: ISC. Copyright (c) for portions of
  Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT); all other copyright (c) for Lucide are held by Lucide Contributors 2022.
- Notion logo, via `@iconify-json/simple-icons` 1.2.107 (Simple Icons 16.41.0), https://github.com/simple-icons/simple-icons — License: CC0 1.0.
  "Notion" and its logo are trademarks of Notion Labs, Inc.; it is used only to identify the Notes tool's Notion-style design.

The full icon picker (`notes/iconSets/`, generated by `scripts/notes-icon-sets.py`, which only reads JSON) also uses:

- The complete Lucide set from the same `@iconify-json/lucide` 1.2.168 package (ISC, as above), plus the search tags from
  `lucide-static` 1.84.0 (`tags.json`), https://github.com/lucide-icons/lucide — License: ISC.
- Emoji names, keywords and groups from `emojibase-data` 16.0.3, https://github.com/milesj/emojibase — License: MIT,
  Copyright (c) 2017-2019 Miles Johnson. The names and keywords come from the Unicode CLDR annotations
  (Unicode License v3, Copyright © 1991-2024 Unicode, Inc.).

