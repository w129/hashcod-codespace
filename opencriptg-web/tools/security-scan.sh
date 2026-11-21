#!/usr/bin/env bash
# Auditoría de seguridad de OpencriptG (todo local salvo la consulta de las bases públicas de vulnerabilidades).
#   1. govulncheck: vulnerabilidades alcanzables en Go y en sus módulos (vuln.go.dev).
#   2. npm audit: dependencias de React y Univer empaquetadas en web/.
#   3. FoxGuard (0sec-labs, MIT/Apache-2.0), si está instalado: reglas de código, secretos y criptografía.
#      Instalación: pipx install foxguard  ·  o  cargo install foxguard
# Escribe los informes en security-report/ y termina con error si hay hallazgos.
set -uo pipefail
cd "$(dirname "$0")/.."
OUT=security-report; mkdir -p "$OUT"; fail=0
echo "== govulncheck"
command -v govulncheck >/dev/null || go install golang.org/x/vuln/cmd/govulncheck@latest
govulncheck ./... | tee "$OUT/govulncheck.txt" || fail=1
for d in tools/react-bundle tools/univer-bundle; do
  echo "== npm audit ($d)"
  (cd "$d" && npm audit --omit=dev) | tee "$OUT/npm-audit-$(basename "$d").txt" || fail=1
done
if command -v foxguard >/dev/null; then
  echo "== FoxGuard"
  foxguard --format sarif cmd internal installer src native > "$OUT/foxguard.sarif" || fail=1
  foxguard secrets . | tee "$OUT/foxguard-secrets.txt" || fail=1
else
  echo "== FoxGuard no está instalado (pipx install foxguard): se omite"
fi
[ "$fail" = 0 ] && echo "OK: sin hallazgos" || echo "HAY HALLAZGOS: revisa $OUT/"
exit "$fail"
