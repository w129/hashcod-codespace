# NabyScape floating island

> **Retirada de la plataforma (2026-11-27, a petición del dueño).** La isla ya no se monta en la página de inicio (`entry.jsx`). Su código sigue en `center-empty-state-build/nabyscape/` y `tests/e2e/test_nabyscape_core.cjs` prueba su núcleo; `tests/e2e/test_nabyscape_browser.cjs` comprueba ahora que la isla no aparece. Para volver a mostrarla: importar `NabyScapeIsland` en `entry.jsx` y montarla junto a `<WebMCPStatus />`.

The platform includes a top-centered NabyScape browser adaptation, pinned to BillyNabil/nabyscape `7efdbdbe1b1672e8a2fd14366b07ce150530f418`, under MIT. Original copyright/license and the C# source references for the ported algorithms are retained in `third_party/nabyscape/`; the upstream logo is retained locally for provenance. The visible header uses the official Hashcod platform icon geometry from `/favicon.svg`, drawn as a transparent vector (white on the dark theme, contrasting black on the light theme), **Hashcod** in bold and Codespace at normal weight; dark-theme accents are white. See that directory's README for precise provenance.

## User behavior

The compact island expands on click and remains visible while users work in the platform. It is a non-modal `aside` without a backdrop, body-scroll lock, focus trap, or automatic collapse when another field is edited. Drag its grip, use the grip's arrow keys, or choose **Centrar arriba**. It clamps to the viewport and provides compact/hidden modes. Escape inside the island minimizes it without closing an underlying editor. Escape outside continues to belong to the underlying tool. The area occupied by the floating card naturally covers that part of the page; move/minimize it to reach a covered control.

- Music: user-selected local audio playlist, real play/pause/seek/volume/previous/next/stop, and local timed LRC import. Supported codecs depend on the browser. Music continues while the island is minimized or a different tab is used. The UI does not imply control of Spotify, YouTube or other applications. No fake waveform, battery or hardware readings are displayed.
- Lyrics: ported bounded `LyricTiming` parsing, global offsets, multi-stamps, binary lookup and native blank/instrumental break rules. Lyrics render as text. No lyrics API is scraped or queried.
- Focus/timer/stopwatch: separate saved sessions; absolute deadlines recover through hidden tabs, sleep and reload. Completion reports in the island, without blocking alerts or automatically starting another session. A browser wall-clock anchor replaces the Windows-specific steady uptime source for stopwatch recovery.
- Notes/tasks: local per-account storage, Markdown export, task completion/removal. No notes are sent to a server. The limits are 50,000 note characters and 100 tasks of up to 500 characters. Local storage can be cleared or denied by the browser; failures are reported and in-memory editing remains available. Cross-tab edits use the browser's last saved snapshot and are not a collaborative editor.
- Utilities: calendar/clock, explicit tracking-parameter cleanup and copy, and Screen Wake Lock where supported. Wake lock is requested only on the user's explicit click, released on unmount and when the browser revokes it, and depends on the visible tab.
- Settings: black/white theme or light theme, position reset, existing Control IA connector, upstream app link and explicit two-step local-data reset. The IA connector does not add a new chat model or obtain additional privileges.

## Access and resources

The island waits for accepted platform consent, completed welcome and an authenticated UUID from the existing bounded session reader. It unmounts on platform auth/policy locks or changed/unverified account. Account changes remount a distinct state container using `hashcod:nabyscape:v1:<uuid>`. Authentication remains the server's responsibility; local browser storage is not encrypted or a protection from someone who has access to the same browser profile.

Music and lyrics stay in memory in the current tab; reload requires choosing the files again. Blob URLs are revoked on playlist replacement, stop and unmount. Captured audio elements are paused and have their sources removed on unmount so detached elements cannot continue playing after logout/account change. Async LRC loads are ignored after track/account changes. There is no background clipboard capture, microphone use, screen access, provider key input, file upload or new backend endpoint. Only existing same-origin session GETs are required.

The existing production CSP already allows `media-src 'self' blob:`; no CSP, Caddy or API changes were needed. The dock's CSS is scoped, preserves reduced motion, and uses the canonical frontend and assets shared by web and loopback desktop packaging. The original WPF application's native-only features remain available separately from its upstream Windows release; its executable is not installed by Hashcod.

## Verification

`tests/e2e/test_nabyscape_core.cjs` checks countdown recovery/pause/resume, stopwatch, LRC timing/offset/blank markers/limits, links and malformed/local account-scoped snapshots.

`tests/e2e/test_nabyscape_browser.cjs` uses the compiled whole frontend with explicit identity/plan HTTP fixtures and actual Chromium media playback of a generated silent WAV (not a mocked audio engine). It checks seek, playlist transitions, real LRC sync, minimized playback, notes/tasks/export/reload, focus/stopwatch, drag/mobile/light theme, actual simultaneous Hashcod Command editing, account isolation, detached-audio cleanup, auth locks and absence of uploads/new external requests (existing code-pane icon requests are allowlisted). No production AI inference, native Windows installer, hardware mixer or physical mobile device is exercised by those tests.
