#!/usr/bin/env bash
set -euo pipefail

source_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
output="$(realpath -m "${1:-$source_dir/dist/unlimited-ocr.apk}")"
sdk="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
tools="${sdk:?Set ANDROID_SDK_ROOT to your Android SDK}/build-tools/35.0.1"
android_jar="$sdk/platforms/android-35/android.jar"
build="$(mktemp -d "${TMPDIR:-/tmp}/unlimited-ocr.XXXXXXXX")"
trap 'rm -rf "$build"' EXIT
mkdir -p "$build/classes" "$build/dex" "$build/package/lib/arm64-v8a" "$build/package/assets"
runtime_version=b12651
runtime_sha=db5bea99872af1bbdde729bfc98fb3060dd58af24ae15270af82523992673381

curl -fL --retry 3 --silent --show-error \
  "https://github.com/ggml-org/llama.cpp/releases/download/$runtime_version/llama-$runtime_version-bin-android-arm64.tar.gz" \
  -o "$build/llama.tar.gz"
echo "$runtime_sha  $build/llama.tar.gz" | sha256sum -c -
tar -xzf "$build/llama.tar.gz" -C "$build"
native="$build/package/lib/arm64-v8a"
runtime="$build/llama-$runtime_version"
cp "$runtime/llama-mtmd-cli" "$native/libhashcod-ocr.so"
cp "$runtime"/libllama{,-common}.so "$runtime"/libmtmd.so "$runtime"/libggml{,-base}.so \
  "$runtime"/libggml-cpu-android_armv8.0_1.so "$native/"
cp "$runtime/LICENSE" "$build/package/assets/llama-cpp-LICENSE.txt"
cp "$source_dir/BAIDU-LICENSE" "$build/package/assets/baidu-LICENSE.txt"

javac --release 8 -classpath "$android_jar" -d "$build/classes" "$source_dir/MainActivity.java"
mapfile -d '' classfiles < <(find "$build/classes" -name '*.class' -print0)
"$tools/d8" --release --lib "$android_jar" --min-api 28 --output "$build/dex" "${classfiles[@]}"
cp "$build/dex/classes.dex" "$build/package/"
"$tools/aapt2" link -o "$build/resources.apk" -I "$android_jar" \
  --manifest "$source_dir/AndroidManifest.xml"
cp "$build/resources.apk" "$build/unaligned.apk"
(cd "$build/package" && zip -q -r -n .so "$build/unaligned.apk" classes.dex lib assets)
"$tools/zipalign" -P 16 -f 4 "$build/unaligned.apk" "$build/aligned.apk"
mkdir -p "$(dirname "$output")"
"$tools/apksigner" sign --ks "${OCR_SIGNING_KEYSTORE:?Set OCR_SIGNING_KEYSTORE}" \
  --ks-key-alias "${OCR_SIGNING_ALIAS:?Set OCR_SIGNING_ALIAS}" \
  --ks-pass env:OCR_SIGNING_PASSWORD --v4-signing-enabled false \
  --out "$output" "$build/aligned.apk"
"$tools/apksigner" verify --verbose "$output"
"$tools/aapt2" dump badging "$output" | head -5
