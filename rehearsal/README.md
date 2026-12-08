# The rehearsal — the launch against exact mainnet copies, on a local validator

What the launch checklist calls "the local rehearsal" (step 1): every
step of the launch, in the launch's order, with the real third-party
programs and accounts copied from mainnet byte for byte, our two programs
deployed the way the launch deploys them, the configs created by the
launch's own script, and every user transaction put together from the
app's own builders (`lib/`) and sent through the app's guard. Three
things are the harness's and not the app's: the star purchase in NIPPIN
is composed in `rehearsal.mts` from the app's two builders (`starIx` and
the fee instructions), where the app composes it in the star box
(`components/StarBox.tsx`); every transaction's result is confirmed by
the one local endpoint alone, where the app takes two endpoints' word;
and it is signed by a keypair and sent raw, never through a wallet. So
what passes here is what the app's builders produce — not what a wallet
shows, and not the star box's own lines.

## What it needs

- The Agave tools on PATH (`solana`, `solana-keygen`,
  `solana-test-validator`; the SBF toolchain of the mainnet guide, part
  1, includes them) and the SBF toolchain itself (`cargo-build-sbf`) for
  the build.
- Node ≥ 22.6 with the project's packages
  (`npx -y npm@10.9.9 ci --ignore-scripts`).
- A network path to a mainnet RPC endpoint once, for the snapshot.
- Purely local after that: step 7 sets `NEXT_PUBLIC_CLUSTER=localnet`,
  and the app's endpoint list is the validator alone (`lib/rpc.ts`).
- Throwaway keys for the local validator only — never a mainnet key here.

## The run, step by step

On a Mac, `setopt interactivecomments` first (the mainnet guide, Part 1):
many lines below end in a `#` comment, and zsh would hand its words to
the command as arguments.

```bash
# 0. keys for the local validator (throwaway; keep them out of the project) — SEVEN: the two PROGRAM keypairs too.
#    The repository carries no keypair for the test ids in declare_id! (8SmhR5…, AcKdXK…), so the rehearsal
#    deploys under ids of its own: put their pubkeys into both declare_id! lines and the four Anchor.toml lines
#    before step 5 (the mainnet guide, 5.1 — the same edit the day makes with the mainnet ids). Deployed under
#    an id that is not its declare_id!, an Anchor program refuses EVERY call (error 4100, DeclaredProgramIdMismatch).
# DO THIS IN A COPY OF THE PROJECT: the two sed lines below change the source and nothing puts the test ids
#    back. With the rehearsal's ids left in the tree `npm test` is red (two checks of the launch-script test), `verify-binary`
#    refuses the recorded test-id binary ("MISSING declare_id!") and the test-id build no longer gives the recorded hash:
#        cp -R ~/nippin ~/nippin-rehearsal && cd ~/nippin-rehearsal
#    — or, in the tree itself, put the test ids back when the run is over (step 10).
mkdir -p ~/rehearsal-keys && cd ~/rehearsal-keys
for n in payer trader fee-wallet config-sol config-usdc burn-program registry-program; do solana-keygen new --no-bip39-passphrase -s -o $n.json; done
cd -
sed -i '' "s/8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z/$(solana-keygen pubkey ~/rehearsal-keys/burn-program.json)/" burn-program/programs/nippin-burn/src/lib.rs burn-program/Anchor.toml        # macOS sed; on Linux `sed -i`
sed -i '' "s/AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg/$(solana-keygen pubkey ~/rehearsal-keys/registry-program.json)/" burn-program/programs/nippin-registry/src/lib.rs burn-program/Anchor.toml

# 1. the mainnet copies (manifest.json names every address, the slot each was read at and every file's sha256)
node rehearsal/fetch-mainnet.mjs --holder $(solana-keygen pubkey ~/rehearsal-keys/payer.json)
#    (an older snapshot: `node rehearsal/fetch-mainnet.mjs --add` copies only the programs and accounts its manifest does not name
#    yet and leaves the rest as it is — the six static DAMM v2 configs the adversarial run sends a migration under, the
#    Squads v4 program with its ProgramConfig and the treasury that config names (`idl.sh` and `throwaway.sh` run
#    through a multisig) — and pins a file whose entry has no checksum yet from the bytes on the disk, saying so line by line)
node rehearsal/fetch-mainnet.mjs --verify      # no network: every file against the sha256 the manifest pins; its last line carries the snapshot's fingerprint

# 2. the validator, in its own terminal; it resets its ledger on every start — and reads the snapshot against its checksums
#    first: on a difference it names the file and does not start. SNAPSHOT=<folder> for a snapshot taken with --dir
LEDGER=~/rehearsal-ledger bash rehearsal/validator.sh

# 3. the payer's SOL
solana -u http://127.0.0.1:8899 airdrop 500 $(solana-keygen pubkey ~/rehearsal-keys/payer.json)

# 4. THE CONFIGS — the launch's step 3, with the launch's script, against the real DBC program
export NIPPIN_BURN_PROGRAM=$(solana-keygen pubkey ~/rehearsal-keys/burn-program.json)      # the money program's id: the pubkey of the keypair of step 0, now in declare_id!
node scripts/create-configs.mjs --cluster localnet --dry-run --payer ~/rehearsal-keys/payer.json \
    --config-sol ~/rehearsal-keys/config-sol.json --config-usdc ~/rehearsal-keys/config-usdc.json
node scripts/create-configs.mjs --cluster localnet --send   --payer ~/rehearsal-keys/payer.json \
    --config-sol ~/rehearsal-keys/config-sol.json --config-usdc ~/rehearsal-keys/config-usdc.json \
    --program-keypair ~/rehearsal-keys/burn-program.json      # as on mainnet, where the script refuses without it
#    → prints NIPPIN_CONFIG_SOL / NIPPIN_CONFIG_USDC and the NEXT_PUBLIC_ lines

# 5. THE BUILD — the launch's step 4, with the config addresses compiled in, one manifest per program,
#    into ITS OWN target directory: never into burn-program/target/deploy, where the mainnet
#    build lives — a rehearsal after it would overwrite the binaries that were verified and recorded
cd burn-program
export NIPPIN_CONFIG_SOL=… NIPPIN_CONFIG_USDC=… NIPPIN_DAMM_MIGRATION_CONFIG=A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck
export NIPPIN_APP_FEE_WALLET=$(solana-keygen pubkey ~/rehearsal-keys/fee-wallet.json)   # Pinned in the money program; the same address goes into NEXT_PUBLIC_APP_FEE_WALLET in step 7
#    ON A MAC, instead of the next four lines (docs/mainnet-guide.md, Part 1.4 — the native build lays the bytes out in another order;
#    the five variables are exported: NIPPIN_BURN_PROGRAM since step 4):
#      (cd .. && bash scripts/build-linux.sh ~/rehearsal-out) && mkdir -p ~/rehearsal-target/deploy && cp ~/rehearsal-out/*.so ~/rehearsal-target/deploy/
export CARGO_TARGET_DIR=~/rehearsal-target
cargo-build-sbf --tools-version v1.57 --arch v3 --manifest-path programs/nippin-burn/Cargo.toml
cargo-build-sbf --tools-version v1.57 --arch v3 --manifest-path programs/nippin-registry/Cargo.toml
unset CARGO_TARGET_DIR
cd ..
node scripts/verify-binary.mjs ~/rehearsal-target/deploy/nippin_burn.so     --program-keypair ~/rehearsal-keys/burn-program.json       # as on the day: declare_id! == the keypair, or every call fails
node scripts/verify-binary.mjs ~/rehearsal-target/deploy/nippin_registry.so --program-keypair ~/rehearsal-keys/registry-program.json

# 6. THE DEPLOY — the launch's step 6
solana -u http://127.0.0.1:8899 -k ~/rehearsal-keys/payer.json program deploy \
    --program-id ~/rehearsal-keys/burn-program.json --upgrade-authority ~/rehearsal-keys/payer.json ~/rehearsal-target/deploy/nippin_burn.so
solana -u http://127.0.0.1:8899 -k ~/rehearsal-keys/payer.json program deploy \
    --program-id ~/rehearsal-keys/registry-program.json --upgrade-authority ~/rehearsal-keys/payer.json ~/rehearsal-target/deploy/nippin_registry.so

# 7. the app's environment for the local validator (the same variables the export is built with)
#    (run step 5's two verify-binary lines BEFORE these exports, or later in a shell without the NEXT_PUBLIC_ variables: with them
#    exported and no .env.local in the tree the script reports each as "ABSENT in .env.local" and exits 1 on a correct binary)
export NEXT_PUBLIC_CLUSTER=localnet NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8899
export NEXT_PUBLIC_BURN_PROGRAM=… NEXT_PUBLIC_REGISTRY_PROGRAM=… NEXT_PUBLIC_CONFIG_SOL=… NEXT_PUBLIC_CONFIG_USDC=…
export NEXT_PUBLIC_APP_FEE_WALLET=$(solana-keygen pubkey ~/rehearsal-keys/fee-wallet.json)
export REHEARSAL_KEYS=~/rehearsal-keys REHEARSAL_STATE=~/rehearsal-state.json

# 8. THE LOOKUP TABLE — the launch's step 9 (it needs the configs; the trades need it), filled and FROZEN as at the launch
#    (the script reads the NEXT_PUBLIC_ variables of step 7 from the shell — which a run that sends refuses unless it is told so:
#    --allow-shell-env is the rehearsal's flag, never the day's; --yes skips the typed "freeze")
node scripts/create-lookup-table.mjs --send --keypair ~/rehearsal-keys/payer.json --freeze --yes --allow-shell-env
export NEXT_PUBLIC_LOOKUP_TABLE=<the table it printed>
node scripts/create-lookup-table.mjs --check $NEXT_PUBLIC_LOOKUP_TABLE      # complete and frozen; its LAST line is the content's hash:
export NEXT_PUBLIC_LOOKUP_TABLE_HASH=<the 64 hex characters it printed> # the app and the harness then pin the table's content (the day does the same in .env.local)

# 8b. THE HOSTILE CPI WRAPPER — a throwaway program that calls reward_trade by CPI; built once with
#     the SBF toolchain into its own target and deployed under a throwaway key; the rewards phase and the attack run
#     take its id from REHEARSAL_WRAPPER (skipped, and said so, when unset). The count is the LAST
#     byte of its instruction data, so the harness also sends it DISGUISED — our reward discriminator in front —
#     the shape only the program-id half of the top-level rule refuses
(cd rehearsal/attack-wrapper && CARGO_TARGET_DIR=~/attack-wrapper-target cargo-build-sbf --tools-version v1.57 --arch v3)
solana-keygen new --no-bip39-passphrase -s -o ~/rehearsal-keys/wrapper.json
solana -u http://127.0.0.1:8899 -k ~/rehearsal-keys/payer.json program deploy --program-id ~/rehearsal-keys/wrapper.json \
    --upgrade-authority ~/rehearsal-keys/payer.json ~/attack-wrapper-target/deploy/reward_cpi_wrap.so
export REHEARSAL_WRAPPER=$(solana-keygen pubkey ~/rehearsal-keys/wrapper.json)

# 9. THE PHASES, in order — each one reads the chain back and prints OK/FAIL per check
#    (the ORDER matters for the checklist's scripts too: `init` expects the rewards pot EMPTY and `launch` a fresh price
#    history, so run the phases BEFORE the checklist's step 8b (a transfer into the pot) and 8c (`record-hour.mjs`) if you
#    rehearse those too — after `usdc`, before `record 30`, is where the record's runs put them; done the other way round the
#    two checks FAIL by design, not by defect — and `record 30` after an hour that `record-hour.mjs` covered sends nothing and says so in "(skipped: …)")
node --experimental-strip-types rehearsal/rehearsal.mts init       # a stranger's lamports at the pot's address, then initialize (the pot over them); the same at the registry's root, index and page addresses, then initialize_registry and open_chunk(0) ×2 over them; the fee wallet
node --experimental-strip-types rehearsal/rehearsal.mts launch     # a token against SOL through launchIxs: creation fee → vault, recording, registration
node --experimental-strip-types rehearsal/rehearsal.mts trade      # buys and a sell by a second wallet: claim, recording, touch on every trade; Trending
node --experimental-strip-types rehearsal/rehearsal.mts graduate   # the curve to 85 SOL, the DAMM v2 migration, DAMM trades with our LP claim and record_position, the creator's LP claim
node --experimental-strip-types rehearsal/rehearsal.mts usdc       # a token against USDC: the fee skipped without a fee account, paid with one; USDC claims into the vault
node --experimental-strip-types rehearsal/rehearsal.mts record 30  # one record_price a minute until 30 of the last 60 minutes are covered (≈ 30 min of real time; measures its CU)
node --experimental-strip-types rehearsal/rehearsal.mts burn       # a SOL burn at the ramp's discount, the Burned event, the reset, a refused burn, a USDC burn
node --experimental-strip-types rehearsal/rehearsal.mts stars      # three stars paid in NIPPIN with the app fee — into the rewards pot, the weight on the star account
node --experimental-strip-types rehearsal/rehearsal.mts rewards # a trade with the rebate rider paid out of the pot (in the migrated pool: graduate ran), the refusals (two rewards, no trade, a bare fee, someone else's launch pool, no fee), the cap (a tenfold fee pays 0.45% of the trade), the hostile CPI wrapper (REHEARSAL_WRAPPER); sections 6–8, every rebate compared to the unit: on the CURVE (a fresh token against SOL — a buy, the tenfold fee, a sell), on a fee paid in USDC (a fresh token against USDC — the SOL/USDC reference moved first, so that the hour's low and high marks are two pairs; then a buy and a sell on its curve), and that token's graduation (its curve bought to 10,000 USDC, the migration, buys and a sell in the migrated pool in USDC, our LP claim on the USDC side, the creator's)
node --experimental-strip-types rehearsal/rehearsal.mts swap       # the NIPPIN swap: the market in one read, the six swap cases (one hop against pump, two hops through the table), stars paid in SOL and in USDC — and what left the wallet for them, against the quote
# Each phase ends "<n> CHECKS, ALL PASS" only with ITS OWN total: init 19, launch 10, trade 17,
#    graduate 12, usdc 21, record 2, burn 23, stars 8, rewards 96 (91 without the wrapper of step 8b — the last line then calls the
#    run partial), swap 18: 226. Any other total exits 1 and is named "NOT A PASS" — a phase run a second time on the same chain finds its work done
#    and checks less, and a state that leaves no room for a case leaves the case out; both say so in a line "(skipped: …)".

# 10. ONLY IF YOU DID NOT WORK IN A COPY (step 0): the test ids back into the source — step 0's two lines reversed — then `npm test` is green again
sed -i '' "s/$(solana-keygen pubkey ~/rehearsal-keys/burn-program.json)/8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z/" burn-program/programs/nippin-burn/src/lib.rs burn-program/Anchor.toml        # macOS sed; on Linux `sed -i`
sed -i '' "s/$(solana-keygen pubkey ~/rehearsal-keys/registry-program.json)/AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg/" burn-program/programs/nippin-registry/src/lib.rs burn-program/Anchor.toml
grep -c "8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z\|AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg" burn-program/programs/nippin-burn/src/lib.rs burn-program/programs/nippin-registry/src/lib.rs burn-program/Anchor.toml   # 1, 2 and 4 — as before the rehearsal
```

`REHEARSAL_STATE` carries the addresses from phase to phase (and the
secret key of the mint of the token the `usdc` phase launches — a
throwaway key of the local validator).

## What is not a copy

Two accounts in the snapshot are built, not copied, and the manifest
lists them apart under `synthetic`: the payer's NIPPIN and USDC token
accounts with a chosen balance (50,000,000 NIPPIN, 1,000,000 USDC).
NIPPIN's mint authority is revoked and USDC's is Circle's, so nothing
can be minted; on mainnet a caller buys NIPPIN through the app's swap
instead. The validator's rent is not mainnet's (its figures are higher),
so the SOL costs printed here are upper bounds; the mainnet guide has
mainnet's. The validator keeps a bounded ledger: `validator.sh` asks for
800,000 shreds — solana-test-validator's own default;
`BLOCKSTORE_SHREDS=<n>` overrides. Measured (about 139 slots a minute):
nothing was dropped before slot 2,338, about 17 minutes in, and from
then on between 10 and 18 minutes of history were kept (the shortest: at
slot 4,284 the first block still there was 2,804; the adversarial run
looked its migration up for the last time 224 slots after it). The price
is the disk: the ledger folder was 5.3 GB when the run ended after 38
minutes (the validator resets it at its next start; delete it after the
last run). So `scripts/record-position.mjs`'s lookup of the migration
transaction works for ten minutes after a graduation at the least (the
rehearsal runs it within seconds); later the block may be gone, and the
script then needs `--position`. On mainnet the history stays.

The snapshot that ships is of slot 471,903,881 (the manifest's `slot`):
the nine programs — among them the Solana Program Metadata program
(`program_metadata.so`, 47,800 bytes, the IDL's home — checklist step 7)
and the Squads v4 program (`squads_v4.so`, 1,470,416 bytes, final — no
upgrade authority) — and the 38 accounts. Within a slot nothing holds
the accounts together: `fetch-mainnet.mjs` notes the slot once and then
reads every program and account with a request of its own — a pool and
its two vaults are three reads, with whatever trades fell between them.

Four programs are not copies at all: the classic SPL Token program, the
Associated Token program, the Memo program and the Address Lookup Table
program are the validator's own, bundled with solana-test-validator 4.4.0
(`solana program show` gives the Token program 108,600 bytes and "Last
Deployed In Slot: 0"). USDC, WSOL and every token launched here live in
that bundled Token program, and the Memo the multisig executes in
`throwaway.sh` is that bundled Memo program's. Every feature of that
release is active from slot 0 (288 of 289; only Alpenglow is not), which
mainnet's set need not be. One of them shows in `throwaway.sh`:
SIMD-0433, under which an upgrade sets the program's account to the new
binary's length, in both directions (measured here: an account a stranger
had extended by 10,240 bytes was back at the binary's 589 bytes after the
upgrade, and the 71,270,400 lamports of that room went to the spill; a
544-byte program took a 185,600-byte binary with no `extend` before it,
the rent out of the buffer's lamports — with a key file as the upgrade
authority, as this rehearsal upgrades; THROUGH A MULTISIG the same
upgrade is refused, "Failed to reallocate account data", until the
program was extended: measured, checklist A.4). Mainnet did not have it
when the checklist's facts were read: there the account keeps its length,
room left with `--max-len` stays, and a larger binary needs `solana
program extend` first. The chain starts at slot 0: the copied programs
read "deployed in slot 0" too, the manifest's `lastDeploySlot` is not
carried over. And there is no fee market: no priority fee is needed and
none is tried.

Every file of the snapshot is pinned: the manifest carries a sha256 per
file, `fetch-mainnet.mjs --verify` reads the folder against it,
`validator.sh` does that before it loads anything, and `install-check`
does it for the snapshot that ships. The line `--verify` prints ends
with the sha256 of `manifest.json` itself, the snapshot's fingerprint.
`fetch-mainnet.mjs --compare` asks mainnet the day's question — are the
programs still these? — and writes nothing (checklist, step 6). It also
asks for three programs that are NOT in the snapshot, by deploy slot and
authority: the ANT program, the ArNS registry and Metaplex Core, on
which the name stands and whose accounts the name's two tools read by
fixed offsets (`WATCHED` in the script, read).

## The multisig (`rehearsal/squads.mjs`)

The snapshot carries the Squads v4 program, its ProgramConfig and
the treasury that config names, and the two steps below run through
a multisig the real program makes on this ledger. `squads.mjs` is
the part of the three devices:

```bash
node rehearsal/squads.mjs create   --keys <folder> --payer ~/rehearsal-keys/payer.json   # 2 of 3, each member propose + vote + execute, time lock 0, no config authority, rent collector = vault 0 (checklist A.1); prints MULTISIG= and VAULT0=
node rehearsal/squads.mjs execute  --keys <folder> --printed <the output of a tool>      # the ONE base58 transaction a tool printed: stored, read back and compared, proposed by member 1, approved by members 1 and 2, executed by member 2
node rehearsal/squads.mjs upgrade  --keys <folder> --program <ID> --buffer <B> --spill <ADDRESS>   # what "Programs → Add upgrade" proposes: the loader's Upgrade signed by vault 0
node rehearsal/squads.mjs again    --keys <folder>                                       # the latest proposal executed once more ("Execute" after a refused execution)
node rehearsal/squads.mjs handover --keys <folder> --program <ID> --to <ADDRESS>         # the loader's SetAuthority signed by vault 0
```

`execute` requires vault 0 as the printed transaction's fee payer and
only signer, stores its instructions as a vault transaction, reads the
stored transaction back from the chain and compares it with what was
printed — program, accounts in their order with their rights, data —
before anything is approved: what a member does on the device. The
member keys are made by `create` in `<folder>` (a folder of the run; the
two scripts use their `OUT`). It is the one tool of the tree that SENDS
with keys of its own, and it does nothing on a chain whose genesis hash
is mainnet's (`npm test` runs it against such an endpoint: no key
written, nothing sent). What it cannot show is the devices — who holds
which key and what each screen shows before a signature: that is
checklist section A.5, on mainnet.

## The throwaway program (`rehearsal/throwaway.sh`)

Checklist section A.5 against this validator — the program that proves
the multisig's devices on mainnet before the launch, with every command
of that section, through the multisig above.

```bash
# in the shell of step 7 (NEXT_PUBLIC_BURN_PROGRAM; NEXT_PUBLIC_RPC_URL honoured, RPC= overrides)
REHEARSAL_KEYS=~/rehearsal-keys bash rehearsal/throwaway.sh
```

37 checks: the multisig made by the Squads program of the snapshot, read
by `ops/squad-check.mjs` with nothing marked; both builds of
`ops/throwaway/` are the hashes `docs/binaries.sha` records; version 1
deployed, read by `ops/throwaway.mjs`, a call ends with the custom error
1; the upgrade authority handed to vault 0 (`squad-check <MULTISIG> <T>`
says so), and the deploy key cannot take it back;
`squad-check … --sha256 <version 1's hash>` finds the recorded bytes,
and finds them again after a stranger — a key with no right over the
program — has paid for an `extend` of 10,240 bytes: the deploy slot
moved, nothing else did; version 2 written to a buffer, the buffer
handed to vault 0, its dump the recorded hash, **the multisig upgrades**
(the loader's Upgrade stored, proposed, approved twice, executed — vault
0 holds nothing, the executing member pays), the buffer's rent at the
spill to the lamport — together with the rent of the stranger's 10,240
bytes, which this validator's upgrade gives back ("What is not a copy")
— the script reads version 2 and a call ends with 2, `squad-check` with
version 1's hash now marks the bytes and with version 2's does not;
`--close` refuses the money program and builds nothing; the Close it
builds for the throwaway (simulated with the recipient as the fee payer,
vault 0 holding nothing) is
**executed by the multisig exactly as printed**, the ProgramData is
gone, its lamports are at the recipient to the lamport, the program's
own account stays, and the address cannot be deployed to again; and
**a Memo by vault 0**: `ops/memo-proposal.mjs` prints it (a member
standing in as the simulation's fee payer), the multisig executes
exactly that, the Memo program's own log reads "Signed by <vault 0>"
with the text, the execution is in vault 0's history, and vault 0 still
holds nothing; and **a buffer left under vault 0**: the deploy key
cannot close it, `ops/throwaway.mjs --close-buffer` names what it holds
and prints the Close, the multisig executes exactly that, the rent is
back to the lamport. It builds into a temporary folder (`OUT=<dir>` to
keep the logs) and needs `cargo-build-sbf` and `ops/` installed.

## The IDL step (`rehearsal/idl.sh`)

Checklist step 7 against this validator, after the rehearsal has
deployed both programs (the payer is their upgrade authority, as the
deploy key is on the day); needs `ops/` installed
(`(cd ops && npm ci --ignore-scripts)` — the Program Metadata CLI,
0.5.1, is a pinned dependency):

```bash
# in the shell of step 7 (NEXT_PUBLIC_BURN_PROGRAM, NEXT_PUBLIC_REGISTRY_PROGRAM; NEXT_PUBLIC_RPC_URL honoured, RPC= overrides), after the `init` phase funded trader.json
REHEARSAL_KEYS=~/rehearsal-keys bash rehearsal/idl.sh
```

It needs a funded `trader.json` (the stranger who pays for the buffers;
the `init` phase funds it, and the script says so and stops when it
holds less than 0.5 SOL) and, on a validator that is NOT on port 8899, a
`websocket_url` in `~/.config/solana/cli/config.yml`: the Program
Metadata CLI derives its websocket from the RPC URL only for `:8899` →
`:8900` and otherwise reads that file; with an empty entry every write
fails halfway after the rent is paid (on port 8999: 926-byte accounts
holding the rent of 7,175 — `close idl` recovers them). The script
refuses to start in that state.

31 checks. Both IDLs written with the upgrade authority and read back
byte-identical (accounts of 3,538 and 1,500 bytes, 0.0255 and 0.0113 SOL
at the validator's rent — the files built with `--no-docs`).
**A stranger**: the tool refuses him before it sends anything — and the
chain refuses him: his own buffer, a write of the registry's IDL
exported for the authority, the authority's key replaced by his, signed
by him and sent; it lands and fails with the Program Metadata program's
"Incorrect authority provided".
**The hand-over and an IDL change through the multisig**: the registry
handed to vault 0 with step 10's command (`squad-check` says so; the
deploy key's own write is refused from then on); a stranger's buffer
with OTHER content — the money program's IDL written as the registry's —
handed to vault 0, ONE transaction exported for vault 0 (604 base58
characters), nothing sent by that; the multisig stores exactly the
exported transaction and approves it.

**What the larger file showed:** the exported transaction's first
instruction moves the rent of the growth, and of 128 bytes more, out of
the authority into the IDL account — here 15,075,360 lamports out of
vault 0, which held nothing: the execution is refused ("insufficient
lamports"), nothing changes, the proposal stays approved. With vault 0
given the amount the SAME proposal executes (`again`): the buffer is
closed, its rent at the address `--close-buffer` named, the IDL on chain
is the other file byte for byte, vault 0 holds nothing again. So an IDL
that GREW needs SOL in vault 0 before the proposal is executed
(checklist, step 7). Then the right file back the same way — the
smaller one, executed at once: the account shrinks and the rent it no
longer needs goes to vault 0. Last, the multisig hands the upgrade
authority back to the payer (the loader's SetAuthority by proposal), so
the ledger is as it was found and every step here can be run on it
again. `IDL=<dir>` points the script at freshly built files instead of
`burn-program/idl/`.

## The two-chunk run (`rehearsal.mts chunks`)

A registry page holds ten thousand pools. The ten-thousand-and-first of
a config needs `open_chunk(1)`. The capacity is stored in the header of
every page, and the program and the app both read it from there; so the
rehearsal makes the pages small in ITS copy of the source, the way it
puts its two ids there, and the shipped source carries no test switch.
It is a run of its own, on a fresh validator, about five minutes:

```bash
# in the rehearsal's copy of the project (step 0), with step 4's and step 5's variables exported:
sed -i '' 's/pub const PAGE_CAPACITY: u32 = 10_000;/pub const PAGE_CAPACITY: u32 = 3;/' burn-program/programs/nippin-registry/src/lib.rs   # macOS sed; on Linux `sed -i`
(cd burn-program && CARGO_TARGET_DIR=~/rehearsal-chunks-target cargo-build-sbf --tools-version v1.57 --arch v3 --manifest-path programs/nippin-registry/Cargo.toml)
sed -i '' 's/pub const PAGE_CAPACITY: u32 = 3;/pub const PAGE_CAPACITY: u32 = 10_000;/' burn-program/programs/nippin-registry/src/lib.rs   # back at once: the copy's next build is the real registry again
# a FRESH validator (step 2), then steps 3, 4, 6 — the registry from ~/rehearsal-chunks-target/deploy/nippin_registry.so,
# the money program as it is — 7 and 8, and two phases:
node --experimental-strip-types rehearsal/rehearsal.mts init      # 19 checks
node --experimental-strip-types rehearsal/rehearsal.mts chunks    # 38 checks; refuses to start on a registry whose pages hold anything but three rows
```

What `chunks` does, with pages of three rows: three launches through the
app fill chunk 0. A full chunk refuses a fourth row (`ChunkFull`), the
pages of a chunk nobody has opened are not the pages (`WrongPda`),
chunks open one after the other (`ChunkNotNext`) and only behind a full
one, each config for itself (`ChunkNotFull`). A stranger sends lamports
to the two page addresses of chunk 1 — then the fourth launch carries
`open_chunk`, `register` and `touch`, lands with every rider (853 bytes,
≈ 230,000 CU: 22 bytes and some 25,000 CU more than a launch without
it), and the index, the root, the marker and the two new pages say so;
each page holds the stranger's gift or its rent, whichever is more. The
frozen lookup table already names the pages of the next chunks (it is
filled ten chunks ahead), so nothing grows. A pool launched without the
app is registered into chunk 1 by its first trade; trades of a chunk-0
pool and of chunk-1 pools each write their own meter page, and a touch
with the other chunk's page is refused (`WrongPda`). Chunk 1 fills,
chunk 2 is opened the same way (its pages, which nobody funded, hold
their rent exactly), a launch against USDC shows the USDC config still
in its chunk 0. (The two launches at the edge of chunk 1 are sent 1.1 s
apart: the readers below need nine activation seconds that differ.) Then
the readers, over nine tokens in three chunks and two configs: the
whole-page reference row by row; "New Token" for 3, 5 and 100 (the tail
of the current page, filled up from the end of the page before it); the
exact Trending reference; the app's own list reader (`lib/catalog.ts`)
for New, Trending and the catalog; and, after a wait of about three
minutes for the launch ramp, Trending's ORDER across chunks — a scored
buy in chunk 1 ahead of a smaller one in chunk 0, the seven others at 0,
in the reference and in the app's reader.

**The edge of a chunk.** Two launches built while a page is full both
carry `open_chunk`; the first to land opens the chunk. `open_chunk`
takes a chunk that is open as done, and the phase pins that: the second
launch lands, its row is the next one of the chunk the first opened;
`open_chunk` sent again for chunk 2 and for chunk 0 lands and leaves the
root, the index and the pages byte for byte; the chunk after the current
one still wants the current one full (`ChunkNotFull`), and none is
skipped (`ChunkNotNext`). What remains is said in `docs/registry.md`
("The edge of a chunk"): a `register` built while the page had a free
row and landing after the row is taken.

## The handler runs

No stage of `npm test` executes an instruction of either program, so for
a defect in what a handler does this rehearsal is the only net. Eight
such defects were planted, one at a time — builds of the programs with
ONE changed line each, under the rehearsal's ids — and the rehearsal run
against each on a fresh ledger (the two that show in the rewards phase
shared one, deployed one after the other). The question each time: does
a line turn red?

| planted | what the rehearsal said |
|---|---|
| the rebate pays the whole pot | rewards, section 1: "the rebate is the app fee's worth … to the unit" — 6,263,634.577226 NIPPIN where 22,752.778063 were due; 28 lines red |
| a burn pays the vault's whole balance | burn: "the vault paid exactly the spend" — 2.156585 SOL left the vault for a burn of 0.05; 2 lines red |
| a star purchase ignores the buyer's cap | adversarial run, section 4: "two stars with a cap below their cost: NOT refused"; 1 line red |
| a fee in USDC converted through the hour's HIGH mark | rewards, sections 7 and 8: every rebate on a USDC fee too large (127,969.930188 NIPPIN for 127,458.238267); 10 lines red |
| any position replaces the registry's row | adversarial run, sections 2 and 5: the dust position once more and the gifted empty one are not refused; the gift, sent, lands and the row names it; 3 lines red |
| the position need not be the claimer's | adversarial run, section 5: the creator's position is not refused, and the multisig-account case is refused with another code than the one the line names; 2 lines red |
| `register` writes into a full page | the two-chunk run, section 2: a fourth row "simulates clean"; 2 lines red |
| the SOL burn no longer checks what was delivered | nothing |

Seven of eight. The eighth is a check no transaction can make fail: the
handler itself moves the floor from the caller into the vault and then
reads the vault's balance, which cannot be less — the line guards a
rule of the token program, not a path anyone can send.

For the fourth: on this ledger nobody trades the SOL/USDC reference pool
before the swap phase, so section 7 sells 100 SOL on that pool through
the app's own swap before its USDC trades — the ratio raised, the move
the low mark exists for. A fee of 2.25 USDC then counts for fewer
lamports through the low mark than through the high, the normal build
pays by the low one, and the planted one is seen.

Two more, built in a copy under the rehearsal's ids and run on a fresh
ledger, both in one run:

| planted | what the rehearsal said |
|---|---|
| a USDC burn asks HALF the NIPPIN (`crank_burn_quoted_usdc`: the floor halved) | burn: "the NIPPIN the USDC burn took is what the event names …" — 141,504.269356 delivered where the floor at 3 bps is 283,008.538713; 1 line red |
| the registry without "the position is of THIS pool" | adversarial run: "record_position on the launched pool (migrated) with OUR real position of ANOTHER migrated pool" — refused with 7511 `PositionNotBetter`, where 7510 is the rule; 1 line red |

## The launch scripts on a chain

The gate's scripts test holds each of them against a fake endpoint; the
scripts were run on this rehearsal's chain as well.

**A short run for the scripts themselves** (steps 1 to 8, then the
scripts by hand). `create-configs.mjs --send` read both configs back by
every one of its lines, on the snapshot's DBC program and not a fixture
— among them the eighteen of the curve block, which hold what the
program DERIVES as well: 799,999,997.742128 tokens on the curve and
200,000,002.257872 for the pool (SOL), 799,999,993.414760 and
200,000,006.585240 (USDC), nothing left over, config version 1, the
quote token a plain SPL token, the supply fixed. The table was made with
`--allow-shell-env` and frozen (step 8; without the flag the command
stops before it sends: "set in the shell, not in .env.local"), and the
resume command on the frozen table answered "FROZEN AND COMPLETE — this
is the table". Then a stranger's wallet sent 0.001 SOL to Stats' address
and to the root's — to an RPC each is then an account of 0 bytes under
the system program — and `scripts/initialize.mjs --cluster localnet` was
run as on the day: the dry run said "holds a stranger's lamports, no
account yet — will be created over them" for both, built all four
instructions and simulated them clean (112,318 CU); `--send` landed and
read back 22 of 22; the dry run after it ended "nothing sent, and
nothing to send". `create-configs.mjs --dry-run --resume` kept both
configs and asked the payer for "the rent of no config".

**The whole normal run** on a fresh ledger (the app's readers
`poolByMint`, `dammPoolOf`, `ourPositionFromRegistry` and
`positionsFromMigration` take a connection; the phases call them without
one, the owner's script with its own): between the phases
`scripts/record-position.mjs --cluster localnet <the graduated mint>` —
without `--position`, so all five of its readers go through the script's
own connection — found the pool, the DAMM pool, the registration and the
migration's position, and ended "the registry already holds this
position for the pool — nothing to do".

## The multisig's tools on a chain

The gate's scripts test holds each of them against a fake endpoint; the
two steps that call those tools were run on this rehearsal's chain
(steps 1 to 8, then `throwaway.sh` and `idl.sh`).

**The throwaway step, 37 of 37.** After the hand-over
`squad-check <MULTISIG> <T> --sha256 <version 1's hash>` read "over the
first 544 bytes == recorded  OK". A stranger's key, funded with 1 SOL
and with no right over the program, ran
`solana program extend <T> 10240`: accepted, the deploy slot moved (1053
→ 1063), and the same check still read "== recorded", with "10,240 zero
bytes behind them", exit 0. After the multisig's upgrade to version 2
the check with version 1's hash was marked (exit 1) and with version 2's
it was not. The spill received the buffer's 4,934,640 lamports and
71,270,400 more: the rent of the stranger's room, which this validator's
upgrade gives back ("What is not a copy"). Last, a buffer of version 1
was written and handed to vault 0: the deploy key could not close it,
`ops/throwaway.mjs --close-buffer <B> --to <the payer>` named its 544
bytes by the recorded hash and printed the Close, the multisig executed
exactly the printed transaction, and the buffer's 4,934,640 lamports
were at the recipient to the lamport.

**The IDL step, 31 of 31.**

Two things were measured beside the scripts, on the same ledger. An
`extend` in the slot of the deploy itself is refused ("Program was
extended in this block already"). And an upgrade to a larger binary with
no `extend` before it — a 544-byte program, a 185,600-byte binary — was
accepted here: the account grew to 185,645 bytes, paid out of the
buffer's lamports, the rest at the spill. That is SIMD-0433 again; without
it — mainnet when the checklist's facts were read — the loader asks for
the `extend` first (checklist, A.4), and that was not run here.

## The app's transactions on a chain

The gate holds each of them against fakes
(`tests/app-transactions.test.mts`; `tests/catalog.test.mts`, section
11); the whole normal run was made on a fresh ledger, and the two-chunk
run on a ledger of its own.

**The last buy of a curve.** The graduate phase and the rewards phase's
USDC token ask the app's quote for twice what is left, take the amount
its refusal names (`TooLargeBuy.maxRaw` — what the trade box's "Fill in
what is left" puts into the field) and buy that. The two "curve is
complete" checks say so, and fail when the last buy was any other
amount.

**A pool trade's build.** `dammSwapIxs` asks for the pool's place in the
registry once, reads its row as one slice of 88 bytes, and takes our
position from the session's lookup of the migration, which it waits for
three seconds at most, in every case, once per pool: the adversarial
run's case of a stranger's position in the row builds a trade with no
token page before it and expects OUR position — which only the lookup
knows — to be claimed and recorded by that trade.

**The whole run:** the ten phases 19 / 10 / 17 / 12 / 21 / 2 / 23 / 8 /
96 / 18 — **226 of 226**; the adversarial run **255 of 255**; the IDL
step 31 of 31 (accounts of 3,538 and 1,500 bytes); the throwaway step 37
of 37. **The two-chunk run:** init 19/19, chunks **38 of 38**.

Not sent (read against the handlers, not executed): a rebate larger than
what the pot holds; a covered hour with an empty pot; the cap on a fee
paid in USDC; a fee in both currencies or two swaps in one transaction;
the fee wallet as the trader; a USDC fee paid with `TransferChecked`;
`register` of a pool that migrated before it was ever registered;
`open_chunk` under a stranger's config. And three windows stay windows:
a star purchase by swap between half of the quote's expectation and its
maximum, the app fee in USDC on the curve within one per cent of the
trade, Meteora's referral share "more than nothing".

## The adversarial run (`rehearsal/attack.mts`)

After the ten phases, the hostile transactions — what an attacker would
send against the deployed programs — each refused by the right program,
with an honest control beside it so a refusal is never the harness being
broken. Most are held to ONE code — the money program's and the
registry's own, the DBC and the DAMM v2 program's 2001, 2003, 2012,
2014, 2040, 6041, 6052, 6053 — and to the program that raised it. Where
Anchor refuses an account before our code runs, a case accepts any of
Anchor's constraint codes and prints "one of …" beside the code it got.

```bash
export MONEY_SO=~/rehearsal-target/deploy/nippin_burn.so   # the money program's binary of step 5; without it section 6 has one check less and the last line calls the run partial
npm run rehearsal:attack        # the environment of step 7, the state of the phases
```

1. **The vault cannot be touched except through the program**: a transfer,
   a close, a burn, an owner change on the vault's token accounts by a
   stranger (the token programs' owner mismatch); the vault PDA and the
   claimer PDA named as signers without our program (no key exists — the
   node refuses the transaction at signature verification).
2. **The claims**: paying into a stranger's accounts, the other config,
   the other pool, a stranger's account as Stats; a stranger's DBC config
   that names OUR claimer as fee claimer, with a token launched under it —
   the money program refuses both its claims (`UnknownConfig`); a fresh
   token graduated inside the run so that the migration lookup is tested
   on a migration the ledger still holds — with **forty-five transactions
   that name its migration address, sent before it graduates** (more rows
   than the lookup reads; each a transfer of a few lamports that carries
   the address as one more account) — and, before its honest migration,
   **the migration sent under each of the six static DAMM v2 configs of
   the DBC pool authority** (whoever migrates names the config, and under
   another one the pool would lie at an address the registry and the app
   do not derive): refused by the DAMM v2 program, 6041
   `InvalidConfigType`. Then the creator's and the claimer's position
   found by the lookup behind those forty-five rows — and found again when
   it may read ONE transaction: the pool says when it was created, and the
   transaction nearest that point is read first — and **a stranger's dust
   position recorded before ours**: a billionth of the pool's liquidity,
   locked, its NFT handed to a token account of the claimer,
   `record_position` into the empty row — the registry takes it. The app's
   next trade still carries the claim on OUR position (the lookup knows
   it) and a `record_position` that puts ours into the row; of its riders
   only the claim on the stranger's position is left out; the dust offered
   again is refused (`PositionNotBetter`). Then the creator's position
   offered to the claimer's claim — refused by the DAMM v2 program, whose
   check of the NFT's holder it is (6053 `InvalidAuthority`) — and the
   hand-built claim on our position.
3. **The burn**: below the minimum, above the allowance, a cap below the
   floor; another account in the pump-pool slot, the pool's accounts
   swapped or replaced by the attacker's, another account as Stats or as
   the history, the attacker's account as the vault's, another mint as
   NIPPIN, someone else's NIPPIN account, the vault's USDC account in the
   quote slot, truncated data; **the sandwich** — the pool pumped with 20
   SOL and the burn in the same transaction, charged the honest hour's
   floor (the high-water mark; the pumped reading alone would have asked
   ~45% less); the USDC side with swapped or forged reference vaults;
   `record_price` with forged pool accounts; the honest burns of both
   currencies.
4. **The stars**: on a non-mint, zero and eleven stars (the cap is ten),
   a cap below the cost, someone else's NIPPIN; the sandwich on a star
   (the hour's price).
5. **The registry**: a migrated pool touched without or with the wrong
   DAMM pool, the other config's page, another pool's marker, a
   non-pool; the stranger's pool registered (`UnknownConfig`), the
   launched pool registered twice (idempotent by design: lands, appends
   nothing), a non-pool; chunks out of order; `record_position` with the
   creator's position, on a pool that has not migrated, with our own
   again (a no-op: it lands and the cold page is byte for byte what it
   was), and with an
   **empty position the attacker gifted to the claimer**
   (`PositionNotBetter` again — the row already holds a position with
   locked liquidity and an empty one is not better; `WrongPosition` is
   the code for a position of another pool or without the claimer's NFT,
   which the check accepts too — the migration lookup never sees the
   gift; and the offer is SENT past the simulation: it lands, fails on
   the chain with the same code, and the row is read then).
6. **The programs' authority**: a stranger cannot take either upgrade
   authority — the loader's "Incorrect authority provided" for both
   programs — or upgrade with their own key; both programs still show
   the payer.
7. **The slots, the CPI surface, the orderings**: 7.1 every derived or
   pinned slot of the burn substituted (the claimer in the
   vault-authority slot, mallory as the event authority, the token
   programs crossed, the reference vaults swapped or mallory's, the
   vault's own NIPPIN account or the pump pool's as the delivering
   account, the deployer as payer signed by mallory only); 7.2 what the
   slots allow that costs the vault nothing (the self-payout lands and
   the vault keeps every lamport; NIPPIN gifted into the vault is burned
   and credited to the next caller; two burns in one transaction); 7.3
   the claims' CPI surface into Meteora, every forwarded slot (the
   vault's USDC account in the base slot with `max_base = u64::MAX`; the
   DBC program refuses 2012/2014/2001/2040, the DAMM program
   2001/2003/2012; another account in the event CPI's program slot →
   `MissingAccount` from the runtime; `crank_claim_lp` with the mints or
   the receivers swapped → 7006, both swapped → DAMM 2001; a second
   creation-fee claim → DBC 6052, or it lands and yields nothing); 7.4
   the USDC path; 7.5 the stars; 7.6 the registry's pages and markers
   with a pool launched WITHOUT the app (anyone registers it, a touch
   inside the ramp is a snapshot, anyone claims its creation fee; every
   wrong page, marker, index or chunk `WrongPda`; the idempotent no-op
   on a registered pool offered to the wrong config's pages — judged, on
   the simulated END STATE of the five accounts a registration writes,
   with a registration that does write as the control) and **the snipe
   nobody touched**: a 2 SOL buy through the DBC program inside the ramp
   with the riders stripped, no touch, the first touch after the ramp
   stores score 0 and `fee_seen` = the counter, and the list shows
   nothing for it; 7.6b the app's "Trending" for a migrated token
   between two touches (the live counter is DBC fee + DAMM fee, as the
   program's); 7.7 **the clock on the would-be base**: the ring filled
   to within 0.021 SOL, a dump 1% under the hour's minimum recorded, the
   `record_price` that carries it CLOSES the clock, the minimum refused
   7015, and a `record_price` sent after it leaves the clock closed.
8. **The rebate**: seven accounts of `reward_trade` bent one at a time
   (the payer's NIPPIN account 7006, someone else's pot 2006, the pump
   pool / the reference vaults / another sysvar 2012, three wrong launch
   pools 7022), then the trade around it: a lookalike fee wallet and a
   USDC fee on a SOL trade 7018, the payer's swap with mallory's fee and
   reward 7022, a bare 0.5 SOL fee 7022, two rewards 7019, the hostile
   CPI wrapper five times and once 7021, and the wrapper DISGUISED as a
   reward by its own instruction data, five times and once, 7021 by the
   program id alone; and the honest control with every rider (1,014
   bytes, about 232,000 CU).

**The total is compared.** A full run — the ten phases before it,
`MONEY_SO` and `REHEARSAL_WRAPPER` set — counts 255. Without the
binary it counts one less, without the wrapper four less, and the last
line calls the run partial. Any other total exits 1 as "NOT A PASS":
the three places that hang on the validator's history (sections 2, 5
and 7.3: fifteen, nine and twelve checks) fail when the lookup finds
nothing, and the four places that need room in the allowance or a
readable row say "(skipped: …)" and are named in the last line. The
buys that carry the fresh token's curve to its end are as many as the
chain asks for: each prints its line, and together they are one check.
The attacker's key for section 6 is written into `REHEARSAL_KEYS`
(`mallory-<pid>.json`, readable by its owner only) and removed when the
section is through.
