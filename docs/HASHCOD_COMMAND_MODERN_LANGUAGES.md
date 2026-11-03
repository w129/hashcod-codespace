# Twenty additional Hashcod Command blocks

The existing code grid now includes Zig, Nim, D, Crystal, V, Odin, Carbon, C3, Hare, Mojo, Hylo, Vale, Pony, Austral, Roc, Gleam, Haxe, ReScript, Red and Janet. These appear before the existing extra-language blocks, preserving the six core editors and the original 32 extras (58 total).

Each profile supplies its own editable example, file extension, lightweight syntax colors and official documentation link. Copy, download and the existing share dialog use the current source. No new brand-logo package or compiler dependency is included; the small monochrome badges identify the language without pretending to be its official logo.

## Source routing

`con.dat { ... }` and `st-net (...)` now route to the six core destinations plus these twenty new blocks. Unknown/shared syntax offers an explicit choice. The detector uses distinctive signatures, not a compiler or proof of language correctness. For example, a Python/Mojo `def main():` header can require a choice. A bare `echo` can be Nim or Shell. Typed Python parameters do not themselves identify Crystal, and a custom JavaScript `Console.log` object does not itself identify ReScript.

`st-net` accepts up to 26 fragments, one per routing destination, within the existing 64 KiB aggregate limit. Separators remain `;` on their own line. Nested Nim block comments and balanced Red brace strings are masked so their internal semicolon lines do not split source. Red caret escapes and comments are respected. Existing strings, templates, triple quotes, comments and regex protections remain. These are bounded editor heuristics, not complete language grammars; review the detected destinations before importing.

The import hook validates all destinations and draft readiness before writing, and uses one overwrite confirmation for a batch. Cancelling preserves every draft, and an intervening draft edit invalidates the whole confirmation. Filtering a batch preserves controlled draft state; “Mostrar todos los bloques” restores the grid.

## Drafts and execution

New-language drafts are scoped to a server-verified user UUID in browser localStorage. Another account does not hydrate that account's drafts. Loopback runtimes with account login disabled use a separate local-device scope. Until identity resolves, inputs are disabled. If identity is unavailable, editing uses an isolated temporary scope and previous account drafts stay hidden until verified again.

An in-memory cache per verified owner preserves unsaved edits through close/reopen, even after a storage write failure or temporary identity outage. Storage errors remain visible and downloading is offered as the way to preserve work beyond the page session. This is browser storage, not cloud synchronization; clearing browser data removes saved copies. Other/core editors retain their existing storage behavior.

Run prepares a source-preserving Bash/WSL command in the existing command widget. It does not execute arbitrary code in the page or on Railway. The user's own matching compiler/runtime must be installed; no package is automatically installed by clicking Run. Commands encode source as base64, use fixed profile filenames and do not interpolate user code into shell syntax. Generated Gleam and ReScript configurations live in explicitly named `hashcod_gleam`/`hashcod_rescript` folders. Gleam can download its standard library when the user runs the command. ReScript uses an explicit CommonJS package boundary so it works inside a parent ESM project. Existing generated commands write their named files: run them in a dedicated working directory.

Carbon is explicitly editor/export-only: Run is disabled with an explanatory title and an official compiler/documentation link. This avoids substituting `cat` or a fabricated runtime for compilation. Roc's example targets the nightly tutorial syntax; preview languages and installed compiler versions may require adjustments.

## Sources and verification

Every profile's `docs` URL links to its official language documentation or repository. These were checked when adding the profiles; the examples are short starter programs, not imported compiler implementations. No new runtime licenses or dependencies are needed.

- `test_modern_languages.cjs`: all 20 profiles, exact source, syntax colors, routing and 20-language batch, command encoding, fixed filename validation, Carbon's explicit limit, Python/JavaScript regressions, Nim/Red delimiter safety and bounded near-limit parsing.
- `test_modern_languages_browser.cjs`: compiled full workspace; all 20 real editors, copy and downloaded bytes, command preparation, `con.dat`, batch overwrite cancellation/application, share registry, reload persistence, account separation, mobile layout, denied storage and identity-outage recovery. APIs are fixtures and no compiler is emulated.
- Existing con.dat grammar/UI/workspace and st-net grammar/runtime/workspace regressions.
- Normal frontend build and JavaScript syntax checks.

The root frontend and rebuilt bundle are canonical for hosted and Windows desktop editions; no separate fork is added. Native Windows installation and the twenty external compiler toolchains were not executed in this session.
