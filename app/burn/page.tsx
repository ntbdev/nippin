'use client'

import BurnPanel from '@/components/BurnPanel'
import NippinSwap from '@/components/NippinSwap'
import { useT } from '@/lib/i18n'

/** Burn & Earn: everything about NIPPIN itself — the burn and the swap — on one page. */
export default function Burn() {
    const { t } = useT()
    return (
        <>
            <h1>{t('tileBurn')}</h1>
            <BurnPanel />
            <section style={{ marginTop: 28 }}>
                <h2>{t('swapTitle')}</h2>
                <div className="grid2" style={{ alignItems: 'start' }}>
                    <NippinSwap />
                </div>
            </section>
        </>
    )
}
