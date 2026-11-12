#!/usr/bin/env bash
# Builds the browser assets of Go Dev Studio into OUT (default engine/dist), served at <jupyter>/godev/:
#   std.types.gz          types of the Go standard library (cmd/stdgen)
#   godev-analysis.wasm   analysis engine (go/types, vet analyzers, gofmt, x/mod, sumdb client)
#   godev-runner.wasm     Yaegi interpreter (run, test, debug)
#   wasm_exec.js          Go's WebAssembly support file, from the same Go toolchain
#   sql-wasm.{js,wasm}    SQLite (sql.js, MIT)
#   pglite/               PostgreSQL (PGlite, Apache-2.0): ES modules, pglite.wasm, pglite.data
#   godev.json            manifest: version (hash of everything above) for cache busting
# NODE_MODULES must contain sql.js and @electric-sql/pglite (the extension's devDependencies).
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-$HERE/engine/dist}
NM=${NODE_MODULES:-$HERE/node_modules}
mkdir -p "$OUT/pglite"
cd "$HERE/engine"
go run ./cmd/stdgen -o "$OUT/std.types.gz"
GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o "$OUT/godev-analysis.wasm" ./cmd/godev-analysis
GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o "$OUT/godev-runner.wasm" ./cmd/godev-runner
GR=$(go env GOROOT)
if [ -f "$GR/lib/wasm/wasm_exec.js" ]; then cp "$GR/lib/wasm/wasm_exec.js" "$OUT/"; else cp "$GR/misc/wasm/wasm_exec.js" "$OUT/"; fi
cp "$NM/sql.js/dist/sql-wasm.js" "$NM/sql.js/dist/sql-wasm.wasm" "$OUT/"
P="$NM/@electric-sql/pglite/dist"
cp "$P"/index.js "$P"/chunk-*.js "$P"/pglite.wasm "$P"/pglite.data "$OUT/pglite/"
if [ -d "$P/fs" ]; then mkdir -p "$OUT/pglite/fs" && find "$P/fs" -maxdepth 1 -name '*.js' -exec cp {} "$OUT/pglite/fs/" \; ; fi
cp "$NM/@electric-sql/pglite/LICENSE" "$OUT/pglite/LICENSE" 2>/dev/null || true
cd "$OUT"
VERSION=$(find . -type f ! -name godev.json | sort | xargs sha256sum | sha256sum | cut -c1-16)
python3 - "$VERSION" <<'PY'
import json, os, sys
files = {}
for root, _, names in os.walk('.'):
    for n in names:
        if n == 'godev.json':
            continue
        p = os.path.join(root, n)[2:]
        files[p] = os.path.getsize(p)
json.dump({"version": sys.argv[1], "files": dict(sorted(files.items()))}, open('godev.json', 'w'), indent=1)
PY
echo "godev assets $VERSION in $OUT: $(du -sh . | cut -f1)"
