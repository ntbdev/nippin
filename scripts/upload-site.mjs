#!/usr/bin/env node
/**
 * The app to Arweave: hash the source, build the static export with
 * that hash compiled in, write the checksums, upload every file and a
 * path manifest, print the address.
 *
 *   node scripts/upload-site.mjs --hash                      # the source hash only (what the Verify footer shows)
 *   node scripts/upload-site.mjs --check-env                 # hash and check the env (the files, the pairs; every NEXT_PUBLIC_ value with its source, a shell value refused
 *                                                            # unless --allow-shell-env; the configs, the table, its pinned hash and the fee wallet read back) — no build, nothing sent
 *   node scripts/upload-site.mjs --check-env --rpc <url> # the same, the chain READ BACK through that endpoint (the second-endpoint re-check of
 *                                                            # checklist 2a; the compiled NEXT_PUBLIC_RPC_URL stays what .env.local says — never put it in the shell)
 *   node scripts/upload-site.mjs --dry-run                   # hash, check the env, build, SHA256SUMS, the manifest plan — send nothing (the same without --send)
 *   node scripts/upload-site.mjs --send --keypair ~/launch.json   # the same, then upload with the Turbo credits of that key
 *   node scripts/upload-site.mjs --send --keypair … --top-up      # buy the missing credits with SOL from that key first (with memo-less transfer, 25% over the quote)
 *   (--allow-no-table, --allow-incomplete: a build without the table, an upload without the pin or the site URL — each on purpose;
 *   --submit-fund <transfer id>: registers a top-up transfer that exists; --allow-local-rpc: the gate's scripts test alone, whose
 *   endpoint is a local stand-in for mainnet)
 *
 * The environment comes from `.env.local` and `.env` (NEXT_PUBLIC_*, as
 * `next build` reads them) plus the shell. The build hash
 * (`NEXT_PUBLIC_BUILD_HASH`) is the SHA-256 over the source files the
 * app is built from — path and content of every file under app/,
 * components/, lib/, public/ and the build files (package.json,
 * package-lock.json, next.config.mjs, tsconfig.json) — so it can be
 * recomputed from the source (`--hash`) and compared with the footer.
 * A hidden file under those folders (a `.DS_Store`) is refused by name:
 * it is not the app's and it would change the hash. It is NOT a hash of
 * the export (which would have to contain itself).
 *
 * The manifest (arweave/paths 0.2.0): every exported file under its
 * path, and every page also WITHOUT `.html` (`catalog` → `catalog.html`),
 * because the links are `./catalog` and a gateway resolves a manifest
 * key exactly; `index.html` is the index, `404.html` the fallback.
 *
 * NOT RUN END TO END before the first upload: the upload goes to
 * `upload.ardrive.io`, which no test does. The branch is written against the SDK
 * the app already uses (the same calls as `lib/arweave.ts` and
 * `scripts/arweave-paid-probe.mjs`). `--dry-run` exercises everything before it.
 * What the branch DECIDES — the manifest's keys and ids, the fallback, the stops
 * on an export that must not go out, what a top-up buys, the order of the items
 * and the sentence when one fails — is `scripts/upload-plan.mjs`, which the gate
 * runs with a recorder in the service's place.
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, rmSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Re-run under Node's TypeScript loader when needed.
{
    const major = Number(process.versions.node.split('.')[0])
    const flags = major < 23 ? ['--experimental-strip-types', '--no-warnings'] : []
    if (flags.length && !process.execArgv.includes('--experimental-strip-types')) {
        const r = spawnSync(process.execPath, [...flags, process.argv[1], ...process.argv.slice(2)], { stdio: 'inherit' })
        process.exit(r.status ?? 1)
    }
}

const root = fileURLToPath(new URL('..', import.meta.url))   // the project root: this file lives in scripts/ — fileURLToPath, not URL.pathname: a space in the path would be percent-encoded
import { checkArgs, readKeypair } from './args.mjs'
import { SUMS, policyStop, contentStop, keysOf, topUpLamports, uploadAll } from './upload-plan.mjs'
const args = process.argv.slice(2)
checkArgs(args, { usage: 'usage: node scripts/upload-site.mjs [--hash | --check-env | --dry-run | --send --keypair <file> [--top-up] [--submit-fund <transfer id>] [--allow-incomplete]] [--rpc <url>] [--allow-local-rpc] [--allow-no-table] [--allow-shell-env]   (without --send nothing is uploaded and nothing is paid)', values: { '--keypair': 1, '--rpc': 1, '--submit-fund': 1 }, flags: ['--check-env', '--dry-run', '--send', '--top-up', '--hash', '--allow-incomplete', '--allow-local-rpc', '--allow-no-table', '--allow-shell-env'] })
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null }
const has = (name) => args.includes(name)
const line = (c = '-', n = 72) => c.repeat(n)
const fail = (msg) => { console.error(`\nABORTED: ${msg}`); process.exit(1) }
for (const other of ['--dry-run', '--check-env', '--hash']) if (has('--send') && has(other)) fail(`--send and ${other} contradict each other — give one.`)
if (has('--send') && !flag('--keypair')) fail('--send needs --keypair <the upload wallet\'s key file>: the upload is signed and paid with it. Nothing built, nothing sent.')
const sending = has('--send')

// --- 1. the environment, as next build reads it ----------------------------------------------
const { loadEnvConfig } = (await import('@next/env')).default   // CJS package: the functions sit on the default export
const before = new Set(Object.keys(process.env))
const { loadedEnvFiles } = loadEnvConfig(process.env.NIPPIN_ENV_DIR ?? root, false, { info: () => {}, error: (m) => console.error(m) })
const envFiles = loadedEnvFiles.map(f => [f.path, Object.keys(f.env ?? {}).length])   // the variables each file holds (the shell wins on a clash, as in next build — every value is printed with its source below)
if (loadedEnvFiles.length === 0) envFiles.push(['.env.local', 0])
for (const k of Object.keys(process.env)) if (/^export\s/.test(k)) { console.error(`\nABORTED: the variable "${k}" has an export prefix — write it as a plain KEY=value line`); process.exit(1) }
for (const f of loadedEnvFiles) { const seen = new Map(); for (const l of f.contents.split('\n')) { const m = l.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*(?:=|:\s)/); if (!m) continue; if (seen.has(m[1])) fail(`${f.path} sets ${m[1]} twice — next build would take the last line and an older reader the first; keep one line`); seen.set(m[1], 1) } }
const shellPublic = Object.keys(process.env).filter(k => /^NEXT_PUBLIC_/.test(k) && before.has(k)).sort()
// Two ways a value does not reach the build although a file names it, both refused: a NEXT_PUBLIC_ key on a line the parser did not read
// as an assignment, and a key set in `.env` while `.env.local` keeps the example's EMPTY line (the first file to set a key wins in next
// build, and empty counts as set).
const envProblems = []
for (const f of loadedEnvFiles) f.contents.split('\n').forEach((l, i) => {
    if (/^\s*#/.test(l) || !/NEXT_PUBLIC_[A-Z0-9_]+\s*[=:]/.test(l)) return
    if (!/^\s*(?:export\s+)?[A-Z_][A-Z0-9_]*\s*(?:=|:\s)/.test(l)) envProblems.push(`${f.path} line ${i + 1} names ${l.match(/NEXT_PUBLIC_[A-Z0-9_]+/)[0]} but is not read as an assignment ("${l.trim().slice(0, 60)}") — next build ignores the line; write the bare KEY=value`)
})
{
    // (the parsed `env` of a later file cannot be used for this: dotenv-expand inside @next/env writes each file's values into process.env as it
    // goes and reads them back for the next file, so `.env`'s parsed value already shows `.env.local`'s empty string — the raw lines are read)
    const assigned = (f) => { const m = new Map(); for (const l of f.contents.split('\n')) { const a = l.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*(?:=|:\s)\s*(.*?)\s*$/); if (a) m.set(a[1], a[2]) } return m }
    const local = loadedEnvFiles.find(f => f.path === '.env.local'), plain = loadedEnvFiles.find(f => f.path === '.env')
    if (local && plain) { const L = assigned(local), P = assigned(plain); for (const [k, v] of P) if (/^NEXT_PUBLIC_/.test(k) && L.get(k) === '' && v && !/^#/.test(v)) envProblems.push(`${k} is EMPTY in .env.local and set in .env — the empty line wins in next build (the first file to set a key wins); fill the .env.local line, the checklist names that file alone`) }
}

// --- 2. the source hash -----------------------------------------------------------------------
const SOURCE_DIRS = ['app', 'components', 'lib', 'public']
const SOURCE_FILES = ['package.json', 'package-lock.json', 'next.config.mjs', 'tsconfig.json']
function walk(dir, out = []) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name)
        if (e.isDirectory()) walk(p, out); else out.push(p)
    }
    return out
}
function sourceHash() {
    const files = []
    for (const d of SOURCE_DIRS) if (existsSync(join(root, d))) files.push(...walk(join(root, d)))
    for (const f of SOURCE_FILES) if (existsSync(join(root, f))) files.push(join(root, f))
    const rels = files.map(p => relative(root, p).split(sep).join('/')).sort()
    const hidden = rels.filter(rel => rel.split('/').some(part => part.startsWith('.')))
    if (hidden.length) fail(`hidden file(s) in the hashed source: ${hidden.join(', ')} — none belongs to the app and each one changes the source hash; delete them and run again`)
    const rows = rels.map(rel => `${rel}\0${createHash('sha256').update(readFileSync(join(root, rel))).digest('hex')}\n`)
    return { hash: createHash('sha256').update(rows.join('')).digest('hex'), files: rows.length }
}
const src = sourceHash()
if (has('--hash')) { console.log(src.hash); process.exit(0) }
const problemsEarly = []

console.log(line('='))
console.log('THE APP TO ARWEAVE')
console.log(line('='))
console.log(`source hash   ${src.hash}   (${src.files} files)`)
for (const [f, n] of envFiles) console.log(`${f.padEnd(22)}${n ? `${n} variables read` : existsSync(join(process.env.NIPPIN_ENV_DIR ?? root, f)) ? 'nothing new' : 'absent'}`)
if (process.env.NIPPIN_ENV_DIR) console.log(`note  NIPPIN_ENV_DIR is set in this shell: the .env files are read from ${process.env.NIPPIN_ENV_DIR}, NOT from the project root (only the gate's test sets it — unset it on the day)`)
console.log('\nthe NEXT_PUBLIC_ values this build compiles, and where each comes from')
const readByApp = new Set()
for (const f of [...SOURCE_DIRS.filter(d => d !== 'public' && existsSync(join(root, d))).flatMap(d => walk(join(root, d))), join(root, 'next.config.mjs')])
    if (/\.(tsx?|mjs|js)$/.test(f) && existsSync(f)) for (const m of readFileSync(f, 'utf8').matchAll(/process\.env\.(NEXT_PUBLIC_[A-Z0-9_]+)/g)) readByApp.add(m[1])
for (const k of Object.keys(process.env).filter(k => /^NEXT_PUBLIC_/.test(k)).sort()) console.log(`  ${k.padEnd(36)} ${(process.env[k] || '(empty)').padEnd(48)} ${before.has(k) ? 'FROM THE SHELL' : 'from the env file'}${readByApp.has(k) ? '' : ' — no file of the app reads it: NOT compiled in'}`)
if (shellPublic.length && !has('--allow-shell-env')) problemsEarly.push(`${shellPublic.join(', ')}: set in the shell, not in .env.local — the shell wins silently (a rehearsal shell's exports?); unset them, or --allow-shell-env if that is what you want`)
for (const f of ['.env.production', '.env.production.local']) if (existsSync(join(root, f))) problemsEarly.push(`${f} exists: next build reads it too — only .env.local and .env are meant to carry this build's environment`)
for (const f of ['.env.development', '.env.development.local']) if (existsSync(join(root, f))) problemsEarly.push(`${f} exists: next build ignores it, but \`npm run dev\` reads it and a value could hide there — delete it before the build`)

// --- 3. the env, checked -----------------------------------------------------------------------
const { PublicKey } = await import('@solana/web3.js')
const isKey = (s) => { try { new PublicKey(s); return true } catch { return false } }
const env = (k) => process.env[k] ?? ''
const problems = [], notes = []
/** The connection of the chain read-back, once the endpoint has answered as mainnet. */
let chainReadable = null
if (env('NEXT_PUBLIC_CLUSTER') !== 'mainnet-beta') problems.push(`NEXT_PUBLIC_CLUSTER is "${env('NEXT_PUBLIC_CLUSTER') || '(unset)'}", not mainnet-beta`)
for (const k of ['NEXT_PUBLIC_CONFIG_SOL', 'NEXT_PUBLIC_BURN_PROGRAM', 'NEXT_PUBLIC_REGISTRY_PROGRAM', 'NEXT_PUBLIC_APP_FEE_WALLET']) {
    if (!env(k)) problems.push(`${k} is unset`); else if (!isKey(env(k))) problems.push(`${k} is not a valid address`)
}
if (env('NEXT_PUBLIC_CONFIG_USDC') && !isKey(env('NEXT_PUBLIC_CONFIG_USDC'))) problems.push('NEXT_PUBLIC_CONFIG_USDC is not a valid address')
if (!env('NEXT_PUBLIC_CONFIG_USDC')) notes.push('NEXT_PUBLIC_CONFIG_USDC unset: no USDC launches (allowed)')
if (env('NEXT_PUBLIC_LOOKUP_TABLE') && !isKey(env('NEXT_PUBLIC_LOOKUP_TABLE'))) problems.push('NEXT_PUBLIC_LOOKUP_TABLE is not a valid address')
const NO_TABLE = 'a token traded in this build is not recorded, never reaches the lists and earns no rebate (every rider is dropped for size), and the two-hop NIPPIN–USDC routes and the stars paid in SOL or USDC are off'
if (!env('NEXT_PUBLIC_LOOKUP_TABLE')) {
    if (has('--allow-no-table')) notes.push(`NEXT_PUBLIC_LOOKUP_TABLE unset (--allow-no-table): ${NO_TABLE}`)
    else problems.push(`NEXT_PUBLIC_LOOKUP_TABLE is unset: ${NO_TABLE} — step 9 (create-lookup-table.mjs) gives the line for .env.local; --allow-no-table if a build without the table is meant`)
}
const pinRaw = env('NEXT_PUBLIC_LOOKUP_TABLE_HASH'), pin = pinRaw.trim().toLowerCase()
if (pinRaw && !/^[0-9a-f]{64}$/.test(pin)) problems.push(`NEXT_PUBLIC_LOOKUP_TABLE_HASH is not 64 hex characters ("${pinRaw.slice(0, 80)}${pinRaw.length > 80 ? '…' : ''}") — the app would refuse the real table in every session; paste only the hash, the bare KEY=value of the last line of create-lookup-table.mjs --check`)
if (env('NEXT_PUBLIC_LOOKUP_TABLE') && !pinRaw) notes.push('NEXT_PUBLIC_LOOKUP_TABLE_HASH unset: the table is not pinned in this build — the two-copy rule stands and a lying second endpoint can veto the table (checklist step 9: the last line of --check)')
if (!env('NEXT_PUBLIC_LOOKUP_TABLE') && pinRaw) problems.push('NEXT_PUBLIC_LOOKUP_TABLE_HASH is set but NEXT_PUBLIC_LOOKUP_TABLE is empty — a pin without a table pins nothing (set both, or neither)')
problems.push(...problemsEarly, ...envProblems)
if (env('NEXT_PUBLIC_RPC_URL')) {
    if (/^http:\/\/(?!localhost|127\.0\.0\.1)/.test(env('NEXT_PUBLIC_RPC_URL'))) problems.push('NEXT_PUBLIC_RPC_URL is plain http')
    if (/api-key|apikey|key=|helius|quicknode|alchemy/i.test(env('NEXT_PUBLIC_RPC_URL'))) problems.push('NEXT_PUBLIC_RPC_URL looks like a keyed provider URL — it ships to every visitor in the bundle')
    try {
        const u = new URL(env('NEXT_PUBLIC_RPC_URL'))
        const local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname)
        if (!local && (u.pathname !== '/' || u.search || u.username || u.password)) problems.push(`NEXT_PUBLIC_RPC_URL carries a path or query ("${u.pathname}${u.search}") — a free public endpoint is a bare origin; a keyed provider URL ships its key to every visitor`)
    } catch { problems.push('NEXT_PUBLIC_RPC_URL is not a URL') }
    notes.push(`NEXT_PUBLIC_RPC_URL set: "${env('NEXT_PUBLIC_RPC_URL')}" goes in FRONT of the built-in list, visible to every reader`)
} else notes.push('NEXT_PUBLIC_RPC_URL unset: the built-in free list only')
if (!env('NEXT_PUBLIC_SITE_URL')) notes.push('NEXT_PUBLIC_SITE_URL unset: no createdOn in launched tokens’ metadata')
for (const k of Object.keys(process.env)) if (/^NEXT_PUBLIC_/.test(k) && /(SECRET|PRIVATE|SEED|MNEMONIC)/i.test(k)) problems.push(`${k}: a NEXT_PUBLIC_ variable ships to the browser`)
if (env('NIPPIN_APP_FEE_WALLET') && env('NEXT_PUBLIC_APP_FEE_WALLET') && env('NIPPIN_APP_FEE_WALLET') !== env('NEXT_PUBLIC_APP_FEE_WALLET')) problems.push(`NEXT_PUBLIC_APP_FEE_WALLET (${env('NEXT_PUBLIC_APP_FEE_WALLET')}) is not the wallet the money program pins, NIPPIN_APP_FEE_WALLET (${env('NIPPIN_APP_FEE_WALLET')}) — the app would pay the fee where the program does not look: no rebate, ever`)
if (!env('NIPPIN_APP_FEE_WALLET')) notes.push('NIPPIN_APP_FEE_WALLET unset: the app\'s fee wallet was not compared with the one the money program pins (put the build variable into .env.local beside NEXT_PUBLIC_APP_FEE_WALLET)')
if (env('NIPPIN_BURN_PROGRAM') && env('NEXT_PUBLIC_BURN_PROGRAM') && env('NIPPIN_BURN_PROGRAM') !== env('NEXT_PUBLIC_BURN_PROGRAM')) problems.push(`NEXT_PUBLIC_BURN_PROGRAM (${env('NEXT_PUBLIC_BURN_PROGRAM')}) is not NIPPIN_BURN_PROGRAM (${env('NIPPIN_BURN_PROGRAM')}) — the app would look for the program where it is not`)
if (env('NEXT_PUBLIC_DAMM_MIGRATION_CONFIG')) problems.push('NEXT_PUBLIC_DAMM_MIGRATION_CONFIG is set — the mainnet address is the default in lib/registry.ts; an override here derives every graduated pool\'s address wrongly (.env.local.example: "never on mainnet")')
if (/^https?:\/\/(localhost|127\.0\.0\.1)/.test(env('NEXT_PUBLIC_RPC_URL')) && !has('--allow-local-rpc')) problems.push('NEXT_PUBLIC_RPC_URL names localhost in a mainnet build — every reader would try it first and wait for it to fail (--allow-local-rpc is the gate\'s scripts test\'s, whose endpoint is a local stand-in for mainnet)')
if (!problems.length) {
    // the named endpoint must BE mainnet (genesis hash), not only be called so; without one the public node does the
    // read-back (as create-lookup-table.mjs does) — a build is a once-a-launch event, not browser traffic
    const { Connection, PublicKey: PK } = await import('@solana/web3.js')
    if (args.some(a => a.startsWith('--rpc='))) fail(`write --rpc <url> with a space — "${args.find(a => a.startsWith('--rpc='))}" is read as a word, not as the endpoint (the FILE's endpoint would be read and checklist 2a's second-endpoint check skipped)`)
    if (has('--rpc') && !/^https?:\/\//.test(flag('--rpc') ?? '')) fail(`--rpc needs a URL (http:// or https://) — got "${flag('--rpc') ?? '(nothing)'}"`)
    const rpc = flag('--rpc') || env('NEXT_PUBLIC_RPC_URL') || 'https://api.mainnet-beta.solana.com'
    if (flag('--rpc')) notes.push(`the chain is read back through --rpc ${flag('--rpc')} (not compiled into the app)`)
    const conn = new Connection(rpc, { commitment: 'confirmed', fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }) })
    const genesis = await conn.getGenesisHash().catch(e => `unreachable: ${e.message}`)
    const which = flag('--rpc') ? '--rpc' : env('NEXT_PUBLIC_RPC_URL') ? 'NEXT_PUBLIC_RPC_URL' : 'the public node'
    if (String(genesis).startsWith('unreachable:')) problems.push(`${which} could not be read (${String(genesis).slice(13, 93)}) — the configs, the table and the fee wallet were not read back; another endpoint (--rpc <url>), then run again`)
    else if (genesis !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d') problems.push(`${which} is not a mainnet endpoint (genesis ${genesis})`)
    else {
        chainReadable = conn
        const DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN'
        const claimer = PK.findProgramAddressSync([Buffer.from('claimer')], new PK(env('NEXT_PUBLIC_BURN_PROGRAM')))[0].toBase58()
        for (const k of ['NEXT_PUBLIC_CONFIG_SOL', 'NEXT_PUBLIC_CONFIG_USDC']) {
            if (!env(k)) continue
            const info = await conn.getAccountInfo(new PK(env(k))).catch(() => undefined)
            if (info === undefined) { problems.push(`${k}: the chain could not be read`); continue }
            if (!info) { problems.push(`${k} (${env(k)}): no account on chain`); continue }
            if (info.owner.toBase58() !== DBC || info.data.length !== 1_048) { problems.push(`${k}: not a DBC config (owner ${info.owner.toBase58().slice(0, 8)}…, ${info.data.length} bytes)`); continue }
            const feeClaimer = new PK(info.data.subarray(40, 72)).toBase58()
            if (feeClaimer !== claimer) { problems.push(`${k}: its fee_claimer is ${feeClaimer}, not the claimer PDA ${claimer} of NEXT_PUBLIC_BURN_PROGRAM — a config that is not ours`); continue }
            // the config's currency (quote_mint, bytes 8..40): both configs are ours, so the two addresses SWAPPED in .env.local pass
            // every check above — and the app would launch SOL tokens under the USDC config
            const quoteMint = new PK(info.data.subarray(8, 40)).toBase58(), want = k === 'NEXT_PUBLIC_CONFIG_SOL' ? ['So11111111111111111111111111111111111111112', 'wrapped SOL'] : ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'USDC']
            if (quoteMint !== want[0]) problems.push(`${k}: its quote mint is ${quoteMint}, not ${want[1]} — the config of the other currency (are the two config addresses swapped in .env.local?)`)
            else notes.push(`${k}: on chain, fee_claimer = the claimer PDA of the money program, quote mint ${want[1]}`)
        }
        // the two program ids: an id with no program behind it (a typing error, a wallet's address) passes every check above
        for (const k of ['NEXT_PUBLIC_BURN_PROGRAM', 'NEXT_PUBLIC_REGISTRY_PROGRAM']) {
            const info = await conn.getAccountInfo(new PK(env(k))).catch(() => undefined)
            if (info === undefined) { problems.push(`${k}: the chain could not be read`); continue }
            if (!info || !info.executable) problems.push(`${k} (${env(k)}): not a deployed program — ${info ? `an account of ${info.data.length} bytes owned by ${info.owner.toBase58().slice(0, 8)}…, not executable` : 'no account on chain'}`)
            else notes.push(`${k}: on chain, a deployed program`)
        }
        if (env('NEXT_PUBLIC_LOOKUP_TABLE')) {
            const t = await conn.getAccountInfo(new PK(env('NEXT_PUBLIC_LOOKUP_TABLE'))).catch(() => undefined)
            if (t === undefined) problems.push('NEXT_PUBLIC_LOOKUP_TABLE: the chain could not be read')
            else if (!t) problems.push(`NEXT_PUBLIC_LOOKUP_TABLE (${env('NEXT_PUBLIC_LOOKUP_TABLE')}): no account on chain — a rehearsal table, a typo, or step 9 not done`)
            else if (t.owner.toBase58() !== 'AddressLookupTab1e1111111111111111111111111' || t.data.length < 56) problems.push(`NEXT_PUBLIC_LOOKUP_TABLE: not a lookup table (owner ${t.owner.toBase58().slice(0, 8)}…, ${t.data.length} bytes)`)
            else {
                const { AddressLookupTableAccount } = await import('@solana/web3.js')
                const state = AddressLookupTableAccount.deserialize(t.data)   // web3.js's own decoder, as create-lookup-table.mjs --check reads it
                const frozen = state.authority === undefined
                const addrs = state.addresses.map(a => a.toBase58())
                if (!frozen) problems.push('NEXT_PUBLIC_LOOKUP_TABLE: the table still has an authority — not frozen (create-lookup-table.mjs --check)')
                if (!addrs.includes(env('NEXT_PUBLIC_APP_FEE_WALLET'))) problems.push(`NEXT_PUBLIC_APP_FEE_WALLET (${env('NEXT_PUBLIC_APP_FEE_WALLET')}) is not among the ${addrs.length} addresses of the frozen table — the table was built for another fee wallet (a stale shell variable? the rehearsal's?)`)
                else notes.push(`NEXT_PUBLIC_LOOKUP_TABLE: on chain, ${frozen ? 'frozen' : 'NOT frozen'}, ${addrs.length} addresses, the fee wallet among them`)
                const { wantedTableAddresses } = await import('./table-wanted.mjs')
                const list = await wantedTableAddresses(conn, root).catch(e => ({ error: `could not be read (${String(e?.message ?? e).slice(0, 80)})` }))
                if (list.error) problems.push(`NEXT_PUBLIC_LOOKUP_TABLE: its content was not compared with what this environment wants — ${list.error}`)
                else {
                    const missing = list.wanted.filter(k => !addrs.includes(k.toBase58()))
                    if (missing.length) problems.push(`NEXT_PUBLIC_LOOKUP_TABLE: the table holds ${list.wanted.length - missing.length} of the ${list.wanted.length} addresses this environment wants — missing ${missing.slice(0, 3).map(k => k.toBase58()).join(', ')}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''}: built for another config, registry id or fee wallet (create-lookup-table.mjs --check names them all)`)
                    else notes.push(`NEXT_PUBLIC_LOOKUP_TABLE: holds all ${list.wanted.length} addresses this environment wants`)
                }
                if (pin && /^[0-9a-f]{64}$/.test(pin)) {
                    const liveHash = createHash('sha256').update(Buffer.concat(state.addresses.map(a => a.toBuffer()))).digest('hex')
                    if (liveHash !== pin) problems.push(`NEXT_PUBLIC_LOOKUP_TABLE_HASH (${pin.slice(0, 16)}…) is not the hash of the ${addrs.length} addresses the table read back carries (${liveHash.slice(0, 16)}…) — a stale or mistyped pin — or THIS endpoint serves the table's addresses in another order (the hash is computed in the order served): the app would refuse the real table in every session (every curve rebate, recording and touch dropped for size, "Bought." shown); repeat this check through a second endpoint (--rpc <url>, checklist 2a) before re-pasting the last line of create-lookup-table.mjs --check`)
                    else notes.push('NEXT_PUBLIC_LOOKUP_TABLE_HASH: equals the hash of the table read back — the app pins this table')
                }
            }
        }
        {
            const fw = env('NEXT_PUBLIC_APP_FEE_WALLET')
            const info = await conn.getAccountInfo(new PK(fw)).catch(() => undefined)
            if (info === undefined) problems.push('NEXT_PUBLIC_APP_FEE_WALLET: the chain could not be read')
            else if (!info) problems.push(`NEXT_PUBLIC_APP_FEE_WALLET (${fw}): no account on chain — step 0 funds the fee wallet with 0.001 SOL or more; an address with no account is a typo or the wrong chain`)
            else if (info.owner.toBase58() !== '11111111111111111111111111111111' || info.executable || info.data.length !== 0) problems.push(`NEXT_PUBLIC_APP_FEE_WALLET (${fw}): not a plain wallet — owner ${info.owner.toBase58().slice(0, 8)}…, ${info.data.length} bytes${info.executable ? ', EXECUTABLE' : ''}; the fee wallet — a plain wallet — is a system account with no data — a program, a token account or another program's PDA here loses or blocks every fee`)
            else if (info.lamports < 650_240) problems.push(`NEXT_PUBLIC_APP_FEE_WALLET (${fw}): ${info.lamports} lamports — UNDER mainnet's rent-exempt minimum for an empty account (650,240): a SOL fee into it fails the whole trade; step 0 funds it with 0.001 SOL or more`)
            else notes.push(`NEXT_PUBLIC_APP_FEE_WALLET: on chain, a plain system account, ${(info.lamports / 1e9).toFixed(6)} SOL`)
        }
    }
}
{
    const dict = readFileSync(join(root, 'lib/i18n.tsx'), 'utf8')
    const en = dict.match(/^\s+feesNippin1: '.*?(\d+(?:\.\d+)?)% to (\d+(?:\.\d+)?)% of the SOL side/m)
    const zh = dict.match(/^\s+feesNippin1: '.*?SOL 一侧的 (\d+(?:\.\d+)?)% 至 (\d+(?:\.\d+)?)%/m)
    const said = en ? `${en[1]}% to ${en[2]}%` : null
    const saidZh = zh ? `${zh[1]}% to ${zh[2]}%` : null
    const zhWords = saidZh === said ? '' : saidZh === null ? ' — the Chinese line\'s figures were not found' : ` — and the Chinese line says “${saidZh}”: the two languages differ`
    const outside = read => [en, zh].some(m => m !== null && (read < Number(m[1]) - 0.05 || read > Number(m[2]) + 0.05))
    let read = null
    if (chainReadable) {
        try {
            const { PublicKey: PK2 } = await import('@solana/web3.js')
            const BN = (await import('bn.js')).default
            const pump = await import(pathToFileURL(join(root, 'lib/pumpswap.ts')).href)
            const state = await pump.pumpSwapState(PK2.default, chainReadable)
            const q = state ? pump.pumpBuyQuote(state, new BN(1_000_000_000), 0) : null
            if (q) read = Number(q.poolFee.toString()) / 1e9 * 100
        } catch { /* said below */ }
    }
    notes.push(read === null
        ? `pump’s fees on the NIPPIN pool could not be read here — the terms say “${said ?? '?'}”${zhWords} (feesNippin1); read them on the day (checklist step 11)`
        : `pump’s fees on the NIPPIN pool, read now: ${read.toFixed(2)}% of the SOL side — the terms say “${said ?? '?'}”${zhWords}${outside(read) ? ' — OUTSIDE: set the figures in feesNippin1, English and Chinese (checklist step 11)' : ''}`)
}
if (sending && !has('--allow-incomplete')) {
    const lacking = []
    if (env('NEXT_PUBLIC_LOOKUP_TABLE') && !pinRaw) lacking.push('NEXT_PUBLIC_LOOKUP_TABLE_HASH (the table would not be pinned)')
    if (!env('NEXT_PUBLIC_SITE_URL')) lacking.push('NEXT_PUBLIC_SITE_URL (no createdOn in the metadata of any token launched from this build — immutable)')
    if (lacking.length) problems.push(`this is the upload, and .env.local lacks ${lacking.join('; ')} — complete it (checklist step 11 lists the lines) or give --allow-incomplete to upload without them on purpose`)
}
console.log('\nenvironment')
for (const n of notes) console.log(`  note  ${n}`)
for (const p of problems) console.log(`  FAIL  ${p}`)
if (problems.length) fail('fix the environment first')
if (has('--check-env')) { console.log('\n--check-env: the environment passes; nothing built, nothing sent.'); process.exit(0) }

// --- 4. the build --------------------------------------------------------------------------------
console.log('\nbuild')
rmSync(join(root, '.next'), { recursive: true, force: true })
rmSync(join(root, 'out'), { recursive: true, force: true })
const build = spawnSync('npx', ['next', 'build'], { cwd: root, stdio: 'inherit', env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', NEXT_PUBLIC_BUILD_HASH: src.hash } })
if (build.status !== 0) fail('next build failed')
const outDir = join(root, 'out')
if (!existsSync(join(outDir, 'index.html'))) fail('no out/index.html — is `output: "export"` set?')
const built = readFileSync(join(outDir, 'index.html'), 'utf8')
{ const stop = policyStop(built); if (stop) fail(stop) }

// --- 4b. the one patch: the mobile wallet modal's Google Fonts links ------------------------------
// `@solana-mobile/wallet-standard-mobile` (inside wallet-adapter-react's WalletProvider, used on
// Android only) writes three <link> tags for Google Fonts into its own modal. The CSP blocks the
// stylesheet, but a `preconnect` is not governed by CSP, so the three tags are taken out of the
// built chunk — a string removal from a template, nothing else changes. The checksums below are of
// the patched files. If the module changes and the strings are gone, the build says so.
const FONT_LINKS = [
    '<link rel="preconnect" href="https://fonts.googleapis.com">',
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
    '<link href="https://fonts.googleapis.com/css2?family=Inter+Tight:ital,wght@0,100..900;1,100..900&display=swap" rel="stylesheet">',
]
let patched = 0
for (const f of walk(outDir).filter(p => p.endsWith('.js'))) {
    let t = readFileSync(f, 'utf8'); const before = t
    for (const l of FONT_LINKS) t = t.split(l).join('')
    if (t !== before) { writeFileSync(f, t); patched++ }
}
console.log(`  patched ${patched} chunk(s): the mobile wallet modal's Google Fonts links removed${patched === 0 ? ' — NONE FOUND: has @solana-mobile/wallet-standard-mobile changed? check the export for googleapis by hand' : ''}`)

// --- 5. the files, the checksums, the manifest plan ---------------------------------------------
const files = walk(outDir).map(p => relative(outDir, p).split(sep).join('/')).filter(f => f !== SUMS && f !== 'manifest.json').sort()
// the hash sits in the footer's script chunk (the panel renders it on demand), Google Fonts nowhere; a height in dvh is
// looked for in the style sheets alone — which files are read, and which of them for what, is `contentStop`'s
{ const stop = contentStop({ files, read: (f) => readFileSync(join(outDir, f), 'utf8'), hash: src.hash }); if (stop) fail(stop) }
let total = 0
const sums = files.map(f => { const b = readFileSync(join(outDir, f)); total += b.length; return `${createHash('sha256').update(b).digest('hex')}  ${f}` })
writeFileSync(join(outDir, SUMS), sums.join('\n') + '\n')
const keys = keysOf(files)   // every file under its own name, `catalog` → catalog.html, the checksum list (scripts/upload-plan.mjs)
console.log(`  ${files.length} files, ${(total / 1024 / 1024).toFixed(2)} MB; SHA256SUMS written (it is uploaded with them); manifest keys ${Object.keys(keys).length} (index → index.html, fallback → 404.html)`)
for (const k of Object.keys(keys).filter(k => keys[k] !== k)) console.log(`    ${k.padEnd(12)} → ${keys[k]}`)
if (!sending) { console.log(`\n${has('--dry-run') ? '--dry-run' : 'no --send'}: nothing sent. The export is in out/, its checksums in out/SHA256SUMS.${has('--dry-run') ? '' : ' To upload it: --send --keypair <the upload wallet\'s key file>.'}`); process.exit(0) }

// --- 6. the upload --------------------------------------------------------------------------------
const { Keypair, Connection } = await import('@solana/web3.js')
const { TurboFactory } = await import('@ardrive/turbo-sdk/node')
const bs58 = (await import('bs58')).default
const keyPath = flag('--keypair').replace(/^~/, process.env.HOME ?? '')
let payer
try { payer = readKeypair(Keypair, keyPath) } catch (e) { fail(`--keypair: ${e.message}`) }
const turbo = TurboFactory.authenticated({ privateKey: bs58.encode(payer.secretKey), token: 'solana' })
const OVERHEAD = 2048   // DATA_ITEM_OVERHEAD: the signed item, not the payload
const sizes = [...files, SUMS].map(f => statSync(join(outDir, f)).size + OVERHEAD)
sizes.push(4096)        // the manifest
const why = (e) => String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 160)
const [costs, balance, perSol] = await Promise.all([turbo.getUploadCosts({ bytes: sizes }), turbo.getBalance(), turbo.getWincForToken({ tokenAmount: 1_000_000_000 })])
    .catch(e => fail(`the upload service did not answer the price and the credits (${why(e)}) — nothing was uploaded, nothing paid. Run the same command again.`))
const need = costs.reduce((a, c) => a + BigInt(c.winc), 0n)
const have = BigInt(balance.winc)
console.log(`\nupload as ${payer.publicKey.toBase58()}`)
console.log(`  cost ${need} winc, credits ${have} winc (1 SOL = ${perSol.winc} winc)`)
if (have < need) {
    const lamports = topUpLamports(need, have, perSol.winc)
    console.log(`  short by ${need - have} winc ≈ ${(lamports / 1e9).toFixed(5)} SOL with the 25% buffer`)
    if (flag('--submit-fund')) {
        const r = await turbo.submitFundTransaction({ txId: flag('--submit-fund') }).catch(e => fail(`--submit-fund ${flag('--submit-fund')}: ${String(e?.message ?? e).slice(0, 160)}`))
        fail(`--submit-fund ${flag('--submit-fund')}: the service says "${r.status}". Run again WITHOUT --top-up and without --submit-fund once the credit shows.`)
    }
    if (!has('--top-up')) fail('not enough credits; run again with --top-up to buy them with SOL from the keypair, or top up at turbo-topup.com')
    const conn = new Connection(process.env.NEXT_PUBLIC_RPC_URL || 'https://api.mainnet-beta.solana.com', 'confirmed')
    const sol = await conn.getBalance(payer.publicKey).catch(e => fail(`the keypair's SOL could not be read (${why(e)}) — nothing was paid, nothing uploaded. Run the same command again.`))
    if (sol < lamports + 10_000_000) fail(`the keypair holds ${(sol / 1e9).toFixed(4)} SOL, the top-up needs ${(lamports / 1e9).toFixed(4)} plus fees`)
    let r = await turbo.topUpWithTokens({ tokenAmount: lamports }).catch(e => fail(`the top-up did not complete: ${String(e?.message ?? e).slice(0, 200)} — if a transaction id is named, the transfer WAS sent: do NOT add --top-up again; run with --submit-fund <that id> instead`))
    const until = Date.now() + 180_000
    while (r.status === 'pending' && Date.now() < until) { await new Promise(res => setTimeout(res, 3000)); try { r = { ...r, ...(await turbo.submitFundTransaction({ txId: r.id })) } } catch { /* again */ } }
    if (r.status !== 'confirmed') fail(`top-up ${r.status} (${r.id}) — the transfer is sent and the credit is not there yet: do NOT add --top-up again (it would pay a second time). Wait, then run with --submit-fund ${r.id}, or without --top-up once the credit shows.`)
    console.log(`  topped up: ${r.id}`)
}
const { manifest, id: manifestId } = await uploadAll({ turbo, files, keys, read: (f) => readFileSync(join(outDir, f)) }).catch(e => fail(e.message))
const m = { id: manifestId }
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify({ ...manifest, _id: m.id }, null, 1))
console.log(`\n${line('=')}\nTHE SITE: https://turbo-gateway.com/${m.id}/   (manifest ${m.id}; source hash ${src.hash})\nPoint the ArNS name at ${m.id}. Keep out/SHA256SUMS and out/manifest.json with the release.\n${line('=')}`)
