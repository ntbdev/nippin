/**
 * The buy-and-burn, as the app sees it.
 *
 * Three fees go to a PDA of the burn program instead of to a wallet: the
 * platform's share of the curve fee, its share in the migrated pool, and
 * the SOL fee for creating a pool. The only thing that program can do
 * with them is let somebody exchange NIPPIN against them below the hour's
 * best recorded rate — a discount that ramps with the time a burn has been
 * possible (below) — and burn that NIPPIN. Exactly those three are burned; the
 * app’s own 0.45% is NOT among them (it goes to the app fee wallet, and
 * the creator's share goes to the creator). This module is what the
 * pages use to read the state, to compute what the program will compute,
 * and to build the instructions.
 *
 * HOW IT WORKS
 * ============
 *   - CLAIMS RIDE ON EVERY TRADE. The app appends to each trade the claim
 *     of the pool that trade touches (`claimCurveFeeIx`), to the launch
 *     the creation-fee claim, to a DAMM v2 trade the position's claim. No
 *     claim needs a signer of its own; the claimer PDA signs inside.
 *   - THE BURN CLAIMS NOTHING and takes an EXPLICIT amount (`spend`),
 *     between the minimum and the vault's balance; zero is refused.
 *   - THE DISCOUNT RAMPS with the time a burn has been possible: 1% a
 *     minute to 5%, then 0.15% a minute to 50% — `rampDiscountBps`, the
 *     two-state clock `rampTouch`. No per-burn cap.
 *   - THE HOURLY ALLOWANCE: per rolling hour at most 2% of a BASE may be
 *     paid out; the base follows the hour's smallest recorded pool
 *     reserve down at once and rises at most 5% per hour. "Max now" is
 *     min(vault balance, allowance − paid in the window) — `maxNow`.
 *   - COVERAGE 30 of the last 60 minutes.
 *   - THE PUMP POOL IS PRICED AS PUMP PRICES: quote vault plus
 *     `virtual_quote_reserves`; beyond a 2% correction the program
 *     refuses and so does `burnState` (`pumpPaused`).
 *   - EVENTS ARE SELF-CPIs (`emit_cpi!`): every emitting instruction
 *     carries the program's event authority and the program itself as
 *     its last two accounts; `parseEventsFromInner` reads them back out
 *     of a transaction's inner instructions.
 *   - STATS IS 1,024 BYTES, with the counters by kind and the
 *     allowance ring — `decodeStats`.
 *   - ERROR CODES START AT 7000, so a failed CPI into DBC or DAMM (their
 *     codes from 6000) is never mistaken for ours — `burnErrorKey`.
 *
 * THE CLOCK AND THE REFERENCE MARK
 * ================================
 *   - THE CLOCK ASKS ON THE WOULD-BE BASE: `burnableAt` takes the hour's
 *     smallest reading under the stored base's cap (`hourMinQuote`), as
 *     the next burn would, so a dumped reading that leaves less than a
 *     minimum closes the clock at the next touch.
 *   - THE REFERENCE MARK: each minute's slot carries the SOL/USDC
 *     reference it saw (`PriceSample.refSol/refUsdc`, 40-byte slots,
 *     `PriceHistory` 2,473 bytes); every writer of the history carries
 *     the two Raydium vaults; the USDC burn and the stars convert their
 *     dollars through the hour's best pair, live one included —
 *     `recordReference`, `referenceMark`, `usdcToLamportsAgainstHour`,
 *     `usdcLamportsFor`.
 *
 * Everything here mirrors the program's arithmetic step for step in
 * integers (BN), and `tests/stress6-burn.mts` compares the two against the
 * tables the program's own tests print — a preview that rounded
 * differently would show a floor the chain then refuses.
 *
 * The payout arrives WRAPPED (the program pays WSOL, a PDA-signed SPL
 * transfer is all it does), so the SOL burn creates the caller's WSOL
 * account in front when they have none and ALWAYS closes it behind — the
 * caller sees one change: more SOL. A WSOL balance the caller held before
 * comes back as plain SOL with it.
 */
import {
    Connection, PublicKey, TransactionInstruction,
} from '@solana/web3.js'
import type { AccountInfo } from '@solana/web3.js'
import {
    createAssociatedTokenAccountIdempotentInstruction,
    createCloseAccountInstruction,
} from '@solana/spl-token'
import BN from 'bn.js'
// Straight from constants.ts, NOT from dbc.ts: dbc.ts imports this file
// for the vault address, and taking the connection from there would make
// that a cycle.
import { connection } from './constants.ts'
import type { Optional } from './tx.ts'

/** Empty until the program is deployed and the address is set. */
export const BURN_PROGRAM = process.env.NEXT_PUBLIC_BURN_PROGRAM ?? ''

export const NIPPIN_MINT = new PublicKey('8iQbSoL1v7KGJRHLqtn8Nj4wnFf6qegjBtQ11oK4pump')
export const WSOL_MINT = new PublicKey('So11111111111111111111111111111111111111112')
export const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
export const TOKEN_2022_PROGRAM = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
export const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
export const SYSTEM_PROGRAM = new PublicKey('11111111111111111111111111111111')

/** The one live NIPPIN market, and what the program prices against. */
export const PUMP_POOL = new PublicKey('G1yjUPKsytEy3ypAczD2hzsVyLPhGMHV6aECKBkF3N1k')
/** The pump AMM program — the pinned pool must be owned by it. */
export const PUMP_AMM_PROGRAM = new PublicKey('pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA')
/**
 * pump's `Pool` layout, the three fields the program reads (mirrors
 * PUMP_POOL_DISCRIMINATOR, PUMP_QUOTE_VAULT_OFFSET,
 * PUMP_VIRTUAL_QUOTE_OFFSET, PUMP_POOL_MIN_LEN, MAX_VIRTUAL_CORRECTION_BPS).
 */
export const PUMP_POOL_DISCRIMINATOR = Buffer.from([0xf1, 0x9a, 0x6d, 0x04, 0x11, 0xb1, 0x6d, 0xbc])
export const PUMP_QUOTE_VAULT_OFFSET = 171
export const PUMP_VIRTUAL_QUOTE_OFFSET = 245
export const PUMP_POOL_MIN_LEN = PUMP_VIRTUAL_QUOTE_OFFSET + 16
export const MAX_VIRTUAL_CORRECTION_BPS = 200

/**
 * The discount RAMP, mirrored (program: RAMP_*): the discount grows with
 * the time a burn has been possible — 1% per minute up to 5% after five
 * minutes, then 0.15% per minute up to 50% after five hours and five
 * minutes; every burn resets it. The clock runs only while a burn was
 * possible (thirty of the last sixty minutes recorded, the hour's
 * allowance not exhausted, a funded vault) and is one for SOL and USDC. It
 * is settled by every writer of the history (a `record_price`, a star, a
 * rebate) and every burn.
 */
export const RAMP_FAST_BPS_PER_MINUTE = 100
export const RAMP_FAST_SECONDS = 300
export const RAMP_FAST_TOP_BPS = 500
export const RAMP_SLOW_BPS_PER_MINUTE = 15
export const RAMP_MAX_BPS = 5_000
export const RAMP_FULL_SECONDS = 18_300

/** Mirrors `ramp_discount_bps`: integer arithmetic, rounded down to the basis point. */
export function rampDiscountBps(elapsedSeconds: number): number {
    const e = Math.max(0, Math.floor(elapsedSeconds))
    if (e <= RAMP_FAST_SECONDS) return Math.floor(e * RAMP_FAST_BPS_PER_MINUTE / 60)
    const slow = Math.floor((e - RAMP_FAST_SECONDS) * RAMP_SLOW_BPS_PER_MINUTE / 60)
    return Math.min(RAMP_FAST_TOP_BPS + slow, RAMP_MAX_BPS)
}

/** Seconds of burnable time until the ramp reaches `bps` (the inverse, rounded up); null above the maximum. */
export function rampSecondsFor(bps: number): number | null {
    if (bps > RAMP_MAX_BPS) return null
    if (bps <= RAMP_FAST_TOP_BPS) return Math.ceil(bps * 60 / RAMP_FAST_BPS_PER_MINUTE)
    return RAMP_FAST_SECONDS + Math.ceil((bps - RAMP_FAST_TOP_BPS) * 60 / RAMP_SLOW_BPS_PER_MINUTE)
}

/** Mirrors MIN_POOL_QUOTE_RESERVE. Below this the program refuses. */
export const MIN_POOL_QUOTE_RESERVE = new BN(1_000_000_000)
/** Mirrors MIN_POOL_BASE_RESERVE. */
export const MIN_POOL_BASE_RESERVE = new BN('1000000000000')
/** Mirrors MIN_BURN_LAMPORTS: 0.02 SOL. */
export const MIN_BURN_LAMPORTS = new BN(20_000_000)
/** Mirrors MIN_BURN_USDC: 2 USDC, six decimals. */
export const MIN_BURN_USDC = new BN(2_000_000)

/**
 * The high-water mark, mirrored: HISTORY_BUCKETS slots of BUCKET_SECONDS
 * each, and a burn or a star is priced only when MIN_HISTORY_COVERAGE of
 * them carry a reading from the last hour (30 of 60).
 */
export const HISTORY_BUCKETS = 60
export const BUCKET_SECONDS = 60
export const MIN_HISTORY_COVERAGE = 30

/**
 * The hourly allowance, mirrored (program: ALLOWANCE_BPS,
 * ALLOWANCE_BUCKETS, ALLOWANCE_BUCKET_SECONDS,
 * ALLOWANCE_BASE_RISE_BPS_PER_HOUR, ALLOWANCE_BASE_RISE_WINDOW).
 */
export const ALLOWANCE_BPS = 200
export const ALLOWANCE_BUCKETS = 13
export const ALLOWANCE_BUCKET_SECONDS = 300
export const ALLOWANCE_BASE_RISE_BPS_PER_HOUR = 500
export const ALLOWANCE_BASE_RISE_WINDOW = 3_600

/** USDC, a plain SPL Token mint with 6 decimals. */
export const USDC_MINT = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
export const USDC_DECIMALS = 6

/**
 * The two Raydium vaults the SOL/USDC price is read from. Pinned in the
 * program, mirrored here so the panel can show the same number the
 * program will compute.
 */
export const RAYDIUM_SOL_VAULT = new PublicKey('DQyrAcCrDXQ7NeoqGgDCZwBvWDcYmFCjSb9JtteuvPpz')
export const RAYDIUM_USDC_VAULT = new PublicKey('HLmqeL62xR1QoZ1HKKbXRrdN1p3phKpxRMb2VVopvBBz')
/** Mirrors MIN_REF_SOL_RESERVE / MIN_REF_USDC_RESERVE (1,000,000 USDC). */
export const MIN_REF_SOL_RESERVE = new BN('1000000000000')
export const MIN_REF_USDC_RESERVE = new BN('1000000000000')

export const NIPPIN_DECIMALS = 6

/**
 * What NIPPIN was minted with: one billion, six decimals — the pump.fun
 * launch standard, and the mint can never grow again (mint authority
 * null). It exists for one figure: how much of the whole supply is GONE,
 * `minted - supply`, which agrees with Solscan to the raw unit.
 */
const NIPPIN_MINTED_RAW = new BN('1000000000000000')   // 1,000,000,000 × 10^6

/**
 * Stars. Mirrors STAR_PRICE_USDC, MAX_STARS_PER_INSTRUCTION;
 * PROGRAM_VERSION and STATS_SCHEMA are the bytes the stats account
 * carries.
 */
export const STAR_PRICE_USDC = new BN(10_000_000)
/** Mirrors MAX_STARS_PER_INSTRUCTION. */
export const MAX_STARS_PER_INSTRUCTION = 10
export const PROGRAM_VERSION = 1
export const STATS_SCHEMA = 1
export const STATS_LEN = 1_024
/**
 * The rebate is the app-fee transfer's worth, one to one
 * (`REBATE_BPS_OF_FEE_TRANSFER`), paid in NIPPIN out of the pot. The
 * design is "half the pool's trading fee"; the program anchors on the
 * fee transfer it can see, which the app makes 0.45% of the trade =
 * half the pool's 0.90% — the terms say both,
 * `tests/stress6-burn.mts` pins the pair (the fee stays 0.45%, the
 * anchor stays the transfer).
 */
export const REBATE_BPS_OF_FEE_TRANSFER = 10_000
/**
 * The rebate is bound to the trade — the fee transfer counts only up to
 * `REBATE_CAP_BPS` (the app fee's rate) of the quote amount of a Meteora
 * swap by the same signer in the same transaction (`APP_FEE_BPS` in the
 * program; `stress6` pins it to `lib/constants.ts`'s). The reward
 * instruction names the traded token's DBC pool (`launch_pool`) and must be
 * a top-level instruction of the transaction.
 */
export const REBATE_CAP_BPS = 45
/** `app_fee_cap`: the counted fee can be at most this share of the trade's quote amount, rounded down. */
export function rebateCap(quoteAmount: BN): BN { return quoteAmount.muln(REBATE_CAP_BPS).divn(10_000) }

/**
 * The caller's slippage on the NIPPIN side: the burn sends the quote to
 * pay out and the most NIPPIN the caller will hand over for it; the
 * program refuses above the cap and pulls nothing. Whole percentages, one
 * to five, one the default.
 */
export const BURN_SLIPPAGE_OPTIONS_PCT = [1, 2, 3, 4, 5] as const
export const BURN_SLIPPAGE_DEFAULT_PCT = 1

/** `floor` plus the slippage allowance, rounded up: the cap the burn sends. */
export function withSlippage(floor: BN, pct: number): BN {
    const bps = Math.round(pct * 100)
    return floor.add(floor.muln(bps).addn(9_999).divn(10_000))
}

/**
 * Anchor discriminators: sha256("global:<name>")[0..8] for instructions,
 * sha256("account:<Name>")[0..8] for accounts, sha256("event:<Name>")
 * for events. Computed, not transcribed; stress6 recomputes them.
 */
const IX_INITIALIZE = Buffer.from([175, 175, 109, 31, 13, 152, 155, 237])
const IX_RECORD_PRICE = Buffer.from([210, 113, 46, 101, 107, 218, 83, 51])
const IX_CRANK_CLAIM = Buffer.from([193, 62, 163, 14, 168, 236, 179, 103])
const IX_CRANK_CLAIM_LP = Buffer.from([51, 122, 103, 245, 105, 214, 113, 135])
const IX_CRANK_CLAIM_CREATION_FEE = Buffer.from([24, 27, 164, 239, 81, 137, 90, 58])
const IX_CRANK_BURN_QUOTED = Buffer.from([218, 31, 184, 109, 179, 22, 99, 93])
const IX_CRANK_BURN_QUOTED_USDC = Buffer.from([230, 164, 131, 129, 182, 79, 189, 227])
const IX_STAR_TOKEN = Buffer.from([206, 110, 187, 117, 14, 104, 152, 233])
const IX_REWARD_TRADE = Buffer.from([84, 114, 23, 251, 223, 249, 110, 43])
export const STATS_DISCRIMINATOR = Buffer.from([190, 125, 51, 63, 169, 197, 36, 238])
const PRICE_HISTORY_DISCRIMINATOR = Buffer.from([38, 241, 40, 19, 42, 228, 93, 152])
const TOKEN_STARS_DISCRIMINATOR = Buffer.from([189, 249, 128, 28, 25, 75, 23, 214])
/**
 * sha256("event:<Name>")[0..8] for the four events. An event is the data
 * of a self-CPI: the eight bytes `e445a52e51cb9a1d` (Anchor's event-CPI
 * tag), then this discriminator, then the fields in Borsh order.
 */
export const EVENT_DISCRIMINATORS = {
    Burned: Buffer.from([207, 37, 251, 154, 239, 229, 14, 67]),
    Claimed: Buffer.from([217, 192, 123, 72, 108, 150, 248, 33]),
    Starred: Buffer.from([182, 76, 38, 124, 133, 90, 192, 69]),
    Rewarded: Buffer.from([216, 214, 235, 70, 19, 59, 49, 98]),
} as const
export const EVENT_CPI_TAG = Buffer.from([0xe4, 0x45, 0xa5, 0x2e, 0x51, 0xcb, 0x9a, 0x1d])

/** An Anchor u64 argument: eight bytes, little endian. */
export function u64(v: BN): Buffer {
    return v.toArrayLike(Buffer, 'le', 8)
}
export const U64_MAX = new BN('18446744073709551615')

/** The DBC program, whose configs name the claimer PDA. */
export const DBC_PROGRAM = new PublicKey('dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN')

/**
 * The DBC program's pool authority and a pool's token vaults, derived
 * here rather than imported. Seeds taken from the SDK: "pool_authority",
 * and "token_vault" + mint + pool.
 */
export function dbcPoolAuthority(): PublicKey {
    return PublicKey.findProgramAddressSync(
        [Buffer.from('pool_authority')], DBC_PROGRAM)[0]
}
export function dbcTokenVault(pool: PublicKey, mint: PublicKey): PublicKey {
    return PublicKey.findProgramAddressSync(
        [Buffer.from('token_vault'), mint.toBuffer(), pool.toBuffer()], DBC_PROGRAM)[0]
}
/** Cross-checked against the SDK's `deriveDbcEventAuthority()`. */
export function dbcEventAuthority(): PublicKey {
    return PublicKey.findProgramAddressSync(
        [Buffer.from('__event_authority')], DBC_PROGRAM)[0]
}

/**
 * DAMM v2 — Meteora's cp-amm, which holds the liquidity after a token
 * graduates. Its program id equals the SDK's CP_AMM_PROGRAM_ID, its pool
 * authority the SDK's derivePoolAuthority(), the event authority the
 * account the SDK puts at index 13 of claim_position_fee.
 */
export const DAMM_V2_PROGRAM =
    new PublicKey('cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG')
export function dammPoolAuthority(): PublicKey {
    return PublicKey.findProgramAddressSync(
        [Buffer.from('pool_authority')], DAMM_V2_PROGRAM)[0]
}
export function dammEventAuthority(): PublicKey {
    return PublicKey.findProgramAddressSync(
        [Buffer.from('__event_authority')], DAMM_V2_PROGRAM)[0]
}

/** The ATA program's seeds are owner, token program, mint — in that order. */
export function ataOf(owner: PublicKey, mint: PublicKey, tokenProgram: PublicKey) {
    return PublicKey.findProgramAddressSync(
        [owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()],
        ATA_PROGRAM,
    )[0]
}

type BurnAddresses = {
    program: PublicKey
    /** `["vault"]` — owns the token accounts, signs burn and payout. */
    vaultAuthority: PublicKey
    /** `["claimer"]` — the configs' feeClaimer and the DAMM position owner. */
    claimer: PublicKey
    /** `["__event_authority"]` — the program's own, for `emit_cpi!`. */
    eventAuthority: PublicKey
    stats: PublicKey
    /** The hour of pool readings — the high-water mark's account. */
    history: PublicKey
    vaultNippin: PublicKey
    /** The vault's WSOL account — the SOL side of the burn. */
    vaultQuote: PublicKey
    /** The vault's USDC account — the USDC side. */
    vaultUsdc: PublicKey
    /** `["pot"]` — the rewards pot, a NIPPIN token account owned by the vault authority. */
    pot: PublicKey
}

/**
 * The program's addresses, or null when no program address is set.
 * Deliberately not throwing: before deployment the panel should say so
 * rather than break the page.
 */
export function burnAddresses(): BurnAddresses | null {
    if (!BURN_PROGRAM) return null
    let program: PublicKey
    try { program = new PublicKey(BURN_PROGRAM) } catch { return null }
    const pda = (seed: string) => PublicKey.findProgramAddressSync([Buffer.from(seed)], program)[0]
    const vaultAuthority = pda('vault')
    return {
        program,
        vaultAuthority,
        claimer: pda('claimer'),
        eventAuthority: pda('__event_authority'),
        stats: pda('stats'),
        history: pda('history'),
        vaultNippin: ataOf(vaultAuthority, NIPPIN_MINT, TOKEN_2022_PROGRAM),
        vaultQuote: ataOf(vaultAuthority, WSOL_MINT, TOKEN_PROGRAM),
        vaultUsdc: ataOf(vaultAuthority, USDC_MINT, TOKEN_PROGRAM),
        pot: pda('pot'),
    }
}

/** The two accounts every emitting instruction ends with (`#[event_cpi]`). */
export function eventCpiKeys(a: BurnAddresses) {
    return [
        { pubkey: a.eventAuthority, isSigner: false, isWritable: false },
        { pubkey: a.program, isSigner: false, isWritable: false },
    ]
}

// ---------------------------------------------------------------------------
// The pump pool, read as the program reads it
// ---------------------------------------------------------------------------

/** The pump pool's two token accounts, derived. */
export const PUMP_POOL_QUOTE_ACCOUNT = ataOf(PUMP_POOL, WSOL_MINT, TOKEN_PROGRAM)
export const PUMP_POOL_BASE_ACCOUNT = ataOf(PUMP_POOL, NIPPIN_MINT, TOKEN_2022_PROGRAM)

/**
 * `virtual_quote_reserves` out of the pool account's raw bytes, after the
 * same checks the program makes (owner, length, discriminator, the pool's
 * own quote-vault field). Null when the account is not a pump pool the
 * program would accept.
 */
export function pumpVirtualQuote(owner: PublicKey, data: Buffer | Uint8Array): BN | null {
    const d = Buffer.from(data)
    if (!owner.equals(PUMP_AMM_PROGRAM)) return null
    if (d.length < PUMP_POOL_MIN_LEN) return null
    if (!d.subarray(0, 8).equals(PUMP_POOL_DISCRIMINATOR)) return null
    if (!new PublicKey(d.subarray(PUMP_QUOTE_VAULT_OFFSET, PUMP_QUOTE_VAULT_OFFSET + 32)).equals(PUMP_POOL_QUOTE_ACCOUNT)) return null
    return new BN(d.subarray(PUMP_VIRTUAL_QUOTE_OFFSET, PUMP_VIRTUAL_QUOTE_OFFSET + 16), 'le').fromTwos(128)
}

/**
 * Mirrors `effective_quote_reserve`: vault plus the virtual correction,
 * or null when the correction exceeds 2% of the vault — then the program
 * refuses to price and the burn is paused.
 */
export function effectiveQuoteReserve(vault: BN, virtualQuote: BN): BN | null {
    const limit = vault.muln(MAX_VIRTUAL_CORRECTION_BPS).divn(10_000)
    if (virtualQuote.abs().gt(limit)) return null
    const eff = vault.add(virtualQuote)
    if (eff.isNeg()) return null
    return eff
}

// ---------------------------------------------------------------------------
// The arithmetic, mirrored
// ---------------------------------------------------------------------------

/**
 * Mirrors `floor_from_reserves`: the least NIPPIN `spend` must produce on
 * a constant-product pool with these reserves, less the discount. Both
 * divisions round UP — a minimum the caller must meet is never rounded
 * towards the caller.
 */
export function priceFloor(
    spend: BN, reserveQuote: BN, reserveBase: BN, discountBps: number,
): BN {
    if (discountBps >= 10_000) return new BN(0)
    if (reserveQuote.isZero() || reserveBase.isZero()) return new BN(0)
    const den = reserveQuote.add(spend)
    const expected = reserveBase.mul(spend).add(den).subn(1).div(den)
    return expected.muln(10_000 - discountBps).addn(9_999).divn(10_000)
}

/**
 * One minute of the pinned pool, and the SOL/USDC reference as that
 * minute saw it (Raydium's two vault balances; (0, 0) when the reference
 * was below its minimums).
 */
type PriceSample = { minute: number; reserveQuote: BN; reserveBase: BN; refSol: BN; refUsdc: BN }
export type PriceHistory = { bump: number; buckets: PriceSample[] }
/** The bytes of one slot: minute i64, reserve_quote, reserve_base, ref_sol, ref_usdc — one i64 and four u64. */
const PRICE_SAMPLE_BYTES = 40
/** `PriceHistory::LEN`: 8 + 1 + 60 × 40 fields plus 64 bytes of slack. */
export const PRICE_HISTORY_LEN = 8 + 1 + HISTORY_BUCKETS * PRICE_SAMPLE_BYTES + 64

/**
 * Decodes the PriceHistory account: 8 bytes discriminator, bump u8, then
 * HISTORY_BUCKETS samples of (minute i64, reserve_quote u64, reserve_base
 * u64, ref_sol u64, ref_usdc u64), little endian. Null for anything that
 * is not that account.
 */
export function decodePriceHistory(data: Buffer | Uint8Array): PriceHistory | null {
    const d = Buffer.from(data)
    if (d.length < 9 + HISTORY_BUCKETS * PRICE_SAMPLE_BYTES) return null
    if (!d.subarray(0, 8).equals(PRICE_HISTORY_DISCRIMINATOR)) return null
    const buckets: PriceSample[] = []
    for (let i = 0; i < HISTORY_BUCKETS; i++) {
        const o = 9 + i * PRICE_SAMPLE_BYTES
        buckets.push({
            minute: new BN(d.subarray(o, o + 8), 'le').fromTwos(64).toNumber(),
            reserveQuote: new BN(d.subarray(o + 8, o + 16), 'le'),
            reserveBase: new BN(d.subarray(o + 16, o + 24), 'le'),
            refSol: new BN(d.subarray(o + 24, o + 32), 'le'),
            refUsdc: new BN(d.subarray(o + 32, o + 40), 'le'),
        })
    }
    return { bump: d[8], buckets }
}

/** Mirrors `bucket_of`: the minute a timestamp falls in. */
export function minuteOf(unix: number): number {
    return Math.floor(unix / BUCKET_SECONDS)
}

/** Mirrors `rate_is_higher`: more NIPPIN per SOL on the left. */
export function rateIsHigher(q1: BN, b1: BN, q2: BN, b2: BN): boolean {
    return b1.mul(q2).gt(b2.mul(q1))
}

/**
 * Mirrors `record_sample`, on a COPY: the hour as it will be after the
 * program has recorded the current reading. A reading below the pool
 * minimums is refused (null), as the program refuses it.
 */
export function recordSample(history: PriceHistory, nowUnix: number, q: BN, b: BN): PriceHistory | null {
    if (q.lt(MIN_POOL_QUOTE_RESERVE) || b.lt(MIN_POOL_BASE_RESERVE)) return null
    const minute = minuteOf(nowUnix)
    const idx = ((minute % HISTORY_BUCKETS) + HISTORY_BUCKETS) % HISTORY_BUCKETS
    const buckets = history.buckets.map(s => ({ ...s }))
    const slot = buckets[idx]
    if (slot.minute !== minute) {
        buckets[idx] = { minute, reserveQuote: q, reserveBase: b, refSol: new BN(0), refUsdc: new BN(0) }
    } else if (rateIsHigher(q, b, slot.reserveQuote, slot.reserveBase)) {
        slot.reserveQuote = q
        slot.reserveBase = b
    }
    return { bump: history.bump, buckets }
}

/** Mirrors `reference_is_higher`: more lamports per USDC on the left, without dividing. */
function referenceIsHigher(s1: BN, u1: BN, s2: BN, u2: BN): boolean {
    return s1.mul(u2).gt(s2.mul(u1))
}

/**
 * Mirrors `record_reference`, on a COPY: writes the SOL/USDC reference
 * into THIS minute's slot — `recordSample` first, so the slot carries this
 * minute; a slot of another minute is left alone. Within the minute only a
 * higher lamports-per-USDC pair replaces; (0, 0) never does.
 */
export function recordReference(history: PriceHistory, nowUnix: number, refSol: BN, refUsdc: BN): PriceHistory {
    if (refSol.isZero() || refUsdc.isZero()) return history
    const minute = minuteOf(nowUnix)
    const idx = ((minute % HISTORY_BUCKETS) + HISTORY_BUCKETS) % HISTORY_BUCKETS
    if (history.buckets[idx].minute !== minute) return history
    const buckets = history.buckets.map(s => ({ ...s }))
    const slot = buckets[idx]
    if (slot.refUsdc.isZero() || referenceIsHigher(refSol, refUsdc, slot.refSol, slot.refUsdc)) {
        slot.refSol = refSol
        slot.refUsdc = refUsdc
    }
    return { bump: history.bump, buckets }
}

/**
 * Mirrors `reference_mark`: the hour's reference mark — the (SOL, USDC)
 * pair with the most lamports per USDC among the last sixty minutes'
 * recorded pairs and the live one. The USDC burn and the stars convert
 * through THIS pair, so a reference moved inside one transaction cannot
 * lower what a USDC spend is worth.
 */
export function referenceMark(history: PriceHistory, nowUnix: number, liveSol: BN, liveUsdc: BN): { sol: BN; usdc: BN } {
    const nowMinute = minuteOf(nowUnix)
    let bestS = liveSol, bestU = liveUsdc
    for (const s of history.buckets) {
        if (s.minute === 0 || s.minute > nowMinute || nowMinute - s.minute >= HISTORY_BUCKETS) continue
        if (s.refUsdc.isZero()) continue
        if (bestU.isZero() || referenceIsHigher(s.refSol, s.refUsdc, bestS, bestU)) { bestS = s.refSol; bestU = s.refUsdc }
    }
    return { sol: bestS, usdc: bestU }
}

/** Mirrors `usdc_to_lamports_against_hour`: USDC into lamports through the hour's reference mark. */
export function usdcToLamportsAgainstHour(history: PriceHistory, nowUnix: number, spendUsdc: BN, liveSol: BN, liveUsdc: BN): BN {
    const m = referenceMark(history, nowUnix, liveSol, liveUsdc)
    return usdcToLamports(spendUsdc, m.sol, m.usdc)
}

/**
 * Mirrors `reference_mark_low`: the hour's reference mark the OTHER way —
 * the (SOL, USDC) pair with the FEWEST lamports per USDC among the last
 * sixty minutes' recorded pairs and the live one. The rebate converts a
 * fee paid in USDC through THIS pair: a payout is never valued towards the
 * receiver. (The slots keep each minute's higher pair for the burn's sake,
 * so this is the lowest of those.)
 */
export function referenceMarkLow(history: PriceHistory, nowUnix: number, liveSol: BN, liveUsdc: BN): { sol: BN; usdc: BN } {
    const nowMinute = minuteOf(nowUnix)
    let bestS = liveSol, bestU = liveUsdc
    for (const s of history.buckets) {
        if (s.minute === 0 || s.minute > nowMinute || nowMinute - s.minute >= HISTORY_BUCKETS) continue
        if (s.refUsdc.isZero()) continue
        if (bestU.isZero() || referenceIsHigher(bestS, bestU, s.refSol, s.refUsdc)) { bestS = s.refSol; bestU = s.refUsdc }
    }
    return { sol: bestS, usdc: bestU }
}

/**
 * Mirrors `usdc_to_lamports_against_hour_low`: what a fee paid in USDC
 * counts as, in lamports, when `reward_trade` prices the rebate.
 * `history` is the history with the transaction's own recording in it, as
 * the handler reads it.
 */
export function usdcToLamportsAgainstHourLow(history: PriceHistory, nowUnix: number, feeUsdc: BN, liveSol: BN, liveUsdc: BN): BN {
    const m = referenceMarkLow(history, nowUnix, liveSol, liveUsdc)
    if (m.usdc.isZero() || m.sol.isZero()) return new BN(0)
    return feeUsdc.mul(m.sol).div(m.usdc)     // rounded down, as `usdc_to_lamports_floor`: a payout is never rounded towards the receiver
}

type HistoryScan = { coverage: number; best: BN; minQuote: BN }

/**
 * Mirrors `history_scan`: how many slots of the last hour carry a
 * reading, the best floor those readings give for `spend`, and the
 * smallest quote reserve among them. The hour is the sixty minutes ending
 * with the current one; a slot from the future or never written does not
 * count.
 */
export function historyScan(
    history: PriceHistory, nowUnix: number, spend: BN, discountBps: number,
): HistoryScan {
    const nowMinute = minuteOf(nowUnix)
    let coverage = 0
    let best = new BN(0)
    let minQuote: BN | null = null
    for (const s of history.buckets) {
        if (s.minute === 0 || s.minute > nowMinute) continue
        if (nowMinute - s.minute >= HISTORY_BUCKETS) continue
        coverage++
        const f = priceFloor(spend, s.reserveQuote, s.reserveBase, discountBps)
        if (f.gt(best)) best = f
        if (minQuote === null || s.reserveQuote.lt(minQuote)) minQuote = s.reserveQuote
    }
    return { coverage, best, minQuote: minQuote ?? new BN(0) }
}

/**
 * Mirrors `price_floor`: records the current reading (on a copy), then
 * the higher of the current floor and the hour's best, with the hour's
 * smallest reserve; `thin` when fewer than MIN_HISTORY_COVERAGE slots are
 * covered — then the program refuses. Null when the reading itself is
 * refused (pool too thin).
 */
export function priceFloorChecked(
    history: PriceHistory, nowUnix: number, q: BN, b: BN, spend: BN, discountBps: number,
): { floor: BN; minQuote: BN; coverage: number; thin: boolean; history: PriceHistory } | null {
    const after = recordSample(history, nowUnix, q, b)
    if (!after) return null
    const current = priceFloor(spend, q, b, discountBps)
    const scan = historyScan(after, nowUnix, spend, discountBps)
    return {
        floor: BN.max(current, scan.best),
        minQuote: scan.minQuote,
        coverage: scan.coverage,
        thin: scan.coverage < MIN_HISTORY_COVERAGE,
        history: after,
    }
}

/**
 * What the program will demand, whatever the coverage: the higher of the
 * current reading's floor and the hour's best (the stars, the previews).
 */
export function floorAgainstHistory(
    spend: BN, reserveQuote: BN, reserveBase: BN, discountBps: number,
    history: PriceHistory | null, nowUnix: number,
): { floor: BN; coverage: number; highWater: BN } {
    const current = priceFloor(spend, reserveQuote, reserveBase, discountBps)
    if (!history) return { floor: current, coverage: 0, highWater: new BN(0) }
    const after = recordSample(history, nowUnix, reserveQuote, reserveBase) ?? history
    const { coverage, best } = historyScan(after, nowUnix, spend, discountBps)
    return { floor: BN.max(current, best), coverage, highWater: best }
}

// --- The allowance, mirrored -------------------------------------------------

/** The part of Stats the allowance and the ramp's clock live in. */
export type AllowanceState = {
    head: number
    buckets: BN[]
    base: BN
    baseUnix: number
    /** The ramp's clock: 0 while a burn is not possible, else the moment it last started (offset 312). */
    rampOpenSince: number
    /** Whether the vault's WSOL account held a minimum burn the last time a claim or a SOL burn looked (byte 13). */
    vaultSolFunded: boolean
    /** The same for the vault's USDC account (byte 14). */
    vaultUsdcFunded: boolean
}

/** Mirrors `allowance_of`: two per cent of the base. */
export function allowanceOf(base: BN): BN {
    return base.muln(ALLOWANCE_BPS).divn(10_000)
}

/** Mirrors `allowance_bucket_of`. */
function allowanceBucketOf(unix: number): { bucket: number; idx: number } {
    const bucket = Math.floor(unix / ALLOWANCE_BUCKET_SECONDS)
    return { bucket, idx: ((bucket % ALLOWANCE_BUCKETS) + ALLOWANCE_BUCKETS) % ALLOWANCE_BUCKETS }
}

/** Mirrors `allowance_advance`, on a copy. */
function allowanceAdvance(st: AllowanceState, nowUnix: number): AllowanceState {
    const { bucket: cur } = allowanceBucketOf(nowUnix)
    const buckets = st.buckets.map(b => b.clone())
    if (st.head === 0) {
        return { ...st, head: cur, buckets: buckets.map(() => new BN(0)) }
    }
    if (cur <= st.head) return { ...st, buckets }
    const steps = Math.min(cur - st.head, ALLOWANCE_BUCKETS)
    for (let i = 1; i <= steps; i++) {
        const idx = (((st.head + i) % ALLOWANCE_BUCKETS) + ALLOWANCE_BUCKETS) % ALLOWANCE_BUCKETS
        buckets[idx] = new BN(0)
    }
    return { ...st, head: cur, buckets }
}

/** Mirrors `allowance_paid`. */
export function allowancePaid(st: AllowanceState): BN {
    return st.buckets.reduce((a, b) => a.add(b), new BN(0))
}

/** Mirrors `allowance_base_cap`: the stored base plus 5% per elapsed hour, at most one hour's worth. */
export function allowanceBaseCap(st: AllowanceState, nowUnix: number): BN {
    if (st.base.isZero()) return U64_MAX
    const dt = Math.min(Math.max(nowUnix - st.baseUnix, 0), ALLOWANCE_BASE_RISE_WINDOW)
    const rise = st.base.muln(ALLOWANCE_BASE_RISE_BPS_PER_HOUR).muln(dt)
        .div(new BN(10_000).muln(ALLOWANCE_BASE_RISE_WINDOW))
    return st.base.add(rise)
}

/** Mirrors `allowance_base_update`, on a copy: the new base and the state after. */
export function allowanceBaseUpdate(st: AllowanceState, nowUnix: number, hourMin: BN): { base: BN; state: AllowanceState } {
    const base = BN.min(hourMin, allowanceBaseCap(st, nowUnix))
    return { base, state: { ...st, base, baseUnix: nowUnix } }
}

type BurnQuote = {
    /** NIPPIN the caller owes. */
    floor: BN
    /** Lamports the hour allows in all. */
    allowance: BN
    /** Lamports already paid out in the window before this burn. */
    paidBefore: BN
    coverage: number
}
type BurnRefusal = 'poolTooThin' | 'historyThin' | 'allowanceExhausted'

/**
 * Mirrors `price_burn` — the whole decision of a burn, on copies of the
 * history and the allowance state: record, floor, coverage, base,
 * allowance. What it returns is what the program will do with the same
 * inputs at the same second; stress6 checks that against the program's
 * ALLOWANCE table.
 */
export function priceBurn(
    history: PriceHistory, st: AllowanceState, nowUnix: number,
    q: BN, b: BN, spendLamports: BN, discountBps: number,
): { ok: true; quote: BurnQuote; state: AllowanceState } | { ok: false; why: BurnRefusal } {
    const priced = priceFloorChecked(history, nowUnix, q, b, spendLamports, discountBps)
    if (!priced) return { ok: false, why: 'poolTooThin' }
    if (priced.thin) return { ok: false, why: 'historyThin' }
    const { base, state: s1 } = allowanceBaseUpdate(st, nowUnix, priced.minQuote)
    const allowance = allowanceOf(base)
    const s2 = allowanceAdvance(s1, nowUnix)
    const paidBefore = allowancePaid(s2)
    if (paidBefore.add(spendLamports).gt(allowance)) return { ok: false, why: 'allowanceExhausted' }
    const { idx } = allowanceBucketOf(nowUnix)
    const buckets = s2.buckets.map(x => x.clone())
    buckets[idx] = buckets[idx].add(spendLamports)
    return {
        ok: true,
        quote: { floor: priced.floor, allowance, paidBefore, coverage: priced.coverage },
        state: { ...s2, buckets },
    }
}

/** Mirrors `coverage_at`: how many of the sixty minutes ending with `minute` carry a sample. */
export function coverageAt(history: PriceHistory, minute: number): number {
    let n = 0
    for (const s of history.buckets) if (s.minute !== 0 && s.minute <= minute && minute - s.minute < HISTORY_BUCKETS) n++
    return n
}

/**
 * For how many minutes after `minute` the hour stays open to a trade WITHOUT a further recording. The program needs
 * MIN_HISTORY_COVERAGE − 1 recorded minutes beside the trade's own, and a minute leaves the window sixty after it was
 * recorded — so thirty recorded minutes are thirty minutes of cover only while they are young: a run of thirty that ends
 * now gives 31, one that ended 25 minutes ago gives 6. 0 when the next minute's trade would already find it closed.
 */
export function coverLasts(history: PriceHistory, minute: number): number {
    let k = 0
    while (k < HISTORY_BUCKETS && coverageAt(history, minute + k + 1) >= MIN_HISTORY_COVERAGE - 1) k++
    return k
}

/** Mirrors `allowance_paid_at`: what the ring counts as paid at time `t` (at or after its head). */
export function allowancePaidAt(st: AllowanceState, t: number): BN {
    if (st.head === 0) return new BN(0)
    const { bucket: cur } = allowanceBucketOf(t)
    let paid = new BN(0)
    for (let k = 0; k < ALLOWANCE_BUCKETS; k++) {
        const abs = st.head - k
        if (abs + ALLOWANCE_BUCKETS > cur) {
            const idx = ((abs % ALLOWANCE_BUCKETS) + ALLOWANCE_BUCKETS) % ALLOWANCE_BUCKETS
            paid = paid.add(st.buckets[idx])
        }
    }
    return paid
}

/** Mirrors `stats_vault_funded`: the two flags the claims and the burns write. */
export function statsVaultFunded(st: AllowanceState): boolean {
    return st.vaultSolFunded || st.vaultUsdcFunded
}

/** Mirrors `set_vault_funded`, on a copy: the flag of one currency from a balance. */
export function setVaultFunded(st: AllowanceState, quoteMint: PublicKey, balance: BN): AllowanceState {
    return quoteMint.equals(WSOL_MINT)
        ? { ...st, vaultSolFunded: balance.gte(MIN_BURN_LAMPORTS) }
        : { ...st, vaultUsdcFunded: balance.gte(MIN_BURN_USDC) }
}

/** Mirrors `hour_min_quote`: the smallest quote reserve among the sixty minutes ending with `minute`, zero when none. */
export function hourMinQuote(history: PriceHistory, minute: number): BN {
    let min: BN | null = null
    for (const s of history.buckets) {
        if (s.minute === 0 || s.minute > minute || minute - s.minute >= HISTORY_BUCKETS) continue
        if (!min || s.reserveQuote.lt(min)) min = s.reserveQuote
    }
    return min ?? new BN(0)
}

/**
 * Mirrors `min_burn_booking`: what the smallest burn the vault can pay books against the allowance, in lamports — the SOL
 * minimum while the vault's WSOL account is funded; with only its USDC account funded, the USDC minimum through the hour's
 * reference mark of the recorded pairs; null when the hour holds no pair (no USDC burn can be priced then).
 */
export function minBurnBooking(st: AllowanceState, history: PriceHistory, t: number): BN | null {
    if (st.vaultSolFunded || !st.vaultUsdcFunded) return MIN_BURN_LAMPORTS
    const mark = referenceMark(history, t, new BN(0), new BN(0))
    if (mark.usdc.isZero()) return null
    return usdcToLamports(MIN_BURN_USDC, mark.sol, mark.usdc)
}

/** Mirrors `burnable_at`: coverage ≥ 30 and the allowance not exhausted (no base yet counts as open). The vault is the third condition (`burnPossible`). */
export function burnableAt(st: AllowanceState, history: PriceHistory, t: number): boolean {
    const minute = minuteOf(t)
    if (coverageAt(history, minute) < MIN_HISTORY_COVERAGE) return false
    if (st.base.isZero()) return true
    const minimum = minBurnBooking(st, history, t)
    if (!minimum) return false
    // on the base the next burn WOULD set: the hour's smallest reading, capped by the stored base's rise
    const base = BN.min(hourMinQuote(history, minute), allowanceBaseCap(st, t))
    return allowancePaidAt(st, t).add(minimum).lte(allowanceOf(base))
}

/** Mirrors `burn_possible`: all three conditions right now. */
export function burnPossible(st: AllowanceState, history: PriceHistory, t: number): boolean {
    return burnableAt(st, history, t) && statsVaultFunded(st)
}

/**
 * Mirrors `ramp_touch`, on a copy (the two-state clock): asks whether a
 * burn is possible right now. No → the clock is closed and shows nothing.
 * Yes and it was closed → it starts now. Yes and it was open → it shows
 * the time since it started, capped at the full ramp. Every writer of the
 * history and every burn touches it; besides them a burn resets it.
 */
export function rampTouch(st: AllowanceState, history: PriceHistory, nowUnix: number): { state: AllowanceState; elapsed: number } {
    if (!burnPossible(st, history, nowUnix)) return { state: { ...st, rampOpenSince: 0 }, elapsed: 0 }
    if (st.rampOpenSince === 0 || st.rampOpenSince > nowUnix) return { state: { ...st, rampOpenSince: nowUnix }, elapsed: 0 }
    return { state: st, elapsed: Math.min(nowUnix - st.rampOpenSince, RAMP_FULL_SECONDS) }
}

type RampedQuote = BurnQuote & { discountBps: number; elapsed: number }

/**
 * Mirrors `price_burn_ramped` as the handler runs it: the paying currency's
 * flag is set (the handler verified the balance), the clock is touched, the
 * discount read off it, the burn priced and booked, the clock reset. The
 * handler then stores the flag AFTER the payout and touches again
 * (`quoteMint` says which flag). The tests call this; the preview
 * (`rampState`) touches the clock and prices no burn.
 */
export function priceBurnRamped(
    history: PriceHistory, st: AllowanceState, nowUnix: number, q: BN, b: BN, spendLamports: BN, quoteMint: PublicKey = WSOL_MINT,
): { ok: true; quote: RampedQuote; state: AllowanceState } | { ok: false; why: BurnRefusal; discountBps: number; elapsed: number } {
    const funded = quoteMint.equals(WSOL_MINT) ? { ...st, vaultSolFunded: true } : { ...st, vaultUsdcFunded: true }
    const touched = rampTouch(funded, history, nowUnix)
    const discountBps = rampDiscountBps(touched.elapsed)
    const r = priceBurn(history, touched.state, nowUnix, q, b, spendLamports, discountBps)
    if (!r.ok) return { ok: false, why: r.why, discountBps, elapsed: touched.elapsed }
    return { ok: true, quote: { ...r.quote, discountBps, elapsed: touched.elapsed }, state: { ...r.state, rampOpenSince: 0 } }
}

/**
 * "Max now" for one side: the most the program would pay out in one burn
 * right now — min(vault balance, allowance − paid in the window), where
 * the allowance is 2% of the base the next burn would set. In the side's
 * own raw units (lamports, or USDC through the hour's reference mark — the
 * pair the program converts a USDC spend with). Zero when the hour is thin
 * or the pool unreadable.
 */
export function maxNow(side: 'sol' | 'usdc', s: BurnState): BN {
    if (!s.allowance || !s.poolQuoteRaw || !s.poolNippinRaw || !s.historyRaw) return new BN(0)
    const nowUnix = s.history?.nowUnix ?? Math.floor(Date.now() / 1000)
    const priced = priceFloorChecked(s.historyRaw, nowUnix, s.poolQuoteRaw, s.poolNippinRaw, MIN_BURN_LAMPORTS, s.ramp?.discountBps ?? 0)
    if (!priced || priced.thin) return new BN(0)
    const { base } = allowanceBaseUpdate(s.allowance, nowUnix, priced.minQuote)
    const left = BN.max(allowanceOf(base).sub(allowancePaid(allowanceAdvance(s.allowance, nowUnix))), new BN(0))
    if (side === 'sol') return BN.min(s.waitingRaw, left)
    if (!s.refSolRaw || !s.refUsdcRaw || s.refSolRaw.isZero()) return new BN(0)
    // lamports → USDC through the HOUR'S REFERENCE MARK, as the program converts the spend (`usdc_to_lamports_against_hour`),
    // rounded down: the largest USDC amount whose lamports are within what is left.
    const mark = referenceMark(s.historyRaw, nowUnix, s.refSolRaw, s.refUsdcRaw)
    if (mark.sol.isZero()) return new BN(0)
    const leftUsdc = left.mul(mark.usdc).div(mark.sol)
    return BN.min(s.waitingUsdcRaw, leftUsdc)
}

/**
 * What one side's pricing needs out of the state. Taken apart from
 * BurnState so the inversion below can be tested without a connection.
 */
export type PricingInputs = {
    /** The EFFECTIVE quote reserve (vault + virtual), as the program reads it. */
    poolQuoteRaw: BN
    poolNippinRaw: BN
    history: PriceHistory | null
    nowUnix: number
    /** Only read on the USDC side. */
    refSolRaw: BN | null
    refUsdcRaw: BN | null
    /** The ramp's discount at `nowUnix` (the clock settled to then), in basis points; 0 for a star. */
    discountBps: number
}

/**
 * USDC into lamports as the program does it: through the hour's
 * reference mark, the live pair counted (`usdc_to_lamports_against_hour`
 * on the history as the program has it after recording this minute — the
 * live pair is passed explicitly, so recording it first changes nothing).
 * Null when the reference is below its minimums.
 */
export function usdcLamportsFor(spendUsdc: BN, p: PricingInputs): BN | null {
    if (!p.refSolRaw || !p.refUsdcRaw || !referenceDeepEnough(p.refSolRaw, p.refUsdcRaw)) return null
    const history = p.history ?? { bump: 0, buckets: [] }
    return usdcToLamportsAgainstHour(history, p.nowUnix, spendUsdc, p.refSolRaw, p.refUsdcRaw)
}

/**
 * The floor the program will demand for `spend` on one side — the whole
 * chain the program walks: USDC through the reference first, then the
 * pool's current reading held up by the hour's mark, at the ramp's
 * current discount. Null when the side cannot be priced.
 */
export function floorForSpend(
    side: 'sol' | 'usdc', spend: BN, p: PricingInputs,
): { floor: BN; bps: number; lamports: BN; coverage: number } | null {
    let lamports = spend
    if (side === 'usdc') {
        const l = usdcLamportsFor(spend, p)
        if (!l) return null
        lamports = l
    }
    const { floor, coverage } = floorAgainstHistory(lamports, p.poolQuoteRaw, p.poolNippinRaw, p.discountBps, p.history, p.nowUnix)
    if (floor.isZero()) return null
    return { floor, bps: p.discountBps, lamports, coverage }
}

/**
 * THE INVERSION: from the NIPPIN a caller wants to burn to the `spend`
 * that asks for it. The caller thinks in NIPPIN; the program thinks in
 * quote. This finds the largest spend in [minSpend, maxSpend] whose floor
 * is at most `nippin` — the floor is monotone non-decreasing in the
 * spend, so a binary search is exact.
 *   'tooSmall' — even the minimum spend wants more NIPPIN than offered
 *   'tooBig'   — the maximum spend takes fewer NIPPIN than offered
 */
export function spendForDelivery(
    side: 'sol' | 'usdc', nippin: BN, p: PricingInputs, minSpend: BN, maxSpend: BN,
): { spend: BN; floor: BN; bps: number } | 'tooSmall' | 'tooBig' | null {
    if (maxSpend.lt(minSpend)) return 'tooBig'
    const atMin = floorForSpend(side, minSpend, p)
    if (!atMin) return null
    if (atMin.floor.gt(nippin)) return 'tooSmall'
    const atMax = floorForSpend(side, maxSpend, p)
    if (!atMax) return null
    if (atMax.floor.eq(nippin)) return { spend: maxSpend, floor: atMax.floor, bps: atMax.bps }
    if (atMax.floor.lt(nippin)) return 'tooBig'
    let lo = minSpend, hi = maxSpend
    while (hi.sub(lo).gtn(1)) {
        const mid = lo.add(hi).shrn(1)
        const f = floorForSpend(side, mid, p)
        if (!f) return null
        if (f.floor.lte(nippin)) lo = mid
        else hi = mid
    }
    const at = floorForSpend(side, lo, p)
    if (!at) return null
    return { spend: lo, floor: at.floor, bps: at.bps }
}

/**
 * The effective discount for a spend: what the caller keeps against the
 * CURRENT reading once the hour's mark has had its say. In a rising hour
 * the mark is above the current reading and the caller may keep less
 * than the ramp's discount, or pay more than market. In basis points,
 * negative when the mark costs more than the discount gives.
 */
export function effectiveDiscountBps(spend: BN, p: PricingInputs, demanded: BN): number {
    const market = priceFloor(spend, p.poolQuoteRaw, p.poolNippinRaw, 0)
    if (market.isZero()) return 0
    // (market − demanded) / market, in bps
    return market.sub(demanded).muln(10_000).div(market).toNumber()
}

/**
 * "Discount now", as the burn page's tile shows it: what a burn of the minimum size keeps against the POOL'S PRICE NOW
 * once the hour's mark has had its say — `realBps`, below the ramp's figure whenever NIPPIN has risen within the hour and
 * negative when the mark costs more than the ramp gives — and the ramp's own figure, `rampBps`, which stands under it
 * with its name. Null without a reading of the pool.
 */
export function discountNow(s: BurnState): { realBps: number; rampBps: number } | null {
    const p = pricingInputs(s)
    if (!p) return null
    const at = floorForSpend('sol', MIN_BURN_LAMPORTS, p)
    if (!at) return null
    return { realBps: effectiveDiscountBps(MIN_BURN_LAMPORTS, p, at.floor), rampBps: p.discountBps }
}

/**
 * The program's error codes a caller can run into, read off a wallet's
 * error message ("custom program error: 0x1b67") or an Anchor name.
 * The program's codes start at 7000 (0x1b58); DBC's and DAMM's start at
 * 6000, so a failed CPI is never read as one of ours.
 */
type BurnErrorKey =
    | 'burnPriceMoved' | 'burnHistoryThinError' | 'burnSpendOutOfRange'
    | 'burnAllowanceExhausted' | 'burnPumpPaused' | 'burnBelowMinimum' | 'burnPoolTooThin'
    | 'starCountOutOfRange' | 'starNotAMint'
export const BURN_ERROR_CODES: Record<BurnErrorKey, number> = {
    burnBelowMinimum: 7000,
    burnPoolTooThin: 7003,
    burnSpendOutOfRange: 7008,
    burnHistoryThinError: 7010,
    burnPriceMoved: 7011,
    starCountOutOfRange: 7012,
    starNotAMint: 7013,
    burnAllowanceExhausted: 7015,
    burnPumpPaused: 7016,
}
export function burnErrorKey(message: string): BurnErrorKey | null {
    const m = message.toLowerCase()
    const code = (m.match(/custom program error: 0x([0-9a-f]+)/) ?? [])[1]
    const n = code ? parseInt(code, 16) : NaN
    for (const [key, value] of Object.entries(BURN_ERROR_CODES) as [BurnErrorKey, number][]) {
        if (n === value) return key
    }
    if (m.includes('deliveryabovemax')) return 'burnPriceMoved'
    if (m.includes('pricehistorytoothin')) return 'burnHistoryThinError'
    if (m.includes('spendoutofrange')) return 'burnSpendOutOfRange'
    if (m.includes('allowanceexhausted')) return 'burnAllowanceExhausted'
    if (m.includes('pumppoolunexpected')) return 'burnPumpPaused'
    if (m.includes('belowminimum')) return 'burnBelowMinimum'
    if (m.includes('pooltoothin')) return 'burnPoolTooThin'
    if (m.includes('starcountoutofrange')) return 'starCountOutOfRange'
    if (m.includes('notamint')) return 'starNotAMint'
    return null
}

/**
 * USDC into lamports, through the reference pool. Mirrors
 * `usdc_to_lamports`: rounded up, because it feeds the floor.
 */
export function usdcToLamports(spendUsdc: BN, refSol: BN, refUsdc: BN): BN {
    if (refUsdc.isZero() || refSol.isZero()) return new BN(0)
    return spendUsdc.mul(refSol).add(refUsdc).subn(1).div(refUsdc)
}

/** Whether the SOL/USDC reference is deep enough for the program. */
export function referenceDeepEnough(refSol: BN | null, refUsdc: BN | null): boolean {
    if (!refSol || !refUsdc) return false
    return refSol.gte(MIN_REF_SOL_RESERVE) && refUsdc.gte(MIN_REF_USDC_RESERVE)
}

/** Whether the pool is deep enough for the program to price against. */
export function poolDeepEnough(reserveQuote: BN | null, reserveBase: BN | null): boolean {
    if (!reserveQuote || !reserveBase) return false
    return reserveQuote.gte(MIN_POOL_QUOTE_RESERVE) && reserveBase.gte(MIN_POOL_BASE_RESERVE)
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

type Stats = {
    bump: number
    version: number
    schema: number
    vaultBump: number
    claimerBump: number
    totalSolClaimed: BN
    totalUsdcClaimed: BN
    totalNippinBurned: BN
    burnCount: BN
    lastBurnUnix: number
    burnCountSol: BN
    burnCountUsdc: BN
    burnNippinSol: BN
    burnNippinUsdc: BN
    burnPaidSol: BN
    burnPaidUsdc: BN
    starCount: BN
    /** Raw NIPPIN the stars paid into the pot. */
    starNippinPaid: BN
    lastStarUnix: number
    claimedCurveSol: BN
    claimedCurveUsdc: BN
    claimedLpSol: BN
    claimedLpUsdc: BN
    claimedCreationSol: BN
    claimCount: BN
    lastClaimUnix: number
    allowance: AllowanceState
    /** The pot PDA's bump (byte 15). */
    potBump: number
    /** Raw NIPPIN paid out of the pot as rebates. */
    potRebateNippin: BN
    rewardCount: BN
    lastRewardUnix: number
}

/**
 * The Stats account (`STATS_SCHEMA`) — 1,024 bytes, the fields at the
 * offsets the program's own test pins: 8 bump, 9 version, 10 schema,
 * 11 vault bump, 12 claimer bump, 13 and 14 the two vault flags, 15 the
 * pot's bump, from 16 the u64/i64 counters eight bytes apart, 184
 * allowance head, 192 thirteen buckets, 296 allowance base, 304 its time,
 * 312 `ramp_open_since` (the clock's opening time, 0 while closed), 320
 * the rebates paid, 328 their count, 336 the time of the last — 344 bytes
 * used. Null for anything else: reading another layout with these offsets
 * would print one figure in place of another.
 */
export function decodeStats(data: Buffer | Uint8Array): Stats | null {
    const d = Buffer.from(data)
    if (d.length < 344 || !d.subarray(0, 8).equals(STATS_DISCRIMINATOR)) return null
    if (d[10] !== STATS_SCHEMA) return null
    const u = (o: number) => new BN(d.subarray(o, o + 8), 'le')
    const i = (o: number) => new BN(d.subarray(o, o + 8), 'le').fromTwos(64).toNumber()
    const buckets: BN[] = []
    for (let k = 0; k < ALLOWANCE_BUCKETS; k++) buckets.push(u(192 + 8 * k))
    return {
        bump: d[8], version: d[9], schema: d[10], vaultBump: d[11], claimerBump: d[12],
        totalSolClaimed: u(16), totalUsdcClaimed: u(24), totalNippinBurned: u(32),
        burnCount: u(40), lastBurnUnix: i(48), burnCountSol: u(56), burnCountUsdc: u(64),
        burnNippinSol: u(72), burnNippinUsdc: u(80), burnPaidSol: u(88), burnPaidUsdc: u(96),
        starCount: u(104), starNippinPaid: u(112), lastStarUnix: i(120),
        claimedCurveSol: u(128), claimedCurveUsdc: u(136), claimedLpSol: u(144), claimedLpUsdc: u(152),
        claimedCreationSol: u(160), claimCount: u(168), lastClaimUnix: i(176),
        allowance: { head: i(184), buckets, base: u(296), baseUnix: i(304), rampOpenSince: i(312), vaultSolFunded: d[13] !== 0, vaultUsdcFunded: d[14] !== 0 },
        potBump: d[15], potRebateNippin: u(320), rewardCount: u(328), lastRewardUnix: i(336),
    }
}

// ---------------------------------------------------------------------------
// The state the pages show
// ---------------------------------------------------------------------------

export type BurnState = {
    addresses: BurnAddresses
    /** Quote token sitting in the vault, in SOL and raw. */
    waiting: number
    waitingRaw: BN
    /** Whether the vault alone allows a minimum burn. */
    burnable: boolean
    /** The decoded statistics, or null when the account does not exist yet. */
    stats: Stats | null
    /** The allowance part of them, for `maxNow` / `priceBurn`. */
    allowance: AllowanceState | null
    /** The discount ramp as the next burn would read it; null without statistics or history. */
    ramp: {
        /** Seconds of burnable time on the clock, settled to now. */
        elapsed: number
        discountBps: number
        /** The next whole per cent, and the burnable seconds until it. */
        nextBps: number
        nextIn: number
        /** Burnable seconds until 50%. */
        fullIn: number
        /** Whether the clock is running right now (coverage, allowance and the vault allow a burn). */
        burnableNow: boolean
    } | null
    /** Current NIPPIN supply, read off the mint — the figure Solscan shows. */
    supply: number | null
    goneTotal: number | null
    goneShare: number | null
    /** The pool's reserves, which set the price: the quote side EFFECTIVE (vault + virtual). */
    poolNippin: number | null
    poolQuote: number | null
    poolNippinRaw: BN | null
    poolQuoteRaw: BN | null
    /** The raw vault balance and the virtual correction, for the footer. */
    poolQuoteVaultRaw: BN | null
    poolVirtualQuoteRaw: BN | null
    /** False when the pool is too thin for the program to price against. */
    poolOk: boolean
    /** True when the virtual correction exceeds 2%: the program refuses to price. */
    pumpPaused: boolean
    history: {
        coverage: number
        /** Coverage ≥ MIN_HISTORY_COVERAGE once this transaction's own recording is counted. */
        canPress: boolean
        newestAgeSeconds: number | null
        /** The chain's clock the figures were computed against. */
        nowUnix: number
    } | null
    historyRaw: PriceHistory | null
    // --- the USDC side ---
    waitingUsdc: number
    waitingUsdcRaw: BN
    burnableUsdc: boolean
    refSolRaw: BN | null
    refUsdcRaw: BN | null
    usdcPerSol: number | null
    refOk: boolean
    /** Which of the vault's three token accounts already exist. */
    vaultHas: { quote: boolean; nippin: boolean; usdc: boolean }
    /** The rewards pot's NIPPIN balance (raw and whole); null while the account does not exist. */
    potRaw: BN | null
    pot: number | null
    /** What the next rebate is paid at, in per cent of the live price (100 = the live price) — `rebateShareOf`; null when it cannot be worked out. */
    rebateShare: number | null
}

/** A token account's raw amount from its account info; null when absent or not a token account. */
export function tokenAmountOf(info: { data: Uint8Array } | null): BN | null {
    if (!info || info.data.length < 72) return null
    return new BN(info.data.subarray(64, 72), 'le')
}

/**
 * Reads a token account's raw amount; null when it does not exist. A
 * read the chain did not answer THROWS — it is not "does not exist".
 */
export async function amountOf(conn: Connection, account: PublicKey): Promise<BN | null> {
    return tokenAmountOf(await conn.getAccountInfo(account))
}

/** Thrown by `burnState` when the chain could not be read — distinct from "not deployed" (null). */
export class ChainUnreadable extends Error {
    constructor(cause: unknown) { super('chain unreadable', { cause }); this.name = 'ChainUnreadable' }
}

/**
 * Everything the burn panel shows, in ONE `getMultipleAccounts` call of
 * twelve accounts plus the chain's clock: the free endpoints throttle per
 * request, and a dead endpoint is found out once. Returns null when the
 * program is not configured and throws `ChainUnreadable` when no endpoint
 * answered — the callers show "unknown", never zeros.
 */
export async function burnState(conn: Connection = connection as Connection): Promise<BurnState | null> {
    const addresses = burnAddresses()
    if (!addresses) return null

    let infos: (AccountInfo<Buffer> | null)[]
    try {
        infos = await conn.getMultipleAccountsInfo([
            addresses.vaultQuote, PUMP_POOL_BASE_ACCOUNT, PUMP_POOL_QUOTE_ACCOUNT, PUMP_POOL, addresses.stats, NIPPIN_MINT,
            addresses.vaultUsdc, RAYDIUM_SOL_VAULT, RAYDIUM_USDC_VAULT, addresses.vaultNippin, addresses.history,
            addresses.pot,
        ])
    } catch (e) {
        throw new ChainUnreadable(e)
    }
    const [
        vaultQuoteInfo, poolBaseInfo, poolQuoteInfo, poolInfo, statsInfo, mintInfo,
        vaultUsdcInfo, refSolInfo, refUsdcInfo, vaultNippinInfo, historyInfo, potInfo,
    ] = infos
    const potRaw = tokenAmountOf(potInfo)
    const waitingRaw = tokenAmountOf(vaultQuoteInfo)
    const poolBase = tokenAmountOf(poolBaseInfo)
    const poolQuoteVault = tokenAmountOf(poolQuoteInfo)
    const waitingUsdcRaw = tokenAmountOf(vaultUsdcInfo)
    const refSolRaw = tokenAmountOf(refSolInfo)
    const refUsdcRaw = tokenAmountOf(refUsdcInfo)
    const vaultNippinRaw = tokenAmountOf(vaultNippinInfo)
    // The chain's clock, not the browser's: the hour's window is cut at
    // minute boundaries, and the program cuts it with its own time. Asked
    // twice; without it the state is unread — figures cut with another
    // clock would be a guess.
    const chainClock = () => conn.getSlot().then(s => conn.getBlockTime(s)).catch(() => null)
    const nowUnix = await chainClock() ?? await chainClock()
    if (nowUnix === null) throw new ChainUnreadable(new Error('the chain\'s clock could not be read'))
    const history = historyInfo ? decodePriceHistory(historyInfo.data) : null
    const stats = statsInfo ? decodeStats(statsInfo.data) : null

    // The quote reserve as the program prices it: vault + virtual, and a
    // pause when the correction is beyond 2% or the pool is not a pump
    // pool the program accepts.
    const virtualQuote = poolInfo ? pumpVirtualQuote(poolInfo.owner, poolInfo.data) : null
    let poolQuote: BN | null = null
    let pumpPaused = false
    if (poolQuoteVault && virtualQuote) {
        poolQuote = effectiveQuoteReserve(poolQuoteVault, virtualQuote)
        if (!poolQuote) pumpPaused = true
    } else if (poolQuoteVault && poolInfo) {
        pumpPaused = true
    }

    const vaultHas = {
        quote: waitingRaw !== null,
        usdc: waitingUsdcRaw !== null,
        nippin: vaultNippinRaw !== null,
    }
    const waiting = waitingRaw ?? new BN(0)
    const waitingUsdc = waitingUsdcRaw ?? new BN(0)

    let coverage = 0
    let newestAgeSeconds: number | null = null
    let historyAfter = history   // the history with this transaction's own sample in it — what the handlers touch the clock on
    if (history) {
        // The coverage once this transaction's own recording has landed:
        // the program records first, then counts.
        const after = (poolQuote && poolBase) ? (recordSample(history, nowUnix, poolQuote, poolBase) ?? history) : history
        historyAfter = after
        coverage = historyScan(after, nowUnix, MIN_BURN_LAMPORTS, 0).coverage
        const newest = Math.max(0, ...history.buckets.map(b => b.minute))
        if (newest > 0) newestAgeSeconds = Math.max(0, nowUnix - newest * BUCKET_SECONDS)
    }

    let supply: number | null = null
    let supplyRaw: BN | null = null
    if (mintInfo && mintInfo.data.length >= 44) {
        supplyRaw = new BN(mintInfo.data.subarray(36, 44), 'le')
        supply = supplyRaw.toNumber() / 10 ** NIPPIN_DECIMALS
    }

    return {
        addresses,
        waitingRaw: waiting,
        waiting: waiting.toNumber() / 1e9,
        burnable: waiting.gte(MIN_BURN_LAMPORTS),
        stats,
        allowance: stats?.allowance ?? null,
        // the handlers record their own sample FIRST and touch the clock second
        ramp: rampState(stats?.allowance ?? null, historyAfter, nowUnix),
        supply,
        goneTotal: supplyRaw !== null
            ? NIPPIN_MINTED_RAW.sub(supplyRaw).toNumber() / 10 ** NIPPIN_DECIMALS : null,
        goneShare: supplyRaw !== null
            ? NIPPIN_MINTED_RAW.sub(supplyRaw).toNumber() / NIPPIN_MINTED_RAW.toNumber() * 100 : null,
        poolNippin: poolBase ? poolBase.toNumber() / 10 ** NIPPIN_DECIMALS : null,
        poolQuote: poolQuote ? poolQuote.toNumber() / 1e9 : null,
        poolNippinRaw: poolBase,
        poolQuoteRaw: poolQuote,
        poolQuoteVaultRaw: poolQuoteVault,
        poolVirtualQuoteRaw: virtualQuote,
        poolOk: !pumpPaused && poolDeepEnough(poolQuote, poolBase),
        pumpPaused,
        history: history ? {
            coverage,
            canPress: coverage >= MIN_HISTORY_COVERAGE,
            newestAgeSeconds,
            nowUnix,
        } : null,
        historyRaw: history,
        waitingUsdcRaw: waitingUsdc,
        waitingUsdc: waitingUsdc.toNumber() / 10 ** USDC_DECIMALS,
        burnableUsdc: waitingUsdc.gte(MIN_BURN_USDC),
        refSolRaw,
        refUsdcRaw,
        usdcPerSol: (refSolRaw && refUsdcRaw && !refSolRaw.isZero())
            ? (refUsdcRaw.toNumber() / 10 ** USDC_DECIMALS) / (refSolRaw.toNumber() / 1e9)
            : null,
        refOk: referenceDeepEnough(refSolRaw, refUsdcRaw),
        vaultHas,
        potRaw,
        pot: potRaw ? potRaw.toNumber() / 10 ** NIPPIN_DECIMALS : null,
        rebateShare: (historyAfter && poolQuote && poolBase) ? rebateShareOf(historyAfter, nowUnix, poolQuote, poolBase) : null,
    }
}

/** The pricing inputs out of a state, for the previews. */
export function pricingInputs(s: BurnState): PricingInputs | null {
    if (!s.poolQuoteRaw || !s.poolNippinRaw) return null
    return {
        poolQuoteRaw: s.poolQuoteRaw,
        poolNippinRaw: s.poolNippinRaw,
        history: s.historyRaw,
        nowUnix: s.history?.nowUnix ?? Math.floor(Date.now() / 1000),
        refSolRaw: s.refSolRaw,
        refUsdcRaw: s.refUsdcRaw,
        discountBps: s.ramp?.discountBps ?? 0,
    }
}

/**
 * The ramp as the next burn would read it: the clock settled to `nowUnix`
 * on a copy — the two-state clock's own answer from Stats as it stands,
 * the stored vault flags included (a transfer nobody claimed is seen by
 * the program at the next claim or burn of that currency, and so by this
 * preview) — the discount off it, and how long until the next whole per
 * cent and until the top (burnable time, not clock time). `burnableNow` is
 * the program's `burn_possible`. Null without the statistics or the
 * history.
 */
function rampState(allowance: AllowanceState | null, history: PriceHistory | null, nowUnix: number): BurnState['ramp'] {
    if (!allowance || !history) return null
    const { elapsed } = rampTouch(allowance, history, nowUnix)
    const discountBps = rampDiscountBps(elapsed)
    const nextBps = Math.min(Math.floor(discountBps / 100) * 100 + 100, RAMP_MAX_BPS)
    const nextIn = discountBps >= RAMP_MAX_BPS ? 0 : Math.max(0, (rampSecondsFor(nextBps) ?? elapsed) - elapsed)
    return { elapsed, discountBps, nextBps, nextIn, fullIn: Math.max(0, RAMP_FULL_SECONDS - elapsed), burnableNow: burnPossible(allowance, history, nowUnix) }
}

// ---------------------------------------------------------------------------
// Instructions
// ---------------------------------------------------------------------------

type Key = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }
const k = (pubkey: PublicKey, isWritable = false, isSigner = false): Key => ({ pubkey, isSigner, isWritable })

/**
 * Creates the statistics account and the price history. Once per
 * deployment, by anyone; it grants nobody anything. Order mirrors
 * `Initialize`.
 */
export function initializeIx(payer: PublicKey): TransactionInstruction | null {
    const a = burnAddresses()
    if (!a) return null
    return new TransactionInstruction({
        programId: a.program,
        // the pinned pool and its two vaults (the allowance base's seed), the two Raydium vaults (the first
        // minute's reference pair), then the pot, its mint and its token program, before the system program
        keys: [k(payer, true, true), k(a.stats, true), k(a.history, true), k(a.vaultAuthority), k(a.claimer),
            k(PUMP_POOL), k(PUMP_POOL_BASE_ACCOUNT), k(PUMP_POOL_QUOTE_ACCOUNT), k(RAYDIUM_SOL_VAULT), k(RAYDIUM_USDC_VAULT),
            k(a.pot, true), k(NIPPIN_MINT), k(TOKEN_2022_PROGRAM), k(SYSTEM_PROGRAM)],
        data: IX_INITIALIZE,
    })
}

/**
 * Writes the pinned pool's current reading into the hour's slot for this
 * minute. No signer; the app puts it into the trades, launches and claims
 * of the launched tokens, under the per-transaction simulation guard. A
 * writer can only RAISE the floor the program will demand. Order mirrors
 * `RecordPrice`.
 */
export function recordPriceIx(): TransactionInstruction | null {
    const a = burnAddresses()
    if (!a) return null
    return new TransactionInstruction({
        programId: a.program,
        // The two Raydium vaults ride too — the minute's reference pair, read, never called
        keys: [k(a.history, true), k(a.stats, true), k(PUMP_POOL), k(PUMP_POOL_BASE_ACCOUNT), k(PUMP_POOL_QUOTE_ACCOUNT), k(RAYDIUM_SOL_VAULT), k(RAYDIUM_USDC_VAULT)],
        data: IX_RECORD_PRICE,
    })
}

/**
 * Makes sure the vault's token accounts exist, as idempotent instructions
 * to put in front of a burn. Whoever sends the first pays the rent, once.
 */
export function ensureVaultAccountsIxs(
    payer: PublicKey,
    which?: { quote?: boolean; nippin?: boolean; usdc?: boolean },
): TransactionInstruction[] {
    const a = burnAddresses()
    if (!a) return []
    const w = which ?? { quote: true, nippin: true, usdc: true }
    const out: TransactionInstruction[] = []
    if (w.quote) out.push(createAssociatedTokenAccountIdempotentInstruction(
        payer, a.vaultQuote, a.vaultAuthority, WSOL_MINT, TOKEN_PROGRAM))
    if (w.nippin) out.push(createAssociatedTokenAccountIdempotentInstruction(
        payer, a.vaultNippin, a.vaultAuthority, NIPPIN_MINT, TOKEN_2022_PROGRAM))
    if (w.usdc) out.push(createAssociatedTokenAccountIdempotentInstruction(
        payer, a.vaultUsdc, a.vaultAuthority, USDC_MINT, TOKEN_PROGRAM))
    return out
}

/**
 * The SOL burn, as instructions: the vault's accounts if missing, the
 * caller's WSOL account if missing, the burn itself, and the unwrap: the
 * caller's WSOL account is ALWAYS closed behind the payout (one rule, as
 * on the swap side), so the SOL arrives as plain SOL, and a WSOL balance
 * the caller held before comes back as plain SOL with it — a close
 * returns every lamport to its owner. The order inside the burn mirrors
 * `CrankBurnQuoted` exactly, the event-CPI pair last.
 */
export function burnQuotedIxs(opts: {
    caller: PublicKey
    callerNippinAccount: PublicKey
    /** The caller's WSOL ATA (`ataOf(caller, WSOL_MINT, TOKEN_PROGRAM)`): created if missing, closed behind the payout. */
    callerQuoteAccount: PublicKey
    /** Lamports to pay out, between the minimum and min(vault, max now). Explicit — zero is refused. */
    spend: BN
    /** The most NIPPIN the caller hands over; zero for no cap (scripts). */
    maxDelivery?: BN
    state: BurnState
}): TransactionInstruction[] {
    const a = opts.state.addresses
    const has = opts.state.vaultHas
    const out: TransactionInstruction[] = []
    out.push(...ensureVaultAccountsIxs(opts.caller, { quote: !has.quote, nippin: !has.nippin, usdc: false }))
    out.push(createAssociatedTokenAccountIdempotentInstruction(
        opts.caller, opts.callerQuoteAccount, opts.caller, WSOL_MINT, TOKEN_PROGRAM))
    out.push(new TransactionInstruction({
        programId: a.program,
        keys: [
            k(opts.caller, true, true),
            k(a.stats, true),
            k(a.history, true),
            k(a.vaultAuthority),
            k(NIPPIN_MINT, true),
            k(opts.callerNippinAccount, true),
            k(a.vaultNippin, true),
            k(a.vaultQuote, true),
            k(opts.callerQuoteAccount, true),
            k(PUMP_POOL),
            k(PUMP_POOL_BASE_ACCOUNT),
            k(PUMP_POOL_QUOTE_ACCOUNT),
            k(RAYDIUM_SOL_VAULT),      // the minute's reference pair is recorded by the SOL burn too
            k(RAYDIUM_USDC_VAULT),
            k(TOKEN_2022_PROGRAM),
            k(TOKEN_PROGRAM),
            ...eventCpiKeys(a),
        ],
        data: Buffer.concat([IX_CRANK_BURN_QUOTED, u64(opts.spend), u64(opts.maxDelivery ?? new BN(0))]),
    }))
    // always: plain SOL for the caller, rent back, nothing left wrapped
    out.push(createCloseAccountInstruction(
        opts.callerQuoteAccount, opts.caller, opts.caller, [], TOKEN_PROGRAM))
    return out
}

/** The USDC twin: no wrapping, two read-only reference accounts. Mirrors `CrankBurnQuotedUsdc`. */
export function burnUsdcIxs(opts: {
    caller: PublicKey
    callerNippinAccount: PublicKey
    callerUsdcAccount: PublicKey
    spend: BN
    maxDelivery?: BN
    state: BurnState
}): TransactionInstruction[] {
    const a = opts.state.addresses
    const has = opts.state.vaultHas
    const out: TransactionInstruction[] = []
    out.push(...ensureVaultAccountsIxs(opts.caller, { quote: false, nippin: !has.nippin, usdc: !has.usdc }))
    out.push(createAssociatedTokenAccountIdempotentInstruction(
        opts.caller, opts.callerUsdcAccount, opts.caller, USDC_MINT, TOKEN_PROGRAM))
    out.push(new TransactionInstruction({
        programId: a.program,
        keys: [
            k(opts.caller, true, true),
            k(a.stats, true),
            k(a.history, true),
            k(a.vaultAuthority),
            k(NIPPIN_MINT, true),
            k(opts.callerNippinAccount, true),
            k(a.vaultNippin, true),
            k(a.vaultUsdc, true),
            k(opts.callerUsdcAccount, true),
            k(PUMP_POOL),
            k(PUMP_POOL_BASE_ACCOUNT),
            k(PUMP_POOL_QUOTE_ACCOUNT),
            k(RAYDIUM_SOL_VAULT),
            k(RAYDIUM_USDC_VAULT),
            k(TOKEN_2022_PROGRAM),
            k(TOKEN_PROGRAM),
            ...eventCpiKeys(a),
        ],
        data: Buffer.concat([IX_CRANK_BURN_QUOTED_USDC, u64(opts.spend), u64(opts.maxDelivery ?? new BN(0))]),
    }))
    return out
}

/**
 * The claim of one pool's curve fee into the vault, to ride inside a
 * trade. No signer of its own. `vaultBaseAccount` is any token account
 * the vault owns — with `maxBase = 0` (the default) nothing is
 * transferred into it, so the token's first claim needs no new account;
 * the app passes the vault's NIPPIN account there. The quote receiver is
 * the vault's associated account for the pool's quote (derived in the
 * program). Order mirrors `CrankClaim`, the event-CPI pair last.
 */
export function claimCurveFeeIx(opts: {
    config: PublicKey
    pool: PublicKey
    baseMint: PublicKey
    quoteMint: PublicKey
    baseTokenProgram: PublicKey
    /**
     * The vault's token account that stands in the (untouched) base-receiver
     * slot; by default the vault's NIPPIN account. It must DIFFER from the
     * quote receiver: the DBC program is Anchor and refuses two mutable
     * accounts with one key (`ConstraintDuplicateMutableAccount`, 2040).
     */
    vaultBaseAccount?: PublicKey
    maxBase?: BN
    maxQuote?: BN
}): TransactionInstruction | null {
    const a = burnAddresses()
    if (!a) return null
    const quoteIsUsdc = opts.quoteMint.equals(USDC_MINT)
    return new TransactionInstruction({
        programId: a.program,
        keys: [
            k(a.stats, true),
            k(a.claimer),
            k(dbcPoolAuthority()),
            k(opts.config),
            k(opts.pool, true),
            k(opts.vaultBaseAccount ?? a.vaultNippin, true),
            k(quoteIsUsdc ? a.vaultUsdc : a.vaultQuote, true),
            k(dbcTokenVault(opts.pool, opts.baseMint), true),
            k(dbcTokenVault(opts.pool, opts.quoteMint), true),
            k(opts.baseMint),
            k(opts.quoteMint),
            k(opts.baseTokenProgram),
            k(TOKEN_PROGRAM),
            k(dbcEventAuthority()),
            k(DBC_PROGRAM),
            ...eventCpiKeys(a),
        ],
        data: Buffer.concat([IX_CRANK_CLAIM, u64(opts.maxBase ?? new BN(0)), u64(opts.maxQuote ?? U64_MAX)]),
    })
}

/**
 * The claim of a migrated pool's locked position fee, to ride inside a
 * DAMM v2 trade. The claimer PDA owns the position and signs inside;
 * both receivers must be the vault's, the quote one its associated
 * account for WSOL or USDC. Order mirrors `CrankClaimLp`.
 */
export function claimLpFeeIx(opts: {
    pool: PublicKey
    position: PublicKey
    positionNftAccount: PublicKey
    tokenAMint: PublicKey
    tokenBMint: PublicKey
    tokenAVault: PublicKey
    tokenBVault: PublicKey
    tokenAProgram: PublicKey
    tokenBProgram: PublicKey
    /** Which of the two mints is the quote currency (WSOL or USDC). */
    quoteMint: PublicKey
}): TransactionInstruction | null {
    const a = burnAddresses()
    if (!a) return null
    const aIsQuote = opts.tokenAMint.equals(opts.quoteMint)
    const quoteAccount = opts.quoteMint.equals(USDC_MINT) ? a.vaultUsdc : a.vaultQuote
    const baseMint = aIsQuote ? opts.tokenBMint : opts.tokenAMint
    const baseProgram = aIsQuote ? opts.tokenBProgram : opts.tokenAProgram
    const baseAccount = ataOf(a.vaultAuthority, baseMint, baseProgram)
    return new TransactionInstruction({
        programId: a.program,
        keys: [
            k(a.stats, true),
            k(a.claimer),
            k(quoteAccount, true),
            k(dammPoolAuthority()),
            k(opts.pool),
            k(opts.position, true),
            k(aIsQuote ? quoteAccount : baseAccount, true),
            k(aIsQuote ? baseAccount : quoteAccount, true),
            k(opts.tokenAVault, true),
            k(opts.tokenBVault, true),
            k(opts.tokenAMint),
            k(opts.tokenBMint),
            k(opts.positionNftAccount),
            k(opts.tokenAProgram),
            k(opts.tokenBProgram),
            k(dammEventAuthority()),
            k(DAMM_V2_PROGRAM),
            ...eventCpiKeys(a),
        ],
        data: IX_CRANK_CLAIM_LP,
    })
}

/** The vault's token account a DAMM claim pays the base side into (must exist). */
export function lpClaimBaseAccount(baseMint: PublicKey, baseProgram: PublicKey): { address: PublicKey; create: (payer: PublicKey) => TransactionInstruction } | null {
    const a = burnAddresses()
    if (!a) return null
    const address = ataOf(a.vaultAuthority, baseMint, baseProgram)
    return {
        address,
        create: (payer: PublicKey) => createAssociatedTokenAccountIdempotentInstruction(
            payer, address, a.vaultAuthority, baseMint, baseProgram),
    }
}

/**
 * The claim of one pool's creation fee into the vault's WSOL account —
 * rides in the launch transaction itself; anyone may send it later for a
 * pool launched without the app. Order mirrors `CrankClaimCreationFee`.
 */
export function claimCreationFeeIx(opts: { config: PublicKey; pool: PublicKey }): TransactionInstruction | null {
    const a = burnAddresses()
    if (!a) return null
    return new TransactionInstruction({
        programId: a.program,
        keys: [
            k(a.stats, true),
            k(a.claimer),
            k(opts.config),
            k(opts.pool, true),
            k(a.vaultQuote, true),
            k(dbcEventAuthority()),
            k(DBC_PROGRAM),
            k(TOKEN_PROGRAM),
            ...eventCpiKeys(a),
        ],
        data: IX_CRANK_CLAIM_CREATION_FEE,
    })
}

/** Where a viewer can look the vault up for themselves. */
export function vaultExplorerUrl(address: PublicKey) {
    return `https://solscan.io/account/${address.toBase58()}`
}

/** The NIPPIN mint on Solscan — where "Current Supply" is the same number the panel shows. */
export function mintExplorerUrl() {
    return `https://solscan.io/token/${NIPPIN_MINT.toBase58()}`
}

// ---------------------------------------------------------------------------
// Stars
// ---------------------------------------------------------------------------

/** The star account of a token: PDA ["stars", mint] under the program. */
export function starAddress(mint: PublicKey): PublicKey | null {
    const a = burnAddresses()
    if (!a) return null
    return PublicKey.findProgramAddressSync([Buffer.from('stars'), mint.toBuffer()], a.program)[0]
}

type TokenStars = {
    bump: number; mint: PublicKey; stars: BN; lastStarUnix: number
    /** The stars' weight for Trending in lamports (decayed to `scoreUnix` — `decayBig` it to now with the registry's arithmetic). */
    score: BN
    scoreUnix: number
}

/**
 * TokenStars: 8 bytes of discriminator, bump u8, mint 32 bytes, stars
 * u64, last_star_unix i64, then score u64 and score_unix i64 — 73 bytes
 * of the account's 89.
 */
export function decodeTokenStars(data: Buffer | Uint8Array): TokenStars | null {
    const d = Buffer.from(data)
    if (d.length < 73 || !d.subarray(0, 8).equals(TOKEN_STARS_DISCRIMINATOR)) return null
    return {
        bump: d[8],
        mint: new PublicKey(d.subarray(9, 41)),
        stars: new BN(d.subarray(41, 49), 'le'),
        lastStarUnix: new BN(d.subarray(49, 57), 'le').fromTwos(64).toNumber(),
        score: new BN(d.subarray(57, 65), 'le'),
        scoreUnix: new BN(d.subarray(65, 73), 'le').fromTwos(64).toNumber(),
    }
}

/**
 * What `stars` stars cost right now, in raw NIPPIN — the program's
 * arithmetic in its order: ten dollars through the hour's reference mark
 * into lamports, that priced against the pool and held up by the hour's mark
 * with a ZERO discount, then times the count. Null when the reference or
 * the pool is too thin, or the hour has fewer than MIN_HISTORY_COVERAGE
 * readings once this transaction's own recording is counted.
 */
export function starCost(
    stars: number, p: PricingInputs,
): { one: BN; cost: BN; coverage: number } | null {
    if (stars < 1 || stars > MAX_STARS_PER_INSTRUCTION || !Number.isInteger(stars)) return null
    if (!poolDeepEnough(p.poolQuoteRaw, p.poolNippinRaw)) return null
    const lamports = usdcLamportsFor(STAR_PRICE_USDC, p)   // through the hour's reference mark
    if (!lamports) return null
    const { floor: one, coverage } = floorAgainstHistory(
        lamports, p.poolQuoteRaw, p.poolNippinRaw, 0, p.history, p.nowUnix)
    if (one.isZero() || coverage < MIN_HISTORY_COVERAGE) return null
    return { one, cost: one.muln(stars), coverage }
}

/**
 * The instruction that buys `stars` stars for `mint`, paying the buyer's
 * NIPPIN into the pot. `maxNippin` is the most NIPPIN the buyer will give.
 * Order mirrors `StarToken`, the event-CPI pair last.
 */
export function starIx(opts: {
    buyer: PublicKey
    buyerNippinAccount: PublicKey
    mint: PublicKey
    stars: number
    maxNippin: BN
}): TransactionInstruction | null {
    const a = burnAddresses()
    const tokenStars = starAddress(opts.mint)
    if (!a || !tokenStars) return null
    return new TransactionInstruction({
        programId: a.program,
        keys: [
            k(opts.buyer, true, true),
            k(a.stats, true),
            k(a.history, true),
            k(opts.mint),
            k(tokenStars, true),
            k(opts.buyerNippinAccount, true),
            k(a.pot, true),                  // the pot the star pays into
            k(PUMP_POOL),
            k(PUMP_POOL_BASE_ACCOUNT),
            k(PUMP_POOL_QUOTE_ACCOUNT),
            k(RAYDIUM_SOL_VAULT),
            k(RAYDIUM_USDC_VAULT),
            k(TOKEN_2022_PROGRAM),
            k(SYSTEM_PROGRAM),
            ...eventCpiKeys(a),
        ],
        data: Buffer.concat([IX_STAR_TOKEN, u64(new BN(opts.stars)), u64(opts.maxNippin)]),
    })
}

/**
 * The rebate rider. Appended by the app to every buy and sell of a
 * launched token (curve and pool), optional under the simulation guard:
 * the program proves the trade by the app-fee transfer this payer made
 * in the same transaction and pays the fee's worth in NIPPIN out of the
 * pot into the payer's NIPPIN associated account. Order mirrors
 * `RewardTrade`, the event-CPI pair last.
 */
export function rewardTradeIx(payer: PublicKey, launchPool: PublicKey): TransactionInstruction | null {
    const a = burnAddresses()
    if (!a) return null
    return new TransactionInstruction({
        programId: a.program,
        keys: [
            k(payer, true, true),
            k(a.stats, true),
            k(a.history, true),
            k(a.vaultAuthority),
            k(a.pot, true),
            k(ataOf(payer, NIPPIN_MINT, TOKEN_2022_PROGRAM), true),
            k(PUMP_POOL),
            k(PUMP_POOL_BASE_ACCOUNT),
            k(PUMP_POOL_QUOTE_ACCOUNT),
            k(RAYDIUM_SOL_VAULT),
            k(RAYDIUM_USDC_VAULT),
            k(TOKEN_2022_PROGRAM),
            k(INSTRUCTIONS_SYSVAR),
            k(launchPool),                       // the traded token's DBC pool
            ...eventCpiKeys(a),
        ],
        data: IX_REWARD_TRADE,
    })
}
export const INSTRUCTIONS_SYSVAR = new PublicKey('Sysvar1nstructions1111111111111111111111111')

/**
 * The rebate rider as a trade appends it, the account creation always along:
 * first the IDEMPOTENT creation of the trader's own NIPPIN associated account
 * — a no-op when it exists, their rent (≈ 0.0015 SOL once) and their account
 * to keep when it does not — then the reward, which depends on it. The
 * creation is there for the reward alone, so it goes when the reward goes
 * (`onlyFor`); both are optional under the simulation guard. `launchPool` is
 * the traded token's DBC pool, which the program reads to tell a trade of
 * this launchpad from anything else in the transaction.
 *
 * Why always: a per-session cache of "does the account exist" could be wrong
 * (a wallet that closed the account mid-session), and a rebate paid into a
 * missing account fails with an error that carries no custom code — on which
 * the guard takes every rider off the trade, the claim and the recording
 * with the rebate. Eleven bytes a trade buy a rider that cannot be wrong
 * about the account. No chain read, no cache.
 */
export function rewardRide(payer: PublicKey, offset: number, launchPool: PublicKey): { instructions: TransactionInstruction[]; optional: Optional[] } {
    const reward = rewardTradeIx(payer, launchPool)
    if (!reward) return { instructions: [], optional: [] }
    const ata = ataOf(payer, NIPPIN_MINT, TOKEN_2022_PROGRAM)
    return {
        instructions: [createAssociatedTokenAccountIdempotentInstruction(payer, ata, payer, NIPPIN_MINT, TOKEN_2022_PROGRAM), reward],
        optional: [{ index: offset, kind: 'rewardAccount', dependents: [offset + 1], onlyFor: offset + 1 }, { index: offset + 1, kind: 'reward' }],
    }
}

/**
 * What a constant-product pool with these reserves would GIVE for
 * `spend` lamports, rounded DOWN — the program's `payout_from_reserves`
 * (the floor's formula rounds up: an amount the caller must meet).
 */
export function payoutFromReserves(spend: BN, reserveQuote: BN, reserveBase: BN): BN | null {
    if (reserveQuote.isZero() || reserveBase.isZero()) return null
    return reserveBase.mul(spend).div(reserveQuote.add(spend))
}

/**
 * The rebate for `feeLamports` — the program's `rebate_nippin`: the
 * fewest NIPPIN the hour's recorded readings and the live one would give,
 * scaled by `REBATE_BPS_OF_FEE_TRANSFER`; ZERO while fewer than
 * MIN_HISTORY_COVERAGE minutes carry a sample (the program pays
 * nothing and succeeds; the light is red then), null only for empty live
 * reserves.
 */
export function rebateNippin(history: PriceHistory, nowUnix: number, liveQ: BN, liveB: BN, feeLamports: BN): BN | null {
    const nowMinute = minuteOf(nowUnix)
    let fewest = payoutFromReserves(feeLamports, liveQ, liveB)
    if (!fewest) return null
    let coverage = 0
    for (const s of history.buckets) {
        if (s.minute === 0 || s.minute > nowMinute || nowMinute - s.minute >= HISTORY_BUCKETS) continue
        coverage++
        const p = payoutFromReserves(feeLamports, s.reserveQuote, s.reserveBase)
        if (p && p.lt(fewest)) fewest = p
    }
    // A thin hour pays nothing — and the instruction succeeds (the trade lands)
    if (coverage < MIN_HISTORY_COVERAGE) return new BN(0)
    return fewest.muln(REBATE_BPS_OF_FEE_TRANSFER).divn(10_000)
}

/**
 * What the next rebate is paid at, in whole per cent of the live price. The rebate is the fewest NIPPIN any recorded
 * reading of the hour or the live one gives (`rebateNippin`), so one minute whose recorded reading is a pumped price
 * lowers every rebate of the following hour. The figure is the handler's arithmetic for the app fee of a 1 SOL
 * trade over what the live reserves alone would give; `history` is the history with this transaction's own sample in
 * it, as the handler reads it.
 */
export function rebateShareOf(history: PriceHistory, nowUnix: number, liveQ: BN, liveB: BN): number | null {
    const fee = new BN(4_500_000)
    const live = payoutFromReserves(fee, liveQ, liveB)
    const paid = rebateNippin(history, nowUnix, liveQ, liveB, fee)
    if (!live || live.isZero() || !paid) return null
    return paid.muln(100).div(live).toNumber()
}

/**
 * Whether the next app trade gets its rebate (the light beside the trade
 * buttons): the pot exists and holds NIPPIN, the pool prices, and the hour
 * carries thirty recorded minutes once this transaction's own recording is
 * counted.
 */
export function rebateOpen(s: BurnState): boolean {
    return !!s.potRaw && s.potRaw.gtn(0) && s.poolOk && !s.pumpPaused && !!s.history && s.history.canPress
}

/** A token's star account on Solscan — the count, verifiable by anyone. */
export function starExplorerUrl(mint: PublicKey) {
    const a = starAddress(mint)
    if (!a) return null
    return `https://solscan.io/account/${a.toBase58()}`
}

// ---------------------------------------------------------------------------
// Events — what the program says, read back out of a transaction. The rehearsal
// and the adversarial run read them (a run proves by them what a transaction
// did), a test decodes ones it has built; no page of the app does.
// ---------------------------------------------------------------------------

export type ProgramEvent =
    | { kind: 'Burned'; caller: PublicKey; quoteMint: PublicKey; spend: BN; nippinBurned: BN; unix: number; discountBps: number }
    | { kind: 'Claimed'; source: PublicKey; quoteMint: PublicKey; gained: BN; claimKind: 0 | 1 | 2; unix: number }
    | { kind: 'Starred'; mint: PublicKey; buyer: PublicKey; stars: BN; nippinPaid: BN; totalStars: BN; unix: number }
    | { kind: 'Rewarded'; trader: PublicKey; feeLamports: BN; nippin: BN; unix: number }

/** One event out of its Borsh bytes (discriminator first). Null for anything else. */
export function decodeEvent(d: Buffer): ProgramEvent | null {
    if (d.length < 8) return null
    const disc = d.subarray(0, 8)
    const pk = (o: number) => new PublicKey(d.subarray(o, o + 32))
    const u = (o: number) => new BN(d.subarray(o, o + 8), 'le')
    const i = (o: number) => new BN(d.subarray(o, o + 8), 'le').fromTwos(64).toNumber()
    if (disc.equals(EVENT_DISCRIMINATORS.Burned) && d.length === 8 + 32 + 32 + 8 + 8 + 8 + 8) {
        return { kind: 'Burned', caller: pk(8), quoteMint: pk(40), spend: u(72), nippinBurned: u(80), unix: i(88), discountBps: u(96).toNumber() }
    }
    if (disc.equals(EVENT_DISCRIMINATORS.Claimed) && d.length === 8 + 32 + 32 + 8 + 1 + 8) {
        const kd = d[80]
        if (kd > 2) return null
        return { kind: 'Claimed', source: pk(8), quoteMint: pk(40), gained: u(72), claimKind: kd as 0 | 1 | 2, unix: i(81) }
    }
    if (disc.equals(EVENT_DISCRIMINATORS.Starred) && d.length === 8 + 32 + 32 + 8 + 8 + 8 + 8) {
        return { kind: 'Starred', mint: pk(8), buyer: pk(40), stars: u(72), nippinPaid: u(80), totalStars: u(88), unix: i(96) }
    }
    if (disc.equals(EVENT_DISCRIMINATORS.Rewarded) && d.length === 8 + 32 + 8 + 8 + 8) {
        return { kind: 'Rewarded', trader: pk(8), feeLamports: u(40), nippin: u(48), unix: i(56) }
    }
    return null
}

/**
 * The program's events out of a transaction's inner instructions: each
 * `emit_cpi!` is a self-CPI whose data is the event-CPI tag, the event's
 * discriminator and its fields. Only instructions whose program is OURS
 * count — another program's self-CPI with the same tag is skipped.
 * `instructions` are the inner instructions' (programId, data) pairs as
 * the caller decoded them from `getTransaction`.
 */
export function parseEventsFromInner(
    instructions: readonly { programId: PublicKey; data: Buffer | Uint8Array }[],
): ProgramEvent[] {
    const a = burnAddresses()
    if (!a) return []
    const out: ProgramEvent[] = []
    for (const ix of instructions) {
        if (!ix.programId.equals(a.program)) continue
        const d = Buffer.from(ix.data)
        if (d.length < 16 || !d.subarray(0, 8).equals(EVENT_CPI_TAG)) continue
        const ev = decodeEvent(d.subarray(8))
        if (ev) out.push(ev)
    }
    return out
}
