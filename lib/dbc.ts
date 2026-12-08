/**
 * Everything that touches the DBC program — the curve a token lives on
 * until it graduates.
 *
 * The SDK's method layout is not what you would guess:
 *   client.creator.createPool                 — create a pool
 *   client.creator.claimCreatorTradingFee     — the creator's curve fee
 *   client.pool.swap / swapQuote              — trade
 *   client.state.*                            — read
 *
 *   - BUILDERS RETURN INSTRUCTIONS, not transactions; lib/tx.ts assembles
 *     one v0 transaction, simulates it, sends it through the wallet.
 *   - EVERY TRADE CARRIES the claim of the pool's partner fee into the
 *     burn vault (`claimCurveFeeIx`), the recording of the NIPPIN pool's
 *     price (`recordPriceIx`), the rebate out of the pot unless the
 *     caller keeps it out (`rewardRide`: the trader's NIPPIN account
 *     where it is missing, then `reward_trade`) and the registry's
 *     `register`/`touch` — all OPTIONAL instructions under the
 *     simulation guard: none of them may block a trade.
 *   - NO `getProgramAccounts` on the way to a page: a pool is found by
 *     DERIVING its address from the mint and our two configs
 *     (`poolByMint`); the lists come from the registry (lib/registry.ts).
 *   - THE APP FEE IS 0.45% and the app wallet's token account is
 *     Meteora's REFERRAL on every swap, when that account exists — the
 *     app never makes a trader pay the rent for it.
 *   - THE QUOTE CARRIES ITS INPUTS (`inputs`) so the trade box can refuse
 *     to send a quote whose amount, side, slippage or pool no longer
 *     match what is on the screen.
 */
import { PublicKey, SystemProgram, type Connection, type TransactionInstruction } from '@solana/web3.js'
import {
    DynamicBondingCurveClient, getCurrentPoint, ActivationType, deriveDbcPoolAddress, getTokenProgram, DYNAMIC_BONDING_CURVE_PROGRAM_ID,
    type VirtualPool, type PoolConfig,
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import { getAssociatedTokenAddressSync, createTransferInstruction } from '@solana/spl-token'
import BN from 'bn.js'
import {
    connection, TOKEN_DECIMALS, TOTAL_SUPPLY, DEFAULT_SLIPPAGE_BPS,
    QUOTES, availableQuotes, APP_FEE_BPS, APP_FEE_WALLET, POOL_CREATION_FEE_SOL, POOL_CREATION_FEE_VAULT_SHARE, LAUNCH_RENT_SOL_APPROX,
    type Quote, type QuoteKey,
} from './constants.ts'
import {
    claimCurveFeeIx, claimCreationFeeIx, recordPriceIx, ensureVaultAccountsIxs, burnAddresses, amountOf, tokenAmountOf,
    TOKEN_PROGRAM, TOKEN_2022_PROGRAM, rewardRide,
} from './burn.ts'
import { poolRegistration, registryIxsForTrade, quoteMintOfConfig, type DbcPoolFields } from './registry.ts'
import { twoEndpoints, connectionFor } from './rpc.ts'
import type { LaunchReads } from './launchMemo.ts'
import type { Optional } from './tx.ts'

/*
 * A PRICE IS ONE ENDPOINT'S WORD. Measured on mainnet, the second built-in endpoint answers up to 25 slots, ten
 * seconds, behind the first: an honest pair disagrees on a moving pool, and a comparison would refuse an honest quote.
 * No quote here or in lib/damm.ts compares two endpoints. What a comparison would guard against stays possible and is
 * accepted: an endpoint that misreports a pool sets the minimum a trade carries. The RESULT of a transaction —
 * confirmed, failed, expired — still takes two endpoints (lib/tx.ts).
 */

/**
 * The chain's time as the primary reports it, but never earlier than the browser's clock less a minute: a time set back
 * makes every pool look as if it were in its first seconds, at the ramp's 10% — a floor far below the honest one. A
 * browser clock more than a minute AHEAD of the chain can only raise the floor, and only during the pool's first three
 * minutes: the quote then shows a LOWER fee than the chain charges, and the swap either fails on chain
 * (`ExceededSlippage`) or, when the gap is inside the slippage chosen, lands paying up to that much more fee than shown
 * (measured: at 10% slippage a clock an hour ahead lands at the ramp's full 10% where 0.9% was shown; at 1% slippage it
 * fails). The browser's clock is the trader's own; the bound is against a chain time set BACK.
 */
async function currentPointBounded(): Promise<BN> {
    const chain = await getCurrentPoint(connection as Connection, ActivationType.Timestamp)
    return BN.max(chain, new BN(Math.floor(Date.now() / 1000) - 60))
}

export const client = new DynamicBondingCurveClient(connection as Connection, 'confirmed')

const Q64 = 2 ** 64

export type PoolRow = {
    address: string
    baseMint: string
    creator: string
    /** Which quote currency this pool trades against. */
    quote: QuoteKey
    quoteReserve: number        // in whole quote units
    progressPct: number         // 0..100 towards the threshold
    price: number               // quote per token
    marketCap: number           // in quote units
    isMigrated: boolean
    /** The pool's activation point — a unix time on our configs (activationType 1). */
    activationUnix: number
}

/** Finds the quote currency belonging to a config address. */
export function quoteByConfig(config: string): Quote | null {
    return Object.values(QUOTES).find((q) => q.config && q.config === config) ?? null
}

/**
 * sqrtPrice is Q64.64. Price = (sqrtPrice / 2^64)^2 in raw units, then
 * adjusted for decimals with 10^(base - quote).
 *
 * Checked against a real mainnet config: its starting value comes out at
 * exactly 5.00 FDV and its migration price at exactly 1000.00.
 */
export function sqrtPriceToPrice(sqrtPrice: BN, quoteDecimals: number): number {
    const s = Number(sqrtPrice.toString()) / Q64
    return s * s * 10 ** (TOKEN_DECIMALS - quoteDecimals)
}

export function toRow(address: PublicKey, pool: VirtualPool, q: Quote): PoolRow {
    const s = pool.poolState
    const quoteReserve = Number(s.quoteReserve.toString()) / 10 ** q.decimals
    const price = sqrtPriceToPrice(s.sqrtPrice, q.decimals)
    return {
        address: address.toBase58(),
        baseMint: s.baseMint.toBase58(),
        creator: s.creator.toBase58(),
        quote: q.key,
        quoteReserve,
        progressPct: Math.min(quoteReserve / q.threshold * 100, 100),
        price,
        marketCap: price * TOTAL_SUPPLY,
        isMigrated: Number(s.isMigrated) === 1,
        activationUnix: Number(s.activationPoint.toString()),
    }
}

/**
 * The pool configs are immutable, so each is read once per session — from the endpoint in use, and from no second one
 * (see the note at the top of this file).
 */
const configCache = new Map<string, Promise<PoolConfig | null>>()
export function poolConfigOf(config: PublicKey): Promise<PoolConfig | null> {
    const k = config.toBase58()
    let p = configCache.get(k)
    if (!p) {
        p = (async () => {
            const info = await (connection as Connection).getAccountInfo(config)
            if (!info) return null
            return client.state.program.coder.accounts.decode('poolConfig', info.data) as PoolConfig
        // a read the chain did not answer is not "no config" — it is not kept, and the next poolByMint asks again.
        // nor is it ANSWERED as "no config": the failure goes on to the caller as a failure.
        })().catch((e: unknown) => { configCache.delete(k); throw e })
        configCache.set(k, p)
    }
    return p
}

export type FoundPool = {
    address: PublicKey
    pool: VirtualPool
    config: PoolConfig
    configAddress: PublicKey
    quote: Quote
    row: PoolRow
}

/**
 * The pool of a mint, by DERIVATION: PDA("pool", config, max(mints),
 * min(mints)) under the DBC program, tried for each of our configs — two
 * `getAccountInfo`, no `getProgramAccounts`. A mint launched under a
 * foreign config is not found here, and not traded here either.
 *
 * `conn`: the scripts name ONE endpoint, check its genesis and send through it — given here, the pool and its config are read
 * through that endpoint too, by a client of its own. Without it the app's connection reads, as always: its fetch walks the app's
 * endpoint list.
 */
export async function poolByMint(mint: PublicKey, conn?: Connection): Promise<FoundPool | null> {
    const quotes = availableQuotes()
    if (!quotes.length) return null
    const candidates = quotes.map(q => ({ q, address: deriveDbcPoolAddress(q.mint, mint, new PublicKey(q.config)) }))
    const own = conn ? new DynamicBondingCurveClient(conn, 'confirmed') : null
    const infos = await (conn ?? connection as Connection).getMultipleAccountsInfo(candidates.map(c => c.address))
    for (let i = 0; i < candidates.length; i++) {
        if (!infos[i]) continue
        const { q, address } = candidates[i]
        const pool = await (own ?? client).state.getPool(address)
        if (!pool) continue
        const configAddress = pool.poolState.config
        const config = own ? await own.state.getPoolConfig(configAddress).catch(() => null) : await poolConfigOf(configAddress)
        if (!config) continue
        return { address, pool, config, configAddress, quote: q, row: toRow(address, pool, q) }
    }
    return null
}

/** A DBC pool account as a read hands it over, decoded; null for anything that is not one. */
export function decodeVirtualPool(info: { owner: PublicKey; data: Uint8Array } | null): VirtualPool | null {
    if (!info || !info.owner.equals(DYNAMIC_BONDING_CURVE_PROGRAM_ID)) return null
    try { return client.state.program.coder.accounts.decode('virtualPool', Buffer.from(info.data)) as VirtualPool } catch { return null }
}

/**
 * Translates the program's raw messages into keys the UI can show in the
 * reader's language. Every oversized buy comes back as "Liquidity in
 * bonding curve is insufficient", which is no help to a user. A buy beyond
 * the threshold is rejected by the program and NOT capped at the threshold.
 */
function errorKey(e: unknown, sell: boolean): string {
    const m = e instanceof Error ? e.message : String(e)
    if (/liquidity in bonding curve is insufficient/i.test(m)) return sell ? 'swapTooLargeSell' : 'swapTooLargeBuy'
    // a curve that is complete and not yet moved to its pool — the SDK's quote says "Pool is completed"
    if (/pool is completed/i.test(m)) return 'swapCurveGraduating'
    if (/math operation overflow|overflow/i.test(m)) return 'swapOverflow'
    if (/assertion failed/i.test(m)) return 'swapUnprocessable'
    return m
}

/**
 * A buy the curve refuses for its size, with the largest amount it still takes. The app buys with Meteora's exact-in
 * `swap`, which refuses a buy whose net amount is more than the curve has left — so a curve is completed by a buy of
 * what is left, to the raw unit: one unit more is refused, one less leaves a new remainder. The message stays the key
 * `swapTooLargeBuy`; `maxRaw` is null when no figure could be worked out.
 */
export class TooLargeBuy extends Error {
    maxRaw: BN | null
    constructor(maxRaw: BN | null) {
        super('swapTooLargeBuy')
        this.name = 'TooLargeBuy'
        this.maxRaw = maxRaw
    }
}

/**
 * The largest amount `quote` accepts below `refused`, an amount it refused for the curve's size: bisection over the
 * SDK's own arithmetic on the pool as it was read — some thirty steps, no request. Null when nothing is accepted, or
 * when the quote fails for any other reason on the way (then no figure is offered).
 */
function largestBuy(quote: (amountIn: BN) => unknown, refused: BN): BN | null {
    let lo = new BN(0), hi = refused
    while (hi.sub(lo).gtn(1)) {
        const mid = lo.add(hi).shrn(1)
        try { quote(mid); lo = mid } catch (e: unknown) {
            if (errorKey(e, false) !== 'swapTooLargeBuy') return null
            hi = mid
        }
    }
    return lo.isZero() ? null : lo
}

// --- the app fee and the referral ---------------------------------------------

/** The app's own fee on a raw quote amount (0.45%). Zero when no wallet is set, or what is set is no address: no transfer is built then (`appFeeWallet`). */
export function appFeeOn(quoteAmountRaw: BN): BN {
    if (appFeeWallet() === null || APP_FEE_BPS <= 0) return new BN(0)
    return quoteAmountRaw.muln(APP_FEE_BPS).divn(10_000)
}

/** The app fee wallet as a key, or null when unset or malformed (then no fee is charged). */
export function appFeeWallet(): PublicKey | null {
    if (!APP_FEE_WALLET) return null
    try { return new PublicKey(APP_FEE_WALLET) } catch { return null }
}

/**
 * Whether the app wallet's token account for a quote exists — read once
 * per session. USDC fees and the referral need it; the app never has a
 * trader pay its rent, so when it is missing the USDC fee and the referral
 * are simply skipped. Launch checklist: create it beforehand.
 */
const feeAccountCache = new Map<string, Promise<PublicKey | null>>()
/** Forgets what was read about the fee wallet's accounts (a page reload does the same). */
export function forgetFeeAccounts() { feeAccountCache.clear() }

export function appFeeAccount(quoteMint: PublicKey): Promise<PublicKey | null> {
    const wallet = appFeeWallet()
    if (!wallet) return Promise.resolve(null)
    const k = quoteMint.toBase58()
    let p = feeAccountCache.get(k)
    if (!p) {
        const ata = getAssociatedTokenAddressSync(quoteMint, wallet, true)
        // A read the chain did not answer is not "missing": it is not
        // cached, so the next trade asks again (and this one skips the fee).
        p = amountOf(connection as Connection, ata)
            .then(a => a === null ? null : ata)
            .catch(() => { feeAccountCache.delete(k); return null })
        feeAccountCache.set(k, p)
    }
    return p
}

/**
 * The instructions that pay the app fee: a plain transfer in the same
 * transaction, exactly the shape every explorer shows. SOL as lamports;
 * USDC as a token transfer into the app wallet's existing account.
 */
export function appFeeIxs(payer: PublicKey, q: Quote, amountRaw: BN, feeAccount: PublicKey | null): TransactionInstruction[] {
    const receiver = appFeeWallet()
    if (!receiver || amountRaw.isZero()) return []
    if (q.key === 'SOL') {
        return [SystemProgram.transfer({ fromPubkey: payer, toPubkey: receiver, lamports: BigInt(amountRaw.toString()) })]
    }
    if (!feeAccount) return []
    const from = getAssociatedTokenAddressSync(q.mint, payer, true)
    return [createTransferInstruction(from, feeAccount, payer, BigInt(amountRaw.toString()))]
}

// --- the quote -------------------------------------------------------------------

export type SwapQuote = {
    quote: Quote
    /** Expected out, in whole units of the out side (token on a buy, quote on a sell). */
    amountOut: number
    amountOutRaw: BN
    /** The on-chain minimum the swap enforces. */
    minimumAmountOut: BN
    /** The app fee in whole quote units and raw; on a sell it comes out of the proceeds. */
    appFee: number
    appFeeRaw: BN
    /** On a sell: what the trader keeps after the app fee, expected and guaranteed. Null on a buy. */
    netOut: number | null
    minNetOut: number | null
    /** Whether the referral account exists and is named (Meteora pays it 20% of its share). */
    referral: PublicKey | null
    /** What this quote was computed for — the box refuses to send a quote whose inputs changed. */
    inputs: { pool: string; raw: string; sell: boolean; slippageBps: number }
}

/** Price preview for a swap on the curve. */
export async function quoteSwap(opts: {
    found: FoundPool
    /** Raw amount in the smallest unit — from parseAmount(), never from a float. */
    amountInRaw: BN
    sell: boolean
    slippageBps?: number
}): Promise<SwapQuote> {
    const { found } = opts
    const slippageBps = opts.slippageBps ?? DEFAULT_SLIPPAGE_BPS
    // The pool is re-read for the quote so the number is of this moment. The minimum the chain enforces is computed from
    // THIS reading — one endpoint's (no second endpoint is asked; the note at the top of this file).
    const virtualPool = await client.state.getPool(found.address)
    if (!virtualPool) throw new Error('poolNotFound')
    const q = found.quote
    const referral = await appFeeAccount(q.mint)
    const outDecimals = opts.sell ? q.decimals : TOKEN_DECIMALS
    let result
    let ask: ((amountIn: BN) => ReturnType<typeof client.pool.swapQuote>) | null = null
    try {
        const currentPoint = await currentPointBounded()
        ask = (amountIn: BN) => client.pool.swapQuote({
            virtualPool, config: found.config,
            swapBaseForQuote: opts.sell,
            amountIn,
            slippageBps,
            hasReferral: referral !== null,
            eligibleForFirstSwapWithMinFee: false,
            currentPoint,
        })
        result = ask(opts.amountInRaw)
    } catch (e: unknown) {
        const key = errorKey(e, opts.sell)
        // a buy too large for the curve comes back with the amount that is left — the one buy that completes it
        if (key === 'swapTooLargeBuy' && ask) throw new TooLargeBuy(largestBuy(ask, opts.amountInRaw))
        throw new Error(key)
    }
    // a trade that gives nothing — or whose guaranteed minimum is nothing — is not offered.
    if (result.minimumAmountOut.isZero()) throw new Error('swapTooSmall')
    // On a buy the app fee is on the quote paid in; on a sell on the
    // guaranteed minimum out — it can never fail for lack of funds. A USDC
    // fee is charged only into the fee wallet's existing USDC account
    // (`appFeeIxs`): without one the quote says zero, and the transaction,
    // built from this quote's `referral`, carries none.
    const feeCharged = q.key === 'SOL' || referral !== null
    const appFeeRaw = feeCharged ? appFeeOn(opts.sell ? result.minimumAmountOut : opts.amountInRaw) : new BN(0)
    const scale = 10 ** outDecimals
    return {
        quote: q,
        amountOut: Number(result.outputAmount.toString()) / scale,
        amountOutRaw: result.outputAmount,
        minimumAmountOut: result.minimumAmountOut,
        appFee: Number(appFeeRaw.toString()) / 10 ** q.decimals,
        appFeeRaw,
        netOut: opts.sell ? Number(result.outputAmount.sub(appFeeRaw).toString()) / scale : null,
        minNetOut: opts.sell ? Number(result.minimumAmountOut.sub(appFeeRaw).toString()) / scale : null,
        referral,
        inputs: { pool: found.address.toBase58(), raw: opts.amountInRaw.toString(), sell: opts.sell, slippageBps },
    }
}

// --- what rides along: the claim, the recording, the registry --------------------

/**
 * Whether the vault's token accounts exist, read once per session: the
 * claim into the vault needs the quote account, and the first trade ever
 * creates it (≈ 0.0015 SOL, once).
 */
let vaultAccountsCache: Promise<{ quote: boolean; nippin: boolean; usdc: boolean }> | null = null
function vaultAccounts(): Promise<{ quote: boolean; nippin: boolean; usdc: boolean }> {
    if (!vaultAccountsCache) {
        const a = burnAddresses()
        vaultAccountsCache = a
            ? (connection as Connection).getMultipleAccountsInfo([a.vaultQuote, a.vaultNippin, a.vaultUsdc])
                .then(([q, n, u]) => ({ quote: tokenAmountOf(q) !== null, nippin: tokenAmountOf(n) !== null, usdc: tokenAmountOf(u) !== null }))
                // unknown: assume present, the guard decides — and ask again next time
                .catch(() => { vaultAccountsCache = null; return { quote: true, nippin: true, usdc: true } })
            : Promise.resolve({ quote: true, nippin: true, usdc: true })
    }
    return vaultAccountsCache
}
/** After a trade that may have created them. */
export function forgetVaultAccounts() { vaultAccountsCache = null }

export type RideAlong = { instructions: TransactionInstruction[]; optional: Optional[] }

/**
 * The optional instructions a trade of `found` carries, appended after
 * the trade's own: the vault's quote account if missing, the partner-fee
 * claim into the vault, the NIPPIN price recording, the rebate (unless
 * the caller keeps it out), register/touch. Each is marked optional at
 * its position so the guard can drop exactly the one that fails.
 * `offset` is how many instructions precede them.
 */
async function rideAlong(found: FoundPool, payer: PublicKey, offset: number, rebate = true): Promise<RideAlong> {
    const out: TransactionInstruction[] = []
    const optional: Optional[] = []
    const a = burnAddresses()
    if (a) {
        const has = await vaultAccounts()
        const quoteIsUsdc = found.quote.key === 'USDC'
        const needQuote = quoteIsUsdc ? !has.usdc : !has.quote
        // the vault's receiving account, and its NIPPIN account that stands in the claim's
        // base-receiver slot (it must differ from the receiver; the burn needs it anyway): created by
        // whoever trades first, ≈ 0.0015 SOL each at mainnet's rent, once
        if (needQuote || !has.nippin) {
            for (const ix of ensureVaultAccountsIxs(payer, { quote: !quoteIsUsdc && needQuote, usdc: quoteIsUsdc && needQuote, nippin: !has.nippin })) {
                optional.push({ index: offset + out.length, kind: 'claim' })
                out.push(ix)
            }
        }
        const claim = claimCurveFeeIx({
            config: found.configAddress, pool: found.address,
            baseMint: found.pool.poolState.baseMint, quoteMint: found.quote.mint,
            baseTokenProgram: getTokenProgram(found.config.tokenType),
        })
        if (claim) { optional.push({ index: offset + out.length, kind: 'claim' }); out.push(claim) }
        const record = recordPriceIx()
        if (record) { optional.push({ index: offset + out.length, kind: 'record' }); out.push(record) }
        // The rebate out of the pot, the creation of the trader's NIPPIN account always in front of it; the program reads
        // the token's DBC pool to know the swap is one of ours. Not where the caller keeps it out (`rebate: false` — the
        // trade box, unless its light is known to be green: `tradeIxsFor`, lib/handover.ts): with the rebate closed the
        // reward would land and pay nothing, and a new trader would pay the account's rent for it.
        if (rebate) {
            const reward = rewardRide(payer, offset + out.length, found.address)
            out.push(...reward.instructions); optional.push(...reward.optional)
        }
    }
    const reg = await poolRegistration(found.address, found.configAddress).catch(() => null)
    if (reg) {
        const fields = dbcPoolFieldsOf(found)
        if (fields) {
            const ixs = registryIxsForTrade({ payer, pool: found.address, fields, registration: reg })
            // open_chunk → register → touch: each later one depends on the earlier
            const start = offset + out.length
            ixs.forEach((ix, i) => {
                const kind = ixs.length === 3 ? (['openChunk', 'register', 'touch'] as const)[i]
                    : ixs.length === 2 ? (['register', 'touch'] as const)[i] : 'touch'
                const dependents = Array.from({ length: ixs.length - 1 - i }, (_, k) => start + i + 1 + k)
                optional.push({ index: start + i, kind, dependents: dependents.length ? dependents : undefined })
                out.push(ix)
            })
        }
    }
    return { instructions: out, optional }
}

/**
 * The five fields the registry reads off a pool, taken from the SDK's
 * decoded state (no round trip through a fabricated buffer). Null for a
 * config that is not ours, as `parseDbcPool` would answer.
 */
function dbcPoolFieldsOf(found: FoundPool): DbcPoolFields | null {
    if (!quoteMintOfConfig(found.configAddress)) return null
    const ps = found.pool.poolState
    return {
        config: found.configAddress,
        baseMint: ps.baseMint,
        activationPoint: ps.activationPoint,
        tradingFee: ps.metrics.totalTradingQuoteFee,
        migrated: Number(ps.isMigrated) === 1,
    }
}

// --- the trade ------------------------------------------------------------------------

/**
 * Buy or sell on the curve: the SDK's swap (with its ATA creation and
 * SOL wrapping/unwrapping), the app fee, then what rides along. The
 * caller hands the result to `runTx`.
 */
export async function swapIxs(opts: {
    found: FoundPool
    owner: PublicKey
    amountInRaw: BN
    sell: boolean
    minimumAmountOut: BN
    referral: PublicKey | null
    /** False: the reward and the trader's NIPPIN account stay out — what the trade box passes unless its light is known to be green (`tradeIxsFor`, lib/handover.ts). */
    rebate?: boolean
}): Promise<RideAlong> {
    const tx = await client.pool.swap({
        owner: opts.owner,
        pool: opts.found.address,
        amountIn: opts.amountInRaw,
        minimumAmountOut: opts.minimumAmountOut,
        swapBaseForQuote: opts.sell,
        referralTokenAccount: opts.referral,
    })
    const instructions = [...tx.instructions]
    const base = opts.sell ? opts.minimumAmountOut : opts.amountInRaw
    // The fee goes where the QUOTE said it would: the quote's own reading of the fee wallet's account (`referral`). A
    // second reading here could charge a USDC fee the box showed as zero, or leave out one it showed.
    instructions.push(...appFeeIxs(opts.owner, opts.found.quote, appFeeOn(base), opts.referral))
    const ride = await rideAlong(opts.found, opts.owner, instructions.length, opts.rebate !== false)
    return { instructions: [...instructions, ...ride.instructions], optional: ride.optional }
}

// --- the launch -------------------------------------------------------------------------

/**
 * Launch: create the pool only, with no first buy. Deliberately NOT
 * createPoolWithFirstBuy — the pool starts empty and anyone who wants
 * tokens buys afterwards like everyone else. (Not enforceable: creating
 * a pool from the config is permissionless, and nothing protects against
 * it: the token page shows what the launching wallet holds, and a
 * launcher can buy through another wallet.)
 *
 * The creation fee is the CONFIG's, charged by the DBC program to whoever
 * creates a pool from it, through this app or not; this function adds
 * nothing of its own. What it appends — optional, under the guard — is
 * the claim of that fee into the burn vault, the registration of the new
 * pool and the NIPPIN price recording, in that order of importance: when
 * the launch transaction is too large for all three, the recording goes
 * first, then the claim; the registration is what puts the token on the
 * lists.
 */
export async function launchIxs(opts: {
    name: string
    symbol: string
    uri: string
    creator: PublicKey
    baseMint: PublicKey
    quote: QuoteKey
}): Promise<RideAlong & { pool: PublicKey; registration: 'built' | 'none' | 'unread' }> {
    const q = QUOTES[opts.quote]
    if (!q.config) throw new Error('configMissing')
    const config = new PublicKey(q.config)
    const tx = await client.creator.createPool({
        name: opts.name, symbol: opts.symbol, uri: opts.uri,
        payer: opts.creator, poolCreator: opts.creator, config, baseMint: opts.baseMint,
    })
    const pool = deriveDbcPoolAddress(q.mint, opts.baseMint, config)
    const instructions = [...tx.instructions]
    const optional: Optional[] = []
    // a registry read that FAILED is not "nothing to register". The builder says which it was.
    const asked = await poolRegistration(pool, config).then(r => ({ read: true as const, r }), () => ({ read: false as const, r: null }))
    const reg = asked.r
    let registration: 'built' | 'none' | 'unread' = asked.read ? 'none' : 'unread'
    if (reg && reg.kind !== 'noIndex' && reg.kind !== 'registered') {
        registration = 'built'
        const fields = { config, baseMint: opts.baseMint, activationPoint: new BN(0), tradingFee: new BN(0), migrated: false }
        const ixs = registryIxsForTrade({ payer: opts.creator, pool, fields, registration: reg })
        const start = instructions.length
        ixs.forEach((ix, i) => {
            const kind = ixs.length === 3 ? (['openChunk', 'register', 'touch'] as const)[i] : (['register', 'touch'] as const)[i]
            const dependents = Array.from({ length: ixs.length - 1 - i }, (_, k) => start + i + 1 + k)
            optional.push({ index: start + i, kind, dependents: dependents.length ? dependents : undefined })
            instructions.push(ix)
        })
    }
    const a = burnAddresses()
    if (a) {
        const has = await vaultAccounts()
        if (!has.quote) {
            for (const ix of ensureVaultAccountsIxs(opts.creator, { quote: true, nippin: false, usdc: false })) {
                optional.push({ index: instructions.length, kind: 'creationClaim' }); instructions.push(ix)
            }
        }
        const claim = claimCreationFeeIx({ config, pool })
        if (claim) { optional.push({ index: instructions.length, kind: 'creationClaim' }); instructions.push(claim) }
        const record = recordPriceIx()
        if (record) { optional.push({ index: instructions.length, kind: 'record' }); instructions.push(record) }
    }
    return { instructions, optional, pool, registration }
}

/** The creation fee in whole SOL, for display before the button. */
export function poolCreationFeeSol(): number {
    return POOL_CREATION_FEE_SOL
}
/** A figure in SOL as the form writes it: without a float's tail ("0.07500000000000001") and without trailing zeros. */
const solText = (v: number) => String(Number(v.toFixed(6)))
/**
 * What a launch takes out of the wallet, as the form says it ("Launching costs about 0.075 SOL. 0.045 SOL of it goes to
 * the NIPPIN burn."): the creation fee and the rent of the accounts a launch creates, together; "about", because the
 * rent is an upper figure (lib/constants.ts).
 */
export function launchTotalSol(): string {
    return solText(POOL_CREATION_FEE_SOL + LAUNCH_RENT_SOL_APPROX)
}
/** …and the part of it that reaches the burn vault: the creation fee less the tenth Meteora keeps. */
export function launchBurnSol(): string {
    return solText(POOL_CREATION_FEE_SOL * POOL_CREATION_FEE_VAULT_SHARE)
}

/**
 * What the launch form's look at its earlier launches asks the chain (`earlierLaunches`, lib/launchMemo.ts).
 *
 * `witnesses`: the two endpoints an expiry is asked of (`confirmSignature`, lib/tx.ts), each through a connection of
 * its own. A witness is asked for its block height FIRST and then whether the blockhash is still valid: once it is past
 * the transaction's last block it has seen the whole life of the blockhash, and the "not valid" it answers after that is
 * "too old" and never "not seen yet". The height is `getEpochInfo`'s: `getBlockHeight` at `confirmed` answers the SLOT
 * at one of the built-in endpoints (the list in lib/rpc.ts) — a figure far above any block height, which would make
 * every transaction look past its last block. An answer without a height is no height. The witness's SLOT is the later
 * of its two answers' — the one the height was said at and the one the word on the blockhash was said at: an endpoint
 * may answer the two from two nodes, and the look that follows is read at the witnesses' slot, which must not lie
 * before the slot at which a witness was past the last block.
 *
 * `exist`: which of the mints are tokens — accounts a token program owns; only a transaction the mint's own key signed
 * can make one. An address that merely holds lamports is none: anyone can send some to an address they have seen. One
 * request through the app's connection, read at `minSlot` or later where one is given.
 */
export function launchReads(): LaunchReads {
    return {
        witnesses: twoEndpoints().map(e => {
            const c = connectionFor(e)
            return async (blockhash: string) => {
                const { blockHeight, absoluteSlot } = await c.getEpochInfo('confirmed')
                const said = await c.isBlockhashValid(blockhash, { commitment: 'confirmed' })
                return { height: blockHeight ?? Number.NaN, valid: said.value, slot: Math.max(absoluteSlot, said.context.slot) }
            }
        }),
        exist: async (mints, minSlot) => {
            const infos = await (connection as Connection).getMultipleAccountsInfo([...mints], { commitment: 'confirmed', minContextSlot: minSlot })
            return infos.map(a => a !== null && (a.owner.equals(TOKEN_PROGRAM) || a.owner.equals(TOKEN_2022_PROGRAM)))
        },
    }
}

// --- claiming (the creator's) ----------------------------------------------------------

/** What the creator can currently claim from a pool, in whole units. */
export async function claimableOf(poolAddress: PublicKey, q: Quote) {
    const m = await client.state.getPoolFeeMetrics(poolAddress)
    return {
        quote: Number(m.current.creatorQuoteFee.toString()) / 10 ** q.decimals,
        base: Number(m.current.creatorBaseFee.toString()) / 10 ** TOKEN_DECIMALS,
        quoteRaw: m.current.creatorQuoteFee,
        baseRaw: m.current.creatorBaseFee,
    }
}

/**
 * The creator's curve fee. Only the address in the pool's `creator`
 * field can sign this — the person who launched the token, not us. The
 * NIPPIN recording rides along, optional.
 */
export async function creatorClaimIxs(opts: {
    creator: PublicKey
    pool: PublicKey
    maxBaseAmount: BN
    maxQuoteAmount: BN
}): Promise<RideAlong> {
    const tx = await client.creator.claimCreatorTradingFee({
        creator: opts.creator, payer: opts.creator, pool: opts.pool,
        maxBaseAmount: opts.maxBaseAmount, maxQuoteAmount: opts.maxQuoteAmount,
    })
    const instructions = [...tx.instructions]
    const optional: Optional[] = []
    const record = recordPriceIx()
    if (record) { optional.push({ index: instructions.length, kind: 'record' }); instructions.push(record) }
    return { instructions, optional }
}

/**
 * How much of the token does a wallet hold right now? `null` when the
 * query fails — NOT 0: a zero would read as "the creator sold" on the
 * token page, and a network hiccup must not trigger that. The wallet's
 * associated account is read first; only when there is none is a
 * mint-filtered `getTokenAccountsByOwner` asked, which one free endpoint
 * serves (Pocket) and another is not asked at all (PublicNode refuses it:
 * `noSideReads`, lib/rpc.ts).
 */
export async function holdingOf(owner: PublicKey, mint: PublicKey, tokenProgram: PublicKey = TOKEN_PROGRAM): Promise<number | null> {
    try {
        const ata = getAssociatedTokenAddressSync(mint, owner, true, tokenProgram)
        const a = await amountOf(connection as Connection, ata)
        if (a !== null) return a.toNumber() / 10 ** TOKEN_DECIMALS
        const res = await (connection as Connection).getParsedTokenAccountsByOwner(owner, { mint })
        return res.value.reduce((sum, acc) => {
            const parsed = acc.account.data as unknown as { parsed?: { info?: { tokenAmount?: { uiAmount?: number } } } }
            return sum + (parsed.parsed?.info?.tokenAmount?.uiAmount ?? 0)
        }, 0)
    } catch { return null }
}

/**
 * The two balances the trade box prints under its amount field — what the wallet can pay a buy with (the pool's
 * quote: the wallet's own lamports on a SOL pool, the amount of its USDC account on a USDC pool) and what it can sell
 * (its account of the token) — raw, from ONE `getMultipleAccounts`. `tradeBalanceKeys` names the accounts,
 * `tradeBalancesFrom` reads the answer in the same order (the tests feed it account infos). An account that does not
 * exist holds nothing; a read the chain did not answer THROWS, and the box prints no line: unknown, not zero.
 */
export type TradeBalances = { quote: BN; token: BN }
export function tradeBalanceKeys(owner: PublicKey, found: FoundPool): PublicKey[] {
    const token = getAssociatedTokenAddressSync(found.pool.poolState.baseMint, owner, true, getTokenProgram(found.config.tokenType))
    return found.quote.key === 'SOL' ? [owner, token] : [owner, token, getAssociatedTokenAddressSync(found.quote.mint, owner, true)]
}
export function tradeBalancesFrom(found: FoundPool, infos: ({ lamports: number; data: Uint8Array } | null)[]): TradeBalances {
    const [wallet, token, quoteAccount] = infos
    return {
        quote: found.quote.key === 'SOL' ? new BN(wallet?.lamports ?? 0) : tokenAmountOf(quoteAccount ?? null) ?? new BN(0),
        token: tokenAmountOf(token ?? null) ?? new BN(0),
    }
}
export async function tradeBalances(owner: PublicKey, found: FoundPool, conn: Connection = connection as Connection): Promise<TradeBalances> {
    return tradeBalancesFrom(found, await conn.getMultipleAccountsInfo(tradeBalanceKeys(owner, found)))
}

/** Share of total supply, in per cent. */
export const supplyPct = (tokens: number) => tokens / TOTAL_SUPPLY * 100

export type { VirtualPool, PoolConfig }
