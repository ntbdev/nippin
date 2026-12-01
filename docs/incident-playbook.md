# Incident playbook and ritual

Every statement below was checked against sources — Agave CLI and loader
source, the Squads v4 program source and SDK, ar.io's registry and ANT
program sources, the Metaplex Core SDK, and mainnet reads. Addresses with
`…` are abbreviated; the full ones are in your private log (see "Recorded
values (private)") — nothing is published.

Vocabulary: the **multisig account** is the Squads config PDA
`["multisig", "multisig", createKey]` — it is never an authority.
**Vault 0** is the PDA `["multisig", <multisig account>, "vault", 0]`
under `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`; it signs by CPI,
and it is the address that becomes the upgrade authority of both
programs and the owner of the ANT — **of the smart-contract multisig**
(checklist section A, a Squads of its own); the **community wallet** is
vault 0 of a DIFFERENT Squads, the treasury multisig, and holds neither
authority. The **program vault** is our money program's `["vault"]` PDA
— unrelated.

Common to every incident: **there is no Status page** — the app has a
"Verify" footer line (build hash, vault balances, "Burn: open/closed")
and the Burn button carries the one warning users need; the owner's
monitoring is the daily look with the two check scripts
(`node ops/squad-check.mjs`, `node ops/arns-check.mjs` —
`ops/README.md`) and Solscan. Nothing here needs a server or an alert
service. "One Squads cycle" = propose on device 1 → approve on device 2
→ execute, about three minutes when practised —
**at the launch setting of time lock 0**. Once the lock is set to 48
hours (when the system runs stably), **every proposal** waits 48 hours
between approval and execution — an upgrade, and just as much a repoint,
a member's removal and the removal of the lock itself (measured on the
real Squads program). The answers below that count on speed — A, D (ii),
E, J, L — then take two days, and so does a repoint back after a wrong
one (checklist section C).

## A. A proposal in the smart-contract multisig that we did not create

Noticed: `squad-check`'s `transactionIndex` ("proposals created so far")
differs from the last count in the ritual log (every proposal of your
own — the monthly exercise, a repoint — moves the count, and the log
with it); the daily Solscan look at the multisig account. Meaning: a
member key is in someone else's hands (only members can propose). Act:
yourself, the same hour. Do not approve. FIRST identify the proposing
key: it is the `creator` of the TRANSACTION account
(`VaultTransaction`/`ConfigTransaction`), not of the `Proposal` account,
which carries only the votes — the Squads UI shows it as the proposal's
author. First, because once a proposal is rejected anybody can close its
two accounts (measured on the real Squads program: a key that is no
member did), and then only the signer of the transaction that created
it, in the multisig account's history, still names that key. Then reject
from both trusted devices (two rejections = cutoff with threshold 2).
Then one config proposal `RemoveMember(stolen) + AddMember(new)` from
the two trusted devices, and execute. Check that vault 0 still holds the
ANT. Write the new member list into the log. Lost: one device. If the
attacker already had two keys, the proposal executed in the same minute
— see B/C. Communicate: nothing, unless B/C.

## B. The upgrade authority changed (ProgramData.authority ≠ vault 0)

Noticed: `squad-check` exits 1 (the app shows no authority). Meaning:
two keys compromised (or our own migration). Act: immediately — but
nothing on chain can undo it. Confirm on two RPCs. Assume the ANT is
gone too (same vault). Warn everywhere you can (socials, a plain page
under a new txId): "do not use the app at nippin.*; the official
build is `https://<gateway>/<txId>`; the program authority is no
longer ours". Lost: every future platform fee of every token from
both configs; users' tokens in pools are not ours to lose, but users
who sign in an attacker-served app can lose theirs. Rotate every
remaining key; lawyer; a fresh program, fresh configs and a fresh
name are the only continuation.

## C. The program was redeployed without our proposal

Noticed:
`node ops/squad-check.mjs <MULTISIG> <PROGRAM_ID> --sha256 <the recorded hash>`
marks the line "program bytes" (exit 1) while the authority is still
vault 0 — the bytes on the chain are no longer the recorded file. Same
cause and answer as B: the honest third key can neither cancel (cancel
needs the threshold) nor out-upgrade.
**A new deploy slot alone is not this**. Anyone can pay for an `extend`
of a program's account — 10,240 bytes or more of zeros behind the
binary, for the rent of those bytes: a new transaction on the
ProgramData, a new "last deploy slot", a longer account — while the
authority and the program's bytes stay what they were. The check then
still says "== recorded OK" and names the zero bytes behind the binary;
that is somebody's extend, and nothing to announce. Only other BYTES are
a redeploy. If the hash merely differs from the log after *our* upgrade:
correct the log's entry, not the program.

## D. The ANT or ArNS record changed

Noticed: **daily** `arns-check nippin --owner <VAULT_0> --txid <A>`
(exit code on ≠) plus `/ar-io/resolver/nippin` on one mainnet gateway
(the Verify footer of a wrong app says whatever that app likes — only
the resolver and the chain's record are independent, so this check
belongs to the daily five minutes, not the weekly ones); weekly the
resolver on two mainnet gateways (gateways chosen by `/ar-io/info` →
`programIds.arns == 2yCUx5edFvUrkibYaUa2ZXWyx9kuJkS8CwyzsgHPWdZZ`;
`ar-io.dev` runs the staging programs and does not count). Three cases.
(i) Only a gateway differs (resolver `txId` ≠ the on-chain `@` record):
gateway cache or a modified gateway — tell users to use another gateway
or `https://<gateway>/<txId>` directly; nothing of ours changed. A
resolver's answer is a cache; a two-month-old `resolvedAt` was measured
on one gateway. (ii) The `@` record changed on chain but the vault still
owns the asset: a controller was added (there must be none), a RECORD
OWNER was named on `@` (the ANT program lets the asset's owner or a
controller name a key that can then set that one record alone;
`arns-check` prints and marks it, and every repoint through
`repoint-ant` sets it back to none), or two keys were used — propose
`set_record` back
(`node ops/repoint-ant.mjs --name <name> --txid <the right id> --multisig <MULTISIG>`
— with the multisig named the tool refuses a name whose asset vault 0
does not own, and it needs the flag when vault 0 holds no SOL — builds
it as base58 for the Squads builder, simulated against the live program;
checklist section B) plus `remove_controller` (one cycle —
**no builder of ours exists for it**, the ANT program's
`remove_controller` needs its ACL config and page accounts; use the ArNS
app's "Manage controllers" with vault 0 connected through the Squads
builder, or move to a fresh ANT — the case is unlikely by construction:
only the owner adds a controller and `transfer` clears them), then A.
(iii) The asset's owner ≠ vault 0: the name is gone — as B. Lost: users
who signed in a wrong app during the window. Communicate the txId,
always.

## E. Vault or fee accounts drained

The program vault can only be moved by the program (claim → burn); a
drain requires an upgrade → C. The rewards pot can only be moved by
`reward_trade`, which pays at most the app fee of a real trade in the
same transaction; a drain without trades requires an upgrade → C — or
the fee wallet's holder wash-trading their own token (the operator, not
an outsider; a known residual, recorded). The app-fee wallet drained: it
is a plain wallet with one key (not a Squads vault), so a drain is that
key signing, or that key stolen. The wallet is
**pinned in the money program**, so a new wallet is a program upgrade
and a new app version. **A stolen fee-wallet key, in this order:**

1. **First, what the thief holds** — more than the fees to come: the
   pinned wallet is the proof of a trade's fee, so its holder can
   wash-trade a token of his own and take the pot at a profit — about
   +0.09% a leg on the curve (the creator's 0.504%, a rebate of 0.45%
   and Meteora's referral share of 0.036%, which the fee wallet's holder
   receives on every app trade, against the pool's 0.90%), up to about
   +0.3% in a migrated pool whose liquidity he supplies (arithmetic from
   `docs/config.md`'s shares, not run on a chain). Nothing stops that
   before the upgrade of step 5 has executed — so start step 5's build
   as soon as step 2 has the new address: it needs nothing of steps 3
   and 4. **Until step 4's app is served, small trades through the app
   FAIL once the thief has emptied the wallet**: a wallet at 0 lamports
   is no account any more, and a SOL fee under the rent minimum sent to
   it fails the whole transaction — every trade under about 0.145 SOL,
   every star paid in NIPPIN, every small NIPPIN swap. If the wallet
   reads 0: 0.001 SOL into it from anywhere keeps the small trades
   landing until step 4 (he can take it again). He can also close the
   wallet's USDC and WSOL accounts: every open session's next trade in
   that currency then fails until a reload.
2. A new fee wallet — a plain wallet whose key you hold — funded with
   0.001 SOL or more, its USDC and WSOL accounts created (checklist
   steps 0 and 8a). Fund the keys that pay first: the two accounts are
   the helper wallet's (`~/nippin-helper.json`, about 0.003 SOL — it
   holds about 0.017 after the day), and step 3's table script stops
   ("fewer than 0.03 SOL") unless its payer holds 0.03 SOL or more, of
   which 0.021 are the table's rent — checklist step 17 emptied the
   deploy wallet.
3. **First** `NEXT_PUBLIC_APP_FEE_WALLET` and `NIPPIN_APP_FEE_WALLET` in
   `.env.local`, both the NEW address (`create-lookup-table.mjs` takes
   the fee wallet from `.env.local` and asks nothing before it creates
   and fills). Then a new lookup table: the frozen one names the old
   wallet and its two accounts, and `upload-site.mjs` refuses to build
   while the new wallet is "not among the … addresses of the frozen
   table" — checklist step 9 again; **its dry run must print the NEW
   wallet beside `app_fee_wallet`** before anything is sent; the new
   table's address and its hash into `.env.local`.
4. A new app version with the new wallet and the new table: upload, then
   the repoint (checklist section B).
   **This is the step that stops the fee reaching the thief**: the fee's
   destination is not read from the program — it is compiled into the
   app (`lib/constants.ts`, `APP_FEE_WALLET`). The program's pin is only
   what the rebate accepts as proof of the fee.
5. The money program rebuilt with the new `NIPPIN_APP_FEE_WALLET` and
   verified (the registry does not pin it), and upgraded through the
   multisig: checklist section A.3 is the procedure. From here the
   rebate pays again, for a fee sent to the new wallet.

Until step 4 is served under the name, every trade through the app pays
its fee to the stolen wallet; and whoever keeps opening an old
`https://<gateway>/<old txId>/` address pays him for as long as he does
— an uploaded app is never taken back. Between step 4 and step 5 a trade
through the new app earns no rebate — the program still looks for the
old wallet — and lands. (The treasury multisig has nothing to do with
the fee wallet; checklist step 0 wants all three of its members signing
before it funds the pot in step 8b.) Squads vault 0's SOL drained: only
by proposal → A. Noticed: the daily Solscan look at the fee wallet and
the pot (the pot's balance is on the Burn & Earn page). Lost: the
balance since the last sweep.

## F. pump pool status or fee change, or a silent freeze

Noticed: by what breaks — nothing in the project reads pump's
`GlobalConfig.disable_flags` or its fee tiers, and nothing is watched
between two looks. A NIPPIN swap in the app finds no quote or fails in
the wallet's simulation; a burn is refused; on an explorer the pump
pool's last trade lies far back (a silent freeze flips no flag). A
changed fee shows in `node scripts/upload-site.mjs --check-env`, which
prints pump's fee on the NIPPIN pool as read now beside the terms'
figure. Act: the owner within the day decides whether a program change is
needed — the hourly allowance (2% of the damped base, which follows the
pool's quote reserve down at once and up at most 5% an hour) bounds the
loss meanwhile. A permanent freeze needs a new price source: a program
change, upgraded through the multisig (checklist section A.3). Lost: at
most the bounded overpayment. Communicate: one line on socials.

## G. The burn stalled (thin hours)

Fail-closed; the fees sit in the vault; nothing is lost. Noticed: the
app reads "Burn: closed" — with the count beside it, "(… of … minutes
recorded; … needed — it opens while tokens trade through this app)".
Nobody needs to act. If it stays closed for days while trades flow, it
is a bug → upgrade. The rebate in a thin hour: the light beside Buy and
Sell says "pot closed", the trade lands without a rebate (the program
pays nothing and the trade succeeds) — nothing to do; the hour fills
with the trades. **A rebate paid below the live price**: the rebate is
valued at the hour's highest recorded NIPPIN price, so one minute
recorded at a pumped price (buy on pump, record, sell back — measured: ≈
0.6 SOL of cost halves it) lowers every rebate of the following sixty
minutes. Nobody earns by it and the terms say it; the light then reads
"Rebate on · pot … · paid at N% of the current price". It heals by
itself within the hour; an honest recording in the SAME minute undoes it
at once, which is why the minutes right after `record-hour.mjs`'s DONE
are the exposed ones.

## G1. The burn (and the recording) paused by the pump pool's virtual reserve

Fail-closed: when pump's `virtual_quote_reserves` on the NIPPIN pool
exceeds 2% of the pool's quote vault, the program refuses to price —
recording, burns and stars stop (the rebate pays nothing and lets the
trade land; the app's light reads "pot closed" from the same guard), and
burns stay closed for 30 minutes of recording after it clears. The usual
cause is the fees pump keeps inside the vault until they are swept — the
creator fee and, since pump's v2 trades, the PROTOCOL fee too (measured
by simulation on mainnet: a v2 buy leaves 0.296% of its volume there as
creator fee and 0.459% as protocol fee; the guard is reached after ≈ 390
SOL of NIPPIN volume when only the creator fee waits and after ≈ 150 SOL
when both do; a wallet of pump's swept the protocol fee several times a
day that week, so the first figure is the usual one); a boosted or
re-laid-out pool is the other. Noticed: the button closed while pump
trades flow; the burn panel says "unknown"/closed. Act: pump's
**`sweep_creator_fee`** moves the accrued creator fee out of the pool's
quote vault and restores `virtual_quote_reserves` (the field the 2%
guard reads; it equals −(`creator_fees` + `protocol_fees`)); the
pump-swap SDK pinned in the tree builds it —
`sweepCreatorFeeInstruction(poolKey, payer)` (`@pump-fun/pump-swap-sdk`
2.2.0), permissionless, any payer. On the pool as it stood that sweep
alone brought the field to 0 (simulated); with a protocol fee waiting as
well it takes **`sweep_protocol_fee`** too
(`sweepProtocolFeeInstruction` in the same SDK — pump's own wallet sends
it; whether another payer may was not tried). `collect_coin_creator_fee`
is the creator's SECOND step (their vault → their wallet) and touches no
field of the pool. **Nothing of ours sends it** — the app does not, and
no script is written for it (words, not a script — the fees wait,
nothing is lost). The sweep is also a click on pump's site, for the coin
creator. If the field stays high after a sweep, the pool has changed →
F. Lost: nothing; the fees wait in the vault.

## G2. A graduated token whose DAMM position was never registered

Not an incident, a chore: a token graduated and nobody traded it in the
app for a week, so the registry entry has no DAMM position and the app
cannot claim that pool's LP fee — or somebody landed forty junk
transactions inside the migration's own second in the list the app reads
(the list of the migration's own metadata account, not the pool's) and
the app's lookup (forty successful signatures, the ones nearest the
pool's creation first) does not reach it — or landed more rows in that
list AFTER the migration than the lookup reads back through (a thousand
at the endpoint that keeps history for a migration older than a day and
a half; twenty thousand at the usual endpoints for a younger one). From
the Mac:
**`node scripts/record-position.mjs --cluster mainnet <MINT>`**
(dry run) looks for the migration transaction and our position in it and
simulates `record_position`; `--send --keypair <any funded key>` sends
it (no rent, any payer). Where the script finds no position — the
history is out of reach, or the migration stands behind planted rows,
the case above: its lookup is the app's own — it says "none found", and
`--position <address>` names the position (read it off the DAMM pool on
an explorer: of the two positions the migration created, ours is the one
whose NFT the claimer PDA holds — the script checks that). The program
checks the derived DAMM pool, the NFT with the claimer and permanently
locked liquidity. Once, ever, per token; after it the app never scans
that pool's history again. Lost: nothing — the fee waits in the position
until then.

## H. An RPC endpoint dies, throttles or lies

Noticed: users; the app's startup probes; the daily look. Dies or
throttles: failover is built in; users can paste an RPC. The list has
three HTTP endpoints: if one vanishes for good, two are left — a witness
for a result and a second route for a send remain — but each gives
something the others do not (`docs/app.md`, "Endpoints"): without Solana
Vibe Station the trade list and the search for an old migration end
where the others' history ends (the page says so) and the "Creator" card
of a token older than a day and a half names nobody, and without Pocket
Network a page of the lists is ten requests on PublicNode instead of
two. When two are gone: a new app version with a new list. Lies: the
RESULT of a transaction is two endpoints' word — a "failed" or an
"expired" that the second endpoint does not see is never shown, so
nobody is told to buy again on one endpoint's say — and the lookup table
is pinned by its content hash in the build (without the pin, read from
both). The price and the simulation are one endpoint's word: the second
built-in endpoint was measured up to 25 slots — ten seconds at the
chain's rate — behind the first, where honest pairs disagree. So the
endpoint a user reads through can, alone: set the price, the fee ramp's
start and the config their quote is computed from, and with them the
minimum their trade carries (the chain time stays bounded by the
browser's clock); take a rider — the recording, a claim, the rebate —
off their trades by reporting a failure that is none; show anything
(balances, the light, the lists, the Verify card); and see every
transaction it is asked to simulate. It cannot make the app say "failed
— try again" alone. What the SECOND endpoint can do alone: withhold its
word on a result (the reader then sees "sent but not confirmed in time —
look it up" where the transaction landed) and, in a build without the
pin, veto the table. A pasted RPC takes the FIRST place and the built-in
first becomes the second: a built-in first that lies about prices is out
of that user's quotes after a paste, and stays their witness until the
next version's list. Drop the endpoint in the next version. Lost:
convenience; the riders of the trades built through the liar; a trader's
price, down to the floor the lie set, where someone trades against them
in the same moment.

## I. A device lost (not stolen)

2-of-3 still works. Restore from its seed on new hardware (same member,
nothing to change on chain). If the seed is gone too:
`RemoveMember + AddMember` from the two remaining devices **this week** —
until then any second loss strands the authority and the name for ever.

## J. A member key leaked or a device stolen (known or suspected)

Within hours: reject anything pending; `RemoveMember + AddMember` from
the two trusted devices; check vault 0 (ANT present, balance);
write the new members into the log. If the thief has a second key → B.

## K. Meteora or a DAMM operator changes fees, pauses a pool or retires an instruction

Noticed: by what breaks — not watched. A claim or a trade is refused
with one of Meteora's own errors, or a token page has no quote; the
monthly check compares the two programs' deploy slots with the
baseline (`lastDeploySlot` in `rehearsal/mainnet/manifest.json`):
`node rehearsal/fetch-mainnet.mjs --compare` reads them for every
program of the snapshot, and the seven DAMM v2 configs byte for byte,
and writes nothing. A changed fee or a paused pool is read off the
pool on an explorer. Nobody can revert; if a claim instruction is
retired, the claim path is upgraded (the reason the program stays
upgradeable). Communicate the external cause plainly.

## L. A wallet refuses `signAndSendTransaction`, or a mobile wallet breaks the legacy path

Noticed: users; the weekly phone test. Fix in the app (versioned
transactions, both paths), upload, repoint. Lost: nothing; that wallet's
users wait.

## M. The Squads app is down, or Squads Labs is gone

The Squads v4 program is immutable and on chain. Use the Squads CLI
(`--keypair usb://ledger`), the SDK, or Squads' minimal self-hosted UI.
Keep the multisig account, vault 0 and the member keys in the private
log. **No step of the checklist installs that CLI or carries a vote with
it**: until it has been done once — the install and one vote, on a
monthly exercise's memo proposal, the version used written into the
ritual log — the fallback is a tool nobody here has used, on the day it
is needed.

## N. An ar.io gateway is down, ArNS resolution breaks, or ar.io upgrades its programs

The app is reachable at `https://<any gateway>/<txId>`; that address is
what you give out while the name is down. ar.io's registry and ANT
programs are upgradeable by **one plain key**
(`45ZuEb1Jk7pbjshD1BVasBekAXhimdWuJjyswQzMyTB1`, verified); a hostile
upgrade there could move any name — a third-party risk the owner carries
knowingly, with no domain as a fallback. The ANT is a Metaplex Core asset,
and **Core's upgrade authority (`bfQVv6ni…`, a Squads v3 2-of-5 per the
record; off-curve, read) can move any Core asset too** — a second third
party on the name, with no time lock.

## The ritual (no alerts, no server, no key needed)

**Daily, five minutes:** open the app by name on gateway A and by
`https://<gateway B>/<txId>`; the Verify footer line on both (build
hash, vault balances, "Burn: open/closed" — the authority is the
`squad-check` below, not the app);
**`node ops/arns-check.mjs nippin --owner <VAULT_0> --txid <A>` and
`/ar-io/resolver/nippin` on one gateway** (the name's target,
independent of what the served app prints; the public node is fine for
the two scripts — no Origin header);
`squad-check <MULTISIG> <both program ids> --sha256 <hash>,<hash>` (the
two recorded hashes as ONE word with a comma: after a space the second
is read as a program id and a false "CHECK" follows) for the proposal
count, both authorities and both programs' BYTES, **with
`--proposals <the last count of the ritual log> --members <key>,<key>,<key> --time-lock <0, or 172800 once section C is set>`**
— without them those three lines are read by eye and not judged (41
proposals where 3 were made, a member replaced, a time lock of five
seconds each ended in exit 0) — of both checks the exit code is 0 when
every line is as expected, 1 when a line differs, and 3 when the
endpoint did not answer or one question was not read: 3 is no finding,
ask again or another endpoint; Solscan: vault 0 (ANT still there, no new
transaction), the multisig account (no new proposal), the fee wallet
(inflow plausible), both ProgramData accounts (a new transaction there
while `squad-check` still says "== recorded" is somebody's `extend` —
C). **"Burn: open" for an hour with a rising discount and no burn**:
after a dumped minute the hour's floor can stand above the market while
the clock runs on. A minimum burn from your own wallet resets the clock
for under 0.002 SOL; send it before the dumped minute leaves the hour,
or the first burn after it takes the discount (`docs/program.md`, "What
this does not close"). **The vault's two balances against two lines**:
its USDC under ≈ 0.5% of the Raydium SOL/USDC pool's USDC reserve (≈
$44k; `docs/program.md`, "The USDC reference"); its SOL not many hourly
allowances deep ("max now" × a few — a pumped silent night can take one
allowance per hour, `docs/program.md`, the held pump). Either one high
while the burn is open and nobody presses: press it yourself, at
whatever discount the panel shows — the fee is burned either way.
**The pot against NIPPIN's holders**: the dump pays an outsider only
from ≈ 22% of the supply dumped into the pump pool (a creator from ≈
11%) — and it has to be there once in EVERY recorded minute of the hour
(thirty at least, all sixty in a busy hour): a slot keeps its minute's
cheapest reading, so other trades do not undo a dumped minute, and one
recorded minute without the dump makes the rebate the honest figure. A
busy hour is no protection: a dump that is simply LEFT in the pool for
the half hour is in every recording, the app's own trades included, for
the fees of ONE round trip — 0.24 SOL at 19% of the pool's NIPPIN (5.8%
of the supply; the rebate × 1.41), 0.38 at 34% (10.3%; × 1.79), 0.63 at
73% (22.1%; × 2.98), 0.74 at 100% (30.3%; × 3.97) (a model, not run on a
chain). What it costs instead is exposure — whoever buys from the dumped
pool in that half hour buys the dumper's NIPPIN at the dumped price. The
cheapest window is between checklist step 8b and the announcement, when
nobody else trades or records. The two thresholds assume the wash leg
pays the whole pool fee; whoever also holds most of a migrated pool's
liquidity gets that fee back pro rata and needs less (a model, not run
on a chain: ≈ 9% for an outsider with 80% of a pool's liquidity, ≈ 5.5%
at the limit). What it takes is at most the pot. The thresholds say who
can do it (22%, or the lower figures beside a large share of a pool's
liquidity — the top holders on Solscan, once a month); since it costs
whoever can no more than one round trip, **keep the pot at days of
rebates, not months, from its first filling**.

**Weekly, fifteen minutes, from the Mac:**
`/ar-io/info` and `/ar-io/resolver/nippin` on two mainnet gateways; one
real trade from a phone; sweep the fee wallet from its wallet app if
wanted — **leave 0.001 SOL in it, never "send max"**: an emptied wallet
is no account any more, and a SOL fee under the rent minimum sent to it
fails the whole transaction — every trade under about 0.145 SOL, every
star paid in NIPPIN and every small NIPPIN swap, and the app then says
"Your wallet does not hold enough for this transaction — …" (measured:
the chain's refusal is `InsufficientFundsForRent` at the fee wallet,
and the app's sentence for it names the trader's wallet, which is not
short); write the numbers into a dated ritual log.

**Monthly, thirty minutes:**
`solana feature status --display-all | grep SIMD-0433` (with
`--display-all`: a feature that has been active for some weeks is
otherwise no longer listed; once it reads "active", an upgrade to a
larger binary needs the `extend` of checklist A.4 first); full compare
of the on-chain program bytes with the archived `.so` files and of the
app bundle hash with the log; a real 2-of-3 exercise so every device is
proven — a memo proposal,
`node ops/memo-proposal.mjs <MULTISIG> --memo "monthly check"`, imported
in the Squads transaction builder as the checklist's section B imports a
repoint; firmware updates; seed backups readable (not restored); the
third-party deploy slots (the baseline is `lastDeploySlot` in
`rehearsal/mainnet/manifest.json`, read — and, for the three programs
the name stands on, the `WATCHED` table of
`rehearsal/fetch-mainnet.mjs`, read: `--compare` asks for all twelve);
the free endpoints' terms.

## Recorded values (private)

Nothing is published: no release note, no Memo that names the app, no
post with addresses. What this playbook's checks compare the chain with
is written into the private log on the day and kept current there. The
Verify footer line carries the source hash and the vault's and the
registry root's addresses, nothing else. Into the log: both program ids;
both ProgramData addresses with the sha256 of each `.so` FILE and its
length — what `squad-check --sha256` holds the account's bytes against,
at every length: a deployed program's account is the file and zeros
behind it — and the deploy slot as a hint only (anyone's `extend` moves
it; C); the multisig account; vault 0; the three member keys; threshold,
time lock and proposal count at release; the ANT asset address, the ArNS
record PDA, the `@` txId and its TTL; the app bundle sha256; both config
addresses; the program vault PDA and the claimer PDA; the fee wallet;
the upload wallet; the lookup-table address; the gateway domain in
`createdOn`; the registry's root and both configs' index addresses. The
program constants, for your own check against the source: allowance 2%
of a base that rises at most 5% an hour (seeded from the pump pool at
`initialize`), coverage 30 of 60, the discount a ramp on the time a burn
has been possible (1% a minute to 5%, then 0.15% a minute to 50%; the
two-state clock, asked on the base the next burn would set), the USDC
reference converted through the hour's mark, minimum 0.02 SOL / 2 USDC,
Stats 1,024 bytes (version 1, schema 1), PriceHistory 2,473, the rewards
pot 165 bytes at `["pot"]`, the rebate the app fee of the trade back in
NIPPIN out of it (a trade in the same transaction, at most 0.45% of it,
nothing in a thin hour), error codes from 7000 and 7500, the lookup
table frozen.

## One rule on keys

Boxed rule: nobody who helps ever needs a private key, a seed, or a
signature on something you did not build yourself — and no member
device ever signs a Squads proposal it did not watch being created.
