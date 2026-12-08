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
/**
 * The rule of a built style sheet that holds a length in `dvh` outside `@supports (height:100dvh)`, or null. The source
 * writes such a length in `vh` and repeats it in `dvh` inside `@supports` (app/globals.css, the note at the gate's
 * rules); a `dvh` that stands outside has lost its `vh` fallback — to the minifier, which keeps the last of two
 * declarations in one rule — and a browser without `dvh` has no height there. A length counts where it stands in a rule:
 * the brace before it opens a block and the brace after it closes one. One walk through the sheet, no pattern that looks
 * back: a long text costs no more than its length.
 */
export function dvhWithoutFallback(text) {
    const css = String(text)
    if (!css.includes('dvh')) return null
    const open = /@supports\s*\(\s*height\s*:\s*100dvh\s*\)\s*\{/g
    // the sheet without its `@supports (height:100dvh)` blocks, each taken out with its braces balanced
    let outside = '', from = 0
    for (let m = open.exec(css); m; m = open.exec(css)) {
        let depth = 1, i = open.lastIndex
        for (; i < css.length && depth > 0; i++) { if (css[i] === '{') depth++; else if (css[i] === '}') depth-- }
        outside += css.slice(from, m.index)
        from = open.lastIndex = i
    }
    outside += css.slice(from)
    // what is left must hold no length in dvh inside a rule: the first rule that does is named, selector and all
    const length = /\d(?:\.\d+)?dvh\b/g
    let opened = -1, closed = -1, at = 0   // the last `{` and the last `}` before the place the walk has reached
    let end = -1                           // the first brace at or after it — looked for once per stretch, never twice over the same text
    for (let m = length.exec(outside); m; m = length.exec(outside)) {
        for (; at < m.index; at++) { if (outside[at] === '{') opened = at; else if (outside[at] === '}') closed = at }
        if (opened <= closed) continue                                   // not inside a block: a selector, a condition
        if (end < m.index) { end = m.index; while (end < outside.length && outside[end] !== '{' && outside[end] !== '}') end++ }
        if (outside[end] !== '}') continue                               // the brace after it opens another block, or there is none
        // the rule begins after the brace before its selector — the last `{` or `}` in front of the one that opened it
        let start = opened - 1
        while (start >= 0 && outside[start] !== '{' && outside[start] !== '}') start--
        return outside.slice(start + 1, end + 1).trim().slice(0, 160)
    }
    return null
}
/** The files of an export whose text is read before it goes out: its scripts, its style sheets, its pages. */
const isText = (f) => /\.(js|css|html)$/.test(f)
/**
 * Why the built scripts, styles and pages must not go out, or null: the source hash is in none of them, one names Google
 * Fonts, or a style sheet — a file whose name ends in `.css`, and no other: a script may hold the same letters in a
 * string — holds a height in `dvh` without its `vh` fallback. `files` are the export's file names and `read(name)`
 * answers a file's text; it is asked for the scripts, the style sheets and the pages, and for nothing else.
 */
export function contentStop({ files, read, hash }) {
    const texts = files.filter(isText).map(name => ({ name, text: String(read(name)) }))
    if (!texts.some(t => t.text.includes(hash))) return 'the export does not carry the source hash (NEXT_PUBLIC_BUILD_HASH)'
    if (texts.some(t => /fonts\.googleapis\.com|fonts\.gstatic\.com/.test(t.text))) return 'the export references Google Fonts'
    for (const t of texts) {
        const rule = t.name.endsWith('.css') ? dvhWithoutFallback(t.text) : null
        if (rule !== null) return `the built style sheet has a height in dvh without its vh fallback: ${rule} — a browser without dvh would have no height there`
    }
    return null
}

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
