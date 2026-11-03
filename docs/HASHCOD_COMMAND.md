# Hashcod Command language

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
