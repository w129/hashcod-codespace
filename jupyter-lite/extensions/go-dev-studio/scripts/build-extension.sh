#!/usr/bin/env bash
# Rebuilds the prebuilt labextension (committed, like hashcod-formats) in a fresh scratch directory: needs Node and JupyterLab
# 4.5.7's `jupyter labextension` on PATH. Usage: scripts/build-extension.sh <new-scratch-dir>
# The result is in <scratch>/labextension; replace this folder's labextension/ with it.
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
B=${1:?scratch directory}
[ ! -e "$B/package.json" ] || { echo "usa una carpeta nueva" >&2; exit 1; }
mkdir -p "$B"
cp -r "$HERE/package.json" "$HERE/tsconfig.json" "$HERE/LICENSE" "$HERE/src" "$HERE/style" "$HERE/schema" "$B/"
cd "$B" && npm install --no-fund --no-audit && npm run build
echo "labextension en $B/labextension"
