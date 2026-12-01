/**
 * THE ADVERSARIAL RUN: hostile transactions against the DEPLOYED programs on the
 * rehearsal's validator, after its ten phases. The rehearsal proves the honest paths, the
 * unit tests the arithmetic; this file sends what an attacker would send and demands that
 * each is refused for the right reason — by the right program, with the expected code — and
 * that the honest control beside it lands, so a refusal is never the harness being broken.
 *
 *   node --experimental-strip-types rehearsal/attack.mts
 *
 * Needs the rehearsal's environment and state (REHEARSAL_KEYS,
 * REHEARSAL_STATE, the NEXT_PUBLIC_* variables) after the ten phases — it
 * reads what `launch`, `graduate` and `usdc` left in the state file, and its
 * burns need the hour `record 30` covered; the payer must still be the
 * programs' upgrade authority (section 6 tries an upgrade with a stranger's
 * key: MONEY_SO names the file the command is given — the CLI refuses before it reads it).
 *
 * THE TOTAL IS COMPARED. Every case that is left out says so through `skip`,
 * and a total other than the expected one is not a pass.
 *
 * The sections: 1 the vault cannot be touched directly; 2 the claims;
 * 3 the burn (the sandwich among them); 4 the stars; 5 the registry;
 * 6 the programs' authority; 7 the slots, the CPI surface, the orderings
 * (7.1 to 7.7); 8 the rebate.
 *
 * Expected codes: ours from 7000 (money) and 7500 (registry); Anchor's
 * account constraints 2000–2015 and 3000–3017 (ConstraintSeeds 2006,
 * ConstraintAddress 2012, AccountOwnedByWrongProgram 3007, …); the token
 * programs' OwnerMismatch 4; the system program's 0 for "already in use".
 * A refusal is accepted when the FAILING PROGRAM is the one named and the
 * code is in the set named; the actual code is printed beside it.
 */
import { readFileSync, existsSync, writeFileSync, rmSync } from 'fs'
import { spawnSync } from 'child_process'
import {
    Connection, Keypair, PublicKey, SystemProgram, LAMPORTS_PER_SOL, TransactionInstruction, TransactionMessage, VersionedTransaction, SYSVAR_CLOCK_PUBKEY, ComputeBudgetProgram,
    type AccountMeta,
} from '@solana/web3.js'
import {
    getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, createCloseAccountInstruction,
    createBurnInstruction, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, createSyncNativeInstruction, createSetAuthorityInstruction, AuthorityType,
    createInitializeMultisigInstruction, createTransferCheckedInstruction,
} from '@solana/spl-token'
import { generateKeyPairSync } from 'crypto'
import BN from 'bn.js'
import type { Optional, BuiltTx } from '../lib/tx.ts'
import type { ProgramEvent } from '../lib/burn.ts'

const KEYS = process.env.REHEARSAL_KEYS ?? 'rehearsal/keys'
const STATE = process.env.REHEARSAL_STATE ?? 'rehearsal/state.json'
const RPC = process.env.NEXT_PUBLIC_RPC_URL ?? 'http://127.0.0.1:8899'
const MONEY_SO = process.env.MONEY_SO ?? ''
for (const v of ['NEXT_PUBLIC_BURN_PROGRAM', 'NEXT_PUBLIC_REGISTRY_PROGRAM', 'NEXT_PUBLIC_CONFIG_SOL', 'NEXT_PUBLIC_CONFIG_USDC', 'NEXT_PUBLIC_APP_FEE_WALLET'])
    if (!process.env[v]) { console.error(`${v} is not set`); process.exit(2) }

const burn = await import('../lib/burn.ts')
const dbc = await import('../lib/dbc.ts')
const damm = await import('../lib/damm.ts')
const reg = await import('../lib/registry.ts')
const tx = await import('../lib/tx.ts')
const pump = await import('../lib/pumpswap.ts')
const { lookupTables } = await import('../lib/lookup.ts')
const { QUOTES } = await import('../lib/constants.ts')
const buildMjs = await import('../scripts/build.mjs')

const conn = new Connection(RPC, 'confirmed')
const keypair = (name: string) => Keypair.fromSecretKey(new Uint8Array(JSON.parse(readFileSync(`${KEYS}/${name}.json`, 'utf8'))))
const payer = keypair('payer')
const state: Record<string, any> = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}
if (!state.launch || !state.graduate?.dammPool || !state.usdc) { console.error('run the rehearsal\'s ten phases first (this run reads the state of launch, graduate and usdc)'); process.exit(2) }

let checks = 0, failed = 0
const EXPECTED_FULL = 255
const EXPECTED = EXPECTED_FULL - (MONEY_SO ? 0 : 1) - (process.env.REHEARSAL_WRAPPER ? 0 : 4)
const skipped: string[] = []
/** A case that cannot run in the state the chain is in: said aloud and kept for the last line — the total will be short by it. */
const skip = (why: string) => { skipped.push(why); console.log(`   (skipped: ${why})`) }
const ok = (cond: boolean, what: string, detail = '') => { checks++; if (!cond) failed++; console.log(`  ${cond ? 'OK  ' : 'FAIL'}  ${what}${detail ? '  — ' + detail : ''}`) }
const line = (c = '-', n = 92) => c.repeat(n)
const sol = (l: BN | number | bigint) => (Number(l.toString()) / LAMPORTS_PER_SOL).toFixed(6)
const tokens = async (account: PublicKey) => { const i = await conn.getAccountInfo(account); return i && i.data.length >= 72 ? new BN(i.data.subarray(64, 72), 'le') : new BN(0) }
const a = burn.burnAddresses()!
const registry = reg.registryProgram()!
const configSol = new PublicKey(QUOTES.SOL.config), configUsdc = new PublicKey(QUOTES.USDC.config)
const k = (pubkey: PublicKey, isWritable = false, isSigner = false): AccountMeta => ({ pubkey, isWritable, isSigner })

// --- the two ways to send ------------------------------------------------------------------------
type Refusal = { program: PublicKey | PublicKey[]; codes: number[] | 'any'; label: string }
const ours = (...codes: number[]): Refusal => ({ program: a.program, codes, label: 'the money program' })
const regc = (...codes: number[]): Refusal => ({ program: registry, codes, label: 'the registry' })
const anchorConstraint = (program: PublicKey, label: string): Refusal => ({ program, codes: [2000, 2001, 2002, 2003, 2004, 2006, 2012, 2014, 2015, 3002, 3007, 3012], label })
const anchorSeeds = (program: PublicKey, label: string): Refusal => ({ program, codes: [2006], label })
const anchorAddress = (program: PublicKey, label: string): Refusal => ({ program, codes: [2012], label })
const token = (...codes: number[]): Refusal => ({ program: [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID], codes, label: 'a token program' })
const dbcRefuses = (...codes: number[]): Refusal => ({ program: burn.DBC_PROGRAM, codes, label: 'the DBC program' })
const dammRefuses = (...codes: number[]): Refusal => ({ program: burn.DAMM_V2_PROGRAM, codes, label: 'the DAMM v2 program' })

/**
 * Simulates one transaction WITHOUT the app's guard (nothing here is an
 * optional rider — every instruction is the attack) and reads the failing
 * instruction, its program and its custom code off the result.
 */
async function hostile(label: string, instructions: TransactionInstruction[], expect: Refusal, signers: Keypair[] = [payer]): Promise<void> {
    const tables = await lookupTables(conn)
    const { blockhash } = await conn.getLatestBlockhash()
    const msg = new TransactionMessage({ payerKey: signers[0].publicKey, recentBlockhash: blockhash, instructions }).compileToV0Message(tables)
    const vtx = new VersionedTransaction(msg)
    vtx.sign(signers)
    const sim = await conn.simulateTransaction(vtx, { sigVerify: true, replaceRecentBlockhash: false })
    const f = tx.instructionFailure(sim.value)
    if (!f) { ok(false, `${label}: NOT refused — it simulates clean`, `${sim.value.unitsConsumed} CU`); return }
    const keys = msg.getAccountKeys({ addressLookupTableAccounts: tables })
    const programOf = keys.get(msg.compiledInstructions[f.index].programIdIndex)!
    // the program that raised the error may be an inner one (a token program, or Meteora's, inside ours): the FIRST "failed"
    // line in log order is the innermost
    const logs = sim.value.logs ?? []
    const failedLines = logs.filter(l => /^Program \w+ failed/.test(l))
    const raised = failedLines[0]?.match(/^Program (\w+) failed/)?.[1]
    const raisedPk = raised ? new PublicKey(raised) : programOf
    const programOk = [expect.program].flat().some(p => raisedPk.equals(p))
    const codeOk = expect.codes === 'any' ? f.custom !== null : f.custom !== null && expect.codes.includes(f.custom)
    const detail = `refused by ${raised ? raised.slice(0, 8) + '…' : '?'} with ${f.custom !== null ? f.custom : JSON.stringify(f.raw)}${f.custom !== null && f.custom >= 7000 ? ` (${nameOf(f.custom)})` : ''}`
    const named = (c: number) => nameOf(c) === String(c) ? String(c) : `${c} ${nameOf(c)}`   // a code this file has no name for is printed once, not twice
    ok(programOk && codeOk, `${label} → refused by ${expect.label}${expect.codes === 'any' ? '' : ` with ${expect.codes.length === 1 ? named(expect.codes[0]) : 'one of ' + expect.codes.join('/')}`}`, detail)
}
const BURN_ERRORS = ['BelowMinimum', 'WrongMint', 'EmptyPool', 'PoolTooThin', 'MathOverflow', 'DeliveredTooLittle', 'WrongReserveAccount', 'BadTokenAccount', 'SpendOutOfRange', 'WrongTokenProgram', 'PriceHistoryTooThin', 'DeliveryAboveMax', 'StarCountOutOfRange', 'NotAMint', 'UnknownConfig', 'AllowanceExhausted', 'PumpPoolUnexpected', 'NotVaultOwned', 'NoFeeTransfer', 'RewardTwice', 'WrongPot', 'RewardNotTopLevel', 'NoTrade']
const REG_ERRORS = ['UnknownConfig', 'NotAPool', 'WrongPda', 'ChunkFull', 'ChunkNotNext', 'ChunkNotFull', 'PagesOutOfStep', 'NotRegistered', 'RowOutOfRange', 'NotMigrated', 'WrongPosition', 'PositionNotBetter', 'DammPoolMissing', 'WrongDammPool']
const nameOf = (c: number) => c >= 7500 ? (REG_ERRORS[c - 7500] ?? '?') : c >= 7000 ? (BURN_ERRORS[c - 7000] ?? '?') : c >= 2000 && c < 3100 ? 'anchor' : String(c)
const E = Object.fromEntries(BURN_ERRORS.map((n, i) => [n, 7000 + i])) as Record<string, number>
const R = Object.fromEntries(REG_ERRORS.map((n, i) => [n, 7500 + i])) as Record<string, number>

/**
 * The honest control: the app's path (guard, compute limit, size), signed, sent, confirmed.
 * `again`: a custom error with which a LANDED control is no failure but a reason to quote once more; the answer is
 * then 'again'. The one case is the last buy of a curve in the pool's first three minutes — see `send` in
 * rehearsal.mts. `counted: false`: a control that landed prints its line and is no check of its own — the buys of a
 * loop whose number the chain decides; one that does not land is a failed check all the same.
 */
type Landed = { signature: string; slot: number; built: BuiltTx }
async function honest(label: string, instructions: TransactionInstruction[], signer?: Keypair, extraSigners?: Keypair[], optional?: Optional[]): Promise<Landed | null>
async function honest(label: string, instructions: TransactionInstruction[], signer: Keypair, extraSigners: Keypair[], optional: Optional[] | undefined, again: number | undefined, counted?: boolean): Promise<Landed | 'again' | null>
async function honest(label: string, instructions: TransactionInstruction[], signer = payer, extraSigners: Keypair[] = [], optional?: Optional[], again?: number, counted = true): Promise<Landed | 'again' | null> {
    let built: BuiltTx
    try { built = await tx.buildTx({ payer: signer.publicKey, instructions, optional, extraSigners, conn, lookupTables: await lookupTables(conn) }) }
    catch (e: any) { ok(false, `${label}: refused — ${e.message?.slice(0, 160)}`, (e.logs ?? []).slice(-3).join(' | ')); return null }
    built.tx.sign([signer, ...extraSigners])
    const signature = await conn.sendRawTransaction(built.tx.serialize(), { skipPreflight: true })
    try {
        const { slot } = await tx.confirmSignature(signature, built.lastValidBlockHeight, { conn, witnesses: [conn], blockhash: built.blockhash })
        const how = `${built.unitsConsumed.toLocaleString('en-US')} CU, ${built.size} bytes${built.stripped.length ? ', stripped ' + built.stripped.map(s => s.kind).join('+') : ''}, slot ${slot}`
        if (counted) ok(true, `${label} (the honest control) landed`, how); else console.log(`        ${label}: landed  — ${how}`)
        return { signature, slot, built }
    } catch (e: any) {
        if (again != null && new RegExp(`"Custom":${again}\\b`).test(String(e.message))) { console.log(`       ${label}: landed one fee step after its quote and was refused with ${again} — quoted again`); return 'again' as const }
        ok(false, `${label}: landed and failed — ${e.message?.slice(0, 160)}`); return null
    }
}
/** Sends a signed transaction raw and expects the NODE to refuse it (no simulation can show a missing signature). */
async function unsendable(label: string, instructions: TransactionInstruction[], signers: Keypair[], expectMessage: RegExp) {
    const { blockhash } = await conn.getLatestBlockhash()
    const msg = new TransactionMessage({ payerKey: signers[0].publicKey, recentBlockhash: blockhash, instructions }).compileToV0Message()
    const vtx = new VersionedTransaction(msg)
    vtx.sign(signers)
    try {
        const sig = await conn.sendRawTransaction(vtx.serialize(), { skipPreflight: false })
        ok(false, `${label}: the node ACCEPTED it`, sig)
    } catch (e: any) {
        ok(expectMessage.test(String(e.message)), `${label} → the node refuses it: ${expectMessage.source}`, String(e.message).slice(0, 120))
    }
}
/** Sends a transaction PAST the simulation and waits for it: `refused` when it landed and FAILED with one of `codes`. */
async function sentAndRefused(instructions: TransactionInstruction[], signers: Keypair[], codes: number[]): Promise<{ refused: boolean; said: string }> {
    const { blockhash } = await conn.getLatestBlockhash()
    const vtx = new VersionedTransaction(new TransactionMessage({ payerKey: signers[0].publicKey, recentBlockhash: blockhash, instructions }).compileToV0Message(await lookupTables(conn)))
    vtx.sign(signers)
    const sig = await conn.sendRawTransaction(vtx.serialize(), { skipPreflight: true })
    for (let i = 0; i < 75; i++) {
        const st = (await conn.getSignatureStatuses([sig])).value[0]
        if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) {
            const custom = (st.err as { InstructionError?: [number, { Custom?: number }] } | null)?.InstructionError?.[1]?.Custom
            return { refused: typeof custom === 'number' && codes.includes(custom), said: st.err ? JSON.stringify(st.err) : 'NO error: it landed' }
        }
        await new Promise(res => setTimeout(res, 400))
    }
    return { refused: false, said: 'nothing: not seen on the chain within 30 s' }
}
const bs58 = (await import('bs58')).default
/** The `Burned` events of a landed transaction, off its inner instructions (event CPI), in their order. */
async function burnedEvents(signature: string) {
    const t = await conn.getTransaction(signature, { maxSupportedTransactionVersion: 1, commitment: 'confirmed' })
    if (!t?.meta) return []
    const all = t.transaction.message.getAccountKeys({ accountKeysFromLookups: t.meta.loadedAddresses })
    const inner = (t.meta.innerInstructions ?? []).flatMap(i => i.instructions.map(ix => ({ programId: all.get(ix.programIdIndex)!, data: bs58.decode(ix.data) })))
    return burn.parseEventsFromInner(inner).filter(e => e.kind === 'Burned') as Extract<ProgramEvent, { kind: 'Burned' }>[]
}
const burnedEvent = async (signature: string) => (await burnedEvents(signature))[0] ?? null
const burnIxOf = (ixs: TransactionInstruction[]) => ixs.find(ix => ix.programId.equals(a.program))!
const withKey = (ix: TransactionInstruction, index: number, pubkey: PublicKey): TransactionInstruction => {
    const keys = ix.keys.map((m, i) => i === index ? { ...m, pubkey } : m)
    return new TransactionInstruction({ programId: ix.programId, keys, data: ix.data })
}
const swapKeys = (ix: TransactionInstruction, i: number, j: number): TransactionInstruction => {
    const keys = [...ix.keys]; const t = keys[i].pubkey; keys[i] = { ...keys[i], pubkey: keys[j].pubkey }; keys[j] = { ...keys[j], pubkey: t }
    return new TransactionInstruction({ programId: ix.programId, keys, data: ix.data })
}
const withData = (ix: TransactionInstruction, data: Buffer) => new TransactionInstruction({ programId: ix.programId, keys: ix.keys, data })
const u64 = (n: BN) => n.toArrayLike(Buffer, 'le', 8)

// --- the cast ------------------------------------------------------------------------------------
console.log(line('='))
console.log(`THE ADVERSARIAL RUN — hostile transactions against the deployed programs on ${RPC}`)
console.log(line('='))
const mallory = Keypair.generate()   // the attacker: a throwaway key on the local validator
await conn.confirmTransaction(await conn.requestAirdrop(mallory.publicKey, 200 * LAMPORTS_PER_SOL), 'confirmed')
const payerNippin = getAssociatedTokenAddressSync(burn.NIPPIN_MINT, payer.publicKey, false, TOKEN_2022_PROGRAM_ID)
const malloryNippin = getAssociatedTokenAddressSync(burn.NIPPIN_MINT, mallory.publicKey, false, TOKEN_2022_PROGRAM_ID)
const malloryWsol = getAssociatedTokenAddressSync(burn.WSOL_MINT, mallory.publicKey, false, TOKEN_PROGRAM_ID)
const malloryUsdc = getAssociatedTokenAddressSync(burn.USDC_MINT, mallory.publicKey, false, TOKEN_PROGRAM_ID)
const feeWallet = new PublicKey(process.env.NEXT_PUBLIC_APP_FEE_WALLET!)
const payerUsdc = getAssociatedTokenAddressSync(burn.USDC_MINT, payer.publicKey, false, TOKEN_PROGRAM_ID)
{
    const fund = [
        createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, malloryNippin, mallory.publicKey, burn.NIPPIN_MINT, TOKEN_2022_PROGRAM_ID),
        createTransferCheckedInstruction(payerNippin, burn.NIPPIN_MINT, malloryNippin, payer.publicKey, BigInt(5_000_000) * BigInt(1_000_000), 6, [], TOKEN_2022_PROGRAM_ID),
        createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, malloryUsdc, mallory.publicKey, burn.USDC_MINT, TOKEN_PROGRAM_ID),
        createTransferInstruction(payerUsdc, malloryUsdc, payer.publicKey, BigInt(1_000) * BigInt(1_000_000), [], TOKEN_PROGRAM_ID),
        createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, malloryWsol, mallory.publicKey, burn.WSOL_MINT, TOKEN_PROGRAM_ID),
        SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: malloryWsol, lamports: 2 * LAMPORTS_PER_SOL }),
        createSyncNativeInstruction(malloryWsol),
    ]
    await honest('mallory is funded: 200 SOL, 5,000,000 NIPPIN, 1,000 USDC, 2 WSOL', fund)
}
const launched = (await dbc.poolByMint(new PublicKey(state.launch.mint)))!
const usdcPool = (await dbc.poolByMint(new PublicKey(state.usdc.mint)))!
const dammPool = (await damm.dammPoolOf(launched))!
console.log(`  payer ${payer.publicKey.toBase58()}   mallory ${mallory.publicKey.toBase58()}`)
console.log(`  the launched pool ${launched.address.toBase58()} (migrated: ${launched.pool.poolState.isMigrated}), its DAMM pool ${dammPool.address.toBase58()}; the USDC pool ${usdcPool.address.toBase58()}`)
const s0 = (await burn.burnState(conn))!
console.log(`  vault ${sol(s0.waitingRaw)} SOL / ${s0.waitingUsdcRaw.toNumber() / 1e6} USDC; coverage ${s0.history?.coverage}; ramp ${s0.ramp?.discountBps} bps, burnable ${s0.ramp?.burnableNow}`)
ok((s0.history?.coverage ?? 0) >= 30 && !!s0.ramp?.burnableNow, 'the hour is covered and a burn is possible (the substrate is in place)')

// ================================================================================================
console.log(`\n1. THE VAULT CANNOT BE TOUCHED EXCEPT THROUGH THE PROGRAM\n${line()}`)
{
    await hostile('mallory transfers from the vault\'s WSOL account', [
        createTransferInstruction(a.vaultQuote, malloryWsol, mallory.publicKey, 1_000_000n, [], TOKEN_PROGRAM_ID),
    ], token(4), [mallory])
    await hostile('mallory closes the vault\'s WSOL account to himself', [
        createCloseAccountInstruction(a.vaultQuote, mallory.publicKey, mallory.publicKey, [], TOKEN_PROGRAM_ID),
    ], token(4), [mallory])
    await hostile('mallory burns the vault\'s NIPPIN (the balance check comes first in the token program: 1 = insufficient funds, else 4)', [
        createBurnInstruction(a.vaultNippin, burn.NIPPIN_MINT, mallory.publicKey, 1n, [], TOKEN_2022_PROGRAM_ID),
    ], token(1, 4), [mallory])
    await hostile('mallory makes himself the owner of the vault\'s NIPPIN account', [
        createSetAuthorityInstruction(a.vaultNippin, mallory.publicKey, AuthorityType.AccountOwner, mallory.publicKey, [], TOKEN_2022_PROGRAM_ID),
    ], token(4), [mallory])
    await hostile('mallory makes himself the owner of the vault\'s WSOL account', [
        createSetAuthorityInstruction(a.vaultQuote, mallory.publicKey, AuthorityType.AccountOwner, mallory.publicKey, [], TOKEN_PROGRAM_ID),
    ], token(4), [mallory])
    await hostile('mallory transfers from the vault\'s USDC account', [
        createTransferInstruction(a.vaultUsdc, malloryUsdc, mallory.publicKey, 1n, [], TOKEN_PROGRAM_ID),
    ], token(4), [mallory])
    // the PDAs have no key: a transaction that names them as signers cannot be signed by anyone
    const vaultAsSigner = createTransferInstruction(a.vaultQuote, malloryWsol, a.vaultAuthority, 1_000_000n, [], TOKEN_PROGRAM_ID)
    await unsendable('the vault PDA named as the signer of a transfer, without our program', [vaultAsSigner], [mallory], /[Ss]ignature verification|[Mm]issing signature/)
    // the claimer PDA named as the DBC fee claimer, without our program: a hand-built claim_trading_fee
    const claimIx = burn.claimCurveFeeIx({ config: configSol, pool: launched.address, baseMint: launched.pool.poolState.baseMint, quoteMint: burn.WSOL_MINT, baseTokenProgram: TOKEN_PROGRAM_ID })!
    const inner = claimIx.keys   // [stats, claimer, pool_authority, config, pool, vault_base, vault_quote, base_vault, quote_vault, base_mint, quote_mint, base_tp, quote_tp, dbc_event, dbc_program, …]
    const direct = new TransactionInstruction({
        programId: burn.DBC_PROGRAM,
        keys: [k(inner[2].pubkey), k(inner[3].pubkey), k(inner[4].pubkey, true), k(malloryNippin, true), k(malloryWsol, true), k(inner[7].pubkey, true), k(inner[8].pubkey, true),
            k(inner[9].pubkey), k(inner[10].pubkey), k(a.claimer, false, true), k(inner[11].pubkey), k(inner[12].pubkey), k(inner[13].pubkey), k(burn.DBC_PROGRAM)],
        data: Buffer.concat([Buffer.from([0x08, 0xec, 0x59, 0x31, 0x98, 0x7d, 0xb1, 0x51]), u64(new BN(0)), u64(new BN('18446744073709551615'))]),
    })
    await unsendable('the claimer PDA named as the DBC fee claimer, signed by nobody (a direct claim_trading_fee into mallory\'s accounts)', [direct], [mallory], /[Ss]ignature verification|[Mm]issing signature/)
}

// ================================================================================================
console.log(`\n2. THE CLAIMS\n${line()}`)
let foreignPool: PublicKey | null = null, foreignConfig: Keypair | null = null, foreignMint: Keypair | null = null
let freshDamm: Awaited<ReturnType<typeof damm.dammPoolOf>> = null, fresh: Awaited<ReturnType<typeof dbc.poolByMint>> = null
{
    const base = launched.pool.poolState.baseMint
    const claim = burn.claimCurveFeeIx({ config: configSol, pool: launched.address, baseMint: base, quoteMint: burn.WSOL_MINT, baseTokenProgram: TOKEN_PROGRAM_ID })!
    // CrankClaim keys: 0 stats 1 claimer 2 pool_authority 3 config 4 pool 5 vault_base 6 vault_quote 7 base_vault 8 quote_vault 9 base_mint 10 quote_mint 11 base_tp 12 quote_tp 13 dbc_event 14 dbc_program
    await hostile('crank_claim paying into mallory\'s WSOL account instead of the vault\'s', [withKey(claim, 6, malloryWsol)], ours(E.WrongReserveAccount, E.NotVaultOwned))
    await hostile('crank_claim with mallory\'s NIPPIN account in the base-receiver slot', [withKey(claim, 5, malloryNippin)], ours(E.NotVaultOwned))
    await hostile('crank_claim with the USDC config and a SOL pool (config and pool disagree)', [withKey(claim, 3, configUsdc)], ours(E.WrongMint))
    await hostile('crank_claim with the pool of another config in the pool slot', [withKey(claim, 4, usdcPool.address)], dbcRefuses(2001))
    await hostile('crank_claim with mallory\'s account in the stats slot', [withKey(claim, 0, mallory.publicKey)], anchorConstraint(a.program, 'the money program (an account constraint)'))
    const creation = burn.claimCreationFeeIx({ config: configSol, pool: launched.address })!
    // CrankClaimCreationFee keys: 0 stats 1 claimer 2 config 3 pool 4 vault_quote 5 dbc_event 6 dbc_program 7 quote_tp
    await hostile('crank_claim_creation_fee paying into mallory\'s WSOL account', [withKey(creation, 4, malloryWsol)], ours(E.WrongReserveAccount, E.NotVaultOwned))
    await honest('crank_claim on the launched pool (nothing new to claim is still a valid claim)', [claim])

    // a stranger's config that names OUR claimer as fee claimer, and a pool under it
    console.log('\n   a stranger creates a DBC config naming our claimer PDA as fee claimer, and launches a token under it')
    foreignConfig = Keypair.generate(); foreignMint = Keypair.generate()
    const params = buildMjs.build(buildMjs.QUOTES.SOL)
    const ctx = await dbc.client.partner.createConfig({ config: foreignConfig.publicKey, feeClaimer: a.claimer, leftoverReceiver: buildMjs.LEFTOVER_RECEIVER, quoteMint: burn.WSOL_MINT, payer: mallory.publicKey, ...params })
    const rc = await honest('the stranger\'s config is created (the DBC program lets anyone name any fee claimer)', [...ctx.instructions], mallory, [foreignConfig])
    if (rc) {
        const ptx = await dbc.client.creator.createPool({ name: 'Stranger', symbol: 'STRN', uri: 'https://arweave.net/stranger-placeholder-document-0000000000', payer: mallory.publicKey, poolCreator: mallory.publicKey, config: foreignConfig.publicKey, baseMint: foreignMint.publicKey })
        const rp = await honest('a token launched under the stranger\'s config', [...ptx.instructions], mallory, [foreignMint])
        if (rp) {
            foreignPool = (await import('@meteora-ag/dynamic-bonding-curve-sdk')).deriveDbcPoolAddress(burn.WSOL_MINT, foreignMint.publicKey, foreignConfig.publicKey)
            const fclaim = burn.claimCurveFeeIx({ config: foreignConfig.publicKey, pool: foreignPool, baseMint: foreignMint.publicKey, quoteMint: burn.WSOL_MINT, baseTokenProgram: TOKEN_PROGRAM_ID })!
            await hostile('crank_claim on the stranger\'s pool (our claimer named, the config not ours)', [fclaim], ours(E.UnknownConfig))
            const fcreation = burn.claimCreationFeeIx({ config: foreignConfig.publicKey, pool: foreignPool })!
            await hostile('crank_claim_creation_fee on the stranger\'s pool', [fcreation], ours(E.UnknownConfig))
        }
    }
    // a FRESH token, graduated here, so that the migration transaction is in the ledger (the rehearsal's first migration lies
    // before the validator's pruned blockstore): the migration lookup is tested on it
    console.log('\n   a fresh token is launched by mallory and bought to graduation, so the migration lookup can be tested on a migration the ledger still holds')
    {
        const mintKp = Keypair.generate()
        const built = await dbc.launchIxs({ name: 'Fresh', symbol: 'FRSH', uri: 'https://arweave.net/fresh-placeholder-document-00000000000000', creator: mallory.publicKey, baseMint: mintKp.publicKey, quote: 'SOL' })
        const rl = await honest('the fresh token launched (with its riders)', built.instructions, mallory, [mintKp], built.optional)
        if (rl) {
            fresh = (await dbc.poolByMint(mintKp.publicKey))!
            // BEFORE the token graduates mallory puts forty-five rows into the list of the address only its migration names — anyone
            // can, the address is derived from the curve pool — and the lookup reads forty candidates. Each row is a transfer of a
            // few lamports that carries the address as one more account nobody reads.
            {
                const PLANTED = 45
                const named = damm.migrationAnchor(fresh.address)
                const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash()
                let last = ''
                for (let i = 0; i < PLANTED; i++) {
                    const transfer = SystemProgram.transfer({ fromPubkey: mallory.publicKey, toPubkey: payer.publicKey, lamports: 1 + i })
                    transfer.keys.push(k(named))
                    const planted = new VersionedTransaction(new TransactionMessage({ payerKey: mallory.publicKey, recentBlockhash: blockhash, instructions: [transfer] }).compileToV0Message())
                    planted.sign([mallory])
                    last = await conn.sendRawTransaction(planted.serialize(), { skipPreflight: true })
                }
                await conn.confirmTransaction({ signature: last, blockhash, lastValidBlockHeight }, 'confirmed')
                let landed = 0
                for (let wait = 0; wait < 20 && landed < PLANTED; wait++) {
                    landed = (await conn.getSignaturesForAddress(named, { limit: 1000 })).filter(r => !r.err).length
                    if (landed < PLANTED) await new Promise(res => setTimeout(res, 500))
                }
                ok(landed === PLANTED, `${PLANTED} transactions of mallory's name the address only the fresh token's migration names, before it graduates — more than the lookup reads`, `${landed} landed`)
            }
            const largestAccepted = async (lo: BN, hi: BN) => {
                let best: BN | null = null
                for (let i = 0; i < 40 && hi.sub(lo).gtn(1); i++) {
                    const mid = lo.add(hi).divn(2)
                    try { await dbc.quoteSwap({ found: fresh!, amountInRaw: mid, sell: false }); best = mid; lo = mid } catch { hi = mid }
                }
                return best
            }
            for (let round = 0; round < 12 && !fresh.row.isMigrated; round++) {
                const left = new BN(fresh.quote.threshold * LAMPORTS_PER_SOL).sub(fresh.pool.poolState.quoteReserve)
                if (left.lten(0)) break
                let amountInRaw = BN.min(left, new BN(40 * LAMPORTS_PER_SOL))
                let q
                try { q = await dbc.quoteSwap({ found: fresh, amountInRaw, sell: false }) } catch {
                    const best = await largestAccepted(new BN(1), amountInRaw); if (!best) break
                    amountInRaw = best; q = await dbc.quoteSwap({ found: fresh, amountInRaw, sell: false })
                }
                if (left.lt(new BN(40 * LAMPORTS_PER_SOL))) {
                    const best = await largestAccepted(amountInRaw, left.muln(103).divn(100).addn(1_000_000))
                    if (best) { amountInRaw = best; q = await dbc.quoteSwap({ found: fresh, amountInRaw, sell: false }) }
                }
                const b = await dbc.swapIxs({ found: fresh, owner: mallory.publicKey, amountInRaw, sell: false, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(fresh.quote.mint) })
                const rb = await honest(`mallory buys ${sol(amountInRaw)} SOL of the fresh token (reserve ${sol(fresh.pool.poolState.quoteReserve)} of ${fresh.quote.threshold})`, b.instructions, mallory, [], b.optional, left.lt(new BN(40 * LAMPORTS_PER_SOL)) ? 6033 : undefined, false)
                if (!rb) break
                fresh = (await dbc.poolByMint(mintKp.publicKey))!   // after 'again' too: nothing was bought, the next round quotes afresh
                await new Promise(res => setTimeout(res, 1_000))
            }
            ok(new BN(fresh.quote.threshold * LAMPORTS_PER_SOL).lte(fresh.pool.poolState.quoteReserve), 'mallory\'s buys carried the fresh token\'s curve to its end, each through the app\'s path', `reserve ${sol(fresh.pool.poolState.quoteReserve)} of ${fresh.quote.threshold} SOL`)
            const { DynamicBondingCurveClient } = await import('@meteora-ag/dynamic-bonding-curve-sdk')
            const dbcClient = new DynamicBondingCurveClient(conn, 'confirmed')
            const dammConfig = new PublicKey(process.env.NEXT_PUBLIC_DAMM_MIGRATION_CONFIG || 'A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck')
            {
                const manifest = JSON.parse(readFileSync(new URL('./mainnet/manifest.json', import.meta.url), 'utf8')) as { accounts: Record<string, { address: string }> }
                const statics = Object.entries(manifest.accounts).filter(([name]) => name.startsWith('damm_v2_static_config_')).map(([name, v]) => ({ name: name.replace('damm_v2_static_config_', ''), address: new PublicKey(v.address) }))
                const states = await Promise.all(statics.map(s => damm.cpAmm.fetchConfigState(s.address).catch(() => null)))
                const ourState = await damm.cpAmm.fetchConfigState(dammConfig).catch(() => null)
                ok(statics.length === 6 && states.every(c => !!c && c.configType === 0 && c.poolCreatorAuthority.equals(burn.dbcPoolAuthority())) && !!ourState && ourState.configType === 1,
                    'the six static DAMM v2 configs of the DBC pool authority lie on this chain (mainnet\'s bytes), each static and under that authority; ours is the dynamic one', `${statics.map(s => s.name).join(', ')}`)
                for (const s of statics) {
                    const bad = await dbcClient.migration.migrateToDammV2({ payer: mallory.publicKey, pool: fresh.address, dammConfig: s.address })
                    await hostile(`the fresh pool migrated under the static ${s.name} config instead of ours`, bad.transaction.instructions, { program: burn.DAMM_V2_PROGRAM, codes: [6041], label: 'the DAMM v2 program (InvalidConfigType)' }, [mallory, bad.firstPositionNftKeypair, bad.secondPositionNftKeypair])
                }
            }
            const mig = await dbcClient.migration.migrateToDammV2({ payer: mallory.publicKey, pool: fresh.address, dammConfig })
            const rm = await honest('the fresh token migrates to DAMM v2 (mallory pays, as any keeper may)', mig.transaction.instructions.filter(ix => !ix.programId.equals(ComputeBudgetProgram.programId)), mallory, [mig.firstPositionNftKeypair, mig.secondPositionNftKeypair])
            if (rm) {
                fresh = (await dbc.poolByMint(mintKp.publicKey))!
                freshDamm = await damm.dammPoolOf(fresh)
                ok(!!freshDamm && fresh.row.isMigrated, 'the fresh pool is migrated and its DAMM pool derived', freshDamm?.address.toBase58())
            }
        }
    }
    if (fresh && freshDamm) {
        const positions = await damm.positionsFromMigration(freshDamm, mallory.publicKey)
        const ourPositions = await damm.positionsFromMigration(freshDamm, a.claimer)
        ok(positions.length === 1 && ourPositions.length === 1, 'the migration lookup finds exactly one position each for the creator and the claimer — behind mallory\'s forty-five older rows in that list', `${positions.length} / ${ourPositions.length}`)
        const firstRead = await damm.positionsFromMigration(freshDamm, a.claimer, 20, 1)
        ok(firstRead.length === 1, '…and allowed to read ONE transaction it still finds it: the pool says when it was created, and the transaction nearest that point is read first', `the pool's activation: ${freshDamm.state.activationType === 0 ? 'slot' : 'second'} ${freshDamm.state.activationPoint.toString()}`)
        const st = freshDamm.state
        const { deriveTokenVaultAddress, getTokenProgram } = await import('@meteora-ag/cp-amm-sdk')
        if (positions.length && ourPositions.length) {
            const lp = (position: PublicKey, nft: PublicKey) => burn.claimLpFeeIx({
                pool: freshDamm!.address, position, positionNftAccount: nft,
                tokenAMint: st.tokenAMint, tokenBMint: st.tokenBMint,
                tokenAVault: deriveTokenVaultAddress(st.tokenAMint, freshDamm!.address), tokenBVault: deriveTokenVaultAddress(st.tokenBMint, freshDamm!.address),
                tokenAProgram: getTokenProgram(st.tokenAFlag), tokenBProgram: getTokenProgram(st.tokenBFlag), quoteMint: burn.WSOL_MINT,
            })!
            const mine = lp(ourPositions[0].position, ourPositions[0].positionNftAccount)
            // CrankClaimLp keys: 0 stats 1 claimer 2 vault_quote 3 pool_authority 4 pool 5 position 6 vault_a 7 vault_b …
            await hostile('crank_claim_lp paying into mallory\'s accounts', [withKey(withKey(mine, 6, malloryNippin), 7, malloryWsol)], ours(E.WrongReserveAccount, E.NotVaultOwned))
            console.log('\n   mallory records a dust position of his own before the app has recorded ours')
            const { derivePositionAddress, derivePositionNftAccount } = await import('@meteora-ag/cp-amm-sdk')
            const unbudgeted = (t: { instructions: TransactionInstruction[] }) => t.instructions.filter(ix => !ix.programId.equals(ComputeBudgetProgram.programId))   // buildTx sets its own limit
            const freshRegn = await reg.poolRegistration(fresh.address, configSol)
            const freshChunk = freshRegn?.kind === 'registered' ? freshRegn.marker.chunk : 0
            const our = ourPositions[0]
            const dustNft = Keypair.generate()
            const dustPosition = derivePositionAddress(dustNft.publicKey), dustNftAccount = derivePositionNftAccount(dustNft.publicKey)
            const dustLiquidity = st.liquidity.div(new BN(1_000_000_000))
            const claimerNftAccount = getAssociatedTokenAddressSync(dustNft.publicKey, a.claimer, true, TOKEN_2022_PROGRAM_ID)
            const dustRecord = reg.recordPositionIx({ pool: fresh.address, config: configSol, chunk: freshChunk, position: dustPosition, positionNftAccount: claimerNftAccount })!
            const aIsBase = st.tokenAMint.equals(fresh.pool.poolState.baseMint)
            const baseMax = new BN(10).pow(new BN(15)), quoteMax = new BN(LAMPORTS_PER_SOL)   // ceilings; a billionth of the pool is a few thousand raw units of each
            const opened = await damm.cpAmm.createPositionAndAddLiquidity({
                owner: mallory.publicKey, pool: freshDamm.address, positionNft: dustNft.publicKey, liquidityDelta: dustLiquidity,
                maxAmountTokenA: aIsBase ? baseMax : quoteMax, maxAmountTokenB: aIsBase ? quoteMax : baseMax, tokenAAmountThreshold: burn.U64_MAX, tokenBAmountThreshold: burn.U64_MAX,
                tokenAMint: st.tokenAMint, tokenBMint: st.tokenBMint, tokenAProgram: getTokenProgram(st.tokenAFlag), tokenBProgram: getTokenProgram(st.tokenBFlag),
            })
            const d1 = await honest('mallory opens a position of his own in the fresh pool with a billionth of its liquidity', unbudgeted(opened), mallory, [dustNft])
            const dustState = d1 ? await damm.cpAmm.fetchPositionState(dustPosition) : null
            const d2 = dustState && await honest('he locks it permanently', unbudgeted(await damm.cpAmm.permanentLockPosition({ owner: mallory.publicKey, position: dustPosition, positionNftAccount: dustNftAccount, pool: freshDamm.address, unlockedLiquidity: dustState.unlockedLiquidity })), mallory)
            const d3 = d2 && await honest('and hands its NFT to a token account of the claimer (an associated account under Token-2022: anyone may open one for any owner)', [
                createAssociatedTokenAccountIdempotentInstruction(mallory.publicKey, claimerNftAccount, a.claimer, dustNft.publicKey, TOKEN_2022_PROGRAM_ID),
                createTransferCheckedInstruction(dustNftAccount, dustNft.publicKey, claimerNftAccount, mallory.publicKey, 1n, 0, [], TOKEN_2022_PROGRAM_ID),
            ], mallory)
            const row0 = await damm.registryRowPosition(fresh)
            ok(!!row0 && row0.position === null && row0.locked.isZero(), 'the fresh pool\'s row names no position yet (registered at its launch; no trade through the app since the migration)', row0 ? `${row0.position?.toBase58() ?? 'none'}, locked ${row0.locked}` : 'no row')
            const d4 = d3 && await honest('record_position with the dust position: the row is empty, so the registry takes it', [dustRecord], mallory)
            const row1 = await damm.registryRowPosition(fresh)
            ok(!!d4 && !!row1?.position && row1.position.equals(dustPosition) && row1.locked.eq(dustLiquidity), 'the row names the stranger\'s position and its dust', row1 ? `${row1.position?.toBase58() ?? 'none'}, locked ${row1.locked} — ours holds ${our.positionState.permanentLockedLiquidity}` : 'no row')
            // a DAMM trade through the app, with the row in that state
            // (the claim rider also creates the vault's token account for the fresh mint, once — the two direct claims below ride on that)
            const tr = await damm.dammSwapIxs({ found: fresh, damm: freshDamm, owner: mallory.publicKey, amountInRaw: new BN(LAMPORTS_PER_SOL), sell: false, minimumAmountOut: new BN(1), referral: null })
            const kinds = tr.optional.map(o => o.kind)
            const claimAt = (position: PublicKey) => tr.instructions.findIndex(ix => ix.programId.equals(a.program) && ix.data.subarray(0, 8).equals(mine.data.subarray(0, 8)) && ix.keys[5].pubkey.equals(position))
            ok(claimAt(our.position) >= 0, 'the DAMM trade carries the claim on OUR position — from the migration lookup; the row names the stranger\'s', kinds.join('+'))
            const ourRecord = reg.recordPositionIx({ pool: fresh.address, config: configSol, chunk: freshChunk, position: our.position, positionNftAccount: our.positionNftAccount })!
            ok(tr.instructions.some(ix => ix.programId.equals(registry) && ix.data.equals(ourRecord.data) && ix.keys.length === ourRecord.keys.length && ix.keys.every((m, i) => m.pubkey.equals(ourRecord.keys[i].pubkey))),
                'and a record_position with our position: it holds more locked liquidity than the row stores, so the rider adds it')
            const rt = await honest('a DAMM trade by mallory with every rider', tr.instructions, mallory, [], tr.optional)
            const row2 = await damm.registryRowPosition(fresh)
            ok(!!rt && !!row2?.position && row2.position.equals(our.position) && row2.locked.eq(our.positionState.permanentLockedLiquidity), 'after the trade the row names OUR position, with its locked liquidity', row2 ? `${row2.position?.toBase58() ?? 'none'}, locked ${row2.locked}` : 'no row')
            ok(!!rt && claimAt(dustPosition) >= 0 && rt.built.stripped.length === 1 && rt.built.stripped[0].index === claimAt(dustPosition),
                'of the riders only the claim on the stranger\'s position was left out (its NFT does not lie where a claim looks for one); our claim, the recording, the rebate, the touch and the record_position landed', rt ? rt.built.stripped.map(o => `${o.kind} at ${o.index}`).join(', ') || 'nothing stripped' : '')
            await hostile('record_position with the dust position once more, now that the row holds ours', [dustRecord], regc(R.PositionNotBetter), [mallory])
            // the vault's account for the fresh mint is there now, so the claim reaches Meteora's own check of who holds the position's NFT (6053 InvalidAuthority)
            await hostile('crank_claim_lp with the CREATOR\'s position and its NFT account (the claimer does not hold it)', [lp(positions[0].position, positions[0].positionNftAccount)], dammRefuses(6053))
            await honest('crank_claim_lp on our own position of the fresh pool, by hand', [mine])
        }
    }
}

// ================================================================================================
console.log(`\n3. THE BURN\n${line()}`)
{
    const s = (await burn.burnState(conn))!
    const p = burn.pricingInputs(s)!
    const maxSol = burn.maxNow('sol', s)
    const spend = BN.min(maxSol, new BN(50_000_000))
    const priced = burn.floorForSpend('sol', spend, p)!
    const cap = burn.withSlippage(priced.floor, 5)
    const build = (opts: Partial<{ spend: BN; cap: BN; caller: Keypair; nippin: PublicKey }> = {}) => {
        const c = opts.caller ?? mallory
        return burn.burnQuotedIxs({ caller: c.publicKey, callerNippinAccount: opts.nippin ?? (c === mallory ? malloryNippin : payerNippin), callerQuoteAccount: getAssociatedTokenAddressSync(burn.WSOL_MINT, c.publicKey, false, TOKEN_PROGRAM_ID), spend: opts.spend ?? spend, maxDelivery: opts.cap ?? cap, state: s })
    }
    console.log(`   max now ${sol(maxSol)} SOL; the test spend ${sol(spend)} SOL → floor ${priced.floor.toNumber() / 1e6} NIPPIN at ${priced.bps} bps`)
    await hostile('a burn below the minimum (0.01 SOL)', build({ spend: new BN(10_000_000), cap: new BN(0) }), ours(E.SpendOutOfRange, E.BelowMinimum), [mallory])
    await hostile('a burn above max now (the allowance or the vault)', build({ spend: maxSol.add(new BN(1_000_000)), cap: new BN(0) }), ours(E.AllowanceExhausted, E.SpendOutOfRange), [mallory])
    await hostile('a burn whose delivery cap is below the floor', build({ cap: priced.floor.div(new BN(2)) }), ours(E.DeliveryAboveMax), [mallory])
    const ixs = build()
    const bi = ixs.indexOf(burnIxOf(ixs))
    const swapIn = (f: (ix: TransactionInstruction) => TransactionInstruction) => ixs.map((ix, i) => i === bi ? f(ix) : ix)
    // CrankBurnQuoted keys: 0 payer 1 stats 2 history 3 vault_authority 4 nippin_mint 5 caller_nippin 6 vault_base 7 vault_quote 8 caller_quote 9 pump_pool 10 pool_base 11 pool_quote 12 ref_sol_vault 13 ref_usdc_vault 14 base_tp 15 quote_tp
    await hostile('a burn with another account in the pump-pool slot (the DBC pool)', swapIn(ix => withKey(ix, 9, launched.address)), anchorConstraint(a.program, 'the money program (the pool address is pinned)'), [mallory])
    await hostile('a burn with the pool\'s two token accounts swapped', swapIn(ix => swapKeys(ix, 10, 11)), ours(E.WrongReserveAccount), [mallory])
    await hostile('a burn with mallory\'s WSOL account as the pool\'s quote account', swapIn(ix => withKey(ix, 11, malloryWsol)), ours(E.WrongReserveAccount), [mallory])
    await hostile('a burn with mallory\'s NIPPIN account as the pool\'s base account', swapIn(ix => withKey(ix, 10, malloryNippin)), ours(E.WrongReserveAccount), [mallory])
    await hostile('a burn with another account in the Stats slot', swapIn(ix => withKey(ix, 1, mallory.publicKey)), anchorConstraint(a.program, 'the money program (seeds)'), [mallory])
    await hostile('a burn with another account in the history slot', swapIn(ix => withKey(ix, 2, a.stats)), anchorConstraint(a.program, 'the money program (seeds)'), [mallory])
    await hostile('a burn with mallory\'s WSOL account in the vault\'s quote slot (the payout from his own pocket?)', swapIn(ix => withKey(ix, 7, malloryWsol)), ours(E.WrongReserveAccount), [mallory])
    await hostile('a burn naming another mint as NIPPIN (the launched token\'s)', swapIn(ix => withKey(ix, 4, launched.pool.poolState.baseMint)), anchorConstraint(a.program, 'the money program (the mint is pinned)'), [mallory])
    await hostile('a burn delivering from the PAYER\'s NIPPIN account while mallory signs', swapIn(ix => withKey(ix, 5, payerNippin)), { program: [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, a.program], codes: [4, ...Array.from({ length: 16 }, (_, i) => 2000 + i)], label: 'the token program (owner mismatch) or a constraint' }, [mallory])
    await hostile('a burn paid out of the vault\'s USDC account (the other currency)', swapIn(ix => withKey(ix, 7, a.vaultUsdc)), ours(E.WrongReserveAccount), [mallory])
    await hostile('a burn with the instruction data cut short (no cap)', swapIn(ix => withData(ix, ix.data.subarray(0, 16))), { program: a.program, codes: [102], label: 'the money program (the data does not deserialise)' }, [mallory])

    console.log('\n   THE SANDWICH: mallory pumps the pool with 20 SOL and burns in the same transaction')
    {
        const before = { nippin: await tokens(malloryNippin), stats: burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)! }
        const ps = (await pump.pumpSwapState(mallory.publicKey, conn))!
        const q = pump.pumpBuyQuote(ps, new BN(20 * LAMPORTS_PER_SOL), 500)!
        const buy = await pump.pumpBuyIxs(ps, { base: q.base, maxQuote: q.maxQuote }, 'wallet')
        // the floor the HONEST hour demands, at the current discount (the live reading will be pumped by the buy)
        const honestFloor = burn.floorForSpend('sol', spend, burn.pricingInputs((await burn.burnState(conn))!)!)!
        const sandwich = [...buy, ...build({ cap: burn.withSlippage(honestFloor.floor, 5) })]
        const r = await honest('the sandwich (pump 20 SOL, then burn)', sandwich, mallory)
        if (r) {
            const ev = await burnedEvent(r.signature)
            const after = await tokens(malloryNippin)
            const delivered = ev ? ev.nippinBurned : before.nippin.add(q.base).sub(after)   // what the burn took (the buy brought q.base in)
            ok(!!ev && ev.spend.eq(spend), 'the Burned event is there and names the spend', ev ? `${ev.nippinBurned.toNumber() / 1e6} NIPPIN at ${ev.discountBps} bps` : 'no event')
            const stats = burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)!
            // what the live (pumped) reading alone would have asked, at the same discount: fewer NIPPIN
            const pumped = burn.floorAgainstHistory(spend, pump.pumpSpot(ps).quote.add(q.maxQuote), ps.poolBaseAmount.sub(q.base), honestFloor.bps, null, Math.floor(Date.now() / 1000)).floor
            const bt = (r.slot ? await conn.getBlockTime(r.slot) : null) ?? Math.floor(Date.now() / 1000)
            const exact = ev ? burn.floorForSpend('sol', spend, { ...burn.pricingInputs((await burn.burnState(conn))!)!, nowUnix: bt, discountBps: ev.discountBps })!.floor : null
            ok(!!exact && delivered.eq(exact), 'the burn was charged the HONEST hour\'s floor, not the pumped live reading (the high-water mark) — the mirror at the event\'s discount on the chain\'s clock, to the unit', `delivered ${delivered.toNumber() / 1e6} NIPPIN; mirror ${exact ? exact.toNumber() / 1e6 : '?'} (Δ${exact ? delivered.sub(exact).toString() : '?'} raw); honest floor quoted before ${honestFloor.floor.toNumber() / 1e6}; the pumped reading alone would have asked ${pumped.toNumber() / 1e6}`)
            ok(pumped.lt(honestFloor.floor), 'the pump did lower the live reading (so the mark is what held)', `${((1 - pumped.toNumber() / honestFloor.floor.toNumber()) * 100).toFixed(2)}% lower`)
            ok(stats.burnCountSol.eq(before.stats.burnCountSol.addn(1)) && stats.lastBurnUnix >= before.stats.lastBurnUnix && stats.allowance.base.gtn(0), 'Stats is intact: the burn counted (burnCountSol + 1), its time written, the allowance base set', `burns ${before.stats.burnCountSol} → ${stats.burnCountSol}; base ${sol(stats.allowance.base)} SOL`)
        }
        // mallory sells back what he bought
        const ps2 = (await pump.pumpSwapState(mallory.publicKey, conn))!
        const sq = pump.pumpSellQuote(ps2, q.base, 500)!
        await honest('mallory sells the pumped NIPPIN back', await pump.pumpSellIxs(ps2, { base: sq.base, minQuote: sq.minQuote }, 'wallet'), mallory)
    }

    console.log('\n   the USDC side')
    {
        const s2 = (await burn.burnState(conn))!
        const spendU = BN.min(burn.maxNow('usdc', s2), new BN(5_000_000))
        const pU = burn.pricingInputs(s2)!
        const pricedU = burn.floorForSpend('usdc', spendU, pU)!
        const uixs = burn.burnUsdcIxs({ caller: mallory.publicKey, callerNippinAccount: malloryNippin, callerUsdcAccount: malloryUsdc, spend: spendU, maxDelivery: burn.withSlippage(pricedU.floor, 5), state: s2 })
        const ui = uixs.indexOf(burnIxOf(uixs))
        const swapU = (f: (ix: TransactionInstruction) => TransactionInstruction) => uixs.map((ix, i) => i === ui ? f(ix) : ix)
        // CrankBurnQuotedUsdc keys: … 12 ref_sol_vault 13 ref_usdc_vault 14 base_tp 15 quote_tp
        await hostile('a USDC burn with the reference vaults swapped', swapU(ix => swapKeys(ix, 12, 13)), { program: a.program, codes: [2012, E.WrongReserveAccount], label: 'the money program (the reference is pinned by address)' }, [mallory])
        await hostile('a USDC burn with mallory\'s accounts as the reference', swapU(ix => withKey(withKey(ix, 12, malloryWsol), 13, malloryUsdc)), { program: a.program, codes: [2012, E.WrongReserveAccount], label: 'the money program (the reference is pinned by address)' }, [mallory])
        await hostile('a USDC burn paid out of the vault\'s NIPPIN account', swapU(ix => withKey(ix, 7, a.vaultNippin)), ours(E.WrongReserveAccount), [mallory])
        await hostile('a USDC burn below the minimum (1 USDC)', burn.burnUsdcIxs({ caller: mallory.publicKey, callerNippinAccount: malloryNippin, callerUsdcAccount: malloryUsdc, spend: new BN(1_000_000), maxDelivery: new BN(0), state: s2 }), ours(E.SpendOutOfRange, E.BelowMinimum), [mallory])
        const nippinBefore = await tokens(malloryNippin)
        const landedU = await honest(`a USDC burn of ${spendU.toNumber() / 1e6} USDC by mallory`, uixs, mallory)
        const evU = landedU ? await burnedEvent(landedU.signature) : null
        const tookU = nippinBefore.sub(await tokens(malloryNippin))
        // the mirror on the state the program saw, on the chain's clock, at the discount the event carries (as for the SOL burn above)
        const btU = (landedU?.slot ? await conn.getBlockTime(landedU.slot) : null) ?? Math.floor(Date.now() / 1000)
        const atProgramU = evU ? burn.floorForSpend('usdc', spendU, { ...burn.pricingInputs((await burn.burnState(conn))!)!, nowUnix: btU, discountBps: evU.discountBps }) : null
        ok(!!evU && !!atProgramU && evU.nippinBurned.eq(tookU) && tookU.eq(atProgramU.floor),
            'the NIPPIN that USDC burn took is the app\'s floor at the program\'s discount — through the hour\'s reference mark, with two reference pairs in the hour',
            `${tookU.toNumber() / 1e6} taken, floor ${atProgramU ? atProgramU.floor.toNumber() / 1e6 : '?'} at ${evU?.discountBps ?? '?'} bps`)
    }
    console.log('\n   record_price')
    {
        const rp = burn.recordPriceIx()!
        // RecordPrice keys: 0 history 1 stats 2 pump_pool 3 pool_base 4 pool_quote 5 ref_sol_vault 6 ref_usdc_vault
        await hostile('record_price with the pool\'s token accounts swapped', [swapKeys(rp, 3, 4)], ours(E.WrongReserveAccount), [mallory])
        await hostile('record_price with the reference vaults swapped', [swapKeys(rp, 5, 6)], anchorAddress(a.program, 'the money program (the reference is pinned)'), [mallory])
        await hostile('record_price with mallory\'s accounts as the reference', [withKey(withKey(rp, 5, malloryWsol), 6, malloryUsdc)], anchorAddress(a.program, 'the money program (the reference is pinned)'), [mallory])
        await hostile('record_price with mallory\'s accounts as the pool\'s', [withKey(withKey(rp, 3, malloryNippin), 4, malloryWsol)], ours(E.WrongReserveAccount), [mallory])
        await hostile('record_price with another account as the pool', [withKey(rp, 2, launched.address)], anchorConstraint(a.program, 'the money program (the pool address is pinned)'), [mallory])
        await honest('record_price by mallory (anyone may record)', [rp], mallory)
    }
    const sEnd = (await burn.burnState(conn))!
    await honest(`a SOL burn of ${sol(BN.min(burn.maxNow('sol', sEnd), new BN(20_000_000)))} SOL by mallory`, burn.burnQuotedIxs({ caller: mallory.publicKey, callerNippinAccount: malloryNippin, callerQuoteAccount: malloryWsol, spend: BN.min(burn.maxNow('sol', sEnd), new BN(20_000_000)), maxDelivery: burn.withSlippage(burn.floorForSpend('sol', BN.min(burn.maxNow('sol', sEnd), new BN(20_000_000)), burn.pricingInputs(sEnd)!)!.floor, 5), state: sEnd }), mallory)
}

// ================================================================================================
console.log(`\n4. THE STARS\n${line()}`)
{
    const mint = launched.pool.poolState.baseMint
    const s = (await burn.burnState(conn))!
    const p = burn.pricingInputs(s)!
    const cost = burn.starCost(2, p)!
    const star = (opts: Partial<{ mint: PublicKey; stars: number; maxNippin: BN; buyer: Keypair; nippin: PublicKey }> = {}) => burn.starIx({
        buyer: (opts.buyer ?? mallory).publicKey, buyerNippinAccount: opts.nippin ?? malloryNippin, mint: opts.mint ?? mint, stars: opts.stars ?? 2, maxNippin: opts.maxNippin ?? burn.withSlippage(cost.cost, 5),
    })!
    await hostile('a star on an account that is not a mint (the pool)', [star({ mint: launched.address })], ours(E.NotAMint), [mallory])
    await hostile('a star on a system account (mallory himself)', [star({ mint: mallory.publicKey })], ours(E.NotAMint), [mallory])
    await hostile('zero stars', [star({ stars: 0 })], ours(E.StarCountOutOfRange), [mallory])
    await hostile('eleven stars (the cap is ten)', [star({ stars: 11, maxNippin: new BN('9223372036854775807') })], ours(E.StarCountOutOfRange), [mallory])
    await hostile('two stars with a cap below their cost', [star({ maxNippin: cost.cost.div(new BN(2)) })], ours(E.DeliveryAboveMax), [mallory])
    await hostile('a star paid from the PAYER\'s NIPPIN while mallory signs', [star({ nippin: payerNippin })], { program: [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, a.program], codes: [4, ...Array.from({ length: 16 }, (_, i) => 2000 + i)], label: 'the token program (owner mismatch) or a constraint' }, [mallory])
    // the sandwich on a star: pump first, star in the same transaction — the star costs the hour's price
    const ps = (await pump.pumpSwapState(mallory.publicKey, conn))!
    const q = pump.pumpBuyQuote(ps, new BN(20 * LAMPORTS_PER_SOL), 500)!
    const buy = await pump.pumpBuyIxs(ps, { base: q.base, maxQuote: q.maxQuote }, 'wallet')
    const before = await tokens(malloryNippin)
    const r = await honest('the sandwich on a star (pump 20 SOL, then 2 stars)', [...buy, star({ maxNippin: burn.withSlippage(cost.cost, 5) })], mallory)
    if (r) {
        const burned = before.add(q.base).sub(await tokens(malloryNippin))
        const btStar = (r.slot ? await conn.getBlockTime(r.slot) : null) ?? Math.floor(Date.now() / 1000)
        const exactStar = burn.starCost(2, { ...burn.pricingInputs((await burn.burnState(conn))!)!, nowUnix: btStar })!.cost
        ok(burned.eq(exactStar), 'the stars cost the hour\'s price, not the pumped one — the mirror on the chain\'s clock, to the unit', `${burned.toNumber() / 1e6} NIPPIN for 2 stars; mirror ${exactStar.toNumber() / 1e6} (Δ${burned.sub(exactStar).toString()} raw); the honest cost quoted before the pump ${cost.cost.toNumber() / 1e6}`)
        const ps2 = (await pump.pumpSwapState(mallory.publicKey, conn))!
        const sq = pump.pumpSellQuote(ps2, q.base, 500)!
        await honest('mallory sells the pumped NIPPIN back', await pump.pumpSellIxs(ps2, { base: sq.base, minQuote: sq.minQuote }, 'wallet'), mallory)
    }
    const starInfo = await conn.getAccountInfo(burn.starAddress(mint)!)
    console.log(`   the token now shows ${(starInfo ? burn.decodeTokenStars(starInfo.data)?.stars.toString() : null) ?? 0} stars`)
}

// ================================================================================================
console.log(`\n5. THE REGISTRY\n${line()}`)
{
    const regn = await reg.poolRegistration(launched.address, configSol)
    const chunk = regn?.kind === 'registered' ? regn.marker.chunk : 0
    const touch = reg.touchIx({ pool: launched.address, config: configSol, chunk, dammPool: dammPool.address })!
    const touchUsdc = reg.touchIx({ pool: usdcPool.address, config: configUsdc, chunk: 0 })!
    // Touch keys: 0 pool 1 marker 2 meter_page (+ the DAMM pool as the remaining account)
    await hostile('touch the migrated pool WITHOUT its DAMM pool', [new TransactionInstruction({ programId: registry, keys: touch.keys.slice(0, 3), data: touch.data })], regc(R.DammPoolMissing), [mallory])
    await hostile('touch the migrated pool with the DBC pool as its DAMM pool', [withKey(touch, 3, launched.address)], regc(R.WrongDammPool), [mallory])
    // a registered pool is the no-op BEFORE anything else of it is read: the repeat call for a migrated pool lands without its
    // DAMM pool and writes nothing
    {
        const five = [reg.rootAddress()!, reg.indexAddress(configSol)!, reg.registryPageAddress(configSol, chunk)!, reg.meterPageAddress(configSol, chunk)!, reg.markerAddress(launched.address)!]
        const bytesOfFive = async () => (await conn.getMultipleAccountsInfo(five)).map(x => x ? `${x.lamports}:${x.data.toString('base64')}` : 'none').join('|')
        const was = await bytesOfFive()
        const again = await honest('register the registered, migrated pool again WITHOUT its DAMM pool: the no-op, the marker is read before the pool', [reg.registerIx({ payer: mallory.publicKey, pool: launched.address, config: configSol, chunk })!], mallory)
        ok(!!again && !was.includes('none') && (await bytesOfFive()) === was, 'and nothing is written: the root, the index, both pages and the marker are byte for byte what they were')
    }
    await hostile('touch with the OTHER config\'s meter page', [withKey(touch, 2, reg.meterPageAddress(configUsdc, 0)!)], regc(R.WrongPda, R.RowOutOfRange, R.PagesOutOfStep), [mallory])
    await hostile('touch with another pool\'s marker', [withKey(touch, 1, reg.markerAddress(usdcPool.address)!)], regc(R.WrongPda, R.NotRegistered), [mallory])
    await hostile('touch a non-pool (the mint) with the launched pool\'s marker', [withKey(touch, 0, launched.pool.poolState.baseMint)], regc(R.NotAPool, R.WrongPda), [mallory])
    if (foreignPool) {
        await hostile('register the stranger\'s pool', [reg.registerIx({ payer: mallory.publicKey, pool: foreignPool, config: foreignConfig!.publicKey, chunk: 0 })!], regc(R.UnknownConfig), [mallory])
        await hostile('register the stranger\'s pool under OUR config\'s index', [reg.registerIx({ payer: mallory.publicKey, pool: foreignPool, config: configSol, chunk: 0 })!], regc(R.UnknownConfig, R.NotAPool, R.WrongPda), [mallory])
    }
    {
        // register is idempotent by design ("already registered: nothing to do, and nothing wrong" — a rider must never block a trade): a second one appends NO row
        const rootBefore = reg.decodeRoot((await conn.getAccountInfo(reg.rootAddress()!))!.data)!
        const pageBefore = (await conn.getAccountInfo(reg.registryPageAddress(configSol, chunk)!))!.data.length
        await honest('register the launched pool a second time (idempotent: lands, appends nothing)', [reg.registerIx({ payer: mallory.publicKey, pool: launched.address, config: configSol, chunk, dammPool: dammPool.address })!], mallory)
        const rootAfter = reg.decodeRoot((await conn.getAccountInfo(reg.rootAddress()!))!.data)!
        const pageAfter = (await conn.getAccountInfo(reg.registryPageAddress(configSol, chunk)!))!.data.length
        ok(rootAfter.poolsRegistered.eq(rootBefore.poolsRegistered) && pageAfter === pageBefore, 'a second registration appends no row and counts nothing', `${rootBefore.poolsRegistered} → ${rootAfter.poolsRegistered} pools, page ${pageBefore} → ${pageAfter} bytes`)
    }
    await hostile('register a non-pool (the mint)', [reg.registerIx({ payer: mallory.publicKey, pool: launched.pool.poolState.baseMint, config: configSol, chunk: 0 })!], regc(R.NotAPool), [mallory])
    await hostile('open_chunk(2) while chunk 0 is current', [reg.openChunkIx(mallory.publicKey, configSol, 2)!], regc(R.ChunkNotNext), [mallory])
    await hostile('open_chunk(1) while chunk 0 is not full', [reg.openChunkIx(mallory.publicKey, configSol, 1)!], regc(R.ChunkNotFull, R.ChunkNotNext), [mallory])
    await openChunkAgain('open_chunk(0) a second time', configSol)
    // record_position, on the fresh pool (its migration is in the ledger)
    if (fresh && freshDamm) {
        const fregn = await reg.poolRegistration(fresh.address, configSol)
        const fchunk = fregn?.kind === 'registered' ? fregn.marker.chunk : 0
        const creator = await damm.positionsFromMigration(freshDamm, mallory.publicKey)
        const oursP = await damm.positionsFromMigration(freshDamm, a.claimer)
        if (creator.length && oursP.length) {
            await hostile('record_position with the CREATOR\'s position', [reg.recordPositionIx({ pool: fresh.address, config: configSol, chunk: fchunk, position: creator[0].position, positionNftAccount: creator[0].positionNftAccount })!], regc(R.WrongPosition), [mallory])
            await hostile('record_position on the USDC pool, which has not migrated', [reg.recordPositionIx({ pool: usdcPool.address, config: configUsdc, chunk: 0, position: oursP[0].position, positionNftAccount: oursP[0].positionNftAccount })!], regc(R.NotMigrated, R.WrongPosition), [mallory])
            const rowBefore = await damm.ourPositionFromRegistry(fresh)
            ok(!!rowBefore && rowBefore.equals(oursP[0].position), 'the row names our position (section 2: the app trade\'s rider recorded it over the stranger\'s dust)', rowBefore?.toBase58() ?? 'none')
            const coldPage = reg.registryPageAddress(configSol, fchunk)!
            const pageBefore = (await conn.getAccountInfo(coldPage))!.data
            const again = await honest('record_position with our position again: the no-op, not a refusal', [reg.recordPositionIx({ pool: fresh.address, config: configSol, chunk: fchunk, position: oursP[0].position, positionNftAccount: oursP[0].positionNftAccount })!], mallory)
            const pageAfter = (await conn.getAccountInfo(coldPage))!.data
            ok(!!again && pageBefore.equals(pageAfter), 'the cold page is byte for byte what it was before the repeated record_position', `${pageAfter.length} bytes`)
            // the gift: mallory creates an EMPTY DAMM position owned by the claimer and offers it as the row
            console.log('\n   mallory gifts the claimer an empty DAMM position and offers it to the registry')
            const nft = Keypair.generate()
            const gift = await damm.cpAmm.createPosition({ owner: a.claimer, payer: mallory.publicKey, pool: freshDamm.address, positionNft: nft.publicKey })
            const rg = await honest('the gift is created (anyone may create a position for any owner)', [...gift.instructions], mallory, [nft])
            if (rg) {
                const { derivePositionAddress, derivePositionNftAccount } = await import('@meteora-ag/cp-amm-sdk')
                const giftPosition = derivePositionAddress(nft.publicKey), giftNftAccount = derivePositionNftAccount(nft.publicKey)
                const offer = [reg.recordPositionIx({ pool: fresh.address, config: configSol, chunk: fchunk, position: giftPosition, positionNftAccount: giftNftAccount })!]
                await hostile('record_position with the gifted empty position (no permanently locked liquidity)', offer, regc(R.WrongPosition, R.PositionNotBetter), [mallory])
                const sentIt = await sentAndRefused(offer, [mallory], [R.WrongPosition, R.PositionNotBetter])
                const row = await damm.ourPositionFromRegistry(fresh)
                ok(sentIt.refused && !!row && row.equals(oursP[0].position), 'sent past the simulation, the offer lands and fails on the chain with the same refusal — and the registry\'s row still names our real position', `the chain recorded ${sentIt.said}; row ${row?.toBase58()}`)
                const all = await damm.positionsFromMigration(freshDamm, a.claimer)
                ok(all.length === 1 && all[0].position.equals(oursP[0].position), 'the app\'s migration lookup still finds only the real position (the gift is not in the migration transaction)', `${all.length} found`)
            }
        } else ok(false, 'the migration lookup finds the fresh pool\'s positions for section 5 (nine checks hang on it) — the validator no longer holds the migration: rehearsal/validator.sh keeps more history than this run had', `${creator.length} / ${oursP.length} found`)
        console.log('\n   mallory grinds an NFT mint that reads as a multisig header and offers a multisig account as the claimer\'s NFT account')
        let ground: Keypair | null = null, tries = 0
        while (!ground && tries < 5_000_000) {
            tries++
            const { publicKey, privateKey } = generateKeyPairSync('ed25519')
            const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)
            if (pub[2] === 1 && pub[0] >= 1 && pub[0] <= 11 && pub[1] >= 2 && pub[1] <= 11) ground = Keypair.fromSeed(privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32))
        }
        ok(!!ground, 'a key whose address begins with (m, n, 1) is ground', `${tries.toLocaleString('en-US')} tries`)
        if (ground) {
            const { derivePositionAddress } = await import('@meteora-ag/cp-amm-sdk')
            const mintBytes = Buffer.from(ground.publicKey.toBytes()), m = mintBytes[0], n = mintBytes[1]
            const opened = await damm.cpAmm.createPosition({ owner: mallory.publicKey, payer: mallory.publicKey, pool: freshDamm.address, positionNft: ground.publicKey })
            const ro = await honest('mallory opens an empty position of the pool under the ground NFT mint', [...opened.instructions], mallory, [ground])
            // the image wanted in bytes 0..72: the mint, the claimer, the amount 1 — bytes 3.. are the signer keys, 32 each
            const image = Buffer.alloc(Math.max(72, 3 + 32 * n))   // two signer keys end at byte 67: the amount's upper bytes are the account's own zeros
            mintBytes.copy(image, 0); a.claimer.toBuffer().copy(image, 32); image.writeBigUInt64LE(1n, 64)
            for (let i = 72; i < image.length; i++) image[i] = 7 + (i % 11)
            const signerKeys = Array.from({ length: n }, (_, i) => new PublicKey(image.subarray(3 + 32 * i, 35 + 32 * i)))
            const ms = Keypair.generate()
            const rm = await honest(`mallory builds a ${m}-of-${n} multisig account of the Token program out of those bytes (nobody signs for its "signers")`, [
                SystemProgram.createAccount({ fromPubkey: mallory.publicKey, newAccountPubkey: ms.publicKey, lamports: await conn.getMinimumBalanceForRentExemption(355), space: 355, programId: TOKEN_PROGRAM_ID }),
                createInitializeMultisigInstruction(ms.publicKey, signerKeys, m, TOKEN_PROGRAM_ID),
            ], mallory, [ms])
            if (ro && rm) {
                const d = (await conn.getAccountInfo(ms.publicKey))!.data
                ok(d.length === 355 && d.subarray(0, 32).equals(mintBytes) && d.subarray(32, 64).equals(a.claimer.toBuffer()) && d.readBigUInt64LE(64) === 1n,
                    'the multisig account\'s bytes 0..72 read: this NFT mint, held by the claimer, amount 1', `${d.length} bytes, owner the Token program`)
                await hostile('record_position with mallory\'s position and the multisig account as the claimer\'s NFT account', [reg.recordPositionIx({ pool: fresh.address, config: configSol, chunk: fchunk, position: derivePositionAddress(ground.publicKey), positionNftAccount: ms.publicKey })!], regc(R.WrongPosition), [mallory])
            }
        }
    }
    await honest('touch by mallory (anyone may touch)', [touch], mallory)
    await honest('touch of the USDC pool by mallory', [touchUsdc], mallory)
}

// ================================================================================================
console.log(`\n6. THE PROGRAMS' AUTHORITY\n${line()}`)
{
    const malloryFile = `${KEYS}/mallory-${process.pid}.json`
    writeFileSync(malloryFile, JSON.stringify(Array.from(mallory.secretKey)), { mode: 0o600 })
    try {
        const cli = (args: string[]) => spawnSync('solana', ['-u', RPC, ...args], { encoding: 'utf8' })
        const r1 = cli(['program', 'set-upgrade-authority', a.program.toBase58(), '--new-upgrade-authority', mallory.publicKey.toBase58(), '--upgrade-authority', malloryFile, '-k', malloryFile, '--skip-new-upgrade-authority-signer-check'])
        const loaderRefuses = (r: { status: number | null; stderr: string; stdout: string }) => r.status !== 0 && /Incorrect authority provided/.test(r.stderr + r.stdout)
        ok(loaderRefuses(r1), 'mallory cannot take the money program\'s upgrade authority: the loader says "Incorrect authority provided"', (r1.stderr || r1.stdout).trim().split('\n').pop()?.slice(0, 120))
        const r2 = cli(['program', 'set-upgrade-authority', registry.toBase58(), '--new-upgrade-authority', mallory.publicKey.toBase58(), '--upgrade-authority', malloryFile, '-k', malloryFile, '--skip-new-upgrade-authority-signer-check'])
        ok(loaderRefuses(r2), 'mallory cannot take the registry\'s upgrade authority: the loader says the same', (r2.stderr || r2.stdout).trim().split('\n').pop()?.slice(0, 120))
        if (MONEY_SO) {
            const r3 = cli(['program', 'deploy', '--program-id', a.program.toBase58(), '--upgrade-authority', malloryFile, '-k', malloryFile, MONEY_SO])
            ok(r3.status !== 0 && new RegExp(`Program's authority Some\\(${payer.publicKey.toBase58()}\\) does not match authority provided ${mallory.publicKey.toBase58()}`).test(r3.stderr + r3.stdout), 'mallory cannot upgrade the money program with his own key: the CLI says the program\'s authority does not match the one provided', (r3.stderr || r3.stdout).trim().split('\n').pop()?.slice(0, 120))
        }
        const shown = [a.program, registry].map(p => cli(['program', 'show', p.toBase58(), '-k', `${KEYS}/payer.json`]).stdout.match(/Authority: (\S+)/)?.[1])
        ok(shown.length === 2 && shown.every(x => x === payer.publicKey.toBase58()), 'the upgrade authority of BOTH programs is still the payer\'s (the deployer\'s)', `money program ${shown[0]}, registry ${shown[1]}`)
    } finally { rmSync(malloryFile, { force: true }) }
}

// ================================================================================================
/** Simulates and reports what happened, with the post-state of `watch` decoded by the caller. */
async function probe(label: string, instructions: TransactionInstruction[], signers: Keypair[], watch: PublicKey[] = []) {
    const tables = await lookupTables(conn)
    const { blockhash } = await conn.getLatestBlockhash()
    const msg = new TransactionMessage({ payerKey: signers[0].publicKey, recentBlockhash: blockhash, instructions }).compileToV0Message(tables)
    const vtx = new VersionedTransaction(msg)
    vtx.sign(signers)
    const sim = await conn.simulateTransaction(vtx, { sigVerify: true, replaceRecentBlockhash: false, accounts: watch.length ? { encoding: 'base64', addresses: watch.map(w => w.toBase58()) } : undefined })
    const f = tx.instructionFailure(sim.value)
    const post = (sim.value.accounts ?? []).map(acc => acc ? Buffer.from(acc.data[0], 'base64') : null)
    return { landed: !f, failure: f, post, cu: sim.value.unitsConsumed ?? 0, logs: sim.value.logs ?? [], label }
}
/**
 * `open_chunk` for a chunk that is open. The registry takes it as done, so that the second of two launches built at the edge of a
 * chunk lands. What must hold now: it simulates clean and writes NOTHING — the root, the config's index and the chunk's two pages
 * are, in the simulated end state, byte for byte the chain's.
 */
async function openChunkAgain(what: string, config: PublicKey) {
    const keys = [reg.rootAddress()!, reg.indexAddress(config)!, reg.registryPageAddress(config, 0)!, reg.meterPageAddress(config, 0)!]
    const before = (await conn.getMultipleAccountsInfo(keys)).map(i => i ? Buffer.from(i.data) : null)
    const pr = await probe(what, [reg.openChunkIx(mallory.publicKey, config, 0)!], [mallory], keys)
    const same = pr.post.length === keys.length && before.every((b, i) => !!b && !!pr.post[i] && b.equals(pr.post[i]!))
    ok(pr.landed && same, `${what}: the no-op (a chunk that is open is taken as done) — in the simulated end state the root, the index and both pages are byte for byte the chain's`, pr.landed ? `${pr.cu} CU` : JSON.stringify(pr.failure))
}
/** The instructions without the riders: `dammSwapIxs`/`swapIxs` put every rider into `instructions` and only MARK them optional. */
const stripRiders = (instructions: TransactionInstruction[], optional: Optional[]) => instructions.filter((_, i) => !optional.some(o => o.index === i))
const statsNow = async () => burn.decodeStats((await conn.getAccountInfo(a.stats))!.data)!

console.log(`\n7. THE SLOTS, THE CPI SURFACE, THE ORDERINGS\n${line()}`)
{
    console.log('\n   7.1 the money program: every derived or pinned slot, substituted')
    await hostile('a second initialize (the accounts exist)', [burn.initializeIx(mallory.publicKey)!], { program: [SystemProgram.programId, a.program], codes: [0, ...Array.from({ length: 18 }, (_, i) => 3000 + i)], label: 'the system program (already in use) or an Anchor init constraint' }, [mallory])
    const s = (await burn.burnState(conn))!
    const p = burn.pricingInputs(s)!
    const spend = BN.min(burn.maxNow('sol', s), burn.MIN_BURN_LAMPORTS.muln(2))
    const priced = burn.floorForSpend('sol', spend, p)!
    const cap = burn.withSlippage(priced.floor, 5)
    const raw = (opts: Partial<{ caller: Keypair; nippin: PublicKey; quote: PublicKey; spend: BN; cap: BN }> = {}) => {
        const c = opts.caller ?? mallory
        const ixs = burn.burnQuotedIxs({ caller: c.publicKey, callerNippinAccount: opts.nippin ?? malloryNippin, callerQuoteAccount: opts.quote ?? malloryWsol, spend: opts.spend ?? spend, maxDelivery: opts.cap ?? cap, state: s })
        return burnIxOf(ixs)   // the bare burn instruction: no account creation in front, no close behind
    }
    // CrankBurnQuoted keys: 0 payer 1 stats 2 history 3 vault_authority 4 nippin_mint 5 caller_nippin 6 vault_base 7 vault_quote 8 caller_quote
    //   9 pump_pool 10 pool_base 11 pool_quote 12 ref_sol_vault 13 ref_usdc_vault 14 base_tp 15 quote_tp 16 event_authority 17 program
    await hostile('a burn with the claimer PDA in the vault-authority slot', [withKey(raw(), 3, a.claimer)], anchorSeeds(a.program, 'the money program (ConstraintSeeds)'), [mallory])
    await hostile('a burn with mallory in the event-authority slot', [withKey(raw(), 16, mallory.publicKey)], anchorAddress(a.program, 'the money program (Anchor checks the event authority by address)'), [mallory])
    // The two Raydium vaults ride on the SOL burn for the minute's reference pair — pinned by address
    await hostile('a SOL burn with the reference vaults swapped', [swapKeys(raw(), 12, 13)], anchorAddress(a.program, 'the money program (the reference is pinned)'), [mallory])
    await hostile('a SOL burn with mallory\'s accounts as the reference', [withKey(withKey(raw(), 12, malloryWsol), 13, malloryUsdc)], anchorAddress(a.program, 'the money program (the reference is pinned)'), [mallory])
    // the program slot of the event CPI is probed on a claim in 7.3, where nothing else can fail first
    await hostile('a burn with mallory\'s NIPPIN account in the vault\'s base slot', [withKey(raw(), 6, malloryNippin)], ours(E.WrongReserveAccount), [mallory])
    await hostile('a burn delivering from the VAULT\'s NIPPIN account (mallory signs; the token program checks the balance before the owner: 1 on an empty account, else 4)', [raw({ nippin: a.vaultNippin })], token(1, 4), [mallory])
    await hostile('a burn delivering from the PUMP POOL\'s NIPPIN vault (mallory signs)', [raw({ nippin: burn.PUMP_POOL_BASE_ACCOUNT })], token(4), [mallory])
    const ensureMalloryWsol = createAssociatedTokenAccountIdempotentInstruction(mallory.publicKey, malloryWsol, mallory.publicKey, burn.WSOL_MINT, TOKEN_PROGRAM_ID)
    await hostile('a burn paid out into mallory\'s USDC account (the payout mint does not match)', [ensureMalloryWsol, raw({ quote: malloryUsdc })], token(3), [mallory])
    await hostile('a burn with the classic token program in the NIPPIN slot', [withKey(raw(), 14, TOKEN_PROGRAM_ID)], anchorAddress(a.program, 'the money program (the program is pinned)'), [mallory])
    await hostile('a burn with Token-2022 in the WSOL slot', [withKey(raw(), 15, TOKEN_2022_PROGRAM_ID)], anchorAddress(a.program, 'the money program (the program is pinned)'), [mallory])
    await unsendable('a burn whose payer is the deployer, signed by mallory only', [raw({ caller: payer, nippin: payerNippin, quote: getAssociatedTokenAddressSync(burn.WSOL_MINT, payer.publicKey, false, TOKEN_PROGRAM_ID) })], [mallory], /[Ss]ignature verification|[Mm]issing signature|unknown signer/)

    console.log('\n   7.2 what the slots allow that costs the vault nothing')
    // the payout into the vault's own account: the token program accepts a self-transfer and moves nothing
    {
        const vaultBefore = await tokens(a.vaultQuote)
        const nippinBefore = await tokens(malloryNippin)
        const st0 = await statsNow()
        const r = await honest('a burn paid out into the VAULT\'s own WSOL account (a self-transfer: the caller burns for nothing)', [raw({ quote: a.vaultQuote })], mallory)
        if (r) {
            const vaultAfter = await tokens(a.vaultQuote)
            const st1 = await statsNow()
            ok(vaultAfter.eq(vaultBefore), 'the vault kept every lamport', `${sol(vaultBefore)} → ${sol(vaultAfter)} SOL`)
            const evSelf = await burnedEvent(r.signature)
            const btSelf = (r.slot ? await conn.getBlockTime(r.slot) : null) ?? Math.floor(Date.now() / 1000)
            const exactSelf = evSelf ? burn.floorForSpend('sol', spend, { ...burn.pricingInputs((await burn.burnState(conn))!)!, nowUnix: btSelf, discountBps: evSelf.discountBps })!.floor : null
            const burnedSelf = nippinBefore.sub(await tokens(malloryNippin))
            ok(!!exactSelf && burnedSelf.eq(exactSelf), 'and mallory\'s NIPPIN was burned all the same — exactly the floor at the event\'s discount', `${burnedSelf.toNumber() / 1e6} NIPPIN, mirror ${exactSelf ? exactSelf.toNumber() / 1e6 : '?'} at ${evSelf?.discountBps ?? '?'} bps`)
            ok(st1.burnPaidSol.sub(st0.burnPaidSol).eq(spend), 'NOTE: Stats.burn_paid_sol counts the spend although it never left the vault (a statistic, not money)', `+${sol(st1.burnPaidSol.sub(st0.burnPaidSol))} SOL booked; the allowance ring booked it too`)
        }
    }
    // a pre-funded vault: NIPPIN sent straight into the vault's account is burned with the next burn and credited to its caller
    {
        const dust = new BN(1_000).mul(new BN(1_000_000))
        await honest('mallory sends 1,000 NIPPIN straight into the vault\'s NIPPIN account', [createTransferCheckedInstruction(malloryNippin, burn.NIPPIN_MINT, a.vaultNippin, mallory.publicKey, BigInt(dust.toString()), 6, [], TOKEN_2022_PROGRAM_ID)], mallory)
        ok((await tokens(a.vaultNippin)).gte(dust), 'the vault\'s NIPPIN account holds the gift', `${(await tokens(a.vaultNippin)).toNumber() / 1e6} NIPPIN`)
        const s1 = (await burn.burnState(conn))!
        const p1 = burn.pricingInputs(s1)!
        const spend1 = BN.min(burn.maxNow('sol', s1), burn.MIN_BURN_LAMPORTS)
        const f1 = burn.floorForSpend('sol', spend1, p1)!
        const r = await honest('the next burn (by the deployer) burns the gift with its own delivery', burn.burnQuotedIxs({ caller: payer.publicKey, callerNippinAccount: payerNippin, callerQuoteAccount: getAssociatedTokenAddressSync(burn.WSOL_MINT, payer.publicKey, false, TOKEN_PROGRAM_ID), spend: spend1, maxDelivery: burn.withSlippage(f1.floor, 5), state: s1 }), payer)
        if (r) {
            const evs = await burnedEvents(r.signature)
            const bt1 = (r.slot ? await conn.getBlockTime(r.slot) : null) ?? Math.floor(Date.now() / 1000)
            const exact1 = evs.length === 1 ? burn.floorForSpend('sol', spend1, { ...burn.pricingInputs((await burn.burnState(conn))!)!, nowUnix: bt1, discountBps: evs[0].discountBps })!.floor : null
            ok(evs.length === 1 && !!exact1 && evs[0].nippinBurned.eq(exact1.add(dust)), 'the Burned event counts the gift as burned by this caller: exactly the floor at the event\'s discount plus the 1,000 NIPPIN gift', evs.length ? `${evs[0].nippinBurned.toNumber() / 1e6} NIPPIN burned for ${sol(evs[0].spend)} SOL; the floor at ${evs[0].discountBps} bps ${exact1 ? exact1.toNumber() / 1e6 : '?'} + gift ${dust.toNumber() / 1e6}` : 'no event')
            ok((await tokens(a.vaultNippin)).isZero(), 'nothing stays in the vault\'s NIPPIN account')
        }
    }
    // two burns in one transaction: the second is priced on the clock the first reset
    {
        const s2 = (await burn.burnState(conn))!
        const p2 = burn.pricingInputs(s2)!
        const each = burn.MIN_BURN_LAMPORTS
        if (burn.maxNow('sol', s2).gte(each.muln(2))) {
            const f = burn.floorForSpend('sol', each, p2)!
            const ixs = burn.burnQuotedIxs({ caller: mallory.publicKey, callerNippinAccount: malloryNippin, callerQuoteAccount: malloryWsol, spend: each, maxDelivery: burn.withSlippage(f.floor, 5), state: s2 })
            const bi = ixs.indexOf(burnIxOf(ixs))
            // the first burn at the clock's discount, the second with NO cap (its floor is higher: the clock was reset by the first)
            const second = withData(ixs[bi], Buffer.concat([ixs[bi].data.subarray(0, 16), u64(new BN(0))]))
            const two = [...ixs.slice(0, bi + 1), second, ...ixs.slice(bi + 1)]
            const r = await honest('two burns of the minimum in ONE transaction', two, mallory)
            if (r) {
                const evs = await burnedEvents(r.signature)
                ok(evs.length === 2, 'two Burned events', `${evs.length}`)
                if (evs.length === 2) {
                    ok(evs[1].discountBps === 0, 'the second burn got the discount of a just-reset clock: 0 bps, whatever the first had', `first ${evs[0].discountBps} bps, second ${evs[1].discountBps} bps`)
                    ok(evs[1].nippinBurned.gte(evs[0].nippinBurned), 'so the second burn delivered at least as much NIPPIN for the same spend', `${evs[0].nippinBurned.toNumber() / 1e6} then ${evs[1].nippinBurned.toNumber() / 1e6}`)
                }
            }
        } else skip('the allowance has no room for two minimum burns right now — the four checks of 7.2 on it did not run')
    }

    console.log('\n   7.3 the claims: the CPI surface into Meteora, every forwarded slot')
    {
        const base = launched.pool.poolState.baseMint
        const claim = burn.claimCurveFeeIx({ config: configSol, pool: launched.address, baseMint: base, quoteMint: burn.WSOL_MINT, baseTokenProgram: TOKEN_PROGRAM_ID })!
        // CrankClaim keys: 0 stats 1 claimer 2 pool_authority 3 config 4 pool 5 vault_base 6 vault_quote 7 base_vault 8 quote_vault 9 base_mint 10 quote_mint 11 base_tp 12 quote_tp 13 dbc_event 14 dbc_program 15 event_authority 16 program
        await hostile('crank_claim with the VAULT PDA in the claimer slot', [withKey(claim, 1, a.vaultAuthority)], anchorSeeds(a.program, 'the money program (ConstraintSeeds)'))
        await hostile('crank_claim with mallory as the DBC pool authority', [withKey(claim, 2, mallory.publicKey)], dbcRefuses(2012))
        await hostile('crank_claim with mallory as the DBC event authority', [withKey(claim, 13, mallory.publicKey)], dbcRefuses(2012))
        await hostile('crank_claim with the DAMM program in the DBC slot', [withKey(claim, 14, burn.DAMM_V2_PROGRAM)], anchorAddress(a.program, 'the money program (the CPI target is pinned)'))
        await hostile('crank_claim with mallory as the base token program', [withKey(claim, 11, mallory.publicKey)], ours(E.WrongTokenProgram))
        await hostile('crank_claim with Token-2022 as the quote token program', [withKey(claim, 12, TOKEN_2022_PROGRAM_ID)], ours(E.WrongTokenProgram))
        await hostile('crank_claim with the pool\'s two vaults swapped', [swapKeys(claim, 7, 8)], dbcRefuses(2014))
        await hostile('crank_claim with the base and quote mints swapped', [swapKeys(claim, 9, 10)], ours(E.WrongMint))
        await hostile('crank_claim with the launched pool and the USDC pool\'s base mint', [withKey(claim, 9, usdcPool.pool.poolState.baseMint)], dbcRefuses(2014))
        // what the base slot allows: a vault-owned account of ANOTHER mint with max_base = u64::MAX — the configs collect the fee in quote only, so nothing is ever transferred on the base side
        const st0 = await statsNow()
        await hostile('crank_claim with the vault\'s WSOL account in BOTH receiver slots (the DBC program refuses one account in two mutable slots)', [withKey(claim, 5, a.vaultQuote)], { program: burn.DBC_PROGRAM, codes: [2040], label: 'the DBC program (ConstraintDuplicateMutableAccount)' })
        const maxBase = withData(withKey(claim, 5, a.vaultUsdc), Buffer.concat([claim.data.subarray(0, 8), u64(burn.U64_MAX), u64(burn.U64_MAX)]))
        const usdcBefore = await tokens(a.vaultUsdc), wsolBefore = await tokens(a.vaultQuote)
        const r = await honest('crank_claim with the vault\'s USDC account in the base slot and max_base = u64::MAX (quote-only fee mode: the base side is never touched)', [maxBase])
        if (r) {
            const st1 = await statsNow(), gained = (await tokens(a.vaultQuote)).sub(wsolBefore)
            ok((await tokens(a.vaultUsdc)).eq(usdcBefore) && st1.claimedCurveUsdc.eq(st0.claimedCurveUsdc) && st1.totalUsdcClaimed.eq(st0.totalUsdcClaimed) && st1.claimedCurveSol.sub(st0.claimedCurveSol).eq(gained) && st1.claimCount.eq(st0.claimCount.addn(gained.isZero() ? 0 : 1)),
                'the vault\'s USDC account and both USDC counters are untouched; Stats booked exactly what the WSOL account gained', `+${sol(gained)} SOL, claims ${st0.claimCount} → ${st1.claimCount}`)
        }
        // the event CPI's program slot: `emit_cpi!` names crate::ID as the program id whatever the slot holds, so a foreign account there
        // leaves the self-CPI without its program account and the runtime refuses (MissingAccount) — the event authority's signature never reaches another program
        for (const [what, key] of [['the registry', registry], ['the system program', SystemProgram.programId], ['mallory', mallory.publicKey]] as const) {
            const pr = await probe(`crank_claim with ${what} in the program slot of the event CPI`, [withKey(claim, 16, key)], [payer])
            ok(!pr.landed && pr.failure?.custom === null && JSON.stringify(pr.failure?.raw).includes('MissingAccount'), `crank_claim with ${what} in the program slot of the event CPI → refused: the self-CPI names this program, which is then missing from the accounts`, pr.failure ? JSON.stringify(pr.failure.raw) : 'NOT refused')
        }
        const creation = burn.claimCreationFeeIx({ config: configSol, pool: launched.address })!
        // CrankClaimCreationFee keys: 0 stats 1 claimer 2 config 3 pool 4 vault_quote 5 dbc_event 6 dbc_program 7 quote_tp
        await hostile('crank_claim_creation_fee with the USDC config and the SOL pool', [withKey(creation, 2, configUsdc)], dbcRefuses(2001))
        await hostile('crank_claim_creation_fee with the vault PDA as the claimer', [withKey(creation, 1, a.vaultAuthority)], anchorSeeds(a.program, 'the money program (ConstraintSeeds)'))
        const again = await probe('crank_claim_creation_fee a second time on the launched pool', [creation], [payer], [a.stats])
        if (again.landed) {
            const st = burn.decodeStats(again.post[0]!)!
            ok(st.claimedCreationSol.eq(st0.claimedCreationSol), 'a second creation-fee claim lands and yields nothing (the DBC program pays a creation fee once)', `claimed_creation_sol ${sol(st.claimedCreationSol)} SOL unchanged, ${again.cu} CU`)
        } else {
            const raisedBy = again.logs.find(l => /^Program \w+ failed/.test(l))?.match(/^Program (\w+) failed/)?.[1]
            ok(again.failure?.custom === 6052 && raisedBy === burn.DBC_PROGRAM.toBase58(), 'a second creation-fee claim is refused by the DBC program with 6052 (the fee was paid once)', `code ${again.failure?.custom}, raised by ${raisedBy?.slice(0, 8) ?? '?'}…`)
        }
    }
    if (fresh && freshDamm) {
        const ourPositions = await damm.positionsFromMigration(freshDamm, a.claimer)
        const creatorPositions = await damm.positionsFromMigration(freshDamm, mallory.publicKey)
        if (ourPositions.length && creatorPositions.length) {
            const st = freshDamm.state
            const { deriveTokenVaultAddress, getTokenProgram } = await import('@meteora-ag/cp-amm-sdk')
            const mine = burn.claimLpFeeIx({
                pool: freshDamm.address, position: ourPositions[0].position, positionNftAccount: ourPositions[0].positionNftAccount,
                tokenAMint: st.tokenAMint, tokenBMint: st.tokenBMint,
                tokenAVault: deriveTokenVaultAddress(st.tokenAMint, freshDamm.address), tokenBVault: deriveTokenVaultAddress(st.tokenBMint, freshDamm.address),
                tokenAProgram: getTokenProgram(st.tokenAFlag), tokenBProgram: getTokenProgram(st.tokenBFlag), quoteMint: burn.WSOL_MINT,
            })!
            // CrankClaimLp keys: 0 stats 1 claimer 2 vault_quote 3 pool_authority 4 pool 5 position 6 vault_a 7 vault_b 8 a_vault 9 b_vault 10 a_mint 11 b_mint 12 nft_account 13 a_tp 14 b_tp 15 damm_event 16 damm_program
            // a DAMM trade on the fresh token WITHOUT its riders first, so the position has a fee pending and no claim below can land on "nothing to transfer"
            const pend = await damm.dammSwapIxs({ found: fresh, damm: freshDamm, owner: mallory.publicKey, amountInRaw: new BN(LAMPORTS_PER_SOL), sell: false, minimumAmountOut: new BN(1), referral: null })
            await honest(`a DAMM trade on the fresh token with its ${pend.optional.length} riders stripped (a fee is now pending on our position)`, stripRiders(pend.instructions, pend.optional), mallory)
            const aIsBase = st.tokenAMint.equals(fresh.pool.poolState.baseMint)
            const baseSlot = aIsBase ? 6 : 7
            await hostile('crank_claim_lp measuring the gain on the vault\'s BASE-token account (the statistics would be deflated)', [withKey(mine, 2, mine.keys[baseSlot].pubkey)], ours(E.WrongReserveAccount))
            await hostile('crank_claim_lp with both receivers the vault\'s WSOL account', [withKey(withKey(mine, 6, a.vaultQuote), 7, a.vaultQuote)], ours(E.WrongReserveAccount))
            await hostile('crank_claim_lp with mallory as token program A', [withKey(mine, 13, mallory.publicKey)], ours(E.WrongTokenProgram))
            await hostile('crank_claim_lp with the DBC program in the DAMM slot', [withKey(mine, 16, burn.DBC_PROGRAM)], anchorAddress(a.program, 'the money program (the CPI target is pinned)'))
            await hostile('crank_claim_lp with the vault PDA as the claimer', [withKey(mine, 1, a.vaultAuthority)], anchorSeeds(a.program, 'the money program (ConstraintSeeds)'))
            await hostile('crank_claim_lp with the launched token\'s DAMM pool and the fresh token\'s position', [withKey(mine, 4, dammPool.address)], dammRefuses(2001))
            await hostile('crank_claim_lp with the CREATOR\'s NFT account for our position', [withKey(mine, 12, creatorPositions[0].positionNftAccount)], dammRefuses(2003))
            await hostile('crank_claim_lp with mallory as the DAMM pool authority', [withKey(mine, 3, mallory.publicKey)], dammRefuses(2012))
            await hostile('crank_claim_lp with the pool\'s two vaults swapped', [swapKeys(mine, 8, 9)], dammRefuses(2001))
            await hostile('crank_claim_lp with the two mints swapped (the measured mint would be the base)', [swapKeys(mine, 10, 11)], ours(E.WrongReserveAccount))
            await hostile('crank_claim_lp with the two mints AND the two receivers swapped (our checks pass; the CPI must not)', [swapKeys(swapKeys(mine, 10, 11), 6, 7)], dammRefuses(2001))
        } else ok(false, 'the migration lookup finds the fresh pool\'s positions for 7.3 (twelve checks hang on it) — the validator no longer holds the migration: rehearsal/validator.sh keeps more history than this run had', `${ourPositions.length} / ${creatorPositions.length} found`)
    }

    console.log('\n   7.4 the USDC path')
    {
        const s3 = (await burn.burnState(conn))!
        const spendU = BN.min(burn.maxNow('usdc', s3), burn.MIN_BURN_USDC)
        const pU = burn.pricingInputs(s3)!
        const pricedU = burn.floorForSpend('usdc', spendU, pU)!
        const uixs = burn.burnUsdcIxs({ caller: mallory.publicKey, callerNippinAccount: malloryNippin, callerUsdcAccount: malloryUsdc, spend: spendU, maxDelivery: burn.withSlippage(pricedU.floor, 5), state: s3 })
        const ui = burnIxOf(uixs)
        // CrankBurnQuotedUsdc keys: 0 payer 1 stats 2 history 3 vault_authority 4 nippin_mint 5 caller_nippin 6 vault_base 7 vault_quote 8 caller_quote 9 pump_pool 10 pool_base 11 pool_quote 12 ref_sol 13 ref_usdc 14 base_tp 15 quote_tp 16 event_authority 17 program
        await hostile('a USDC burn paid out of the vault\'s WSOL account', [withKey(ui, 7, a.vaultQuote)], ours(E.WrongReserveAccount), [mallory])
        await hostile('a USDC burn paid into mallory\'s WSOL account (mint mismatch)', [createAssociatedTokenAccountIdempotentInstruction(mallory.publicKey, malloryWsol, mallory.publicKey, burn.WSOL_MINT, TOKEN_PROGRAM_ID), withKey(ui, 8, malloryWsol)], token(3), [mallory])
        await hostile('a USDC burn with Token-2022 as the USDC token program', [withKey(ui, 15, TOKEN_2022_PROGRAM_ID)], anchorAddress(a.program, 'the money program (the program is pinned)'), [mallory])
        await hostile('a USDC burn with mallory\'s NIPPIN account in the vault\'s base slot', [withKey(ui, 6, malloryNippin)], ours(E.WrongReserveAccount), [mallory])
        await hostile('a USDC burn with the pump pool in the Raydium SOL vault slot', [withKey(ui, 12, burn.PUMP_POOL_QUOTE_ACCOUNT)], anchorAddress(a.program, 'the money program (the reference is pinned)'), [mallory])
    }

    console.log('\n   7.5 the stars')
    {
        const mint = launched.pool.poolState.baseMint
        const s4 = (await burn.burnState(conn))!
        const cost = burn.starCost(1, burn.pricingInputs(s4)!)!
        const star = (opts: Partial<{ mint: PublicKey; nippin: PublicKey }> = {}) => burn.starIx({ buyer: mallory.publicKey, buyerNippinAccount: opts.nippin ?? malloryNippin, mint: opts.mint ?? mint, stars: 1, maxNippin: burn.withSlippage(cost.cost, 5) })!
        // StarToken keys: 0 payer 1 stats 2 history 3 token_mint 4 token_stars 5 buyer_nippin 6 pot 7 pump_pool 8 pool_base 9 pool_quote 10 ref_sol 11 ref_usdc 12 base_tp 13 system 14 event_authority 15 program
        await hostile('a star with ANOTHER mint\'s star account in the token_stars slot', [withKey(star(), 4, burn.starAddress(burn.NIPPIN_MINT)!)], anchorSeeds(a.program, 'the money program (ConstraintSeeds)'), [mallory])
        await hostile('a star on a Token-2022 TOKEN ACCOUNT (mallory\'s NIPPIN account; 165+ bytes, account type 2)', [star({ mint: malloryNippin })], ours(E.NotAMint), [mallory])
        await hostile('a star paid from the VAULT\'s NIPPIN account (the token program checks the balance before the owner: 1 on an empty account, else 4)', [star({ nippin: a.vaultNippin })], token(1, 4), [mallory])
        await hostile('a star with mallory\'s WSOL account as the Raydium SOL vault', [withKey(star(), 10, malloryWsol)], anchorAddress(a.program, 'the money program (the reference is pinned)'), [mallory])
        await hostile('a star with the classic token program in the NIPPIN slot', [withKey(star(), 12, TOKEN_PROGRAM_ID)], anchorAddress(a.program, 'the money program (the program is pinned)'), [mallory])
        // The pot is a PDA by its stored bump — the vault's NIPPIN associated account (the furnace) in its slot is refused
        await hostile('a star paid into the vault\'s NIPPIN account instead of the pot', [withKey(star(), 6, a.vaultNippin)], anchorSeeds(a.program, 'the money program (the pot is a PDA by its stored bump)'), [mallory])
        await hostile('a star paid into mallory\'s NIPPIN account as the pot', [withKey(star(), 6, malloryNippin)], anchorSeeds(a.program, 'the money program (the pot is a PDA by its stored bump)'), [mallory])
        await hostile('a star with Stats in the history slot', [withKey(star(), 2, a.stats)], anchorConstraint(a.program, 'the money program (the discriminator is checked before the seeds: 3002)'), [mallory])
        // the one star the handler deliberately allows on any mint: NIPPIN itself, a Token-2022 mint with extensions (len > 165, byte 165 = 1)
        await honest('a star on the NIPPIN mint itself (a Token-2022 mint with extensions: looks_like_a_mint on the live layout)', [star({ mint: burn.NIPPIN_MINT })], mallory)
    }

    console.log('\n   7.6 the registry: pages and markers, with a pool launched WITHOUT the app')
    {
        // a token launched under OUR config straight through the DBC SDK: no riders, so no registration, and its creation fee unclaimed
        let bare: Awaited<ReturnType<typeof dbc.poolByMint>> = null
        const bareMint = Keypair.generate()
        const ptx = await dbc.client.creator.createPool({ name: 'Bare', symbol: 'BARE', uri: 'https://arweave.net/bare-placeholder-document-000000000000000', payer: mallory.publicKey, poolCreator: mallory.publicKey, config: configSol, baseMint: bareMint.publicKey })
        const rp = await honest('a token launched under our SOL config without the app (no riders)', [...ptx.instructions], mallory, [bareMint])
        if (rp) bare = await dbc.poolByMint(bareMint.publicKey)
        if (bare) {
            const launchedReg = await reg.poolRegistration(launched.address, configSol)
            const chunk = launchedReg?.kind === 'registered' ? launchedReg.marker.chunk : 0
            // Touch keys: 0 pool 1 marker 2 meter_page; Register keys: 0 payer 1 root 2 pool 3 index 4 registry_page 5 meter_page 6 marker 7 system
            await hostile('touch the bare pool (never registered)', [reg.touchIx({ pool: bare.address, config: configSol, chunk })!], regc(R.NotRegistered), [mallory])
            await hostile('touch the launched pool with the COLD page in the meter slot', [withKey(reg.touchIx({ pool: launched.address, config: configSol, chunk, dammPool: dammPool.address })!, 2, reg.registryPageAddress(configSol, chunk)!)], regc(R.WrongPda), [mallory])
            if (freshDamm) await hostile('touch the launched (migrated) pool with the FRESH token\'s DAMM pool as the remaining account', [withKey(reg.touchIx({ pool: launched.address, config: configSol, chunk, dammPool: dammPool.address })!, 3, freshDamm.address)], regc(R.WrongDammPool), [mallory])
            const regIx = reg.registerIx({ payer: mallory.publicKey, pool: bare.address, config: configSol, chunk })!
            await hostile('register the bare pool with the launched pool\'s marker', [withKey(regIx, 6, reg.markerAddress(launched.address)!)], regc(R.WrongPda), [mallory])
            await hostile('register the bare pool with the meter page in the cold slot', [withKey(regIx, 4, reg.meterPageAddress(configSol, chunk)!)], regc(R.WrongPda), [mallory])
            await hostile('register the bare pool with the cold page in the meter slot', [withKey(regIx, 5, reg.registryPageAddress(configSol, chunk)!)], regc(R.WrongPda), [mallory])
            await hostile('register the bare pool with the USDC config\'s index', [withKey(regIx, 3, reg.indexAddress(configUsdc)!)], regc(R.WrongPda), [mallory])
            await hostile('register the bare pool into the USDC config\'s pages', [reg.registerIx({ payer: mallory.publicKey, pool: bare.address, config: configUsdc, chunk: 0 })!], regc(R.WrongPda), [mallory])
            {
                const written = (pool: PublicKey) => [reg.rootAddress()!, reg.indexAddress(configSol)!, reg.registryPageAddress(configSol, chunk)!, reg.meterPageAddress(configSol, chunk)!, reg.markerAddress(pool)!]
                const names = ['the root', 'the SOL index', 'the cold page', 'the meter page', 'the marker']
                const onChain = async (keys: PublicKey[]) => (await conn.getMultipleAccountsInfo(keys)).map(i => i ? Buffer.from(i.data) : null)
                const differing = (x: (Buffer | null)[], y: (Buffer | null)[]) => names.filter((_, i) => !(x[i] && y[i] ? x[i]!.equals(y[i]!) : x[i] === y[i]))
                const before = await onChain(written(usdcPool.address))
                const pr = await probe('register the (registered) USDC pool with the SOL config\'s pages', [reg.registerIx({ payer: mallory.publicKey, pool: usdcPool.address, config: configSol, chunk })!], [mallory], written(usdcPool.address))
                const changed = differing(before, pr.post)
                ok(pr.landed && pr.post.length === 5 && before.every(b => !!b) && changed.length === 0, 'register the (registered) USDC pool with the SOL config\'s pages: the marker is read first, so it is the idempotent no-op — in the simulated end state the root, the index, both pages and the marker are byte for byte the chain\'s', `${pr.cu} CU${changed.length ? '; CHANGED: ' + changed.join(', ') : ''}`)
                const beforeBare = await onChain(written(bare.address))
                const control = await probe('register the bare pool (the control: this one writes)', [regIx], [mallory], written(bare.address))
                const moved = differing(beforeBare, control.post)
                ok(control.landed && moved.length === 5 && beforeBare[4] === null && control.post[4]?.length === reg.MARKER_LEN && control.post[2]?.length === beforeBare[2]!.length + reg.COLD_ENTRY_LEN && control.post[3]?.length === beforeBare[3]!.length + reg.HOT_ENTRY_LEN,
                    'the control: the same watch on a registration that writes shows all five changed — one cold row and one meter row more, the marker created (so the line above can tell)', `changed: ${moved.join(', ') || 'none'}`)
            }
            await hostile('open_chunk(1) of the SOL config with the METER page as the previous cold page', [withKey(reg.openChunkIx(mallory.publicKey, configSol, 1)!, 4, reg.meterPageAddress(configSol, chunk)!)], regc(R.WrongPda, R.ChunkNotFull), [mallory])
            await openChunkAgain('open_chunk(0) of the USDC config a second time', configUsdc)
            await hostile('initialize_registry a second time', [reg.initializeRegistryIx(mallory.publicKey)!], regc(R.WrongPda), [mallory])
            const freshOurs = fresh && freshDamm ? await damm.positionsFromMigration(freshDamm, a.claimer) : []
            const freshReg = fresh ? await reg.poolRegistration(fresh.address, configSol) : null
            if (fresh && freshOurs.length && freshReg?.kind === 'registered') {
                const fc = freshReg.marker.chunk
                const withOurs = (pool: PublicKey, ch: number) => reg.recordPositionIx({ pool, config: configSol, chunk: ch, position: freshOurs[0].position, positionNftAccount: freshOurs[0].positionNftAccount })!
                await hostile('record_position on the launched pool (migrated) with OUR real position of ANOTHER migrated pool — the fresh one — and its NFT account', [withOurs(launched.address, chunk)], regc(R.WrongPosition), [mallory])
                await hostile('record_position of the fresh pool with our real position and the METER page in the cold slot', [withKey(withOurs(fresh.address, fc), 2, reg.meterPageAddress(configSol, fc)!)], regc(R.WrongPda), [mallory])
                await hostile('record_position of the fresh pool with our real position and the USDC pool\'s marker', [withKey(withOurs(fresh.address, fc), 1, reg.markerAddress(usdcPool.address)!)], regc(R.NotRegistered, R.WrongPda), [mallory])
            } else skip('the fresh pool has no position of ours in a registered row: the three record_position cases with our real position did not run')
            // the honest controls on the bare pool: anyone registers it, anyone touches it (inside the ramp: a snapshot), anyone claims its creation fee
            const rootBefore = reg.decodeRoot((await conn.getAccountInfo(reg.rootAddress()!))!.data)!
            const r1 = await honest('mallory registers the bare pool (anyone may; he pays the rows and the marker)', [regIx], mallory)
            if (r1) {
                const rootAfter = reg.decodeRoot((await conn.getAccountInfo(reg.rootAddress()!))!.data)!
                ok(rootAfter.poolsRegistered.eq(rootBefore.poolsRegistered.addn(1)), 'the root counts one more pool', `${rootBefore.poolsRegistered} → ${rootAfter.poolsRegistered}`)
                await honest('mallory touches the bare pool', [reg.touchIx({ pool: bare.address, config: configSol, chunk })!], mallory)
                const page = reg.decodeMeterPage((await conn.getAccountInfo(reg.meterPageAddress(configSol, chunk)!))!.data)!
                const marker = reg.decodeMarker((await conn.getAccountInfo(reg.markerAddress(bare.address)!))!.data)!
                const row = page.rows[marker.index]
                ok(!!row && row.score.isZero(), 'inside the launch ramp the touch is a snapshot: the score stays 0', row ? `fee_seen ${row.feeSeen}, score ${row.score}, score_unix ${row.scoreUnix}` : 'no row')
                // the snipe nobody touched: the sniper buys THROUGH THE DBC PROGRAM inside the ramp and touches nothing; a gap that BEGAN inside the ramp
                // is a snapshot too, so the first touch after the ramp does not count the snipe as honest fee.
                const activation = bare.pool.poolState.activationPoint.toNumber()
                const q = await dbc.quoteSwap({ found: bare, amountInRaw: new BN(2 * LAMPORTS_PER_SOL), sell: false })
                const sw = await dbc.swapIxs({ found: bare, owner: mallory.publicKey, amountInRaw: new BN(2 * LAMPORTS_PER_SOL), sell: false, minimumAmountOut: q.minimumAmountOut, referral: null })
                const snipe = await honest('the snipe: mallory buys 2 SOL of the bare token inside the ramp (≈ 10% fee) with the riders stripped — no touch', stripRiders(sw.instructions, sw.optional), mallory)
                if (snipe) {
                    const counter = reg.parseDbcPool((await conn.getAccountInfo(bare.address))!.owner, (await conn.getAccountInfo(bare.address))!.data)!.tradingFee
                    const rampEnd = activation + reg.RAMP_SECONDS
                    const wait = rampEnd + 3 - Math.floor(Date.now() / 1000)
                    if (wait > 0) { console.log(`   (waiting ${wait} s for the ramp to end)`); await new Promise(r => setTimeout(r, wait * 1000)) }
                    await honest('the first touch after the ramp (the first app trade would carry it)', [reg.touchIx({ pool: bare.address, config: configSol, chunk })!], mallory)
                    const page2 = reg.decodeMeterPage((await conn.getAccountInfo(reg.meterPageAddress(configSol, chunk)!))!.data)!
                    const row2 = page2.rows[marker.index]
                    ok(!!row2 && row2.score.isZero() && row2.feeSeen.eq(counter), 'the snipe nobody touched counts for nothing: the gap began inside the ramp, so the first touch after it is a snapshot (score 0, fee_seen = the counter)', row2 ? `fee_seen ${row2.feeSeen} (counter ${counter}), score ${row2.score}` : 'no row')
                    const s = reg.shownScore(row2!, Math.floor(Date.now() / 1000), activation, counter)
                    ok(s.isZero(), 'and the list shows nothing for it either (shownScore agrees with the program)', `${s}`)
                }
            }
            const st0 = await statsNow()
            const rc = await honest('mallory claims the bare pool\'s creation fee into the vault (anyone may, for a pool launched without the app)', [burn.claimCreationFeeIx({ config: configSol, pool: bare.address })!], mallory)
            if (rc) {
                const st1 = await statsNow()
                ok(st1.claimedCreationSol.sub(st0.claimedCreationSol).eq(new BN(45_000_000)), 'the vault gained 0.045 SOL of it (Meteora keeps 10% of 0.05)', `+${sol(st1.claimedCreationSol.sub(st0.claimedCreationSol))} SOL`)
            }
        }
    }

    console.log('\n   7.6b the app\'s "Trending" for a migrated token between two touches (lib/registry.ts, trending())')
    {
        // a DAMM trade WITHOUT the riders: the pool's LP fee moves, the row's fee_seen does not
        const tr = await damm.dammSwapIxs({ found: launched, damm: dammPool, owner: mallory.publicKey, amountInRaw: new BN(LAMPORTS_PER_SOL), sell: false, minimumAmountOut: new BN(1), referral: null })
        const r = await honest(`a DAMM trade on the launched token with its ${tr.optional.length} riders stripped (${tr.optional.map(o => o.kind).join('+')}): no touch, no claim`, stripRiders(tr.instructions, tr.optional), mallory)
        if (r) {
            const now = Math.floor(Date.now() / 1000)
            const rows = (await reg.registeredPools(configSol, conn)) ?? []
            const row = rows.find(x => x.pool.equals(launched.address))
            const dbcInfo = await conn.getAccountInfo(launched.address)
            const dammInfo = await conn.getAccountInfo(dammPool.address)
            const f = dbcInfo ? reg.parseDbcPool(dbcInfo.owner, dbcInfo.data) : null
            const lp = dammInfo && f ? reg.parseDammPoolFee(dammInfo.owner, dammInfo.data, f.baseMint, burn.WSOL_MINT) : null
            if (row?.meter && f && lp) {
                const programCounter = f.tradingFee.add(lp)            // what `touch` reads for a migrated pool: DBC fee + DAMM LP fee
                const expect = reg.shownScore(row.meter, now, row.activationPoint, programCounter)
                const lpOnly = reg.shownScore(row.meter, now, row.activationPoint, lp)
                const list = await reg.trending(100, now, conn)
                const mine = list.find(x => x.pool.equals(launched.address))
                ok(programCounter.gt(row.meter.feeSeen), 'the pool\'s counter moved past the row\'s fee_seen (the untouched trade)', `fee_seen ${row.meter.feeSeen}, counter ${programCounter} (DBC ${f.tradingFee} + LP ${lp})`)
                ok(!!mine && mine.score.eq(expect), 'Trending shows the row as a touch at display time would store it: DBC fee + DAMM fee since the last touch', mine ? `shown ${mine.score}; with the LP fee alone as the live counter it would be ${lpOnly}` : 'not in the list')
            } else skip('the row or the pools could not be read — the two checks of 7.6b did not run')
        }
    }

    console.log('\n   7.7 the clock on the would-be base, on the chain — runs last: it dumps the pool')
    {
        const s5 = (await burn.burnState(conn))!
        const maxSol = burn.maxNow('sol', s5)
        const headroom = burn.MIN_BURN_LAMPORTS.add(new BN(1_000_000))      // leave 0.021 SOL of the allowance: one minimum burn still fits
        const fill = maxSol.sub(headroom)
        if (fill.gte(burn.MIN_BURN_LAMPORTS)) {
            const f = burn.floorForSpend('sol', fill, burn.pricingInputs(s5)!)!
            const r = await honest(`the deployer burns ${sol(fill)} SOL: the allowance is filled to within 0.021 SOL`, burn.burnQuotedIxs({ caller: payer.publicKey, callerNippinAccount: payerNippin, callerQuoteAccount: getAssociatedTokenAddressSync(burn.WSOL_MINT, payer.publicKey, false, TOKEN_PROGRAM_ID), spend: fill, maxDelivery: burn.withSlippage(f.floor, 5), state: s5 }), payer)
            if (r) {
                const s6 = (await burn.burnState(conn))!
                const st6 = await statsNow()
                ok(!!s6.ramp?.burnableNow && st6.allowance.rampOpenSince !== 0, 'one minimum burn still fits: the clock is open', `max now ${sol(burn.maxNow('sol', s6))} SOL, ramp_open_since ${st6.allowance.rampOpenSince}`)
                // the dump: the live reserve is taken 1% UNDER the hour's smallest sample (after the sandwiches the live pool stands
                // above the hour's minimum, so a dump that only lowers the live reading changes nothing) — the deployer's NIPPIN, mallory has too little
                const hist6 = burn.decodePriceHistory((await conn.getAccountInfo(a.history))!.data)!
                const minQ = burn.hourMinQuote(hist6, burn.minuteOf(Math.floor(Date.now() / 1000)))
                const ps = (await pump.pumpSwapState(payer.publicKey, conn))!
                const target = minQ.muln(99).divn(100)
                const sellAmount = ps.poolBaseAmount.mul(ps.poolQuoteAmount).div(target).sub(ps.poolBaseAmount)   // q' = k / (b + n) = target
                const sq = pump.pumpSellQuote(ps, sellAmount, 500)!
                const rd = await honest(`the deployer dumps ${(sellAmount.toNumber() / 1e6).toLocaleString('en-US')} NIPPIN into the pump pool (the quote reserve from ${sol(ps.poolQuoteAmount)} to ${sol(target)} SOL, 1% under the hour's minimum ${sol(minQ)}) and records the reading`, [...await pump.pumpSellIxs(ps, { base: sq.base, minQuote: sq.minQuote }, 'wallet'), burn.recordPriceIx()!], payer)
                if (rd) {
                    const s7 = (await burn.burnState(conn))!
                    const st7 = await statsNow()
                    const wouldBe = burn.maxNow('sol', s7)
                    ok(wouldBe.lt(burn.MIN_BURN_LAMPORTS), 'the app\'s "max now" (priced on the base the next burn WOULD set) is below one minimum burn', `${sol(wouldBe)} SOL`)
                    ok(st7.allowance.rampOpenSince === 0 && s7.ramp?.burnableNow === false, 'the record_price that carried the dump found no minimum burn possible on the base the next burn would set and CLOSED the clock', `ramp_open_since ${st7.allowance.rampOpenSince}; the app's mirror says burnableNow=${s7.ramp?.burnableNow}`)
                    await hostile('a burn of the minimum is refused on the base the dump implies', burn.burnQuotedIxs({ caller: mallory.publicKey, callerNippinAccount: malloryNippin, callerQuoteAccount: malloryWsol, spend: burn.MIN_BURN_LAMPORTS, maxDelivery: new BN(0), state: s7 }), ours(E.AllowanceExhausted), [mallory])
                    const touch = await honest('a record_price after the dump (every writer of the history settles the clock)', [burn.recordPriceIx()!], mallory)
                    const st8 = await statsNow()
                    ok(!!touch && st8.allowance.rampOpenSince === 0, 'and the clock stays closed at the next touch: nothing accrues through the stretch nobody can use (it opens again at the touch after the ring clears or the sample leaves the hour)', `ramp_open_since ${st8.allowance.rampOpenSince}`)
                    const ps2 = (await pump.pumpSwapState(payer.publicKey, conn))!
                    const bq = pump.pumpBuyQuote(ps2, sq.minQuote, 500)!
                    await honest('the deployer buys back what he dumped (the dumped SAMPLE stays in the hour)', await pump.pumpBuyIxs(ps2, { base: bq.base, maxQuote: bq.maxQuote }, 'wallet'), payer)
                }
            }
        } else skip(`max now ${sol(maxSol)} SOL leaves no room to fill the allowance — 7.7 did not run`)
    }
}

// ================================================================================================
console.log(`\n8. THE REBATE: ITS ACCOUNTS, THE TRADE, THE FEE, THE CPI\n${line()}`)
{
    // mallory trades the launched token through the app's own builders: the swap, the fee, the claim, the recording, the
    // reward, the touch — then seven accounts of the reward are bent, one at a time (the pot, the payer's NIPPIN account,
    // the pump pool, the two reference vaults, the sysvar, the launch pool). The launched token has graduated by now
    // (the graduate phase ran before this): the trade is a DAMM v2 swap and the reward's launch pool is
    // still the DBC pool — the pool path of the trade check. The CURVE path with a rebate that is paid and compared is
    // sections 6 and 7 of the rewards phase
    const found = (await dbc.poolByMint(new PublicKey(state.launch.mint)))!
    const dp = found.row.isMigrated ? await damm.dammPoolOf(found) : null
    const amountInRaw = new BN(200_000_000)
    const trade = async (owner: PublicKey) => {
        if (dp) {
            const q = await damm.quoteDammSwap({ damm: dp, quote: found.quote, amountInRaw, sell: false })
            const b = await damm.dammSwapIxs({ found, damm: dp, owner, amountInRaw, sell: false, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(found.quote.mint) })
            return { ...b, appFeeRaw: q.appFeeRaw }
        }
        const q = await dbc.quoteSwap({ found, amountInRaw, sell: false })
        const b = await dbc.swapIxs({ found, owner, amountInRaw, sell: false, minimumAmountOut: q.minimumAmountOut, referral: await dbc.appFeeAccount(found.quote.mint) })
        return { ...b, appFeeRaw: q.appFeeRaw }
    }
    console.log(`   the launched token trades ${dp ? 'in the migrated DAMM v2 pool' : 'on the curve'}`)
    const built = await trade(mallory.publicKey)
    const q = { appFeeRaw: built.appFeeRaw }
    const rewardIdx = built.optional.find(o => o.kind === 'reward')!.index
    const reward = built.instructions[rewardIdx]
    const feeIdx = built.instructions.findIndex(ix => ix.programId.equals(SystemProgram.programId) && ix.keys.length >= 2 && ix.keys[1].pubkey.equals(feeWallet) && ix.data.length === 12 && ix.data.readUInt32LE(0) === 2)
    const swapIdx = built.instructions.findIndex(ix => ix.programId.equals(burn.DBC_PROGRAM) || ix.programId.equals(burn.DAMM_V2_PROGRAM))
    ok(rewardIdx > feeIdx && feeIdx > swapIdx && swapIdx >= 0, 'the app\'s trade: the swap, then the fee transfer, then the reward (among the riders)', `swap@${swapIdx} fee@${feeIdx} reward@${rewardIdx}`)
    // the whole trade with ONE instruction replaced — nothing optional, so the program's refusal is the verdict
    const withReward = (r: TransactionInstruction) => built.instructions.map((ix, i) => i === rewardIdx ? r : ix)
    // RewardTrade keys: 0 payer 1 stats 2 history 3 vault_authority 4 pot 5 trader_nippin 6 pump_pool 7 pool_base 8 pool_quote
    // 9 ref_sol 10 ref_usdc 11 base_token_program 12 instructions 13 launch_pool 14 event_authority 15 program
    await hostile('the reward paid into the PAYER\'s NIPPIN account while mallory trades', withReward(withKey(reward, 5, payerNippin)), ours(E.WrongReserveAccount), [mallory])
    await hostile('the reward with a foreign account as the pot (the vault\'s NIPPIN ATA)', withReward(withKey(reward, 4, a.vaultNippin)), anchorSeeds(a.program, 'the money program (the pot is a PDA by its stored bump)'), [mallory])
    await hostile('the reward with the pump pool swapped for mallory\'s account', withReward(withKey(reward, 6, mallory.publicKey)), anchorAddress(a.program, 'the money program (the pump pool is pinned)'), [mallory])
    await hostile('the reward with the reference vaults swapped', withReward(swapKeys(reward, 9, 10)), anchorAddress(a.program, 'the money program (the reference is pinned)'), [mallory])
    await hostile('the reward with another sysvar as the instructions sysvar', withReward(withKey(reward, 12, SYSVAR_CLOCK_PUBKEY)), anchorAddress(a.program, 'the money program (the sysvar is pinned)'), [mallory])
    await hostile('the reward naming the USDC token\'s pool as the launch pool (ours, but not the traded one)', withReward(withKey(reward, 13, usdcPool.address)), ours(E.NoTrade), [mallory])
    await hostile('the reward naming the pump pool as the launch pool', withReward(withKey(reward, 13, burn.PUMP_POOL)), ours(E.NoTrade), [mallory])
    await hostile('the reward naming mallory himself as the launch pool', withReward(withKey(reward, 13, mallory.publicKey)), ours(E.NoTrade), [mallory])
    // the fee to a lookalike wallet: the swap is there, the fee is not where the program looks
    const lookalike = SystemProgram.transfer({ fromPubkey: mallory.publicKey, toPubkey: Keypair.generate().publicKey, lamports: q.appFeeRaw.toNumber() })
    await hostile('the fee paid to a lookalike wallet, the swap and the reward as the app builds them', built.instructions.map((ix, i) => i === feeIdx ? lookalike : ix), ours(E.NoFeeTransfer), [mallory])
    // the fee in the WRONG currency: USDC into the fee wallet's USDC account on a SOL-quoted trade
    const feeUsdcAcc = getAssociatedTokenAddressSync(burn.USDC_MINT, feeWallet, true, TOKEN_PROGRAM_ID)
    if (await conn.getAccountInfo(feeUsdcAcc)) {
        const usdcFee = createTransferInstruction(malloryUsdc, feeUsdcAcc, mallory.publicKey, 1_000_000)
        await hostile('the fee paid in USDC on a SOL-quoted trade', built.instructions.map((ix, i) => i === feeIdx ? usdcFee : ix), ours(E.NoFeeTransfer), [mallory])
    }
    // the swap by the PAYER, the fee and the reward by mallory: not his trade
    const payersTrade = await trade(payer.publicKey)
    const payersRewardIdx = new Set(payersTrade.optional.filter(o => o.kind === 'reward' || o.kind === 'rewardAccount').map(o => o.index))
    const payersSide = payersTrade.instructions.filter((ix, i) => !payersRewardIdx.has(i) && !(ix.programId.equals(SystemProgram.programId) && ix.keys.length >= 2 && ix.keys[1].pubkey.equals(feeWallet) && ix.data.length === 12 && ix.data.readUInt32LE(0) === 2))
    const malloryFee = SystemProgram.transfer({ fromPubkey: mallory.publicKey, toPubkey: feeWallet, lamports: q.appFeeRaw.toNumber() })
    await hostile('the payer\'s swap (with its wrap, claim, record and touch) and mallory\'s fee and reward in one transaction', [...payersSide, malloryFee, reward], ours(E.NoTrade), [mallory, payer])
    // a bare fee and the reward
    await hostile('a 0.5 SOL "fee" and the reward, no trade', [SystemProgram.transfer({ fromPubkey: mallory.publicKey, toPubkey: feeWallet, lamports: 500_000_000 }), reward], ours(E.NoTrade), [mallory])
    // two rewards
    await hostile('the trade with two rewards', [...built.instructions, reward], ours(E.RewardTwice), [mallory])
    // the CPI wrapper, when deployed on this validator
    if (process.env.REHEARSAL_WRAPPER) {
        const wrapper = new PublicKey(process.env.REHEARSAL_WRAPPER)
        // `n` is the wrapper's LAST data byte: a bare `[n]`, or the reward's own discriminator in front of it
        const wrap = (n: number, disguised = false) => new TransactionInstruction({ programId: wrapper, keys: [{ pubkey: a.program, isSigner: false, isWritable: false }, ...reward.keys], data: disguised ? Buffer.concat([reward.data, Buffer.from([n])]) : Buffer.from([n]) })
        await hostile('the trade with reward_trade reached by CPI through the hostile wrapper, five times', withReward(wrap(5)), ours(E.RewardNotTopLevel), [mallory])
        await hostile('… and once', withReward(wrap(1)), ours(E.RewardNotTopLevel), [mallory])
        await hostile('… the wrapper disguised as a reward by its own instruction data (the discriminator in front), five times', withReward(wrap(5, true)), ours(E.RewardNotTopLevel), [mallory])
        await hostile('… disguised, once', withReward(wrap(1, true)), ours(E.RewardNotTopLevel), [mallory])
    } else console.log('   (REHEARSAL_WRAPPER unset: the CPI wrapper case runs in the rehearsal\'s rewards phase when the wrapper is deployed)')
    // the honest control: the same trade, as the app sends it — the reward rides, nothing stripped (thin or not, it lands)
    const hr = await honest('the honest control: mallory\'s trade with every rider', built.instructions, mallory, [], built.optional)
    if (hr) ok(!hr.built.stripped.some(o => o.kind === 'reward'), 'the reward rode along — in a thin hour paying nothing, in a covered hour the cap\'s worth (never refused for the vault\'s state)', hr.built.stripped.map(o => o.kind).join('+') || 'nothing stripped')
}

const partial = EXPECTED !== EXPECTED_FULL
const short = checks !== EXPECTED
console.log(`\n${line('=')}`)
if (failed) console.log(`${failed} OF ${checks} CHECKS FAILED${short ? ` (${EXPECTED} were to run)` : ''}`)
else if (short) console.log(`${checks} CHECKS RAN AND HELD, ${EXPECTED} ARE EXPECTED — NOT A PASS: ${skipped.length ? skipped.join('; ') : 'a section ran with more or fewer cases than the count above knows'}`)
else console.log(`${checks} CHECKS, ALL PASS — every hostile transaction refused for the right reason, every honest control landed.`)
if (partial) console.log(`A PARTIAL RUN: ${[MONEY_SO ? '' : 'MONEY_SO', process.env.REHEARSAL_WRAPPER ? '' : 'REHEARSAL_WRAPPER'].filter(Boolean).join(' and ')} unset — the full run counts ${EXPECTED_FULL}.`)
console.log(line('='))
process.exit(failed || short ? 1 : 0)
