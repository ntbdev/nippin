'use client'

import { useT } from '@/lib/i18n'

/**
 * The page for a path the app has no page at: the export's `404.html`,
 * which the upload names as the manifest's fallback — two of the three
 * gateways answer every unknown path with it. One sentence and the way
 * back, in the reader's language; a page served at a wrong depth finds
 * its way first (`lib/lostPath.ts`).
 */
export default function NotFound() {
    const { t } = useT()
    return (
        <>
            <h1>{t('lostTitle')}</h1>
            <p><a href="./">{t('lostHome')}</a></p>
        </>
    )
}
