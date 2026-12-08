/**
 * The live price of a graduated token: the DBC pool's `sqrtPrice`
 * freezes at migration, so once a token has graduated its price and
 * market cap come from the DAMM v2 pool the migration created — in the
 * catalog, in the lists and on the token page alike. Before graduation
 * the curve's own price stands.
 *
 * The DAMM v2 pool's `sqrtPrice` is Q64.64 of token B per token A in raw
 * units. When the token is A the formula is the curve's; when the quote
 * is A the figure is token per quote with the decimals swapped, and the
 * price is its inverse.
 */
import { PublicKey } from '@solana/web3.js'
import BN from 'bn.js'
import { QUOTES, TOKEN_DECIMALS, TOTAL_SUPPLY } from './constants.ts'
import { sqrtPriceToPrice, type PoolRow } from './dbc.ts'
import { cpAmm } from './damm.ts'

type PoolAccount = { sqrtPrice: BN; tokenAMint: PublicKey; tokenBMint: PublicKey }

/**
 * A token price for the eye (the token page and the catalog alike): at
 * or above 0.01 as a plain decimal with four places; below, in the
 * zero-count form the screeners use — "0.0₇321" is 0.0000000321: the
 * subscript is the number of zeros after the point (the shown one among
 * them), then three significant digits. 0 stays "0". When the three
 * digits round up to 1000 the carry goes into the zero count (0.00099996
 * is "0.0₂100", as 0.001 is).
 */
export function smallPrice(v: number): string {
    if (!(v > 0)) return '0'
    if (v >= 0.01) return v.toLocaleString('en-US', { maximumFractionDigits: 4 })
    let zeros = Math.floor(-Math.log10(v))                // 3.21e-8 → 7 zeros after the point
    let sig = Math.round(v * 10 ** (zeros + 3))           // three significant digits — or 1000, on a carry or an exact power of ten
    if (sig >= 1000) { sig = Math.round(sig / 10); zeros -= 1 }
    const sub = String(zeros).replace(/\d/g, d => '₀₁₂₃₄₅₆₇₈₉'[Number(d)])
    return `0.0${sub}${sig}`
}

/**
 * True for an amount that is something and would be WRITTEN as nothing at the digits shown. The page writes "< 0.0001"
 * there. What rounds up to the last digit shown is written as that digit, and zero is zero.
 */
export function belowShown(value: number, digits: number): boolean {
    return value > 0 && value < 0.5 * 10 ** -digits
}

/**
 * `value` cut to `digits` decimals and never rounded up — what a guaranteed minimum is written as: "At least 0.123457"
 * must not be more than the trade carries. The app's amounts have at most fifteen significant digits at the digits it
 * shows (lamports at six, a token's raw units at six or at two), so the figure is read to fifteen digits first — a
 * float's tail is gone then: 1.005 is held as 1.00499999999999989 — and what is left is cut, not rounded.
 */
export function floorShown(value: number, digits: number): number {
    const unit = 10 ** digits
    return Math.floor(Number((value * unit).toPrecision(15))) / unit
}

/** Quote per token from a DAMM v2 pool's state; null when the token is on neither side. */
export function dammPriceOf(state: PoolAccount, baseMint: PublicKey, quoteDecimals: number): number | null {
    if (state.tokenAMint.equals(baseMint)) return sqrtPriceToPrice(state.sqrtPrice, quoteDecimals)
    if (state.tokenBMint.equals(baseMint)) {
        const sq = Number(state.sqrtPrice.toString()) / 2 ** 64
        const tokenPerQuote = sq * sq * 10 ** (quoteDecimals - TOKEN_DECIMALS)
        return tokenPerQuote > 0 ? 1 / tokenPerQuote : null
    }
    return null
}

/** The same from the raw account, through the cp-amm SDK's decoder; null when it is not a pool. */
export function dammPriceFromAccount(data: Uint8Array, baseMint: PublicKey, quoteDecimals: number): number | null {
    try {
        const st = cpAmm._program.coder.accounts.decode('pool', Buffer.from(data)) as PoolAccount
        return dammPriceOf(st, baseMint, quoteDecimals)
    } catch { return null }
}

/** One row brought to the live price from a DAMM pool state already in hand (the token page). */
export function priced(row: PoolRow, state: PoolAccount | null): PoolRow {
    if (!row.isMigrated || !state) return row
    const p = dammPriceOf(state, new PublicKey(row.baseMint), QUOTES[row.quote].decimals)
    return p === null ? row : { ...row, price: p, marketCap: p * TOTAL_SUPPLY }
}

/**
 * Whether a row has a live price: a curve's own, or a graduated token's once its DAMM pool's state is in hand and
 * prices it. Without that state the row still carries the curve's last price, which froze at the migration — a figure
 * no page shows.
 */
export function hasLivePrice(row: PoolRow, state: PoolAccount | null): boolean {
    return !row.isMigrated || (state !== null && dammPriceOf(state, new PublicKey(row.baseMint), QUOTES[row.quote].decimals) !== null)
}
