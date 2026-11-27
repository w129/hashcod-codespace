# Hashcod Command language

## File commands instead of code blocks (27 November 2026)

Hashcod Command no longer opens with fixed code blocks (TSX, JavaScript, CSS, Java, HTML, Python and the 52 extra languages).
It shows the console and, below it, **Comandos de tus archivos**: one `CodeBlockCommand` card per file in Files, with a single
`hashcod` tab, its command and a **Ver en la consola** button. The card appears as soon as the upload finishes
(`FileVault` publishes its list in `file-command-store.js`).

- `hashcod ver "archivo"` looks the file up by its exact name (the newest if two share it), asks for its access code
  (`HashcodFileVaultTotp.preview`, as the preview in Files does) and sends the bytes to `POST /api/hashcod-file-text`. That endpoint
  (`hashcod-file-text.php`) requires a signed-in account, a same-origin request (`Origin` + `X-Requested-With`), an active
  period with tools, at most 20 MB and 30 requests a minute. It runs `hashcod-docmd` (`opencriptg-web/cmd/docmd`, the offline
  converter of OpenCriptG: PDF, Word, Excel, PowerPoint, OpenDocument, EPUB, HTML, RTF, CSV, JSON, XML, text and code) and returns
  Markdown, at most 1 MiB. Nothing is stored: no disk, database or log entry holds the file or its text. The file is never downloaded
  to the computer.
- The console shows the text paged (120 lines a page) with line numbers and a metadata panel (name, format, size, upload date,
  lines, words). The layout follows superfile's preview and metadata panels (MIT, design only). Text is rendered as text, never as HTML.
- **Revisión** (`opencriptg-web/internal/filereview`, derived from LazaScope, MIT): the file's SHA-256 fingerprint, a note when
  its content is a program while its name says otherwise (`factura.pdf` that is a Windows `.exe`, `factura.pdf.exe`), and for
  scripts (`.ps1`, `.bat`, `.vbs`, `.js`, `.py`, `.sh`…) what their commands do in plain words (downloads, runs text as commands,
  changes Defender, deletes backups…). It is a reading, not a verdict: nothing is executed. **Buscar la huella en VirusTotal** opens
  VirusTotal with the fingerprint only, never the file. Programs are not shown as text.
- Code blocks are hidden, not removed: all 58 stay mounted (with `hidden`), so their drafts, the workspace copy and
  `con.dat` / `st-net` keep working. **Mostrar bloques** shows them all; `con.dat`, a restored copy and «Ir al bloque» show the
  blocks they touch; `st-net` shows only its minired blocks. **Cerrar bloques** hides them again without losing any draft.
  A workspace copy always contains all 58 blocks and can restore any of them, hidden or not.
- Enter runs a complete, valid command even while suggestions are open; Tab (or Enter on an incomplete command) completes it.
- Datalab's Marker was evaluated for the conversion and not used: it needs PyTorch models (GPU or several GB of RAM), its code is
  GPL-3.0 and its model weights have their own licence. `docmd` is pure Go, offline and already ships with OpencriptG.

Validation: `node tests/e2e/test_file_commands_browser.cjs` (full bundle in Chromium: cards, run from a card, access code, paging,
metadata, review, disguised program, text never interpreted, cancel, unknown file, autocomplete, mobile, reduced motion),
`node tests/e2e/test_file_text_http.js` (the real endpoint over HTTPS through `router.php` and the compiled converter: session,
same-origin, Word/CSV to Markdown, review, binary/empty rejected, nothing stored) and
`cd opencriptg-web && go test ./internal/filereview`.

## Workspace and agent tools (4 November 2026)

The light interface includes **Espacio de trabajo**, a searchable catalogue of mounted code blocks with modified state, filename and line count. Clicking a row focuses its real editor without altering source. It distinguishes loading drafts, editor-only Carbon and the 26 import destinations from the 58 editing panes.

- `hashcod bloques` lists mounted blocks and their `con.dat` / `st-net` support.
- `hashcod diagnostico` reports draft counts and size. It summarizes the workspace; it is not a compiler or syntax linter.

The typed tools `hashcod_command_inspect`, `hashcod_command_prepare`, `hashcod_command_execute` and `hashcod_command_cancel` use the existing page WebMCP and stdio companion. See `WEBMCP.md` for their flow. Preparing supports the existing 70,000-character envelope and preserves the parser's 64 KiB code limit; ordinary single-line commands retain their existing bound. Invalid input is never truncated into another valid command.

Execution uses the same React handler, history, server permissions and atomic overwrite confirmation as the human UI. Accepted jobs run asynchronously so the client can inspect/cancel/answer an existing confirmation. A revision includes source and language selections, expires on edits/reopening and can be executed once. Identity, pause and modal scope are rechecked after asynchronous verification. Source reads require a human-only, per-opening checkbox and an explicit bounded block request. Metadata omits source and account identifiers.

Validation: `node tests/e2e/test_command_workspace.cjs`, `node tests/e2e/test_command_agent_browser.cjs`, existing Command/con.dat/st-net/modern-language suites and `cd mcp/hashcod-agent && npm test`. Real Chromium tests use fixture HTTP identity/model APIs. They do not mutate production accounts or run native language toolchains. Production JS/CSS are rebuilt from the shared canonical source. External-client login, a production ONNX model and the Windows installer need their own environment checks.

Hashcod Command includes a small domain-specific language in the first pane of its existing code editor. TSX, JavaScript, CSS, Java, HTML and Python panes remain available below it. Existing access rules for the Command button remain unchanged.

## Commands

```text
hashcod ayuda
hashcod abrir "fabrica"
hashcod abrir "OpenDesign"
hashcod estado minired
hashcod predecir rol con ["python", "docker"]
hashcod buscar markdown "infraestructura"
```

- `ayuda` lists the supported syntax and tool names.
- `abrir` selects a known tool. Toolbook tools are opened through their actual buttons, retaining their existing access and usage-recording behavior. Factory and Markdown use dedicated UI events handled by the same guarded workspace. This command opens a tool; it does not create resources or complete that tool's workflow.
- `estado minired` reads `/api/minired/status` for the current authenticated account.
- `predecir rol con [...]` posts only a `skills_usuario` array to `/api/predecir-rol`. It requires a loaded model and valid existing access. A prediction does not assign or change a user's role.
- `buscar markdown` uses the existing PGlite/pgvector browser store, partitioned by verified account UUID. It shows up to 20 titles from at most 100 ranked matches. This remains the existing lexical-vector search, not a new semantic embedding service or cloud document search.

Tool names include `cuaderno`, `diagramas`, `backend`, `drawdb`, `empaquetador`, `agentes`, `bash`, `constructor`, `ocr`, `craft`, `anatomy`, `opencode`, `opendesign`, `twindesk`, `apk`, `diseno`, `openfilm`, `enviar`, `servidores`, `fabrica` and `markdown`. The full displayed labels are accepted inside double quotes too.

## Editing and execution

Validation and suggestions run locally as the user types. Tab/Enter accepts a displayed suggestion; Ctrl/Cmd+Enter or **Ejecutar** executes the explicit command. Up/down retrieves history when suggestions are closed. Examples fill the input without executing. Parameters can be inspected before execution. **Cancelar** aborts pending requests; the history is limited to 20 entries and exists only while that Command window remains mounted. Account changes and expired sessions clear private input/results.

Ordinary `hashcod` inputs accept a single line up to 2048 UTF-16 code units. Quoted arguments and skill arrays use JSON escaping. Searches are nonempty and limited to 500 code units; skill lists accept 1–64 strings of up to 160 code units each. Duplicate trimmed skills are removed. Unknown commands/tools, chained commands and malformed/controlled text are rejected. A quoted search term is always data, even if it resembles code.

## Architecture and boundaries

- `hashcod-command-language.js`: fixed grammar, immutable typed AST (`hashcod.command.v1`), tool allowlist and autocomplete metadata.
- `hashcod-command.js`: fixed operation mapping, bounded responses, account checks and store cleanup. An externally supplied AST cannot select an operation by changing its `id`/`args`: its source is parsed again.
- `HashcodCommandPane.jsx`: explicit execution, cancellation, identity changes and safe text-only result rendering. It neither interprets model output as code nor executes automatically on input changes.
- `entry.jsx`: first-pane integration and validated navigation. Existing tool/API authorization remains authoritative.
- `markdown-store.js`: optional startup AbortSignal terminates the worker if loading/schema initialization is cancelled. Existing callers need no changes.

No new backend endpoint, provider credential, database migration, shell, JavaScript evaluator or automatic write operation is introduced. Existing minired backend authentication, origin checks, plan checks, ownership and rate limits remain in effect. API reads have a 20-second timeout and a 160 KiB response limit. Server diagnostic bodies are not displayed. Search checks the authenticated UUID before opening and after querying; stale results from a changed account are rejected.

## Relation to JetBrains MPS

This implements the agreed first-stage Hashcod language and runtime using native web modules. JetBrains MPS is not installed, embedded or used as the parser; no JetBrains source is copied. A real MPS language/editor/generator would be a separate authoring integration. The browser console must not be described as an installed MPS workbench. Creating minireds, assigning roles and executing arbitrary flows are not supported commands in this version.

## Verification and parity

Focused tests are in `tests/e2e/test_hashcod_command_language.cjs`, `test_hashcod_command_browser.cjs`, and `test_hashcod_command_storage.cjs`. Browser API tests use explicit HTTP fixtures for platform identity/minired responses; storage tests use actual PGlite, IndexedDB and pgvector. They do not claim a real production model was trained or invoked.

Verified for this change: grammar/limits tests; real-module Chromium UI tests (including cancel without duplicate submission, session changes, errors and bounded history); actual PGlite search/account isolation/startup cancellation; `test_hashcod_command_integration.cjs` against the compiled whole workspace (real launch, old code-pane persistence, Toolbook click/RaaS, Markdown opening and mobile dialog); and the existing complete `test_markdown_browser.cjs` persistence/conflict/CSP/export regression. The bundle passed `node --check`. Security review found no critical/high issues. No native Windows installer or live production model inference was run.

Hosted and local desktop builds consume the same canonical source. The desktop payload workflow includes these new modules and generated bundle through its existing broad copy and source-parity check. Native Windows installer execution and production model inference require separate verification. Current local dependency installation used the existing lock's direct versions without changing it; `npm ci` reported pre-existing missing optional platform packages, so local preparation used `npm install --no-package-lock`.


## Code routing with con.dat

```text
con.dat {
const saludo = "Hola";
console.log(saludo);
}
```

`con.dat { ... }` detects syntax locally and sends the exact text between the outer braces to an existing TSX/TypeScript, JavaScript, Java, CSS, HTML or Python code pane. Nested braces, comments and multiline strings remain code data. Enter inserts a newline in this mode; Ctrl/Cmd+Enter or **Ejecutar** imports. The inner source is limited to 64 KiB UTF-8 and the complete input to 66,560 UTF-16 units. Ordinary commands retain their 2048-unit bound.

Detection is heuristic, not compilation. Ambiguous snippets require an explicit destination choice; recognized unsupported languages are rejected. Customized destination drafts require **Reemplazar código** confirmation; **Conservar borrador** cancels. A changed draft or cancelled operation cannot be overwritten by a stale confirmation. Imports do not execute code or send it to an API. HTML imports reset the preview to source before updating content; CSS imports also reset HTML preview. Python imports cancel an existing run. Existing browser draft persistence remains in use.

Implementation: `condat-language.js` parses/detects; the normal runtime reparses source and validates the fixed destination; `useConDatImport.js` applies confirmed writes, and `ConDatConfirmation.jsx` presents the replacement dialog. Browser import history keeps at most 20 bounded sources while mounted. The light theme is retained.

Verification: `test_condat_language.cjs` covers syntax, literal preservation, limits, ambiguity, unsupported syntax and pathological input cost. `test_condat_browser.cjs` uses the real parser/runtime/Pane with an explicit parent callback fixture. `test_condat_integration.cjs` exercises the compiled whole workspace and actual six editor states, overwrite cancellation/confirmation, HTML/CSS preview reset, persistence/reload and mobile. These checks do not execute a Windows installer or validate every possible programming syntax.


## Minired code workspace with st-net

```text
st-net (
import numpy as np

def red(x):
    return np.maximum(x, 0)
;
const skills = ["python", "docker"];
)
```

`st-net (...)` prepares the existing language panes for the code supplied by the user. Place the separator `;` **on its own line** between fragments. Ordinary statement semicolons on code lines remain in that fragment. Semicolons inside strings, template literals, regex literals, docstrings and comments are preserved. A standalone semicolon outside those literals/comments is reserved as the fragment delimiter; move ordinary empty statements onto a code line if needed. This explicit convention avoids guessing where one program ends and another begins.

Each fragment is detected using the same bounded heuristic as `con.dat`. Ambiguous fragments each get a destination selector. Use at most six fragments, one per supported language, and at most 64 KiB UTF-8 for the complete inner source (66,560 UTF-16 units for the complete command). Duplicate destinations, empty fragments and recognized unsupported languages are rejected before any editor changes. Source within each fragment is retained, including whitespace around its separator.

Execution validates every fragment first and prepares the selected panes together. Existing customized drafts trigger one confirmation for the entire batch. Cancel, abort or a draft modified while confirming leaves the batch unapplied. On success, only the corresponding code panes are shown in the minired workspace; **Cerrar bloques** returns to the console and the file cards, keeping every draft. Closing the workspace also resets this temporary filter. HTML/CSS preview and Python run safeguards from `con.dat` apply to batches too.

This command organizes source code; it does not infer a complete neural architecture, install Python dependencies, train a model, produce `minired.onnx` / `metadata.json`, or upload artifacts to the factory. Training and ONNX export remain part of the user's local minired software; the existing factory receives that package. No API or backend endpoint is added.

Verification: `test_stnet_language.cjs` covers parsing, literal/source preservation, separator conventions, limits, duplicate destinations and suggestions. `test_stnet_runtime.cjs` checks source reparsing, fixed destinations, cancellation and absence of network calls. `test_stnet_integration.cjs` runs the compiled full workspace in Chromium against explicit identity/plan fixtures and checks real editor routing, the active-pane filter, show-all, batch confirmation/cancel/stale-draft guard, HTML/CSS preview reset, ambiguous destination choices, persistence after reload, mobile and absence of API writes. Existing `con.dat` grammar/UI/full-workspace and ordinary Hashcod grammar tests remain regression checks. Native Windows installer execution and live model training are not verified by these tests.


## Portable workspace copies (4 November 2026)

«Espacio de trabajo» includes **Descargar copia** and **Restaurar copia**. The human-only controls download a versioned JSON file with the IDs, canonical filenames and exact text of mounted blocks. All 58 editors can be copied/restored, including the 32 legacy language panes; the archive contains no account/session identifiers, AI grants or execution instructions outside the source text. Download works offline. In a filtered minired view, only mounted blocks are exported; show all blocks first for a complete copy. Unavailable restore destinations cause the entire operation to be rejected without partial writes.

Restore requires a verified opening account and fresh checks before staging and confirmation. It always shows a preview/count and requires an explicit human confirmation. Cancel, close, account change or a draft changed during confirmation prevents application. Cancellation remains effective while the async identity check is pending. HTML preview state resets when restoring HTML or CSS; Python execution is cancelled through the existing callback. Reading a copy never executes its source. The archive preview and actions are private to the human UI, preserving the separate AI source-read policy.

Format: `hashcod.command.archive.v1`, `createdAt`, `blocks: [{id, filename, code}]`. Files must be valid UTF-8 JSON, at most 8 MiB serialized, 4 MiB total source, 58 unique known IDs. Recent language drafts retain their existing 64 KiB UTF-8 limit; other blocks allow 256 KiB. Unknown fields, filename changes, non-string IDs, duplicates, control bytes and oversized source are rejected. Empty source, Unicode, CRLF and whitespace are preserved. Copies contain plain source text and should be kept securely. Existing browser persistence behavior is unchanged; legacy panes remain in memory unless downloaded in a copy.

Validation: `tests/e2e/test_workspace_archive.cjs` covers codec boundaries; `test_workspace_archive_browser.cjs` uses the production bundle and real Chromium to verify download/restore of 58 blocks, legacy state, empty source, HTML/CSS preview safety, stale drafts, account/cancel races, malformed UTF-8/paths/sizes, filtered views, source privacy and offline download. Existing con.dat/st-net/modern-language and Command agent regressions are also run. No new dependencies, server routes, native compiler execution or production account mutations are introduced.

Legacy language drafts now also survive `st-net` filtering and «Mostrar todos los bloques» during the same editor opening. Their state lives above filtered panes; stable per-language setters preserve restore validation. Closing/reloading still follows the existing memory-only policy for those legacy panes, so retain a downloaded copy for durable recovery. The archive browser regression reproduces the former reset and verifies preservation after the fix.
