# Hashcod Command for Android

Full native rebuild of the "Hashcod Command" tool (Hatch: 38 code panes — 6 core editors +
32 extra-language tablets) as a standalone Android app, registered in `app-installer-lib.php`'s
Instalador APK listing. This replaces an earlier WebView-wrapper version of the same app.

## Status: builds; all 38 panes present; not yet run on a real device

`assembleDebug` succeeds, `HatchPanes.ALL` holds all 38 panes (verified by count), and the
committed APK (`dist/hashcod-command-debug.apk`) is served at
`/instalador-apk/descargar?app=hashcod-command`. No physical device or emulator has opened it in
this cloud sandbox — that's the real test still outstanding.

The app opens straight into the 38-pane list — no sign-in screen on launch. Editing, highlighting,
Run, Download and Copy are all local and never touch the network. Only Share calls the real API
and needs a session; without one it just shows that endpoint's own error ("Inicia sesión...")
instead of gating the whole app on startup. `LoginActivity` still exists for whenever that's
needed — nothing currently triggers it automatically.

## Architecture

- **Data**: `HatchPanes.kt` and `LangSyntax.kt` are generated from the web platform's own source
  (`center-empty-state-build/entry.jsx`'s `DEFAULT_*_HATCH_CODE` constants,
  `hatch-extra-languages-data.js`, `hatch-language-syntax.js`) — same 38 panes, same starting
  code, same filenames, same per-language comment/string/keyword/type rules.
- **Highlighting** (`SyntaxHighlighter.kt`): one data-driven regex tokenizer built from each
  language's `LangSyntax` config (comments, strings, keywords, types, numbers), applied as
  `ForegroundColorSpan`s on every text change — the same approach as the web's
  `hatch-language-syntax.js`/`tokenizeToParts`, not 38 hand-written grammars. Not pixel-identical
  to the web's colors, but a real, working highlighter for every pane.
- **Run** (`HatchRunCommand.kt`): generated from `hatch-run-command.js` — the same runnable shell
  command per language (write the code to its filename, then the right interpreter/compiler). The
  web shows it in 4 package-manager tabs; here it's the one representative command in a dialog
  with a copy button.
- **Share**: `HatchShareClient.kt` calls the real `/api/hatch-share` endpoint (same contract as
  `HatchShareDialog.jsx`) — needs Hashcod Pro, exactly like the web version.
- **Download**: `DownloadHelper.kt` writes a pane's code to `MediaStore.Downloads` (API 29+, no
  runtime permission needed), with the user-supplied cloud-download icon on its button.
- **Copy**: `ClipboardManager`, same as every other Android app.

## The one WebView in this app: login

Real account login needs Cloudflare Turnstile, which only works inside a browser context — there
is no clean way to produce a valid token from pure native code without embedding Cloudflare's own
SDK (a whole separate integration). `LoginActivity` loads the platform's real homepage in a
WebView, lets the existing, already-correct login flow run completely unmodified (Turnstile
renders fine, same as any browser), and polls `/api/platform-auth?action=session` from inside the
page until it reports a signed-in session. At that point it imports the cookies the WebView
captured into a native `java.net.CookieManager` (`NetworkClient.importWebViewCookies()`) and hands
off to the fully-native `MainActivity` — nothing past login touches a WebView again.

### Why a native `Origin` header, not spoofed `Sec-Fetch-Site`

router.php's API guards (`mldsaOriginAllowed()`) accept either a same-origin `Origin` header or a
browser-set `Sec-Fetch-Site: same-origin`/`same-site`. The latter is a "forbidden" header real
browsers refuse to let script set — spoofing it from native code would mean deliberately defeating
a security control rather than working within it. `NetworkClient` instead sets
`Origin: https://hashcodcodespace.dev` on every request, which is an ordinary header any HTTP
client is free to set and is exactly what a legitimate same-origin request (browser or this
first-party app) presents.

## What's still missing

- **No real-device test.** Build success and a pane count only.
- **Pro-gating UX is minimal.** A non-Pro account sees a plain "needs Hashcod Pro" screen with a
  retry button, not the richer upsell the web version shows.
- **Highlighting is a generic engine, not per-language grammars** — functional, not
  feature-for-feature identical to a real syntax-aware editor (no bracket matching, no
  autocomplete, no language server).
- **The share dialog has no diff viewer** (the web version's `DiffViewer` showing old vs. new
  code) — just the create/copy-link flow, which is the share feature's actual function.
- **Release signing.** Debug-signed, same as `twindesk-android/`.
