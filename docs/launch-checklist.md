# Launch checklist and the hand-over to the smart-contract multisig

The sections follow the order of the day — the configs come before the
build they are compiled into, the IDL before the hand-over that would
lock it, the lookup table before the app build that pins it. Checked
against the Agave CLI source (`cli/src/program.rs`), the BPF upgradeable
loader, the Squads v4 program source and SDK, ar.io's registry and ANT
sources, the Metaplex Core SDK and mainnet reads. Steps 3, 4, 6, 8, 8a
(both accounts), 9 and the app's part of 17 were executed on a local
validator carrying exact mainnet copies of the third-party programs and
accounts, with the launch's own scripts and the app's own transactions
(all ten phases and the adversarial run — `rehearsal/README.md`); step 7
by `rehearsal/idl.sh`, whose byte counts step 7 gives; the multisig's
steps (10, A.5, the IDL change through the multisig, a Memo by vault 0)
have run on the local validator through the real Squads v4 program
(`rehearsal/idl.sh`, `rehearsal/throwaway.sh`).

Mainnet facts behind it: `SetAuthorityChecked` is active (the CLI's
default hand-over path requires the *new* authority to sign, so the flag
below is mandatory for a PDA); `CreateAccountAllowPrefund` (SIMD-0312)
is active since epoch 979 (read) — Anchor 1.2.2's `init` sends it over
an address that already holds lamports, in both programs; SIMD-0433/0685
are not active, so a larger binary needs `solana program extend` first
(what changes for an upgrade through the multisig once it is active
stands in section A.4); the Squads v4 program is immutable; its on-chain
`multisigCreationFee` is 0 (the 0.1 SOL is the Squads app's fee, not the
protocol's); fresh ANTs are Metaplex Core assets with only an
`attributes` plugin and no freeze or transfer delegate, so nothing
blocks a transfer to a PDA.

★ = irreversible, or reversible only with 2-of-3.

**Before anything is pasted**: the Mac's default shell, zsh, does not
take a `#` on a typed or pasted line for the start of a comment — the
words behind it become arguments (`mkdir -p target/idl # …` makes seven
folders; a `PM=… # …` line leaves the variable wrong). Many copy lines
here, in the guide and in `rehearsal/README.md` end in such a comment.
`setopt interactivecomments`, typed once in the terminal, makes zsh read
them as bash does; the guide's Part 1 puts the line into `~/.zshrc` so
that every new terminal has it.

## 0. Before the day

- The zip checked before anything is typed:
  `shasum -a 256 <the zip you received>` equals the figure received on a
  second channel (the message that delivered it names the figure and the
  line count of `SHA256SUMS`; every zip carries its own, so compare with
  the message that delivered YOURS), then, unpacked,
  `shasum -a 256 -c SHA256SUMS` — one `OK` per line of `SHA256SUMS`, the
  count the message names, and nothing else (the zip + `SHA256SUMS` is
  the code channel). How both are made is in the tree:
  `bash scripts/make-zip.sh <a folder outside the project> <name>.zip`,
  after a green `npm test` — its header names what goes in, what stays
  out by name and what stops it; `SHA256SUMS` is one
  `<sha256>  ./<path>` line per file (two spaces) in byte order, itself
  not listed; the same tree gives the same zip.
- `npx -y npm@10.9.9 ci --ignore-scripts` in the project AND
  `(cd ops && npm ci --ignore-scripts)` — the scripts of `ops/` have
  their own packages and the gate runs two of them. The lock file is
  installed with npm 10: npm 11.2 and later refuse it (`npm ci` ends in
  "lock file's react@19.2.0 does not satisfy react@19.3.1"), and the
  Node of today brings npm 11. Then `npm test` green — the one gate: the
  twenty-three test files of `tests/` (stress, differential, tx, swap,
  raydium, paid upload, readback, image, and the launch scripts against
  a lying endpoint), `npm run validate` (the config's three checks, a
  stage of the gate), the money program's 89 unit + 13 property tests,
  the registry's 25, and `install-check` FULLY INSTALLED (the gate
  executes no instruction of either program — the rehearsal below does,
  and both are run on the same source); both programs (money, registry)
  built reproducibly; hashes archived beside the `.so` files; the local
  rehearsal of step 1 run once more on the final source (every phase
  green: init, launch, trade, graduate, usdc, record, burn, stars,
  rewards, swap), then the adversarial run.
- The multisig created and checked (section A); the throwaway-program
  upgrade rehearsed **on mainnet with the real devices** (section A.5:
  device 1 proposes, the Mac is off, device 2 approves — that is the test
  that the devices are separate); seed backups on steel.
- **The community wallet (the treasury multisig, which funds the pot in
  step 8b) is a real 2-of-3**: all three members have signed a proposal
  within the last month — a member that has not makes it a 2-of-2 in
  practice — or `RemoveMember + AddMember` first. (The fee wallet is a
  plain wallet with one key, not a multisig.)
- **The Mac witness build**: a Mac builds the two programs in a Linux
  container (`scripts/build-linux.sh`; `docs/mainnet-guide.md`, Part 1.4
  — the native build on Apple silicon gives the same instructions in
  another order, `40f1301c…` for the test ids). With Docker Desktop
  running, the TEST environment of `docs/binaries.sha` (its lines 6–8,
  the five variables — the three `export` lines below are those lines)
  and the zip's source, in a terminal of its own that is closed
  afterwards (these are the TEST addresses; the day's build exports its
  own):

  ```bash
  cd ~/nippin
  export NIPPIN_CONFIG_SOL=4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo NIPPIN_CONFIG_USDC=371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7
  export NIPPIN_BURN_PROGRAM=8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z NIPPIN_DAMM_MIGRATION_CONFIG=A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck
  export NIPPIN_APP_FEE_WALLET=ETBJtqgQhryPyEttzJ7cybYXGGWQ2Rk3tbuC5GvQgz5s
  bash scripts/build-linux.sh ~/witness-out
  ```

  The last lines must print **`4fd749ba…` for `nippin_burn.so` (401,144
  bytes) and `7ff2e932…` for `nippin_registry.so` (177,984)**, or stop —
  every recorded hash was built on Linux x86_64 (Agave 4.4.0,
  platform-tools v1.57), and this build is what shows that the
  container on the Mac gives the same bytes, so that you can later
  reproduce the mainnet hash yourself from this source and the five
  addresses. (The container prints `cargo-build-sbf 4.5.0`, `Default
  platform-tools: v1.57`, `Default Rust: 1.95.0` first; the image pins
  the release and the tools by their sha256.)
- ★ (money) **Buy `nippin` now, not on launch day** — a permanent
  purchase is independent of everything else and the name can be sniped;
  point it at a placeholder txId. Right after the purchase run
  `node ops/arns-check.mjs nippin --owner <the purchase wallet>` once
  and keep its output: owner = the purchase wallet, no controller but
  the owner itself, no record owner on `@`, plugins = attributes only,
  and the `update authority` line — step 13 holds the same line against
  it after the transfer.
- **The paid upload route measured once** (the guide's section 9.1):
  `node scripts/arweave-paid-probe.mjs <a key with 0.01 mainnet SOL> --send`
  must end `THE PAID ROUTE WORKS`. It spends about 0.0003 SOL plus fees
  at the real upload service, which no test does; without it the first
  creator whose free quota is used up is the first to try the route.
- **The deploy wallet created and funded** (step 3 pays the two configs from it):

  ```bash
  solana-keygen new --no-bip39-passphrase -o ~/nippin-deploy.json
  solana address -k ~/nippin-deploy.json
  ```

  and **0.02 SOL or more** sent to the address the second line prints,
  now — 0.011948 SOL is the rent of the two configs of step 3
  (`create-configs.mjs` stops when the payer holds less than that plus
  fees). The rest is step 5's — or send step 5's whole sum now.
- **The helper wallet created and funded** (the next bullet uses it) — a
  key file of its own for what any funded wallet may pay and the deploy
  wallet therefore does not: the fee wallet's two token accounts (the
  next bullet and step 8a), the fee of the hot-wallet hop (8b), the
  recordings before the announcement (8c):

  ```bash
  solana-keygen new --no-bip39-passphrase -o ~/nippin-helper.json
  solana address -k ~/nippin-helper.json
  ```

  and **0.02 SOL** sent to the address the second line prints: 0.003 SOL
  is the two token accounts' rent, the rest the fees of 8b and 8c and a
  reserve. Keep the file as you keep the deploy wallet's.
- The fee wallet: **a plain wallet with one key** (not a Squads vault;
  whoever holds that key holds the fee stream until a program upgrade) —
  a wallet whose key YOU hold and sign with (a hardware or software
  wallet of yours): never an exchange's deposit address (a plain system
  account too, so the scripts' shape test passes it, but nobody on your
  side can sign for it and its USDC account would be created for a
  stranger), never the deploy wallet, never a multisig member key; its
  address in the app env (`NEXT_PUBLIC_APP_FEE_WALLET` in `.env.local`,
  step 4's `export NIPPIN_APP_FEE_WALLET=` in the build shell, and the
  same value as `NIPPIN_APP_FEE_WALLET=` in `.env.local` for step 11's
  compare — three places, one address);
  **funded with more than 650,240 lamports (0.00065024 SOL)** —
  mainnet's rent-exempt minimum for a 0-byte account, (0 + 128 bytes) ×
  5,080 lamports, read; 890,880 on the rehearsal validator. A transfer
  of less into an account that does not exist yet is refused by the node
  ("insufficient funds for rent"), so send 0.001 SOL or more; and a SOL
  fee into an account that does not exist yet fails the whole trade.
  (The scripts of steps 9 and 11 read the balance back and stop under
  the minimum.) **And its USDC and WSOL token accounts created** (step
  8a has the commands; the app skips the USDC fee, and on every trade
  Meteora's referral, while the account of that trade's currency is
  missing — and says nothing about it: there is no fee line in the app).
- The gateway domain that goes into `createdOn` decided: the name at
  `ar.io` — `https://nippin.ar.io`, the one address that is given out.
  Measured, read-only: the name answers there as it does at
  `turbo-gateway.com` — the same target and the same headers; `/raw/<id>`
  of another upload under the name's host gets the name's own fallback
  page; `/<id>` is redirected to that id's own host; a path the manifest
  does not know gets the fallback page, status 200. `ar.io` without a
  name in front is that company's website and serves no id
  (`https://ar.io/<id>/` is a 404): every address of step 11 and step 16
  that names an id is at `turbo-gateway.com`. Not an address at
  `arweave.net` — measured: it showed no name registered lately (two of
  two answered 404, and `nippin` a third), an older target for two of
  four older names, and it serves anybody's upload at `/raw/<id>` under
  every name's host.
- The language set is closed: English and Chinese, final; no text
  changes after the freeze without a new version.
- The free RPC endpoint list and the user field in the app; the Verify
  footer line. (The static export is verified from
  `https://<gateway>/<txid>/` in step 11 — there is none before the day.)

## 1. Local rehearsal

`rehearsal/README.md`, in the launch's order: the mainnet copies
(`rehearsal/fetch-mainnet.mjs`; every file pinned by its sha256 in the
manifest) → the validator (`rehearsal/validator.sh`, which reads the
snapshot against those checksums before it loads it) → configs with
`scripts/create-configs.mjs` → build **into `~/rehearsal-target`**
(`CARGO_TARGET_DIR`; never into `burn-program/target/deploy`, where the
mainnet build of step 4 lives) → deploy → the lookup table, frozen → the
ten phases of `rehearsal/rehearsal.mts` (init, launch, trade, graduate,
usdc, record, burn, stars, rewards, swap), every transaction put together
from the app's own builders, then `rehearsal/attack.mts` (the adversarial
run, the hostile CPI wrapper of `rehearsal/attack-wrapper` deployed beside
the programs), then `rehearsal/idl.sh` and `rehearsal/throwaway.sh` (step
7 and section A.5, through a multisig the real Squads v4 program makes on
that ledger). **In a COPY of the tree** (`rehearsal/README.md`, step 0):
the rehearsal writes its own program ids into both `declare_id!` lines and
`Anchor.toml`, and left in the launch tree they turn `npm test` red and
make `verify-binary` refuse the recorded binary — or put the test ids back
afterwards (the README's step 10).

## 2. Keys

**One macOS user for the whole day**: the project (`~/nippin`), the
tools of the guide's Part 1 and the key files below are all in one home.
Two users would not do: steps 4 and 6 read the keys in the very shell
that builds (`verify-binary --program-keypair`,
`solana program deploy -k`), and for a second user every
`~/nippin-….json` would point into the wrong home.

In that user: generate the two program keypairs → ids (their two lines
are in the guide, Part 4); generate the two config keypairs → addresses:

```bash
solana-keygen new --no-bip39-passphrase -o ~/nippin-config-sol.json     # prints `pubkey:` — the SOL config's address
solana-keygen new --no-bip39-passphrase -o ~/nippin-config-usdc.json    # the USDC config's
```

(`solana-keygen new` refuses a path that holds a file — "Refusing to
overwrite … without --force flag"; never add that flag on the day.)
Encrypted offline copies of all four. All four are "worth everything"
until used (the program keypairs until deploy, the config keypairs until
the configs exist). The names every document uses:
`~/nippin-deploy.json` (the deploy wallet, step 0),
`~/nippin-helper.json` (the helper wallet, step 0),
`~/nippin-burn-mainnet.json`, `~/nippin-registry-mainnet.json`,
`~/nippin-config-sol.json`, `~/nippin-config-usdc.json` — one set of
paths in every command (the configs' command of step 3 reads the deploy
wallet's file, the two configs' and the money program's in one shell —
the registry's too with `--registry-keypair`).

Four more wallets take part in the day; each is named here once:

- **The upload wallet** — the keypair `upload-site.mjs --keypair` signs
  the site's upload with (step 11). It pays in Turbo credits, which
  `--top-up` buys with SOL from the same key. The upload wallet is a key
  of its own, never the deploy wallet (every file of the site carries its
  signer's key for good) — make it here, `solana-keygen new
  --no-bip39-passphrase -o ~/nippin-upload.json`; it is what the documents
  call `<the upload wallet's key file>`. Step 5 funds it. Its address is
  one of the recorded values.
- **The helper wallet** — the key file of step 0
  (`~/nippin-helper.json`), for what any funded wallet may pay and the
  deploy wallet therefore does not: the fee wallet's two token
  accounts (8a), the fee of the hot-wallet hop (8b) and the recordings
  before the announcement (8c).
- **The purchase wallet** — the wallet you bought the name `nippin`
  with (step 0). It holds the name's ANT until step 13 and sends step
  12's `set_record`.
- **The ops balance** — wherever you keep the SOL for the running
  costs: a wallet of yours, read by nothing in the project. Step 17
  moves the deploy wallet's surplus there.

What the chain keeps about these wallets: whichever wallet sends
another its first SOL is tied to it for good, readable by anyone, and
so is every later transfer between two of them. These documents name no
sender for the first SOL of the deploy wallet, the fee wallet, the
upload wallet, the helper wallet, the purchase wallet, the probe key,
the three member keys and vault 0: where it comes from is yours to
decide, and one sender for several of them ties those to each other.

## 2a. One endpoint — what every launch script's DONE is worth

Every script of the day — `create-configs.mjs`, `initialize.mjs`,
`create-lookup-table.mjs`, `record-hour.mjs`, `upload-site.mjs
--check-env`, `ops/squad-check.mjs`, `ops/arns-check.mjs` — reads,
simulates, confirms and reads back through ONE endpoint: the public
node, or the one named by `--rpc` / `NEXT_PUBLIC_RPC_URL`. The app takes
one endpoint's word for a quote's price and for a rider's failure
(`docs/app.md`); the scripts ask one. Measured against a lying endpoint:
an endpoint that answers "confirmed" for a transaction it never
forwarded and then serves the account the transaction would have created
makes every script print its DONE — "BOTH CONFIGS READ BACK RIGHT" (27
of 27), "DONE: both programs initialised", "DONE … and is frozen", "the
light is on. Announce now" — while nothing exists on the chain; an
endpoint that says "no authority" for a table that has one passes
`--check`; one that says "30 covered" for an empty hour ends 8c at once.
What no endpoint can do: change a value the scripts send — the configs'
27 fields and the claimer are built from `scripts/build.mjs` and the
keypairs — with one exception: of the lookup table's 125 addresses 91
are computed (`lib/lookup.ts`) and 34 are what the endpoint says — the
pump pool's coin creator, from which two addresses are derived, and
pump's fee recipients with their WSOL accounts, read from its
`GlobalConfig`: the eight protocol fee recipients and the eight buyback
fee recipients (every pump trade names one of each). A lying endpoint
can put wrong ones into a table that is then frozen; the `--check`
through a second endpoint, below, reports them as missing, and the price
is the rent of one table and a new one. The same report comes when pump
replaces one of its recipients AFTER the table was made: `--check`, and
step 11's `--check-env`, then say that the table holds 123 of the 125
addresses (`--check-env`'s sentence names another config, registry id or
fee wallet as the cause; it is this one when nothing of the environment
changed). The table itself still works — a trade that names the new
recipient is 62 bytes larger — but the two scripts refuse it: make a new
table (step 9 again, its rent once more) and pin that one. Nor can an
endpoint make the chain accept a second creation — a config, `Stats`,
the root and the indexes refuse a second `init`, so a false "expired and
unknown" or a stale "no account yet" costs one network fee ("landed and
FAILED: {Custom: 0}"), never a second rent; the config keypairs are the
way back (the same addresses, so nothing built on them is wasted) — keep
them until an honest endpoint has shown the configs. So before the step
that builds on a DONE — step 4 on step 3, steps 9 and 11 on step 8, step
11 on step 9, the announcement on 8c — repeat the read-only check
through a SECOND endpoint, one of the app's free list (`lib/rpc.ts` —
PublicNode, Pocket Network or Solana Vibe Station; as measured the first
takes ten accounts in one read, the third two — the scripts send no read
of more than ten, so through the third `initialize` and `record-hour`
stop at their first read of the burn state: use one of the first two for
those. PublicNode and Pocket refuse `getProgramAccounts`: through them
`squad-check`'s spending-limit line reads "NOT READ — this endpoint
refuses getProgramAccounts …" and the tool ends with exit 3 — nothing
that was read differs, but not everything was read; that line is read
through the scripts' own default endpoint, and Vibe Station answered the
question, so `squad-check` through it reads every line) or an explorer;
the `--readback` line needs `NIPPIN_BURN_PROGRAM` in the shell as step 3
exported it (the script stops without it):

```
node scripts/create-configs.mjs --cluster mainnet --readback <SOL> <USDC> --rpc <another free endpoint>
NEXT_PUBLIC_RPC_URL=<another free endpoint> node scripts/initialize.mjs --cluster mainnet --payer ~/nippin-deploy.json   # the dry run: "NOTHING TO SEND — everything exists" there too
NEXT_PUBLIC_RPC_URL=<another free endpoint> node scripts/create-lookup-table.mjs --check <table>                           # "OK: complete and frozen." there too — AND the same NEXT_PUBLIC_LOOKUP_TABLE_HASH= line, all 64 characters
NEXT_PUBLIC_RPC_URL=<another free endpoint> node scripts/record-hour.mjs --cluster mainnet --payer ~/nippin-helper.json # the dry run's coverage and light there too
node ops/squad-check.mjs <MULTISIG> <PROGRAM_ID> --rpc <another free endpoint>
node scripts/upload-site.mjs --check-env --rpc <another free endpoint>                                                     # step 11's read-back (configs, table, its pinned hash, fee wallet) there too
```

(The shell variable wins over `.env.local` in these scripts — that is
what makes the override work; **never** prefix `upload-site.mjs` with it:
its build would compile that endpoint into the bundle as every reader's
first endpoint — that script refuses any `NEXT_PUBLIC_*` value that came
from the shell and takes the read-back endpoint from `--rpc` instead.) Or
open the signature the script printed on an explorer. A DONE that two
endpoints repeat is the chain's word; one endpoint's is that endpoint's.
The hash line of step 9 is the same: `--check` judges "complete" by
membership and hashes the addresses in the ORDER the endpoint served
them, so a permuted copy prints "complete and frozen" with another hash —
pinned, that hash would make every session refuse the real table (the
riders dropped for size on every curve trade, "Bought." shown), and
`--check-env` (step 11) would refuse the pin only if ITS endpoint serves
the honest order. Two endpoints printing the same 64 characters is what
makes the pin the table's.

## 3. ★★ Create the two configs — the point of no return

`export NIPPIN_BURN_PROGRAM=<the money program's id>` (the script
refuses without it), then
`node scripts/create-configs.mjs --cluster mainnet --dry-run --payer … --config-sol … --config-usdc … --program-keypair … --registry-keypair …`
(the deploy wallet, the two config keypairs and the money program's
keypair of step 2 — the script refuses to send on mainnet unless the
keypair's public key equals `NIPPIN_BURN_PROGRAM`, the id the claimer
written into both configs for ever derives from; `--registry-keypair`,
the registry's file, is optional — given, the script refuses the
registry's address as a config's and as the payer's: the five key files
share one prefix): the endpoint's genesis hash, the quote mints, the
rent, the balance, nothing at the two addresses yet, each built
transaction decoded and compared with what is wanted (27 fields, the
threshold, the curve — "as BUILT"), both creations simulated — then the
same with `--send` and `create` typed. The script reads back 27 fields
**and** names the irreversible ones: `fee_claimer == the claimer PDA`
(not the vault), the quote mint, `activation_type == 1 (Timestamp)`,
`collect_fee_mode == QuoteToken`, the token type,
**`partner_permanent_locked_liquidity_percentage > 0`** (the registry
records a graduated pool's position only with permanently locked
liquidity; an unlocked or vesting partner share would never be
recorded), DAMM v2, immutable, the incinerator; it creates the USDC
config only when the SOL one read back right, and exits 0 only when both
did. Archive `configs-created.mainnet.json` with the hashes. The
addresses go into the build environment (step 4) — this step comes
BEFORE the build. A wrong field means that config is garbage *and* the
programs would pin its address — the only repair is a new config pair
(back to this step with fresh keypairs; nothing was built on it yet).
That is for a config that was READ and is wrong. A config the script
could not read back — it reads a second time after four seconds, then
says "CREATED (signature above), NOT READ BACK — nothing is known to be
wrong" and ends "NOT FINISHED" — is not that case: run the same command
again with `--resume`, or
`--readback <SOL> <USDC> --rpc <another free endpoint>`, and make no new
pair because of it. If the run stops between the two sends (an RPC that
stops answering — the script keeps asking for two minutes, then names
the signature; a closed terminal), run the same command again with
`--resume`: a config that exists and reads back identical is kept, the
missing one created (rehearsed, and again with an RPC that went dead
right after the first send: 80 "asking again" lines, the signature, exit
1; `--resume` kept the SOL config and created the USDC one; a read that
fails right before the second send ends "NOT FINISHED: the USDC config
was NOT sent … --resume" with the record written). The record
`configs-created.mainnet.json` is written by every run — the interrupted
one with the unconfirmed signature, the resumed one with the kept
config's creation signature read from the chain. The endpoint: the
script does NOT read `NEXT_PUBLIC_RPC_URL`; when the public endpoint
answers 429, `--rpc <url>` names another one and the genesis check still
applies.

## 4. Build

**`NIPPIN_APP_FEE_WALLET` in the build environment** — the money program
pins the app's fee wallet; the mainnet build takes the real wallet, the
same address as `NEXT_PUBLIC_APP_FEE_WALLET` (`verify-binary.mjs` and
`upload-site.mjs` compare the two when both are in the shell or
`.env.local` — so write `.env.local`'s addresses BEFORE this step's
`verify-binary`, or every pair line is a note and nothing is compared; a
mismatch means no rebate ever, with the light green; `verify-binary.mjs`
compares the other env-pinned pairs the same way —
`NIPPIN_CONFIG_SOL`/`NEXT_PUBLIC_CONFIG_SOL`,
`NIPPIN_CONFIG_USDC`/`NEXT_PUBLIC_CONFIG_USDC`, the registry's
`NIPPIN_BURN_PROGRAM`/`NEXT_PUBLIC_BURN_PROGRAM`, and the DAMM migration
config against the app's default — a program pinning a config the app
does not use claims nothing and pays no rebate, the light green, until
an upgrade), and a change of the fee wallet is a program upgrade.
**The address itself is checked first by eye** (two scripts also read it
back from the chain, below — they catch a typo that is nobody's account,
not one that is somebody's): both variables are typed from the owner's
wallet app, so a consistent typo pins a dead wallet for ever (SOL fees
would fund it; a repair is an upgrade plus a new app version) — read the
address off the wallet app twice (the receive screen, and the account
list) and compare all 44 characters on two screens, as step 10 does for
the smart-contract multisig's vault 0; step 0 funded that very address,
and two scripts read it back from the chain: `create-lookup-table.mjs`
(step 9) stops when the address has no account on mainnet ("no account
on this chain — step 0 funds the fee wallet with 0.001 SOL or more; an
address with no account is a typo or the wrong chain"), and
`upload-site.mjs --check-env` (step 11) requires the fee wallet it
compiles to be among the frozen table's addresses. The two screens
remain the FIRST check: a typo that is a funded PLAIN account of
somebody's passes both scripts — both also read the account's SHAPE and
stop on a program, a token account (the fee wallet's own WSOL account is
one line below it in every printout), another program's PDA, or a
balance under the 650,240-lamport rent minimum ("not a plain wallet —
owner …, N bytes"; "UNDER mainnet's rent-exempt minimum"); a plain
wallet IS that shape — owner the System Program, 0 bytes, not executable
— once step 0 has funded it. `NIPPIN_DAMM_MIGRATION_CONFIG` is pinned in
the money program too: the same five variables for both programs.

Program ids into both programs' `declare_id!` and `Anchor.toml`; the
config addresses, the money program's id, the DAMM migration config and
the app's fee wallet into the build environment (`NIPPIN_CONFIG_SOL`,
`NIPPIN_CONFIG_USDC`, `NIPPIN_BURN_PROGRAM`,
`NIPPIN_DAMM_MIGRATION_CONFIG`, `NIPPIN_APP_FEE_WALLET` — each program's
SBF build fails without the four it reads: the money program without all
but `NIPPIN_BURN_PROGRAM`, the registry without all but
`NIPPIN_APP_FEE_WALLET` (measured), so a mainnet binary can never carry
the test addresses); the same addresses into the app env, together with
`NEXT_PUBLIC_CLUSTER=mainnet-beta` (the example's line; `initialize.mjs`
stops at any other value by name); **then, before the build, the two
configs read back under the names the build gives them, exit 0:**

```bash
node scripts/create-configs.mjs --cluster mainnet --readback $NIPPIN_CONFIG_SOL $NIPPIN_CONFIG_USDC
```

(`verify-binary` below finds each pinned address anywhere in the file
and cannot tell which constant holds it — it refuses one address under
two names, but the two config addresses SWAPPED in the environment pass
it, and such a build claims nothing until an upgrade; the readback
compares each address with its currency's parameters, the quote mint
first, and stops on a swapped pair); final build of both programs with
`--arch v3` and **one `--manifest-path` per program** (a workspace build
produces different bytes — `docs/mainnet-guide.md`, 1.4), twice, hashes
equal (on a Mac: `scripts/build-linux.sh` into two folders, then the two
files copied to `burn-program/target/deploy/` — the guide, 5.2); record
the sha256 of each `.so` (the static export's hash is step 11's, after
the table of step 9 exists); freeze the source (a comment
edit that moves a line of code changes the binary;
`docs/binaries.sha`).
`node scripts/verify-binary.mjs <so> --program-keypair <that program's keypair>`
on **both** `.so` files with the five build variables in the shell (it
refuses to run without them — the expected values are the shell's, never
guessed; the keypair is read for its public key, which must equal
`declare_id!` — deployed under another one, the program would reject
every call). On a Mac the hash is `shasum -a 256`, not `sha256sum`. Then
the two IDLs: **`mkdir -p target/idl` first** — `cargo-build-sbf` never
creates that directory and `anchor idl build` does not either: without
it the command runs the whole host build (several minutes) and then dies
with "No such file or directory" — then
`anchor idl build -p nippin_burn --no-docs -o target/idl/nippin_burn.json`
and the same for `nippin_registry` (`--no-docs`: the IDL goes on chain
as the interface alone — names, types, error codes and their messages;
no comment of the source, no description; a host `cargo test`; the `.so`
keep their bytes — hash them again to see it; the five build variables
are not needed, rebuilt without them byte-identical), each identical to
`burn-program/idl/<name>.json` except the `address` field (the `diff` of
the guide, 5.5).

## 5. Fund

The deploy wallet with ≈ binary bytes × 5,080 lamports per program
(mainnet rent: 2.04 + 0.91 SOL for the money program's 401,144 and the
registry's 177,984 bytes — the test-id build's sizes; the mainnet build
differs by a few bytes) plus 0.5 SOL — **3.5 SOL**; with `--max-len` at
1.5 × the binaries 4.42 + 0.5 = **4.9 SOL** (optional: a larger upgrade
is preceded by `solana program extend`, which anyone may pay for — the
guide, Part 0's table); plus ≈ 0.03 SOL for the two IDL accounts of step
7 (0.0186 + 0.0083 rent at 5,080 lamports/byte for their 3,538 and 1,500
bytes — measured on a local validator — and their write transactions);
plus ≈ 0.028 SOL for step 8's accounts (Stats, PriceHistory at 2,473
bytes, the pot (165 bytes, 0.0015 SOL), the root, two indexes, four page
headers); plus 0.021 for the table of step 9 ((56 + 125 × 32 + 128)
× 5,080 lamports); plus the 0.011948 SOL the two configs of step 3 took
(0.005974 each for 1,048 bytes — step 0 funded the wallet for them).
**The upload wallet** (step 2): 0.02 SOL — the upload of step 11 costs a
few cents in Turbo credits, and `--top-up` wants its figure plus 0.01
SOL in the key.
**The helper wallet** (step 0 made and funded it): 0.02 SOL — 0.003 for
step 8a (two token accounts of 165 bytes, 0.0015 SOL each at 5,080
lamports/byte — the chain's figure for 165 bytes is 1,488,440
lamports), the fees of the recordings of 8c and of the hot-wallet hop
of 8b, and a reserve. The multisig's member keys and vault 0 were
funded when the multisig was made and rehearsed (step 0, section A):
check that each still holds ~0.05 SOL.

## 6. ★ Deploy (rent)

**First, one read:** `node rehearsal/fetch-mainnet.mjs --compare` — are
the foreign programs on mainnet still the ones the rehearsal ran
against? It reads the deploy slot and the upgrade authority of the nine
programs of the snapshot (DBC, DAMM v2, pump's two, Raydium, Metaplex,
Token-2022, Program Metadata, Squads v4) and the bytes of the seven DAMM
v2 configs, compares them with `rehearsal/mainnet/manifest.json` and
writes nothing; and it asks the same of three programs the NAME stands
on (`ant`, `arns_registry`, `mpl_core` — "watched": not in the snapshot,
their slots recorded in the script). "all as in the snapshot", exit 0,
is the answer wanted. A CHANGED line of one of the nine names a program
that was redeployed since: the rehearsal did not run against it — a
fresh snapshot and the rehearsal again (step 1) before anything is
deployed. A CHANGED line of one of the three watched programs is about
the name's tools, not about the rehearsal: do what the line says —
`ops/arns-check.mjs` on a live name, every line read, then the new slot
into `WATCHED` in `rehearsal/fetch-mainnet.mjs` — and the deploy does
not wait for a new rehearsal; the read's last line says which of the two
it is. (`--bytes` also downloads every program and compares its sha256:
20 MB.)

In the shell of step 4 (the five build variables still exported), on the
exact files: `node scripts/verify-binary.mjs` on both `.so` once more
and `shasum -a 256` equal to step 4's record — **immediately before**
the deploy, not an hour earlier (a rehearsal build after step 4 would
have written different bytes to the same path; the rehearsal therefore
builds into `~/rehearsal-target`, step 1). Then the deploy, both lines
whole (the guide's 5.3 has the same two lines):

```bash
cd ~/nippin/burn-program
solana program deploy target/deploy/nippin_registry.so --program-id ~/nippin-registry-mainnet.json --max-sign-attempts 150 --with-compute-unit-price 20000 -u mainnet-beta -k ~/nippin-deploy.json
solana program deploy target/deploy/nippin_burn.so     --program-id ~/nippin-burn-mainnet.json     --max-sign-attempts 150 --with-compute-unit-price 20000 -u mainnet-beta -k ~/nippin-deploy.json
```

(`--max-len ≈ 1.5 × the binary` on either line when room for a larger
upgrade is wanted — its rent is paid now.)
**The registry first, the money program last** (`initialize.mjs` waits
until BOTH are executable, so a money program deployed first would be on
the chain un-initialised for as long as the registry's deploy takes —
the moment the last paragraph of this step is about);
`solana program show <ID> -k ~/nippin-deploy.json -u mainnet-beta` →
length, authority = deploy key (the CLI refuses this read without a
keypair — "No default signer found" — though it signs nothing);
`solana program dump <ID> /tmp/x.so -u mainnet-beta` and its sha256
equal to the record (the dump is padded to the ProgramData length —
compare the first binary-length bytes:
`head -c <bytes> /tmp/x.so | shasum -a 256` on a Mac, `sha256sum` on
Linux). The deploy itself: without `--use-rpc` — on the launch day the
deploy through the public RPC with that flag was too slow and left a
buffer behind; the default path with the two flags above finished at
once.
**The 12-word box.** Every `deploy` prints, BEFORE it writes anything, a
box "Recover the intermediate account's ephemeral keypair file with
`solana-keygen recover` and the following 12-word seed phrase" — on a
deploy that succeeds too (Agave 4.4.0: the box, then `Program Id:` and
the signature; the buffer it names is consumed and
`solana account <buffer>` says AccountNotFound — ignore the box when
`Program Id:` follows). A deploy that stops — the CLI gives up, or you
kill it — has left that box on the screen with the buffer's address
under it (killed after 1 s, the box was there and the buffer held the
full rent). To continue: `solana-keygen recover -o ~/buffer.json` (type
the 12 words, ENTER at the passphrase prompt, `y` at the pubkey — it
must be the address the box named) and
`solana program deploy --buffer ~/buffer.json --program-id <keypair> <the .so> -k ~/nippin-deploy.json -u mainnet-beta`
finishes the deploy from it (0.0017 SOL of fees more, the buffer
consumed, the program's bytes equal to the file; rehearsed with a
provided buffer keypair); or
`solana program close <buffer> -k ~/nippin-deploy.json -u mainnet-beta`
takes the rent back (rehearsed: 1.380615 of 1.3806204 SOL returned at
the validator's rate). **A closed terminal loses the box**: then
`solana program show --buffers -k ~/nippin-deploy.json -u mainnet-beta`
lists every buffer the deploy key owns and
`solana program close <buffer> -k ~/nippin-deploy.json -u mainnet-beta`
(or `close --buffers`, all of them) takes the rent back (without `-k`
and `-u` these lines sign with the CLI's default keypair against its
default cluster — the lines typed when a deploy hangs) (7.144891 of
7.146 SOL across three stranded buffers) — the deploy is then started
afresh. The four lines, to copy:

```bash
solana-keygen recover -o ~/buffer.json
solana program deploy --buffer ~/buffer.json --program-id <that program's keypair> <the .so> -k ~/nippin-deploy.json -u mainnet-beta
solana program show --buffers -k ~/nippin-deploy.json -u mainnet-beta
solana program close <buffer> -k ~/nippin-deploy.json -u mainnet-beta
```

(The first two finish a deploy from the buffer the box named; the last
two list the deploy key's buffers and take one's rent back.)

**Then `initialize` at once — step 8, before step 7**. `initialize` is
permissionless and seeds the burn allowance's base with the pump pool's
reserve as it stands in that moment; from the deploy on anyone may send
it, in a moment of his own making (buy on pump, `initialize`, sell back
— one transaction), and the IDL of step 7 shows him the instruction's
shape. With the registry deployed first, the money program is the last
thing to land, and `initialize` sent right after its `program show`
leaves that moment as short as typing one line — the dry run, then the
same with `--send`:

```bash
node scripts/initialize.mjs --cluster mainnet --payer ~/nippin-deploy.json
node scripts/initialize.mjs --cluster mainnet --payer ~/nippin-deploy.json --send
```

It needs the four addresses step 4 wrote into `.env.local` and nothing
of steps 7–9. Then the readback of step 8, the seed line above all.

## 7. IDL — before the hand-over

For both programs, **now**, with the deploy key (the guide, 5.5; the
CLI is a pinned dependency of `ops/` — installed in step 0):

```bash
ops/node_modules/.bin/program-metadata --rpc <RPC> --keypair ~/nippin-deploy.json \
  write idl <ID> burn-program/target/idl/<name>.json
```

(= what `anchor idl init <ID> -f <file>` runs under the hood in
anchor-cli 1.2.2.) With Anchor 1.x the canonical IDL lives in the
Program Metadata program and only the upgrade authority may create it —
hence before step 10. Read each back (`… fetch idl <ID> -o <file>`) and
`cmp` it against the file: byte-identical. ≈ 0.019 + 0.008 SOL rent
(step 5; **3,538** and 1,500 bytes for the IDL files in the tree — built
with `--no-docs`, with the TEST ids in `address` — measured on a local
validator; the account holds the zlib-compressed JSON, so the mainnet
files, which differ in `address` alone, give their own count a byte or
three away) in about 5 + 2 transactions. Rehearsed on the local
validator (`rehearsal/idl.sh`, 31 checks: both written and read back
equal; a stranger refused by the tool and, his write sent raw, by the
program on the chain; the multisig path below end to end through a
multisig made by the real Squads v4 program — the exported transaction
executed exactly as exported).

**When a write stops halfway** (measured on the validator): the CLI
sends its write transactions (about 5 for the IDL file) and confirms
them over a **websocket** it derives from `--rpc` —
`wss://api.mainnet-beta.solana.com` for the public endpoint — unless
`~/.config/solana/cli/config.yml` carries a `websocket_url`, which it
prefers without saying so: before step 7, `solana config get` must show
the mainnet websocket or "(computed)". A write that loses its websocket
leaves the metadata account at a fraction of its length with the full
rent inside (measured), and
**neither `write idl` nor `update idl` repairs it** — each attempt fails
again and moves another rent into the account. To recover:
`ops/node_modules/.bin/program-metadata --rpc <RPC> --keypair ~/nippin-deploy.json close idl <ID>`
returns the whole balance to the authority, then `write idl` afresh
lands the whole account, byte-identical. A re-run over a COMPLETE
account is harmless (four fee-only transactions, bytes unchanged). After
step 10 the deploy key can do none of this: the write is refused ("You
must be the program authority") — which is why this step comes before
the hand-over.

After step 10 an IDL change is three moves, each with `--rpc <mainnet
RPC URL>` and `--keypair <a key>` as the publishing command above
(without `--rpc` the tool goes to whatever
`~/.config/solana/cli/config.yml` names, else to `http://127.0.0.1:8899`
— never to mainnet by itself) — anyone's `create-buffer <file>`,
`set-buffer-authority <B> --new-authority <vault 0>`, then `write idl
<ID> --buffer <B> --close-buffer <recipient> --export <vault 0>
--export-encoding base58`, which prints ONE transaction for the Squads
transaction builder (the guide, 5.5). **An IDL that GREW needs SOL in
vault 0 first** (the rehearsal through the multisig): the exported
transaction then begins with a transfer out of vault 0 into the IDL
account — the rent of the growth and of 128 bytes more, at 5,080
lamports a byte (0.00065 SOL for the 128 alone) — and with less than
that in vault 0 the execution is refused ("insufficient lamports").
Nothing is lost: the proposal stays approved and executes once vault 0
holds the amount. A smaller IDL shrinks the account, and the rent it no
longer needs goes to vault 0. The buffer's own rent goes to
`<recipient>` either way.

## 8. Initialize

**Executed right after step 6, before step 7**.

`initialize` on the money program (Stats at 1,024 bytes, PriceHistory
at 2,473; it stores the vault's and the claimer's bumps, reads the
pump pool once to seed the allowance base and the first price sample,
so the pump pool and its two accounts ride along, reads Raydium's two
SOL/USDC vaults once for the first minute's reference pair, so those
ride along too, and creates the rewards pot, a 165-byte NIPPIN account
at `["pot"]` — over a pre-funded address as well, so a stranger's
lamport at that derivable address between step 6 and this one cannot
block it), `initialize_registry` on the registry program (the root),
then `open_chunk(0)` once per config (the config's index and the first
cold and hot page headers; a `register` before that fails — and the
app registers nothing under a config without an index, so a token
launched before this step reaches the lists only with its first
trade). All permissionless; whoever sends pays ≈ 0.028 SOL of rent in
all (at 5,080 lamports/byte, the pot included; 0.038 on the rehearsal
validator).
**`node scripts/initialize.mjs --cluster mainnet --payer ~/nippin-deploy.json`**
— the dry run: the endpoint's genesis, both programs deployed, both
configs on chain, which of the accounts exist, the one transaction
with the instructions still needed simulated (≈ 100,000–130,000 CU for
all four). The figure moves by tens of thousands with the PDA bumps
the program ids happen to draw, so no range holds for long: 111,418
with the test ids, 114,327 when the pot's address was pre-funded,
between 102,414 and 127,922 under other program ids; a figure anywhere
under the transaction's default limit of 200,000 CU per instruction —
800,000 for the four — is fine, and the simulation says so). **If the
dry run's simulation fails with error 7016 `PumpPoolUnexpected`**,
nothing is wrong with the deploy: `initialize` prices the pump pool
the way the burn does and refuses while pump's
`virtual_quote_reserves` exceeds 2% of the pool's quote vault (the
playbook, section G1) — wait for the next sweep and run the dry run
again. Then the same with `--send`. It reads back: Stats 1,024 bytes
with the mirror's version and schema (1 and 1 — the script takes them
from `lib/burn.ts`), the clock closed (`ramp_open_since` 0), both
vault flags 0, the allowance base seeded (> 0) **and, until the first
burn, within 5% of the pump pool's live reserve — the seed line,
below**; the price history; the pot (owner the vault authority, the
NIPPIN mint, its bump in Stats) and **its address, printed in capitals
— the community wallet funds it with NIPPIN in step 8b**; the root;
each config's index at chunk 0, open and not full. Run again, it skips
what exists and reads back only (what EXISTS is an account of the
program's with data: an address that holds nothing but a stranger's
lamports is not one — the script then says "holds a stranger's
lamports, no account yet — will be created over them" and sends the
instruction). **The seed line**: until the first burn the script
compares the seeded base with the pump pool's live reserve and prints
"the seed X SOL is n% of the live reserve Y SOL".
**More than 5% above is a FAIL on every run**: a pumped seed (a
stranger sent `initialize` in a moment of his own making — buy on
pump, `initialize`, sell back), or the reserve has fallen since.
Either way the first burn's cap is 2% of the SEED, not of the reserve
(measured on the program's own functions: a fivefold seed lets one
silent hour take 9.5% of the reserve where 2% is the rule), and it
stays so until the first burn — ten days later the cap is still the
seed × 1.05. No upgrade is needed:
**make the first minimum burn YOURSELF** (0.02 SOL out of the vault,
the app's burn panel) in a covered hour — thirty recorded minutes,
step 8c's script records them — as soon as the vault holds that much
and before it holds more; a burn sets the base to that hour's low at
once, and the script, run again, says "a burn has been made since
`initialize`". **More than 5% below** is a FAIL only on the run that
sent `initialize` (the pool moved under it — read again); found on a
later run it is a note: a dumped seed, burns are capped at 2% of that
base and the base rises at most 5% per burn-hour (≈ 14 burn-hours from
a halved seed) — a delay, never a loss.
**If Stats already exists on your FIRST run**, someone else sent
`initialize` between step 6 and now (it is permissionless): nobody
gained a right, and the seed line says what their moment did to the
base — which is why this step follows step 6 at once. The script uses
the app's own builders (`lib/burn.ts`, `lib/registry.ts`) and moves no
SOL anywhere but into that rent. Rehearsed on the local validator: dry
run, send, second run.

## 8a. The fee wallet's token accounts — USDC, and WSOL for the referral

The app's USDC fee is a token transfer into the fee wallet's USDC
account and is **skipped** while that account does not exist
(`lib/dbc.ts`, `appFeeIxs`: the app never makes a trader pay someone
else's rent). Nothing creates it automatically, so until this step
every USDC-config trade, USDC swap and USDC-paid star through the app
pays no app fee.

**Meteora's referral needs an account too, and on SOL trades it is a
WSOL account**. Every curve and pool trade names the fee wallet's token
account *of the trade's currency* as the referral (`lib/dbc.ts`,
`appFeeAccount(quoteMint)` — the associated account of the quote mint,
read once per session; `null` when it does not exist, and then the swap
carries no referral). Meteora pays the referral 20% of its own share —
0.036% of volume at the 0.90% fee. For the USDC config that account is
the USDC account above; for the SOL config — the main path — it is the
fee wallet's **WSOL** account, which nothing creates either. Anyone may
create another owner's associated token accounts — a plain wallet's as
well as a PDA's (rehearsed with a real Squads vault address) — from the
helper wallet (step 2: what any wallet may pay, the deploy wallet does
not), **0.001488 SOL of rent each** ((165 + 128 bytes) × 5,080 lamports,
read from mainnet; 0.00204 on the rehearsal validator). Step 0 has you
create both before the day; if you did, the first two lines below answer
"Account already exists" and this step is the read-back of the last
three:

```bash
spl-token create-account EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v --owner <FEE_WALLET> --fee-payer ~/nippin-helper.json -u mainnet-beta
spl-token create-account So11111111111111111111111111111111111111112  --owner <FEE_WALLET> --fee-payer ~/nippin-helper.json -u mainnet-beta
spl-token address --token EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v --owner <FEE_WALLET> --verbose -u mainnet-beta   # prints "Associated token address: …"
spl-token address --token So11111111111111111111111111111111111111112  --owner <FEE_WALLET> --verbose -u mainnet-beta
spl-token account-info --address <that address> -u mainnet-beta                                                         # Owner: <FEE_WALLET>, Mint: …, Balance 0 — once per account
```

(A second `create-account` is refused with "Account already exists" —
the step cannot be done twice by accident.)

The fee wallet is a plain wallet with one key (`.env.local`,
`NEXT_PUBLIC_APP_FEE_WALLET`); its SOL **fee** needs no account — the
0.45% arrives as plain lamports; the SOL **referral** arrives wrapped,
in the WSOL account, and comes out as SOL when that account is closed
(signed by the fee wallet; or leave it wrapped). **Never close either
account while the app is live**: every open session read the account's
existence once and keeps naming it as the referral (and, for USDC, as
the fee's destination), so the next trade of every open session fails
before signing until a reload — no money is lost, one failed attempt
per session. If you unwrap, create the account again at once — the
second `create-account` line above; the fee wallet is a plain wallet,
there is no proposal for it — or move the WSOL out as tokens and leave
the account as it is. The app does not tell the trader when a fee or a
referral is skipped (no fee line, no hint in the app; the terms name
the app fee only where the trader rewards give it back, and the
referral nowhere), so this step is what makes the fee arrive for USDC
and the referral on both currencies. Without the WSOL account the
platform forgoes 0.036% of every SOL trade's volume; nothing else
breaks.

## 8b. ★ Fund the rewards pot

**What is sent to the pot never comes out**: the program has no
instruction that returns NIPPIN from the pot to anyone — it leaves as
rebates, a trade at a time, and in no other way (`docs/program.md`).
Decide the figure before the proposal is made, and read it once more
before the second device approves.

The pot starts empty; the stars fill it over time, and the community
wallet fills it at the start. How much is the owner's figure; the
playbook's ritual ("The pot against NIPPIN's holders") has the one rule
for it — days of rebates, not months, from the first filling. Its
address is the one step 8 printed (the PDA `["pot"]` of the money
program — `lib/burn.ts burnAddresses().pot`; the app's Burn & Earn page
shows its balance under "NIPPIN Vault Balance" — but the address shown
beside it there, and in the Verify footer, is the vault AUTHORITY's
(`components/BurnPanel.tsx`, `components/Verify.tsx`), not the pot's:
take the pot's address from step 8's output, never from the app).
**Send NIPPIN to that address and to nothing else**: the vault
AUTHORITY's own NIPPIN associated account is the furnace — NIPPIN sent
there is destroyed by the next burn (a 1,000 NIPPIN gift: `Burned` = the
floor + 1,000). A Squads transfer from **the community wallet — vault 0
of the TREASURY Squads, which holds the NIPPIN; not the smart-contract
multisig's vault 0 of every other step** to the pot's address — before
approving, read the decoded transaction: a Token-2022 transfer whose
DESTINATION account is the pot's address itself (a wallet UI given a
token account's address may instead derive an associated account of it,
which nobody controls). **If the Squads UI insists on deriving**, two
hops instead: the treasury sends the NIPPIN to a hot wallet whose key
you hold by its ordinary token transfer, and from there
`spl-token transfer --program-id TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb 8iQbSoL1v7KGJRHLqtn8Nj4wnFf6qegjBtQ11oK4pump <amount> <POT ADDRESS> --owner <the hot wallet's keypair> --fee-payer ~/nippin-helper.json -u mainnet-beta`
lands in the pot (`--owner` names the sender; without it `spl-token`
signs with `solana config get`'s default keypair and fails with a bare
`Error: AccountNotFound` when that is not the hot wallet; measured on
the validator: "Balance: 1000000, Owner: the vault PDA"). Read the pot's
balance back with
`spl-token account-info --address <POT ADDRESS> -u mainnet-beta` — the
Burn & Earn page that shows it is uploaded three steps later — or with
the dry run of step 8c's script, whose light line names an empty pot.
Until the pot holds NIPPIN the light beside Buy and Sell says "pot
closed" and every trade lands without a rebate.

## 8c. Record the hour before the announcement — the LAST step before you post

**Numbered here because it belongs to the money program's state, but
executed LAST: after step 16 and the device test on the first token
(step 17), in the thirty minutes before the announcement.** A recording
ages out of the hour after sixty minutes, so a run made here in the
order of the list, hours before the post, has expired by the time the
first trader comes (run it again — it continues). Steps 9–16 take
hours; this takes thirty minutes.

The rebate and the burn pay only in a covered hour — thirty of the last
sixty minutes with a recorded price. Trades record as they happen, but
before the first trade nobody has recorded anything, so the first
thirty-odd minutes of trades would pay the 0.45% app fee for a rebate of
0 (the program pays nothing and the trade lands; at one trade a minute
the rebate opens after ≈ 46 minutes, slower trading later). So, in the
half hour before the announcement, from any funded wallet — the helper
wallet (step 2), not the deploy wallet:

```
node scripts/record-hour.mjs --cluster mainnet --payer ~/nippin-helper.json          # dry run: the coverage as it stands, one recording simulated, nothing sent
node scripts/record-hour.mjs --cluster mainnet --payer ~/nippin-helper.json --send   # one record_price a minute until 30 of 60 are covered AND young (≈ 30 minutes), then it stops
```

Thirty `record_price` transactions (the instruction the app rides on
every trade; permissionless, 7 accounts, ≈ 36,000 CU, no rent), 0.000005
SOL each — ≈ 0.00015 SOL. The script reads the coverage back each minute
and stops when thirty minutes are covered and 29 of them are still in
the hour 29 minutes later; Ctrl-C loses nothing, a second run continues;
`--priority <micro-lamports per CU>` adds a priority fee on a congested
day. It ends with the light the app would show and a last line that says
it — "DONE: the hour is covered and the light is on. Announce now — …",
or — exit 2 — "NOT YET: the hour is covered — but the light is NOT on
(<the reasons: 'the pot is empty (step 8b)', 'the NIPPIN pool is paused
or thin on pump's side', 'the hour is thin'>). Do not announce before
that is fixed; …" (an empty pot is step 8b; a paused pool is pump's,
playbook G1). Then **look at the burn panel before you post**. The
discount's clock runs whenever a burn is possible, and 0.02 SOL of
anyone's money in the vault with an hour anyone has recorded is enough
for that: a stranger can start it right after step 8, and by the time
steps 9 to 16 are through the ramp is at its full 50% — the first real
fees would then go to the first burner at half price (measured: 0.593
SOL). If the panel shows a discount above a few per cent, make the
minimum burn yourself (0.02 SOL out of the vault, paid in NIPPIN) — a
burn sets the clock back to zero. Then announce: the first trades carry
the hour on from here. The bought coverage lasts about thirty minutes
after the last recording of a fresh run (thirty-one by the count: 29
recorded minutes and the trade's own suffice). A minute leaves the hour
sixty minutes after it was recorded, so minutes recorded before the
script started — the device test's trades of step 17, an earlier run —
go first: the script counts the young ones, and its dry run and its last
line say "the cover lasts about N minutes". From then on the trades must
carry it, which they do from about 0.7 app trades a minute (≈ 1,000 a
day) — so announce right after DONE, not an hour later. In a quiet hour
later the coverage can fall below thirty again and the light goes red —
that is the normal regime, not a fault; the same script opens it again.

## 9. The lookup table

The script's four forms, to copy — the dry run; create, fill and freeze,
from any funded key (step 5 put the table's 0.021 SOL into the deploy
wallet); the check, whose last line is the pin; and how to resume when a
run stopped after the table existed:

```bash
node scripts/create-lookup-table.mjs --dry-run
node scripts/create-lookup-table.mjs --send --keypair ~/nippin-deploy.json --freeze
node scripts/create-lookup-table.mjs --check <table>
node scripts/create-lookup-table.mjs --send --keypair ~/nippin-deploy.json --extend <table> --freeze
```

`node scripts/create-lookup-table.mjs --dry-run` reads `.env.local` like
the app build does (a variable already in the shell wins — a rehearsal
shell's exports would override the file, so start from a clean shell;
every value is printed with where it comes from, and a run that SENDS
stops on an address from the shell unless `--allow-shell-env` is given —
the endpoint alone, `NEXT_PUBLIC_RPC_URL`, may come from the shell),
refuses without the app's addresses (a table built from an empty
environment holds the programs and the mints alone and looks fine),
**reads the environment back from the chain first** (the genesis hash
against `NEXT_PUBLIC_CLUSTER`, both programs executable, both configs
1,048-byte DBC accounts — a rehearsal address, a typo or the wrong
cluster is refused before any rent is spent; rehearsed with a wrong
config and a wrong cluster, both refused), and lists the 125 addresses:
the programs, the mints, the PDAs (the rewards pot among them) and the
instructions sysvar (`reward_trade` names both on every trade), the
registry's indexes and the pages of the first **ten chunks** of each
config (100,000 pools per config, derived in advance), the DBC pool
authority, both swap pools' accounts, the fee wallet with its USDC and
WSOL accounts, pump's fee recipients of both kinds. Then
`--send --keypair <a funded key> --freeze` (≈ 0.02 SOL of rent, gone for
good; without `--send` the script sends nothing): it creates, fills,
reads back that every wanted address is in the table, and freezes it
after `freeze` is typed — no authority remains, so no key can ever
deactivate it and strip the riders off every trade.
`--check <table>` afterwards must print "OK: complete and frozen." (exit
0); while an authority remains it prints "NOT YET: complete — NOT
frozen" and exits 2 — then
`--send --keypair <the same key> --extend <table> --freeze`.
**If the run stops after the table exists** (a closed terminal before
the freeze, an extend that never confirmed): the table exists with the
payer as its authority;
`node scripts/create-lookup-table.mjs --send --keypair <the same key> --extend <table> --freeze`
adds what is missing and freezes it (rehearsed: every address already
there, 0 added, frozen). It reads the table until two readings agree
before it adds anything, says so when an address is in the table twice
and does not freeze such a table without `--accept-duplicates`; and a
frozen table is looked at instead of refused unread: one that holds
everything answers "FROZEN AND COMPLETE — this is the table" and names
`--check`, one with addresses missing is refused ("A new table, then").
**Resume the same way when the script stops with "the RPC has not
answered for two minutes" or "the blockhash expired and the signature is
unknown — NOT resent"** (the script confirms by its own polling, like
the other three launch scripts — it prints "asking again" after every
silent poll (a stalled endpoint: every ≈ 21 s, the 20-second request
timeout plus the 1.5-second pause) and stops after two minutes of
silence; an endpoint that ANSWERS but never says "confirmed" does not
keep a launch script waiting without a line — all four sending scripts
stop with a sentence: "the blockhash expired 300 blocks ago and the
endpoint still says "processed" — it is not telling the truth about this
transaction" (measured: 2 s after the send), or "the endpoint's block
height has not moved for 90 s — a frozen or lying node" (measured: 92
s); both name the signature — look it up on another endpoint, then run
again the way described below): the transaction named in the message has
usually landed — `--check <table>` FIRST, then
`--send --keypair <the same key> --extend <table> --freeze` only if an
authority remains (after its own freeze the script reads the table up to
six times over ten seconds before it says "the freeze did not take"; if
it says so, `--check` through a second endpoint decides — "OK: complete
and frozen" there means it is frozen). If the step that stopped was the
create and `--check` answers "the table does not exist", look up the
signature the run printed: not found two minutes after the stop, nothing
was created — run the second command above again; found and successful,
the endpoint is behind — ask `--check` again a minute later. Its address
into `NEXT_PUBLIC_LOOKUP_TABLE` **before** the app is built (step 11) —
and the LAST line of `--check` on the frozen table,
`NEXT_PUBLIC_LOOKUP_TABLE_HASH=<64 hex characters>`, into `.env.local`
beside it — INTO the empty `NEXT_PUBLIC_LOOKUP_TABLE_HASH=` line the
example left there, not as a second line (a key set twice is refused by
every script — `--check-env` says "sets … twice"; a value put into
`.env` instead is silently overridden by that empty line and the pin
reads "unset") — the bare `KEY=value` and nothing after the 64
characters: `next build` (and every script) reads everything up to a `#`
as the value, so a line pasted with anything after the hash is a pin
that can never match, and the app then refuses the real table in every
session with every rider dropped for size and no error anywhere
(measured; `--check-env` refuses any pin that is not 64 hex characters
and any pin that is not the hash of the table it reads back, and
`--check` prints the bare line last, the hint above it) — the sha256
over the table's addresses in order. With it the app refuses any served
copy of the table that is not THIS table — whichever endpoint served it
— and asks no second endpoint for it (a hostile or stale second could
otherwise veto the table for every reader and so strip the recording,
the touch and the rebate from every trade).
**The table is part of the launch, not a convenience** (rehearsal): a
curve trade with every rider — the fee claim, the recording, the
registration, the touch — is 1,321 bytes without it, over the
1,232-byte limit, and the guard then leaves the registration and the
touch out; a token traded without the table never reaches the lists.
With the table a curve buy with every rider is 902 bytes. Needs the
configs (step 3) — the pools' accounts are derived from them — and what
the script reads back before it spends anything, as said above: both
programs deployed and the fee wallet funded. The pages need not exist
yet. A frozen table is never extended. When a config's 100,000 pools are
used up (chunk 10 opens), a second table does not help as the app
stands: it reads ONE table address and one pin (`lib/lookup.ts`), and
the script would derive the same ten chunks again — that day needs a
change to both.

## 10. ★ Hand-over of both upgrade authorities

The authority stays with the multisig and is NOT burned (a new app
version is not a new program version; the configs pin this program's
claimer PDA for ever, so a new program could never claim the fees of the
tokens already launched; and the three third-party programs the money
program reads — DBC, DAMM v2, pump — are upgradeable and already
deprecate instructions, so a final program could lose every claim or
every burn at their next change. `--final` remains a one-way door the
multisig can take later, once those interfaces have been stable for a
while.)

1. Derive vault 0 **twice** — of the SMART-CONTRACT multisig created in
   section A, never of the community wallet's Squads (the script says
   "OK" for either squad's own vault 0; only the address you give it
   decides): in the Squads UI (the deposit address of vault 0 / the
   "Programs" tab's address) and with the `squad-check` script
   (`node ops/squad-check.mjs <SMART-CONTRACT MULTISIG>`, pure PDA math;
   `ops/README.md`). All 44 characters must agree on both screens. The
   target is **vault 0** — never the multisig account (the Squads
   program signs only as vaults; an authority set to the multisig
   account is unrecoverable), never a typo, never a clipboard-swapped
   address.
2. For each program:
   ```
   solana program set-upgrade-authority <PROGRAM_ID> \
     --new-upgrade-authority <VAULT_0> \
     --skip-new-upgrade-authority-signer-check \
     --upgrade-authority ~/nippin-deploy.json \
     -k ~/nippin-deploy.json -u mainnet-beta
   ```
   Without the flag the CLI builds `SetAuthorityChecked` and fails
   harmlessly looking for the new authority's signature; with it the
   loader accepts any pubkey. A run that stops between the two programs
   is simply repeated for the second; repeating it for the first fails
   harmlessly ("authority … does not match", the key is no longer it).
3. Verify two ways:
   `solana program show <PROGRAM_ID> -k ~/nippin-deploy.json -u mainnet-beta`
   → `Authority: <VAULT_0>` (the `-k`: the CLI refuses this read without
   a keypair), and
   `node ops/squad-check.mjs <MULTISIG> <PROGRAM_ID> --sha256 <the sha256 of the .so you deployed>`
   (reads the ProgramData: the authority, and the program's bytes
   against that file's hash at every length of the account; exit code 1
   when the authority is not vault 0 or the bytes are another
   program's). Write the ProgramData address, the authority and the
   sha256 of the `.so` with its length into your private log (nothing is
   published; the playbook's daily `squad-check` holds the chain against
   these) — and the deploy slot as a hint only: anyone can pay for an
   `extend` of the account, which moves the slot and changes nothing of
   the program (playbook C).
4. The app's build carries no multisig address (the Verify card shows no
   upgrade authority and no address). The two reads of item 3 are what
   holds the authority.

From here every privileged action is 2-of-3.

## 11. Upload the app

**The terms' one outside figure that moves first.** The terms name two
figures of other people's pools, fixed text in both languages: Raydium's
0.25% (a field of its pool that has stood for years; nothing reads it on
the day) and "0.30% to 1.25% of the SOL side" (pump's fee on the NIPPIN
pool, the range of pump's fee table; the tier moves with the market
cap). Before this step's build run `--check-env` (below, the paragraph
that begins with the command): it prints pump's figure to compare with,
as a note —
`pump’s fees on the NIPPIN pool, read now: 1.23% of the SOL side — the terms say “0.30% to 1.25%”`,
with "OUTSIDE: set the figures" when the figure read lies 0.05 or more
outside that range; then change the two figures in `feesNippin1` in
`lib/i18n.tsx`, in both languages (the note reads the Chinese figures
too and says so when the two languages differ). The fingerprint of the
terms changes with the edit, so the gate returns by itself for anyone
who had agreed to the old text; the source hash changes too, which is
why this comes before `--hash` and the build.

**What `.env.local` holds at this step**:
`NEXT_PUBLIC_CLUSTER=mainnet-beta`; the four addresses of step 4 —
`NEXT_PUBLIC_BURN_PROGRAM`, `NEXT_PUBLIC_REGISTRY_PROGRAM`,
`NEXT_PUBLIC_CONFIG_SOL`, `NEXT_PUBLIC_CONFIG_USDC` — and
`NEXT_PUBLIC_APP_FEE_WALLET`; `NEXT_PUBLIC_LOOKUP_TABLE` and
`NEXT_PUBLIC_LOOKUP_TABLE_HASH` (step 9: the table, and the last line of
its `--check`); `NEXT_PUBLIC_SITE_URL` (the domain of step 0);
`NEXT_PUBLIC_RPC_URL=` empty; and the two build variables of step 4,
`NIPPIN_APP_FEE_WALLET` and `NIPPIN_BURN_PROGRAM`, each with the address
of its `NEXT_PUBLIC_` twin (in a clean shell the script has them from
this file alone, and without them it compares neither the fee wallet nor
the burn id with the build's: a note for the first, no word for the
second). The script holds the day to it: an empty table line is a FAIL
in every mode (`--allow-no-table` if a build without the table is
meant), the table read back is compared with the whole list step 9 built
("holds all 125 addresses this environment wants"), and the upload
itself — `--send` with the `--keypair` — stops while the pin or the
site URL is missing (`--allow-incomplete` to upload without them on
purpose).

If the build shows a menu that offers an upgrade of Next.js, choose
**Skip**. The menu appears when a security notice exists for the
installed version, and "Upgrade now" is preselected. An upgrade changes
the app; it is made and tested before the launch day, not on it.

`node scripts/upload-site.mjs --check-env` first (the environment alone,
no build — it reads `.env.local` with Next's own parser, so an
`export …` line or an inline comment cannot hide a value from it; every
script that reads `.env.local` honours `NIPPIN_ENV_DIR`, the folder to
read it from — the gate's scripts test points it at a temporary folder
so the project's own file is never touched; you never set it; and the
five sending scripts (`record-position.mjs` among them) honour
`NIPPIN_VERDICT_CAP_MS`, the five-minute cap in milliseconds — the test
shortens it to seconds; you never set that either; and `record-hour.mjs`
honours `NIPPIN_RECORD_PERIOD_MS`, the wait between two recordings — the
test shortens that too, and it is named in the script's output when set
— so the clean shell of this step and of steps 8c and 9 is
`env | grep -E 'NEXT_PUBLIC_|NIPPIN_'` printing nothing (a leftover
`NIPPIN_ENV_DIR` makes every script read another folder's `.env.local`
and say ".env.local nothing new" about yours; a leftover cap of a few
seconds makes an honest confirmation read "no verdict … after the send"
— measured); refuses a cluster that is not mainnet, a plain-http or
localhost RPC, any RPC URL with a path or a query (the shape of every
keyed provider), a set `NEXT_PUBLIC_DAMM_MIGRATION_CONFIG`, a burn id
that is not `NIPPIN_BURN_PROGRAM`, and reads both configs back from the
chain: a 1,048-byte DBC config whose `fee_claimer` is the claimer PDA of
your money program, or "a config that is not ours", and whose quote mint
is its own currency's — the two config addresses swapped in `.env.local`
stop here, in step 9's script and in step 8's dry run; both program ids
must be deployed programs; it prints every `NEXT_PUBLIC_*` value the
build would compile with its source — "from the env file" or "FROM THE
SHELL" — and REFUSES any that came from the shell: a variable left
exported from the rehearsal of step 1 (`rehearsal/README.md` has you
`export` the rehearsal's fee wallet and table) wins over `.env.local`
silently in `next build`; so **run step 11 from a clean shell —
`env | grep NEXT_PUBLIC` must print nothing** — and it reads the lookup
table back too: on chain, owned by the lookup-table program, frozen, and
`NEXT_PUBLIC_APP_FEE_WALLET` among its 125 addresses, which ties the fee
wallet of this build to the table of step 9; it also compares
`NEXT_PUBLIC_LOOKUP_TABLE_HASH` with the sha256 of the addresses the
table read back carries (a pin that is not 64 hex characters, or not
THIS table's hash, is a FAIL — step 9) and reads the fee wallet's
account by shape (a plain system account with no data and at least
650,240 lamports, else a FAIL — step 4); "could not be read" when the
endpoint does not answer — `--rpc <another endpoint>` repeats the
read-back elsewhere, section 2a), then
`node scripts/upload-site.mjs --dry-run` (the same checks, the named
RPC's genesis hash, then the export built with the source hash compiled
in, `out/SHA256SUMS` written, nothing sent; **record `out/SHA256SUMS`,
its own sha256, and the source hash the script prints** — the export is
110 files (the test build: 6.85 million bytes, which the script prints
as "6.53 MB" — it counts 1,048,576 bytes to the MB — and 119 manifest
keys: the 110 files, eight pages once more without `.html`, and the
checksum list. The figures move with every change of the app, and the
count the dry run prints on the day is the one that holds), and the
Verify footer shows the SOURCE hash (the "app bundle sha256" of your
private log); this is the build the footer will show.
**The export is reproducible byte for byte**: Next's build id is the
first 21 characters of the source hash (`next.config.mjs`,
`generateBuildId`) instead of a random string, so you, with this source,
the lock (`npx -y npm@10.9.9 ci --ignore-scripts`) and the day's
`.env.local`, rebuild the same files and the same `out/SHA256SUMS` at
any later time — measured: two builds, every file identical, in a plain
tree with its own `node_modules` — a copy with `node_modules` linked in
from elsewhere gave other chunk names) →
**the upload** —
`node scripts/upload-site.mjs --send --keypair <the upload wallet's key file>`
(without `--send` nothing is uploaded and nothing is paid), a few cents,
paid in the Turbo credits of that key — there is no test upload under
another name: the script takes no name, a second run sends the same
bytes under the same tags, and the first upload that passes the checks
below IS the upload. With too few credits the script stops and names the
shortfall, and `--top-up` buys them with SOL from the same key — 25%
over the service's quote, with no cap and no typed confirmation, so read
the figure it printed before adding the flag; a top-up whose credit is
not there after three minutes ends "do NOT add --top-up again (it would
pay a second time)" and names the transfer's id — wait, then run with
`--submit-fund <that id>`, which registers the transfer that exists, or
without `--top-up` once the credit shows; the gateway's handling of the
manifest keys without `.html` is proven by an upload and by nothing
else) → txId A1 (an upload that stops says how many files are uploaded
and that no manifest exists); open it at
`https://turbo-gateway.com/<A1>/` — the address the script prints (the
name's own gateway, `ar.io`, serves no id: step 0) — and **not at
`https://arweave.net/<A1>/`**. Measured: `arweave.net` answers 404,
and goes on answering it, for every file whose path lies under another
key of the manifest (`catalog/__next.….txt` and the like, some thirty of
the export's files; the pages and the scripts it serves), and
`ar-io.dev` returned other bytes for some paths of another site;
`arweave.net` answered 404 for a good hour for a whole upload
(`docs/app.md`, "Upload"). None of that is a failed upload and no reason
to upload again. **Download every served file from `turbo-gateway.com`
and compare its hash with `out/SHA256SUMS`** (comparing the served
`SHA256SUMS` with the local one proves nothing — a substituted build
would carry its own; the bytes served are what the users run. The list
IS served, at `https://<gateway>/<A1>/SHA256SUMS` — the upload sends it
with the files it names, so that anyone can hold a download against it)
— four lines, with `turbo-gateway.com` for `<gateway>` (the folder is
emptied first, so that no file of an earlier download stands in for one
that did not arrive; tried against a local copy of the export: each line
ends `OK`):

```bash
cd ~/nippin
rm -rf ~/nippin-served
while read -r h f; do curl -sSfL --create-dirs -o ~/nippin-served/"$f" "https://<gateway>/<A1>/$f" || break; done < out/SHA256SUMS
(cd ~/nippin-served && shasum -a 256 -c ~/nippin/out/SHA256SUMS)
```

(at `arweave.net` or `ar-io.dev` these lines cannot end in `OK` for
every file, for the reason above: they are not run there) — and the
source hash in the Verify footer matches this step's dry run (step 4
holds the programs' hashes, not the export's); write both into the
private log beside the id.

## 12. Point the name

`set_record @ → A1` from the purchase wallet (the ANT is still there).
**No tool of this tree sends this one**: `ops/repoint-ant.mjs` builds
the same instruction for the multisig and never sends, and the purchase
wallet is a wallet in a browser. The record is set where the name was
bought — the ArNS app, that wallet connected: the name's `@` record, A1
as its target and, in the same form, its TTL, 300–900 s, so that later
repoints propagate within minutes. Then read it from the chain, not from
that page:

```bash
node ops/arns-check.mjs nippin --owner <the purchase wallet> --txid <A1>   # the line `record "@" : <A1>  (arweave, ttl …s)`
```

and the resolver on two mainnet gateways (chosen by `/ar-io/info` →
`programIds.arns == 2yCUx5ed…`) shows A1 and our antId.

What that check shows on a name bought now (read on mainnet, four of
four fresh names): the controller line names the purchase wallet — "the
asset's owner itself": the ANT program lists the owner as its own
controller at the mint, and the transfer of step 13 clears the list; it
is not marked — and the update authority line reads "the ANT program's
own PDA". Exit 0. If the update authority line names the PURCHASE
WALLET instead (an ANT minted the older way), settle that BEFORE step
13: the transfer does not move that line, and afterwards the purchase
wallet would hold Core's update authority over an asset vault 0 owns.
The ANT program's source has an instruction for the case
(`adopt_authority`, signed by the owner while owner and update
authority are one key; read there, not tried here).

## 13. ★ Transfer the ANT to vault 0

Through the **ANT program's own `transfer`** (SDK
`SolanaANTWriteable.transfer({ target: <VAULT_0> })` or the ArNS app's
Transfer with vault 0 pasted) — it CPIs Metaplex Core `transferV1` and
clears `AntControllers` and the owner ACL atomically; a raw Core transfer
would leave old controllers listed. Then `node ops/arns-check.mjs nippin
--owner <VAULT_0> --txid A1` must show owner = vault 0, controllers none,
`last_known_owner` = vault 0, update authority = the ANT program's own
PDA — the line step 12 showed: the transfer does not change it — no
record owner on `@`, and plugins = attributes only; exit 0. (read on
mainnet: an ANT minted now carries the PDA there, before and after a
transfer through the ANT program; one minted the older way carries its
minter, and the transfer leaves that key where it is. If AFTER the
transfer the line names the purchase wallet, it is marked and the exit
code is 1: that wallet then holds Core's update authority over an asset
vault 0 owns — do not go on to step 16 before that is understood.) Rule:
**no controller, ever** — a controller is a hot repoint key outside the
2-of-3; and no record owner on `@` — a key named there can set that
record alone.

## 14. Release note

Nothing is published: no release note is written and none is uploaded.
The values it would carry — the playbook's "Recorded values
(private)" — go into your private log as the day produces them; the
playbook's list says which — each step that prints one of them is where
it is written down (the proposal count is `squad-check`'s line in step
10) — and the log is what the playbook's checks compare the chain with.

## 15. One Squads proposal

No Memo names the app: it would be a public statement of the multisig.
`A1` and the source hash of step 11 go into the private log. The monthly
exercise sends a Memo of its own through the multisig; its command
stands where the exercise does, in the playbook's monthly ritual.

## 16. Verify footer line correct on two gateways

Open the app by name at `ar.io` (`https://nippin.ar.io`) and by
`https://<a second gateway>/<A1>/` on another — one that serves the
export whole: `arweave.net` and `ar-io.dev` do not (step 11), and where
no other is at hand the manifest's own address
`https://turbo-gateway.com/<A1>/` stands in for it — and open "Verify"
in the footer on both. Correct is: "This build" is the source hash step
11's dry run printed, the one your private log holds; the vault shows
figures, not "could not be read", with the vault's and the registry
root's addresses beside them; "Burn" reads open or closed as the hour
stands. The same on both gateways. (The card shows no program id and no
upgrade authority: the authorities are held by step 10's two reads and
by the playbook's daily `squad-check`, not by the app.)

(For the device test below: a blockhash lives about 150 blocks — a
little over half a minute at the chain's rate of some 4.6 slots a
second, read. A wallet left open longer than that before the approval —
a hardware wallet with blind signing among them — ends with the status
line "expired"; that is the wait, not a defect: build the transaction
again.)

**The device test — mandatory before the announcement.** It needs a
token of ours: "Bought." and "Sold." appear on a token's page only, and
no token exists before the first launch. So
**the test token's launch IS step 17's first launch** — launch one token
yourself from the uploaded app, run the test on its page, and announce
only when it has passed. On the uploaded app at its gateway address,
with real wallets and small amounts, one trade each and the status line
read after every one: (1) desktop Phantom WITHOUT "Send through Jito" —
the wallet broadcasts, the app never sees the signed bytes; (2) desktop
Phantom WITH "Send through Jito" ticked — the wallet signs, the app
compares the bytes it hands back (`walletEdits`, `lib/tx.ts`); (3)
Phantom on Android through the Mobile Wallet Adapter — the bytes are
compared on every trade there; (4) Solflare on desktop with Jito ticked;
(5) the Coinbase Wallet extension on desktop, one buy and one sell — it
signs and the app sends, on every trade.
And one address typed by hand: the app's address with `/catalog/` behind
it — the slash at the end — must open the catalog, on every gateway the
app is opened on (`docs/app.md`, "A path the app has no page at":
`ar-io.dev` and `turbo-gateway.com` answer a missing file with a page
and status 200, `arweave.net` with status 404; the app's lost-path guard
handles both — seen against local servers that answer the same way, and
at `nippin.ar.io`). A page that stays EMPTY there is a finding: the plain
addresses work all the same; note the gateway and what you saw. On the
token page the token's IMAGE and DESCRIPTION must show (they are read
from the gateways' sandbox hosts — `docs/app.md`, "Upload"; this is
their first test against a real gateway). Expected: "Bought." / "Sold."
with NO "Left out of this transaction (refused by the simulation, or
dropped so the transaction fits the size limit): …" line under it — that
line, on the token page itself, is the only place a stripped rider is
shown (`docs/app.md`, "Transactions"); a rider named there on a real
wallet is what this test is for: note it with the wallet and the route.
If **"The wallet returned a different transaction from the one it was
given, so nothing was sent …"** appears, that wallet added something the
check does not accept (the check accepts Lighthouse assertion
instructions, one priority fee of the wallet's own up to 0.01 SOL and a
compute-unit limit of the wallet's own in place of the app's, and
nothing else): nothing was sent and nothing paid — note
the wallet, its version and the route, and do not announce until the
owner has decided (`docs/app.md`, "Transactions"). If **"Your wallet's
own safety check stopped this transaction after it was sent …"**
appears, Phantom's own guard (a Lighthouse assertion) refused the landed
transaction — the network fee was paid, nothing was traded; try again.
If **"The wallet did not sign the transaction, so nothing was sent …"**
appears, the wallet returned nothing the app can send — reload and try
again; if it repeats, note the wallet and its version.

## 17. ★ First launch

The moment `createdOn` and the configs become public history. **The
first token is the device test's** (step 16): launched by you from the
uploaded app, its trades run on its page — and only when that test
has passed, the hour recorded (step 8c) and the announcement. Start the
daily ritual; move the deploy wallet's surplus to the ops balance; shred
the program and config keypairs. Keep `~/nippin-helper.json`: it pays the
playbook's any-wallet payments later (a new fee wallet's two token
accounts, recordings in a quiet hour).

**A later version of the app.** The programs stay as they are; only the
export is new. In this order: step 0 (the zip, its checksum,
`npm test`); step 11 with the live `.env.local` (the build,
`out/SHA256SUMS`); the app served from `out/` on this machine
(`node scripts/serve-out.mjs`) and tried with a wallet; the upload
(step 11's `--send`), every served file held against `out/SHA256SUMS`;
the device test of step 16 at the gateway address of the new upload,
before the name moves; the name pointed at the new upload through the
multisig (section B); every page read at the name once more.

## A. The multisig itself

**A.1 Create a NEW multisig** (app.squads.so, or CLI/SDK) — **the
smart-contract multisig, a Squads of its own, separate from the
community wallet's Squads** (a separate Squads account for the upgrade
authority; the treasury Squads keeps the NIPPIN and funds the pot in
step 8b, nothing else). Every "vault 0" and "<MULTISIG>" of steps 10,
13, sections B and C and the playbook's monthly Memo is THIS multisig's
— never the treasury's vault 0 (have that address beside you on the day,
to know it when you see it), and `squad-check` cannot tell the two
apart: given either multisig's address it derives that one's vault 0 and
prints "OK" when the authority equals it (measured). Your eyes do.
Members are three public keys you bring (Squads generates nothing but
the powerless `createKey`); threshold 2; each member propose + vote +
execute; **time lock 0 at launch**
(**48 hours once the system runs stably** — switched on later from
Settings, section C below; max 90 days); **config authority = none**
(autonomous); no spending limits; rent collector = vault 0. Cost: 0.1
SOL via the app or rent only via CLI. **Then send about 0.05 SOL to each
of the three member keys and to vault 0** (step 5 counts on it). A
member pays the fee of everything it proposes, approves and executes;
vault 0 pays the rent of a new record at a repoint and of an IDL that
grows (step 7). The tools that build a transaction for vault 0 simulate
it first, and a fee payer without SOL cannot be simulated with — where
vault 0 holds none they let a member stand in for the simulation, and
say so.

**A.2 What "device" means:** a secret generated and kept on its own
hardware with its own seed backup, used from its own app. Squads' app
connects via Phantom, Solflare or Backpack; a Ledger only through
Phantom/Solflare with blind signing enabled; mobile = the in-app
browsers of Phantom/Backpack/Solflare at app.squads.so. A workable set:
device 1 = a Ledger (own seed) through Solflare/Phantom on a clean macOS
user; device 2 = a different vendor's hardware wallet (verify Solflare's
pairing before buying); device 3 = the phone's own wallet with its own
seed. A seed backup is not a member; a second device restored from the
same seed is the same member. Because a Ledger blind-signs, the decoded
view in the Squads UI and the phone wallet's simulation are the two
screens for the 44-character comparison.

**A.3 An upgrade through Squads:** `write-buffer` with the deploy key
(with step 6's flags) →
`set-buffer-authority <B> --new-buffer-authority <VAULT_0>` (the loader
requires `Buffer.authority == upgrade authority`) → `extend` first if
the new binary is larger → Squads app → Programs → Add upgrade (buffer,
spill = the deploy wallet) → proposal → before approving on device 2,
`solana program dump <B>` and compare its sha256 with the archived hash
of the built file → approve → execute. Write the new hash and length
into the private log (and the slot, as a hint). The buffer costs its
rent first — (the binary's bytes + 37 + 128) × 5,080 lamports, 2.04 SOL
for the money program — and the upgrade gives it back to the spill;
step 17 has moved the deploy wallet's surplus away, so fund that wallet
before the `write-buffer`. **Two things the loader does that look like
failures and are not** (the adversarial run): in the slot of the upgrade
itself every call of the program fails with "Unsupported program id" —
it is visible from the next slot (under half a second on mainnet); and a
second upgrade in that same slot is refused with "invalid program
argument". Wait a slot, then verify.

**A.4 Failure modes:** wrong target → program unrecoverable for ever;
buffer authority ≠ vault → `IncorrectAuthority` (fix with
`set-buffer-authority`); ProgramData too small → `extend` first
(`solana program extend <ID> <the new length − the old, and 10,240 at least>`
— an `extend` by fewer bytes is refused since SIMD-0431, active on
mainnet; any wallet pays; then Execute the SAME proposal again). Where
SIMD-0433 is active — the rehearsal's validator; mainnet read
"inactive", and `solana feature status --display-all | grep SIMD-0433`
says which (without `--display-all` a feature that has been active for
some weeks is no longer listed) — the program's account follows the
binary's length, room bought beforehand does not outlive an upgrade, and
an upgrade THROUGH THE MULTISIG to a binary more than 10,240 bytes
larger than the one in place is refused with "Failed to reallocate
account data" (an inner instruction may grow an account by 10,240 bytes
at most): the same `extend` first, then Execute again — measured on the
rehearsal's validator with the real Squads program, 57,384 and 185,056
bytes larger, both refused and both executed after the `extend`. The
error names neither the cause nor the remedy; under the time lock,
proposing anew would cost two more days for nothing; a config change
(member, threshold, time lock) makes every un-approved proposal stale,
while an already-approved one stays executable — a hostile approved
proposal can only be cancelled with the threshold. And so is an approved
proposal of your OWN that is no longer wanted — a repoint that was
corrected, a change that was dropped: cancel it (two devices; a cancel
does not wait for the lock). Until then any ONE device can execute it
once its lock has run out, and `squad-check`'s proposal count does not
move when it does (measured on the real Squads program: an overtaken
repoint, executed by the member who had approved neither proposal, put
the name back on the wrong id). A dropped upgrade's buffer keeps its
rent under vault 0 until it is closed:
`node ops/throwaway.mjs --close-buffer <the buffer> --to <the deploy wallet>`
builds that Close for the Squads transaction builder (rehearsed through
a multisig in `rehearsal/throwaway.sh`); it prints what the buffer holds
before the base58.

**A.5 The rehearsal that proves the devices:** deploy the throwaway
program on mainnet, hand it to the real vault 0, run one full upgrade
through Squads with device 1 proposing, the Mac off, device 2 approving
— then close it. The program is `ops/throwaway/`: 544 bytes, no
dependency, every call ends with the custom error that is its version —
1, and 2 when built with `--features v2`, which is the "new binary" of
the upgrade. Both hashes are in `docs/binaries.sha`.

```bash
(cd ops/throwaway && CARGO_TARGET_DIR=~/throwaway-v1 cargo-build-sbf --tools-version v1.57 --arch v3)
(cd ops/throwaway && CARGO_TARGET_DIR=~/throwaway-v2 cargo-build-sbf --tools-version v1.57 --arch v3 --features v2)
shasum -a 256 ~/throwaway-v1/deploy/throwaway.so ~/throwaway-v2/deploy/throwaway.so     # the two lines of docs/binaries.sha
solana program deploy --keypair <deploy key> --program-id ~/throwaway-v1/deploy/throwaway-keypair.json \
    --upgrade-authority <deploy key> ~/throwaway-v1/deploy/throwaway.so -u mainnet-beta --use-rpc # → Program Id: <T>
node ops/throwaway.mjs <T>                                # "the throwaway, version 1", authority = the deploy key
solana program set-upgrade-authority <T> --upgrade-authority <deploy key> --new-upgrade-authority <VAULT_0> --skip-new-upgrade-authority-signer-check -k <deploy key> -u mainnet-beta
node ops/squad-check.mjs <MULTISIG> <T> --sha256 <version 1's line of docs/binaries.sha>   # upgrade authority == vault 0, the bytes == recorded
solana program write-buffer --buffer-authority <deploy key> ~/throwaway-v2/deploy/throwaway.so -k <deploy key> -u mainnet-beta --use-rpc   # → Buffer: <B>
solana program set-buffer-authority <B> --buffer-authority <deploy key> --new-buffer-authority <VAULT_0> -k <deploy key> -u mainnet-beta
#   Squads → Programs → Add upgrade (buffer <B>, spill = the deploy wallet) → device 1 proposes; before device 2 approves:
solana program dump <B> /tmp/b.so -u mainnet-beta && shasum -a 256 /tmp/b.so   # version 2's line of docs/binaries.sha
#   approve on device 2, execute, then:
node ops/throwaway.mjs <T>                                # "the throwaway, version 2"
node ops/throwaway.mjs <T> --close --to <the deploy wallet>   # the Close as base58 → Squads transaction builder → propose, approve, execute
node ops/throwaway.mjs <T>                                # "CLOSED already"
```

The close is a second full cycle of the devices, and through the
transaction builder — the route of a repoint (section B) and of the
monthly exercise's Memo. `ops/throwaway.mjs` builds a Close for the two
recorded binaries and for nothing else: pointed at any other program it
prints "NOT the throwaway" and stops (a closed program is gone for ever,
and so is its address). Rent, at 5,080 lamports a byte: 0.0008 SOL for
the program's own account (36 + 128 bytes — it stays there for ever) and
0.0036 for its ProgramData (45 + 544 + 128 bytes — the close returns it
to `--to`); the buffer's 0.0036 go to the spill at the upgrade. **The
`-k <deploy key>` and the `-u mainnet-beta` are part of each line**
(with no default keypair the CLI stops at "No default signer found" and
advises making one; with one that holds SOL it would sign and pay with
that). Every command above is rehearsed on the local validator, Squads'
own part included (`rehearsal/throwaway.sh`, 37 checks — with the
validator's URL and the rehearsal's payer where the lines above have
`-u mainnet-beta` and the deploy key). What that cannot show is the
devices: who holds which key, and what each screen shows before a
signature. That is what THIS section proves, on mainnet. Devnet has
Squads v4, Metaplex Core and the Program-Metadata program for CLI/SDK
rehearsals, but not the devices.

## B. Repointing the name later

There is no Squads UI for `set_record` and the ANT program has no
on-chain IDL, so a repoint is a script-built transaction (`--ttl` may
be left out):

```bash
node ops/repoint-ant.mjs --name nippin --txid <the new site's id> --multisig <MULTISIG> --ttl 600
```

`--multisig <MULTISIG>` is the multisig ACCOUNT, as for `squad-check`:
the script then says whether the name's owner IS vault 0 of it — and
builds nothing when it is not, which is what a mistyped name gives — and
when vault 0 holds no SOL a member stands in as the fee payer for the
simulation only. The new site's id and its source hash go into the
private log (nothing is published).

It reads the ANT from the ArNS record, its owner from the Core asset,
derives `ant_config`, `ant_controllers` and the record PDA
`["ant_record", asset, sha256("@")]`, builds `set_record` (undername
`"@"`, the 43-character txId, protocol 0 = Arweave, the TTL, no
priority, no record owner — the layout read in the program's published
source, `ar-io/ar-io-solana-contracts`), simulates it against the live
program with the owner as the unsigned signer, and prints the base58 of
the unsigned transaction (fee payer = vault 0) for the Squads
transaction builder, which decodes it for the 44-character check. It
never sends. Measured against an existing mainnet ANT: `set_record`
20,107 CU. Vault 0 pays rent only when a new undername record is created
(~0.003 SOL); `--authority <controller>` builds it for a controller
instead (there must be none, section A).

**After the execution, the check**:
`node ops/arns-check.mjs nippin --owner <VAULT_0> --txid <the new site's id>`
must exit 0 — the `@` record carries the new id, the owner is still
vault 0, no controller — and `/ar-io/resolver/nippin` on two mainnet
gateways shows the new id once the record's TTL has passed. With the
time lock of section C on, the repoint is executed 48 hours after its
approval: a wrong 43-character id is then a dead name for two days more.
The wrong proposal is CANCELLED as soon as its correction is approved
(two devices; A.4): left standing it stays executable by any one device,
and executed second it puts the name back on the wrong id.

## C. The time lock, later

Not a launch step. When the system has run stably for a while — the
claims, the burns and the recording working across the third-party
programs' upgrades, no fix needed in a hurry — set the multisig's **time
lock to 48 hours** (Squads Settings → Time Lock; a config change, so it
needs the threshold like any proposal and makes every un-approved
proposal stale, A.4). From then on **every proposal** waits 48 hours
between its approval and its execution — not only an upgrade (measured on
the real Squads program with a short lock: a Memo, a member change, the
removal of the lock itself and a proposal approved before the lock went
on were each refused with `TimeLockNotReleased` until the time had
passed). So: an upgrade, visible on chain for everyone meanwhile —
including a hostile one by two stolen devices (which the third device
still cannot cancel), and including our own fixes; a repoint of the name
(section B); a change of the IDL; `RemoveMember + AddMember` after a
device is stolen (the playbook's J says "within hours": two days then);
and the lock's own removal — the lock cannot be taken off faster than it
holds.

Before switching it on, consider the repoint: with the lock, a repoint
back after a wrong one waits 48 hours too (section B). Record the new
time lock in the private log when the lock goes on.
