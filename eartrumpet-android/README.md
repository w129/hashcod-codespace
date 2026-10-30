# EarTrumpet for Android

A native Android volume mixer informed by [EarTrumpet](https://github.com/File-New-Project/EarTrumpet)
(the Windows tray app) and registered in `app-installer-lib.php`'s Instalador APK listing. **This is
not a 1:1 port** — Windows and Android expose fundamentally different audio APIs to third-party,
non-system apps, so some of EarTrumpet's features have no real equivalent here. Everything below is
genuinely working against real Android APIs; nothing is a stub or a fake control.

## Status: builds and installs; not yet run on a real device

`assembleDebug` succeeds and the committed APK (`dist/eartrumpet-debug.apk`) is served at
`/instalador-apk/descargar?app=eartrumpet`. No physical device has opened it in this cloud sandbox.

## What's genuinely functional

- **Volumen del sistema**: all 6 Android audio streams (music/media, ringtone, notification, alarm,
  system, voice call) with live sliders and mute, via `AudioManager` — the same streams the system
  Volume panel controls. This is the real equivalent of EarTrumpet's "standalone volume mixer".
- **Por app**: lists other apps' active `MediaSession`s via `MediaSessionManager` once the user
  grants notification access (a normal Settings toggle, not root). Apps with a genuinely independent
  remote volume (`PLAYBACK_TYPE_REMOTE` + `VOLUME_CONTROL_ABSOLUTE` — e.g. casting, some Bluetooth/
  remote-route players) get a real, working per-app slider. Apps that just play on a shared system
  stream (the common case — most apps use `STREAM_MUSIC` directly) are shown read-only, with that
  explained in the UI, instead of faking a slider that would secretly move everyone's media volume.
- **Salida de audio**: a live list of every connected output device (speaker, wired, Bluetooth,
  USB, HDMI). The call/communication device is actually switchable on Android 12+ via
  `AudioManager.setCommunicationDevice()` — the closest real equivalent to Windows' default-device
  switch.

## Why not everything ported

Android's public SDK has **no equivalent of Windows' Core Audio Session API**
(`ISimpleAudioVolume`), which is what lets EarTrumpet enumerate arbitrary running apps and set each
one's own audio-session gain independently. On Android that capability is reserved for the system
itself and apps with root; a sideloaded app cannot get it. Specifically, not built:

- **True per-app volume for every app** (not just remote/cast sessions) — would need root.
- **Multi-channel peak metering of other apps' audio** — Android's `Visualizer` API only sees audio
  this app itself plays, not arbitrary other apps' output, for the same reason as above.
- **Moving an app's playback to another output device from outside that app** — Android has no API
  for one app to re-route another app's media playback; each app would need its own Cast/MediaRoute
  integration. (The communication-device switch above is real, but it's one specific case — calls.)
- **Configurable global hotkeys** — a sideloaded app has no OS-level hotkey hook on Android without
  an always-on Accessibility Service, which felt like the wrong trade-off for this feature.

## Architecture

- No XML layouts — views are built in code, same convention as `hashcod-command-android` and
  `twindesk-android`.
- `StreamSpec.kt` / the "Volumen del sistema" section: `AudioManager` stream IDs, polled every
  400ms and written back with `setStreamVolume`. Dragging a slider suppresses the poll for that row
  so it can't fight the user's thumb.
- `MediaSessionHelper.kt`: wraps `MediaSessionManager`, decides whether a session's volume control
  is actually independent (`isIndependent`), and reads the notification-listener grant via
  `NotificationManagerCompat`.
- `EarTrumpetNotificationListener.kt`: an otherwise-empty `NotificationListenerService` — it exists
  purely so Android has a component to grant access to; this app never reads notification content.
- `OutputDeviceHelper.kt`: `AudioManager.getDevices()` / `setCommunicationDevice()`.
- `MainActivity.kt`: builds and refreshes the three sections.

## What's still missing

- **No real-device test.** Build success only.
- **Release signing.** Debug-signed, same as the other two apps in this project.
