'use client'

import LaunchForm from '@/components/LaunchForm'
import { useT } from '@/lib/i18n'

/** Build your token: the launch form alone on its page, at the page's full width; no emblem beside the title. */
export default function Build() {
    const { t } = useT()
    return (
        <>
            <h1>{t('tileBuild')}</h1>
            <LaunchForm />
        </>
    )
}
