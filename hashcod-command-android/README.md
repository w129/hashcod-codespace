# Hashcod Command for Android

Full native rebuild of the "Hashcod Command" tool (Hatch: 38 code panes — 6 core editors +
32 extra-language tablets) as a standalone Android app, registered in `app-installer-lib.php`'s
Instalador APK listing. This replaces an earlier WebView-wrapper version of the same app.

## Status: 0.2.0 web-matching redesign in source; APK in `dist/` must be rebuilt

The 0.2.0 sources restyle the app to the web Hatch design (below). They have **not** been compiled
yet: the session that wrote them had no Android SDK. `dist/hashcod-command-debug.apk` is still the
0.1.0 build, served at `/instalador-apk/descargar?app=hashcod-command`, until someone runs
`gradle assembleDebug` and copies `app/build/outputs/apk/debug/app-debug.apk` over it. No physical
device or emulator has opened either version yet.

The app opens straight into the 38-pane list — no sign-in screen on launch. Editing, highlighting,
Run, Download and Copy are all local and never touch the network. Only Share calls the real API
and needs a session; without one it just shows that endpoint's own error ("Inicia sesión...")
instead of gating the whole app on startup. `LoginActivity` still exists for whenever that's
needed — nothing currently triggers it automatically.

## Design: same as the web Hatch editor

The app is the web's `#d5HatchCodeEditor` full-screen, built natively (`HatchTheme.kt` holds the
tokens copied from `center-empty-state-build/entry.css` and `code-block-command.css`):

- **Command bar** on top: the same 8 brand marks (Next.js, Cloudflare, GitHub, JavaScript, Java,
  Bash, CSS, Docker) and the CodeBlockCommand box — `shadcn / pnpm / npm / yarn / bun` tabs, Copy, and
  a `$ command` body (`CommandBox.kt`). A pane's Run button adds the `run` tab and jumps to it,
  exactly like the web's `forceActive="run"`.
- **2-column pane grid** (`PaneAdapter.kt`), same order as the web (tsx | java, javascript | html,
  css | python, then the 32 extras), 372dp cells split by 1px `rgba(15,23,42,.10)` rules.
- **Pane header**: 46dp `#f8fafc` bar, 17dp language mark, filename in `#334155`, slate 28dp
  Run / Share / Download / Copy buttons with the `#eef2f7` pressed pill; Copy turns into a check
  for 1.4s. Under 620dp the header goes compact (10sp filename, icon-only Copy) — the web's own
  breakpoint.
- **Editor**: white, monospace with 1.58 line height, `.hatch-token-*` colors. The 6 core panes use
  the web's exact tokenizers (`tokenizeTsx`, `tokenizeJava`, …); the extras use the LangSyntax table.
- **Icons** in `res/drawable-nodpi/hatch_*.png` are rendered from the live web editor (inline SVGs
  and the Icons8 marks), so they are pixel-for-pixel the platform's.

## Architecture

- **Data**: `HatchPanes.kt` and `LangSyntax.kt` are generated from the web platform's own source
  (`center-empty-state-build/entry.jsx`'s `DEFAULT_*_HATCH_CODE` constants,
  `hatch-extra-languages-data.js`, `hatch-language-syntax.js`) — same 38 panes, same starting
  code, same filenames, same per-language comment/string/keyword/type rules.
- **Highlighting** (`SyntaxHighlighter.kt`): the web's own regexes for the 6 core panes, and one
  data-driven tokenizer built from each extra language's `LangSyntax` config — the same approach
  as the web's `hatch-language-syntax.js`. Same `.hatch-token-*` colors as the web.
- **Run** (`HatchRunCommand.kt`): generated from `hatch-run-command.js` — the same runnable shell
  command per language. It lands in the command box's `run` tab, as on the web; the web also fills
  the npm/pnpm/yarn/bun tabs with per-manager variants, the app keeps one representative command.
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
