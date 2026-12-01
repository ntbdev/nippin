'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PublicKey } from '@solana/web3.js'
import { listReader, filterAndSort, launchAge, LIGHT_SORTS, type CatalogRow, type SortKey, type ListKind } from '@/lib/catalog'
import { smallPrice } from '@/lib/prices'
import { availableQuotes, QUOTES } from '@/lib/constants'
import { fetchTokenMeta, readersOf, LIST_DOCUMENT_MS } from '@/lib/metadata'
import { useT, useNum } from '@/lib/i18n'
import { isSharedOrigin } from '@/lib/rpc'
import { namedLikeNippin, namedLikeUnit } from '@/lib/nameAlike'
import TokenImage from './TokenImage'

/**
 * The catalog table: every token the registry knows, with a search box
 * (name, ticker or mint) and a sort on every column. Default order:
 * 24-hour volume, highest first. Rows link to the token page. The figures
 * and where they come from: `lib/catalog.ts`.
 *
 * Only what is on the screen is read and refreshed. The table stands with
 * the registry's own columns (launch date, volume) as soon as the list is
 * read; it puts BLOCK rows on the screen and the next block when the
 * reader scrolls to the end; a row's pool, name, stars and price are read
 * when the row is put up (`show`), and every 60 seconds for the rows
 * inside the window at that moment — not for the ones scrolled past. Every
 * token is loaded only for a search, or for a sort by a column the
 * registry does not carry (name, ticker, stars, market cap, price), once,
 * and again after five minutes at the earliest.
 *
 * The order of the rows is fixed when the list is read, the search or
 * the sort changes, or the full load moves on — not when a row on the
 * screen is filled in: rows must not jump under the reader's finger.
 *
 * The image comes from the token's document, which lives on a gateway —
 * one read per token, six at a time, and only for rows that have been
 * put on the screen; each mint is asked once per tab (`fetchTokenMeta`
 * caches).
 */
const BLOCK = 50
const FULL_STALE_MS = 300_000
/** A full read that failed is started again after this long — inside the minute the notice names. */
const FULL_RETRY_MS = 30_000
const COLUMNS: { key: SortKey; label: string; numeric: boolean }[] = [
    { key: 'name', label: 'colName', numeric: false },
    { key: 'symbol', label: 'colTicker', numeric: false },
    { key: 'stars', label: 'colStars', numeric: true },
    { key: 'marketCap', label: 'colMarketCap', numeric: true },
    { key: 'volume', label: 'colVolume', numeric: true },
    { key: 'price', label: 'colPrice', numeric: true },
    { key: 'launched', label: 'colLaunched', numeric: true },
]

/**
 * `kind`: the same table three times — the whole catalog, Trending (the 100 by the registry's
 * meter plus the stars' weight) and New token (the 100 newest). The two lists come from the
 * reader in their own order; the reader of the page can neither search nor re-sort within them
 * (the order is the list), so they carry no search row and their column heads are not buttons.
 */
type CatalogKind = ListKind

export default function Catalog({ kind = 'all' }: { kind?: CatalogKind }) {
    const { t } = useT()
    const num = useNum()
    const reader = useMemo(() => listReader(), [])
    /** The list as the reader last ordered it: pool addresses. */
    const [keys, setKeys] = useState<string[] | null>(null)
    /** Counts up whenever the reader has read more, so the rows are drawn again. */
    const [version, setVersion] = useState(0)
    /** Counts up whenever the ORDER may be worked out again (see above). */
    const [orderTick, setOrderTick] = useState(0)
    const [err, setErr] = useState('')
    const [search, setSearch] = useState('')
    const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>(kind === 'new' ? { key: 'launched', desc: true } : kind === 'trending' ? { key: 'trend', desc: true } : { key: 'volume', desc: true })
    const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
    const [count, setCount] = useState(BLOCK)
    const [loadingAll, setLoadingAll] = useState(false)
    /** The full read behind a search or a heavy sort failed: the table goes over a part of the tokens until it is read again. */
    const [fullFailed, setFullFailed] = useState(false)
    const [fullRetry, setFullRetry] = useState(0)
    const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const mounted = useRef(true)
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; if (retryTimer.current) clearTimeout(retryTimer.current) } }, [])
    const body = useRef<HTMLTableSectionElement | null>(null)
    const more = useRef<HTMLButtonElement | null>(null)
    const fullAt = useRef(0)
    const fullRunning = useRef(false)

    /** Everything is needed for a search and for a sort by a column the registry does not carry. */
    const heavy = kind === 'all' && (search.trim() !== '' || !LIGHT_SORTS.includes(sort.key))
    /** Sorted by the launch date, the catalog needs no pool read for its order. */
    const exactly = !(kind === 'all' && sort.key === 'launched')

    /** The rows inside the window (half a window above and below it included), read off the table itself. */
    const onScreen = useCallback((): string[] => {
        const el = body.current
        if (!el || typeof window === 'undefined') return []
        const h = window.innerHeight
        const out: string[] = []
        for (const tr of Array.from(el.children) as HTMLElement[]) {
            const r = tr.getBoundingClientRect()
            if (r.bottom >= -h / 2 && r.top <= h * 1.5 && tr.dataset.pool) out.push(tr.dataset.pool)
        }
        return out
    }, [])

    useEffect(() => {
        let alive = true
        const load = async () => {
            try {
                const at = Math.floor(Date.now() / 1000)
                const rows = await reader.order(kind, at, exactly)
                if (!alive) return
                setNow(at); setKeys(rows.map(r => r.pool)); setErr(''); setOrderTick(n => n + 1)
                // the refresh of the rows: the ones inside the window, and only those
                await reader.show(onScreen())
                if (alive) setVersion(n => n + 1)
            } catch (e) {
                if (alive) setErr((e as Error)?.message ?? String(e))
            }
        }
        load()
        const i = setInterval(load, 60_000)
        return () => { alive = false; clearInterval(i) }
    }, [reader, kind, exactly, onScreen])

    // every token, for a search or a heavy sort: once, and again after FULL_STALE_MS at the earliest
    const ready = keys !== null
    useEffect(() => {
        if (!heavy || !ready || fullRunning.current || Date.now() - fullAt.current < FULL_STALE_MS) return
        fullRunning.current = true
        setLoadingAll(true)
        reader.everything(() => { setVersion(n => n + 1); setOrderTick(n => n + 1) })
            .then(() => { fullAt.current = Date.now(); setFullFailed(false) })
            // the table stands with what it has — a part of the tokens — and says so; the read starts again by itself
            .catch(() => {
                if (!mounted.current) return
                setFullFailed(true)
                retryTimer.current = setTimeout(() => setFullRetry(n => n + 1), FULL_RETRY_MS)
            })
            .finally(() => { fullRunning.current = false; setLoadingAll(false); setOrderTick(n => n + 1) })
    }, [reader, heavy, ready, search, sort.key, fullRetry])
    useEffect(() => { if (!heavy) setFullFailed(false) }, [heavy])

    // the order: a list's is the reader's own; the catalog's is the search and the sort over what is known NOW
    const order = useMemo(() => {
        if (!keys) return null
        if (kind !== 'all') return keys
        return filterAndSort(reader.rows(keys, now), search, sort.key, sort.desc).map(r => r.pool)
        // `version` is deliberately not a dependency: a row filled in on the screen does not re-order the table
    }, [reader, keys, kind, search, sort, orderTick])
    useEffect(() => { setCount(BLOCK) }, [search, sort.key, sort.desc])

    const put = useMemo(() => order ? order.slice(0, count) : [], [order, count])
    const shown = useMemo(() => {
        return reader.rows(put, now)
        // `version`: the reader has read more since the rows were last drawn
    }, [reader, put, now, version])

    // a row is read when it is put on the screen
    const putId = put.join(' ')
    useEffect(() => {
        const need = reader.unread(putId ? putId.split(' ') : [])
        if (!need.length) return
        let alive = true
        reader.show(need).then(() => { if (alive) setVersion(n => n + 1) }).catch(() => { /* the next refresh reads them */ })
        return () => { alive = false }
    }, [reader, putId])

    // the next block when the end of the table comes into the window (the button is the same thing by hand)
    const hasMore = !!order && order.length > count
    useEffect(() => {
        const el = more.current
        if (!el || !hasMore || typeof IntersectionObserver === 'undefined') return
        const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setCount(c => c + BLOCK) }, { rootMargin: '300px' })
        io.observe(el)
        return () => io.disconnect()
    }, [hasMore, count])

    // the images of the rows that have been put up, a few at a time; null = asked, none
    const [images, setImages] = useState<Map<string, string | null>>(() => new Map())
    // …and only once a row's metadata account has been read with its name: the document's address is in it, and the
    // account is not read a second time for the image (one more request a row)
    const asked = useRef(new Set<string>())
    const wanted = shown.filter(r => r.baseMint && r.uri !== null && !asked.current.has(r.baseMint)).map(r => r.baseMint).join(' ')
    const onChain = useRef(new Map<string, { name: string; symbol: string; uri: string }>())
    for (const r of shown) if (r.baseMint && r.uri !== null) onChain.current.set(r.baseMint, { name: r.name ?? '', symbol: r.symbol ?? '', uri: r.uri })
    // One queue for the whole table: a mint goes in once, and up to six readers empty it — each takes the next mint when
    // its own document is done, and a row gets its picture the moment its document is read. A list gives one document
    // `LIST_DOCUMENT_MS`: one that no gateway serves holds ONE reader that long, and its row stays without a picture.
    const readers = useRef<ReturnType<typeof readersOf<string>> | null>(null)
    if (!readers.current) readers.current = readersOf<string>(6, async mint => {
        const meta = await fetchTokenMeta(new PublicKey(mint), onChain.current.get(mint), LIST_DOCUMENT_MS).catch(() => null)
        if (mounted.current) setImages(prev => new Map(prev).set(mint, meta?.meta?.image ?? null))
    }, () => mounted.current)
    useEffect(() => {
        if (!wanted) return
        const fresh = wanted.split(' ').filter(m => !asked.current.has(m))
        for (const m of fresh) asked.current.add(m)
        readers.current!.add(fresh)
    }, [wanted])

    if (!availableQuotes().length) return <div className="notice err">{t('listNoConfig')}</div>
    // nothing read yet: the notice alone. Once a list has been read, a refresh that fails leaves it in place under a notice
    const rpcHint = t(isSharedOrigin() ? 'listLoadFailedHintShared' : 'listLoadFailedHint')
    if (err && !keys) return <div className="notice err">{t('listLoadFailed')}<div className="hint" style={{ marginTop: 8 }}>{rpcHint}</div></div>

    const sortable = kind === 'all'
    const click = (key: SortKey) => setSort(s => s.key === key ? { key, desc: !s.desc } : { key, desc: COLUMNS.find(c => c.key === key)!.numeric })
    const arrow = (key: SortKey) => sort.key === key ? (sort.desc ? ' ▾' : ' ▴') : ''
    const short = (m: string) => `${m.slice(0, 4)}…${m.slice(-4)}`
    // money: whole units from 100 up, two decimals below — always two, "$10.40" beside "$30.18"
    const cash = (v: number) => v >= 100 ? num(v, 0) : num(v, 2, 2)
    const money = (v: number, unit: string) => `${v >= 1 ? cash(v) : num(v, 4)} ${unit}`
    // dollars (as the token page); the pool's own unit only while the reference is unreadable
    const capText = (r: CatalogRow) => r.marketCap === null ? '' : r.marketCapUsd !== null ? `$${cash(r.marketCapUsd)}` : money(r.marketCap, QUOTES[r.quote].symbol)
    const priceText = (r: CatalogRow) => r.price === null ? '' : r.priceUsd !== null ? `$${smallPrice(r.priceUsd)}` : `${smallPrice(r.price)} ${QUOTES[r.quote].symbol}`
    const volumeText = (r: CatalogRow) => r.volumeUsdPerDay !== null ? `$${cash(r.volumeUsdPerDay)}` : money(r.volumePerDay, QUOTES[r.quote].symbol)
    const total = order?.length ?? 0
    /** A row opens its token on a plain click. The name's own link keeps its click (and a new tab its tab), and marking text is not a click. */
    const openRow = (e: React.MouseEvent<HTMLTableRowElement>, mint: string) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        if ((e.target as HTMLElement).closest('a') || window.getSelection()?.toString()) return
        window.location.href = `./token?mint=${mint}`
    }

    return (
        <div data-testid="catalog">
            {(err || fullFailed) && keys && <div className="notice err" style={{ marginBottom: 14 }} data-testid="catalog-stale">{t('listRefreshFailed')}<div className="hint" style={{ marginTop: 8 }}>{rpcHint}</div></div>}
            {sortable ? (
                <div className="row catalog-tools">
                    <input
                        type="search" value={search} onChange={e => setSearch(e.target.value)}
                        placeholder={t('catalogSearch')} aria-label={t('catalogSearch')}
                        autoComplete="off" spellCheck={false}
                    />
                    <span className="muted catalog-count">{keys ? t('catalogCount', { n: total, all: keys.length }) : t('loading')}{loadingAll ? ` · ${t('catalogLoadingAll')}` : ''}</span>
                </div>
            ) : !keys && <div className="hint" style={{ marginBottom: 14 }}>{t('loading')}</div>}
            {keys && keys.length === 0 && <div className="notice">{t('listEmpty')}</div>}
            {keys && keys.length > 0 && total === 0 && (loadingAll || !fullFailed) && <div className="notice">{loadingAll ? t('catalogLoadingAll') : t('catalogNoMatch')}</div>}
            {shown.length > 0 && (
                <div className="catalog-scroll">
                    <table className="catalog-table">
                        <thead>
                            <tr>
                                {COLUMNS.map(c => (
                                    <th key={c.key} className={c.numeric ? 'num' : ''} aria-sort={sortable && sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
                                        {sortable
                                            ? <button type="button" className="th" onClick={() => click(c.key)}>{t(c.label)}{arrow(c.key)}</button>
                                            : <span className="th">{t(c.label)}</span>}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody ref={body}>
                            {shown.map(r => {
                                const age = launchAge(r.activationUnix, now)
                                const mint = r.baseMint
                                return (
                                    <tr key={r.pool} data-pool={r.pool} onClick={mint ? e => openRow(e, mint) : undefined}>
                                        <td className="name">
                                            {/* one line: the picture, the name, the marks. The NAME is the part that gives way — it ends
                                                in "…" — and a mark is never cut: a long name must not push "Not this app's NIPPIN" out
                                                of the cell */}
                                            <div className="name-line">
                                                {mint && images.get(mint)
                                                    ? <TokenImage className="thumb" src={images.get(mint)!} alt="" width={28} height={28} lazy placeholder="thumb" />
                                                    : <span className="thumb" aria-hidden="true" />}
                                                {mint
                                                    ? <a href={`./token?mint=${mint}`}>{r.name === null ? <span className="muted mono">{short(mint)}</span> : (r.name || short(mint))}</a>
                                                    : <span className="muted">…</span>}
                                                {r.isMigrated && <span className="ok graduated">{t('graduated')}</span>}
                                                {mint && namedLikeNippin(r.name, r.symbol, mint) && <span className="not-nippin">{t('notNippin')}</span>}
                                                {mint && namedLikeUnit(r.name, r.symbol) && <span className="not-nippin">{t('notUnit', { unit: namedLikeUnit(r.name, r.symbol)! })}</span>}
                                            </div>
                                            {/* a piece of the token's address under the name — its first six and its last six characters: a name, a
                                                ticker and a picture are anyone's to copy, and two rows that carry the same ones differ here */}
                                            {mint && <div className="mint-line mono" title={mint}>{mint.slice(0, 6)}…{mint.slice(-6)}</div>}
                                        </td>
                                        {/* a ticker is ten bytes, and ten bytes can be three glyphs each several letters wide: the cell has a width
                                            and ends in "…", so one row's ticker does not widen the column of every row */}
                                        <td className="mono ticker">{r.symbol ?? ''}</td>
                                        <td className="num">{r.stars === null ? '' : r.stars > 0 ? <span className="stars">★ {r.stars}</span> : <span className="muted">0</span>}</td>
                                        <td className="num mono">{capText(r)}</td>
                                        <td className="num mono">{r.volumePerDay > 0 ? `≈ ${volumeText(r)}` : <span className="muted">—</span>}</td>
                                        <td className="num mono">{priceText(r)}</td>
                                        <td className="num">{t(age.key, { n: age.n })}</td>
                                    </tr>
                                )
                            })}
                        </tbody>
                    </table>
                </div>
            )}
            {hasMore && <button type="button" ref={more} className="ghost catalog-more" onClick={() => setCount(c => c + BLOCK)}>{t('catalogMore', { n: Math.min(BLOCK, total - count) })}</button>}
        </div>
    )
}
