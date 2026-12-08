# From zero to mainnet — step by step

The commands here were run as written against a local validator carrying
exact copies of mainnet's programs and accounts, except where stated
otherwise (the checklist's head says which step ran where). The mainnet
amounts are computed: the sizes measured on that validator, the rent rate
read from mainnet — read it again on the day.

Read **Part 0** and the hand-over of the upgrade authority
(`docs/launch-checklist.md`, section A and step 10) all the way through
once before you type anything. The rest can be worked through step by
step, in the order of "The order at a glance" at the end: Part 6
(`initialize`) comes right after the deploy of 5.3, before the IDL of
5.5.

---

## Part 0 — What you need and what you have to know

### Hardware and money

| | |
|---|---|
| Computer | macOS or Linux. Windows only via WSL. |
| SOL for the deploy | **≈ 2.95 SOL for both programs** (2.039 SOL for the money program's 401,144 bytes, 0.905 SOL for the registry's 177,984 — each ProgramData account is the binary plus a 45-byte header plus the 128 bytes of account overhead every rent figure carries — plus the two program accounts and fees) — rent read from the mainnet endpoint, see Part 5; read it again on the day. **With `--max-len` at 1.5 × the binary it is ≈ 4.42 SOL** — optional: without it a larger upgrade is preceded by `solana program extend`, which anyone may pay for |
| SOL for the two configs | **0.011948 SOL** — 0.005974 per config (1,048 bytes), mainnet rent as read; `create-configs.mjs --dry-run` prints the day's figure |
| SOL for the two IDL accounts | ≈ 0.03 SOL — 0.0186 + 0.0083 of rent (3,538 bytes for the money program's IDL file with the test id in `address` — measured on a local validator; the mainnet file differs in `address` alone and compresses to its own count a byte or three away — and 1,500) and their write transactions, about 5 + 2 (checklist step 7, Part 5.5) |
| SOL for initialize, the registry root, both indexes and the four page headers | ≈ 0.028 SOL at 5,080 lamports/byte (`docs/launch-checklist.md`, step 8; `scripts/initialize.mjs`; PriceHistory 2,473 bytes, the pot 165) |
| SOL for the fee wallet's two token accounts | 0.003 SOL, from the helper wallet (checklist steps 5 and 8a) |
| SOL for the lookup table | ≈ 0.02 SOL, gone for good once frozen (checklist step 9) |
| SOL as reserve | 0.5 SOL, so that nothing stalls in the middle of the deploy |
| **Total** | **roughly 3.5 SOL** for the deploy itself without `--max-len`, **4.9 SOL** with it at 1.5 ×; **the whole day, the IDL included, ≈ 3.6 SOL without `--max-len`, ≈ 5.0 SOL with it** — the checklist's step 5 is the itemised list |
| Time | one afternoon for the local rehearsal (`rehearsal/README.md`: about 40 minutes of running once everything is installed — the ten phases and the adversarial run; the two builds of step 5 add 3–6 minutes each on a 2-CPU machine), a second one for mainnet |

### The three things that cannot be undone

Three decisions are for good (the STEPS of the day that cannot be taken
back — the hand-over of an upgrade authority or of the name to a wrong
address among them — are listed at the end, under "The order at a
glance"):

1. **Creating the configs.** The `feeClaimer` is written once and
   the Meteora program has no instruction to change it. If the wrong
   address is in there, the platform fees of all pools from this
   config are unreachable for ever. Nobody can repair that.
2. **The program ID.** It is compiled into the code, and the vault
   is derived from it. A new ID means a new vault and new configs, and the
   old fees stay in the old vault.
3. **Finalising the program** (`--final`). After that nobody can change
   it — not even you. That is **not** planned: the upgrade authority
   stays with a multisig (a new app version is not a new program
   version, the configs pin this program's claimer PDA for ever, and the
   three third-party programs the money program reads can change under
   it). The multisig's time lock: none at launch, 48 hours once the
   system runs stably (`docs/launch-checklist.md`, section C).

### The configs' script

`scripts/create-configs.mjs` creates both configs on mainnet or on the
local validator, with a dry run that simulates both, a typed
confirmation, and a readback of 27 fields plus the ten irreversible ones
by name (Part 8). `initialize`, `initialize_registry` and
`open_chunk(0)` are sent by the rehearsal's `init` phase with the app's
own instruction builders (`rehearsal/README.md`); on mainnet the launch
checklist's step 8 does the same. The whole order was rehearsed on a
local validator carrying exact mainnet copies of the third-party
programs; there is no devnet run.

### Where to create each key

The keys of the day, and they must not be mixed up:

| Key | purpose | where to generate |
|---|---|---|
| **Deploy wallet** | pays for the configs, the deploys, the IDL, `initialize` and the lookup table | on your computer (checklist step 0) |
| **Program keypairs** (two) | reserve the two program IDs | on your computer |
| **Config keypairs** (two) | reserve the two config addresses | on your computer |
| **Fee wallet** | receives the app fee and Meteora's referral | a wallet of yours whose key you hold — never an exchange's address |
| **Upload wallet** | signs the site's upload | on your computer — a key of its own, never the deploy wallet |
| **Helper wallet** | pays what any wallet may and the deploy wallet therefore does not: the fee wallet's two token accounts, the recordings before the announcement | on your computer — a key file of its own (`~/nippin-helper.json`) |
| **Purchase wallet** | bought the name `nippin`; holds its ANT until it goes to the multisig | a wallet of yours |
| **Multisig** | may change the program later | three member keys you bring — hardware wallets or key files you generate, never the service's (`docs/launch-checklist.md`, section A) |

**Do not generate any of them in an environment you do not control** —
a hosted workspace, a shared machine, a cloud shell. Anything
stored there is on someone else's machine.

---

## Part 1 — Installing the tools

For the programs you need the Solana CLI, Rust and Anchor.

**First, one line for the Mac's shell**. macOS opens zsh, and zsh does
not take a `#` on a typed or pasted line for the start of a comment: the
words behind it become arguments. Many copy lines in this guide, in the
checklist and in `rehearsal/README.md` end in such a comment — `mkdir -p
target/idl # …` would make a folder of every word, and a `PM=… # …` line
would leave the variable wrong. Two lines make zsh read comments as bash
does, in this terminal and in every new one:

```bash
echo 'setopt interactivecomments' >> ~/.zshrc
setopt interactivecomments
```

(The option is zsh's own, `INTERACTIVE_COMMENTS` in its manual.)

### 1.1 Node

```bash
node --version
```

Expected: `v22.6` or higher — the `.mts` scripts (the tests, the
rehearsal) run with `--experimental-strip-types`, which Node 20 does not
have. If the command is not found, get the LTS version for your system
from **nodejs.org**, run the installer, **reopen the terminal** and
check again.

Checked with: **v22.23.4**.

### 1.2 Rust

```bash
rustc --version
```

If it is not installed, the official instructions are on **rust-lang.org**
under "Install". Reopen the terminal afterwards.

Checked with: **rustc 1.97.0**.

### 1.3 Solana CLI

The installation instructions are on Anza's official page under
"Install the Solana CLI". **The command is deliberately not copied
here**: take it from that page — a wrong installation line is exactly
the kind of mistake you do not notice.

What is proven: it was built and deployed with **solana-cli 4.4.0
(Agave)**. Check with:

```bash
solana --version
```

If the official page does not work for you, the release files in the
GitHub repository `anza-xyz/agave` are an alternative — download the
archive for your system there, unpack it, and put the `bin` folder on
the PATH. That route was used for the recorded builds.

### 1.4 The SBF tools

These are downloaded automatically on the first build. Test this right
away. `--tools-version v1.57` on every build line pins the
platform-tools release the recorded hashes were built with (a newer
Agave release on the day would otherwise fetch newer tools and produce
different bytes — same source, different hash, and nothing would say why
until a hash is compared). **An SBF build of either program fails
without its four addresses in the environment — for the money program
`NIPPIN_CONFIG_SOL`, `NIPPIN_CONFIG_USDC`, `NIPPIN_APP_FEE_WALLET`
and `NIPPIN_DAMM_MIGRATION_CONFIG`; for the
registry the two configs, `NIPPIN_BURN_PROGRAM` and the migration
config: five variables in all** — the configs are created on the launch
day, before the build, so their addresses are compiled in from the
environment rather than from a literal, and a mainnet binary can never
carry the test addresses by mistake. To test the toolchain, build once
with the HOST tests' fallback values below (they are the constants
`cargo test` uses — no validator holds configs at these addresses; the
rehearsal builds with the addresses its own `create-configs.mjs` run
prints, `rehearsal/README.md` step 5):

```bash
cd ~/nippin/burn-program
export NIPPIN_CONFIG_SOL=4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo
export NIPPIN_CONFIG_USDC=371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7
export NIPPIN_BURN_PROGRAM=8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z
export NIPPIN_DAMM_MIGRATION_CONFIG=A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck
export NIPPIN_APP_FEE_WALLET=ETBJtqgQhryPyEttzJ7cybYXGGWQ2Rk3tbuC5GvQgz5s   # The money program pins the app's fee wallet (the rebate's proof) — here the tests', on mainnet the real one (= NEXT_PUBLIC_APP_FEE_WALLET)
cargo-build-sbf --tools-version v1.57 --manifest-path programs/nippin-burn/Cargo.toml --arch v3
cargo-build-sbf --tools-version v1.57 --manifest-path programs/nippin-registry/Cargo.toml --arch v3
```

(`--arch v3` is what the hashes in `docs/binaries.sha` were built with.
**One `--manifest-path` per program, as above, always:** a workspace
build — `cargo-build-sbf` in `burn-program/` without a manifest path —
produces different bytes for both programs, because cargo unifies
`anchor-lang`'s features across the two; measured.) The recorded hashes
were built with **cargo-build-sbf 4.5.0 and platform-tools v1.57** (the
Agave 4.4.0 release's build tool; the head of `docs/binaries.sha` names
both) — a different platform-tools version produces different bytes, so
check `cargo-build-sbf --version` before you compare a hash with the
record: it must print `cargo-build-sbf 4.5.0`, `Default platform-tools:
v1.57`, `Default Rust: 1.95.0`. The tool verifies no checksum of the
tools it downloads, and with GitHub unreachable it falls back to its
built-in tools version with a warning — so the proof that your toolchain
matches the recorded one is the hash of a TEST-id build, compared with
`4fd749ba…` (checklist step 0, the Mac witness build), never the flag
alone; `docs/binaries.sha` carries the toolchain's own fingerprints for a
second look (`~/.cache/solana/v1.57/platform-tools/version.md`).

The first time, this downloads tools (platform-tools, about 300 MB)
and takes a few minutes. After that you see:

```
Finished `release` profile [optimized] target(s)
```

And the file is there:

```bash
ls -la target/deploy/nippin_burn.so
```

Expected: **around 401 KB** (401,144 bytes for the test-id build). The
exact number changes with every line of code — `npm run verify:binary`
gives it for the file you actually have, and at the same time checks
that the built-in addresses are the right ones.

A warning about "two crate types defined (cdylib and lib)" is normal
and can be ignored.

**On a Mac the two programs are built in a Linux container.**
platform-tools for macOS on Apple silicon lays the same instructions out
in another order than the Linux x86_64 release (measured: the test-id
money program comes out as `40f1301c…` there — the same 401,144 bytes,
the same 47,586 instructions once the jump targets are set aside — where
Linux gives the record's `4fd749ba…`, also under the Mac's own folder
names and with the Mac's host Rust). `scripts/build-linux.sh` builds
both programs in a container whose base image, Agave release and
platform-tools are pinned by their sha256
(`scripts/linux-build/Dockerfile`); the container is handed the source
of `burn-program/` read-only, the five addresses and an output folder —
no key, nothing else of the machine. It needs Docker Desktop running
(docker.com, the build for Apple silicon; no account is needed). With
the five test addresses above still exported:

```bash
docker run --rm --platform linux/amd64 ubuntu:24.04 uname -m   # must print x86_64
cd ~/nippin
bash scripts/build-linux.sh ~/witness-out
```

The last lines must read `4fd749ba…  nippin_burn.so` and `7ff2e932…
nippin_registry.so` (401,144 and 177,984 bytes), or stop. Wherever this
guide, the checklist or `rehearsal/README.md` builds the two programs
with `cargo-build-sbf`, a Mac runs `bash scripts/build-linux.sh <an
empty folder>` with the same five variables exported and copies the two
files to where the step reads them (`burn-program/target/deploy/`,
`~/rehearsal-target/deploy/`). The native build above stays what it is
good for there: a quick test that the source compiles.

### 1.5 The Anchor CLI — for the IDL only

The programs are NOT built with it (Part 5, "one `--manifest-path` per
program"). It is needed for one thing: `anchor idl build`, which writes
the interface description (the IDL, Part 5.5) that explorers use to
display the accounts and events. Its version matches the programs'
`anchor-lang` 1.2.2:

```bash
cargo install anchor-cli --version 1.2.2 --locked
anchor --version
```

Expected: `anchor-cli 1.2.2`. The install compiles about 615 crates
(expect up to half an hour); a warning that `yoke-derive` "is yanked" is
harmless, the install succeeds. The IDL is *published* with a different
tool, the Program Metadata CLI — the pinned copy `npm ci` puts into
`ops/node_modules` (Part 2; Part 5.5 uses it) — and `anchor idl init` in
this version is only a wrapper around it.

---

## Part 2 — Setting up the project and checking everything

```bash
cd ~/nippin
npx -y npm@10.9.9 ci --ignore-scripts
(cd ops && npm ci --ignore-scripts)
npm run install-check
```

(`npm ci` installs exactly what `package-lock.json` records;
`--ignore-scripts` runs no package's install script. The lock file is
installed with npm 10: npm 11.2 and later refuse it (`npm ci` ends in
"lock file's react@19.2.0 does not satisfy react@19.3.1"), and the Node
of today brings npm 11. The command prints a block of
`npm warn ERESOLVE overriding peer dependency` lines — react-native,
which the wallet adapter brings along, asks for a newer React than the
lock records — and installs what the lock records: the warning changes
nothing. The second line installs the packages of `ops/` — the multisig
check, the name check and the IDL tool have their own — and `npm test`
below runs two of those scripts: without them the gate stops red in the
launch-script test, which then names the line to run.)

The last line must read **`FULLY INSTALLED`**. If it does not, the output
says exactly what is missing; do not continue until it passes. (On a fresh
checkout one of the 66 lines prints `—` instead of `OK` — "no built
binaries in burn-program/target/deploy (a fresh checkout): the hashes are
not compared here" — that is the expected 65 OK + 1 `—`; the check holds
its own number of lines and says so in its last one. And every script of
this project prints `bigint: Failed to load bindings, pure JS will be used
(try npm run rebuild?)` first: `--ignore-scripts` built no native binding;
the line is harmless and is not an error.)

Then run everything once:

```bash
npm test                  # the gate: the type check, the twenty-three test files, the config's three checks (COMPARE OK — 20 values agree), 89 + 13 program tests, 25 registry tests, install-check (65 OK + 1 `—` on a fresh checkout) → FULLY INSTALLED
```

(`README.md` has the test map. The figures move when tests are added or taken out.)

If `FAIL` appears anywhere, **stop** and look at the line. These
tests are the only reason the rest can be believed.

---

## Part 3 — The rehearsal first

The practice run is the **local rehearsal against exact mainnet
copies** — `rehearsal/README.md`, checklist step 1 — and the
adversarial run after it. There is no devnet run (the devnet copies of the
Meteora programs differ from mainnet's).

---

## Part 4 — Generating the mainnet program ID

The program ID **is** a public key. You generate a keypair, and its
pubkey is the program's address.

```bash
solana-keygen new --no-bip39-passphrase -o ~/nippin-burn-mainnet.json
solana address -k ~/nippin-burn-mainnet.json
solana-keygen new --no-bip39-passphrase -o ~/nippin-registry-mainnet.json
solana address -k ~/nippin-registry-mainnet.json
```

The `address` lines print your two program IDs (the money program and the registry). Write them down.

**Optional, a vanity address.** If the ID should start with "nip":

```bash
cd ~
solana-keygen grind --starts-with nip:1
```

This tries keys until one fits. It costs only compute time: three
characters take seconds, five can take hours. Base58 has no `0`, no
`O`, no `I` and no `l`, and case matters. The file ends up in the
current folder under the name `<address>.json` — hence the `cd ~` in
front: after Part 2 the current folder is the project, and
`.gitignore` knows a keypair only by the name `*-keypair.json` (the
gate's key scan and `scripts/make-zip.sh` would stop at such a file,
but a mainnet program keypair has no business in the project folder at
all).

**These files are important until the programs are deployed, and
worthless after that.** They only reserve the addresses. If you lose one
before that, you get a different ID and have to do Part 5 again with the
new one — **and, for the money program, Part 8 as well**: both configs
pin the claimer PDA derived from this very id as fee claimer, so configs
created for a lost money-program id are stranded (their rent too) and
you need a fresh config pair with fresh addresses before the build. If
you lose a file afterwards, no harm is done: the upgrade authority, not
this key, decides who may change the program.

Never copy it into the project. `.gitignore` catches
`**/deploy/*-keypair.json`, but do not rely on that.

---

## Part 5 — The ID into the code, then build

The ID is **compiled in**. Anchor compares it at runtime with the
account in which the instruction runs: if an old ID is there, the
program rejects **every** call.

### 5.1 Changing the files — two programs

In `burn-program/programs/nippin-burn/src/lib.rs` and in
`burn-program/programs/nippin-registry/src/lib.rs`, each with its own id:

```rust
declare_id!("YOUR_ID_HERE");
```

In `burn-program/Anchor.toml`, all four lines (`nippin_burn` and
`nippin_registry`, localnet and mainnet):

```toml
nippin_burn = "YOUR_BURN_ID_HERE"
nippin_registry = "YOUR_REGISTRY_ID_HERE"
```

Check that nothing was overlooked:

```bash
cd ~/nippin
grep -rn "8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z\|AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg" burn-program/programs burn-program/Anchor.toml
```

Those are the **test** ids. The command must output **one line only**:
`nippin-registry/src/lib.rs` keeps the money program's test id in the
`#[cfg(not(target_os = "solana"))]` fallback of `BURN_PROGRAM` — the
value the HOST tests (`cargo test`) use; the SBF binary takes
`env!("NIPPIN_BURN_PROGRAM")` two lines above it (`verify-binary.mjs`
shows what the binary carries). Any other hit is an overlooked edit.

That grep shows only that no TEST id is left. An id left behind by a
rehearsal run in this tree (`rehearsal/README.md`, step 0, writes the
rehearsal's own ids into the same six lines) is neither a test id nor
yours, and it passes — so compare the lines themselves with your two
keypairs:

```bash
grep -n 'declare_id!' burn-program/programs/nippin-burn/src/lib.rs burn-program/programs/nippin-registry/src/lib.rs
grep -n "^nippin_" burn-program/Anchor.toml
solana-keygen pubkey ~/nippin-burn-mainnet.json
solana-keygen pubkey ~/nippin-registry-mainnet.json
```

The money program's `declare_id!` and both `nippin_burn` lines must show
the first address, the registry's `declare_id!` and both
`nippin_registry` lines the second (`verify-binary --program-keypair`
in 5.2 refuses a build under any other id).

### 5.2 Rebuilding and testing

The mainnet build takes the **mainnet** config addresses (generated in
the launch checklist's step 2 and created in its step 3, before this
build — the readback line below reads them) and the mainnet
money-program id from the environment; the DAMM migration config is the
same on mainnet as in the local copy:

```bash
cd ~/nippin/burn-program
export NIPPIN_CONFIG_SOL=<MAINNET_CONFIG_SOL_ADDRESS>
export NIPPIN_CONFIG_USDC=<MAINNET_CONFIG_USDC_ADDRESS>
export NIPPIN_BURN_PROGRAM=<YOUR_BURN_ID_HERE>
export NIPPIN_DAMM_MIGRATION_CONFIG=A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck
export NIPPIN_APP_FEE_WALLET=<THE APP FEE WALLET — the same address as NEXT_PUBLIC_APP_FEE_WALLET; it is pinned in the money program, and changing it later is an upgrade>
```

BEFORE the build, in a block of its own (a shell runs every pasted line
whatever the one before it returned) — the two addresses just exported,
read back as the SOL and the USDC config. It must end with exit 0;
anything else: stop here, do not build.

```bash
(cd .. && node scripts/create-configs.mjs --cluster mainnet --readback $NIPPIN_CONFIG_SOL $NIPPIN_CONFIG_USDC); echo "exit $?"
```

Then, in the same shell (the five variables are still exported):

```bash
cargo-build-sbf --tools-version v1.57 --manifest-path programs/nippin-burn/Cargo.toml --arch v3
cargo-build-sbf --tools-version v1.57 --manifest-path programs/nippin-registry/Cargo.toml --arch v3
shasum -a 256 target/deploy/nippin_burn.so target/deploy/nippin_registry.so   # macOS; `sha256sum` on Linux
cd ~/nippin && npm run burn:test
node scripts/verify-binary.mjs burn-program/target/deploy/nippin_burn.so     --program-keypair ~/nippin-burn-mainnet.json       # the five variables still in the shell
node scripts/verify-binary.mjs burn-program/target/deploy/nippin_registry.so --program-keypair ~/nippin-registry-mainnet.json
```

**Run `npm run install-check` (and `npm test`) BEFORE this build, not
after it**: the gate compares any binary in
`burn-program/target/deploy/` with `docs/binaries.sha`, which holds the
TEST-id hashes — after the mainnet build it reports both binaries as
"not the record's", which is expected there and means nothing (the
check's own note says so). The mainnet binaries' check is
`verify-binary` (the five addresses, the program keypair, the fee
wallet, and the config pairs — the shell's `NIPPIN_CONFIG_*` against
`.env.local`'s `NEXT_PUBLIC_CONFIG_*`, the registry's burn id against
the app's, the DAMM config against the app's default), as above — it
finds each address anywhere in the file, so it refuses one address under
two names but passes the two config addresses SWAPPED; the readback line
before the build, which compares each address with its currency's
parameters, is the check for that. The gate remains the check for the
zip and for the monthly ritual —
**run it on a copy of the project without the mainnet binaries**. In the
tree that holds them `npm test` never reaches that one line: its second
stage, the launch-script test, takes the binary in
`burn-program/target/deploy` for the test-id build and fails (five of
its checks, tried with a binary built for other ids), and the four
stages behind it — the config's checks, both programs' Rust tests,
install-check — do not run. Only `npm run install-check` on its own runs
through there, with the one line to read past.

Build twice (a second checkout, the same environment) and compare the
hashes; archive them beside the `.so` files.

On a Mac the two `cargo-build-sbf` lines above are `bash
~/nippin/scripts/build-linux.sh ~/mainnet-build-1`, then `mkdir -p
target/deploy && cp ~/mainnet-build-1/*.so target/deploy/` (Part 1.4);
the second build is the same line into `~/mainnet-build-2`, and the four
hashes it and the first print are the comparison.

Both programs are deployed and initialised (Part 6), and both upgrade
authorities go to the multisig (`docs/launch-checklist.md`, step 10).

### 5.3 Deploying

First the wallet that pays: the deploy wallet, `~/nippin-deploy.json`.
The checklist's step 0 created it, and it has paid for the configs
(Part 8) — do not run `solana-keygen new` on that path again (the
command refuses to overwrite a key file, and with `--force` it would
replace the key that holds the SOL). Its address:

```bash
solana address -k ~/nippin-deploy.json
```

Send **3.5 SOL** to this address — 4.9 SOL if you deploy with
`--max-len` at 1.5 × the binaries (Part 0's table) — and remember that
the day needs more than the deploy: the two IDL accounts (≈ 0.03 SOL,
step 7) come out of the same wallet, so **≈ 3.6 SOL** (≈ 5.0 with
`--max-len`) covers the deploy wallet's part of the checklist (its step
5 is the itemised list; the helper wallet and the upload wallet are
funded apart from it, 0.02 SOL each). Check:

```bash
solana balance -k ~/nippin-deploy.json -u mainnet-beta
```

Then, both programs — **the registry first, the money program last**.
Only the registry pins the money program's id, `NIPPIN_BURN_PROGRAM`;
the money program knows nothing of the registry — the app calls both —
so the chain does not care about the order. The clock does: from the
moment the money program is executable anyone may send its `initialize`,
`scripts/initialize.mjs` waits until BOTH programs are executable, and a
money program deployed first would be on the chain un-initialised for as
long as the registry's deploy takes. With the registry on the chain
already, `initialize` (Part 6) goes out right after the money program's
deploy.

```bash
cd ~/nippin/burn-program
solana program deploy target/deploy/nippin_registry.so \
  --program-id ~/nippin-registry-mainnet.json \
  --max-sign-attempts 150 --with-compute-unit-price 20000 \
  -u mainnet-beta \
  -k ~/nippin-deploy.json
solana program deploy target/deploy/nippin_burn.so \
  --program-id ~/nippin-burn-mainnet.json \
  --max-sign-attempts 150 --with-compute-unit-price 20000 \
  -u mainnet-beta \
  -k ~/nippin-deploy.json
```

**What it costs.** The rent is a fixed amount per byte (two years' worth,
paid up front), and the rate is the cluster's — **read it on the day**
with `solana rent <bytes> -u mainnet-beta` (the ProgramData account holds
the binary plus a 45-byte header). At **5,080 lamports per byte**
(`getMinimumBalanceForRentExemption` on mainnet) that gives, for
this build (the mainnet build carries different addresses and may
differ by a few bytes):

| | |
|---|---|
| money program, 401,144 bytes (+ 45 header + 128 overhead = 401,317 × 5,080) | **2.038690 SOL** |
| registry program, 177,984 bytes (+ 45 + 128 = 178,157 × 5,080) | **0.905038 SOL** |
| the two program accounts (36 bytes each, + 128) | 0.001666 SOL |
| transaction fees, both deploys | ≈ 0.005 SOL |
| **both programs** | **≈ 2.95 SOL** (≈ 4.42 SOL with `--max-len` at 1.5 ×) |

(The 128 bytes are the account overhead every
`getMinimumBalanceForRentExemption` answer carries. The test validator's
rent is the default 6,960 per byte, not the cluster's.) With 3.5 SOL in
the deploy wallet you are safe for the deploy without `--max-len`, and
with 4.9 SOL in either case; the IDL is listed above.

The rent sits in the program account and only comes back when the program
is closed — which the upgrade authority can do and which makes the program
unusable. Do not count on it.

If the deploy aborts midway (bad connection), it leaves behind a
buffer account with your SOL in it — and the 12-word box every `deploy`
prints before it writes (checklist step 6: `solana-keygen recover` turns
it back into the buffer's keypair and `deploy --buffer` finishes from it,
for another 0.0017 SOL in fees). If the box was lost with the terminal:
`solana program show --buffers -k ~/nippin-deploy.json -u mainnet-beta`
lists every buffer the deploy key owns (the `-k` matters — without it the
CLI looks for the default keypair's buffers), `solana program close
<buffer> -k ~/nippin-deploy.json -u mainnet-beta` gets the SOL back. Then
simply repeat the deploy.

### 5.4 Checking that it is really there

```bash
solana program show <YOUR_ID> -k ~/nippin-deploy.json -u mainnet-beta
```

Check three lines:

* `Data Length:` — the byte count of your `.so` (401,144 for the money
  program built with the test ids, 177,984 for the registry — the
  rehearsal's `solana program show` printed both; the mainnet build has
  its own count; `npm run verify:binary` prints it and checks the pinned
  addresses — the hash is `shasum`'s)
* `Authority:` — is still your deploy address. The hand-over changes that (checklist step 10).
* `Balance:` — the rent of 5.3 (2.039 SOL for the money program, 0.905
  for the registry)

The same three lines for the registry program with its id.

### 5.5 The IDL — build it, compare it, publish it (so that explorers show the accounts readably)

**After Part 6, not before it:** `initialize` goes out at once after the
deploy (Part 6, checklist step 8); the IDL of this section follows it.

The IDL is the programs' interface description as JSON: instruction
names, accounts, events, errors with their messages — and nothing else:
no `///` comment of `lib.rs`, no description (`--no-docs` below). Once
on chain, it lets Solscan and the other explorers show a `Burned` event,
a star account or `Stats` in words instead of bytes, and it is where a
third party who wants to press the burn (anyone may) gets the interface.
The app does not need it — it computes every discriminator itself
(`lib/burn.ts`, `lib/registry.ts`).

**Build — after the manifest build of Part 5, in `burn-program/`:**

```bash
cd ~/nippin/burn-program
mkdir -p target/idl # neither cargo-build-sbf nor anchor creates it; without it the build completes and then fails with "No such file or directory"
anchor idl build -p nippin_burn     --no-docs -o target/idl/nippin_burn.json
anchor idl build -p nippin_registry --no-docs -o target/idl/nippin_registry.json
```

This is a host `cargo test` with the `idl-build` feature, not an SBF
build: it does not touch `target/deploy/`, needs none of the five build
variables (the pins are compiled only for the SBF target), and the two
`.so` keep their bytes — checked by comparing both hashes before and
after. About a minute once the host build is cached; the first host
build of the two programs took 6½ minutes on a 2-CPU machine.

**Compare.** The repository carries the two IDLs built from the same
source with the test ids: `burn-program/idl/nippin_burn.json`,
`burn-program/idl/nippin_registry.json` (hashes in
`docs/binaries.sha`). The mainnet IDL differs from them in ONE field,
the program's `address`; everything else must be identical:

```bash
for p in nippin_burn nippin_registry; do
  diff <(jq 'del(.address)' idl/$p.json) <(jq 'del(.address)' target/idl/$p.json) && echo "$p: IDL identical except address"
done
```

(`jq` is not installed on every Mac; `brew install jq`, or do the same
with Node:
`node -e 'const r=f=>{const j=JSON.parse(require("fs").readFileSync(f));delete j.address;return JSON.stringify(j)};process.exit(r(process.argv[1])===r(process.argv[2])?0:1)' idl/$p.json target/idl/$p.json`.)

What is in it, verified against sha256 as the app computes them (22 of
22 discriminators): the money program's 9 instructions, the 3 accounts
`Stats`, `PriceHistory`, `TokenStars`, the 4 events, errors 7000–7022;
the registry's 5 instructions, ONE account, `RegistryRoot`, errors
7500–7513. The registry's index, its two kinds of page and the markers
are NOT in its IDL — the program handles them as unchecked accounts and
reads them by offset, and Anchor lists only the account types its
contexts name; an explorer shows those four kinds as bytes, which is
every account a reader of the lists needs. Their byte layouts are in
`docs/registry.md` ("The accounts": the table of offsets). The fixed
addresses the IDL carries (NIPPIN mint, pump pool, the Raydium vaults,
the token programs, DBC, DAMM v2) are the mainnet ones in every build;
the configs are not in it.

**Publish — checklist step 7, after the deploy and BEFORE the hand-over
of the upgrade authority (step 10), with the deploy key:**

```bash
cd ~/nippin/ops && npm ci --ignore-scripts && cd ..      # Part 2 did this already (harmless to repeat); the CLI is a pinned dependency of ops/
PM=ops/node_modules/.bin/program-metadata                # @solana-program/program-metadata 0.5.1
$PM --rpc <mainnet RPC URL> --keypair ~/nippin-deploy.json write idl <BURN_ID>     burn-program/target/idl/nippin_burn.json
$PM --rpc <mainnet RPC URL> --keypair ~/nippin-deploy.json write idl <REGISTRY_ID> burn-program/target/idl/nippin_registry.json
```

(`npx --yes --package=@solana-program/program-metadata@0.5.1 --
program-metadata …` is the same program fetched on the spot, and
exactly what `anchor idl init <ID> -f <file>` runs under the hood
in anchor-cli 1.2.2 — read in its source, `src/metadata.rs`; the
`ops/` copy is pinned by the lock file.) The CLI writes a canonical
metadata account under the Program Metadata program
(`ProgM6JCCvbYkfKqJYHePx4xxSUSqJp7rh8Lyv7nk7S`), which only the
program's upgrade authority may create — hence before step 10; a
stranger is refused ("You must be the program authority or an
authorized authority to manage canonical metadata accounts"). The
JSON is stored zlib-compressed in accounts of **3,538 bytes**
(money program — measured on a local validator) and **1,500 bytes**
(registry), written in about 5 and 2 transactions — rent **≈ 0.0186
+ 0.0083 SOL** at 5,080 lamports per byte ((3,538 + 128) × 5,080 =
18,623,280 lamports; `solana rent 3538` on the day), plus the
transactions' fees (the CLI's default priority fee is 100,000
micro-lamports per CU — `--priority-fees <n>` sets it). Read each
back and compare — the account holds the file byte for byte:

```bash
$PM --rpc <mainnet RPC URL> fetch idl <BURN_ID> -o /tmp/burn-idl-onchain.json
cmp /tmp/burn-idl-onchain.json burn-program/target/idl/nippin_burn.json && echo "on chain = file"
```

Two things about this CLI the checklist's step 7 spells out (measured): it
confirms its transactions over a **websocket** derived from `--rpc`
(`wss://api.mainnet-beta.solana.com` for the public endpoint) — but a
`websocket_url` in `~/.config/solana/cli/config.yml` silently takes
precedence, so `solana config get` must show mainnet's or "(computed)"
before the write; and a write that stops halfway leaves an account that
`write`/`update` cannot repair (each attempt sinks another rent payment
into it) — `$PM … close idl <ID>` returns the whole balance, then `write
idl` again.

`--no-docs` on `anchor idl build` drops the `///` comments of the source
(the program's own documentation, which would go public with the IDL for
good), and the Cargo manifests of both programs carry no `description`,
which the IDL's metadata would repeat (both binaries keep their bytes
without that line: rebuilt and compared). **The interface alone** —
names, types, error codes and their messages (0.019 SOL of rent for the
money program's account). So: `--no-docs` on both builds, the files as
the repository carries them. After step 10 an IDL change goes through
the multisig, in three moves (rehearsed): (1) anyone — the deploy wallet
will do — puts the new file into a buffer and pays its rent:
`$PM --rpc <mainnet RPC URL> --keypair <any key> create-buffer <file>`
(prints the buffer's address); (2) hands the buffer to vault 0:
`$PM --rpc <mainnet RPC URL> --keypair <that key> set-buffer-authority <B> --new-authority <vault 0>`;
(3)
`$PM --rpc <mainnet RPC URL> --keypair <that key> write idl <ID> --buffer <B> --close-buffer <recipient> --export <vault 0> --export-encoding base58`
prints **one** transaction (about 600 base58 characters) instead of
sending it — imported in the Squads transaction builder, two signatures,
executed: the IDL is replaced, the buffer closed, its rent paid to
`<recipient>`. Written straight from the authority, without a buffer, it
would take about 5 transactions; hence the buffer. **When the new IDL is
larger than the one on the chain, vault 0 pays:** the exported
transaction then begins with a transfer of the growth's rent, and of 128
bytes more, out of vault 0 into the IDL account (5,080 lamports a byte;
0.00065 SOL for the 128), and the execution is refused while vault 0
holds less — the proposal stays approved and executes once it does. A
smaller IDL returns the freed rent to vault 0. The rehearsal runs this
path through a multisig made by the real Squads v4 program, and executes
the exported transaction exactly as exported (`rehearsal/idl.sh`, 31
checks).

**Rehearsed** (`rehearsal/idl.sh`, 31 checks, against the local
validator with both programs deployed by the payer as the deploy key
deploys them; the Program Metadata program is in the snapshot —
`rehearsal/mainnet/program_metadata.so`, 47,800 bytes, read at slot
471,903,881): both IDLs written with the upgrade authority and read back
byte-identical (accounts of 3,538 and 1,500 bytes); a stranger refused;
then the multisig path — a stranger's buffer, handed over, one exported
transaction, applied by the authority, buffer closed and its rent back,
the IDL on chain equal to the file.

---

## Part 6 — initialize and the claimer address

The money program needs its Stats account and price history once
(`initialize`); the registry program needs its root
(`initialize_registry`) and, per config, `open_chunk(0)` — all
permissionless, whoever sends pays the rent (≈ 0.028 SOL in all at
5,080 lamports/byte, the pot included). One script does exactly
that and nothing else, in one transaction, with a dry run:

```bash
cd ~/nippin
node scripts/initialize.mjs --cluster mainnet --payer ~/nippin-deploy.json          # dry run: simulates, sends nothing
node scripts/initialize.mjs --cluster mainnet --payer ~/nippin-deploy.json --send
```

It reads the environment the app is built with (`.env.local`), checks
the endpoint's genesis hash, that both programs are deployed and both
configs exist, skips what already exists, and reads everything back
(checklist step 8 has the list). It runs **right after** the deploy
(Part 5) and BEFORE the IDL of 5.5 — the configs of Part 8 exist by
then, and the registry's `open_chunk(0)` names them. The reason:
`initialize` is permissionless and seeds the burn allowance's base with
the pump pool's reserve of that moment, so whoever sends it first
chooses the moment. The readback compares the seed with the live reserve
both ways: more than 5% above fails on every run, more than 5% below on
the run that sent it (checklist step 8 says what to do then). Then the
fee wallet's token accounts (step 8a), NIPPIN into the pot's address the
script printed (step 8b), and — **as the very last thing, after step 16
and the device test on the first token (step 17), in the half hour
before the announcement** — the hour recorded (step 8c):

```bash
node scripts/record-hour.mjs --cluster mainnet --payer ~/nippin-helper.json          # dry run: the coverage, one recording simulated
node scripts/record-hour.mjs --cluster mainnet --payer ~/nippin-helper.json --send   # one record_price a minute until 30 of 60 are covered, then it stops
```

Without it the first thirty-odd minutes of trades pay the app fee for a
rebate of 0 (the program pays nothing in a thin hour and the trade
lands); thirty recordings, ≈ 0.00015 SOL in fees, open the rebate from
the first trade on. The script's last line says whether the light is on
("Announce now") or why not (an empty pot is step 8b) — announce only in
the first case.

**The address the configs take is the claimer, not the vault.** Both
are PDAs of the money program's id and can be computed before anything
is deployed or sent — the configs' dry run prints them:

```bash
cd ~/nippin
NIPPIN_BURN_PROGRAM=<YOUR_ID> node scripts/create-configs.mjs --cluster mainnet --dry-run
#   fee claimer (both)     <the claimer PDA ["claimer"]>   — what goes into both configs for ever
#   OK    the claimer and the vault differ
```

Write the claimer down and compare it in Part 8 once more, character by
character; the script does the same comparison itself and refuses to
send when the claimer it computes is not the one it writes.

The claimer PDA signs the claims and the vault only owns the token
accounts (`docs/program.md`).

---

## Part 7 — The multisig, before going live

The multisig setup, the hand-over of both upgrade authorities to vault 0,
the ANT transfer and the launch order are in `docs/launch-checklist.md`
(sections A and B, step 10).

---

## Part 8 — The two configs. The point of no return

The script is `scripts/create-configs.mjs`, rehearsed against the real
DBC program on a local validator. **The configs come BEFORE the build**:
their addresses are compiled into both programs, and the fee claimer is
the money program's claimer PDA, which derives from the program's ID
alone — so you need the program keypair (launch checklist, step 2), not
a deployed program.

What this step must do:

* **Two** configs: one against WSOL, one against real USDC
  (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`).
* **Both** with the **claimer PDA** (`["claimer"]` of the money program
  — the claimer signs the claims and the vault only receives) as
  `feeClaimer`. That applies to USDC too. The readback must assert
  `fee_claimer == claimer PDA` and
  `partner_permanent_locked_liquidity_percentage > 0` beside the other
  fields (`docs/launch-checklist.md`, step 3).
* `leftoverReceiver` is the incinerator; this is fixed in the code.
* Both carry the **anti-sniper ramp**: 10% fee in the first
  seconds, in 20 steps of 9 seconds each down to 0.9% at 180 seconds,
  after that 0.9% for ever. That is four fields in the config
  (`cliffFeeNumerator` 100,000,000, `firstFactor` 20, `secondFactor` 9,
  `thirdFactor` 4,550,000); the readback check compares all four. The
  number 20 is not arbitrary — only with 1, 2, 4, 5, 10 or 20 steps does
  the ramp end exactly at 0.9%; any other number leaves it a few
  millionths above, for ever. It is set in `scripts/build.mjs`.
* The script, on your computer, with the two config keypairs you
  generated in step 2 of the checklist and the deploy wallet as payer:

```bash
cd ~/nippin
export NIPPIN_BURN_PROGRAM=<the money program's id>
node scripts/create-configs.mjs --cluster mainnet --dry-run \
    --payer ~/nippin-deploy.json --config-sol ~/nippin-config-sol.json --config-usdc ~/nippin-config-usdc.json \
    --program-keypair ~/nippin-burn-mainnet.json --registry-keypair ~/nippin-registry-mainnet.json
node scripts/create-configs.mjs --cluster mainnet --send \
    --payer ~/nippin-deploy.json --config-sol ~/nippin-config-sol.json --config-usdc ~/nippin-config-usdc.json \
    --program-keypair ~/nippin-burn-mainnet.json --registry-keypair ~/nippin-registry-mainnet.json
```

(The five key files this command can read, by the names every document
uses: `~/nippin-deploy.json` the deploy wallet,
`~/nippin-burn-mainnet.json` and `~/nippin-registry-mainnet.json` the
two program keypairs, `~/nippin-config-sol.json` and
`~/nippin-config-usdc.json` the two config keypairs — checklist step 2.
`--program-keypair` is required for `--send` on mainnet: the script
refuses unless its public key equals `NIPPIN_BURN_PROGRAM`.
`--registry-keypair` is what stops the one mistake of this step that
cannot be taken back: with it the script refuses the registry's file as
a config's and as the payer's — without it, the registry's file given as
`--config-sol` ends in "DRY RUN CLEAN", and a config created there would
hold the registry's address for ever.)

The dry run checks the endpoint's genesis hash, the quote mints, the
rent, the payer's balance, that nothing exists at the two addresses
yet, and SIMULATES both creations; it sends nothing. `--send` repeats
that, asks you to type `create`, creates the SOL config, confirms it by
polling (never resends), reads it back, and only then creates the USDC
config. **The readback is then already done; never take the send
command's word for it**: `scripts/config-readback.mjs` compares, field
by field, what is really on the chain with what was intended — **27 of
27 fields** must match — and names the ten irreversible fields
separately (the claimer PDA, the quote mint, activation type, fee mode,
token type, locked liquidity > 0, DAMM v2, immutable, the incinerator).
It also compares, under "The curve and the supply, as sent", eighteen
things the 27 do not hold — the graduation threshold, the start price,
the curve's points, the migration fee option, the vesting (none) and
the fixed token supply, each against what `scripts/build.mjs` sends,
and the fields sent as "none", the migration price, the tokens sold on
the curve, the tokens kept for the pool and their sum, the config's
version and two flags; a FAIL there is as final as one among the ten. A
single `sent … stored …` or a FAIL among the ten means this config is
unusable: you need a new one, and the old one's rent is lost. The
script's exit code is 0 only when both configs are right; it prints the
`NIPPIN_CONFIG_SOL`/`NIPPIN_CONFIG_USDC` lines for the build and the
`NEXT_PUBLIC_` lines for `.env.local`, and writes
`configs-created.mainnet.json` (addresses, signatures, the readback —
no key) for the launch record. `--readback <SOL> <USDC>` repeats the
readback of existing configs at any time.

Measured cost per config: **0.005974 SOL** of rent at mainnet's rate
for the 1,048-byte account (read from the chain by the dry run), plus
the signature fee; 30,516 / 30,534 compute units.

---

## Part 9 — Configuring the app

Create `.env.local` in the project folder — `.env.local.example` is the
template. The minimum set:

```bash
NEXT_PUBLIC_CLUSTER=mainnet-beta
NEXT_PUBLIC_RPC_URL=
NEXT_PUBLIC_BURN_PROGRAM=<YOUR_ID>
NEXT_PUBLIC_REGISTRY_PROGRAM=<THE_REGISTRY_PROGRAM_ID>
NEXT_PUBLIC_CONFIG_SOL=<SOL_CONFIG>
NEXT_PUBLIC_CONFIG_USDC=<USDC_CONFIG>
NEXT_PUBLIC_APP_FEE_WALLET=<the plain fee wallet — the address that receives the 0.45% app fee; the same as NIPPIN_APP_FEE_WALLET of the build>
NIPPIN_APP_FEE_WALLET=<the same address once more, under the build's name — the upload script compares the two; without this line it compares nothing and says so in a note>
NIPPIN_BURN_PROGRAM=<the money program's id once more, under the build's name — compared with NEXT_PUBLIC_BURN_PROGRAM; without this line the comparison is skipped without a word>
NEXT_PUBLIC_LOOKUP_TABLE=<the address lookup table, created once and frozen — launch checklist, step 9>
NEXT_PUBLIC_LOOKUP_TABLE_HASH=<the 64 hex characters of the last line of `create-lookup-table.mjs --check <table>` once it is frozen — the value alone, nothing after it: the sha256 over its addresses; the app then refuses any other copy of the table, whichever endpoint serves it, and a pin that is not exactly this hash makes it refuse the REAL table (`upload-site.mjs --check-env` refuses a pin that is not 64 hex characters or not the hash of the table it reads back)>
```

(`NEXT_PUBLIC_RPC_URL` stays **empty** — the app ships a list of free
public endpoints with failover and a field in the footer where a user
pastes an endpoint of their own; nothing of ours pays and nothing of
ours has an account. The lookup table carries the two-hop swaps and the
stars paid in SOL or USDC; without it those are disabled and say so.)

**On `NEXT_PUBLIC_APP_FEE_WALLET`:** only an address, no key — the app
sends there, it never signs with it. SOL arrives directly at the
address, USDC in its token account — which must exist: the app never
creates another owner's account and skips the USDC fee while it is
missing (`lib/dbc.ts`, `appFeeIxs`). Meteora's referral, named on every
curve and pool trade, is paid into the fee wallet's token account of the
trade's currency the same way — the WSOL account on SOL trades;
checklist step 8a creates both accounts. The address is
**a plain wallet with one key** (no multisig; checklist step 0 funds it
and step 4 pins it — read off the wallet app twice, compared on two
screens), not the deploy key, not the probe key — and, since the money
program pins it, a key whose holder holds the fee stream until a program
upgrade. If the line stays empty, the app takes **no** fee — and pays
**no rebate**: every `reward_trade` finds no fee transfer (7018) and is
stripped, while the light stays green. The money program pins the same
address (`NIPPIN_APP_FEE_WALLET`, checklist step 4); `verify-binary.mjs`
and `upload-site.mjs` compare the two and refuse a mismatch — with
another address here no rebate is ever paid.

**On `NEXT_PUBLIC_RPC_URL`:** everything prefixed with `NEXT_PUBLIC_` is
delivered to the browser. An API key in it is public — which is why the
line stays empty. If you ever set it, set an endpoint without a key: it
is placed ahead of the built-in list, nothing more.

`.env.local` is in `.gitignore` and should stay there.

**Once the domain is set up, add:**

```bash
NEXT_PUBLIC_SITE_URL=https://your-domain
```

That is written as `createdOn` into the metadata document of every
launch (the pump.fun convention that other sites read). While the line
is missing, the field is missing too — a placeholder would stay in the
token for ever. If added later, it appears only in launches from the
next build on.

If the build shows a menu that offers an upgrade of Next.js, choose
**Skip**. The menu appears when a security notice exists for the
installed version, and "Upgrade now" is preselected. An upgrade changes
the app; it is made and tested before the launch day, not on it.

Then build and look at it locally — the app is a static export, so
there is no `npm start`; a folder is served:

```bash
node scripts/upload-site.mjs --dry-run     # checks .env.local, builds out/, writes out/SHA256SUMS, sends nothing
node scripts/serve-out.mjs                 # serves out/ on http://127.0.0.1:3000 — this machine only; --port for another
```

(`scripts/serve-out.mjs` is a page of Node with no package: it answers a
path without `.html` with its page and a missing one with the export's
`404.html`, as a gateway does.)

### 9.1 Running the paid upload fallback yourself once

The upload to Arweave is free, but the free route has a lifetime quota
**per network** (10 MiB per IP, never reset). Once it is used up, the
creator's wallet pays a few cents — a single SOL transfer to Turbo with
a memo that credits a throwaway key, which then uploads (`docs/app.md`,
"Upload"). Capped at 0.02 SOL per launch, mainnet only.

This route was run end to end once before the launch (`THE PAID ROUTE
WORKS`). To check it again, from your computer, with a key that has a
little mainnet SOL on it (0.01 is enough; about 0.0003 SOL plus fees are
consumed):

```bash
cd ~/nippin
node scripts/arweave-paid-probe.mjs ~/path/to/a-mainnet-key.json --send
```

Expected at the end: `THE PAID ROUTE WORKS` and zero `FAIL`. If it shows
anything else, keep the whole output and do not rely on the fallback: an
assumption about the service is then wrong (minimum amount, memo,
credit), and the fallback has to be adjusted before anyone depends on
it. The script writes ~120 KiB of random bytes permanently to Arweave
and has no other effect.

---

## Part 10 — No keeper

No server of yours runs anything. The two tasks a keeper would have:

* **Recording the price:** every transaction the app builds carries a
  `record_price` instruction (guarded by a simulation, dropped only on
  its own program error); nobody is paid for it.
* **Collecting fees:** the claims ride on every trade — the traded
  pool's curve fee into the vault, the creation fee in the launch
  transaction itself, our locked LP position's fee on a trade in the
  migrated pool. The burn claims nothing; it exchanges NIPPIN for what
  the vault holds, at the current discount (a ramp with the time a burn
  has been possible).

**Without 30 recorded minutes of the last 60, burns and stars pause**
and the rebate pays nothing (the trade lands); nothing is lost, the fees
wait in the vault.

---

## Part 11 — What is still missing after that

In full in `README.md` under "Not done". The short version:

| | |
|---|---|
| **Audit** | No third party has reviewed the programs. |

---

## The order at a glance

> The authoritative list is `docs/launch-checklist.md`; this is the short
> form.

```
0. Before the day: the multisig made and rehearsed,   checklist 0, section A
   the name bought, the deploy wallet created and
   funded, the helper wallet made and funded, the fee
   wallet funded and its two token accounts created
1. Install tools                                      Part 1
2. npx -y npm@10.9.9 ci --ignore-scripts (the         Part 2
   project), npm ci --ignore-scripts (ops/),
   install-check → FULLY
3. The local rehearsal, twice if you like             rehearsal/README.md
4. Generate the two program keypairs → ids            checklist 2
5. Generate the two config keypairs                   checklist 2
6. Create both configs  ← irreversible                Part 8, checklist 3
7. Read back: 27/27, the ten by name, the curve as    Part 8
   sent (the script)
8. Config addresses + ids into the build env and      Part 5, checklist 4
   .env.local, the readback under those names, build
   both programs (one manifest path each), verify:binary
9. Fund the deploy wallet for the day, then deploy    Part 5.3, checklist 5, 6
   both — the registry first, the money program last
   (≈ bytes × 5,080 lamports each)
10. AT ONCE: initialize, initialize_registry,         Part 6, checklist 8
    open_chunk(0) ×2 — the seed within 5% of the reserve
11. The IDL of both, while the deploy key still may   Part 5.5, checklist 7
11a. The fee wallet's USDC and WSOL accounts, NIPPIN  checklist 8a, 8b
     into the pot
12. The lookup table, frozen → NEXT_PUBLIC_LOOKUP_TABLE and its hash → NEXT_PUBLIC_LOOKUP_TABLE_HASH   checklist 9
13. Both upgrade authorities → multisig               checklist 10
14. .env.local completed (the table, its hash), build Part 9, checklist 11–13
    the export, upload, the name
15. (no step: nothing is published)                 checklist 14, 15
16. The first token, launched by you: the device test checklist 16, 17
17. LAST, in the half hour before the post: the hour  Part 6, checklist 8c
    recorded — announce right after "DONE … Announce now"
```

Four steps cannot be taken back, and the checklist marks each with a
star. Step 6: a config is final once it is created — a wrong one stays
on the chain, and the day goes back to step 5 for two new CONFIG
keypairs (the program keypairs of step 4 stay). Step 13: an upgrade
authority handed to a wrong address is gone, and the program with it.
The transfer of the name's ANT to the multisig in step 14 (checklist
13): the same. And the first launch, step 16: a token that exists,
exists. One more carries the checklist's star because what it moves does
not come back at all: the NIPPIN sent to the pot (checklist 8b — it
never comes out). The checklist stars two more, for money that does not
come back rather than for a step that cannot be repeated: the purchase
of the name (its step 0, "★ (money)" — paid once, for ever) and the
deploy (its step 6, "★ Deploy (rent)" — about 3 SOL of rent locked in
the two programs for as long as they exist). The lookup table of step 12
cannot be changed once it is frozen, only replaced — a second table
costs its rent a second time. Everything else can go wrong and be
repeated, a deploy too as long as the deploy key holds the upgrade
authority (a wrong binary is replaced by the next upgrade).
