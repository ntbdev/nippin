'use client'

import { useEffect, useState } from 'react'
import { burnState, burnAddresses, type BurnState } from '@/lib/burn'
import { rootAddress } from '@/lib/registry'
import { burnStatus } from '@/lib/burnStatus'
import { rpcSnapshot, onRpcChange, isSharedOrigin, shownAddress, type EndpointHealth } from '@/lib/rpc'
import { explorerUrl } from '@/lib/constants'
import { useT, useNum } from '@/lib/i18n'
import RpcSettings from './RpcSettings'

/** Set for the build by `scripts/upload-site.mjs`; empty in development. */
const BUILD_HASH = process.env.NEXT_PUBLIC_BUILD_HASH ?? ''

/**
 * "Verify" — one line in the footer, three quiet facts, nothing judged:
 * this build's hash, the vault's balances with the vault's and the
 * registry root's addresses, and "Burn: open" / "Burn: closed (12 of 60
 * minutes)" — the state the Burn page shows as a light, here with its
 * reason. Below it the RPC endpoints as the app sees them and the field
 * for the reader's own.
 */
export default function Verify() {
    const { t } = useT()
    const num = useNum()
    const [open, setOpen] = useState(false)
    const [state, setState] = useState<BurnState | null>(null)
    const [unreadable, setUnreadable] = useState(false)
    // has the first read answered? Until it has, the burn's row waits ("…") like the vault's: no state and not unreadable is
    // also what "not deployed" looks like
    const [read, setRead] = useState(false)
    const [rpc, setRpc] = useState(rpcSnapshot())
    const [shared, setShared] = useState(false)

    useEffect(() => {
        setShared(isSharedOrigin())
        const off = onRpcChange(() => setRpc(rpcSnapshot()))
        return off
    }, [])
    // the page knows when the card is open: on a phone the lobby's footer then leaves the bottom of the picture and flows
    // under it (app/globals.css)
    useEffect(() => {
        document.documentElement.classList.toggle('verify-open', open)
        return () => document.documentElement.classList.remove('verify-open')
    }, [open])

    useEffect(() => {
        if (!open) return
        let alive = true
        burnState()
            .then(s => { if (alive) { setState(s); setUnreadable(false); setRead(true) } })
            .catch(() => { if (alive) { setState(null); setUnreadable(true); setRead(true) } })
        return () => { alive = false }
    }, [open])

    const status = burnStatus(state, unreadable)
    const a = burnAddresses()
    const root = rootAddress()

    return (
        <div className="verify" data-testid="verify">
            {/* a small line of text, not a button */}
            <button type="button" className="verify-link" onClick={() => setOpen(v => !v)} aria-expanded={open}>
                {t('verifyLink')}
            </button>
            {open && (
                <div className="card" style={{ marginTop: 10, textAlign: 'left' }}>
                    <h3 style={{ marginTop: 0 }}>{t('verifyTitle')}</h3>
                    <table className="trades">
                        <tbody>
                            <tr><td>{t('verifyBuild')}</td><td className="mono hash" colSpan={2}>{BUILD_HASH || t('verifyBuildDev')}</td></tr>
                            <tr>
                                <td>{t('verifyVault')}</td>
                                <td className="mono" colSpan={2}>
                                    {state ? `${num(state.waiting, 6)} SOL · ${num(state.waitingUsdc, 2, 2)} USDC${state.pot !== null ? ` · ${num(state.pot, 0)} NIPPIN` : ''}` : unreadable ? t('verifyUnread') : read ? '—' : '…'}
                                    {a && <> · <a href={explorerUrl('address', a.vaultAuthority.toBase58())} target="_blank" rel="noreferrer">{a.vaultAuthority.toBase58().slice(0, 8)}…</a></>}
                                    {root && <> · {t('verifyRegistryRoot')} <a href={explorerUrl('address', root.toBase58())} target="_blank" rel="noreferrer">{root.toBase58().slice(0, 8)}…</a></>}
                                </td>
                            </tr>
                            <tr><td>{t('verifyBurn')}</td><td colSpan={2}>{read ? t(status.key, 'params' in status ? status.params : undefined) : '…'}</td></tr>
                        </tbody>
                    </table>
                    <h3>{t('rpcTitle')}</h3>
                    <table className="trades">
                        <tbody>
                            {rpc.map(({ endpoint, health }) => (
                                <tr key={endpoint.id}>
                                    {/* the two labels that are not names are words of the page's language */}
                                    <td>{endpoint.id === 'user' ? t('rpcLabelUser') : endpoint.id === 'build' ? t('rpcLabelBuild') : endpoint.label}</td>
                                    {/* scheme and host only: a pasted URL carries its key in the path or the query, and this is the panel readers show */}
                                    <td className="mono" style={{ fontSize: 12 }}>{shownAddress(endpoint.http)}</td>
                                    <td>{healthText(health, t)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {shared ? <p className="notice err">{t('sharedOriginNotice')}</p> : <RpcSettings />}
                </div>
            )}
        </div>
    )
}

function healthText(h: EndpointHealth, t: (k: string, p?: Record<string, string | number>) => string): string {
    switch (h.state) {
        case 'ok': return h.latencyMs !== null ? t('rpcOk', { ms: h.latencyMs }) : t('rpcOkPlain')
        case 'untested': return t('rpcUntested')
        case 'throttled': return t('rpcThrottled')
        case 'down': return t('rpcDown')
        case 'blocked': return t('rpcBlocked')
        case 'wrongChain': return t('rpcWrongChain')
    }
}
