'use client'

import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PublicKey } from '@solana/web3.js'
import { poolByMint, holdingOf, supplyPct, type FoundPool } from '@/lib/dbc'
import { dammPoolOf, dammBaseVault, warmMigrationLookup, type DammPool } from '@/lib/damm'
import { priced, hasLivePrice, smallPrice, belowShown } from '@/lib/prices'
import { tradesPage, tradesSince, candles, topTraders, largestHolders, type Holder, type Trade, type TradeCursor } from '@/lib/trades'
import { getTokenProgram } from '@meteora-ag/dynamic-bonding-curve-sdk'
import { explorerUrl, TOTAL_SUPPLY, type Quote } from '@/lib/constants'
import { fetchTokenMeta, onChainMeta, type FetchedMeta } from '@/lib/metadata'
import { burnState } from '@/lib/burn'
import { launchOf, type Launch } from '@/lib/launcher'
import { useT, useNum } from '@/lib/i18n'
import { isSharedOrigin } from '@/lib/rpc'
import { namedLikeNippin, namedLikeUnit } from '@/lib/nameAlike'
import TokenImage from './TokenImage'
import BuySell from './BuySell'
import ClaimPanel from './ClaimPanel'
import StarBox from './StarBox'

/**
 * The token page behind its guard. The page draws a stranger's document, and nothing a document holds may take the
 * page away: should drawing ever fail, the page is drawn once more WITHOUT the document — the chain's name, the pool,
 * the trade box — and says that the document could not be read. What fails without the document as well is not the
 * document's doing: the guard hands that failure on to the framework, as it would go with no guard. (A page that is
 * drawn anew starts with nothing read and fails only once it has read again, so the guard keeps in mind that it has
 * drawn without the document already — `noDoc` — and does not start a third time.)
 */
export default class TokenDetail extends Component<{ mint: string }, { noDoc: boolean; failed: unknown }> {
    state = { noDoc: false, failed: undefined as unknown }
    static getDerivedStateFromError(error: unknown) { return { failed: error ?? new Error('the token page failed while it was drawn') } }
    componentDidCatch() { this.setState(s => s.noDoc ? null : { noDoc: true, failed: undefined }) }
    render() {
        if (this.state.noDoc && this.state.failed !== undefined) throw this.state.failed
        return <TokenPage mint={this.props.mint} noDoc={this.state.noDoc || this.state.failed !== undefined} />
    }
}

/**
 * The token page. Everything on it is read from the chain: the pool's
 * state, the wallet that paid for the launch and what it holds, the
 * document off Arweave, the stars, and the TRADE OVERVIEW: the recent
 * trades with time, side, amount in quote and in dollars (at the
 * on-chain Raydium reference), tokens, price, the trader (abbreviated,
 * linked) and the transaction; "load more" pages back; a graduated
 * token continues seamlessly in its DAMM v2 pool. The price chart and
 * the TOP TRADERS are computed from the same rows. The twenty LARGEST
 * HOLDERS come from `getTokenLargestAccounts` when an endpoint answers
 * it; "Holders on Solscan" is always there.
 *
 * Honest limit, said on the page: the free endpoints keep little history
 * (about a day and a half on one of them, hours on another, weeks on the
 * third, which is asked for what is older); older trades need a user RPC.
 *
 * `noDoc`: drawn without the token's document (the guard above).
 */
function TokenPage({ mint, noDoc }: { mint: string; noDoc: boolean }) {
    const [found, setFound] = useState<FoundPool | null | undefined>(undefined)
    const [damm, setDamm] = useState<DammPool | null>(null)
    const [dammRead, setDammRead] = useState<'pending' | 'read' | 'failed'>('pending')   // "not read yet" is not "could not be read"
    const [launch, setLaunch] = useState<Launch | 'unknown' | undefined>(undefined)   // undefined: not answered yet
    const [devHold, setDevHold] = useState<number | null | undefined>(undefined)
    const [meta, setMeta] = useState<FetchedMeta | null | undefined>(undefined)
    const [chain, setChain] = useState<FetchedMeta['onChain'] | null>(null)   // the chain's name and ticker, as soon as they are read
    const [usdPerSol, setUsdPerSol] = useState<number | null>(null)
    const [err, setErr] = useState('')
    const { t } = useT()
    const num = useNum()

    const mintKey = useMemo(() => { try { return new PublicKey(mint) } catch { return null } }, [mint])

    useEffect(() => {
        if (!mintKey) return
        let alive = true
        // The chain's name and ticker first, on their own: the walk to the document can last most of a minute where a
        // gateway holds a request open, and the headline — and the marks that hang on the name — do not wait for it.
        // (`fetchTokenMeta` takes the same read: it is made once.)
        void onChainMeta(mintKey).then(c => { if (alive) setChain(c) })
        fetchTokenMeta(mintKey).then(m => { if (alive) setMeta(m) }).catch(() => { if (alive) setMeta(null) })
        return () => { alive = false }
    }, [mintKey])

    useEffect(() => {
        // the KEY of what went wrong is kept, and the sentence is made when it is drawn
        if (!mintKey) { setErr('poolNotFoundMsg'); return }
        let alive = true
        let seen = false   // a pool has been read for this mint
        const load = async () => {
            // the SOL price behind every dollar figure, read with each refresh; a read that fails keeps the last one
            burnState().then(s => { if (alive && s?.usdcPerSol) setUsdPerSol(s.usdcPerSol) }).catch(() => undefined)
            try {
                const res = await poolByMint(mintKey)
                if (!alive) return
                // "no pool" is said of a first read. A pool that was read before does not vanish: one empty answer on a
                // refresh (an endpoint behind the one that answered before) leaves the page, marked as not refreshed
                if (!res) { if (seen) setErr('tokenLoadFailed'); else { setFound(null); setErr('poolNotFoundMsg') } return }
                seen = true
                setFound(res); setErr('')
                if (res.row.isMigrated) {
                    const pool = await dammPoolOf(res)
                    if (!alive) return
                    // a refresh that fails keeps the pool the page has. The search for our position in the pool's
                    // history starts here, beside the page — a trade's build takes what it has found and never waits
                    // for it
                    if (pool) { setDamm(pool); warmMigrationLookup(pool) }
                    setDammRead(pool ? 'read' : 'failed')
                }
                // Who launched it: the wallet that PAID for the launch, read out of the launch transaction — never the pool's
                // creator field, which its holder can hand to any address (lib/launcher.ts) — and what that wallet holds now.
                // No answer leaves the card as it stands; the next refresh asks again.
                const who = await launchOf(mintKey, res.address, res.row.activationUnix)
                if (!alive || who === null) return
                setLaunch(who)
                if (who === 'unknown') return
                const h = await holdingOf(who.payer, mintKey, getTokenProgram(res.config.tokenType))
                if (alive) setDevHold(h)
            } catch {
                // a read that failed — the pool's, its config's, the holding's
                if (alive) setErr('tokenLoadFailed')
            }
        }
        load()
        const i = setInterval(load, 15_000)
        return () => { alive = false; clearInterval(i) }
    }, [mintKey])

    if (err && !found) return (
        <div className="notice err" style={{ marginTop: 28 }}>
            {err === 'poolNotFoundMsg' ? t('poolNotFoundMsg') : t(isSharedOrigin() ? 'tokenLoadFailedShared' : 'tokenLoadFailed')}
        </div>
    )
    if (!found) return <div className="muted" style={{ marginTop: 28 }}>{t('loading')}</div>

    const row = priced(found.row, damm?.state ?? null)   // a graduated token at its DAMM pool's price
    const live = hasLivePrice(found.row, damm?.state ?? null)   // …and with no price to show while that pool has not been read
    const q = found.quote
    const devPct = typeof devHold === 'number' ? supplyPct(devHold) : null
    const m = noDoc ? null : meta?.meta ?? null
    // the chain's name and symbol first: the document is anyone's text; a difference is flagged below
    const title = (meta?.onChain ?? chain)?.name || m?.name || `${mint.slice(0, 4)}…${mint.slice(-4)}`
    const ticker = (meta?.onChain ?? chain)?.symbol || m?.symbol || ''
    // a stranger's token that carries the app's own name is said to be one, beside the name and in the trade box
    const alike = namedLikeNippin(title, ticker, mint)
    const unitAlike = namedLikeUnit(title, ticker)   // a token named after a unit the trade box pays in
    const social = m ? [
        { label: t('labelWebsite'), url: m.website }, { label: 'X', url: m.twitter },
        { label: 'Telegram', url: m.telegram }, { label: 'Discord', url: m.discord },
        ...m.links,
    ].filter((l, i, all) => l.url && all.findIndex(x => x.url === l.url) === i) : []   // one link an address: the document is anyone's
    const usd = (quoteAmount: number) => q.key === 'USDC' ? quoteAmount : usdPerSol ? quoteAmount * usdPerSol : null
    // a refresh that failed after a first good read — the pool's read, or (for a graduated token) its DAMM pool's
    const stale = err === 'tokenLoadFailed' || (found.row.isMigrated && damm !== null && dammRead === 'failed')

    return (
        <>
            {m?.banner && <TokenImage src={m.banner} alt="" data-testid="token-banner" className="token-banner" />}
            <div className="row" style={{ alignItems: 'center', gap: 14 }}>
                {m?.image && (
                    <TokenImage src={m.image} alt="" data-testid="token-image" width={64} height={64} style={{ borderRadius: 10, objectFit: 'cover' }} />
                )}
                <h1 data-testid="token-title" style={{ margin: 0 }}>{title} {ticker && <span className="muted" style={{ fontWeight: 500 }}>{ticker}</span>}{alike && <span className="not-nippin" data-testid="not-nippin">{t('notNippin')}</span>}{unitAlike && <span className="not-nippin" data-testid="not-unit">{t('notUnit', { unit: unitAlike })}</span>}</h1>
            </div>
            <p className="sub mono" style={{ fontSize: 13, wordBreak: 'break-all' }}>
                {mint} · <a href={explorerUrl('address', mint)} target="_blank" rel="noreferrer">Solscan</a>
            </p>
            {m && (
                <div className="card" style={{ marginBottom: 20 }} data-testid="token-meta">
                    {(m.category || m.tags.length > 0 || m.language) && (
                        <div className="muted" style={{ fontSize: 13, marginBottom: m.description ? 8 : 0 }}>
                            {m.category && <span>{t('tokenCategory')}{t('labelSep')}{t(`cat_${m.category}`)}</span>}
                            {m.tags.length > 0 && <span>{m.category ? ' · ' : ''}{t('tokenTags')}{t('labelSep')}{m.tags.map(x => '#' + x).join(' ')}</span>}
                            {m.language && <span>{m.category || m.tags.length > 0 ? ' · ' : ''}{m.language.toUpperCase()}</span>}
                        </div>
                    )}
                    {m.description && <p className="token-description">{m.description}</p>}
                    {social.length > 0 && (
                        <div className="row" style={{ gap: 12, flexWrap: 'wrap', marginTop: 10 }}>
                            {social.map(l => (
                                <a key={l.url} href={l.url} target="_blank" rel="noreferrer noopener" style={{ fontSize: 13, color: 'var(--accent)' }}>
                                    {l.label} <span className="muted" style={{ fontSize: 11 }}>({hostOf(l.url)})</span>
                                </a>
                            ))}
                        </div>
                    )}
                    {!m.ours && <div className="hint" style={{ marginTop: 8 }}>{t('tokenForeignMeta')}</div>}
                    {meta?.onChain.name && m.name && meta.onChain.name !== m.name && (
                        <div className="hint warn" style={{ marginTop: 8 }}>{t('tokenNameMismatch', { doc: m.name })}</div>
                    )}
                </div>
            )}
            {/* a document on a host the app does not read: the page shows the chain's name and symbol */}
            {(meta === null || (meta && !meta.unreadHost && (noDoc || !meta.meta))) && <div className="hint" style={{ marginBottom: 16 }}>{t('tokenNoMeta')}</div>}

            {stale && <div className="notice" role="status" data-testid="token-stale" style={{ marginBottom: 12 }}>{t('tokenRefreshFailed')}</div>}
            <div className="stats" style={{ marginBottom: 20 }}>
                {/* in dollars: the quote amount at the on-chain SOL/USD reference the burn is priced on; the pool's own unit
                    only while the reference cannot be read */}
                <div className="stat"><div className="k">{t('marketCap')}</div><div className="v">{!live ? '…' : usd(row.marketCap) !== null ? `$${num(usd(row.marketCap)!, 0)}` : `${num(row.marketCap, 1)} ${q.symbol}`}</div></div>
                {/* the price in dollars, at the same reference as the market cap; small prices in the zero-count form
                    traders read (0.0₇321 = 0.0000000321) instead of 3.21e-8 */}
                <div className="stat"><div className="k">{t('price')}</div><div className="v">{!live ? '…' : usd(row.price) !== null ? `$${smallPrice(usd(row.price)!)}` : `${smallPrice(row.price)} ${q.symbol}`}</div></div>
                <div className="stat">
                    <div className="k">{t('status')}</div>
                    {/* "On the curve" / "graduated" — the percentage is the bar's below, not twice */}
                    {/* a curve that is full and has not moved to its pool yet is neither: "Graduating" */}
                    <div className="v" style={{ fontSize: 15 }}>{row.isMigrated ? <span className="ok">{t('graduated')}</span> : row.progressPct >= 100 ? t('statusGraduating') : t('statusOnCurve')}</div>
                </div>
            </div>

            {!row.isMigrated && (
                <div className="card" style={{ marginBottom: 20 }}>
                    <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                        <span className="muted" style={{ fontSize: 13 }}>{t('progressToGraduation')}</span>
                        <span className="mono" style={{ fontSize: 13 }}>{row.progressPct.toFixed(1)}%</span>
                    </div>
                    <div className="bar"><i style={{ width: `${row.progressPct}%` }} /></div>
                </div>
            )}

            <div className="grid2" style={{ alignItems: 'start' }}>
                <div className="stack">
                    <StarBox mint={mint} />
                    {/* the wallet that paid for the launch (lib/launcher.ts) and what it holds; nobody is named while the launch
                        has not been read, and nobody when it cannot be found */}
                    <div className="card" data-testid="creator">
                        <h2>{t('creator')}</h2>
                        <div className="hint">{t('wallet')}</div>
                        {launch === undefined && <div className="mono" style={{ fontSize: 13 }}>…</div>}
                        {launch === 'unknown' && <div className="hint" data-testid="creator-not-found">{t('creatorNotFound')}{!isSharedOrigin() && <> {t('rpcSeeFooter')}</>}</div>}
                        {launch && launch !== 'unknown' && (
                            <>
                                <a className="mono" style={{ fontSize: 13, wordBreak: 'break-all', color: 'var(--accent)' }} href={explorerUrl('address', launch.payer.toBase58())} target="_blank" rel="noreferrer">{launch.payer.toBase58()}</a>
                                <div style={{ marginTop: 16 }}>
                                    <div className="hint">{t('holdsNow')}</div>
                                    <div className="mono" style={{ fontSize: 20 }}>
                                        {/* the words stand before the figure in Chinese ("占总量 0.00%") and after it in English ("0.00% of supply") */}
                                        {devPct !== null && t('ofSupplyLead') && <span className="muted" style={{ fontSize: 13, marginRight: 8 }}>{t('ofSupplyLead')}</span>}
                                        {devPct === null ? '…' : `${devPct.toFixed(2)}%`}
                                        {devPct !== null && t('ofSupply') && <span className="muted" style={{ fontSize: 13, marginLeft: 8 }}>{t('ofSupply')}</span>}
                                    </div>
                                    {devHold === null && <div className="hint">{t('holdUnavailable')}</div>}
                                </div>
                            </>
                        )}
                    </div>
                    <Holders mint={mintKey!} supply={TOTAL_SUPPLY} pools={[found.pool.poolState.baseVault.toBase58(), ...(damm ? [dammBaseVault(damm).toBase58()] : [])]} />
                </div>

                {/* `trade-side`: on a phone this stack stands first */}
                <div className="stack trade-side">
                    {row.isMigrated && !damm
                        ? (dammRead === 'pending'
                            ? <div className="hint" data-testid="pool-loading">{t('loading')}</div>
                            : <div className="notice">{t('migratedNoPool')}</div>)
                        : <BuySell found={found} damm={damm} symbol={ticker} alike={alike} unitAlike={unitAlike} />}
                    <ClaimPanel found={found} damm={damm} />
                </div>
            </div>

            <Trades found={found} damm={damm} quote={q} usd={usd} />
        </>
    )
}

/** The chart's two colours: a candle that closed at or above its open, and one that closed below. */
const CANDLE_UP = '#2a9d5c', CANDLE_DOWN = '#c0392b'

function hostOf(url: string): string {
    try { return new URL(url).host } catch { return '?' }
}

/** The trade overview: rows, "load more", the chart, the top traders. */
function Trades({ found, damm, quote, usd }: { found: FoundPool; damm: DammPool | null; quote: Quote; usd: (q: number) => number | null }) {
    const { t } = useT()
    const num = useNum()
    const [rows, setRows] = useState<Trade[]>([])
    const [cursor, setCursor] = useState<TradeCursor | null>(null)
    const [loading, setLoading] = useState(false)
    const [failed, setFailed] = useState(false)
    const [unread, setUnread] = useState(0)   // trades whose transaction could not be read: said, not left out in silence
    const [idle, setIdle] = useState(0)   // how many transactions the last reading looked at, when none of them was a trade and the list goes on; else 0
    const newest = useRef<string | null>(null)   // the newest transaction the list has seen: the mark the next look asks from
    const reads = useRef({ under: 0, begun: 0 })   // reads of the list under way, and begun so far: a look keeps out of their way
    const whole = useRef(0)   // whole reads of the list begun: an answer that a later whole read has overtaken is dropped

    const loadMore = useCallback(async (reset = false) => {
        setLoading(true); reads.current.under++; reads.current.begun++
        const mine = reset ? ++whole.current : whole.current
        try {
            const r = await tradesPage({ curvePool: found.address, dammPool: damm?.address ?? null, aIsBase: damm?.aIsBase ?? true, quote, cursor: reset ? null : cursor, limit: 20, since: found.row.activationUnix })
            if (mine !== whole.current) return
            setRows(prev => reset ? r.trades : [...prev, ...r.trades])
            setUnread(prev => reset ? r.unread : prev + r.unread)
            setCursor(r.cursor)
            setIdle(r.trades.length === 0 && r.unread === 0 && !r.cursor.exhausted ? r.scanned : 0)
            if (reset) newest.current = r.newest
            setFailed(false)
        } catch { if (mine === whole.current) setFailed(true) } finally { reads.current.under--; setLoading(false) }
    }, [found.address, damm, quote, cursor])

    // The two addresses as TEXT. `found` and `damm` are read again every 15 seconds and each read makes new PublicKey
    // objects, so with the objects as dependencies this effect would run every 15 seconds.
    const curveKey = found.address.toBase58(), dammKey = damm?.address.toBase58() ?? ''
    useEffect(() => { void loadMore(true) }, [curveKey, dammKey])

    // What is NEW. The list above is read once (the note before it), so a trade made after that — the visitor's own too — would
    // show after a reload only. Every fifteen seconds the pool is asked for what came after the newest transaction seen: one
    // request when nothing did; the new rows go on top, and the pages "Load more" fetched stay. More new than one look takes
    // (`gap`): the list is read anew (it would have a hole). A look keeps out of the way of a read of the list. So: no look while
    // a read is under way, and an answer is dropped when a read began meanwhile.
    const loadMoreNow = useRef(loadMore); loadMoreNow.current = loadMore
    useEffect(() => {
        let busy = false
        const look = async () => {
            if (busy || reads.current.under > 0 || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return
            busy = true
            try {
                const loadMore = loadMoreNow.current
                if (newest.current === null) { void loadMore(true); return }
                const begun = reads.current.begun
                const r = await tradesSince({ pool: damm?.address ?? found.address, source: damm ? 'damm' : 'curve', aIsBase: damm?.aIsBase ?? true, quote, until: newest.current, limit: 20 })
                if (reads.current.begun !== begun) return   // the list was read meanwhile: its rows stand, the next look asks again
                if (r.gap) { void loadMore(true); return }
                newest.current = r.newest
                const fresh = r.trades
                if (fresh.length) setRows(prev => [...fresh, ...prev])
                if (r.unread) setUnread(prev => prev + r.unread)
            } catch { /* the next look asks again */ } finally { busy = false }
        }
        const i = setInterval(look, 15_000)
        return () => clearInterval(i)
    }, [curveKey, dammKey])

    const cs = useMemo(() => candles(rows, 300), [rows])
    const top = useMemo(() => topTraders(rows, 10), [rows])
    const ago = (unix: number) => {
        const s = Math.max(0, Math.floor(Date.now() / 1000) - unix)
        return s < 60 ? t('ageSeconds', { n: s }) : s < 3600 ? t('ageMinutes', { n: Math.floor(s / 60) }) : s < 86_400 ? t('ageHours', { n: Math.floor(s / 3600) }) : t('ageDays', { n: Math.floor(s / 86_400) })
    }
    const short = (k: PublicKey) => `${k.toBase58().slice(0, 4)}…${k.toBase58().slice(-4)}`
    // an amount that is something is never written as nothing
    const least = (v: number, max = 6, min = 0, lead = '') => belowShown(v, max) ? `< ${lead}${num(10 ** -max, max, min)}` : `${lead}${num(v, max, min)}`

    return (
        <div className="card" style={{ marginTop: 20 }} data-testid="trades">
            <h2>{t('tradesTitle')}</h2>
            {/* where the trades come from and how far back the endpoints reach is said in one sentence at the list's END, and
                only when it ended where the endpoints' history ends */}
            {cs.length > 1 && <PriceChart candles={cs} label={v => usd(v) !== null ? `$${smallPrice(usd(v)!)}` : `${smallPrice(v)} ${quote.symbol}`} />}
            {failed && (
                <div className="notice err">
                    {t('tradesFailed')}{' '}
                    <button className="ghost" data-testid="trades-retry" onClick={() => loadMore(true)} disabled={loading} style={{ padding: '2px 10px', fontSize: 13, marginLeft: 8 }}>{t('tradesRetry')}</button>
                </div>
            )}
            {unread > 0 && (
                <div className="notice" data-testid="trades-unread">
                    {t('tradesUnread', { n: unread })}{' '}
                    <button className="ghost" data-testid="trades-retry" onClick={() => loadMore(true)} disabled={loading} style={{ padding: '2px 10px', fontSize: 13, marginLeft: 8 }}>{t('tradesRetry')}</button>
                </div>
            )}
            {/* "no trades" is said of a list that was read to its end; of a reading that met no trade and has not reached the
                end, the sentence above "Load more" says how many transactions it looked at */}
            {rows.length === 0 && cursor?.exhausted && !loading && !failed && unread === 0 && <div className="notice">{t('tradesNone')}</div>}
            {rows.length > 0 && (
                <div style={{ overflowX: 'auto' }}>
                    {/* `wide`: the table keeps its width and scrolls sideways, as the catalog does */}
                    <table className="trades wide">
                        <thead>
                            <tr><th>{t('thTime')}</th><th>{t('thSide')}</th><th>{quote.symbol}</th><th>USD</th><th>{t('thTokens')}</th><th>{t('thPrice')}</th><th>{t('thTrader')}</th><th></th></tr>
                        </thead>
                        <tbody>
                            {rows.map(r => {
                                const d = usd(r.quote)
                                return (
                                    <tr key={r.signature} className={r.side}>
                                        <td title={new Date(r.unix * 1000).toISOString()}>{ago(r.unix)}</td>
                                        <td>{r.side === 'buy' ? t('buy') : t('sell')}{r.venue === 'damm' ? ' ·' : ''}</td>
                                        <td className="mono">{quote.key === 'USDC' ? least(r.quote, 2, 2) : least(r.quote, 4)}</td>
                                        <td className="mono">{d === null ? '—' : least(d, 2, 2, '$')}</td>
                                        <td className="mono">{least(r.token, 0)}</td>
                                        <td className="mono">{usd(r.price) !== null ? `$${smallPrice(usd(r.price)!)}` : smallPrice(r.price)}</td>
                                        <td><a className="mono" href={explorerUrl('address', r.trader.toBase58())} target="_blank" rel="noreferrer">{short(r.trader)}</a></td>
                                        <td><a className="mono" href={explorerUrl('tx', r.signature)} target="_blank" rel="noreferrer">tx</a></td>
                                    </tr>
                                )
                            })}
                        </tbody>
                    </table>
                </div>
            )}
            {cursor?.exhausted && cursor.end === 'history' && !loading && !failed && <p className="hint" data-testid="trades-history-ends">{t('tradesHistoryEnds')}{!isSharedOrigin() && <> {t('rpcSeeFooter')}</>}</p>}
            {idle > 0 && cursor && !cursor.exhausted && !loading && !failed && <p className="hint" data-testid="trades-none-read">{t('tradesNoneRead', { n: idle })}</p>}
            {cursor && !cursor.exhausted && (
                <div className="row" style={{ marginTop: 10, alignItems: 'center', gap: 12 }}>
                    <button className="ghost" onClick={() => loadMore()} disabled={loading}>{loading ? t('loading') : t('loadMore')}</button>
                </div>
            )}
            {top.length > 0 && (
                <div style={{ marginTop: 16 }}>
                    <h3>{t('topTraders')}</h3>
                    {/* whole lines here too, scrolling sideways on a phone */}
                    <div style={{ overflowX: 'auto' }}>
                    <table className="trades wide" style={{ minWidth: 460 }}>
                        <thead><tr><th>{t('thTrader')}</th><th>{t('thBought')}</th><th>{t('thSold')}</th><th>{t('thTrades')}</th></tr></thead>
                        <tbody>
                            {top.map(x => (
                                <tr key={x.trader.toBase58()}>
                                    <td><a className="mono" href={explorerUrl('address', x.trader.toBase58())} target="_blank" rel="noreferrer">{short(x.trader)}</a></td>
                                    {/* the pool's unit and, after it, dollars (both) — the dollars only while the reference can be read */}
                                    <td className="mono">{num(x.bought, 3)} {quote.symbol}{usd(x.bought) !== null && <span className="muted"> · ${num(usd(x.bought)!, 2, 2)}</span>}</td>
                                    <td className="mono">{num(x.sold, 3)} {quote.symbol}{usd(x.sold) !== null && <span className="muted"> · ${num(usd(x.sold)!, 2, 2)}</span>}</td>
                                    <td className="mono">{x.trades}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    </div>
                    <p className="hint">{t('topTradersNote')}</p>
                </div>
            )}
        </div>
    )
}

/**
 * Candlesticks as inline SVG: five-minute candles of the loaded trades.
 * The scale is the range of the loaded candles; its high and low stand
 * at the right edge in dollars (the pool's unit while the reference
 * cannot be read) — the candles themselves are the same picture in any
 * unit.
 */
function PriceChart({ candles: cs, label }: { candles: { unix: number; open: number; high: number; low: number; close: number }[]; label: (v: number) => string }) {
    const { t } = useT()
    const W = 640, H = 180, pad = 8
    const lo = Math.min(...cs.map(c => c.low)), hi = Math.max(...cs.map(c => c.high))
    const y = (v: number) => hi === lo ? H / 2 : pad + (hi - v) / (hi - lo) * (H - 2 * pad)
    const w = (W - 2 * pad) / cs.length
    // The two figures stand BESIDE the drawing as text of the page: inside the drawing they would shrink with it.
    // The drawing fills what is left of the width; its height is fixed.
    return (
        <div className="price-chart">
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" height={H} role="img" aria-label={t('chartLabel')}>
                {cs.map((c, i) => {
                    const x = pad + i * w + w / 2
                    const up = c.close >= c.open
                    const top = y(Math.max(c.open, c.close)), bottom = y(Math.min(c.open, c.close))
                    return (
                        <g key={c.unix} stroke={up ? CANDLE_UP : CANDLE_DOWN} fill={up ? CANDLE_UP : CANDLE_DOWN}>
                            <line x1={x} x2={x} y1={y(c.high)} y2={y(c.low)} strokeWidth={1} vectorEffect="non-scaling-stroke" />
                            <rect x={x - Math.max(1, w * 0.3)} y={top} width={Math.max(2, w * 0.6)} height={Math.max(1, bottom - top)} />
                        </g>
                    )
                })}
            </svg>
            <div className="price-scale mono" data-testid="price-scale"><span>{label(hi)}</span><span>{label(lo)}</span></div>
        </div>
    )
}

/**
 * The twenty largest holders when an endpoint answers; the Solscan link
 * always. Each row is the owner wallet (the token account when the
 * owners could not be read); the pool's own token account — the curve's
 * base vault, the DAMM v2 vault after graduation — is marked "Pool" (as
 * the screeners do).
 */
function Holders({ mint, supply, pools }: { mint: PublicKey; supply: number; pools: string[] }) {
    const { t } = useT()
    const num = useNum()
    const [rows, setRows] = useState<Holder[] | null | undefined>(undefined)
    useEffect(() => {
        let alive = true
        largestHolders(mint, supply).then(r => { if (alive) setRows(r) })
        return () => { alive = false }
    }, [mint, supply])
    return (
        <div className="card" data-testid="holders">
            <h2>{t('holdersTitle')}</h2>
            <a href={`https://solscan.io/token/${mint.toBase58()}#holders`} target="_blank" rel="noreferrer" style={{ fontSize: 13, color: 'var(--accent)' }}>{t('holdersOnSolscan')}</a>
            {/* Bubblemaps: a link only, nothing of theirs is loaded here. The URL is the app's map route in the form
                their iframe documents (`/map?address=…&chain=solana`); the mint goes in the query. */}
            {' · '}<a href={`https://v2.bubblemaps.io/map?address=${mint.toBase58()}&chain=solana`} target="_blank" rel="noreferrer noopener" style={{ fontSize: 13, color: 'var(--accent)' }}>Bubblemaps</a>
            {rows === undefined && <div className="hint">{t('loading')}</div>}
            {rows === null && <div className="hint">{t('holdersUnavailable')}</div>}
            {rows && rows.length > 0 && (
                <table className="trades" style={{ marginTop: 8 }}>
                    <tbody>
                        {rows.slice(0, 20).map((r, i) => {
                            const shown = (r.owner ?? r.account).toBase58()
                            const isPool = pools.includes(r.account.toBase58())
                            return (
                                <tr key={r.account.toBase58()}>
                                    <td className="mono">{i + 1}</td>
                                    <td>
                                        <a className="mono" href={explorerUrl('address', shown)} target="_blank" rel="noreferrer">{shown.slice(0, 4)}…{shown.slice(-4)}</a>
                                        {isPool && <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>{t('holderPool')}</span>}
                                    </td>
                                    <td className="mono">{num(r.amount, 0)}</td>
                                    <td className="mono">{r.sharePct.toFixed(2)}%</td>
                                </tr>
                            )
                        })}
                    </tbody>
                </table>
            )}
        </div>
    )
}
