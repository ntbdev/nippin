'use client'

import {
    CURVE_START_FEE_PCT, CURVE_RAMP_SECONDS, CURVE_FEE_PCT, LP_FEE_PCT, PROTOCOL_SHARE, CREATOR_TRADING_FEE_PCT,
    CREATOR_CURVE_RATE, CREATOR_LP_RATE, PLATFORM_CURVE_RATE, PLATFORM_LP_RATE, POOL_CREATION_FEE_SOL,
    APP_FEE_PCT, LAUNCH_RENT_SOL_APPROX, TOTAL_SUPPLY, QUOTES,
} from '@/lib/constants'
import { PAID_UPLOAD_MAX_LAMPORTS } from '@/lib/gateways'
import { RAMP_MAX_BPS, RAMP_FAST_TOP_BPS, ALLOWANCE_BPS, STAR_PRICE_USDC } from '@/lib/burn'
import { JITO_DEFAULT_TIP_LAMPORTS } from '@/lib/tx'
import { MAX_STARS_APP, MARK_WARNING_BPS } from '@/lib/nippinSwap'
import { rawTexts, useT } from '@/lib/i18n'

/**
 * The terms' body — how the app works, the fees of the pools and of a
 * launch and where they go, the risks and the disclaimer, the countries it
 * is not offered in, the network. One component, shown in two places: the
 * gate every visitor reads before the app opens (`Gate.tsx`) and the
 * `/terms` page. Figures from the configs and the pinned pools; the quote
 * in every box shows the current amount.
 */
type Line = { k: string; p?: Record<string, string | number> }
const FINE_PRINT_SECTIONS: Line[][] = (() => {
    const meteora = (PROTOCOL_SHARE * 100).toFixed(0)
    // The rebate is the app fee back (the program pays the fee transfer × REBATE_BPS_OF_FEE_TRANSFER, 10,000 bps); that it
    // is half the pool's trading fee is the design, pinned by the app test, told in the words.
    const rebate = APP_FEE_PCT.toFixed(2)
    const sections: Line[][] = [
        [
            { k: 'termsHowH' },
            { k: 'termsHow1', p: { supply: TOTAL_SUPPLY.toLocaleString('en-US') } },
            { k: 'termsHowFair' },
            { k: 'termsHow2', p: { sol: QUOTES.SOL.threshold, usdc: QUOTES.USDC.threshold.toLocaleString('en-US') } },
            { k: 'termsHow3', p: { usd: (STAR_PRICE_USDC.toNumber() / 1e6).toFixed(0) } },
            { k: 'termsHow4' },
            { k: 'termsHowRewards', p: { rebate, fee: CURVE_FEE_PCT.toFixed(2) } },
            { k: 'termsHow5' },
            { k: 'termsHow6' },
        ],
        [
            { k: 'feesCurveH' },
            { k: 'feesCurve1', p: { start: CURVE_START_FEE_PCT, seconds: CURVE_RAMP_SECONDS, fee: CURVE_FEE_PCT.toFixed(2) } },
            { k: 'feesCurve2', p: { meteora, creatorShare: CREATOR_TRADING_FEE_PCT, creator: CREATOR_CURVE_RATE.toFixed(3), platform: PLATFORM_CURVE_RATE.toFixed(3) } },
            { k: 'feesCurve3', p: { fee: LP_FEE_PCT.toFixed(2), creator: CREATOR_LP_RATE.toFixed(3), platform: PLATFORM_LP_RATE.toFixed(3) } },
            { k: 'feesCurve4', p: { sol: POOL_CREATION_FEE_SOL } },
        ],
        [
            { k: 'feesLaunchH' },
            { k: 'feesLaunch1', p: { sol: POOL_CREATION_FEE_SOL, rent: LAUNCH_RENT_SOL_APPROX } },
            { k: 'feesLaunch2', p: { max: (PAID_UPLOAD_MAX_LAMPORTS / 1e9).toFixed(2) } },
        ],
        [
            { k: 'feesNippinH' },
            { k: 'feesNippin1' },
            { k: 'feesNippinUsdc' },
            { k: 'feesNippinBoth' },
            { k: 'feesNippin2' },
            { k: 'feesNippin3', p: { pct: MARK_WARNING_BPS / 100 } },
        ],
        [
            { k: 'feesStarsH' },
            { k: 'feesStars1', p: { usd: (STAR_PRICE_USDC.toNumber() / 1e6).toFixed(0) } },
            { k: 'feesStars2', p: { n: MAX_STARS_APP } },
            // the star's weight in Trending is the fee it cost; the meter counts the pool's trading fee after Meteora's share
            // (0.72% of the volume), so $10 of weight is the trading of about $1,400 — computed, not written
            { k: 'feesStars3', p: { volume: (Math.round(STAR_PRICE_USDC.toNumber() / 1e6 / (CURVE_FEE_PCT / 100 * (1 - PROTOCOL_SHARE)) / 100) * 100).toLocaleString('en-US') } },
        ],
        [
            { k: 'feesRewardsH' },
            { k: 'feesRewards1', p: { rebate, fee: CURVE_FEE_PCT.toFixed(2) } },
            { k: 'feesRewardsRamp', p: { rebate, seconds: CURVE_RAMP_SECONDS } },
            { k: 'feesRewards2' },
        ],
        [
            { k: 'feesBurnH' },
            { k: 'feesBurn1', p: { top: (RAMP_FAST_TOP_BPS / 100).toFixed(0), max: (RAMP_MAX_BPS / 100).toFixed(0), allowance: (ALLOWANCE_BPS / 100).toFixed(0) } },
        ],
        [
            { k: 'termsRiskH' },
            { k: 'termsRisk1' },
            { k: 'termsRisk2' },
            { k: 'termsRisk3' },
            { k: 'termsRisk4' },
            { k: 'termsRisk5' },
            { k: 'termsRisk6' },
            { k: 'termsRisk7' },
        ],
        [
            { k: 'termsCountriesH' },
            { k: 'termsCountries1' },
            { k: 'termsCountries2' },
            { k: 'termsCountries3' },
        ],
        [
            { k: 'feesNetworkH' },
            { k: 'feesNetwork1' },
            { k: 'feesNetwork2', p: { sol: (JITO_DEFAULT_TIP_LAMPORTS / 1e9).toFixed(4) } },
            { k: 'feesNetwork3' },
        ],
    ]
    return sections
})()

/**
 * The fingerprint of the fine print as it stands: every key the body
 * shows with its parameters (the figures), the sentence the reader
 * confirms with the tick (`gateCountry`), and their text in both
 * languages, hashed (FNV-1a, 32 bits — a mark, not a secret). The gate
 * stores it when the reader agrees; a changed sentence or figure in
 * either language changes the mark, so the window comes back without
 * anyone having to bump a version by hand.
 */
export const FINE_PRINT_MARK: string = (() => {
    const keys = [...FINE_PRINT_SECTIONS.flat(), { k: 'feesIntro' }, { k: 'gateCountry' }]
    const input = keys.map(({ k, p }) => `${k}=${JSON.stringify(p ?? null)}:${rawTexts(k)}`).join('\n')
    let h = 0x811c9dc5
    for (let i = 0; i < input.length; i++) { h ^= input.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
    return h.toString(16).padStart(8, '0')
})()

/**
 * `plain` renders the sections as headed paragraphs without the app's
 * card styling — the gate's plain window; the `/terms` page keeps the
 * cards.
 */
export default function FinePrint({ plain = false }: { plain?: boolean }) {
    const { t } = useT()
    const sectionClass = plain ? 'fine-section' : 'card'
    const small = plain ? undefined : { fontSize: 14 }   // the gate sets its own, smaller size in CSS
    return (
        <>
            <p className="sub">{t('feesIntro')}</p>
            {FINE_PRINT_SECTIONS.map((section, i) => (
                <section key={i} className={sectionClass} style={plain ? undefined : { marginTop: 16 }}>
                    {section.map(({ k, p }, j) => j === 0
                        ? <h2 key={k} style={{ marginTop: 0 }}>{t(k)}</h2>
                        : <p key={k} className="sub" style={small}>{t(k, p)}</p>)}
                </section>
            ))}
        </>
    )
}
