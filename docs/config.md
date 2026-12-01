# The two configs — the values as set, field by field

What `scripts/build.mjs` builds and `scripts/create-configs.mjs` writes
on chain, once, for ever; `scripts/config-readback.mjs` reads 27 fields
back, names the ten irreversible ones and compares the curve and the
supply with what was sent (eighteen checks: the graduation threshold,
the start price, the curve's points, the migration fee option, the
vesting, the fixed token supply — and the fields sent as "none", the
migration price, the two halves of the supply and their sum, the
config's version and two flags). The launch day's steps:
`launch-checklist.md`, step 3.

## The values as set

Curve and migrated pool carry **the same fee and the same split** — with
one addition: the curve starts with an **anti-sniper ramp**. The first
seconds after a pool opens cost 10%, falling in a straight line to 0.90%
at 180 seconds, and 0.90% from then on. The migrated pool is flat 0.90%
from the start.

| | curve, first 180 s | curve, after | LP (after migration) |
|---|---|---|---|
| total fee | **10% → 0.90%**, 20 steps of 9 s | 0.90% | 0.90% flat |
| Meteora (20%) | 2.000% → 0.180% | 0.180% | 0.180% |
| creator | 5.600% → 0.504% | 0.504% | 0.504% of volume through the locked liquidity — the whole pool's until someone adds liquidity, then pro rata (below) |
| platform (burned) | 2.400% → 0.216% | 0.216% | 0.216% |

The ramp changes the total, never the shares: there is no separate pot
for the sniper surcharge, it is split 20/56/24 like every other fee.

**In the pool the shares are shares of liquidity, not of volume.** On the
curve the 0.504% and 0.216% are exact: the config splits every trade's
fee. In the DAMM v2 pool the 0.9% LP fee (less Meteora's 20%) is
distributed to every position pro rata to its liquidity; the migration
creates two permanently locked positions — the creator's 70% and the
platform's 30% of the migrated liquidity — and nothing else, so at
migration the creator's position earns 0.504% of volume and the vault's
0.216%. Anyone may add liquidity to a DAMM v2 pool (`create_position` has
no whitelist): with added liquidity equal to the locked, the creator's
share of volume is 0.252% and the vault's 0.108%, and trades on any other
venue of the token pay the pool nothing. Proven against the real program
(the rehearsal's `trade` phase shows the ramp's fee again on its first
buys): a buy one second after creation paid exactly 10.0000%, a buy
eleven seconds in 9.5450%, a buy and a sell after 180 seconds 0.9000%,
Meteora/creator/partner 20.00/56.00/24.00 at every one of them. Why
exactly twenty steps, and why `enableFirstSwapWithMinFee` must stay off,
is in `scripts/build.mjs`.

| | |
|---|---|
| app fee | **0.45%** to the platform, a separate transfer — **not burned**; on every curve and pool trade, NIPPIN swap and star purchase through the app (a trade of a launched token gets it back in NIPPIN out of the rewards pot while the pot pays — `program.md`); on buys on top of the amount typed, on sells taken out of the proceeds |
| compounding | off — the creator keeps the full claimable share |
| launch fee | **0.05 SOL**, charged by the DBC program; Meteora keeps 10%, the rest is burned |
| migration fee | none of ours — Meteora's program keeps 0.2% of the liquidity a graduation moves (see "What is not in the config") |
| threshold | 85 SOL / 10,000 USDC |
| dev buy | not offered — house rule, not enforceable |
| metadata | Arweave, content-addressed and immutable |
| liquidity | permanently locked, 70% creator / 30% platform |
| token authority | immutable |
| `feeClaimer`, both configs | the money program's **claimer PDA** (`["claimer"]`; the vault PDA's token accounts receive) — claim, burn, nothing else |
| `leftoverReceiver` | incinerator, off-curve — unownable |
| discount on the burn | **a ramp on the time a burn has been possible** (`program.md`) — 1% per minute to 5%, then 0.15% per minute to 50% after about five hours; one clock for both currencies, reset by every burn, advancing only while a burn was possible (covered hour, allowance not exhausted, a funded vault); the "Discount now" tile shows the current discount; the caller names the amount in NIPPIN and a slippage of 1–5% (`max_delivery`). |
| burn minimum | 0.02 SOL / 2 USDC |
| burn cap | none per burn — "max now" = min(vault, this hour's allowance: 2% of the hour's low through the damped base) |
| USDC price source | Raydium's SOL/USDC pool, read only, no oracle |

> Meteora takes **20% in the migrated pool as well**, so only 0.72%
> reaches the position, not 0.90%. Evidenced three times over —
> Meteora's documentation ("Protocol Revenues": DAMM v2 *standard and
> launch pools* 20% / 80%), `PROTOCOL_FEE_PERCENT = 20` in the
> program, and three real migrated pools from `Customizable` configs
> (`DgeF6Hzc…`, `76HK3iJ9…`, `39Y2P2V2…`) with 19.74 to 20.00%
> actually handed over.

## The config, field by field

Every value below is read out of the config `scripts/build.mjs` builds,
with the enum names resolved through the SDK. Nothing here is transcribed
from documentation.

To recompute it:

```bash
NIPPIN_BURN_PROGRAM=<the money program's id> npm run validate
```

That checks 101 values: two addresses, the leftover and 49 per quote
currency (`scripts/verify.mjs`, counted from its output), and finally
compares what the app displays against the config (20 values: the app's
own figures, read from its module — the five rates it prints among
them).

| | |
|---|---|
| account size on chain | 1,048 bytes |
| fields of the on-chain account | 47 — three of them padding, three the addresses of the next section |
| fields `config-readback.mjs` reads back and compares (`create-configs.mjs`, the rehearsal) | 27 |

This listing is a copy and can go stale. If `scripts/build.mjs` changes,
`npm run validate` is the live source, not this table.

### The three addresses

These are not in the config body — they are handed to `createConfig` when
it is created. On chain they sit in the account's first 104 bytes.

| field | offset | value | what it means |
|---|---|---|---|
| `quoteMint` | 8 | SOL or USDC | What is traded against. Also decides which currency the graduation threshold counts in. |
| `feeClaimer` | 40 | both: the money program's **claimer PDA** (`["claimer"]`; the vault PDA's token accounts receive) | Who may claim the partner share — which is the platform's entire on-chain income, trading fees and creation fee alike. Has to be able to sign; a PDA satisfies that through `invoke_signed`, which is what makes the burn possible. Without `NIPPIN_BURN_PROGRAM`, `scripts/build.mjs` warns that neither config can be created and `scripts/create-configs.mjs` refuses to run. |
| `leftoverReceiver` | 72 | `1nc1nerator1111…` | Where rounding dust goes. Not on the ed25519 curve, so no private key for it can exist. Receives zero tokens in practice, because `LEFTOVER = 0`. |

`scripts/create-configs.mjs` reads the three back by name and refuses
anything else.

### Curve fees

| field | value | what it means |
|---|---|---|
| `poolFees.baseFee.cliffFeeNumerator` | 100,000,000 | The fee at activation. The denominator is fixed at 1e9, so 100,000,000 / 1,000,000,000 = 10%. The program allows 2,500,000 to 990,000,000 (25 bps to 99%). |
| `poolFees.baseFee.baseFeeMode` | 0 = `FeeSchedulerLinear` | A straight line: the fee is cliff − step × thirdFactor, with step = seconds since activation ÷ secondFactor, capped at firstFactor. |
| `poolFees.baseFee.firstFactor` | 20 | Number of steps. After the twentieth the fee stops falling. |
| `poolFees.baseFee.secondFactor` | 9 | Seconds per step (seconds because `activationType` is Timestamp). 20 × 9 = 180. |
| `poolFees.baseFee.thirdFactor` | 4,550,000 | Drop per step: 0.455%. 100,000,000 − 20 × 4,550,000 = 9,000,000 = exactly 0.90%. |
| `poolFees.dynamicFee` | `null` | Volatility surcharge, off. With it on, a trader would pay more than 0.90% when the price moves. |
| `collectFeeMode` | 0 = `QuoteToken` | Which currency the fee is taken in. Always SOL or USDC, never the launched token — so the creator earns SOL, not their own token. |
| `enableFirstSwapWithMinFee` | `false` | The first buy pays the normal rate, not a reduced one. |

The three factors are what makes the ramp: 10% for the first nine
seconds, 9.545% for the next nine, and so on down to exactly 0.90% at
180 seconds — exact because 20 divides both 180 and the numerator
distance 91,000,000, which only 1, 2, 4, 5, 10 and 20 do (both
divisions floor; sixty steps would end at 0.900004% for ever).
`tests/stress2-curve.mjs` measures the schedule through the SDK at 0, 8,
9, 18, 90, 179, 180, 181, 3600 seconds and a month, buys and sells; and
every rehearsal's `trade` phase shows the ramp's fee again on its first
buys (between 9% and 10% in a pool's first seconds). From 180 seconds on
the trader pays exactly 0.90% at every point, at the first lamport as at
the threshold — `tests/stress2-curve.mjs` measured 0.9000% across 201
buys on a pool activated long ago.

### Who gets the fee

Meteora takes 20% off the top first. That is `PROTOCOL_FEE_PERCENT` in
the program — a constant, not a config field, not adjustable, and it
applies in both phases. The config splits what is left; the table above
has the amounts. Two different fields set the 70/30 key, depending on the
phase:

| field | value | applies to |
|---|---|---|
| `creatorTradingFeePercentage` | 70 | the curve |
| `creatorPermanentLockedLiquidityPercentage` | 70 | the locked LP position |
| `partnerPermanentLockedLiquidityPercentage` | 30 | the same position, counterpart |

The platform's 0.216% is technically the **partner** share, claimed on
the curve with `claim_trading_fee` (the money program's `crank_claim`)
and through the partner half of the LP position afterwards
(`crank_claim_lp`) — both ride on every trade and pay the vault
(`docs/program.md`).

### Token and supply

| field | value | what it means |
|---|---|---|
| `tokenType` | 0 = `SPLToken` | Classic SPL, not Token-2022. A transfer fee and a transfer hook are therefore technically impossible, not merely switched off. |
| `tokenDecimal` | 6 | Six decimals. The raw unit is a millionth of a token. |
| `tokenUpdateAuthority` | 1 = `Immutable` | Name, symbol and metadata URI cannot be changed after the launch — by anyone, us included. |
| `tokenSupply.preMigrationTokenSupply` | 1,000,000,000,000,000 raw | One billion tokens. |
| `tokenSupply.postMigrationTokenSupply` | 1,000,000,000,000,000 raw | The same value. The difference is zero, so nothing is burned at migration. |

The supply splits in two at launch. For the configs as built, the SDK's
own functions give these figures over what is sent, and the read-back
holds the stored ones against them:

```
SOL    swapBaseAmount          799,999,997.742128 tokens   sold on the curve
       migrationBaseThreshold  200,000,002.257872 tokens   into the pool
USDC   swapBaseAmount          799,999,993.414760 tokens   sold on the curve
       migrationBaseThreshold  200,000,006.585240 tokens   into the pool
sum, each                    1,000,000,000.000000 tokens   = exactly the supply
```

The remainder is exactly zero: the pool's share is sized through its
full-range liquidity, and 2.26 tokens (SOL) and 6.59 tokens (USDC) more
than 200 million go to the pool. That is why the `leftoverReceiver`
receives nothing although it is set.

Because the authority is `Immutable`, a mistake in the name is permanent
too. Hence the byte counter in the form rather than a character limit:
Metaplex allows 32 bytes for the name and 10 for the symbol, and a CJK
character takes three.

### The curve

| field | value (SOL config) | what it means |
|---|---|---|
| `sqrtStartPrice` | 95,072,343,099,127,843 | The start price, as a square root in Q64.64 fixed point. Price = (value / 2⁶⁴)², corrected for the decimals. Comes to 2.6563e-8 SOL per token. |
| `curve` | 1 point | The curve has exactly one segment, so it runs through in one piece rather than in steps. |
| `curve[0].sqrtPrice` | 380,289,371,323,205,464 | The end price at the threshold: 4.2500e-7 SOL per token. |
| `curve[0].liquidity` | 1.0141e+32 | The virtual liquidity that gives the curve its shape. Computed by the SDK from the other values, not set freely. |
| `migrationQuoteThreshold` | 85,000,000,000 | 85 SOL. The pool migrates when the curve reaches it. |
| `activationType` | 1 = `Timestamp` | The pool activates by wall-clock time, not by slot number. |

Three things follow from those numbers and are easy to get wrong.

**The price rises 16-fold**, from 2.6563e-8 to 4.2500e-7. The same in the
USDC config, from 3.1250e-6 to 5.0000e-5.

**The end price is not chosen freely.** The 200 million tokens that go
into the pool are worth exactly the threshold at the end price:
200,000,000 × 4.2500e-7 = 85.0 SOL. In USDC, 200,000,000 × 5.0000e-5 =
10,000. The pool starts covered — at that price, and 0.2% smaller than
these figures: Meteora's program keeps a fixed 0.2% of what a migration
moves, of the quote and of the tokens alike
(`PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS` 20 in its SDK; read on mainnet
from three migrated pools under configs with `migrationFeeOption` 6 and a
fee percentage of 0, as ours: 0.2000% of each side). That is 0.17 SOL and
about 400,000 tokens of a SOL token, 20 USDC and about 400,000 tokens of
a USDC token, to Meteora; the pool starts with 84.83 SOL (9,980 USDC) and
about 199.6 million tokens. The price is unchanged, the pool and both
locked positions are 0.2% smaller, and nobody pays it from a wallet.

**Graduation takes more than 85 SOL** — about 85.77 SOL gross, measured
with the 0.90% fee, because the fee comes off first and only the rest
flows into the curve. Buys inside the first 180 seconds pay more fee and
push the curve less, so a pool bought out in its first minutes graduates
a little more expensive than that. The market cap is then 425 SOL, a
billion tokens at the end price.

### Migration and the pool after it

| field | value | what it means |
|---|---|---|
| `migrationOption` | 1 = `MET_DAMM_V2` | The pool moves into Meteora's DAMM v2, not the older DAMM. |
| `migrationFeeOption` | 6 = `Customizable` | We set the LP rate ourselves. The alternatives are fixed presets (25, 30, 100, 200, 400, 600 bps) — only `Customizable` makes 90 bps possible at all. |
| `migrationFee.feePercentage` | 0 | No cut of OURS of the migrated liquidity (Meteora's own fixed 0.2% is no field of the config — "What is not in the config"). |
| `migrationFee.creatorFeePercentage` | 0 | The creator's share of that cut, so also zero. |
| `migratedPoolFee.poolFeeBps` | 90 | 0.90% fee in the migrated pool — the same rate as on the curve. |
| `migratedPoolFee.collectFeeMode` | 0 = `QuoteToken` | The LP fee arrives in SOL or USDC, not in the token. |
| `migratedPoolFee.dynamicFee` | 0 = `Disabled` | No volatility surcharge in the pool. |
| `compoundingFeeBps` | 0 | Nothing flows back into the pool. |
| `migratedPoolBaseFeeMode` | 0 | No fee schedule in the pool. |
| `migratedPoolMarketCapFeeSchedulerParams` | all four fields 0 | No schedule by market cap. That is the surface on which a platform could quietly raise the fee later — empty for us. |
| `poolCreationFee` | 50,000,000 | 0.05 SOL to create a pool, in lamports — a SOL amount in both configs, not in the quote currency. Charged by the program, so it applies to pools created without this frontend too. Meteora keeps 10%; the rest is claimed by the feeClaimer — the money program's claimer PDA on both configs — into the vault and burned. 61% of the pools ever created on this program were never traded. |

### Liquidity and vesting

Four fields split the migrated liquidity and have to sum to 100. The
difference between the two pairs is the one that matters: `Permanent`
means the capital can never be taken back out.

| field | value | what it means |
|---|---|---|
| `creatorPermanentLockedLiquidityPercentage` | 70 | 70% of the position belongs to the creator, permanently locked. |
| `partnerPermanentLockedLiquidityPercentage` | 30 | 30% belongs to the platform, also permanently locked. |
| `creatorLiquidityPercentage` | 0 | The creator's withdrawable share. Zero. |
| `partnerLiquidityPercentage` | 0 | The platform's withdrawable share. Zero. |

Those two zeros are the most important line here: **nobody can pull
liquidity out of the pool**, us included. Not because we promise it, but
because the program then does not allow it. 10,000 bps are locked; the
program demands at least 1,000.

The fees from the locked position keep flowing — the capital is locked,
not the earnings.

Three vesting structures exist and are zero throughout:

| structure | fields | value |
|---|---|---|
| `lockedVesting` | `amountPerPeriod`, `numberOfPeriod`, `frequency`, `cliffUnlockAmount`, `cliffDurationFromMigrationTime` | all 0 |
| `creatorLiquidityVestingInfo` | `vestingPercentage`, `bpsPerPeriod`, `numberOfPeriods`, `frequency`, `cliffDurationFromMigrationTime` | all 0 |
| `partnerLiquidityVestingInfo` | the same five | all 0 |

`lockedVesting` holds tokens back from the creator and releases them over
time; the other two do the same to the LP position. All zero means the
whole curve supply is tradeable from the first second, and nobody gets
anything unlocked later.

### The two quote configs

There is one config per quote currency. Recomputed, they differ in two
scalar fields and in the one curve point (and in the quote mint, one of
the three addresses) — everything else is identical:

| field | SOL | USDC |
|---|---|---|
| `migrationQuoteThreshold` | 85,000,000,000 = 85 SOL | 10,000,000,000 = 10,000 USDC |
| `sqrtStartPrice` | 95,072,343,099,127,843 | 32,609,544,831,759,054 |
| `curve[0].sqrtPrice` | 380,289,371,323,205,464 | 130,438,178,253,327,822 |
| `curve[0].liquidity` | 101,410,499,114,926,426,945,869,779,702,224 (1.0141e+32) | 34,783,514,296,328,165,318,017,769,454,091 (3.4784e+31) |

The readback compares all four with what was sent
(`scripts/config-readback.mjs`, "The curve and the supply, as sent").

### What is not in the config

Five things affect the user and appear in no config field.

| | where it lives | what it does |
|---|---|---|
| 0.45% app fee | `lib/constants.ts`, `APP_FEE_PCT` | A transfer of its own beside the swap, built in `lib/dbc.ts`. On a buy it is taken on the amount in, on a sell on the minimum out. The terms (`/terms`) name it where the trader rewards give it back; they have no section of their own on it. Without `NEXT_PUBLIC_APP_FEE_WALLET` it is skipped rather than sent somewhere wrong. |
| Meteora's 20% | `PROTOCOL_FEE_PERCENT` in the program | A constant, not a field. Not adjustable, and in force in both phases. |
| Meteora's 0.2% at the graduation | `PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS` in the program | A constant, not a field. Of the SOL or USDC and of the tokens a migration moves into the pool, 0.2% each stays with Meteora: 0.17 SOL (20 USDC) and about 400,000 tokens a token. `scripts/verify.mjs` prints it in every `npm run validate` ("pool receives 85 SOL minus Meteora's 0.2%"); the terms name it. |
| no dev buy | `scripts/build.mjs`, `DEV_BUY_ALLOWED = false` | A house rule of the frontend, not a rule of the chain. A script can call `createPoolWithFirstBuy` against the same config, and nothing protects against that: the token page shows what the wallet that paid for the launch holds, and a launcher can buy through another wallet. |
| who may launch | nothing | Pool creation is permissionless. Any stranger can create a pool from our config, so every limit in the frontend is bypassable. |

What the trader actually pays: 0.90% on the curve (10% falling to
0.90% in the first 180 seconds of a pool) plus 0.45% in the app — which
comes back in NIPPIN out of the rewards pot while the pot pays and the
hour is covered (bound to the trade, at most 0.45% of it).
