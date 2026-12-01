# ops — the read-only checks, the builders of the multisig's transactions, and the IDL tool

Five scripts the launch checklist (steps 0, 2a, 6, 10, 12 and 13,
sections A.4, A.5 and B), the daily ritual and the incident playbook
call by name. Two of them read the chain and print — no key, no
transaction; three build one transaction for the multisig each (the
repoint, the Memo, the close of the throwaway program or of a buffer)
and never send it. They have their own packages — the app's dependency
tree stays what it is:

```bash
cd ops && npm ci --ignore-scripts && cd ..
```

The package also pins the Solana Program Metadata CLI,
`@solana-program/program-metadata` 0.5.1 —
`ops/node_modules/.bin/program-metadata` — the one tool of this folder
that signs: it publishes the two programs' IDLs (checklist step 7, with
the deploy key) and, after the hand-over, builds the one exported
transaction for the multisig (`docs/mainnet-guide.md`, 5.5;
`rehearsal/idl.sh` rehearses both). It is the program `anchor idl init`
runs under the hood; pinned here, it is the same bytes on the day as in
the rehearsal.

## squad-check — a Squads v4 multisig, and a program's upgrade authority

```bash
node ops/squad-check.mjs <MULTISIG_ACCOUNT> [PROGRAM_ID …] [--sha256 <hash>[,<hash>…]] [--proposals <n>] [--members <a,b,c>] [--time-lock <seconds>] [--rpc URL]
```

Names the chain it reads, decodes the multisig account (members with
their permissions, threshold, time lock, config authority, rent
collector, proposal count, spending limits), derives vaults 0–2 by PDA
math — **vault 0 is the address that holds the upgrade authorities and
the ANT; the multisig account itself never is** — and, for each program
id given, reads its ProgramData and says whether the upgrade authority
equals vault 0. With `--sha256 <the recorded hash of each .so file>` it
also holds the program's BYTES against those hashes: a ProgramData is
the file and, when the account is longer, zeros behind it — room left at
the deploy, or an `extend`, which anyone may pay for — so every length
is tried, and "== recorded OK" names the zero bytes behind the binary.
The deploy slot is printed as a hint only: an extend moves it and
changes nothing of the program. Expected for NIPPIN: threshold 2 of 3,
every member propose+vote+execute, time lock 0 at launch (48 hours
later, checklist section C), config authority
`11111111111111111111111111111111` (autonomous), rent collector = vault
0, no spending limits, both programs' authority = vault 0 and their
bytes the recorded ones. Every line that is not as expected ends in
`<<<<< CHECK`, and any such line makes the exit code 1. Three lines are
READ and not judged unless you say what to expect: the proposal count
(`--proposals <n>` — "a proposal we did not create" is the first sign of
a stolen member key), the members' keys (`--members <a,b,c>`, in any
order) and the time lock (`--time-lock <seconds>`); given, each counts
for the exit code, and the tool says which of them it only read. A
program whose ProgramData is gone reads "CLOSED (or this endpoint does
not have the account)", never "immutable"; a mistyped multisig address
is exit 2, before anything is asked (the time lock, when not given, is
printed and not judged: it changes with section C; without `--sha256`
the bytes are printed and not judged). **A line that could not be READ
ends in `<<<<< NOT READ` and makes the exit code 3** when nothing else
is marked — the spending limits through an endpoint that refuses
`getProgramAccounts` (two of the app's three free endpoints do; Solana
Vibe Station answered it) or does not answer within 20 seconds; and an
endpoint that does not answer at all is one sentence and exit 3, not a
stack trace. Exit 3 is no deviation and no confirmation: ask again, or
another endpoint. An account of the Squads program that is no multisig —
a proposal, a transaction, a spending limit — is refused as that. A flag
the script does not know, or `--rpc` without its URL, stops it with exit
2; `--help` prints the usage — the same in `arns-check` and
`repoint-ant`.

## arns-check — an ArNS name, from the chain

```bash
node ops/arns-check.mjs <name> [--owner <EXPECTED_OWNER>] [--txid <EXPECTED_TXID>] [--under a,b] [--rpc URL]
```

Names the chain it reads, then the registry record (lease or permabuy,
expiry, undername limit), the ANT (a Metaplex Core asset: owner, update
authority, plugins — anything but `attributes` is flagged; **the update
authority is expected to be the ANT program's own PDA** — what a name
minted now carries, before and after a transfer (read on mainnet) —
**or the asset's owner**; any other key there is marked, with the owner
it is held against. An ANT minted the older way carries its minter, and
a transfer leaves that key there), the ANT's controllers (**none** is
the rule after the hand-over: a controller is a hot repoint key outside
the 2-of-3; a controller that IS the asset's owner — the ANT program
lists it at the mint — is named as that and not marked), the
`ant_config`'s last known owner, and the `@` record (target, protocol,
TTL, **and its own owner**: a key named there can set that record alone
— marked on `@`) plus any undernames named with `--under`. A registry
record that names an asset the endpoint does not have is its own
sentence and exit 1 (ask a second endpoint). `--owner` and `--txid`
compare against the recorded values — a deviation exits 1, and so does a
name that has NO record when `--owner` or `--txid` says you expect one
(a vanished record is the loudest deviation of the daily ritual); every
read, the Core asset's too, gives up after 20 s — and an endpoint that
does not answer is one sentence and **exit 3** (nothing was judged; 1 is
the code of a line that differs, and the daily look reads the code); a
bare `--rpc` (no URL) is refused. Then compare with two mainnet
gateways' resolvers (`/ar-io/info` → `programIds.arns` must be
`2yCUx5ed…`; `/ar-io/resolver/<name>`), from a machine that reaches
them.

Both were run against mainnet (a Squads v4 multisig with a program; the
`ardrive` name); `arns-check` again on four names (`ardrive`, `ar-io`,
`turbo`, `permaweb`) — each carries its owner as Core's update authority.
Names minted now each carry the ANT program's PDA there and its owner as
its own first controller.

## repoint-ant — the `set_record` transaction for the multisig (never sent)

```bash
node ops/repoint-ant.mjs --name <arns name> --txid <43-character Arweave id> [--multisig <MULTISIG_ACCOUNT>] [--ttl 600]
node ops/repoint-ant.mjs --asset <ANT asset address> --txid <id> [--authority <vault 0>] [--undername @] [--rpc URL]
```

Checklist section B and playbook D(ii): there is no Squads UI for the
ANT program and it has no on-chain IDL, so the repoint is a script-built
transaction. The script reads the ANT from the ArNS record (or takes the
asset), its owner from the Core asset, derives `ant_config`,
`ant_controllers` and the record PDA
`["ant_record", asset, sha256("@")]`, builds `set_record` with the
layout of the program's published source (undername `"@"`, the txId,
protocol 0 = Arweave, the TTL, no priority, no record owner — so every
repoint clears a record owner somebody named), simulates it against the
live program with the owner as the unsigned signer, prints the compute
units and any error, then the base58 of the unsigned transaction (fee
payer = vault 0) for the Squads transaction builder. It never sends.
Measured against an existing mainnet ANT: 20,107 CU.
`--authority <controller>` builds it for a controller instead (there
must be none, checklist section A). `--multisig <MULTISIG_ACCOUNT>`
names the multisig: the script then says whether the asset's owner IS
vault 0 of it — and builds nothing when it is not — and when vault 0
holds no SOL a member that does stands in as the fee payer for the
simulation only (the import always has the authority). Without it, a
vault 0 that holds no SOL is said as that: the node cannot simulate with
a fee payer that holds nothing. A new record's rent comes from the
caller: with vault 0 at 0 SOL the script stops there and says so.

## memo-proposal — a Memo signed by vault 0 (never sent)

```bash
node ops/memo-proposal.mjs <MULTISIG_ACCOUNT> --memo "<any text>" [--rpc URL]
```

A Memo in the vault's own history. The monthly exercise's proposal is
one (`--memo "monthly check"`; the playbook's ritual). The script reads
the multisig account — anything that is not a Squads v4 multisig is
refused, vault 0 given by mistake too, and so is another account of the
Squads program (a proposal, a transaction, a spending limit) — derives
vault 0, builds ONE instruction of the Memo program with vault 0 as its
signer (so the Memo program checks the signature and the transaction
shows under the vault), simulates it and prints the base58 of the
unsigned transaction (fee payer = vault 0) for the Squads transaction
builder. A text of more than 400 bytes is refused. When vault 0 holds no
SOL a member stands in as the fee payer for the simulation only, and the
line says so.

## throwaway — the program of checklist section A.5, and its close (never sent)

```bash
node ops/throwaway.mjs <PROGRAM_ID> [--rpc URL]                          # which build is deployed, the authority, what a close returns
node ops/throwaway.mjs <PROGRAM_ID> --close --to <ADDRESS> [--allow-new-recipient] [--rpc URL]   # the Close for the Squads transaction builder
node ops/throwaway.mjs --close-buffer <BUFFER> --to <ADDRESS> [--allow-new-recipient] [--rpc URL]   # the Close of a BUFFER for the builder (checklist section A.4)
```

`ops/throwaway/` is the program that proves the multisig's devices
before the launch: 544 bytes, no dependency, two builds (version 1;
version 2 with `--features v2`, one byte apart), both recorded in
`docs/binaries.sha`; every call ends with the custom error that is the
version. The script reads a deployed program against that record (exit 0
for one of the two builds, exit 1 for anything else, for a closed
program and for an address that is no program) and, with `--close`,
builds the upgradeable loader's Close — ProgramData, the recipient, the
upgrade authority as the signer, the program — simulates it and prints
the base58. **It builds a Close for those two binaries and for nothing
else**: closing cannot be undone, and a program whose bytes are not the
throwaway's is refused whatever its address. **`--close-buffer`** is the
one mode that is not about the throwaway: a buffer whose authority is
vault 0 — the buffer of an upgrade that was dropped — can be closed by
no key, only by a proposal. The script prints what the buffer holds (its
length, the sha256 of its bytes, the line of `docs/binaries.sha` when
they are a recorded build) and the loader's Close with the buffer, the
recipient and the buffer's authority as the signer; a program or a
ProgramData account is refused there.
**The recipient is read, in both close modes**: the loader hands the
lamports to whatever address it is given, and the multisig ACCOUNT — the
address on the screen in every command here, a PDA of the Squads program
that no instruction moves lamports out of — simulates "clean": a
buffer's rent locked for ever. Only a plain wallet account (the System
Program's, no data: a wallet, or vault 0) is built for; the line names
what the recipient is and holds. An address with no account yet is
refused unless `--allow-new-recipient` says it is a wallet whose key you
hold. Closing a buffer ends no program: it returns the rent, and an
upgrade proposal that names the buffer can no longer be executed.
`rehearsal/throwaway.sh` runs the whole of section A.5 on the local
validator through a multisig the real Squads v4 program makes there (37
checks: the deploy, the hand-over to vault 0, `squad-check --sha256`
before and after a stranger's `extend` and after the upgrade, the
upgrade from a buffer by proposal, the refusal for the money program,
the printed Close and the Memo of `memo-proposal.mjs` executed by the
multisig exactly as printed, the rent back to the lamport, and a buffer
left under vault 0 closed by a proposal). The tools of this folder never
send; `rehearsal/squads.mjs` does there what the multisig's app and its
devices do on the day, and refuses mainnet.
