# TwinDesk for Android

Companion app for the **TwinDesk** Toolbook tool in Hashcod Codespace. Scanning the pairing QR
shown there (`twindesk-pair-page.php`) opens this app, which connects the phone to the account
that generated the code so the platform's web UI can mirror and control it — the way
[InukaAsith/TwinDesk](https://github.com/InukaAsith/TwinDesk) (GPL-3.0) does between two
computers, adapted here into a phone that pairs with a cloud account instead of another local
device. See `THIRD_PARTY_NOTICES.md` in the repo root: no TwinDesk code is copied here.

## Status: code-complete, build-unverified

Every piece of the pipeline is implemented — pairing, WebRTC signaling, screen capture, and
remote-tap input — but **this cloud session has no Android SDK**, so none of it has been compiled,
linted, or run on a device. Treat the first real `./gradlew assembleDebug` (or opening the project
in Android Studio) as the actual test of this code, not this file. The architecture and call
sequence described below are correct to the best of a careful, API-doc-accurate review; a compiler
and a real device are what's missing to be sure.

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
   `io.github.webrtc-sdk:android` (the community-maintained libwebrtc Android build — Google
   stopped publishing official builds to Maven; **verify this is still the current version before
   building**, unverified in this session).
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
- **Release signing & App Links.** `android:usesCleartextTraffic="false"` and the App Links intent
  filter in the manifest assume a real signed release reachable at
  `https://hashcodcodespace.dev/twindesk/pair/...`; App Links additionally need
  `/.well-known/assetlinks.json` served with this `applicationId`'s signing-certificate
  fingerprint before Android opens the app automatically instead of the browser landing page.
- **Gradle wrapper.** Not committed (generating it needed a Gradle-distribution download this
  session's network didn't have time for). Opening this folder in Android Studio regenerates it
  automatically; from the CLI, run `gradle wrapper --gradle-version 8.10.2` once SDK/network
  access is available.

## Building

Requires the Android SDK (API 35) and a JDK 17+ — neither is installed in the cloud session this
was written in. `./gradlew assembleDebug` (once the wrapper above exists) or opening the project in
Android Studio are the two normal paths. The very first thing to check on a real build: that
`io.github.webrtc-sdk:android:125.6422.07.1` resolves and that its API surface
(`PeerConnection.Observer`, `SdpObserver`, `ScreenCapturerAndroid`, `DataChannel`) still matches
what `ScreenCaptureService.kt` calls — libwebrtc's Android bindings have shifted method signatures
across major versions before.
