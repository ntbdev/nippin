'use client'

import { useEffect, useState } from 'react'
import { SITE_URL } from '@/lib/metadata'
import { isSharedOrigin, noEndpointAvailable, onRpcChange } from '@/lib/rpc'
import { tabRead, tabWrite } from '@/lib/tabMemory'
import { useT } from '@/lib/i18n'
import { FINE_PRINT_MARK } from './FinePrint'
import ConnectButton from './ConnectButton'
import Gate from './Gate'
import LanguageSwitch from './LanguageSwitch'
import Verify from './Verify'

/**
 * Header and footer. A client component because the texts come from the
 * language layer — the layout itself stays a server component so the
 * page metadata is still rendered on the server.
 *
 * Links are RELATIVE (`./`, `./catalog`): the static export lives under
 * `/<txid>/` on a gateway or under an ArNS name, and an absolute `/` would
 * leave the app.
 *
 * Two notices live here because they concern every page: a shared gateway
 * path and "no endpoint answers" — the RPC field is the fix for the
 * second, and the footer's Verify line holds it.
 *
 * Before any of it: the gate — the logo large, the fine print in a
 * window, the button live once the text has been read to its end. Until
 * it is clicked nothing of the app is rendered, so no page reads and no
 * list loads behind the window. (What does run before the click is in
 * `Providers.tsx`, which wraps this: the endpoint probe and the wallet
 * adapter's auto-connect.)
 *
 * Remembered: the click stores the fine print's fingerprint in localStorage,
 * next to the language and the RPC choice — no server, no cookie, nothing
 * leaves the browser. The gate returns when the stored mark differs from the
 * text's (a changed sentence or figure in either language), and under a shared
 * gateway path nothing is stored at all (the `isSharedOrigin` rule that
 * language and RPC follow). There — and in a browser that refuses site data —
 * the TAB remembers (`lib/tabMemory.ts`): the gate opens once per tab, not on
 * every page, each of which is a full page load. `opened` starts as `null` —
 * unknown — on the server and the first client render, which match; the stored
 * mark is read right after mounting, as the language is. Until then nothing is
 * drawn (one frame of the background), so a returning reader sees no flash of
 * the window.
 */
const READ_KEY = 'nippinFinePrintRead'

function readMark(): string | null {
    try { return window.localStorage.getItem(READ_KEY) } catch { return null }   // private window
}
function storeMark() {
    tabWrite({ ok: FINE_PRINT_MARK })
    try { if (!isSharedOrigin()) window.localStorage.setItem(READ_KEY, FINE_PRINT_MARK) } catch { /* private window */ }
}

export default function Shell({ children }: { children: React.ReactNode }) {
    const { t } = useT()
    const [opened, setOpened] = useState<boolean | null>(null)
    const [shared, setShared] = useState(false)
    const [noRpc, setNoRpc] = useState(false)
    useEffect(() => {
        setOpened((!isSharedOrigin() && readMark() === FINE_PRINT_MARK) || tabRead().ok === FINE_PRINT_MARK)
        setShared(isSharedOrigin())
        setNoRpc(noEndpointAvailable())
        return onRpcChange(() => setNoRpc(noEndpointAvailable()))
    }, [])
    if (opened === null) return null
    if (!opened) return <Gate onApply={() => { storeMark(); setOpened(true) }} />
    return (
        <>
            {/* The header: the small logo as the way home, the three links on the left, the language switch and
                the wallet on the right. */}
            <header className={shared || noRpc ? 'top with-notice' : 'top'}>
                <div className="wrap inner">
                    {/* home: the logo, very small, in the corner — the way back to the lobby; cut out of its
                        black ground (`logo-cut.webp`; the gate keeps the full picture on black); hidden on the
                        lobby itself, where the logo is in the sky */}
                    <a href="./" className="home" aria-label={t('navHome')}>
                        <img src="./brand/logo-cut.webp" alt="" />
                    </a>
                    <nav>
                        <a href="./build">{t('navBuild')}</a>
                        <a href="./burn">{t('navBurn')}</a>
                        <a href="./catalog">{t('navCatalog')}</a>
                        {/* the two lists, under the names the lobby's doors give them */}
                        <a href="./trending">{t('trending')}</a>
                        <a href="./new">{t('newlyLaunched')}</a>
                    </nav>
                    <nav className="tools">
                        <LanguageSwitch />
                        <ConnectButton />
                    </nav>
                </div>
            </header>
            {shared && <div className="wrap" style={{ paddingTop: 12 }}><div className="notice warn">{t('sharedOriginNotice')}{SITE_URL && <> {t('sharedOriginLink')} <a href={SITE_URL}>{SITE_URL}</a></>}</div></div>}
            {noRpc && <div className="wrap" style={{ paddingTop: 12 }}><div className="notice err">{t('pageNoEndpoint')} {t(shared ? 'rpcSeeFooterShared' : 'rpcSeeFooter')}</div></div>}
            {/* on the lobby the picture fills the width and the header floats over its sky — the lobby page sets
                `html.lobby` for it (app/page.tsx), so no page name is matched (the export's paths differ by host) */}
            <main className="wrap">{children}</main>
            <footer>
                {/* No fee figures here: they are the first four sentences of the fees part of /terms. Two lines, on the lobby only (the sub-pages hide
                    the footer in CSS; white with the ink's outline), over the bottom of the picture. The fine print and the Verify facts — with the RPC
                    field — are reached from the lobby. */}
                <a href="./terms">{t('navFees')}</a>
                <Verify />
            </footer>
        </>
    )
}
