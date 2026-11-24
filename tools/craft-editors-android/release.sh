#!/usr/bin/env bash
set -euo pipefail
if [[ $# -ne 3 ]]; then
  echo 'Usage: release.sh {wordcraft|gridcraft} UPSTREAM_WEB_ZIP OUTPUT_APK' >&2
  exit 2
fi
app="$1"
archive="$(realpath "$2")"
output="$(realpath -m "$3")"
source_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
sdk="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
tools="${sdk:?Set ANDROID_SDK_ROOT}/build-tools/35.0.1"
platform="$sdk/platforms/android-35/android.jar"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/classes" "$work/dex" "$(dirname "$output")"

PYTHONPATH="$source_dir" python3 - "$app" "$source_dir/../pdfcraft-android/android" "$work" "$archive" <<'PY'
from pathlib import Path
import sys
from build import prepare
prepare(sys.argv[1], *(Path(value) for value in sys.argv[2:]))
PY
"$tools/aapt2" link -I "$platform" --manifest "$work/AndroidManifest.xml" -o "$work/base.apk"
javac --release 8 -classpath "$platform" -d "$work/classes" "$work/MainActivity.java"
jar cf "$work/classes.jar" -C "$work/classes" .
"$tools/d8" --release --min-api 26 --lib "$platform" --output "$work/dex" "$work/classes.jar"

python3 - "$app" "$work" "$archive" <<'PY'
from pathlib import Path
import sys, zipfile
app = sys.argv[1]
work, archive = map(Path, sys.argv[2:])
with zipfile.ZipFile(work / "base.apk", "a") as apk:
    apk.write(work / "dex/classes.dex", "classes.dex", compress_type=zipfile.ZIP_DEFLATED)
    apk.write(work / "android-save.js", "assets/android-save.js", compress_type=zipfile.ZIP_DEFLATED)
    apk.write(archive, f"assets/{app}-web.zip", compress_type=zipfile.ZIP_STORED)
PY
"$tools/zipalign" -f 4 "$work/base.apk" "$work/aligned.apk"
"$tools/apksigner" sign --ks "${CRAFT_SIGNING_KEYSTORE:?Set CRAFT_SIGNING_KEYSTORE}" \
  --ks-key-alias "${CRAFT_SIGNING_ALIAS:?Set CRAFT_SIGNING_ALIAS}" \
  --ks-pass env:CRAFT_SIGNING_PASSWORD --v4-signing-enabled false --out "$output" "$work/aligned.apk"
"$tools/apksigner" verify --verbose "$output"

PYTHONPATH="$source_dir" python3 - "$app" "$output" "$archive" <<'PY'
from pathlib import Path
import json, sys
from build import ROOT, split
app = sys.argv[1]
metadata = split(app, Path(sys.argv[2]), Path(sys.argv[3]))
(ROOT / f"{app}-release.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
PY
