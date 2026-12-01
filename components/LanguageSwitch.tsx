'use client'

import { LANGS, useT } from '@/lib/i18n'

/**
 * Language toggle. Two buttons rather than a dropdown: with two choices
 * a dropdown hides one of them behind a click for no reason, and a
 * reader who cannot read the current language should be able to see
 * their own written out.
 *
 * The labels are deliberately NOT translated — 中文 reads as 中文 in
 * every language, and someone looking for it is looking for those
 * characters, not for "Chinese".
 */
export default function LanguageSwitch() {
    const { lang, setLang, t } = useT()
    return (
        <div className="row" style={{ gap: 4 }} role="group" aria-label={t('languageLabel')}>
            {LANGS.map(({ key, label }) => (
                <button
                    key={key}
                    className={lang === key ? '' : 'ghost'}
                    onClick={() => setLang(key)}
                    aria-pressed={lang === key}
                    style={{ padding: '6px 12px', fontSize: 13 }}
                >
                    {label}
                </button>
            ))}
        </div>
    )
}
