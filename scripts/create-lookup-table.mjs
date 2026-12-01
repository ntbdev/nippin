#!/usr/bin/env node
/**
 * Creates the app's address lookup table, fills it and freezes it — once,
 * at launch (the launch checklist, step 9).
 *
 *   node scripts/create-lookup-table.mjs --dry-run                                 # list the addresses, send nothing (the same without --send)
 *   node scripts/create-lookup-table.mjs --send --keypair ~/launch.json --freeze   # create, fill, check, freeze (type "freeze")
 *   node scripts/create-lookup-table.mjs --send --keypair ~/launch.json            # create and fill, leave the authority: a table still to be frozen
 *   node scripts/create-lookup-table.mjs --send --keypair ~/launch.json --extend <table> [--freeze]   # add what is missing to a table of yours
 *   node scripts/create-lookup-table.mjs --check <table>                           # read-only: holds everything? frozen? (exit 0 only when complete AND frozen; 2 when an authority remains)
 *   (--yes skips the typed confirmation of the freeze — the rehearsal uses it; --allow-shell-env and --accept-duplicates: see below)
 *
 * The environment: `.env.local` and `.env` are read like `next build`
 * reads them (a variable already in the shell wins — each value is printed
 * with where it comes from, and a run that SENDS stops on an address from
 * the shell unless --allow-shell-env is given: the table is frozen for
 * ever with what it names; the endpoint, NEXT_PUBLIC_RPC_URL, may come
 * from the shell), and the script
 * REFUSES without the app's addresses — the table is built from them
 * (lib/lookup.ts, the one list the app and this script share), and a
 * table built from an empty environment would hold the programs and the
 * mints alone (about half of its 125 addresses) and look fine. Pump's fee
 * recipients are read from the chain.
 *
 * What it holds: see lib/lookup.ts — among it the registry's pages of
 * the first ten chunks of each config (100,000 pools per config), ahead,
 * so that the table can be frozen. A frozen table has no authority: no
 * key to lose, no key to steal, nothing that could deactivate it and
 * strip the riders off every trade. Its ≈ 0.02 SOL of rent are gone for
 * good (an unfrozen table can be closed by its authority after a
 * deactivation and ~512 slots). When a config's 100,000 pools are used
 * up — years away — a second table does not help as the app stands: it
 * reads one table address and one pin, and this script would derive the
 * same ten chunks again; that day needs a change to both (checklist
 * step 9).
 *
 * Prints the table's address at the end: put it into `.env.local` as
 * NEXT_PUBLIC_LOOKUP_TABLE and build the app. The table is usable one
 * slot after its last extension.
 */
import { spawnSync } from 'child_process'
import { homedir } from 'os'
import { dirname } from 'path'
import { fileURLToPath } from 'url'
import { createInterface } from 'readline'

// Re-run under Node's TypeScript loader when needed (the libraries are .ts).
const major = Number(process.versions.node.split('.')[0])
const flags = major < 23 ? ['--experimental-strip-types', '--no-warnings'] : []
if (flags.length && !process.execArgv.includes('--experimental-strip-types')) {
    const r = spawnSync(process.execPath, [...flags, process.argv[1], ...process.argv.slice(2)], { stdio: 'inherit' })
    process.exit(r.status ?? 1)
}

const root = dirname(dirname(fileURLToPath(import.meta.url)))   // the project root: this file lives in scripts/
import { checkArgs, readKeypair } from './args.mjs'
const args = process.argv.slice(2)
checkArgs(args, { usage: 'usage: node scripts/create-lookup-table.mjs [--dry-run | --send --keypair <file> [--extend <table>] [--freeze] [--yes] [--accept-duplicates]] [--allow-shell-env] | --check <table>   (without --send nothing is sent)', values: { '--check': 1, '--extend': 1, '--keypair': 1 }, flags: ['--dry-run', '--send', '--freeze', '--yes', '--allow-shell-env', '--accept-duplicates'], hints: { '--rpc': 'this script takes its endpoint from NEXT_PUBLIC_RPC_URL (the shell, or .env.local)' } })
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null }
const has = (name) => args.includes(name)
const keypairPath = flag('--keypair')
const extend = flag('--extend')
const checkOnly = flag('--check')
const freeze = has('--freeze')
const line = (c = '-', n = 72) => c.repeat(n)
const die = (msg) => { console.error(`\nABORTED: ${msg}`); process.exit(1) }
if (has('--send') && has('--dry-run')) die('--send and --dry-run contradict each other — give one.')
if (has('--send') && checkOnly) die('--send and --check contradict each other — --check reads a table and sends nothing; give one.')
const dryRun = !has('--send')

// --- 1. the environment, as next build reads it (before the libraries are imported: they read it on import) ---
for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => {
    console.error(`\nSTOPPED: ${String(e?.message ?? e).slice(0, 200)}`)
    console.error('Nothing more was sent. If a table was created above: --check <table> shows what it holds and whether it is frozen; if an authority remains, go on with --send --keypair <the same key> --extend <table> --freeze.')
    process.exit(1)
})
const { loadEnvConfig } = (await import('@next/env')).default
const envBefore = new Set(Object.keys(process.env))
const VERDICT_CAP_MS = Number(process.env.NIPPIN_VERDICT_CAP_MS ?? 300_000)
if (!Number.isInteger(VERDICT_CAP_MS) || VERDICT_CAP_MS < 1_000) die(`NIPPIN_VERDICT_CAP_MS is "${process.env.NIPPIN_VERDICT_CAP_MS}" in this shell — the verdict cap must be a whole number of milliseconds, 1,000 or more; unset it (the default is five minutes; only the gate's test sets it)`)
const CAP_WORDS = VERDICT_CAP_MS === 300_000 ? 'five minutes' : `${Math.round(VERDICT_CAP_MS / 1000)} s`
const CAP_NOTE = VERDICT_CAP_MS === 300_000 ? '' : ` [NIPPIN_VERDICT_CAP_MS=${process.env.NIPPIN_VERDICT_CAP_MS} is set in this shell — unset it for the five-minute default]`
const { loadedEnvFiles } = loadEnvConfig(process.env.NIPPIN_ENV_DIR ?? root, false, { info: () => {}, error: (m) => console.error(m) })
const envFiles = loadedEnvFiles.length ? loadedEnvFiles.map(f => [f.path, Object.keys(process.env).filter(k => !envBefore.has(k)).length]) : [['.env.local', 0]]
for (const f of loadedEnvFiles) { const seen = new Map(); for (const l of f.contents.split('\n')) { const m = l.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*(?:=|:\s)/); if (!m) continue; if (seen.has(m[1])) die(`${f.path} sets ${m[1]} twice — next build would take the last line and an older reader the first; keep one line`); seen.set(m[1], 1) } }
const REQUIRED = ['NEXT_PUBLIC_BURN_PROGRAM', 'NEXT_PUBLIC_REGISTRY_PROGRAM', 'NEXT_PUBLIC_CONFIG_SOL', 'NEXT_PUBLIC_APP_FEE_WALLET']
const isKey = (v) => { try { return Boolean(v) && new PublicKey(v).toBase58() === v } catch { return false } }

const { Connection, Keypair, PublicKey, AddressLookupTableProgram, TransactionMessage, VersionedTransaction } = await import('@solana/web3.js')
const bs58 = (await import('bs58')).default

console.log(line('='))
console.log('THE APP\'S LOOKUP TABLE')
console.log(line('='))
for (const [f, n] of envFiles) console.log(`${f.padEnd(11)}${n ? `${n} variable(s) read` : '(absent or nothing new)'}`)
if (process.env.NIPPIN_ENV_DIR) console.log(`NOTE       NIPPIN_ENV_DIR is set in this shell: the .env files are read from ${process.env.NIPPIN_ENV_DIR}, NOT from the project root (only the gate's test sets it — unset it on the day)`)
const missingEnv = REQUIRED.filter(k => !isKey(process.env[k] ?? ''))
if (missingEnv.length) die(`the app's addresses are missing or malformed: ${missingEnv.join(', ')} — the table is built from them. Put them into .env.local (the same file the app is built with) or the shell.`)
if (!isKey(process.env.NEXT_PUBLIC_CONFIG_USDC ?? '')) console.log('NOTE       NEXT_PUBLIC_CONFIG_USDC unset: no USDC config in the table (no USDC launches in this build)')
const rpc = process.env.NEXT_PUBLIC_RPC_URL || 'https://api.mainnet-beta.solana.com'
const from = (k) => !process.env[k] ? '' : envBefore.has(k) ? 'FROM THE SHELL' : 'from the env file'
const shellValues = Object.keys(process.env).filter(k => /^NEXT_PUBLIC_/.test(k) && envBefore.has(k) && k !== 'NEXT_PUBLIC_RPC_URL').sort()
const fetchWithTimeout = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) })
const conn = new Connection(rpc, { commitment: 'confirmed', fetch: fetchWithTimeout })
console.log(`RPC        ${rpc}${process.env.NEXT_PUBLIC_RPC_URL ? `   ${from('NEXT_PUBLIC_RPC_URL')}` : '   (NEXT_PUBLIC_RPC_URL unset: the public endpoint)'}`)
console.log(`cluster    ${process.env.NEXT_PUBLIC_CLUSTER ? `${process.env.NEXT_PUBLIC_CLUSTER}   ${from('NEXT_PUBLIC_CLUSTER')}` : '(unset → mainnet-beta)'}`)
for (const k of [...REQUIRED, 'NEXT_PUBLIC_CONFIG_USDC']) if (process.env[k]) console.log(`${k.replace('NEXT_PUBLIC_', '').padEnd(18).toLowerCase()} ${process.env[k]}   ${from(k)}`)
if (shellValues.length) {
    const said = `${shellValues.join(', ')}: set in the shell, not in .env.local — the shell wins silently (a rehearsal shell's exports?)`
    // a run that reads only (--dry-run, --check) goes on with the note; a run that SENDS builds a table that is frozen for ever
    if (!dryRun && !checkOnly && !has('--allow-shell-env')) die(`${said}, and the table is frozen for ever with what they name. Unset them, or give --allow-shell-env if that is what you want. Nothing sent.`)
    console.log(`NOTE       ${said}${dryRun || checkOnly ? ' — a run that SENDS stops here unless --allow-shell-env is given' : ' (--allow-shell-env given)'}`)
}

// --- 1b. the addresses read back from the chain: a table is frozen for ever, so the configs it
// is derived from must exist on THIS chain and be DBC configs, and the programs must be deployed
// — a pasted rehearsal address, a typo or the wrong cluster are refused here, not after the rent
// is gone. (The pages need not exist; they are derived ahead.)
{
    const MAINNET = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
    const DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN'
    const cluster = process.env.NEXT_PUBLIC_CLUSTER || 'mainnet-beta'   // unset means mainnet, as the RPC default above does
    const genesis = await conn.getGenesisHash().catch(e => die(`the RPC does not answer: ${e.message}`))
    const problems = []
    // mainnet-beta must be mainnet; anything else (the local validator with its own genesis) must NOT be mainnet
    if (cluster === 'mainnet-beta' && genesis !== MAINNET) problems.push(`NEXT_PUBLIC_CLUSTER is mainnet-beta but the RPC is not mainnet (genesis ${genesis})`)
    if (cluster !== 'mainnet-beta' && genesis === MAINNET) problems.push(`NEXT_PUBLIC_CLUSTER is ${cluster} but the RPC is mainnet — a table for a ${cluster} build does not belong there`)
    const keys = ['NEXT_PUBLIC_BURN_PROGRAM', 'NEXT_PUBLIC_REGISTRY_PROGRAM', 'NEXT_PUBLIC_CONFIG_SOL', ...(isKey(process.env.NEXT_PUBLIC_CONFIG_USDC ?? '') ? ['NEXT_PUBLIC_CONFIG_USDC'] : []), 'NEXT_PUBLIC_APP_FEE_WALLET']
    const infos = await conn.getMultipleAccountsInfo(keys.map(k => new PublicKey(process.env[k])))
    keys.forEach((k, i) => {
        const info = infos[i], short = k.replace('NEXT_PUBLIC_', '').toLowerCase()
        if (!info && k === 'NEXT_PUBLIC_APP_FEE_WALLET' && cluster !== 'mainnet-beta') {
            // a local chain (the rehearsal): the README builds the table in step 8 and funds the fee wallet in the `init` phase after it — a note there, the stop on mainnet
            console.log(`${short.padEnd(18)} NOTE: no account on this chain yet (a ${cluster} chain — the rehearsal funds it later; on mainnet this stops the script)`); return
        }
        if (!info) { problems.push(`${short} ${process.env[k]}: no account on this chain${k === 'NEXT_PUBLIC_APP_FEE_WALLET' ? ' — step 0 funds the fee wallet with 0.001 SOL or more; an address with no account is a typo or the wrong chain' : ''}`); return }
        if (k === 'NEXT_PUBLIC_APP_FEE_WALLET') {
            const plain = info.owner.toBase58() === '11111111111111111111111111111111' && !info.executable && info.data.length === 0
            if (!plain) { problems.push(`${short} ${process.env[k]}: not a plain wallet — owner ${info.owner.toBase58().slice(0, 8)}…, ${info.data.length} bytes${info.executable ? ', EXECUTABLE' : ''}; the fee wallet — a plain wallet — is a system account with no data — a program, a token account or another program's PDA here loses or blocks every fee`); return }
            if (info.lamports < 650_240) { problems.push(`${short} ${process.env[k]}: ${info.lamports} lamports — UNDER mainnet's rent-exempt minimum for an empty account (650,240): a SOL fee into it fails the whole trade; step 0 funds it with 0.001 SOL or more`); return }
            console.log(`${short.padEnd(18)} on chain: ${(info.lamports / 1e9).toFixed(6)} SOL, a plain system account`); return
        }
        if (/PROGRAM$/.test(k) && !info.executable) problems.push(`${short} ${process.env[k]}: exists but is not executable (not deployed?)`)
        if (/CONFIG_/.test(k) && (info.owner.toBase58() !== DBC || info.data.length !== 1_048)) problems.push(`${short} ${process.env[k]}: not a DBC config (owner ${info.owner.toBase58().slice(0, 8)}…, ${info.data.length} bytes)`)
        else if (/CONFIG_/.test(k)) {
            // the config's currency (quote_mint, bytes 8..40)
            const mint = new PublicKey(info.data.subarray(8, 40)).toBase58(), want = k === 'NEXT_PUBLIC_CONFIG_SOL' ? ['So11111111111111111111111111111111111111112', 'wrapped SOL'] : ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'USDC']
            if (mint !== want[0]) problems.push(`${short} ${process.env[k]}: its quote mint is ${mint}, not ${want[1]} — the config of the other currency (are the two config addresses swapped in .env.local?)`)
        }
        if (!problems.some(p => p.startsWith(short))) console.log(`${short.padEnd(18)} on chain: ${info.executable ? 'executable' : `${info.data.length} bytes, owner ${info.owner.toBase58().slice(0, 8)}…`}`)
    })
    if (problems.length) die(`the environment does not match this chain:\n  ${problems.join('\n  ')}`)
}

// --- 2. the addresses: the shared list plus pump's fee recipients from the chain ---
const { wantedTableAddresses } = await import('./table-wanted.mjs')
const list = await wantedTableAddresses(conn, root)
if (list.error) die(list.error)
const { wanted, seen, recipients, buyback, lookup } = list
const configs = [process.env.NEXT_PUBLIC_CONFIG_SOL, process.env.NEXT_PUBLIC_CONFIG_USDC].filter(isKey).length
console.log(`\n${wanted.length} addresses wanted: the shared list with the pages of ${lookup.LOOKUP_CHUNKS} chunks × ${configs} config(s), ${recipients.length} protocol and ${buyback.length} buyback fee recipients of pump with their WSOL accounts`)
if (wanted.length > 256) die(`${wanted.length} addresses — a table holds 256`)
for (const k of wanted) console.log('  ', k.toBase58())

// --- 3. a read-only check of an existing table ---
const NO_TABLE = 'the table does not exist'
async function notATable(table) {
    const info = await conn.getAccountInfo(table)
    if (!info) return NO_TABLE
    if (info.owner.toBase58() !== 'AddressLookupTab1e1111111111111111111111111' || info.data.length < 56) return `not a lookup table (owner ${info.owner.toBase58().slice(0, 8)}…, ${info.data.length} bytes) — give the table's address`
    return null
}
async function report(table) {
    // the shape is asked only when the library could not decode what stands there — a real table costs no request more
    let t
    try { t = await conn.getAddressLookupTable(table) } catch (e) { const shape = await notATable(table); if (shape) return { ok: false, why: shape }; throw e }
    if (!t.value) return { ok: false, why: NO_TABLE }
    const st = t.value.state
    const haveSet = new Set(st.addresses.map(k => k.toBase58()))
    const missing = wanted.filter(k => !haveSet.has(k.toBase58()))
    const extra = st.addresses.filter(k => !seen.has(k.toBase58()))
    const frozen = st.authority === undefined
    const deactivated = st.deactivationSlot !== BigInt('0xffffffffffffffff')
    const duplicates = st.addresses.length - haveSet.size
    console.log(`\n${table.toBase58()}`)
    console.log(`  holds      ${st.addresses.length} addresses — ${wanted.length - missing.length} of the ${wanted.length} wanted${extra.length ? `, ${extra.length} not in the list` : ''}`)
    if (duplicates) console.log(`  twice      ${duplicates} address(es) are in the table twice — it works all the same (a duplicate is never looked up); the rent of those slots is wasted for good`)
    console.log(`  authority  ${frozen ? 'none — FROZEN' : st.authority.toBase58()}`)
    console.log(`  state      ${deactivated ? `DEACTIVATED at slot ${st.deactivationSlot}` : 'active'}`)
    if (missing.length) { console.log('  missing:'); for (const k of missing) console.log('    ', k.toBase58()) }
    return { ok: !missing.length && !deactivated, missing, frozen, deactivated, duplicates, authority: st.authority ?? null, have: st.addresses }
}
if (checkOnly) {
    const checked = new PublicKey(checkOnly)
    const r = await report(checked)
    // a create that stopped without a verdict sends its reader here: "no table" is answered with the way on from it
    if (r.why === NO_TABLE) die(`${NO_TABLE}. If this follows a run that stopped at "create" without a verdict: look up the signature that run printed. Not found two minutes after the stop: nothing was created — run the same command again. Found and successful: this endpoint is behind — run --check again in a minute (checklist step 9).`)
    if (!r.ok) die(r.why ?? 'the table does not hold everything, or is deactivated')
    if (!r.frozen) { console.log(`\nNOT YET: complete — NOT frozen (an authority remains). To freeze it: --send --keypair <the key of that authority> --extend ${checked.toBase58()} --freeze.`); process.exit(2) }
    if (r.duplicates) console.log(`\nNOTE: ${r.duplicates} address(es) are in the table twice — it works, and the pin below is this table's own.`)
    console.log(`\nOK: complete and frozen. The line below goes into .env.local before step 11 (the app pins the table's content; the bare KEY=value, nothing after the 64 characters):\nNEXT_PUBLIC_LOOKUP_TABLE_HASH=${await lookup.tableHash(r.have)}`)
    process.exit(0)
}
if (dryRun) { console.log(`\n${has('--dry-run') ? '--dry-run: nothing sent.' : 'no --send: nothing sent. To send: the same command with --send.'}`); process.exit(0) }
if (!keypairPath) die('--send needs --keypair <file>: the table is created and paid with it. Nothing sent.')
let payer
try { payer = readKeypair(Keypair, keypairPath.replace(/^~/, homedir())) } catch (e) { die(`--keypair: ${e.message}`) }
console.log(`\npayer      ${payer.publicKey.toBase58()}`)
const balance = await conn.getBalance(payer.publicKey)
console.log(`balance    ${(balance / 1e9).toFixed(4)} SOL`)
if (balance < 30_000_000) die('fewer than 0.03 SOL.')

async function send(instructions, label) {
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash()
    const tx = new VersionedTransaction(new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: blockhash, instructions }).compileToV0Message())
    tx.sign([payer])
    const sim = await conn.simulateTransaction(tx, { sigVerify: true })
    const onward = label === 'create' ? 'Nothing was sent. No table exists yet: run the same command again.'
        : `Nothing was sent by this step; the table ${table.toBase58()} exists. --check ${table.toBase58()} shows what it holds; then go on with --send --keypair <the same key> --extend ${table.toBase58()} --freeze (a node a moment behind the last confirmation answers like this: a second try some seconds later passes).`
    if (sim.value.err) die(`${label} fails in simulation: ${JSON.stringify(sim.value.err)} ${(sim.value.logs ?? []).slice(-5).join(' | ')} — ${onward}`)
    const own = bs58.encode(tx.signatures[0])
    console.log(`  ${label}: sending ${own}`)
    let sig
    try { sig = await conn.sendTransaction(tx, { skipPreflight: false }) }
    catch (e) { die(`${label}: the send did not come back (${String(e.message ?? e).slice(0, 80)}) — the transaction may have landed all the same: look up ${own}; then --check ${table.toBase58()} FIRST — it says what the table holds and whether it is frozen ("OK: complete and frozen" means it is done); only if an authority remains: --send --keypair <the same key> --extend ${table.toBase58()} --freeze (checklist step 9)`) }
    console.log(`  ${label}: sent ${sig}`)
    let silentSince = null, heightSeen = null, heightSince = Date.now(), sentAt = Date.now()
    for (;;) {
        await new Promise(r => setTimeout(r, 1_500))
        let st, height
        try { st = (await conn.getSignatureStatuses([sig])).value[0]; height = (await conn.getEpochInfo('confirmed')).blockHeight; silentSince = null }
        catch (e) {
            silentSince ??= Date.now()
            console.log(`  (the RPC did not answer: ${String(e.message ?? e).slice(0, 80)} — asking again)`)
            if (Date.now() - silentSince > 120_000) die(`${label}: the RPC has not answered for two minutes; the transaction may have landed — look up ${sig}; then --check ${table.toBase58()} FIRST — it says what the table holds and whether it is frozen ("OK: complete and frozen" means it is done); only if an authority remains: --send --keypair <the same key> --extend ${table.toBase58()} --freeze (checklist step 9)`)
            continue
        }
        if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) {
            if (st.err) die(`${label} landed and FAILED: ${JSON.stringify(st.err)} — ${sig}. ${label === 'create' ? 'No table exists: run the same command again.' : `The table ${table.toBase58()} is as it was before this step: --check ${table.toBase58()} shows what it holds; then go on with --send --keypair <the same key> --extend ${table.toBase58()} --freeze (checklist step 9).`}`)
            break
        }
        if (height > lastValidBlockHeight && !st) die(`${label}: the blockhash expired and the signature is unknown — NOT resent; check ${sig}; then --check ${table.toBase58()} FIRST — it says what the table holds and whether it is frozen ("OK: complete and frozen" means it is done); only if an authority remains: --send --keypair <the same key> --extend ${table.toBase58()} --freeze (checklist step 9)`)
        if (height > lastValidBlockHeight + 300 && st) die(`${label}: the blockhash expired 300 blocks ago and the endpoint still says "${st.confirmationStatus}" — it is not telling the truth about this transaction; look up ${sig} on another endpoint; then --check ${table.toBase58()} FIRST — it says what the table holds and whether it is frozen ("OK: complete and frozen" means it is done); only if an authority remains: --send --keypair <the same key> --extend ${table.toBase58()} --freeze (checklist step 9)`)
        if (height !== heightSeen) { heightSeen = height; heightSince = Date.now() }
        else if (Date.now() - heightSince > 90_000) die(`${label}: the endpoint's block height has not moved for 90 s (${height}) — a frozen or lying node; look up ${sig} on another endpoint; then --check ${table.toBase58()} FIRST — it says what the table holds and whether it is frozen ("OK: complete and frozen" means it is done); only if an authority remains: --send --keypair <the same key> --extend ${table.toBase58()} --freeze (checklist step 9)`)
        if (Date.now() - sentAt > VERDICT_CAP_MS) die(`${label}: no verdict ${CAP_WORDS} after the send (the endpoint says "${st?.confirmationStatus ?? 'unknown'}", height ${height}, the blockhash valid to ${lastValidBlockHeight}) — an honest chain confirms or expires a transaction within about two minutes; look up ${sig} on another endpoint; then --check ${table.toBase58()} FIRST — it says what the table holds and whether it is frozen ("OK: complete and frozen" means it is done); only if an authority remains: --send --keypair <the same key> --extend ${table.toBase58()} --freeze (checklist step 9)${CAP_NOTE}`)
    }
    console.log(`  ${label}: confirmed`)
}

// --- 4. create or extend ---
let table
let have = []
if (extend) {
    table = new PublicKey(extend)
    let t
    try { t = await conn.getAddressLookupTable(table) } catch (e) { const shape = await notATable(table); if (shape) die(`--extend: ${shape}. Nothing sent.`); throw e }
    if (!t.value) die('that table does not exist.')
    if (t.value.state.authority === undefined) {
        const r = await report(table)
        if (r.ok) {
            console.log('\nThat table is FROZEN AND COMPLETE — this is the table: nothing to add, nothing to freeze, nothing sent.')
            console.log(`Next: node scripts/create-lookup-table.mjs --check ${table.toBase58()} — its LAST line, NEXT_PUBLIC_LOOKUP_TABLE_HASH=…, is the pin for .env.local.`)
            process.exit(0)
        }
        die(`that table is frozen and ${r.missing?.length ?? '?'} of the wanted addresses are missing${r.deactivated ? ' (and it is deactivated)' : ''} — nothing can be added to a frozen table. A new table, then.`)
    }
    if (!t.value.state.authority.equals(payer.publicKey)) die('the payer is not the table\'s authority.')
    for (let i = 0; i < 5; i++) {
        await new Promise(r => setTimeout(r, 2_000))
        const again = await conn.getAddressLookupTable(table)
        if (!again.value) die(`the table could not be read a second time — nothing sent. Run --check ${table.toBase58()}, then this command again.`)
        const same = again.value.state.addresses.length === t.value.state.addresses.length
        t = again
        if (same) break
        console.log(`  (two readings of the table differ — ${t.value.state.addresses.length} addresses now; reading again)`)
        if (i === 4) die(`the readings of the table do not settle (an endpoint whose nodes disagree) — nothing sent. Run --check ${table.toBase58()}, then this command again, through another endpoint if it goes on.`)
    }
    have = t.value.state.addresses
    console.log(`\nextending ${table.toBase58()} (${have.length} addresses already)`)
} else {
    const slot = await conn.getSlot('finalized')
    const [ix, address] = AddressLookupTableProgram.createLookupTable({ authority: payer.publicKey, payer: payer.publicKey, recentSlot: slot })
    table = address
    console.log(`\ncreating   ${table.toBase58()}`)
    await send([ix], 'create')
}
const haveSet = new Set(have.map(k => k.toBase58()))
const missing = wanted.filter(k => !haveSet.has(k.toBase58()))
console.log(`adding     ${missing.length} addresses, ${Math.ceil(missing.length / 20)} transaction(s)`)
for (let i = 0; i < missing.length; i += 20) {
    const chunk = missing.slice(i, i + 20)
    await send([AddressLookupTableProgram.extendLookupTable({ lookupTable: table, authority: payer.publicKey, payer: payer.publicKey, addresses: chunk })], `extend ${i / 20 + 1}`)
}

// --- 5. read back: every wanted address in the table, then the freeze ---
const r = await report(table)
if (!r.ok) die(`the table does not hold everything it should — NOT frozen. ${r.missing?.length ?? '?'} missing. Run again with --send --keypair <the same key> --extend ${table.toBase58()} --freeze: it adds what is missing (--check ${table.toBase58()} shows what the table holds).`)
if (freeze && r.duplicates && !has('--accept-duplicates')) die(`${r.duplicates} address(es) are in the table twice (the "twice" line above) — NOT frozen. The table works as it is and its pin is its own; the rent of those slots stays wasted. To freeze it as it is: --send --keypair <the same key> --extend ${table.toBase58()} --freeze --accept-duplicates. Or leave it and make a new table (≈ 0.02 SOL more).`)
if (freeze) {
    if (!has('--yes')) {
        const rl = createInterface({ input: process.stdin, output: process.stdout })
        const answer = await new Promise(res => { rl.once('close', () => res(null)); rl.question(`\n  Freezing is for ever: no authority, nothing can be added, the rent stays. Type "freeze": `, res) })
        rl.close()
        if (answer === null || answer.trim() !== 'freeze') die(`not confirmed${answer === null ? ' (the input ended at the prompt)' : ''} — the table stays open, with the payer as its authority. It holds everything it should: to freeze it, run again with --send --keypair <the same key> --extend ${table.toBase58()} --freeze.`)
    }
    await send([AddressLookupTableProgram.freezeLookupTable({ lookupTable: table, authority: payer.publicKey })], 'freeze')
    const SECOND = `NEXT_PUBLIC_RPC_URL=<another free endpoint> node scripts/create-lookup-table.mjs --check ${table.toBase58()}`   // this script has no --rpc
    let after = null
    for (let i = 0; i < 6; i++) {
        if (i) await new Promise(r => setTimeout(r, 2_000))
        after = await conn.getAddressLookupTable(table)
        if (after.value && after.value.state.authority === undefined) break
    }
    if (!after.value) die(`the freeze could not be read back: the endpoint returned no account for the table ${table.toBase58()}. Run --check ${table.toBase58()}, and through a second endpoint too (${SECOND}), before believing it; only if it is not frozen: --send --keypair <the same key> --extend ${table.toBase58()} --freeze.`)
    if (after.value.state.authority !== undefined) die(`the freeze did not take: the table still has an authority after six readings over ten seconds — although its transaction is confirmed. An endpoint that lags shows this too: run --check ${table.toBase58()}, and through a second endpoint (${SECOND}); "OK: complete and frozen" there means it IS frozen. Only if it is not: --send --keypair <the same key> --extend ${table.toBase58()} --freeze.`)
    console.log('  frozen: no authority remains.')
}
console.log(`\n${line('=')}`)
console.log(`DONE. The table ${table.toBase58()} holds ${r.have.length} addresses${r.duplicates ? ` (${r.duplicates} of them twice)` : ''}${freeze ? ' and is frozen' : ' — NOT frozen: the payer remains its authority'}.`)
console.log(`Put into .env.local:  NEXT_PUBLIC_LOOKUP_TABLE=${table.toBase58()}`)
console.log(freeze
    ? `Then: node scripts/create-lookup-table.mjs --check ${table.toBase58()} — its LAST line, NEXT_PUBLIC_LOOKUP_TABLE_HASH=…, goes into .env.local too (the pin). Then build the app.`
    : `Then: --send --keypair <the same key> --extend ${table.toBase58()} --freeze, and after it --check ${table.toBase58()} — its LAST line, NEXT_PUBLIC_LOOKUP_TABLE_HASH=…, is the pin for .env.local.`)
console.log('The table is usable one slot after the last extension.')
console.log(line('='))
