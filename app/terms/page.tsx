'use client'

import FinePrint from '@/components/FinePrint'
import { useT } from '@/lib/i18n'

/**
 * The terms as a page of their own — `/terms`. How the app works, the pools'
 * fees, the risks, who may not use it. The same text opens as the gate before
 * the app does (`components/Gate.tsx`); the body lives in
 * `components/FinePrint.tsx`.
 */
export default function Terms() {
    const { t } = useT()
    return (
        <>
            <h1>{t('feesTitle')}</h1>
            <FinePrint />
        </>
    )
}
