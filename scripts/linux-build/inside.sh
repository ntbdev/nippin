#!/bin/bash
# Runs INSIDE the Linux build container (scripts/build-linux.sh starts it): builds both programs from a copy of
# the mounted source, one --manifest-path per program, and hands the two .so files out with their sha256.
set -euo pipefail
for v in NIPPIN_CONFIG_SOL NIPPIN_CONFIG_USDC NIPPIN_BURN_PROGRAM NIPPIN_DAMM_MIGRATION_CONFIG NIPPIN_APP_FEE_WALLET; do
  [ -n "${!v:-}" ] || { echo "STOP: $v is not set"; exit 2; }
done
SRC="${NIPPIN_SRC:-/src}"; OUT="${NIPPIN_OUT:-/out}"; WORK="${NIPPIN_WORK:-/work}"
[ -f "$SRC/burn-program/Cargo.lock" ] || { echo "STOP: no burn-program under $SRC"; exit 2; }
[ ! -e "$WORK/burn-program" ] || { echo "STOP: $WORK/burn-program exists: the build starts from an empty work folder"; exit 2; }
cargo-build-sbf --version
mkdir -p "$WORK/burn-program" "$OUT"
( cd "$SRC/burn-program" && tar -cf - --exclude=./target . ) | ( cd "$WORK/burn-program" && tar -xf - )
cd "$WORK/burn-program"
export CARGO_TARGET_DIR="$WORK/target"
for p in nippin-burn nippin-registry; do
  cargo-build-sbf --tools-version v1.57 --manifest-path "programs/$p/Cargo.toml" --arch v3
done
cp "$WORK/target/deploy/nippin_burn.so" "$WORK/target/deploy/nippin_registry.so" "$OUT/"
cd "$OUT" && sha256sum nippin_burn.so nippin_registry.so && ls -l nippin_burn.so nippin_registry.so
