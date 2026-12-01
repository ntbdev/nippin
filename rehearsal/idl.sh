#!/usr/bin/env bash
# The IDL step of the launch (docs/launch-checklist.md, step 7), rehearsed against the local validator
# (rehearsal/validator.sh) with both programs already deployed by the rehearsal (the payer is their
# upgrade authority, as the deploy key is on the day).
#
#   1. publish both IDLs with the upgrade authority (exactly the checklist's command), read them back,
#      compare byte for byte, print the accounts (size, rent) and what the payer paid;
#   2. a stranger may NOT write the canonical IDL — the tool refuses him before it sends anything, AND the
#      chain refuses him: a write exported for the authority, the authority's key replaced by his own, signed
#      by him and sent, ends with the Program Metadata program's "Incorrect authority";
#   3. the hand-over of the registry to a real multisig's vault 0 (step 10's command; the snapshot carries the
#      Squads v4 program, `rehearsal/squads.mjs` does what the devices do), and then an IDL change the way
#      step 7's last sentence has it: anyone writes a buffer, hands it to vault 0, ONE transaction is exported
#      for the Squads builder — and the multisig executes exactly that transaction. First with OTHER content
#      (the money program's IDL written as the registry's: a file that differs from what is on the chain, so
#      the read-back shows a replacement). It is the LARGER file: the exported transaction moves the rent of
#      the growth out of vault 0, which holds nothing — the execution is refused, the proposal stays approved,
#      and passes once vault 0 was given the amount. Then the right file back: the account shrinks, the rent
#      it no longer needs goes to vault 0;
#   4. the multisig hands the upgrade authority back to the payer, so the ledger is as it was found and every
#      step of rehearsal/README.md can be run on it again.
#
# Needs: the Agave tools on PATH, `ops/` installed (`npm ci --ignore-scripts` in ops/ — the Program Metadata CLI lives
# there), the two IDL files (burn-program/idl/*.json, or the freshly built target/idl/*.json: IDL=<dir>),
# a trader that holds SOL (the phases leave it funded), a snapshot with the Squads program
# (`node rehearsal/fetch-mainnet.mjs --add` adds it to an older one).
#
#   REHEARSAL_KEYS=~/rehearsal-keys bash rehearsal/idl.sh
#   RPC=http://127.0.0.1:8899 IDL=burn-program/target/idl bash rehearsal/idl.sh
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"; P="$(cd "$HERE/.." && pwd)"; cd "$P"
K="${REHEARSAL_KEYS:?set REHEARSAL_KEYS, the folder with payer.json and trader.json}"
RPC="${RPC:-${NEXT_PUBLIC_RPC_URL:-http://127.0.0.1:8899}}"
IDL="${IDL:-burn-program/idl}"
PM="$P/ops/node_modules/.bin/program-metadata"
[ -x "$PM" ] || { echo "ops/ is not installed: cd ops && npm ci --ignore-scripts"; exit 2; }
case "$RPC" in *:8899|*:8899/) ;; *)
  WS=$(grep -E '^websocket_url:' "$HOME/.config/solana/cli/config.yml" 2>/dev/null | sed -E "s/^websocket_url: *'?([^']*)'?/\1/")
  [ -n "$WS" ] || { echo "RPC is $RPC, not the default port: the Program Metadata CLI needs websocket_url in $HOME/.config/solana/cli/config.yml (e.g. ws://127.0.0.1:<port+1>); it is empty — set it, or run with HOME pointing at a config of your own"; exit 2; } ;;
esac
BURN="${NEXT_PUBLIC_BURN_PROGRAM:?set NEXT_PUBLIC_BURN_PROGRAM, the deployed money program (exported in step 7 of rehearsal/README.md)}"
REG="${NEXT_PUBLIC_REGISTRY_PROGRAM:?set NEXT_PUBLIC_REGISTRY_PROGRAM}"
PAYER=$(solana-keygen pubkey "$K/payer.json"); TRADER=$(solana-keygen pubkey "$K/trader.json")
OUT="${OUT:-$(mktemp -d)}"; mkdir -p "$OUT"
bal() { solana -u "$RPC" balance "$1" | cut -d' ' -f1; }
lamports() { solana -u "$RPC" balance --lamports "$1" 2>/dev/null | cut -d' ' -f1; }
acct() { solana -u "$RPC" account "$1" 2>/dev/null | grep -E "Balance|Length" | tr '\n' ' '; echo; }
len() { solana -u "$RPC" account "$1" 2>/dev/null | grep -oE 'Length: [0-9]+' | cut -d' ' -f2; }
ok=0; bad=0
check() { if [ "$1" = 0 ]; then ok=$((ok+1)); echo "  OK   $2"; else bad=$((bad+1)); echo "  FAIL $2"; fi; }
[ "$(lamports "$TRADER")" -ge 500000000 ] 2>/dev/null || { echo "the trader ($TRADER) holds less than 0.5 SOL: it pays for the buffers here — run the phases first (rehearsal/README.md), or airdrop to it"; exit 2; }
solana -u "$RPC" account SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf 2>/dev/null | grep -q "Executable: true" || { echo "the Squads v4 program is not on this ledger: the snapshot lacks it — node rehearsal/fetch-mainnet.mjs --add, then start the validator again"; exit 2; }
# the multisig of this run (its keys in $OUT/multisig, made by `create`): what the devices do on the day
squads() { node "$P/rehearsal/squads.mjs" "$@" --keys "$OUT/multisig" --rpc "$RPC"; }
executed() { grep -oE '^EXECUTED proposal [0-9]+ by member 2 with vault 0 signing — [1-9A-HJ-NP-Za-km-z]+' "$1" | awk '{ print $NF }'; }
# the stranger's RAW write: the ONE exported transaction of a log, the authority's key (its fee payer) replaced by the
# key of the file given, signed with it and sent without a simulation — prints what the chain made of it
raw_as() { (cd "$P/ops" && node -e '
  const { Connection, Keypair, VersionedTransaction } = require("@solana/web3.js"); const bs58 = require("bs58").default ?? require("bs58"); const fs = require("fs");
  (async () => { const [rpc, log, keyFile, authority] = process.argv.slice(1); const c = new Connection(rpc, "confirmed");
    const lines = fs.readFileSync(log, "utf8").split("\n").filter(l => /^[1-9A-HJ-NP-Za-km-z]{120,}$/.test(l.trim()));
    if (lines.length !== 1) throw new Error(lines.length + " transactions printed, not 1");
    const tx = VersionedTransaction.deserialize(bs58.decode(lines[0].trim())); const k = Keypair.fromSecretKey(new Uint8Array(JSON.parse(fs.readFileSync(keyFile, "utf8"))));
    const keys = tx.message.staticAccountKeys;
    if (keys[0].toBase58() !== authority || tx.message.header.numRequiredSignatures !== 1) throw new Error("the exported transaction is not the authority alone as fee payer and signer");
    if (keys.some(x => x.equals(k.publicKey))) throw new Error("the stranger is in the exported transaction already");
    keys[0] = k.publicKey; tx.message.recentBlockhash = (await c.getLatestBlockhash()).blockhash; tx.signatures = [new Uint8Array(64)]; tx.sign([k]);
    const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true });
    for (let n = 0; n < 75; n++) { const t = await c.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      if (t) { const logs = t.meta.logMessages ?? []; const i = logs.findIndex(l => / failed: /.test(l)); console.log("LANDED err=" + JSON.stringify(t.meta.err) + " :: " + (i < 0 ? "no failure in the log" : logs[i])); return }
      await new Promise(r => setTimeout(r, 400)) }
    console.log("NOT FOUND " + sig) })().catch(e => { console.log("error " + e.message); process.exit(1); });
' "$RPC" "$1" "$2" "$3"); }

echo "IDL rehearsal  rpc $RPC  burn $BURN  registry $REG  files $IDL  out $OUT"
solana -u "$RPC" program show "$BURN" --keypair "$K/payer.json" | grep -q "Authority: $PAYER"; check $? "the payer is the money program's upgrade authority (as the deploy key on the day)"
solana -u "$RPC" account ProgM6JCCvbYkfKqJYHePx4xxSUSqJp7rh8Lyv7nk7S | grep -q "Executable: true"; check $? "the Program Metadata program is on this ledger"

echo "== 1. publish, as step 7"
for p in "$BURN:nippin_burn" "$REG:nippin_registry"; do
  id=${p%%:*}; name=${p##*:}; b0=$(bal "$PAYER")
  "$PM" --rpc "$RPC" --keypair "$K/payer.json" write idl "$id" "$IDL/$name.json" > "$OUT/write-$name.log" 2>&1
  grep -q "\[Success\]" "$OUT/write-$name.log"; check $? "$name: written ($(grep -oE 'metadata: [1-9A-HJ-NP-Za-km-z]+' "$OUT/write-$name.log" | cut -d' ' -f2))"
  meta=$(grep -oE 'metadata: [1-9A-HJ-NP-Za-km-z]+' "$OUT/write-$name.log" | cut -d' ' -f2)
  "$PM" --rpc "$RPC" fetch idl "$id" -o "$OUT/$name.onchain.json" > /dev/null 2>&1
  cmp -s "$OUT/$name.onchain.json" "$IDL/$name.json"; check $? "$name: read back byte-identical to the file"
  echo "       account $meta: $(acct "$meta")       payer paid $(node -e "console.log(($b0-$(bal "$PAYER")).toFixed(6))") SOL (rent + the write transactions)"
done
META=$(grep -oE 'metadata: [1-9A-HJ-NP-Za-km-z]+' "$OUT/write-nippin_registry.log" | cut -d' ' -f2)   # the registry's IDL account

echo "== 2. a stranger cannot write the canonical IDL"
"$PM" --rpc "$RPC" --keypair "$K/trader.json" write idl "$REG" "$IDL/nippin_registry.json" > "$OUT/stranger.log" 2>&1
grep -q "must be the program authority" "$OUT/stranger.log"; check $? "the TOOL refuses him, before anything is sent: '$(grep -oE 'You must be the program authority[^.]*' "$OUT/stranger.log" | head -1)'"
"$PM" --rpc "$RPC" --keypair "$K/trader.json" create-buffer "$IDL/nippin_burn.json" > "$OUT/stranger-buffer.log" 2>&1
SBUF=$(grep -oE 'buffer: [1-9A-HJ-NP-Za-km-z]+' "$OUT/stranger-buffer.log" | cut -d' ' -f2)
"$PM" --rpc "$RPC" --keypair "$K/trader.json" write idl "$REG" --buffer "$SBUF" --close-buffer "$PAYER" --export "$PAYER" --export-encoding base58 > "$OUT/stranger-export.log" 2>&1
raw_as "$OUT/stranger-export.log" "$K/trader.json" "$PAYER" > "$OUT/stranger-raw.log" 2>&1
grep -q '^LANDED err={"InstructionError":\[[0-9]*,"IncorrectAuthority"\]} :: Program ProgM6JCCvbYkfKqJYHePx4xxSUSqJp7rh8Lyv7nk7S failed: ' "$OUT/stranger-raw.log"
check $? "the CHAIN refuses him: his own buffer, a write of the registry's IDL exported for the authority, the authority's key replaced by his, signed by him and sent — $(cut -c1-150 "$OUT/stranger-raw.log")"
"$PM" --rpc "$RPC" fetch idl "$REG" -o "$OUT/nippin_registry.after-stranger.json" > /dev/null 2>&1
cmp -s "$OUT/nippin_registry.after-stranger.json" "$IDL/nippin_registry.json"; check $? "the registry's IDL on chain is still the file"

echo "== 3. the hand-over (step 10), then an IDL change through the multisig"
squads create --payer "$K/payer.json" > "$OUT/multisig-create.log" 2>&1
MS=$(grep '^MULTISIG=' "$OUT/multisig-create.log" | cut -d= -f2); V0=$(grep '^VAULT0=' "$OUT/multisig-create.log" | cut -d= -f2)
[ -n "$MS" ] && [ -n "$V0" ] && [ "$(lamports "$V0")" = 0 ]; check $? "a multisig made by the Squads v4 program of the snapshot (2 of 3): $MS, vault 0 $V0 (holds nothing)"
solana -u "$RPC" program set-upgrade-authority "$REG" --keypair "$K/payer.json" --upgrade-authority "$K/payer.json" --new-upgrade-authority "$V0" --skip-new-upgrade-authority-signer-check > "$OUT/program-handover.log" 2>&1
node ops/squad-check.mjs "$MS" "$REG" --rpc "$RPC" > "$OUT/squad-check.log" 2>&1; r=$?
[ $r = 0 ] && grep -q "upgrade authority: $V0 == vault 0  OK" "$OUT/squad-check.log"; check $? "the registry handed to vault 0 with step 10's command; ops/squad-check.mjs <MULTISIG> <program>: upgrade authority == vault 0, exit 0"
"$PM" --rpc "$RPC" --keypair "$K/payer.json" write idl "$REG" "$IDL/nippin_registry.json" > "$OUT/deploy-key-after.log" 2>&1
grep -q "must be the program authority" "$OUT/deploy-key-after.log"; check $? "after the hand-over the deploy key's own write is refused by the tool"

# one change through the multisig: $1 = a label, $2 = the file whose bytes go into the buffer
propose() {
  "$PM" --rpc "$RPC" --keypair "$K/trader.json" create-buffer "$2" > "$OUT/buffer-$1.log" 2>&1
  BUF=$(grep -oE 'buffer: [1-9A-HJ-NP-Za-km-z]+' "$OUT/buffer-$1.log" | cut -d' ' -f2)
  [ -n "$BUF" ] && grep -q "\[Success\]" "$OUT/buffer-$1.log"; check $? "$1: a stranger's buffer with $(basename "$2") — $BUF ($(acct "$BUF" | tr -s ' '))"
  "$PM" --rpc "$RPC" --keypair "$K/trader.json" set-buffer-authority "$BUF" --new-authority "$V0" > "$OUT/buffer-handover-$1.log" 2>&1
  grep -q "\[Success\]" "$OUT/buffer-handover-$1.log"; check $? "$1: handed to vault 0 (set-buffer-authority --new-authority <VAULT_0>)"
  "$PM" --rpc "$RPC" --keypair "$K/trader.json" write idl "$REG" --buffer "$BUF" --close-buffer "$PAYER" --export "$V0" --export-encoding base58 > "$OUT/export-$1.log" 2>&1
  n=$(grep -c '^\[Transaction #' "$OUT/export-$1.log"); [ "$n" = 1 ]; check $? "$1: exported for vault 0: $n transaction, $(grep -E '^[1-9A-HJ-NP-Za-km-z]{60,}$' "$OUT/export-$1.log" | awk '{ if (length($0)>m) m=length($0) } END { print m }') base58 characters (for the Squads transaction builder)"
}
onchain() { "$PM" --rpc "$RPC" fetch idl "$REG" -o "$OUT/onchain-$1.json" > /dev/null 2>&1; cmp -s "$OUT/onchain-$1.json" "$2"; }

propose other "$IDL/nippin_burn.json"
onchain before-other "$IDL/nippin_registry.json"; check $? "other: nothing was sent by the export — the registry's IDL on chain is still nippin_registry.json"
m0=$(lamports "$META"); l0=$(len "$META")
squads execute --printed "$OUT/export-other.log" > "$OUT/execute-other.log" 2>&1; r=$?
have=$(grep -oE 'insufficient lamports [0-9]+, need [0-9]+' "$OUT/execute-other.log" | awk '{ print $3 }' | tr -d ','); need=$(grep -oE 'insufficient lamports [0-9]+, need [0-9]+' "$OUT/execute-other.log" | awk '{ print $5 }')
[ $r = 1 ] && grep -q "stored as given" "$OUT/execute-other.log" && [ "${need:-0}" -gt 0 ] && [ "$have" = 0 ] && [ "$(lamports "$V0")" = 0 ]
check $? "other, a LARGER file: the multisig stored exactly the exported transaction and approved it; it moves ${need:-?} lamports out of vault 0 into the IDL account (the rent of the growth and of 128 bytes more), vault 0 holds ${have:-?} — the execution is refused (\"insufficient lamports\")"
onchain still "$IDL/nippin_registry.json" && solana -u "$RPC" account "$BUF" > /dev/null 2>&1; check $? "other: nothing changed — the IDL on chain is still nippin_registry.json, the buffer is still there, the proposal stays approved"
solana -u "$RPC" transfer --keypair "$K/payer.json" "$V0" "$(node -e "console.log((${need:-0}/1e9).toFixed(9))")" --allow-unfunded-recipient > "$OUT/fund-vault.log" 2>&1
[ "${need:-0}" -gt 0 ] && [ "$(lamports "$V0")" = "$need" ]; check $? "other: vault 0 given the ${need:-?} lamports"
p0=$(lamports "$PAYER"); buf0=$(lamports "$BUF")
squads again > "$OUT/execute-other-again.log" 2>&1
[ $? = 0 ] && [ -n "$(executed "$OUT/execute-other-again.log")" ]; check $? "other: the SAME proposal executed again (\"Execute\" in the app) — passes now"
! solana -u "$RPC" account "$BUF" > /dev/null 2>&1 && [ "$(($(lamports "$PAYER") - p0))" = "$buf0" ]; check $? "other: the buffer is closed, its $buf0 lamports are at the address --close-buffer named, to the lamport"
onchain other "$IDL/nippin_burn.json"; check $? "other: the registry's IDL on chain is now nippin_burn.json, byte for byte ($(wc -c < "$OUT/onchain-other.json" | tr -d ' ') bytes) — replaced, not merely still there"
m1=$(lamports "$META")
[ "$(lamports "$V0")" = 0 ] && [ "$((m1 - m0))" = "$need" ]; check $? "other: vault 0 paid exactly the $need lamports (it holds 0 again); the IDL account has them ($l0 → $(len "$META") bytes)"

propose back "$IDL/nippin_registry.json"
p0=$(lamports "$PAYER"); buf0=$(lamports "$BUF")
squads execute --printed "$OUT/export-back.log" > "$OUT/execute-back.log" 2>&1
[ $? = 0 ] && grep -q "stored as given" "$OUT/execute-back.log" && [ -n "$(executed "$OUT/execute-back.log")" ]; check $? "back, the SMALLER file: the multisig stored exactly the exported transaction (read back and compared before the approvals) and executed it at once"
! solana -u "$RPC" account "$BUF" > /dev/null 2>&1 && [ "$(($(lamports "$PAYER") - p0))" = "$buf0" ]; check $? "back: the buffer is closed, its $buf0 lamports are at the address --close-buffer named"
onchain back "$IDL/nippin_registry.json"; check $? "back: the registry's IDL on chain is nippin_registry.json again, byte for byte ($(wc -c < "$OUT/onchain-back.json" | tr -d ' ') bytes)"
freed=$((m1 - $(lamports "$META")))
[ "$freed" -gt 0 ] && [ "$(lamports "$V0")" = "$freed" ]; check $? "back: the IDL account shrank to $(len "$META") bytes; the $freed lamports of rent it no longer needs are in vault 0"

echo "== 4. the multisig hands the authority back (the ledger as it was found)"
squads handover --program "$REG" --to "$PAYER" > "$OUT/handback.log" 2>&1
[ $? = 0 ] && solana -u "$RPC" program show "$REG" --keypair "$K/payer.json" | grep -q "Authority: $PAYER"; check $? "the loader's SetAuthority, signed by vault 0 through a proposal: the payer is the registry's upgrade authority again"

echo "IDL rehearsal: $ok OK, $bad FAIL  (logs in $OUT)"
[ "$bad" = 0 ]
