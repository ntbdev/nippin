/**
 * The migrated pool — DAMM v2, Meteora's cp-amm program.
 *
 * After graduation the bonding curve is finished and the liquidity lives
 * in a DAMM v2 pool. The fee from that pool does not flow automatically:
 * it accrues to the positions and has to be claimed, with a different
 * program and a different instruction than the curve fee.
 *
 *   - GRADUATED TOKENS ARE TRADED HERE: buy and sell against the token's
 *     DAMM v2 pool, with the same app fee and the same referral as on
 *     the curve. The pool's address is derived (migration config +
 *     mints), never searched for.
 *   - EVERY DAMM TRADE CARRIES the claim of OUR locked position's fee into
 *     the burn vault (when the registry knows the position), the NIPPIN
 *     recording and the registry's `touch` with the DAMM pool as the
 *     remaining account — optional, under the guard.
 *   - THE CREATOR'S POSITION is found without `getProgramAccounts`: first
 *     through the SDK (a `getTokenAccountsByOwner`, which a user endpoint
 *     serves and the free ones may refuse), then by reading the MIGRATION
 *     TRANSACTION out of the DBC pool's recent signatures — the positions
 *     were created there. Older than the endpoints' history (about a day
 *     and a half on one of the free endpoints, hours on another, weeks on
 *     the third, which is asked for what is older), the app says so and
 *     points to a user RPC or to Meteora's own interface.
 *   - OUR OWN POSITION, found the same way, is written into the registry
 *     (`record_position`) by the next trade, so later trades claim it
 *     without a search.
 *   - THE SEARCH NEVER HOLDS A TRADE UP: the lookup of the migration runs
 *     once per pool per session, beside the page — the token page starts
 *     it when it loads. A trade's build takes the registry's row (one row
 *     of the page, 88 bytes) and what the lookup knows by then; for a
 *     lookup still running it waits `MIGRATION_WAIT_MS` at most, once per
 *     pool, and goes on without it.
 *
 * Fee split on this side is the same as on the curve, by construction:
 * creator 70% of the position, platform 30%, and Meteora takes its
 * fixed 20% of the fee before either of them sees it.
 */
import { PublicKey, type Connection, type MessageV0, type TransactionInstruction } from '@solana/web3.js'
import {
    CpAmm, getUnClaimLpFee, getTokenProgram, deriveTokenVaultAddress, derivePositionNftAccount,
    type PoolState, type PositionState,
} from '@meteora-ag/cp-amm-sdk'
import BN from 'bn.js'
import bs58 from 'bs58'
import { askEndpoint, deepHistoryEndpoints, deepHistoryResting, type Endpoint } from './rpc.ts'
import { deriveDbcPoolAddress } from '@meteora-ag/dynamic-bonding-curve-sdk'
import { connection, TOKEN_DECIMALS, DEFAULT_SLIPPAGE_BPS, QUOTES, type Quote } from './constants.ts'
import {
    burnAddresses, claimLpFeeIx, lpClaimBaseAccount, recordPriceIx, rewardRide, amountOf, DAMM_V2_PROGRAM, DBC_PROGRAM,
} from './burn.ts'
import {
    dammPoolAddress, parseDammPosition, poolRegistration, registryIxsForTrade, recordPositionIx, coldRow,
    type PoolRegistration, type EntryMarker,
} from './registry.ts'
import { appFeeAccount, appFeeIxs, appFeeOn, type FoundPool, type RideAlong } from './dbc.ts'
import type { Optional } from './tx.ts'

export const cpAmm = new CpAmm(connection as Connection)

export type LpPosition = {
    /** The position account. */
    position: PublicKey
    positionNftAccount: PublicKey
    pool: PublicKey
    poolState: PoolState
    positionState: PositionState
    /** Unclaimed fee, in whole units. */
    baseFee: number
    quoteFee: number
    baseFeeRaw: BN
    quoteFeeRaw: BN
}

export type DammPool = { address: PublicKey; state: PoolState; aIsBase: boolean }

/** The DAMM v2 pool's vault of the token — the holder the token page marks "Pool" after graduation. */
export function dammBaseVault(damm: DammPool): PublicKey {
    return deriveTokenVaultAddress(damm.aIsBase ? damm.state.tokenAMint : damm.state.tokenBMint, damm.address)
}

/**
 * The DAMM v2 pool a graduated token trades in: derived, then read. Null when it could not be read — not created yet (before
 * graduation), or a read the chain did not answer: a caller that knows the token has migrated takes null as a failed read.
 * `conn`: the endpoint to read through — the scripts give theirs; the app gives none and reads as always.
 */
export async function dammPoolOf(found: FoundPool, conn?: Connection): Promise<DammPool | null> {
    const base = found.pool.poolState.baseMint
    const address = dammPoolAddress(base, found.quote.mint)
    try {
        const state = await (conn ? new CpAmm(conn) : cpAmm).fetchPoolState(address)
        return { address, state, aIsBase: state.tokenAMint.equals(base) }
    } catch { return null }
}

// --- the quote and the trade ----------------------------------------------------------

/**
 * Whether a quote's price impact is worth a line under it: above 1%, and only when the least that comes out is a thousand
 * units of its currency or more. Below that the figure is the rounding of a few units and not the pool's depth.
 */
export function impactWorthSaying(priceImpactPct: number, minimumOutRaw: BN): boolean {
    return priceImpactPct > 1 && minimumOutRaw.gten(1_000)
}

export type DammQuote = {
    amountOut: number
    amountOutRaw: BN
    minimumAmountOut: BN
    priceImpactPct: number
    appFee: number
    appFeeRaw: BN
    netOut: number | null
    minNetOut: number | null
    referral: PublicKey | null
    inputs: { pool: string; raw: string; sell: boolean; slippageBps: number }
}

/** Price preview for a swap in the DAMM v2 pool. `sell` = token in, quote out. */
export async function quoteDammSwap(opts: {
    damm: DammPool
    quote: Quote
    amountInRaw: BN
    sell: boolean
    slippageBps?: number
}): Promise<DammQuote> {
    const slippageBps = opts.slippageBps ?? DEFAULT_SLIPPAGE_BPS
    const { aIsBase } = opts.damm
    // The pool is RE-READ for the quote, as the curve's quote does: the state the page loaded with is minutes old by the
    // time someone trades, and a quote on stale reserves sets a wrong minimum — the swap then fails with
    // ExceededSlippage, or lands with a looser guard than the slippage chosen. One endpoint's reading — see the note at
    // the top of lib/dbc.ts.
    const state = await cpAmm.fetchPoolState(opts.damm.address)
    const baseMint = aIsBase ? state.tokenAMint : state.tokenBMint
    const inputMint = opts.sell ? baseMint : opts.quote.mint
    const referral = await appFeeAccount(opts.quote.mint)
    const [slot, now] = await Promise.all([(connection as Connection).getSlot(), Promise.resolve(Math.floor(Date.now() / 1000))])
    // an amount too small to pay anything — the SDK refuses it ("Amount out must be greater than 0"). The same refusal for a
    // minimum of nothing, as on the curve.
    let r: ReturnType<typeof cpAmm.getQuote>
    try {
        r = cpAmm.getQuote({
            inAmount: opts.amountInRaw, inputTokenMint: inputMint, slippage: slippageBps, poolState: state,
            currentTime: now, currentSlot: slot,
            tokenADecimal: aIsBase ? TOKEN_DECIMALS : opts.quote.decimals,
            tokenBDecimal: aIsBase ? opts.quote.decimals : TOKEN_DECIMALS,
            hasReferral: referral !== null,
        })
    } catch (e: unknown) {
        if (/amount out must be greater than 0/i.test(e instanceof Error ? e.message : String(e))) throw new Error('swapTooSmall')
        throw e
    }
    if (r.minSwapOutAmount.isZero()) throw new Error('swapTooSmall')
    const outDecimals = opts.sell ? opts.quote.decimals : TOKEN_DECIMALS
    const scale = 10 ** outDecimals
    // a USDC fee only into the fee wallet's existing USDC account (lib/dbc.ts `appFeeIxs`): else zero, and none is sent
    const appFeeRaw = (opts.quote.key === 'SOL' || referral !== null) ? appFeeOn(opts.sell ? r.minSwapOutAmount : opts.amountInRaw) : new BN(0)
    return {
        amountOut: Number(r.swapOutAmount.toString()) / scale,
        amountOutRaw: r.swapOutAmount,
        minimumAmountOut: r.minSwapOutAmount,
        priceImpactPct: Number(r.priceImpact.toString()),
        appFee: Number(appFeeRaw.toString()) / 10 ** opts.quote.decimals,
        appFeeRaw,
        netOut: opts.sell ? Number(r.swapOutAmount.sub(appFeeRaw).toString()) / scale : null,
        minNetOut: opts.sell ? Number(r.minSwapOutAmount.sub(appFeeRaw).toString()) / scale : null,
        referral,
        inputs: { pool: opts.damm.address.toBase58(), raw: opts.amountInRaw.toString(), sell: opts.sell, slippageBps },
    }
}

/**
 * The claim of our locked position's fee, to ride on a DAMM trade. The
 * position comes from the registry's cold row — and from the migration
 * transaction as well: a position with MORE permanently locked liquidity
 * gifted to the claimer can displace the partner's row (the registry's
 * `record_position` takes the larger lock), and the rider must not stop
 * claiming the real one for that. The migration's positions are looked
 * up once per pool per session; every claimer-owned position found is
 * claimed, each as its own optional instruction (usually they are one
 * and the same). The vault's token account for the base side must exist
 * for the CPI — its creation rides in front, once.
 */
type MigrationPosition = { position: PublicKey; positionNftAccount: PublicKey; positionState: PositionState }
/** One lookup of a pool's migration: still running (`done` is null) or answered; `waited` once a build has waited for it. */
type Lookup = { promise: Promise<MigrationPosition[]>; done: MigrationPosition[] | null; waited: boolean }
const migrationLookups = new Map<string, Lookup>()
const migrationFoundNothingAt = new Map<string, number>()
/** How long a lookup that found NOTHING is kept: an endpoint that lags behind the migration, or serves no history, is asked again after this. */
export const MIGRATION_RETRY_MS = 60_000
/** How many candidate transactions the lookup reads before it gives up — one request each. */
const MIGRATION_CANDIDATES = 40
/** How long a trade's build waits for a lookup that is still running — once per pool, then never again for that lookup. */
export const MIGRATION_WAIT_MS = 3_000
/**
 * The migration's positions of the claimer: ONE lookup per pool per session, shared by the claim rider and the recording
 * of our position.
 *
 * The lookup runs BESIDE the session, it is never part of a trade's build. A lookup that read every candidate it may
 * and found no migration among them is kept for the session: the same forty requests would give the same answer. One
 * that had fewer to read (a young pool, an endpoint that has not caught up) is asked again after `MIGRATION_RETRY_MS`,
 * and so is one made while the endpoint that keeps history rested or gave no answer: its list was not among what was
 * read. Which candidates those forty are: `migrationLookup`, below — the ones nearest the pool's own creation.
 */
function sessionMigrationLookup(damm: DammPool, claimer: PublicKey): Lookup {
    const key = damm.address.toBase58()
    const nothingAt = migrationFoundNothingAt.get(key)
    if (nothingAt !== undefined && Date.now() - nothingAt >= MIGRATION_RETRY_MS) { migrationLookups.delete(key); migrationFoundNothingAt.delete(key) }
    let lookup = migrationLookups.get(key)
    if (!lookup) {
        const fresh: Lookup = { promise: Promise.resolve([]), done: null, waited: false }
        fresh.promise = migrationLookup(damm, claimer)
            .then(r => {
                if (!r.positions.length && (r.tried < MIGRATION_CANDIDATES || r.unread)) migrationFoundNothingAt.set(key, Date.now())
                fresh.done = r.positions
                return r.positions
            })
            // a lookup that failed (an endpoint hiccup) is not kept for the session: the next trade asks again
            .catch(() => { if (migrationLookups.get(key) === fresh) migrationLookups.delete(key); return [] })
        migrationLookups.set(key, fresh)
        lookup = fresh
    }
    return lookup
}
/**
 * What a trade's BUILD takes of the session's lookup: its answer when it has one. A lookup still running is waited for
 * `MIGRATION_WAIT_MS` at most, by the first build of this pool that meets it running, and by no build after that — a
 * later one takes the answer when it is there and nothing when it is not. The wait is there whether or not the
 * registry's row names a position: the row may name a stranger's (a position with a unit of locked dust, recorded
 * before ours), and then only the lookup knows ours; a lookup of a pool whose migration is in the endpoint's reach
 * answers within it.
 */
async function migrationPositionsForBuild(damm: DammPool, claimer: PublicKey): Promise<MigrationPosition[]> {
    const lookup = sessionMigrationLookup(damm, claimer)
    if (lookup.done) return lookup.done
    if (lookup.waited) return []
    lookup.waited = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<MigrationPosition[]>(resolve => { timer = setTimeout(() => resolve([]), MIGRATION_WAIT_MS) })
    return Promise.race([lookup.promise, late]).finally(() => clearTimeout(timer))
}
/**
 * Starts the session's lookup for a graduated token's pool, where there is none yet. The token page calls it when it
 * loads (and on each of its refreshes, which then do nothing), so the trade built seconds later finds the answer
 * there. Asking AGAIN after a lookup that found nothing is left to a trade's build: an open page alone searches once.
 */
export function warmMigrationLookup(damm: DammPool): void {
    const a = burnAddresses()
    if (a && !migrationLookups.has(damm.address.toBase58())) void sessionMigrationLookup(damm, a.claimer)
}

/** The claim of each of `positions` (ours: the registry row's, the migration's), each as its own optional instruction. */
async function ourLpClaimIxs(found: FoundPool, damm: DammPool, payer: PublicKey, offset: number, positions: PublicKey[]): Promise<RideAlong> {
    const out: TransactionInstruction[] = []
    const optional: Optional[] = []
    const a = burnAddresses()
    if (!a) return { instructions: out, optional }
    if (!positions.length) return { instructions: out, optional }
    const s = damm.state
    const baseMint = damm.aIsBase ? s.tokenAMint : s.tokenBMint
    const baseProgram = getTokenProgram(damm.aIsBase ? s.tokenAFlag : s.tokenBFlag)
    const baseAcc = lpClaimBaseAccount(baseMint, baseProgram)
    // unread = assume missing: the creation is idempotent and optional
    // the creation is there for the claim behind it ALONE (`onlyFor`) — when the claim is stripped, or none is built, the trader
    // does not pay the rent of the vault's account for nothing
    let creationAt: number | null = null
    if (baseAcc && (await amountOf(connection as Connection, baseAcc.address).catch(() => null)) === null) {
        creationAt = optional.length
        optional.push({ index: offset + out.length, kind: 'lpClaim', onlyFor: offset + out.length + 1 })
        out.push(baseAcc.create(payer))
    }
    const claimsFrom = out.length
    for (const position of positions) {
        let positionState: PositionState
        try { positionState = await cpAmm.fetchPositionState(position) } catch { continue }
        if (!positionState.pool.equals(damm.address)) continue
        const claim = claimLpFeeIx({
            pool: damm.address, position, positionNftAccount: derivePositionNftAccount(positionState.nftMint),
            tokenAMint: s.tokenAMint, tokenBMint: s.tokenBMint,
            tokenAVault: deriveTokenVaultAddress(s.tokenAMint, damm.address), tokenBVault: deriveTokenVaultAddress(s.tokenBMint, damm.address),
            tokenAProgram: getTokenProgram(s.tokenAFlag), tokenBProgram: getTokenProgram(s.tokenBFlag),
            quoteMint: found.quote.mint,
        })
        if (claim) { optional.push({ index: offset + out.length, kind: 'lpClaim' }); out.push(claim) }
    }
    if (creationAt !== null && out.length === claimsFrom) { optional.splice(creationAt, 1); out.pop() }
    return { instructions: out, optional }
}

/** Our position as the registry's cold row has it, or null. (`conn`: the endpoint to read through; the app gives none.) */
export async function ourPositionFromRegistry(found: FoundPool, conn?: Connection): Promise<PublicKey | null> {
    return (await registryRowPosition(found, conn))?.position ?? null
}

/** The position the registry's row names for this pool and the locked liquidity the row stores for it; null when the pool has no row that can be read. */
export async function registryRowPosition(found: FoundPool, conn: Connection = connection as Connection): Promise<{ position: PublicKey | null; locked: BN } | null> {
    const reg = await poolRegistration(found.address, found.configAddress, conn).catch(() => null)
    if (!reg || reg.kind !== 'registered') return null
    return rowAt(found.configAddress, reg.marker, conn)
}
/** The row a marker points at — that one row of the page, 88 bytes; null when it cannot be read. */
async function rowAt(config: PublicKey, marker: EntryMarker, conn: Connection = connection as Connection): Promise<{ position: PublicKey | null; locked: BN } | null> {
    const row = await coldRow(config, marker.chunk, marker.index, conn).catch(() => null)
    return row ? { position: row.dammPosition ?? null, locked: row.positionLocked } : null
}

/**
 * Whether `record_position` would WRITE `mine` into a row that holds `row` — the registry's own rule (`position_verdict`): a
 * position is taken when it holds more permanently locked liquidity than the figure the row stores.
 */
export function positionBeatsRow(row: { position: PublicKey | null; locked: BN }, mine: { position: PublicKey; locked: BN }): boolean {
    return mine.locked.gt(row.locked)
}

/**
 * Buy or sell in the DAMM v2 pool, with the app fee and what rides along:
 * our position's claim (when known), the recording, the touch with the
 * DAMM pool, and — when the registry does not know our position yet but
 * the migration transaction does — `record_position`.
 */
export async function dammSwapIxs(opts: {
    found: FoundPool
    damm: DammPool
    owner: PublicKey
    amountInRaw: BN
    sell: boolean
    minimumAmountOut: BN
    referral: PublicKey | null
    /** False: the reward and the trader's NIPPIN account stay out — what the trade box passes unless its light is known to be green (`tradeIxsFor`, lib/handover.ts). */
    rebate?: boolean
}): Promise<RideAlong> {
    const { found, damm } = opts
    const s = damm.state
    const baseMint = damm.aIsBase ? s.tokenAMint : s.tokenBMint
    const tx = await cpAmm.swap({
        payer: opts.owner, pool: damm.address,
        inputTokenMint: opts.sell ? baseMint : found.quote.mint,
        outputTokenMint: opts.sell ? found.quote.mint : baseMint,
        amountIn: opts.amountInRaw, minimumAmountOut: opts.minimumAmountOut,
        tokenAMint: s.tokenAMint, tokenBMint: s.tokenBMint,
        tokenAVault: deriveTokenVaultAddress(s.tokenAMint, damm.address), tokenBVault: deriveTokenVaultAddress(s.tokenBMint, damm.address),
        tokenAProgram: getTokenProgram(s.tokenAFlag), tokenBProgram: getTokenProgram(s.tokenBFlag),
        referralTokenAccount: opts.referral,
        poolState: s,
    })
    const instructions = [...tx.instructions]
    const optional: Optional[] = []
    // the fee goes where the quote said it would: the quote's own reading of the fee wallet's account (lib/dbc.ts `swapIxs`)
    instructions.push(...appFeeIxs(opts.owner, found.quote, appFeeOn(opts.sell ? opts.minimumAmountOut : opts.amountInRaw), opts.referral))
    // The registry's word on this pool, read ONCE for the whole build: where the pool stands, and the one row that names
    // our position.
    const reg: PoolRegistration | null = await poolRegistration(found.address, found.configAddress).catch(() => null)
    const row = reg?.kind === 'registered' ? await rowAt(found.configAddress, reg.marker) : null
    // Our positions: what the session's lookup of the migration knows by now, and the row's. Both, because a position with
    // MORE locked liquidity gifted to the claimer can displace ours in the row and ours must still be claimed.
    const a = burnAddresses()
    const mine = a ? await migrationPositionsForBuild(damm, a.claimer) : []
    const positions = mine.map(x => x.position)
    if (row?.position && !positions.some(p => p.equals(row.position!))) positions.push(row.position)
    // our position's claim
    const claim = await ourLpClaimIxs(found, damm, opts.owner, instructions.length, positions)
    instructions.push(...claim.instructions); optional.push(...claim.optional)
    // the recording
    const record = recordPriceIx()
    if (record) { optional.push({ index: instructions.length, kind: 'record' }); instructions.push(record) }
    // The rebate out of the pot: the program reads the token's DBC pool (migrated) and derives this DAMM pool from its
    // mints to know the swap is one of ours. Not where the caller keeps it out (`rebate: false` — the trade box, unless
    // its light is known to be green): with the rebate closed the reward would pay nothing and the account's rent would
    // be paid for it.
    if (opts.rebate !== false) {
        const reward = rewardRide(opts.owner, instructions.length, found.address)
        instructions.push(...reward.instructions); optional.push(...reward.optional)
    }
    // the registry: touch (register when the pool was never traded here), with the DAMM pool
    if (reg && reg.kind !== 'noIndex') {
        const fields = {
            config: found.configAddress, baseMint, activationPoint: found.pool.poolState.activationPoint,
            tradingFee: found.pool.poolState.metrics.totalTradingQuoteFee, migrated: true,
        }
        const ixs = registryIxsForTrade({ payer: opts.owner, pool: found.address, fields, registration: reg })
        const start = instructions.length
        ixs.forEach((ix, i) => {
            const kind = ixs.length === 3 ? (['openChunk', 'register', 'touch'] as const)[i] : ixs.length === 2 ? (['register', 'touch'] as const)[i] : 'touch'
            const dependents = Array.from({ length: ixs.length - 1 - i }, (_, k) => start + i + 1 + k)
            optional.push({ index: start + i, kind, dependents: dependents.length ? dependents : undefined })
            instructions.push(ix)
        })
        // our position, when the row does not carry it — it has none, or a smaller one — and the migration transaction is
        // within reach: the session's one lookup, as far as it had answered when the claim above was built
        if (reg.kind === 'registered') {
            const best = mine.reduce<MigrationPosition | null>((x, y) => !x || y.positionState.permanentLockedLiquidity.gt(x.positionState.permanentLockedLiquidity) ? y : x, null)
            if (row && best && positionBeatsRow(row, { position: best.position, locked: best.positionState.permanentLockedLiquidity })) {
                const rp = recordPositionIx({
                    pool: found.address, config: found.configAddress, chunk: reg.marker.chunk,
                    position: best.position, positionNftAccount: best.positionNftAccount,
                })
                // named and counted with the touch: the registry's other rider of this trade
                if (rp) { optional.push({ index: instructions.length, kind: 'touch' }); instructions.push(rp) }
            }
        }
    }
    return { instructions, optional }
}

// --- positions --------------------------------------------------------------------------

function toLpPosition(p: { position: PublicKey; positionNftAccount: PublicKey; pool: PublicKey; poolState: PoolState; positionState: PositionState }, mint: PublicKey, q: Quote): LpPosition {
    const fees = getUnClaimLpFee(p.poolState, p.positionState)
    const aIsBase = p.poolState.tokenAMint.equals(mint)
    const baseRaw = aIsBase ? fees.feeTokenA : fees.feeTokenB
    const quoteRaw = aIsBase ? fees.feeTokenB : fees.feeTokenA
    return {
        ...p, baseFeeRaw: baseRaw, quoteFeeRaw: quoteRaw,
        baseFee: Number(baseRaw.toString()) / 10 ** TOKEN_DECIMALS,
        quoteFee: Number(quoteRaw.toString()) / 10 ** q.decimals,
    }
}

/**
 * Every DAMM v2 position `owner` holds for this token, with the fee that
 * is currently claimable. First the SDK's way (`getTokenAccountsByOwner`
 * under Token-2022 — a user endpoint serves it, the free ones may not),
 * then the migration transaction. `source` says which way answered;
 * `unavailable` when neither could (the token page explains).
 */
export async function lpPositionsOf(
    owner: PublicKey, found: FoundPool, damm: DammPool | null,
): Promise<{ positions: LpPosition[]; source: 'owner' | 'migration' | 'unavailable' | 'none' }> {
    const mint = found.pool.poolState.baseMint
    try {
        const found2 = await cpAmm.getPositionsByUserAndTokenMint(owner, mint)
        return { positions: found2.map(p => toLpPosition(p, mint, found.quote)), source: 'owner' }
    } catch { /* the endpoint refused the owner query: read the migration */ }
    // no pool in hand: before graduation there is none; after it the pool was not read, which is not "no position"
    if (!damm) return { positions: [], source: found.row.isMigrated ? 'unavailable' : 'none' }
    try {
        const mine = await positionsFromMigration(damm, owner)
        return {
            positions: mine.map(m => toLpPosition({ ...m, pool: damm.address, poolState: damm.state }, mint, found.quote)),
            source: mine.length ? 'migration' : 'unavailable',
        }
    } catch { return { positions: [], source: 'unavailable' } }
}

/** The DBC program's `migration_damm_v2` instruction (its IDL; the DAMM pool is its fifth account). */
export const DBC_MIGRATE_DAMM_V2_DISCRIMINATOR = Buffer.from([156, 169, 230, 103, 53, 228, 80, 64])
const DBC_MIGRATE_POOL_SLOT = 4

/**
 * True when the transaction carries a `migration_damm_v2` of the DBC
 * program whose `pool` is `keys[poolIndex]` — at the top level or inside
 * a CPI (a keeper may wrap it). Only the real migration can land that.
 */
function migratesPool(
    tx: { transaction: { message: { compiledInstructions: { programIdIndex: number; accountKeyIndexes: number[]; data: Uint8Array }[] } }; meta?: { innerInstructions?: { instructions: { programIdIndex: number; accounts: number[]; data: string }[] }[] | null } | null },
    keys: PublicKey[], poolIndex: number,
): boolean {
    const dbcAt = keys.findIndex(k => k.equals(DBC_PROGRAM))
    if (dbcAt < 0) return false
    const matches = (program: number, accounts: number[], data: Uint8Array) =>
        program === dbcAt && data.length >= 8 && Buffer.from(data.subarray(0, 8)).equals(DBC_MIGRATE_DAMM_V2_DISCRIMINATOR) && accounts[DBC_MIGRATE_POOL_SLOT] === poolIndex
    for (const ix of tx.transaction.message.compiledInstructions) if (matches(ix.programIdIndex, ix.accountKeyIndexes, ix.data)) return true
    for (const inner of tx.meta?.innerInstructions ?? []) {
        for (const ix of inner.instructions) {
            let data: Uint8Array
            try { data = bs58.decode(ix.data) } catch { continue }
            if (matches(ix.programIdIndex, ix.accounts, data)) return true
        }
    }
    return false
}

/**
 * The address only a pool's migration names: account 1 of the DBC program's `migration_damm_v2` — and of the
 * `migration_damm_v2_create_metadata` that goes before it in most — a PDA over the CURVE pool (the SDK's
 * `deriveDammV2MigrationMetadataAddress`). Measured on mainnet: its list of signatures held one row or two, the migration and that
 * instruction or a failed transaction. The DAMM pool's own list is every trade of the pool.
 */
export function migrationAnchor(curvePool: PublicKey): PublicKey {
    return PublicKey.findProgramAddressSync([Buffer.from('damm_v2'), curvePool.toBuffer()], DBC_PROGRAM)[0]
}
/** That address for a DAMM pool of ours — its two mints and the quote's config give the curve pool; null for a pool that is not. */
export function migrationAnchorOf(damm: DammPool): PublicKey | null {
    const s = damm.state as PoolState | undefined
    if (!s?.tokenAMint || !s?.tokenBMint) return null
    const base = damm.aIsBase ? s.tokenAMint : s.tokenBMint, quoteMint = damm.aIsBase ? s.tokenBMint : s.tokenAMint
    const q = Object.values(QUOTES).find(x => x.config && x.mint.equals(quoteMint))
    return q ? migrationAnchor(deriveDbcPoolAddress(q.mint, base, new PublicKey(q.config))) : null
}

/**
 * The positions the MIGRATION created for `holder`. The migration is the
 * transaction that CREATED the DAMM pool; it is found in the list of the
 * address only it names (`migrationAnchor`) and parsed — every DAMM
 * `Position` account among its keys whose NFT sits in an account owned
 * by `holder` is one of theirs.
 */
export async function positionsFromMigration(
    damm: DammPool, holder: PublicKey, maxPages = 20, maxCandidates = MIGRATION_CANDIDATES, through?: Connection,
): Promise<{ position: PublicKey; positionNftAccount: PublicKey; positionState: PositionState }[]> {
    return (await migrationLookup(damm, holder, maxPages, maxCandidates, through)).positions
}
/** A row of an address's list of signatures, as far as the lookup reads it. */
type SignatureRow = { signature: string; err: unknown; slot?: number; blockTime?: number | null }
/**
 * When a DAMM pool was created, as the pool itself says: its activation point — a slot or a unix second, by its
 * activation type. A pool created by a migration is activated in the migration's own second (measured on mainnet for
 * three pools under the migration config: 0, 0 and −1 second from the migration's block time). Null for a pool whose
 * state is not at hand.
 */
function activationOf(damm: DammPool): { unit: 'slot' | 'second'; at: number } | null {
    const s = damm.state as PoolState | undefined
    if (!s?.activationPoint || (s.activationType !== 0 && s.activationType !== 1)) return null
    return { unit: s.activationType === 0 ? 'slot' : 'second', at: Number(s.activationPoint.toString()) }
}
/**
 * The lookup behind `positionsFromMigration`, with the number of candidate transactions it read (`tried`) beside what it
 * found. `unread`: an endpoint that keeps history rested or gave no answer, so its list is not among what was read.
 */
async function migrationLookup(
    damm: DammPool, holder: PublicKey, maxPages = 20, maxCandidates = MIGRATION_CANDIDATES, through?: Connection,
): Promise<{ positions: MigrationPosition[]; tried: number; unread: boolean }> {
    // `through` is the endpoint of a script — every read of this lookup then goes there; the app gives none
    const conn = through ?? connection as Connection
    const reader = through ? new CpAmm(through) : cpAmm
    // The oldest signature is not the migration: the pool's address is derivable from the mint the moment the curve exists,
    // and ANY transaction that names it — a failed migration attempt, or a 5,000-lamport transaction of anyone's sent
    // before graduation — is older than the migration in this list. The migration is the one transaction that carries a
    // SUCCESSFUL `migration_damm_v2` of the DBC program with this pool in its `pool` slot — nobody else can land that
    // instruction for this pool, and it lands once. (A balance check — "0 lamports before, some after" — would not do: a
    // plain transfer to the derived address beforehand passes it.) The successful signatures are tried in turn, a few of
    // them, until that transaction is found. The list that is read is the list of the address only the migration names
    // (`migrationAnchor`) — one row — and the pool's own only for a pool whose curve cannot be derived here.
    //
    // WHICH candidate first. Both addresses can be derived the moment the curve exists, so anyone can put rows into
    // these lists BEFORE the token graduates — forty of them for a few cents — and "oldest first" would read those
    // forty and stop. The pool itself says when it was created (`activationOf`), and the migration is the transaction
    // of that second. So the candidates are read NEAREST that point first, of two equally near ones the older first:
    // rows planted before the graduation lie minutes or days away and come last. A row that carries no time is read
    // after the ones that do; where the pool's state is not at hand the order is oldest first. What is left to a
    // planter: forty rows landed inside the migration's own second — he has to be there when the token graduates — or
    // more rows landed AFTER the migration than the lookup reads back through (`maxPages` of a thousand at the usual
    // endpoints, one page at the one that keeps history); the position is then recorded by hand
    // (scripts/record-position.mjs, `--position`).
    const anchor = migrationAnchorOf(damm)
    const address = anchor ?? damm.address
    const oldestOf = (rows: SignatureRow[]) => rows.filter(r => !r.err).reverse()
    const created = activationOf(damm)
    const nearestFirst = (rows: SignatureRow[]): SignatureRow[] => {
        if (!created) return rows
        const away = (r: SignatureRow) => { const at = created.unit === 'slot' ? r.slot : r.blockTime; return typeof at === 'number' ? Math.abs(at - created.at) : Infinity }
        return rows.map((r, i) => ({ r, i, away: away(r) })).sort((a, b) => (a.away - b.away) || (a.i - b.i)).map(x => x.r)
    }
    const usual: SignatureRow[] = []
    let before: string | undefined
    for (let page = 0; page < maxPages; page++) {
        const sigs = await conn.getSignaturesForAddress(address, { limit: 1000, before })
        usual.unshift(...oldestOf(sigs))
        if (sigs.length) before = sigs[sigs.length - 1].signature
        if (sigs.length < 1000) break
    }
    const hit: { keys: PublicKey[] | null } = { keys: null }
    let tried = 0
    let deep: Endpoint | null = null
    const judged = new Set<string>()
    const findAmong = async (rows: SignatureRow[]): Promise<void> => {
        for (const { signature: candidate } of nearestFirst(rows)) {
            if (hit.keys || tried >= maxCandidates) return
            if (judged.has(candidate)) continue
            tried++
            // version 1 is live on mainnet: asking for 0 is refused
            let tx = await conn.getTransaction(candidate, { maxSupportedTransactionVersion: 1 }).catch(() => null)
            if ((!tx || tx.meta?.innerInstructions == null) && deep) tx = await askEndpoint(deep, c => c.getTransaction(candidate, { maxSupportedTransactionVersion: 1 })) ?? tx
            if (!tx) continue                      // not read: it may be read where history is kept, below
            judged.add(candidate)
            const msg = tx.transaction.message
            const all = (msg.version === 'legacy'
                ? msg.getAccountKeys()
                : (msg as MessageV0).getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses ?? undefined })
            ).keySegments().flat()
            const at = all.findIndex(k => k.equals(damm.address))
            if (at < 0 || !migratesPool(tx, all, at)) continue
            hit.keys = all
        }
    }
    // the migration's own address: what the usual endpoints gave is tried at once — for a young pool that is all there is to do
    if (anchor) await findAmong(usual)
    // The usual endpoints keep signatures for a day and a half, and the migration is the pool's FIRST transaction. The
    // endpoint that keeps history is asked — from ITS OWN start, on from its own last row while it answers (a start older
    // than its ledger is an error there: `deepSignatures` in lib/trades.ts has what it gives) — and for the old transactions
    // themselves, which the others no longer have. (Not through a connection handed in: that one is the caller's whole
    // world.)
    const older: SignatureRow[] = []
    let unread = false
    if (!hit.keys && !through) {
        unread = deepHistoryResting()
        for (const e of deepHistoryEndpoints()) {
            let from: string | undefined, answered = false
            for (let page = 0; page < maxPages; page++) {
                const sigs = await askEndpoint(e, c => c.getSignaturesForAddress(address, { limit: 1000, before: from }))
                if (sigs === null) break           // no answer — or a start it refuses: one page of its long-term store is all it gives
                answered = true
                if (sigs.length === 0) break
                older.unshift(...oldestOf(sigs)); from = sigs[sigs.length - 1].signature
            }
            if (!answered) { unread = true; continue }
            unread = false
            deep = e
            break
        }
    }
    if (!hit.keys) { const seen = new Set<string>(); await findAmong([...older, ...usual].filter(x => !seen.has(x.signature) && !!seen.add(x.signature))) }
    const keys = hit.keys
    if (!keys) return { positions: [], tried, unread }
    const infos = await conn.getMultipleAccountsInfo(keys)
    const out: MigrationPosition[] = []
    for (let i = 0; i < keys.length; i++) {
        const info = infos[i]
        if (!info || !info.owner.equals(DAMM_V2_PROGRAM)) continue
        const parsed = parseDammPosition(info.owner, info.data)
        if (!parsed || !parsed.pool.equals(damm.address)) continue
        const nftAccount = derivePositionNftAccount(parsed.nftMint)
        const nft = await conn.getAccountInfo(nftAccount).catch(() => null)
        if (!nft || nft.data.length < 72 || !new PublicKey(nft.data.subarray(32, 64)).equals(holder)) continue
        const positionState = await reader.fetchPositionState(keys[i]).catch(() => null)
        if (positionState) out.push({ position: keys[i], positionNftAccount: nftAccount, positionState })
    }
    return { positions: out, tried, unread }
}

/**
 * The parts of a position the claim instruction actually needs.
 */
type ClaimablePosition = Pick<LpPosition, 'position' | 'positionNftAccount' | 'pool' | 'poolState'>

/** The creator's claim of one position's fee, the NIPPIN recording riding along. */
export async function creatorLpClaimIxs(owner: PublicKey, p: ClaimablePosition): Promise<RideAlong> {
    const s = p.poolState
    const tx = await cpAmm.claimPositionFee({
        owner, position: p.position, pool: p.pool, positionNftAccount: p.positionNftAccount,
        tokenAMint: s.tokenAMint, tokenBMint: s.tokenBMint,
        tokenAVault: deriveTokenVaultAddress(s.tokenAMint, p.pool), tokenBVault: deriveTokenVaultAddress(s.tokenBMint, p.pool),
        tokenAProgram: getTokenProgram(s.tokenAFlag), tokenBProgram: getTokenProgram(s.tokenBFlag),
    })
    const instructions = [...tx.instructions]
    const optional: Optional[] = []
    const record = recordPriceIx()
    if (record) { optional.push({ index: instructions.length, kind: 'record' }); instructions.push(record) }
    return { instructions, optional }
}

/** True when there is anything worth claiming. */
export const hasLpFee = (p: LpPosition) => !p.baseFeeRaw.isZero() || !p.quoteFeeRaw.isZero()
