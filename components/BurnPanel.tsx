'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import BN from 'bn.js'
import {
    burnState, amountOf,
    ataOf, vaultExplorerUrl, mintExplorerUrl, floorForSpend, spendForDelivery,
    maxNow, effectiveDiscountBps, discountNow, pricingInputs, allowanceOf, allowanceBaseUpdate, priceFloorChecked,
    NIPPIN_MINT, TOKEN_2022_PROGRAM,
    NIPPIN_DECIMALS, USDC_DECIMALS,
    MIN_BURN_LAMPORTS, MIN_BURN_USDC,
    BURN_SLIPPAGE_OPTIONS_PCT, BURN_SLIPPAGE_DEFAULT_PCT,
    type BurnState,
} from '@/lib/burn'
import { connection } from '@/lib/constants'
import { burnCarried, burnIxsFor } from '@/lib/handover'
import { burnStatus } from '@/lib/burnStatus'
import { parseAmount, rawToFloat, MAX_TOKEN } from '@/lib/amount'
import { useTx } from '@/lib/useTx'
import { useT, useNum } from '@/lib/i18n'
import TxStatusLine from './TxStatus'

type Side = 'sol' | 'usdc'

/**
 * The buy-and-burn, in public.
 *
 * What the panel shows is read off the chain, never asserted: what is
 * waiting in the vault, what has been burned, what the hour allows.
 *
 * THE BURN CLAIMS NOTHING: the fees arrive in the vault with every trade,
 * carried by the traders' own transactions. A burn is an exchange of
 * NIPPIN against what the vault holds, at the pool's rate held up by the
 * hour's mark, less a discount that ramps with the time a burn has been
 * possible (1% a minute to 5%, then 0.15% a minute to 50%) — and the
 * program destroys the NIPPIN in the same transaction. Anyone may press;
 * nothing is owned.
 *
 * THE AMOUNT IS EXPLICIT: the caller names NIPPIN, the panel inverts the
 * program's pricing to the quote that asks for that much
 * (`spendForDelivery`) and sends exactly that spend. Two bounds move
 * with the price and the hour: the minimum burn, and "MAX NOW" — the
 * least of the vault's balance and what the hourly allowance has left
 * (2% of a damped base per rolling hour; `docs/program.md`).
 *
 * THE DISCOUNT SHOWN is the one a burn gets against the POOL'S PRICE
 * NOW (`discountNow`, at the burn's minimum size): the ramp's figure
 * less what the hour's mark costs, with its sign. In a rising hour the
 * mark is above the current reading and the caller keeps less than the
 * ramp says, or pays more than market. The ramp's figure stands under
 * it, named.
 *
 * SLIPPAGE, THE CALLER'S OWN: the previewed floor plus one to five per
 * cent is the cap the transaction carries; the program refuses above it
 * and nothing moves. The payout is exact.
 *
 * "Done" appears only once the chain confirmed.
 *
 * WHAT A SIDE SHOWS STAYS: the amount field, "max now", the slippage and
 * the button stand under each heading whatever the state. While the burn
 * is closed, or this side cannot be burned (its reference too thin, too
 * little waiting, the pool unpriceable, the hour's allowance used up), the
 * button and "max now" are greyed out, the button says "Burn: closed", and
 * the side's own sentence stands under the field. Why the burn as a whole
 * is closed is said once, beside the light at the top.
 */
export default function BurnPanel() {
    const { publicKey } = useWallet()
    const { t } = useT()
    const num = useNum()
    const tx = useTx()

    const [state, setState] = useState<BurnState | null>(null)
    const [unreadable, setUnreadable] = useState(false)
    const [loaded, setLoaded] = useState(false)
    const [held, setHeld] = useState<BN | null>(null)
    const [nippinSol, setNippinSol] = useState('')
    const [nippinUsdc, setNippinUsdc] = useState('')
    // A field the caller typed into is theirs; an untouched one follows "max now"
    // as the state refreshes.
    const [touched, setTouched] = useState<{ sol: boolean; usdc: boolean }>({ sol: false, usdc: false })
    const [slippagePct, setSlippagePct] = useState<number>(BURN_SLIPPAGE_DEFAULT_PCT)
    const [active, setActive] = useState<Side | null>(null)
    const [lastSide, setLastSide] = useState<Side>('sol')   // the currency of the last press, for the done line

    // the wallet of this render: a balance that was read for another wallet is not drawn
    const walletNow = useRef(''); walletNow.current = publicKey?.toBase58() ?? ''
    const load = useCallback(async () => {
        // A read the chain did not answer is "unknown", not "not deployed" and not zeros.
        try { setState(await burnState()); setUnreadable(false) } catch { setState(null); setUnreadable(true) }
        setLoaded(true)
        const who = publicKey?.toBase58() ?? '', same = () => walletNow.current === who
        if (!publicKey) { if (same()) setHeld(null); return }
        try { const h = await amountOf(connection, ataOf(publicKey, NIPPIN_MINT, TOKEN_2022_PROGRAM)); if (same()) setHeld(h ?? new BN(0)) } catch { if (same()) setHeld(null) }
    }, [publicKey])

    useEffect(() => {
        load()
        const i = setInterval(load, 20_000)
        return () => clearInterval(i)
    }, [load])

    // Fill each untouched field with "max now" in NIPPIN.
    useEffect(() => {
        if (!state) return
        const fill = (side: Side) => {
            const b = bounds(state, side)
            return b?.max ? String(b.max.floor.toNumber() / 10 ** NIPPIN_DECIMALS) : null
        }
        if (!touched.sol) { const v = fill('sol'); if (v) setNippinSol(v) }
        if (!touched.usdc) { const v = fill('usdc'); if (v) setNippinUsdc(v) }
    }, [state, touched])

    if (!loaded) return <p className="sub">{t('loading')}</p>
    if (!state) {
        return (
            <section>
                <p className="sub">{t(unreadable ? 'burnUnreadable' : 'burnNotDeployed')}</p>
            </section>
        )
    }

    const status = burnStatus(state, unreadable)

    /** The two ends of what one side can burn right now, in NIPPIN: the floor at the minimum spend and at "max now". */
    function bounds(s: BurnState, side: Side) {
        const p = pricingInputs(s)
        if (!p) return null
        const minSpend = side === 'sol' ? MIN_BURN_LAMPORTS : MIN_BURN_USDC
        const maxSpend = maxNow(side, s)
        const min = floorForSpend(side, minSpend, p)
        if (!min) return null
        const max = maxSpend.gte(minSpend) ? floorForSpend(side, maxSpend, p) : null
        return { minSpend, maxSpend, min, max }
    }

    /** What the hour allows in all, in lamports; null when the hour cannot be priced. */
    function hour(s: BurnState) {
        if (!s.allowance || !s.historyRaw || !s.poolQuoteRaw || !s.poolNippinRaw || !s.history) return null
        const priced = priceFloorChecked(s.historyRaw, s.history.nowUnix, s.poolQuoteRaw, s.poolNippinRaw, MIN_BURN_LAMPORTS, s.ramp?.discountBps ?? 0)
        if (!priced || priced.thin) return null
        const { base } = allowanceBaseUpdate(s.allowance, s.history.nowUnix, priced.minQuote)
        return { allowance: allowanceOf(base) }
    }

    /** What one side offers for the NIPPIN typed into it. */
    function offer(s: BurnState, side: Side) {
        const text = side === 'sol' ? nippinSol : nippinUsdc
        const none = { floor: null, spend: null, cap: null, effectiveBps: null }
        const p = pricingInputs(s)
        const b = bounds(s, side)
        if (!p || !b) return { reason: 'noPool' as const, ...none }
        const parsed = parseAmount(text, NIPPIN_DECIMALS, MAX_TOKEN)
        // An empty field says nothing; a number above the parser's maximum is "too much"; any other refusal is the parser's own sentence.
        if (!parsed.ok) return parsed.error === 'amountEmpty' ? { reason: 'empty' as const, ...none }
            : parsed.error === 'amountAboveMaximum' ? { reason: 'tooBig' as const, ...none }
            : { reason: 'amount' as const, error: parsed.error, params: parsed.params, ...none }
        const r = spendForDelivery(side, parsed.raw, p, b.minSpend, b.maxSpend)
        if (r === null) return { reason: (side === 'usdc' ? 'noRef' : 'noPool') as 'noRef' | 'noPool', ...none }
        if (r === 'tooSmall') return { reason: 'tooSmall' as const, ...none }
        if (r === 'tooBig') return { reason: 'tooBig' as const, ...none }
        // the effective discount: against the current reading, in lamports terms
        const lamports = side === 'sol' ? r.spend : floorForSpend(side, r.spend, p)?.lamports ?? r.spend
        const effectiveBps = effectiveDiscountBps(lamports, p, r.floor)
        return { reason: null, ...burnCarried(r, slippagePct), effectiveBps }
    }

    async function press(side: Side) {
        if (!publicKey || !state) return
        const o = offer(state, side)
        if (o.reason || !o.floor || !o.spend || !o.cap) return
        setActive(side)
        try {
            // the payout and the cap are the offer's own, handed over in lib/handover.ts
            const r = await tx.run({ instructions: burnIxsFor(side, { caller: publicKey, offer: { spend: o.spend, cap: o.cap }, state }) })
            if (r) { setTouched({ sol: false, usdc: false }); setLastSide(side) }
            await load()
        } finally {
            setActive(null)
        }
    }

    const s = state
    const nip = (v: BN) => num(v.toNumber() / 10 ** NIPPIN_DECIMALS, 2)
    const quo = (side: Side, v: BN) => num(v.toNumber() / 10 ** (side === 'sol' ? 9 : USDC_DECIMALS), side === 'sol' ? 6 : 2)
    const pct = (bps: number) => String(Number((bps / 100).toFixed(2)))
    const now = s ? discountNow(s) : null

    const sideBlock = (side: Side) => {
        const sol = side === 'sol'
        const symbol = sol ? 'SOL' : 'USDC'
        const inVault = sol ? s.waitingRaw : s.waitingUsdcRaw
        const min = sol ? MIN_BURN_LAMPORTS : MIN_BURN_USDC
        const minText = String(min.toNumber() / (sol ? 1e9 : 1e6))   // the program's minimum, in whole units
        const b = bounds(s, side)
        const h = hour(s)
        // Why this side cannot be burned right now, in the order the panel has always looked: the side's own sentence, or
        // none where the burn as a whole is closed (the light at the top has that reason). `blocked` greys the button.
        const why = !sol && !s.refOk ? t('burnRefTooThin')
            : !status.open ? null
            : inVault.lt(min) ? t('burnTooLittle', { have: quo(side, inVault), min: minText, symbol })
            : !b || !h ? t('burnPoolTooThin')
            : !b.max ? t('burnAllowanceUsedUp', { allowance: quo(side, side === 'sol' ? h.allowance : usdcOf(s, h.allowance)), symbol })
            : null
        const blocked = why !== null || !status.open || !b || !b.max
        const field = (
            <>
                <label>{t('burnAmountLabel')}</label>
                <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                    <input aria-label={t('burnAmountLabel')} value={sol ? nippinSol : nippinUsdc} inputMode="decimal" style={{ flex: 1 }}
                        onChange={e => { (sol ? setNippinSol : setNippinUsdc)(e.target.value); setTouched(x => ({ ...x, [side]: true })) }} />
                    <button className="ghost" disabled={blocked} data-testid={`burn-max-${side}`}
                        onClick={() => { if (!b?.max) return; (sol ? setNippinSol : setNippinUsdc)(String(b.max.floor.toNumber() / 10 ** NIPPIN_DECIMALS)); setTouched(x => ({ ...x, [side]: false })) }}>
                        {t('burnMaxNow')}
                    </button>
                </div>
                {/* the button's label is the deal, the tile above is the discount, the terms have the rules; under the field
                    stands the input's feedback (too small, too big, not enough NIPPIN) — or why this side is shut */}
                <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="sub" style={{ fontSize: 13 }}>{t('burnSlippage')}</span>
                    {BURN_SLIPPAGE_OPTIONS_PCT.map(p => (
                        <button key={p} className={p === slippagePct ? '' : 'ghost'} style={{ padding: '2px 10px', fontSize: 13 }} onClick={() => setSlippagePct(p)} aria-pressed={p === slippagePct}>{p}%</button>
                    ))}
                </div>
            </>
        )
        if (blocked || !b || !b.max) {
            return (
                <>
                    {field}
                    {why && <p className="sub" data-testid={`burn-why-${side}`}>{why}</p>}
                    <div className="row" style={{ gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
                        <button disabled data-testid={`burn-${side}`} data-closed="">{t('burnClosed')}</button>
                    </div>
                </>
            )
        }
        const o = offer(s, side)
        const enough = held !== null && o.cap !== null && held.gte(o.cap)
        return (
            <>
                {field}

                {o.reason === 'empty' ? null
                    : o.reason === 'amount' ? <p className="sub">{t(o.error, o.params)}</p>
                    : o.reason === 'tooSmall' ? <p className="sub">{t('burnAmountTooSmall', { min: nip(b.min.floor), quote: quo(side, b.minSpend), symbol })}</p>
                    : o.reason === 'tooBig' ? <p className="sub">{t('burnAmountTooBig', { max: nip(b.max.floor), quote: quo(side, b.maxSpend), symbol })}</p>
                    : o.reason ? <p className="sub">{t('burnPoolTooThin')}</p>
                    : (
                        <div className="row" style={{ gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
                            {/* without a wallet the button is greyed out with the deal on it, as the star box's is */}
                            {publicKey && held === null ? <p className="sub" style={{ margin: 0 }}>{t('burnBalanceUnknown')}</p>
                                : publicKey && !enough ? <p className="sub" style={{ margin: 0 }}>{t('burnNeedMore', { have: nip(held!), need: nip(o.cap!) })}</p>
                                : (
                                    <button onClick={() => press(side)} disabled={!publicKey || tx.busy || active !== null} data-testid={`burn-${side}`}>
                                        {active === side ? t('burnBusy') : t('burnButton', { nippin: nip(o.cap!), sol: quo(side, o.spend!), symbol })}
                                    </button>
                                )}
                        </div>
                    )}
            </>
        )
    }

    return (
        <section data-testid="burn-panel">
            {/* the state in one line with a light — green open, red closed with the reason, the sentence Verify has too
                (`burnStatus`) — and the discount as the first tile */}
            <p className="sub" data-testid="burn-ramp">
                <span className={`lamp ${status.open ? 'on' : 'off'}`}><i aria-hidden="true" /><strong>{t(status.key, 'params' in status ? status.params : undefined)}</strong></span>
            </p>

            <div className="stats" style={{ marginBottom: 18 }}>
                <div className="stat">
                    <div className="k">{t('burnDiscountNow')}</div>
                    <div className="v" data-testid="discount-now">{now ? `${now.realBps < 0 ? '−' : '+'}${pct(Math.abs(now.realBps))}%` : '—'}</div>
                    {now && <div className="hint" data-testid="discount-ramp" style={{ margin: '2px 0 0' }}>{t('burnDiscountRamp', { pct: pct(now.rampBps) })}</div>}
                </div>
                {/* the vault's balances stand in the two burn boxes and in Verify */}
                <div className="stat">
                    <div className="k">{t('burnGone')}</div>
                    <div className="v" style={{ fontSize: 15 }}>
                        {s.goneTotal !== null && s.goneShare !== null
                            ? <>{num(s.goneTotal, 0)} <span className="sub" style={{ margin: 0, fontSize: 13 }}>({num(s.goneShare, 2)}%)</span></> : '—'}
                        {' '}<a href={mintExplorerUrl()} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>Solscan</a>
                    </div>
                </div>
                <div className="stat"><div className="k">{t('burnCount')}</div><div className="v">{s.stats ? s.stats.burnCount.toString() : '—'}</div></div>
                {/* the vault's balances ("SOL Vault Balance", "USDC Vault Balance") — what is in the vault now, not the
                    cumulative claims (those stay in the Stats account and Verify) */}
                <div className="stat"><div className="k">{t('burnVaultSol')}</div><div className="v" style={{ fontSize: 15 }}>{num(s.waiting, 6)} SOL</div></div>
                <div className="stat"><div className="k">{t('burnVaultUsdc')}</div><div className="v" style={{ fontSize: 15 }}>{num(s.waitingUsdc, 2, 2)} USDC</div></div>
                {/* the NIPPIN vault balance: the rewards pot — the vault's pot account, with its
                    two counters in small type (in from the stars, out as rebates); "—" while the account does not exist
                    (not yet initialised) */}
                <div className="stat">
                    <div className="k">{t('burnVaultNippin')}</div>
                    <div className="v" style={{ fontSize: 15 }}>{s.pot !== null ? `${num(s.pot, 0)} NIPPIN` : '—'}</div>
                    {s.pot !== null && s.stats && (
                        <div className="hint" style={{ margin: '4px 0 0', fontSize: 11 }}>
                            {t('potCounters', { in: num(rawToFloat(s.stats.starNippinPaid, NIPPIN_DECIMALS), 0), out: num(rawToFloat(s.stats.potRebateNippin, NIPPIN_DECIMALS), 0) })}
                        </div>
                    )}
                </div>
                <div className="stat">
                    <div className="k">{t('burnVault')}</div>
                    <div className="v" style={{ fontSize: 13 }}>
                        <a href={vaultExplorerUrl(s.addresses.vaultAuthority)} target="_blank" rel="noreferrer">{s.addresses.vaultAuthority.toBase58().slice(0, 8)}…</a>
                        {/* the address is the link; the word names where it leads, in the small grey of a note, not in a link's colour */}
                        {' '}<span className="sub" style={{ margin: 0, fontSize: 12 }}>Solscan</span>
                    </div>
                </div>
            </div>

            <h3>{t('burnTriggerTitleSol')}</h3>
            {sideBlock('sol')}

            <h3 style={{ marginTop: 22 }}>{t('burnTriggerTitleUsdc')}</h3>
            {sideBlock('usdc')}

            <TxStatusLine status={tx.status} doneText={t('burnSent', { symbol: lastSide === 'usdc' ? 'USDC' : 'SOL' })} />
        </section>
    )
}

/** Lamports into raw USDC through the state's reference, rounded down. */
function usdcOf(s: BurnState, lamports: BN): BN {
    if (!s.refSolRaw || !s.refUsdcRaw || s.refSolRaw.isZero()) return new BN(0)
    return lamports.mul(s.refUsdcRaw).div(s.refSolRaw)
}
