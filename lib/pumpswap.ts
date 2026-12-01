/**
 * The NIPPIN–SOL leg — the pinned pump AMM pool `G1yjUPKs…`, the one the
 * burn program prices against, swapped through pump's own SDK
 * (`@pump-fun/pump-swap-sdk`, pinned in package-lock): direct pool swaps,
 * no aggregator.
 *
 * The SDK is used for what it is good at — the fee schedule (LP, protocol,
 * creator), the fee-recipient accounts, the v1 `buy`/`sell` instruction
 * with its twenty-odd accounts — and nothing else: the pool state is read
 * HERE in one `getMultipleAccounts` (the SDK's own reader makes three
 * calls), and the user-side wrapping it adds (create the WSOL account,
 * fund it, sync, close) is taken apart where a two-hop route needs the
 * WSOL to come from, or go to, the Raydium leg instead of the wallet.
 *
 * VERIFIED by read-only simulation on mainnet: a buy of 0.01 SOL (five
 * instructions: fund, sync, create NIPPIN account, buy, close) and a sell
 * of 1,000 NIPPIN (create WSOL account, sell, close) both ran. The pool
 * is 301 bytes — no `extend_account` is needed (the SDK would add one,
 * rent paid by the trader, on a pool under 300 bytes).
 */
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import type { AccountInfo, Connection } from '@solana/web3.js'
import { AccountLayout, MintLayout, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token'
import BN from 'bn.js'
import {
    PUMP_AMM_SDK, GLOBAL_CONFIG_PDA, PUMP_AMM_FEE_CONFIG_PDA, PUMP_AMM_PROGRAM_ID,
    buyQuoteInput, buyBaseInput, sellBaseInput,
    type SwapSolanaState,
} from '@pump-fun/pump-swap-sdk'
import { PUMP_POOL, PUMP_POOL_BASE_ACCOUNT, PUMP_POOL_QUOTE_ACCOUNT, NIPPIN_MINT, WSOL_MINT, TOKEN_2022_PROGRAM } from './burn.ts'
import { connection } from './constants.ts'

export { PUMP_AMM_PROGRAM_ID }

/** The nine accounts a swap needs, in one call. */
export function pumpSwapAccounts(user: PublicKey): PublicKey[] {
    return [
        GLOBAL_CONFIG_PDA, PUMP_AMM_FEE_CONFIG_PDA, PUMP_POOL, NIPPIN_MINT, WSOL_MINT,
        PUMP_POOL_BASE_ACCOUNT, PUMP_POOL_QUOTE_ACCOUNT,
        userNippinAccount(user), userWsolAccount(user),
    ]
}
export const userNippinAccount = (user: PublicKey) => getAssociatedTokenAddressSync(NIPPIN_MINT, user, true, TOKEN_2022_PROGRAM)
export const userWsolAccount = (user: PublicKey) => getAssociatedTokenAddressSync(WSOL_MINT, user, true, TOKEN_PROGRAM_ID)

/**
 * Assembles the SDK's state from the nine account infos, in the order of
 * `pumpSwapAccounts`. Null when the pool is not the pinned NIPPIN/WSOL
 * pool or a required account is missing. The quote is WSOL: no transfer
 * fee.
 */
export function pumpSwapStateFrom(user: PublicKey, infos: (AccountInfo<Buffer> | null)[]): SwapSolanaState | null {
    const [gc, fc, poolInfo, baseMintInfo, quoteMintInfo, poolBase, poolQuote, ub, uq] = infos
    if (!gc || !poolInfo || !baseMintInfo || !quoteMintInfo || !poolBase || !poolQuote) return null
    if (!poolInfo.owner.equals(PUMP_AMM_PROGRAM_ID)) return null
    let pool
    try { pool = PUMP_AMM_SDK.decodePool(poolInfo) } catch { return null }
    if (!pool.baseMint.equals(NIPPIN_MINT) || !pool.quoteMint.equals(WSOL_MINT)) return null
    if (!pool.poolBaseTokenAccount.equals(PUMP_POOL_BASE_ACCOUNT) || !pool.poolQuoteTokenAccount.equals(PUMP_POOL_QUOTE_ACCOUNT)) return null
    try {
        return {
            globalConfig: PUMP_AMM_SDK.decodeGlobalConfig(gc),
            feeConfig: fc ? PUMP_AMM_SDK.decodeFeeConfig(fc) : null,
            poolKey: PUMP_POOL, poolAccountInfo: poolInfo, pool,
            poolBaseAmount: new BN(AccountLayout.decode(poolBase.data).amount.toString()),
            poolQuoteAmount: new BN(AccountLayout.decode(poolQuote.data).amount.toString()),
            baseTokenProgram: baseMintInfo.owner, quoteTokenProgram: quoteMintInfo.owner,
            baseMint: pool.baseMint, baseMintAccount: MintLayout.decode(baseMintInfo.data),
            user, userBaseTokenAccount: userNippinAccount(user), userQuoteTokenAccount: userWsolAccount(user),
            userBaseAccountInfo: ub, userQuoteAccountInfo: uq,
            quoteTransferFee: null,
        }
    } catch { return null }
}

export async function pumpSwapState(user: PublicKey, conn: Connection = connection as Connection): Promise<SwapSolanaState | null> {
    return pumpSwapStateFrom(user, await conn.getMultipleAccountsInfo(pumpSwapAccounts(user)))
}

/** The SDK takes the slippage in per cent. */
const pct = (bps: number) => bps / 100

/** What the pool's reserves say before the size moved them: effective quote (vault + virtual) per base, raw. */
export function pumpSpot(s: SwapSolanaState): { quote: BN; base: BN } {
    const virtual = s.pool.virtualQuoteReserves ?? new BN(0)
    return { quote: BN.max(s.poolQuoteAmount.add(virtual), new BN(0)), base: s.poolBaseAmount }
}

export type PumpBuyQuote = {
    /** Lamports in, the SDK's exact-quote-in budget (pool fees inside). */
    quote: BN
    /** NIPPIN out, raw. */
    base: BN
    /** Lamports the instruction allows at most (quote × (1 + slippage)). */
    maxQuote: BN
    poolFee: BN
    priceImpactBps: number
}
export type PumpSellQuote = {
    base: BN
    /** Lamports out after pump's fees. */
    quote: BN
    minQuote: BN
    poolFee: BN
    priceImpactBps: number
}

const pricingOf = (s: SwapSolanaState) => ({
    baseReserve: s.poolBaseAmount, quoteReserve: s.poolQuoteAmount, virtualQuoteReserves: s.pool.virtualQuoteReserves,
    globalConfig: s.globalConfig, baseMintAccount: s.baseMintAccount, baseMint: s.baseMint,
    coinCreator: s.pool.coinCreator, creator: s.pool.creator, feeConfig: s.feeConfig,
    quoteMint: s.pool.quoteMint, isMayhemMode: s.pool.isMayhemMode, creatorFeeBps: s.pool.creatorFeeBps,
    quoteTransferFee: s.quoteTransferFee,
})

/** SOL in (lamports) → NIPPIN out, the SDK's `buyQuoteInput` arithmetic. */
export function pumpBuyQuote(s: SwapSolanaState, quote: BN, slippageBps: number): PumpBuyQuote | null {
    if (quote.lten(0)) return null
    let r
    try { r = buyQuoteInput({ quote, slippage: pct(slippageBps), ...pricingOf(s) }) } catch { return null }
    if (r.base.lten(0)) return null
    const spot = pumpSpot(s)
    // at the spot price the net quote would have bought base × quote/baseReserve… the impact is what the depth took
    const spotBase = spot.quote.isZero() ? new BN(0) : r.internalQuoteWithoutFees.mul(spot.base).div(spot.quote)
    const priceImpactBps = spotBase.isZero() ? 0 : spotBase.sub(r.base).muln(10_000).div(spotBase).toNumber()
    return { quote, base: r.base, maxQuote: r.maxQuote, poolFee: quote.sub(r.internalQuoteWithoutFees), priceImpactBps: Math.max(0, priceImpactBps) }
}

/** An exact NIPPIN amount out → the lamports it costs at most (for the stars). */
export function pumpBuyForBase(s: SwapSolanaState, base: BN, slippageBps: number): { base: BN; maxQuote: BN } | null {
    if (base.lten(0)) return null
    try {
        const r = buyBaseInput({ base, slippage: pct(slippageBps), ...pricingOf(s) })
        return { base, maxQuote: r.maxQuote }
    } catch { return null }
}

/** NIPPIN in → SOL out (lamports), the SDK's `sellBaseInput` arithmetic. */
export function pumpSellQuote(s: SwapSolanaState, base: BN, slippageBps: number): PumpSellQuote | null {
    if (base.lten(0)) return null
    let r
    try {
        r = sellBaseInput({
            base, slippage: pct(slippageBps), ...pricingOf(s),
            feeBucketsTotal: (s.pool.protocolFees ?? new BN(0)).add(s.pool.creatorFees ?? new BN(0)),
        })
    } catch { return null }
    if (r.uiQuote.lten(0)) return null
    const spot = pumpSpot(s)
    const spotQuote = spot.base.isZero() ? new BN(0) : base.mul(spot.quote).div(spot.base)
    const priceImpactBps = spotQuote.isZero() ? 0 : spotQuote.sub(r.internalQuoteAmountOut).muln(10_000).div(spotQuote).toNumber()
    return { base, quote: r.uiQuote, minQuote: r.minQuote, poolFee: r.internalQuoteAmountOut.sub(r.uiQuote), priceImpactBps: Math.max(0, priceImpactBps) }
}

// --- the instructions, and the SDK's wrapping taken apart where a route needs it -------------

/**
 * The SDK's buy for an exact SOL budget: [create WSOL account] fund sync
 * [create NIPPIN account] buy close. `wsolFrom: 'wallet'` keeps that;
 * `'account'` drops fund + sync — the WSOL is already in the account,
 * put there by the Raydium leg before — and the buy's budget is then
 * exactly what that leg guarantees.
 */
export async function pumpBuyIxs(s: SwapSolanaState, q: { base: BN; maxQuote: BN }, wsolFrom: 'wallet' | 'account'): Promise<TransactionInstruction[]> {
    const ixs = await PUMP_AMM_SDK.buyInstructions(s, q.base, q.maxQuote)
    return wsolFrom === 'wallet' ? ixs : withoutFunding(ixs, s.userQuoteTokenAccount)
}

/**
 * The SDK's sell: [create WSOL account] sell close. `wsolTo: 'wallet'`
 * keeps the close (the SOL lands in the wallet); `'account'` drops it —
 * the Raydium leg takes the WSOL next and the caller closes afterwards.
 */
export async function pumpSellIxs(s: SwapSolanaState, q: { base: BN; minQuote: BN }, wsolTo: 'wallet' | 'account'): Promise<TransactionInstruction[]> {
    const ixs = await PUMP_AMM_SDK.sellInstructions(s, q.base, q.minQuote)
    return wsolTo === 'wallet' ? ixs : withoutClose(ixs, s.userQuoteTokenAccount)
}

const SYNC_NATIVE = 17, CLOSE_ACCOUNT = 9

/** Removes the SystemProgram transfer into `wsol` and the SyncNative after it; throws when the shape is not the SDK's — never a wrong transaction. */
export function withoutFunding(ixs: TransactionInstruction[], wsol: PublicKey): TransactionInstruction[] {
    const i = ixs.findIndex(ix => ix.programId.equals(SystemProgram.programId) && ix.keys.length === 2 && ix.keys[1].pubkey.equals(wsol) && ix.data.readUInt32LE(0) === 2)
    if (i < 0) throw new Error('pump buy: no funding transfer to take out')
    const sync = ixs[i + 1]
    if (!sync || !sync.programId.equals(TOKEN_PROGRAM_ID) || sync.data[0] !== SYNC_NATIVE || !sync.keys[0]?.pubkey.equals(wsol)) throw new Error('pump buy: no SyncNative after the funding')
    return [...ixs.slice(0, i), ...ixs.slice(i + 2)]
}

/** Removes the CloseAccount of `wsol` at the end; throws when it is not there. */
export function withoutClose(ixs: TransactionInstruction[], wsol: PublicKey): TransactionInstruction[] {
    const last = ixs[ixs.length - 1]
    if (!last || !last.programId.equals(TOKEN_PROGRAM_ID) || last.data[0] !== CLOSE_ACCOUNT || !last.keys[0]?.pubkey.equals(wsol)) throw new Error('pump sell: no CloseAccount to take out')
    return ixs.slice(0, -1)
}
