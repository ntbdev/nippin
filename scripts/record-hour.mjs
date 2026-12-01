/**
 * Launch checklist, step 8c — record the hour before the first trade.
 *
 * The rebate (and the burn) pay only in a COVERED hour: thirty of the last
 * sixty minutes carry a recorded price (`MIN_HISTORY_COVERAGE`). Trades
 * record as they happen, but on launch day nobody has traded yet, so the
 * first thirty-odd minutes of trades would pay the 0.45% app fee for a
 * rebate of nothing — the program pays 0 and the trade lands,
 * which is honest but not what a launch wants its first traders to meet. At
 * one trade a minute the rebate opens after ≈ 46 minutes; slower, later.
 * Hence thirty `record_price` transactions, one a minute, in the half hour
 * before the announcement.
 *
 *   node scripts/record-hour.mjs --cluster mainnet --payer ~/nippin-helper.json           # dry run: reads the coverage, simulates one recording, sends nothing
 *   node scripts/record-hour.mjs --cluster mainnet --payer ~/nippin-helper.json --send    # records once a minute until 30 of 60 are covered (≈ 30 minutes), then stops
 *   … --send --target 5       # stop at 5 covered minutes: a trial on a local chain, never the launch (the program needs the default, 30)
 *   … --send --priority 10000 # an optional priority fee (micro-lamports per CU) for a congested day
 *
 * WHEN: the recorded hour lasts about THIRTY MINUTES after the last
 * recording — the program needs 29 recorded minutes plus the trade's own,
 * and a minute ages out of the window after sixty. From then on the trades
 * carry the hour themselves, at about 0.7 trades a minute or more (≈ 1,000 a
 * day). So this is the LAST thing before the announcement (after checklist
 * step 16, in the last half hour), and the announcement follows DONE at
 * once. A run made earlier is not lost — run it again and it continues — but
 * it buys nothing on its own.
 *
 * `record_price` is permissionless and reads the pinned pump pool and the
 * Raydium SOL/USDC vaults (7 accounts, ≈ 36,000 CU, no rent); the payer pays
 * the network fee, 0.000005 SOL a transaction — ≈ 0.00015 SOL for the thirty.
 * It is the same instruction the app rides on every trade and the rehearsal's
 * `record` phase sends; nothing here moves anything but that fee. Stop it
 * any time (Ctrl-C) — every recorded minute stays recorded; run it again and
 * it continues from the coverage it reads. Once the first trades come, they
 * carry the hour themselves; the script is for the silence before them.
 *
 * The environment is the app's (`.env.local`, or the variables in the shell):
 * NEXT_PUBLIC_BURN_PROGRAM; NEXT_PUBLIC_RPC_URL or the cluster's public
 * endpoint. The endpoint's genesis hash must match `--cluster`.
 */
import { spawnSync } from 'child_process'
import { pathToFileURL, fileURLToPath } from 'url'
import { join, dirname } from 'path'
import { homedir } from 'os'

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
checkArgs(args, { usage: 'usage: node scripts/record-hour.mjs --cluster <mainnet|localnet> --payer <keypair file> [--dry-run | --send] [--target <minutes>] [--priority <micro-lamports per CU>]', values: { '--cluster': 1, '--payer': 1, '--target': 1, '--priority': 1 }, flags: ['--dry-run', '--send'], hints: { '--rpc': 'this script takes its endpoint from NEXT_PUBLIC_RPC_URL (the shell, or .env.local)' } })
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null }
const has = (name) => args.includes(name)
const line = (c = '-', n = 72) => c.repeat(n)
const die = (msg) => { console.error(`\nABORTED: ${msg}`); process.exit(1) }
let bad = 0
const t = (name, ok, note = '') => { if (!ok) bad++; console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name}${note ? `   ${note}` : ''}`) }
const stamp = () => new Date().toISOString().slice(11, 19)
let recorded = 0, inFlight = null
for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => {
    console.error(`\nSTOPPED: ${String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 200)}`)
    console.error(inFlight ? `A recording was sent and its verdict is not known: ${inFlight}. Look it up, then run the script again (the recorded minutes stay).`
        : recorded ? `${recorded} recording(s) of this run are confirmed and stay. Run the script again: it reads the hour and goes on from there.`
        : 'Nothing was sent. Run the script again.')
    process.exit(1)
})

// --- 1. the environment, as next build reads it (before the libraries are imported: they read it on import) ---
const { loadEnvConfig } = (await import('@next/env')).default
const envBefore = new Set(Object.keys(process.env))
const VERDICT_CAP_MS = Number(process.env.NIPPIN_VERDICT_CAP_MS ?? 300_000)
if (!Number.isInteger(VERDICT_CAP_MS) || VERDICT_CAP_MS < 1_000) die(`NIPPIN_VERDICT_CAP_MS is "${process.env.NIPPIN_VERDICT_CAP_MS}" in this shell — the verdict cap must be a whole number of milliseconds, 1,000 or more; unset it (the default is five minutes; only the gate's test sets it)`)
const CAP_WORDS = VERDICT_CAP_MS === 300_000 ? 'five minutes' : `${Math.round(VERDICT_CAP_MS / 1000)} s`
const CAP_NOTE = VERDICT_CAP_MS === 300_000 ? '' : ` [NIPPIN_VERDICT_CAP_MS=${process.env.NIPPIN_VERDICT_CAP_MS} is set in this shell — unset it for the five-minute default]`
const PERIOD_MS = Number(process.env.NIPPIN_RECORD_PERIOD_MS ?? 61_000)
if (!Number.isInteger(PERIOD_MS) || PERIOD_MS < 1_000) die(`NIPPIN_RECORD_PERIOD_MS is "${process.env.NIPPIN_RECORD_PERIOD_MS}" in this shell — the wait between two recordings must be a whole number of milliseconds, 1,000 or more; unset it (the default is a minute and a second; only the gate's test sets it)`)
const PERIOD_NOTE = PERIOD_MS === 61_000 ? '' : ` [NIPPIN_RECORD_PERIOD_MS=${process.env.NIPPIN_RECORD_PERIOD_MS} is set in this shell — unset it: a recording belongs to its minute]`
const { loadedEnvFiles } = loadEnvConfig(process.env.NIPPIN_ENV_DIR ?? root, false, { info: () => {}, error: (m) => console.error(m) })
const envFiles = loadedEnvFiles.length ? loadedEnvFiles.map(f => [f.path, Object.keys(process.env).filter(k => !envBefore.has(k)).length]) : [['.env.local', 0]]
for (const f of loadedEnvFiles) { const seen = new Map(); for (const l of f.contents.split('\n')) { const m = l.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*(?:=|:\s)/); if (!m) continue; if (seen.has(m[1])) die(`${f.path} sets ${m[1]} twice — next build would take the last line and an older reader the first; keep one line`); seen.set(m[1], 1) } }

const clusterName = flag('--cluster')
const CLUSTERS = {
    mainnet: { rpc: 'https://api.mainnet-beta.solana.com', genesis: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', explorer: (s) => `https://solscan.io/tx/${s}` },
    localnet: { rpc: 'http://127.0.0.1:8899', genesis: null, explorer: (s) => s },
}
if (!CLUSTERS[clusterName]) die('give --cluster mainnet or --cluster localnet (the endpoint is checked against it).')
const cluster = CLUSTERS[clusterName]
if (has('--send') && has('--dry-run')) die('--send and --dry-run contradict each other — give one.')
const mode = has('--send') ? 'send' : 'dry-run'
const target = Number(flag('--target') ?? 30)
if (!Number.isInteger(target) || target < 1 || target > 59) die('--target must be a whole number of minutes between 1 and 59 (the default, 30, is what the program needs).')
const priority = flag('--priority') === null ? 0 : Number(flag('--priority'))
if (!Number.isInteger(priority) || priority < 0 || priority > 10_000_000) die('--priority must be a whole number of micro-lamports per CU (0 … 10,000,000).')

const { Connection, Keypair, PublicKey, Transaction, ComputeBudgetProgram } = await import('@solana/web3.js')
const isKey = (v) => { try { return Boolean(v) && new PublicKey(v).toBase58() === v } catch { return false } }

console.log(line('='))
console.log(`RECORD THE HOUR — step 8c of the launch, ${mode === 'send' ? 'SENDING' : 'dry run'} on ${clusterName} (target: ${target} of the last 60 minutes)`)
console.log(line('='))
for (const [f, n] of envFiles) console.log(`${f.padEnd(11)}${n ? `${n} variable(s) read` : '(absent or nothing new)'}`)
if (process.env.NIPPIN_ENV_DIR) console.log(`NOTE       NIPPIN_ENV_DIR is set in this shell: the .env files are read from ${process.env.NIPPIN_ENV_DIR}, NOT from the project root (only the gate's test sets it — unset it on the day)`)
if (!isKey(process.env.NEXT_PUBLIC_BURN_PROGRAM ?? '')) die('NEXT_PUBLIC_BURN_PROGRAM is missing or malformed — put it into .env.local (the same file the app is built with) or the shell.')
const rpc = process.env.NEXT_PUBLIC_RPC_URL || cluster.rpc
// an endpoint that accepts the connection and never answers would hang every request for ever; 20 s per request
const fetchWithTimeout = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) })
const { withAccountLimit } = await import(pathToFileURL(join(root, 'lib/accounts.ts')).href)
const conn = new Connection(rpc, { commitment: 'confirmed', fetch: withAccountLimit(fetchWithTimeout, 10) })
console.log(`RPC        ${rpc}`)
console.log(`program    ${process.env.NEXT_PUBLIC_BURN_PROGRAM}`)

console.log(`\n1. THE ENDPOINT\n${line()}`)
const genesis = await conn.getGenesisHash().catch(e => die(`the RPC does not answer: ${e.message}`))
if (cluster.genesis) t('the endpoint is mainnet (genesis hash)', genesis === cluster.genesis, genesis)
else t('the endpoint is NOT mainnet (a local validator)', genesis !== CLUSTERS.mainnet.genesis, genesis)
if (bad) die('wrong endpoint for this cluster — nothing sent.')

// --- 2. the program's state, read by the app's own code -------------------------------------------
const burn = await import(pathToFileURL(join(root, 'lib/burn.ts')).href)
const a = burn.burnAddresses()
if (!a) die('the library could not derive the addresses from the environment')
const payerPath = flag('--payer')
if (!payerPath) die('--payer <keypair file> is required (the wallet that pays the network fees; any funded wallet will do).')
let payer
try { payer = readKeypair(Keypair, payerPath.replace(/^~/, homedir())) } catch (e) { die(`--payer: ${e.message}`) }

console.log(`\n2. THE HOUR AS IT STANDS\n${line()}`)
/** The recording as one transaction: the compute budget (and the priority fee, when asked for) before `record_price`. */
const recordingTx = () => {
    const tx = new Transaction()
    if (priority > 0) tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 60_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: priority }))
    tx.add(ix)
    tx.feePayer = payer.publicKey
    return tx
}
const covered = async () => {
    const s = await burn.burnState(conn)
    if (!s || !s.history || !s.historyRaw) return null
    const nowMinute = Math.floor(s.history.nowUnix / 60)
    return { minutes: burn.coverageAt(s.historyRaw, nowMinute), young: burn.coverageAt(s.historyRaw, nowMinute + target - 1), lasts: burn.coverLasts(s.historyRaw, nowMinute), state: s }
}
const enough = (c) => c.minutes >= target && c.young >= target - 1
const first = await covered().catch(e => die(`the RPC does not answer the read: ${String(e.message ?? e).slice(0, 80)}`))
t('Stats and the price history exist (step 8 ran)', first !== null, first ? `version ${first.state.stats?.version ?? '?'}` : 'missing — run scripts/initialize.mjs first')
if (bad) die('nothing to record into.')
console.log(`  ${first.minutes} of the last 60 minutes carry a recorded price; the program opens at ${burn.MIN_HISTORY_COVERAGE}`)
const balance = await conn.getBalance(payer.publicKey)
t(`the payer ${payer.publicKey.toBase58()} is funded`, balance > 1_000_000, `${(balance / 1e9).toFixed(6)} SOL (thirty recordings cost ≈ 0.00015 SOL in network fees)`)
const ix = burn.recordPriceIx()
if (!ix) die('recordPriceIx returned null — the environment is not what the library expects')
{
    const tx = recordingTx()
    tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash
    const sim = await conn.simulateTransaction(tx).catch(e => ({ value: { err: String(e.message), logs: [] } }))
    const err = sim.value.err
    t(`record_price simulates clean (${sim.value.unitsConsumed ?? '?'} CU)`, err === null, err ? JSON.stringify(err).slice(0, 120) : '')
    if (err) {
        for (const l of (sim.value.logs ?? []).slice(-8)) console.log(`        ${l}`)
        console.log('  (7016 PumpPoolUnexpected here is pump\'s state, not yours: the NIPPIN pool\'s virtual correction is beyond the 2% guard — the burn and the rebate pause with it; incident playbook G1)')
    }
}
if (bad) die(`${mode === 'send' ? 'stopped' : 'nothing sent'}.`)
const lampLine = (st) => {
    const why = []
    if (!st.potRaw || !st.potRaw.gtn(0)) why.push('the pot is empty (step 8b)')
    if (!st.poolOk || st.pumpPaused) why.push('the NIPPIN pool is paused or thin on pump\'s side')
    if (!st.history?.canPress) why.push('the hour is thin')
    const on = burn.rebateOpen(st)
    return { on, why, text: `the light the app would show: ${on ? 'REBATE ON' : `no rebate yet — ${why.join('; ') || 'see the app'}`}` }
}
if (mode !== 'send') {
    console.log(`  ${lampLine(first.state).text}`)
    console.log(`\n${line('=')}`)
    console.log(enough(first)
        ? `DRY RUN OK: ${first.minutes} minutes are covered and young — nothing to do; the cover lasts about ${first.lasts} minutes without a further recording.`
        : first.minutes >= target
            ? `DRY RUN OK: nothing sent. ${first.minutes} minutes are covered, but only ${first.young} of them are still in the hour ${target - 1} minutes from now: the cover lasts about ${first.lasts} minutes. Run again with --send; it records once a minute until the recorded minutes are young.`
            : `DRY RUN OK: nothing sent. Run again with --send; it records once a minute until ${target} are covered (≈ ${target - first.minutes} minutes from now).`)
    console.log('  A recorded minute leaves the hour sixty minutes after it was recorded (the program needs 29 recorded minutes plus the trade\'s own): a fresh run of thirty')
    console.log('  LASTS about thirty minutes after its last recording; minutes recorded earlier — a device test, an earlier run — shorten that, and the line above counts them.')
    console.log('  From then on the trades carry it, at about 0.7 trades a minute or more. Run this in the last half hour before the announcement, and announce right after DONE.')
    process.exit(0)
}

// --- 3. one recording a minute until the hour is covered ----------------------------------------------
console.log(`\n3. RECORDING — once a minute until ${target} of 60 are covered (Ctrl-C stops it; nothing is lost, run again to continue)${PERIOD_NOTE}\n${line()}`)
const sent = []
let unseen = 0
for (let i = 0; i < 70; i++) {
    const now = await covered().catch(() => null)
    if (now === null) { console.log(`  ${stamp()}  (the RPC did not answer the read — trying again in a minute)`); await new Promise(r => setTimeout(r, PERIOD_MS)); continue }
    if (enough(now)) break
    const tx = recordingTx()
    let bh
    try { bh = await conn.getLatestBlockhash('confirmed') } catch (e) { console.log(`  ${stamp()}  (the RPC did not answer: ${String(e.message).slice(0, 60)} — trying again in a minute)`); await new Promise(r => setTimeout(r, PERIOD_MS)); continue }
    tx.recentBlockhash = bh.blockhash
    tx.sign(payer)
    let sig
    try { sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3 }) }
    catch (e) { console.log(`  ${stamp()}  the send was refused: ${String(e.message).slice(0, 100)} — trying again in a minute`); await new Promise(r => setTimeout(r, PERIOD_MS)); continue }
    inFlight = cluster.explorer(sig)
    // own polling: an RPC error is not a verdict; two minutes of silence stop the run with the signature
    let silentSince = null, landed = false, heightSeen = null, heightSince = Date.now(), sentAt = Date.now()
    for (;;) {
        await new Promise(r => setTimeout(r, 1_500))
        let st, height
        try { st = (await conn.getSignatureStatuses([sig])).value[0]; height = (await conn.getEpochInfo('confirmed')).blockHeight; silentSince = null }
        catch (e) { silentSince ??= Date.now(); if (Date.now() - silentSince > 120_000) die(`the RPC has not answered for two minutes; look up ${cluster.explorer(sig)} and run again (the recorded minutes stay)`); continue }
        if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) {
            if (st.err) { console.log(`  ${stamp()}  landed and FAILED: ${JSON.stringify(st.err)} — ${cluster.explorer(sig)} (a recording may be refused while the pool is paused; trying again in a minute)`) } else landed = true
            break
        }
        if (height > bh.lastValidBlockHeight && !st) { console.log(`  ${stamp()}  the blockhash expired and the signature is unknown — not resent; the next minute tries again`); break }
        if (height > bh.lastValidBlockHeight + 300 && st) die(`the blockhash expired 300 blocks ago and the endpoint still says "${st.confirmationStatus}" — it is not telling the truth about this transaction; look up ${cluster.explorer(sig)} on another endpoint, then run again (the recorded minutes stay)`)
        if (height !== heightSeen) { heightSeen = height; heightSince = Date.now() }
        else if (Date.now() - heightSince > 90_000) die(`the endpoint's block height has not moved for 90 s (${height}) — a frozen or lying node; look up ${cluster.explorer(sig)} on another endpoint, then run again (the recorded minutes stay)`)
        if (Date.now() - sentAt > VERDICT_CAP_MS) die(`no verdict ${CAP_WORDS} after the send (the endpoint says "${st?.confirmationStatus ?? 'unknown'}", height ${height}, the blockhash valid to ${bh.lastValidBlockHeight}) — an honest chain confirms or expires a transaction within about two minutes; look up ${cluster.explorer(sig)} on another endpoint, then run again (the recorded minutes stay)${CAP_NOTE}`)
    }
    inFlight = null
    if (landed) {
        recorded++
        sent.push(sig); const after = await covered().catch(() => null); console.log(`  ${stamp()}  recorded (${after ? after.minutes : '?'} of ${target} carry a price) — ${cluster.explorer(sig)}`)
        if (after) {
            const newest = Math.max(0, ...(after.state.historyRaw?.buckets ?? []).map(b => b.minute))
            unseen = newest < Math.floor(now.state.history.nowUnix / 60) - 1 ? unseen + 1 : 0
            if (unseen >= 3) die(`three recordings in a row were confirmed, and the price history read back shows none of them (${after.minutes} of ${target} covered) — this endpoint confirms what it does not show, or serves a stale history. Run again through another endpoint (NEXT_PUBLIC_RPC_URL); what did land stays recorded.`)
        }
    }
    await new Promise(r => setTimeout(r, PERIOD_MS))
}

// --- 4. the readback ---------------------------------------------------------------------------------
console.log(`\n4. READ BACK\n${line()}`)
const last = await covered().catch(() => null)
t(`${target} of the last 60 minutes are covered`, last !== null && last.minutes >= target, `${last?.minutes ?? '?'} covered, ${sent.length} recording(s) sent by this run`)
let lampOn = false, why = []
if (last) { const l = lampLine(last.state); lampOn = l.on; why = l.why; console.log(`  ${l.text}`) }
console.log(`\n${line('=')}`)
if (bad) die(`${bad} check(s) failed.`)
const reached = last && last.minutes >= burn.MIN_HISTORY_COVERAGE ? 'the hour is covered' : `${last?.minutes ?? '?'} of the last 60 minutes carry a recording (the program opens at ${burn.MIN_HISTORY_COVERAGE})`
if (lampOn) console.log(`DONE: ${reached} and the light is on. Announce now — the cover lasts about ${last.lasts} minutes without a further recording; from then on the trades carry it.`)
else {
    console.log(`NOT YET: ${reached} — but the light is NOT on (${why.join('; ') || 'see the app'}). Do not announce before that is fixed; the recorded minutes stay for about thirty minutes, then run this again.`)
    process.exit(2)
}
