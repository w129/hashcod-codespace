#!/usr/bin/env bash
# Regenera web/vectorcraft/ (VectorCraft web, MIT OR Apache-2.0) sin CDN ni trunk.
# Requisitos: Rust >= 1.95 con el destino wasm32-unknown-unknown y wasm-bindgen-cli 0.2.129.
set -euo pipefail
cd "$(dirname "$0")"
HERE=$PWD; OUT=../../web/vectorcraft; SRC=${VECTORCRAFT_SRC:-$HERE/.vectorcraft-src}
REV=063f55080244009e0e4bf28c24068479089481ac
[ -d "$SRC/.git" ] || git clone https://github.com/storytold/vectorcraft.git "$SRC"
git -C "$SRC" fetch --depth 1 origin "$REV" && git -C "$SRC" checkout -q "$REV"
(cd "$SRC" && cargo build --release --target wasm32-unknown-unknown -p vectorcraft-web)
TMP=$(mktemp -d)
wasm-bindgen --target web --weak-refs --no-typescript --remove-name-section --remove-producers-section \
  --out-dir "$TMP" --out-name vectorcraft-web "$SRC/target/wasm32-unknown-unknown/release/vectorcraft-web.wasm"
mkdir -p "$OUT/licenses"
cp index.html boot.js vc.css "$OUT/"
cp "$TMP/vectorcraft-web.js" "$OUT/" && cp -r "$TMP/snippets" "$OUT/"
gzip -9 -c "$TMP/vectorcraft-web_bg.wasm" > "$OUT/vectorcraft-web_bg.wasm.gz"   # el servidor lo entrega con gzip
cp "$SRC"/{LICENSE-MIT,LICENSE-APACHE,NOTICE,ASSETS.md,ATTRIBUTION.md} "$OUT/licenses/"
echo "OK $OUT (VectorCraft $REV)"
