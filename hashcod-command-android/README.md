# Hashcod Command for Android

A thin WebView wrapper around `https://hashcodcodespace.dev/?hatch=1` — the first entry in
`app-installer-lib.php`'s registry, distributed via the "Instalador APK" Toolbook tool. It opens
straight into the "Hashcod Command" tool (Hatch: the multi-language code editor with its 38 panes).

## Status: builds and installs; confirmed serving real APK bytes through the install page

`assembleDebug` succeeds and the committed APK (`dist/hashcod-command-debug.apk`) is served at
`/instalador-apk/descargar?app=hashcod-command`. Not yet confirmed on a physical device — no
emulator or phone has opened it in this cloud sandbox.

## Why a WebView instead of a native rebuild

Hatch is a large, actively-changing React component (38 code panes, a Python runtime, a shared
diff/run-command bus). Rebuilding that natively would mean maintaining two copies of the same
feature forever. Loading the real page instead means every button works exactly as it does in a
browser, automatically, with zero duplicated logic — the only thing a WebView can't do on its own
is a true file save, which is the one piece this app actually implements.

## The one real native piece: downloading a pane's code to the phone

A WebView's blob `<a download>` click (what `CodePane.downloadCode()` in `entry.jsx` normally
does) silently does nothing without a `DownloadListener` and scoped-storage code on the Android
side — so `MainActivity.kt` injects `window.HashcodCommandApp.downloadCode(filename, code)` as a
JS bridge, and `CodePane` detects its presence (`inHashcodCommandApp` in `entry.jsx`) to swap in
that bridge call (and the user-supplied cloud-download icon) in place of the normal blob download.
The bridge writes to `MediaStore.Downloads` (API 29+, no runtime permission needed) and shows a
Toast with the saved filename.

## Everything else

Cookies, `localStorage`/`sessionStorage`, and JS are all enabled in the WebView, so signing in,
staying signed in, and every other Hatch button (Run, Share, Copy, the plain browser-style
Download for the normal web/desktop experience) work unmodified — because they're the exact same
code path as the website.

## What's still missing

- **No real-device test.** Build success only; no confirmation the WebView actually renders Hatch
  correctly, that cookies persist across app restarts, or that the download bridge produces a
  usable file on a real phone's Downloads app.
- **No offline/error-state polish beyond a basic "reintentar" button.**
- **Release signing.** Debug-signed, same as `twindesk-android/` — fine for sideloading via the
  Instalador APK link, not for a Play Store release.
