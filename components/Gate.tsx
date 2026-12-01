'use client'

import { useEffect, useRef, useState } from 'react'
import { useT } from '@/lib/i18n'
import FinePrint from './FinePrint'
import LanguageSwitch from './LanguageSwitch'

/**
 * The gate: when the app is opened, the logo stands large in the
 * background and a window with the terms opens over it. Two things
 * stand at its foot: a box to tick — "I confirm that I am not in a
 * restricted country and not on a sanctions list" — and the button "I
 * agree", disabled until the reader has scrolled the text to its end
 * and ticked the box; on the click the window closes, the logo goes,
 * and the app opens. Remembered per browser by `Shell.tsx` (the terms'
 * fingerprint in localStorage; back when the text changes). The app has
 * no server and cannot tell where a reader is: the tick is the reader's
 * own word, as the terms say.
 *
 * The window is deliberately plain: a simple panel, the app's own terms
 * as they stand on `/terms`, the language switch so the reader can take
 * them in their own language, the box and the button. The disabled
 * button's label says what it waits for ("Scroll to the end"), so no
 * extra line is needed — the app shows no hints beyond the terms.
 *
 * "Reached the end" is an IntersectionObserver on a sentinel after the
 * last paragraph, rooted in the scroll box: it fires on the scroll that
 * brings the sentinel into view, and at once when the whole text fits
 * without scrolling (a tall screen, a short language); the observer
 * re-evaluates on layout changes on its own.
 */
export default function Gate({ onApply }: { onApply: () => void }) {
    const { t } = useT()
    const [reached, setReached] = useState(false)
    const [confirmed, setConfirmed] = useState(false)
    const boxRef = useRef<HTMLDivElement>(null)
    const endRef = useRef<HTMLDivElement>(null)
    useEffect(() => {
        const box = boxRef.current, end = endRef.current
        if (!box || !end) return
        if (typeof IntersectionObserver === 'undefined') { setReached(true); return }   // an old browser: no gate on the button
        const io = new IntersectionObserver(entries => {
            if (entries.some(e => e.isIntersecting)) { setReached(true); io.disconnect() }
        }, { root: box, threshold: 0.99 })
        io.observe(end)
        return () => io.disconnect()
    }, [])
    return (
        <div className="gate" role="presentation">
            <img className="gate-logo" src="./brand/logo.webp" alt="" aria-hidden="true" />
            <div className="gate-window" role="dialog" aria-modal="true" aria-labelledby="gate-title">
                <div className="gate-head">
                    <h1 id="gate-title">{t('feesTitle')}</h1>
                    <LanguageSwitch />
                </div>
                {/* a stop for the keyboard, with a name: the button opens only when this box has been scrolled to its end, and a
                    scrolling box is reachable by keyboard on its own in some browsers only */}
                <div className="gate-body" ref={boxRef} tabIndex={0} role="region" aria-label={t('feesTitle')}>
                    <FinePrint plain />
                    <div ref={endRef} className="gate-end" aria-hidden="true" />
                </div>
                <div className="gate-foot">
                    <label className="gate-check">
                        <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
                        <span>{t('gateCountry')}</span>
                    </label>
                    <button type="button" disabled={!reached || !confirmed} onClick={onApply} aria-disabled={!reached || !confirmed}>
                        {reached ? t('gateApply') : t('gateScroll')}
                    </button>
                </div>
            </div>
        </div>
    )
}
