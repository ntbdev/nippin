#!/usr/bin/env node
/**
 * Serves the export (`out/`) on this machine — the look at the built app
 * before it is uploaded (the guide's Part 9).
 *
 *   node scripts/serve-out.mjs                  # http://127.0.0.1:3000, until Ctrl-C
 *   node scripts/serve-out.mjs --port 4000
 *   node scripts/serve-out.mjs --dir <folder>   # another folder than out/
 *
 * Why a script of the tree's own: `npx serve out` would be a package no
 * lock file holds, fetched and run on the day, as the user whose home
 * holds the day's keys. This file loads nothing but Node's own modules.
 *
 * What it does, and no more: it listens on 127.0.0.1 only; it reads files
 * below the folder and nothing outside it — a link in the folder that leads
 * out of it is not followed; a path without an extension is the page of
 * that name (`/catalog` → `catalog.html`, as the manifest's keys make it on
 * a gateway); a path the export has no file at is the fallback page,
 * `404.html`, with status 404 (`docs/app.md`, "A path the app has no page
 * at", has what the gateways answer there). It sends nothing anywhere and
 * writes nothing.
 */
import { createServer } from 'node:http'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkArgs, startedAs } from './args.mjs'

const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
    '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.map': 'application/json',
}

/** The file a request path names below `dir`, or null: never a file outside the folder, whatever the path spells. */
export function fileFor(dir, rawUrl) {
    const root = resolve(dir)
    let path
    try { path = decodeURIComponent(String(rawUrl).split('?')[0].split('#')[0]) } catch { return null }
    if (path.includes('\0') || path.split(/[\\/]/).includes('..')) return null
    const file = resolve(root, '.' + (path.startsWith('/') ? path : '/' + path))
    if (file !== root && !file.startsWith(root + sep)) return null
    const inside = (p) => { try { const real = realpathSync(p), base = realpathSync(root); return real === base || real.startsWith(base + sep) } catch { return false } }
    const isFile = (p) => existsSync(p) && statSync(p).isFile() && inside(p)
    if (path === '/' || path === '') return isFile(join(root, 'index.html')) ? join(root, 'index.html') : null
    if (path.endsWith('/')) return null                              // a folder is no page: the fallback, as on a gateway
    if (isFile(file)) return file
    if (extname(file) === '' && isFile(file + '.html')) return file + '.html'
    return null
}

/**
 * Starts the server; resolves with its port (0 asks the system for a free one), its host and a `close`. The host is the address the
 * socket IS bound to, as the system reports it — not the word this function asked for.
 */
export function serveOut({ dir, port = 3000 }) {
    const root = resolve(dir), host = '127.0.0.1'
    const server = createServer((req, res) => {
        const dots = /(^|[\\/])\.\.([\\/]|$)/
        let spelt = String(req.url).split('?')[0]
        try { spelt = decodeURIComponent(spelt) } catch { /* judged below as it stands */ }
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { allow: 'GET, HEAD' }); return res.end() }
        if (dots.test(spelt) || spelt.includes('\0')) { res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('not a path of the export\n') }
        const file = fileFor(root, req.url)
        const fallback = join(root, '404.html')
        const send = (status, path) => {
            const body = readFileSync(path)
            res.writeHead(status, { 'content-type': path.endsWith('SHA256SUMS') ? TYPES['.txt'] : TYPES[extname(path)] ?? 'application/octet-stream', 'content-length': body.length, 'cache-control': 'no-store' })
            res.end(req.method === 'HEAD' ? undefined : body)
        }
        if (file) return send(200, file)
        if (existsSync(fallback)) return send(404, fallback)
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found\n')
    })
    return new Promise((done, failed) => {
        server.once('error', failed)
        server.listen(port, host, () => done({ port: server.address().port, host: server.address().address, close: () => new Promise(r => server.close(() => r())) }))
    })
}

if (startedAs(import.meta.url)) {
    const argv = process.argv.slice(2)
    checkArgs(argv, { usage: 'usage: node scripts/serve-out.mjs [--port <number>] [--dir <folder>]   (serves the export on http://127.0.0.1:<port>, 3000 unless named; Ctrl-C ends it)', values: { '--port': 1, '--dir': 1 } })
    const value = (name) => { const i = argv.indexOf(name); return i < 0 ? null : argv[i + 1] }
    const dir = value('--dir') ?? join(fileURLToPath(new URL('..', import.meta.url)), 'out')
    const port = Number(value('--port') ?? 3000)
    const stop = (message) => { console.error(message); process.exit(1) }
    if (!Number.isInteger(port) || port < 1 || port > 65535) stop(`--port needs a number from 1 to 65535 — got "${value('--port')}"`)
    if (!existsSync(join(dir, 'index.html'))) stop(`no export at ${dir} (no index.html in it) — build first: node scripts/upload-site.mjs --dry-run`)
    serveOut({ dir, port }).then(
        (s) => console.log(`the export of ${dir}\n  http://127.0.0.1:${s.port}/   (this machine only; Ctrl-C ends it)`),
        (e) => stop(e?.code === 'EADDRINUSE' ? `port ${port} is in use — name another: --port <number>` : `could not listen on port ${port}: ${String(e?.message ?? e).slice(0, 120)}`))
}
