#!/usr/bin/env bash
# Regenera web/univer/ (hoja de cálculo Univer, versión fijada en package-lock.json) sin CDN.
set -euo pipefail
cd "$(dirname "$0")"
npm ci --silent
OUT=../../web/univer
rm -rf "$OUT/c" "$OUT/sheet.js" "$OUT/sheet.css"
./node_modules/.bin/esbuild sheet.js --bundle --splitting --minify --format=esm \
  --define:process.env.NODE_ENV='"production"' --legal-comments=none --target=chrome100 \
  --chunk-names=c/[hash] --outdir="$OUT"
echo "OK $OUT"
