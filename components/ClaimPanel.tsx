'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { claimableOf, creatorClaimIxs, type FoundPool } from '@/lib/dbc'
import { lpPositionsOf, creatorLpClaimIxs, hasLpFee, type LpPosition, type DammPool } from '@/lib/damm'
import { useTx } from '@/lib/useTx'
import { useT, useNum } from '@/lib/i18n'
import { isSharedOrigin } from '@/lib/rpc'
import TxStatusLine from './TxStatus'

/**
 * The creator's claim panel. Covers both phases:
 *
 *   before graduation   claim_creator_trading_fee, DBC program
 *   after graduation    claim_position_fee, DAMM v2 program
 *
 * Both are shown together because to the creator it is one thing — their
 * fee — even though it is two programs and two instructions underneath.
 *
 * Visible only to the wallet recorded as `creator` in the pool — not
 * hidden by the app but enforced by Meteora, which pays creator fees only
 * to the pool's registered creator.
 *
 * After graduation the position is found without `getProgramAccounts`:
 * through the wallet's token accounts when the endpoint allows, else out
 * of the migration transaction while it is within the endpoints' history
 * (about a day and a half on one of the free endpoints, hours on another,
 * weeks on the third, which is asked for what is older). Beyond that the
 * panel says so and points to a user RPC or to Meteora's own interface,
 * where the claim works at any time.
 */
export default function ClaimPanel({ found, damm }: { found: FoundPool; damm: DammPool | null }) {
    const { publicKey } = useWallet()
    const { t } = useT()
    const num = useNum()
    const tx = useTx()

    const [curve, setCurve] = useState<Awaited<ReturnType<typeof claimableOf>> | null>(null)
    const [curveUnreadable, setCurveUnreadable] = useState(false)   // a failed read is not "nothing to claim"
    const [positions, setPositions] = useState<LpPosition[]>([])
    const [source, setSource] = useState<'owner' | 'migration' | 'unavailable' | 'none'>('none')
    const [loaded, setLoaded] = useState(false)   // "nothing to claim" is said of a read that has answered, not of none

    const creator = found.row.creator
    const isCreator = Boolean(publicKey) && publicKey?.toBase58() === creator

    // `found` and `damm` are read again every 15 seconds and each read makes new objects. The effect follows what they
    // NAME — the two addresses, the graduation — and the read takes the latest objects.
    const latest = useRef({ found, damm }); latest.current = { found, damm }
    const poolKey = found.address.toBase58(), dammKey = damm?.address.toBase58() ?? '', migrated = found.row.isMigrated
    const load = useCallback(async () => {
        const { found, damm } = latest.current
        if (!isCreator || !publicKey) return
        try { setCurve(await claimableOf(found.address, found.quote)); setCurveUnreadable(false) } catch { setCurve(null); setCurveUnreadable(true) }
        if (found.row.isMigrated) {
            try {
                const r = await lpPositionsOf(publicKey, found, damm)
                setPositions(r.positions); setSource(r.source)
            } catch { setPositions([]); setSource('unavailable') }
        }
        setLoaded(true)
    }, [isCreator, publicKey, poolKey, dammKey, migrated])

    useEffect(() => {
        load()
        const i = setInterval(load, 20_000)
        return () => clearInterval(i)
    }, [load])

    if (!isCreator || !publicKey) return null

    async function claimCurve() {
        if (!curve) return
        // built inside the run: one at a time, a failed read reported
        if (await tx.run({ build: () => creatorClaimIxs({ creator: publicKey!, pool: found.address, maxBaseAmount: curve.baseRaw, maxQuoteAmount: curve.quoteRaw }) })) load()
    }
    async function claimLp(p: LpPosition) {
        if (await tx.run({ build: () => creatorLpClaimIxs(publicKey!, p) })) load()
    }

    const curveHas = Boolean(curve && (!curve.quoteRaw.isZero() || !curve.baseRaw.isZero()))
    const lpOpen = positions.filter(hasLpFee)
    const nothing = !curveHas && lpOpen.length === 0

    return (
        <div className="card" data-testid="claim-panel">
            <h2>{t('claimTitle')}</h2>

            {curveUnreadable && <div className="notice" style={{ marginTop: 12 }}>{t('claimUnreadable')}</div>}
            {!loaded && <div className="hint" style={{ marginTop: 12 }} data-testid="claim-loading">{t('loading')}</div>}
            {loaded && nothing && !curveUnreadable && source !== 'unavailable' && <div className="notice" style={{ marginTop: 12 }}>{t('nothingToClaim')}</div>}
            {found.row.isMigrated && source === 'unavailable' && (
                <div className="notice" style={{ marginTop: 12 }}>{t(isSharedOrigin() ? 'claimPositionUnavailableShared' : 'claimPositionUnavailable')}</div>
            )}

            {curveHas && curve && (
                <div style={{ marginTop: 14 }}>
                    <div className="hint">{t('claimableCurve')}</div>
                    <div className="mono" style={{ fontSize: 18 }}>
                        {num(curve.quote)} {found.quote.symbol}
                        {curve.base > 0 && <> · {num(curve.base)} {t('unitTokens')}</>}
                    </div>
                    <button style={{ marginTop: 8 }} disabled={tx.busy} onClick={claimCurve}>
                        {tx.busy ? t('stepSending') : t('claimCurveBtn')}
                    </button>
                </div>
            )}

            {lpOpen.map((p) => (
                <div key={p.position.toBase58()} style={{ marginTop: 14 }}>
                    <div className="hint">{t('claimableLp')}</div>
                    <div className="mono" style={{ fontSize: 18 }}>
                        {num(p.quoteFee)} {found.quote.symbol}
                        {p.baseFee > 0 && <> · {num(p.baseFee)} {t('unitTokens')}</>}
                    </div>
                    <button style={{ marginTop: 8 }} disabled={tx.busy} onClick={() => claimLp(p)}>
                        {tx.busy ? t('stepSending') : t('claimLpBtn')}
                    </button>
                </div>
            ))}

            <TxStatusLine status={tx.status} doneText={t('claimed')} />
        </div>
    )
}
