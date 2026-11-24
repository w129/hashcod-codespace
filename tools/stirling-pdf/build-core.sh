#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
  echo 'Usage: build-core.sh OUTPUT_DIRECTORY' >&2; exit 2
fi
output=$1
integration=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
revision=588b7992061b52f88c4c0b9ab3509f72b9c43111
archive="$work/source.tar.gz"
curl -fLsS --retry 3 --max-time 180 "https://codeload.github.com/Stirling-Tools/Stirling-PDF/tar.gz/$revision" -o "$archive"
echo "e6d08e17d604e63a93add237d6754742fd3b5164b2b7562037c4fe75a1190b47  $archive" | sha256sum -c -
mkdir -p "$work/source" "$work/excluded" "$output"
tar -xzf "$archive" -C "$work/source" --strip-components=1
cd "$work/source"
mv engine app/proprietary app/saas "$work/excluded/"
for layer in proprietary desktop saas cloud; do
  mv "frontend/src/editor/$layer" "$work/excluded/editor-$layer"
done
mv frontend/src/processor "$work/excluded/processor"
patch -p1 --fuzz=0 < "$integration/stirling-core.patch"
cd frontend
npm ci --ignore-scripts --no-audit --no-fund
VITE_BUILD_FOR_PREVIEW=1 STIRLING_FLAVOR=core VITE_INCLUDE_PORTAL=false UV_THREADPOOL_SIZE=8 NODE_OPTIONS=--max-old-space-size=4096 ./node_modules/.bin/vite build --mode core
test -s dist/index.html
# The upstream JAR serves font gzip siblings directly; plain static hosting needs the original too.
for compressed in dist/fonts/*.ttf.gz; do
  [ -f "$compressed" ] || continue
  font=${compressed%.gz}
  [ -f "$font" ] || gzip -dc "$compressed" > "$font"
done
cp ../LICENSE dist/LICENSE.txt
cp src/assets/3rdPartyLicenses.json dist/3rdPartyLicenses.json
cp "$integration/app-config.json" dist/hashcod-app-config.json
cp "$integration/local-endpoints.json" dist/hashcod-local-endpoints.json
cp -R dist/. "$output/"
