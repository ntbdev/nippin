'use client'

import { useState } from 'react'
import { getUserRpc, setUserRpc, shownAddress, validateRpcUrl, rpcUrlProblem, resetProbe, type RpcUrlProblem } from '@/lib/rpc'
import { useT } from '@/lib/i18n'

/**
 * The reader's own RPC endpoint — the floor under everything: any https URL
 * with path and query kept verbatim (plain http for `localhost` only),
 * stored in this browser only, and "reset to the built-in list". If every
 * free endpoint vanishes the app still renders and reads again once
 * somebody pastes one here.
 *
 * The page reloads after a change: the Connection is built once at
 * start, named after the first endpoint of the list.
 *
 * The stored address is NOT put back into the field: a provider's key
 * lives in its path or its query, and this panel is what a reader
 * photographs when asked what the footer says. The field starts empty;
 * what is stored is named in its place the way the table names it
 * (scheme, host, "…"). To change it, paste the new address whole.
 */
export default function RpcSettings() {
    const { t } = useT()
    const current = getUserRpc()
    const [http, setHttp] = useState('')
    const [err, setErr] = useState<string | null>(null)

    // each refusal has its own sentence; what is kept is the sentence's KEY
    const keyOf = (why: RpcUrlProblem) => why === 'credentials' ? 'rpcHasCredentials' : why === 'plainHttp' ? 'rpcPlainHttp' : 'rpcInvalidHttp'
    function save() {
        const why = rpcUrlProblem(http)
        if (why) { setErr(keyOf(why)); return }
        if (!setUserRpc({ http: validateRpcUrl(http)! })) { setErr('sharedOriginNotice'); return }
        // Forget the probe and reload — do NOT probe here: a probe started in this dying page is aborted by the reload and
        // leaves every endpoint marked "down".
        resetProbe()
        window.location.reload()
    }
    function reset() {
        setUserRpc(null)
        setHttp(''); setErr(null)
        resetProbe()
        window.location.reload()
    }

    return (
        <div data-testid="rpc-settings">
            <label>{t('rpcYourHttp')}</label>
            <input aria-label={t('rpcYourHttp')} className="mono" value={http} onChange={e => setHttp(e.target.value)} placeholder={current ? shownAddress(current.http) : 'https://…'} inputMode="url" />
            {err && <div className="hint err">{t(err)}</div>}
            <div className="row" style={{ gap: 8, marginTop: 8 }}>
                <button onClick={save} disabled={!http.trim()}>{t('rpcSave')}</button>
                {current && <button className="ghost" onClick={reset}>{t('rpcReset')}</button>}
            </div>
            <p className="hint">{t('rpcHint')}</p>
        </div>
    )
}
