'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ConnectionProvider, WalletProvider, useWallet } from '@solana/wallet-adapter-react'
import { WalletModalProvider, useWalletModal } from '@solana/wallet-adapter-react-ui'
// the three adapters the app registers, each as its own package: the meta-package `@solana/wallet-adapter-wallets`
// would bring forty adapters and their trees (WalletConnect, Torus, Trezor, Particle, react-native) for three wallets
import { PhantomWalletAdapter } from '@solana/wallet-adapter-phantom'
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare'
import { CoinbaseWalletAdapter } from '@solana/wallet-adapter-coinbase'
import { BUILT_IN_ENDPOINTS, isSharedOrigin, probeAll, rpcFetch } from '@/lib/rpc'
import { isFramed } from '@/lib/tabMemory'
import { LanguageProvider, useT } from '@/lib/i18n'
import { walletNotice, pickedCannotAnswer } from '@/lib/useTx'

import '@/app/wallet-adapter.css'   // the package's sheet minus its Google Fonts import

/**
 * The key the adapter stores the chosen wallet under. Set explicitly
 * rather than left to the default, because the error handler has to
 * delete it — and for that it has to know it.
 */
const WALLET_KEY = 'nippinWallet'

/**
 * The wallet window is the adapter's own, and its close button carries neither a text nor a name. The name is set
 * when the window opens — one attribute on the adapter's element; its words ("Detected", "More options") are the
 * adapter's and stay as it writes them.
 */
function WalletWindowName() {
    const { visible } = useWalletModal()
    const { t } = useT()
    useEffect(() => {
        if (!visible) return
        const name = () => document.querySelector('.wallet-adapter-modal-button-close')?.setAttribute('aria-label', t('dismiss'))
        name()
        const id = setTimeout(name, 50)   // the window is drawn into a portal a tick after `visible` turns
        return () => clearTimeout(id)
    }, [visible, t])
    return null
}

/**
 * On a phone or a tablet a wallet has an entry in the window only when it answers there — in the wallet app's own
 * browser, or through the Mobile Wallet Adapter. For every other wallet one sentence under the list says how it is
 * reached: by opening this page in the wallet app's browser. The window is the adapter's; the sentence is an element of
 * the app's own, put into the window's box when it opens and taken out when it closes, and the style sheet shows it where
 * the pointer is a finger only and keeps it under the list (`.wallet-window-hint`, app/globals.css).
 */
function WalletWindowHint() {
    const { visible } = useWalletModal()
    const { t } = useT()
    useEffect(() => {
        if (!visible) return
        let made: HTMLElement | null = null
        const place = () => {
            const box = document.querySelector('.wallet-adapter-modal-wrapper')
            if (!box || made) return
            made = document.createElement('p')
            made.className = 'wallet-window-hint'
            made.setAttribute('data-testid', 'wallet-window-hint')
            made.textContent = t('walletNotListed')
            box.appendChild(made)
        }
        place()
        const id = setTimeout(place, 50)   // the window is drawn into a portal a tick after `visible` turns
        return () => { clearTimeout(id); made?.remove() }
    }, [visible, t])
    return null
}

/**
 * A wallet picked from the window that cannot answer in this browser — its extension is not there, or, on a phone, it
 * is one of the fixed entries and this is not that wallet's own browser. The library selects it all the same and says
 * nothing: the window closes, the button reads "Connect", the notice comes with the NEXT tap, and from then on the
 * button can only try that wallet again — the window is out of reach until a reload. So the pick is answered at once:
 * with the notice the next tap would have brought, and the selection is taken back — the button reads "Connect Wallet"
 * and opens the window again. Only a pick is answered so (`pickedCannotAnswer`): a wallet remembered from an earlier
 * visit is looked for by the library as the page loads, and may be found a moment later.
 */
function WalletPickGuard({ onCannotAnswer }: { onCannotAnswer: () => void }) {
    const { wallet, select } = useWallet()
    const { visible } = useWalletModal()
    // the window as this render sees it: a pick changes the wallet while the window is still open (it closes a moment later)
    const windowOpen = useRef(visible); windowOpen.current = visible
    useEffect(() => {
        if (!pickedCannotAnswer(windowOpen.current, wallet ? String(wallet.readyState) : null)) return
        onCannotAnswer()
        select(null)
    }, [wallet, select, onCannotAnswer])
    return null
}

/**
 * The notice at the top of the page ends when a wallet has connected. A pick that cannot answer is taken back and the
 * window stays in reach (`WalletPickGuard`), so the next pick can connect — and the notice of the pick before it would
 * stand beside the connected wallet's button. Only the moment of connecting ends it: a notice that comes while a
 * wallet is connected stays until it is dismissed.
 */
function WalletNoticeEnds({ onConnected }: { onConnected: () => void }) {
    const { connected } = useWallet()
    useEffect(() => { if (connected) onConnected() }, [connected, onConnected])
    return null
}

function WalletLayer({ children }: { children: React.ReactNode }) {
    const { t } = useT()
    const wallets = useMemo(() => [
        new PhantomWalletAdapter(),
        new SolflareWalletAdapter(),
        new CoinbaseWalletAdapter(),   // its extension offers Solana through a provider of its own and registers with no standard
    ], [])

    const [error, setError] = useState<{ key: string; params?: Record<string, string> } | null>(null)

    // useCallback so the WalletProvider does not get a new handler on
    // every render and rebuild itself.
    const onError = useCallback((e: unknown) => {
        const o = e as { name?: string; message?: string }
        // a transaction the wallet did not sign or send raises no notice up here — the panel that asked says so
        // (`walletNotice`) — and takes down the one that still stands: it speaks of an earlier answer
        setError(walletNotice(e))

        // console.warn, not console.error: Next's error overlay renders
        // every console.error as a large red box, source excerpt and all,
        // while the situation is already explained on the page. Warnings
        // are not overlaid but still show in the console.
        console.warn('Wallet adapter:', o?.name, o?.message)

        // The adapter remembers the chosen wallet permanently. With the
        // extension missing that leads into a trap: the button stays on
        // "Phantom" for ever, every click tries to connect directly, and
        // the picker is out of reach. So the memory is cleared here —
        // after a reload the page offers every wallet again.
        if (o?.name === 'WalletNotReadyError') {
            try { window.localStorage.removeItem(WALLET_KEY) } catch { /* private window */ }
        }
    }, [])

    // a wallet picked from the window that cannot answer here: the notice a tap on "Connect" would bring, at once
    const cannotAnswer = useCallback(() => onError({ name: 'WalletNotReadyError', message: 'the wallet picked from the window cannot answer in this browser' }), [onError])
    const noticeEnds = useCallback(() => setError(null), [])

    // Under a shared gateway path the remembered wallet belongs to every app on
    // that origin: no auto-connect there. Decided IN the first render, not in
    // an effect: `useLocalStorage` reads the remembered wallet synchronously
    // and WalletProviderBase's auto-connect effect runs before this component's
    // effects (children first), so a value set in an effect would let the first
    // commit connect the remembered wallet once under the shared path. A prop,
    // not DOM: no hydration mismatch.
    const [shared] = useState(() => isSharedOrigin())
    // While the error notice stands at the top of the page the lobby's header is a bar under it, not floating over it
    // (`html.with-wallet-notice`, app/globals.css)
    useEffect(() => {
        document.documentElement.classList.toggle('with-wallet-notice', error !== null)
        return () => document.documentElement.classList.remove('with-wallet-notice')
    }, [error])

    return (
        <WalletProvider wallets={wallets} autoConnect={!shared}
            localStorageKey={WALLET_KEY} onError={onError}>
            <WalletModalProvider>
                <WalletWindowName />
                <WalletWindowHint />
                <WalletPickGuard onCannotAnswer={cannotAnswer} />
                <WalletNoticeEnds onConnected={noticeEnds} />
                {error && (
                    <div className="wrap" style={{ paddingTop: 12 }}>
                        <div className="notice err" style={{
                            display: 'flex', gap: 12, alignItems: 'flex-start',
                        }}>
                            <div style={{ flex: 1 }}>{t(error.key, error.params)}</div>
                            <button className="ghost" style={{
                                padding: '4px 10px', fontSize: 13, flexShrink: 0,
                            }} onClick={() => setError(null)}>{t('dismiss')}</button>
                        </div>
                    </div>
                )}
                {children}
            </WalletModalProvider>
        </WalletProvider>
    )
}

/**
 * The Connection the wallet layer is given fails over exactly like the
 * one in lib/constants.ts: same `fetch`, no sleeping on a 429. The
 * endpoint it is named after is only a name.
 */
const CONNECTION_CONFIG = { commitment: 'confirmed' as const, fetch: rpcFetch, disableRetryOnRateLimit: true }

/**
 * Inside another page's frame: any site could load the app in a frame —
 * trade box, star box and wallet button live — and lay its own layer over
 * it. A <meta> cannot forbid framing (`frame-ancestors` is a header's)
 * and a gateway sends no header of ours, so the app itself draws nothing
 * there: one sentence and a link that opens its own address in the whole
 * window. No gate, no page, no wallet layer, no request to an endpoint.
 */
function Framed() {
    const { t } = useT()
    const here = window.location.href
    return (
        <main className="wrap" style={{ paddingTop: 64, textAlign: 'center' }} data-testid="framed">
            <p>{t('framedNotice')}</p>
            <p><a href={here} target="_top" rel="noopener noreferrer">{t('framedOpen')}</a></p>
        </main>
    )
}

export default function Providers({ children }: { children: React.ReactNode }) {
    // Framed or not is known only in the browser: `null` — unknown — on the server and in the first render, which
    // match, and nothing of the app is put on the page before it is known (the gate starts the same way).
    const [framed, setFramed] = useState<boolean | null>(null)
    // The startup probe: four small calls per endpoint and the genesis
    // check, once; the Verify footer and the RPC field read the result.
    useEffect(() => {
        const f = isFramed()
        setFramed(f)
        if (!f) void probeAll()
    }, [])
    return (
        <LanguageProvider>
            {/* The endpoint NAME is a built-in one, never the user's URL: the fetch goes through rpcFetch (every endpoint in
                turn) regardless, and on mobile the Mobile Wallet Adapter infers the cluster from this string — a user URL
                with "devnet" in it would mislabel a mainnet session. */}
            {framed === null ? null : framed ? <Framed /> : (
                <ConnectionProvider endpoint={BUILT_IN_ENDPOINTS[0]?.http ?? 'https://solana-rpc.publicnode.com'} config={CONNECTION_CONFIG}>
                    <WalletLayer>{children}</WalletLayer>
                </ConnectionProvider>
            )}
        </LanguageProvider>
    )
}
