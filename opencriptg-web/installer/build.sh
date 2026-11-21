#!/usr/bin/env bash
# Construye el instalador de Windows: OpencriptG-Setup-10.1.0.exe
#   1. Compila la interfaz (TypeScript) y el programa para Windows con icono y versión 10.1.0.
#   2. Empaqueta el programa comprimido (gzip) con su manifiesto SHA-256, la licencia, los avisos y el icono.
#   3. Compila el instalador (subsistema GUI, sin consola) con su propio icono y versión.
# Requisitos: Go 1.23+, tsc y go-winres (go install github.com/tc-hib/go-winres@v0.3.3).
set -euo pipefail
cd "$(dirname "$0")/.."
VER=10.1.0
WINRES=${WINRES:-go-winres}
TSC=${TSC:-tsc}
OUT=${OUT:-dist}
mkdir -p "$OUT" installer/payload

"$TSC" -p tsconfig.json

# recursos de Windows (icono + versión) del programa y del instalador
"$WINRES" simply --arch amd64 --out cmd/desktop/rsrc --icon OpencriptG.ico --manifest cli \
  --product-name "OpencriptG Desktop" --product-version "$VER.0" --file-version "$VER.0" \
  --file-description "OpencriptG Desktop" --copyright "© 2026 Hashcod" --original-filename OpencriptG-Desktop.exe
"$WINRES" simply --arch amd64 --out installer/rsrc --icon OpencriptG.ico --manifest gui \
  --product-name "OpencriptG Desktop" --product-version "$VER.0" --file-version "$VER.0" \
  --file-description "Instalador de OpencriptG Desktop $VER" --copyright "© 2026 Hashcod" --original-filename "OpencriptG-Setup-$VER.exe"

GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o OpencriptG-Desktop.exe ./cmd/desktop

gzip -9 -n -c OpencriptG-Desktop.exe > installer/payload/app.exe.gz
cp OpencriptG.ico installer/payload/OpencriptG.ico
cp web/opencriptg-mark.png installer/payload/mark.png
cp installer/LICENCIA.txt installer/LEEME.txt installer/payload/
cp docs/THIRD-PARTY-NOTICES.md installer/payload/THIRD-PARTY-NOTICES.md
EXE_SHA=$(sha256sum OpencriptG-Desktop.exe | cut -d' ' -f1)
GZ_SHA=$(sha256sum installer/payload/app.exe.gz | cut -d' ' -f1)
EXE_SIZE=$(stat -c %s OpencriptG-Desktop.exe)
printf '{"version":"%s","gzSha256":"%s","exeSha256":"%s","exeSize":%s}\n' "$VER" "$GZ_SHA" "$EXE_SHA" "$EXE_SIZE" > installer/payload/manifest.json

GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags='-s -w -H windowsgui' -o "$OUT/OpencriptG-Setup-$VER.exe" ./installer
( cd "$OUT" && sha256sum "OpencriptG-Setup-$VER.exe" > "OpencriptG-Setup-$VER.exe.sha256" )
echo "OK $OUT/OpencriptG-Setup-$VER.exe"
