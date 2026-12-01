/**
 * Checks that the tree is the whole project — structurally.
 *
 *   node install-check.mjs          (the last step of `npm test`)
 *
 * Reads only. No network, no wallet, nothing modified.
 *
 * What it is: a structural check. It derives what it expects from the
 * code itself — the IDLs, the file tree, the dictionaries, the
 * environment the libraries read — and checks the things nothing else
 * checks:
 *
 *   1. the tree: every file the README's map, package.json's scripts and
 *      tests/run.mjs name exists; every test file is registered; the
 *      folders this check skips are folders the zip leaves out;
 *   2. what must stay absent: no key, no `.env.local`, no keyed RPC URL,
 *      no admin instruction (read off the IDL, and the IDL's list against
 *      the `pub fn` of the programs' source), no `getProgramAccounts`,
 *      no server, no dev buy, no fee line in a box;
 *   3. the app's view of the programs: every instruction discriminator
 *      the app sends equals the IDL's; version and schema; the error
 *      offsets; the IDL files' hashes as docs/binaries.sha records them;
 *   4. the two languages: the same keys, every key used, every used key
 *      present — the keys the code hands on as values among them;
 *   5. the environment: every NEXT_PUBLIC_ variable the code reads is in
 *      .env.local.example and the other way round;
 *   6. the export and its CSP, the README as the map, the six stages of
 *      `npm test` word for word.
 *
 * It reads; it executes nothing. No stage of `npm test` runs an
 * instruction of either program — the chain rehearsal does.
 *
 * The 47 constants the programs and the app share (fees, the ramp, the
 * allowance, the registry's decay table) are compared in
 * tests/stress6-burn.mts, which reads them out of the Rust source — that
 * is where a divergence shows, not here.
 */
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const read = (p) => { try { return readFileSync(join(root, p), 'utf8') } catch { return null } }
const exists = (p) => existsSync(join(root, p))
const json = (p) => { const s = read(p); return s === null ? null : JSON.parse(s.replace(/^\s*\/\/.*$/gm, '')) }   // tsconfig files carry // comments
/**
 * Source without its comments (a `//` inside a string is kept; and a `/*` inside one: `https://*.host` in a template opens no
 * comment).
 */
function codeOnly(source) {
    const s = source
    let out = '', inStr = null
    for (let i = 0; i < s.length; i++) {
        const c = s[i], n = s[i + 1]
        if (inStr) { if (c === '\\') { out += c + (s[++i] ?? ''); continue } if (c === inStr) inStr = null; out += c; continue }
        if (c === '"' || c === "'" || c === '`') { inStr = c; out += c; continue }
        if (c === '/' && n === '/') { while (i < s.length && s[i] !== '\n') i++; out += '\n'; continue }
        if (c === '/' && n === '*') { const end = s.indexOf('*/', i + 2); i = end < 0 ? s.length : end + 1; continue }
        out += c
    }
    return out
}
/**
 * Rust source without its comments. `codeOnly` cannot read Rust: a lifetime (`'info`) opens a "string" there. Only `"…"`
 * is a string here; what a string holds is kept unless `blank` is set (for counting braces).
 */
function rustCode(source, blank = false) {
    let out = '', i = 0, inStr = false
    const s = source
    while (i < s.length) {
        const c = s[i], n = s[i + 1]
        if (inStr) {
            if (c === '\\') { if (!blank) out += c + (n ?? ''); i += 2; continue }
            if (c === '"') { inStr = false; out += c; i++; continue }
            if (!blank) out += c
            i++; continue
        }
        if (c === '"') { inStr = true; out += c; i++; continue }
        if (c === '/' && n === '/') { while (i < s.length && s[i] !== '\n') i++; continue }
        if (c === '/' && n === '*') { const end = s.indexOf('*/', i + 2); i = end < 0 ? s.length : end + 2; continue }
        out += c; i++
    }
    return out
}
/** The text between the brace at `open` and its partner (the braces themselves left out); null when it never closes. */
function braced(code, open) {
    let depth = 0
    for (let i = open; i < code.length; i++) {
        if (code[i] === '{') depth++
        else if (code[i] === '}' && --depth === 0) return code.slice(open + 1, i)
    }
    return null
}
/** The names of the instructions a program's SOURCE has: every `pub fn` directly inside its `#[program]` module. */
function programFns(rustSource) {
    const code = rustCode(rustSource, true)
    const at = code.search(/#\[program\]\s*pub mod \w+\s*\{/)
    if (at < 0) return null
    const body = braced(code, code.indexOf('{', at))
    if (body === null) return null
    const names = []
    let depth = 0
    for (let i = 0; i < body.length; i++) {
        if (body[i] === '{') depth++
        else if (body[i] === '}') depth--
        else if (depth === 0 && body[i] === 'p' && !/\w/.test(body[i - 1] ?? ' ')) {
            const m = body.slice(i, i + 240).match(/^pub(?:\s*\([^)]*\))?\s+(?:(?:async|const|unsafe|default)\s+)*fn\s+(\w+)/)
            if (m) names.push(m[1])
        }
    }
    return names
}
/** The body of one instruction handler (`pub fn name(…) -> Result<()> { … }`), comments out, white space single; '' when it is not there. */
function handlerBody(rustSource, name) {
    const code = rustCode(rustSource)
    const at = code.search(new RegExp(`pub\\s+fn\\s+${name}\\s*[<(]`))
    if (at < 0) return ''
    return (braced(code, code.indexOf('{', code.indexOf('->', at))) ?? '').replace(/\s+/g, ' ')
}
/** The folders this check does not read — by path from the root. `scripts/make-zip.sh` leaves out the same ones (compared in section 1). */
const SKIPPED_FOLDERS = ['node_modules', 'ops/node_modules', '.next', 'out', 'rehearsal/ledger', '.git', 'burn-program/target', 'rehearsal/attack-wrapper/target', 'ops/throwaway/target']
/** Every file under `dir` (relative paths), skipping what is not source. */
function walk(dir, out = []) {
    let entries
    try { entries = readdirSync(join(root, dir), { withFileTypes: true }) } catch { return out }   // a folder that is gone holds nothing; section 1 names it
    for (const e of entries) {
        const p = dir ? `${dir}/${e.name}` : e.name
        if (SKIPPED_FOLDERS.includes(p)) continue
        if (e.isDirectory()) walk(p, out); else out.push(p)
    }
    return out
}
const sha256 = (p) => createHash('sha256').update(readFileSync(join(root, p))).digest('hex')
const sourceOf = (paths) => paths.map(p => codeOnly(read(p) ?? '')).join('\n')
const APP_SOURCE = () => walk('app').concat(walk('components'), walk('lib')).filter(p => /\.(ts|tsx|js|mjs)$/.test(p))

let failures = 0, ran = 0   // `ran`: this check's own lines, held to a number at its end
const line = (c = '-', n = 78) => c.repeat(n)
const check = (name, ok, note = '') => { ran++; if (!ok) failures++; console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name}${note ? `\n        ${note}` : ''}`) }
const section = (t) => console.log(`\n${t}\n${line()}`)
// A part of this check that cannot go on — a folder or a file it reads is gone — is a FAIL with a sentence and the closing line,
// not Node's stack trace.
process.on('uncaughtException', (e) => {
    console.log(`  FAIL  the check could not go on from here: ${String(e?.message ?? e).split('\n')[0]}\n        something it reads is missing or is not what it expects — the FAIL lines above name what is missing`)
    console.log(`\n${line('=')}\n${failures + 1} CHECK(S) FAILED. The tree is not whole.`)
    process.exit(1)
})

console.log(line('='))
console.log('INSTALLATION CHECK — structural')
console.log(line('='))

// --- 1. the tree ------------------------------------------------------------------------
section('1. THE TREE')
{
    const readme = read('README.md') ?? ''
    // the map: the ``` block under "Where everything is" names paths; each must exist
    const map = readme.split('## Where everything is')[1]?.split('```')[1] ?? ''
    const named = [...map.matchAll(/^([A-Za-z0-9_./-]+?)(?=\s{2,})/gm)].map(m => m[1].replace(/\/$/, ''))
        .concat([...map.matchAll(/\b([a-z0-9_-]+\.(?:mjs|mts|ts|tsx|sh|md|sha|json))\b/g)].map(m => m[1]))
    const dirs = named.filter(n => !n.includes('.') && n.length > 2)
    const missingDirs = dirs.filter(d => !exists(d))
    check(`every folder the README's map names exists (${dirs.length})`, dirs.length >= 8 && missingDirs.length === 0, missingDirs.join(', '))
    // the FILES the map names: an entry is a line that starts at the margin with its continuation lines; a file it names must be the
    // entry's own path, or lie under one of the folders the entry starts with
    const tree = walk('')
    const FILE = /(?<![*\w./-])((?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[a-z0-9]+)*\.(?:mjs|mts|ts|tsx|sh|md|sha|json|rs|webp|png))\b/g
    const entries = map.split('\n').reduce((acc, l) => { if (/^\S/.test(l)) acc.push(l); else if (acc.length) acc[acc.length - 1] += '\n' + l; return acc }, [])
    const lostFiles = [], namedFiles = new Set()
    for (const entry of entries) {
        const head = entry.split(/\s{2,}/)[0], first = entry.match(/^(\S+(?:\s\s\S+\/)*)/)[1].split(/\s+/).map(x => x.replace(/\/$/, ''))
        for (const m of entry.matchAll(FILE)) {
            const f = m[1]
            const found = tree.filter(t => t === f || first.some(d => t === `${d}/${f}` || (t.startsWith(`${d}/`) && t.endsWith(`/${f}`))) || (f.includes('/') && t === f))
            if (found.length) found.forEach(t => namedFiles.add(t)); else lostFiles.push(first.length === 1 && !f.includes('/') && first[0].length > 2 && !first[0].includes('.') ? `${first[0]}/${f}` : `${f} (${head})`)
        }
    }
    check(`every file the README's map names exists (${namedFiles.size})`, namedFiles.size >= 40 && lostFiles.length === 0, lostFiles.join(', '))
    // …and the other way round, where the map names the files one by one: a file in scripts/, ops/, rehearsal/ or docs/ that it does not name
    const ALSO = ['ops/package.json', 'ops/package-lock.json', 'ops/README.md', 'rehearsal/README.md']   // named in the list below or in section 3
    const WHOLE = { 'ops/throwaway/': 3, 'rehearsal/attack-wrapper/': 3, 'rehearsal/mainnet/': null, 'scripts/linux-build/': 2 }
    const inWhole = (t) => Object.keys(WHOLE).find(w => t.startsWith(w))
    // (a file one level further down is never "named": the map names such files by their folder)
    const unnamed = tree.filter(t => /^(scripts|ops|rehearsal|docs)\//.test(t) && !ALSO.includes(t) && !inWhole(t) && (t.split('/').length > 2 || !namedFiles.has(t)))
    const crowded = Object.entries(WHOLE).filter(([w, n]) => n !== null && tree.filter(t => t.startsWith(w)).length !== n).map(([w, n]) => `${w} holds ${tree.filter(t => t.startsWith(w)).length} files, ${n} are its own`)
    check('no file in scripts/, ops/, rehearsal/ or docs/ — or in a subfolder of them — that the README\'s map does not name',
        unnamed.length === 0 && crowded.length === 0 && Object.keys(WHOLE).every(w => readme.includes(`${w.split('/')[1]}/`)), [...unnamed, ...crowded].join(', '))
    const PUBLIC = ['brand/field-landscape-2x.webp', 'brand/field-landscape.webp', 'brand/field-portrait.webp', 'brand/icon.png', 'brand/logo-cut.webp', 'brand/logo.webp',
        'brand/object-build-2x.webp', 'brand/object-build.webp', 'brand/object-burn-2x.webp', 'brand/object-burn.webp', 'brand/object-catalog-2x.webp', 'brand/object-catalog.webp',
        'brand/object-new-2x.webp', 'brand/object-new.webp', 'brand/object-trending-2x.webp', 'brand/object-trending.webp', 'brand/og.png',
        'fonts/LICENSE-fredoka.txt', 'fonts/LICENSE-lilita-one.txt', 'fonts/fredoka-latin-400-normal.woff2', 'fonts/fredoka-latin-500-normal.woff2', 'fonts/fredoka-latin-600-normal.woff2',
        'fonts/fredoka-latin-700-normal.woff2', 'fonts/lilita-one-latin-400-normal.woff2'].map(f => `public/${f}`)
    const inPublic = tree.filter(t => t.startsWith('public/'))
    check(`public/ holds its ${PUBLIC.length} files and no other (everything in it is published with the site)`, inPublic.every(t => PUBLIC.includes(t)) && PUBLIC.every(f => inPublic.includes(f)),
        [...inPublic.filter(t => !PUBLIC.includes(t)), ...PUBLIC.filter(f => !inPublic.includes(f)).map(f => `missing: ${f}`)].join(', '))
    // …and at the top of the tree: the folders and files that belong there, what a build or an unpacked zip leaves there, nothing else
    const TOP = ['.env.local.example', '.gitignore', 'LICENSE', 'README.md', 'app', 'burn-program', 'components', 'docs', 'install-check.mjs', 'lib', 'next-env.d.ts', 'next.config.mjs', 'ops',
        'package-lock.json', 'package.json', 'public', 'rehearsal', 'scripts', 'tests', 'tsconfig.json', 'tsconfig.tests.json']
    const LEFT_BY_USE = ['node_modules', '.next', 'out', 'tsconfig.tsbuildinfo', '.env.local', '.env', 'SHA256SUMS', '.git', '.DS_Store']
    const strangers = readdirSync(root).filter(n => !TOP.includes(n) && !LEFT_BY_USE.includes(n) && !/^configs-created\.[a-z]+\.json$/.test(n))
    check(`nothing at the top of the tree but what belongs there (${TOP.length} names)`, strangers.length === 0 && TOP.every(n => exists(n)), strangers.concat(TOP.filter(n => !exists(n)).map(n => `missing: ${n}`)).join(', '))
    const docs = ['docs/program.md', 'docs/registry.md', 'docs/app.md', 'docs/config.md', 'docs/mainnet-guide.md', 'docs/launch-checklist.md', 'docs/incident-playbook.md', 'docs/binaries.sha',
        'rehearsal/README.md', 'ops/README.md', '.env.local.example', '.gitignore',
        'package-lock.json', 'burn-program/Cargo.lock']
    const missingDocs = docs.filter(d => !exists(d))
    check(`the four pages, the three operations documents, the hash record, the two READMEs, the env example, .gitignore and the two lock files exist (${docs.length})`, missingDocs.length === 0, missingDocs.join(', '))

    const zipFind = (read('scripts/make-zip.sh') ?? '').split('# 1. the file list')[1]?.split('-prune -o')[0] ?? ''
    const shipped = SKIPPED_FOLDERS.filter(p => !(p === '.git' ? /-name \.git\b/.test(zipFind) : new RegExp(`-path \\./${p.replace(/[.]/g, '\\.')}(\\s|$)`).test(zipFind)))
    check(`every folder this check skips (${SKIPPED_FOLDERS.length}, by path) is one the zip script leaves out by the same path`, zipFind !== '' && shipped.length === 0, shipped.length ? `skipped here, packed there: ${shipped.join(', ')}` : '')

    const pkg = json('package.json')
    const scriptFiles = Object.values(pkg.scripts).flatMap(cmd => [...cmd.matchAll(/\b((?:scripts|tests|rehearsal|ops)\/[A-Za-z0-9_./-]+\.(?:mjs|mts|sh)|install-check\.mjs)\b/g)].map(m => m[1]))
    const missingScripts = [...new Set(scriptFiles)].filter(f => !exists(f))
    check(`every file package.json's ${Object.keys(pkg.scripts).length} scripts name exists (${new Set(scriptFiles).size} files)`, missingScripts.length === 0, missingScripts.join(', '))

    const run = read('tests/run.mjs') ?? ''
    const runCode = codeOnly(run)
    const order = [...(runCode.match(/const ORDER = \[([\s\S]*?)\]/)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(m => m[1])
    const counted = [...(runCode.match(/const CHECKS = \{([\s\S]*?)\n\}/)?.[1] ?? '').matchAll(/^\s+'([^']+)':/gm)].map(m => m[1])
    const testFiles = (exists('tests') ? readdirSync(join(root, 'tests')) : []).filter(f => /\.m[jt]s$/.test(f) && f !== 'run.mjs').map(f => f.replace(/\.m[jt]s$/, ''))
    const unregistered = testFiles.filter(f => !order.includes(f)), absent = order.filter(f => !testFiles.includes(f))
    check(`every test file is in tests/run.mjs's order and the order names only files that exist (${testFiles.length})`, unregistered.length === 0 && absent.length === 0 && testFiles.length === 23,
        [unregistered.length ? `unregistered: ${unregistered.join(', ')}` : '', absent.length ? `absent: ${absent.join(', ')}` : ''].filter(Boolean).join('; '))
    {
        const uncounted = order.filter(n => !counted.includes(n)), strangers = counted.filter(n => !order.includes(n))
        check(`the launcher holds the number of checks of every test file (${counted.length}), fails a file that prints another number, and fails --all when the folder holds a file its list does not`,
            counted.length === order.length && uncounted.length === 0 && strangers.length === 0 && /TEST_FILES = 23\b/.test(runCode) && /names\.length !== TEST_FILES/.test(runCode) && /printed \$\{/.test(runCode),
            [uncounted.length ? `no count for: ${uncounted.join(', ')}` : '', strangers.length ? `counted, not in the order: ${strangers.join(', ')}` : ''].filter(Boolean).join('; '))
    }
    check('the README is the map: at most 400 lines, naming the four pages, the operations documents and the test launcher',
        readme.split('\n').length <= 400 && ['docs/program.md', 'docs/registry.md', 'docs/app.md', 'docs/config.md', 'docs/mainnet-guide.md', 'docs/launch-checklist.md', 'docs/incident-playbook.md', 'rehearsal/README.md', 'tests/run.mjs'].every(f => readme.includes(f)))
    check('both programs have their source, their tests and their IDL; the IDL files are the test-id builds docs/binaries.sha records — the interface alone: no `docs`, no description, and the documents build them with --no-docs',
        ['nippin-burn', 'nippin-registry'].every(p => exists(`burn-program/programs/${p}/src/lib.rs`) && exists(`burn-program/programs/${p}/src/tests.rs`) && exists(`burn-program/programs/${p}/Cargo.toml`))
        && exists('burn-program/programs/nippin-burn/tests/properties.rs')
        && ['nippin_burn', 'nippin_registry'].every(n => (read('docs/binaries.sha') ?? '').includes(`${sha256(`burn-program/idl/${n}.json`)}  burn-program/idl/${n}.json`))
        && ['nippin_burn', 'nippin_registry'].every(n => !/"docs"/.test(read(`burn-program/idl/${n}.json`) ?? '"docs"') && Object.keys(json(`burn-program/idl/${n}.json`)?.metadata ?? {}).join(',') === 'name,version,spec')
        && ['nippin-burn', 'nippin-registry'].every(p => !/^description\s*=/m.test(read(`burn-program/programs/${p}/Cargo.toml`) ?? 'description ='))
        && ((read('docs/mainnet-guide.md') ?? '').match(/^anchor idl build -p nippin_(burn|registry) +--no-docs +-o target\/idl\/nippin_\1\.json$/gm) ?? []).length === 2
        && /anchor idl build -p nippin_burn\s+--no-docs\s+-o target\/idl\/nippin_burn\.json/.test(read('docs/launch-checklist.md') ?? '')
        && !/anchor idl build -p \w+\s+-o/.test((read('docs/mainnet-guide.md') ?? '') + (read('docs/launch-checklist.md') ?? '')))
}

// --- 2. what must stay absent -----------------------------------------------------------------
section('2. WHAT MUST STAY ABSENT')
{
    const all = walk('')
    const keyFiles = all.filter(p => /-keypair\.json$|(^|\/)\.env$|(^|\/)\.env\.local$/.test(p) && p !== '.env.local')
    check('no keypair file and no .env file anywhere in the tree (a root .env.local is the build machine\'s, never the zip\'s)', keyFiles.length === 0, keyFiles.join(', '))
    const hiddenFiles = all.filter(p => p.split('/').some(part => part.startsWith('.')) && !['.gitignore', '.env.local.example', '.env.local'].includes(p))
    check('no hidden file but .gitignore and .env.local.example (and the build machine\'s root .env.local): one under app/, components/, lib/ or public/ changes the source hash', hiddenFiles.length === 0,
        hiddenFiles.length ? `${hiddenFiles.join(', ')} — delete (a Mac writes .DS_Store into every folder Finder has shown: find . -name .DS_Store -not -path '*/node_modules/*' -delete)` : '')
    if (all.includes('.env.local')) console.log('  note  .env.local is present: fine on the build machine (the guide\'s Part 9), never in the zip — the zip procedure excludes it; it is scanned for a keyed URL below')
    const NUM = String.raw`(?:0[xX][0-9a-fA-F]{1,2}|\d{1,3})`, SEP = String.raw`(?:[\s,'"\x60]|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)+`
    const arrayOf = (n) => new RegExp(String.raw`[\[(](?:${SEP})?(?:${NUM}${SEP}){${n - 1}}${NUM}(?:${SEP})?[\])]`)
    const KEY_ARRAYS = [arrayOf(64), arrayOf(32)]
    const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
    const fromBase58 = (s) => { let n = 0n; for (const c of s) n = n * 58n + BigInt(B58.indexOf(c)); const out = []; while (n > 0n) { out.unshift(Number(n & 255n)); n >>= 8n } for (const c of s) { if (c === '1') out.unshift(0); else break } return Buffer.from(out) }
    const publicKeyOf = (seed) => createPublicKey(createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' })).export({ type: 'spki', format: 'der' }).subarray(-32)
    const isKeypair = (b) => { try { return b.length === 64 && publicKeyOf(b.subarray(0, 32)).equals(b.subarray(32)) } catch { return false } }
    const carriesKey = (s) => KEY_ARRAYS.some(a => a.test(s))
        || [...s.matchAll(/(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{86,88}(?![1-9A-HJ-NP-Za-km-z])/g)].some(m => isKeypair(fromBase58(m[0])))
        || [...s.matchAll(/(?<![0-9a-fA-F])[0-9a-fA-F]{128}(?![0-9a-fA-F])/g)].some(m => isKeypair(Buffer.from(m[0], 'hex')))
        || [...s.matchAll(/(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{86}==/g)].some(m => isKeypair(Buffer.from(m[0], 'base64')))
    const snapshotFiles = new Set((() => { const m = json('rehearsal/mainnet/manifest.json'); return m ? ['rehearsal/mainnet/manifest.json', ...Object.values(m.programs).map(x => `rehearsal/mainnet/${x.file}`), ...Object.values(m.accounts).map(x => `rehearsal/mainnet/${x.file}`), ...Object.values(m.synthetic ?? {}).map(x => `rehearsal/mainnet/${x.file}`)] : [] })())
    const textOf = (p) => readFileSync(join(root, p)).toString('latin1').replace(/\0/g, '')
    // (this file is read like every other; the compiler's file index, which the zip leaves out, holds an array of 64 numbers)
    const secretArrays = all.filter(p => !snapshotFiles.has(p) && p !== 'tsconfig.tsbuildinfo').filter(p => carriesKey(textOf(p)))
    const strangers = all.filter(p => /^rehearsal\/mainnet\//.test(p) && !snapshotFiles.has(p))
    check('nothing sits in rehearsal/mainnet/ that the manifest does not name (the one folder the key scan does not read)', strangers.length === 0, strangers.join(', '))
    check('no file carries a secret key: an array of 64 or 32 byte-sized numbers in any spelling, or a keypair written in base58, hex or base64 (also as UTF-16, behind a NUL byte)', secretArrays.length === 0, secretArrays.join(', '))
    const gi = read('.gitignore') ?? ''
    check('.gitignore covers the keypairs, .env.local and the three build directories', ['**/deploy/*-keypair.json', '.env.local', 'burn-program/target/', 'rehearsal/attack-wrapper/target/', 'ops/throwaway/target/'].every(l => gi.split('\n').some(g => g.trim() === l)))
    const KEYED_URL = new RegExp(['api[-_]?key=[A-Za-z0-9_-]{8,}', '[a-z0-9-]+\\.solana-mainnet\\.quiknode\\.pro\\/[A-Za-z0-9]{16,}', 'alchemy\\.com\\/v2\\/[A-Za-z0-9_-]{16,}', '\\.rpcpool\\.com\\/[A-Za-z0-9-]{16,}', 'rpc\\.ankr\\.com\\/solana\\/[A-Za-z0-9]{32,}', 'helius-rpc\\.com\\/\\?'].join('|'), 'i')
    const keyed = all.filter(p => !snapshotFiles.has(p) && p !== 'tsconfig.tsbuildinfo').filter(p => {
        const s = textOf(p)
        // a keyed provider URL in any form the known providers use; `api-key=` must carry a value: the documents may NAME the parameter
        // without holding a key
        return KEYED_URL.test(s)
    })
    check('no keyed RPC URL (api-key=, or a QuickNode/Alchemy/Triton/Ankr/Helius URL with its key) in any text file', keyed.length === 0, keyed.join(', '))
    const envExample = read('.env.local.example') ?? ''
    check('.env.local.example ships no RPC default and no provider name', /^NEXT_PUBLIC_RPC_URL=\s*$/m.test(envExample) && !/helius|quicknode|alchemy|vercel/i.test(envExample))

    // the money program has no admin instruction: read off its IDL, not its prose
    const burnIdl = json('burn-program/idl/nippin_burn.json'), regIdl = json('burn-program/idl/nippin_registry.json')
    const names = burnIdl.instructions.map(i => i.name)
    // `reward_trade`: the rebate out of the pot, which only ever pays the signer who paid the app fee
    const expected = ['crank_burn_quoted', 'crank_burn_quoted_usdc', 'crank_claim', 'crank_claim_creation_fee', 'crank_claim_lp', 'initialize', 'record_price', 'star_token', 'reward_trade']
    check('the money program has exactly its nine instructions and none that sets, withdraws, updates, pauses or names an authority',
        names.length === 9 && expected.every(n => names.includes(n)) && !names.some(n => /set_|withdraw|update|pause|admin|authority|close|transfer/.test(n)))
    const signers = burnIdl.instructions.flatMap(i => i.accounts.filter(a => a.signer).map(a => `${i.name}.${a.name}`))
    check('the only signer any money-program instruction takes is the payer (no authority, no admin)', signers.every(s => /\.payer$/.test(s)), signers.filter(s => !/\.payer$/.test(s)).join(', '))
    check('the registry program has exactly its five instructions and signs only the payer',
        regIdl.instructions.length === 5 && ['initialize_registry', 'open_chunk', 'register', 'touch', 'record_position'].every(n => regIdl.instructions.some(i => i.name === n))
        && regIdl.instructions.flatMap(i => i.accounts.filter(a => a.signer)).every(a => a.name === 'payer'))
    for (const [label, file, idl] of [['money program', 'burn-program/programs/nippin-burn/src/lib.rs', burnIdl], ['registry', 'burn-program/programs/nippin-registry/src/lib.rs', regIdl]]) {
        const inSource = programFns(read(file) ?? ''), inIdl = idl.instructions.map(i => i.name)
        const extra = (inSource ?? []).filter(n => !inIdl.includes(n)), gone = inIdl.filter(n => !(inSource ?? []).includes(n))
        check(`the ${label}'s SOURCE has the instructions of its IDL file and no other (${inSource?.length ?? 0} pub fn in its #[program] module)`, inSource !== null && inSource.length === inIdl.length && extra.length === 0 && gone.length === 0,
            inSource === null ? `no #[program] module found in ${file}` : [extra.length ? `in the source, not in the IDL: ${extra.join(', ')}` : '', gone.length ? `in the IDL, not in the source: ${gone.join(', ')}` : ''].filter(Boolean).join('; '))
    }
    {
        const sources = ['burn-program/programs/nippin-burn/src/lib.rs', 'burn-program/programs/nippin-registry/src/lib.rs'].map(p => [p, rustCode(read(p) ?? '', true)])
        const words = sources.flatMap(([p, code]) => [...code.matchAll(/\bclose\s*=|\brealloc\b|\.close\s*\(|\bclose_account\b|\bCloseAccount\b|\bbpf_loader\w*|\bupgrade\w*|\bset_authority\b|\bSetAuthority\b/g)].map(m => `${p.split('/')[2]}: ${m[0]}`))
        const named = [['nippin-burn', burnIdl], ['nippin-registry', json('burn-program/idl/nippin_registry.json')]].flatMap(([n, idl]) => (idl?.instructions ?? []).flatMap(i => i.accounts.filter(a => /upgrade|bpf_loader/.test(a.name)).map(a => `${n} IDL: ${i.name}.${a.name}`)))
        check('neither program closes or reallocates an account, hands an authority on or touches the loader: no such word in either source (comments and texts aside), no such account in either IDL',
            sources.every(([, code]) => code.length > 1000) && words.length === 0 && named.length === 0, [...new Set([...words, ...named])].slice(0, 4).join(', '))
    }

    const app = sourceOf(APP_SOURCE())
    check('no getProgramAccounts anywhere in the app (the lists come from the registry)', !/getProgramAccounts/.test(app))
    check('the app is a static export: output "export", no api routes, no middleware, no server action',
        /output:\s*'export'/.test(codeOnly(read('next.config.mjs') ?? '')) && !exists('app/api') && !exists('middleware.ts') && !/['"]use server['"]/.test(app))
    check('no dev buy: the build script says so, and the app builds a pool with `createPool` and with none of the SDK\'s first-buy builders',
        /export const DEV_BUY_ALLOWED = false/.test(read('scripts/build.mjs') ?? '') && /\.createPool\(/.test(app) && !/create\w*FirstBuy/.test(app))
    const boxes = sourceOf(['components/BuySell.tsx', 'components/NippinSwap.tsx', 'components/StarBox.tsx', 'components/LaunchForm.tsx', 'components/BurnPanel.tsx', 'components/Catalog.tsx', 'app/page.tsx', 'app/build/page.tsx', 'app/burn/page.tsx', 'app/catalog/page.tsx'])
    // the fine print's body lives in components/FinePrint.tsx; /terms and the gate both render it
    check('no box shows a fee figure (APP_FEE_PCT appears in the fine print only)',
        !/APP_FEE_PCT/.test(boxes) && /APP_FEE_PCT/.test(read('components/FinePrint.tsx') ?? '') && /FinePrint/.test(read('app/terms/page.tsx') ?? ''))
}

// --- 3. the app's view of the programs ------------------------------------------------------
section('3. THE APP AND THE PROGRAMS')
{
    const burnIdl = json('burn-program/idl/nippin_burn.json'), regIdl = json('burn-program/idl/nippin_registry.json')
    const disc = (src, name) => { const m = src.match(new RegExp(`const IX_${name} = Buffer\\.from\\(\\[([0-9, ]+)\\]\\)`)); return m ? m[1].split(',').map(x => Number(x.trim())) : null }
    const checkIx = (lib, idl) => {
        const src = read(lib) ?? ''
        const consts = [...src.matchAll(/const IX_([A-Z_]+) = Buffer\.from/g)].map(m => m[1])
        const bad = []
        for (const c of consts) {
            const ix = idl.instructions.find(i => i.name === c.toLowerCase())
            if (!ix) { bad.push(`${c}: no such instruction in the IDL`); continue }
            if (JSON.stringify(disc(src, c)) !== JSON.stringify(ix.discriminator)) bad.push(`${c}: discriminator differs`)
        }
        for (const ix of idl.instructions) if (!consts.includes(ix.name.toUpperCase())) bad.push(`${ix.name}: the app has no builder constant`)
        return { n: consts.length, bad }
    }
    const b = checkIx('lib/burn.ts', burnIdl), r = checkIx('lib/registry.ts', regIdl)
    check(`every instruction the app builds has the IDL's discriminator, and the app builds every instruction (money program: ${b.n})`, b.bad.length === 0, b.bad.join('; '))
    check(`… and the registry (${r.n})`, r.bad.length === 0, r.bad.join('; '))
    const rsRaw = read('burn-program/programs/nippin-burn/src/lib.rs') ?? ''
    const rs = rustCode(rsRaw), ts = codeOnly(read('lib/burn.ts') ?? '')
    const rsV = rs.match(/pub const PROGRAM_VERSION: u8 = (\d+)/)?.[1], rsS = rs.match(/pub const STATS_SCHEMA: u8 = (\d+)/)?.[1]
    const tsV = ts.match(/export const PROGRAM_VERSION = (\d+)/)?.[1], tsS = ts.match(/export const STATS_SCHEMA = (\d+)/)?.[1]
    check(`program version and Stats schema agree between the program and the app (${rsV}/${rsS})`, rsV && rsV === tsV && rsS && rsS === tsS, `program ${rsV}/${rsS}, app ${tsV}/${tsS}`)
    check('the error codes start where the documents say: 7000 (money program) and 7500 (registry), 23 and 14 of them (RewardNotTopLevel 7021, NoTrade 7022)',
        burnIdl.errors[0].code === 7000 && burnIdl.errors.length === 23 && burnIdl.errors[21]?.name === 'RewardNotTopLevel' && burnIdl.errors[22]?.name === 'NoTrade' && regIdl.errors[0].code === 7500 && regIdl.errors.length === 14)
    const regRs = rustCode(read('burn-program/programs/nippin-registry/src/lib.rs') ?? '')
    const pinsOf = (code) => ['NIPPIN_CONFIG_SOL', 'NIPPIN_CONFIG_USDC', 'NIPPIN_DAMM_MIGRATION_CONFIG', 'NIPPIN_APP_FEE_WALLET', 'NIPPIN_BURN_PROGRAM'].filter(v => code.includes(`env!("${v}")`)).join(' ')
    check('both programs pin the two configs and the DAMM migration config at build time, the money program the fee wallet too and the registry the money program\'s id (an SBF build fails without them)',
        pinsOf(rs) === 'NIPPIN_CONFIG_SOL NIPPIN_CONFIG_USDC NIPPIN_DAMM_MIGRATION_CONFIG NIPPIN_APP_FEE_WALLET' && pinsOf(regRs) === 'NIPPIN_CONFIG_SOL NIPPIN_CONFIG_USDC NIPPIN_DAMM_MIGRATION_CONFIG NIPPIN_BURN_PROGRAM',
        `money program: ${pinsOf(rs)}; registry: ${pinsOf(regRs)}`)
    // The rebate is bound to the trade — the program reads the swap, caps the fee at the app's rate, refuses a
    // CPI'd reward and pays nothing (instead of failing) in a thin hour.
    const reward = handlerBody(rsRaw, 'reward_trade')
    check('read in the body of reward_trade: a reward that is not top-level is refused, the fee counted is capped at the app fee\'s share of the trade (SOL and USDC), the trade is read from the same transaction',
        reward.includes('require!(is_top_level_reward(&ixs, current), BurnError::RewardNotTopLevel);')
        && reward.includes('let counted_lamports = fee.lamports.min(app_fee_cap(trade.lamports));') && reward.includes('let counted_usdc = fee.usdc.min(app_fee_cap(trade.usdc));')
        && /trades_in\(/.test(reward) && !/fee\.lamports(?!\.min\(app_fee_cap\(trade\.lamports\)\))/.test(reward) && !/fee\.usdc(?!\.min\(app_fee_cap\(trade\.usdc\)\))/.test(reward),
        reward === '' ? 'no reward_trade handler found' : '')
    check('the pieces that rule is built from exist: the trade reader, the 0.45% rate, the top-level test, the two errors, a thin hour paying zero',
        /fn trades_in\(/.test(rs) && /APP_FEE_BPS: u64 = 45;/.test(rs) && /fn is_top_level_reward\(/.test(rs) && /RewardNotTopLevel/.test(rs) && /NoTrade/.test(rs)
        && /if coverage < MIN_HISTORY_COVERAGE \{\s*return Ok\(0\);/.test(rs) && /fn reference_mark_low\(/.test(rs) && /system_instruction::allocate\(/.test(rs))
    check('the two riders of the rebate and the paused state have their texts in both languages',
        ['optional_reward', 'optional_rewardAccount', 'burnClosedPaused'].every(k => ((read('lib/i18n.tsx') ?? '').match(new RegExp(`^\\s+${k}: '`, 'gm')) ?? []).length === 2))
    {
        const s6 = codeOnly(read('tests/stress6-burn.mts') ?? '')
        const rows = (name) => (s6.match(new RegExp(`const ${name}: \\[string, string\\]\\[\\] = \\[([\\s\\S]*?)\\n\\]`))?.[1].match(/\['[A-Z0-9_]+',/g) ?? []).length
        check(`the shared constants are compared in stress6, where the Rust source is read: ${rows('pairs')} of the money program, ${rows('regPairs')} of the registry, each list walked whole`,
            rows('pairs') === 28 && rows('regPairs') === 19 && /for \(const \[name, ts\] of pairs\) \{/.test(s6) && /for \(const \[name, ts\] of regPairs\) \{/.test(s6) && /'stress6-burn': \{ ok: [1-9]\d*/.test(codeOnly(read('tests/run.mjs') ?? '')))
    }
    // the hashes of the test-id builds, when the binaries are present (a fresh checkout has none)
    const sha = read('docs/binaries.sha') ?? ''
    const present = ['nippin_burn', 'nippin_registry'].filter(n => exists(`burn-program/target/deploy/${n}.so`))
    if (present.length) {
        const off = present.filter(n => !sha.includes(`${sha256(`burn-program/target/deploy/${n}.so`)}  burn-program/target/deploy/${n}.so`))
        check(`the built binaries present are the ones docs/binaries.sha records (${present.length})`, off.length === 0, off.length ? `${off.join(', ')} — rebuilt with other addresses (after the MAINNET build of step 4 this is expected: verify-binary is that file's check), or the record is stale` : '')
    } else console.log('  —     no built binaries in burn-program/target/deploy (a fresh checkout): the hashes are not compared here')
}

// --- 4. the two languages ---------------------------------------------------------------------
section('4. THE TWO LANGUAGES')
{
    const src = read('lib/i18n.tsx') ?? ''
    const keysOf = (name) => { const body = src.split(`const ${name}: Record<string, string> = {`)[1]?.split('\n}\n')[0] ?? ''; return [...body.matchAll(/^    ([A-Za-z0-9_]+): /gm)].map(m => m[1]) }
    const en = keysOf('en'), zh = keysOf('zh')
    const onlyEn = en.filter(k => !zh.includes(k)), onlyZh = zh.filter(k => !en.includes(k))
    check(`English and Chinese have the same keys (${en.length})`, en.length > 300 && onlyEn.length === 0 && onlyZh.length === 0, [onlyEn.length ? `en only: ${onlyEn.join(', ')}` : '', onlyZh.length ? `zh only: ${onlyZh.join(', ')}` : ''].filter(Boolean).join('; '))
    {
        const textsOf = (name) => { const body = codeOnly(src).split(`const ${name}: Record<string, string> = {`)[1]?.split('\n}\n')[0] ?? ''; return Object.fromEntries(body.split(/^(?=    [A-Za-z0-9_]+: )/m).map(e => [e.match(/^    ([A-Za-z0-9_]+): /)?.[1], e]).filter(([k]) => k)) }
        const E = textsOf('en'), Z = textsOf('zh')
        const holes = (text) => [...new Set([...text.matchAll(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g)].map(m => m[1]))].sort().join(',')
        const differ = en.filter(k => zh.includes(k) && holes(E[k] ?? '') !== holes(Z[k] ?? '')).map(k => `${k}: en {${holes(E[k])}} zh {${holes(Z[k])}}`)
        check('every sentence carries the same {placeholders} in both languages', Object.keys(E).length === en.length && differ.length === 0, differ.slice(0, 4).join('; '))
        const digits = (text) => [...(text.replace(/^    [A-Za-z0-9_]+: /, '').replace(/\{[a-zA-Z][a-zA-Z0-9]*\}/g, '').match(/\d/g) ?? [])].sort().join('')
        const digitsDiffer = en.filter(k => zh.includes(k) && digits(E[k] ?? '') !== digits(Z[k] ?? '')).map(k => `${k}: en ${digits(E[k]) || '-'} zh ${digits(Z[k]) || '-'}`)
        check('every sentence carries the same digits in both languages', digitsDiffer.length === 0, digitsDiffer.slice(0, 4).join('; '))
    }
    const dup = en.filter((k, i) => en.indexOf(k) !== i)
    check('no key is defined twice', dup.length === 0, dup.join(', '))
    const app = sourceOf(APP_SOURCE().filter(p => p !== 'lib/i18n.tsx'))
    /** The text inside the bracket that opens at `at` (the brackets left out), or null when it never closes. */
    const group = (code, at) => { const open = code[at], close = { '(': ')', '{': '}', '[': ']' }[open]; let depth = 0, q = null; for (let i = at; i < code.length; i++) { const c = code[i]; if (q) { if (c === '\\') i++; else if (c === q) q = null; continue } if (c === "'" || c === '"' || c === '`') { q = c; continue } if (c === open) depth++; else if (c === close && --depth === 0) return code.slice(at + 1, i) } return null }
    /** A text split at its top-level commas. */
    const parts = (text) => { const out = []; let depth = 0, q = null, last = 0; for (let i = 0; i < text.length; i++) { const c = text[i]; if (q) { if (c === '\\') i++; else if (c === q) q = null; continue } if (c === "'" || c === '"' || c === '`') { q = c; continue } if ('({['.includes(c)) depth++; else if (')}]'.includes(c)) depth--; else if (c === ',' && depth === 0) { out.push(text.slice(last, i)); last = i + 1 } } out.push(text.slice(last)); return out }
    /** The property names of an object literal's text; null when it spreads another object into itself. */
    const propsOf = (obj) => { const names = []; for (const p of parts(obj)) { const s = p.trim(); if (!s) continue; if (s.startsWith('...')) return null; const m = s.match(/^([A-Za-z_$][\w$]*)\s*(:|$)/) ?? s.match(/^'([^']+)'\s*:/); if (m) names.push(m[1]) } return names }
    const holesOf = (key) => { const m = src.match(new RegExp(`^    ${key}: (.*)$`, 'm')); return m ? [...new Set([...m[1].matchAll(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g)].map(x => x[1]))] : [] }
    const NOT_A_KEY = { 'components/TokenDetail.tsx': ['X', 'Telegram', 'Discord'], 'components/LaunchForm.tsx': ['X', 'Telegram', 'Discord'] }   // three link labels that are names, not sentences
    const used = new Map(), unfilled = []
    const lacks = (key, names, where) => { if (names) for (const h of holesOf(key)) if (!names.includes(h)) unfilled.push(`${where}: '${key}' wants {${h}} and is handed {${names.join(', ')}}`) }
    for (const file of APP_SOURCE().filter(p => p !== 'lib/i18n.tsx')) {
        const code = codeOnly(read(file) ?? '')
        const ask = (key) => { if (!(NOT_A_KEY[file] ?? []).includes(key)) used.set(key, file) }
        for (const m of code.matchAll(/(?<![\w.$])t\(/g)) {
            const args = group(code, m.index + 1); if (args === null) continue
            const [first, second] = parts(args)
            // every quoted word of the first argument but the operand of a comparison: `t(a === 'x' ? 'keyOne' : 'keyTwo')` asks for two keys
            const keys = [...first.matchAll(/'([A-Za-z][A-Za-z0-9_]*)'/g)].filter(k => !/[=!]==?$/.test(first.slice(0, k.index).trimEnd()) && !/^[=!]==?/.test(first.slice(k.index + k[0].length).trimStart())).map(k => k[1])
            keys.forEach(ask)
            if (second && second.trim().startsWith('{')) for (const k of keys) lacks(k, propsOf(group(second.trim(), 0) ?? ''), file)
        }
        if (file.startsWith('components/')) for (const m of code.matchAll(/\b(?:step|label):\s*'([A-Za-z][A-Za-z0-9_]*)'/g)) ask(m[1])
        if (file === 'components/FinePrint.tsx') for (const m of code.matchAll(/\{\s*k:\s*'([A-Za-z][A-Za-z0-9_]*)'\s*(?:,\s*p:\s*(\{))?/g)) {
            ask(m[1])
            if (m[2]) lacks(m[1], propsOf(group(code, m.index + m[0].length - 1) ?? ''), file); else if (holesOf(m[1]).length) unfilled.push(`${file}: '${m[1]}' wants {${holesOf(m[1]).join(', ')}} and is handed nothing`)
        }
        if (file.startsWith('lib/')) for (const m of code.matchAll(/\b(?:error|key):\s*'([A-Za-z][A-Za-z0-9_]*)'\s*,\s*params:\s*(\{)/g)) lacks(m[1], propsOf(group(code, m.index + m[0].length - 1) ?? ''), file)
    }
    const missing = [...used].filter(([k]) => !en.includes(k) || !zh.includes(k))
    check(`every key the code asks for exists in both languages — as the first argument of t(…) in any form, as a step, a label, an entry of the fine print (${used.size} keys)`,
        used.size >= 340 && missing.length === 0, missing.map(([k, f]) => `${k} (${f})`).join(', '))
    check('every sentence is handed the figures it wants: the names a call gives cover the sentence\'s {placeholders} (t(key, {…}), the fine print\'s { k, p }, { error | key, params } in lib/)',
        unfilled.length === 0, unfilled.slice(0, 4).join('; '))
    const NOT_A_TEXT = { 'lib/constants.ts': ['SOL', 'USDC'], 'lib/image.ts': ['unreadable'] }   // the two quotes' own keys; a message caught where it is thrown
    const handedOn = new Map()
    const note = (key, file) => { if (!(NOT_A_TEXT[file] ?? []).includes(key)) handedOn.set(key, file) }
    for (const file of APP_SOURCE().filter(p => p !== 'lib/i18n.tsx')) {
        const code = codeOnly(read(file) ?? '')
        for (const m of code.matchAll(/\berror:\s*'([A-Za-z][A-Za-z0-9_]*)'/g)) note(m[1], file)
        if (file.startsWith('lib/')) {
            for (const m of code.matchAll(/\bkey:\s*'([A-Za-z][A-Za-z0-9_]*)'/g)) note(m[1], file)
            for (const m of code.matchAll(/new Error\('([a-z][A-Za-z0-9]*)'\)/g)) note(m[1], file)
            for (const table of code.matchAll(/const [A-Z_]*MESSAGES: Record<number, string> = \{([\s\S]*?)\}/g)) for (const m of table[1].matchAll(/:\s*'([A-Za-z][A-Za-z0-9_]*)'/g)) note(m[1], file)
        }
    }
    const noText = [...handedOn].filter(([k]) => !en.includes(k) || !zh.includes(k))
    check(`every key the code hands on as a value (error: '…', key: '…', the code tables, a thrown one-word message) has its text in both languages (${handedOn.size})`,
        handedOn.size >= 80 && noText.length === 0, noText.map(([k, f]) => `${k} (${f})`).join(', '))
    // a key is "used" when its name appears as a string anywhere in the app, or it belongs to a family the code builds
    // dynamically — a template `family_${…}` handed to t(), directly or through a variable (NippinSwap keeps the refusal key in state)
    const dynamic = [...new Set([...app.matchAll(/`([A-Za-z0-9]+_)\$\{/g)].map(m => m[1]))]
    const unused = en.filter(k => !new RegExp(`['"\`]${k}['"\`]`).test(app) && !dynamic.some(prefix => k.startsWith(prefix)))
    check(`every key is used by the code (${dynamic.length} dynamic families: ${dynamic.join(', ')})`, unused.length === 0, unused.length ? `unused: ${unused.join(', ')}` : '')
    check('<html lang> follows the chosen language on load and on click', (codeOnly(src).match(/document\.documentElement\.lang = /g) ?? []).length >= 2)
}

// --- 5. the environment -----------------------------------------------------------------------
section('5. THE ENVIRONMENT')
{
    const BUILD_TIME = ['NEXT_PUBLIC_BUILD_HASH']   // set by upload-site.mjs for `next build`, never by a person
    const varsOf = (code) => new Set([...code.matchAll(/process\.env\.(NEXT_PUBLIC_[A-Z0-9_]+)/g)].map(m => m[1]).concat([...code.matchAll(/env\('(NEXT_PUBLIC_[A-Z0-9_]+)'\)/g)].map(m => m[1])).filter(v => !BUILD_TIME.includes(v)))
    // two readers, held apart: a variable only a launch script mentions is not one the app reads
    const appVars = varsOf(sourceOf(APP_SOURCE())), scriptVars = varsOf(sourceOf(['scripts/upload-site.mjs', 'scripts/create-lookup-table.mjs', 'scripts/initialize.mjs']))
    const readVars = new Set([...appVars, ...scriptVars])
    const example = read('.env.local.example') ?? ''
    const inExample = new Set([...example.matchAll(/^(NEXT_PUBLIC_[A-Z0-9_]+)=/gm)].map(m => m[1]))
    const notDocumented = [...readVars].filter(v => !inExample.has(v)), notRead = [...inExample].filter(v => !appVars.has(v))
    check(`every NEXT_PUBLIC_ variable the app or a launch script reads is in .env.local.example, and the example names only variables the app itself reads (${appVars.size})`,
        notDocumented.length === 0 && notRead.length === 0, [notDocumented.length ? `undocumented: ${notDocumented.join(', ')}` : '', notRead.length ? `unread: ${notRead.join(', ')}` : ''].filter(Boolean).join('; '))
    check('the build pins the five addresses from the environment (cargo-build-sbf per manifest — docs/mainnet-guide.md Part 5; the fee wallet); the guide, the checklist and verify-binary name the same five',
        ['NIPPIN_CONFIG_SOL', 'NIPPIN_CONFIG_USDC', 'NIPPIN_BURN_PROGRAM', 'NIPPIN_DAMM_MIGRATION_CONFIG', 'NIPPIN_APP_FEE_WALLET'].every(v => (read('docs/mainnet-guide.md') ?? '').includes(v) && (read('docs/launch-checklist.md') ?? '').includes(v) && (read('scripts/verify-binary.mjs') ?? '').includes(v)))
}

// --- 6. the export, the CSP -------------------------------------------------------
section('6. THE EXPORT AND ITS CSP')
{
    const layout = codeOnly(read('app/layout.tsx') ?? '')
    const CSP_WANT = [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' blob: data:",
        "font-src 'self' data:",
        "connect-src 'self' https: wss: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*",
        'frame-src https://connect.solflare.com',
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
    ]
    const cspBody = layout.match(/export const CSP = \[\n([\s\S]*?)\n\]\.join\('; '\)/)?.[1] ?? null
    const cspHave = cspBody === null ? null : cspBody.split('\n').map(l => l.trim()).filter(Boolean).map(l => l.match(/^(["'`])(.*)\1,?$/)?.[2] ?? `(not one string: ${l})`)
    const cspDiff = cspHave === null ? ['`export const CSP = [ … ].join(\'; \')` not found in the code of app/layout.tsx']
        : [...cspHave.filter(d => !CSP_WANT.includes(d)).map(d => `not expected: ${d}`), ...CSP_WANT.filter(d => !cspHave.includes(d)).map(d => `missing: ${d}`), ...(cspHave.length !== new Set(cspHave).size ? ['a directive is written twice'] : [])]
    check('the CSP is a <meta> and its eleven directives are exactly the expected ones, read from the code: self + inline scripts, https/wss (+ localhost) connections, no objects, no base, no forms',
        /<meta httpEquiv="Content-Security-Policy" content=\{CSP\} \/>/.test(layout) && cspDiff.length === 0 && !/fonts\.googleapis\.com/.test(layout), cspDiff.join(' | '))
    const imgSrc = (cspHave ?? []).filter(d => d.startsWith('img-src ')).map(d => d.split(' ').slice(1).sort().join(' '))
    check('an image is drawn from the app\'s own files, a blob or a data URI and from no other host: the CSP\'s img-src names none',
        imgSrc.length === 1 && imgSrc[0] === "'self' blob: data:", imgSrc.join(' | ') || 'no img-src directive')
    const metaCode = codeOnly(read('lib/metadata.ts') ?? '')
    const fetches = [...metaCode.matchAll(/\bfetch\(([^;]*?)\)\s*(?:\.|;|\n)/g)].map(m => m[1])
    check(`a token's document is fetched with redirects refused, without credentials and without a referrer — every fetch of lib/metadata.ts (${fetches.length}), read from the code`,
        fetches.length >= 1 && fetches.every(f => /redirect: 'error'/.test(f) && /credentials: 'omit'/.test(f) && /referrerPolicy: 'no-referrer'/.test(f)), fetches.filter(f => !(/redirect: 'error'/.test(f) && /credentials: 'omit'/.test(f) && /referrerPolicy: 'no-referrer'/.test(f))).map(f => f.replace(/\s+/g, ' ').slice(0, 90)).join(' | '))
    check('no referrer leaves the app', /<meta name="referrer" content="no-referrer" \/>/.test(layout))
    // the gate: the logo large, the fine print in a window, the button live only once the text is read to its end; nothing of the app
    // renders before the click; the click is remembered per browser ("remember") as the fine print's fingerprint, in localStorage
    // under the same shared-origin rule as the language — no cookie anywhere
    const shell = codeOnly(read('components/Shell.tsx') ?? ''), gate = codeOnly(read('components/Gate.tsx') ?? ''), fine = codeOnly(read('components/FinePrint.tsx') ?? '')
    check('the gate stands before the app: Shell renders Gate alone until the click, Gate enables its button on the sentinel at the end of the text and the restricted-country tick',
        /if \(!opened\) return <Gate onApply=/.test(shell) && /new IntersectionObserver\(/.test(gate) && (gate.match(/<button\b/g) ?? []).length === 1 && /<button[^>]*\sdisabled=\{!reached \|\| !confirmed\}[^>]*\sonClick=\{onApply\}/.test(gate)
        && /type="checkbox"/.test(gate) && /t\('gateCountry'\)/.test(gate) && /<FinePrint plain \/>/.test(gate)
        && !/localStorage|sessionStorage|document\.cookie/.test(gate))
    // the star box says what the program does with the NIPPIN: "into the vault".
    const i18nSrc = read('lib/i18n.tsx') ?? ''
    const text = (k) => (i18nSrc.match(new RegExp(`^    ${k}: '([^']*)'`, 'm')) ?? [])[1] ?? ''
    const starBox = codeOnly(read('components/StarBox.tsx') ?? ''), finePrint = fine
    const textZh = (k) => ([...i18nSrc.matchAll(new RegExp(`^    ${k}: '([^']*)'`, 'gm'))][1] ?? [])[1] ?? ''   // the second line of a key is the Chinese one
    check(`the star sentences are the running program's in both languages — "into the vault", the rewards pot`,
        /goes into the vault/.test(text('starsWhat')) && !/is burned/.test(text('starsWhat')) && /rewards pot/.test(text('termsHow3')) && !/is burned/.test(text('termsHow3')) && /rewards pot/.test(text('feesStars1'))
        && /进入金库/.test(textZh('starsWhat')) && /奖励池/.test(textZh('termsHow3')) && /奖励池/.test(textZh('feesStars1')) && ![textZh('starsWhat'), textZh('termsHow3'), textZh('feesStars1')].some(s => /销毁/.test(s))
        && /t\('starsWhat'\)/.test(starBox)
        && /'termsHow3'/.test(finePrint) && /'termsHow4'/.test(finePrint) && /'feesStars1'/.test(finePrint) && /'termsHowRewards'/.test(finePrint) && /'feesRewards1'/.test(finePrint))
    check('the click is remembered as the fine print\'s fingerprint (both languages, every figure), not under a shared gateway path, never as a cookie',
        /export const FINE_PRINT_MARK/.test(fine) && /rawTexts\(k\)/.test(fine) && /readMark\(\) === FINE_PRINT_MARK/.test(shell)
        && /if \(!isSharedOrigin\(\)\) window\.localStorage\.setItem\(READ_KEY, FINE_PRINT_MARK\)/.test(shell) && !/document\.cookie/.test(shell + fine))
    const fonts = ['lilita-one-latin-400-normal', 'fredoka-latin-400-normal', 'fredoka-latin-500-normal', 'fredoka-latin-600-normal', 'fredoka-latin-700-normal']
    check('the faces are self-hosted with their licences and declared with page-relative URLs; the logo and the lobby\'s field pictures are in the tree with page-relative paths (the CSP allows self only; nothing is fetched elsewhere)',
        fonts.every(f => exists(`public/fonts/${f}.woff2`) && new RegExp(`'${f}'`).test(layout)) && exists('public/fonts/LICENSE-lilita-one.txt') && exists('public/fonts/LICENSE-fredoka.txt')
        && /url\('\.\/fonts\/\$\{file\}\.woff2'\)/.test(layout) && /font-src 'self' data:/.test(layout) && !/url\(\s*['"]?[^)]*\.(woff2?|ttf|otf)/.test(read('app/globals.css') ?? '')
        && exists('public/brand/logo.webp') && exists('public/brand/logo-cut.webp') && /src="\.\/brand\/logo\.webp"/.test(gate) && /src="\.\/brand\/logo-cut\.webp"/.test(shell)
        && ['field-landscape', 'field-landscape-2x', 'field-portrait', 'object-build', 'object-build-2x', 'object-burn', 'object-burn-2x', 'object-catalog', 'object-catalog-2x', 'object-trending', 'object-trending-2x', 'object-new', 'object-new-2x'].every(f => exists(`public/brand/${f}.webp`)) && /\.\/brand\/field-portrait\.webp/.test(read('app/page.tsx') ?? ''))
    const manifest = json('rehearsal/mainnet/manifest.json')
    if (manifest) {
        const absent = Object.values(manifest.programs).map(p => `rehearsal/mainnet/${p.file}`).concat(Object.values(manifest.accounts).map(a => `rehearsal/mainnet/${a.file}`)).filter(f => !exists(f))
        check(`the rehearsal snapshot is complete: the 9 programs and 38 accounts it is made of are in the manifest (${Object.keys(manifest.programs).length} and ${Object.keys(manifest.accounts).length}) and exist, the Program Metadata program among them`,
            absent.length === 0 && 'program_metadata' in manifest.programs && Object.keys(manifest.programs).length === 9 && Object.keys(manifest.accounts).length === 38, absent.join(', '))
        const entries = [...Object.values(manifest.programs), ...Object.values(manifest.accounts), ...Object.values(manifest.synthetic ?? {})]
        const off = entries.filter(e => { const b = exists(`rehearsal/mainnet/${e.file}`) ? readFileSync(join(root, 'rehearsal', 'mainnet', e.file)) : null; return !b || !/^[0-9a-f]{64}$/.test(e.sha256 ?? '') || createHash('sha256').update(b).digest('hex') !== e.sha256 }).map(e => `rehearsal/mainnet/${e.file}`)
        check(`the rehearsal snapshot is the bytes its manifest pins: ${entries.length} files, each with its sha256 (rehearsal/validator.sh compares them again before it loads one)`,
            off.length === 0 && /fetch-mainnet\.mjs" --verify --dir "\$SNAP" \|\| \{[^\n]*exit 1/.test(read('rehearsal/validator.sh') ?? ''), off.join(', '))
    } else {
        check('the rehearsal snapshot is there (rehearsal/mainnet/manifest.json)', false, 'no rehearsal snapshot: the zip carries it and the chain rehearsal and the gate\'s scripts test read it — it is made by rehearsal/fetch-mainnet.mjs')
        check('the rehearsal snapshot is the bytes its manifest pins', false, 'no manifest to compare with')
    }
    const ops = json('ops/package.json')
    check('ops/ pins its own packages, the Program Metadata CLI among them, with a lock file', Boolean(ops?.dependencies?.['@solana-program/program-metadata']) && exists('ops/package-lock.json'))
    const tsc = json('tsconfig.tests.json')
    check('the tests, the rehearsal and the adversarial run are type-checked (tsconfig.tests.json, run by `npm run typecheck`, the first step of `npm test`)',
        Boolean(tsc) && JSON.stringify(tsc.include).includes('tests/**/*.mts') && JSON.stringify(tsc.include).includes('rehearsal/*.mts')
        && JSON.stringify(tsc.exclude ?? []) === JSON.stringify(['node_modules', 'ops'])
        && /tsconfig\.tests\.json/.test(json('package.json').scripts.typecheck ?? '') && /^npm run typecheck/.test(json('package.json').scripts.test),
        tsc && JSON.stringify(tsc.exclude ?? []) !== JSON.stringify(['node_modules', 'ops']) ? `tsconfig.tests.json excludes ${JSON.stringify(tsc.exclude)}` : '')
    const scripts = json('package.json').scripts
    {
        const tests = (p) => { const s = rustCode(read(p) ?? ''); return { n: (s.match(/#\[test\]/g) ?? []).length, ignored: (s.match(/#\[ignore/g) ?? []).length } }
        const money = tests('burn-program/programs/nippin-burn/src/tests.rs'), props = tests('burn-program/programs/nippin-burn/tests/properties.rs'), registry = tests('burn-program/programs/nippin-registry/src/tests.rs')
        check('the Rust tests are the number the gate runs — 89 of the money program, 13 properties, 25 of the registry — and none is marked #[ignore]',
            money.n === 89 && props.n === 13 && registry.n === 25 && money.ignored + props.ignored + registry.ignored === 0, `${money.n} / ${props.n} / ${registry.n}; ${money.ignored + props.ignored + registry.ignored} ignored`)
        const verify = codeOnly(read('scripts/verify.mjs') ?? ''), compare = codeOnly(read('scripts/compare.mjs') ?? '')
        check('`npm run validate` holds its own numbers: verify.mjs fails unless its 101 checks ran, compare.mjs unless 20 values were compared',
            /const EXPECTED_CHECKS = 101\b/.test(verify) && /ran !== EXPECTED_CHECKS/.test(verify) && /const EXPECTED_VALUES = 20\b/.test(compare) && /compared !== EXPECTED_VALUES/.test(compare))
    }
    const GATE = 'npm run typecheck && node tests/run.mjs --all && npm run validate && npm run burn:test && npm run test:registry && node install-check.mjs'
    const stagesAsWritten = scripts.typecheck === 'tsc --noEmit -p . && tsc --noEmit -p tsconfig.tests.json'
        && scripts.validate === 'node scripts/build.mjs && node scripts/verify.mjs && node scripts/compare.mjs'
        && scripts['burn:test'] === 'cd burn-program && cargo test --manifest-path programs/nippin-burn/Cargo.toml --features no-entrypoint'
        && scripts['test:registry'] === 'cd burn-program && cargo test --manifest-path programs/nippin-registry/Cargo.toml --features no-entrypoint'
    check('`npm test` is the six stages, word for word: the type check, every test file, the config\'s three checks, both programs\' Rust tests, this check',
        scripts.test === GATE && stagesAsWritten, scripts.test !== GATE ? `package.json says: ${scripts.test}` : stagesAsWritten ? '' : 'the script of a stage (typecheck, validate, burn:test, test:registry) has changed')
}

{
    const OWN_LINES = 65, binaries = ['nippin_burn', 'nippin_registry'].some(n => exists(`burn-program/target/deploy/${n}.so`))
    const want = binaries ? OWN_LINES : OWN_LINES - 1, had = ran
    check(`this check ran its own ${want} lines (${OWN_LINES} with the built binaries, ${OWN_LINES - 1} without)`, had === want, `${had} ran`)
}
console.log(`\n${line('=')}`)
if (failures) { console.log(`${failures} CHECK(S) FAILED. The tree is not whole.`); process.exit(1) }
console.log('FULLY INSTALLED. The project is complete.')
