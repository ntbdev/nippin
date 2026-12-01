'use client'

import Catalog from '@/components/Catalog'
import { useT } from '@/lib/i18n'

/** The token catalog: every token the registry knows, searchable and sortable. No emblem beside the title. */
export default function CatalogPage() {
    const { t } = useT()
    return (
        <>
            <h1>{t('tileCatalog')}</h1>
            <Catalog />
        </>
    )
}
