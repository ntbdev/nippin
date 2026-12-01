'use client'

import dynamic from 'next/dynamic'
import { useT } from '@/lib/i18n'

/**
 * The wallet button renders in the browser only — on the server there is
 * no window.solana, and a difference between server and browser would
 * make React throw a hydration error.
 *
 * `BaseWalletMultiButton` rather than `WalletMultiButton`: the latter
 * hard-codes English labels ("Select Wallet"); the base takes ours.
 */
const Base = dynamic(
    () => import('@solana/wallet-adapter-react-ui').then(m => m.BaseWalletMultiButton),
    { ssr: false, loading: () => <button className="ghost" disabled>…</button> },
)

export default function ConnectButton() {
    const { t } = useT()
    return (
        <Base labels={{
            'change-wallet': t('walletChange'),
            connecting: t('walletConnecting'),
            'copy-address': t('walletCopyAddress'),
            copied: t('walletCopied'),
            disconnect: t('walletDisconnect'),
            'has-wallet': t('walletConnect'),
            'no-wallet': t('walletSelect'),
        }} />
    )
}
