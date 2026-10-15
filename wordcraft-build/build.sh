#!/bin/sh
# Rebuilds wordcraft-build/dist/assets from upstream WordCraft (https://github.com/storytold/wordcraft, MIT OR Apache-2.0) plus ONE patch (patches/hashcod-ui.patch:
# the Hashcod Craft lockup in the title bar, drawn from patches/hashcod-lockup.a8).
# Needs: git, rust + target wasm32-unknown-unknown, wasm-bindgen-cli matching upstream Cargo.lock (0.2.129 for v0.7.0), gzip. ~6 min.
#   sh wordcraft-build/build.sh [tag-or-commit]
set -eu
here=$(cd "$(dirname "$0")" && pwd); work=$(mktemp -d); ref=${1:-main}; REL=rel0712
git clone --depth 1 --branch "$ref" https://github.com/storytold/wordcraft.git "$work/wc" 2>/dev/null || { git clone https://github.com/storytold/wordcraft.git "$work/wc" && git -C "$work/wc" checkout "$ref"; }
mkdir -p "$work/wc/crates/ui-egui/assets" && cp "$here"/patches/hashcod-lockup.a8 "$here"/patches/hashcod-avatar.rgba "$work/wc/crates/ui-egui/assets/"
(cd "$work/wc" && git apply "$here/patches/hashcod-ui.patch" && cargo build --release --target wasm32-unknown-unknown -p wordcraft-web --bin wordcraft-web \
  && wasm-bindgen --target web --weak-refs --no-typescript --out-dir "$work/out" --out-name wordcraft target/wasm32-unknown-unknown/release/wordcraft-web.wasm)
cp "$work/out/wordcraft.js" "$here/dist/assets/wordcraft-$REL.js"
gzip -9 -n -c "$work/out/wordcraft_bg.wasm" > "$here/dist/assets/wordcraft_bg-$REL.wasm.gz"
cp "$work/wc/LICENSE-MIT" "$work/wc/LICENSE-APACHE" "$work/wc/NOTICE" "$here/dist/"
echo "built $(git -C "$work/wc" rev-parse HEAD)"
