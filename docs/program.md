# The money program — `nippin-burn`

The platform's fee, turned into burned supply — and the traders' rewards
pot. One of two programs: this one holds the vault, claims the fees,
exchanges NIPPIN for them, keeps the pot the stars fill and pays every
app trade its rebate out of it; the lists live in `nippin-registry`
(`docs/registry.md`). Neither program has an admin instruction. Source:
`burn-program/programs/nippin-burn/src/lib.rs` (the binary built from it
is `4fd749ba…` — `docs/binaries.sha`); the app's mirror of its
arithmetic: `lib/burn.ts`. `initialize` creates the accounts at their
sizes (`Stats` 1,024 bytes with 344 used, `TokenStars` 89 with 73 used,
`PriceHistory` 2,473); a later change of an account's layout on a live
program needs a migration instruction of its own, which the program does
not have.

**The rewards pot, in one paragraph.** The pot is a NIPPIN token account
at the PDA `["pot"]`, owned by the vault authority, created by
`initialize` (over a pre-funded address too: top-up, allocate, assign) —
an account of its own beside the vault's WSOL, USDC and NIPPIN accounts,
and deliberately NOT the vault's NIPPIN associated account, whose whole
balance a burn destroys. The stars fill it (`star_token` transfers the
buyer's NIPPIN into it), and anyone may top it up by a plain transfer
(the community wallet at the start). Nothing leaves it but rebates — no
admin instruction, no way back, surplus stays. `reward_trade` pays the
rebate: it reads the transaction's own instruction list off the
instructions sysvar — top-level instructions, which nothing in the
transaction can forge — and demands four things of it. (1) It is itself
a top-level instruction (`RewardNotTopLevel` 7021): a `reward_trade`
reached by CPI from another program is not listed, so the count below
could not see it — a wrapper program could drain the whole pot that way.
(2) One `reward_trade` in the transaction (`RewardTwice` 7019). (3) A
**trade** by this signer (`NoTrade` 7022): a Meteora `swap` whose
`payer` is the signer, on the curve — the DBC pool `launch_pool` names,
which must be a DBC virtual pool of one of the two configs with the
swap's base mint — or in the pool — the DAMM v2 pool at `["pool",
migration config, max(mints), min(mints)]`, which only a DBC migration
can create (the migration config's `pool_creator_authority` is the DBC
program's), of a `launch_pool` that has migrated. The swap's quote
amount is `amount_in` for a buy and `minimum_amount_out` for a sell (the
amount the app's fee is computed on), told apart by which of the
trader's two token accounts is the quote mint's associated account. (4)
The app-fee transfer by this signer to the pinned fee wallet (lamports
by the system program, or USDC into the wallet's USDC associated
account) in the trade's currency (`NoFeeTransfer` 7018) — counted up to
`APP_FEE_BPS` (0.45%) of the trade's quote amount: a transfer above the
cap counts as the cap, a transfer without a trade counts for nothing, a
transfer from the fee wallet to itself does not count as a fee. It then
pays the counted fee's worth in NIPPIN — the fewest NIPPIN that any of
the hour's recorded readings or the live one would give, rounded down (a
recorded minute keeps its cheapest NIPPIN reading, so the hour counts
with the dearest of its minutes' cheapest readings) — out of the pot
into the signer's NIPPIN associated account; a USDC fee is converted at
the hour's FEWEST lamports per USDC (`reference_mark_low`). **Whatever
the vault's state, the instruction pays what it can**: fewer than thirty
recorded minutes, the pump pool paused (its virtual correction beyond
the 2% guard), the reference empty, the pot short or empty — it pays
what it can, nothing included, and the trade it rides on lands. Two
things fail it. A pump pool that reads but sits under its minimum
reserves (1 SOL / 1M NIPPIN) is refused by `record_sample` with
`PoolTooThin`, so a hand-built reward fails with it; in the app the
`record_price` rider before it fails first on the same reading, both are
stripped, and the trade lands — pinned by
`a_pump_pool_under_its_minimums_reads_and_is_refused_by_record_sample`
(a changed pump layout, `PumpPoolUnexpected`, is the same class). And a
rebate above zero needs the signer's NIPPIN associated account to exist:
the app creates it in front (`lib/burn.ts`), a hand-built transaction
has to. The app's light shows in advance whether a rebate can be
expected. The app fee is 0.45% of the trade, half the pool's 0.90%
trading fee, so the rebate is 0.45% of the trade, one to one with the
counted transfer (`REBATE_BPS_OF_FEE_TRANSFER` 10,000). Inside the
launch ramp the pool takes up to 10% and the rebate stays 0.45%. What
remains for a wash trader is the honest round trip: 0.90% to the pool
each way against 0.45% back — and the fee wallet's holder, who gets
their own fee back, can still wash a token they created and have the pot
pay them (about +0.09% a leg on the curve: the creator's 0.504%, a
rebate of 0.45% and Meteora's referral share of 0.036%, which the fee
wallet's holder receives on every app trade, against the pool's 0.90%;
up to about +0.3% in a migrated pool whose liquidity they supply; the
operator draining their own pot, a known residual). The fee wallet and
the DAMM migration config are pinned at compile time like the two
configs (`NIPPIN_APP_FEE_WALLET`, `NIPPIN_DAMM_MIGRATION_CONFIG`; an SBF
build fails without them), so changing either is a program upgrade.

## What this is for

The launchpad's two configs name a `feeClaimer`, and only that address
can take what a config pays the platform: the partner share of the curve
fee, the partner share of the migrated pool's fee, and the SOL fee for
creating a pool. If that address is a wallet, collecting is a promise.
If it is a PDA of this program, it is a property: the only reachable
code paths are "claim into the vault" and "exchange NIPPIN against the
vault, burn the NIPPIN", and no private key for the address exists.

## The shape

- **Claims ride on every trade.** The app appends to each trade the
  claim of the pool that trade touches (the launch transaction claims its
  own creation fee; a DAMM v2 trade claims our locked position's fee).
  The claim instructions need no particular signer — the claimer PDA
  signs — so they cost the trader nothing but a few thousand compute
  units. The vault fills on its own.
- **The burn claims nothing.** `crank_burn_quoted` and
  `crank_burn_quoted_usdc` only exchange NIPPIN against what the vault
  holds, at a **discount that ramps with the time a burn has been
  possible**: 1% a minute to 5% after five minutes, then 0.15% a minute
  to 50% after five hours and five minutes — the caller hands over the
  NIPPIN the hour's price says the quote is worth, less the discount;
  the program burns it and pays the quote out. The ramp's clock is one
  field, `ramp_open_since`: zero (closed) while no burn is possible,
  otherwise the moment it last opened. Every writer touches it
  (`ramp_touch`): a touch that finds no burn possible closes it, one
  that finds a burn possible and the clock closed opens it now, an open
  clock shows `min(now − open_since, 18,300 s)`. A burn resets it. One
  clock for both currencies. Minimum 0.02 SOL / 2 USDC, no per-burn cap
  beyond the hour's allowance. What the clock shows is never more than
  the time during which a minimum burn, sent with its own reading as the
  handler records it, would have passed on the readings the history
  holds — held by the test
  `whatever_the_clock_shows_a_minimum_burn_with_its_own_reading_would_have_passed_throughout`
  (an oracle asked once a minute across the stretch the clock shows,
  over dense random histories). The clock reads the recorded history
  only: a dip of the pump pool that no transaction of the program
  records is invisible to it, so if the pool returns before the next
  writer, that stretch counts as time although a minimum burn sent
  during the dip would have been refused on its own reading. It takes a
  ring filled to within a little over one minimum and a stretch without
  any writer. **The question is asked on the base the next burn WOULD
  set** — `hour_min_quote` (the hour's smallest recorded reserve) under
  `allowance_base_cap` (the stored base's 5% an hour). So when a dumped
  reading — NIPPIN sold into the pool, its quote reserve lower — is
  recorded and leaves less than a minimum of allowance, the touch that
  carries it finds no minimum possible and closes the clock; it opens
  again, from zero, at the touch after the ring clears or the dumped
  sample leaves the hour
  (`a_dumped_reading_that_leaves_less_than_a_minimum_closes_the_clock`,
  `a_dumped_sample_keeps_the_clock_closed_while_it_is_in_the_hour`; the
  mirror `burnableAt`/`hourMinQuote` replays the program's own rows in
  `tests/stress6-burn.mts` 3h; section 7.7 of the adversarial run shows
  it on the chain). **What this does not close:** a dumped minute that
  still leaves room for a minimum burn. The slot keeps the dumped
  reading, the hour's floor stands above the market for sixty minutes,
  nobody burns against it — and the clock runs on, because it asks
  whether a burn fits the allowance, not what the burn would cost. The
  first burn after the dumped minute leaves the hour carries the
  stretch's discount: measured ≈ 13% after one hour, about 0.2% of the
  reserve more than the market would have taken, and up to the ramp's
  50% (about 0.9%) when the dump is renewed for some six hours. At
  pump's 1.25% the griefer earns about 0.05 SOL an hour if he is also
  the first caller, and loses when he holds it longer. The answer is a
  minimum burn before the dumped minute leaves the hour — it resets the
  clock for under 0.002 SOL (`docs/incident-playbook.md`, the daily
  look) — and that burn has a price of its own: it moves the allowance
  base down to the dumped reserve, from where it rises again by at most
  5% per burn and per hour.
- **Two guards against a pumped price**, both invisible to the user: the
  **high-water mark** (the price is the best of the last hour's recorded
  readings; 30 of 60 minutes must carry one, else `PriceHistoryTooThin`)
  and the **hourly allowance** (at most 2% of the pool's quote reserve
  may be paid out per rolling 60 minutes — the reserve taken as the
  hour's smallest reading, through a base that may rise only 5% per hour
  and is seeded from a live reading at `initialize`). Why those two
  numbers: collapsing the floor to ~45% needs a pump of about half the
  reserve, which costs ~1.3% of it in pump fees; at most 2% of the
  reserve can be burned against it, of which the vault gets ~0.9% back
  in NIPPIN, so at most ~1.1% can be taken — at pump's 1.25% tier and a
  2% discount a pump of half the reserve or more loses money outright,
  and a small pump's best hour nets under 0.25% of the reserve (the
  program's own test prints it: a 20% pump nets about 0.19% — a residual
  only an honest reading in the hour removes). At a lower fee and the
  ramp's higher discounts the attacker's best hour nets more — 0.69% at
  0.50% / 2%, 1.04% at 1.25% / 50%, 1.39% at 0.25% / 50% (the same
  table) — while the vault's loss stays bounded at ≈ 2.1% of the damped
  base per silent hour at every fee and discount
  (`the_held_pump_is_bounded_by_the_damped_base`, parameterised over the
  fee {1.25, 0.50, 0.30%: pump's tiers; 0.25%: what the NIPPIN creator
  pays at the lowest} × the discount {2, 9.5, 50%}). **The bound is per
  hour, and the hours add up**: a pump held through several silent hours
  pays its fees once and presses the allowance every hour while their
  readings are the hour's minimum, the base rising 5% an hour as far as
  their own pumped reserve — at a 20% pump about 0.6% of the reserve
  more for them per further hour, the allowance at 1.2× from the fourth
  hour on; 3.2× after 24 hours takes a pump of more than twice the
  reserve, held for the day. What caps it is the vault's own balance
  (they can only take what is waiting; the vault fills only through app
  transactions, which would also record the honest reading and end the
  attack) and the cost of the readings. The pool need not stand pumped:
  a sole recorder can pump, call `record_price` and sell back inside one
  transaction a minute, with no capital standing — but every such round
  trip pays pump's fee on both legs, and the thirty an hour that the
  coverage asks for cost more than the hour's allowance yields. The
  playbook's ritual watches the vault's balances against the allowance.
- **Two PDAs.** `["claimer"]` is the configs' feeClaimer and the DAMM
  position owner: it signs into Meteora's programs and owns nothing but
  the position NFTs; the fees land directly in the vault's own token
  accounts. `["vault"]` owns those accounts and signs only token-program
  instructions (burn, payout). A hostile upgrade of a Meteora program
  holding the claimer's signature can deposit into the vault, never
  withdraw from it.
- **Pump is priced the way pump prices:** quote vault plus the pool's
  `virtual_quote_reserves`; if that correction exceeds 2% of the vault,
  the program refuses to price (a boosted pool, a changed layout,
  anything unexpected — `PumpPoolUnexpected`) and the burn pauses.
- **Stats** at 1,024 bytes, one counter per thing that happened, written
  only by the instruction that did it; the ramp's clock lives there, and
  the two vault flags the clock reads are written by the claims (from the
  balance after the claim) and by the burns (before pricing from the
  verified balance, after the payout from what is left) — so the crank
  itself carries no vault account.
- **The program never swaps on pump itself:** the vault would sign into
  an upgradeable program whose layout changes every few weeks, and the
  fee recipients a swap names are not deterministic, so the program
  could not pin them: pump's SDK draws each at random from a list in
  pump's global config, and identical calls gave different addresses
  (measured). `buy` and `sell` name two: a protocol fee recipient with
  its token account at index 9 and 10, and a buyback fee recipient with
  its token account after the accounts the IDL lists; `buy_v2` and
  `sell_v2` name one: the token account of a buyback fee recipient, at
  index 14. The quoted path reads a token account's amount, the part of
  another program's interface least likely to ever move; the swap is the
  caller's business.

## What makes "nobody can divert this" true, and what breaks it

1. No other code path: no admin, no withdraw, no authority field, no
   pause, no pointer. `npm run install-check` fails if an instruction of
   that kind appears — in the IDL file, and in the source: the `pub fn`
   of the `#[program]` module are compared with the IDL's instructions
   by name.
2. The upgrade authority. While one exists, whoever holds it can replace
   this code. It goes to the smart-contract multisig (a 2-of-3 Squads of
   its own, separate from the treasury multisig) at launch
   (`docs/launch-checklist.md`, step 10; no time lock at launch, 48 hours
   once the system runs stably). It stays: six pinned third-party layouts
   make an unchangeable program the greater risk. So the accurate sentence
   is not "nobody can divert this" but "the holders of the multisig could,
   and have not".
3. The `feeClaimer` is written once, when a config is created, and the
   DBC program has no instruction to change it. So the claimer PDA is
   derived from the final program id before the first mainnet config,
   and the config readback asserts `fee_claimer == claimer PDA`
   (`scripts/create-configs.mjs`, `docs/config.md`).

## Instructions

The account counts are the IDL's (`burn-program/idl/nippin_burn.json`,
`02d791ac…`): every instruction that emits an event carries the program's
own event authority and the program itself as its last two accounts
(Anchor's event CPI).

| instruction | arguments | accounts | what it does |
|---|---|---|---|
| `initialize` | — | payer, stats, history, vault_authority, claimer, pump_pool + its base and quote accounts, the two Raydium vaults, pot, nippin_mint, base token program, system_program (14) | creates Stats (1,024 bytes), PriceHistory and the pot (a 165-byte NIPPIN account at `["pot"]` owned by the vault authority), stores the four bumps Stats carries (its own, the vault's, the claimer's and the pot's; offsets 8, 11, 12, 15) and the history's own, seeds the allowance base from the pump pool and records the first sample and reference; the clock closed, both flags 0 |
| `record_price` | — | history, stats, pump_pool + its two accounts, the two Raydium vaults (7) | anyone, no signer: writes this minute's reading of the pump pool and the SOL/USDC reference pair, then touches the clock; a writer can only raise the floor (on one constant-product curve — the one exception is pinned in `burn-program/programs/nippin-burn/tests/properties.rs`), and only raise what a USDC spend converts to |
| `crank_claim` | `max_base`, `max_quote` | stats, claimer, pool_authority, config, pool, the vault's base and quote accounts, the pool's vaults, the mints, two token programs, DBC event authority, DBC program, the program's own event authority and the program (17) | the curve fee of one pool into the vault (CPI `claim_trading_fee`); sets the vault flag of that currency |
| `crank_claim_lp` | — | stats, claimer, vault_quote_account, pool_authority, pool, position, the vault's two token accounts, the pool's two vaults, two mints, position NFT account, two token programs, DAMM event authority, DAMM program, the program's own event authority and the program (19) | our permanently locked DAMM v2 position's fee into the vault (CPI `claim_position_fee`) |
| `crank_claim_creation_fee` | — | stats, claimer, config, pool, vault_quote_account, DBC event authority, DBC program, quote token program, the program's own event authority and the program (10) | the 0.05 SOL pool-creation fee, less Meteora's 10%, into the vault's WSOL account (CPI `claim_partner_pool_creation_fee` + `sync_native`) |
| `crank_burn_quoted` | `spend` (lamports), `max_delivery` (NIPPIN) | payer, stats, history, vault_authority, nippin_mint, the caller's NIPPIN account, the vault's base and quote accounts, the caller's WSOL account, pump_pool + its two accounts, Raydium's SOL and USDC vaults as the reference, two token programs, then the event-CPI pair (18) | prices `spend` through the high-water mark, the allowance and the ramp; the caller delivers that much NIPPIN (never more than `max_delivery`; **0 = no cap** — the app always sets one), the program burns it and pays the SOL out; the clock reset, the flag from what is left |
| `crank_burn_quoted_usdc` | `spend` (USDC), `max_delivery` | the same, the caller's and the vault's USDC accounts in place of the WSOL ones (18) | the same for the vault's USDC, converted to lamports through the SOL/USDC reference pool (the allowance is shared, in lamports) |
| `star_token` | `stars` (1–10), `max_nippin` (0 = no cap) | payer, stats, history, token_mint, token_stars, the buyer's NIPPIN account, pot, pump_pool + its two accounts, the reference vaults, base token program, system_program, then the event-CPI pair (16) | takes $10 of the buyer's own NIPPIN per star at the hour's price INTO THE POT, counts the stars on the token for ever and adds their lamports to the token's decayed weight for Trending; touches the clock after the sample |
| `reward_trade` | — | payer, stats, history, vault_authority, pot, the trader's NIPPIN associated account, pump_pool + its two accounts, the reference vaults, base token program, the instructions sysvar, launch_pool (the traded token's DBC pool), then the event-CPI pair (16) | Bound to the trade. Must be a top-level instruction, one per transaction; finds the signer's Meteora swap of the token `launch_pool` names (on the curve, or in the DAMM pool the migration created) and the signer's app-fee transfer to the pinned fee wallet in the trade's currency, counts the transfer up to 0.45% of the swap's quote amount, pays that worth in NIPPIN — the fewest that any of the hour's recorded readings or the live one gives — out of the pot (a USDC fee at the hour's fewest lamports per USDC); whatever the vault's state it pays what it can — nothing with fewer than thirty recorded minutes, a paused pool, an empty reference or an empty pot — and succeeds, so the trade lands (it fails on a pump pool under its minimum reserves, and when a rebate above zero finds no NIPPIN account of the signer); records the reading and touches the clock like every writer when the pool can be read |

Every CPI target is pinned: the DBC program, DAMM v2, the two token
programs. The money program knows nothing of the registry — the app
calls both.

## Accounts

| account | seeds | size | holds |
|---|---|---|---|
| `Stats` | `["stats"]` | 1,024 (344 used) | the counters, the allowance ring, the clock, the flags, the pot's counters — layout below |
| `PriceHistory` | `["history"]` | 2,473 | sixty `PriceSample`s (minute i64, reserve_quote u64, reserve_base u64, ref_sol u64, ref_usdc u64), one slot per minute of the hour; a slot is written only by a reading of its own minute, within a minute only a higher rate replaces the pool pair and only a higher lamports-per-USDC pair replaces the reference pair; (0, 0) for a reference below its minimums |
| `TokenStars` | `["stars", mint]` | 73 + 16 slack (89) | the star count of one token mint and when it was last starred; its decayed weight for Trending (`score`, lamports) and the time it was brought to (`score_unix`) |
| pot | `["pot"]` | 165 | The rewards pot — a NIPPIN (Token-2022) token account owned by the vault authority; filled by the stars and by plain transfers, emptied only by rebates |
| vault authority | `["vault"]` | — | owns the vault's NIPPIN, WSOL and USDC token accounts (associated accounts of the PDA) and the pot; signs burn, payout and rebate |
| claimer | `["claimer"]` | — | the configs' feeClaimer and the DAMM position owner; signs the three claims |

`Stats`, byte offsets (the app reads them in `lib/burn.ts`, pinned by
`the_stats_account_is_a_kilobyte_with_the_fields_where_the_app_expects_them`):
8 bump · 9 version · 10 schema · 11 vault_bump · 12 claimer_bump ·
13 vault_sol_funded · 14 vault_usdc_funded · 15 pot_bump ·
16 total_sol_claimed · 24 total_usdc_claimed · 32 total_nippin_burned ·
40 burn_count · 48 last_burn_unix · 56 burn_count_sol ·
64 burn_count_usdc · 72 burn_nippin_sol · 80 burn_nippin_usdc ·
88 burn_paid_sol · 96 burn_paid_usdc · 104 star_count ·
112 star_nippin_paid · 120 last_star_unix · 128 claimed_curve_sol ·
136 claimed_curve_usdc · 144 claimed_lp_sol · 152 claimed_lp_usdc ·
160 claimed_creation_sol · 168 claim_count · 176 last_claim_unix ·
184 allowance_head · 192 allowance_buckets[13] · 296 allowance_base ·
304 allowance_base_unix · 312 ramp_open_since · 320 pot_rebate_nippin ·
328 reward_count · 336 last_reward_unix (to 344). SOL and USDC are two
counters, never added. `star_nippin_paid` (112) counts what the stars
paid into the pot; `total_nippin_burned` (32) counts the burns alone.

## The pricing, in order

1. **The reading.** The pump pool's base reserve and its quote reserve
   as pump prices it (the quote vault plus `virtual_quote_reserves`, read
   at offset 245 of the pool account; refused above a 2% correction).
2. **The floor against the hour.** For the spend at hand, the floor is
   `base × spend / (quote + spend)` over each recorded (quote, base) pair
   of the last sixty minutes and the live reading; the **highest** wins.
   Fewer than 30 recorded minutes: refused.
3. **The allowance.** The lamports paid out in the last 60–65 minutes (a
   ring of thirteen five-minute buckets) plus this spend may not exceed
   2% of the base; the base follows the hour's smallest reading down at
   once and rises at most 5% per hour. A USDC spend counts in lamports
   through the reference.
4. **The discount.** `ramp_touch` reads the clock; the discount is 1% a
   minute to 5% (five minutes), then 0.15% a minute to 50% (18,300 s).
   The floor is lowered by it: the caller delivers `floor × (1 −
   discount)`. A refused burn leaves the clock as it was; a burn resets
   it (closed, or restarted at the burn when a burn is still possible).
5. **The cap.** The caller's `max_delivery` bounds the NIPPIN taken — a
   value of 0 means NO cap (and so does `max_nippin` = 0 on a star): the
   app always sends a cap, a caller who builds the instruction from this
   page has to do the same; if the floor has moved above it since the
   quote, nothing is taken (`DeliveryAboveMax`). Between the quote and
   the send the delivery can move either way: down by the seconds the
   clock runs on or when the hour's best slot ages out, UP when another
   burn lands first (it resets the clock to 0 bps) or when a dumped
   reading raises the hour's mark — that is what the cap is for, and the
   app always sets one (`components/BurnPanel.tsx`).

The constants: `MIN_HISTORY_COVERAGE` 30 of `HISTORY_BUCKETS` 60;
`ALLOWANCE_BPS` 200, `ALLOWANCE_BUCKETS` 13 × 300 s,
`ALLOWANCE_BASE_RISE_BPS_PER_HOUR` 500; `RAMP_FAST_BPS_PER_MINUTE` 100
to `RAMP_FAST_TOP_BPS` 500 at 300 s, `RAMP_SLOW_BPS_PER_MINUTE` 15 to
`RAMP_MAX_BPS` 5,000 at `RAMP_FULL_SECONDS` 18,300; `MIN_BURN_LAMPORTS`
0.02 SOL, `MIN_BURN_USDC` 2 USDC; `MIN_POOL_QUOTE_RESERVE` 1 SOL,
`MIN_POOL_BASE_RESERVE` 1M NIPPIN; the reference pool must hold 1,000
SOL and 1,000,000 USDC; `STAR_PRICE_USDC` $10,
`MAX_STARS_PER_INSTRUCTION` 10; `MAX_VIRTUAL_CORRECTION_BPS` 200;
`REBATE_BPS_OF_FEE_TRANSFER` 10,000 (the rebate is the counted app-fee
transfer's worth, one to one); `APP_FEE_BPS` 45 (the counted transfer is
at most this share of the swap's quote amount — the app's rate, pinned
to it by `stress6`); `METEORA_SWAP_DISCRIMINATOR` sha256("global:swap")
and `DBC_VIRTUAL_POOL_DISCRIMINATOR` (the two Meteora shapes the trade
check reads); `HALF_LIFE_SECONDS` 86,400 and `DECAY_Q32`, the registry's
table copied so the stars' weight fades as the meter does.

## What is pinned, and why

| constant | value | why pinned |
|---|---|---|
| `NIPPIN_MINT` | `8iQbSoL1…pump` (Token-2022; MetadataPointer and TokenMetadata only, no transfer fee or hook, authorities empty) | the token that is burned |
| `PUMP_POOL` | `G1yjUPKs…` with its two token accounts | the price source; its layout read by offset (quote vault at 171, `virtual_quote_reserves` i128 at 245), checked against the pump-swap SDK's IDL and a live read |
| `CONFIG_SOL`, `CONFIG_USDC` | compiled from `NIPPIN_CONFIG_SOL` / `NIPPIN_CONFIG_USDC` at build time (an SBF build fails without them) | only our two configs' curve and creation fees are claimed (`crank_claim`, `crank_claim_creation_fee`); a stranger's config naming our claimer cannot carry a third currency into the vault's statistics. `crank_claim_lp` is not tied to the configs — a migrated pool does not record which one it came from — and takes any DAMM v2 position the claimer holds, which can only bring money in |
| `RAYDIUM_SOL_VAULT`, `RAYDIUM_USDC_VAULT` | the SOL/USDC reference pool's vaults | the USDC burn's exchange rate — read only, no oracle |
| `DBC_PROGRAM`, `DAMM_V2_PROGRAM`, the two token programs | — | every CPI target; a claim may only pay into an account of a token program that carries the vault PDA where a token account has its owner (`NotVaultOwned` — the kind of account is not read; anything but a token account there makes Meteora's transfer fail); the program reads both Meteora programs' `swap` instructions off the transaction for the trade check |
| `APP_FEE_WALLET` | compiled from `NIPPIN_APP_FEE_WALLET` at build time | the address the rebate's fee transfer must reach — not a parameter, so nobody can point the rebate at a wallet of their own |
| `DAMM_MIGRATION_CONFIG` | compiled from `NIPPIN_DAMM_MIGRATION_CONFIG` at build time | the DAMM v2 pool a trade must be in to earn the rebate derives from it: `["pool", config, max(mints), min(mints)]`, a PDA only the DBC migration can create (its `pool_creator_authority` is the DBC program's) |

Verified against source and mainnet, not assumed: DBC
`claim_trading_fee` (14 accounts; the fee claimer signs, the receivers
are unconstrained, the base transfer is skipped at 0 — so the first
claim of a token needs no new account), DBC
`claim_partner_pool_creation_fee` (six accounts; run against the real
program on a local validator: 90% of the fee the pool paid arrived,
Meteora keeps 10%), DAMM v2 `claim_position_fee` (15 accounts, the owner
at index 10), the pump pool's `virtual_quote_reserves` (an i128 at
offset 245, read on the NIPPIN pool).

## Errors (codes from 7000)

`BelowMinimum` 7000 · `WrongMint` 7001 · `EmptyPool` 7002 · `PoolTooThin`
7003 · `MathOverflow` 7004 · `DeliveredTooLittle` 7005 ·
`WrongReserveAccount` 7006 · `BadTokenAccount` 7007 · `SpendOutOfRange`
7008 · `WrongTokenProgram` 7009 · `PriceHistoryTooThin` 7010 ·
`DeliveryAboveMax` 7011 · `StarCountOutOfRange` 7012 · `NotAMint` 7013 ·
`UnknownConfig` 7014 · `AllowanceExhausted` 7015 · `PumpPoolUnexpected`
7016 · `NotVaultOwned` 7017 · `NoFeeTransfer` 7018 · `RewardTwice` 7019 ·
`WrongPot` 7020 · `RewardNotTopLevel` 7021 · `NoTrade` 7022. The
registry's start at 7500; Meteora's at 6000 — a failed CPI is never
mistaken for ours.

## Events

`Burned` (caller, quote_mint, spend, nippin_burned, unix, discount_bps),
`Claimed` (source, quote_mint, gained, kind: curve 0 / LP 1 / creation
2, unix), `Starred` (mint, buyer, stars, nippin_paid (the NIPPIN paid
into the pot), total_stars, unix), `Rewarded` (trader, fee_lamports,
nippin, unix). The rehearsal and the adversarial run read them off the
confirmed transaction to prove what it did; no page of the app reads
them, and nothing decides by them.

## The threat model

- A pumped price: the high-water mark takes the hour's best reading, the
  allowance bounds the payout to 2% of the damped base — the held pump
  is bounded at ≈ 2.1% of the damped base per silent hour, at any fee.
- A pushed-out hour: slots are per minute, and within its minute a
  reading replaces a slot only with a higher NIPPIN-per-SOL rate; sixty
  cheap transactions cannot evict an honest hour.
- A thin hour: the burn fails closed (`PriceHistoryTooThin`), never back
  to the live reading; the app records with every transaction, anyone may
  record. The rebate pays nothing in a thin hour and lets the trade land
  — a rider must never fail a trade for the vault's state.
- A rebate without a trade, or more rebate than the trade:
  `reward_trade` reads the signer's Meteora swap of a launchpad token
  out of the transaction and counts the fee transfer only up to 0.45% of
  it — a bare transfer earns nothing (`NoTrade`), a tenfold transfer
  earns the cap; a `reward_trade` reached by CPI is refused
  (`RewardNotTopLevel`) — a wrapper program could otherwise drain the
  whole pot with one fee transfer. By the PRICE the rebate can be raised
  only by a move that stands in EVERY recorded minute: a minute keeps
  its highest NIPPIN-per-SOL reading and the rebate is the fewest NIPPIN
  over the hour's minutes, so a dump that stands in the pump pool once
  in every recorded minute raises it — × 1.41 with 5.8% of the supply
  dumped, × 3.97 with 30.3% (the incident playbook, "The pot against
  NIPPIN's holders", has the cost and the rule that follows). For a USDC
  fee the reference works the same way (a minute keeps its highest
  lamports-per-USDC pair, the rebate converts at the hour's lowest):
  raising it needs Raydium's SOL/USDC pool moved in every recorded
  minute.
- A stranger's lamport at the pot's address before `initialize`: topped
  up, allocated and assigned instead of refused for ever.
- A griefer raising the floor: one transaction — NIPPIN sold into the
  pump pool, a minimum burn, the NIPPIN bought back — records the dumped
  reading with the burn's own sample. For the sixty minutes it stays in
  the hour every burn's floor stands above the market; the allowance
  base drops at once to the dumped reserve and rises again by at most 5%
  per burn and per hour; and the burn in it resets the clock, so the
  discount starts again from zero. Repeated every hour, the discount
  never passes the 13.25% of one hour while the floor stays raised: the
  burn stays uneconomic for as long as the griefer pays — pump's fee on
  the two legs of the dump and the minimum burn, by hand arithmetic on
  the measured pool between half a SOL and three SOL a day for a floor
  raised 15 to 19%. Nothing is taken: the fees wait in the vault. Where
  the dumped minute leaves room for a minimum burn and nobody burns, the
  clock runs on and the first burn after the stretch carries its
  discount (see "What this does not close" above).
- A moved pool: a boosted pool, a changed layout, a drained pool — the
  burn pauses (`PumpPoolUnexpected`, the minimum reserves).
- A hostile Meteora upgrade with the claimer's signature: can deposit
  into the vault, never withdraw.
- A junk DAMM position gifted to the claimer: fees are not lost; the app
  claims the claimer-owned positions the migration transaction created
  and nothing gifted later.
- **The USDC reference (the hour's mark).** The USDC burn and the stars
  convert dollars into lamports through Raydium's SOL/USDC vaults, read
  in the same transaction. **The reference has the same guard the pump
  pool has:** every writer (`initialize`, `record_price`, both burns,
  the stars, the rebate) records the (SOL, USDC) pair it saw into this
  minute's slot — within a minute only a pair with MORE lamports per
  USDC replaces, (0, 0) never — and the USDC burn and the stars convert
  through the hour's best pair, live one included (`record_reference`,
  `reference_mark`, `usdc_to_lamports_against_hour`). A reference moved
  inside one transaction can only raise what a USDC spend is worth,
  never lower it; to lower it the attacker has to hold the deepest
  SOL/USDC pool on Solana moved for a whole hour, which the Raydium fees
  alone make a loss. The price of the guard: an honest hour in which SOL
  rises against USDC converts a USDC spend at the hour's best pair, so
  the caller over-delivers NIPPIN by the hour's move (a few per cent;
  the same direction the pump pool's own mark errs in). A reference
  below its minimums records nothing and never blocks the SOL side
  (`read_reference_or_zero`); the USDC burn and the stars still refuse
  it (`PoolTooThin`). Only a low balance is tolerated: were either
  Raydium vault to stop being a token account, the read fails
  (`BadTokenAccount`) and with it `record_price`, `initialize`, both
  burns, the stars and a rebate over a readable pool. Tests:
  `a_reference_moved_inside_the_transaction_lowers_the_live_conversion_but_not_the_hours`
  and the reference tests beside it; the mirror replays the program's
  own slots and queries (`tests/stress6-burn.mts` 3h). The playbook's
  daily look still keeps the vault's USDC balance in view.
- A hostile upgrade of this program: the smart-contract multisig (2-of-3).
- A lying RPC: the app's two-endpoint rule (`docs/app.md`) covers the
  RESULT of a transaction — confirmed, failed and expired are two
  endpoints' word — and the lookup table is pinned by its content hash
  in the build, so no endpoint has a say about it. The price a quote is
  computed from and the simulation are one endpoint's word (the second
  built-in endpoint was measured up to 25 slots — ten seconds — behind
  the first): the endpoint a user reads through can set the minimum
  their trade carries, take a rider off it, and show whatever it likes.
  The chain time stays bounded by the browser's clock. The program
  trusts only the chain.
- One write lock: every instruction writes `Stats` and six of the nine
  write the history, so the app trades of all tokens share those two
  accounts' write budget per block and one local fee market, and anyone
  can spend that budget with `record_price`. A trade is not stopped by
  it — its riders are optional — but throughput and priority fees are
  coupled across the whole platform.

## The test map

- **Unit tests in `src/tests.rs` (89):** the pump pool bytes and their
  refusal; the ramp's shape and the two-state clock (opens at the first
  touch that finds a burn possible, an exhausted allowance closes it, a
  burn resets it and a refused one does not, an empty vault closes it,
  one clock for both currencies, a star touches it, the clock against an
  oracle asked once a minute on dense random histories); the floor
  (higher discount always lower, full discount refused, empty reserves,
  overflow, the minimums); USDC conversion; the hour (sixty slots, a
  pumped reading cannot lower the mark, within a minute the higher rate
  stays, rate order is floor order on one curve, coverage, below thirty
  nobody burns, the griefer, the delivery cap); the allowance (2% of the
  smallest reserve, the base's 5%, the ring's thirteen buckets,
  bookings, the crossing burn, USDC in lamports, a dumped hour lowers
  it, the held pump by fee); the stars; the pot's seven (the decay table
  is the registry's, a star's weight adds and fades while the count
  never does, a payout rounds down where the floor rounds up, the rebate
  is the fewest NIPPIN of the hour and the live reading (a pump lowers
  it, a dump of the live reading alone cannot raise it), below thirty
  slots nobody is rewarded (zero and no error), the rebate is worth at
  most the app fee, the score table for the mirror); the trade binding's
  ten (the fee transfers counted per currency and only the signer's to
  the wallet, the fee wallet's self-transfer worth nothing, the
  top-level rule against the CPI wrapper, a launch pool is a DBC pool of
  one of the two configs, curve trades told apart by the quote account —
  buy by `amount_in`, sell by `minimum_amount_out` — and refused for
  another payer, pool, config, mint or shape, pool trades needing the
  migrated launch pool and the derived DAMM pool, the cap rounded down,
  the low mark the fewest lamports per USDC, `create_pot`'s path for a
  pre-funded address (the shape of its source; the rehearsal runs it),
  the bare transfer worth nothing, the rebate and cap tables for the
  mirror); four more (another program's instruction carrying our reward
  discriminator is not a top-level reward, `top_level_instructions`
  reads the sysvar as the runtime's own serializer writes it, the DAMM
  pool address is the cp-amm SDK's, and a pump pool under its minimums
  reads and `record_sample` refuses it); the layouts (Stats,
  PriceHistory, TokenStars), the configs, the PDAs, the vault-owned
  receiver, the error offset; the clock (a dumped reading that leaves
  less than a minimum closes it; the lazy ring equals the advanced ring
  at every later time over 3,000 random rings; the clock never says yes
  where the burn would refuse, over random states) and reference mark (a
  pair moved inside the transaction lowers the live conversion but not
  the hour's; within a minute the higher pair stays, (0, 0) never
  writes, a dried-up reference leaves the slot). `emit_*` tests and
  `tables_for_the_mirror` print the tables the app's mirror is checked
  against.
- **Property tests
  (`burn-program/programs/nippin-burn/tests/properties.rs`, 13 — six
  over 50,000 inputs each, the history and allowance properties over
  2,000 to 100,000 steps, one pinned exception, and the table the
  differential test reads):** more spend never owes less, more discount
  never owes more, the ceilings overshoot by at most one unit, USDC
  rounding, a recording touches only its minute and never lowers
  coverage or the mark (with the one exception pinned), no sixty-minute
  window pays more than the allowance, the base never rises faster than
  5% an hour.
- **The app's mirror:** `tests/stress6-burn.mts` replays the program's
  emitted tables row for row (floor 8, USDC 6, history 12, allowance 9,
  stars 8 rows, and the ramp's clock-and-burns replay of 139; the clock
  rows, reference slots and queries) and pins the builders' account lists
  field by field against the Rust structs; `tests/differential.mts`
  compares the two on 3,002 random cases: the 1,501 of a fixed table, and
  1,501 from a seed drawn at each run (printed; `NIPPIN_DIFF_SEED=<seed>`
  repeats them). Its counter-test runs the same comparison on a row
  spoilt by one raw unit and must see exactly that row.
- **On the chain:** `rehearsal/rehearsal.mts` — every instruction of
  this program executed on a local validator carrying mainnet copies,
  the DAMM v2 claim included; the pot created by `initialize` over a
  stranger's pre-funded address (the `init` phase), the stars paying
  into it (the `stars` phase), and in the `rewards` phase a trade whose
  rider is paid out of it in the migrated pool — and on the curve, on a
  sell, on a fee paid in USDC and through a USDC token's graduation,
  each rebate compared to the unit with the app's mirror (the USDC
  conversion, `usdcToLamportsAgainstHourLow`, among them) — a second
  reward, a reward without a trade, a bare fee transfer with a reward,
  someone else's launch pool, a trade without its fee all refused, a
  tenfold fee paying the cap, the hostile CPI wrapper
  (`rehearsal/attack-wrapper`) refused; the thin-hour trades of the
  `trade` phase carrying the reward and paying nothing.
  `rehearsal/attack.mts`'s section 8 bends seven accounts of the reward
  and the trade around it.

```bash
npm run burn:test          # 89 unit + 13 property
npm run stress:burn        # the mirror against the program's tables
npm run test:differential  # 3,002 random cases (1,501 fixed, 1,501 from a fresh seed), 0 differ
```
