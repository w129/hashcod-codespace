#!/usr/bin/env bash
# Builds the browser engine of Container Network Studio into OUT (default go/dist), served at <jupyter>/cns/:
#   cns.wasm       the official CNI libraries (libcni parser, version table, host-local allocator) compiled to WebAssembly
#   wasm_exec.js   Go's WebAssembly support file, from the same Go toolchain
#   cns.json       manifest: version (hash of the files) for cache busting
# The upstream module is compiled from a temporary VENDORED copy that receives one file (go/wasm-overlay/invoke_os_js.go): libcni's
# invoke package has no js/wasm variant. Nothing in the repository or the module cache is modified.
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-$HERE/go/dist}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cp -r "$HERE/go/." "$WORK/"
rm -rf "$WORK/dist"
cd "$WORK"
go mod vendor
cp wasm-overlay/invoke_os_js.go vendor/github.com/containernetworking/cni/pkg/invoke/os_js.go
GOOS=js GOARCH=wasm go build -mod=vendor -trimpath -ldflags="-s -w" -o "$OUT/cns.wasm" ./cmd/cns-wasm
GR=$(go env GOROOT)
if [ -f "$GR/lib/wasm/wasm_exec.js" ]; then cp "$GR/lib/wasm/wasm_exec.js" "$OUT/"; else cp "$GR/misc/wasm/wasm_exec.js" "$OUT/"; fi
cd "$OUT"
VERSION=$(sha256sum cns.wasm wasm_exec.js | sha256sum | cut -c1-16)
printf '{"version":"%s","files":{"cns.wasm":%s,"wasm_exec.js":%s}}\n' "$VERSION" "$(stat -c%s cns.wasm)" "$(stat -c%s wasm_exec.js)" > cns.json
echo "cns engine $VERSION in $OUT: $(du -sh . | cut -f1)"
