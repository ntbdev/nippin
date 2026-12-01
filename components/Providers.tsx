'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react'
import { WalletModalProvider, useWalletModal } from '@solana/wallet-adapter-react-ui'
// the two adapters the app registers, each as its own package: the meta-package `@solana/wallet-adapter-wallets`
// would bring forty adapters and their trees (WalletConnect, Torus, Trezor, Particle, react-native) for two wallets
import { PhantomWalletAdapter } from '@solana/wallet-adapter-phantom'
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare'
import { BUILT_IN_ENDPOINTS, isSharedOrigin, probeAll, rpcFetch } from '@/lib/rpc'
import { isFramed } from '@/lib/tabMemory'
import { LanguageProvider, useT } from '@/lib/i18n'
import { walletErrorKey } from '@/lib/useTx'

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

function WalletLayer({ children }: { children: React.ReactNode }) {
    const { t } = useT()
    const wallets = useMemo(() => [
        new PhantomWalletAdapter(),
        new SolflareWalletAdapter(),
    ], [])

    const [error, setError] = useState<{ key: string; params?: Record<string, string> } | null>(null)

    // useCallback so the WalletProvider does not get a new handler on
    // every render and rebuild itself.
    const onError = useCallback((e: unknown) => {
        const o = e as { name?: string; message?: string }
        setError(walletErrorKey(e))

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
