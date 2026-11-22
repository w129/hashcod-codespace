#!/bin/sh
# Sign a future source build. No keystore or password belongs in the repository.
set -eu
: "${ANDROID_HOME:?Set the Android SDK directory}"
: "${PDFCRAFT_KEYSTORE:?Set the release keystore path}"
: "${PDFCRAFT_KEY_ALIAS:?Set the signing key alias}"
: "${PDFCRAFT_WEB_ZIP:?Set the verified upstream web ZIP path}"
if [ "$#" != 1 ]; then echo 'Usage: release.sh OUTPUT_APK' >&2; exit 2; fi
source_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
bt="$ANDROID_HOME/build-tools/${ANDROID_BUILD_TOOLS_VERSION:-35.0.0}"
platform="$ANDROID_HOME/platforms/android-35/android.jar"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/classes" "$work/dex"
"$bt/aapt2" compile --dir "$source_dir/res" -o "$work/resources.zip"
"$bt/aapt2" link -I "$platform" --manifest "$source_dir/AndroidManifest.xml" -o "$work/base.apk" "$work/resources.zip"
javac -source 8 -target 8 -bootclasspath "$platform:$bt/core-lambda-stubs.jar" -d "$work/classes" "$source_dir/MainActivity.java"
jar cf "$work/classes.jar" -C "$work/classes" .
"$bt/d8" --min-api 26 --lib "$platform" --output "$work/dex" "$work/classes.jar"
python3 - "$source_dir" "$work" "$PDFCRAFT_WEB_ZIP" <<'PY'
from pathlib import Path
import sys, zipfile
src, work, archive = map(Path, sys.argv[1:])
sys.path.insert(0, str(src.parent))
from build import WEB_SHA256, digest
if digest(archive) != WEB_SHA256:
    raise SystemExit("Unexpected web release SHA-256")
with zipfile.ZipFile(work / "base.apk", "a") as apk:
    apk.write(work / "dex/classes.dex", "classes.dex", compress_type=zipfile.ZIP_DEFLATED)
    apk.write(src / "assets/android-save.js", "assets/android-save.js", compress_type=zipfile.ZIP_DEFLATED)
    apk.write(archive, "assets/pdfcraft-web.zip", compress_type=zipfile.ZIP_STORED)
PY
"$bt/zipalign" -f 4 "$work/base.apk" "$work/aligned.apk"
"$bt/apksigner" sign --ks "$PDFCRAFT_KEYSTORE" --ks-key-alias "$PDFCRAFT_KEY_ALIAS" --v1-signing-enabled false --v4-signing-enabled false --out "$1" "$work/aligned.apk"
"$bt/apksigner" verify --verbose "$1"
