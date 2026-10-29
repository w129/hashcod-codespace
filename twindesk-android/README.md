# TwinDesk for Android — foundation

Companion app for the **TwinDesk** Toolbook tool in Hashcod Codespace. Scanning the pairing QR
shown there (`twindesk-pair-page.php`) opens this app, which connects the phone to the account
that generated the code so the platform's web UI can eventually mirror and control it — the way
[InukaAsith/TwinDesk](https://github.com/InukaAsith/TwinDesk) (GPL-3.0) does between two
computers, adapted here into a phone that pairs with a cloud account instead of another local
device.

## What's here (this commit)

- A buildable Gradle/Kotlin project skeleton (`app/build.gradle.kts`, `AndroidManifest.xml`).
- `MainActivity`: reads the pairing code from the App Link the QR opens, and requests the two
  permissions Android requires — **Accessibility** (`Settings.ACTION_ACCESSIBILITY_SETTINGS`) and
  **screen capture** (`MediaProjectionManager`) — each only through Android's own system dialogs.
  Neither can be granted silently; this is the realistic ceiling of "scan a QR to connect."
- `TwinDeskAccessibilityService`: declared and registered, with the gesture-injection shape
  (`dispatchGesture`) a remote-tap handler will use, but it does not act on events yet.

## What's not here yet

1. **Claiming the pairing code.** `MainActivity` reads the code from the link but never calls the
   platform. It needs to `POST /api/twindesk?action=claim` (not implemented server-side either —
   `twindeskPairingStatus()` in `twindesk-lib.php` only ever returns `pending` today) with device
   info, so the web panel's poll sees `connected` and the pairing record can carry a signaling
   channel identity for the next step.
2. **Screen capture → encoding → transport.** `MediaProjection`'s `Surface` needs to feed a
   `MediaCodec` (H.264/VP8) encoder running in a **foreground service**
   (`FOREGROUND_SERVICE_MEDIA_PROJECTION`, already declared in the manifest), whose output reaches
   the browser. The natural fit is **WebRTC** (`org.webrtc:google-webrtc`): the phone and the admin's
   browser tab exchange SDP/ICE through a signaling channel the cloud platform relays (a WebSocket
   or Server-Sent-Events endpoint keyed by the pairing code), then stream peer-to-peer or through a
   TURN relay if the phone is on cellular/behind NAT.
3. **Remote input.** Tap/swipe/key events the platform sends over that same channel get replayed
   through `TwinDeskAccessibilityService.dispatchGesture()` / `performGlobalAction()`. App
   switching, notification reading, clipboard sync, etc. are further `AccessibilityService` /
   `NotificationListenerService` work, each its own Android permission prompt.
4. **A `TwinDeskTool.jsx` receiving side**: today the web panel only shows the QR/code and polls
   status. It needs a `<video>`/WebRTC element and input-forwarding once step 2–3 exist.
5. **Release signing & distribution.** `android:usesCleartextTraffic="false"` and the App Links
   intent filter in the manifest assume a real signed release reachable at
   `https://hashcodcodespace.dev/twindesk/pair/...`; App Links additionally need
   `/.well-known/assetlinks.json` served with this `applicationId`'s signing-certificate
   fingerprint before Android will open the app instead of the browser automatically.
6. **Gradle wrapper.** Not committed (generating it needed a Gradle-distribution download this
   session's network didn't have time for). Opening this folder in Android Studio regenerates it
   automatically; from the CLI, run `gradle wrapper --gradle-version 8.10.2` once SDK/network
   access is available, or install the wrapper via `gradle wrapper` locally.

## Building

Requires the Android SDK (API 35) and a JDK 17+ — neither is installed in the cloud session this
skeleton was written in, so it has not been compiled here. `./gradlew assembleDebug` (once the
wrapper above exists) or opening the project in Android Studio are the two normal paths.
