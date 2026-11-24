# WordCraft and GridCraft for Android

These are Hashcod Android packages of the official upstream WebAssembly builds:

- [WordCraft 0.18.1](https://github.com/storytold/wordcraft/releases/tag/v0.18.1)
- [GridCraft 0.19.1](https://github.com/storytold/gridcraft/releases/tag/v0.19.1)

The full upstream web ZIP is stored verbatim in each APK, including licenses, attributions and font notices. The apps use the PdfCraft Android WebView wrapper at build time and share its Android document picker and save bridge. Files are opened and exported locally. The Android apps request no network permission. Use Android 8+ with an up-to-date WebView that supports WebGL2 and WebAssembly. The editor UI comes from the upstream web release. Use the editor's PDF export for printable files.

## Reconstruct the signed APKs

```sh
python3 tools/craft-editors-android/build.py wordcraft apk-downloads/wordcraft.apk
python3 tools/craft-editors-android/build.py gridcraft apk-downloads/gridcraft.apk
```

The builder checks the upstream ZIP and reconstructed APK SHA-256. Pass `--web-zip` to reuse a verified local copy of the same archive. Railway and the Windows installer use this builder.

To update an app, change its pin in `build.py`. Use JDK 17, Android platform SDK 35 and Build Tools 35.0.1, and run `release.sh <app> <upstream-web-zip> <output-apk>`. Set `CRAFT_SIGNING_KEYSTORE`, `CRAFT_SIGNING_ALIAS` and `CRAFT_SIGNING_PASSWORD` using the signing key stored by the release owner. The release script updates that app's signed wrapper metadata. Keep signing credentials out of the repository and use the same signing identity for in-place Android updates.
