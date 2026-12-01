/**
 * What a TAB remembers without any storage.
 *
 * Every link of the export is a full page load (`<a href="./catalog">`:
 * the app lives under whatever path a gateway gives it, so it has no
 * router). Under a gateway PATH (`/<txid>/`) nothing may be written to
 * localStorage — it is shared with every other app on that gateway
 * (`isSharedOrigin`, lib/rpc.ts) — so without a memory of the tab the
 * gate would come back on EVERY page, and the language go back to the
 * browser's with it. That is the address `upload-site.mjs` prints and
 * the one the playbook names for an incident. A browser that refuses
 * site data is in the same case on the app's own address.
 *
 * `window.name` belongs to the tab: it survives a page load and is gone
 * with the tab. It is not a store — whatever page the tab shows next can
 * read and write it — so only two things go in that are no secret and
 * that nobody gains by forging: the fingerprint of the terms the reader
 * agreed to (public text; a forged one shows an app whose terms the
 * forger's reader has not seen, which a link past any gate does) and the
 * language. No address, no endpoint, no key.
 *
 * WHERE THE TAB'S WORD COUNTS. A tab's name is also what the page before
 * it wrote, or the link that opened it. The tab is the memory of a
 * browser that can keep nothing else, and only there is it read:
 *   - under a gateway path, where the storage may not be used;
 *   - on any address where the browser keeps nothing (asking for the
 *     storage throws, or a key written is not there to be read);
 *   - never inside another page's frame.
 * Where the browser keeps the stored mark, the stored mark alone
 * decides. What stays possible: in exactly the two places where the tab
 * is read, a link with a forged name still opens the app past the gate
 * for its reader.
 */
import { pageScripts, sharedPath } from './rpc.ts'

const PREFIX = 'nippin:'

type TabMemory = { ok?: string; lang?: 'en' | 'zh' }

/** True inside another page's frame. A frame that will not say what is around it is one. */
export function isFramed(): boolean {
    try {
        if (typeof window === 'undefined') return false
        return !!window.top && window.top !== window.self
    } catch { return true }
}

/** Whether this browser keeps anything for this address: one key written, read and taken away again. */
function storageKeeps(): boolean {
    try {
        const s = window.localStorage, k = 'nippinStorageCheck'
        s.setItem(k, '1')
        const kept = s.getItem(k) === '1'
        s.removeItem(k)
        return kept
    } catch { return false }
}

/** The tab's name as it is written, whether or not it counts here. */
function nameRead(): TabMemory {
    try {
        const name = typeof window === 'undefined' ? '' : String(window.name ?? '')
        if (!name.startsWith(PREFIX)) return {}
        const v = JSON.parse(name.slice(PREFIX.length)) as unknown
        if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
        const o = v as Record<string, unknown>
        const out: TabMemory = {}
        if (typeof o.ok === 'string' && o.ok.length <= 64) out.ok = o.ok
        if (o.lang === 'en' || o.lang === 'zh') out.lang = o.lang
        return out
    } catch { return {} }
}

export function tabRead(): TabMemory {
    const said = nameRead()
    if (said.ok === undefined && said.lang === undefined) return said   // nothing said: nothing to weigh, and no storage touched
    if (isFramed()) return {}
    let path = ''
    try { path = String(window.location.pathname) } catch { /* no address: not a gateway path */ }
    if (sharedPath(path, pageScripts())) return said                    // the shared storage is not touched, not even to look (a gateway path: the page's own scripts lie under it)
    return storageKeeps() ? {} : said
}

export function tabWrite(patch: TabMemory): void {
    try {
        if (typeof window === 'undefined') return
        window.name = PREFIX + JSON.stringify({ ...nameRead(), ...patch })
    } catch { /* a tab that refuses: the gate opens again on the next page */ }
}
