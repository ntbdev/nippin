/**
 * The hand-over: the figures a box showed become the figures its
 * transaction carries.
 *
 * The trade box prints a minimum, the burn box and the star box a cap.
 * Each figure is worked out in `lib/` and tested there; no test runs a
 * component. The components call the functions below and name no bound of
 * their own; the tests call them with a quote and read the bound out of
 * the instruction.
 */
import BN from 'bn.js'
import { SystemProgram, type PublicKey, type TransactionInstruction } from '@solana/web3.js'
import { swapIxs, appFeeOn, appFeeWallet, type FoundPool, type SwapQuote } from './dbc.ts'
import { dammSwapIxs, type DammPool, type DammQuote } from './damm.ts'
import { APP_FEE_BPS } from './constants.ts'
import { JITO_DEFAULT_TIP_LAMPORTS, type SendRoute } from './tx.ts'
import {
    burnQuotedIxs, burnUsdcIxs, starIx, withSlippage, ataOf,
    NIPPIN_MINT, USDC_MINT, WSOL_MINT, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, type BurnState,
} from './burn.ts'

/**
 * What a buy says leaves the wallet: the typed amount and the app's share on top, and Jito's tip while the box is
 * ticked. On a SOL pool the tip is IN the sum; on a USDC pool the sum is USDC and the tip is named beside it
 * (`tipLamports`).
 */
export function buyLeaves(p: { amountRaw: BN; appFeeRaw: BN; quoteKey: 'SOL' | 'USDC'; jito: boolean }): { totalRaw: BN; tipLamports: number | null } {
    const sum = p.amountRaw.add(p.appFeeRaw)
    if (!p.jito) return { totalRaw: sum, tipLamports: null }
    return p.quoteKey === 'SOL' ? { totalRaw: sum.addn(JITO_DEFAULT_TIP_LAMPORTS), tipLamports: null } : { totalRaw: sum, tipLamports: JITO_DEFAULT_TIP_LAMPORTS }
}

/**
 * The largest amount a buy can be typed for out of a balance of `held`: the app's share is a transfer ON TOP of the typed
 * amount (`appFeeOn`), so the whole balance typed would ask for more than the wallet has. The answer `a` is the largest
 * with `a + appFeeOn(a) <= held`; with no app fee configured it is the balance itself. What the trade box's "max" writes
 * into the field on a buy that is paid in a token (a USDC pool) — a buy paid in SOL has no "max": the network's fee and
 * the rent of a new account leave the same wallet.
 */
export function largestBuyWithin(held: BN): BN {
    if (appFeeOn(new BN(10_000)).isZero()) return held
    let a = held.muln(10_000).divn(10_000 + APP_FEE_BPS)
    while (a.addn(1).add(appFeeOn(a.addn(1))).lte(held)) a = a.addn(1)   // the division rounded down: a step or two at most
    while (a.gtn(0) && a.add(appFeeOn(a)).gt(held)) a = a.subn(1)
    return a
}

/**
 * What a sell says reaches the wallet, in whole units, while "Send through Jito" is ticked: the tip leaves in the same
 * transaction, in SOL. Where the sell pays out SOL the figure is less by it; where it pays out another currency the tip
 * is SOL beside it and the figure stands. Never below zero.
 */
export function lessJitoTip(out: number, p: { unit: string; jito: boolean }): number {
    return p.jito && p.unit === 'SOL' ? Math.max(0, out - JITO_DEFAULT_TIP_LAMPORTS / 1e9) : out
}

/**
 * What a swap says leaves the wallet at the most, in raw units, while "Send through Jito" is ticked: where SOL is paid in
 * the tip leaves the same wallet in the same transaction and is IN the figure; where another currency is paid in the
 * figure stands.
 */
export function plusJitoTip(maxInRaw: BN, p: { unit: string; jito: boolean }): BN {
    return p.jito && p.unit === 'SOL' ? maxInRaw.addn(JITO_DEFAULT_TIP_LAMPORTS) : maxInRaw
}

/** A quote as the trade box holds it: the curve's or the pool's, with the venue it was made for. */
export type TradeQuote = (SwapQuote | DammQuote) & { venue: 'curve' | 'damm' }

/**
 * The instructions of a quoted trade. The amount that goes in and the
 * minimum that must come out are the quote's own — the two figures the
 * box printed; nothing is worked out again here.
 */
export function tradeIxsFor(p: { found: FoundPool; damm: DammPool | null; owner: PublicKey; quote: TradeQuote; rebate?: boolean }) {
    const q = p.quote, amountInRaw = new BN(q.inputs.raw)
    // `rebate: true` only — the box's light is known to be green. Red, the reward would run and pay nothing, and the
    // creation of the trader's NIPPIN account that rides with it would cost a new trader its rent for that; not read
    // yet, it may be red. Neither rides.
    const rebate = p.rebate === true
    if (q.venue === 'damm') {
        if (!p.damm) throw new Error('a pool quote without its pool')
        return dammSwapIxs({ found: p.found, damm: p.damm, owner: p.owner, amountInRaw, sell: q.inputs.sell, minimumAmountOut: q.minimumAmountOut, referral: q.referral, rebate })
    }
    return swapIxs({ found: p.found, owner: p.owner, amountInRaw, sell: q.inputs.sell, minimumAmountOut: q.minimumAmountOut, referral: q.referral, rebate })
}

/** What a burn carries: the payout asked for, and the most NIPPIN the caller hands over — the quoted floor plus the chosen slippage, rounded up. */
export function burnCarried(quoted: { floor: BN; spend: BN }, slippagePct: number): { floor: BN; spend: BN; cap: BN } {
    return { floor: quoted.floor, spend: quoted.spend, cap: withSlippage(quoted.floor, slippagePct) }
}

/** The instructions of a burn as offered: `spend` out of the vault, at most `cap` NIPPIN from the caller. */
export function burnIxsFor(side: 'sol' | 'usdc', p: { caller: PublicKey; offer: { spend: BN; cap: BN }; state: BurnState }): TransactionInstruction[] {
    const nippin = ataOf(p.caller, NIPPIN_MINT, TOKEN_2022_PROGRAM)
    return side === 'sol'
        // the caller's WSOL account: created if missing, always closed behind the payout
        ? burnQuotedIxs({ caller: p.caller, callerNippinAccount: nippin, callerQuoteAccount: ataOf(p.caller, WSOL_MINT, TOKEN_PROGRAM), spend: p.offer.spend, maxDelivery: p.offer.cap, state: p.state })
        : burnUsdcIxs({ caller: p.caller, callerNippinAccount: nippin, callerUsdcAccount: ataOf(p.caller, USDC_MINT, TOKEN_PROGRAM), spend: p.offer.spend, maxDelivery: p.offer.cap, state: p.state })
}

/**
 * What a star purchase carries: the count, the quoted cost and the most NIPPIN it may take — the cost plus the chosen
 * slippage, rounded up — and the app fee on the stars' value in lamports, when the value is handed in.
 */
export function starCarried(n: number, cost: BN, slippagePct: number, valueLamports?: BN): { n: number; cost: BN; cap: BN; feeLamports: BN } {
    return { n, cost, cap: withSlippage(cost, slippagePct), feeLamports: valueLamports ? appFeeOn(valueLamports) : new BN(0) }
}

/** The star instruction as offered: `n` stars, at most `cap` NIPPIN. Null while the program is not named in this build. */
export function starIxFor(p: { buyer: PublicKey; mint: PublicKey; offer: { n: number; cap: BN } }): TransactionInstruction | null {
    return starIx({ buyer: p.buyer, buyerNippinAccount: ataOf(p.buyer, NIPPIN_MINT, TOKEN_2022_PROGRAM), mint: p.mint, stars: p.offer.n, maxNippin: p.offer.cap })
}

/**
 * The whole purchase of stars paid in NIPPIN as offered: the star instruction, then the app fee — `feeLamports` from the
 * buyer to the app's fee wallet, left out when the fee is nothing or the build names no wallet. Null as `starIxFor` is.
 */
export function starIxsFor(p: { buyer: PublicKey; mint: PublicKey; offer: { n: number; cap: BN; feeLamports: BN } }): TransactionInstruction[] | null {
    const star = starIxFor(p)
    if (!star) return null
    const wallet = appFeeWallet()
    if (!wallet || p.offer.feeLamports.isZero()) return [star]
    return [star, SystemProgram.transfer({ fromPubkey: p.buyer, toPubkey: wallet, lamports: BigInt(p.offer.feeLamports.toString()) })]
}

/**
 * Does this quote belong to what the box shows now? A quote is for one pool, one amount, one side and one slippage; the
 * moment one of them changes on the screen it is no longer the box's quote, and nothing is sent with it.
 */
export function tradeQuoteIsFor(
    inputs: { pool: string; raw: string; sell: boolean; slippageBps: number } | null | undefined,
    now: { pool: string; raw: string; sell: boolean; slippageBps: number } | null,
): boolean {
    return Boolean(inputs && now && inputs.pool === now.pool && inputs.raw === now.raw && inputs.sell === now.sell && inputs.slippageBps === now.slippageBps)
}

/** The same for the NIPPIN swap: pair, side, amount and slippage. */
export function swapQuoteIsFor(
    inputs: { pair: string; sell: boolean; amountRaw: { toString(): string }; slippageBps: number } | null | undefined,
    now: { pair: string; sell: boolean; raw: string; slippageBps: number } | null,
): boolean {
    return Boolean(inputs && now && inputs.pair === now.pair && inputs.sell === now.sell && inputs.amountRaw.toString() === now.raw && inputs.slippageBps === now.slippageBps)
}

/** What the status line says about the way a transaction went: a mark ("Jito") or the key of a sentence. */
export type RouteNote = { mark: 'Jito' } | { key: 'txJitoFallback' | 'txJitoUnavailable' | 'txUnacknowledged' }

/**
 * The note on the way a transaction went: while it confirms and when it is done. That Jito did not take it, or that the
 * wallet cannot send through Jito, is said in both (the tip is paid regardless). That no endpoint acknowledged the bytes is
 * said only while the answer is open. Beside a FAILURE nothing is said (a transaction that failed or expired pays no tip).
 */
export function routeNote(route: SendRoute | undefined, state: 'sent' | 'done' | 'error'): RouteNote | null {
    if (state === 'error') return null
    if (route === 'jito') return { mark: 'Jito' }
    if (route === 'jito-fallback') return { key: 'txJitoFallback' }
    if (route === 'wallet-no-jito') return { key: 'txJitoUnavailable' }
    if (route === 'unacknowledged' && state === 'sent') return { key: 'txUnacknowledged' }
    return null
}
