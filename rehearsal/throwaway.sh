#!/usr/bin/env bash
# The throwaway program of the launch checklist's section A.5, rehearsed against the local validator
# (rehearsal/validator.sh) — every command of that section, THROUGH A REAL MULTISIG: the snapshot carries the
# Squads v4 program, `rehearsal/squads.mjs` makes a multisig on this ledger as section A.1 has it and does
# what the three devices do on the day.
#
#   0. the multisig: 2 of 3, created by the real Squads v4 program; `ops/squad-check.mjs` reads it, nothing marked;
#   1. both builds (ops/throwaway/, version 1 and `--features v2`) are the two hashes docs/binaries.sha records;
#   2. version 1 deployed with the payer as its authority (the deploy key on the day); `ops/throwaway.mjs` reads
#      "version 1", and a call ends with the custom error 1;
#   3. the hand-over: the upgrade authority becomes vault 0, `squad-check` says so, the deploy key cannot take it back;
#      `squad-check --sha256 <version 1's hash>` finds the recorded bytes — and still does after a STRANGER has paid for an
#      `extend` of the program's account, which moves the deploy slot and nothing else;
#   4. the upgrade as section A.3 has it: the payer writes a buffer of version 2 and hands it to vault 0, the
#      buffer's dump is the recorded hash, the multisig upgrades (proposed, approved twice, executed — what
#      "Programs → Add upgrade" does); "version 2", a call ends with 2, the buffer's rent is at the spill — and with it
#      the rent of the stranger's 10,240 bytes: this validator has SIMD-0433 active, so the upgrade sets the program's
#      account to the new binary's length (on a chain without it the account keeps its length and nothing comes back;
#      the check holds either way); `squad-check` with version 1's hash now marks the bytes (exit 1), with version 2's
#      it does not;
#   5. the close: `ops/throwaway.mjs --close` refuses the money program, builds the Close for the throwaway, the
#      multisig executes EXACTLY the printed transaction, the program is gone and its rent is at the recipient;
#   6. a Memo by vault 0: `ops/memo-proposal.mjs` prints it, the multisig executes exactly that, the Memo
#      program's own log names vault 0 as the signer, and it cost vault 0 nothing;
#   7. a buffer whose authority is vault 0 (a dropped upgrade's buffer): the deploy key cannot close it, `ops/throwaway.mjs
#      --close-buffer` builds the Close, the multisig executes exactly that, the rent is back to the lamport.
#
# What this cannot show is the devices: who holds which key, and what each screen shows before a signature.
# That is section A.5 itself, on mainnet.
#
# Needs: the Agave tools and cargo-build-sbf on PATH, `ops/` installed (`npm ci --ignore-scripts` in ops/), the rehearsal's payer
# and its deployed money program (step 7 of rehearsal/README.md exports NEXT_PUBLIC_BURN_PROGRAM), a snapshot
# with the Squads program (`node rehearsal/fetch-mainnet.mjs --add` adds it to an older one).
#
#   REHEARSAL_KEYS=~/rehearsal-keys bash rehearsal/throwaway.sh
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"; P="$(cd "$HERE/.." && pwd)"; cd "$P"
K="${REHEARSAL_KEYS:?set REHEARSAL_KEYS, the folder with payer.json}"
RPC="${RPC:-${NEXT_PUBLIC_RPC_URL:-http://127.0.0.1:8899}}"
BURN="${NEXT_PUBLIC_BURN_PROGRAM:?set NEXT_PUBLIC_BURN_PROGRAM, the deployed money program (exported in step 7 of rehearsal/README.md)}"
[ -d "$P/ops/node_modules/@solana/web3.js" ] || { echo "ops/ is not installed: cd ops && npm ci --ignore-scripts"; exit 2; }
command -v cargo-build-sbf >/dev/null || { echo "cargo-build-sbf is not on PATH"; exit 2; }
solana -u "$RPC" account SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf 2>/dev/null | grep -q "Executable: true" || { echo "the Squads v4 program is not on this ledger: the snapshot lacks it — node rehearsal/fetch-mainnet.mjs --add, then start the validator again"; exit 2; }
OUT="${OUT:-$(mktemp -d)}"; mkdir -p "$OUT"
PAYER=$(solana-keygen pubkey "$K/payer.json")
sha() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
lamports() { solana -u "$RPC" balance --lamports "$1" 2>/dev/null | cut -d' ' -f1; }
slot_of() { solana -u "$RPC" program show "$1" --keypair "$K/payer.json" 2>/dev/null | grep -i "Last Deployed In Slot" | grep -oE '[0-9]+$'; }
pd_of() { solana -u "$RPC" program show "$1" --keypair "$K/payer.json" 2>/dev/null | grep -i "ProgramData Address" | grep -oE '[1-9A-HJ-NP-Za-km-z]{32,44}$'; }
ok=0; bad=0
check() { if [ "$1" = 0 ]; then ok=$((ok+1)); echo "  OK   $2"; else bad=$((bad+1)); echo "  FAIL $2"; fi; }
# a call of the program, simulated: prints the custom error it ends with (the throwaway's version). It waits two slots first:
# in the slot of a deploy or an upgrade the loader answers every call with "Unsupported program id" (checklist A.3)
call() { (cd "$P/ops" && node -e '
  const { Connection, PublicKey, Transaction, TransactionInstruction } = require("@solana/web3.js");
  (async () => { const [rpc, prog, payer] = process.argv.slice(1); const c = new Connection(rpc, "confirmed");
    const s0 = await c.getSlot(); while ((await c.getSlot()) < s0 + 2) await new Promise(r => setTimeout(r, 200));
    const tx = new Transaction().add(new TransactionInstruction({ programId: new PublicKey(prog), keys: [], data: Buffer.alloc(0) }));
    tx.feePayer = new PublicKey(payer); tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash;
    const s = await c.simulateTransaction(tx, undefined, false); console.log(JSON.stringify(s.value.err)); })().catch(e => console.log("error " + e.message));
' "$RPC" "$1" "$PAYER"); }
# the multisig of this run (its keys in $OUT/multisig, made by `create`): what the devices do on the day
squads() { node "$P/rehearsal/squads.mjs" "$@" --keys "$OUT/multisig" --rpc "$RPC"; }
executed() { grep -oE '^EXECUTED proposal [0-9]+ by member 2 with vault 0 signing — [1-9A-HJ-NP-Za-km-z]+' "$1" | awk '{ print $NF }'; }

echo "throwaway rehearsal  rpc $RPC  payer $PAYER  out $OUT"

echo "== 0. the multisig, as section A.1"
squads create --payer "$K/payer.json" > "$OUT/multisig-create.log" 2>&1
MS=$(grep '^MULTISIG=' "$OUT/multisig-create.log" | cut -d= -f2); V0=$(grep '^VAULT0=' "$OUT/multisig-create.log" | cut -d= -f2)
[ -n "$MS" ] && [ -n "$V0" ] && grep -q "created by the real Squads v4 program" "$OUT/multisig-create.log"; check $? "created by the Squads v4 program of the snapshot: multisig $MS, vault 0 $V0"
node ops/squad-check.mjs "$MS" --rpc "$RPC" > "$OUT/squad-check.log" 2>&1; r=$?
[ $r = 0 ] && grep -q "threshold        : 2 of 3 voters" "$OUT/squad-check.log" && grep -q "rentCollector    : $V0 == vault 0" "$OUT/squad-check.log" && grep -q "spending limits  : none" "$OUT/squad-check.log" && ! grep -q "CHECK" "$OUT/squad-check.log"
check $? "ops/squad-check.mjs reads it: 2 of 3, autonomous, time lock 0, rent collector = vault 0, no spending limit — nothing marked, exit 0"

echo "== 1. the two builds are the record's"
for v in 1 2; do
  f=""; [ "$v" = 2 ] && f="--features v2"
  (cd ops/throwaway && CARGO_TARGET_DIR="$OUT/v$v" cargo-build-sbf --tools-version v1.57 --arch v3 $f) > "$OUT/build-v$v.log" 2>&1
  h=$(sha "$OUT/v$v/deploy/throwaway.so" 2>/dev/null)
  grep -q "^$h  ~/throwaway-v$v/deploy/throwaway.so" docs/binaries.sha; check $? "version $v: $(wc -c < "$OUT/v$v/deploy/throwaway.so" 2>/dev/null | tr -d ' ') bytes, sha256 $h — the line of docs/binaries.sha"
done

echo "== 2. version 1 deployed, as the deploy key does it"
solana-keygen new --no-bip39-passphrase -s -f -o "$OUT/throwaway-id.json" > /dev/null; PROG=$(solana-keygen pubkey "$OUT/throwaway-id.json")
b0=$(lamports "$PAYER")
solana -u "$RPC" program deploy --keypair "$K/payer.json" --program-id "$OUT/throwaway-id.json" --upgrade-authority "$K/payer.json" "$OUT/v1/deploy/throwaway.so" > "$OUT/deploy.log" 2>&1
check $? "deployed at $PROG; the payer paid $(node -e "console.log((($b0-$(lamports "$PAYER"))/1e9).toFixed(6))") SOL (rent of both accounts and the fees)"
node ops/throwaway.mjs "$PROG" --rpc "$RPC" > "$OUT/read-1.log" 2>&1; r=$?
[ $r = 0 ] && grep -q "the throwaway, version 1" "$OUT/read-1.log" && grep -q "upgrade authority: $PAYER" "$OUT/read-1.log"; check $? "ops/throwaway.mjs reads it: version 1, authority = the payer"
e=$(call "$PROG"); [ "$e" = '{"InstructionError":[0,{"Custom":1}]}' ]; check $? "a call ends with the custom error 1 ($e)"

echo "== 3. the hand-over to vault 0"
solana -u "$RPC" program set-upgrade-authority "$PROG" --keypair "$K/payer.json" --upgrade-authority "$K/payer.json" --new-upgrade-authority "$V0" --skip-new-upgrade-authority-signer-check > "$OUT/handover.log" 2>&1
node ops/squad-check.mjs "$MS" "$PROG" --rpc "$RPC" > "$OUT/squad-check-program.log" 2>&1; r=$?
[ $r = 0 ] && grep -q "upgrade authority: $V0 == vault 0  OK" "$OUT/squad-check-program.log"; check $? "ops/squad-check.mjs <MULTISIG> <T>: upgrade authority == vault 0, exit 0"
solana -u "$RPC" program set-upgrade-authority "$PROG" --keypair "$K/payer.json" --upgrade-authority "$K/payer.json" --new-upgrade-authority "$PAYER" --skip-new-upgrade-authority-signer-check > "$OUT/takeback.log" 2>&1
r=$?
[ $r != 0 ] && grep -q "Incorrect authority provided" "$OUT/takeback.log"; check $? "the deploy key cannot take it back: the loader says \"Incorrect authority provided\""
# the program's bytes against the recorded hash — and a stranger's extend
H1=$(sha "$OUT/v1/deploy/throwaway.so"); H2=$(sha "$OUT/v2/deploy/throwaway.so")
node ops/squad-check.mjs "$MS" "$PROG" --sha256 "$H1" --rpc "$RPC" > "$OUT/squad-check-bytes-1.log" 2>&1; r=$?
[ $r = 0 ] && grep -q "program bytes    : sha256 $H1 over the first 544 bytes == recorded  OK" "$OUT/squad-check-bytes-1.log"; check $? "ops/squad-check.mjs <MULTISIG> <T> --sha256 <version 1's hash>: the bytes on the chain are the recorded file, exit 0"
slot0=$(slot_of "$PROG")
solana-keygen new --no-bip39-passphrase -s -f -o "$OUT/stranger.json" > /dev/null; STRANGER=$(solana-keygen pubkey "$OUT/stranger.json")
solana -u "$RPC" transfer --keypair "$K/payer.json" "$STRANGER" 1 --allow-unfunded-recipient > /dev/null 2>&1
solana -u "$RPC" program extend "$PROG" 10240 --keypair "$OUT/stranger.json" > "$OUT/extend.log" 2>&1; r=$?
slot1=$(slot_of "$PROG")
[ $r = 0 ] && [ -n "$slot0" ] && [ -n "$slot1" ] && [ "$slot1" != "$slot0" ]; check $? "a STRANGER (a key with no right over the program) extended its account by 10,240 bytes: accepted, and the deploy slot moved ($slot0 → $slot1)"
node ops/squad-check.mjs "$MS" "$PROG" --sha256 "$H1" --rpc "$RPC" > "$OUT/squad-check-bytes-2.log" 2>&1; r=$?
[ $r = 0 ] && grep -q "== recorded  OK" "$OUT/squad-check-bytes-2.log" && grep -q "10,240 zero bytes behind them" "$OUT/squad-check-bytes-2.log" && grep -q "upgrade authority: $V0 == vault 0  OK" "$OUT/squad-check-bytes-2.log"
check $? "squad-check after it: STILL the recorded bytes, 10,240 zero bytes behind them, the authority still vault 0 — exit 0 (a new slot alone is nobody's redeploy)"

echo "== 4. the upgrade, as section A.3 — through the multisig"
solana -u "$RPC" program write-buffer --keypair "$K/payer.json" --buffer-authority "$K/payer.json" "$OUT/v2/deploy/throwaway.so" > "$OUT/buffer.log" 2>&1
BUF=$(grep -oE 'Buffer: [1-9A-HJ-NP-Za-km-z]+' "$OUT/buffer.log" | cut -d' ' -f2)
[ -n "$BUF" ]; check $? "the payer wrote version 2 into a buffer ($BUF)"
solana -u "$RPC" program set-buffer-authority "$BUF" --keypair "$K/payer.json" --buffer-authority "$K/payer.json" --new-buffer-authority "$V0" > "$OUT/buffer-handover.log" 2>&1
check $? "the buffer handed to vault 0 (set-buffer-authority --new-buffer-authority <VAULT_0>)"
solana -u "$RPC" program dump "$BUF" "$OUT/buffer-dump.so" > /dev/null 2>&1
grep -q "^$(sha "$OUT/buffer-dump.so")  ~/throwaway-v2/deploy/throwaway.so" docs/binaries.sha; check $? "the buffer's dump is the recorded hash of version 2 (the check before approving)"
buf0=$(lamports "$BUF"); s0=$(lamports "$PAYER"); PD4=$(pd_of "$PROG"); x0=$(lamports "$PD4")
squads upgrade --program "$PROG" --buffer "$BUF" --spill "$PAYER" > "$OUT/upgrade.log" 2>&1
[ $? = 0 ] && [ -n "$(executed "$OUT/upgrade.log")" ]; check $? "the multisig upgraded: the loader's Upgrade stored, proposed by member 1, approved by members 1 and 2, executed by member 2 — vault 0 signed, holding $(lamports "$V0") lamports"
# what the program's account gave back: with SIMD-0433 (this validator) the upgrade sets it to the new binary's length, so the
# stranger's 10,240 bytes are gone again and their rent goes to the spill; without it the account keeps its length and this is 0
x1=$(lamports "$PD4"); back=$((x0 - x1))
if [ "$back" -gt 0 ]; then gave="and the $back lamports the program's account gave back (the upgrade set it to the new binary's length — SIMD-0433, active here — so the stranger's 10,240 bytes are gone again)"; else gave="and nothing from the program's account, which kept its length (a chain without SIMD-0433)"; fi
! solana -u "$RPC" account "$BUF" > /dev/null 2>&1 && [ -n "$PD4" ] && [ -n "$x0" ] && [ -n "$x1" ] && [ "$(($(lamports "$PAYER") - s0))" = "$((buf0 + back))" ]; check $? "the buffer is consumed; the spill (the deploy wallet) received its $buf0 lamports $gave, to the lamport"
node ops/throwaway.mjs "$PROG" --rpc "$RPC" > "$OUT/read-3.log" 2>&1; grep -q "the throwaway, version 2" "$OUT/read-3.log"; check $? "ops/throwaway.mjs reads version 2"
e=$(call "$PROG"); [ "$e" = '{"InstructionError":[0,{"Custom":2}]}' ]; check $? "a call ends with the custom error 2 ($e)"
node ops/squad-check.mjs "$MS" "$PROG" --sha256 "$H1" --rpc "$RPC" > "$OUT/squad-check-bytes-3.log" 2>&1; r1=$?
node ops/squad-check.mjs "$MS" "$PROG" --sha256 "$H2" --rpc "$RPC" > "$OUT/squad-check-bytes-4.log" 2>&1; r2=$?
[ $r1 = 1 ] && grep -q "program bytes    :.*<<<<< CHECK" "$OUT/squad-check-bytes-3.log" && [ $r2 = 0 ] && grep -q "== recorded  OK" "$OUT/squad-check-bytes-4.log"
check $? "squad-check after the upgrade: against version 1's hash the bytes are MARKED, exit 1 (other bytes — that is a redeploy); against version 2's they are the recorded ones, exit 0"

echo "== 5. the close — through the multisig, exactly as printed"
node ops/throwaway.mjs "$BURN" --close --to "$PAYER" --rpc "$RPC" > "$OUT/close-money.log" 2>&1; r=$?
[ $r = 1 ] && grep -q "NOT the throwaway" "$OUT/close-money.log" && ! grep -qE '^[1-9A-HJ-NP-Za-km-z]{120,}$' "$OUT/close-money.log"; check $? "pointed at the money program: \"NOT the throwaway\", exit 1, nothing built"
PD=$(grep -oE 'programData      : [1-9A-HJ-NP-Za-km-z]+' "$OUT/read-3.log" | awk '{print $3}'); pd0=$(lamports "$PD"); t0=$(lamports "$PAYER")
node ops/throwaway.mjs "$PROG" --close --to "$PAYER" --rpc "$RPC" > "$OUT/close.log" 2>&1
[ $? = 0 ] && grep -q "the authority holds no SOL" "$OUT/close.log"; check $? "the Close built for the throwaway: simulated clean with the recipient as the simulation's fee payer (vault 0 holds nothing), one transaction printed ($(grep -E '^[1-9A-HJ-NP-Za-km-z]{120,}$' "$OUT/close.log" | awk '{ print length($0) }') base58 characters)"
solana -u "$RPC" account "$PD" > /dev/null 2>&1; check $? "nothing was sent by the tool: the ProgramData is still there ($pd0 lamports)"
squads execute --printed "$OUT/close.log" > "$OUT/close-execute.log" 2>&1
[ $? = 0 ] && grep -q "stored as given (1 instruction: BPFLoaderUpgradeab1e11111111111111111111111)" "$OUT/close-execute.log" && [ -n "$(executed "$OUT/close-execute.log")" ]; check $? "the multisig stored exactly the printed transaction (read back and compared before the approvals) and executed it"
! solana -u "$RPC" account "$PD" > /dev/null 2>&1; check $? "the ProgramData is gone"
[ "$(($(lamports "$PAYER") - t0))" = "$pd0" ]; check $? "its $pd0 lamports are at the recipient, to the lamport"
node ops/throwaway.mjs "$PROG" --rpc "$RPC" > "$OUT/read-4.log" 2>&1; r=$?
[ $r = 1 ] && grep -q "CLOSED already" "$OUT/read-4.log"; check $? "ops/throwaway.mjs reads it as closed; the program's own account stays ($(lamports "$PROG") lamports, for ever)"
solana -u "$RPC" program deploy --keypair "$K/payer.json" --program-id "$OUT/throwaway-id.json" "$OUT/v1/deploy/throwaway.so" > "$OUT/redeploy.log" 2>&1
r=$?
[ $r != 0 ] && grep -q "has been closed, use a new Program Id" "$OUT/redeploy.log"; check $? "and the address cannot be deployed to again: \"has been closed, use a new Program Id\""

echo "== 6. a Memo by vault 0 — through the multisig, exactly as printed"
TEXT="monthly check"
node ops/memo-proposal.mjs "$MS" --memo "$TEXT" --rpc "$RPC" > "$OUT/memo.log" 2>&1
[ $? = 0 ] && grep -q "fee payer FOR THE SIMULATION ONLY = member" "$OUT/memo.log"; check $? "ops/memo-proposal.mjs: a Memo (${#TEXT} bytes) simulated clean by the Memo program, a member standing in as the simulation's fee payer; one transaction printed"
squads execute --printed "$OUT/memo.log" > "$OUT/memo-execute.log" 2>&1
[ $? = 0 ] && grep -q "stored as given (1 instruction: MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr)" "$OUT/memo-execute.log"; check $? "the multisig stored exactly the printed transaction and executed it"
grep -q "Program log: Signed by $V0" "$OUT/memo-execute.log" && grep -qF "Program log: Memo (len ${#TEXT}): \"$TEXT\"" "$OUT/memo-execute.log"; check $? "the Memo program's own log: \"Signed by <vault 0>\" and the text"
SIG=$(executed "$OUT/memo-execute.log"); solana -u "$RPC" transaction-history "$V0" --limit 10 > "$OUT/vault-history.log" 2>&1
[ -n "$SIG" ] && grep -q "$SIG" "$OUT/vault-history.log" && [ "$(lamports "$V0")" = 0 ]; check $? "the execution is in vault 0's own history, and all of it cost vault 0 nothing (it holds $(lamports "$V0") lamports: the executing member pays)"

echo "== 7. a buffer under vault 0, closed by a proposal"
solana -u "$RPC" program write-buffer --keypair "$K/payer.json" --buffer-authority "$K/payer.json" "$OUT/v1/deploy/throwaway.so" > "$OUT/buffer2.log" 2>&1
BUF2=$(grep -oE 'Buffer: [1-9A-HJ-NP-Za-km-z]+' "$OUT/buffer2.log" | cut -d' ' -f2)
solana -u "$RPC" program set-buffer-authority "$BUF2" --keypair "$K/payer.json" --buffer-authority "$K/payer.json" --new-buffer-authority "$V0" > "$OUT/buffer2-handover.log" 2>&1; r=$?
[ -n "$BUF2" ] && [ $r = 0 ]; check $? "a buffer written and handed to vault 0 ($BUF2) — and then not used: a dropped upgrade's"
solana -u "$RPC" program close "$BUF2" --keypair "$K/payer.json" --authority "$K/payer.json" --recipient "$PAYER" > "$OUT/buffer2-close-by-key.log" 2>&1
r=$?
[ $r != 0 ] && grep -q "Buffer account authority Some($V0) does not match" "$OUT/buffer2-close-by-key.log" && solana -u "$RPC" account "$BUF2" > /dev/null 2>&1; check $? "the deploy key cannot close it (the CLI: its authority, vault 0, does not match); the buffer is still there"
b2=$(lamports "$BUF2"); p2=$(lamports "$PAYER")
node ops/throwaway.mjs --close-buffer "$BUF2" --to "$PAYER" --rpc "$RPC" > "$OUT/buffer2-close.log" 2>&1; r=$?
[ $r = 0 ] && grep -q "buffer authority : $V0" "$OUT/buffer2-close.log" && grep -q "sha256 $H1 — the line of docs/binaries.sha for ~/throwaway-v1/deploy/throwaway.so" "$OUT/buffer2-close.log" && grep -q "simulation       : clean" "$OUT/buffer2-close.log"
check $? "ops/throwaway.mjs --close-buffer: it names what the buffer holds (544 bytes, the recorded hash of version 1), its authority vault 0, and prints the Close, simulated clean by the real loader"
squads execute --printed "$OUT/buffer2-close.log" > "$OUT/buffer2-execute.log" 2>&1
[ $? = 0 ] && grep -q "stored as given (1 instruction: BPFLoaderUpgradeab1e11111111111111111111111)" "$OUT/buffer2-execute.log" && [ -n "$(executed "$OUT/buffer2-execute.log")" ]; check $? "the multisig stored exactly the printed transaction and executed it"
! solana -u "$RPC" account "$BUF2" > /dev/null 2>&1 && [ "$(($(lamports "$PAYER") - p2))" = "$b2" ]; check $? "the buffer is gone; its $b2 lamports are at the recipient, to the lamport"

echo "throwaway rehearsal: $ok OK, $bad FAIL  (logs in $OUT)"
[ "$bad" = 0 ]
