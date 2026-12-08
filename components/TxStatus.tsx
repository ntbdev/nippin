'use client'

import { explorerUrl } from '@/lib/constants'
import { useT } from '@/lib/i18n'
import { failureText, useWalletSilent, type TxStatus as Status } from '@/lib/useTx'
import { routeNote, type RouteNote } from '@/lib/handover'

/**
 * One line for the state of a transaction, the same on every panel:
 * building, waiting for the wallet, sent (with the signature, so a caller
 * who closes the tab can still look it up), done, or the reason it failed
 * (with what a wallet's answer differed in, where that is the reason)
 * — and, when the simulation guard left an optional instruction out, a
 * quiet note saying which (visible, never silent). Under "Confirm in your
 * wallet…" a line appears when the wallet has not answered for a minute
 * (`useWalletSilent`); `jitoOffered` — the panel has a "Send through Jito"
 * box and it is not ticked — makes it the sentence that names the box.
 * Once a wallet that only signs has answered, the line reads "Sending…"
 * until the app's own send is out.
 */
export default function TxStatusLine({ status, doneText, jitoOffered }: { status: Status; doneText?: string; jitoOffered?: boolean }) {
    const { t } = useT()
    const silent = useWalletSilent(status.state === 'signing' && !status.answered)
    if (status.state === 'idle') return null
    const link = (sig: string) => (
        <a className="mono" style={{ fontSize: 12, color: 'var(--accent)' }} href={explorerUrl('tx', sig)} target="_blank" rel="noreferrer">{t('viewTx')}</a>
    )
    // the way it went (`lib/handover.ts`, routeNote): said while it confirms and when it is done — not beside a failure
    const note = (n: RouteNote | null) => n && <span className="hint"> · {'mark' in n ? n.mark : t(n.key)}</span>
    const strippedNote = (stripped: { kind: string }[]) => stripped.length > 0 && (
        <div className="hint" style={{ marginTop: 6 }}>
            {t('txStripped', { what: stripped.map(s => t(`optional_${s.kind}`)).join(t('listSep')) })}
        </div>
    )
    // a live region. The seconds that count up are kept from it.
    if (status.state === 'building') return <p className="notice" role="status" data-testid="tx-status">{t('stepBuildTx')}…</p>
    if (status.state === 'signing') return (
        <p className="notice" role="status" data-testid="tx-status">
            {status.answered ? t('stepSending') : <>{t('stepConfirmWallet')}…</>}{strippedNote(status.stripped)}
            {silent && <span className="hint" style={{ display: 'block', marginTop: 6 }} data-testid="tx-wallet-silent">{t(jitoOffered ? 'txWalletSilentJito' : 'txWalletSilent')}</span>}
        </p>
    )
    if (status.state === 'sent') return (
        <p className="notice" role="status" data-testid="tx-status">
            {t('stepConfirming')} <span aria-hidden="true">({status.seconds}s)</span> {link(status.signature)}
            {note(routeNote(status.route, 'sent'))}
        </p>
    )
    if (status.state === 'done') return (
        <p className="notice ok" role="status" data-testid="tx-status">
            {doneText ?? t('txDone')} {link(status.signature)}
            {note(routeNote(status.route, 'done'))}
            {strippedNote(status.stripped)}
        </p>
    )
    return (
        <p className="notice err" role="alert" data-testid="tx-status">
            {failureText(t, status)}
            {status.signature && <> {link(status.signature)}</>}
        </p>
    )
}
