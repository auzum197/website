#!/bin/sh
set -eu
cd "$(dirname "$0")"

if [ -z "${LLVM:-}" ] && command -v brew >/dev/null 2>&1; then
    LLVM=$(brew --prefix llvm)/bin
fi
OUT=../src/assets/address-signatures.wasm

export CC_wasm32_unknown_unknown="${LLVM:+$LLVM/}clang"
export AR_wasm32_unknown_unknown="${LLVM:+$LLVM/}llvm-ar"
export CFLAGS_wasm32_unknown_unknown="-matomics -mbulk-memory"
export RUSTC_BOOTSTRAP=1
export RUSTFLAGS='--cfg getrandom_backend="custom" -C target-feature=+atomics,+bulk-memory,+mutable-globals'

cargo build --release --locked --target wasm32-unknown-unknown -Z build-std=std,panic_abort
wasm-opt -Oz --all-features --strip-debug --strip-producers \
    target/wasm32-unknown-unknown/release/address_signatures.wasm -o "$OUT"
ls -l "$OUT"
