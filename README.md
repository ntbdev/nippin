# NIPPIN Launchpad

A token launchpad on Solana where the platform's fee is burned, not
collected. Tokens launch on Meteora's Dynamic Bonding Curve under two
configs of ours (SOL and USDC) and graduate into DAMM v2 pools with all
liquidity locked for ever; the platform's share of every fee — 0.216% on
the curve, 0.216% in the pool, 90% of the 0.05 SOL creation fee — lands
in a vault that only one program can reach, and the only thing that
program can do with it is exchange NIPPIN against it and burn the NIPPIN.
The app's own fee — 0.45% of every trade through it, a separate transfer
— goes to the operator's fee wallet (a plain wallet) and is paid back to
the trader in NIPPIN out of the program's rewards pot while the pot holds
NIPPIN (`docs/program.md`, the rewards pot). The creator keeps 0.504% of
every trade of their token on the curve and, through their permanently
locked liquidity, the same share of the pool's fee after graduation — the
whole of it until someone adds liquidity (`docs/config.md`). The app
is a static export served from Arweave; the lists are kept on chain by
the trades themselves; nothing of ours runs on a server, holds a key or
pays a provider.

Status: **on mainnet since 29 November 2026; both programs upgradeable
only by vault 0 of the smart-contract multisig (2 of 3); never audited by
a third party.** Before the launch: run on a local validator carrying
exact mainnet copies through all ten rehearsal phases and the adversarial
run on a fresh ledger (226 + 255 checks).

## The two programs

**`nippin-burn`, the money program** (`docs/program.md`). Two PDAs and
no admin instruction: `["claimer"]` is the configs' `feeClaimer` and
signs the three claims into Meteora's programs; `["vault"]` owns the
vault's token accounts and the pot and signs only burn, payout and the
rebate. The claims ride on every trade through the app, so the vault
fills on its own. Anyone may burn: `crank_burn_quoted` (and its USDC
twin) pays the vault's SOL to whoever delivers the NIPPIN the hour's
price says it is worth, less a discount that ramps with the time a burn
has been possible (1% a minute to 5%, then 0.15% a minute to 50%), and
burns that NIPPIN. Two guards against a pumped price, invisible to the
user: the high-water mark (the hour's best recorded reading, 30 of 60
minutes required) and the hourly allowance (2% of the pool's quote
reserve through a base that rises at most 5% an hour). Stars: $10 of
NIPPIN per star into the vault's **rewards pot**, counted on the token
for ever and weighed in Trending like the fee they cost. Trader rewards
(bound to the trade): `reward_trade` rides on an app trade of a launched
token while the trade box's light is green and pays the app fee back —
0.45% of the trade, half the pool's trading fee — in NIPPIN out of the
pot at the hour's highest NIPPIN price, proven by reading the signer's
Meteora swap and the fee transfer out of the same transaction (the fee
counts up to 0.45% of the swap; a bare transfer earns nothing; a CPI'd
reward is refused; a thin hour pays nothing and the trade lands);
nothing leaves the pot but rebates. 89 unit + 13 property tests; the
app's mirror of its arithmetic replays the program's own tables.

**`nippin-registry`, the data program** (`docs/registry.md`). The two
lists — "New Token" and "Trending" — written by the launches and
the trades (`register`, `touch`), readable with one `getAccountInfo`
anywhere: no `getProgramAccounts`, no indexer. Pages of 10,000 rows per
config, zero-copy, a score with a 24-hour half-life, a launch-ramp
snapshot against snipers, graduated tokens keeping their trend. 25 unit
tests.

Both programs pin the two configs at build time (an SBF build fails
without `NIPPIN_CONFIG_SOL` and `NIPPIN_CONFIG_USDC`); the registry pins
the money program's id, the money program the app's fee wallet
(`NIPPIN_APP_FEE_WALLET`); both pin the DAMM migration config
(`NIPPIN_DAMM_MIGRATION_CONFIG`). The configs name the money program's
claimer PDA as `feeClaimer` for ever (`docs/config.md`). The upgrade
authority of both goes to vault 0 of the smart-contract multisig — a
2-of-3 Squads created for the launch, separate from the treasury
multisig — and is not burned (`docs/program.md`, "what makes
nobody-can-divert-this true"); the fee wallet is a plain wallet with one
key, and the community wallet is vault 0 of the treasury multisig — none
of the three is ever the same account as another
(`docs/launch-checklist.md`, step 8b).

## The app

`docs/app.md`. Launch (no dev buy, immutable metadata on Arweave, the
document previewed byte for byte), trade on the curve and in the pool
(the app's 0.45% fee as a separate transfer, Meteora's fees as
everywhere), the burn panel, stars, a NIPPIN swap against the two pinned
pools, the terms. One way to build, send and confirm a transaction: the
riders (recording, touch, registration, claims) under a simulation
guard, the send through the wallet, a result — confirmed, failed,
expired — only when two endpoints agree (confirmed and failed on one
answer where no second endpoint can be asked); free RPC endpoints with
failover and a user field, no key anywhere; a frozen address lookup
table that makes every rider fit. English and Chinese.

## Running it

Node ≥ 22.6, the Rust and Solana toolchains of `docs/mainnet-guide.md`
Part 1 for the programs.

```bash
npx -y npm@10.9.9 ci --ignore-scripts        # the exact packages of package-lock.json (777)
(cd ops && npm ci --ignore-scripts)   # the packages of ops/ (the multisig check, the name check, the IDL tool) — the gate runs two of its scripts
npm test                       # the gate: the type check, every test file, the config's three checks, both programs' tests, install-check
npm run dev                    # the app on localhost against the env of .env.local
```

The lock file is installed with npm 10: npm 11.2 and later refuse it
(`npm ci` ends in "lock file's react@19.2.0 does not satisfy
react@19.3.1"), and the Node of today brings npm 11.

`npm test` runs `npm run typecheck` (the app, and the tests, the
rehearsal and the adversarial run through `tsconfig.tests.json`),
`tests/run.mjs --all` (the twenty-three test files, each held to the
number of checks the launcher has for it — a file that runs a part of
its checks, or a file missing from the launcher's list, is a red gate:
inputs, curve, validation, names, metadata, the burn mirror, the
differential, the transaction plumbing, the error messages, the swap,
the Raydium leg, the paid upload, the app against hostile endpoints and
histories, the app against a stalling endpoint and a spent credit, the
app's money paths (the send against refusing and silent endpoints, the
age of a quote, the paid upload against a refusal after the payment, the
upload's id against the upload library itself), the app's transactions
and lists, the bound a box showed against the bound its transaction
carries, a trade read out of its transaction, the burn's open and
closed, each refusal's own sentence (`app-pins.test`) (the last buy of a
curve, a pool trade built without a search of the pool's history, the
app's own send repeated until the verdict, a launch tried again, the
lookup table asked for again), the free endpoints as they answered
(`endpoints.test`: ten accounts a request, fifty, two; a 403 that
refuses one request; transactions without their inner instructions; a
send whose first endpoint gives no answer; the history beyond a day and
a half), the app's money paths and what a stranger can put on a page
(`app-surface.test`: a wallet that changes the transaction it is handed,
a counter past 2^53, a token named after a unit the app pays in, hidden
characters, an image without a bound, a lost path's query; and the
surface: the sum a buy says leaves the wallet with Jito's tip, a trade
that gives nothing, a quote that goes because of its age, the token
page's old figures, the phone's header and lobby, the recorded hour's
cover), the catalog's arithmetic and what the lists read (a registry in
memory behind a connection that counts requests and bytes: a hundred
tokens, ten thousand, more than one chunk), the config readback, images
(in a real browser when Playwright is installed — it is not a
dependency; without it that file prints SKIPPED and still counts as
passed), and the launch scripts against a lying endpoint:
`tests/fixtures/fake-rpc.mjs` started on a random port, every script run
as a child process the way the owner runs it, 468 checks in about twelve
minutes — 457 on a tree without the test-id binary, where the eleven
`verify-binary` checks are skipped; it also reads every script of the
tree once with its interpreter and runs the zip script on a toy tree of
its own; the rehearsal snapshot against the checksums its manifest pins,
the validator script with a stub in the validator's place, the day's
comparison of the foreign programs with mainnet, and the launch scripts
against a stranger's lamports at an account's address, a config created
and not read back, a freeze a lagging node has not seen, a value from
the shell, `npm run validate` on a copy with one address changed — the
fake takes ten accounts a request, as the first built-in endpoint does,
and every sender is run against one that answers the slot for the block
height, and the multisig's and the name's tools are held to their cases
(the recipient of a Close, three lines that were read and not judged, a
record's own owner), and the launch scripts to theirs (recorded minutes
that are old, the multisig's address against both programs' authority, a
link out of the export, the stops that had no sentence, the read between
the two configs, what a built config transaction carries) — and the
multisig's tools held to theirs: a program's bytes against the recorded
hash at every length of its account, a line that could not be read told
apart from a line that differs, a buffer under vault 0 and the
transaction that closes it), `npm run validate` (a stage of the gate:
`scripts/build.mjs`, `verify.mjs` and `compare.mjs` — the config that
can never be changed after it is created, computed, checked and compared
with what the app displays; offline, a few seconds: three starts of
Node, each loading the SDK; `verify.mjs` holds its own number of checks,
101, and `compare.mjs` its 20 values, read from the app's module),
`npm run burn:test` (89 + 13), `npm run test:registry` (25) and
`node install-check.mjs` — 66 structural checks (65 on a tree without
the built binaries; the check holds its own number) derived from the
code, the IDLs and the tree, not from sentences: every folder and every
file the map below names, no file beside them in `scripts/`, `ops/`,
`rehearsal/` and `docs/`, nothing at the top of the tree but what
belongs there, the twelve documents, the two lock files and every file
the package scripts name exist, every test is registered and has its
number of checks in the launcher, the six stages of `npm test` are the
six written here, nothing that must stay absent is present (a key, an
admin instruction read off the IDL and off the programs' source, a
`getProgramAccounts`, a server, a fee line in a box), every instruction
the app builds has the IDL's discriminator, the two languages have the
same keys and every key is used, every `NEXT_PUBLIC_` variable the code
reads is in the example. The 47 numeric constants the programs and the
app share by name (28 of the money program, 19 of the registry) and
twelve pinned addresses (eleven of the money program, the registry's
DAMM migration config) are compared in `tests/stress6-burn.mts`, which
reads the Rust source. **What a green gate may have left out:** four
parts are left out for a reason that is not the code. Each says so in
its own lines, and the launcher's last lines sum them up —
`LEFT OUT of this run for a reason that is not the code — …`, or
`nothing was left out: every check of every file named ran.` They are:
the three live sections when the public node does not answer (3 + 5 + 4
checks of `tx-plumbing.test`, `raydium.test` and
`config-readback.test`); the zip script's twelve checks on a machine
without `zip`; the eleven `verify-binary` checks on a tree without the
test-id binary; and the whole of `stress4-image` without Playwright. In
the least-equipped place that is a green gate without 35 checks and
without one file. **What the gate does not do:** no stage of `npm test`
executes a component or a page: `lib/` is executed, `components/` and
`app/` are type-checked and a few of their lines are matched as text.
The lines that carry a quote's minimum, a burn's cap and a star's cap
from a box into its transaction therefore stand in `lib/handover.ts`,
which the tests run; what a box draws, and what happens between a click
and that function, is seen in a browser only. And no stage of `npm test`
executes an instruction of either program. The Rust tests call the
programs' pure functions; `install-check` and `stress6` read source
text. What a handler does between those functions — which accounts it
pays, which check it makes before it pays — is executed in the chain
rehearsal only (`rehearsal/README.md`: every instruction, the
adversarial run against them, and every path that PAYS a rebate — on the
curve and in the migrated pool, a buy and a sell, a fee in SOL and in
USDC — compared to the unit). A green gate without a green rehearsal on
the same source says nothing about a handler. That the rehearsal does
see such a defect was tried with eight planted ones, one build each:
seven turn it red, the eighth no transaction can reach
(`rehearsal/README.md`, "The handler runs"). A test is handed none of
the shell's `NEXT_PUBLIC_*` / `NIPPIN_*` variables, so the gate reads
the same in a clean shell and in the rehearsal's. The scripts of
`package.json` are the whole list; `tests/run.mjs <name>` runs one file.

The environment: copy `.env.local.example` to `.env.local`. Every
`NEXT_PUBLIC_*` variable ships to the browser. The programs' ids, the two
configs, the fee wallet (a plain wallet with one key), the lookup
table, the site URL; `NEXT_PUBLIC_RPC_URL` only ever a free endpoint.

## The way to mainnet

1. **The rehearsal** — `rehearsal/README.md`: exact mainnet copies of
   DBC, DAMM v2, pump, Raydium, Metaplex and Token-2022 at a recorded
   slot on a local validator; the configs created by the launch's own
   script, the programs built per manifest into their own target
   directory and deployed, the lookup table filled and frozen, then ten
   phases with the app's own transaction builders: init, launch, trade,
   graduate, usdc, record, burn, stars, rewards, swap. About 40 minutes
   from a clean ledger. After it, the adversarial run (`npm run
   rehearsal:attack`): hostile transactions against the deployed
   programs (the hostile CPI wrapper of `rehearsal/attack-wrapper` among
   them), each refused for the right reason.
2. **The guide** — `docs/mainnet-guide.md`: tools, keys (generated on
   the owner's machine only), the build (one `--manifest-path` per
   program, `--arch v3`, the five variables; a workspace build gives
   other bytes), the costs read from the chain on the day, the deploy,
   the configs, the app's upload.
3. **The checklist** — `docs/launch-checklist.md`: the day in order —
   rehearsal, keys, the two configs (★★, the point of no return), build
   and verify, fund, deploy, initialize (at once, before the IDL), IDL,
   the fee wallet's two token accounts, the pot funded, the lookup
   table, the hand-over of both upgrade authorities to vault 0 of the
   multisig, the upload, the name, the ANT, the device test on the first
   token (launched by the owner) — and, LAST, in the half hour before
   the announcement, the hour recorded with `scripts/record-hour.mjs`
   (step 8c: the rebate pays only in a covered hour); section A the
   multisig, section C the 48-hour time lock to switch on once the
   system runs stably.
4. **The playbook** — `docs/incident-playbook.md`: what to watch, what
   each incident looks like and what to do; the recorded values
   (private: nothing is published). The read-only checks it names are
   `ops/` (`squad-check`, `arns-check`, with their own packages).

## Where everything is

```
app/  components/  lib/        the app (Next.js, TypeScript); lib/burn.ts and lib/registry.ts mirror the programs
public/                        brand/ (logo.webp for the gate, logo-cut.webp for the header, the lobby's field-*.webp and object-*.webp, icon.png, og.png), fonts/ (Lilita One, Fredoka — OFL, licenses beside them)
burn-program/programs/         nippin-burn (the money), nippin-registry (the lists); src/tests.rs each, tests/properties.rs
burn-program/idl/              the two IDLs as `anchor idl build --no-docs` writes them (the interface alone; test ids — the mainnet ones differ in `address` only)
scripts/                       args.mjs (the one rule for every script's command line: an unknown flag, a flag without its value or a word too many stops it; --help — and the one reader of a keypair file, which prints nothing of it),
                               build.mjs (the config), create-configs.mjs, initialize.mjs, record-hour.mjs, create-lookup-table.mjs,
                               upload-site.mjs, upload-plan.mjs (what the upload decides — the manifest's keys and ids, the fallback, the stops, the top-up, the order of the items — as functions the gate runs against a recorder), serve-out.mjs (the export served on this machine for the look before the upload — no package), table-wanted.mjs (the table's wanted addresses, for both), verify-binary.mjs,
                               record-position.mjs, config-readback.mjs, verify.mjs,
                               compare.mjs, arweave-paid-probe.mjs (for the owner's machine),
                               make-zip.sh (the distribution zip and its SHA256SUMS),
                               build-linux.sh with linux-build/Dockerfile and linux-build/inside.sh (both programs built in a Linux x86_64 container: a Mac's way to the recorded bytes)
tests/                         the twenty-three test files, run.mjs (the launcher: the order, and the number of checks of every file), fixtures/ (the one rule of the three sections that read mainnet, the swap market, the fake RPC, the signing stand-in for the upload client, a registry in memory for the lists, two launches made on a local chain)
rehearsal/                     fetch-mainnet.mjs (the snapshot: taken, added to, verified against its checksums, compared with mainnet), validator.sh, rehearsal.mts (ten phases), attack.mts (the adversarial run), attack-wrapper/ (the hostile CPI program), squads.mjs (a multisig on the local validator, by the real Squads v4 program), idl.sh (step 7, and an IDL change through that multisig), throwaway.sh (section A.5 through that multisig), mainnet/ (the snapshot)
ops/                           squad-check.mjs, arns-check.mjs, repoint-ant.mjs, memo-proposal.mjs (a Memo by vault 0: the monthly exercise's), throwaway.mjs and throwaway/ (the program of section A.5, and its close), the pinned Program Metadata CLI for the IDL (own package.json)
LICENSE                        the GNU Affero General Public License, version 3
install-check.mjs              the structural checks `npm test` ends with
tsconfig.tests.json            the type check of tests/, rehearsal/ — `npm run typecheck`, the first step of `npm test`
docs/program.md                the money program: shape, instructions, accounts, pricing, pins, threat model, tests
docs/registry.md               the registry program: accounts, instructions, the score, tests
docs/app.md                    the app's plumbing: transactions, endpoints, curve and pool, burn panel, upload, table
docs/config.md                 the two configs, every field
docs/mainnet-guide.md          operations: from zero to mainnet
docs/launch-checklist.md       operations: the day
docs/incident-playbook.md      operations: afterwards
docs/binaries.sha              the hashes of the test-id build
```

## The rules this project keeps

- **Verified, not assumed.** Every figure in the documents was measured
  or read at its source; third-party layouts are pinned by offset and
  checked against the programs' sources and live accounts.
- **No key in the repository is a mainnet key.** The program ids in
  the repository are test ids; the mainnet keypairs, the multisig
  devices and the deploy wallet are generated on the owner's machine
  (`docs/mainnet-guide.md`, Part 0). `.gitignore` catches
  `**/deploy/*-keypair.json` and `.env.local`.
- **Nothing of ours runs or pays**: no server, no keeper, no indexer, no
  paid RPC, no account at a provider. The app is files on Arweave; the
  lists and the price history are on chain; whoever wants a burn presses
  the button.
- **Described once.** Everything is described once, in the
  four pages `docs/program.md`, `docs/registry.md`, `docs/app.md` and
  `docs/config.md`, and checked by `install-check` and the tests.

## Not done

Never audited by a third party. Both programs stay upgradeable by vault 0
of the smart-contract multisig; the 48-hour time lock
(`docs/launch-checklist.md`, section C) is not switched on.

## License

Copyright (C) 2026 NIPPIN. Free software under the GNU Affero General
Public License, version 3: see `LICENSE`. The fonts in `public/fonts`
keep their own licenses, which lie beside them.
