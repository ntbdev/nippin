'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { PublicKey } from '@solana/web3.js'
import BN from 'bn.js'
import {
    SWAP_PAIRS, pairTokens, TOKEN_DECIMALS, swapMarket, quoteSwap, buildSwap, markDeviation, markUnrecorded, MARK_WARNING_BPS,
    type SwapPair, type SwapMarket, type SwapQuote, type Token,
} from '@/lib/nippinSwap'
import { burnState, type BurnState } from '@/lib/burn'
import { tableState, type TableState } from '@/lib/lookup'
import { parseAmount, MAX_SOL, MAX_TOKEN } from '@/lib/amount'
import { DEFAULT_SLIPPAGE_BPS, TRADE_SLIPPAGE_OPTIONS_BPS } from '@/lib/constants'
import { useTx } from '@/lib/useTx'
import { useT, useNum } from '@/lib/i18n'
import { quoteClock, quoteFresh, builtWhileFresh } from '@/lib/quoteAge'
import { swapQuoteIsFor, lessJitoTip, plusJitoTip } from '@/lib/handover'
import { floorShown } from '@/lib/prices'
import TxStatusLine from './TxStatus'

/**
 * The NIPPIN swap box: the three pairs against the two pinned pools, the
 * quote computed HERE from one account read (no quote service), 0.45% app
 * fee on the SOL/USDC side, the price warning against the hour's mark at
 * 5%, Jito optional. Net figures only, as in the trade box; the terms
 * name the pools' fees.
 *
 * The quote carries its inputs: the button sends only when the pair, the
 * direction, the amount and the slippage on the screen are the ones it
 * was computed for; the market is re-read right before the quote.
 */
export default function NippinSwap() {
    const { publicKey } = useWallet()
    const { t } = useT()
    const num = useNum()
    const tx = useTx()

    const [pair, setPair] = useState<SwapPair>('NIPPIN_SOL')
    const [sell, setSell] = useState(false)
    const [amount, setAmount] = useState('')
    const [slippageBps, setSlippageBps] = useState<number>(DEFAULT_SLIPPAGE_BPS)
    const [jito, setJito] = useState(false)
    const [market, setMarket] = useState<SwapMarket | null>(null)
    const [marketErr, setMarketErr] = useState(false)
    const [burn, setBurn] = useState<BurnState | null>(null)
    const [markUnread, setMarkUnread] = useState(false)   // the hour's recorded prices could not be read
    const [table, setTable] = useState<TableState | null>(null)   // asked on every refresh, not once per page
    const [quote, setQuote] = useState<SwapQuote | null>(null)
    const [quoteAt, setQuoteAt] = useState(0)   // when the quote was taken — a quote ages (lib/quoteAge.ts)
    const [expired, setExpired] = useState(false)   // the quote went because of its age — said, until the inputs change or a new one is asked
    const [refusal, setRefusal] = useState<string | null>(null)
    const [quoting, setQuoting] = useState(false)
    const requestId = useRef(0)

    const [a, b] = pairTokens(pair)
    const from: Token = sell ? a : b
    const to: Token = sell ? b : a
    const decimals = TOKEN_DECIMALS[from]
    const parsed = amount.trim() === '' ? null : parseAmount(amount, decimals, from === 'NIPPIN' ? MAX_TOKEN : MAX_SOL)

    // the wallet of this render: a market that was read for another wallet (its balances) is not drawn
    const walletNow = useRef(''); walletNow.current = publicKey?.toBase58() ?? ''
    const load = useCallback(async () => {
        const who = publicKey ?? null
        const asked = who?.toBase58() ?? '', same = () => walletNow.current === asked
        try {
            // without a wallet the market is read for a placeholder user: the pools' state is the same, the balances zero
            const m = await swapMarket(who ?? PLACEHOLDER)
            if (same()) { setMarket(m); setMarketErr(false) }
        } catch { if (same()) { setMarket(null); setMarketErr(true) } }
        // the hour's mark: a read that failed is said — without it the price is compared with nothing
        try { setBurn(await burnState()); setMarkUnread(false) } catch { setBurn(null); setMarkUnread(true) }
        setTable(await tableState())
    }, [publicKey])

    useEffect(() => {
        load()
        const i = setInterval(load, 20_000)
        return () => clearInterval(i)
    }, [load])

    const inputsNow = parsed?.ok ? { pair, sell, raw: parsed.raw.toString(), slippageBps } : null
    const quoteMatches = swapQuoteIsFor(quote?.inputs, inputsNow)
    useEffect(() => { if (quote && !quoteMatches) setQuote(null) }, [quote, quoteMatches])
    // a quote goes when it is QUOTE_MAX_AGE_MS old — not while a transaction of this box is on its way (`quoteClock`)
    useEffect(() => quoteClock(quote !== null, quoteAt, tx.busy, () => { setQuote(null); setExpired(true) }), [quote, quoteAt, tx.busy])
    useEffect(() => { setExpired(false) }, [amount, pair, sell, slippageBps])

    function reset(next: { pair?: SwapPair; sell?: boolean }) {
        setQuote(null); setRefusal(null); tx.reset()
        if (next.pair !== undefined) setPair(next.pair)
        if (next.sell !== undefined) setSell(next.sell)
        setAmount('')
    }

    async function preview() {
        if (!parsed?.ok || !inputsNow) return
        const id = ++requestId.current
        setQuoting(true); setRefusal(null); setExpired(false)
        try {
            const m = await swapMarket(publicKey ?? PLACEHOLDER)   // fresh reserves for the quote
            if (id !== requestId.current) return
            setMarket(m); setMarketErr(false)
            const r = quoteSwap(m, { pair, sell, amountRaw: parsed.raw, slippageBps })
            if ('reason' in r) { setQuote(null); setRefusal(`swapRefused_${r.reason}`); return }
            setQuote(r); setQuoteAt(Date.now())
        } catch {
            if (id !== requestId.current) return
            setQuote(null); setRefusal('swapRefused_noMarket'); setMarketErr(true)
        } finally {
            if (id === requestId.current) setQuoting(false)
        }
    }

    async function go() {
        if (!publicKey || !market || !quote || !quoteMatches) return
        if (!quoteFresh(quoteAt, Date.now())) { setQuote(null); setExpired(true); return }   // an old quote is not sent
        // built inside the run: one at a time, a failed read reported; the quote's age looked at again when the build has returned
        const r = await tx.run({ jito, build: () => builtWhileFresh(() => buildSwap(market, publicKey, quote), () => quoteFresh(quoteAt, Date.now())) })
        if (r) { setAmount(''); setQuote(null); void load() }
    }

    const fmt = (raw: BN, token: Token, max = token === 'NIPPIN' ? 2 : 6) => num(Number(raw.toString()) / 10 ** TOKEN_DECIMALS[token], max)
    const out = (raw: BN) => num(lessJitoTip(Number(raw.toString()) / 10 ** TOKEN_DECIMALS[to], { unit: to, jito }), to === 'NIPPIN' ? 2 : 6)
    // the guaranteed minimum: cut to the digits shown, never rounded up (`floorShown`)
    const outAtLeast = (raw: BN) => num(floorShown(lessJitoTip(Number(raw.toString()) / 10 ** TOKEN_DECIMALS[to], { unit: to, jito }), to === 'NIPPIN' ? 2 : 6), to === 'NIPPIN' ? 2 : 6)
    const mark = markDeviation(burn)
    const needsTable = quote?.hops === 2 && table !== null && table !== 'ok'
    const held = market?.balances[from]
    const done = tx.status.state === 'done'

    return (
        <div className="card" data-testid="nippin-swap">
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                {SWAP_PAIRS.map(p => (
                    <button key={p} className={p === pair ? '' : 'ghost'} style={{ padding: '4px 12px', fontSize: 13 }} aria-pressed={p === pair} disabled={tx.busy} onClick={() => reset({ pair: p })}>
                        {pairTokens(p).join(' – ')}
                    </button>
                ))}
            </div>
            <div className="row" style={{ marginBottom: 4 }}>
                <button className={sell ? 'ghost' : ''} style={{ flex: 1 }} onClick={() => reset({ sell: false })} disabled={tx.busy} aria-pressed={!sell}>{t('swapDirection', { from: b, to: a })}</button>
                <button className={sell ? 'sell' : 'ghost'} style={{ flex: 1 }} onClick={() => reset({ sell: true })} disabled={tx.busy} aria-pressed={sell}>{t('swapDirection', { from: a, to: b })}</button>
            </div>

            <label>{t('amountIn', { unit: from })}</label>
            <input aria-label={t('amountIn', { unit: from })} value={amount} inputMode="decimal" placeholder="0.0"
                onChange={e => { setAmount(e.target.value); setRefusal(null); if (done) tx.reset() }}
                onBlur={preview} />
            {publicKey && held && (
                <div className="hint">
                    {t('swapYouHold', { amount: fmt(held, from), unit: from })}
                    {held.gtn(0) && from !== 'SOL' && <> · <button className="ghost" style={{ padding: '0 8px', fontSize: 12 }} onClick={() => { setAmount(String(Number(held.toString()) / 10 ** decimals)); setRefusal(null) }}>{t('swapMax')}</button></>}
                </div>
            )}

            <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
                <span className="hint" style={{ margin: 0 }}>{t('tradeSlippage')}</span>
                {TRADE_SLIPPAGE_OPTIONS_BPS.map(bps => (
                    <button key={bps} className={bps === slippageBps ? '' : 'ghost'} style={{ padding: '2px 10px', fontSize: 13 }} aria-pressed={bps === slippageBps} onClick={() => setSlippageBps(bps)}>
                        {bps / 100}%
                    </button>
                ))}
            </div>
            <label className="row" style={{ gap: 8, alignItems: 'center', marginTop: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={jito} onChange={e => setJito(e.target.checked)} style={{ width: 'auto' }} />
                <span className="hint" style={{ margin: 0 }}>{t('tradeJito')}</span>
            </label>

            {parsed && !parsed.ok && <div className="hint err">{t(parsed.error, parsed.params)}</div>}
            {marketErr && <div className="notice err" style={{ margin: '14px 0' }}>{t('swapRefused_noMarket')}</div>}
            {expired && !quote && !refusal && <div className="hint" role="status" data-testid="quote-expired">{t('quoteExpired')}</div>}
            {refusal && !marketErr && <div className="notice err" role="alert" style={{ margin: '14px 0' }}>{t(refusal)}</div>}

            {mark?.warn && (pair !== 'SOL_USDC') && (
                <div className="notice warn" style={{ margin: '14px 0' }} data-testid="mark-warning">
                    {t(mark.bps > 0 ? 'swapMarkAbove' : 'swapMarkBelow', { pct: (Math.abs(mark.bps) / 100).toFixed(1), threshold: MARK_WARNING_BPS / 100, minutes: mark.coverage })}
                </div>
            )}

            {/* an hour with no recorded minute: the warning above has nothing to compare the pool with, and says so */}
            {markUnrecorded(burn) && (pair !== 'SOL_USDC') && (
                <div className="notice" style={{ margin: '14px 0' }} data-testid="mark-none">{t('swapMarkNone')}</div>
            )}
            {markUnread && (pair !== 'SOL_USDC') && (
                <div className="notice" style={{ margin: '14px 0' }} data-testid="mark-unread">{t('swapMarkUnread')}</div>
            )}

            {quote && quoteMatches && (
                <div className="notice" style={{ margin: '14px 0' }} role="status" data-testid="swap-quote">
                    {/* with Jito ticked the tip leaves beside the swap: where SOL comes out both figures are less by it (lib/handover.ts) */}
                    {t('youReceive')} <strong className="mono">{out(quote.amountOut)}</strong> {to}
                    {!quote.minOut.eq(quote.amountOut) && <div className="hint">{t('minKeep', { min: outAtLeast(quote.minOut), unit: to, slippage: slippageBps / 100 })}</div>}
                    {quote.minOut.eq(quote.amountOut) && quote.hops === 2 && <div className="hint">{t('swapExactOut')}</div>}
                    {quote.hops === 2 && quote.inputs.sell && <div className="hint">{t('swapSolLeftover')}</div>}
                    {/* with Jito ticked the tip leaves the same wallet: where SOL is paid in it is in the figure (lib/handover.ts) */}
                    {quote.maxIn && quote.maxIn.gt(quote.amountIn) && <div className="hint">{t('swapMaxIn', { max: fmt(plusJitoTip(quote.maxIn, { unit: from, jito }), from), unit: from, slippage: slippageBps / 100 })}</div>}
                    {quote.priceImpactBps >= 100 && <div className="hint warn">{t('priceImpact', { pct: (quote.priceImpactBps / 100).toFixed(2) })}</div>}
                    {quote.hops === 2 && <div className="hint">{t('swapTwoHops')}</div>}
                    {needsTable && <div className="hint err">{table === 'none' ? t('swapNeedsTable') : t('swapTableUnread')}</div>}
                </div>
            )}
            <TxStatusLine status={tx.status} doneText={t('swapDone')} jitoOffered={!jito} />

            <div className="row" style={{ marginTop: 14 }}>
                {!(quote && quoteMatches)
                    ? <button onClick={preview} disabled={!parsed?.ok || quoting} style={{ flex: 1 }}>{quoting ? t('loading') : t('calcPrice')}</button>
                    : <button onClick={go} disabled={!publicKey || tx.busy || needsTable} className={sell ? 'sell' : ''} style={{ flex: 1 }}>
                        {tx.busy ? t('stepSending') : !publicKey ? t('btnConnectFirst') : t('swapGo', { from, to })}
                    </button>}
            </div>
        </div>
    )
}

/** A key with no token accounts of its own — the market reads the same pools for it, and its balances read as zero. */
const PLACEHOLDER = PublicKey.default
