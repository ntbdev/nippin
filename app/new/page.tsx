'use client'

import Catalog from '@/components/Catalog'
import { useT } from '@/lib/i18n'

/** New token: the catalog's table, the hundred newest tokens; no emblem beside the title. */
export default function NewTokens() {
    const { t } = useT()
    return (
        <>
            <h1>{t('newlyLaunched')}</h1>
            <Catalog kind="new" />
        </>
    )
}
