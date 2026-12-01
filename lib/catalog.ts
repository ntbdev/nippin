/**
 * The catalog: every token the registry knows — all launched here, or
 * launched on our configs elsewhere and traded here once — in one table
 * with search and sort: name, ticker, stars, market cap, 24-hour
 * volume, price, launch date. Like a screener, without a screener's
 * indexer.
 *
 * WHAT IS READ, AND WHEN:
 *
 *   - "New token": the tail of each config's current cold page and of its
 *     meter page, as slices (`newlyLaunched`) — the hundred newest rows
 *     and nothing else of the registry.
 *   - "Trending" and the catalog's own order (24-hour volume): every
 *     METER page — the stored score of every pool, 24 bytes a row — and
 *     the SOL/USDC reference, in one request; the cold rows (a pool and
 *     its activation point, which never change) once per page load, new
 *     rows as a slice. The stored scores name the CANDIDATES — the first
 *     300 — and only those are read exactly (the pool's live fee counter,
 *     the graduated ones' DAMM pool, the stars). Trending is the first
 *     hundred of them by the meter's score plus the stars' weight.
 *   - A row's pool, name, stars and price are read when the row is on
 *     the screen (`show`); the next block when the reader scrolls to it.
 *     A pool read within the last twenty seconds is not read again, so
 *     one refresh reads each pool once.
 *   - Everything — every pool, name and star — only when the reader
 *     searches, or sorts by a column the registry does not carry (name,
 *     ticker, stars, market cap, price): `everything`.
 *
 * With more than 300 tokens a pool outside the candidates is still looked
 * at: a hundred of the others in turn each refresh (`ROTATION`), so volume
 * that happened outside the app, or stars, bring a token among the
 * candidates within (tokens ÷ 100) refreshes — and at once with its next
 * trade in the app, which moves its stored score. Up to 300 tokens every
 * figure is exact on every refresh.
 *
 * What each column is, and where it comes from:
 *   - name, ticker: the token's on-chain metadata account (name and
 *     symbol as the chain holds them; no document is fetched for the
 *     table — a thousand rows must not open a thousand gateway reads).
 *     Read once per mint per page load.
 *   - stars: the burn program's star account per mint — the count. The
 *     account also carries the stars' WEIGHT, the lamports
 *     they cost decayed with the meter's 24-hour half-life; Trending sorts
 *     by the meter's score plus that weight (a star counts like the fee it
 *     cost), the volume column stays the meter alone and "Stars" stays the
 *     count.
 *   - price, market cap: the DBC pool's sqrt price while the token is on
 *     the curve, the DAMM v2 pool's once it has graduated (`lib/prices.ts`;
 *     the lists and the token page do the same). Shown in dollars (as the
 *     token page): a USDC pool's figure as it is, a SOL pool's at the
 *     Raydium SOL/USDC reference the burn is priced on; in the pool's own
 *     unit only while the reference cannot be read.
 *   - 24-hour volume: the registry's meter — the exponentially weighted fee
 *     sum with the 24-hour half-life, per 24 h (`scoreToVolumePerDay`). THE
 *     UNIT TRAVELS WITH THE FIGURE: a USDC pool's volume is dollars as it
 *     stands; a SOL pool's is SOL, in dollars at the reference. Across the
 *     two quotes a figure is compared in SOL at the reference, and not at
 *     all without one. "≈ $ …" — an estimate from the fees paid, not a sum
 *     of trades.
 *   - launched: the pool's activation point, a unix time on our configs.
 */
import { PublicKey, type Connection } from '@solana/web3.js'
import BN from 'bn.js'
import { connection, type Quote, type QuoteKey, TOTAL_SUPPLY } from './constants.ts'
import {
    allMeterRows, pageRows, newlyLaunched, shownScore, scoreToVolumePerDay, decayBig,
    parseDbcPool, parseDammPoolFee, dammPoolAddress, type HotEntry,
} from './registry.ts'
import { decodeVirtualPool, toRow, quoteByConfig, type PoolRow } from './dbc.ts'
import { starAddress, decodeTokenStars, RAYDIUM_SOL_VAULT, RAYDIUM_USDC_VAULT, tokenAmountOf, usdcToLamports } from './burn.ts'
import { metadataAddress, decodeMetadataAccount } from './metadata.ts'
import { dammPriceFromAccount } from './prices.ts'

export type CatalogRow = {
    pool: string
    quote: QuoteKey
    activationUnix: number
    /** ≈ traded per 24 h, from the meter, in the pool's OWN unit (SOL or USDC); 0 while the row has no meter reading. */
    volumePerDay: number
    /** The same in dollars: the figure itself for a USDC pool, at the reference for a SOL pool; null while the reference is unreadable. */
    volumeUsdPerDay: number | null
    /** For ordering across the two quotes: the volume in SOL; null for a USDC pool while the reference is unreadable. */
    volumeSolPerDay: number | null
    /** The Trending order's key: the meter's score plus the stars' decayed weight, lamports; the meter alone until the stars are read; null like `volumeSolPerDay`. */
    trendScore: number | null
    // --- from here on: null until the row's pool has been read (it is read when the row is shown) ---
    baseMint: string | null
    /** The chain's name and symbol; null until read, '' when the account has none. */
    name: string | null
    symbol: string | null
    /** The URI the metadata account names, read with the name (the image's document is fetched from it); null until read. */
    uri: string | null
    stars: number | null
    /** In the pool's quote unit. */
    price: number | null
    marketCap: number | null
    /** In dollars — the quote amount for a USDC pool, at the reference for a SOL pool; null while the reference is unreadable. */
    priceUsd: number | null
    marketCapUsd: number | null
    /** For sorting across quotes: in SOL; null without the reference for a USDC pool. */
    priceSol: number | null
    marketCapSol: number | null
    isMigrated: boolean
}

export type ListKind = 'all' | 'trending' | 'new'

/** How many rows the two lists show. */
export const LIST_LIMIT = 100
/** How many pools, by their stored score, are read exactly for an order. */
export const CANDIDATES = 300
/** How many of the others are looked at as well, in turn, on each refresh. */
export const ROTATION = 100
/** A pool read this recently is not read again: one refresh reads each pool once. */
export const FRESH_MS = 20_000

type Entry = {
    key: string; pool: PublicKey; quote: Quote; chunk: number; index: number
    activation: number; meter: HotEntry | null
}
type Detail = {
    readAt: number
    baseMint: PublicKey
    row: PoolRow
    /** The counter the registry's `touch` reads (a graduated pool: the frozen DBC fee plus the DAMM pool's); null when it could not be read. */
    liveFee: BN | null
    /** False for a graduated token whose DAMM pool was not in the answer: the row's price would be the curve's, frozen at the migration. */
    priced: boolean
    stars: number
    starScore: BN
    starUnix: number
}
type Info = { data: Uint8Array; owner: PublicKey } | null

const big = (x: BN) => BigInt(x.toString())
/** Largest first, the unknown (null) last. */
const byKeyDesc = <T,>(key: (x: T) => bigint | null) => (a: T, b: T) => {
    const x = key(a), y = key(b)
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
    return x === y ? 0 : x > y ? -1 : 1
}

export class ListReader {
    private conn: Connection
    /** The cold rows, per config and chunk: they never change once written, so each is read once — per page load: the export has no router, every link loads a page afresh. */
    private cold = new Map<string, { key: string; pool: PublicKey; activation: number }[]>()
    private entries = new Map<string, Entry>()
    private all: Entry[] = []
    private details = new Map<string, Detail>()
    private names = new Map<string, { name: string; symbol: string; uri: string }>()
    private ref: { sol: BN; usdc: BN } | null = null
    private refAt = 0
    /** Where the rotation through the non-candidates stands. */
    private turn = 0
    /** The last exact Trending key of a pool that was read exactly, so a find of the rotation stays among the candidates. */
    private exactTrend = new Map<string, { lamports: bigint; unix: number }>()

    /** One piece of work at a time: an order and the rows of the screen never read the same pool side by side. */
    private last: Promise<unknown> = Promise.resolve()

    constructor(conn: Connection = connection as Connection) { this.conn = conn }

    private inTurn<T>(work: () => Promise<T>): Promise<T> {
        const p = this.last.then(work, work)
        this.last = p.catch(() => undefined)
        return p
    }

    /** A hundred accounts a request, in order. */
    private async read(keys: PublicKey[]): Promise<Info[]> {
        const out: Info[] = []
        for (let i = 0; i < keys.length; i += 100) out.push(...await this.conn.getMultipleAccountsInfo(keys.slice(i, i + 100)))
        return out
    }

    private setRef(sol: Info, usdc: Info) {
        const s = tokenAmountOf(sol), u = tokenAmountOf(usdc)
        this.ref = s && u && !s.isZero() && !u.isZero() ? { sol: s, usdc: u } : null
        this.refAt = Date.now()
    }

    /** Raw quote units into lamports: a SOL figure as it is, a USDC figure at the reference — null without one (never "as if it were lamports"). */
    private lamports(raw: BN, quote: Quote): bigint | null {
        if (quote.key === 'SOL') return big(raw)
        return this.ref ? big(usdcToLamports(raw, this.ref.sol, this.ref.usdc)) : null
    }
    /** SOL per USDC at the reference; null when unreadable. */
    private solPerUsdc(): number | null {
        return this.ref ? Number(this.ref.sol.toString()) / 1e9 / (Number(this.ref.usdc.toString()) / 1e6) : null
    }

    /**
     * Every registered pool with its stored score: both indexes, every meter page and the reference (one request
     * while no config has a second chunk), and the cold rows this page has not seen yet (a slice per registry page that grew).
     */
    private async snapshot(): Promise<Entry[]> {
        const { pages, also } = await allMeterRows([RAYDIUM_SOL_VAULT, RAYDIUM_USDC_VAULT], this.conn)
        this.setRef(also[0] ?? null, also[1] ?? null)
        await Promise.all(pages.map(async page => {
            const id = `${page.config.toBase58()}:${page.chunk}`
            const have = this.cold.get(id) ?? []
            if (page.rows.length <= have.length) return
            const more = await pageRows(page.config, page.chunk, have.length, page.rows.length, false, this.conn)
            if (!more) return
            for (const r of more.cold) have.push({ key: r.pool.toBase58(), pool: r.pool, activation: r.activationPoint.toNumber() })
            this.cold.set(id, have)
        }))
        const out: Entry[] = []
        for (const page of pages) {
            const quote = quoteByConfig(page.config.toBase58())
            const have = this.cold.get(`${page.config.toBase58()}:${page.chunk}`)
            if (!quote || !have) continue
            const n = Math.min(have.length, page.rows.length)
            for (let j = 0; j < n; j++) out.push({ key: have[j].key, pool: have[j].pool, quote, chunk: page.chunk, index: j, activation: have[j].activation, meter: page.rows[j] })
        }
        this.all = out
        this.entries = new Map(out.map(e => [e.key, e]))
        return out
    }

    /**
     * The pools of `list`, exactly: the DBC pools in one request per hundred, then — in the same requests as each
     * other — what hangs on their mints: the DAMM v2 pools of the graduated, the star accounts, the names not yet
     * known (`names`), and the reference when this refresh has not read it. A pool read within FRESH_MS is skipped.
     */
    private async exact(list: Entry[], names: boolean): Promise<void> {
        const started = Date.now()
        const todo = list.filter(e => { const d = this.details.get(e.key); return !d || started - d.readAt > FRESH_MS })
        const wantNames = names ? list.filter(e => { const d = this.details.get(e.key); return d && started - d.readAt <= FRESH_MS && !this.names.has(d.baseMint.toBase58()) }) : []
        if (!todo.length && !wantNames.length) return
        const pools = await this.read(todo.map(e => e.pool))
        type Step = { e: Entry; baseMint: PublicKey; row: PoolRow; dbcFee: BN; migrated: boolean; damm: number; star: number; meta: number }
        const second: PublicKey[] = []
        const ask = (k: PublicKey | null) => k ? second.push(k) - 1 : -1
        const steps: Step[] = []
        todo.forEach((e, i) => {
            const info = pools[i]
            const f = info ? parseDbcPool(info.owner, info.data) : null
            const vp = decodeVirtualPool(info)
            if (!f || !vp) return
            const mint = f.baseMint.toBase58()
            steps.push({
                e, baseMint: f.baseMint, row: toRow(e.pool, vp, e.quote), dbcFee: f.tradingFee, migrated: f.migrated,
                damm: f.migrated ? ask(dammPoolAddress(f.baseMint, e.quote.mint)) : -1,
                star: ask(starAddress(f.baseMint)),
                meta: names && !this.names.has(mint) ? ask(metadataAddress(f.baseMint)) : -1,
            })
        })
        const late = wantNames.map(e => ({ mint: this.details.get(e.key)!.baseMint, at: ask(metadataAddress(this.details.get(e.key)!.baseMint)) }))
        const refAt = started - this.refAt > FRESH_MS ? [ask(RAYDIUM_SOL_VAULT), ask(RAYDIUM_USDC_VAULT)] : null
        const infos = second.length ? await this.read(second) : []
        if (refAt) this.setRef(infos[refAt[0]] ?? null, infos[refAt[1]] ?? null)
        const nameOf = (mint: PublicKey, at: number) => {
            if (at < 0) return
            const m = infos[at] ? decodeMetadataAccount(infos[at]!.data) : null
            this.names.set(mint.toBase58(), { name: m?.name ?? '', symbol: m?.symbol ?? '', uri: m?.uri ?? '' })
        }
        for (const s of steps) {
            let liveFee: BN | null = s.dbcFee
            let priced = true
            const row = s.row
            if (s.migrated) {
                const d = s.damm >= 0 ? infos[s.damm] : null
                // the program's counter for a migrated pool is the frozen DBC fee PLUS the DAMM LP fee (`fee_with_damm`)
                const fee = d ? parseDammPoolFee(d.owner, d.data, s.baseMint, s.e.quote.mint) : null
                liveFee = fee ? s.dbcFee.add(fee) : null
                // …and its price is the DAMM pool's: the DBC pool's froze at the migration (`lib/prices.ts`)
                const p = d ? dammPriceFromAccount(d.data, s.baseMint, s.e.quote.decimals) : null
                if (p !== null) { row.price = p; row.marketCap = p * TOTAL_SUPPLY } else priced = false
            }
            const st = s.star >= 0 && infos[s.star] ? decodeTokenStars(infos[s.star]!.data) : null
            this.details.set(s.e.key, {
                readAt: started, baseMint: s.baseMint, row, liveFee, priced,
                stars: st ? st.stars.toNumber() : 0, starScore: st ? st.score : new BN(0), starUnix: st ? st.scoreUnix : 0,
            })
            nameOf(s.baseMint, s.meta)
        }
        for (const l of late) nameOf(l.mint, l.at)
    }

    /** The meter's score as a touch at `now` would store it, raw quote units: with the live fee counter when the pool has been read, the stored one otherwise. */
    private score(e: Entry, now: number): BN | null {
        if (!e.meter) return null
        const d = this.details.get(e.key)
        return shownScore(e.meter, now, e.activation, d?.liveFee ?? e.meter.feeSeen)
    }
    /** The Trending key in lamports: the meter's score plus the stars' weight decayed to now; null for a USDC pool without the reference. */
    private trend(e: Entry, now: number): bigint | null {
        const raw = this.score(e, now)
        const meter = raw ? this.lamports(raw, e.quote) : null
        if (meter === null) return null
        const d = this.details.get(e.key)
        return meter + (d && !d.starScore.isZero() ? decayBig(big(d.starScore), now - d.starUnix) : 0n)
    }

    /** One row as the table shows it, from what has been read so far. */
    row(key: string, now: number): CatalogRow | null {
        const e = this.entries.get(key)
        if (!e) return null
        const d = this.details.get(key)
        const perUsdc = this.solPerUsdc()
        const inSol = (v: number) => e.quote.key === 'SOL' ? v : perUsdc !== null ? v * perUsdc : null
        const inUsd = (v: number) => e.quote.key === 'USDC' ? v : perUsdc !== null ? v / perUsdc : null
        const raw = this.score(e, now)
        const volume = raw ? scoreToVolumePerDay(raw, e.quote.decimals) : 0
        const trend = this.trend(e, now)
        const name = d ? this.names.get(d.baseMint.toBase58()) : undefined
        return {
            pool: key, quote: e.quote.key,
            activationUnix: d?.row.activationUnix || e.activation,
            volumePerDay: volume, volumeUsdPerDay: inUsd(volume), volumeSolPerDay: inSol(volume),
            trendScore: trend === null ? null : Number(trend),
            baseMint: d ? d.baseMint.toBase58() : null,
            name: name ? name.name : null, symbol: name ? name.symbol : null, uri: name ? name.uri : null,
            stars: d ? d.stars : null,
            price: d?.priced ? d.row.price : null, marketCap: d?.priced ? d.row.marketCap : null,
            priceUsd: d?.priced ? inUsd(d.row.price) : null, marketCapUsd: d?.priced ? inUsd(d.row.marketCap) : null,
            priceSol: d?.priced ? inSol(d.row.price) : null, marketCapSol: d?.priced ? inSol(d.row.marketCap) : null,
            isMigrated: d ? d.row.isMigrated : false,
        }
    }
    rows(keys: string[], now: number): CatalogRow[] {
        return keys.map(k => this.row(k, now)).filter((r): r is CatalogRow => r !== null)
    }

    /**
     * The rows of a list, in its own order, with what that order needed read:
     *   'new'       the hundred newest (the tails of the current pages), newest first;
     *   'trending'  the hundred first by the meter's score plus the stars' weight;
     *   'all'       every registered pool, by 24-hour volume — or as registered when `exactly` is false (the reader
     *               sorts by the launch date: no pool has to be read for that order).
     * The rows of pools that were not read carry nulls; `show` fills the ones on the screen.
     */
    order(kind: ListKind, now: number, exactly = true): Promise<CatalogRow[]> {
        return this.inTurn(() => this.orderNow(kind, now, exactly))
    }
    private async orderNow(kind: ListKind, now: number, exactly: boolean): Promise<CatalogRow[]> {
        if (kind === 'new') {
            const newest = await newlyLaunched(LIST_LIMIT, this.conn, true)
            const list: Entry[] = []
            for (const r of newest) {
                const quote = quoteByConfig(r.config.toBase58())
                if (quote) list.push({ key: r.pool.toBase58(), pool: r.pool, quote, chunk: r.chunk, index: r.index, activation: r.activationPoint, meter: r.meter })
            }
            for (const e of list) this.entries.set(e.key, e)
            return this.rows(list.map(e => e.key), now)
        }
        const all = await this.snapshot()
        if (exactly || kind === 'trending') {
            // the candidates: the first CANDIDATES by what is known without reading a pool — the stored score, or the
            // exact key of an earlier refresh where that is higher (a find of the rotation stays in)
            const known = (e: Entry): bigint | null => {
                const stored = e.meter ? this.lamports(shownScore(e.meter, now, e.activation, e.meter.feeSeen), e.quote) : null
                const k = this.exactTrend.get(e.key)
                const earlier = k ? decayBig(k.lamports, now - k.unix) : null
                return stored === null ? earlier : earlier !== null && earlier > stored ? earlier : stored
            }
            const picked = all.map(e => ({ e, k: known(e) })).sort(byKeyDesc(x => x.k)).slice(0, CANDIDATES).map(x => x.e)
            if (all.length > picked.length) {
                // …and a hundred of the others: the next hundred after where the last refresh stopped, walking the whole
                // registry in the order it was written — so every pool is looked at within (pools ÷ 100) refreshes,
                // whichever pools the candidates happen to be at the time
                const taken = new Set(picked.map(e => e.key))
                let steps = 0, more = 0
                for (; steps < all.length && more < ROTATION; steps++) {
                    const e = all[(this.turn + steps) % all.length]
                    if (!taken.has(e.key)) { picked.push(e); more++ }
                }
                this.turn = (this.turn + steps) % all.length
            }
            await this.exact(picked, false)
            for (const e of picked) {
                const t = this.details.has(e.key) ? this.trend(e, now) : null
                if (t !== null) this.exactTrend.set(e.key, { lamports: t, unix: now })
            }
        }
        if (kind === 'trending') {
            const first = all.map(e => ({ e, k: this.trend(e, now) })).sort(byKeyDesc(x => x.k)).slice(0, LIST_LIMIT)
            return this.rows(first.map(x => x.e.key), now)
        }
        return this.rows(all.map(e => e.key), now)
    }

    /** The rows that are on the screen: their pools (unless this refresh has read them), stars, and names (once per mint). */
    show(keys: string[]): Promise<void> {
        return this.inTurn(async () => {
            const list = keys.map(k => this.entries.get(k)).filter((e): e is Entry => !!e)
            if (list.length) await this.exact(list, true)
        })
    }
    /** Which of these rows have never been read (no pool yet, or no name): the ones to read when they are put on the screen. */
    unread(keys: string[]): string[] {
        return keys.filter(k => { const d = this.details.get(k); return this.entries.has(k) && (!d || !this.names.has(d.baseMint.toBase58())) })
    }

    /**
     * EVERY pool, name and star of the last order — what a search or a sort by name, ticker, stars, market cap or
     * price needs. A hundred pools a step, `onStep` after each.
     */
    async everything(onStep?: () => void): Promise<void> {
        if (!this.all.length) await this.inTurn(() => this.snapshot())
        const all = this.all
        for (let i = 0; i < all.length; i += 100) {
            await this.inTurn(() => this.exact(all.slice(i, i + 100), true))
            onStep?.()
        }
    }
}

let shared: ListReader | null = null
/** One reader per tab: the three pages share what has been read. */
export function listReader(): ListReader { return shared ??= new ListReader() }

export type SortKey = 'name' | 'symbol' | 'stars' | 'marketCap' | 'volume' | 'price' | 'launched' | 'trend'
/** The columns the registry itself carries: sorting by one of them needs no pool that is not on the screen. */
export const LIGHT_SORTS: readonly SortKey[] = ['volume', 'trend', 'launched']

/**
 * The rows that match a search (name, ticker or mint, case-folded), sorted by one column. A row whose figure is not
 * known — a pool not read yet, a USDC figure without the reference — stands after the known ones, whichever way round.
 */
export function filterAndSort(rows: CatalogRow[], search: string, key: SortKey, desc: boolean): CatalogRow[] {
    const q = search.trim().toLowerCase()
    const hit = q
        ? rows.filter(r => (r.name ?? '').toLowerCase().includes(q) || (r.symbol ?? '').toLowerCase().includes(q) || (r.baseMint ?? '').toLowerCase().includes(q))
        : rows.slice()
    const value: Record<SortKey, (r: CatalogRow) => string | number | null> = {
        name: r => r.name,
        symbol: r => r.symbol,
        stars: r => r.stars,
        marketCap: r => r.marketCapSol,
        volume: r => r.volumeSolPerDay,
        trend: r => r.trendScore,
        price: r => r.priceSol,
        launched: r => r.activationUnix,
    }
    const of = value[key]
    hit.sort((a, b) => {
        const x = of(a), y = of(b)
        if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
        const c = typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)
        return desc ? -c : c
    })
    return hit
}

/** The launch date as an age in days, weeks or months; under a day, in hours or minutes. */
export function launchAge(unix: number, now: number): { key: 'ageMinutes' | 'ageHours' | 'ageDays' | 'ageWeeks' | 'ageMonths'; n: number } {
    const s = Math.max(0, now - unix)
    if (s < 3600) return { key: 'ageMinutes', n: Math.max(1, Math.floor(s / 60)) }
    if (s < 86_400) return { key: 'ageHours', n: Math.floor(s / 3600) }
    const days = Math.floor(s / 86_400)
    if (days < 14) return { key: 'ageDays', n: days }
    if (days < 61) return { key: 'ageWeeks', n: Math.floor(days / 7) }
    return { key: 'ageMonths', n: Math.floor(days / 30.44) }
}
