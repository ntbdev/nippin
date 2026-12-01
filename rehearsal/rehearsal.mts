/**
 * THE REHEARSAL: the launch, as the app does it, against a local
 * validator carrying exact mainnet copies of the foreign programs and
 * accounts (rehearsal/fetch-mainnet.mjs, rehearsal/validator.sh), with
 * our two programs deployed the way the launch deploys them and the
 * configs created by create-configs.mjs.
 *
 * Every transaction here is put together from the APP'S OWN BUILDERS —
 * `lib/dbc.ts`, `lib/damm.ts`, `lib/registry.ts`, `lib/burn.ts` — and
 * goes through `buildTx` (the simulation guard, the compute limit, the
 * size check) and `confirmSignature` (the app's confirmation) from
 * `lib/tx.ts`. Three things are the harness's and not the app's: the
 * star purchase in NIPPIN is composed here from the app's two builders
 * (`starIx` and the fee instructions), where the app composes it in the
 * star box (`components/StarBox.tsx`); every transaction's result is
 * confirmed by the one local endpoint alone (`witnesses: [conn]` — the
 * app takes two); and it is signed by a keypair and sent raw, never
 * through a wallet. The cases that must be refused are bent by hand, and
 * say so. Each phase reads the chain back and compares with what the
 * program's counters, the registry's rows and the vault's balances must
 * say.
 *
 *   node --experimental-strip-types rehearsal/rehearsal.mts <phase>
 *   phases, in order: init, launch, trade, graduate, usdc, "record 30", burn, stars, rewards, swap
 *   (usdc BEFORE burn: in the other order the USDC burn finds an empty USDC vault and is skipped)
 *   and, on a chain of its own, `chunks` — the two-chunk run (rehearsal/README.md)
 *
 * Each phase is run ONCE, on a fresh chain, in that order, and its total is
 * compared: a case that is left out says so, and a total other than the
 * phase's own is not a pass.
 *
 * Environment: the app's `NEXT_PUBLIC_*` variables for the local
 * validator (rehearsal/README.md lists them), REHEARSAL_KEYS (the folder
 * with payer.json, trader.json, fee-wallet.json; throwaway keys, local
 * validator only) and REHEARSAL_STATE (the JSON file the phases share).
 */
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { Connection, Keypair, PublicKey, SystemProgram, LAMPORTS_PER_SOL, TransactionInstruction, TransactionMessage, VersionedTransaction, ComputeBudgetProgram } from '@solana/web3.js'
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token'
import BN from 'bn.js'
import type { Optional, BuiltTx } from '../lib/tx.ts'
import type { ProgramEvent } from '../lib/burn.ts'
import type { SwapPair } from '../lib/nippinSwap.ts'

const KEYS = process.env.REHEARSAL_KEYS ?? 'rehearsal/keys'
const STATE = process.env.REHEARSAL_STATE ?? 'rehearsal/state.json'
const RPC = process.env.NEXT_PUBLIC_RPC_URL ?? 'http://127.0.0.1:8899'
for (const v of ['NEXT_PUBLIC_BURN_PROGRAM', 'NEXT_PUBLIC_REGISTRY_PROGRAM', 'NEXT_PUBLIC_CONFIG_SOL', 'NEXT_PUBLIC_CONFIG_USDC', 'NEXT_PUBLIC_APP_FEE_WALLET'])
    if (!process.env[v]) { console.error(`${v} is not set`); process.exit(2) }

// the app's modules, after the environment is in place (they read it on import)
const burn = await import('../lib/burn.ts')
const dbc = await import('../lib/dbc.ts')
const damm = await import('../lib/damm.ts')
const reg = await import('../lib/registry.ts')
const tx = await import('../lib/tx.ts')
const { lookupTables } = await import('../lib/lookup.ts')
const { QUOTES } = await import('../lib/constants.ts')

const conn = new Connection(RPC, 'confirmed')
const keypair = (name: string) => Keypair.fromSecretKey(new Uint8Array(JSON.parse(readFileSync(`${KEYS}/${name}.json`, 'utf8'))))
const payer = keypair('payer')
const trader = existsSync(`${KEYS}/trader.json`) ? keypair('trader') : null
const feeWallet = new PublicKey(process.env.NEXT_PUBLIC_APP_FEE_WALLET!)
const state: Record<string, any> = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2) + '\n')

let checks = 0, failed = 0
const EXPECTED: Record<string, number> = { init: 19, launch: 10, trade: 17, graduate: 12, usdc: 21, record: 2, burn: 23, stars: 8, rewards: 96, swap: 18, chunks: 38 }
const WRAPPER_CHECKS = 5   // section 5 of the rewards phase: three refusals, each counted by `send`, and the pot twice
const skipped: string[] = []
const skip = (why: string) => { skipped.push(why); console.log(`       (skipped: ${why})`) }
const ok = (cond: boolean, what: string, detail = '') => { checks++; if (!cond) failed++; console.log(`  ${cond ? 'OK  ' : 'FAIL'}  ${what}${detail ? '  — ' + detail : ''}`) }
/** What a refusal that `send` has just counted MEANS — printed under its line, not counted a second time. */
const remark = (what: string) => console.log(`        (${what})`)
const line = (c = '-', n = 78) => c.repeat(n)
const sol = (l: BN | number | bigint) => (Number(l.toString()) / LAMPORTS_PER_SOL).toFixed(6)
const lamports = async (pk: PublicKey) => conn.getBalance(pk)
const tokens = async (account: PublicKey) => { const i = await conn.getAccountInfo(account); return i && i.data.length >= 72 ? new BN(i.data.subarray(64, 72), 'le') : new BN(0) }
const a = burn.burnAddresses()!
const vaultWsol = a.vaultQuote, vaultUsdc = a.vaultUsdc
/** One event of the program off a landed transaction's inner instructions (event CPI), by its kind — or null. */
async function eventOf<K extends ProgramEvent['kind']>(signature: string, kind: K): Promise<Extract<ProgramEvent, { kind: K }> | null> {
    const bs58 = (await import('bs58')).default
    const t = await conn.getTransaction(signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' })
    if (!t?.meta) return null
    const keys = t.transaction.message.getAccountKeys({ accountKeysFromLookups: t.meta.loadedAddresses ?? undefined })
    const inner = (t.meta.innerInstructions ?? []).flatMap(g => g.instructions).map(ix => ({ programId: keys.get(ix.programIdIndex)!, data: Buffer.from(bs58.decode(ix.data)) }))
    return (burn.parseEventsFromInner(inner).find(e => e.kind === kind) ?? null) as Extract<ProgramEvent, { kind: K }> | null
}

async function recordingOf(signature: string) {
    const t = await conn.getTransaction(signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' })
    const logs = t?.meta?.logMessages ?? []
    const executed = logs.some((l, i) => l === 'Program log: Instruction: RecordPrice' && i > 0 && logs[i - 1].startsWith(`Program ${a.program.toBase58()} invoke`))
    return { executed, minute: burn.minuteOf(t?.blockTime ?? 0) }
}

/**
 * The app's path with a keypair for the wallet: buildTx (guard, compute
 * limit, size), sign, send to the one endpoint, confirmSignature.
 *
 * `again`: a custom error with which a LANDED transaction is no failure of the rehearsal but a reason to quote once
 * more — the answer is then the string 'again'. The one case: the last buy of a curve inside the pool's first three
 * minutes. Its amount is the largest the quote accepts; the fee steps down every nine seconds there, and a transaction
 * that lands one step after its quote puts more into the curve than the curve has left (6033 InsufficientLiquidity).
 * It passes its simulation and fails a slot later.
 *
 * `expectError`: the answer is then the string 'refused' when the guard's simulation refused with exactly that code, and
 * null for everything else.
 */
type SendOpts = { instructions: TransactionInstruction[]; optional?: Optional[]; signer?: Keypair; extraSigners?: Keypair[]; expectError?: number | null }
type Sent = { signature: string; built: BuiltTx; slot: number }
async function send(label: string, opts: SendOpts & { expectError: number }): Promise<'refused' | null>
async function send(label: string, opts: SendOpts): Promise<Sent | null>
async function send(label: string, opts: SendOpts & { again: number | undefined }): Promise<Sent | 'again' | null>
async function send(label: string, opts: SendOpts & { again?: number }): Promise<Sent | 'again' | 'refused' | null> {
    const signer = opts.signer ?? payer
    let built: BuiltTx
    try {
        built = await tx.buildTx({ payer: signer.publicKey, instructions: opts.instructions, optional: opts.optional, extraSigners: opts.extraSigners, conn, lookupTables: await lookupTables() })
    } catch (e: any) {
        if (opts.expectError != null && e instanceof tx.TxError && e.code === opts.expectError) { ok(true, `${label}: refused in simulation with ${e.code} as expected`); return 'refused' as const }
        ok(false, `${label}: the guard refused — ${e.message?.slice(0, 200)}`, (e.logs ?? []).slice(-4).join(' | '))
        return null
    }
    if (opts.expectError != null) { ok(false, `${label}: expected error ${opts.expectError}, but it simulates clean`); return null }
    built.tx.sign([signer, ...(opts.extraSigners ?? [])])
    const signature = await conn.sendRawTransaction(built.tx.serialize(), { skipPreflight: true })
    try {
        const { slot } = await tx.confirmSignature(signature, built.lastValidBlockHeight, { conn, witnesses: [conn], blockhash: built.blockhash })
        console.log(`       ${label}: ${built.instructions.length} ixs, ${built.unitsConsumed.toLocaleString('en-US')} CU, ${built.size} bytes${built.stripped.length ? ', stripped ' + built.stripped.map(s => s.kind).join('+') : ''}, slot ${slot}`)
        return { signature, built, slot }
    } catch (e: any) {
        if (opts.again != null && new RegExp(`"Custom":${opts.again}\\b`).test(String(e.message))) {
            console.log(`       ${label}: landed one fee step after its quote and was refused with ${opts.again} — quoted again`)
            return 'again' as const
        }
        ok(false, `${label}: landed and failed — ${e.message?.slice(0, 200)}`)
        return null
    }
}

/** What the CHAIN recorded for a signature: its slot and its error (null for a success); null when it was not seen within half a minute. */
async function chainSays(signature: string): Promise<{ slot: number; err: unknown } | null> {
    for (let i = 0; i < 60; i++) {
        const st = (await conn.getSignatureStatuses([signature])).value[0]
        if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return { slot: st.slot, err: st.err }
        await new Promise(res => setTimeout(res, 500))
    }
    return null
}
/**
 * A refusal SENT, not simulated. `send` with `expectError` stops at the guard's simulation — and a line that reads the chain
 * after it reads what no transaction touched. This signs the instructions as they are, sends them past the node's preflight,
 * waits, and reads the error the chain recorded: true when the transaction landed and failed with `code`.
 */
async function sendToFail(label: string, instructions: TransactionInstruction[], signer: Keypair, code: number): Promise<boolean> {
    const { blockhash } = await conn.getLatestBlockhash('confirmed')
    const msg = new TransactionMessage({ payerKey: signer.publicKey, recentBlockhash: blockhash, instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...instructions] }).compileToV0Message(await lookupTables())
    const vtx = new VersionedTransaction(msg)
    vtx.sign([signer])
    const said = await chainSays(await conn.sendRawTransaction(vtx.serialize(), { skipPreflight: true }))
    console.log(`       ${label}: ${said ? `landed in slot ${said.slot}; the chain recorded ${said.err ? JSON.stringify(said.err) : 'NO error'}` : 'sent, and not seen on the chain within 30 s'}`)
    return !!said?.err && new RegExp(`"Custom":${code}\\b`).test(JSON.stringify(said.err))
}

const phase = process.argv[2]
if (!phase || !(phase in EXPECTED)) { console.error(`give a phase: ${Object.keys(EXPECTED).join(', ')}`); process.exit(2) }
console.log(line('='))
console.log(`REHEARSAL — ${phase}  on ${RPC}`)
console.log(line('='))
console.log(`  payer ${payer.publicKey.toBase58()}  ${sol(await lamports(payer.publicKey))} SOL${trader ? `   trader ${trader.publicKey.toBase58()}  ${sol(await lamports(trader.publicKey))} SOL` : ''}`)
console.log(`  money program ${a.program.toBase58()}  registry ${reg.registryProgram()?.toBase58()}`)

// ============================================================================
if (phase === 'init') {
    console.log(`\n1. INITIALIZE THE MONEY PROGRAM\n${line()}`)
    const ix = burn.initializeIx(payer.publicKey)!
    const already = await conn.getAccountInfo(a.stats)
    // A stranger pre-funds the pot's address before `initialize` — the address is
    // derivable, so anyone can
    if (!already) {
        const grief = SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: a.pot, lamports: 890_880 })
        await send('a stranger sends 0.00089 SOL to the pot\'s address before initialize (the griefing case)', { instructions: [grief] })
        ok((await lamports(a.pot)) === 890_880, 'the pot\'s address holds lamports and no account yet', `${await lamports(a.pot)} lamports`)
    }
    const r = already ? (skip('the money program is initialised already — a second run of this phase'), null) : await send('initialize', { instructions: [ix] })
    if (!already) ok(!!r, 'initialize landed over the pre-funded address (top-up, allocate, assign)')
    const statsInfo = await conn.getAccountInfo(a.stats)
    const stats = statsInfo ? burn.decodeStats(statsInfo.data) : null
    ok(!!statsInfo && statsInfo.data.length === 1_024, 'Stats is a kilobyte', `${statsInfo?.data.length} bytes`)
    ok(!!stats && stats.version === burn.PROGRAM_VERSION && stats.schema === burn.STATS_SCHEMA, `Stats carries version ${burn.PROGRAM_VERSION}, schema ${burn.STATS_SCHEMA}`, stats ? `v${stats.version} s${stats.schema}` : 'undecodable')
    // The rewards pot — a NIPPIN token account at ["pot"], owned by the vault authority, empty
    const potInfo = await conn.getAccountInfo(a.pot)
    const potOwner = potInfo && potInfo.data.length >= 64 ? new PublicKey(potInfo.data.subarray(32, 64)) : null
    const potMint = potInfo && potInfo.data.length >= 32 ? new PublicKey(potInfo.data.subarray(0, 32)) : null
    ok(!!potInfo && potInfo.owner.equals(TOKEN_2022_PROGRAM_ID) && !!potOwner && potOwner.equals(a.vaultAuthority) && !!potMint && potMint.equals(burn.NIPPIN_MINT) && (await tokens(a.pot)).isZero(),
        'initialize created the rewards pot: a NIPPIN (Token-2022) account owned by the vault authority, empty', potInfo ? `${potInfo.data.length} bytes, owner ${potOwner?.toBase58().slice(0, 8)}…, ${potInfo.lamports} lamports` : 'missing')
    console.log(`       the pot's address (fund it from the community wallet with NIPPIN): ${a.pot.toBase58()}`)
    ok(!!stats && stats.potBump > 0 && PublicKey.createProgramAddressSync([Buffer.from('pot'), Buffer.from([stats.potBump])], a.program).equals(a.pot), 'Stats stores the pot bump and it derives the pot', stats ? `bump ${stats.potBump}` : '')
    if (!already) ok(!!stats && stats.allowance.rampOpenSince === 0 && !stats.allowance.vaultSolFunded && !stats.allowance.vaultUsdcFunded, 'the ramp\'s clock is closed and both vault flags 0')
    // Initialize seeded the allowance base from the live pool and recorded the first sample
    if (!already) ok(!!stats && !stats.allowance.base.isZero() && stats.allowance.baseUnix > 0, 'initialize seeded the allowance base from the pump pool', stats ? `base ${stats.allowance.base.toNumber() / 1e9} SOL` : '')
    const hist = await conn.getAccountInfo(a.history)
    ok(!!hist && burn.decodePriceHistory(hist.data) !== null, 'the price history exists and decodes', `${hist?.data.length} bytes`)

    console.log(`\n2. INITIALIZE THE REGISTRY\n${line()}`)
    const rix = reg.initializeRegistryIx(payer.publicKey)!
    const rootBefore = await conn.getAccountInfo(reg.rootAddress()!)
    const solConfig = new PublicKey(QUOTES.SOL.config), usdcConfig = new PublicKey(QUOTES.USDC.config)
    const three = (config: PublicKey) => [reg.indexAddress(config)!, reg.registryPageAddress(config, 0)!, reg.meterPageAddress(config, 0)!]
    const funded = [reg.rootAddress()!, ...three(solConfig)]
    const gifts = [890_880, 3_000_000, 890_880, 5_000_000]   // the root under its rent, the index over, the cold page under, the meter page over
    if (!rootBefore) {
        await send('a stranger sends lamports to the registry\'s root address and to the SOL config\'s index and two pages before they exist', { instructions: funded.map((to, i) => SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: to, lamports: gifts[i] })) })
        const held = await conn.getMultipleAccountsInfo(funded)
        ok(held.every((x, i) => !!x && x.lamports === gifts[i] && x.data.length === 0 && x.owner.equals(SystemProgram.programId)), 'the four addresses hold a stranger\'s lamports and no account yet', held.map(x => x?.lamports ?? 'nothing').join(' / '))
    }
    const rr = rootBefore ? (skip('the registry is initialised already — a second run of this phase'), null) : await send('initialize_registry', { instructions: [rix] })
    const rootInfo = await conn.getAccountInfo(reg.rootAddress()!)
    const root = rootInfo ? reg.decodeRoot(rootInfo.data) : null
    ok(!!root, 'the registry root exists and decodes', root ? JSON.stringify(root).slice(0, 120) : 'none')
    const rentOf = (bytes: number) => conn.getMinimumBalanceForRentExemption(bytes)
    if (rr) ok(!!rootInfo && rootInfo.owner.equals(reg.registryProgram()!) && rootInfo.lamports === Math.max(gifts[0], await rentOf(reg.ROOT_LEN)), 'initialize_registry landed over the funded address: the root is the registry\'s and holds its rent, the gift counted in', `${rootInfo?.lamports} lamports, rent ${await rentOf(reg.ROOT_LEN)}, the gift ${gifts[0]}`)
    // launch checklist, step 8: open_chunk(0) once per config — the config's index and its first pages;
    // a registration before that fails, and the app registers nothing under a config without an index
    for (const key of ['SOL', 'USDC'] as const) {
        const config = new PublicKey(QUOTES[key].config)
        const before = await reg.poolRegistration(PublicKey.default, config).catch(() => null)
        if (before && before.kind !== 'noIndex') { skip(`${key}: chunk 0 is open already`); continue }
        const r0 = await send(`open_chunk(0) for the ${key} config`, { instructions: [reg.openChunkIx(payer.publicKey, config, 0)!] })
        const after = await reg.poolRegistration(PublicKey.default, config).catch(() => null)
        ok(!!r0 && !!after && after.kind === 'unregistered' && after.currentChunk === 0 && !after.chunkFull, `${key}: the index exists, chunk 0 open and empty`, after ? JSON.stringify(after) : 'null')
    }
    if (rr) {
        // each of the SOL config's three holds its gift or its rent, whichever is more; the USDC config's three, which nobody funded, their rent exactly
        const sizes = [reg.INDEX_LEN, reg.PAGE_HEADER_LEN, reg.PAGE_HEADER_LEN]
        const rents = await Promise.all(sizes.map(rentOf))
        const sol3 = await conn.getMultipleAccountsInfo(three(solConfig)), usdc3 = await conn.getMultipleAccountsInfo(three(usdcConfig))
        const ours = (x: typeof sol3[number], bytes: number) => !!x && x.owner.equals(reg.registryProgram()!) && x.data.length === bytes
        ok(sol3.every((x, i) => ours(x, sizes[i]) && x!.lamports === Math.max(gifts[i + 1], rents[i])) && usdc3.every((x, i) => ours(x, sizes[i]) && x!.lamports === rents[i]),
            'open_chunk(0) landed over the three funded addresses: each holds its gift or its rent, whichever is more — and the USDC config\'s three, which nobody funded, their rent exactly',
            `SOL ${sol3.map(x => x?.lamports).join(' / ')}, USDC ${usdc3.map(x => x?.lamports).join(' / ')}, rent ${rents.join(' / ')}`)
    }

    console.log(`\n3. THE FEE WALLET\n${line()}`)
    // the launch checklist: funded with the rent-exempt minimum, or every SOL fee into it fails the trade
    const fund = SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: feeWallet, lamports: 10_000_000 })
    await send('fund the fee wallet with 0.01 SOL', { instructions: [fund] })
    ok((await lamports(feeWallet)) >= 890_880, 'the fee wallet holds at least the rent-exempt minimum')
    if (trader) {
        await send('fund the trader with 200 SOL', { instructions: [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: trader.publicKey, lamports: 200 * LAMPORTS_PER_SOL })] })
    }

    console.log(`\n4. WHAT THE APP READS NOW\n${line()}`)
    const s = await burn.burnState(conn)
    if (!already) {
        // Initialize recorded the seed sample, so the coverage is that minute plus the one this transaction would add — 2, or 1 inside the same minute
        ok(!!s && s.waitingRaw.isZero() && (s.history?.coverage === 1 || s.history?.coverage === 2), 'burnState: nothing waiting; coverage = initialize\'s seed sample + the recording this transaction would add', s ? `coverage ${s.history?.coverage}` : 'null')
        ok(!!s?.ramp && s.ramp.discountBps === 0 && !s.ramp.burnableNow, 'the ramp reads 0% and the clock stands (no readings, empty vault)')
        const lists = await reg.newlyLaunched(10, conn)
        ok(lists.length === 0, 'the lists are empty')
    } else console.log(`       burnState: ${s ? `${sol(s.waitingRaw)} SOL waiting, coverage ${s.history?.coverage}, ramp ${s.ramp?.discountBps ?? '-'} bps` : 'null'}`)
}

// ============================================================================
if (phase === 'launch') {
    console.log(`\n1. LAUNCH A TOKEN AGAINST SOL, THROUGH launchIxs\n${line()}`)
    const baseMint = Keypair.generate()
    const built = await dbc.launchIxs({ name: 'Rehearsal One', symbol: 'REH1', uri: 'https://arweave.net/rehearsal-one-placeholder-document', creator: payer.publicKey, baseMint: baseMint.publicKey, quote: 'SOL' })
    console.log(`       pool ${built.pool.toBase58()}  mint ${baseMint.publicKey.toBase58()}  ${built.instructions.length} instructions, optional: ${built.optional.map(o => o.kind).join(', ')}`)
    const vaultBefore = await tokens(vaultWsol)
    const payerBefore = await lamports(payer.publicKey)
    const histBefore = burn.decodePriceHistory((await conn.getAccountInfo(a.history))!.data)!
    const r = await send('launch', { instructions: built.instructions, optional: built.optional, extraSigners: [baseMint] })
    ok(!!r, 'the launch transaction landed')
    if (!r) process.exit(1)
    const cost = payerBefore - (await lamports(payer.publicKey))
    console.log(`       the launch cost the creator ${sol(cost)} SOL (rent of the pool and the token accounts, the 0.05 SOL creation fee, fees)`)
    const riders = ['creationClaim', 'register', 'record'].filter(k => !built.optional.some(o => o.kind === k))
    ok(r.built.stripped.length === 0 && riders.length === 0, 'the creation-fee claim, the registration and the recording were built and none was stripped: all rode along', riders.length ? `NOT built: ${riders.join(', ')}` : built.optional.map(o => o.kind).join(', '))

    console.log(`\n2. WHAT THE CHAIN SAYS\n${line()}`)
    const found = await dbc.poolByMint(baseMint.publicKey)
    ok(!!found && found.address.equals(built.pool), 'poolByMint finds the pool under our SOL config', found?.address.toBase58())
    const vaultAfter = await tokens(vaultWsol)
    const expectFee = new BN(Math.round(dbc.poolCreationFeeSol() * 0.9 * LAMPORTS_PER_SOL))
    ok(vaultAfter.sub(vaultBefore).eq(expectFee), 'the creation fee (minus Meteora\'s 10%) was claimed into the vault\'s WSOL account in the same transaction', `+${sol(vaultAfter.sub(vaultBefore))} SOL, expected ${sol(expectFee)}`)
    const stats = burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)!
    ok(stats.claimedCreationSol.eq(expectFee) && stats.claimCount.eqn(1) && stats.totalSolClaimed.eq(expectFee), 'Stats counted the claim', `claimed_creation_sol ${stats.claimedCreationSol}, claim_count ${stats.claimCount}`)
    const claimedEv = await eventOf(r.signature, 'Claimed')
    ok(!!claimedEv && claimedEv.claimKind === 2 && claimedEv.source.equals(built.pool) && claimedEv.quoteMint.equals(burn.WSOL_MINT) && claimedEv.gained.eq(expectFee), 'the Claimed event names the creation fee: kind 2, this pool, SOL, and gained is what arrived in the vault', claimedEv ? `kind ${claimedEv.claimKind}, gained ${sol(claimedEv.gained)} SOL` : 'no event')
    ok(stats.allowance.vaultSolFunded === true, 'the creation-fee claim set the vault\'s SOL flag (0.045 ≥ 0.02 SOL): the claims write the flags', `sol flag ${stats.allowance.vaultSolFunded}, usdc flag ${stats.allowance.vaultUsdcFunded}, clock ${stats.allowance.rampOpenSince}`)
    const hist = burn.decodePriceHistory((await conn.getAccountInfo(a.history))!.data)!
    const samples = hist.buckets.filter(b => b.minute !== 0)
    const rec = await recordingOf(r.signature), live = (await burn.burnState(conn))!
    const bucket = hist.buckets.find(b => b.minute === rec.minute), was = histBefore.buckets.find(b => b.minute === rec.minute)
    const newest = samples.reduce((m, b) => Math.max(m, b.minute), 0), nowMinute = rec.minute
    console.log(`       the launch's block is of minute ${rec.minute}: ${was ? 'initialize\'s seed sample fell into the same minute (the bucket was there)' : 'a bucket of its own (it was not there before the launch)'}`)
    ok(rec.executed && !!bucket && !!live.poolQuoteRaw && bucket.reserveQuote.eq(live.poolQuoteRaw) && bucket.reserveBase.eq(live.poolNippinRaw!), 'the launch executed record_price (its own log), and the price history holds the minute of its block with the NIPPIN pool\'s reserves', `${samples.length} sample(s), newest minute ${newest} vs now ${nowMinute}, reserves ${samples[0]?.reserveQuote} / ${samples[0]?.reserveBase}`)
    const regn = await reg.poolRegistration(built.pool, new PublicKey(QUOTES.SOL.config))
    ok(!!regn && regn.kind === 'registered', 'the registry knows the pool (marker + row)', regn?.kind === 'registered' ? `chunk ${regn.marker.chunk}, row ${regn.marker.index}` : regn?.kind ?? 'null')
    const newly = await reg.newlyLaunched(10, conn)
    ok(newly.length === 1 && newly[0].pool.equals(built.pool), '"New Token" lists it', `${newly.length} row(s)`)
    state.launch = { mint: baseMint.publicKey.toBase58() }
    save()
}

// ============================================================================
if (phase === 'trade') {
    if (!state.launch) { console.error('run launch first'); process.exit(2) }
    if (!trader) { console.error('trader.json missing in the keys folder'); process.exit(2) }
    const mint = new PublicKey(state.launch.mint)
    const found = (await dbc.poolByMint(mint))!
    const traderToken = getAssociatedTokenAddressSync(mint, trader.publicKey, false, TOKEN_PROGRAM_ID)
    console.log(`\n1. BUYS AND A SELL BY A SECOND WALLET, THROUGH quoteSwap + swapIxs\n${line()}`)
    // launch checklist, step 8a: the fee wallet's WSOL account — Meteora's referral on a SOL trade is
    // paid into the fee wallet's token account of the trade's currency, and without it the trade carries
    // no referral
    const feeWsol = getAssociatedTokenAddressSync(burn.WSOL_MINT, feeWallet, true, TOKEN_PROGRAM_ID)
    await send('create the fee wallet\'s WSOL account (launch checklist, step 8a)', { instructions: [createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, feeWsol, feeWallet, burn.WSOL_MINT, TOKEN_PROGRAM_ID)] })
    dbc.forgetFeeAccounts()
    const feeWsolAccount = await dbc.appFeeAccount(burn.WSOL_MINT)
    ok(!!feeWsolAccount && feeWsolAccount.equals(feeWsol), 'appFeeAccount finds the fee wallet\'s WSOL account — the SOL trades below carry the referral')
    const vault0 = await tokens(vaultWsol), fee0 = await lamports(feeWallet), referral0 = await tokens(feeWsol)
    const stats0 = burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)!
    const buys = [0.5, 1, 2]
    let bought = new BN(0)
    let feeQuoted = new BN(0)
    const landed: string[] = []         // ... and the signatures, for the recordings
    for (const amount of buys) {
        const amountInRaw = new BN(Math.round(amount * LAMPORTS_PER_SOL))
        const q = await dbc.quoteSwap({ found, amountInRaw, sell: false })
        const b = await dbc.swapIxs({ found, owner: trader.publicKey, amountInRaw, sell: false, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(found.quote.mint) })
        const before = await tokens(traderToken)
        const r = await send(`buy ${amount} SOL (app fee ${q.appFee} SOL)`, { instructions: b.instructions, optional: b.optional, signer: trader })
        if (!r) continue
        feeQuoted = feeQuoted.add(q.appFeeRaw); landed.push(r.signature)
        const got = (await tokens(traderToken)).sub(before)
        bought = bought.add(got)
        ok(got.gte(q.minimumAmountOut), `the buy delivered at least the quoted minimum`, `${got.toString()} raw, min ${q.minimumAmountOut.toString()}, expected ${q.amountOutRaw.toString()}`)
        // The hour carries no thirty minutes yet and the pot is empty before the stars — the reward
        // rider rides along all the same and pays nothing.
        // Nothing may be stripped.
        ok(r.built.stripped.length === 0, 'claim, record, reward, touch all rode along — the reward in a thin hour pays nothing and lands', r.built.stripped.map(s => s.kind).join('+') || 'nothing stripped')
        if (r.built.stripped.length === 0) {
            const ev = await eventOf(r.signature, 'Rewarded')
            ok(!!ev && ev.nippin.isZero() && ev.trader.equals(trader.publicKey) && ev.feeLamports.eq(q.appFeeRaw), 'the Rewarded event says: this trader, the quoted app fee counted, nothing paid (thin hour, empty pot)', ev ? `fee ${ev.feeLamports} (quoted ${q.appFeeRaw}), nippin ${ev.nippin}` : 'no event')
        }
        await new Promise(res => setTimeout(res, 1_500))
    }
    // a sell of a tenth of the holding
    {
        const amountInRaw = bought.divn(10)
        const q = await dbc.quoteSwap({ found, amountInRaw, sell: true })
        const b = await dbc.swapIxs({ found, owner: trader.publicKey, amountInRaw, sell: true, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(found.quote.mint) })
        const before = await lamports(trader.publicKey)
        const r = await send(`sell ${amountInRaw} raw (you keep ≥ ${q.minNetOut} SOL)`, { instructions: b.instructions, optional: b.optional, signer: trader })
        if (r) {
            feeQuoted = feeQuoted.add(q.appFeeRaw); landed.push(r.signature)
            const net = (await lamports(trader.publicKey)) - before
            ok(q.minNetOut != null && q.minNetOut > 0 && net >= Math.round(q.minNetOut * LAMPORTS_PER_SOL) - 20_000 && r.built.stripped.length === 0, 'the sell\'s quote names a guaranteed net, the sell paid at least that (minus the signature fee), and none of its riders was stripped', `+${sol(net)} SOL, min net ${q.minNetOut}${r.built.stripped.length ? ', STRIPPED ' + r.built.stripped.map(o => o.kind).join('+') : ''}`)
        }
    }
    console.log(`\n2. WHAT THE CHAIN SAYS\n${line()}`)
    const vault1 = await tokens(vaultWsol), fee1 = await lamports(feeWallet)
    const stats1 = burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)!
    ok(vault1.gt(vault0), 'the curve fee claims paid into the vault on every trade', `+${sol(vault1.sub(vault0))} SOL`)
    ok(stats1.claimedCurveSol.eq(vault1.sub(vault0)) && stats1.claimCount.gt(stats0.claimCount), 'Stats counted exactly what arrived', `claimed_curve_sol ${stats1.claimedCurveSol}, claims ${stats1.claimCount}`)
    ok(landed.length === buys.length + 1 && new BN(fee1 - fee0).eq(feeQuoted), 'the app fee reached the fee wallet: to the lamport the sum of what the four quotes named', `+${sol(fee1 - fee0)} SOL, quoted ${sol(feeQuoted)}`)
    // Meteora's referral: 20% of its 20% of each trade's fee, in WSOL, into the fee wallet's WSOL
    // account — the fine print's "0.036% of volume" (0.4% at the ramp's 10%); zero without that account
    const referral1 = await tokens(feeWsol)
    ok(referral1.gt(referral0), 'Meteora\'s referral share arrived in the fee wallet\'s WSOL account (the fine print\'s 0.036%)', `+${sol(referral1.sub(referral0))} WSOL`)
    const hist = burn.decodePriceHistory((await conn.getAccountInfo(a.history))!.data)!
    const recs = await Promise.all(landed.map(recordingOf))
    ok(recs.length === buys.length + 1 && recs.every(x => x.executed && hist.buckets.some(b => b.minute === x.minute)), 'every one of the four trades executed record_price (its own log), and the history holds the minute of each', `${recs.filter(x => x.executed).length} of ${recs.length} recorded; ${hist.buckets.filter(b => b.minute !== 0).length} minute(s) in the history`)
    const trending = await reg.trending(10, Math.floor(Date.now() / 1000), conn)
    // the registry ignores the fees of a pool's first 180 s (the anti-sniper window: "the
    // launch ramp: snapshot, no score"), so a pool traded within three minutes of its launch
    // scores 0 by design; its fee is seen, and the next touch after the window scores
    const rows = await reg.registeredPools(new PublicKey(QUOTES.SOL.config), conn)
    const row = rows?.find(r => r.pool.equals(found.address))
    const inRamp = !!row && Math.floor(Date.now() / 1000) < row.activationPoint + reg.RAMP_SECONDS
    if (inRamp) ok(trending.length === 1 && trending[0].score.isZero() && !!row?.meter && row.meter.feeSeen.gtn(0), '"Trending" lists the pool at 0 — traded inside its first 180 s, the fee seen but not scored (by design)', `fee seen ${row?.meter?.feeSeen}`)
    else ok(trending.length === 1 && trending[0].score.gtn(0), '"Trending" scores the traded pool', trending[0] ? `score ${trending[0].score}` : 'none')
    const claimable = await dbc.claimableOf(found.address, found.quote)
    console.log(`       the creator's claimable curve fee: ${JSON.stringify(claimable)}`)
}

// ============================================================================
if (phase === 'graduate') {
    if (!state.launch || !trader) { console.error('run launch and trade first'); process.exit(2) }
    const mint = new PublicKey(state.launch.mint)
    let found = (await dbc.poolByMint(mint))!
    console.log(`\n1. BUY THE CURVE TO ITS THRESHOLD (${found.quote.threshold} ${found.quote.symbol})\n${line()}`)
    const vault0 = await tokens(vaultWsol)
    let rounds = 0
    // A buy past the curve's end is REFUSED by the program (InsufficientLiquidity: the
    // curve's price range ends at the migration price; the app shows "swapTooLargeBuy"),
    // and the curve is complete only once quote_reserve >= threshold. So the last buy has
    // to land on the remaining amount exactly, fee included. The app's refusal NAMES that
    // amount (`TooLargeBuy.maxRaw`, what its "Fill in what is left" button puts into the
    // field).
    const namedByRefusal = (e: unknown): BN | null => e instanceof dbc.TooLargeBuy ? e.maxRaw : null
    const whatIsLeft = async (tooMuch: BN): Promise<BN | null> => {
        try { await dbc.quoteSwap({ found, amountInRaw: tooMuch, sell: false }); return null } catch (e) { return namedByRefusal(e) }
    }
    let lastFigure: BN | null = null, boughtLast: BN | null = null
    while (!found.row.isMigrated && rounds < 12) {
        const left = new BN(found.quote.threshold * LAMPORTS_PER_SOL).sub(found.pool.poolState.quoteReserve)
        if (left.lten(0)) break
        const cap = new BN(40 * LAMPORTS_PER_SOL)
        let amountInRaw = BN.min(left, cap)
        let q
        try { q = await dbc.quoteSwap({ found, amountInRaw, sell: false }) } catch (e) {
            const best = namedByRefusal(e)
            if (!best) { console.log('       no amount is accepted any more'); break }
            amountInRaw = best
            q = await dbc.quoteSwap({ found, amountInRaw, sell: false })
        }
        lastFigure = null
        if (left.lt(cap)) {
            // the last stretch: twice what is left is asked for, as someone at the trade box would overshoot; the refusal
            // names the amount the curve still takes, and that amount is quoted and bought. Inside the fee ramp (10% → 0.90%
            // over 180 s) the figure of a few seconds ago can be "too large" when it is quoted — that refusal names the new one.
            let best = await whatIsLeft(left.muln(2))
            for (let attempt = 0; best && attempt < 4; attempt++) {
                try { q = await dbc.quoteSwap({ found, amountInRaw: best, sell: false }); amountInRaw = best; lastFigure = best; break }
                catch (e) { best = namedByRefusal(e) }
            }
        }
        const b = await dbc.swapIxs({ found, owner: trader.publicKey, amountInRaw, sell: false, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(found.quote.mint) })
        const r = await send(`buy ${sol(amountInRaw)} SOL (quote reserve ${sol(found.pool.poolState.quoteReserve)} of ${found.quote.threshold})`, { instructions: b.instructions, optional: b.optional, signer: trader, again: left.lt(cap) ? 6033 : undefined })
        if (!r) break
        rounds++
        if (r === 'again') continue   // the round is spent, nothing was bought: the next one quotes afresh
        boughtLast = lastFigure
        found = (await dbc.poolByMint(mint))!
        await new Promise(res => setTimeout(res, 1_200))
    }
    const progress = Number((found.pool.poolState as any).migrationProgress ?? -1)
    console.log(`       quote reserve ${sol(found.pool.poolState.quoteReserve)} SOL, migration_progress ${progress} (0 on the curve, 1 curve done, 3 pool created)`)
    ok(progress >= 1 && boughtLast !== null, 'the curve is complete (migration_progress ≥ 1) — by a last buy of the amount the app\'s refusal named as what is left', `${progress}; the last buy ${boughtLast ? sol(boughtLast) : '—'} SOL`)
    const vault1 = await tokens(vaultWsol)
    console.log(`       the vault gained ${sol(vault1.sub(vault0))} SOL of curve fees on the way`)

    console.log(`\n2. MIGRATE TO DAMM v2 — permissionless, as Meteora's keeper does it on mainnet\n${line()}`)
    const { DynamicBondingCurveClient } = await import('@meteora-ag/dynamic-bonding-curve-sdk')
    const dbcClient = new DynamicBondingCurveClient(conn, 'confirmed')
    const dammConfig = new PublicKey(process.env.NEXT_PUBLIC_DAMM_MIGRATION_CONFIG || 'A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck')
    // the DBC pool authority lends the rent of the DAMM pool and the positions ("flash rent", repaid by the payer in
    // the same instruction); on mainnet Meteora keeps it funded (68.8 SOL, copied into the snapshot). A rehearsal on
    // an older snapshot funds it here.
    const poolAuthority = burn.dbcPoolAuthority()
    if ((await lamports(poolAuthority)) < LAMPORTS_PER_SOL) {
        await send('fund the DBC pool authority with 2 SOL for the flash rent (mainnet: Meteora funds it)', { instructions: [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: poolAuthority, lamports: 2 * LAMPORTS_PER_SOL })] })
    }
    // (The "migration metadata" of older program versions is deprecated: `migration_damm_v2_create_metadata` is a
    // no-op in the current program and `migration_damm_v2` ignores the account — read in its source.)
    if (!(await damm.dammPoolOf(found))) {
        const mig = await dbcClient.migration.migrateToDammV2({ payer: payer.publicKey, pool: found.address, dammConfig })
        // buildTx sets its own compute limit; the SDK's budget instruction would be a duplicate
        const ixs = mig.transaction.instructions.filter(ix => !ix.programId.equals(ComputeBudgetProgram.programId))
        const r = await send('migration_damm_v2', { instructions: ixs, extraSigners: [mig.firstPositionNftKeypair, mig.secondPositionNftKeypair] })
        ok(!!r, 'the migration landed (the DAMM v2 pool and two locked positions created)')
    } else skip('the pool is migrated already — a second run of this phase')
    found = (await dbc.poolByMint(mint))!
    ok(found.row.isMigrated, 'the virtual pool is marked migrated (is_migrated = 1, migration_progress 3)')
    const dp = await damm.dammPoolOf(found)
    ok(!!dp, 'dammPoolOf finds the DAMM v2 pool at the derived address', dp?.address.toBase58())
    if (!dp) process.exit(1)
    state.graduate = { dammPool: dp.address.toBase58() }
    save()

    console.log(`\n3. TRADES IN THE MIGRATED POOL, THROUGH quoteDammSwap + dammSwapIxs (our LP claim, the recording, the touch, record_position once)\n${line()}`)
    const vault2 = await tokens(vaultWsol)
    const stats2 = burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)!
    // the fee wallet's WSOL account (the trade phase created it, checklist step 8a) is the referral of
    // these DAMM trades too — the first DAMM trades of any run that carry one; measured, not asserted:
    // the fine print says every pool trade pays the referral 20% of Meteora's share
    const feeWsolDamm = getAssociatedTokenAddressSync(burn.WSOL_MINT, feeWallet, true, TOKEN_PROGRAM_ID)
    const referralDamm0 = await tokens(feeWsolDamm)
    for (const amount of [1, 2]) {
        const amountInRaw = new BN(amount * LAMPORTS_PER_SOL)
        const q = await damm.quoteDammSwap({ damm: dp, quote: found.quote, amountInRaw, sell: false })
        const b = await damm.dammSwapIxs({ found, damm: dp, owner: trader.publicKey, amountInRaw, sell: false, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(found.quote.mint) })
        console.log(`       optional riders: ${b.optional.map(o => o.kind).join(', ')}`)
        const r = await send(`DAMM buy ${amount} SOL (app fee ${q.appFee} SOL)`, { instructions: b.instructions, optional: b.optional, signer: trader })
        if (r) ok(r.built.stripped.length === 0, 'every rider landed', r.built.stripped.map(s => s.kind).join('+'))
        await new Promise(res => setTimeout(res, 1_200))
    }
    const vault3 = await tokens(vaultWsol)
    const stats3 = burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)!
    ok(stats3.claimedLpSol.gt(stats2.claimedLpSol) && vault3.sub(vault2).eq(stats3.claimedLpSol.sub(stats2.claimedLpSol)), 'our locked position\'s LP fee was claimed into the vault and counted exactly', `+${sol(vault3.sub(vault2))} SOL, claimed_lp_sol ${stats3.claimedLpSol}`)
    console.log(`       Meteora's DAMM v2 referral into the fee wallet's WSOL account over the two buys: +${sol((await tokens(feeWsolDamm)).sub(referralDamm0))} WSOL (3 SOL of volume at 0.9%: 20% of the 20% protocol share would be 0.00108 SOL) — a measurement, not a check`)
    const ourPos = await damm.ourPositionFromRegistry(found)
    ok(!!ourPos, 'the registry\'s row carries our position (record_position landed)', ourPos?.toBase58())
    const rows = await reg.registeredPools(new PublicKey(QUOTES.SOL.config), conn)
    const row = rows?.find(r => r.pool.equals(found.address))
    ok(!!row && row.dammPosition !== null && row.positionLocked.gtn(0), 'the cold row: a DAMM position with permanently locked liquidity', row ? `locked ${row.positionLocked}` : 'no row')
    const trending = await reg.trending(10, Math.floor(Date.now() / 1000), conn)
    const inRamp = !!row && Math.floor(Date.now() / 1000) < row.activationPoint + reg.RAMP_SECONDS
    if (inRamp) ok(trending.length === 1 && !!row?.meter && row.meter.feeSeen.gtn(0), 'the migrated pool is listed and its DAMM fee seen (inside its first 180 s: no score yet, by design)', `fee seen ${row?.meter?.feeSeen}`)
    else ok(trending.length === 1 && trending[0].score.gtn(0), 'the migrated pool keeps its trend (touched with the DAMM pool)', trending[0] ? `score ${trending[0].score}` : 'none')

    console.log(`\n4. THE CREATOR CLAIMS HIS LP FEE, AS THE CLAIM PANEL DOES\n${line()}`)
    const lp = await damm.lpPositionsOf(payer.publicKey, found, dp)
    console.log(`       positions found via ${lp.source}: ${lp.positions.length}`)
    ok(lp.positions.length >= 1, 'the creator\'s locked position is found')
    const claimable = lp.positions.filter(damm.hasLpFee)
    if (claimable.length) {
        const c = await damm.creatorLpClaimIxs(payer.publicKey, claimable[0] as any)
        const want = claimable[0].quoteFeeRaw
        const baseMint = found.pool.poolState.baseMint
        const baseAccount = getAssociatedTokenAddressSync(baseMint, payer.publicKey, false, (await conn.getAccountInfo(baseMint))!.owner)
        const before = await lamports(payer.publicKey), rentBefore = await lamports(baseAccount)
        const r = await send('creator LP claim', { instructions: c.instructions, optional: c.optional })
        const got = (await lamports(payer.publicKey)) - before, rent = (await lamports(baseAccount)) - rentBefore
        ok(!!r && want.gtn(0) && got + rent <= want.toNumber() && got + rent >= want.toNumber() - 30_000, 'the creator\'s LP claim landed and paid the position\'s own figure in SOL (the quote fee the panel showed, less the network fee)', `+${sol(got)} SOL net of fees${rent ? ` and ${sol(rent)} SOL of rent for his token account` : ''}; the position showed ${sol(want)} SOL`)
    } else skip('the creator\'s position shows no claimable LP fee after the two trades (the fee is on the quote side; see the figures above)')
}

// ============================================================================
if (phase === 'record') {
    // The burn needs 30 recorded minutes of the last 60. Trades record as they
    // happen; between them anyone may crank `record_price` alone, as here, once a
    // minute — and what a `record_price` costs is measured as the history and the
    // ring fill up.
    const target = Number(process.argv[3] ?? 30)
    console.log(`\n1. RECORD UNTIL ${target} OF THE LAST 60 MINUTES ARE COVERED\n${line()}`)
    const cu: number[] = []
    for (let i = 0; i < 70; i++) {
        const s = await burn.burnState(conn)
        const have = s?.history ? s.history.coverage - 1 : 0   // minus the one the app counts for the transaction at hand
        if (have >= target) break
        const r = await send(`record_price (${have} covered)`, { instructions: [burn.recordPriceIx()!] })
        if (r) cu.push(r.built.unitsConsumed)
        const stats = burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)!
        const shown = burn.rampTouch(stats.allowance, burn.decodePriceHistory((await conn.getAccountInfo(a.history))!.data)!, Math.floor(Date.now() / 1000)).elapsed
        console.log(`       clock: open since ${stats.allowance.rampOpenSince || '—'}, shows ${shown} s, flags sol ${stats.allowance.vaultSolFunded} usdc ${stats.allowance.vaultUsdcFunded}, discount ${burn.rampDiscountBps(shown)} bps`)
        await new Promise(res => setTimeout(res, 61_000))
    }
    const s = await burn.burnState(conn)
    ok(!!s?.history && s.history.coverage - 1 >= target, `${target} minutes covered`, `${(s?.history?.coverage ?? 1) - 1}`)
    if (cu.length) ok(Math.max(...cu) < 60_000, `record_price stays cheap as the history fills (max ${Math.max(...cu).toLocaleString('en-US')} CU of 200,000)`, `${cu.join(', ')}`)
    else skip('the hour was covered when the phase began: no record_price was sent, so its cost was not measured')
}

// ============================================================================
if (phase === 'usdc') {
    if (!trader) { console.error('trader.json missing'); process.exit(2) }
    const USDC = burn.USDC_MINT
    const payerUsdc = getAssociatedTokenAddressSync(USDC, payer.publicKey, false, TOKEN_PROGRAM_ID)
    const traderUsdc = getAssociatedTokenAddressSync(USDC, trader.publicKey, false, TOKEN_PROGRAM_ID)
    const feeUsdc = getAssociatedTokenAddressSync(USDC, feeWallet, true, TOKEN_PROGRAM_ID)
    console.log(`\n1. THE TRADER GETS 50,000 USDC FROM THE PAYER'S HOLDING\n${line()}`)
    if ((await tokens(traderUsdc)).isZero()) {
        await send('50,000 USDC to the trader', { instructions: [
            createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, traderUsdc, trader.publicKey, USDC, TOKEN_PROGRAM_ID),
            createTransferInstruction(payerUsdc, traderUsdc, payer.publicKey, 50_000n * 1_000_000n, [], TOKEN_PROGRAM_ID),
        ] })
    }
    ok((await tokens(traderUsdc)).gte(new BN(50_000_000_000)), 'the trader holds USDC', `${(await tokens(traderUsdc)).toNumber() / 1e6} USDC`)

    console.log(`\n2. LAUNCH A TOKEN AGAINST USDC\n${line()}`)
    let mintKp: Keypair
    if (state.usdc?.mintSecret) { mintKp = Keypair.fromSecretKey(new Uint8Array(state.usdc.mintSecret)); skip('the USDC token was launched by an earlier run of this phase') }
    else {
        mintKp = Keypair.generate()
        const built = await dbc.launchIxs({ name: 'Rehearsal Dollar', symbol: 'REHU', uri: 'https://arweave.net/rehearsal-dollar-placeholder-document', creator: payer.publicKey, baseMint: mintKp.publicKey, quote: 'USDC' })
        const vaultBefore = await tokens(vaultWsol)
        const r = await send('launch (USDC)', { instructions: built.instructions, optional: built.optional, extraSigners: [mintKp] })
        ok(!!r && r.built.stripped.length === 0, 'the USDC launch landed with every rider', r?.built.stripped.map(s => s.kind).join('+'))
        const fee = (await tokens(vaultWsol)).sub(vaultBefore)
        ok(fee.eq(new BN(45_000_000)), 'the creation fee is charged in SOL on the USDC config too and claimed into the vault\'s WSOL account', `+${sol(fee)} SOL`)
        state.usdc = { mint: mintKp.publicKey.toBase58(), mintSecret: Array.from(mintKp.secretKey) }
        save()
    }
    const found = (await dbc.poolByMint(mintKp.publicKey))!
    ok(found.quote.key === 'USDC', 'poolByMint finds it under the USDC config')
    const regn = await reg.poolRegistration(found.address, new PublicKey(QUOTES.USDC.config))
    ok(!!regn && regn.kind === 'registered', 'registered in the USDC index (chunk 0 was opened at init)', regn?.kind)

    console.log(`\n3. TRADES IN USDC — the app fee skipped while the fee wallet has no USDC account, paid once it has one\n${line()}`)
    const vaultUsdc0 = await tokens(vaultUsdc)
    const stats0 = burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)!
    dbc.forgetFeeAccounts()
    const feeAccountBefore = await dbc.appFeeAccount(USDC)
    ok(feeAccountBefore === null, 'appFeeAccount: the fee wallet has no USDC account yet → no fee account (the fee is skipped, the box says so)')
    {
        const amountInRaw = new BN(100_000_000)   // 100 USDC
        const q = await dbc.quoteSwap({ found, amountInRaw, sell: false })
        const b = await dbc.swapIxs({ found, owner: trader.publicKey, amountInRaw, sell: false, minimumAmountOut: q.minimumAmountOut, referral: feeAccountBefore })
        const r = await send(`buy 100 USDC without a fee account (app fee ${q.appFee} USDC shown as skipped)`, { instructions: b.instructions, optional: b.optional, signer: trader })
        // No fee transfer (no fee account yet) → the reward refuses with NoFeeTransfer and the guard strips it —
        // a trade without the app fee earns no rebate, by design; claim, record and touch must ride
        ok(!!r && r.built.stripped.every(o => o.kind === 'reward' || o.kind === 'rewardAccount'), 'the first USDC trade landed with claim, record and touch', r ? r.built.stripped.map(o => o.kind).join('+') || 'nothing stripped' : '')
        ok(!!r && r.built.stripped.some(o => o.kind === 'reward'), 'and without the fee transfer the reward was stripped: no fee, no rebate')
        const qNoFee = await dbc.quoteSwap({ found, amountInRaw, sell: false })
        const bNoFee = await dbc.swapIxs({ found, owner: trader.publicKey, amountInRaw, sell: false, minimumAmountOut: qNoFee.minimumAmountOut, referral: feeAccountBefore })
        const rNoFee = await send('the same fee-less trade with the reward MANDATORY (must fail)', { instructions: bNoFee.instructions, signer: trader, expectError: 7_018 })
        if (rNoFee === 'refused') remark('refused with NoFeeTransfer (7018): the guard stripped the reward for exactly this')
        ok((await conn.getAccountInfo(feeUsdc)) === null, 'no fee was paid and no fee account was created')
    }
    // the launch checklist, step 0: the fee wallet's USDC account exists before launch
    await send('create the fee wallet\'s USDC account (launch checklist, step 0)', { instructions: [createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, feeUsdc, feeWallet, USDC, TOKEN_PROGRAM_ID)] })
    dbc.forgetFeeAccounts()
    const feeAccount = await dbc.appFeeAccount(USDC)
    ok(!!feeAccount && feeAccount.equals(feeUsdc), 'appFeeAccount finds it now')
    for (const usd of [500, 1_000]) {
        const amountInRaw = new BN(usd * 1_000_000)
        const q = await dbc.quoteSwap({ found, amountInRaw, sell: false })
        const b = await dbc.swapIxs({ found, owner: trader.publicKey, amountInRaw, sell: false, minimumAmountOut: q.minimumAmountOut, referral: feeAccount })
        const fee0 = await tokens(feeUsdc)
        const r = await send(`buy ${usd} USDC (app fee ${q.appFee} USDC)`, { instructions: b.instructions, optional: b.optional, signer: trader })
        if (r) ok(!r.built.stripped.some(o => o.kind === 'reward'), 'with the USDC fee paid, the reward rides (a USDC fee is a fee in the trade\'s currency; it pays nothing in a thin hour and lands)', r.built.stripped.map(o => o.kind).join('+') || 'nothing stripped')
        // the fee account is also the swap's referral: Meteora's host share of the trading fee (20% of its
        // 20%) lands there on top of the app fee — 0.036% of volume; at the ramp's 10% it is 0.4% for a
        // moment
        if (r) { const got = (await tokens(feeUsdc)).sub(fee0); ok(got.gte(q.appFeeRaw) && got.lt(q.appFeeRaw.add(amountInRaw.divn(100))), 'the app fee arrived in USDC, plus Meteora\'s referral share', `+${got.toNumber() / 1e6} USDC = ${q.appFee} app fee + ${got.sub(q.appFeeRaw).toNumber() / 1e6} referral`) }
        await new Promise(res => setTimeout(res, 1_200))
    }
    {
        const traderToken = getAssociatedTokenAddressSync(mintKp.publicKey, trader.publicKey, false, TOKEN_PROGRAM_ID)
        const amountInRaw = (await tokens(traderToken)).divn(5)
        const q = await dbc.quoteSwap({ found, amountInRaw, sell: true })
        const b = await dbc.swapIxs({ found, owner: trader.publicKey, amountInRaw, sell: true, minimumAmountOut: q.minimumAmountOut, referral: feeAccount })
        const before = await tokens(traderUsdc)
        const r = await send(`sell a fifth (you keep ≥ ${q.minNetOut} USDC)`, { instructions: b.instructions, optional: b.optional, signer: trader })
        if (r) ok(q.minNetOut != null && q.minNetOut > 0 && (await tokens(traderUsdc)).sub(before).gte(new BN(Math.floor(q.minNetOut * 1e6))), 'the sell\'s quote names a guaranteed net, and the sell paid at least that in USDC', `+${(await tokens(traderUsdc)).sub(before).toNumber() / 1e6} USDC, min net ${q.minNetOut}`)
    }
    const vaultUsdc1 = await tokens(vaultUsdc)
    const stats1 = burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)!
    ok(vaultUsdc1.gt(vaultUsdc0) && stats1.claimedCurveUsdc.sub(stats0.claimedCurveUsdc).eq(vaultUsdc1.sub(vaultUsdc0)), 'the USDC curve fees were claimed into the vault\'s USDC account and counted exactly', `+${vaultUsdc1.sub(vaultUsdc0).toNumber() / 1e6} USDC, claimed_curve_usdc ${stats1.claimedCurveUsdc}`)
    ok(stats1.totalSolClaimed.eq(stats0.totalSolClaimed), 'the lamport counter did not move on USDC claims (two counters, never added)', '')
    const newly = await reg.newlyLaunched(10, conn)
    ok(newly.length === 2 && newly[0].pool.equals(found.address), '"New Token" lists both tokens, the USDC one first', `${newly.length}`)
    const s = await burn.burnState(conn)
    ok(!!s && s.waitingUsdcRaw.eq(vaultUsdc1), 'burnState shows the USDC waiting', s ? `${s.waitingUsdcRaw.toNumber() / 1e6} USDC` : 'null')
    if (s && (s.history?.coverage ?? 0) < 30) {
        const nippinOf = getAssociatedTokenAddressSync(burn.NIPPIN_MINT, payer.publicKey, false, TOKEN_2022_PROGRAM_ID)
        const thin = burn.burnQuotedIxs({ caller: payer.publicKey, callerNippinAccount: nippinOf, callerQuoteAccount: burn.ataOf(payer.publicKey, burn.WSOL_MINT, TOKEN_PROGRAM_ID), spend: burn.MIN_BURN_LAMPORTS, maxDelivery: new BN('1000000000000'), state: s })
        await send(`a burn of ${sol(burn.MIN_BURN_LAMPORTS)} SOL while ${s.history?.coverage ?? 0} of the last 60 minutes carry a price (the program opens at 30)`, { instructions: thin, expectError: burn.BURN_ERROR_CODES.burnHistoryThinError })
    } else skip('the hour is covered already (this phase run again after the record phase): the refusal of a burn in a thin hour was not asked for')
}

// ============================================================================
if (phase === 'burn') {
    const nippinOf = getAssociatedTokenAddressSync(burn.NIPPIN_MINT, payer.publicKey, false, TOKEN_2022_PROGRAM_ID)
    const supplyOf = async () => new BN((await conn.getTokenSupply(burn.NIPPIN_MINT)).value.amount)

    console.log(`\n1. THE STATE THE PANEL SHOWS\n${line()}`)
    let s = (await burn.burnState(conn))!
    const status = (await import('../lib/burnStatus.ts')).burnStatus(s, false)
    console.log(`       ${sol(s.waitingRaw)} SOL and ${s.waitingUsdcRaw.toNumber() / 1e6} USDC waiting; coverage ${s.history?.coverage}; ramp ${s.ramp ? `${s.ramp.discountBps} bps, elapsed ${s.ramp.elapsed} s, running ${s.ramp.burnableNow}` : '-'}; status ${JSON.stringify(status)}`)
    ok((s.history?.coverage ?? 0) >= 30, 'the hour is covered (run the record phase first)', `${s.history?.coverage}`)
    ok(!!s.ramp && s.ramp.burnableNow, 'the ramp\'s clock is running (covered hour, allowance open, funded vault)')
    const maxSol = burn.maxNow('sol', s)
    console.log(`       max now (SOL side): ${sol(maxSol)} SOL`)

    console.log(`\n2. A SOL BURN THROUGH burnQuotedIxs, AS THE PANEL BUILDS IT\n${line()}`)
    const spend = BN.min(maxSol, new BN(50_000_000))
    const p = burn.pricingInputs(s)!
    const priced = burn.floorForSpend('sol', spend, p)!
    const cap = burn.withSlippage(priced.floor, 1)
    console.log(`       spend ${sol(spend)} SOL → floor ${priced.floor.toNumber() / 1e6} NIPPIN at ${priced.bps} bps, cap ${cap.toNumber() / 1e6}`)
    const before = { sol: await lamports(payer.publicKey), nippin: await tokens(nippinOf), vault: await tokens(vaultWsol), supply: await supplyOf(), stats: burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)! }
    const ixs = burn.burnQuotedIxs({ caller: payer.publicKey, callerNippinAccount: nippinOf, callerQuoteAccount: burn.ataOf(payer.publicKey, burn.WSOL_MINT, TOKEN_PROGRAM_ID), spend, maxDelivery: cap, state: s })
    const r = await send(`burn for ${sol(spend)} SOL`, { instructions: ixs })
    ok(!!r, 'the burn landed')
    if (r) {
        const ev = await eventOf(r.signature, 'Burned')
        const after = { sol: await lamports(payer.publicKey), nippin: await tokens(nippinOf), vault: await tokens(vaultWsol), supply: await supplyOf(), stats: burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)! }
        const delivered = before.nippin.sub(after.nippin)
        ok(!!ev && ev.spend.eq(spend) && ev.nippinBurned.eq(delivered), 'the Burned event names the spend and the NIPPIN burned', ev ? `${ev.nippinBurned.toNumber() / 1e6} NIPPIN for ${sol(ev.spend)} SOL at ${ev.discountBps} bps` : 'no event')
        const burnUnix = (await conn.getBlockTime(r.slot)) ?? 0
        const openSince = before.stats.allowance.rampOpenSince
        const elapsedAtBurn = openSince === 0 ? 0 : Math.min(Math.max(burnUnix - openSince, 0), burn.RAMP_FULL_SECONDS)   // a closed clock starts at the burn itself
        ok(!!ev && burnUnix > 0 && ev.discountBps === burn.rampDiscountBps(elapsedAtBurn), 'the program\'s discount is the ramp\'s at the burn\'s own clock, to the basis point (100 bps a minute in the first five minutes)', ev ? `program ${ev.discountBps} bps at ${elapsedAtBurn} s; the panel had quoted ${priced.bps} bps at ${s.ramp?.elapsed} s` : '')
        // the clock runs on between the quote and the send (100 bps a minute), so the program may take FEWER NIPPIN than the
        // panel's floor — never more than the cap; what it takes is the app's own formula at the program's discount, exactly
        const atProgram = ev ? burn.floorForSpend('sol', spend, { ...p, discountBps: ev.discountBps }) : null
        ok(delivered.lte(cap) && !!atProgram && delivered.eq(atProgram.floor), 'the NIPPIN delivered is the app\'s floor at the program\'s discount, under the cap (the clock ran on between quote and send)', `${delivered.toNumber() / 1e6} delivered, floor at ${ev?.discountBps ?? '?'} bps ${atProgram ? atProgram.floor.toNumber() / 1e6 : '?'}, cap ${cap.toNumber() / 1e6}`)
        ok(before.vault.sub(after.vault).eq(spend), 'the vault paid exactly the spend', `-${sol(before.vault.sub(after.vault))} SOL`)
        ok(after.sol - before.sol >= spend.toNumber() - 30_000, 'the caller received plain SOL (the WSOL account closed behind the payout)', `+${sol(after.sol - before.sol)} SOL net of fees`)
        ok((await conn.getAccountInfo(burn.ataOf(payer.publicKey, burn.WSOL_MINT, TOKEN_PROGRAM_ID))) === null, 'the caller\'s WSOL account is gone')
        ok(before.supply.sub(after.supply).eq(delivered), 'the NIPPIN supply fell by exactly what was burned')
        const st = after.stats
        ok(st.burnCountSol.sub(before.stats.burnCountSol).eqn(1) && st.burnPaidSol.sub(before.stats.burnPaidSol).eq(spend) && st.burnNippinSol.sub(before.stats.burnNippinSol).eq(delivered) && st.totalNippinBurned.sub(before.stats.totalNippinBurned).eq(delivered), 'Stats counted the burn')
        ok(st.allowance.rampOpenSince === 0 || st.allowance.rampOpenSince === burnUnix, 'the ramp\'s clock was reset by the burn (closed, or restarted exactly at the burn\'s own clock when a burn is still possible)', `open since ${st.allowance.rampOpenSince}, burn at ${burnUnix}`)
        const solLeft = after.vault.gte(burn.MIN_BURN_LAMPORTS)
        ok(st.allowance.vaultSolFunded === solLeft, 'the vault\'s SOL flag after the payout follows what is left', `sol flag ${st.allowance.vaultSolFunded}, left ${sol(after.vault)} SOL / ${(await tokens(vaultUsdc)).toNumber() / 1e6} USDC (usdc flag ${st.allowance.vaultUsdcFunded})`)
        ok(burn.allowancePaid(st.allowance).eq(spend), 'the hourly allowance booked exactly the spend', `${sol(burn.allowancePaid(st.allowance))}`)
    }

    console.log(`\n3. RIGHT AFTER: THE CLOCK IS AT ZERO, A BURN PAST THE ALLOWANCE IS REFUSED\n${line()}`)
    s = (await burn.burnState(conn))!
    ok(!!s.ramp && s.ramp.elapsed <= 60, 'the panel counts from the reset again: under a minute on its clock', `${s.ramp?.elapsed} s → ${s.ramp?.discountBps} bps`)
    const left = burn.maxNow('sol', s)
    console.log(`       max now: ${sol(left)} SOL`)
    {
        const tooMuch = left.add(new BN(10_000_000))
        const p2 = burn.pricingInputs(s)!
        const pr = burn.floorForSpend('sol', tooMuch, p2)
        if (pr) {
            const ixs2 = burn.burnQuotedIxs({ caller: payer.publicKey, callerNippinAccount: nippinOf, callerQuoteAccount: burn.ataOf(payer.publicKey, burn.WSOL_MINT, TOKEN_PROGRAM_ID), spend: tooMuch, maxDelivery: burn.withSlippage(pr.floor, 1), state: s })
            await send(`burn for ${sol(tooMuch)} SOL, past max now`, { instructions: ixs2, expectError: tooMuch.gt(s.waitingRaw) ? burn.BURN_ERROR_CODES.burnSpendOutOfRange : burn.BURN_ERROR_CODES.burnAllowanceExhausted })
        } else skip('no floor for an amount past max now — the panel would not offer it, the refusal was not asked for')
    }

    console.log(`\n4. A USDC BURN THROUGH burnUsdcIxs\n${line()}`)
    s = (await burn.burnState(conn))!
    const maxUsdc = burn.maxNow('usdc', s)
    console.log(`       ${s.waitingUsdcRaw.toNumber() / 1e6} USDC waiting, max now ${maxUsdc.toNumber() / 1e6} USDC`)
    if (maxUsdc.gte(burn.MIN_BURN_USDC)) {
        const spendU = BN.min(maxUsdc, new BN(5_000_000))
        const pU = burn.pricingInputs(s)!
        const pricedU = burn.floorForSpend('usdc', spendU, pU)!
        const usdcOf = getAssociatedTokenAddressSync(burn.USDC_MINT, payer.publicKey, false, TOKEN_PROGRAM_ID)
        const b0 = { usdc: await tokens(usdcOf), nippin: await tokens(nippinOf), vault: await tokens(vaultUsdc), stats: burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)! }
        const ixsU = burn.burnUsdcIxs({ caller: payer.publicKey, callerNippinAccount: nippinOf, callerUsdcAccount: usdcOf, spend: spendU, maxDelivery: burn.withSlippage(pricedU.floor, 1), state: s })
        const rU = await send(`burn for ${spendU.toNumber() / 1e6} USDC (= ${sol(pricedU.lamports)} SOL at the reference)`, { instructions: ixsU })
        ok(!!rU, 'the USDC burn landed')
        if (rU) {
            const ev = await eventOf(rU.signature, 'Burned')
            const b1 = { usdc: await tokens(usdcOf), nippin: await tokens(nippinOf), vault: await tokens(vaultUsdc), stats: burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)! }
            ok(!!ev && ev.quoteMint.equals(burn.USDC_MINT) && ev.spend.eq(spendU), 'the Burned event names USDC and the spend', ev ? `${ev.nippinBurned.toNumber() / 1e6} NIPPIN at ${ev.discountBps} bps` : 'no event')
            const deliveredU = b0.nippin.sub(b1.nippin)
            const atProgramU = ev ? burn.floorForSpend('usdc', spendU, { ...pU, discountBps: ev.discountBps }) : null
            ok(!!ev && ev.nippinBurned.eq(deliveredU) && !!atProgramU && deliveredU.eq(atProgramU.floor) && deliveredU.lte(burn.withSlippage(pricedU.floor, 1)), 'the NIPPIN the USDC burn took is what the event names: the app\'s floor at the program\'s discount, under the cap', `${deliveredU.toNumber() / 1e6} delivered, floor at ${ev?.discountBps ?? '?'} bps ${atProgramU ? atProgramU.floor.toNumber() / 1e6 : '—'}`)
            ok(b1.usdc.sub(b0.usdc).eq(spendU) && b0.vault.sub(b1.vault).eq(spendU), 'the caller received the USDC, the vault paid it')
            ok(b1.stats.burnCountUsdc.sub(b0.stats.burnCountUsdc).eqn(1) && b1.stats.burnPaidUsdc.sub(b0.stats.burnPaidUsdc).eq(spendU), 'Stats counted it on the USDC side')
            ok(burn.allowancePaid(b1.stats.allowance).sub(burn.allowancePaid(b0.stats.allowance)).eq(pricedU.lamports), 'the shared allowance booked the SOL equivalent', `${sol(pricedU.lamports)} SOL`)
            const unixU = (await conn.getBlockTime(rU.slot)) ?? 0
            const openU = b0.stats.allowance.rampOpenSince
            const elapsedU = openU === 0 ? 0 : Math.min(Math.max(unixU - openU, 0), burn.RAMP_FULL_SECONDS)
            ok(!!ev && unixU > 0 && elapsedU <= 60 && ev.discountBps === burn.rampDiscountBps(elapsedU), 'one clock for both currencies: the USDC burn gets the ramp\'s discount at the seconds since the SOL burn reset it, to the basis point', `${ev?.discountBps} bps at ${elapsedU} s`)
        }
    } else skip('less than a minimum USDC burn fits the allowance right now — the SOL burn used it; the USDC burn did not run')
}

// ============================================================================
if (phase === 'stars') {
    const nippinOf = getAssociatedTokenAddressSync(burn.NIPPIN_MINT, payer.publicKey, false, TOKEN_2022_PROGRAM_ID)
    const mint = new PublicKey(state.launch.mint)
    console.log(`\n1. STARS PAID IN NIPPIN, THROUGH starIx + the app fee\n${line()}`)
    const s = (await burn.burnState(conn))!
    const p = burn.pricingInputs(s)!
    const cost = burn.starCost(3, p)!
    console.log(`       3 stars cost ${cost.cost.toNumber() / 1e6} NIPPIN (${cost.one.toNumber() / 1e6} each, $10 at the pool's hour)`)
    const before = { nippin: await tokens(nippinOf), fee: await lamports(feeWallet), stats: burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)!, pot: await tokens(a.pot) }
    const ix = burn.starIx({ buyer: payer.publicKey, buyerNippinAccount: nippinOf, mint, stars: 3, maxNippin: burn.withSlippage(cost.cost, 1) })!
    // the stars' value in lamports as the program sees it: one star through the hour's reference mark (rounded up),
    // times the stars — that is the weight it writes; the app fee as the star box charges it, on the value of all three
    const weightLamports = burn.usdcLamportsFor(burn.STAR_PRICE_USDC, p)!.muln(3)
    const valueLamports = burn.usdcLamportsFor(burn.STAR_PRICE_USDC.muln(3), p)!
    const feeIxs = dbc.appFeeIxs(payer.publicKey, QUOTES.SOL, dbc.appFeeOn(valueLamports), null)
    const r = await send('3 stars', { instructions: [ix, ...feeIxs] })
    ok(!!r, 'the star purchase landed')
    if (r) {
        const after = { nippin: await tokens(nippinOf), fee: await lamports(feeWallet), stats: burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)!, pot: await tokens(a.pot) }
        const paid = before.nippin.sub(after.nippin)
        ok(paid.eq(cost.cost), 'exactly the quoted NIPPIN left the buyer', `${paid.toNumber() / 1e6}`)
        // Into the pot, not the furnace
        ok(after.pot.sub(before.pot).eq(paid), 'the NIPPIN went into the rewards pot', `pot +${after.pot.sub(before.pot).toNumber() / 1e6} NIPPIN`)
        ok(after.stats.starCount.sub(before.stats.starCount).eqn(3) && after.stats.starNippinPaid.sub(before.stats.starNippinPaid).eq(paid) && after.stats.totalNippinBurned.eq(before.stats.totalNippinBurned), 'Stats counted the stars and the NIPPIN into the pot; nothing burned')
        const starAcc = burn.decodeTokenStars((await conn.getAccountInfo(burn.starAddress(mint)!))!.data)!
        ok(starAcc.stars.eqn(3) && starAcc.score.eq(weightLamports) && starAcc.scoreUnix > 0, 'the star account carries the count and the weight (the stars\' lamports through the hour\'s mark) for Trending', `score ${starAcc.score} lamports at ${starAcc.scoreUnix}, expected ${weightLamports}`)
        ok(after.fee - before.fee === valueLamports.muln(45).divn(10_000).toNumber() && after.fee > before.fee, 'the app fee reached the fee wallet: 0.45% of the stars\' value, to the lamport', `+${sol(after.fee - before.fee)} SOL on ${sol(valueLamports)} SOL`)
        ok(starAcc.mint.equals(mint) && starAcc.lastStarUnix > 0, 'the star account names its token and the time of the purchase: the token page reads it at the address derived from the mint', `${starAcc.mint.toBase58()} at ${starAcc.lastStarUnix}`)
        const starred = await eventOf(r.signature, 'Starred')
        ok(!!starred && starred.mint.equals(mint) && starred.buyer.equals(payer.publicKey) && starred.stars.eqn(3) && starred.nippinPaid.eq(paid) && starred.totalStars.eqn(3), 'the Starred event names the token, the buyer, the three stars, the NIPPIN they cost and the token\'s total', starred ? `${starred.stars} stars for ${starred.nippinPaid.toNumber() / 1e6} NIPPIN, total ${starred.totalStars}` : 'no event')
    }
}

// ============================================================================
if (phase === 'rewards') {
    // A trade after the stars filled the pot — the rebate rider pays the trader half the pool
    // fee (0.45% of the trade) in NIPPIN out of the pot, in the same transaction.
    if (!state.launch || !trader) { console.error('run launch (and keep trader.json)'); process.exit(2) }
    const mint = new PublicKey(state.launch.mint)
    const found = (await dbc.poolByMint(mint))!
    // the launched token may have graduated by now (all ten phases): then the trade is a DAMM v2 swap and the
    // reward's launch pool is still the DBC pool — the program derives the DAMM pool from its mints
    const dp = found.row.isMigrated ? await damm.dammPoolOf(found) : null
    const venue = dp ? 'the migrated DAMM v2 pool' : 'the curve'
    const trade = async (owner: PublicKey, amountInRaw: BN) => {
        if (dp) {
            const q = await damm.quoteDammSwap({ damm: dp, quote: found.quote, amountInRaw, sell: false })
            const b = await damm.dammSwapIxs({ found, damm: dp, owner, amountInRaw, sell: false, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(found.quote.mint) })
            return { ...b, appFeeRaw: q.appFeeRaw, appFee: q.appFee }
        }
        const q = await dbc.quoteSwap({ found, amountInRaw, sell: false })
        const b = await dbc.swapIxs({ found, owner, amountInRaw, sell: false, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(found.quote.mint) })
        return { ...b, appFeeRaw: q.appFeeRaw, appFee: q.appFee }
    }
    console.log(`\n1. A BUY WITH THE REBATE RIDER (on ${venue})\n${line()}`)
    const s0 = (await burn.burnState(conn))!
    ok(!!s0.potRaw && s0.potRaw.gtn(0), 'the pot holds the stars\' NIPPIN', `${s0.pot} NIPPIN`)
    ok(burn.rebateOpen(s0), 'the light would be green: pot funded, pool priced, thirty minutes covered', `coverage ${s0.history?.coverage}`)
    const traderNippin = burn.ataOf(trader.publicKey, burn.NIPPIN_MINT, TOKEN_2022_PROGRAM_ID)
    const hadAccount = (await conn.getAccountInfo(traderNippin)) !== null
    const amountInRaw = new BN(1 * LAMPORTS_PER_SOL)
    const b = await trade(trader.publicKey, amountInRaw)
    const q = { appFeeRaw: b.appFeeRaw, appFee: b.appFee }
    // the idempotent account creation rides with every reward (a no-op when the account exists)
    ok(b.optional.some(o => o.kind === 'reward') && b.optional.some(o => o.kind === 'rewardAccount'), 'the trade carries the reward rider and the idempotent creation of the trader\'s NIPPIN account', `${b.optional.map(o => o.kind).join('+')}${hadAccount ? ' (the account exists: the creation is a no-op)' : ''}`)
    const expected = burn.rebateNippin(s0.historyRaw!, s0.history!.nowUnix, s0.poolQuoteRaw!, s0.poolNippinRaw!, q.appFeeRaw)
    const before = { nippin: hadAccount ? await tokens(traderNippin) : new BN(0), pot: await tokens(a.pot), stats: burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)! }
    const r = await send(`buy 1 SOL with the rebate (app fee ${q.appFee} SOL → ≈ ${expected ? expected.toNumber() / 1e6 : '?'} NIPPIN back)`, { instructions: b.instructions, optional: b.optional, signer: trader })
    ok(!!r, 'the trade landed')
    if (r) {
        ok(!r.built.stripped.some(o => o.kind === 'reward' || o.kind === 'rewardAccount'), 'the reward rider was not stripped', r.built.stripped.map(o => o.kind).join('+') || 'nothing stripped')
        const after = { nippin: await tokens(traderNippin), pot: await tokens(a.pot), stats: burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)! }
        const got = after.nippin.sub(before.nippin)
        const potOut = before.pot.sub(after.pot)
        ok(got.gtn(0) && got.eq(potOut), 'the trader received NIPPIN out of the pot', `+${got.toNumber() / 1e6} NIPPIN, pot −${potOut.toNumber() / 1e6}`)
        ok(!!expected && got.eq(expected), 'the rebate is the app fee\'s worth at the hour\'s highest NIPPIN price, as the mirror computes it — to the unit', `program ${got}, mirror ${expected}`)
        ok(after.stats.potRebateNippin.sub(before.stats.potRebateNippin).eq(got) && after.stats.rewardCount.sub(before.stats.rewardCount).eqn(1) && after.stats.lastRewardUnix > 0, 'Stats counted the rebate')
        const rewarded = await eventOf(r.signature, 'Rewarded')
        ok(!!rewarded && rewarded.nippin.eq(got) && rewarded.trader.equals(trader.publicKey) && rewarded.feeLamports.eq(q.appFeeRaw), 'the Rewarded event names the trader, the fee and the NIPPIN', rewarded ? JSON.stringify({ fee: rewarded.feeLamports.toString(), nippin: rewarded.nippin.toString() }) : 'no event')
    }
    const feeTransferOf = (ixs: TransactionInstruction[]) => ixs.findIndex(ix => ix.programId.equals(SystemProgram.programId) && ix.keys.length >= 2 && ix.keys[1].pubkey.equals(feeWallet) && ix.data.length === 12 && ix.data.readUInt32LE(0) === 2)
    console.log(`\n2. A SECOND REWARD IN ONE TRANSACTION IS REFUSED\n${line()}`)
    {
        const b2 = await trade(trader.publicKey, amountInRaw)
        const extra = burn.rewardTradeIx(trader.publicKey, found.address)!
        // two rewards, none optional: the program must refuse the whole transaction (RewardTwice, 7019)
        const r2 = await send('buy with TWO reward instructions (must fail)', { instructions: [...b2.instructions, extra], signer: trader, expectError: 7_019 })
        if (r2 === 'refused') remark('refused: one reward per transaction (RewardTwice)')
    }
    console.log(`\n3. A REWARD WITHOUT A TRADE IS REFUSED — THE SHOP IS SHUT\n${line()}`)
    {
        const lone = burn.rewardTradeIx(trader.publicKey, found.address)!
        const r3 = await send('a lone reward_trade (must fail)', { instructions: [lone], signer: trader, expectError: 7_022 })
        if (r3 === 'refused') remark('refused: no swap of a launch-pad token by this signer (NoTrade)')
        const shop = SystemProgram.transfer({ fromPubkey: trader.publicKey, toPubkey: feeWallet, lamports: 100_000_000 })
        const r4 = await send('a 0.1 SOL "fee" with no trade + reward_trade (must fail)', { instructions: [shop, burn.rewardTradeIx(trader.publicKey, found.address)!], signer: trader, expectError: 7_022 })
        if (r4 === 'refused') remark('refused: a fee transfer without a trade is no trade (NoTrade) — the pot is not a shop')
        // a FOREIGN launch pool named in a real trade: the swap and the fee are there, the launch_pool account is not a DBC pool of our configs
        const b5 = await trade(trader.publicKey, amountInRaw)
        const foreign = burn.rewardTradeIx(trader.publicKey, burn.PUMP_POOL)!
        const isReward = (ix: TransactionInstruction) => ix.programId.equals(foreign.programId) && ix.data.subarray(0, 8).equals(foreign.data.subarray(0, 8))
        const r5 = b5.instructions.filter(isReward).length === 1
            ? await send('a buy whose reward names the pump pool as the launch pool (must fail)', { instructions: b5.instructions.map(ix => isReward(ix) ? foreign : ix), signer: trader, expectError: 7_022 })
            : (ok(false, 'the app\'s trade carries one reward to replace'), null)
        if (r5 === 'refused') remark('refused: the launch pool must be a DBC pool of one of the two configs (NoTrade)')
    }
    console.log(`\n4. A TRADE WITHOUT THE FEE IS REFUSED, A FEE ABOVE THE CAP COUNTS AS THE CAP\n${line()}`)
    {
        const b6 = await trade(trader.publicKey, amountInRaw)
        const fi = feeTransferOf(b6.instructions)
        ok(fi >= 0, 'the trade carries the fee transfer to the fee wallet', `instruction ${fi}`)
        const noFee = b6.instructions.filter((_, i) => i !== fi)
        // the reward is not optional here: the program must refuse (NoFeeTransfer, 7018)
        const r6 = await send('the swap with its fee transfer removed + reward_trade (must fail)', { instructions: noFee, signer: trader, expectError: 7_018 })
        if (r6 === 'refused') remark('refused: a trade without the app fee earns no rebate (NoFeeTransfer)')
        // the fee tenfold: the rebate stays the cap's worth (0.45% of the trade)
        const b7 = await trade(trader.publicKey, amountInRaw)
        const q7 = { appFeeRaw: b7.appFeeRaw, appFee: b7.appFee }
        const fi7 = feeTransferOf(b7.instructions)
        const tenfold = SystemProgram.transfer({ fromPubkey: trader.publicKey, toPubkey: feeWallet, lamports: q7.appFeeRaw.muln(10).toNumber() })
        const ixs7 = b7.instructions.map((ix, i) => i === fi7 ? tenfold : ix)
        const s7 = (await burn.burnState(conn))!
        const capWorth = burn.rebateNippin(s7.historyRaw!, s7.history!.nowUnix, s7.poolQuoteRaw!, s7.poolNippinRaw!, q7.appFeeRaw)!
        const before7 = { nippin: await tokens(traderNippin), fee: await lamports(feeWallet) }
        const r7 = await send(`buy 1 SOL paying TEN times the app fee (${q7.appFee} × 10 SOL)`, { instructions: ixs7, optional: b7.optional, signer: trader })
        if (r7) {
            const got7 = (await tokens(traderNippin)).sub(before7.nippin)
            ok(got7.gtn(0) && got7.eq(capWorth), 'the rebate is the cap\'s worth — 0.45% of the trade, not of the transfer — to the unit', `program ${got7}, cap's worth ${capWorth}`)
            ok((await lamports(feeWallet)) - before7.fee === q7.appFeeRaw.muln(10).toNumber(), 'the fee wallet received the whole tenfold transfer all the same')
            const ev7 = await eventOf(r7.signature, 'Rewarded')
            ok(!!ev7 && ev7.feeLamports.eq(q7.appFeeRaw), 'the event carries the COUNTED fee: the cap', ev7 ? `fee ${ev7.feeLamports}` : 'no event')
        }
    }
    console.log(`\n5. THE HOSTILE WRAPPER: reward_trade BY CPI IS REFUSED\n${line()}`)
    {
        const wrapper = process.env.REHEARSAL_WRAPPER ? new PublicKey(process.env.REHEARSAL_WRAPPER) : null
        if (!wrapper) {
            console.log(`       REHEARSAL_WRAPPER not set: the wrapper program (rehearsal/attack-wrapper) is not deployed on this validator — its ${WRAPPER_CHECKS} checks are left out`)
        } else {
            const b8 = await trade(trader.publicKey, amountInRaw)
            const rewardIdx = b8.optional.find(o => o.kind === 'reward')!.index
            const reward = b8.instructions[rewardIdx]
            // the wrapper forwards reward_trade's accounts and calls it N times by CPI — a real trade and a real fee are in the transaction;
            // `n` is the wrapper's LAST data byte, so the harness can send a bare `[n]` or the reward's own discriminator in front
            const wrap = (n: number, disguised = false) => new TransactionInstruction({ programId: wrapper, keys: [{ pubkey: a.program, isSigner: false, isWritable: false }, ...reward.keys], data: disguised ? Buffer.concat([reward.data, Buffer.from([n])]) : Buffer.from([n]) })
            const ixs8 = b8.instructions.map((ix, i) => i === rewardIdx ? wrap(2) : ix)
            const potBefore = await tokens(a.pot)
            const r8 = await send('the trade with reward_trade reached twice by CPI through the wrapper (must fail)', { instructions: ixs8, signer: trader, expectError: 7_021 })
            if (r8 === 'refused') remark('refused: reward_trade must be a top-level instruction (RewardNotTopLevel)')
            const f8 = await sendToFail('the same transaction, sent past the simulation', ixs8, trader, 7_021)
            ok(f8 && (await tokens(a.pot)).eq(potBefore), 'sent, it lands and fails on the chain with RewardNotTopLevel — and the pot holds what it held', `${(await tokens(a.pot)).toNumber() / 1e6} NIPPIN`)
            // even once by CPI
            const ixs9 = b8.instructions.map((ix, i) => i === rewardIdx ? wrap(1) : ix)
            const r9 = await send('the trade with reward_trade reached ONCE by CPI (must fail)', { instructions: ixs9, signer: trader, expectError: 7_021 })
            if (r9 === 'refused') remark('refused: one CPI is one too many')
            const ixs10 = b8.instructions.map((ix, i) => i === rewardIdx ? wrap(2, true) : ix)
            const r10 = await send('the wrapper carrying the reward discriminator in its own data, two CPIs (must fail)', { instructions: ixs10, signer: trader, expectError: 7_021 })
            if (r10 === 'refused') remark('refused by the PROGRAM ID: a foreign instruction with our discriminator is not our reward')
            const f10 = await sendToFail('the disguised wrapper\'s transaction, sent past the simulation', ixs10, trader, 7_021)
            ok(f10 && (await tokens(a.pot)).eq(potBefore), 'sent, the disguised wrapper\'s transaction fails on the chain too, and the pot holds what it held', `${(await tokens(a.pot)).toNumber() / 1e6} NIPPIN`)
        }
    }

    // ---- four paths with a funded pot and a covered hour — a rebate on a fee paid in USDC, a rebate on a sell, a rebate on
    // the curve, and a token against USDC that graduates. Sections 6 to 8 send them, each rebate compared to the unit.
    const USDC = burn.USDC_MINT
    const traderUsdc = getAssociatedTokenAddressSync(USDC, trader.publicKey, false, TOKEN_PROGRAM_ID)
    const payerUsdc = getAssociatedTokenAddressSync(USDC, payer.publicKey, false, TOKEN_PROGRAM_ID)
    const feeUsdc = getAssociatedTokenAddressSync(USDC, feeWallet, true, TOKEN_PROGRAM_ID)
    const statsNow = async () => burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)!
    const usd = (v: BN) => (Number(v.toString()) / 1e6).toFixed(6)
    /**
     * One app trade with its riders, SENT; the rebate it paid against the handler's own arithmetic on the state it left (the
     * history with the transaction's recording in it, the time of its block): six lines. `countedFeeRaw` is the fee the
     * program counts — the quoted app fee, in the trade's currency; a fee in USDC goes through the mirror of
     * `usdc_to_lamports_against_hour_low` first.
     */
    const rebateCase = async (label: string, b: { instructions: TransactionInstruction[]; optional: Optional[] }, countedFeeRaw: BN, currency: 'SOL' | 'USDC') => {
        const before = { nippin: await tokens(traderNippin), pot: await tokens(a.pot), stats: await statsNow() }
        const r = await send(label, { instructions: b.instructions, optional: b.optional, signer: trader })
        ok(!!r, `${label}: landed`)
        if (!r) return null
        ok(r.built.stripped.length === 0 && b.optional.some(o => o.kind === 'reward'), `${label}: every rider rode along, the reward among them`, r.built.stripped.map(o => o.kind).join('+') || `nothing stripped of ${b.optional.map(o => o.kind).join(', ')}`)
        const got = (await tokens(traderNippin)).sub(before.nippin), potOut = before.pot.sub(await tokens(a.pot))
        const bt = (await conn.getTransaction(r.signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }))?.blockTime ?? 0
        const s1 = (await burn.burnState(conn))!
        const feeLamports = currency === 'SOL' ? countedFeeRaw : burn.usdcToLamportsAgainstHourLow(s1.historyRaw!, bt, countedFeeRaw, s1.refSolRaw!, s1.refUsdcRaw!)
        const expected = burn.rebateNippin(s1.historyRaw!, bt, s1.poolQuoteRaw!, s1.poolNippinRaw!, feeLamports)
        ok(got.gtn(0) && got.eq(potOut) && before.pot.gt(got), `${label}: the trader received NIPPIN out of the pot (which held more than that)`, `+${got.toNumber() / 1e6} NIPPIN, pot −${potOut.toNumber() / 1e6} of ${before.pot.toNumber() / 1e6}`)
        ok(!!expected && got.eq(expected), `${label}: the rebate is the counted fee's worth at the hour's highest NIPPIN price, as the mirror computes it — to the unit`,
            `program ${got}, mirror ${expected} (counted fee ${countedFeeRaw} raw ${currency}${currency === 'USDC' ? ` = ${feeLamports} lamports at the hour's fewest lamports per USDC` : ''})`)
        const ev = await eventOf(r.signature, 'Rewarded')
        ok(!!ev && ev.nippin.eq(got) && ev.trader.equals(trader.publicKey) && ev.feeLamports.eq(feeLamports), `${label}: the Rewarded event names the trader, the counted fee in lamports and the NIPPIN`, ev ? JSON.stringify({ fee: ev.feeLamports.toString(), nippin: ev.nippin.toString() }) : 'no event')
        const st = await statsNow()
        ok(st.potRebateNippin.sub(before.stats.potRebateNippin).eq(got) && st.rewardCount.sub(before.stats.rewardCount).eqn(1), `${label}: Stats counted the rebate`)
        return r
    }

    console.log(`\n6. THE REBATE ON THE CURVE, IN SOL — A BUY, THE CAP, A SELL (a fresh token against SOL)\n${line()}`)
    {
        const mintKp = Keypair.generate()
        const built = await dbc.launchIxs({ name: 'Rehearsal Three', symbol: 'REH3', uri: 'https://arweave.net/rehearsal-three-placeholder-document', creator: payer.publicKey, baseMint: mintKp.publicKey, quote: 'SOL' })
        const rl = await send('launch a third token, against SOL', { instructions: built.instructions, optional: built.optional, extraSigners: [mintKp] })
        ok(!!rl && rl.built.stripped.length === 0, 'a fresh token against SOL launched with every rider')
        if (rl) {
            let foundS = (await dbc.poolByMint(mintKp.publicKey))!
            const one = new BN(LAMPORTS_PER_SOL)
            const quoted = async () => {
                const q = await dbc.quoteSwap({ found: foundS, amountInRaw: one, sell: false })
                return { q, b: await dbc.swapIxs({ found: foundS, owner: trader.publicKey, amountInRaw: one, sell: false, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(foundS.quote.mint) }) }
            }
            const first = await quoted()
            await rebateCase(`curve buy of 1 SOL (app fee ${first.q.appFee} SOL)`, first.b, first.q.appFeeRaw, 'SOL')
            // the fee tenfold, on the curve: what counts is the cap — 0.45% of the trade, not of the transfer
            foundS = (await dbc.poolByMint(mintKp.publicKey))!
            const ten = await quoted()
            const fi = feeTransferOf(ten.b.instructions)
            ok(fi >= 0, 'the curve trade carries the fee transfer to the fee wallet', `instruction ${fi}`)
            const tenfold = SystemProgram.transfer({ fromPubkey: trader.publicKey, toPubkey: feeWallet, lamports: ten.q.appFeeRaw.muln(10).toNumber() })
            await rebateCase('curve buy of 1 SOL paying TEN times the app fee (the cap counts)', { instructions: ten.b.instructions.map((ix, i) => i === fi ? tenfold : ix), optional: ten.b.optional }, ten.q.appFeeRaw, 'SOL')
            // a SELL: the trade's amount is the swap's minimum_out, the amount the app's fee is computed on
            foundS = (await dbc.poolByMint(mintKp.publicKey))!
            const sellRaw = (await tokens(getAssociatedTokenAddressSync(mintKp.publicKey, trader.publicKey, false, TOKEN_PROGRAM_ID))).divn(4)
            const qs = await dbc.quoteSwap({ found: foundS, amountInRaw: sellRaw, sell: true })
            const bs = await dbc.swapIxs({ found: foundS, owner: trader.publicKey, amountInRaw: sellRaw, sell: true, minimumAmountOut: qs.minimumAmountOut, referral: await dbc.appFeeAccount(foundS.quote.mint) })
            await rebateCase(`curve sell of a quarter of the holding (app fee ${qs.appFee} SOL, on the guaranteed minimum)`, bs, qs.appFeeRaw, 'SOL')
        }
        const dpNow = found.row.isMigrated ? await damm.dammPoolOf(found) : null
        if (dpNow) {
            const sellRaw = (await tokens(getAssociatedTokenAddressSync(mint, trader.publicKey, false, TOKEN_PROGRAM_ID))).divn(4)
            const dq = await damm.quoteDammSwap({ damm: dpNow, quote: found.quote, amountInRaw: sellRaw, sell: true })
            const db = await damm.dammSwapIxs({ found, damm: dpNow, owner: trader.publicKey, amountInRaw: sellRaw, sell: true, minimumAmountOut: dq.minimumAmountOut, referral: await dbc.appFeeAccount(found.quote.mint) })
            const solBefore = await lamports(trader.publicKey)
            const rs = await rebateCase(`sell of a quarter of the holding in the migrated SOL pool (app fee ${dq.appFee} SOL, on the guaranteed minimum)`, db, dq.appFeeRaw, 'SOL')
            const net = (await lamports(trader.publicKey)) - solBefore
            ok(!!rs && dq.minNetOut != null && dq.minNetOut > 0 && net >= Math.round(dq.minNetOut * LAMPORTS_PER_SOL) - 20_000 && (await conn.getAccountInfo(burn.ataOf(trader.publicKey, burn.WSOL_MINT, TOKEN_PROGRAM_ID))) === null,
                'the sell in the migrated SOL pool paid the trader at least the guaranteed net in plain SOL (minus the signature fee), and no WSOL account stayed behind', `+${sol(net)} SOL, min net ${dq.minNetOut}`)
        } else skip('the launched token has not graduated: the sell in the migrated SOL pool was not sent')
    }

    console.log(`\n7. THE REBATE ON A FEE PAID IN USDC, ON THE CURVE — A BUY AND A SELL (a fresh token against USDC)\n${line()}`)
    const mintU = Keypair.generate()
    {
        const builtU = await dbc.launchIxs({ name: 'Rehearsal Four', symbol: 'REH4', uri: 'https://arweave.net/rehearsal-four-placeholder-document0', creator: payer.publicKey, baseMint: mintU.publicKey, quote: 'USDC' })
        const rl = await send('launch a fourth token, against USDC', { instructions: builtU.instructions, optional: builtU.optional, extraSigners: [mintU] })
        ok(!!rl && rl.built.stripped.length === 0, 'a fresh token against USDC launched with every rider')
        if (!rl) process.exit(1)
        // the pot for the volume to come: the rebates of a whole curve (10,000 USDC of buys) are paid out of it in section 8,
        // more than the three stars of the stars phase put there — ten stars for the new token, as the star box sells them
        const p = burn.pricingInputs((await burn.burnState(conn))!)!
        const cost = burn.starCost(10, p)!
        const nippinOf = getAssociatedTokenAddressSync(burn.NIPPIN_MINT, payer.publicKey, false, TOKEN_2022_PROGRAM_ID)
        const pot0 = await tokens(a.pot)
        const star = burn.starIx({ buyer: payer.publicKey, buyerNippinAccount: nippinOf, mint: mintU.publicKey, stars: 10, maxNippin: burn.withSlippage(cost.cost, 1) })!
        const rs = await send(`10 stars for it (${cost.cost.toNumber() / 1e6} NIPPIN)`, { instructions: [star, ...dbc.appFeeIxs(payer.publicKey, QUOTES.SOL, dbc.appFeeOn(burn.usdcLamportsFor(burn.STAR_PRICE_USDC.muln(10), p)!), null)] })
        ok(!!rs && (await tokens(a.pot)).sub(pot0).eq(cost.cost), 'ten stars for the new token: their NIPPIN is in the pot — it holds enough for the rebates of a whole curve', `pot ${(await tokens(a.pot)).toNumber() / 1e6} NIPPIN`)
    }
    // The hour must hold two DIFFERENT reference pairs, or its low mark and its high mark are one pair — and a program that
    // converted a USDC fee through the wrong one would pay the same to the unit (on this ledger nobody trades the SOL/USDC
    // reference pool before the swap phase).
    // So SOL is sold there through the app's own swap: the ratio raised, the very move the low mark exists for. The live pair
    // is the hour's highest then, the recorded ones are lower — and they are what the rebate must go on being priced at.
    {
        const ns = await import('../lib/nippinSwap.ts')
        const market = await ns.swapMarket(payer.publicKey, conn)
        const q = ns.quoteSwap(market, { pair: 'SOL_USDC', sell: true, amountRaw: new BN(100 * LAMPORTS_PER_SOL), slippageBps: 100 })
        if ('reason' in q) ok(false, 'the reference move: the swap\'s quote refused', q.reason)
        else {
            const moved = await send('sell 100 SOL for USDC on the reference pool (the app\'s swap)', { instructions: (await ns.buildSwap(market, payer.publicKey, q)).instructions })
            const s = (await burn.burnState(conn))!
            const fee = new BN(2_250_000)
            const low = burn.usdcToLamportsAgainstHourLow(s.historyRaw!, s.history!.nowUnix, fee, s.refSolRaw!, s.refUsdcRaw!)
            const high = burn.usdcToLamportsAgainstHour(s.historyRaw!, s.history!.nowUnix, fee, s.refSolRaw!, s.refUsdcRaw!)
            ok(!!moved && high.gt(low), 'the SOL/USDC reference was moved (SOL sold on it): the hour holds two pairs, and a fee of 2.25 USDC counts for less through its low mark than through its high — the rebates below tell the two apart', `${low} lamports through the low mark, ${high} through the high`)
        }
    }
    let foundU = (await dbc.poolByMint(mintU.publicKey))!
    const tokenU = getAssociatedTokenAddressSync(mintU.publicKey, trader.publicKey, false, TOKEN_PROGRAM_ID)
    {
        const amountInRaw = new BN(500_000_000)   // 500 USDC
        const q = await dbc.quoteSwap({ found: foundU, amountInRaw, sell: false })
        const b = await dbc.swapIxs({ found: foundU, owner: trader.publicKey, amountInRaw, sell: false, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(USDC) })
        await rebateCase(`curve buy of 500 USDC (app fee ${q.appFee} USDC)`, b, q.appFeeRaw, 'USDC')
        foundU = (await dbc.poolByMint(mintU.publicKey))!
        const sellRaw = (await tokens(tokenU)).divn(4)
        const qs = await dbc.quoteSwap({ found: foundU, amountInRaw: sellRaw, sell: true })
        const bs = await dbc.swapIxs({ found: foundU, owner: trader.publicKey, amountInRaw: sellRaw, sell: true, minimumAmountOut: qs.minimumAmountOut, referral: await dbc.appFeeAccount(USDC) })
        await rebateCase(`curve sell of a quarter of the holding (app fee ${qs.appFee} USDC, on the guaranteed minimum)`, bs, qs.appFeeRaw, 'USDC')
        foundU = (await dbc.poolByMint(mintU.publicKey))!
    }

    console.log(`\n8. THAT TOKEN GRADUATES: ITS CURVE TO THE THRESHOLD (${foundU.quote.threshold} USDC), THE MIGRATION, TRADES IN THE MIGRATED POOL IN USDC, THE LP CLAIMS\n${line()}`)
    {
        const unit = new BN(10).pow(new BN(foundU.quote.decimals))
        // the last buy has to land on the remaining amount, fee included: the amount the app's refusal names (as the graduate phase)
        const namedByRefusal = (e: unknown): BN | null => e instanceof dbc.TooLargeBuy ? e.maxRaw : null
        const whatIsLeft = async (tooMuch: BN): Promise<BN | null> => {
            try { await dbc.quoteSwap({ found: foundU, amountInRaw: tooMuch, sell: false }); return null } catch (e) { return namedByRefusal(e) }
        }
        let lastFigure: BN | null = null, boughtLast: BN | null = null
        const vault0 = await tokens(vaultUsdc), stats0 = await statsNow(), pot0 = await tokens(a.pot)
        let rounds = 0, buysLanded = 0
        while (!foundU.row.isMigrated && rounds < 12) {
            const left = new BN(foundU.quote.threshold).mul(unit).sub(foundU.pool.poolState.quoteReserve)
            if (left.lten(0)) break
            const cap = new BN(4_000).mul(unit)
            let amountInRaw = BN.min(left, cap)
            let q
            try { q = await dbc.quoteSwap({ found: foundU, amountInRaw, sell: false }) } catch (e) {
                const best = namedByRefusal(e)
                if (!best) { console.log('       no amount is accepted any more'); break }
                amountInRaw = best
                q = await dbc.quoteSwap({ found: foundU, amountInRaw, sell: false })
            }
            lastFigure = null
            if (left.lt(cap)) {
                let best = await whatIsLeft(left.muln(2))
                for (let attempt = 0; best && attempt < 4; attempt++) {
                    try { q = await dbc.quoteSwap({ found: foundU, amountInRaw: best, sell: false }); amountInRaw = best; lastFigure = best; break }
                    catch (e) { best = namedByRefusal(e) }
                }
            }
            const b = await dbc.swapIxs({ found: foundU, owner: trader.publicKey, amountInRaw, sell: false, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(USDC) })
            const r = await send(`buy ${usd(amountInRaw)} USDC (quote reserve ${usd(foundU.pool.poolState.quoteReserve)} of ${foundU.quote.threshold})`, { instructions: b.instructions, optional: b.optional, signer: trader, again: left.lt(cap) ? 6033 : undefined })
            if (!r) break
            rounds++
            if (r === 'again') continue
            buysLanded++
            boughtLast = lastFigure
            foundU = (await dbc.poolByMint(mintU.publicKey))!
            await new Promise(res => setTimeout(res, 1_200))
        }
        const progress = Number((foundU.pool.poolState as any).migrationProgress ?? -1)
        ok(progress >= 1 && boughtLast !== null, 'the USDC curve is complete (migration_progress ≥ 1) — by a last buy of the amount the app\'s refusal named as what is left', `quote reserve ${usd(foundU.pool.poolState.quoteReserve)} USDC, progress ${progress}; the last buy ${boughtLast ? usd(boughtLast) : '—'} USDC`)
        const vault1 = await tokens(vaultUsdc), stats1 = await statsNow(), pot1 = await tokens(a.pot)
        ok(vault1.gt(vault0) && stats1.claimedCurveUsdc.sub(stats0.claimedCurveUsdc).eq(vault1.sub(vault0)), 'the curve fees of the way were claimed in USDC into the vault and counted exactly', `+${usd(vault1.sub(vault0))} USDC`)
        ok(pot0.sub(pot1).gtn(0) && stats1.potRebateNippin.sub(stats0.potRebateNippin).eq(pot0.sub(pot1)) && pot1.gtn(0) && buysLanded > 0 && stats1.rewardCount.sub(stats0.rewardCount).eqn(buysLanded), 'every buy of the way was paid its rebate: as many rebates as buys landed, what left the pot is what Stats counted, and the pot still holds NIPPIN', `−${pot0.sub(pot1).toNumber() / 1e6} NIPPIN in ${stats1.rewardCount.sub(stats0.rewardCount)} rebates for ${buysLanded} buys, ${pot1.toNumber() / 1e6} left`)

        const { DynamicBondingCurveClient } = await import('@meteora-ag/dynamic-bonding-curve-sdk')
        const dbcClient = new DynamicBondingCurveClient(conn, 'confirmed')
        const dammConfig = new PublicKey(process.env.NEXT_PUBLIC_DAMM_MIGRATION_CONFIG || 'A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck')
        const mig = await dbcClient.migration.migrateToDammV2({ payer: payer.publicKey, pool: foundU.address, dammConfig })
        const rm = await send('migration_damm_v2 of the USDC pool', { instructions: mig.transaction.instructions.filter(ix => !ix.programId.equals(ComputeBudgetProgram.programId)), extraSigners: [mig.firstPositionNftKeypair, mig.secondPositionNftKeypair] })
        ok(!!rm, 'the migration of a pool against USDC landed under our DAMM v2 config (the pool and two locked positions created)')
        foundU = (await dbc.poolByMint(mintU.publicKey))!
        ok(foundU.row.isMigrated, 'the virtual pool is marked migrated')
        const dp = await damm.dammPoolOf(foundU)
        ok(!!dp, 'dammPoolOf finds the DAMM v2 pool of the USDC token at the derived address', dp?.address.toBase58())
        if (!dp) process.exit(1)

        const vault2 = await tokens(vaultUsdc), stats2 = await statsNow(), fee2 = await tokens(feeUsdc)
        let feeQuotedU = new BN(0)
        for (const amount of [200, 500]) {
            const amountInRaw = new BN(amount).mul(unit)
            const q = await damm.quoteDammSwap({ damm: dp, quote: foundU.quote, amountInRaw, sell: false })
            const b = await damm.dammSwapIxs({ found: foundU, damm: dp, owner: trader.publicKey, amountInRaw, sell: false, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(USDC) })
            console.log(`       riders: ${b.optional.map(o => o.kind).join(', ')}`)
            if (await rebateCase(`buy of ${amount} USDC in the migrated pool (app fee ${q.appFee} USDC)`, b, q.appFeeRaw, 'USDC')) feeQuotedU = feeQuotedU.add(q.appFeeRaw)
            await new Promise(res => setTimeout(res, 1_200))
        }
        const vault3 = await tokens(vaultUsdc), stats3 = await statsNow()
        ok(stats3.claimedLpUsdc.gt(stats2.claimedLpUsdc) && vault3.sub(vault2).eq(stats3.claimedLpUsdc.sub(stats2.claimedLpUsdc)) && stats3.claimedLpSol.eq(stats2.claimedLpSol),
            'our locked position\'s LP fee was claimed in USDC into the vault\'s USDC account and counted exactly; the SOL counter did not move', `+${usd(vault3.sub(vault2))} USDC, claimed_lp_usdc ${stats3.claimedLpUsdc}`)
        const feeGained = (await tokens(feeUsdc)).sub(fee2)
        ok(feeQuotedU.gtn(0) && feeGained.gte(feeQuotedU) && feeGained.lte(feeQuotedU.add(new BN(7).mul(unit))), 'the app fee of the two trades in the migrated pool arrived in the fee wallet\'s USDC account: at least the sum the two quotes named (Meteora\'s referral share comes into the same account)', `+${usd(feeGained)} USDC, quoted ${usd(feeQuotedU)}`)
        const ourPos = await damm.ourPositionFromRegistry(foundU)
        ok(!!ourPos, 'the registry\'s row carries our position of the USDC pool (record_position rode on the first trade)', ourPos?.toBase58())
        const rowU = (await reg.registeredPools(new PublicKey(QUOTES.USDC.config), conn))?.find(x => x.pool.equals(foundU.address))
        ok(!!rowU && rowU.dammPosition !== null && rowU.positionLocked.gtn(0), 'the cold row of the USDC pool: a DAMM position with permanently locked liquidity', rowU ? `locked ${rowU.positionLocked}` : 'no row')
        {
            const amountInRaw = (await tokens(tokenU)).divn(50)
            const q = await damm.quoteDammSwap({ damm: dp, quote: foundU.quote, amountInRaw, sell: true })
            const b = await damm.dammSwapIxs({ found: foundU, damm: dp, owner: trader.publicKey, amountInRaw, sell: true, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(USDC) })
            const before = await tokens(traderUsdc)
            const r = await rebateCase(`sell of a fiftieth of the holding in the migrated pool (app fee ${q.appFee} USDC, on the guaranteed minimum)`, b, q.appFeeRaw, 'USDC')
            const gained = (await tokens(traderUsdc)).sub(before), least = q.minimumAmountOut.sub(q.appFeeRaw)
            ok(!!r && least.gtn(0) && gained.gte(least), 'the sell in the migrated USDC pool paid at least the guaranteed net in USDC (the swap\'s minimum less the app fee)', `+${usd(gained)} USDC, at least ${usd(least)}`)
        }
        const lp = await damm.lpPositionsOf(payer.publicKey, foundU, dp)
        ok(lp.positions.length >= 1, 'the creator\'s locked position of the USDC pool is found', `${lp.positions.length} via ${lp.source}`)
        const claimable = lp.positions.filter(damm.hasLpFee)
        if (claimable.length) {
            const c = await damm.creatorLpClaimIxs(payer.publicKey, claimable[0] as any)
            const want = claimable[0].quoteFeeRaw
            const before = await tokens(payerUsdc)
            const r = await send('creator LP claim (USDC)', { instructions: c.instructions, optional: c.optional })
            const got = (await tokens(payerUsdc)).sub(before)
            ok(!!r && want.gtn(0) && got.eq(want), 'the creator\'s LP claim landed and paid USDC: exactly the quote fee the position showed', `+${usd(got)} USDC, the position showed ${usd(want)}`)
        } else skip('the creator\'s position of the USDC pool shows no claimable LP fee')
    }
}

// ============================================================================
if (phase === 'swap') {
    // the NIPPIN swap box: pump's pool (one hop) and the SOL–USDC leg against Raydium by hand (two hops with the table)
    const ns = await import('../lib/nippinSwap.ts')
    const user = payer
    const nippinOf = getAssociatedTokenAddressSync(burn.NIPPIN_MINT, user.publicKey, false, TOKEN_2022_PROGRAM_ID)
    const usdcOf = getAssociatedTokenAddressSync(burn.USDC_MINT, user.publicKey, false, TOKEN_PROGRAM_ID)
    console.log(`\n1. THE MARKET, READ IN ONE CALL\n${line()}`)
    const m = await ns.swapMarket(user.publicKey, conn)
    ok(!!m.pump && !!m.raydium, 'pump\'s NIPPIN/WSOL pool and Raydium\'s SOL/USDC pool are read', `${m.pump ? 'pump ok' : 'pump missing'}, ${m.raydium ? 'raydium ok' : 'raydium missing'}`)
    const table = await (await import('../lib/lookup.ts')).lookupTables(conn)
    ok(table.length === 1, 'the lookup table is readable', `${table[0]?.state.addresses.length ?? 0} addresses`)
    const cases: { pair: SwapPair; sell: boolean; amountRaw: BN; label: string }[] = [
        { pair: 'NIPPIN_SOL', sell: false, amountRaw: new BN(0.1 * LAMPORTS_PER_SOL), label: 'buy NIPPIN with 0.1 SOL (pump, one hop)' },
        { pair: 'NIPPIN_SOL', sell: true, amountRaw: new BN(100_000 * 1_000_000), label: 'sell 100,000 NIPPIN for SOL (pump)' },
        { pair: 'SOL_USDC', sell: true, amountRaw: new BN(0.5 * LAMPORTS_PER_SOL), label: 'sell 0.5 SOL for USDC (Raydium by hand)' },
        { pair: 'SOL_USDC', sell: false, amountRaw: new BN(20 * 1_000_000), label: 'buy SOL with 20 USDC (Raydium by hand)' },
        { pair: 'NIPPIN_USDC', sell: false, amountRaw: new BN(10 * 1_000_000), label: 'buy NIPPIN with 10 USDC (two hops, the table)' },
        { pair: 'NIPPIN_USDC', sell: true, amountRaw: new BN(50_000 * 1_000_000), label: 'sell 50,000 NIPPIN for USDC (two hops, the table)' },
    ]
    for (const c of cases) {
        console.log(`\n   ${c.label}`)
        const fresh = await ns.swapMarket(user.publicKey, conn)
        const q = ns.quoteSwap(fresh, { pair: c.pair, sell: c.sell, amountRaw: c.amountRaw, slippageBps: 100 })
        if ('reason' in q) { ok(false, `${c.label}: the quote refused`, q.reason); continue }
        const b = await ns.buildSwap(fresh, user.publicKey, q)
        const before = { sol: await lamports(user.publicKey), nippin: await tokens(nippinOf), usdc: await tokens(usdcOf) }
        const r = await send(c.label, { instructions: b.instructions })
        if (!r) continue
        const after = { sol: await lamports(user.publicKey), nippin: await tokens(nippinOf), usdc: await tokens(usdcOf) }
        const got = { SOL: new BN(after.sol - before.sol), NIPPIN: after.nippin.sub(before.nippin), USDC: after.usdc.sub(before.usdc) }
        const toTok = q.to as 'SOL' | 'NIPPIN' | 'USDC'
        const minOut: BN = q.minOut
        // the pump program creates a per-user "volume accumulator" on the first pump trade (rent ≈ 0.0025 SOL on
        // the local rent, kept — not a token account, never closed); the first NIPPIN buy carries it
        const t = await conn.getTransaction(r.signature, { maxSupportedTransactionVersion: 1 })
        const keys = t?.transaction.message.getAccountKeys({ accountKeysFromLookups: t.meta?.loadedAddresses })
        const created = t?.meta ? keys!.staticAccountKeys.map((k, i) => ({ k, pre: t.meta!.preBalances[i], post: t.meta!.postBalances[i] })).filter(x => x.pre === 0 && x.post > 0 && !x.k.equals(user.publicKey)) : []
        const rentPaid = created.reduce((a, x) => a + x.post, 0)
        const passed = got[toTok].gte(minOut.sub(toTok === 'SOL' ? new BN(50_000 + rentPaid) : new BN(0)))
        ok(passed, `received at least the guaranteed minimum of ${toTok}${rentPaid ? ` (minus ${sol(rentPaid)} SOL of rent for ${created.length} new account(s))` : ''}`, `+${got[toTok].toString()} raw, min ${minOut.toString()}`)
        if (!passed && t?.meta) for (let i = 0; i < keys!.length; i++) { const d = t.meta.postBalances[i] - t.meta.preBalances[i]; if (d !== 0) console.log(`         ${keys!.get(i)!.toBase58()} ${d > 0 ? '+' : ''}${d}`) }
        ok((await conn.getAccountInfo(getAssociatedTokenAddressSync(burn.WSOL_MINT, user.publicKey, false, TOKEN_PROGRAM_ID))) === null, 'no WSOL account left behind')
    }
    console.log(`\n2. STARS PAID IN SOL AND IN USDC (the buy rides in front of star_token)\n${line()}`)
    const mint = new PublicKey(state.launch.mint)
    const s = await burn.burnState(conn)
    for (const pay of ['SOL', 'USDC'] as const) {
        const fresh = await ns.swapMarket(user.publicKey, conn)
        const q = ns.quoteStarSwap(fresh, s, 2, pay, 1)
        if (!q || 'reason' in q) { ok(false, `stars in ${pay}: no quote`, q ? (q as any).reason : 'null'); continue }
        const ixs = await ns.buildStarSwap(fresh, user.publicKey, mint, q)
        if (!ixs) { ok(false, `stars in ${pay}: nothing built`); continue }
        const starsNow = async () => { const info = await conn.getAccountInfo(burn.starAddress(mint)!); return (info ? burn.decodeTokenStars(info.data)?.stars.toNumber() : 0) ?? 0 }   // as the token page reads them
        const stars0 = await starsNow()
        const before = { sol: await lamports(user.publicKey), usdc: await tokens(usdcOf) }
        const r = await send(`2 stars paid in ${pay}`, { instructions: ixs })
        if (r) {
            ok(await starsNow() === stars0 + 2, `the token has two more stars`, `${stars0} → ${stars0 + 2}`)
            const t = await conn.getTransaction(r.signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' })
            const spent = pay === 'SOL' ? new BN(before.sol - (await lamports(user.publicKey)) - (t?.meta?.fee ?? 0)) : before.usdc.sub(await tokens(usdcOf))
            ok(spent.gt(q.expectedIn.divn(2)) && spent.lte(q.maxIn), `what left the wallet in ${pay} is within the quote: more than half of what it expected, at most its maximum`, `${spent} raw, expected ${q.expectedIn}, at most ${q.maxIn}`)
        }
    }
}

// ============================================================================
if (phase === 'chunks') {
    // THE TWO-CHUNK RUN. Not one of the ten phases: it needs a registry BUILT WITH `PAGE_CAPACITY = 3` — the
    // rehearsal's copy changes that one constant, as it changes the two ids — on a fresh validator, after `init`. A
    // page stores its capacity in its header, and the program and the app both read it from there, so nothing else
    // differs from the shipped registry. Three launches fill chunk 0; the fourth has to open chunk 1 through the
    // app's own rider: on mainnet that is the ten-thousand-and-first token of a config.
    if (!trader) { console.error('trader.json missing in the keys folder'); process.exit(2) }
    const configSol = new PublicKey(QUOTES.SOL.config), configUsdc = new PublicKey(QUOTES.USDC.config)
    const registry = reg.registryProgram()!
    const C = reg.REGISTRY_ERROR_CODES
    const pause = (ms: number) => new Promise(res => setTimeout(res, ms))
    const pageOf = async (address: PublicKey, disc: Buffer) => {
        const i = await conn.getAccountInfo(address)
        const h = i ? reg.decodePageHeader(i.data, disc) : null
        return i && h ? { h, lamports: i.lamports, bytes: i.data.length, owner: i.owner } : null
    }
    const coldOf = (config: PublicKey, chunk: number) => pageOf(reg.registryPageAddress(config, chunk)!, reg.REGISTRY_PAGE_DISCRIMINATOR)
    const meterOf = (config: PublicKey, chunk: number) => pageOf(reg.meterPageAddress(config, chunk)!, reg.METER_PAGE_DISCRIMINATOR)
    const indexOf = async (config: PublicKey) => reg.decodeIndex((await conn.getAccountInfo(reg.indexAddress(config)!))!.data)!
    const rootNow = async () => reg.decodeRoot((await conn.getAccountInfo(reg.rootAddress()!))!.data)!
    const markerOf = async (pool: PublicKey) => { const i = await conn.getAccountInfo(reg.markerAddress(pool)!); return i ? reg.decodeMarker(i.data) : null }
    const at = (m: { chunk: number; index: number } | null) => m ? `chunk ${m.chunk}, row ${m.index}` : 'no marker'
    const rentOf = (bytes: number) => conn.getMinimumBalanceForRentExemption(bytes)
    const first = await coldOf(configSol, 0)
    if (!first) { console.error('run init first'); process.exit(2) }
    if (first.h.capacity !== 3) { console.error(`this phase needs the registry built with PAGE_CAPACITY = 3 (rehearsal/README.md, "The two-chunk run"); the one deployed here opens pages of ${first.h.capacity.toLocaleString('en-US')} rows`); process.exit(2) }
    if (first.h.count !== 0) { console.error('this phase starts from an empty registry: a fresh validator, `init`, then `chunks`'); process.exit(2) }

    // every launch of this phase, in the order of its activation point (the pools are created two and a half seconds apart)
    const made: { name: string; pool: PublicKey; mint: PublicKey }[] = []
    const draft = async (n: number, quote: 'SOL' | 'USDC' = 'SOL') => {
        const mint = Keypair.generate()
        const built = await dbc.launchIxs({ name: `Chunk ${n}`, symbol: `CHK${n}`, uri: `https://arweave.net/chunk-run-placeholder-document-${n}`, creator: payer.publicKey, baseMint: mint.publicKey, quote })
        return { n, mint, pool: built.pool, built, kinds: built.optional.map(o => o.kind) }
    }
    const launch = async (n: number, quote: 'SOL' | 'USDC' = 'SOL') => {
        await pause(2_500)
        const d = await draft(n, quote)
        const r = await send(`launch ${n}${quote === 'USDC' ? ' against USDC' : ''} (riders: ${d.kinds.join(', ')})`, { instructions: d.built.instructions, optional: d.built.optional, extraSigners: [d.mint] })
        if (r) made.push({ name: `token ${n}`, pool: d.pool, mint: d.mint.publicKey })
        return { ...d, r }
    }
    const buy = async (mint: PublicKey, solAmount: number) => {
        const found = (await dbc.poolByMint(mint))!
        const amountInRaw = new BN(Math.round(solAmount * LAMPORTS_PER_SOL))
        const q = await dbc.quoteSwap({ found, amountInRaw, sell: false })
        const b = await dbc.swapIxs({ found, owner: trader.publicKey, amountInRaw, sell: false, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(found.quote.mint) })
        const r = await send(`buy ${solAmount} SOL of ${found.address.toBase58().slice(0, 8)}… (riders: ${b.optional.map(o => o.kind).join(', ')})`, { instructions: b.instructions, optional: b.optional, signer: trader })
        return { r, kinds: b.optional.map(o => o.kind) }
    }

    console.log(`\n1. THREE LAUNCHES FILL CHUNK 0 (pages of three rows)\n${line()}`)
    for (const n of [1, 2, 3]) {
        const l = await launch(n)
        const m = l.r ? await markerOf(l.pool) : null
        ok(!!l.r && l.r.built.stripped.length === 0 && !l.kinds.includes('openChunk') && !!m && m.chunk === 0 && m.index === n - 1, `launch ${n} landed with every rider and no open_chunk; its marker: chunk 0, row ${n - 1}`, at(m))
        if (!l.r) process.exit(1)
    }
    const full = await reg.poolRegistration(PublicKey.default, configSol)
    const c0 = await coldOf(configSol, 0), h0 = await meterOf(configSol, 0)
    ok(!!full && full.kind === 'unregistered' && full.currentChunk === 0 && full.chunkFull && c0?.h.count === 3 && h0?.h.count === 3 && c0.bytes === reg.PAGE_HEADER_LEN + 3 * reg.COLD_ENTRY_LEN && h0.bytes === reg.PAGE_HEADER_LEN + 3 * reg.HOT_ENTRY_LEN,
        'chunk 0 is full — three rows of three in both pages — and the app reads it so: the next registration gets open_chunk in front', JSON.stringify(full))

    console.log(`\n2. WHAT A FULL CHUNK AND A CLOSED ONE REFUSE\n${line()}`)
    // a token launched under our SOL config WITHOUT the app: it exists and is not registered — the pool these refusals are tried with
    await pause(2_500)
    const bareMint = Keypair.generate()
    const ptx = await dbc.client.creator.createPool({ name: 'Bare', symbol: 'BARE', uri: 'https://arweave.net/bare-placeholder-document-000000000000000', payer: trader.publicKey, poolCreator: trader.publicKey, config: configSol, baseMint: bareMint.publicKey })
    const rb = await send('a token launched under our SOL config without the app (no riders)', { instructions: [...ptx.instructions], signer: trader, extraSigners: [bareMint] })
    const bare = rb ? await dbc.poolByMint(bareMint.publicKey) : null
    ok(!!bare && (await markerOf(bare.address)) === null, 'the bare pool exists and has no marker')
    if (!bare) process.exit(1)
    made.push({ name: 'the bare token', pool: bare.address, mint: bareMint.publicKey })
    const x1 = await send('register the bare pool into chunk 0 (must fail)', { instructions: [reg.registerIx({ payer: trader.publicKey, pool: bare.address, config: configSol, chunk: 0 })!], signer: trader, expectError: C.ChunkFull })
    if (x1 === 'refused') remark('refused: a full page takes no fourth row (ChunkFull)')
    const x2 = await send('register the bare pool into chunk 1, which nobody has opened (must fail)', { instructions: [reg.registerIx({ payer: trader.publicKey, pool: bare.address, config: configSol, chunk: 1 })!], signer: trader, expectError: C.WrongPda })
    if (x2 === 'refused') remark('refused: the pages of any chunk but the index\'s current one are not the pages (WrongPda)')
    const x3 = await send('open_chunk(2) while chunk 0 is the current one (must fail)', { instructions: [reg.openChunkIx(trader.publicKey, configSol, 2)!], signer: trader, expectError: C.ChunkNotNext })
    if (x3 === 'refused') remark('refused: chunks open one after the other (ChunkNotNext)')
    const x4 = await send('open_chunk(1) of the USDC config, whose chunk 0 is empty (must fail)', { instructions: [reg.openChunkIx(trader.publicKey, configUsdc, 1)!], signer: trader, expectError: C.ChunkNotFull })
    if (x4 === 'refused') remark('refused: a chunk opens only when the one before it is full, each config for itself (ChunkNotFull)')

    console.log(`\n3. THE FOURTH LAUNCH OPENS CHUNK 1 THROUGH THE APP'S RIDER — OVER ADDRESSES A STRANGER HAS FUNDED\n${line()}`)
    // chunk 1's two page addresses are as derivable as chunk 0's
    const cold1 = reg.registryPageAddress(configSol, 1)!, meter1 = reg.meterPageAddress(configSol, 1)!
    const gifts = [5_000_000, 890_880]   // over the rent of a page with one row, and under it
    await send('a stranger sends lamports to the two page addresses of chunk 1 before they exist', { instructions: [SystemProgram.transfer({ fromPubkey: trader.publicKey, toPubkey: cold1, lamports: gifts[0] }), SystemProgram.transfer({ fromPubkey: trader.publicKey, toPubkey: meter1, lamports: gifts[1] })], signer: trader })
    const root0 = await rootNow()
    const l4 = await launch(4)
    ok(['openChunk', 'register', 'touch'].every(k => l4.kinds.includes(k as typeof l4.kinds[number])), 'the fourth launch carries open_chunk, register and touch', l4.kinds.join(', '))
    ok(!!l4.r && l4.r.built.stripped.length === 0, 'and landed with every rider — open_chunk(1) over the funded addresses among them', l4.r ? `${l4.r.built.unitsConsumed.toLocaleString('en-US')} CU, ${l4.r.built.size} bytes` : '')
    if (!l4.r) process.exit(1)
    const i1 = await indexOf(configSol), m4 = await markerOf(l4.pool), root1 = await rootNow()
    ok(i1.currentChunk === 1 && i1.total.eqn(4) && !!m4 && m4.chunk === 1 && m4.index === 0, 'the SOL index: current chunk 1, four pools; the fourth pool\'s marker: chunk 1, row 0', `index ${i1.currentChunk} / ${i1.total}; marker ${at(m4)}`)
    ok(root1.chunksOpened.eq(root0.chunksOpened.addn(1)) && root1.poolsRegistered.eqn(4), 'the root counts one chunk and one pool more', `${root0.chunksOpened} → ${root1.chunksOpened} chunks, ${root0.poolsRegistered} → ${root1.poolsRegistered} pools`)
    const p1 = await coldOf(configSol, 1), q1 = await meterOf(configSol, 1)
    ok(!!p1 && !!q1 && p1.owner.equals(registry) && q1.owner.equals(registry) && p1.h.capacity === 3 && q1.h.capacity === 3 && p1.h.chunk === 1 && q1.h.chunk === 1 && p1.h.count === 1 && q1.h.count === 1,
        'chunk 1\'s two pages are the registry\'s: capacity 3, one row each', p1 && q1 ? `cold ${p1.h.count} of ${p1.h.capacity}, meter ${q1.h.count} of ${q1.h.capacity}` : 'missing')
    const rents1 = [await rentOf(reg.PAGE_HEADER_LEN + reg.COLD_ENTRY_LEN), await rentOf(reg.PAGE_HEADER_LEN + reg.HOT_ENTRY_LEN)]
    ok(!!p1 && !!q1 && p1.lamports === Math.max(gifts[0], rents1[0]) && q1.lamports === Math.max(gifts[1], rents1[1]), 'each holds the stranger\'s gift or its rent, whichever is more', `cold ${p1?.lamports} (rent ${rents1[0]}, gift ${gifts[0]}), meter ${q1?.lamports} (rent ${rents1[1]}, gift ${gifts[1]})`)
    const table = (await lookupTables())[0]
    ok(!!table && [cold1, meter1, reg.registryPageAddress(configSol, 2)!, reg.meterPageAddress(configSol, 2)!].every(p => table.state.addresses.some(x => x.equals(p))), 'the frozen lookup table names the pages of chunk 1 and chunk 2 already (it was filled ten chunks ahead): a trade there is no byte larger')

    console.log(`\n4. THE NEXT ONES GO INTO CHUNK 1; TRADES TOUCH THE PAGE THEIR POOL LIES IN\n${line()}`)
    const tb = await buy(bareMint.publicKey, 0.2)
    const mb = await markerOf(bare.address)
    ok(!!tb.r && tb.r.built.stripped.length === 0 && tb.kinds.includes('register') && !tb.kinds.includes('openChunk') && !!mb && mb.chunk === 1 && mb.index === 1, 'the bare pool\'s first trade through the app registers it: chunk 1, row 1, no open_chunk', at(mb))
    const t1 = await buy(made[0].mint, 0.3), t4 = await buy(l4.mint.publicKey, 0.3)
    ok(!!t1.r && !!t4.r && t1.r.built.stripped.length === 0 && t4.r.built.stripped.length === 0, 'a buy of token 1 (chunk 0) and one of token 4 (chunk 1) landed with every rider')
    const meter0 = (await conn.getAccountInfo(reg.meterPageAddress(configSol, 0)!))!, meterB = (await conn.getAccountInfo(meter1))!
    const rows0 = reg.decodeMeterPage(meter0.data)!.rows, rows1 = reg.decodeMeterPage(meterB.data)!.rows
    ok(rows0[0].feeSeen.gtn(0) && rows0[1].feeSeen.isZero() && rows0[2].feeSeen.isZero() && rows1[0].feeSeen.gtn(0) && rows1[1].feeSeen.gtn(0),
        'each touch wrote its own row: token 1\'s in chunk 0\'s meter page, token 4\'s and the bare token\'s in chunk 1\'s; the untraded rows of chunk 0 read 0', `chunk 0: ${rows0.map(r => r.feeSeen).join(' / ')}; chunk 1: ${rows1.map(r => r.feeSeen).join(' / ')}`)
    const x5 = await send('touch token 1 (chunk 0) with chunk 1\'s meter page (must fail)', { instructions: [reg.touchIx({ pool: made[0].pool, config: configSol, chunk: 1 })!], signer: trader, expectError: C.WrongPda })
    if (x5 === 'refused') remark('refused: a pool\'s meter page is the one its marker names (WrongPda)')

    console.log(`\n5. CHUNK 1 FILLS; TWO LAUNCHES ARE BUILT AT THE EDGE AND ONLY ONE CAN OPEN CHUNK 2\n${line()}`)
    const l5 = await launch(5)
    const m5 = await markerOf(l5.pool)
    ok(!!l5.r && l5.r.built.stripped.length === 0 && !l5.kinds.includes('openChunk') && !!m5 && m5.chunk === 1 && m5.index === 2, 'launch 5 takes chunk 1\'s last row', at(m5))
    if (!l5.r) process.exit(1)
    // Two launches built while chunk 1 is full: BOTH carry open_chunk(2), both pass their simulation. The first to land opens the
    // chunk. The second finds it open — and open_chunk takes a chunk that is open as done, as register takes a registered pool:
    // its registration goes into the chunk the first one opened.
    await pause(2_500)
    const [dA, dB] = [await draft(6), await draft(7)]
    const sign = async (d: typeof dA) => {
        const built = await tx.buildTx({ payer: payer.publicKey, instructions: d.built.instructions, optional: d.built.optional, extraSigners: [d.mint], conn, lookupTables: await lookupTables() })
        built.tx.sign([payer, d.mint])
        return built
    }
    const [bA, bB] = [await sign(dA), await sign(dB)]
    ok(dA.kinds.includes('openChunk') && dB.kinds.includes('openChunk') && bA.stripped.length === 0 && bB.stripped.length === 0, 'two launches built with chunk 1 full: both carry open_chunk(2), both pass the simulation')
    const saidA = await chainSays(await conn.sendRawTransaction(bA.tx.serialize(), { skipPreflight: true }))
    await pause(1_100)
    const saidB = await chainSays(await conn.sendRawTransaction(bB.tx.serialize(), { skipPreflight: true }))
    const mA = await markerOf(dA.pool)
    ok(!!saidA && saidA.err === null && !!mA && mA.chunk === 2 && mA.index === 0, 'the first lands and opens chunk 2: its marker says chunk 2, row 0', `${at(mA)}${saidA?.err ? ' — ' + JSON.stringify(saidA.err) : ''}`)
    if (saidA && !saidA.err) made.push({ name: 'token 6', pool: dA.pool, mint: dA.mint.publicKey })
    const mB = await markerOf(dB.pool)
    ok(!!saidB && saidB.err === null && !!mB && mB.chunk === 2 && mB.index === 1 && (await conn.getAccountInfo(dB.pool)) !== null, 'the second, built before chunk 2 was open and landing after, lands as well: its open_chunk(2) finds the chunk open and does nothing, its marker says chunk 2, row 1', `${at(mB)}${saidB?.err ? ' — ' + JSON.stringify(saidB.err) : ''}`)
    if (saidB && !saidB.err) made.push({ name: 'token 7', pool: dB.pool, mint: dB.mint.publicKey })
    // open_chunk for a chunk that is open, sent alone by a stranger: it lands and writes nothing
    const watched = [reg.rootAddress()!, reg.indexAddress(configSol)!, reg.registryPageAddress(configSol, 0)!, reg.meterPageAddress(configSol, 0)!, reg.registryPageAddress(configSol, 2)!, reg.meterPageAddress(configSol, 2)!]
    const bytesOfWatched = async () => (await conn.getMultipleAccountsInfo(watched)).map(a => a ? `${a.lamports}:${a.data.toString('base64')}` : 'none').join('|')
    const before2 = await bytesOfWatched()
    const n2 = await send('open_chunk(2) again, alone, by a stranger: the chunk is open', { instructions: [reg.openChunkIx(trader.publicKey, configSol, 2)!], signer: trader })
    const n0 = await send('open_chunk(0) again: the first chunk has been open since the launch', { instructions: [reg.openChunkIx(trader.publicKey, configSol, 0)!], signer: trader })
    ok(!!n2 && !!n0 && !before2.includes('none') && (await bytesOfWatched()) === before2, 'both land and write nothing: the root, the index and the pages of chunk 0 and chunk 2 are byte for byte what they were')
    const x8 = await send('open_chunk(3) while chunk 2 holds two rows of three (must fail)', { instructions: [reg.openChunkIx(trader.publicKey, configSol, 3)!], signer: trader, expectError: C.ChunkNotFull })
    if (x8 === 'refused') remark('refused: the chunk after the current one opens only when the current one is full (ChunkNotFull)')
    const x9 = await send('open_chunk(4) while chunk 2 is the current one (must fail)', { instructions: [reg.openChunkIx(trader.publicKey, configSol, 4)!], signer: trader, expectError: C.ChunkNotNext })
    if (x9 === 'refused') remark('refused: no chunk is skipped (ChunkNotNext)')
    const p2 = await coldOf(configSol, 2), q2 = await meterOf(configSol, 2)
    const rents2 = [await rentOf(reg.PAGE_HEADER_LEN + 2 * reg.COLD_ENTRY_LEN), await rentOf(reg.PAGE_HEADER_LEN + 2 * reg.HOT_ENTRY_LEN)]
    ok(!!p2 && !!q2 && p2.h.count === 2 && q2.h.count === 2 && p2.lamports === rents2[0] && q2.lamports === rents2[1], 'chunk 2\'s pages, which nobody funded, hold their rent exactly (the control to section 3)', `cold ${p2?.lamports} (rent ${rents2[0]}), meter ${q2?.lamports} (rent ${rents2[1]})`)
    const lu = await launch(8, 'USDC')
    const iu = await indexOf(configUsdc), mu = await markerOf(lu.pool)
    ok(!!lu.r && lu.r.built.stripped.length === 0 && iu.currentChunk === 0 && iu.total.eqn(1) && !!mu && mu.chunk === 0 && mu.index === 0, 'a launch against USDC: the USDC config is still in its chunk 0 — each config fills for itself', `USDC index ${iu.currentChunk} / ${iu.total}; marker ${at(mu)}`)

    console.log(`\n6. THE LISTS READ ALL THREE CHUNKS\n${line()}`)
    // what was made, with the activation point the chain stores for each, newest first
    const acts = await Promise.all(made.map(async m => ({ ...m, activation: (await dbc.poolByMint(m.mint))!.pool.poolState.activationPoint.toNumber() })))
    const newestFirst = [...acts].sort((x, y) => y.activation - x.activation)
    const strictly = newestFirst.every((x, i) => i === 0 || x.activation < newestFirst[i - 1].activation)
    const names = (pools: PublicKey[]) => pools.map(p => acts.find(x => x.pool.equals(p))?.name ?? p.toBase58().slice(0, 6)).join(', ')
    const same = (got: PublicKey[], want: PublicKey[]) => got.length === want.length && got.every((p, i) => p.equals(want[i]))
    const places = await reg.configPlaces(conn)
    const solPlace = places.find(p => p.config.equals(configSol)), usdcPlace = places.find(p => p.config.equals(configUsdc))
    const pages = (await reg.pageAddresses(configSol, conn)).length
    const shared = newestFirst.filter((x, i) => i > 0 && x.activation === newestFirst[i - 1].activation).map(x => x.name)
    const not = [acts.length === 9 ? '' : `${acts.length} tokens, not nine`, strictly ? '' : `an activation second shared (${shared.join(', ') || 'out of order'})`, solPlace?.currentChunk === 2 && solPlace.total === 8 ? '' : 'the SOL config\'s place', usdcPlace?.currentChunk === 0 && usdcPlace.total === 1 ? '' : 'the USDC config\'s place', pages === 3 ? '' : `${pages} page addresses, not three`].filter(Boolean)
    ok(not.length === 0,
        'nine tokens, each with its own activation second; the SOL config is in chunk 2 with eight pools, the USDC config in chunk 0 with one', `SOL ${solPlace?.currentChunk} / ${solPlace?.total}, USDC ${usdcPlace?.currentChunk} / ${usdcPlace?.total}${not.length ? ' — NOT: ' + not.join('; ') : ''}`)
    const all = (await reg.registeredPools(configSol, conn)) ?? []
    const wantRows = [[0, 0, 'token 1'], [0, 1, 'token 2'], [0, 2, 'token 3'], [1, 0, 'token 4'], [1, 1, 'the bare token'], [1, 2, 'token 5'], [2, 0, 'token 6'], [2, 1, 'token 7']] as const
    ok(all.length === 8 && wantRows.every(([chunk, index, name], i) => all[i].chunk === chunk && all[i].index === index && all[i].pool.equals(acts.find(x => x.name === name)!.pool)),
        'the whole-page reader returns the eight SOL pools row by row: three, three and two', all.map(r => `${r.chunk}:${r.index}`).join(' '))
    for (const limit of [3, 5, 100]) {
        const got = (await reg.newlyLaunched(limit, conn)).map(r => r.pool), want = newestFirst.slice(0, limit).map(x => x.pool)
        ok(same(got, want), `"New Token" (${limit === 100 ? 'the hundred the page shows' : 'the newest ' + limit}): ${limit === 3 ? 'the tail of chunk 2 and of the USDC page' : limit === 5 ? 'chunk 2 and, filled up from its end, chunk 1' : 'all nine, across the three chunks'}, newest first`, names(got))
    }
    const now = Math.floor(Date.now() / 1000)
    const trending = await reg.trending(100, now, conn)
    ok(trending.length === 9 && acts.every(x => trending.some(t => t.pool.equals(x.pool))), 'the exact Trending reference lists all nine (every meter page of both configs)', `${trending.length}`)
    const { ListReader } = await import('../lib/catalog.ts')
    const reader = new ListReader(conn)
    const shown = { new: await reader.order('new', now), trending: await reader.order('trending', now), all: await reader.order('all', now) }
    const keyed = (rows: { pool: string }[]) => rows.map(r => new PublicKey(r.pool))
    ok(same(keyed(shown.new), newestFirst.map(x => x.pool)) && shown.trending.length === 9 && shown.all.length === 9 && acts.every(x => shown.trending.some(r => r.pool === x.pool.toBase58()) && shown.all.some(r => r.pool === x.pool.toBase58())),
        'the app\'s own list reader (lib/catalog.ts): New in the same order, Trending and the catalog with all nine', `new ${shown.new.length}, trending ${shown.trending.length}, all ${shown.all.length}`)
    console.log(`\n7. AFTER THE LAUNCH RAMP: TRENDING RANKS ACROSS THE CHUNKS\n${line()}`)
    // The registry scores nothing in a pool's first 180 s, and the first touch after them is a snapshot too (its gap began
    // inside the ramp). So: wait until token 4 has left its ramp, then two buys each of token 4 (chunk 1) and token 1
    // (chunk 0) — the first is the snapshot, the second scores its fee.
    const tok = (name: string) => acts.find(x => x.name === name)!
    const chainNow = async () => (await conn.getBlockTime(await conn.getSlot('confirmed'))) ?? Math.floor(Date.now() / 1000)
    const wait = tok('token 4').activation + reg.RAMP_SECONDS + 5 - await chainNow()
    if (wait > 0) { console.log(`       waiting ${wait} s until token 4 has left its launch ramp`); await pause(wait * 1_000) }
    const after = [await buy(tok('token 4').mint, 0.2), await buy(tok('token 1').mint, 0.2), await buy(tok('token 4').mint, 0.5), await buy(tok('token 1').mint, 0.2)]
    const now2 = await chainNow()
    const ranked = await reg.trending(100, now2, conn)
    ok(after.every(x => !!x.r && x.r.built.stripped.length === 0) && ranked.length === 9 && ranked[0].pool.equals(tok('token 4').pool) && ranked[1].pool.equals(tok('token 1').pool) && ranked[0].score.gt(ranked[1].score) && ranked[1].score.gtn(0) && ranked[2].score.isZero(),
        'the exact Trending reference: token 4 (chunk 1, the larger scored buy) first, token 1 (chunk 0) second, the seven others at 0', ranked.slice(0, 3).map(r => `${names([r.pool])} ${r.score}`).join(', '))
    const shown2 = await new ListReader(conn).order('trending', now2)
    ok(shown2.length === 9 && shown2[0].pool === tok('token 4').pool.toBase58() && shown2[1].pool === tok('token 1').pool.toBase58() && (shown2[0].trendScore ?? 0) > (shown2[1].trendScore ?? 0) && (shown2[1].trendScore ?? 0) > 0,
        'the app\'s Trending shows the same two first, in that order', shown2.slice(0, 3).map(r => `${names([new PublicKey(r.pool)])} ${r.trendScore}`).join(', '))
}

// ============================================================================
const partial = phase === 'rewards' && !process.env.REHEARSAL_WRAPPER
const expected = EXPECTED[phase] - (partial ? WRAPPER_CHECKS : 0)
const short = checks !== expected
const verdict = failed ? `${failed} OF ${checks} CHECKS FAILED${short ? ` (${expected} were to run)` : ''}`
    : short ? `${checks} CHECKS RAN AND HELD, ${expected} ARE EXPECTED — NOT A PASS: ${skipped.length ? skipped.join('; ') : 'the phase ran with more or fewer cases than the count above knows'}`
    : `${checks} CHECKS, ALL PASS`
console.log(`\n${line('=')}\n${verdict}${partial ? `\nA PARTIAL RUN: REHEARSAL_WRAPPER unset — with the wrapper deployed this phase counts ${EXPECTED[phase]}.` : ''}\n${line('=')}`)
process.exit(failed || short ? 1 : 0)
