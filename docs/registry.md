# The registry program — `nippin-registry`, schema 1

The launchpad's token lists, kept on chain by the trades themselves,
readable with one `getAccountInfo` on any RPC endpoint for ever. One of
two programs: the data program (the money lives in `nippin-burn`,
`docs/program.md`); neither has an admin instruction. The program stays
upgradeable: its upgrade authority goes to the same multisig as the
money program's (`docs/launch-checklist.md`, step 10), and whoever holds
it can rewrite every page. Source:
`burn-program/programs/nippin-registry/src/lib.rs`; the app's reader and
mirror: `lib/registry.ts`.

## Why it exists

The free RPC endpoints the app ships with serve no `getProgramAccounts`
— not on the DBC program, not on ours — so the two lists the app shows,
"New Token" and "Trending", cannot be built by scanning. They are built
by writing: every launch (or the first app trade of a token launched
elsewhere) appends the token to a registry page, and every app trade
"touches" its token's meter, which is an exponentially weighted volume
score with a 24-hour half-life. Reading the newest tokens is a slice of
one page per config; reading every score is the meter pages, 24 bytes a
token ("What the app reads", below).

## The accounts

| account | seeds | size | written by | holds |
|---|---|---|---|---|
| `RegistryRoot` | `["root"]` | 8 + 32 | `initialize_registry`, `open_chunk`, `register` | schema, bump, pools registered, chunks opened, created |
| `RegistryIndex` | `["index", config]` | 8 + 56 | `open_chunk`, `register` | the config's current chunk and its count of registered pools (a chunk is full when its page header's count reaches the capacity) |
| `RegistryPage` | `["registry", config, chunk]` | 80-byte header + 88 bytes a row | `open_chunk` (the header), `register`, `record_position` | the **cold** rows: pool, activation point, the DAMM position and its permanently locked liquidity |
| `MeterPage` | `["meter", config, chunk]` | 80-byte header + 24 bytes a row | `open_chunk` (the header), `register`, every `touch` | the **hot** rows: fee_seen, score, score_unix |
| `EntryMarker` | `["entry", pool]` | 8 + 8 | `register` | where the pool's row is (chunk, index); exists once per pool, so no pool is registered twice |

A chunk holds 10,000 rows (`PAGE_CAPACITY`). Pages start as a header and
grow by one row per registration (the inserter pays the rent inside
their one signature — about 0.0013 SOL with the marker); when a chunk is
full anyone opens the next one, passing the previous cold page as proof.
The app reads the END of the current chunk's cold page for "New Token"
and every meter page for "Trending" (below). Nothing is ever closed,
shrunk or refunded. The pages of the first ten chunks of each config are
placed in the frozen lookup table in advance (`lib/lookup.ts`).

**Zero-copy, raw bytes.** The pages are not Borsh vectors: a Borsh
account deserialises the whole account on every touch and dies at about
450 rows on the 32 KiB heap. Only the root goes through `AccountLoader`;
the index, both page headers and the marker are unchecked accounts whose
bytes the program checks, reads and writes by hand with `bytemuck`, as
it does the rows. Every layout is `repr(C)` with its padding written out
as fields, without `Option`, `Vec` or `bool`, so a `dataSlice` read is
exact (`the_layouts_are_what_the_app_reads`).

**The offsets** (the IDL names the root alone, so for the four other
kinds this table is the layout a reader has; bytes from the start of the
account, the first 8 being Anchor's discriminator; integers
little-endian):

| account | offsets |
|---|---|
| `RegistryRoot` (40 bytes) | 8 schema `u8` · 9 bump `u8` · 16 pools registered `u64` · 24 chunks opened `u64` · 32 created `i64` |
| `RegistryIndex` (64) | 8 schema `u8` · 9 bump `u8` · 14 current chunk `u16` · 16 total `u64` · 24 config (32 bytes) · 56 created `i64` |
| page header, cold and hot alike (80) | 8 schema `u8` · 9 bump `u8` · 10 kind `u8` · 12 chunk `u16` · 14 row size `u16` · 16 count `u32` · 20 capacity `u32` · 24 config (32 bytes) · 56 created `i64` · 64 reserved (16 bytes) |
| cold row (88, row *i* at 80 + 88 × *i*) | 0 pool (32 bytes) · 32 activation point `u64` · 40 DAMM position (32 bytes) · 72 its permanently locked liquidity `u128` |
| hot row (24, row *i* at 80 + 24 × *i*) | 0 fee seen `u64` · 8 score `u64` · 16 score time `i64` |
| `EntryMarker` (16) | 8 index `u32` · 12 chunk `u16` · 14 bump `u8` |

## Instructions

| instruction | accounts | who | what |
|---|---|---|---|
| `initialize_registry` | payer, root, system_program | anyone, once | the root |
| `open_chunk(chunk)` | payer, root, config, index, previous_registry_page, registry_page, meter_page, system_program | anyone | chunk 0 creates the index too; a later chunk needs the previous cold page, full (`ChunkNotFull`, `ChunkNotNext`). It is idempotent, like `register`: a chunk that is open already is a no-op (`chunk_step`; the two pages are created by hand like the index, so a page that exists does not stop the instruction in the system program) — see "The edge of a chunk" below |
| `register` | payer, root, pool, index, registry_page, meter_page, marker, system_program (+ the DAMM v2 pool as the remaining account once migrated) | anyone, once per pool | appends the pool's cold and hot rows and its marker; only a DBC pool of our two configs (`UnknownConfig`, `NotAPool`); a pool registered after its graduation snapshots both counters; a repeat call changes nothing and needs no remaining account: the marker is read before the DAMM v2 pool |
| `touch` | pool, marker, meter_page (+ the DAMM v2 pool as the remaining account once migrated) | anyone, no signer | brings the hot row to the present from the pool's cumulative fee counter |
| `record_position` | pool, marker, registry_page, position, position_nft_account | anyone | writes the migrated pool's DAMM v2 position held by the claimer into the cold row; replaced only by one with more permanently locked liquidity (`PositionNotBetter`); the position the row already names is a no-op; the NFT must sit in a token ACCOUNT of the claimer — a multisig account of a token program is refused (`WrongPosition`) |

The registry pins the money program's id (`NIPPIN_BURN_PROGRAM`, for the
claimer PDA that must hold the position), the two configs and the DAMM
migration config, all compiled from the environment on an SBF build. It
makes no CPI but into the system program.

**What the pinned DAMM config rests on.** Whoever sends a pool's
migration names the DAMM v2 config in it, and on mainnet seven configs
have the DBC pool authority as their `pool_creator_authority` (indexes
20000 to 20006), not one. A pool that came to lie under another of them
would lie at another address: the registry would take no DAMM pool for
it (no touch at all, `WrongDammPool`, and no `record_position`,
`WrongPosition`), and the app would have no trade and no LP claim for
that token. What prevents it is Meteora's code, not ours: our two DBC
configs migrate with the fee option `Customizable`, for which the DBC
program calls DAMM v2's `initialize_pool_with_dynamic_config`, and that
instruction takes a dynamic config only. Of the seven, `A8gM…` (index
20006) is the one dynamic config; the other six are static. All six are
in the rehearsal's snapshot and the adversarial run sends the migration
of a fresh pool of ours with each: refused by the DAMM v2 program, 6041
`InvalidConfigType`. Two things would end this: a second DYNAMIC config
under the DBC pool authority (Meteora's admin can create one), or a
change to either Meteora program — both are upgradeable. Either would
need a registry upgrade that knows the new address; until then tokens
migrated under it would stay tradable on Meteora's own pages and their
rows here would no longer change.

**The edge of a chunk (the two-chunk rehearsal).** A page holds 10,000
rows. When a config's page is full, the app puts `open_chunk(n + 1)` in
front of the next registration — of a launch, or of the first trade of a
pool launched without the app. Every such transaction BUILT while the
page was full carries it. The first to land opens the chunk; for each
other one `open_chunk` finds the chunk open and does nothing, and its
registration goes into the chunk the first one opened. The rehearsal's
two-chunk run (`rehearsal.mts chunks`) runs it with pages of three rows
(`rehearsal/README.md`). A `register` built while the page still had a
free row, landing after another registration has taken that row, is
refused — `ChunkFull`, or `WrongPda` once the next chunk is open — and
its whole transaction with it (its own simulation had passed); built
again it goes through. That takes two registrations in the air at the
moment a config's ten-thousandth row is taken.

## The score

An exponentially weighted sum of the fee the pool took, half-life 24
hours, in the pool's raw quote units. On a touch at time `now` with the
pool's cumulative fee `F`:

```
dt       = now − score_unix
score    = decay(score, dt)                   2^(−dt / 24h)
dF       = min(F − fee_seen, MAX_FEE_DELTA)    (0 if the counter fell)
score   += decay(dF, dt / 2)                  attributed to the midpoint of the gap
fee_seen = F; score_unix = now
```

- **The launch ramp: snapshot, no score.** Inside the first 180 seconds
  after activation only `fee_seen` and `score_unix` are set: the curve's
  fee ramps from 10% to 0.9% over those seconds and would count a
  launch-block snipe eleven times over. **The first touch after the ramp
  is a snapshot too when its gap began inside the ramp**: the launch's
  own registration opens that gap (`register` writes `score_unix = now`
  at activation), and a sniper who buys through the DBC program in the
  launch block and touches nothing would otherwise be counted at the
  first app trade after the ramp — a 20 SOL snipe would score as 222 SOL
  of honest volume (11.1×). The cost is every fee paid between the
  launch and the first touch that lands after the ramp, by whatever
  route: one app trade when every trade is an app trade — and all of it
  for a token that trades elsewhere. Until that touch the list's 24-hour
  volume says 0 for a token that trades. The app's `shownScore` takes
  the activation for the same reason, so the list never shows what a
  touch would not store. Tests:
  `a_snipe_counts_for_nothing_even_when_nobody_touches_inside_the_ramp`,
  the ramp cases, the mirror in `tests/stress6-burn.mts`; on the chain,
  `rehearsal/attack.mts` 7.6 (a 2 SOL snipe, the first touch after the
  ramp stores score 0).
- **Clamp, never refuse.** A delta above `MAX_FEE_DELTA` (1,000 SOL or
  1,000,000 USDC of fee at once is not a trade, it is a changed layout)
  is counted at the cap and `fee_seen` always advances; refusing would
  freeze that token's line for ever. The clamp covers the counter only:
  the pool account itself is taken at exactly 424 bytes, so a DBC
  upgrade that changes that size stops `register`, `touch` and
  `record_position` for every pool until the registry is upgraded, and
  every transaction that carries one of them with it.
- **Graduated tokens keep their trend**: once a pool has migrated, the
  touch also reads the DAMM v2 pool the migration created (derived as
  PDA("pool", migration config, max(mints), min(mints)) under DAMM v2 —
  the formula matched 6 of 6 real migrated pools) and counts its LP fee
  on top of the frozen DBC counter.
- **The midpoint rule** mis-times a burst by at most half the gap: a
  burst at the start of a gap is over-counted by 2^(gap/48h) − 1 (9%
  after a six-hour gap, 41% after 24), one at the end under-counted by
  1 − 2^(−gap/48h) (8% and 29%) — the two sides are not equal. The error
  grows with the gap, and only a touch ends a gap: fee that nobody
  touches fades with a 48-hour half-life instead of 24 (after 72 hours
  it shows 2.8 times what the same fee would had it been touched when it
  was paid). Anyone may touch a pool at any time and pin its fees; the
  app's lists add the live counter — except across a gap that began
  inside a launch ramp, which shows nothing until a touch has landed
  after it (above).
- **What a touch can and cannot do.** It can only write what the pool
  already says: a fee that was paid. Rank cannot be bought by touching;
  it can be bought by trading: a creator washing his own curve pays 0.9%
  a leg and gets 0.504% back, a net 0.396% a leg — less still in a
  migrated pool he adds liquidity to himself.
- The decay is a 65-entry table of 2^(−i/64) in Q32 (largest error
  1.2e-10), interpolated linearly: the factor is at most 1.5e-5 relative
  above the exact one. Whole half-lives are a shift. The shift and the
  Q32 product each round down, so a result is less than 2 raw units
  below what the factor gives.
- **One page, one write lock.** Every touch of any of a chunk's 10,000
  pools writes the same meter page, and every registration writes the
  root, the config's index and both current pages. The app trades of a
  chunk therefore share one account's write budget per block and one
  local fee market, and because a touch needs no signer, anyone can
  spend that budget with touch-only transactions and outbid the chunk's
  app trades for as long as he pays.

**What the app reads** (`lib/registry.ts`, `lib/catalog.ts`). "New
Token" reads the two indexes in one request and then the last hundred
rows of each config's current cold page and meter page as `dataSlice`s —
88 and 24 bytes a row, about 22 KB in five requests while both configs
are in their first chunk (from a config's second chunk on the page's
header is read first, one request more, and a page opened a moment ago
is filled up from the end of the full one before it). "Trending" and the
catalog read the indexes, every meter page and the SOL/USDC reference in
one request (a second one from the second chunk on): the stored score of
every pool, 240 KB for ten thousand. The cold rows — a pool and its
activation point, which never change — are read once per page load (the
export has no router: every link loads a page afresh), new rows as a
slice. The stored scores name 300 candidates, and only those pools are
read exactly (the live fee counter, a graduated one's DAMM pool, the
stars); a hundred of the others follow in turn each refresh, so volume
that happened outside the app, or stars, bring a token among the
candidates within (tokens ÷ 100) minutes, and its next trade in the app
at once. Up to 300 tokens nothing is approximate. Measured against a
registry in memory (`tests/catalog.test.mts`, sections 5 to 9): a
refresh is 4 requests and 51 KB at a hundred tokens, 10 requests and 400
KB at ten thousand. `registeredPools` and `trending` read everything;
they are the reference the tests hold the lists against and what the
rehearsal reads, and no page calls them.

A list shows the rows that arrived. Its count comes from one request and
its rows from another, and when the second answer is one registration
behind the first — another node of the same endpoint — the slice is a
row short: `pageRows` then gives the whole rows that are there, the
shorter of the cold and the meter slice (`tests/catalog.test.mts`,
section 11).

A trade reads less than a list. Where a pool stands is its marker and
the config's index in one request and, for a pool the registry does not
know yet, the current page's header — 80 bytes; the row of a graduated
token, which names our position, is that one row — 88 bytes (`coldRow`).

**What the app shows**: "New Token" is the newest rows of both configs'
cold pages, by activation point; "Trending" sorts by `shownScore` — the
decayed score plus the pool's live fee minus `fee_seen`, aged from half
the gap, so a token nobody has touched lately still ranks (once a touch
has landed after its launch ramp; before that it shows nothing, whatever
it trades) — plus the stars' decayed weight read off the token's star
account (`lib/catalog.ts`, `trendScore`) — converted to SOL per day
(`score × ln 2 ÷ 0.0072`, the 0.9% fee of which 80% is trading fee);
USDC-config scores are converted to lamports through the Raydium
reference before sorting. The unit travels with the figure: a USDC
pool's volume is shown as the dollars it is, and without the reference a
USDC score is given no place among the SOL scores.

## Verified against source and mainnet

The DBC `VirtualPool` account is 424 bytes, discriminator
`d5e005d16245775c`; `config` at 72, `base_mint` at 136,
`activation_point` at 296 (the unix time of creation on a Timestamp
config), `is_migrated` at 305, `metrics.total_trading_quote_fee` at 336.
The DAMM v2 `Pool` (discriminator `f19a6d04…`): token A mint at 168,
token B at 200, the LP B fee at 584. The DAMM v2 `Position`
(`aabc8fe4…`): `pool` at 8, `nft_mint` at 40,
`permanent_locked_liquidity` at 184 (read off the cp-amm SDK's IDL). The
registry records a graduated pool's position only with permanently
locked liquidity > 0, which the config guarantees (`docs/config.md`).

## Errors (codes from 7500)

`UnknownConfig` 7500 · `NotAPool` 7501 · `WrongPda` 7502 · `ChunkFull`
7503 · `ChunkNotNext` 7504 · `ChunkNotFull` 7505 · `PagesOutOfStep` 7506 ·
`NotRegistered` 7507 · `RowOutOfRange` 7508 · `NotMigrated` 7509 ·
`WrongPosition` 7510 · `PositionNotBetter` 7511 · `DammPoolMissing` 7512 ·
`WrongDammPool` 7513.

## The test map

25 unit tests in `src/tests.rs`: the layouts the app reads, a full chunk
under a mebibyte and a launch at about a thousandth of a SOL, the decay
table (exact at the table points, halves every day, monotone, never
overflows), six trading patterns, clamp-never-refuse, the ramp's
boundary and the snipe nobody touched, a touch's stored score written
out, only a DBC pool of our configs, only a DAMM position with the IDL's
offsets, the DAMM pool's offsets and derivation (ordered, symmetric, the
SDK's address), a migrated pool's DAMM fee on top, the NFT with the
claimer and exactly one, the PDAs per config and chunk, a page accepted
only as the PDA its header claims, a marker per pool, an index per
config, the error offset, the same position again is a no-op and only
more locked liquidity writes, a multisig account is not the claimer's
NFT account, only a token account counts as the NFT account, a chunk
that is open is a no-op and chunks open one after the other;
`emit_meter_table` prints the rows `tests/stress6-burn.mts` replays in
the app's mirror. The unit tests run the program's functions, not its
instructions: account creation, page growth and the hand-over between
chunks run on a validator in the rehearsal (`rehearsal/README.md`).

```bash
npm run test:registry
```
