/**
 * The plan of the site's upload, apart from the script that runs it.
 *
 * `scripts/upload-site.mjs` builds the export and uploads it. What it decides on the way — which name the manifest gives which
 * file, what the fallback is, which export must not go out, what a top-up buys, in which order the items are sent and what is
 * said when one of them fails — are functions here, the script calls them, and the gate runs them with a recorder in the
 * upload service's place (`tests/scripts-fake-rpc.test.mts`, section 20).
 *
 * No package and no network: the service is handed in as `turbo`, and its `upload` is the only call made here.
 */
import { extname } from 'node:path'

export const SUMS = 'SHA256SUMS'
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webp': 'image/webp', '.map': 'application/json' }
/** The Content-Type an item is tagged with: the checksum list is text, a file its extension's type. */
const contentType = (f) => f === SUMS ? 'text/plain; charset=utf-8' : TYPES[extname(f)] ?? 'application/octet-stream'

/** Why the built start page must not go out, or null: it carries no Content-Security-Policy. */
export const policyStop = (indexHtml) => String(indexHtml).includes('Content-Security-Policy') ? null : 'the export carries no CSP meta'
/** Why the built scripts, styles and pages must not go out, or null: the source hash is in none of them, or one names Google Fonts. */
export const contentStop = (texts, hash) =>
    !texts.some(t => t.includes(hash)) ? 'the export does not carry the source hash (NEXT_PUBLIC_BUILD_HASH)'
        : texts.some(t => /fonts\.googleapis\.com|fonts\.gstatic\.com/.test(t)) ? 'the export references Google Fonts' : null

/**
 * The manifest's keys, each with the file it names: every file under its own name, a page of the first level also without
 * `.html` (`catalog` → catalog.html; not the index, not the fallback), and the checksum list under its own name.
 */
export function keysOf(files) {
    const keys = {}
    for (const f of files) {
        keys[f] = f
        if (/^[^/]+\.html$/.test(f) && f !== 'index.html' && f !== '404.html') keys[f.slice(0, -5)] = f
    }
    keys[SUMS] = SUMS
    return keys
}

/**
 * The manifest: the index is `index.html`, the fallback the id of `404.html`, and every key carries the id of THE FILE IT NAMES
 * (`ids` is by file). A key whose file has no id is not written down as a key without one — it stops the manifest.
 */
export function manifestOf(keys, ids) {
    const missing = [...new Set(['404.html', 'index.html', ...Object.values(keys)])].filter(f => typeof ids[f] !== 'string' || ids[f] === '')
    if (missing.length) throw new Error(`no id for ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''}`)
    return {
        manifest: 'arweave/paths', version: '0.2.0',
        index: { path: 'index.html' }, fallback: { id: ids['404.html'] },
        paths: Object.fromEntries(Object.entries(keys).map(([k, f]) => [k, { id: ids[f] }])),
    }
}

/** The lamports a top-up sends: the credits that are missing at the service's price, a quarter on top, rounded up. */
export const topUpLamports = (need, have, wincPerSol) =>
    Number(((BigInt(need) - BigInt(have)) * 1_000_000_000n * 125n + BigInt(wincPerSol) * 100n - 1n) / (BigInt(wincPerSol) * 100n))

/**
 * Uploads every file, the checksum list after them and the manifest last. Resolves with `{ ids, manifest, id }` (`id` is the
 * manifest's). A stop — the service's error at any item — rejects with ONE sentence for the operator: at which item it
 * stopped, how many files are uploaded and paid for, that no manifest exists, and that the same command is run again.
 */
export async function uploadAll({ turbo, files, keys, read, log = console.log }) {
    // an item carries its type, which a gateway needs to serve it, and nothing else
    const tags = (type) => [{ name: 'Content-Type', value: type }]
    const ids = {}
    try {
        for (const f of [...files, SUMS]) {
            const r = await turbo.upload({ data: read(f), dataItemOpts: { tags: tags(contentType(f)) } })
            ids[f] = r.id
            log(`  ${r.id}  ${f}`)
        }
        const manifest = manifestOf(keys, ids)
        const m = await turbo.upload({ data: Buffer.from(JSON.stringify(manifest)), dataItemOpts: { tags: tags('application/x.arweave-manifest+json') } })
        return { ids, manifest, id: m.id }
    } catch (e) {
        const done = Object.keys(ids).length, all = files.length + 1
        const why = String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 160)
        throw new Error(`the upload stopped at ${done < all ? `file ${done + 1} of ${all}` : 'the manifest, the last item'} (${why}) — ${done} of ${all} files are uploaded and paid for, and NO manifest exists: the site has no address yet. Run the same command again (checklist step 11): every file is uploaded afresh, a few cents, and the manifest is written last.`)
    }
}
