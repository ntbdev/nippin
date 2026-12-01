'use client'

import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import TokenDetail from '@/components/TokenDetail'
import { useT } from '@/lib/i18n'

/**
 * `/token?mint=…` — a query string, not a dynamic segment: the static
 * export for Arweave cannot prerender one page per mint (the dynamic
 * route breaks the export). `useSearchParams` needs a Suspense boundary
 * for the prerender.
 */
function TokenByQuery() {
    const params = useSearchParams()
    const { t } = useT()
    const mint = params.get('mint')
    if (!mint) return <div className="notice err" style={{ marginTop: 28 }}>{t('poolNotFoundMsg')}</div>
    return <TokenDetail key={mint} mint={mint} />   // a page of its own for each mint: what the guard has learnt of one token is not said of the next
}

export default function TokenPage() {
    return (
        <Suspense fallback={null}>
            <TokenByQuery />
        </Suspense>
    )
}
