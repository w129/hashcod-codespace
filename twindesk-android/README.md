# TwinDesk for Android

Companion app for the **TwinDesk** Toolbook tool in Hashcod Codespace. Scanning the pairing QR
shown there (`twindesk-pair-page.php`) opens this app, which connects the phone to the account
that generated the code so the platform's web UI can mirror and control it — the way
[InukaAsith/TwinDesk](https://github.com/InukaAsith/TwinDesk) (GPL-3.0) does between two
computers, adapted here into a phone that pairs with a cloud account instead of another local
device. See `THIRD_PARTY_NOTICES.md` in the repo root: no TwinDesk code is copied here.

## Status: builds and installs; App Links wired; not yet tested on a real device

Every piece of the pipeline is implemented — pairing, WebRTC signaling, screen capture, and
remote-tap input — and `assembleDebug` now actually succeeds against
`io.github.webrtc-sdk:android:144.7559.15` with the Android SDK/Gradle toolchain installed in this
session. The resulting APK is committed at `twindesk-android/dist/twindesk-debug.apk` and served at
`/twindesk/app.apk` (`twindesk-download.php`); `twindesk-pair-page.php` offers it directly, and
`/.well-known/assetlinks.json` (in `router.php`) advertises this exact APK's debug-signing
certificate fingerprint so Android opens the installed app automatically when the pairing link is
reopened (App Links) instead of staying in the browser. **Rebuilding this APK with a different
keystore breaks that until `assetlinks.json` is updated to match the new signing certificate** —
get the new fingerprint with `apksigner verify --print-certs <apk>` and paste the SHA-256 (colon
form, uppercase) into the `sha256_cert_fingerprints` array in `router.php`.

What's still unverified: an actual phone has not scanned the QR, installed this APK, granted the
permissions, or completed a live call end-to-end — only the build itself (compilation + packaging)
has been confirmed in this cloud session, which has no physical device or emulator.

## How it fits together

1. **Pairing** (`MainActivity`): reads the pairing code from the App Link the QR opens. The person
   grants Accessibility (`Settings.ACTION_ACCESSIBILITY_SETTINGS`) and screen-capture
   (`MediaProjectionManager`) permissions — each only through Android's own system dialogs, never
   silently — then `SignalingClient.claim()` calls `POST /api/twindesk?action=claim` to get a
   device token, and `ScreenCaptureService` starts as a foreground service with the capture
   permission's result data.
2. **Signaling** (`SignalingClient`, `ScreenCaptureService.pollForOffer`/`answerOffer`): plain
   `HttpURLConnection` + `org.json` polling of `POST/GET /api/twindesk?action=signal[-poll]`,
   matching `twindesk-lib.php`'s protocol exactly — the browser (`TwinDeskTool.jsx`) is always the
   WebRTC offerer (it creates the data channel and a recvonly video transceiver before sending its
   offer), this app only ever answers. No media or input ever passes through that endpoint — only
   the one-time SDP/ICE handshake.
3. **Screen capture → WebRTC** (`ScreenCaptureService`): `ScreenCapturerAndroid` feeds a
   `VideoSource` from the `MediaProjection` result, bound to a `PeerConnection` created with
   `io.github.webrtc-sdk:android:144.7559.15` (the community-maintained libwebrtc Android build —
   Google stopped publishing official builds to Maven). Confirmed to resolve and compile against
   `ScreenCaptureService.kt`'s calls in this session; bump the version only after confirming the new
   one also resolves (Maven Central's CDN has 429'd specific, less-requested versions of this exact
   artifact before — check a few neighboring versions if one fails).
4. **Remote input** (`TwinDeskAccessibilityService`): the browser sends `{"type":"tap","x":0..1,
   "y":0..1}` over the WebRTC data channel; `ScreenCaptureService` scales that to the capture's
   pixel resolution and calls `TwinDeskAccessibilityService.instance?.remoteTap(x, y)`, which
   injects it via `dispatchGesture()`.

## What's genuinely still missing

- **TURN relay.** Signaling only offers Google's public STUN servers (`stun.l.google.com:19302`).
  On a restrictive NAT or across cellular/Wi-Fi where direct peer-to-peer can't be established, the
  call will fail to connect — there is no TURN fallback, and this platform does not run one. Adding
  one (coturn, or a managed TURN provider) is the next real piece of infrastructure this needs.
- **Capture resolution is hardcoded** (`ScreenCaptureService.CAPTURE_WIDTH/HEIGHT`, 720×1280)
  instead of negotiated with the browser or read from the device's actual display metrics.
- **Input is tap-only.** No swipes, long-press, key events, text input, or scroll — `remoteTap()`
  is the one gesture implemented; extending `TwinDeskAccessibilityService` and the data-channel
  message format (`ScreenCaptureService.handleRemoteMessage`) to cover those is mechanical but not
  done.
- **No reconnect/renegotiation handling** beyond `PeerConnection.Observer.onConnectionChange`
  tearing the whole call down on failure; a dropped-then-recovered network path just ends the call
  rather than restarting ICE.
- **No audio, clipboard, notifications, or file transfer** — this is screen-view + tap-control
  only, matching what the Toolbook panel currently renders.
- **Release signing.** The committed APK is debug-signed (Gradle's auto-generated debug keystore
  on the machine that ran this build), not a Play-style release key — fine for sideloading via the
  download link, but rotate to a real release key (and update `assetlinks.json` to match) before
  this goes any wider than that.
- **Gradle wrapper.** Not committed (generating it needed a Gradle-distribution download this
  session's network didn't have time for). Opening this folder in Android Studio regenerates it
  automatically; from the CLI, run `gradle wrapper --gradle-version 8.14.3` once network access
  allows it. Building without it in the meantime: use a system-installed Gradle
  (`gradle assembleDebug`, matching the version above) with `ANDROID_HOME` pointed at an SDK that
  has `platforms;android-35` and `build-tools;35.0.0`.
- **No physical-device test yet.** See the status note above.

## Building

Requires the Android SDK (API 35, build-tools 35.0.0) and a JDK 17+. With those and a system
Gradle installed, from this directory:

```
export ANDROID_HOME=/path/to/android-sdk   # needs platforms;android-35, build-tools;35.0.0
echo "sdk.dir=$ANDROID_HOME" > local.properties   # gitignored; not committed
gradle assembleDebug --no-daemon
```

The APK lands at `app/build/outputs/apk/debug/app-debug.apk`. `gradle.properties`
(`android.useAndroidX=true`) is required and already committed.
