/**
 * The trade history of a token, from the chain — no indexer, no API.
 *
 * `getSignaturesForAddress(pool)` gives the recent transactions (failed
 * ones carry `err` and are never fetched — 30–40% on busy pools — and a
 * page of nothing but failed ones does not use up a reading), then
 * `getTransaction` with `maxSupportedTransactionVersion: 1` — VERSION 1
 * IS LIVE ON MAINNET and asking for 0 is refused. The swap events are not
 * in the logs (0 "Program data:" lines in 2,000 swaps) but in the inner
 * self-CPI instructions: `e445a52e51cb9a1d` + the event's discriminator +
 * Borsh. Both programs are decoded with their own SDK's coder; DAMM v2
 * emits an `EvtSwap2` with the SAME discriminator and a different layout
 * — dispatch by program id, never by discriminator.
 *
 * A graduated token continues seamlessly: its DAMM v2 pool is read first (the newer trades), the
 * curve's pool when that is exhausted.
 *
 * Measured at public-grade limits: last 20 trades 0.35 s, 50 in 1.6 s, 200 in ~17 s. Honest
 * limit: the free endpoints keep little history (about a day and a half on one of them, hours on
 * another, weeks on the third, which is asked for what is older); older trades need a user RPC —
 * the page says so.
 *
 * A LIST OF SIGNATURES IS NOT A LIST OF TRADES. Every transaction that names a pool's address is in its list, and
 * naming addresses costs a stranger little: one transaction names some thirty of them for its one fee, and a transfer
 * to himself with the pools as further accounts stands in each of their lists like a trade. Whether a transaction that
 * landed holds a trade is known only once it has been read, so such transactions cost a reading its requests, and
 * enough of them in front of a pool's trades leave a reading without one. Nothing here can prevent that. What a reading
 * looked at is counted (`scanned`), and the page says of a reading without a trade what is true of it: no trade among
 * so many transactions, and the list goes on.
 *
 * Candles and "top traders" are arithmetic on the rows, client side.
 */
import { PublicKey, type Connection, type MessageV0, type VersionedTransactionResponse } from '@solana/web3.js'
import { createDbcProgram } from '@meteora-ag/dynamic-bonding-curve-sdk'
import { cpAmmCoder } from '@meteora-ag/cp-amm-sdk'
import BN from 'bn.js'
import bs58 from 'bs58'
import { connection, TOKEN_DECIMALS, type Quote } from './constants.ts'
import { DBC_PROGRAM, DAMM_V2_PROGRAM, EVENT_CPI_TAG } from './burn.ts'
import { askEndpoint, deepHistoryEndpoints, type Endpoint } from './rpc.ts'

export type Trade = {
    signature: string
    slot: number
    unix: number
    side: 'buy' | 'sell'
    /** The fee payer of the transaction — the trader, for anything but a routed trade. */
    trader: PublicKey
    /** Quote paid in (buy) or received (sell), raw units, fees included. */
    quoteRaw: BN
    /** Tokens received (buy) or sold (sell), raw. */
    tokenRaw: BN
    quote: number
    token: number
    /** Quote per token, decimals adjusted. */
    price: number
    venue: 'curve' | 'damm'
}

/**
 * `deep`: the id of the endpoint this source is read from now — the one that keeps history far back, asked when the
 * usual endpoints' signatures ended. `end`, once `exhausted`: 'start' when the list reached the pool's first
 * transaction (the endpoint that keeps history said there is no more, or the oldest transaction seen is the pool's own
 * beginning); 'history' when it ended where the endpoints' history ends and older trades may exist.
 */
export type TradeCursor = { source: 'damm' | 'curve'; before: string | null; exhausted: boolean; deep?: string; end?: 'start' | 'history' }
type Row = { signature: string; err: unknown; blockTime?: number | null }

/**
 * THE LIST OF THE ENDPOINT THAT KEEPS HISTORY, as it answers (measured, read-only):
 *   - asked WITHOUT a start: the rows of its recent ledger (some fourteen hours) and no more — the page is cut where that
 *     ledger ends — or, when the ledger holds nothing of the address, the newest rows of its long-term store;
 *   - asked on from a row INSIDE its ledger: the rest of the ledger, and from the ledger's last row ONE page of the long-term
 *     store (a thousand rows at most);
 *   - asked on from a row of the long-term store, or from any row older than its ledger: JSON-RPC error -32020.
 * So its list is walked from ITS OWN start — never from a row another endpoint gave — and what can be had is its
 * ledger and one page behind it. A page of the store shorter than what was asked for is the rest of the address
 * (`whole`); a full one may have more behind it, which no question reaches. The walk is kept for a while: a page
 * of the list is twenty rows of it, and a thousand rows are 228 KB.
 */
const DEEP_PAGE = 1_000
const DEEP_QUESTIONS = 4
const DEEP_LIST_MS = 300_000
type DeepList = { rows: Row[]; whole: boolean; walk: number }
let walks = 0   // the walks made so far: a list's `walk` tells a caller whether it was walked for it or kept from before
const deepLists = new Map<string, { at: number; list: DeepList }>()
/** Forgets the walks that are kept (the tests). */
export function forgetDeepLists() { deepLists.clear() }
/** That endpoint's list of `pool`, newest first, as far as it can be had; null when it gave no answer at all. `anew`: a kept walk is not taken. */
export async function deepSignatures(e: Endpoint, pool: PublicKey, anew = false): Promise<DeepList | null> {
    const key = `${e.id}|${pool.toBase58()}`
    const kept = deepLists.get(key)
    if (!anew && kept && Date.now() - kept.at < DEEP_LIST_MS) return kept.list
    const rows: Row[] = []
    let whole = false, lastShort = false, before: string | undefined
    for (let q = 0; q < DEEP_QUESTIONS; q++) {
        const got: Row[] | 'refused' | null = await askEndpoint(e, c => c.getSignaturesForAddress(pool, { limit: DEEP_PAGE, before })
            .catch((err: unknown): 'refused' => { if ((err as { code?: unknown } | null)?.code === -32020) return 'refused'; throw err }))
        if (got === null || (got === 'refused' && q === 0)) { if (q === 0) return null; break }   // no answer: what was read stands, and is not called whole
        if (got === 'refused') { whole = lastShort; break }                                        // the row before was of the long-term store: its page was the last to be had
        if (got.length === 0) { whole = true; break }
        rows.push(...got); before = got[got.length - 1].signature; lastShort = got.length < DEEP_PAGE
    }
    const list = { rows, whole, walk: ++walks }
    deepLists.set(key, { at: Date.now(), list })
    return list
}

const dbcCoder = createDbcProgram(connection as Connection).coder
const dammCoder = cpAmmCoder

type AnyEvent = { name: string; data: Record<string, unknown> } | null

function decodeInner(programId: PublicKey, data: Uint8Array): AnyEvent {
    if (data.length < 16 || !Buffer.from(data.subarray(0, 8)).equals(EVENT_CPI_TAG)) return null
    const body = Buffer.from(data.subarray(8)).toString('base64')
    try {
        if (programId.equals(DBC_PROGRAM)) return dbcCoder.events.decode(body) as AnyEvent
        if (programId.equals(DAMM_V2_PROGRAM)) return dammCoder.events.decode(body) as AnyEvent
    } catch { /* not an event of that program */ }
    return null
}

const bn = (v: unknown): BN => (BN.isBN(v) ? v as BN : new BN(String(v ?? 0)))
/**
 * A field of a decoded event, under either spelling. The curve's coder
 * (the SDK's program object) names fields in camelCase; the pool's is a
 * coder built on the raw IDL and names them as the IDL does, in snake_case
 * — `swap_result`, `trade_direction`.
 */
const field = (d: Record<string, unknown>, camel: string): unknown => d[camel] ?? d[camel.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`)]

/**
 * The swap out of one transaction, or null when it holds none for this
 * pool. `aIsBase` says which DAMM side is the token.
 */
export function tradeOf(
    tx: VersionedTransactionResponse, signature: string, pool: PublicKey, venue: 'curve' | 'damm', q: Quote, aIsBase: boolean,
): Trade | null {
    if (!tx.meta || tx.meta.err) return null
    const msg = tx.transaction.message
    const keys = (msg.version === 'legacy'
        ? msg.getAccountKeys()
        : (msg as MessageV0).getAccountKeys({ accountKeysFromLookups: tx.meta.loadedAddresses ?? undefined })
    ).keySegments().flat()
    // One swap emits THREE events on the curve — evtSwap, evtSwap2 and
    // evtSwap3, for old and new readers (seen on mainnet) — so the events of
    // this pool are collected and one is read: evtSwap2, else evtSwap3, else
    // evtSwap. The coder names them in camelCase.
    const found: { name: string; d: Record<string, unknown> }[] = []
    for (const inner of tx.meta.innerInstructions ?? []) {
        for (const ix of inner.instructions) {
            const programId = keys[ix.programIdIndex]
            if (!programId) continue
            const want = venue === 'curve' ? DBC_PROGRAM : DAMM_V2_PROGRAM
            if (!programId.equals(want)) continue
            const ev = decodeInner(programId, bs58.decode(ix.data))
            if (!ev || !/^evtSwap/i.test(ev.name)) continue
            const d = ev.data
            if (!(d.pool as PublicKey).equals(pool)) continue
            found.push({ name: ev.name.toLowerCase(), d })
        }
    }
    if (found.length === 0) return null
    const pick = found.find(f => f.name === 'evtswap2') ?? found.find(f => f.name === 'evtswap3') ?? found[0]
    const d = pick.d
    if (venue === 'curve') {
        // 0 = base → quote (a sell), 1 = quote → base (a buy)
        const sell = Number(field(d, 'tradeDirection')) === 0
        let inRaw: BN, outRaw: BN
        if (pick.name === 'evtswap') {
            inRaw = bn(field(d, 'amountIn')); outRaw = bn(field(field(d, 'swapResult') as Record<string, unknown>, 'outputAmount'))
        } else if (pick.name.startsWith('evtswap2')) {
            const r = field(d, 'swapResult') as Record<string, unknown>
            inRaw = bn(field(r, 'includedFeeInputAmount')); outRaw = bn(field(r, 'outputAmount'))
        } else {
            inRaw = bn(field(d, 'includedTransferFeeAmountIn')); outRaw = bn(field(d, 'excludedTransferFeeAmountOut'))
        }
        return build(signature, tx, sell, sell ? outRaw : inRaw, sell ? inRaw : outRaw, keys[0], q, 'curve', Number(field(d, 'currentTimestamp')))
    }
    // DAMM: 0 = A → B, 1 = B → A; the token is A or B by `aIsBase`
    const r = field(d, 'swapResult') as Record<string, unknown> | undefined
    if (!r || field(d, 'tradeDirection') === undefined) return null   // an event of another shape is no trade this list can show
    const aToB = Number(field(d, 'tradeDirection')) === 0
    const sell = aToB === aIsBase
    const inRaw = bn(field(r, 'includedFeeInputAmount')), outRaw = bn(field(r, 'outputAmount'))
    return build(signature, tx, sell, sell ? outRaw : inRaw, sell ? inRaw : outRaw, keys[0], q, 'damm', Number(field(d, 'currentTimestamp')))
}

function build(signature: string, tx: VersionedTransactionResponse, sell: boolean, quoteRaw: BN, tokenRaw: BN, trader: PublicKey, q: Quote, venue: 'curve' | 'damm', eventUnix: number): Trade {
    const quote = Number(quoteRaw.toString()) / 10 ** q.decimals
    const token = Number(tokenRaw.toString()) / 10 ** TOKEN_DECIMALS
    return {
        signature, slot: tx.slot, unix: tx.blockTime ?? eventUnix, side: sell ? 'sell' : 'buy', trader,
        quoteRaw, tokenRaw, quote, token, price: token > 0 ? quote / token : 0, venue,
    }
}

/** How many pages of signatures with nothing to fetch — every transaction on them failed — one reading turns at the most. */
const IDLE_PAGES = 10
/** How many signatures a look asks for to each transaction it reads (`tradesSince`): the failed ones among them cost nothing. */
const LOOK_SIGNATURES_PER_READ = 10

/**
 * The next page of trades, newest first. Reads the DAMM pool's
 * signatures while there are any, then the curve's. `limit` signatures
 * per page; failed transactions are skipped before any fetch. Fetches run
 * a few at a time — public-grade endpoints allow about 40 calls per
 * method per 10 s, and a 429 costs a ten-second pause. `scanned`: the
 * transactions this call looked at, the failed ones among them.
 */
export async function tradesPage(opts: {
    curvePool: PublicKey
    dammPool: PublicKey | null
    aIsBase: boolean
    quote: Quote
    cursor: TradeCursor | null
    limit?: number
    conn?: Connection
    /** The curve pool's beginning in unix seconds, when the caller knows it: a list that reaches it is whole. */
    since?: number
}): Promise<{ trades: Trade[]; cursor: TradeCursor; unread: number; newest: string | null; scanned: number }> {
    const conn = opts.conn ?? (connection as Connection)
    const own = opts.conn === undefined      // the app's shared connection: the other endpoints may be asked
    const limit = opts.limit ?? 20
    let cursor: TradeCursor = opts.cursor ?? { source: opts.dammPool ? 'damm' : 'curve', before: null, exhausted: false }
    const trades: Trade[] = []
    // A transaction whose read was refused (a 429) or came back empty (the endpoint does not serve it) is a trade this
    // page cannot show. It is counted. So is one that comes back WITHOUT its inner instructions — one built-in
    // endpoint returns most transactions so, a swap's event is an inner instruction.
    let unread = 0
    let scanned = 0   // the transactions this call looked at
    let asked = 0     // …and those of them it asked for: the ones that did not fail
    let oldestUnix: number | null = null
    // the newest transaction this call saw (a page read from the start): the mark `tradesSince` asks from
    let newest: string | null = null
    // the next rows of the list of the endpoint that keeps history, after the row the list stands at
    const deepPage = async (e: Endpoint, pool: PublicKey, after: string | null): Promise<{ rows: Row[]; last: boolean; whole: boolean } | null> => {
        const walkedBefore = walks
        let list = await deepSignatures(e, pool)
        if (!list) return null
        let from = after === null ? 0 : list.rows.findIndex(r => r.signature === after) + 1
        if (after !== null && from === 0 && list.walk <= walkedBefore) {
            // A KEPT walk can be older than the row this list stands at — a trade made since it was walked. Walked once more; a
            // walk made for this call stands as it is.
            list = await deepSignatures(e, pool, true)
            if (!list) return null
            from = list.rows.findIndex(r => r.signature === after) + 1
        }
        if (after !== null && from === 0) return { rows: [], last: true, whole: false }   // its list does not reach back to where this one stands
        const last = from + limit >= list.rows.length
        return { rows: list.rows.slice(from, from + limit), last, whole: last && list.whole }
    }
    const read = async (rows: Row[], pool: PublicKey, source: 'damm' | 'curve', via: Endpoint | null) => {
        for (const s of rows) if (typeof s.blockTime === 'number' && (oldestUnix === null || s.blockTime < oldestUnix)) oldestUnix = s.blockTime
        // four at a time; at the endpoint that keeps history each waits its turn (`lib/rpc.ts`, `oneAtATime`: a page of twenty
        // old trades takes about twenty seconds there)
        const live = rows.filter(s => !s.err)
        scanned += rows.length; asked += live.length
        const fetched = await mapLimit(live, 4, async s => {
            const tx = via
                ? await askEndpoint(via, c => c.getTransaction(s.signature, { maxSupportedTransactionVersion: 1 }))
                : await conn.getTransaction(s.signature, { maxSupportedTransactionVersion: 1 }).catch(() => null)
            if (!tx || (tx.meta && tx.meta.innerInstructions == null)) { unread++; return null }   // no answer, or an answer without its inner instructions: not read
            return tradeOf(tx, s.signature, pool, source, opts.quote, opts.aIsBase)
        })
        for (const t of fetched) if (t) trades.push(t)
    }
    // A reading takes up to three pages of signatures that hold a transaction to fetch: sixty requests — and twenty
    // more in a turn that goes on into the list of the endpoint that keeps history, which happens once for each of a
    // token's two pools: a hundred at the most. A page on which every transaction FAILED asks for none and is not one
    // of the three — sixty failed transactions in front of a pool's trades would otherwise end the reading before it
    // had read one — and a reading turns `IDLE_PAGES` such pages at the most. (`turn`: the pages turned; `hop`: those
    // of them with something to fetch.)
    for (let turn = 0, hop = 0, idle = 0, was = 0; hop < 3 && idle < IDLE_PAGES && trades.length < limit && !cursor.exhausted; turn++, asked > was ? hop++ : idle++, was = asked) {
        const source = cursor.source
        const pool = source === 'damm' ? opts.dammPool! : opts.curvePool
        let via = cursor.deep ? deepHistoryEndpoints().find(e => e.id === cursor.deep) ?? null : null
        let sigs: Row[]
        let deepEnd: { last: boolean; whole: boolean } | null = null
        if (cursor.deep) {
            // NO ANSWER from the endpoint this list is read from — it rests, or the question failed — is not the end of the
            // source: the list stays at the row it stands at. What this call has read is handed back; with nothing read the
            // call fails, the page says the trades could not be read, and "Load more" asks again from the same row.
            const page = via ? await deepPage(via, pool, cursor.before) : null
            if (page === null) { if (trades.length || unread) break; throw new Error('The endpoint that keeps history gave no answer') }
            deepEnd = page; sigs = page.rows
        } else sigs = await conn.getSignaturesForAddress(pool, { limit, before: cursor.before ?? undefined })
        if (turn === 0 && opts.cursor === null && sigs.length) newest = sigs[0].signature
        await read(sigs, pool, source, via)
        let before = sigs.length ? sigs[sigs.length - 1].signature : cursor.before
        // `said`: the list of the endpoint that keeps history is the pool's WHOLE list and this page reached its end — there
        // is no more of this source. (How that endpoint answers, and why its list is walked from its own start: `deepSignatures`.)
        let said = !!deepEnd && deepEnd.whole
        let short = deepEnd ? deepEnd.last : sigs.length < limit
        if (short && own && !cursor.deep) {
            // The usual endpoints keep a day and a half (one of them hours). A short page there is where THEIR history ends, not
            // the pool's: the list goes on in the list of the endpoint that keeps weeks, after the last row shown — its
            // transactions too, which the others no longer have.
            for (const e of deepHistoryEndpoints()) {
                const more = await deepPage(e, pool, before)
                if (more === null) continue
                via = e
                await read(more.rows, pool, source, e)
                if (turn === 0 && opts.cursor === null && newest === null && more.rows.length) newest = more.rows[0].signature
                if (more.rows.length) before = more.rows[more.rows.length - 1].signature
                short = more.last; said = more.whole
                break
            }
        }
        if (!short) { cursor = { source, before, exhausted: false, ...(via ? { deep: via.id } : {}) }; continue }
        // this source is at its end, or at the end of what the endpoints hold: move to the curve, or stop
        if (source === 'damm') { cursor = { source: 'curve', before: null, exhausted: false }; continue }
        const atStart = said || (opts.since !== undefined && oldestUnix !== null && oldestUnix <= opts.since + 120)
        cursor = { source: 'curve', before: null, exhausted: true, end: atStart ? 'start' : 'history' }
    }
    return { trades, cursor, unread, newest, scanned }
}

/**
 * What is NEW in a pool since the newest transaction a list has seen (`until`). The token page reads its list once.
 * This is the look the page takes every fifteen seconds: ONE request when nothing happened (two where the endpoint does
 * not hold the mark, below), and the new transactions alone when something did. `limit`: how many transactions one look
 * reads. `gap`: more is new than one look takes — more transactions to read than `limit`, or as many signatures as were
 * asked for, so that more may lie between them and the list — and the caller reads its list anew rather than show one
 * with a hole; a look that finds a gap reads nothing. Transactions that FAILED are no rows of the list and are never
 * read: they make no gap until they fill the answer.
 */
export async function tradesSince(opts: {
    pool: PublicKey
    source: 'damm' | 'curve'
    aIsBase: boolean
    quote: Quote
    until: string | null
    limit?: number
    conn?: Connection
}): Promise<{ trades: Trade[]; unread: number; newest: string | null; gap: boolean }> {
    const conn = opts.conn ?? (connection as Connection)
    const limit = opts.limit ?? 20
    const rowsAsked = limit * LOOK_SIGNATURES_PER_READ
    // Asked "until" a signature it does not hold, an endpoint answers a JSON-RPC error, not rows (each of the three built-in
    // ones: -32020, one of them -32011 at another hour; one held a mark of 24 hours and not one of 50). The mark of a pool
    // nobody traded for days is such a signature — it came from the endpoint that keeps history. The pool is then asked WITHOUT
    // a mark: what stands above the mark in that answer is new, and all of it when the mark is not in it (a quiet pool: nothing,
    // or the trade just made).
    let rows: Row[]
    try { rows = await conn.getSignaturesForAddress(opts.pool, { limit: rowsAsked, ...(opts.until ? { until: opts.until } : {}) }) }
    catch (err) {
        const code = (err as { code?: unknown } | null)?.code
        if (opts.until === null || typeof code !== 'number' || code >= 0) throw err
        const all: Row[] = await conn.getSignaturesForAddress(opts.pool, { limit: rowsAsked })
        const at = all.findIndex(r => r.signature === opts.until)
        rows = at < 0 ? all : all.slice(0, at)
    }
    const live = rows.filter(s => !s.err)
    const newest = rows.length ? rows[0].signature : opts.until
    if (opts.until !== null && (rows.length >= rowsAsked || live.length > limit)) return { trades: [], unread: 0, newest, gap: true }
    let unread = 0
    const fetched = await mapLimit(live.slice(0, limit), 4, async s => {
        const tx = await conn.getTransaction(s.signature, { maxSupportedTransactionVersion: 1 }).catch(() => null)
        if (!tx || (tx.meta && tx.meta.innerInstructions == null)) { unread++; return null }
        return tradeOf(tx, s.signature, opts.pool, opts.source, opts.quote, opts.aIsBase)
    })
    return { trades: fetched.filter((t): t is Trade => t !== null), unread, newest, gap: false }
}

async function mapLimit<T, R>(items: T[], limit: number, f: (x: T) => Promise<R>): Promise<R[]> {
    const out: R[] = new Array(items.length)
    let i = 0
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (i < items.length) { const k = i++; out[k] = await f(items[k]) }
    }))
    return out
}

// --- arithmetic on the rows ----------------------------------------------------------

type Candle = { unix: number; open: number; high: number; low: number; close: number }

/**
 * The smallest trade a candle takes, in raw units of what was paid or received — a thousand lamports, a thousandth of a
 * USDC. A row's price is what was paid over what was received, and both are whole numbers: of a buy of two lamports the
 * pool's fee is one, and the row stands at almost twice the price (measured on the DBC program: × 1.81 at two lamports,
 * × 1.36 at three, × 1.008 at ten). Such a buy costs its transaction fee, so without this bound a candle's high could
 * be painted for that. From a thousand units on the rounding is a thousandth at the most. The row itself stays in the
 * list, with the amounts it had.
 */
export const MIN_CANDLE_QUOTE_RAW = 1_000

/** OHLC candles of `seconds` each, from trades (any order), oldest first. */
export function candles(trades: Trade[], seconds: number): Candle[] {
    const sorted = [...trades].filter(t => t.price > 0 && !t.quoteRaw.ltn(MIN_CANDLE_QUOTE_RAW)).sort((a, b) => a.unix - b.unix)
    const out: Candle[] = []
    for (const t of sorted) {
        const bucket = Math.floor(t.unix / seconds) * seconds
        const last = out[out.length - 1]
        if (last && last.unix === bucket) {
            last.high = Math.max(last.high, t.price); last.low = Math.min(last.low, t.price); last.close = t.price
        } else {
            out.push({ unix: bucket, open: t.price, high: t.price, low: t.price, close: t.price })
        }
    }
    return out
}

type TopTrader = { trader: PublicKey; bought: number; sold: number; trades: number }

/** Volume by wallet over the loaded window, largest first. */
export function topTraders(trades: Trade[], limit = 10): TopTrader[] {
    const m = new Map<string, TopTrader>()
    for (const t of trades) {
        const k = t.trader.toBase58()
        const row = m.get(k) ?? { trader: t.trader, bought: 0, sold: 0, trades: 0 }
        if (t.side === 'buy') row.bought += t.quote; else row.sold += t.quote
        row.trades++
        m.set(k, row)
    }
    return [...m.values()].sort((a, b) => (b.bought + b.sold) - (a.bought + a.sold)).slice(0, limit)
}

export type Holder = {
    /** The token account the chain lists. */
    account: PublicKey
    /** Its owner — the wallet (or the pool) — when the accounts could be read; null when not. */
    owner: PublicKey | null
    amount: number
    sharePct: number
}

/**
 * The twenty largest holders, with their share of supply, when an endpoint
 * answers `getTokenLargestAccounts` (measured: of the built-in three, Vibe
 * Station does; PublicNode refuses and is not asked — `noSideReads`,
 * lib/rpc.ts — and the failover finds the one that answers). Null when
 * none does; the Solscan link is the fallback.
 *
 * The chain lists token accounts; the page shows wallets (as the
 * screeners do), so one more read fetches the accounts and takes
 * the owner from each — bytes 32–64 of the SPL layout, the same
 * under Token-2022. When that read fails the owner is null and the
 * page falls back to the account.
 */
export async function largestHolders(mint: PublicKey, supply: number, conn: Connection = connection as Connection): Promise<Holder[] | null> {
    let listed: { address: PublicKey; amount: number }[]
    try {
        const r = await conn.getTokenLargestAccounts(mint)
        listed = r.value.map(v => ({ address: v.address, amount: Number(v.uiAmountString ?? v.uiAmount ?? 0) }))
    } catch { return null }
    const infos = listed.length ? await conn.getMultipleAccountsInfo(listed.map(v => v.address)).catch(() => null) : []
    return listed.map((v, i) => {
        const data = infos?.[i]?.data
        const owner = data && data.length >= 64 ? new PublicKey(data.subarray(32, 64)) : null
        return { account: v.address, owner, amount: v.amount, sharePct: supply > 0 ? v.amount / supply * 100 : 0 }
    })
}
