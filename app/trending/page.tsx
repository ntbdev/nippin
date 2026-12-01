'use client'

import Catalog from '@/components/Catalog'
import { useT } from '@/lib/i18n'

/** Trending: the catalog's table, the hundred tokens by the registry's meter plus the stars' weight; no emblem beside the title. */
export default function Trending() {
    const { t } = useT()
    return (
        <>
            <h1>{t('trending')}</h1>
            <Catalog kind="trending" />
        </>
    )
}
