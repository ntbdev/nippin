'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import BN from 'bn.js'
import { quoteSwap, forgetVaultAccounts, tradeBalances, TooLargeBuy, type FoundPool, type TradeBalances } from '@/lib/dbc'
import { impactWorthSaying, quoteDammSwap, type DammPool, type DammQuote } from '@/lib/damm'
import { tradeIxsFor, buyLeaves, largestBuyWithin, lessJitoTip, tradeQuoteIsFor, type TradeQuote } from '@/lib/handover'
import { parseAmount, rawToText, MAX_SOL, MAX_TOKEN } from '@/lib/amount'
import { DEFAULT_SLIPPAGE_BPS, TRADE_SLIPPAGE_OPTIONS_BPS, TOKEN_DECIMALS } from '@/lib/constants'
import { useTx } from '@/lib/useTx'
import { useT, useNum, rawTexts } from '@/lib/i18n'
import { quoteClock, quoteFresh, builtWhileFresh } from '@/lib/quoteAge'
import { burnState, rebateOpen } from '@/lib/burn'
import { belowShown, floorShown } from '@/lib/prices'
import TxStatusLine from './TxStatus'

type AnyQuote = TradeQuote

/**
 * The trade box — the curve while the token is on it, the DAMM v2 pool
 * after it graduated (graduated tokens are traded in the app), one box
 * for both.
 *
 * THE QUOTE CARRIES ITS INPUTS. Every quote records the pool, the raw
 * amount, the side and the slippage it was computed for; the button sends
 * only when they match what is on the screen, and a quote that arrives
 * for inputs no longer shown is dropped.
 *
 * NO FEE BREAKDOWN in the box: the preview shows the net figures; on a
 * sell, what the trader KEEPS after the app fee, expected and guaranteed.
 *
 * Sending goes through lib/tx.ts: one v0 transaction, simulated first,
 * the wallet broadcasting, confirmation by polling — "Bought." appears
 * only once the chain confirmed. The claim of the pool's partner fee into
 * the burn vault, the NIPPIN recording, the rebate out of the pot (with the
 * trader's NIPPIN account where it is missing) and the registry's touch
 * ride along, optional.
 *
 * WHAT THE WALLET HOLDS stands under the amount field, as in the NIPPIN
 * swap box: of what the amount is typed in — the pool's quote on a buy,
 * the token on a sell — one line that turns with the two buttons. "max"
 * beside it writes the whole of it into the field, where it is a token:
 * a sell, and a buy on a USDC pool (there the largest amount whose app
 * share on top still fits, `largestBuyWithin`). A buy paid in SOL has no
 * "max": the network's fee and the rent of a new account leave the same
 * wallet. A balance that could not be read prints no line.
 */
export default function BuySell({ found, damm, symbol, alike, unitAlike }: { found: FoundPool; damm: DammPool | null; symbol?: string; alike?: boolean; unitAlike?: string | null }) {
    const { publicKey } = useWallet()
    const { t } = useT()
    const num = useNum()
    const tx = useTx()
    const q = found.quote

    const [sell, setSell] = useState(false)
    const [amount, setAmount] = useState('')
    const [quote, setQuote] = useState<AnyQuote | null>(null)
    const [quoteAt, setQuoteAt] = useState(0)   // when the quote was taken — a quote ages (lib/quoteAge.ts)
    const [expired, setExpired] = useState(false)   // the quote went because of its age — said, until the inputs change or a new one is asked
    const [quoting, setQuoting] = useState(false)
    const [quoteErr, setQuoteErr] = useState<string | null>(null)
    // what the curve still takes, when a buy was refused as too large — the one amount that completes it
    const [left, setLeft] = useState<BN | null>(null)
    const [slippageBps, setSlippageBps] = useState<number>(DEFAULT_SLIPPAGE_BPS)
    const [jito, setJito] = useState(false)
    // every quote request gets a number; only the latest may land
    const requestId = useRef(0)
    // The light beside the buttons — whether the next trade gets its rebate out of the pot
    // (green "rebate on" with the pot's balance, red "pot closed" whichever the reason)
    // …and what that rebate is paid at, when it is less than the live price (`rebateShare`)
    const [pot, setPot] = useState<{ open: boolean; balance: number | null; share: number | null } | null>(null)
    useEffect(() => {
        let alive = true
        const load = () => burnState().then(s => { if (alive && s) setPot({ open: rebateOpen(s), balance: s.pot, share: s.rebateShare }) }).catch(() => undefined)
        load()
        const i = setInterval(load, 20_000)
        return () => { alive = false; clearInterval(i) }
    }, [])
    // What the connected wallet holds of the two sides (`tradeBalances`: one request) — read on connecting, every twenty
    // seconds and after a trade. A reading asked for another wallet than this render's is not drawn; a failed one clears
    // the line (unknown is not printed as an amount).
    const [held, setHeld] = useState<TradeBalances | null>(null)
    // the page hands in a freshly read `found` now and then: the reading follows the POOL and the WALLET, not the object
    const foundNow = useRef(found); foundNow.current = found
    const poolKey = found.address.toBase58()
    const askedNow = useRef(''); askedNow.current = `${publicKey?.toBase58() ?? ''} ${poolKey}`
    const loadHeld = useCallback(async () => {
        const who = publicKey ?? null
        const asked = `${who?.toBase58() ?? ''} ${poolKey}`, same = () => askedNow.current === asked
        if (!who) { setHeld(null); return }
        try { const h = await tradeBalances(who, foundNow.current); if (same()) setHeld(h) } catch { if (same()) setHeld(null) }
    }, [publicKey, poolKey])
    useEffect(() => {
        setHeld(null)   // another wallet or another pool: the line goes until its own reading is there
        void loadHeld()
        const i = setInterval(() => { void loadHeld() }, 20_000)
        return () => clearInterval(i)
    }, [loadHeld])

    const venue: 'curve' | 'damm' = found.row.isMigrated ? 'damm' : 'curve'
    const decimals = sell ? TOKEN_DECIMALS : q.decimals
    const parsed = amount.trim() === '' ? null : parseAmount(amount, decimals, sell ? MAX_TOKEN : MAX_SOL)

    /** The inputs as they stand; a quote is valid only while it matches them. */
    const inputsNow = parsed?.ok ? { pool: (venue === 'damm' ? damm?.address.toBase58() : found.address.toBase58()) ?? '', raw: parsed.raw.toString(), sell, slippageBps } : null
    const quoteMatches = tradeQuoteIsFor(quote?.inputs, inputsNow)

    // A stale quote is not shown: the moment the inputs change it goes.
    useEffect(() => { if (quote && !quoteMatches) setQuote(null) }, [quote, quoteMatches])
    // …and after QUOTE_MAX_AGE_MS it goes the same way: its minimum is that of the moment it was taken. Not while a
    // transaction of this box is on its way: the wallet is open over the box then (`quoteClock`)
    useEffect(() => quoteClock(quote !== null, quoteAt, tx.busy, () => { setQuote(null); setExpired(true) }), [quote, quoteAt, tx.busy])
    useEffect(() => { setExpired(false) }, [amount, sell, slippageBps])

    function reset(next?: boolean) {
        setQuote(null); setQuoteErr(null); setExpired(false); tx.reset()
        if (next !== undefined) { setSell(next); setAmount('') }
    }

    async function preview() {
        if (!parsed || !parsed.ok || !inputsNow) return
        const id = ++requestId.current
        setQuoting(true); setQuoteErr(null); setExpired(false)
        try {
            let r: AnyQuote
            if (venue === 'damm') {
                if (!damm) throw new Error('poolNotFound')
                r = { ...(await quoteDammSwap({ damm, quote: q, amountInRaw: parsed.raw, sell, slippageBps })), venue: 'damm' }
            } else {
                r = { ...(await quoteSwap({ found, amountInRaw: parsed.raw, sell, slippageBps })), venue: 'curve' }
            }
            // dropped when another request started since, or the inputs moved on
            if (id !== requestId.current) return
            setQuote(r); setQuoteAt(Date.now())
        } catch (e: unknown) {
            if (id !== requestId.current) return
            setQuote(null)
            // a key from the quote (slippage, pool completed, …) or, for anything else, one sentence — never the raw string
            const m = e instanceof Error ? e.message : String(e)
            const figure = e instanceof TooLargeBuy ? e.maxRaw : null
            setLeft(figure)
            // a key is a word the dictionary knows; any other one-word message ("Timeout") is not printed as it stands
            setQuoteErr(figure ? 'swapTooLargeBuyLeft' : /^[a-zA-Z]+$/.test(m) && rawTexts(m) !== '\u0001' ? m : 'quoteFailed')
        } finally {
            if (id === requestId.current) setQuoting(false)
        }
    }

    async function go() {
        if (!publicKey || !quote || !quoteMatches || !parsed?.ok) return
        if (!quoteFresh(quoteAt, Date.now())) { setQuote(null); setExpired(true); return }   // an old quote is not sent
        if (quote.venue === 'damm' && !damm) return
        // the instructions are built INSIDE the run, and the quote's age is looked at once more when the build has returned:
        // the builders read the chain for seconds, and the minimum the trade carries is the quote's (`quoteStale`:
        // nothing is simulated or signed)
        const r = await tx.run({
            jito,
            // the amount and the minimum are the quote's own, handed over in lib/handover.ts
            build: () => builtWhileFresh(() => tradeIxsFor({ found, damm, owner: publicKey, quote, rebate: pot?.open === true }), () => quoteFresh(quoteAt, Date.now())),
        })
        if (r) {
            forgetVaultAccounts(); setAmount(''); setQuote(null); void loadHeld()
            // (the trader's NIPPIN account: its idempotent creation rides with every reward — nothing to remember,
            // nothing that can be stale; `lib/burn.ts rewardRide`)
        }
    }

    // a stranger's token whose ticker reads as a unit this box pays in ("USDC", "SOL") is never named by its ticker here; its
    // amount reads "tokens"
    const tokenUnit = unitAlike ? t('unitTokens') : (symbol || t('unitTokens'))
    const unitIn = sell ? tokenUnit : q.symbol
    const unitOut = sell ? q.symbol : tokenUnit
    const done = tx.status.state === 'done'
    // What leaves the wallet on a buy: the app's share is its own transfer ON TOP of the typed amount — 1.0045 SOL for a
    // typed 1. The sum, to the unit; no fee line. With "Send through Jito" ticked the tip is a transfer in the same
    // transaction — in the sum on a SOL pool, named beside it on a USDC pool (lib/handover.ts)
    const leaves = !sell && quote && quoteMatches && (!quote.appFeeRaw.isZero() || jito) ? buyLeaves({ amountRaw: new BN(quote.inputs.raw), appFeeRaw: quote.appFeeRaw, quoteKey: q.key, jito }) : null
    // an amount that is something is never written as nothing
    const least = (v: number, max = 6) => belowShown(v, max) ? `< ${num(10 ** -max, max)}` : num(v, max)
    // …and a guaranteed minimum is cut to the digits shown, never rounded up (`floorShown`)
    const atLeast = (v: number, max = 6) => v > 0 && v < 10 ** -max ? `< ${num(10 ** -max, max)}` : num(floorShown(v, max), max)
    // the balance of what the amount is typed in, and what "max" writes: all of the token on a sell, the largest buy that
    // fits with the app's share on a USDC pool, nothing on a SOL pool (no "max" there)
    const heldIn = held ? (sell ? held.token : held.quote) : null
    const maxIn = heldIn && heldIn.gtn(0) ? (sell ? heldIn : q.key === 'SOL' ? null : largestBuyWithin(heldIn)) : null

    return (
        <div className="card" data-testid="trade-box">
            <div className="row" style={{ marginBottom: 4 }}>
                <button className={sell ? 'ghost' : ''} style={{ flex: 1 }} onClick={() => reset(false)} disabled={tx.busy} aria-pressed={!sell}>{t('buy')}</button>
                <button className={sell ? 'sell' : 'ghost'} style={{ flex: 1 }} onClick={() => reset(true)} disabled={tx.busy} aria-pressed={sell}>{t('sell')}</button>
            </div>
            {/* the amounts below are named in the token's own ticker: a stranger's "NIPPIN" is said to be one */}
            {alike && <div className="hint warn" data-testid="not-nippin-box">{t('notNippin')}</div>}
            {unitAlike && <div className="hint warn" data-testid="not-unit-box">{t('notUnit', { unit: unitAlike })}</div>}
            {pot && (
                <div style={{ margin: '6px 0 2px' }}>
                    <span className={`lamp ${pot.open ? 'on' : 'off'}`} data-testid="pot-lamp"><i aria-hidden="true" />
                        <strong>{!pot.open ? t('rebateClosed') : pot.share !== null && pot.share < 100 ? t('rebateOnShare', { n: num(pot.balance ?? 0, 0), p: pot.share }) : t('rebateOn', { n: num(pot.balance ?? 0, 0) })}</strong>
                    </span>
                </div>
            )}
            {venue === 'damm' && <div className="hint" style={{ marginBottom: 6 }}>{t('tradeInDamm')}</div>}

            <label>{t('amountIn', { unit: unitIn })}</label>
            <input aria-label={t('amountIn', { unit: unitIn })} value={amount} inputMode="decimal" placeholder="0.0"
                onChange={e => { setAmount(e.target.value); setQuoteErr(null); if (done) tx.reset() }}
                onBlur={preview} />
            {publicKey && heldIn && (
                <div className="hint" data-testid="trade-held">
                    {t('swapYouHold', { amount: heldIn.isZero() ? num(0, 0) : least(Number(heldIn.toString()) / 10 ** decimals, sell ? 2 : 6), unit: unitIn })}
                    {/* the figure goes into the field digit for digit */}
                    {maxIn && maxIn.gtn(0) && <> · <button className="ghost" data-testid="trade-max" style={{ padding: '0 8px', fontSize: 12 }} onClick={() => { setAmount(rawToText(maxIn, decimals)); setQuoteErr(null); if (done) tx.reset() }}>{t('swapMax')}</button></>}
                </div>
            )}

            <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
                <span className="hint" style={{ margin: 0 }}>{t('tradeSlippage')}</span>
                {TRADE_SLIPPAGE_OPTIONS_BPS.map(bps => (
                    <button key={bps} className={bps === slippageBps ? '' : 'ghost'} style={{ padding: '2px 10px', fontSize: 13 }}
                        aria-pressed={bps === slippageBps} onClick={() => { setSlippageBps(bps) }}>
                        {bps / 100}%
                    </button>
                ))}
            </div>

            {/* Jito, optional: the signed transaction goes to the block engine
                instead of the public mempool, with a small tip; ordinary
                sending is the default and the fallback. */}
            <label className="row" style={{ gap: 8, alignItems: 'center', marginTop: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={jito} onChange={e => setJito(e.target.checked)} style={{ width: 'auto' }} />
                <span className="hint" style={{ margin: 0 }}>{t('tradeJito')}</span>
            </label>

            {parsed && !parsed.ok && <div className="hint err">{t(parsed.error, parsed.params)}</div>}
            {parsed && parsed.ok && parsed.truncated && (
                <div className="hint">{t('decimalsNote', { unit: unitIn, decimals, value: parsed.text })}</div>
            )}
            {expired && !quote && !quoteErr && <div className="hint" role="status" data-testid="quote-expired">{t('quoteExpired')}</div>}
            {quoteErr && (
                <div className="notice err" role="alert" style={{ margin: '14px 0' }}>
                    {quoteErr === 'swapTooLargeBuyLeft' && left ? t(quoteErr, { max: rawToText(left, q.decimals), unit: q.symbol }) : t(quoteErr)}
                    {quoteErr === 'swapTooLargeBuyLeft' && left && (
                        <div style={{ marginTop: 8 }}>
                            {/* the figure goes into the field digit for digit: the curve takes exactly this much and not one unit more */}
                            <button className="ghost" data-testid="buy-what-is-left" onClick={() => { setAmount(rawToText(left, q.decimals)); setQuoteErr(null); if (done) tx.reset() }}>{t('swapBuyWhatIsLeft')}</button>
                        </div>
                    )}
                </div>
            )}

            {quote && quoteMatches && (
                <div className="notice" style={{ margin: '14px 0' }} role="status" data-testid="trade-quote">
                    {sell ? (
                        <>
                            {/* with Jito ticked the tip leaves beside the sell: on a SOL pool both figures are less by it (lib/handover.ts) */}
                            {t('youKeep')} <strong className="mono">{least(lessJitoTip(quote.netOut ?? quote.amountOut, { unit: q.key, jito }))}</strong> {unitOut}
                            <div className="hint">{t('minKeep', { min: atLeast(lessJitoTip(quote.minNetOut ?? 0, { unit: q.key, jito })), unit: unitOut, slippage: slippageBps / 100 })}</div>
                            {/* what a sell keeps is said like what a buy takes: the network's own fee and the rent of a new account leave the same wallet */}
                            <div className="hint" data-testid="sell-less-fees">{t('sellLessFees')}</div>
                        </>
                    ) : (
                        <>
                            {t('youReceive')} <strong className="mono">{least(quote.amountOut)}</strong> {unitOut}
                            <div className="hint">{t('minGuaranteed', { min: atLeast(Number(quote.minimumAmountOut.toString()) / 10 ** TOKEN_DECIMALS), unit: unitOut, slippage: slippageBps / 100 })}</div>
                            {leaves && <div className="hint" data-testid="trade-leaves">{leaves.tipLamports === null
                                ? t('tradeLeavesWallet', { total: rawToText(leaves.totalRaw, q.decimals), unit: q.symbol })
                                : t('tradeLeavesWalletTip', { total: rawToText(leaves.totalRaw, q.decimals), unit: q.symbol, tip: rawToText(new BN(leaves.tipLamports), 9) })}</div>}
                        </>
                    )}
                    {quote.venue === 'damm' && impactWorthSaying((quote as DammQuote).priceImpactPct, quote.minimumAmountOut) && (
                        <div className="hint warn">{t('priceImpact', { pct: (quote as DammQuote).priceImpactPct.toFixed(2) })}</div>
                    )}
                </div>
            )}

            <TxStatusLine status={tx.status} doneText={sell ? t('sold') : t('bought')} jitoOffered={!jito} />

            <div className="row" style={{ marginTop: 14 }}>
                {!(quote && quoteMatches)
                    ? <button onClick={preview} disabled={!parsed?.ok || quoting} style={{ flex: 1 }}>{quoting ? t('loading') : t('calcPrice')}</button>
                    : <button onClick={go} disabled={!publicKey || tx.busy} className={sell ? 'sell' : ''} style={{ flex: 1 }}>
                        {tx.busy ? t('stepSending') : !publicKey ? t('btnConnectFirst') : sell ? t('sell') : t('buy')}
                    </button>}
            </div>
        </div>
    )
}
