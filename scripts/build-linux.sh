#!/bin/bash
# Builds both programs in a Linux x86_64 container — the bytes docs/binaries.sha records, on any host with Docker
# (a Mac with Apple silicon builds other bytes natively: docs/mainnet-guide.md, Part 1.4).
#
#   export the five NIPPIN_ addresses (the test ids for the witness build, the day's own for the mainnet build), then
#   bash scripts/build-linux.sh <an empty folder for the two .so files>
#
# The container is given the source of burn-program/ read-only, the five addresses and the output folder — no key,
# no wallet, nothing else of the machine. It prints the sha256 of both files; this script prints them again as the
# host reads them.
set -euo pipefail
[ $# = 1 ] || { echo "usage: bash scripts/build-linux.sh <an empty folder for the two .so files>"; exit 2; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$1"; OUT="$(cd "$1" && pwd)"
[ -z "$(ls -A "$OUT")" ] || { echo "STOP: $OUT is not empty"; exit 2; }
for v in NIPPIN_CONFIG_SOL NIPPIN_CONFIG_USDC NIPPIN_BURN_PROGRAM NIPPIN_DAMM_MIGRATION_CONFIG NIPPIN_APP_FEE_WALLET; do
  eval "x=\${$v:-}"; [ -n "$x" ] || { echo "STOP: $v is not exported"; exit 2; }
done
command -v docker >/dev/null 2>&1 || { echo "STOP: docker is not installed or not running"; exit 2; }
docker build --platform linux/amd64 -t nippin-linux-build "$SRC/scripts/linux-build"
docker run --rm --platform linux/amd64 \
  -e NIPPIN_CONFIG_SOL -e NIPPIN_CONFIG_USDC -e NIPPIN_BURN_PROGRAM -e NIPPIN_DAMM_MIGRATION_CONFIG -e NIPPIN_APP_FEE_WALLET \
  -v "$SRC/burn-program:/src/burn-program:ro" -v "$OUT:/out" nippin-linux-build
if command -v shasum >/dev/null 2>&1; then SHACMD='shasum -a 256'; else SHACMD='sha256sum'; fi
echo "as this machine reads them:"
( cd "$OUT" && $SHACMD nippin_burn.so nippin_registry.so )
