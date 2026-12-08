/**
 * One way to build, send and confirm a transaction — used by every panel
 * (trade, launch, claim, burn, star).
 *
 *   BUILD — a version-0 `VersionedTransaction` (the mobile wallet adapter
 *   refuses an unsigned legacy transaction and ignores `signers`), with
 *   our own blockhash (one `getLatestBlockhash`), extra signers (the
 *   launch's mint keypair) signed IN THE APP — after the wallet wherever
 *   the wallet can sign without sending (SEND) — and `SetComputeUnitLimit`
 *   set from a simulation (without it the runtime reserves 200,000 CU per
 *   instruction and the per-account ceiling collapses). The finished
 *   message — that limit in it — is simulated once more before the wallet
 *   is asked; an error there stops the transaction, and nothing is signed.
 *
 *   THE SIMULATION GUARD — the recording, the touch, the registration,
 *   the claims and the rebate ride inside the user's transaction as
 *   OPTIONAL instructions: none of them may ever block a trade in an
 *   app nobody updates. The transaction is simulated first; when the
 *   simulation fails AT one of those instructions with a program error,
 *   that instruction (with what depends on it) is stripped and the
 *   transaction rebuilt. A program error at an instruction that is NOT
 *   optional is the transaction's own failure: reported, nothing sent.
 *   Any other failure — one no instruction is named for, or one that is
 *   no program error — may be a rider's (its program not there, its
 *   rent, its compute), so the transaction is simulated once more
 *   without any rider and goes out bare when that is clean; otherwise
 *   the first failure is reported and nothing is sent. Per transaction,
 *   never remembered. The status line names what was left out. ONE
 *   endpoint's simulation decides this: an endpoint that lies or lags
 *   can take the recording off the trades of everyone who reads through
 *   it (two honest endpoints can stand ten seconds apart, so their
 *   simulations differ too). The recording has other feeders (every
 *   trade through another endpoint, `scripts/record-hour.mjs`, anyone's
 *   `record_price`).
 *
 *   SEND — through the WALLET, not through our endpoint: the Wallet
 *   Standard `solana:signAndSendTransaction` feature with the chain
 *   named EXPLICITLY (never inferred from the URL), so the wallet
 *   broadcasts through its own node. Signer-only wallets
 *   (`solana:signTransaction`, Ledger, legacy adapters) sign and the app
 *   sends the raw transaction through the endpoint list. The returned
 *   signature is normalised (base58 or base64 bytes).
 *
 *   CONFIRM — our own polling of `getSignatureStatuses`: success only on
 *   `confirmed`/`finalized` with `err === null`; failure on `err`;
 *   "expired" only when TWO endpoints call the blockhash invalid
 *   (`isBlockhashValid`) and neither knows the signature; never a second
 *   transaction and never a second signature asked for; the signature is
 *   reported while uncertain, so the user can look it up instead of
 *   paying twice.
 *
 *   SEND AGAIN — where the APP broadcast (a wallet that only signs, the
 *   Mobile Wallet Adapter on Android always, the fallback from Jito),
 *   the SAME signed bytes go out again every `RESEND_EVERY_MS` while the
 *   confirmation has no word of them, until the verdict. The same bytes
 *   can execute once only, however often they are sent. Each send asks
 *   the node for no retries of its own (`maxRetries: 0`): the app
 *   repeats, and stops when it has its verdict. The app's first send
 *   asks for the node's preflight, endpoint after endpoint until one
 *   takes the bytes; the repeats go to every endpoint without it —
 *   unless an endpoint has refused the bytes: then the repeats ask for
 *   it too, and what a node has refused is not pushed past it. Jito's
 *   block engine takes the bytes without a preflight. Nothing is
 *   repeated that a wallet broadcast, and nothing that Jito took (those
 *   bytes stay out of the public mempool).
 */
import { ComputeBudgetProgram, Connection, PublicKey, SendTransactionError, SystemProgram, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import type { AddressLookupTableAccount, Keypair, SimulatedTransactionResponse, TransactionInstruction } from '@solana/web3.js'
import bs58 from 'bs58'
import { connection } from './constants.ts'
import { WALLET_CHAIN, askEndpoint, connectionFor, orderedEndpoints, sendTransactionTo, timeoutSignal, twoEndpoints, type Endpoint, type SendAnswer } from './rpc.ts'
import { lookupTables as lookupTablesOf } from './lookup.ts'

/** The packet limit the network enforces, signatures included. */
export const TX_SIZE_LIMIT = 1232
/** The most the runtime allows one transaction. */
export const MAX_COMPUTE_UNITS = 1_400_000
/** What a simulation's consumption is padded by, and the floor under it. */
const COMPUTE_MARGIN = 1.15
const COMPUTE_FLOOR = 50_000

type OptionalKind = 'record' | 'touch' | 'register' | 'openChunk' | 'claim' | 'creationClaim' | 'lpClaim' | 'rewardAccount' | 'reward'

/** One instruction the guard may strip, by its position in `instructions`. */
export type Optional = {
    index: number
    kind: OptionalKind
    /** Positions that must go with it (a `touch` with its `register`, a `register` with its `openChunk`). */
    dependents?: number[]
    /**
     * The position this one exists FOR: the trader's NIPPIN account
     * creation is there for the reward alone, so when the reward is
     * stripped — for size, or by a simulation — the creation goes with it
     * and the trader is not charged rent for nothing.
     */
    onlyFor?: number
}

export type TxErrorKind =
    | 'noEndpoint'        // nothing answers; the RPC field is the fix
    | 'sendRefused'       // every endpoint asked ANSWERED the send with a refusal of its own; nothing was sent, and the answer says why
    | 'simulationFailed'  // the transaction would fail; nothing was sent
    | 'tooLarge'          // over 1,232 bytes
    | 'rejected'          // the wallet declined
    | 'walletUnsupported' // the wallet cannot sign this chain or kind
    | 'walletTampered'    // the wallet returned another transaction than it was handed; nothing was sent
    | 'walletFailed'      // the wallet neither signed nor declined — threw, or returned nothing the app can send; nothing was sent
    | 'failed'            // landed with an error
    | 'expired'           // the blockhash is past and no endpoint saw it
    | 'unknown'           // sent, not confirmed within the wait: look it up

export class TxError extends Error {
    kind: TxErrorKind
    signature: string | null
    /** The program's custom error code, when the failure was one. */
    code: number | null
    /** Which instruction failed (position in the caller's list), when known. */
    instruction: number | null
    /** The program that instruction called (base58), when known — custom codes are only meaningful per program. */
    program: string | null
    logs: string[] | null
    /** With `walletTampered`: what the wallet's answer differed in (`walletEdits`), for the sentence the panel adds. */
    edit: WalletRefusal | null
    constructor(kind: TxErrorKind, message: string, extra: Partial<Pick<TxError, 'signature' | 'code' | 'instruction' | 'program' | 'logs' | 'edit'>> = {}) {
        super(message)
        this.name = 'TxError'
        this.kind = kind
        this.signature = extra.signature ?? null
        this.code = extra.code ?? null
        this.instruction = extra.instruction ?? null
        this.program = extra.program ?? null
        this.logs = extra.logs ?? null
        this.edit = extra.edit ?? null
    }
}

export type BuiltTx = {
    tx: VersionedTransaction
    blockhash: string
    lastValidBlockHeight: number
    /** The optional instructions the guard took out, in the caller's numbering. */
    stripped: Optional[]
    /** Compute units the simulation consumed that the limit was set from (the whole budget when it named none) — the floor under a limit of the wallet's own (`walletEdits`). */
    unitsConsumed: number
    /** The instructions actually in the transaction (after stripping), without the compute-budget prefix. */
    instructions: TransactionInstruction[]
    /** Serialized size in bytes, signatures included. */
    size: number
    /** The lookup tables the message was compiled with (`sameMessage` reads a wallet's re-compiled message with them). */
    tables: AddressLookupTableAccount[]
}

/** What `simulateTransaction` said about one instruction. */
type SimFailure = { index: number; custom: number | null; raw: unknown; logs: string[] }

/** Reads `InstructionError: [index, {Custom: n} | "…"]` out of a simulation result. */
export function instructionFailure(res: SimulatedTransactionResponse): SimFailure | null {
    const err = res.err as unknown
    if (!err || typeof err !== 'object') return null
    const ie = (err as { InstructionError?: unknown }).InstructionError
    if (!Array.isArray(ie) || ie.length !== 2 || typeof ie[0] !== 'number') return null
    const detail = ie[1] as unknown
    const custom = detail && typeof detail === 'object' && typeof (detail as { Custom?: unknown }).Custom === 'number'
        ? (detail as { Custom: number }).Custom : null
    return { index: ie[0], custom, raw: detail, logs: res.logs ?? [] }
}

const compile = (
    payer: PublicKey, blockhash: string, computeUnits: number, instructions: TransactionInstruction[], tables: AddressLookupTableAccount[],
) => new VersionedTransaction(new TransactionMessage({
    payerKey: payer,
    recentBlockhash: blockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnits }), ...instructions],
}).compileToV0Message(tables))

async function simulate(conn: Connection, tx: VersionedTransaction): Promise<SimulatedTransactionResponse> {
    const r = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' })
    return r.value
}

/**
 * Builds the transaction: blockhash, simulation guard, compute limit,
 * size check, one more simulation of the finished message, extra
 * signers. Throws a `TxError` and sends nothing when the transaction
 * would fail where it must not.
 */
export async function buildTx(opts: {
    payer: PublicKey
    instructions: TransactionInstruction[]
    optional?: Optional[]
    extraSigners?: Keypair[]
    lookupTables?: AddressLookupTableAccount[]
    conn?: Connection
}): Promise<BuiltTx> {
    const conn = opts.conn ?? (connection as Connection)
    const tables = opts.lookupTables ?? []
    let blockhash: string, lastValidBlockHeight: number
    try {
        ({ blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed'))
    } catch (e) {
        throw new TxError('noEndpoint', `No endpoint answered getLatestBlockhash: ${(e as Error)?.message ?? e}`)
    }

    // the caller's numbering is kept; `keep` says which positions are still in
    const keep = opts.instructions.map(() => true)
    const stripped: Optional[] = []
    const optional = opts.optional ?? []
    let units: number | null = 0
    // A size strip never counts against the repairs, and a loop that ends
    // without a clean simulation refuses — nothing is sent that did not
    // simulate.
    let clean = false
    let repairs = 0
    // One optional instruction out, with what must go with it (`dependents`)
    // and what was there for it alone (`onlyFor`).
    const strip = (victim: Optional) => {
        const gone: number[] = []
        for (const i of [victim.index, ...(victim.dependents ?? [])]) {
            if (keep[i]) {
                keep[i] = false
                const o = optional.find(x => x.index === i) ?? { index: i, kind: victim.kind }
                stripped.push(o)
                gone.push(i)
            }
        }
        for (const o of optional) {
            if (o.onlyFor !== undefined && gone.includes(o.onlyFor) && keep[o.index]) {
                keep[o.index] = false
                stripped.push(o)
            }
        }
    }
    for (let pass = 0; pass < optional.length + 6; pass++) {
        const live = opts.instructions.filter((_, i) => keep[i])
        const liveIndex = opts.instructions.map((_, i) => i).filter(i => keep[i])   // position in `live` → caller's index
        const probe = compile(opts.payer, blockhash, MAX_COMPUTE_UNITS, live, tables)
        // The size first: an optional instruction that does not fit is
        // left out, the last one first.
        const size = serializedSize(probe)
        if (size === null || size > TX_SIZE_LIMIT) {
            const candidates = optional.filter(o => keep[o.index]).sort((a, b) => b.index - a.index)
            if (candidates.length === 0) throw new TxError('tooLarge', `The transaction is ${size ?? 'over'} bytes; the limit is ${TX_SIZE_LIMIT}`)
            const victim = candidates[0]
            strip(victim)
            continue
        }
        let sim: SimulatedTransactionResponse
        try {
            sim = await simulate(conn, probe)
        } catch (e) {
            throw new TxError('noEndpoint', `The simulation could not run: ${(e as Error)?.message ?? e}`)
        }
        if (!sim.err) {
            units = sim.unitsConsumed ?? null
            clean = true
            break
        }
        const f = instructionFailure(sim)
        // index 0 of the compiled message is the compute-budget instruction
        const callerIndex = f && f.index >= 1 && f.index - 1 < liveIndex.length ? liveIndex[f.index - 1] : null
        const opt = callerIndex === null ? null : optional.find(o => o.index === callerIndex && keep[o.index])
        const program = callerIndex === null ? null : opts.instructions[callerIndex]?.programId.toBase58() ?? null
        if (!f || callerIndex === null || !opt || f.custom === null) {
            const failure = new TxError('simulationFailed', describeSimError(sim), { code: f?.custom ?? null, instruction: callerIndex, program, logs: sim.logs ?? null })
            // A program error at an instruction that is not optional is the transaction's own. Anything else may be a
            // rider's — its program not there, its rent, its compute — and no rider may block what it rides on: one
            // more simulation without any of them, and the transaction goes out bare when that one is clean.
            const riders = optional.filter(o => keep[o.index])
            const own = f !== null && callerIndex !== null && !opt && f.custom !== null
            if (own || riders.length === 0) throw failure
            const gone = new Set<number>()
            for (const o of riders) { gone.add(o.index); for (const d of o.dependents ?? []) gone.add(d) }
            const bare = opts.instructions.filter((_, i) => keep[i] && !gone.has(i))
            if (bare.length === 0) throw failure
            let bareSim: SimulatedTransactionResponse
            try { bareSim = await simulate(conn, compile(opts.payer, blockhash, MAX_COMPUTE_UNITS, bare, tables)) } catch { throw failure }
            if (bareSim.err) throw failure
            for (const o of riders) strip(o)
            units = bareSim.unitsConsumed ?? null
            clean = true
            break
        }
        // An optional instruction failed with a program error: the endpoint's word is taken. Accepted: an endpoint
        // that reports a failure which is none takes a RIDER off a trade (a claim into the vault, the recording, the
        // rebate, the registry's touch) — never the trade or its fee, which are not optional. Strip it, and what depends
        // on it.
        strip(opt)
        if (++repairs >= 6) throw new TxError('simulationFailed', 'The transaction kept failing after five repairs and failed once more', { logs: sim.logs ?? null })
    }
    if (!clean) throw new TxError('simulationFailed', 'The transaction could not be made to fit and simulate clean; nothing was sent')

    const live = opts.instructions.filter((_, i) => keep[i])
    // A simulation that names no consumption gets the whole budget: a limit guessed too low fails on the chain, fee paid.
    const limit = units === null ? MAX_COMPUTE_UNITS : Math.min(MAX_COMPUTE_UNITS, Math.max(COMPUTE_FLOOR, Math.ceil(units * COMPUTE_MARGIN) + 20_000))
    const tx = compile(opts.payer, blockhash, limit, live, tables)
    const size = serializedSize(tx)
    if (size === null || size > TX_SIZE_LIMIT) throw new TxError('tooLarge', `The transaction is ${size ?? 'over'} bytes; the limit is ${TX_SIZE_LIMIT}`)
    // The finished message — that limit in it — once more, before the wallet is asked: the simulations above ran under the
    // whole budget, this one runs under the limit the transaction carries. An error here stops the transaction; nothing
    // is stripped any more, and nothing is signed.
    let last: SimulatedTransactionResponse
    try {
        last = await simulate(conn, tx)
    } catch (e) {
        throw new TxError('noEndpoint', `The simulation could not run: ${(e as Error)?.message ?? e}`)
    }
    if (last.err) {
        const f = instructionFailure(last)
        const liveIndex = opts.instructions.map((_, i) => i).filter(i => keep[i])
        const callerIndex = f && f.index >= 1 && f.index - 1 < liveIndex.length ? liveIndex[f.index - 1] : null
        const program = callerIndex === null ? null : opts.instructions[callerIndex]?.programId.toBase58() ?? null
        throw new TxError('simulationFailed', describeSimError(last), { code: f?.custom ?? null, instruction: callerIndex, program, logs: last.logs ?? null })
    }
    if (opts.extraSigners?.length) tx.sign(opts.extraSigners)
    return { tx, blockhash, lastValidBlockHeight, stripped, unitsConsumed: units ?? MAX_COMPUTE_UNITS, instructions: live, size, tables }
}

/** The serialized size, or null when the message does not even fit the packet buffer. */
function serializedSize(tx: VersionedTransaction): number | null {
    try { return tx.serialize().length } catch { return null }
}

function describeSimError(sim: SimulatedTransactionResponse): string {
    const f = instructionFailure(sim)
    const tail = (sim.logs ?? []).filter(l => /Error|failed|error/i.test(l)).slice(-2).join(' | ')
    if (f) return `Instruction ${f.index} failed${f.custom !== null ? ` with custom program error 0x${f.custom.toString(16)}` : ''}${tail ? `: ${tail}` : ''}`
    return `Simulation failed: ${JSON.stringify(sim.err)}${tail ? `: ${tail}` : ''}`
}

// ---------------------------------------------------------------------------
// Sending through the wallet
// ---------------------------------------------------------------------------

/**
 * Lighthouse — the assertion program Phantom appends to a transaction as its guard against simulation spoofing
 * (docs.phantom.com, "Transaction Validation": "it may be augmented with Lighthouse assertion instructions before being
 * submitted to the network … the transaction onchain will be different from what you originally submitted"). An
 * assertion reads state and fails the transaction when it does not match; it moves nothing and signs nothing.
 *
 * Only the ASSERTION instructions are accepted. Lighthouse's instruction enum is Borsh-encoded, one byte of variant
 * index first: 0 `MemoryWrite` and 1 `MemoryClose` write a memory account at the payer's expense (rent), 2 and above
 * are the assertions (`AssertAccountData` … `AssertBubblegumTreeConfigAccount`). What Phantom was seen to append to this
 * app's transactions on mainnet: variant 6 on the payer and variant 10 on the token accounts the trade moves, AFTER the
 * app's instructions. A memory write is nothing a guard appended at signing needs, so it is refused with everything else
 * that is not an assertion.
 */
export const LIGHTHOUSE_PROGRAM = new PublicKey('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95')
const LIGHTHOUSE_FIRST_ASSERTION = 2   // variant indices below this are the memory instructions
function isLighthouseAssertion(ix: TransactionInstruction): boolean {
    return ix.programId.equals(LIGHTHOUSE_PROGRAM) && ix.data.length >= 1 && ix.data[0] >= LIGHTHOUSE_FIRST_ASSERTION
}

/**
 * A priority fee of the wallet's own — one `SetComputeUnitPrice` of the compute-budget program (variant byte 3, a u64 of
 * micro-lamports per compute unit, no accounts). Phantom adds one to a transaction it is handed without a signature and
 * without a price (docs.phantom.com, "Solana priority fees": applied to transactions an app hands over, on
 * `signTransaction` as on `signAndSendTransaction`; seen on mainnet on trades it sent for this app, behind the app's own
 * compute-unit limit, which it left as it was). The app sets no price, so the wallet's is accepted — up to
 * `MAX_WALLET_PRIORITY_FEE_LAMPORTS` for the whole transaction, the price times the limit the transaction carries.
 *
 * A compute-unit limit of the wallet's own, in the place of the app's — Solflare puts one there (1.5 times what its own
 * simulation used) and the OKX extension (4 times), seen on mainnet on trades of this app, each with a price of its own
 * as well. It is accepted when it is not below what the app's simulation consumed (`BuiltTx.unitsConsumed`: under that
 * the transaction runs out of compute on the chain, fee paid) and not above the network's `MAX_COMPUTE_UNITS`.
 */
export const MAX_WALLET_PRIORITY_FEE_LAMPORTS = 10_000_000   // 0.01 SOL
const isBudget = (ix: TransactionInstruction) => ix.programId.equals(ComputeBudgetProgram.programId)
const isPrice = (ix: TransactionInstruction) => isBudget(ix) && ix.keys.length === 0 && ix.data.length === 9 && ix.data[0] === 3
/**
 * An instruction's data as a DataView — how its numbers are read here, never through `Buffer`'s own readers: the Buffer
 * of the browser bundle has no 64-bit read (`readBigUInt64LE` is not a function there, and the check would end in
 * "unreadable" for every wallet that adds a price), while a DataView reads the same in a browser and in Node.
 */
const dataOf = (ix: TransactionInstruction) => new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength)
/** A compute-unit limit (`SetComputeUnitLimit`, variant byte 2, a u32, no accounts). */
const isLimit = (ix: TransactionInstruction) => isBudget(ix) && ix.keys.length === 0 && ix.data.length === 5 && ix.data[0] === 2
/** The compute-unit limit a list of instructions sets; the runtime's most when it sets none. */
const limitOf = (ixs: TransactionInstruction[]): number => {
    const ix = ixs.find(x => isBudget(x) && x.data.length === 5 && x.data[0] === 2)
    return ix ? dataOf(ix).getUint32(1, true) : MAX_COMPUTE_UNITS
}
/** What a price costs over a limit, in lamports, rounded up — the chain's own arithmetic. */
export const priorityFeeLamports = (microLamportsPerUnit: bigint, units: number): bigint => (microLamportsPerUnit * BigInt(units) + 999_999n) / 1_000_000n

/** Why a wallet's answer is not the transaction it was handed — what the panel's sentence names (`lib/useTx.ts`). */
export type WalletRefusal =
    | { what: 'priorityFee'; lamports: number }   // a priority fee above the cap was added
    | { what: 'computeBudget' }                   // the compute budget changed past what is accepted: a second price, a second limit, a limit below the app's measured consumption or above the network's most, anything else
    | { what: 'program'; program: string }        // an instruction of another program was added
    | { what: 'ownChanged' }                      // an instruction of the app is changed or missing
    | { what: 'signers' }                         // another payer, another blockhash, a signer added
    | { what: 'tooLarge' }                        // past the packet limit
    | { what: 'unreadable' }                      // not a transaction, or its message cannot be read with the tables
export type WalletEdit = { ok: true } | ({ ok: false } & WalletRefusal)

/**
 * Is `signed` the transaction `built`, signed — and if not, in what does it differ? It is when it carries the message of
 * `built` byte for byte, or when, with what a wallet may ADD taken out, exactly what the app built remains: every
 * instruction, in order, with its program, its accounts and their flags, its data, under the same payer and blockhash,
 * with no signer added. What a wallet may add:
 *
 *   - Lighthouse ASSERTIONS, any number, anywhere — none signed by anyone but the payer;
 *   - ONE priority fee (`SetComputeUnitPrice`), where the app set none, costing no more than
 *     `MAX_WALLET_PRIORITY_FEE_LAMPORTS` over the limit the transaction carries.
 *
 * And what a wallet may REPLACE: the app's compute-unit limit, by ONE of its own in the same place, not below `consumed`
 * — what the app's simulation consumed — and not above `MAX_COMPUTE_UNITS`. Without `consumed` no other limit than the
 * app's is accepted.
 *
 * Anything else is refused, and the answer says which: a second price, a second limit, a limit below the app's measured
 * consumption or any other change to the compute budget (`computeBudget`), an instruction of another program — a
 * Lighthouse memory write among them — (`program`), an instruction of the app changed or missing (`ownChanged`), another
 * payer or blockhash or a signer added (`signers`), a transaction past the packet limit (`tooLarge`), bytes that cannot
 * be read (`unreadable`). `tables` are the lookup tables the message was compiled with (a wallet re-compiles against the
 * same ones); without them a message that uses a table cannot be read and is refused.
 */
export function walletEdits(signed: Uint8Array, built: VersionedTransaction, tables: AddressLookupTableAccount[] = [], consumed?: number): WalletEdit {
    // the packet limit as a RULE of the check, not an accident of web3.js's serializer — a wallet's answer whose MESSAGE
    // fits the 1,232-byte buffer while the transaction (two signatures on a launch) does not is refused
    if (signed.length > TX_SIZE_LIMIT) return { ok: false, what: 'tooLarge' }
    try {
        const theirs = VersionedTransaction.deserialize(signed)
        if (Buffer.from(theirs.message.serialize()).equals(Buffer.from(built.message.serialize()))) return { ok: true }
        if (theirs.message.header.numRequiredSignatures !== built.message.header.numRequiredSignatures) return { ok: false, what: 'signers' }
        const ours = TransactionMessage.decompile(built.message, { addressLookupTableAccounts: tables })
        const others = TransactionMessage.decompile(theirs.message, { addressLookupTableAccounts: tables })
        if (!others.payerKey.equals(ours.payerKey) || others.recentBlockhash !== ours.recentBlockhash) return { ok: false, what: 'signers' }
        const same = (a: TransactionInstruction, b: TransactionInstruction) => a.programId.equals(b.programId) && Buffer.from(a.data).equals(Buffer.from(b.data))
            && a.keys.length === b.keys.length && a.keys.every((k, i) => k.pubkey.equals(b.keys[i].pubkey) && k.isSigner === b.keys[i].isSigner && k.isWritable === b.keys[i].isWritable)
        // a price is the wallet's to add only where the app set none: one of the app's own is an instruction like any other
        const prices = ours.instructions.some(isPrice) ? [] : others.instructions.filter(isPrice)
        const guards = others.instructions.filter(isLighthouseAssertion)
        const rest = others.instructions.filter(ix => !isLighthouseAssertion(ix) && !prices.includes(ix))   // a Lighthouse memory write stays here and is named as added
        // a limit of the wallet's own stands for the app's when it is one limit for one, within the two bounds
        const replaces = (mine: TransactionInstruction, other: TransactionInstruction) => {
            if (consumed === undefined || !isLimit(mine) || !isLimit(other)) return false
            const units = dataOf(other).getUint32(1, true)
            return units >= consumed && units <= MAX_COMPUTE_UNITS
        }
        const fits = (mine: TransactionInstruction, other: TransactionInstruction) => same(mine, other) || replaces(mine, other)
        // the compute budget is the app's: its limit as set or one of the wallet's in its place, nothing beside it but a single price
        const ourBudget = ours.instructions.filter(isBudget), theirBudget = rest.filter(isBudget)
        if (prices.length > 1 || ourBudget.length !== theirBudget.length || !ourBudget.every((ix, i) => fits(ix, theirBudget[i]))) return { ok: false, what: 'computeBudget' }
        // every instruction of the app, in its order; what stands among them and is none of them was added
        let next = 0
        const added: TransactionInstruction[] = []
        for (const ix of rest) { if (next < ours.instructions.length && fits(ours.instructions[next], ix)) next++; else added.push(ix) }
        if (next < ours.instructions.length) return { ok: false, what: 'ownChanged' }
        if (added.length > 0) return { ok: false, what: 'program', program: added[0].programId.toBase58() }
        if (!guards.every(g => g.keys.every(k => !k.isSigner || k.pubkey.equals(ours.payerKey)))) return { ok: false, what: 'signers' }
        if (prices.length === 1) {
            const fee = priorityFeeLamports(dataOf(prices[0]).getBigUint64(1, true), limitOf(rest))   // the limit the transaction carries: the wallet's where it put its own
            // (a figure past what a number holds exactly is drawn as the largest that is one: it is far over the cap either way)
            if (fee > BigInt(MAX_WALLET_PRIORITY_FEE_LAMPORTS)) return { ok: false, what: 'priorityFee', lamports: Number(fee > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : fee) }
        }
        return { ok: true }
    } catch { return { ok: false, what: 'unreadable' } }
}

/** `walletEdits` as a yes or no. */
export function sameMessage(signed: Uint8Array, built: VersionedTransaction, tables: AddressLookupTableAccount[] = []): boolean {
    return walletEdits(signed, built, tables).ok
}

/** The slice of the wallet adapter this module needs; the real one comes from `useWallet().wallet.adapter`. */
export type AdapterLike = {
    publicKey: PublicKey | null
    standard?: boolean
    wallet?: {
        accounts: readonly { address: string; chains: readonly string[]; features: readonly string[] }[]
        features: Record<string, unknown>
    }
    signTransaction?: <T extends VersionedTransaction>(tx: T) => Promise<T>
    sendTransaction?: (tx: VersionedTransaction, conn: Connection, options?: { skipPreflight?: boolean; preflightCommitment?: string }) => Promise<string>
}

type SignAndSend = {
    signAndSendTransaction(...inputs: { account: unknown; chain: string; transaction: Uint8Array; options?: { preflightCommitment?: string; skipPreflight?: boolean } }[]): Promise<{ signature: Uint8Array }[]>
}
type SignOnly = {
    signTransaction(...inputs: { account: unknown; chain: string; transaction: Uint8Array }[]): Promise<{ signedTransaction: Uint8Array }[]>
}

/** base58 of 64 bytes, from base58, base64 or raw bytes — whatever the wallet returned. */
export function normaliseSignature(sig: string | Uint8Array): string {
    if (typeof sig !== 'string') {
        if (sig.length !== 64) throw new TxError('unknown', `The wallet returned a signature of ${sig.length} bytes`)
        return bs58.encode(sig)
    }
    try {
        const b = bs58.decode(sig)
        if (b.length === 64) return sig
    } catch { /* not base58 */ }
    try {
        const b = Buffer.from(sig, 'base64')
        if (b.length === 64) return bs58.encode(b)
    } catch { /* not base64 */ }
    throw new TxError('unknown', `The wallet returned a signature the app cannot read (${sig.length} chars)`)
}

// the user-decline words only — not "closed": a dropped Mobile Wallet Adapter session ("The wallet session was closed
// before connection."), a WebSocket "in CLOSING or CLOSED state" and "Connection closed" are transport failures. "denied"
// is one of the words (a provider's "Approval Denied").
const DECLINE = /\breject(ed)?\b|declin|cancell?ed|\bdenied\b|not authori[sz]ed?\b/i
/** The decline CODES: the Mobile Wallet Adapter protocol's ERROR_NOT_SIGNED (-3); a provider's EIP-1193 "user rejected" (4001). */
const DECLINE_CODES = new Set([-3, 4001])
/**
 * Did the USER decline? `WalletSignTransactionError` is the WRAPPER every legacy adapter puts around whatever its sign step threw
 * — the Mobile Wallet Adapter wraps "no wallet found", "session dropped", "does not support signing" and the decline alike — so
 * the NAME alone says nothing. The REAL adapter chain (`@solana-mobile/wallet-standard-mobile`, `index.browser.js`: `throw new
 * Error(getErrorMessage(e), { cause: e })`): the protocol error with its code -3 travels at `e.cause`, not at `e.error`. BOTH
 * chains are walked — `.error` (WalletError) and `.cause` (the standard Error cause), to a depth of six — for a decline code
 * first, a decline word second; anything else the wrapper carries is `walletFailed` — "the wallet did not sign … nothing was
 * sent".
 */
export const isRejection = (e: unknown): boolean => {
    let node: unknown = e
    for (let i = 0; node && typeof node === 'object' && i < 6; i++) {
        const code = (node as { code?: unknown }).code
        if (typeof code === 'number' && DECLINE_CODES.has(code)) return true
        const msg = (node as { message?: unknown }).message
        if (typeof msg === 'string' && DECLINE.test(msg)) return true
        node = (node as { error?: unknown }).error ?? (node as { cause?: unknown }).cause
    }
    return typeof e === 'string' && DECLINE.test(e)
}

/**
 * The fee payer's signature of a signed transaction, read out of the
 * bytes themselves. On the routes where the app holds the signed bytes
 * and broadcasts them (a signer-only wallet, Jito, the Jito fallback) the
 * signature is not whatever the endpoint or the block engine ANSWERS — a
 * lying one could name a signature of nothing, the app would poll that
 * for half a minute, both witnesses would call it "expired", the user would
 * send again, and both would land. The signature is a function of the
 * bytes; nobody needs to be asked.
 */
export function signatureOf(signed: Uint8Array): string {
    const sig = VersionedTransaction.deserialize(signed).signatures[0]
    // the bytes are in the app's hands and have not been sent — `walletFailed`, not `unknown`
    if (!sig || sig.length !== 64 || sig.every(b => b === 0)) throw new TxError('walletFailed', 'The signed transaction carries no signature of the payer')
    return bs58.encode(sig)
}

// --- Jito, as an option -------------
//
// Sandwich protection for a trade that wants it: the SIGNED transaction goes
// to Jito's block engine instead of the public mempool, with a tip to one of
// its eight tip accounts in the same transaction. Ordinary sending is the
// default and the fallback — Jito is an external service, and the app must
// work without it. Read off https://docs.jito.wtf/lowlatencytxnsend/:
// endpoint, the eight accounts ("have remained constant"), the 1,000-lamport
// minimum, "1 request per second per IP", no auth key needed, do not put the
// tip account in a lookup table. `bundleOnly=true`: without it Jito ALSO
// forwards the transaction to the leader the ordinary way, and the sandwich
// protection the user asked for is not what he gets; with it the transaction
// lands only through Jito's bundle or not at all. The app's fallback — the
// ordinary way, the status line saying so (`route: 'jito-fallback'`) — is
// taken only when the block engine cannot be reached or refuses the request;
// a bundle that is accepted and never lands simply expires.
export const JITO_SEND_URL = 'https://mainnet.block-engine.jito.wtf/api/v1/transactions?bundleOnly=true'
export const JITO_MIN_TIP_LAMPORTS = 1_000
/**
 * The tip `runTx` adds when Jito is chosen: 0.0001 SOL — a hundred times
 * Jito's minimum, about a cent, the usual order for inclusion outside
 * congestion.
 */
export const JITO_DEFAULT_TIP_LAMPORTS = 100_000
export const JITO_TIP_ACCOUNTS = [
    '96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5', 'HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe',
    'Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY', 'ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49',
    'DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh', 'ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt',
    'DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL', '3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT',
].map(a => new PublicKey(a))

/** The tip, as a plain transfer to one of the eight accounts chosen at random (Jito: "to reduce contention"). */
export function jitoTipIx(payer: PublicKey, lamports: number): TransactionInstruction {
    const tip = Math.max(JITO_MIN_TIP_LAMPORTS, Math.floor(lamports))
    const to = JITO_TIP_ACCOUNTS[Math.floor(Math.random() * JITO_TIP_ACCOUNTS.length)]
    return SystemProgram.transfer({ fromPubkey: payer, toPubkey: to, lamports: tip })
}

/** The instructions with the tip riding last, as its own transfer (Jito: the tip account is not put in a lookup table — it is a static key here). */
export function withJitoTip(payer: PublicKey, instructions: TransactionInstruction[], lamports = JITO_DEFAULT_TIP_LAMPORTS): TransactionInstruction[] {
    return [...instructions, jitoTipIx(payer, lamports)]
}

/**
 * The JSON-RPC codes with which a node says it did NOT take a transaction: its preflight failed it (-32002, the simulation;
 * -32003, a signature that does not verify) or it could not read it (-32602, invalid parameters). Any other error a node
 * answers — "node is behind", an internal error, a relay's "upstream request timeout" — says nothing about the bytes: they
 * may have gone on before the error came back.
 */
export const REFUSAL_CODES: ReadonlySet<number> = new Set([-32002, -32003, -32602])
/**
 * A node whose preflight fails a transaction because the chain has ALREADY PROCESSED it has not refused it: the bytes are
 * out — by another hand than this send's — and "nothing was sent" would invite a second transaction. Read off the
 * simulation's error where the node hands it on (`data.err`), and off the node's words.
 */
const alreadyProcessed = (message: string, data?: unknown): boolean =>
    (data as { err?: unknown } | null | undefined)?.err === 'AlreadyProcessed' || /already (been )?processed/i.test(message)
/**
 * What ONE node's answer to the first send says about the bytes: `taken` — a result; `out` — the node did not take them
 * from this send and says the chain has them already; `refused`, with the node's own words — one of `REFUSAL_CODES`; and
 * `silent` — any other error the node answered: no word about the bytes. (No answer at all — no connection, the timeout,
 * a status that is not 2xx — is not read here: `sendTransactionTo` throws.)
 */
function wordOf(a: SendAnswer): 'taken' | 'out' | 'silent' | { refused: string } {
    if ('result' in a) return 'taken'
    const { code, message, data } = a.error
    if (code === -32002 && alreadyProcessed(message, data)) return 'out'
    if (REFUSAL_CODES.has(code)) return { refused: message.trim() || `JSON-RPC error ${code}` }
    return 'silent'
}

/** How long the block engine is waited on before the bytes go the ordinary way: ten seconds — it answers in well under one, and a blockhash lives about half a minute. */
export const JITO_TIMEOUT_MS = 10_000
let jitoTimeoutMs = JITO_TIMEOUT_MS
/** For the tests: the wait on the block engine, ms. */
export function setJitoTimeoutMs(ms: number) { jitoTimeoutMs = ms }

/**
 * Posts a signed transaction to Jito and reads the answer: `taken` — the block engine has it; `refused` — it ANSWERED
 * that it does not: an HTTP status of the 4xx family (its rate limit answers 429), or a JSON-RPC error with one of
 * `REFUSAL_CODES`. Throws where there is no such answer — no connection, nothing within `JITO_TIMEOUT_MS`, a 5xx, a body
 * the app cannot read, any other error: the bytes may be with the block engine then.
 */
async function sendToJito(signed: Uint8Array): Promise<'taken' | 'refused'> {
    const res = await fetch(JITO_SEND_URL, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'sendTransaction', params: [Buffer.from(signed).toString('base64'), { encoding: 'base64' }] }),
        signal: timeoutSignal(jitoTimeoutMs),
    })
    if (res.status >= 400 && res.status < 500) return 'refused'
    if (!res.ok) throw new Error(`Jito answered HTTP ${res.status}`)
    const body = await res.json() as { result?: string; error?: { code?: unknown; message?: string } }
    if (!body.result) {
        if (typeof body.error?.code === 'number' && REFUSAL_CODES.has(body.error.code)) return 'refused'
        throw new Error(`Jito answered no result: ${body.error?.message ?? 'nothing'}`)
    }
    normaliseSignature(body.result)   // an answer that is no signature is no answer the app can read
    return 'taken'
}

export type SendRoute = 'wallet' | 'endpoint' | 'jito' | 'adapter' | 'jito-fallback' | 'wallet-no-jito' | 'unacknowledged'

/**
 * The program each instruction of a SIGNED message calls, in the message's own order: a wallet that appended Lighthouse
 * guards changed the numbering the chain reports a failure in, so a landed failure is attributed by the signed message,
 * not by the app's list. Null when the message cannot be read with `tables`.
 */
export function signedPrograms(signed: Uint8Array, tables: AddressLookupTableAccount[] = []): string[] | null {
    try {
        const m = TransactionMessage.decompile(VersionedTransaction.deserialize(signed).message, { addressLookupTableAccounts: tables })
        return m.instructions.map(ix => ix.programId.toBase58())
    } catch { return null }
}

/**
 * Signs and sends through the wallet. Order of preference:
 *   1. Wallet Standard `solana:signAndSendTransaction`, chain explicit —
 *      the wallet broadcasts through its own node;
 *   2. Wallet Standard `solana:signTransaction`, then our endpoint;
 *   3. a legacy adapter's `signTransaction`, then our endpoint;
 *   4. a legacy adapter's `sendTransaction` (the mobile adapter), which
 *      broadcasts through the connection it is handed.
 * With `jito` the wallet is asked to SIGN only (2 or 3) and the signed
 * bytes go to Jito first, to our endpoint when Jito does not take them;
 * a wallet that cannot sign without sending falls back to route 1 and
 * the caller is told by the route returned.
 *
 * THE WALLET SIGNS FIRST. A transaction with signers of the app's own
 * (`extraSigners`: the launch's mint) is likewise asked to be SIGNED only
 * (2 or 3), and the wallet is handed it with every signature slot empty;
 * the app's keys sign after the wallet, over the message the wallet
 * returned. Phantom's developer documentation asks for this order
 * ("for multiple signers, have Phantom sign first"). A wallet handed a
 * transaction without a signature may add to it what it adds to any
 * other — Phantom its priority fee and its Lighthouse guards, Solflare
 * and the OKX extension a compute-unit limit of their own as well — and
 * `walletEdits` says what of that the app accepts. Only a wallet that
 * cannot sign without sending (route 1 alone, route 4) is still handed
 * the transaction with the app's signatures in it — it broadcasts the
 * bytes itself, and they must be complete.
 */
export async function sendViaWalletDetailed(
    adapter: AdapterLike, built: BuiltTx, conn: Connection = connection as Connection, opts: { jito?: boolean } = {},
    /** The app's own signers (the launch's mint): they sign AFTER the wallet, over the message it returned, on the routes where the wallet only signs. */
    extraSigners: Keypair[] = [],
    /** Called when a wallet that only signs has handed its answer back, before the app checks and sends it: the wait on the wallet is over. */
    onAnswer?: () => void,
    /** `resend`: sends the same signed bytes again, on the routes where the app itself broadcast them; absent where a wallet or Jito did. */
): Promise<{ signature: string; route: SendRoute; programs?: string[]; resend?: () => Promise<void> }> {
    const pk = adapter.publicKey
    if (!pk) throw new TxError('walletUnsupported', 'No wallet is connected')
    const bytes = built.tx.serialize()
    // What the wallet's answer is held against is a copy made HERE, before the wallet is asked, and the wallet is handed
    // copies of its own: a provider that changes the object it is handed and returns it would otherwise be compared with
    // itself.
    const reference = VersionedTransaction.deserialize(bytes)
    const forWallet = () => VersionedTransaction.deserialize(bytes)
    // The same transaction with every signature slot empty: what a wallet that only SIGNS is handed when the app has
    // signers of its own, so that the wallet signs first (the function's comment).
    const bare = extraSigners.length ? unsignedCopy(bytes) : bytes
    const forSigner = () => VersionedTransaction.deserialize(bare)
    // on the routes where the WALLET only signs, nothing has left the app when it throws or returns bytes the app cannot
    // use — the user must be told "nothing was sent", not "sent but not confirmed"
    let signOnly = false
    const sendRaw = async (answer: Uint8Array): Promise<{ signature: string; route: SendRoute; programs?: string[]; resend?: () => Promise<void> }> => {
        onAnswer?.()
        // A copy of the wallet's answer, made before it is looked at: the check below, every endpoint's send and every
        // repeat read THIS array, seconds apart — a provider that goes on writing into the one it handed back changes
        // nothing that is checked or sent.
        let signed: Uint8Array = Uint8Array.from(answer)
        // The bytes the wallet hands back must be THE transaction that was built — the same message, signed. A wallet
        // (or an extension in its place) that returns another transaction would otherwise be broadcast by the app and
        // reported as the trade the user quoted; the launch's mint signature would not even survive a changed message.
        // Nothing is sent that the app did not build.
        const verdict = walletEdits(signed, reference, built.tables, built.unitsConsumed)
        if (!verdict.ok) {
            const { ok: _refused, ...edit } = verdict
            throw new TxError('walletTampered', `The wallet returned a transaction other than the one it was handed (${edit.what}); nothing was sent`, { edit })
        }
        // The app's own signers (the launch's mint) sign HERE, after the wallet, over the message `walletEdits` has
        // accepted — the wallet's, with what it added (a priority fee, Lighthouse guards) or put in (a limit). A signature made over the
        // message as it was built would be over another message then, and the chain would refuse the transaction at
        // signature verification (it never lands: "expired" after half a minute, every retry the same). UNCONDITIONALLY: the
        // wallet was handed empty slots, and one that returns a slot filled or garbled (nothing it needs: the key is the
        // app's) gets it rewritten — ed25519 is deterministic, the bytes are the right ones either way.
        if (extraSigners.length) {
            const theirs = VersionedTransaction.deserialize(signed)
            theirs.sign(extraSigners); signed = theirs.serialize()
        }
        // the signature is the bytes' own; what the endpoint or the block engine answers is not consulted
        const signature = signatureOf(signed)
        const programs = signedPrograms(signed, built.tables) ?? undefined   // the landed numbering, guards included
        // Jito first, where it was asked for. It takes the bytes: done, and nobody else is handed them. It ANSWERS that it
        // does not (`refused`): the ordinary way, and the bytes are not with it. No answer the app can read (`silent`): the
        // ordinary way as well — and the bytes MAY be with it.
        let jito: 'none' | 'refused' | 'silent' = 'none'
        if (opts.jito) {
            try { if (await sendToJito(signed) === 'taken') return { signature, route: 'jito', programs }; jito = 'refused' } catch { jito = 'silent' }
        }
        // What a party that was handed the bytes says is one of three things:
        //  - it TOOK them (a result): they are out.
        //  - it REFUSED them, in an answer that says so (`REFUSAL_CODES`; Jito: `sendToJito`): it does not have them. The
        //    next endpoint is asked.
        //  - NO WORD: no answer at all — a timeout, a network error, a 5xx, each of which can follow a request the node
        //    had already taken — or an error that is no refusal, or a block engine whose answer could not be read. The
        //    bytes MAY be out. And a node that says the chain has processed them ALREADY has given no word about this
        //    send either: they are out by another hand (the next endpoint is asked all the same).
        // "Nothing was sent" (`sendRefused`, with the last endpoint's own words) is said only when EVERYONE who was handed
        // the bytes refused them. Where anyone gave no word and nobody took them, the signature is known, so the
        // transaction goes on to the confirmation, which ends in whatever verdict it reaches — confirmed, landed and
        // failed, expired, or "sent but not confirmed" — and the panel has the signature to look up.
        //
        // Through the app's shared connection a refusal and no word cannot be told apart: that connection goes on to the
        // next endpoint by itself, so a first endpoint that gave no answer and a second that refused come back as ONE
        // refusal — "Nothing was sent", with the bytes possibly out at the first. The send asks every usable endpoint
        // ITSELF, in the list's order, until one takes the bytes, and keeps what each said. One that gave no ANSWER rests
        // like after any failed request; one that answered — a refusal, or an error that says nothing about the bytes —
        // stays in use: the confirmation that follows needs it as a witness. (A connection handed in is the caller's
        // whole world: it alone is asked, and through web3.js, whose error does not carry the node's code — a refusal is
        // read there only where the error names one, `code`; anything else is no word.)
        let uncertain = jito === 'silent'
        let refusal: string | null = null
        const own = conn === (connection as Connection)
        const ways: Endpoint[] = own ? orderedEndpoints() : []
        // The first send asks for the node's preflight, endpoint after endpoint until one takes the bytes: an endpoint
        // whose preflight fails the transaction refuses it, and when every endpoint refuses, nothing was sent.
        const sendOptions = { skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 0 } as const
        // The SAME bytes, again, to every endpoint the first send could use (`ways`) — what the confirmation calls while it has no word of the
        // signature. An answer to a repeat decides nothing (a node that has the transaction refuses it as already processed,
        // one past the blockhash as too old); the verdict is the confirmation's alone. The repeats go out without the
        // preflight: they are the same bytes — unless an endpoint has refused them: then the repeats ask for it too, and
        // what a node has refused is not pushed past it.
        const resendOptions = { skipPreflight: true, preflightCommitment: 'confirmed', maxRetries: 0 } as const
        const resend = async (): Promise<void> => {
            const all = own ? ways.map(e => connectionFor(e)) : [conn]
            const options = refusal !== null ? sendOptions : resendOptions
            await Promise.all(all.map(c => c.sendRawTransaction(signed, options).then(() => undefined, () => undefined)))
        }
        const sent = { signature, route: (jito === 'none' ? 'endpoint' : 'jito-fallback') as SendRoute, programs, resend }
        if (own) {
            const base64 = Buffer.from(signed).toString('base64')
            for (const e of ways) {
                let asked = false
                const said = await askEndpoint(e, async () => {
                    asked = true
                    return wordOf(await sendTransactionTo(e, base64, sendOptions))   // throws where the node gave no answer
                })
                if (said === null) { if (asked) uncertain = true; continue }           // no answer: the bytes may be out there, and the endpoint rests
                if (said === 'taken') return sent
                if (said === 'out' || said === 'silent') { uncertain = true; continue }   // an answer, and no word about this send: the chain has the bytes already, or an error that is no refusal
                refusal = said.refused
            }
            // nobody was handed the bytes, or Jito alone and it refused them: nothing left the app, and that is not an endpoint's refusal
            if (!uncertain && refusal === null) throw new TxError('noEndpoint', 'No RPC endpoint is available; nothing was sent')
        } else {
            try { await conn.sendRawTransaction(signed, sendOptions); return sent }
            catch (e) {
                const code = (e as { code?: unknown } | null)?.code
                if (e instanceof SendTransactionError && typeof code === 'number' && REFUSAL_CODES.has(code) && !(code === -32002 && alreadyProcessed(refusalWords(e)))) refusal = refusalWords(e)
                else uncertain = true
            }
        }
        if (!uncertain && refusal !== null) throw new TxError('sendRefused', `The endpoints refused the transaction: ${refusal}`)
        return { signature, route: 'unacknowledged', programs, resend }
    }
    try {
        if (adapter.standard && adapter.wallet) {
            const account = adapter.wallet.accounts.find(a => a.address === pk.toBase58())
            const feats = adapter.wallet.features
            if (account && account.chains.includes(WALLET_CHAIN)) {
                const canSign = 'solana:signTransaction' in feats && account.features.includes('solana:signTransaction')
                const canSend = 'solana:signAndSendTransaction' in feats && account.features.includes('solana:signAndSendTransaction')
                if (canSend && !((opts.jito || extraSigners.length > 0) && canSign)) {
                    const [out] = await (feats['solana:signAndSendTransaction'] as SignAndSend).signAndSendTransaction({
                        account, chain: WALLET_CHAIN, transaction: Uint8Array.from(bytes), options: { preflightCommitment: 'confirmed' },
                    })
                    // Jito asked for but this wallet cannot sign without sending: the tip rides in the transaction
                    // anyway, so the status line must say the ordinary way was taken
                    return { signature: normaliseSignature(out.signature), route: opts.jito ? 'wallet-no-jito' : 'wallet' }
                }
                if (canSign) {
                    signOnly = true
                    const outs = await (feats['solana:signTransaction'] as SignOnly).signTransaction({ account, chain: WALLET_CHAIN, transaction: Uint8Array.from(bare) })
                    const signed = Array.isArray(outs) ? outs[0]?.signedTransaction : undefined
                    if (!(signed instanceof Uint8Array)) throw new TxError('walletFailed', `The wallet returned no signed transaction (${Array.isArray(outs) ? outs.length + ' item(s)' : typeof outs}); nothing was sent`)
                    return sendRaw(signed)
                }
            } else if (account) {
                throw new TxError('walletUnsupported', `The wallet account does not support ${WALLET_CHAIN}`)
            }
        }
        if (adapter.signTransaction) {
            signOnly = true
            const signed = await adapter.signTransaction(forSigner())
            if (!signed || typeof (signed as { serialize?: unknown }).serialize !== 'function') throw new TxError('walletFailed', `The wallet returned no transaction (${signed === undefined ? 'undefined' : typeof signed}); nothing was sent`)
            return sendRaw(signed.serialize())
        }
        if (adapter.sendTransaction) {
            const sig = await adapter.sendTransaction(forWallet(), conn, { skipPreflight: false, preflightCommitment: 'confirmed' })
            return { signature: normaliseSignature(sig), route: opts.jito ? 'wallet-no-jito' : 'adapter' }
        }
        throw new TxError('walletUnsupported', 'The wallet can neither sign nor send a transaction')
    } catch (e) {
        if (e instanceof TxError) throw e
        if (isRejection(e)) throw new TxError('rejected', 'The wallet declined the transaction')
        // a wallet that only SIGNS has sent nothing when it throws; a wallet that broadcasts itself may have — `unknown` stays for it
        if (signOnly) throw new TxError('walletFailed', `The wallet did not sign: ${(e as Error)?.message ?? e}; nothing was sent`)
        throw new TxError('unknown', `The wallet did not send: ${(e as Error)?.message ?? e}`)
    }
}

/** The transaction with every signature slot empty (64 zero bytes each): the message is untouched. */
function unsignedCopy(bytes: Uint8Array): Uint8Array {
    const v = VersionedTransaction.deserialize(bytes)
    v.signatures = v.signatures.map(() => new Uint8Array(64))
    return v.serialize()
}

/**
 * The endpoint's own words in a refusal. web3.js wraps them — "Transaction … resulted in an error.", the words, and "Catch the
 * `SendTransactionError` and call `getLogs()` on it for full details.".
 */
function refusalWords(e: unknown): string {
    const own = (e as { transactionError?: { message?: unknown } })?.transactionError?.message
    return typeof own === 'string' && own.trim() ? own.trim() : String((e as Error)?.message ?? e)
}

// ---------------------------------------------------------------------------
// Confirmation
// ---------------------------------------------------------------------------

type ConfirmStatus =
    | { state: 'pending'; signature: string; seconds: number }
    | { state: 'confirmed'; signature: string; slot: number }

/** How long a sent transaction is waited on before the panel says "sent but not confirmed": 90 s — past a blockhash's life of about half a minute (150 blocks). */
export const CONFIRM_MAX_SECONDS = 90
/** The pause between two status polls. */
export const CONFIRM_INTERVAL_MS = 1_500
/** The pause between two sends of the same signed bytes while the confirmation has no word of them. */
export const RESEND_EVERY_MS = 4_500

/**
 * Waits for the signature with `getSignatureStatuses`, polling every
 * 1.5 s for up to `maxSeconds`. Resolves with the slot on
 * `confirmed`/`finalized` and `err === null`. Throws `failed` with the
 * program's error when the transaction landed and failed; `expired` when
 * two endpoints are past `lastValidBlockHeight` and neither knows the
 * signature; `unknown` (with the signature) when the wait runs out.
 */
export async function confirmSignature(
    signature: string, lastValidBlockHeight: number,
    opts: {
        conn?: Connection; maxSeconds?: number; onStatus?: (s: ConfirmStatus) => void
        /** The two single-endpoint connections the expiry check asks; by default the first two of the list. */
        witnesses?: Connection[]
        /** The poll interval, ms (tests shorten it). */
        intervalMs?: number
        /**
         * The transaction's blockhash. When given, each witness judges the
         * expiry with its OWN `isBlockhashValid` instead of comparing its
         * height with `lastValidBlockHeight` — a figure the primary endpoint
         * supplied at build time, which a lying endpoint (the user's own
         * field, or a bad entry in the list) could set low to make the app
         * say "expired" while the transaction lands, inviting a second send.
         * The height comparison stays as the fallback when no blockhash is
         * passed (`runTx` always passes it).
         */
        blockhash?: string
        /**
         * Sends the same signed bytes again — given where the app itself broadcast them. Called every `resendEveryMs`
         * (by default RESEND_EVERY_MS) for as long as the endpoint asked has NO word of the signature: not once it
         * reports it at any commitment, and not after a verdict. One repeat at a time; what a repeat answers, or that
         * it failed, changes nothing here.
         */
        resend?: () => Promise<unknown>
        resendEveryMs?: number
    } = {},
): Promise<{ slot: number }> {
    const conn = opts.conn ?? (connection as Connection)
    const maxSeconds = opts.maxSeconds ?? CONFIRM_MAX_SECONDS
    const intervalMs = opts.intervalMs ?? CONFIRM_INTERVAL_MS
    const started = Date.now()
    let polls = 0
    const resendEveryMs = opts.resendEveryMs ?? RESEND_EVERY_MS
    let lastSent = started, repeating = false
    type Status = { slot: number; err: unknown; confirmationStatus?: string | null }
    // a FAILURE is final at the commitment a success is — an error at "processed" can sit on a block that is abandoned, and the
    // transaction then lands without it
    const isFinal = (s: Status) => s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized'
    const witnesses = opts.witnesses ?? twoEndpoints().map(e => connectionFor(e))
    /**
     * A final verdict — "landed" or "landed and failed" — is believed only
     * when a SECOND endpoint sees the same. The expiry needs two witnesses;
     * the verdict does too. With one endpoint only the one answer must
     * suffice, as the simulation guard does. The witness is the second of
     * the list — the primary is the first.
     */
    const agreed = async (s: Status): Promise<'agree' | 'disagree' | 'unknown'> => {
        const others = witnesses.slice(1)
        if (others.length === 0) return 'agree'
        let answered = false
        for (const w of others) {
            let o: Status | null = null
            try { o = ((await w.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0] ?? null) as Status | null } catch { continue }
            answered = true
            if (!o || !isFinal(o)) continue
            return Boolean(o.err) === Boolean(s.err) ? 'agree' : 'disagree'
        }
        // a witness that has not seen it yet is asked again next poll; one that cannot be reached at all leaves the one answer to do
        return answered ? 'unknown' : 'agree'
    }
    let disagreements = 0
    while (Date.now() - started < maxSeconds * 1000) {
        let status: Status | null = null
        try {
            const r = await conn.getSignatureStatuses([signature], { searchTransactionHistory: polls % 4 === 3 })
            status = (r.value[0] ?? null) as Status | null
        } catch { /* a dead endpoint: the next poll fails over */ }
        // no word of it at all, and the pause is over — the same bytes once more (never two repeats at a time)
        if (opts.resend && status === null && !repeating && Date.now() - lastSent >= resendEveryMs) {
            repeating = true; lastSent = Date.now()
            void Promise.resolve().then(opts.resend).catch(() => undefined).finally(() => { repeating = false })
        }
        if (status && !isFinal(status)) status = null   // "processed" is no verdict, with or without an error: ask again
        if (status && isFinal(status)) {
            const verdict = await agreed(status)
            if (verdict === 'disagree' && ++disagreements >= 3) {
                throw new TxError('unknown', 'The endpoints disagree about the outcome; look the signature up before trying again', { signature })
            }
            if (verdict !== 'agree') status = null   // not yet: ask again on the next poll
        }
        if (status) {
            if (status.err) {
                const ie = (status.err as { InstructionError?: [number, unknown] }).InstructionError
                const custom = ie && typeof ie[1] === 'object' && ie[1] !== null && typeof (ie[1] as { Custom?: unknown }).Custom === 'number' ? (ie[1] as { Custom: number }).Custom : null
                throw new TxError('failed', `The transaction landed and failed: ${JSON.stringify(status.err)}`, { signature, code: custom, instruction: ie ? ie[0] - 1 : null })
            }
            if (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized') {
                opts.onStatus?.({ state: 'confirmed', signature, slot: status.slot })
                return { slot: status.slot }
            }
        } else if (polls > 0 && polls % 4 === 0) {
            // Unknown for a while: expired only when two endpoints agree the
            // blockhash is past and neither has seen the signature.
            if (witnesses.length >= 2) {
                const checks = await Promise.all(witnesses.map(async c => {
                    try {
                        const [past, st] = await Promise.all([
                            opts.blockhash
                                ? c.isBlockhashValid(opts.blockhash, { commitment: 'confirmed' }).then(r => !r.value)
                                : c.getBlockHeight('confirmed').then(h => h > lastValidBlockHeight),
                            c.getSignatureStatuses([signature], { searchTransactionHistory: true }),
                        ])
                        return { past, known: st.value[0] !== null }
                    } catch { return null }
                }))
                if (checks.every(c => c && c.past && !c.known)) {
                    throw new TxError('expired', 'The transaction expired before it was included; no second transaction was sent', { signature })
                }
            }
        }
        polls++
        opts.onStatus?.({ state: 'pending', signature, seconds: Math.round((Date.now() - started) / 1000) })
        await new Promise(r => setTimeout(r, intervalMs))
    }
    throw new TxError('unknown', 'The transaction was sent but not confirmed within the wait; look the signature up before trying again', { signature })
}

/**
 * The program the LANDED transaction's instruction `landedIndex` called: on the `signAndSendTransaction` route the
 * wallet broadcasts and the app never holds the signed bytes, so when the chain says "instruction 12 failed" and the
 * wallet appended guards, only the landed transaction itself can say whose instruction 12 was. One `getTransaction` on
 * the failure path; null when it cannot be read.
 */
export async function programOfLandedInstruction(conn: Pick<Connection, 'getTransaction'>, signature: string, landedIndex: number): Promise<string | null> {
    try {
        const t = await conn.getTransaction(signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' })
        if (!t) return null
        // the answer must be THIS transaction — an endpoint that returns another transaction's body for the signature asked for
        // could dress a Meteora refusal as the wallet's guard, or the reverse
        if (t.transaction.signatures[0] !== signature) return null
        const keys = t.transaction.message.getAccountKeys({ accountKeysFromLookups: t.meta?.loadedAddresses ?? undefined })
        const ci = t.transaction.message.compiledInstructions[landedIndex]
        return ci ? keys.get(ci.programIdIndex)?.toBase58() ?? null : null
    } catch { return null }
}

/** Build, send through the wallet, confirm — the whole path, for the panels. */
export async function runTx(opts: {
    adapter: AdapterLike
    payer: PublicKey
    instructions: TransactionInstruction[]
    optional?: Optional[]
    extraSigners?: Keypair[]
    /** Route the signed transaction through Jito; the tip (`jitoTipLamports`, by default JITO_DEFAULT_TIP_LAMPORTS) is added here as the last instruction. */
    jito?: boolean
    jitoTipLamports?: number
    /** By default the app's table (lib/lookup.ts); `[]` builds without one. */
    lookupTables?: AddressLookupTableAccount[]
    /** `signed`: a wallet that only signs has answered, and the app is sending its bytes — between `signing` and `sent`. */
    onStatus?: (s: ConfirmStatus | { state: 'building' } | { state: 'signing' } | { state: 'signed' } | { state: 'built'; built: BuiltTx } | { state: 'sent'; signature: string; route: SendRoute }) => void
}): Promise<{ signature: string; slot: number; built: BuiltTx; route: SendRoute }> {
    opts.onStatus?.({ state: 'building' })
    // the app's lookup table (lib/lookup.ts) when it can be read: addresses in it cost one byte instead of thirty-two
    const lookupTables = opts.lookupTables ?? await lookupTablesOf()
    const instructions = opts.jito ? withJitoTip(opts.payer, opts.instructions, opts.jitoTipLamports) : opts.instructions
    const built = await buildTx({ payer: opts.payer, instructions, optional: opts.optional, extraSigners: opts.extraSigners, lookupTables })
    opts.onStatus?.({ state: 'built', built })
    opts.onStatus?.({ state: 'signing' })
    const { signature, route, programs, resend } = await sendViaWalletDetailed(opts.adapter, built, connection as Connection, { jito: opts.jito }, opts.extraSigners ?? [], () => opts.onStatus?.({ state: 'signed' }))
    opts.onStatus?.({ state: 'sent', signature, route })
    let slot: number
    try {
        // `resend`: where the app broadcast, the same bytes go out again while the confirmation has no word of them
        ;({ slot } = await confirmSignature(signature, built.lastValidBlockHeight, { onStatus: opts.onStatus, blockhash: built.blockhash, resend }))
    } catch (e) {
        // the landed instruction index counts the transaction as SIGNED — the wallet may have appended guards (a Lighthouse
        // assertion that fails lands as "instruction 12"). The signed message's list when the app held the bytes; the landed
        // transaction itself when the wallet broadcast; the app's own list (after stripping) when neither can be read.
        if (e instanceof TxError && e.instruction !== null && e.program === null) {
            const landedIndex = e.instruction + 1   // `confirmSignature` counts from the first instruction after the compute-budget prefix
            if (programs) e.program = programs[landedIndex] ?? null
            else e.program = (e.kind === 'failed' ? await programOfLandedInstruction(connection as Connection, signature, landedIndex) : null)
                ?? built.instructions[e.instruction]?.programId.toBase58() ?? null
        }
        throw e
    }
    return { signature, slot, built, route }
}

/**
 * May the transaction of a run that failed with `e` still land? Not before the wallet was handed it (`asked`). Of the
 * failures after that, two leave it on its way: `unknown` — "sent but not confirmed", a wallet that sends by itself and
 * answered with an error, an answer the app could not read — and `expired`, which is two endpoints' word on the blockhash
 * alone (`confirmSignature`): a node that is behind calls a blockhash it has not seen yet "not valid" as well, so whoever
 * must not send a SECOND transaction beside this one asks again, in a stricter way (the launch form: `earlierLaunches`,
 * lib/launchMemo.ts). Every other kind says that nothing left the app, or is the chain's own verdict ("landed and
 * failed"). An error that is none of the kinds is taken for `unknown`.
 */
export function mayStillLand(e: unknown, asked: boolean): boolean {
    return asked && !(e instanceof TxError && e.kind !== 'unknown' && e.kind !== 'expired')
}

/**
 * The key the panels translate a TxError into. The program-specific
 * reading (which burn or registry error) is the caller's, from `code`.
 */
export function txErrorKey(e: unknown): string {
    if (e instanceof TxError) {
        switch (e.kind) {
            case 'noEndpoint': return 'txNoEndpoint'
            case 'sendRefused': return 'txSendRefused'
            case 'simulationFailed': return 'txSimulationFailed'
            case 'tooLarge': return 'txTooLarge'
            case 'rejected': return 'walletRejected'
            case 'walletUnsupported': return 'txWalletUnsupported'
            case 'walletTampered': return 'txWalletTampered'
            case 'walletFailed': return 'txWalletFailed'
            case 'failed': return 'txFailed'
            case 'expired': return 'txExpired'
            case 'unknown': return 'txUnknown'
        }
    }
    if (isRejection(e)) return 'walletRejected'
    return 'txUnknown'
}
