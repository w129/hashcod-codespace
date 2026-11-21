#!/usr/bin/env bash
# Compila los motores DVC nativos a WebAssembly y ejecuta sus pruebas (ECC verification-loop).
# Requisitos: Rust (rustup target add wasm32-unknown-unknown), clang ≥ 15 con wasm-ld, gcc.
set -euo pipefail
cd "$(dirname "$0")"
OUT=../web/dvc
mkdir -p "$OUT"
echo "▸ Rust: fmt · clippy -D warnings · test · wasm"
( cd dvc-rust && cargo fmt --check && cargo clippy --all-targets -q -- -D warnings && cargo test -q \
  && cargo build -q --release --target wasm32-unknown-unknown )
cp dvc-rust/target/wasm32-unknown-unknown/release/dvc_rust.wasm "$OUT/dvc_rust.wasm"
echo "▸ C: pruebas nativas (-Wall -Wextra -Werror -pedantic) · wasm"
gcc -std=c99 -O2 -Wall -Wextra -Werror -pedantic -ffp-contract=off -o /tmp/ocg_dvc_test dvc-c/dvc.c dvc-c/dvc_test.c -lm
/tmp/ocg_dvc_test
clang --target=wasm32 -std=c99 -O2 -Wall -Wextra -Werror -ffp-contract=off -nostdlib -fvisibility=hidden \
  -Wl,--no-entry -Wl,--export=dvc_in -Wl,--export=dvc_out -Wl,--export=dvc_max -Wl,--export=dvc_version \
  -Wl,--export=dvc_compute -Wl,--strip-all -o "$OUT/dvc_c.wasm" dvc-c/dvc.c
echo "▸ Rust CEV (RustCrypto): fmt · clippy -D warnings · test · wasm"
( cd cev-rust && cargo fmt --check && cargo clippy --all-targets -q -- -D warnings && cargo test -q \
  && cargo build -q --release --target wasm32-unknown-unknown )
mkdir -p ../web/cev && cp cev-rust/target/wasm32-unknown-unknown/release/cev_rust.wasm ../web/cev/cev_rust.wasm
echo "▸ Python: autopruebas"
python3 -I ../internal/dvc/ocg_dvc.py --selftest
python3 -I ../internal/eoc/ocg_eoc.py --selftest
python3 -I ../internal/cev/ocg_cev.py --selftest
ls -la "$OUT" ../web/cev
echo "▸ Rust CipherLine: fmt · clippy -D warnings · test · wasm"
( cd cipherline-rust && cargo fmt --check && cargo clippy --all-targets -q -- -D warnings && cargo test -q \
  && cargo build -q --release --target wasm32-unknown-unknown )
mkdir -p ../web/cipherline && cp cipherline-rust/target/wasm32-unknown-unknown/release/cipherline_rust.wasm ../web/cipherline/
python3 -I ../internal/cipherline/ocg_cipherline.py --selftest
