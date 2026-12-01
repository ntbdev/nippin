#!/usr/bin/env node
/**
 * The rehearsal's multisig. The snapshot carries the real Squads v4 program,
 * its ProgramConfig and the protocol treasury that config names; this script
 * makes a multisig on the LOCAL validator the way section A.1 of the launch
 * checklist makes it on the day — 2 of 3, every member with all three rights,
 * time lock 0, no config authority, rent collector = vault 0 — and puts a
 * transaction through it the way the three devices do: created and proposed by
 * member 1, approved by members 1 and 2, executed by member 2.
 *
 *   node rehearsal/squads.mjs create  --keys <folder> --payer <keypair file> [--rpc URL]
 *   node rehearsal/squads.mjs execute --keys <folder> --printed <file> [--rpc URL]
 *   node rehearsal/squads.mjs upgrade --keys <folder> --program <ID> --buffer <ADDRESS> --spill <ADDRESS> [--rpc URL]
 *   node rehearsal/squads.mjs again   --keys <folder> [--rpc URL]
 *   node rehearsal/squads.mjs handover --keys <folder> --program <ID> --to <ADDRESS> [--rpc URL]
 *
 * `create` writes three member keys and the create key into <folder> (a folder
 * of the run, never the tree), has the payer give each member 1 SOL for its
 * fees, and prints `MULTISIG=…` and `VAULT0=…`.
 *
 * `execute` takes the ONE base58 transaction a tool printed into <file>
 * (`ops/memo-proposal.mjs`, `ops/throwaway.mjs --close`, the Program Metadata
 * CLI's `--export`): vault 0 must be its fee payer and its only signer. Its
 * instructions are stored as a vault transaction; the stored transaction is
 * read back from the chain and compared with what was printed — program,
 * accounts in their order with their rights, data — which is what a member
 * does on the device before approving; only then it is approved and executed.
 *
 * `upgrade` is what "Programs → Add upgrade" proposes in the Squads app: the
 * loader's Upgrade (program, buffer, spill) signed by vault 0.
 *
 * An execution the chain refuses ends this script with exit 1, the chain's own
 * log and the proposal's number: the proposal stays approved. `again` executes
 * the multisig's latest proposal once more — what "Execute" does in the app
 * after the cause is gone (vault 0 funded, say).
 *
 * `handover` is the loader's SetAuthority signed by vault 0: the upgrade
 * authority of <ID> goes to <ADDRESS>. The IDL rehearsal ends with it, so the
 * ledger is left as it was found and every step can be run on it again.
 *
 * It SENDS, with keys it made itself — and for that reason refuses a chain
 * whose genesis hash is mainnet's. The tools of ops/ never send: on the day
 * the multisig's own app and its devices do what this script does here.
 */
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { checkArgs, readKeypair } from '../scripts/args.mjs'

const USAGE = 'usage: node rehearsal/squads.mjs (create --keys <folder> --payer <keypair file> | execute --keys <folder> --printed <file> | upgrade --keys <folder> --program <ID> --buffer <ADDRESS> --spill <ADDRESS> | again --keys <folder> | handover --keys <folder> --program <ID> --to <ADDRESS>) [--rpc URL]'
const args = process.argv.slice(2)
checkArgs(args, { usage: USAGE, values: { '--keys': 1, '--payer': 1, '--printed': 1, '--program': 1, '--buffer': 1, '--spill': 1, '--to': 1, '--rpc': 1 }, positional: 1, code: 2 })
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : undefined }
const usage = (m) => { console.error(`${m}\n\n${USAGE}`); process.exit(2) }
const die = (m) => { console.error(`\nABORTED: ${m}`); process.exit(1) }
const rpc = opt('--rpc') ?? process.env.NEXT_PUBLIC_RPC_URL ?? 'http://127.0.0.1:8899'
if (!/^https?:\/\//.test(rpc)) usage(`--rpc needs a URL (http:// or https://) — got "${rpc}"`)
const keysArg = opt('--keys'), payerArg = opt('--payer'), printedArg = opt('--printed'), programArg = opt('--program'), bufferArg = opt('--buffer'), spillArg = opt('--spill'), toArg = opt('--to')
const [command] = args
if (!['create', 'execute', 'upgrade', 'again', 'handover'].includes(command ?? '')) usage(`give one of create, execute, upgrade, again, handover${command ? ` — got "${command}"` : ''}`)
if (!keysArg) usage('--keys <folder>: where the members\' keys of this run are')
const only = (allowed) => { for (const [flag, v] of [['--payer', payerArg], ['--printed', printedArg], ['--program', programArg], ['--buffer', bufferArg], ['--spill', spillArg], ['--to', toArg]]) if (v !== undefined && !allowed.includes(flag)) usage(`${flag} does not belong to ${command}`) }

const opsRequire = createRequire(new URL('../ops/package.json', import.meta.url))
let web3, multisig, bs58
try { web3 = opsRequire('@solana/web3.js'); multisig = opsRequire('@sqds/multisig'); const b = opsRequire('bs58'); bs58 = b.default ?? b } catch { console.error('ops/ is not installed: (cd ops && npm ci --ignore-scripts)'); process.exit(2) }
const { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, TransactionMessage, VersionedTransaction, SYSVAR_RENT_PUBKEY, SYSVAR_CLOCK_PUBKEY, LAMPORTS_PER_SOL } = web3
const MAINNET = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
const KEYS = resolve(keysArg)
const conn = new Connection(rpc, 'confirmed')
const genesis = await conn.getGenesisHash().catch(e => die(`the RPC does not answer (${rpc}): ${String(e?.message ?? e).slice(0, 120)}`))
if (genesis === MAINNET) die('this endpoint is MAINNET. This script signs and sends with keys of its own: it is the rehearsal\'s, for a local validator, and does nothing here.')

const keyFile = (name) => join(KEYS, `${name}.json`)
const load = (file) => { try { return readKeypair(Keypair, file) } catch (e) { die(`${file}: ${e.message}`) } }
const address = (text, what) => { try { return new PublicKey(text) } catch { usage(`${what} is not an address: ${text}`) } }
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

/** Waits for a signature the SDK's helper returned and reads the transaction back: { sig, logs, units }. A refusal ends the script. */
async function landed(sending, what) {
    let sig
    // (the SDK's helpers simulate first; of a refusal the chain's own log is what counts — the SDK's sentence for a foreign
    // program's error code is its own table's, and names something else)
    try { sig = await sending } catch (e) { die(`${what}: the chain refuses it${e?.logs?.length ? ':\n' + e.logs.slice(-7).join('\n') : ` — ${String(e?.message ?? e).split('\n')[0].slice(0, 220)}`}`) }
    for (let i = 0; i < 75; i++) {
        const t = await conn.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })
        if (t) { if (t.meta?.err) die(`${what}: landed with ${JSON.stringify(t.meta.err)}\n${(t.meta.logMessages ?? []).slice(-8).join('\n')}`); return { sig, logs: t.meta?.logMessages ?? [], units: t.meta?.computeUnitsConsumed } }
        await sleep(400)
    }
    die(`${what}: ${sig} was not found on the chain after 30 s`)
}

// ---- create ---------------------------------------------------------------------------------------------------------------
if (command === 'create') {
    only(['--payer'])
    if (!payerArg) usage('create needs --payer <keypair file> (it pays the multisig\'s rent and gives each member 1 SOL)')
    const payer = load(payerArg)
    if (existsSync(keyFile('squads-create-key'))) die(`${KEYS} holds a multisig's keys already — one multisig a folder`)
    // the Squads program and its ProgramConfig, read here and by their owner — an endpoint's answer for an address is not yet the account
    const [programConfigPda] = multisig.getProgramConfigPda({})
    const [programInfo, configInfo] = await conn.getMultipleAccountsInfo([multisig.PROGRAM_ID, programConfigPda])
    if (!programInfo?.executable || !configInfo || !configInfo.owner.equals(multisig.PROGRAM_ID)) die(`the Squads v4 program and its ProgramConfig (${programConfigPda.toBase58()}) are not on this ledger: the snapshot lacks them — node rehearsal/fetch-mainnet.mjs --add, then start the validator again`)
    let programConfig
    try { [programConfig] = multisig.accounts.ProgramConfig.fromAccountInfo(configInfo) } catch (e) { die(`the account at ${programConfigPda.toBase58()} does not read as a Squads ProgramConfig (${String(e?.message ?? e).slice(0, 80)})`) }
    mkdirSync(KEYS, { recursive: true })
    const names = ['squads-create-key', 'squads-member-1', 'squads-member-2', 'squads-member-3']
    const [createKey, ...members] = names.map(n => { const k = Keypair.generate(); writeFileSync(keyFile(n), JSON.stringify(Array.from(k.secretKey)), { mode: 0o600 }); return k })
    const [multisigPda] = multisig.getMultisigPda({ createKey: createKey.publicKey })
    const [vault0] = multisig.getVaultPda({ multisigPda, index: 0 })
    const fund = new Transaction().add(...members.map(m => SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: m.publicKey, lamports: LAMPORTS_PER_SOL })))
    await landed(conn.sendTransaction(fund, [payer]), 'the members\' SOL')
    const { Permissions } = multisig.types
    const made = await landed(multisig.rpc.multisigCreateV2({
        connection: conn, treasury: programConfig.treasury, createKey, creator: payer, multisigPda,
        configAuthority: null, threshold: 2, timeLock: 0, rentCollector: vault0,
        members: members.map(m => ({ key: m.publicKey, permissions: Permissions.all() })),
    }), 'multisig_create_v2')
    console.log(`created by the real Squads v4 program (${multisig.PROGRAM_ID.toBase58()}), creation fee ${Number(programConfig.multisigCreationFee) / 1e9} SOL to its treasury ${programConfig.treasury.toBase58()} — ${made.sig}`)
    console.log(`members: ${members.map(m => m.publicKey.toBase58()).join(', ')} (2 of 3, each propose + vote + execute; time lock 0; no config authority; rent collector = vault 0)`)
    console.log(`MULTISIG=${multisigPda.toBase58()}`)
    console.log(`VAULT0=${vault0.toBase58()}`)
    process.exit(0)
}

// ---- the multisig of this folder ---------------------------------------------------------------------------------------------
if (!existsSync(keyFile('squads-create-key'))) die(`${KEYS} holds no multisig: run  create  first`)
const createKey = load(keyFile('squads-create-key')), m1 = load(keyFile('squads-member-1')), m2 = load(keyFile('squads-member-2'))
const [multisigPda] = multisig.getMultisigPda({ createKey: createKey.publicKey })
const [vault0] = multisig.getVaultPda({ multisigPda, index: 0 })

/** One whole cycle: the instructions stored as a vault transaction (member 1), read back and compared, proposed (1), approved (1, 2), executed (2). */
async function cycle(instructions, what) {
    const before = await multisig.accounts.Multisig.fromAccountAddress(conn, multisigPda)
    const index = BigInt(before.transactionIndex.toString()) + 1n
    const message = new TransactionMessage({ payerKey: vault0, recentBlockhash: (await conn.getLatestBlockhash()).blockhash, instructions })
    await landed(multisig.rpc.vaultTransactionCreate({ connection: conn, feePayer: m1, multisigPda, transactionIndex: index, creator: m1.publicKey, vaultIndex: 0, ephemeralSigners: 0, transactionMessage: message, signers: [m1] }), 'vault_transaction_create')
    // what the devices show before anyone approves: the transaction as the multisig holds it, against what the tool printed
    const [txPda] = multisig.getTransactionPda({ multisigPda, index })
    const stored = (await multisig.accounts.VaultTransaction.fromAccountAddress(conn, txPda)).message
    const keys = stored.accountKeys.map(k => k.toBase58())
    const writable = (i) => i < stored.numSigners ? i < stored.numWritableSigners : i - stored.numSigners < stored.numWritableNonSigners
    // (a message knows one set of rights per account: signer or writable in ANY instruction — and the fee payer, vault 0, is both)
    const signer = new Set([vault0.toBase58()]), writes = new Set([vault0.toBase58()])
    for (const ix of instructions) for (const k of ix.keys) { if (k.isSigner) signer.add(k.pubkey.toBase58()); if (k.isWritable) writes.add(k.pubkey.toBase58()) }
    const want = instructions.map(ix => ({ program: ix.programId.toBase58(), accounts: ix.keys.map(k => `${k.pubkey.toBase58()}${signer.has(k.pubkey.toBase58()) ? ' signer' : ''}${writes.has(k.pubkey.toBase58()) ? ' writable' : ''}`), data: Buffer.from(ix.data).toString('hex') }))
    const have = stored.instructions.map(ix => ({ program: keys[ix.programIdIndex], accounts: Array.from(ix.accountIndexes).map(i => `${keys[i]}${i < stored.numSigners ? ' signer' : ''}${writable(i) ? ' writable' : ''}`), data: Buffer.from(ix.data).toString('hex') }))
    if (JSON.stringify(want) !== JSON.stringify(have)) die(`the transaction the multisig stored is NOT the one that was given to it:\n  given : ${JSON.stringify(want)}\n  stored: ${JSON.stringify(have)}`)
    if (stored.numSigners !== 1 || keys[0] !== vault0.toBase58()) die(`the stored transaction has ${stored.numSigners} signers, the first ${keys[0]} — expected vault 0 alone`)
    await landed(multisig.rpc.proposalCreate({ connection: conn, feePayer: m1, creator: m1, multisigPda, transactionIndex: index }), 'proposal_create')
    for (const m of [m1, m2]) await landed(multisig.rpc.proposalApprove({ connection: conn, feePayer: m, member: m, multisigPda, transactionIndex: index }), 'proposal_approve')
    console.log(`proposal ${index}: ${what} — stored as given (${want.length} instruction${want.length === 1 ? '' : 's'}: ${want.map(w => w.program).join(', ')}), proposed by member 1, approved by members 1 and 2`)
    await execute(index)
}
/** Member 2 executes proposal `index`; vault 0 signs by the program's own authority. */
async function execute(index) {
    const done = await landed(multisig.rpc.vaultTransactionExecute({ connection: conn, feePayer: m2, multisigPda, transactionIndex: index, member: m2.publicKey, signers: [m2] }), `proposal ${index}, vault_transaction_execute`)
    console.log(`EXECUTED proposal ${index} by member 2 with vault 0 signing — ${done.sig}  (${done.units ?? '?'} CU)`)
    for (const l of done.logs.filter(l => /^Program log: /.test(l) && !/Instruction: /.test(l))) console.log(`  ${l}`)
}

// ---- again: the latest proposal, executed once more -----------------------------------------------------------------------
if (command === 'again') {
    only([])
    const index = BigInt((await multisig.accounts.Multisig.fromAccountAddress(conn, multisigPda)).transactionIndex.toString())
    if (index === 0n) die('this multisig has no proposal yet')
    await execute(index)
    process.exit(0)
}

// ---- execute: the one transaction a tool printed -------------------------------------------------------------------------
if (command === 'execute') {
    only(['--printed'])
    if (!printedArg) usage('execute needs --printed <file>: the output of the tool that printed the transaction')
    let text
    try { text = readFileSync(printedArg, 'utf8') } catch { die(`cannot read ${printedArg}`) }
    const lines = text.split('\n').map(l => l.trim()).filter(l => /^[1-9A-HJ-NP-Za-km-z]{120,}$/.test(l))
    if (lines.length !== 1) die(`${printedArg} holds ${lines.length} base58 transactions, not 1`)
    let tx
    try { tx = VersionedTransaction.deserialize(bs58.decode(lines[0])) } catch (e) { die(`the printed line is not a transaction (${String(e?.message ?? e).slice(0, 80)})`) }
    if (tx.message.addressTableLookups?.length) die('the printed transaction reads a lookup table: not what a tool of this tree prints')
    const printed = TransactionMessage.decompile(tx.message)
    if (!printed.payerKey.equals(vault0)) die(`the printed transaction's fee payer is ${printed.payerKey.toBase58()} — the multisig imports a transaction whose fee payer is its vault 0 (${vault0.toBase58()})`)
    if (tx.message.header.numRequiredSignatures !== 1) die(`the printed transaction asks for ${tx.message.header.numRequiredSignatures} signatures: vault 0 can give one, its own`)
    await cycle(printed.instructions, `the printed transaction (${lines[0].length} base58 characters, ${tx.version === 'legacy' ? 'legacy' : 'version ' + tx.version})`)
    process.exit(0)
}

// ---- handover: the loader's SetAuthority, signed by vault 0 --------------------------------------------------------------
if (command === 'handover') {
    only(['--program', '--to'])
    if (!programArg || !toArg) usage('handover needs --program <ID> --to <ADDRESS>')
    const program = address(programArg, '--program'), to = address(toArg, '--to')
    const [programData] = PublicKey.findProgramAddressSync([program.toBuffer()], LOADER)
    await cycle([new TransactionInstruction({
        programId: LOADER,
        keys: [{ pubkey: programData, isSigner: false, isWritable: true }, { pubkey: vault0, isSigner: true, isWritable: false }, { pubkey: to, isSigner: false, isWritable: false }],
        data: Buffer.from([4, 0, 0, 0]),   // UpgradeableLoaderInstruction::SetAuthority
    })], `the upgrade authority of ${program.toBase58()} handed to ${to.toBase58()}`)
    process.exit(0)
}

// ---- upgrade: what "Programs → Add upgrade" proposes ---------------------------------------------------------------------
only(['--program', '--buffer', '--spill'])
if (!programArg || !bufferArg || !spillArg) usage('upgrade needs --program <ID> --buffer <ADDRESS> --spill <ADDRESS>')
const program = address(programArg, '--program'), buffer = address(bufferArg, '--buffer'), spill = address(spillArg, '--spill')
const [programData] = PublicKey.findProgramAddressSync([program.toBuffer()], LOADER)
await cycle([new TransactionInstruction({
    programId: LOADER,
    keys: [
        { pubkey: programData, isSigner: false, isWritable: true },
        { pubkey: program, isSigner: false, isWritable: true },
        { pubkey: buffer, isSigner: false, isWritable: true },
        { pubkey: spill, isSigner: false, isWritable: true },
        { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
        { pubkey: SYSVAR_CLOCK_PUBKEY, isSigner: false, isWritable: false },
        { pubkey: vault0, isSigner: true, isWritable: false },
    ],
    data: Buffer.from([3, 0, 0, 0]),   // UpgradeableLoaderInstruction::Upgrade
})], `the upgrade of ${program.toBase58()} from the buffer ${buffer.toBase58()}, spill ${spill.toBase58()}`)
