#!/bin/sh
# Hashcod build: DRAWDB_BASE=/apps/drawdb/ sh scripts/build.sh <outDir>   (run from third_party/drawdb after `npm ci`)
set -e
OUT="${1:-dist}"
DRAWDB_BASE="${DRAWDB_BASE:-/apps/drawdb/}" npx vite build --outDir "$OUT" --emptyOutDir
mkdir -p "$OUT/monaco"
cp -r node_modules/monaco-editor/min/vs "$OUT/monaco/vs"
cp LICENSE "$OUT/LICENSE"
