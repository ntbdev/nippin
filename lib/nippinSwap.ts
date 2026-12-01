/**
 * The NIPPIN swap — the three pairs (NIPPIN–SOL, NIPPIN–USDC, SOL–USDC),
 * direct pool swaps and nothing else: NIPPIN–SOL against the pinned pump
 * pool (lib/pumpswap.ts), SOL–USDC against the pinned Raydium pool
 * (lib/raydium.ts), NIPPIN–USDC as the two in ONE transaction with WSOL
 * as the middle step.
 *
 * The app fee: 0.45% on every swap through the app, taken on the
 * SOL/USDC side — from what is paid in when SOL or USDC is paid in, from
 * what comes out (as quoted) when NIPPIN is sold. SOL as a plain transfer
 * to the fee wallet, USDC as a token transfer into the fee wallet's USDC
 * account (skipped, as everywhere, when that account does not exist). The
 * pools' own fees (pump's, Raydium's 0.25%) are not ours and are paid
 * whatever route is used; the terms name them.
 *
 * Why this is not cheaper than an aggregator: the pool fees are the same
 * for everyone, and SOL–USDC through this one pool pays 0.25% where an
 * aggregator finds 0.01–0.05%.
 *
 * The stars: paid with NIPPIN (the star instruction and the app fee's
 * transfer, built in lib/handover.ts), or with SOL or USDC — then the
 * swap that buys the NIPPIN rides in front of the star instruction, in
 * the same transaction, at most MAX_STARS_APP stars per swap, the app
 * fee on the SOL/USDC paid in.
 *
 * The price warning: when the pool's price is 5% or more away from the
 * hour's mark the burn program recorded — the hour's lowest NIPPIN
 * price, the same mark the burn is priced against — the box says so
 * before the trade. The data is the price history on chain; nothing is
 * fetched for it.
 */
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import type { AccountInfo, Connection } from '@solana/web3.js'
import { createAssociatedTokenAccountIdempotentInstruction, createCloseAccountInstruction, createSyncNativeInstruction, createTransferInstruction, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token'
import BN from 'bn.js'
import type { SwapSolanaState } from '@pump-fun/pump-swap-sdk'
import {
    USDC_MINT, WSOL_MINT, MIN_BURN_LAMPORTS, NIPPIN_DECIMALS,
    RAYDIUM_SOL_VAULT, RAYDIUM_USDC_VAULT, MAX_STARS_PER_INSTRUCTION,
    historyScan, priceFloor, pricingInputs, starCost, starIx, withSlippage, tokenAmountOf,
    type BurnState,
} from './burn.ts'
import { appFeeOn, appFeeWallet } from './dbc.ts'
import { connection } from './constants.ts'
import {
    pumpSwapAccounts, pumpSwapStateFrom, pumpBuyQuote, pumpBuyForBase, pumpSellQuote, pumpBuyIxs, pumpSellIxs, userNippinAccount, userWsolAccount,
    type PumpBuyQuote, type PumpSellQuote,
} from './pumpswap.ts'
import { RAYDIUM_SOL_USDC_POOL, raydiumStateFrom, raydiumQuote, raydiumSwapIx, type RaydiumState, type RaydiumQuote } from './raydium.ts'

export type SwapPair = 'NIPPIN_SOL' | 'NIPPIN_USDC' | 'SOL_USDC'
export const SWAP_PAIRS: SwapPair[] = ['NIPPIN_SOL', 'NIPPIN_USDC', 'SOL_USDC']
export type Token = 'NIPPIN' | 'SOL' | 'USDC'
export const TOKEN_DECIMALS: Record<Token, number> = { NIPPIN: NIPPIN_DECIMALS, SOL: 9, USDC: 6 }
/** The two tokens of a pair, first-named first; `sell` = the first for the second. */
export const pairTokens = (pair: SwapPair): [Token, Token] => pair === 'NIPPIN_SOL' ? ['NIPPIN', 'SOL'] : pair === 'NIPPIN_USDC' ? ['NIPPIN', 'USDC'] : ['SOL', 'USDC']

/**
 * The most stars the app buys in one transaction on any route — the
 * program's own limit for one instruction. The box offers 1, 5 or 10
 * and no free count.
 */
export const MAX_STARS_APP = MAX_STARS_PER_INSTRUCTION
/** The price warning's threshold: 5%. */
export const MARK_WARNING_BPS = 500

// --- the market: everything the box needs, read in one call --------------------------------

export type SwapMarket = {
    pump: SwapSolanaState | null
    raydium: RaydiumState | null
    /** The fee wallet's USDC account, when it exists (USDC fees go there; none is charged otherwise). */
    feeUsdcAccount: PublicKey | null
    /** Whether the user's USDC account exists (its creation rides along when not). */
    userUsdcExists: boolean
    userUsdcAccount: PublicKey
    userWsolAccount: PublicKey
    userNippinAccount: PublicKey
    /** What the user holds, raw — for "max" and the display. */
    balances: Record<Token, BN>
}

/** The accounts the market is read from, in the order `swapMarketFrom` expects: pump's nine, the Raydium pool and vaults, the user's wallet and USDC account, the fee wallet's USDC account (when a fee wallet is set). */
export function swapMarketKeys(user: PublicKey): PublicKey[] {
    const feeWallet = appFeeWallet()
    const feeUsdc = feeWallet ? getAssociatedTokenAddressSync(USDC_MINT, feeWallet, true) : null
    const userUsdc = getAssociatedTokenAddressSync(USDC_MINT, user, true)
    return [...pumpSwapAccounts(user), RAYDIUM_SOL_USDC_POOL, RAYDIUM_SOL_VAULT, RAYDIUM_USDC_VAULT, user, userUsdc, ...(feeUsdc ? [feeUsdc] : [])]
}

/** One `getMultipleAccounts` for everything the box needs. */
export async function swapMarket(user: PublicKey, conn: Connection = connection as Connection): Promise<SwapMarket> {
    return swapMarketFrom(user, await conn.getMultipleAccountsInfo(swapMarketKeys(user)))
}

/** The market from account infos in the order of `swapMarketKeys` (the tests feed captured ones). */
export function swapMarketFrom(user: PublicKey, infos: (AccountInfo<Buffer> | null)[]): SwapMarket {
    const feeWallet = appFeeWallet()
    const feeUsdc = feeWallet ? getAssociatedTokenAddressSync(USDC_MINT, feeWallet, true) : null
    const userUsdc = getAssociatedTokenAddressSync(USDC_MINT, user, true)
    const pumpInfos = infos.slice(0, 9)
    const [rPool, rSol, rUsdc, wallet, uUsdc, fUsdc] = infos.slice(9) as (AccountInfo<Buffer> | null)[]
    const pump = pumpSwapStateFrom(user, pumpInfos)
    return {
        pump,
        raydium: raydiumStateFrom(rPool, rSol, rUsdc),
        feeUsdcAccount: feeUsdc && fUsdc && fUsdc.owner.equals(TOKEN_PROGRAM_ID) ? feeUsdc : null,
        userUsdcExists: !!uUsdc && uUsdc.owner.equals(TOKEN_PROGRAM_ID),
        userUsdcAccount: userUsdc,
        userWsolAccount: userWsolAccount(user),
        userNippinAccount: userNippinAccount(user),
        balances: {
            SOL: new BN(wallet?.lamports ?? 0),
            NIPPIN: tokenAmountOf(pumpInfos[7]) ?? new BN(0),
            USDC: tokenAmountOf(uUsdc) ?? new BN(0),
        },
    }
}

// --- the price against the hour's mark -------------------------------------------------------

type MarkDeviation = {
    /** (price now − the hour's mark) ÷ mark, in basis points; positive = the pool is above the hour's low. */
    bps: number
    /** Lamports per NIPPIN, both. */
    now: number
    mark: number
    coverage: number
    warn: boolean
}

/**
 * The pool's price now against the hour's recorded low, at the burn's
 * minimum size (the same arithmetic the program prices with, discount
 * zero): NIPPIN per 0.02 SOL now versus the most NIPPIN per 0.02 SOL any
 * minute of the hour gave. Null without a reading or a history.
 */
export function markDeviation(burn: BurnState | null): MarkDeviation | null {
    if (!burn) return null
    const p = pricingInputs(burn)
    if (!p || !p.history) return null
    const now = priceFloor(MIN_BURN_LAMPORTS, p.poolQuoteRaw, p.poolNippinRaw, 0)
    if (now.isZero()) return null
    const scan = historyScan(p.history, p.nowUnix, MIN_BURN_LAMPORTS, 0)
    if (scan.coverage === 0 || scan.best.isZero()) return null
    // price = lamports ÷ NIPPIN: more NIPPIN per spend = a lower price
    const bps = scan.best.sub(now).muln(10_000).div(now).toNumber()
    const lamports = MIN_BURN_LAMPORTS.toNumber()
    return {
        bps,
        now: lamports / now.toNumber() * 10 ** NIPPIN_DECIMALS,
        mark: lamports / scan.best.toNumber() * 10 ** NIPPIN_DECIMALS,
        coverage: scan.coverage,
        warn: Math.abs(bps) >= MARK_WARNING_BPS,
    }
}

/**
 * True when the pool is read and the hour holds NO recorded minute to compare it with: never written, every minute
 * older than the hour, or no history account yet — the ordinary state of an hour in which nobody traded through the
 * app. `markDeviation` is null then, so the 5% warning cannot speak. The box says that there is nothing to compare
 * with. False without a reading of the pool — nothing is known then.
 */
export function markUnrecorded(burn: BurnState | null): boolean {
    if (!burn) return false
    const p = pricingInputs(burn)
    if (!p) return false
    if (!p.history) return true
    return historyScan(p.history, p.nowUnix, MIN_BURN_LAMPORTS, 0).coverage === 0
}

// --- quotes ----------------------------------------------------------------------------------

type SwapInputs = { pair: SwapPair; sell: boolean; amountRaw: BN; slippageBps: number }

export type SwapQuote = {
    inputs: SwapInputs
    from: Token
    to: Token
    /** What leaves the wallet, raw, the app fee included. */
    amountIn: BN
    /** On an exact-out route (a pump buy): the MOST that leaves the wallet, the app fee included — `amountIn` is the quote, this is the bound the transaction enforces. */
    maxIn?: BN
    /** What arrives, raw, after every fee (the app's too), as quoted. */
    amountOut: BN
    /** The least that arrives, or the transaction fails. */
    minOut: BN
    appFee: { raw: BN; token: Token; charged: boolean }
    /** The pools' own fees, raw, in the token of each leg — for the display. */
    poolFees: { raw: BN; token: Token }[]
    priceImpactBps: number
    hops: 1 | 2
    /** The pieces, kept for the builder. */
    legs: { pump?: PumpBuyQuote | PumpSellQuote; raydium?: RaydiumQuote }
}

type SwapRefusal = { reason: 'noPump' | 'noRaydium' | 'raydiumClosed' | 'tooSmall' | 'amount' }
type StarSwapRefusal = { reason: 'noPump' | 'noRaydium' | 'raydiumClosed' | 'tooLarge' }

const bn = (x: bigint) => new BN(x.toString())
const big = (x: BN) => BigInt(x.toString())

/** What the swap gives for the inputs, or why not. */
export function quoteSwap(m: SwapMarket, inputs: SwapInputs): SwapQuote | SwapRefusal {
    const { pair, sell, amountRaw, slippageBps } = inputs
    if (!amountRaw || amountRaw.lten(0)) return { reason: 'amount' }
    const [a, b] = pairTokens(pair)
    const [from, to] = sell ? [a, b] : [b, a]
    const usdcFeeCharged = m.feeUsdcAccount !== null
    const feeOn = (raw: BN, token: Token) => ({ raw: token === 'USDC' && !usdcFeeCharged ? new BN(0) : appFeeOn(raw), token, charged: token === 'USDC' ? usdcFeeCharged : appFeeWallet() !== null })

    if (pair === 'NIPPIN_SOL') {
        if (!m.pump) return { reason: 'noPump' }
        if (!sell) {   // SOL → NIPPIN
            const fee = feeOn(amountRaw, 'SOL')
            const q = pumpBuyQuote(m.pump, amountRaw.sub(fee.raw), slippageBps)
            if (!q) return { reason: 'tooSmall' }
            return { inputs, from, to, amountIn: amountRaw, maxIn: q.maxQuote.add(fee.raw), amountOut: q.base, minOut: q.base, appFee: fee, poolFees: [{ raw: q.poolFee, token: 'SOL' }], priceImpactBps: q.priceImpactBps, hops: 1, legs: { pump: q } }
        }
        const q = pumpSellQuote(m.pump, amountRaw, slippageBps)
        if (!q) return { reason: 'tooSmall' }
        const fee = feeOn(q.quote, 'SOL')
        if (q.minQuote.lte(fee.raw)) return { reason: 'tooSmall' }
        return { inputs, from, to, amountIn: amountRaw, amountOut: q.quote.sub(fee.raw), minOut: q.minQuote.sub(fee.raw), appFee: fee, poolFees: [{ raw: q.poolFee, token: 'SOL' }], priceImpactBps: q.priceImpactBps, hops: 1, legs: { pump: q } }
    }

    if (pair === 'SOL_USDC') {
        if (!m.raydium) return { reason: 'noRaydium' }
        if (!m.raydium.open) return { reason: 'raydiumClosed' }
        const fee = feeOn(amountRaw, from)
        const r = raydiumQuote(m.raydium, big(amountRaw.sub(fee.raw)), sell, slippageBps)
        if (!r) return { reason: 'tooSmall' }
        return { inputs, from, to, amountIn: amountRaw, amountOut: bn(r.amountOut), minOut: bn(r.minOut), appFee: fee, poolFees: [{ raw: bn(r.fee), token: from }], priceImpactBps: r.priceImpactBps, hops: 1, legs: { raydium: r } }
    }

    // NIPPIN_USDC: two hops through WSOL
    if (!m.pump) return { reason: 'noPump' }
    if (!m.raydium) return { reason: 'noRaydium' }
    if (!m.raydium.open) return { reason: 'raydiumClosed' }
    if (!sell) {   // USDC → SOL → NIPPIN
        const fee = feeOn(amountRaw, 'USDC')
        const r = raydiumQuote(m.raydium, big(amountRaw.sub(fee.raw)), false, slippageBps)
        if (!r) return { reason: 'tooSmall' }
        // the buy's budget: what the first leg guarantees, less the slippage the buy itself may take
        const budget = bn(r.minOut).muln(10_000).divn(10_000 + slippageBps)
        const q = pumpBuyQuote(m.pump, budget, slippageBps)
        if (!q || q.maxQuote.gt(bn(r.minOut))) return { reason: 'tooSmall' }
        return {
            inputs, from, to, amountIn: amountRaw, amountOut: q.base, minOut: q.base, appFee: fee,
            poolFees: [{ raw: bn(r.fee), token: 'USDC' }, { raw: q.poolFee, token: 'SOL' }],
            priceImpactBps: r.priceImpactBps + q.priceImpactBps, hops: 2, legs: { pump: q, raydium: r },
        }
    }
    // NIPPIN → SOL → USDC
    const q = pumpSellQuote(m.pump, amountRaw, slippageBps)
    if (!q) return { reason: 'tooSmall' }
    const r = raydiumQuote(m.raydium, big(q.minQuote), true, slippageBps)
    if (!r) return { reason: 'tooSmall' }
    const fee = feeOn(bn(r.amountOut), 'USDC')
    if (bn(r.minOut).lte(fee.raw)) return { reason: 'tooSmall' }
    return {
        inputs, from, to, amountIn: amountRaw, amountOut: bn(r.amountOut).sub(fee.raw), minOut: bn(r.minOut).sub(fee.raw), appFee: fee,
        poolFees: [{ raw: q.poolFee, token: 'SOL' }, { raw: bn(r.fee), token: 'SOL' }],
        priceImpactBps: q.priceImpactBps + r.priceImpactBps, hops: 2, legs: { pump: q, raydium: r },
    }
}

// --- the instructions ------------------------------------------------------------------------

type SwapBuild = { instructions: TransactionInstruction[]; note: 'wsolLeftoverReturns' | null }

/** The transaction for a quote; the optional list is empty — nothing here may be dropped. */
export async function buildSwap(m: SwapMarket, user: PublicKey, q: SwapQuote): Promise<SwapBuild> {
    const out: TransactionInstruction[] = []
    const feeWallet = appFeeWallet()
    const feeSol = (raw: BN) => { if (feeWallet && raw.gtn(0)) out.push(SystemProgram.transfer({ fromPubkey: user, toPubkey: feeWallet, lamports: BigInt(raw.toString()) })) }
    const feeUsdc = (raw: BN) => { if (m.feeUsdcAccount && raw.gtn(0)) out.push(createTransferInstruction(m.userUsdcAccount, m.feeUsdcAccount, user, BigInt(raw.toString()))) }
    const createWsol = () => out.push(createAssociatedTokenAccountIdempotentInstruction(user, m.userWsolAccount, user, WSOL_MINT))
    const createUsdc = () => { if (!m.userUsdcExists) out.push(createAssociatedTokenAccountIdempotentInstruction(user, m.userUsdcAccount, user, USDC_MINT)) }
    const closeWsol = () => out.push(createCloseAccountInstruction(m.userWsolAccount, user, user))
    const { pair, sell } = q.inputs

    if (pair === 'NIPPIN_SOL') {
        const pump = m.pump!
        if (!sell) {
            feeSol(q.appFee.raw)
            out.push(...await pumpBuyIxs(pump, q.legs.pump as PumpBuyQuote, 'wallet'))
            return { instructions: out, note: null }
        }
        out.push(...await pumpSellIxs(pump, q.legs.pump as PumpSellQuote, 'wallet'))
        feeSol(q.appFee.raw)
        return { instructions: out, note: null }
    }

    if (pair === 'SOL_USDC') {
        const r = q.legs.raydium!
        if (sell) {   // SOL → USDC
            feeSol(q.appFee.raw)
            createWsol()
            out.push(SystemProgram.transfer({ fromPubkey: user, toPubkey: m.userWsolAccount, lamports: r.amountIn }), createSyncNativeInstruction(m.userWsolAccount))
            createUsdc()
            out.push(raydiumSwapIx(user, m.userWsolAccount, m.userUsdcAccount, r.amountIn, r.minOut))
            closeWsol()
            return { instructions: out, note: null }
        }
        feeUsdc(q.appFee.raw)
        createWsol()
        out.push(raydiumSwapIx(user, m.userUsdcAccount, m.userWsolAccount, r.amountIn, r.minOut))
        closeWsol()
        return { instructions: out, note: null }
    }

    // NIPPIN_USDC
    const pump = m.pump!, r = q.legs.raydium!
    if (!sell) {   // USDC → WSOL → NIPPIN; the buy ends with the close that returns the leftover WSOL as SOL
        feeUsdc(q.appFee.raw)
        createWsol()
        out.push(raydiumSwapIx(user, m.userUsdcAccount, m.userWsolAccount, r.amountIn, r.minOut))
        out.push(...await pumpBuyIxs(pump, q.legs.pump as PumpBuyQuote, 'account'))
        return { instructions: out, note: 'wsolLeftoverReturns' }
    }
    // NIPPIN → WSOL → USDC; the sell's output above its minimum stays as SOL
    createUsdc()
    out.push(...await pumpSellIxs(pump, q.legs.pump as PumpSellQuote, 'account'))
    out.push(raydiumSwapIx(user, m.userWsolAccount, m.userUsdcAccount, r.amountIn, r.minOut))
    closeWsol()
    feeUsdc(q.appFee.raw)
    return { instructions: out, note: 'wsolLeftoverReturns' }
}

// --- the stars, paid with SOL or USDC ------------------------------------------------------------

export type StarSwapQuote = {
    stars: number
    pay: 'SOL' | 'USDC'
    /** The most NIPPIN the star instruction may take (the cost plus the slippage). */
    maxNippin: BN
    /** NIPPIN bought: the same. */
    base: BN
    /** What leaves the wallet at most, raw, the app fee included. */
    maxIn: BN
    /** What the buy is expected to cost, raw (the fee is 0.45% of this). */
    expectedIn: BN
    appFee: { raw: BN; token: Token; charged: boolean }
    legs: { pumpMaxQuote: BN; raydium?: RaydiumQuote }
}

/**
 * The stars' cost in NIPPIN from the burn state, the NIPPIN bought with a
 * slippage margin, and what that costs in SOL — or in USDC through the
 * SOL leg first. Null when the stars cannot be priced (the burn panel's
 * reasons) or the count is over MAX_STARS_APP.
 */
export function quoteStarSwap(m: SwapMarket, burn: BurnState | null, stars: number, pay: 'SOL' | 'USDC', slippagePct: number): StarSwapQuote | StarSwapRefusal | null {
    if (!Number.isInteger(stars) || stars < 1 || stars > MAX_STARS_APP) return null
    if (!burn) return null
    const p = pricingInputs(burn)
    const c = p ? starCost(stars, p) : null
    if (!c) return null
    if (!m.pump) return { reason: 'noPump' }
    const slippageBps = Math.round(slippagePct * 100)
    const maxNippin = withSlippage(c.cost, slippagePct)
    const exact = pumpBuyForBase(m.pump, maxNippin, 0)
    const withMargin = pumpBuyForBase(m.pump, maxNippin, slippageBps)
    if (!exact || !withMargin) return { reason: 'tooLarge' }
    const usdcFeeCharged = m.feeUsdcAccount !== null
    if (pay === 'SOL') {
        const fee = appFeeOn(exact.maxQuote)
        return { stars, pay, maxNippin, base: maxNippin, maxIn: withMargin.maxQuote.add(fee), expectedIn: exact.maxQuote.add(fee), appFee: { raw: fee, token: 'SOL', charged: appFeeWallet() !== null }, legs: { pumpMaxQuote: withMargin.maxQuote } }
    }
    if (!m.raydium) return { reason: 'noRaydium' }
    if (!m.raydium.open) return { reason: 'raydiumClosed' }
    // USDC in such that the Raydium leg's minimum output covers the buy's maximum
    const r = raydiumForOut(m.raydium, big(withMargin.maxQuote), slippageBps)
    if (!r) return { reason: 'tooLarge' }
    const usdcIn = bn(r.amountIn)
    const fee = usdcFeeCharged ? appFeeOn(usdcIn) : new BN(0)
    const rExact = raydiumForOut(m.raydium, big(exact.maxQuote), 0)
    const expected = rExact ? bn(rExact.amountIn) : usdcIn
    return { stars, pay, maxNippin, base: maxNippin, maxIn: usdcIn.add(fee), expectedIn: expected.add(usdcFeeCharged ? appFeeOn(expected) : new BN(0)), appFee: { raw: fee, token: 'USDC', charged: usdcFeeCharged }, legs: { pumpMaxQuote: withMargin.maxQuote, raydium: r } }
}

/** The USDC that makes the Raydium leg's MINIMUM output (at `slippageBps`) at least `lamportsOut`: the constant product inverted, rounded up. */
export function raydiumForOut(s: RaydiumState, lamportsOut: bigint, slippageBps: number): RaydiumQuote | null {
    if (lamportsOut <= 0n || lamportsOut >= s.solReserve) return null
    // the quoted output must be minOut ÷ (1 − slippage), so that minOut = quoted × (1 − slippage) ≥ lamportsOut
    const wanted = (lamportsOut * 10_000n + (10_000n - BigInt(slippageBps)) - 1n) / (10_000n - BigInt(slippageBps))
    if (wanted >= s.solReserve) return null
    const { feeNumerator: n, feeDenominator: d } = s.pool
    // out = R_out × x ÷ (R_in + x)  ⇒  x = R_in × out ÷ (R_out − out), rounded up; then gross it up for the fee
    const x = (s.usdcReserve * wanted + (s.solReserve - wanted) - 1n) / (s.solReserve - wanted)
    const amountIn = (x * d + (d - n) - 1n) / (d - n)
    // settle on the forward arithmetic, nudging up until the minimum holds
    for (let a = amountIn; a < amountIn + 1_000n; a += 1n) {
        const q = raydiumQuote(s, a, false, slippageBps)
        if (q && q.minOut >= lamportsOut) return q
    }
    return null
}

/** The stars' transaction: the fee, the buy of the NIPPIN (through the SOL leg when paid in USDC), the star instruction. */
export async function buildStarSwap(m: SwapMarket, user: PublicKey, mint: PublicKey, q: StarSwapQuote): Promise<TransactionInstruction[] | null> {
    const star = starIx({ buyer: user, buyerNippinAccount: m.userNippinAccount, mint, stars: q.stars, maxNippin: q.maxNippin })
    if (!star || !m.pump) return null
    const out: TransactionInstruction[] = []
    const feeWallet = appFeeWallet()
    if (q.pay === 'SOL') {
        if (feeWallet && q.appFee.raw.gtn(0)) out.push(SystemProgram.transfer({ fromPubkey: user, toPubkey: feeWallet, lamports: BigInt(q.appFee.raw.toString()) }))
        out.push(...await pumpBuyIxs(m.pump, { base: q.base, maxQuote: q.legs.pumpMaxQuote }, 'wallet'))
    } else {
        const r = q.legs.raydium!
        if (m.feeUsdcAccount && q.appFee.raw.gtn(0)) out.push(createTransferInstruction(m.userUsdcAccount, m.feeUsdcAccount, user, BigInt(q.appFee.raw.toString())))
        out.push(createAssociatedTokenAccountIdempotentInstruction(user, m.userWsolAccount, user, WSOL_MINT))
        out.push(raydiumSwapIx(user, m.userUsdcAccount, m.userWsolAccount, r.amountIn, r.minOut))
        out.push(...await pumpBuyIxs(m.pump, { base: q.base, maxQuote: q.legs.pumpMaxQuote }, 'account'))
    }
    out.push(star)
    return out
}
