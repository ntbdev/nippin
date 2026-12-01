/**
 * Launch checklist, step 8 — initialize both programs, and nothing else.
 *
 * This script sends exactly the four instructions step 8 of the launch
 * checklist names, with the app's own builders (lib/burn.ts,
 * lib/registry.ts — the code that will read the accounts afterwards builds
 * them), reads every account back, and moves no SOL anywhere but into the
 * rent of those accounts.
 *
 *   node scripts/initialize.mjs --cluster mainnet --payer ~/nippin-deploy.json         # dry run: derives, simulates, sends nothing
 *   node scripts/initialize.mjs --cluster mainnet --payer ~/nippin-deploy.json --send
 *   node scripts/initialize.mjs --cluster localnet --send --payer ~/rehearsal-keys/payer.json
 *
 * What it sends — in ONE transaction, each instruction skipped when its account already exists:
 *   1. `initialize` on the money program — Stats (1,024 bytes) and the
 *      PriceHistory and the pot; reads the pinned pump pool once to seed the
 *      allowance base and the first sample (14 accounts).
 *   2. `initialize_registry` — the root.
 *   3. `open_chunk(0)` for the SOL config and 4. for the USDC config — the config's index and its
 *      first cold and hot page headers. A `register` before this fails, and the app registers
 *      nothing under a config without an index.
 * All four are permissionless; the payer pays the rent (≈ 0.028 SOL in all at mainnet's 5,080
 * lamports per byte: Stats 1,024, PriceHistory 2,473, the pot 165, the root, two indexes, four page
 * headers, 128 bytes of overhead each). Then the readback: Stats with the mirror's version and
 * schema, the pot, the clock closed, both vault flags 0, the allowance base seeded — and, until the
 * first burn, within 5% of the pump pool's live reserve; the root; each config's index at chunk 0,
 * open and not full. Exit code 0 only when every check passes.
 *
 * The environment is the app's (`.env.local`, or the variables in the
 * shell): NEXT_PUBLIC_BURN_PROGRAM, NEXT_PUBLIC_REGISTRY_PROGRAM,
 * NEXT_PUBLIC_CONFIG_SOL, NEXT_PUBLIC_CONFIG_USDC; NEXT_PUBLIC_RPC_URL or
 * the cluster's public endpoint. The endpoint's genesis hash must match
 * `--cluster`.
 */
import { spawnSync } from 'child_process'
import { pathToFileURL, fileURLToPath } from 'url'
import { join, dirname } from 'path'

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
checkArgs(args, { usage: 'usage: node scripts/initialize.mjs --cluster <mainnet|localnet> --payer <keypair file> [--dry-run | --send]', values: { '--cluster': 1, '--payer': 1 }, flags: ['--dry-run', '--send'], hints: { '--rpc': 'this script takes its endpoint from NEXT_PUBLIC_RPC_URL (the shell, or .env.local)' } })
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null }
const has = (name) => args.includes(name)
const line = (c = '-', n = 72) => c.repeat(n)
const die = (msg) => { console.error(`\nABORTED: ${msg}`); process.exit(1) }
let bad = 0
const t = (name, ok, note = '') => { if (!ok) bad++; console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name}${note ? `   ${note}` : ''}`) }
let stage = 'nothing sent'
for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => {
    console.error(`\nSTOPPED: ${String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 200)}`)
    console.error(stage === 'confirmed' ? 'The transaction above IS confirmed — only the read-back did not get its answer. Run the script again: without --send it reads back, and everything that exists is skipped.'
        : stage === 'sent' ? 'A transaction was sent (above) and its verdict is not known: look it up, then run the script again (everything that exists is skipped).'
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
const { loadedEnvFiles } = loadEnvConfig(process.env.NIPPIN_ENV_DIR ?? root, false, { info: () => {}, error: (m) => console.error(m) })
const envFiles = loadedEnvFiles.length ? loadedEnvFiles.map(f => [f.path, Object.keys(process.env).filter(k => !envBefore.has(k)).length]) : [['.env.local', 0]]
{   // a key given twice in one file is a mistake either way — say so instead of silently taking one of them
    for (const f of loadedEnvFiles) { const seen = new Map(); for (const l of f.contents.split('\n')) { const m = l.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*(?:=|:\s)/); if (!m) continue; if (seen.has(m[1])) die(`${f.path} sets ${m[1]} twice — next build would take the last line and an older reader the first; keep one line`); seen.set(m[1], 1) } }
}

const clusterName = flag('--cluster')
const CLUSTERS = {
    mainnet: { rpc: 'https://api.mainnet-beta.solana.com', genesis: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', explorer: (s) => `https://solscan.io/tx/${s}` },
    localnet: { rpc: 'http://127.0.0.1:8899', genesis: null, explorer: (s) => s },
}
if (!CLUSTERS[clusterName]) die('give --cluster mainnet or --cluster localnet (the endpoint is checked against it).')
const cluster = CLUSTERS[clusterName]
if (has('--send') && has('--dry-run')) die('--send and --dry-run contradict each other — give one.')
const mode = has('--send') ? 'send' : 'dry-run'

const { Connection, Keypair, PublicKey } = await import('@solana/web3.js')
const isKey = (v) => { try { return Boolean(v) && new PublicKey(v).toBase58() === v } catch { return false } }
const REQUIRED = ['NEXT_PUBLIC_BURN_PROGRAM', 'NEXT_PUBLIC_REGISTRY_PROGRAM', 'NEXT_PUBLIC_CONFIG_SOL', 'NEXT_PUBLIC_CONFIG_USDC']

console.log(line('='))
console.log(`INITIALIZE — step 8 of the launch, ${mode === 'send' ? 'SENDING' : 'dry run'} on ${clusterName}`)
console.log(line('='))
for (const [f, n] of envFiles) console.log(`${f.padEnd(11)}${n ? `${n} variable(s) read` : '(absent or nothing new)'}`)
if (process.env.NIPPIN_ENV_DIR) console.log(`NOTE       NIPPIN_ENV_DIR is set in this shell: the .env files are read from ${process.env.NIPPIN_ENV_DIR}, NOT from the project root (only the gate's test sets it — unset it on the day)`)
const missingEnv = REQUIRED.filter(k => !isKey(process.env[k] ?? ''))
if (missingEnv.length) die(`the app's addresses are missing or malformed: ${missingEnv.join(', ')} — put them into .env.local (the same file the app is built with) or the shell.`)
const rpc = process.env.NEXT_PUBLIC_RPC_URL || cluster.rpc
const fetchWithTimeout = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) })
const { withAccountLimit } = await import(pathToFileURL(join(root, 'lib/accounts.ts')).href)
const conn = new Connection(rpc, { commitment: 'confirmed', fetch: withAccountLimit(fetchWithTimeout, 10) })
console.log(`RPC        ${rpc}`)
for (const k of REQUIRED) console.log(`${k.replace('NEXT_PUBLIC_', '').padEnd(18).toLowerCase()} ${process.env[k]}`)

console.log(`\n1. THE ENDPOINT\n${line()}`)
const genesis = await conn.getGenesisHash().catch(e => die(`the RPC does not answer: ${e.message}`))
if (cluster.genesis) t('the endpoint is mainnet (genesis hash)', genesis === cluster.genesis, genesis)
else t('the endpoint is NOT mainnet (a local validator)', genesis !== CLUSTERS.mainnet.genesis, genesis)
const appCluster = process.env.NEXT_PUBLIC_CLUSTER ?? ''
if (clusterName === 'mainnet') t('NEXT_PUBLIC_CLUSTER is mainnet-beta, as --cluster mainnet says', appCluster === 'mainnet-beta', appCluster === 'mainnet-beta' ? '' : `NEXT_PUBLIC_CLUSTER is "${appCluster || '(unset)'}" — set NEXT_PUBLIC_CLUSTER=mainnet-beta in .env.local; the app is built from the same line`)
else t('NEXT_PUBLIC_CLUSTER is not mainnet-beta on a local validator', appCluster !== 'mainnet-beta', `NEXT_PUBLIC_CLUSTER is "${appCluster}"`)
if (bad) die('wrong endpoint or cluster line for this cluster — nothing sent.')

// --- 2. the programs and the accounts, derived by the app's own code ---------------------------
const burn = await import(pathToFileURL(join(root, 'lib/burn.ts')).href)
const { TOKEN_2022_PROGRAM_ID } = await import('@solana/spl-token')
const reg = await import(pathToFileURL(join(root, 'lib/registry.ts')).href)
const a = burn.burnAddresses()
const registryProgram = reg.registryProgram()
if (!a || !registryProgram) die('the libraries could not derive the addresses from the environment')
const configs = { SOL: new PublicKey(process.env.NEXT_PUBLIC_CONFIG_SOL), USDC: new PublicKey(process.env.NEXT_PUBLIC_CONFIG_USDC) }

console.log(`\n2. WHAT EXISTS\n${line()}`)
const [burnProg, regProg, stats, history, rootInfo, cfgSol, cfgUsdc] = await conn.getMultipleAccountsInfo([
    a.program, registryProgram, a.stats, a.history, reg.rootAddress(), configs.SOL, configs.USDC,
]).catch(e => die(`the RPC does not answer the read: ${String(e.message ?? e).slice(0, 80)} — nothing sent`))
t(`the money program is deployed at ${a.program.toBase58()}`, Boolean(burnProg?.executable))
t(`the registry program is deployed at ${registryProgram.toBase58()}`, Boolean(regProg?.executable))
const DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN'
t('the SOL config exists and is a DBC config (1,048 bytes)', Boolean(cfgSol) && cfgSol.owner.toBase58() === DBC && cfgSol.data.length === 1_048, cfgSol ? `${cfgSol.data.length} bytes` : 'absent')
t('the USDC config exists and is a DBC config (1,048 bytes)', Boolean(cfgUsdc) && cfgUsdc.owner.toBase58() === DBC && cfgUsdc.data.length === 1_048, cfgUsdc ? `${cfgUsdc.data.length} bytes` : 'absent')
// each config's currency (quote_mint, bytes 8..40)
const quoteOf = (c) => c && c.data.length >= 40 ? new PublicKey(c.data.subarray(8, 40)).toBase58() : 'absent'
t('the SOL config\'s quote mint is wrapped SOL', quoteOf(cfgSol) === 'So11111111111111111111111111111111111111112', quoteOf(cfgSol))
t('the USDC config\'s quote mint is USDC', quoteOf(cfgUsdc) === 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', quoteOf(cfgUsdc))
if (bad) die('the programs or the configs are not on this chain — step 6 and step 3 come first.')
const SYSTEM = '11111111111111111111111111111111'
const isOurs = (info, program) => Boolean(info) && info.owner.equals(program) && info.data.length > 0
const statsThere = isOurs(stats, a.program), historyThere = isOurs(history, a.program), rootThere = isOurs(rootInfo, registryProgram)
const seen = (info, there) => there ? `exists, ${info.data.length} bytes`
    : !info ? 'absent — will be created'
    : info.owner.toBase58() === SYSTEM && info.data.length === 0 ? 'holds a stranger\'s lamports, no account yet — will be created over them'
    : `NOT the program's account (owner ${info.owner.toBase58().slice(0, 8)}…, ${info.data.length} bytes) — the simulation below says whether it can be created`
console.log(`  stats      ${a.stats.toBase58()}  ${seen(stats, statsThere)}`)
console.log(`  history    ${a.history.toBase58()}  ${seen(history, historyThere)}`)
console.log(`  root       ${reg.rootAddress().toBase58()}  ${seen(rootInfo, rootThere)}`)
const chunkState = {}
for (const key of ['SOL', 'USDC']) {
    const before = await reg.poolRegistration(PublicKey.default, configs[key], conn).catch(() => null)
    chunkState[key] = before
    console.log(`  index ${key.padEnd(5)}${before && before.kind !== 'noIndex' ? `chunk ${before.currentChunk} open${before.chunkFull ? ' (full)' : ''}` : 'absent — chunk 0 will be opened'}`)
}

// --- 3. the instructions, at most four, each only when needed — in ONE transaction ------------
// (one signature, atomic; the chunk openings need the root the same transaction creates, so a
// dry run can simulate them only together). --payer is read for its public key in the dry run
// and signs only with --send.
const payerPath = flag('--payer')
if (!payerPath) die('give --payer <keypair file> (the deploy wallet): the dry run uses its public key only, --send signs with it')
let payer
try { payer = readKeypair(Keypair, payerPath) } catch (e) { die(`--payer: ${e.message}`) }
const who = payer.publicKey
const steps = []
if (!statsThere) steps.push({ label: 'initialize (money program: Stats, PriceHistory; the pump pool read once)', ix: burn.initializeIx(who) })
else console.log('\n  initialize: Stats exists — skipped')
if (!rootThere) steps.push({ label: 'initialize_registry (the root)', ix: reg.initializeRegistryIx(who) })
else console.log('  initialize_registry: the root exists — skipped')
for (const key of ['SOL', 'USDC']) {
    const before = chunkState[key]
    if (before && before.kind !== 'noIndex') { console.log(`  open_chunk(0) ${key}: chunk ${before.currentChunk} already open — skipped`); continue }
    steps.push({ label: `open_chunk(0) for the ${key} config`, ix: reg.openChunkIx(who, configs[key], 0) })
}
if (steps.some(s => !s.ix)) die('a builder returned null — the environment is not what the libraries expect')

console.log(`\n3. ${steps.length ? `${steps.length} INSTRUCTION(S) IN ONE TRANSACTION, SIMULATED${mode === 'send' ? ' AND SENT' : ''}` : 'NOTHING TO SEND — everything exists; the readback follows'}\n${line()}`)
for (const s of steps) console.log(`  - ${s.label}`)
const { Transaction } = await import('@solana/web3.js')
if (steps.length) {
    const tx = new Transaction()
    for (const s of steps) tx.add(s.ix)
    tx.feePayer = who
    const bh = await conn.getLatestBlockhash('confirmed').catch(e => die(`the RPC does not answer (blockhash): ${String(e.message ?? e).slice(0, 80)} — nothing sent`))
    tx.recentBlockhash = bh.blockhash
    const balance = await conn.getBalance(who).catch(e => die(`the RPC does not answer (balance): ${String(e.message ?? e).slice(0, 80)} — nothing sent`))
    t(`the payer ${who.toBase58()} is funded`, balance > 30_000_000, `${(balance / 1e9).toFixed(4)} SOL (≈ 0.028 SOL of rent at mainnet's 5,080 lamports/byte, 0.038 at the validator's)`)
    // signatures are not verified in the simulation (the dry run signs nothing); the send signs below
    const sim = await conn.simulateTransaction(tx, mode === 'send' ? [payer] : undefined).catch(e => ({ value: { err: String(e.message), logs: [] } }))
    const err = sim.value.err
    t(`the transaction simulates clean (${sim.value.unitsConsumed ?? '?'} CU)`, err === null, err ? JSON.stringify(err).slice(0, 120) : '')
    if (err) for (const l of (sim.value.logs ?? []).slice(-8)) console.log(`        ${l}`)
    if (bad) die(`${mode === 'send' ? 'stopped' : 'nothing sent'}.`)
    if (mode === 'send') {
        tx.sign(payer)
        const own = (await import('bs58')).default.encode(tx.signature)
        console.log(`  sending: signature ${own}`)
        let sig
        try { sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3 }) }
        catch (e) { die(`the send did not come back: ${String(e.message ?? e).replace(/\s+/g, ' ').slice(0, 120)} — a refusal means nothing was sent; a lost response means it may have landed: look up ${cluster.explorer(own)}, then run again (everything that exists is skipped)`) }
        console.log(`  sent: ${cluster.explorer(sig)}`)
        stage = 'sent'
        // own polling: an RPC error is not a verdict
        let silentSince = null, heightSeen = null, heightSince = Date.now(), sentAt = Date.now()
        for (;;) {
            await new Promise(r => setTimeout(r, 1_500))
            let st, height
            try { st = (await conn.getSignatureStatuses([sig])).value[0]; height = (await conn.getEpochInfo('confirmed')).blockHeight; silentSince = null }
            catch (e) { silentSince ??= Date.now(); if (Date.now() - silentSince > 120_000) die(`the RPC has not answered for two minutes; look up ${cluster.explorer(sig)} and run again (everything that exists is skipped)`); continue }
            if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) {
                if (st.err) die(`landed and FAILED: ${JSON.stringify(st.err)} — ${cluster.explorer(sig)}`)
                break
            }
            if (height > bh.lastValidBlockHeight && !st) die(`the blockhash expired and the signature is unknown — NOT resent; check ${cluster.explorer(sig)}, then run again`)
            if (height > bh.lastValidBlockHeight + 300 && st) die(`the blockhash expired 300 blocks ago and the endpoint still says "${st.confirmationStatus}" — it is not telling the truth about this transaction; look up ${cluster.explorer(sig)} on another endpoint, then run again`)
            if (height !== heightSeen) { heightSeen = height; heightSince = Date.now() }
            else if (Date.now() - heightSince > 90_000) die(`the endpoint's block height has not moved for 90 s (${height}) — a frozen or lying node; look up ${cluster.explorer(sig)} on another endpoint, then run again`)
            if (Date.now() - sentAt > VERDICT_CAP_MS) die(`no verdict ${CAP_WORDS} after the send (the endpoint says "${st?.confirmationStatus ?? 'unknown'}", height ${height}, the blockhash valid to ${bh.lastValidBlockHeight}) — an honest chain confirms or expires a transaction within about two minutes; look up ${cluster.explorer(sig)} on another endpoint, then run again${CAP_NOTE}`)
        }
        console.log('  confirmed')
        stage = 'confirmed'
    }
}

// --- 4. the readback, as the app will read it ---------------------------------------------------
if (mode === 'send' || steps.length === 0) {
    console.log(`\n4. READ BACK\n${line()}`)
    const statsInfo = await conn.getAccountInfo(a.stats)
    const st = statsInfo ? burn.decodeStats(statsInfo.data) : null
    t('Stats is 1,024 bytes', Boolean(statsInfo) && statsInfo.data.length === 1_024, `${statsInfo?.data.length ?? 0} bytes`)
    // the version the mirror carries (bumped with the program)
    t(`Stats carries version ${burn.PROGRAM_VERSION}, schema ${burn.STATS_SCHEMA}`, Boolean(st) && st.version === burn.PROGRAM_VERSION && st.schema === burn.STATS_SCHEMA, st ? `v${st.version} s${st.schema}` : 'undecodable')
    // The rewards pot — created by initialize, a NIPPIN (Token-2022) account owned by the vault authority
    const potInfo = await conn.getAccountInfo(a.pot)
    const potOwner = potInfo && potInfo.data.length >= 64 ? new PublicKey(potInfo.data.subarray(32, 64)) : null
    const potMint = potInfo && potInfo.data.length >= 32 ? new PublicKey(potInfo.data.subarray(0, 32)) : null
    t('the rewards pot exists: a NIPPIN token account owned by the vault authority', Boolean(potInfo) && potInfo.owner.equals(TOKEN_2022_PROGRAM_ID) && Boolean(potOwner) && potOwner.equals(a.vaultAuthority) && Boolean(potMint) && potMint.equals(burn.NIPPIN_MINT), potInfo ? `${potInfo.data.length} bytes, ${potInfo.lamports} lamports` : 'missing')
    t('Stats stores the pot bump and it derives the pot', Boolean(st) && st.potBump > 0 && PublicKey.createProgramAddressSync([Buffer.from('pot'), Buffer.from([st.potBump])], a.program).equals(a.pot), st ? `bump ${st.potBump}` : '')
    console.log(`  THE POT'S ADDRESS — fund it with NIPPIN from the community wallet (checklist step 8b): ${a.pot.toBase58()}`)
    if (!statsThere) t("the ramp's clock is closed and both vault flags are 0", Boolean(st) && st.allowance.rampOpenSince === 0 && !st.allowance.vaultSolFunded && !st.allowance.vaultUsdcFunded)
    else if (st) console.log(`  (info) the clock ${st.allowance.rampOpenSince === 0 ? 'is closed' : `opened at ${new Date(st.allowance.rampOpenSince * 1000).toISOString()}`}, vault flags SOL ${st.allowance.vaultSolFunded ? 1 : 0} / USDC ${st.allowance.vaultUsdcFunded ? 1 : 0} — Stats existed before this run, so these are the live values, not a check`)
    t('the allowance base is seeded from the pump pool', Boolean(st) && !st.allowance.base.isZero() && st.allowance.baseUnix > 0, st ? `base ${(st.allowance.base.toNumber() / 1e9).toFixed(3)} SOL at ${new Date(st.allowance.baseUnix * 1000).toISOString()}` : '')
    if (st && !st.burnCount.isZero()) console.log('  (info) a burn has been made since `initialize`: the base follows the recorded hours, the seed no longer matters')
    else if (st) {
        const live = (await burn.burnState(conn).catch(() => null))?.poolQuoteRaw ?? null
        if (!live || live.isZero()) t('the seeded base can be compared with the pump pool\'s live reserve', false, 'the pool could not be read — run again, and do not go on without this line')
        else {
            const pct = st.allowance.base.muln(10_000).div(live).toNumber() / 100
            const note = `the seed ${(st.allowance.base.toNumber() / 1e9).toFixed(3)} SOL is ${pct.toFixed(1)}% of the live reserve ${(live.toNumber() / 1e9).toFixed(3)} SOL`
            t('the seeded base is not more than 5% above the pump pool\'s live reserve', pct <= 105, pct <= 105 ? note
                : `${note} — the seed is ABOVE the reserve: a PUMPED seed (a stranger sent \`initialize\` in a moment of his own making), or the reserve has fallen since. Either way the first burn's cap is 2% of the seed. Make the first minimum burn YOURSELF in a covered hour (the burn sets the base to that hour's low at once), as soon as the vault holds the minimum and before it holds more — checklist step 8`)
            if (!statsThere) t('…nor more than 5% below it, on the run that sent `initialize`', pct >= 95, note)
            else if (pct < 95) console.log(`  (info) ${note}: burns are capped at 2% of the seed and it rises at most 5% per burn-hour — a delay, never a loss`)
        }
    }
    const hist = await conn.getAccountInfo(a.history)
    t('the price history exists and decodes', Boolean(hist) && burn.decodePriceHistory(hist.data) !== null, `${hist?.data.length ?? 0} bytes`)
    const rootNow = await conn.getAccountInfo(reg.rootAddress())
    const rootDecoded = rootNow ? reg.decodeRoot(rootNow.data) : null
    t('the registry root exists and decodes', Boolean(rootDecoded), rootDecoded ? JSON.stringify(rootDecoded).slice(0, 100) : 'none')
    for (const key of ['SOL', 'USDC']) {
        const after = await reg.poolRegistration(PublicKey.default, configs[key], conn).catch(() => null)
        t(`${key}: the index ${reg.indexAddress(configs[key])?.toBase58() ?? '?'} exists, chunk 0 open and not full`, Boolean(after) && after.kind !== 'noIndex' && after.currentChunk === 0 && !after.chunkFull, after ? JSON.stringify(after).slice(0, 100) : 'null')
    }
    const bal = await conn.getBalance(payer.publicKey)
    console.log(`  payer ${payer.publicKey.toBase58()} holds ${(bal / 1e9).toFixed(6)} SOL now`)
}

console.log(`\n${line('=')}`)
if (bad) die(`${bad} check(s) failed.${stage === 'confirmed' ? ' The transaction above IS confirmed: an endpoint a moment behind it shows this too — run the script again without --send (it reads the same accounts back; everything that exists is skipped), and do not go on until that read-back passes.' : ''}`)
console.log(mode === 'send' ? `DONE: both programs initialised and read back as version ${burn.PROGRAM_VERSION} expects. Next: step 7, the IDL — before the hand-over of step 10, after which only the multisig can publish it; then step 8a, the fee wallet's two token accounts; step 8b, NIPPIN into the pot's address above; step 9, the lookup table.` : steps.length ? 'DRY RUN OK: nothing sent. Run again with --send.' : 'DRY RUN OK: nothing sent, and nothing to send — everything exists and reads back as it should.')
