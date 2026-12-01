/**
 * The rehearsal's mainnet copies.
 *
 * Downloads, through an ordinary RPC endpoint, every foreign program and
 * account the rehearsal needs — exact bytes, at one recorded slot — into
 * `rehearsal/mainnet/`, in the files `solana-test-validator` loads
 * (`--upgradeable-program` for programs, `--account` for data). So the
 * local validator carries the REAL Meteora DBC and DAMM v2, the real pump
 * AMM, the real Raydium AMM, the real Metaplex metadata program and
 * Token-2022, the real USDC and NIPPIN mints, the real NIPPIN pool and
 * the real SOL/USDC reference pool — not a reimplementation, not an
 * older version from somebody's cache. The slot and every address are
 * written to `manifest.json`, so a run can be repeated against the same
 * bytes and what was copied can be read there.
 *
 *   node rehearsal/fetch-mainnet.mjs --holder <pubkey> [--rpc <url>]
 *   node rehearsal/fetch-mainnet.mjs --add [--rpc <url>]      # only the programs and accounts the manifest does not carry yet
 *   node rehearsal/fetch-mainnet.mjs --verify                 # no network: every file against the checksum the manifest pins
 *   node rehearsal/fetch-mainnet.mjs --compare [--bytes] [--rpc <url>]   # reads mainnet: are the programs still the snapshot's?
 *
 * `--holder` is the rehearsal's payer. Two accounts are NOT copies: the
 * holder's NIPPIN and USDC token accounts (`holding_nippin.json`,
 * `holding_usdc.json`), built here with a chosen balance, because the
 * real mints cannot be minted from (NIPPIN's authority is revoked, USDC's
 * is Circle's) and nobody's key is known. They sit at the holder's
 * associated token addresses, where the app's code looks. The manifest
 * lists them under `synthetic`, apart from the copies.
 *
 * Reads only. One snapshot ships with the distribution (`rehearsal/mainnet/`,
 * named file by file in its manifest; `install-check` compares the two),
 * but its two synthetic accounts belong to the holder key it was taken
 * with, which is not in the tree — so a rehearsal by anyone else starts
 * with a fresh one: `--holder <your payer>`.
 *
 * `--add` leaves the snapshot as it is and copies only the programs and
 * accounts of the lists below that its manifest does not name yet —
 * everything else keeps its bytes and its slot, so the figures a
 * rehearsal prints stay the ones its record names. Each added entry
 * carries its own slot in the manifest (`addedAtSlot`).
 *
 * The manifest pins every file by its sha256. `--verify` reads the folder
 * against it and reaches no network; `rehearsal/validator.sh` runs it
 * before it loads anything, and prints the manifest's own sha256 — the
 * snapshot's fingerprint, which a run's record names. `--add` pins a file
 * whose entry has no checksum yet from the bytes on the disk, and says so.
 *
 * `--compare` is the question of the launch day (checklist, before
 * step 6): are the foreign programs on mainnet still the ones the
 * rehearsal ran against? It reads every program's ProgramData header —
 * the slot of its last deploy and its upgrade authority — and the
 * DAMM v2 configs the snapshot holds, and compares them with the
 * manifest; `--bytes` also downloads every program and compares its
 * sha256. Reads only, writes nothing. Exit 0: all as in the snapshot;
 * 1: something changed (named); 2: no answer.
 *
 * `--dir <folder>` reads and writes another folder than
 * `rehearsal/mainnet/` (`SNAPSHOT=<folder>` for `validator.sh`).
 */
import { createHash } from 'crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'fs'
import { resolve } from 'path'
import { fileURLToPath } from 'url'
import { Connection, PublicKey } from '@solana/web3.js'
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token'

if (process.env.HTTPS_PROXY) {
    try { const u = await import('undici'); u.setGlobalDispatcher(new u.ProxyAgent(process.env.HTTPS_PROXY)) } catch { /* direct */ }
}

import { checkArgs } from '../scripts/args.mjs'
const argv = process.argv.slice(2)
checkArgs(argv, { usage: 'usage: node rehearsal/fetch-mainnet.mjs (--holder <wallet> | --add | --verify | --compare [--bytes]) [--rpc <url>] [--dir <folder>]', values: { '--holder': 1, '--rpc': 1, '--dir': 1 }, flags: ['--add', '--verify', '--compare', '--bytes'] })
const rpc = argv.includes('--rpc') ? argv[argv.indexOf('--rpc') + 1] : 'https://api.mainnet-beta.solana.com'
const ADD = argv.includes('--add'), VERIFY = argv.includes('--verify'), COMPARE = argv.includes('--compare'), BYTES = argv.includes('--bytes')
const holderArg = argv.includes('--holder') ? argv[argv.indexOf('--holder') + 1] : null
const modes = [holderArg ? '--holder' : null, ADD ? '--add' : null, VERIFY ? '--verify' : null, COMPARE ? '--compare' : null].filter(Boolean)
if (modes.length === 0) { console.error('give --holder <pubkey> (the rehearsal payer: it receives the NIPPIN and USDC holdings) — or --add, to copy only what the manifest lacks; --verify, to read the folder against its checksums; --compare, to ask mainnet whether the programs are still the snapshot\'s'); process.exit(2) }
if (holderArg && ADD) { console.error('--add keeps the snapshot and its two synthetic accounts as they are: give it without --holder'); process.exit(2) }
if (modes.length > 1) { console.error(`one of --holder, --add, --verify, --compare at a time (given: ${modes.join(', ')})`); process.exit(2) }
if (BYTES && !COMPARE) { console.error('--bytes belongs to --compare'); process.exit(2) }
const holder = holderArg ? new PublicKey(holderArg) : null
const dirArg = argv.includes('--dir') ? argv[argv.indexOf('--dir') + 1] : null
const OUT = dirArg ? resolve(dirArg) + '/' : fileURLToPath(new URL('./mainnet/', import.meta.url))
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const pk = (s) => new PublicKey(s)
const BPF_UPGRADEABLE = pk('BPFLoaderUpgradeab1e11111111111111111111111')
const DAMM_V2 = 'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG'
const readManifest = () => {
    if (!existsSync(`${OUT}manifest.json`)) { console.error(`no snapshot at ${OUT} (no manifest.json): take one first — node rehearsal/fetch-mainnet.mjs --holder <pubkey>`); process.exit(2) }
    try { return JSON.parse(readFileSync(`${OUT}manifest.json`, 'utf8')) } catch (e) { console.error(`${OUT}manifest.json does not parse (${String(e?.message ?? e).slice(0, 80)})`); process.exit(2) }
}

// --- --verify: the folder against the manifest's checksums; no network ---------------------------------------------------
if (VERIFY) {
    const m = readManifest(), problems = [], named = new Set(['manifest.json'])
    const entries = [...Object.entries(m.programs ?? {}).map(e => ['program', ...e]), ...Object.entries(m.accounts ?? {}).map(e => ['account', ...e]), ...Object.entries(m.synthetic ?? {}).map(e => ['synthetic', ...e])]
    for (const [kind, name, e] of entries) {
        const file = e.file ?? `${name}.${kind === 'program' ? 'so' : 'json'}`
        named.add(file)
        if (!existsSync(`${OUT}${file}`)) { problems.push(`${file}: missing (the manifest names it: ${kind} ${name})`); continue }
        const bytes = readFileSync(`${OUT}${file}`)
        if (!/^[0-9a-f]{64}$/.test(e.sha256 ?? '')) { problems.push(`${file}: the manifest pins no checksum for it (\`--add\` pins what is on the disk)`); continue }
        if (sha256(bytes) !== e.sha256) { problems.push(`${file}: sha256 ${sha256(bytes)} — the manifest pins ${e.sha256}`); continue }
        if (kind === 'program') { if (e.bytes !== bytes.length) problems.push(`${file}: ${bytes.length} bytes — the manifest says ${e.bytes}`); continue }
        try {
            const j = JSON.parse(bytes.toString('utf8'))
            if (j.pubkey !== e.address) problems.push(`${file}: holds the account ${j.pubkey} — the manifest loads it at ${e.address}`)
        } catch { problems.push(`${file}: does not parse`) }
    }
    for (const f of readdirSync(OUT)) if (!named.has(f)) problems.push(`${f}: in the folder, and the manifest does not name it`)
    for (const p of problems) console.log(`  DIFF  ${p}`)
    const fingerprint = sha256(readFileSync(`${OUT}manifest.json`))
    if (problems.length) { console.log(`snapshot ${OUT}: ${problems.length} of ${entries.length} files are NOT what the manifest pins — nothing of it should be loaded`); process.exit(1) }
    console.log(`snapshot ${OUT}: ${entries.length} files, every one the bytes its manifest pins (slot ${m.slot}, taken ${m.at}); fingerprint ${fingerprint} (sha256 of manifest.json)`)
    process.exit(0)
}

const conn = new Connection(rpc, 'confirmed')

// --- --compare: mainnet as it is now against the snapshot; reads only, writes nothing ------------------------------------
/**
 * The three programs a NAME stands on. They are not in the snapshot — the rehearsal runs no name — but
 * `ops/arns-check.mjs` and `ops/repoint-ant.mjs` read the registry's record, the ANT's config, controllers and records
 * and the Core asset by FIXED OFFSETS, and build `set_record` by its layout; both ar.io programs can be upgraded by one
 * key. Read on mainnet, from two endpoints; `--compare` asks for their deploy slot
 * and authority beside the snapshot's programs (no bytes are kept).
 */
const WATCHED = {
    ant: { id: '2MWexMHfMhGJwMHv9Qm9YAVCqjUFUJwDJAysW4oCUGk5', programData: 'Gzjku4pZR3W2F2UqAaxgJN3bN9w9nuViYupXq1QnBbjX', authority: '45ZuEb1Jk7pbjshD1BVasBekAXhimdWuJjyswQzMyTB1', lastDeploySlot: 438_460_707 },
    arns_registry: { id: '2yCUx5edFvUrkibYaUa2ZXWyx9kuJkS8CwyzsgHPWdZZ', programData: '5oLqrvaCtB34S1b6VME7ULvura4SHVbP9VPYJnb5UUN7', authority: '45ZuEb1Jk7pbjshD1BVasBekAXhimdWuJjyswQzMyTB1', lastDeploySlot: 450_471_477 },
    mpl_core: { id: 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d', programData: '9ZC25KLUrfgSoFVgjE1rrydZBbZns58UXi8A8ZhTdGfr', authority: 'bfQVv6niKVgEURYqQ1beJmiEQQN7MrvLRvk3mZGFubb', lastDeploySlot: 455_005_931 },
}

if (COMPARE) {
    const m = readManifest()
    const gone = (e) => { console.error(`the RPC does not answer (${rpc}): ${String(e?.message ?? e).slice(0, 120)} — nothing was compared; another endpoint with --rpc <url>`); process.exit(2) }
    const genesis = await conn.getGenesisHash().catch(gone)
    const now = await conn.getSlot('confirmed').catch(gone)
    console.log(`compare: ${rpc} ${genesis === '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' ? '(mainnet)' : `(NOT mainnet: genesis ${genesis})`} at slot ${now}, against the snapshot of slot ${m.slot} (taken ${m.at}) in ${OUT} — reads only`)
    let changed = 0, changedWatched = 0
    const say = (same, name, text) => { if (!same) { changed++; if (Object.hasOwn(WATCHED, name)) changedWatched++ } console.log(`  ${same ? 'same   ' : 'CHANGED'}  ${name.padEnd(30)} ${text}`) }
    const snapshotPrograms = Object.entries(m.programs ?? {})
    // the snapshot's programs, then the watched ones — two reads (ten accounts a request is what the first built-in endpoint takes)
    for (const programs of [snapshotPrograms, Object.entries(WATCHED).map(([name, p]) => [name, { ...p, watched: true }])]) {
        const infos = await conn.getMultipleAccountsInfo(programs.map(([, p]) => pk(p.id))).catch(gone)
        const upgradeable = []
        programs.forEach(([name, p], i) => {
            const info = infos[i]
            if (!info) return say(false, name, `no account at ${p.id} on this chain`)
            if (!info.owner.equals(BPF_UPGRADEABLE) || info.data.length !== 36) return say(false, name, `${p.id} is not an upgradeable program any more (owner ${info.owner.toBase58()})`)
            const pd = new PublicKey(info.data.subarray(4, 36)).toBase58()
            if (pd !== p.programData) return say(false, name, `its ProgramData is ${pd} — the snapshot's is ${p.programData}`)
            upgradeable.push([name, p])
        })
        const heads = await conn.getMultipleAccountsInfo(upgradeable.map(([, p]) => pk(p.programData)), { dataSlice: { offset: 0, length: 45 } }).catch(gone)
        for (const [i, [name, p]] of upgradeable.entries()) {
            const h = heads[i]
            if (!h || h.data.length < 45) { say(false, name, `no ProgramData at ${p.programData} — the program is closed`); continue }
            const slot = Number(h.data.readBigUInt64LE(4)), authority = h.data[12] === 1 ? new PublicKey(h.data.subarray(13, 45)).toBase58() : null
            const notes = []
            if (slot !== p.lastDeploySlot) notes.push(p.watched
                ? `REDEPLOYED at slot ${slot} (recorded: slot ${p.lastDeploySlot}): ops/arns-check.mjs and ops/repoint-ant.mjs read this program's accounts by fixed offsets — run arns-check on a live name and read every line before trusting either; then set the new slot in WATCHED (rehearsal/fetch-mainnet.mjs)`
                : `REDEPLOYED at slot ${slot} (the snapshot's bytes are of slot ${p.lastDeploySlot}): the rehearsal did not run against this program`)
            if (authority !== p.authority) notes.push(p.watched
                ? `upgrade authority ${authority ?? 'none (final)'} — recorded: ${p.authority ?? 'none (final)'}: another key can now replace this program (its accounts are read by ops/arns-check.mjs and ops/repoint-ant.mjs). Nothing of yours has changed by that alone; before the next repoint read the program's own announcement of the change, then set the new authority in WATCHED (rehearsal/fetch-mainnet.mjs)`
                : `upgrade authority ${authority ?? 'none (final)'} — the snapshot's: ${p.authority ?? 'none (final)'}`)
            if (BYTES && notes.length === 0 && !p.watched) {
                const full = await conn.getAccountInfo(pk(p.programData)).catch(gone)
                const got = full ? sha256(full.data.subarray(45)) : null
                if (!/^[0-9a-f]{64}$/.test(p.sha256 ?? '')) notes.push('the manifest pins no checksum for it: its bytes cannot be compared')
                else if (got !== p.sha256) notes.push(`its bytes are sha256 ${got} — the manifest pins ${p.sha256}, at the same deploy slot`)
            }
            say(notes.length === 0, name, notes.length ? notes.join('; ') : `last deployed at slot ${slot}, authority ${authority ?? 'none (final)'}${p.watched ? ' — watched: a name stands on it; no bytes are kept' : BYTES ? `, ${p.bytes.toLocaleString('en-US')} bytes with the pinned sha256` : ''}`)
        }
    }
    // the DAMM v2 configs the snapshot holds: a migrated pool's address and its fees hang on their bytes
    const configs = Object.entries(m.accounts ?? {}).filter(([, a]) => a.owner === DAMM_V2)
    const live = configs.length ? await conn.getMultipleAccountsInfo(configs.map(([, a]) => pk(a.address))).catch(gone) : []
    configs.forEach(([name, a], i) => {
        let was = null
        try { was = Buffer.from(JSON.parse(readFileSync(`${OUT}${a.file}`, 'utf8')).account.data[0], 'base64') } catch { /* said below */ }
        const is = live[i]
        if (!was) return say(false, name, `${a.file} cannot be read: nothing to compare with`)
        if (!is) return say(false, name, `no account at ${a.address} on this chain`)
        const same = is.owner.toBase58() === a.owner && is.data.equals(was)
        say(same, name, same ? `${was.length} bytes as in the snapshot` : `its bytes differ from the snapshot's (${is.data.length} bytes, owner ${is.owner.toBase58()})`)
    })
    const what = `${snapshotPrograms.length} programs${BYTES ? ' (bytes compared)' : ''}, ${Object.keys(WATCHED).length} watched programs and ${configs.length} DAMM v2 configs`
    if (changed && changed === changedWatched) { console.log(`\n${changed} CHANGED of ${what} — only among the watched programs, which the rehearsal does not run against: a new snapshot and a new rehearsal do not clear this, and the deploy does not wait for them. Do what each CHANGED line says (a redeploy: ops/arns-check.mjs on a live name, then the new slot in WATCHED in rehearsal/fetch-mainnet.mjs; a new upgrade authority: the new key in WATCHED once you know whose it is); until then this read says CHANGED.`); process.exit(1) }
    if (changed) { console.log(`\n${changed} CHANGED of ${what}: what is on this chain now is NOT what the rehearsal ran against. Take a fresh snapshot (--holder <your payer>) and run the rehearsal again before anything is deployed.${changedWatched ? ' The CHANGED lines of the watched programs are about the name\'s tools: do what those lines say — a new snapshot does not clear them.' : ''}`); process.exit(1) }
    console.log(`\n${what}: all as in the snapshot — the rehearsal ran against what is on this chain now.${BYTES ? '' : ' (A deploy always moves the slot; --bytes also downloads and compares every program.)'}`)
    process.exit(0)
}

mkdirSync(OUT, { recursive: true })
const WSOL = pk('So11111111111111111111111111111111111111112')
const USDC = pk('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
const NIPPIN = pk('8iQbSoL1v7KGJRHLqtn8Nj4wnFf6qegjBtQ11oK4pump')
const PUMP_AMM = pk('pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA')
const PUMP_POOL = pk('G1yjUPKsytEy3ypAczD2hzsVyLPhGMHV6aECKBkF3N1k')
const RAYDIUM_POOL = pk('58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2')

/** The programs: id → the ELF out of their ProgramData account, plus the upgrade authority the validator is told. */
const PROGRAMS = {
    dbc: 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',          // Meteora dynamic bonding curve
    damm_v2: 'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG',      // Meteora DAMM v2 (the migrated pools)
    pump_amm: PUMP_AMM.toBase58(),                                // the NIPPIN/WSOL pool's program
    raydium_amm_v4: '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8', // the SOL/USDC reference and the swap's second leg
    token_metadata: 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s', // Metaplex: the launch writes the token's metadata
    token_2022: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',    // NIPPIN's token program
    pump_fee: 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ',       // pump's fee program (the swap reads its fee config)
    program_metadata: 'ProgM6JCCvbYkfKqJYHePx4xxSUSqJp7rh8Lyv7nk7S', // Solana Program Metadata: where the IDL goes (checklist step 7)
    squads_v4: 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf',       // Squads v4: the multisig that holds the upgrade authority (throwaway.sh and idl.sh run through it)
}
const SQUADS = pk(PROGRAMS.squads_v4)

/** The data accounts, exactly as they are. */
const ACCOUNTS = {
    usdc_mint: USDC,
    nippin_mint: NIPPIN,
    pump_pool: PUMP_POOL,
    pump_pool_base: getAssociatedTokenAddressSync(NIPPIN, PUMP_POOL, true, TOKEN_2022_PROGRAM_ID),
    pump_pool_quote: getAssociatedTokenAddressSync(WSOL, PUMP_POOL, true, TOKEN_PROGRAM_ID),
    pump_global_config: PublicKey.findProgramAddressSync([Buffer.from('global_config')], PUMP_AMM)[0],
    raydium_sol_usdc_pool: RAYDIUM_POOL,
    raydium_sol_vault: pk('DQyrAcCrDXQ7NeoqGgDCZwBvWDcYmFCjSb9JtteuvPpz'),
    raydium_usdc_vault: pk('HLmqeL62xR1QoZ1HKKbXRrdN1p3phKpxRMb2VVopvBBz'),
    damm_v2_migration_config: pk('A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck'),  // the dynamic config the migration uses
    damm_v2_static_config_25bps: pk('7F6dnUcRuyM2TwR8myT1dYypFXpPSxqwKNSFNkxyNESd'),
    damm_v2_static_config_30bps: pk('2nHK1kju6XjphBLbNxpM5XRGFj7p9U8vvNzyZiha1z6k'),
    damm_v2_static_config_100bps: pk('Hv8Lmzmnju6m7kcokVKvwqz7QPmdX9XfKjJsXz8RXcjp'),
    damm_v2_static_config_200bps: pk('2c4cYd4reUYVRAB9kUUkrq55VPyy2FNQ3FDL4o12JXmq'),
    damm_v2_static_config_400bps: pk('AkmQWebAwFvWk55wBoCr5D62C6VVDTzi84NJuD9H7cFD'),
    damm_v2_static_config_600bps: pk('DbCRBj8McvPYHJG1ukj8RE15h2dCNUdTAESG49XpQ44u'),
    // the DBC pool authority: a plain account whose SOL the migration borrows as "flash rent"
    // (the payer repays it in the same instruction; Meteora keeps it funded — 68.8 SOL).
    // Without its balance the migration fails with system error 1.
    dbc_pool_authority: PublicKey.findProgramAddressSync([Buffer.from('pool_authority')], pk('dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN'))[0],
    // pump's swap: its fee config (under the fee program), the global volume accumulator
    pump_fee_config: pk('5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx'),
    pump_global_volume: pk('C2aFPdENg4A2HQsmrd5rTw5TaYBX5Ku887cWjbFKtZpw'),
    // Squads v4's ProgramConfig: `multisig_create_v2` reads the creation fee and the treasury it goes to from it
    squads_program_config: PublicKey.findProgramAddressSync([Buffer.from('multisig'), Buffer.from('program_config')], SQUADS)[0],
}

// ... and the treasury that config names — the Squads protocol's own, nobody's of this project (8 discriminator, 32 authority, 8 fee, then the treasury): a creation fee is paid into it
{
    const config = await conn.getAccountInfo(ACCOUNTS.squads_program_config)
    if (!config || !config.owner.equals(SQUADS) || config.data.length < 80) throw new Error(`squads_program_config: no Squads ProgramConfig at ${ACCOUNTS.squads_program_config.toBase58()}`)
    ACCOUNTS.squads_protocol_treasury = new PublicKey(config.data.subarray(48, 80))
}

// pump's swap also pays a protocol fee recipient (one of the eight in the global config, by the SDK's
// choice) and NIPPIN's coin creator: their WSOL accounts are copied so a swap finds them as on mainnet
{
    const { PUMP_AMM_SDK, coinCreatorVaultAuthorityPda, coinCreatorVaultAtaPda } = await import('@pump-fun/pump-swap-sdk')
    const [gcInfo, poolInfo] = await conn.getMultipleAccountsInfo([ACCOUNTS.pump_global_config, PUMP_POOL])
    const gc = PUMP_AMM_SDK.decodeGlobalConfig(gcInfo)
    const pool = PUMP_AMM_SDK.decodePool(poolInfo)
    gc.protocolFeeRecipients.forEach((r, i) => { ACCOUNTS[`pump_fee_recipient_${i}_wsol`] = getAssociatedTokenAddressSync(WSOL, r, true, TOKEN_PROGRAM_ID) })
    // ... and a BUYBACK fee recipient (one of eight, also by the SDK's choice). pump's `sell`/`buy` create a
    // missing recipient's WSOL account inside the instruction, at the TRADER's expense (2,039,280 lamports on the
    // local rent). On mainnet all eight exist.
    gc.buybackFeeRecipients.forEach((r, i) => { ACCOUNTS[`pump_buyback_recipient_${i}_wsol`] = getAssociatedTokenAddressSync(WSOL, r, true, TOKEN_PROGRAM_ID) })
    const authority = coinCreatorVaultAuthorityPda(pool.coinCreator)
    ACCOUNTS.pump_coin_creator_vault_wsol = coinCreatorVaultAtaPda(authority, WSOL, TOKEN_PROGRAM_ID)
}

const slot = await conn.getSlot('confirmed')
const kept = ADD ? (existsSync(`${OUT}manifest.json`) ? JSON.parse(readFileSync(`${OUT}manifest.json`, 'utf8')) : null) : null
if (ADD && !kept) { console.error(`--add: no manifest at ${OUT}manifest.json — take a whole snapshot first (--holder <pubkey>)`); process.exit(2) }
console.log(ADD ? `adding to the snapshot of slot ${kept.slot}: read at slot ${slot} from ${rpc}` : `mainnet snapshot at slot ${slot} from ${rpc}`)
const manifest = kept ?? { slot, rpc, at: new Date().toISOString().slice(0, 10), programs: {}, accounts: {}, synthetic: {} }
const today = new Date().toISOString().slice(0, 10)

let added = 0, pinned = 0
// --add: an entry without a checksum is pinned from the bytes on the disk — said line by line
if (ADD) for (const [kind, set] of [['program', manifest.programs], ['account', manifest.accounts], ['synthetic', manifest.synthetic ?? {}]]) for (const [name, e] of Object.entries(set)) {
    if (/^[0-9a-f]{64}$/.test(e.sha256 ?? '')) continue
    if (!existsSync(`${OUT}${e.file}`)) throw new Error(`${kind} ${name}: the manifest names ${e.file}, the folder does not hold it — take a whole snapshot`)
    e.sha256 = sha256(readFileSync(`${OUT}${e.file}`)); pinned++
    console.log(`  pinned  ${e.file.padEnd(34)} sha256 ${e.sha256}  (as it is on the disk: the manifest had no checksum for it)`)
}

for (const [name, id] of Object.entries(PROGRAMS)) {
    if (ADD && manifest.programs[name]) {
        if (manifest.programs[name].id !== id) throw new Error(`${name}: the manifest names ${manifest.programs[name].id}, this script ${id} — take a whole snapshot`)
        continue
    }
    const program = pk(id)
    const info = await conn.getAccountInfo(program)
    if (!info) throw new Error(`${name}: no account at ${id}`)
    if (!info.owner.equals(BPF_UPGRADEABLE)) throw new Error(`${name}: not an upgradeable program (owner ${info.owner.toBase58()})`)
    // the program account: 4-byte tag (2) + the ProgramData address
    const programData = new PublicKey(info.data.subarray(4, 36))
    const pd = await conn.getAccountInfo(programData)
    if (!pd) throw new Error(`${name}: no ProgramData at ${programData.toBase58()}`)
    // ProgramData: 4-byte tag (3), u64 slot, option<pubkey> authority (1 + 32), then the ELF
    const lastDeploySlot = Number(pd.data.readBigUInt64LE(4))
    const hasAuthority = pd.data[12] === 1
    const authority = hasAuthority ? new PublicKey(pd.data.subarray(13, 45)).toBase58() : null
    const elf = pd.data.subarray(45)
    // the ELF is padded to the account's size; the loader accepts the padded file
    const file = `${OUT}${name}.so`
    writeFileSync(file, elf)
    manifest.programs[name] = { id, programData: programData.toBase58(), authority, lastDeploySlot, bytes: elf.length, file: `${name}.so`, sha256: sha256(elf), ...(ADD ? { addedAtSlot: slot, addedAt: today } : {}) }
    added++
    console.log(`  program ${name.padEnd(16)} ${id}  ${elf.length.toLocaleString('en-US').padStart(10)} bytes  authority ${authority ?? 'none (final)'}  deployed at slot ${lastDeploySlot}`)
}

for (const [name, address] of Object.entries(ACCOUNTS)) {
    if (ADD && manifest.accounts[name]) {
        if (manifest.accounts[name].address !== address.toBase58()) throw new Error(`${name}: the manifest names ${manifest.accounts[name].address}, this script ${address.toBase58()} — take a whole snapshot`)
        continue
    }
    const info = await conn.getAccountInfo(address)
    if (!info) throw new Error(`${name}: no account at ${address.toBase58()}`)
    // the format `solana account --output json` writes and `--account` reads
    const json = {
        pubkey: address.toBase58(),
        account: {
            lamports: info.lamports,
            data: [info.data.toString('base64'), 'base64'],
            owner: info.owner.toBase58(),
            executable: info.executable,
            rentEpoch: 0,   // u64::MAX on mainnet (rent-exempt); JSON cannot carry it and the validator does not care
            space: info.data.length,
        },
    }
    writeFileSync(`${OUT}${name}.json`, JSON.stringify(json))
    manifest.accounts[name] = { address: address.toBase58(), owner: info.owner.toBase58(), bytes: info.data.length, lamports: info.lamports, file: `${name}.json`, sha256: sha256(Buffer.from(JSON.stringify(json))), ...(ADD ? { addedAtSlot: slot } : {}) }
    added++
    console.log(`  account ${name.padEnd(26)} ${address.toBase58()}  ${info.data.length.toLocaleString('en-US').padStart(8)} bytes  owner ${info.owner.toBase58().slice(0, 12)}…`)
}

// --- the holder's two token accounts, built, not copied --------------------
// SPL token account: mint 32, owner 32, amount 8, delegate (4 + 32), state 1,
// is_native (4 + 8), delegated_amount 8, close_authority (4 + 32) = 165;
// Token-2022 adds the account type byte and the ImmutableOwner extension
// (type 7, length 0) = 170, as every Token-2022 associated token account has.
const tokenAccount = (mint, owner, amount, token2022) => {
    const b = Buffer.alloc(token2022 ? 170 : 165)
    mint.toBuffer().copy(b, 0); owner.toBuffer().copy(b, 32); b.writeBigUInt64LE(amount, 64); b[108] = 1
    if (token2022) { b[165] = 2; b.writeUInt16LE(7, 166); b.writeUInt16LE(0, 168) }
    return b
}
const rentFor = async (len) => conn.getMinimumBalanceForRentExemption(len)
const HOLDINGS = [
    ['holding_nippin', NIPPIN, TOKEN_2022_PROGRAM_ID, true, 50_000_000n * 1_000_000n, '50,000,000 NIPPIN'],
    ['holding_usdc', USDC, TOKEN_PROGRAM_ID, false, 1_000_000n * 1_000_000n, '1,000,000 USDC'],
]
for (const [name, mint, program, is2022, amount, label] of ADD ? [] : HOLDINGS) {
    const address = getAssociatedTokenAddressSync(mint, holder, true, program)
    const data = tokenAccount(mint, holder, amount, is2022)
    const json = { pubkey: address.toBase58(), account: { lamports: await rentFor(data.length), data: [data.toString('base64'), 'base64'], owner: program.toBase58(), executable: false, rentEpoch: 0, space: data.length } }
    writeFileSync(`${OUT}${name}.json`, JSON.stringify(json))
    manifest.synthetic[name] = { address: address.toBase58(), owner: program.toBase58(), holder: holder.toBase58(), mint: mint.toBase58(), amount: amount.toString(), label, file: `${name}.json`, sha256: sha256(Buffer.from(JSON.stringify(json))) }
    console.log(`  built   ${name.padEnd(26)} ${address.toBase58()}  ${label} for ${holder.toBase58().slice(0, 8)}… (synthetic, not a copy)`)
}

writeFileSync(`${OUT}manifest.json`, JSON.stringify(manifest, null, 2) + '\n')
console.log(ADD ? `\n${added} added to ${OUT}${pinned ? `, ${pinned} pinned` : ''} (the manifest names ${Object.keys(manifest.programs).length} programs and ${Object.keys(manifest.accounts).length} accounts now; the rest is untouched)` : `\nwritten to ${OUT} (manifest.json records the slot, every address and every file's sha256)`)
