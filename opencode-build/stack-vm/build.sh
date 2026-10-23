#!/bin/sh
# Rebuilds vm.wasm from vm.c. Needs clang with a wasm32 target and wasm-ld (both ship with recent LLVM; no
# emscripten, no libc — vm.c is entirely freestanding). vm.wasm is committed alongside vm.c so the platform's
# own Docker build doesn't need a C toolchain; run this and commit the result whenever vm.c changes.
set -eu
cd "$(dirname "$0")"
clang --target=wasm32 -nostdlib -O2 -Wall -Wextra -Werror \
  -fno-builtin -fvisibility=hidden \
  -Wl,--no-entry -Wl,--export=run -Wl,--allow-undefined \
  -o vm.wasm vm.c
echo "built $(pwd)/vm.wasm ($(wc -c < vm.wasm) bytes)"
