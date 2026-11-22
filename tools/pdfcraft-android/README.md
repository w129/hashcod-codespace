# PdfCraft for Android

Hashcod's offline Android wrapper packages the official PdfCraft 0.21.1 browser editor, including the OCR worker, models and upstream notices. It runs on Android 8+ with an up-to-date Android System WebView supporting WebAssembly SIMD and WebGL 2. The package ID is `dev.hashcodcodespace.pdfcraft`. The app reads selected files and saves exports through Android's document picker. Its manifest requests no Android permissions.

Run `python3 build.py apk-downloads/pdfcraft.apk` to materialize the existing signed release. The script downloads the official web release, checks its SHA-256, and restores the original APK by surrounding the unchanged upstream ZIP with its signed wrapper bytes. It checks the complete APK digest before replacing the output. For offline builds set `PDFCRAFT_WEB_ZIP` to a local copy of the same upstream archive.

The Android manifest, app icon, Java source and export bridge are under `android/`. To compile a new release from source, use a JDK and Android SDK with API 35 and Build Tools 35. Set the environment variables documented in `android/release.sh` and run `sh android/release.sh output.apk`. An update to an existing installation must be signed with the same private release key. Keep signing credentials in the release owner's private credential storage.
