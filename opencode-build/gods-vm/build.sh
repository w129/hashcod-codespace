#!/bin/sh
# Rebuilds gods.wasm from main.go (needs Go 1.21+, github.com/emirpasic/gods/v2 — BSD-2-Clause — fetched via
# `go mod tidy`). gods.wasm and this directory's own copy of wasm_exec.js (vendored verbatim from the Go
# distribution, BSD-style license, see its own header) are committed alongside main.go so the platform's
# Docker build doesn't need a Go toolchain; run this and commit the result whenever main.go changes.
set -eu
cd "$(dirname "$0")"
go mod tidy
GOOS=js GOARCH=wasm go build -o gods.wasm main.go
cp "$(go env GOROOT)/lib/wasm/wasm_exec.js" wasm_exec.js
echo "built $(pwd)/gods.wasm ($(wc -c < gods.wasm) bytes)"
