/**
 * Turning amount input into raw amounts — without floating point.
 *
 * Why this file exists. The naive conversion,
 *
 *     new BN(Math.floor(amount * 10 ** decimals))
 *
 * crashes or miscalculates on ordinary inputs:
 *
 *   "0x10"            -> Number() turns this into 16. The user buys for
 *                        16 SOL with no error message. That is worse
 *                        than a crash.
 *   "1e9", "Infinity" -> pass the "n > 0" check and then make BN throw:
 *                        "Assertion failed".
 *   "10000000"        -> 10 million SOL is 1e16 lamports, above 2^53.
 *                        Math.floor returns an imprecise number, BN throws.
 *   "0.0000000001"    -> becomes 0 lamports but counts as valid. The user
 *                        pays a network fee to swap nothing.
 *   "0.1234567891234" -> silently truncated.
 *
 * So the conversion here works on the STRING: integer part and fraction
 * split apart, the fraction padded to the number of decimals, then
 * concatenated and handed to BN as a decimal string. No 2^53 ceiling, no
 * rounding, and no number formats the user did not mean.
 */
import BN from 'bn.js'

/**
 * A raw amount as the amount field takes it: every digit, no rounding, no grouping — "0.857719477" for 857,719,477
 * lamports (the last buy of a curve must be what is left to the raw unit, so the figure offered is exact).
 */
export function rawToText(raw: BN, decimals: number): string {
    const s = raw.toString().padStart(decimals + 1, '0')
    const whole = s.slice(0, s.length - decimals)
    const fraction = decimals > 0 ? s.slice(s.length - decimals).replace(/0+$/, '') : ''
    return fraction ? `${whole}.${fraction}` : whole
}

/**
 * A raw amount as a figure to DRAW. Never throws: a counter past 2^53 loses its last digits, not the page — `BN.toNumber()`
 * throws there, and a counter of the chain that only grows (what the stars paid into the pot, what the pot paid out) gets
 * there.
 */
export function rawToFloat(raw: BN, decimals: number): number {
    return Number(raw.toString()) / 10 ** decimals
}

type AmountResult =
    | { ok: true; raw: BN; text: string; truncated: boolean }
    | { ok: false; error: string; params?: Record<string, string | number> }

/** Digits only, at most one separator, an optional sign. */
const ALLOWED = /^[+-]?\d*([.,]\d*)?$/

/**
 * What a Chinese input method in full-width mode types for an amount: the full-width digits, and for the separator the
 * ideographic full stop, the full-width full stop or the full-width comma — read as the digits and the separators they
 * stand for. Nothing else is folded: Arabic-Indic digits, superscripts and letters are not what a keyboard types for a number
 * here, and stay refused.
 */
function asTyped(input: string): string {
    return input
        .replace(/[\uff10-\uff19]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
        .replace(/[\u3002\uff0e]/g, '.')
        .replace(/\uff0c/g, ',')
}

/**
 * An upper bound so that a typo does not turn into an absurd
 * transaction. Not technically necessary — BN handles arbitrary size —
 * but it stops "100" from accidentally becoming "1000000" and the wallet
 * showing a transaction nobody intended.
 */
export const MAX_SOL = 100_000
export const MAX_TOKEN = 1_000_000_000

export function parseAmount(
    input: string,
    decimals: number,
    maximum: number,
): AmountResult {
    const t = asTyped(String(input).trim())

    if (t === '') return { ok: false, error: 'amountEmpty' }

    if (!ALLOWED.test(t)) {
        // Name the common cases individually instead of just "invalid".
        if (/^0[xXbBoO]/.test(t)) return { ok: false, error: 'amountNotDecimal', params: { input: t } }
        if (/[eE]/.test(t)) return { ok: false, error: 'amountNoExponent' }
        if (/infinity|nan/i.test(t)) return { ok: false, error: 'amountNotANumber' }
        if ((t.match(/[.,]/g) ?? []).length > 1) return { ok: false, error: 'amountOneSeparator' }
        return { ok: false, error: 'amountDigitsOnly' }
    }

    if (t.startsWith('-')) return { ok: false, error: 'amountNegative' }

    const unsigned = t.replace(/^\+/, '')
    const [intRaw = '', fracRaw = ''] = unsigned.split(/[.,]/)
    // Drop leading zeroes right here, otherwise "00001" stays "00001"
    // later on and "000.000" is not recognised as zero.
    const int = (intRaw.replace(/^0+/, '') || '0')

    if (int === '0' && /^0*$/.test(fracRaw)) {
        return { ok: false, error: 'amountZero' }
    }

    // Too many decimal places: the rest would be lost on chain.
    const truncated = fracRaw.length > decimals
    const frac = fracRaw.slice(0, decimals).padEnd(decimals, '0')

    // Now the actual conversion — purely over strings.
    const rawText = (int + frac).replace(/^0+(?=\d)/, '')
    let raw: BN
    try {
        raw = new BN(rawText, 10)
    } catch {
        return { ok: false, error: 'amountNotConvertible' }
    }

    if (raw.isZero()) {
        return { ok: false, error: 'amountBelowSmallestUnit', params: { decimals } }
    }

    // Check the upper bound, again without floating point.
    const maxRaw = new BN(String(maximum)).mul(new BN(10).pow(new BN(decimals)))
    if (raw.gt(maxRaw)) {
        return { ok: false, error: 'amountAboveMaximum', params: { maximum } }
    }

    // Display text showing exactly what will actually be used.
    const shown = frac.replace(/0+$/, '')
    return {
        ok: true,
        raw,
        text: shown ? `${int}.${shown}` : int,
        truncated,
    }
}
