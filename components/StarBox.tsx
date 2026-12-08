'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { PublicKey } from '@solana/web3.js'
import BN from 'bn.js'
import {
    burnState, starAddress, decodeTokenStars, starCost, starExplorerUrl, usdcLamportsFor,
    ataOf, amountOf, pricingInputs,
    NIPPIN_MINT, TOKEN_2022_PROGRAM, NIPPIN_DECIMALS, STAR_PRICE_USDC,
    MIN_HISTORY_COVERAGE,
    BURN_SLIPPAGE_OPTIONS_PCT, BURN_SLIPPAGE_DEFAULT_PCT, BURN_PROGRAM,
    type BurnState,
} from '@/lib/burn'
import { starCarried, starIxsFor } from '@/lib/handover'
import { swapMarket, quoteStarSwap, buildStarSwap, TOKEN_DECIMALS, type SwapMarket, type StarSwapQuote } from '@/lib/nippinSwap'
import { tableState, type TableState } from '@/lib/lookup'
import { starClosedText } from '@/lib/burnStatus'
import { connection } from '@/lib/constants'
import { useTx } from '@/lib/useTx'
import { useT, useNum } from '@/lib/i18n'
import TxStatusLine from './TxStatus'

/** The counts the box offers: no free count. */
const PRESETS = [1, 5, 10] as const

/**
 * A token's stars: the count as the chain holds it, and the box that
 * adds to it.
 *
 * A star is NIPPIN worth ten dollars paid for the token — out of the
 * giver's own wallet into the vault's rewards pot, counted on the token for ever
 * (`star_token`). The count is the only thing stored, in a PDA anyone can
 * read on Solscan; the link beside the number goes there.
 *
 * The price is the program's: ten dollars through the SOL/USDC reference,
 * against the pool held up by the hour's mark, no discount — one star
 * priced and multiplied by the count. The box mirrors that arithmetic
 * (`starCost`) and sends the quoted cost plus the chosen slippage as
 * `max_nippin`. Without thirty recorded minutes the program refuses, and
 * the box says so rather than quoting: the greyed button carries the reason
 * (`starClosedText`).
 *
 * EVERY STAR PURCHASE PAYS THE APP FEE, also when paid with the giver's
 * own NIPPIN: 0.45% of the stars' value, as the same SOL transfer as
 * everywhere else, in the star's own transaction — so the fee stays in
 * SOL and the fee wallet never accumulates NIPPIN.
 *
 * PAID WITH NIPPIN, SOL OR USDC: with SOL or USDC the swap that buys the
 * NIPPIN rides in front of the star instruction in the same transaction
 * (lib/nippinSwap.ts), the same counts that way, the fee 0.45% of the
 * SOL/USDC paid in; any NIPPIN the margin left over stays with the
 * giver. Where the stars are open and only that swap is not to be had, the
 * button says so and that NIPPIN still pays; while the pools are being read
 * for a wallet that has just connected, nothing stands there yet.
 */
export default function StarBox({ mint }: { mint: string }) {
    const { publicKey } = useWallet()
    const { t } = useT()
    const num = useNum()
    const tx = useTx()

    const [state, setState] = useState<BurnState | null>(null)
    const [unreadable, setUnreadable] = useState(false)   // the chain could not be read: the button says that, not "closed"
    const [stars, setStars] = useState<BN | null>(null)
    const [held, setHeld] = useState<BN | null>(null)
    const [loaded, setLoaded] = useState(false)
    const [choice, setChoice] = useState<number>(1)
    const [slippagePct, setSlippagePct] = useState<number>(BURN_SLIPPAGE_DEFAULT_PCT)
    const [pay, setPay] = useState<'NIPPIN' | 'SOL' | 'USDC'>('NIPPIN')
    const [market, setMarket] = useState<SwapMarket | null>(null)
    const [marketRead, setMarketRead] = useState(false)   // the pools have been read for THIS wallet (or the read failed): before that, no verdict on SOL/USDC
    const [table, setTable] = useState<TableState | null>(null)   // asked on every refresh, not once per page

    const mintKey = useMemo<PublicKey | null>(() => { try { return new PublicKey(mint) } catch { return null } }, [mint])
    // the wallet of this render: a read that was begun for another wallet is not drawn
    const walletNow = useRef(''); walletNow.current = publicKey?.toBase58() ?? ''

    const load = useCallback(async () => {
        if (!mintKey) return
        try { setState(await burnState()); setUnreadable(false) } catch { setState(null); setUnreadable(true) }
        try {
            const addr = starAddress(mintKey)
            const info = addr ? await connection.getAccountInfo(addr) : null
            const decoded = info ? decodeTokenStars(info.data) : null
            setStars(decoded ? decoded.stars : new BN(0))   // no account yet: zero, not unknown
        } catch { setStars(null) }
        setLoaded(true)
        const who = publicKey?.toBase58() ?? '', same = () => walletNow.current === who
        if (!publicKey) { if (same()) { setHeld(null); setMarket(null) } return }
        try { const h = await amountOf(connection, ataOf(publicKey, NIPPIN_MINT, TOKEN_2022_PROGRAM)); if (same()) setHeld(h ?? new BN(0)) } catch { if (same()) setHeld(null) }
        try { const m = await swapMarket(publicKey); if (same()) { setMarket(m); setMarketRead(true) } } catch { if (same()) { setMarket(null); setMarketRead(true) } }
        setTable(await tableState())
    }, [mintKey, publicKey])

    // another wallet (or none): the market read for the one before is not this one's
    useEffect(() => { setMarket(null); setMarketRead(false) }, [publicKey])
    useEffect(() => {
        load()
        const i = setInterval(load, 20_000)
        return () => clearInterval(i)
    }, [load])

    if (!BURN_PROGRAM || !mintKey) return null
    const link = starExplorerUrl(mintKey)

    /**
     * What the box offers, or why not — the reasons in the program's
     * order. When there is one, the button is greyed out and carries the
     * reason's sentence (`starClosedText`, lib/burnStatus.ts) — of a chain
     * that could not be read it says that. A cost that cannot be worked
     * out although none of the named reasons holds is `unpriced`: the bare
     * "Stars: closed", no reason claimed.
     */
    function offer(): { n: number; cost: BN; cap: BN; feeLamports: BN } | { reason: string } {
        const s = state
        if (unreadable) return { reason: 'unreadable' }
        if (!s || !s.history) return { reason: 'notInitialised' }
        if (s.pumpPaused) return { reason: 'paused' }
        if (s.history.coverage < MIN_HISTORY_COVERAGE) return { reason: 'historyThin' }
        if (!s.refOk) return { reason: 'refThin' }
        if (!s.poolOk) return { reason: 'poolThin' }
        const n = choice   // one of PRESETS, the largest the program's own cap (MAX_STARS_APP)
        const p = pricingInputs(s)
        const c = p ? starCost(n, p) : null
        const valueLamports = c && p ? usdcLamportsFor(STAR_PRICE_USDC.muln(n), p) : null
        if (!c || !valueLamports) return { reason: 'unpriced' }
        return starCarried(n, c.cost, slippagePct, valueLamports)   // the count, the cap and the app fee are the hand-over's (lib/handover.ts)
    }

    /** The swap-paid variant: the quote from the market, or why not (the tag, see `offer`). */
    function swapOffer(): StarSwapQuote | { reason: string } | null {
        if (pay === 'NIPPIN') return null
        const o = offer()
        if ('reason' in o) return o
        if (!market) return { reason: 'noMarket' }
        const q = quoteStarSwap(market, state, o.n, pay, slippagePct)
        if (!q) return { reason: 'count' }
        if ('reason' in q) return { reason: q.reason }
        return q
    }

    async function give() {
        if (!publicKey || !mintKey) return
        const o = offer()
        if ('reason' in o) return
        if (pay !== 'NIPPIN') {
            const q = swapOffer()
            if (!q || 'reason' in q || !market) return
            // built inside the run: one at a time, a failed read reported
            if (await tx.run({ build: async () => { const instructions = await buildStarSwap(market, publicKey, mintKey, q); return instructions ? { instructions } : null } })) await load()
            return
        }
        const instructions = starIxsFor({ buyer: publicKey, mint: mintKey, offer: o })   // the stars and the app fee's transfer, both the offer's own
        if (!instructions) return
        if (await tx.run({ instructions })) await load()
    }

    const fmt = (v: BN) => num(v.toNumber() / 10 ** NIPPIN_DECIMALS, 0)
    const fmtPay = (v: BN, token: 'SOL' | 'USDC') => token === 'SOL' ? num(Number(v.toString()) / 10 ** TOKEN_DECIMALS[token], 5) : num(Number(v.toString()) / 10 ** TOKEN_DECIMALS[token], 2, 2)   // USDC keeps its two decimals
    const o = loaded ? offer() : null
    const sq = loaded && publicKey ? swapOffer() : null
    const closed = o && 'reason' in o ? starClosedText(o.reason, state) : null
    // stars paid in SOL or USDC, the stars themselves open: until the pools are read for this wallet there is nothing to say
    const swapPending = pay !== 'NIPPIN' && !marketRead
    const short = publicKey && held && o && !('reason' in o) && pay === 'NIPPIN' && held.lt(o.cap)
    const shortPay = publicKey && market && sq && !('reason' in sq) && market.balances[pay === 'USDC' ? 'USDC' : 'SOL'].lt(sq.maxIn)
    // stars paid in SOL cannot be serialised without the table either (739 bytes with it)
    const needsTable = pay !== 'NIPPIN' && table !== null && table !== 'ok'

    return (
        <div className="card" data-testid="star-box">
            <h2>{t('starsTitle')}</h2>
            <div className="row" style={{ alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                <span className="mono" style={{ fontSize: 28, fontWeight: 600 }} data-testid="star-count">★ {stars === null ? '…' : stars.toString()}</span>
                {link && <a href={link} target="_blank" rel="noreferrer" style={{ fontSize: 13, color: 'var(--accent)' }}>Solscan</a>}
                {stars !== null && stars.isZero() && <span className="muted" style={{ fontSize: 13 }}>{t('starsNone')}</span>}
            </div>
            <p className="sub" style={{ fontSize: 13, marginTop: 8 }}>
                {t('starsWhat')}{' '}   {/* what the program does with the NIPPIN: into the vault */}
                {link && <a className="mono" href={link} target="_blank" rel="noreferrer" style={{ fontSize: 12, wordBreak: 'break-all', color: 'var(--accent)' }}>{starAddress(mintKey)!.toBase58()}</a>}
            </p>

            <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 14 }}>
                <span className="sub" style={{ fontSize: 13 }}>{t('starsHowMany')}</span>
                {PRESETS.map(n => (
                    <button key={n} className={choice === n ? '' : 'ghost'} style={{ padding: '2px 10px', fontSize: 13 }} onClick={() => setChoice(n)} aria-pressed={choice === n}>{n} ★</button>
                ))}
            </div>

            <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
                <span className="sub" style={{ fontSize: 13 }}>{t('starsPayWith')}</span>
                {(['NIPPIN', 'SOL', 'USDC'] as const).map(p => (
                    <button key={p} className={pay === p ? '' : 'ghost'} style={{ padding: '2px 10px', fontSize: 13 }} onClick={() => { setPay(p); tx.reset() }} disabled={tx.busy} aria-pressed={pay === p}>{p}</button>
                ))}
            </div>

            <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
                <span className="sub" style={{ fontSize: 13 }}>{t('burnSlippage')}</span>
                {BURN_SLIPPAGE_OPTIONS_PCT.map(p => (
                    <button key={p} className={p === slippagePct ? '' : 'ghost'} style={{ padding: '2px 10px', fontSize: 13 }} onClick={() => setSlippagePct(p)} aria-pressed={p === slippagePct}>{p}%</button>
                ))}
            </div>

            {o && ('reason' in o
                ? <button disabled style={{ marginTop: 12 }} data-testid="star-button" data-closed={o.reason}>{t(closed!.key, closed!.params)}</button>
                : pay === 'NIPPIN' ? (
                    <>
                        <p className="sub" style={{ fontSize: 13, marginTop: 12 }}>
                            {/* the SOL that leaves with the stars — the app fee the hand-over carries — is named in the cost line */}
                            {t(o.feeLamports.isZero() ? 'starsCost' : 'starsCostFee', { n: o.n, nippin: fmt(o.cost), cap: fmt(o.cap), pct: slippagePct, fee: num(Number(o.feeLamports.toString()) / 1e9, 6) })}
                        </p>
                        {!publicKey && <p className="hint">{t('starsConnect')}</p>}
                        {short && <p className="notice err">{t('starsNeedMore', { have: fmt(held!), need: fmt(o.cap) })}</p>}
                        <button onClick={give} disabled={tx.busy || !publicKey || !!short} style={{ marginTop: 8 }} data-testid="star-button">
                            {tx.busy ? t('starsBusy') : t('starsButton', { n: o.n, nippin: fmt(o.cost) })}
                        </button>
                    </>
                ) : (
                    <>
                        {!publicKey && <p className="hint">{t('starsConnect')}</p>}
                        {sq && 'reason' in sq && !swapPending && <button disabled style={{ marginTop: 12 }} data-testid="star-button" data-closed={sq.reason}>{t('starsClosedSwap', { unit: pay })}</button>}
                        {sq && !('reason' in sq) && (
                            <>
                                <p className="sub" style={{ fontSize: 13, marginTop: 12 }}>
                                    {t(pay === 'USDC' ? 'starsSwapCostUsdc' : 'starsSwapCost', { n: sq.stars, nippin: fmt(sq.maxNippin), amount: fmtPay(sq.expectedIn, pay), max: fmtPay(sq.maxIn, pay), unit: pay, pct: slippagePct })}
                                </p>
                                {shortPay && <p className="notice err">{t('starsNeedMorePay', { have: fmtPay(market!.balances[pay], pay), need: fmtPay(sq.maxIn, pay), unit: pay })}</p>}
                                {needsTable && <p className="notice err">{table === 'none' ? t('swapNeedsTable') : t('swapTableUnread')}</p>}
                                <button onClick={give} disabled={tx.busy || !publicKey || !!shortPay || needsTable} style={{ marginTop: 8 }} data-testid="star-button">
                                    {tx.busy ? t('starsBusy') : t('starsSwapButton', { n: sq.stars, amount: fmtPay(sq.expectedIn, pay), unit: pay })}
                                </button>
                            </>
                        )}
                    </>
                ))}

            <TxStatusLine status={tx.status} doneText={t('starsSent')} />
        </div>
    )
}
