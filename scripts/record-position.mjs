/**
 * Incident playbook, G2 — record a migrated token's DAMM v2 position in the
 * registry by hand.
 *
 * The app does this as a rider on the first in-app DAMM trade after a
 * migration (`lib/damm.ts`, `ourLpClaimIxs`): it finds the claimer's
 * position in the migration transaction and sends `record_position`.
 * When that never happened — nobody traded the token through the app,
 * the migration transaction fell out of the endpoint's history, or
 * somebody planted rows that keep the lookup from it (forty in the
 * migration's own second, or more after it than a lookup reads back
 * through) — the registry row has no position, the "Trending" list does
 * not count the pool's LP fee, and the app's LP-claim rider has nothing
 * to claim from. This sends the same instruction with the same builders,
 * once, for one token.
 *
 *   node scripts/record-position.mjs --cluster mainnet <MINT>                       # dry run: finds, simulates, sends nothing
 *   node scripts/record-position.mjs --cluster mainnet <MINT> --send --keypair ~/any-funded-key.json
 *   node scripts/record-position.mjs --cluster mainnet <MINT> --position <POSITION> [--send …]
 *
 * `record_position` is permissionless: any key pays the fee (no rent: the
 * row exists). The registry accepts only a position of this pool held by
 * the claimer PDA with permanently locked liquidity, and a better one
 * only over a worse (`PositionNotBetter`). `--position` names the
 * position when the migration transaction cannot be found (read it off
 * the DAMM pool's page on an explorer: the two positions the migration
 * created; ours is the one whose NFT the claimer PDA holds).
 */
import { spawnSync } from 'child_process'
import { pathToFileURL, fileURLToPath } from 'url'
import { join, dirname } from 'path'

const major = Number(process.versions.node.split('.')[0])
const flags = major < 23 ? ['--experimental-strip-types', '--no-warnings'] : []
if (flags.length && !process.execArgv.includes('--experimental-strip-types')) {
    const r = spawnSync(process.execPath, [...flags, process.argv[1], ...process.argv.slice(2)], { stdio: 'inherit' })
    process.exit(r.status ?? 1)
}

const root = dirname(dirname(fileURLToPath(import.meta.url)))
import { checkArgs, readKeypair } from './args.mjs'
const args = process.argv.slice(2)
checkArgs(args, { usage: 'usage: node scripts/record-position.mjs --cluster <mainnet|localnet> <MINT> [--position <address>] [--dry-run | --send --keypair <file>] [--rpc <url>]', values: { '--cluster': 1, '--keypair': 1, '--position': 1, '--rpc': 1 }, flags: ['--dry-run', '--send'], positional: 1 })
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null }
const has = (name) => args.includes(name)
const line = (c = '-', n = 72) => c.repeat(n)
const die = (msg) => { console.error(`\nABORTED: ${msg}`); process.exit(1) }
let sentAs = null
for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => {
    console.error(`\nSTOPPED: ${String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 200)}`)
    console.error(sentAs ? `The transaction WAS sent: ${sentAs}. Look it up; the dry run shows whether the row holds the position.` : 'Nothing was sent. Run the script again.')
    process.exit(1)
})
// the senders' cap (initialize.mjs): five minutes without a verdict is not an honest chain; the gate's scripts test shortens it
const VERDICT_CAP_MS = Number(process.env.NIPPIN_VERDICT_CAP_MS ?? 300_000)
if (!Number.isInteger(VERDICT_CAP_MS) || VERDICT_CAP_MS < 1_000) die(`NIPPIN_VERDICT_CAP_MS is "${process.env.NIPPIN_VERDICT_CAP_MS}" in this shell — the verdict cap must be a whole number of milliseconds, 1,000 or more; unset it (the default is five minutes; only the gate's test sets it)`)
const CAP_WORDS = VERDICT_CAP_MS === 300_000 ? 'five minutes' : `${Math.round(VERDICT_CAP_MS / 1000)} s`
const CAP_NOTE = VERDICT_CAP_MS === 300_000 ? '' : ` [NIPPIN_VERDICT_CAP_MS=${process.env.NIPPIN_VERDICT_CAP_MS} is set in this shell — unset it for the five-minute default]`
let bad = 0
const t = (name, ok, note = '') => { if (!ok) bad++; console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name}${note ? `   ${note}` : ''}`) }

{
    const { loadEnvConfig } = (await import('@next/env')).default
    const { loadedEnvFiles } = loadEnvConfig(process.env.NIPPIN_ENV_DIR ?? root, false, { info: () => {}, error: (m) => console.error(m) })
    if (process.env.NIPPIN_ENV_DIR) console.log(`NOTE       NIPPIN_ENV_DIR is set in this shell: the .env files are read from ${process.env.NIPPIN_ENV_DIR}, NOT from the project root (only the gate's test sets it — unset it on the day)`)
    for (const f of loadedEnvFiles) { const seen = new Map(); for (const l of f.contents.split('\n')) { const m = l.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*(?:=|:\s)/); if (!m) continue; if (seen.has(m[1])) die(`${f.path} sets ${m[1]} twice — next build would take the last line and an older reader the first; keep one line`); seen.set(m[1], 1) } }
}

const clusterName = flag('--cluster')
const CLUSTERS = {
    mainnet: { rpc: 'https://api.mainnet-beta.solana.com', genesis: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', explorer: (s) => `https://solscan.io/tx/${s}` },
    localnet: { rpc: 'http://127.0.0.1:8899', genesis: null, explorer: (s) => s },
}
if (!CLUSTERS[clusterName]) die('give --cluster mainnet or --cluster localnet')
const cluster = CLUSTERS[clusterName]
if (has('--send') && has('--dry-run')) die('--send and --dry-run contradict each other — give one.')
const mode = has('--send') ? 'send' : 'dry-run'
const mintArg = args.find(a => !a.startsWith('--') && a !== clusterName && a !== flag('--keypair') && a !== flag('--position') && a !== flag('--rpc'))
if (!mintArg) die('give the token mint')
if (args.some(a => a.startsWith('--rpc='))) die(`write --rpc <url> with a space — "${args.find(a => a.startsWith('--rpc='))}" is read as a word, not as the endpoint`)
if (has('--rpc') && !/^https?:\/\//.test(flag('--rpc') ?? '')) die(`--rpc needs a URL (http:// or https://) — got "${flag('--rpc') ?? '(nothing)'}"`)
if (process.env.NEXT_PUBLIC_RPC_URL === undefined || !process.env.NEXT_PUBLIC_RPC_URL) process.env.NEXT_PUBLIC_RPC_URL = flag('--rpc') ?? cluster.rpc
if (flag('--rpc')) process.env.NEXT_PUBLIC_RPC_URL = flag('--rpc')

const { Connection, Keypair, PublicKey, Transaction } = await import('@solana/web3.js')
const fetchWithTimeout = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) })
const { withAccountLimit } = await import(pathToFileURL(join(root, 'lib/accounts.ts')).href)
const conn = new Connection(process.env.NEXT_PUBLIC_RPC_URL, { commitment: 'confirmed', fetch: withAccountLimit(fetchWithTimeout, 10) })
console.log(line('='))
console.log(`RECORD POSITION — playbook G2, ${mode === 'send' ? 'SENDING' : 'dry run'} on ${clusterName} (${process.env.NEXT_PUBLIC_RPC_URL})`)
console.log(line('='))
const genesis = await conn.getGenesisHash().catch(e => die(`the RPC does not answer: ${e.message}`))
if (cluster.genesis) t('the endpoint is mainnet (genesis hash)', genesis === cluster.genesis)
else t('the endpoint is NOT mainnet (a local validator)', genesis !== CLUSTERS.mainnet.genesis)
if (bad) die('wrong endpoint for this cluster — nothing sent.')

{
    const isKey = (v) => { try { return Boolean(v) && new PublicKey(v).toBase58() === v } catch { return false } }
    const missingEnv = ['NEXT_PUBLIC_BURN_PROGRAM', 'NEXT_PUBLIC_REGISTRY_PROGRAM', 'NEXT_PUBLIC_CONFIG_SOL', 'NEXT_PUBLIC_CONFIG_USDC'].filter(k => !isKey(process.env[k] ?? ''))
    if (missingEnv.length) die(`the app's addresses are missing or malformed: ${missingEnv.join(', ')} — put them into .env.local (the same file the app is built with) or the shell.`)
}
const dbc = await import(pathToFileURL(join(root, 'lib/dbc.ts')).href)
const damm = await import(pathToFileURL(join(root, 'lib/damm.ts')).href)
const reg = await import(pathToFileURL(join(root, 'lib/registry.ts')).href)
const burn = await import(pathToFileURL(join(root, 'lib/burn.ts')).href)
const { derivePositionNftAccount } = await import('@meteora-ag/cp-amm-sdk')

console.log(`\n1. THE TOKEN\n${line()}`)
let mint
try { mint = new PublicKey(mintArg) } catch { die(`not a public key: ${mintArg} (give the token's mint address)`) }
const found = await dbc.poolByMint(mint, conn)
t('a DBC pool of one of our configs exists for this mint', Boolean(found), found ? `pool ${found.address.toBase58()}` : 'none')
if (!found) die('not a token of this launchpad.')
t('the pool has migrated (is_migrated)', Boolean(found.row.isMigrated))
if (!found.row.isMigrated) die('the pool is still on the curve — there is no DAMM position yet.')
const dammPool = await damm.dammPoolOf(found, conn)
t('the DAMM v2 pool exists', Boolean(dammPool), dammPool ? dammPool.address.toBase58() : 'not found')
if (!dammPool) die('no DAMM pool at the derived address.')
const registration = await reg.poolRegistration(found.address, found.configAddress, conn)
t('the pool is registered (it has a marker and a row)', registration.kind === 'registered', registration.kind)
if (registration.kind !== 'registered') die('the pool is not in the registry yet — it is registered by its first in-app trade (or `register`); record_position needs the row.')
const known = await damm.ourPositionFromRegistry(found, conn)

console.log(`\n2. OUR POSITION\n${line()}`)
const a = burn.burnAddresses()
let mine = []
if (flag('--position')) {
    let position
    try { position = new PublicKey(flag('--position')) } catch { die(`--position is not a public key: ${flag('--position')}`) }
    const info = await conn.getAccountInfo(position)
    const parsed = info ? reg.parseDammPosition(info.owner, info.data) : null   // the registry's own reader: owner, discriminator, the IDL's offsets
    t('--position is a DAMM v2 position account', Boolean(parsed), info ? `${info.data.length} bytes` : 'absent')
    if (!parsed) die('not a position.')
    t('… of this DAMM pool', parsed.pool.equals(dammPool.address), parsed.pool.toBase58())
    t('… with permanently locked liquidity', !parsed.locked.isZero(), parsed.locked.toString())
    const nftAccount = derivePositionNftAccount(parsed.nftMint)
    const nftInfo = await conn.getAccountInfo(nftAccount)
    t('… whose NFT the claimer PDA holds', Boolean(nftInfo) && nftInfo.data.length >= 72 && new PublicKey(nftInfo.data.subarray(32, 64)).equals(a.claimer), nftInfo ? new PublicKey(nftInfo.data.subarray(32, 64)).toBase58() : 'no NFT account')
    if (bad) die('the named position is not ours.')
    mine = [{ position, positionNftAccount: nftAccount, locked: parsed.locked }]
} else {
    const fromMigration = await damm.positionsFromMigration(dammPool, a.claimer, 20, 40, conn).catch(e => { console.log(`  (the migration lookup failed: ${e.message})`); return [] })
    mine = fromMigration.map(m => ({ position: m.position, positionNftAccount: m.positionNftAccount, locked: m.positionState.permanentLockedLiquidity }))
    t('the migration transaction names a position held by the claimer PDA', mine.length > 0, mine.length ? mine.map(m => m.position.toBase58()).join(', ') : 'none found — give --position <address> (read it off the DAMM pool on an explorer)')
    if (!mine.length) die('no position found.')
}
const best = mine.reduce((x, y) => y.locked.gt(x.locked) ? y : x)
console.log(`  position ${best.position.toBase58()}  nft account ${best.positionNftAccount.toBase58()}  permanently locked ${best.locked.toString()}`)
if (known) {
    if (known.equals(best.position)) { console.log(`\n  the registry already holds this position for the pool — nothing to do.`); process.exit(0) }
    const rowInfo = await conn.getAccountInfo(known)
    const rowPosition = rowInfo ? reg.parseDammPosition(rowInfo.owner, rowInfo.data) : null
    console.log(`  the registry's row names ANOTHER position: ${known.toBase58()}, permanently locked ${rowPosition ? rowPosition.locked.toString() : 'unreadable'}`)
    t('ours holds more permanently locked liquidity than the row\'s position — the program takes it', Boolean(rowPosition) && best.locked.gt(rowPosition.locked))
    if (bad) die('the position in the row holds at least as much locked liquidity as ours: the program would refuse ours (PositionNotBetter). Nothing sent.')
}

console.log(`\n3. THE TRANSACTION\n${line()}`)
let payer = null
if (flag('--keypair')) {
    try { payer = readKeypair(Keypair, flag('--keypair')) } catch (e) { die(`--keypair: ${e.message}`) }
}
if (mode === 'send' && !payer) die('--send needs --keypair <any funded key> (it pays the fee; no rent, no rights)')
const who = payer ? payer.publicKey : burn.dbcPoolAuthority()
const ix = reg.recordPositionIx({ pool: found.address, config: found.configAddress, chunk: registration.marker.chunk, position: best.position, positionNftAccount: best.positionNftAccount })
if (!ix) die('the builder returned null')
const tx = new Transaction().add(ix)
tx.feePayer = who
const bh = await conn.getLatestBlockhash('confirmed')
tx.recentBlockhash = bh.blockhash
const sim = await conn.simulateTransaction(tx, mode === 'send' ? [payer] : undefined).catch(e => ({ value: { err: String(e.message), logs: [] } }))
const err = sim.value.err
const unfunded = !payer && err && /AccountNotFound/.test(JSON.stringify(err))
t(`record_position simulates clean (${sim.value.unitsConsumed ?? '?'} CU)${unfunded ? ' — the stand-in payer is unfunded, the one error the dry run accepts; give --keypair for a real simulation' : ''}`, err === null || unfunded, err && !unfunded ? JSON.stringify(err).slice(0, 120) : '')
if (err && !unfunded) for (const l of (sim.value.logs ?? []).slice(-6)) console.log(`        ${l}`)
if (bad) die('the simulation failed — nothing sent.')
if (mode === 'send') {
    tx.sign(payer)
    // the rules of the other senders (initialize.mjs): a refused send or a lost response is a sentence, not web3.js's stack trace;
    // an endpoint that answers and never gives a verdict is left — past the blockhash, on a height that does not move, or after the cap
    const own = (await import('bs58')).default.encode(tx.signature)
    console.log(`  sending: signature ${own}`)
    let sig
    try { sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3 }) }
    catch (e) { die(`the send did not come back: ${String(e.message ?? e).replace(/\s+/g, ' ').slice(0, 120)} — a refusal means nothing was sent; a lost response means it may have landed: look up ${cluster.explorer(own)}; the dry run shows whether the row holds the position`) }
    sentAs = cluster.explorer(sig)
    console.log(`  sent: ${cluster.explorer(sig)}`)
    let silentSince = null, heightSeen = null, heightSince = Date.now()
    const sentAt = Date.now()
    for (;;) {
        await new Promise(r => setTimeout(r, 1_500))
        let st, height
        try { st = (await conn.getSignatureStatuses([sig])).value[0]; height = (await conn.getEpochInfo('confirmed')).blockHeight; silentSince = null }
        catch { silentSince ??= Date.now(); if (Date.now() - silentSince > 120_000) die(`the RPC has not answered for two minutes; look up ${cluster.explorer(sig)}`); continue }
        if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) {
            if (st.err) die(`landed and FAILED: ${JSON.stringify(st.err)} — ${cluster.explorer(sig)}`)
            break
        }
        if (height > bh.lastValidBlockHeight && !st) die(`the blockhash expired and the signature is unknown — NOT resent; check ${cluster.explorer(sig)}`)
        if (height > bh.lastValidBlockHeight + 300 && st) die(`the blockhash expired 300 blocks ago and the endpoint still says "${st.confirmationStatus}" — it is not telling the truth about this transaction; look up ${cluster.explorer(sig)} on another endpoint, then run the dry run again`)
        if (height !== heightSeen) { heightSeen = height; heightSince = Date.now() }
        else if (Date.now() - heightSince > 90_000) die(`the endpoint's block height has not moved for 90 s (${height}) — a frozen or lying node; look up ${cluster.explorer(sig)} on another endpoint, then run the dry run again`)
        if (Date.now() - sentAt > VERDICT_CAP_MS) die(`no verdict ${CAP_WORDS} after the send (the endpoint says "${st?.confirmationStatus ?? 'unknown'}", height ${height}, the blockhash valid to ${bh.lastValidBlockHeight}) — an honest chain confirms or expires a transaction within about two minutes; look up ${cluster.explorer(sig)} on another endpoint, then run the dry run again${CAP_NOTE}`)
    }
    console.log('  confirmed')
    console.log(`\n4. READ BACK\n${line()}`)
    let after = await damm.ourPositionFromRegistry(found, conn)
    if (!after || !after.equals(best.position)) { console.log('  (the row does not show the position yet — reading once more in 4 s)'); await new Promise(r => setTimeout(r, 4_000)); after = await damm.ourPositionFromRegistry(found, conn) }
    t('the registry row now holds the position', Boolean(after) && after.equals(best.position), after ? after.toBase58() : 'none — the transaction above IS confirmed; the dry run shows later whether the row holds it')
}
console.log(`\n${line('=')}`)
if (bad) die(`${bad} check(s) failed.`)
console.log(mode === 'send' ? 'DONE.' : 'DRY RUN OK: nothing sent. Run again with --send --keypair <funded key>.')
