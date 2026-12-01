#!/usr/bin/env bash
# The rehearsal's local validator: a FRESH ledger carrying the mainnet
# copies that rehearsal/fetch-mainnet.mjs wrote — the real DBC, DAMM
# v2, pump AMM, Raydium AMM, Metaplex and Token-2022 programs, the
# Program Metadata program, the Squads v4 program with its
# ProgramConfig, the real USDC and NIPPIN mints, the real NIPPIN pool,
# the SOL/USDC reference pool, the DAMM migration config and the six
# static DAMM v2 configs beside it. Our two programs are NOT loaded
# here: the rehearsal deploys them the way the launch does (`solana
# program deploy`), so the deploy, the upgrade authority and the
# hand-over are rehearsed too.
#
#   bash rehearsal/validator.sh            # starts in the foreground; Ctrl-C stops it
#   LEDGER=/somewhere bash rehearsal/validator.sh
#   SNAPSHOT=/another/folder bash rehearsal/validator.sh    # a snapshot taken with `fetch-mainnet.mjs --dir`
#
# Before anything is loaded, every file of the snapshot is read against the sha256 its manifest pins
# (`fetch-mainnet.mjs --verify`): one changed byte in a pool's vault is another price, and the run would
# print the record's figures no more. The line it prints carries the snapshot's fingerprint.
#
# Needs the Agave tools on PATH (solana-test-validator; the SBF toolchain
# brings them). The ledger is reset on every start: a rehearsal begins
# from the snapshot, never from a previous rehearsal's leftovers.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SNAP="${SNAPSHOT:-$HERE/mainnet}"
LEDGER="${LEDGER:-$HERE/ledger}"
[ -f "$SNAP/manifest.json" ] || { echo "no snapshot in $SNAP: run  node rehearsal/fetch-mainnet.mjs  first"; exit 2; }
SNAP="$(cd "$SNAP" && pwd)"
node "$HERE/fetch-mainnet.mjs" --verify --dir "$SNAP" || { echo "the snapshot is not what its manifest pins: the validator was NOT started"; exit 1; }
command -v solana-test-validator >/dev/null || { echo "solana-test-validator is not on PATH"; exit 2; }

# RPC_PORT (default 8899; the websocket takes the next port) lets a second validator run beside the first
# — the faucet and gossip ports and the dynamic range move with it. The rehearsal scripts follow NEXT_PUBLIC_RPC_URL.
RPC_PORT="${RPC_PORT:-8899}"
# How much history the validator keeps, in shreds. The adversarial run looks its fresh token's migration up 224 slots
# after it. 800,000 is solana-test-validator's own default and kept ten
# minutes at the least; the README's "What is not a copy" has the measurement and what it costs on the disk (5 GB for
# a whole rehearsal). BLOCKSTORE_SHREDS=<n> overrides.
BLOCKSTORE_SHREDS="${BLOCKSTORE_SHREDS:-800000}"
args=(--reset --ledger "$LEDGER" --rpc-port "$RPC_PORT" --faucet-port $((RPC_PORT + 1001)) --gossip-port $((RPC_PORT + 2002))
      --dynamic-port-range "$((RPC_PORT + 3000))-$((RPC_PORT + 3100))" --faucet-sol 100000 --limit-blockstore-size "$BLOCKSTORE_SHREDS" --quiet)
# programs: upgradeable with their real authority where one exists, plain BPF where the program is final
while IFS=$'\t' read -r name id authority; do
  if [ "$authority" = "null" ]; then
    args+=(--bpf-program "$id" "$SNAP/$name.so")
  else
    args+=(--upgradeable-program "$id" "$SNAP/$name.so" "$authority")
  fi
done < <(node -e '
  const m = require(process.argv[1]);
  for (const [name, p] of Object.entries(m.programs)) console.log([name, p.id, p.authority ?? "null"].join("\t"));
' "$SNAP/manifest.json")
# data accounts, byte for byte
while IFS=$'\t' read -r name address; do
  args+=(--account "$address" "$SNAP/$name.json")
done < <(node -e '
  const m = require(process.argv[1]);
  for (const [name, a] of Object.entries({ ...m.accounts, ...(m.synthetic ?? {}) })) console.log([name, a.address].join("\t"));
' "$SNAP/manifest.json")

echo "validator: ledger $LEDGER, snapshot slot $(node -e 'console.log(require(process.argv[1]).slot)' "$SNAP/manifest.json")"
echo "           $(grep -c -- '--upgradeable-program\|--bpf-program' <<< "$(printf '%s\n' "${args[@]}")") programs, $(grep -c -- '--account' <<< "$(printf '%s\n' "${args[@]}")") accounts"
exec solana-test-validator "${args[@]}"
