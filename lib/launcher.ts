/**
 * Who launched a token: the wallet that PAID for the launch.
 *
 * The pool's `creator` field is not that. It names who is paid the creator's fee, and whoever holds it can hand it to
 * any address: the new creator is no signer of the DBC program's `transfer_pool_creator`. A page that showed the field
 * as "the creator" would show whatever wallet a launcher chose to name. So the token page reads the launch itself — the
 * transaction that created the pool — and takes the `payer` account of the program's initialize instruction: a signer,
 * and the one whose SOL the launch cost. Nobody stands there who did not sign.
 *
 * FINDING THE TRANSACTION, with no indexer. A launch creates the token's metadata account, and nothing the pool does
 * later names that account — its list of signatures stays short where the pool's grows with every trade. It is not the
 * launch alone, though: other people's transactions name the metadata accounts of tokens they handle, and anyone can
 * put a row into any address's list for one transaction fee. So the launch is looked for by its TIME — the pool's
 * activation is the second it was created in — and a row of that time counts only once its transaction has been read
 * and holds the initialize instruction for THIS pool and THIS mint. A row can be planted; the instruction cannot.
 *
 * WHERE THE LIST COMES FROM. The app's connection first: a visitor's own endpoint holds everything, the built-in ones
 * a day and a half — enough for a token of today. Then the endpoint that keeps history, walked as the trade list walks
 * it (`deepSignatures`, lib/trades.ts): its recent ledger and one page of a thousand rows behind it. Measured there,
 * read-only: the metadata account of a token two years old, a thousand rows from 15 to 692 days back, the oldest
 * transaction served whole.
 *
 * THREE ANSWERS. The launch — kept for the session, it does not change. `'unknown'`: every list that could be had was
 * read and the launch is in none of them — out of every endpoint's reach, or behind more rows than a search reads; the
 * page then names nobody, which is true, where the pool's field could be false. `null`: an endpoint gave no answer, or
 * the one that keeps history rests and could not be asked; nothing is kept and the page asks again.
 */
import { PublicKey, type Connection, type MessageV0, type VersionedTransactionResponse } from '@solana/web3.js'
import { createDbcProgram } from '@meteora-ag/dynamic-bonding-curve-sdk'
import bs58 from 'bs58'
import { connection } from './constants.ts'
import { DBC_PROGRAM } from './burn.ts'
import { metadataAddress } from './metadata.ts'
import { deepSignatures } from './trades.ts'
import { askEndpoint, deepHistoryEndpoints, deepHistoryResting } from './rpc.ts'

export type Launch = {
    /** The wallet that paid for the launch. */
    payer: PublicKey
    /** The launch transaction. */
    signature: string
}
type Row = { signature: string; err: unknown; blockTime?: number | null }

/**
 * The program's two initialize instructions — a token of the SPL program, a token of Token-2022 — as its IDL lays them
 * out: the eight bytes each begins with, and where the pool, the mint and the payer stand among its accounts.
 */
const INITIALIZE = createDbcProgram(connection as Connection).idl.instructions
    .filter(ix => ix.name === 'initializeVirtualPoolWithSplToken' || ix.name === 'initializeVirtualPoolWithToken2022')
    .map(ix => {
        const at = (name: string) => ix.accounts.findIndex(a => a.name === name)
        return { tag: Buffer.from(ix.discriminator), pool: at('pool'), mint: at('baseMint'), payer: at('payer') }
    })

/** How far a launch's block time and its pool's activation may lie apart and still be the same moment, in seconds (the trade list's own measure). */
const SAME_MOMENT = 120
/** How many transactions of that moment a search reads in one list before it leaves the list — one request each. */
const CANDIDATES = 5
/** A page of signatures, and how many of them the app's connection is asked for: a visitor's own endpoint holds more than one. */
const PAGE = 1_000
const PAGES = 3
/** How long "not found" stands before the lists are read again. */
const UNKNOWN_KEPT_MS = 300_000

/**
 * The wallet that paid for the launch of `pool`, out of one transaction; null when the transaction is not that launch.
 * The instruction is looked for at the top of the transaction and among its inner instructions — a launch made through
 * another program is an inner one.
 */
export function launchPayer(tx: VersionedTransactionResponse, pool: PublicKey, mint: PublicKey): PublicKey | null {
    if (!tx.meta || tx.meta.err) return null
    try {
        const msg = tx.transaction.message
        const keys = (msg.version === 'legacy'
            ? msg.getAccountKeys()
            : (msg as MessageV0).getAccountKeys({ accountKeysFromLookups: tx.meta.loadedAddresses ?? undefined })
        ).keySegments().flat()
        const instructions = [
            ...msg.compiledInstructions.map(ix => ({ program: ix.programIdIndex, accounts: ix.accountKeyIndexes, data: ix.data })),
            ...(tx.meta.innerInstructions ?? []).flatMap(inner => inner.instructions.map(ix => ({ program: ix.programIdIndex, accounts: ix.accounts, data: bs58.decode(ix.data) }))),
        ]
        for (const ix of instructions) {
            if (!keys[ix.program]?.equals(DBC_PROGRAM) || ix.data.length < 8) continue
            const init = INITIALIZE.find(i => i.tag.equals(Buffer.from(ix.data.subarray(0, 8))))
            if (!init) continue
            const payer = keys[ix.accounts[init.payer]]
            if (payer && keys[ix.accounts[init.pool]]?.equals(pool) && keys[ix.accounts[init.mint]]?.equals(mint)) return payer
        }
    } catch { /* a transaction whose accounts cannot be laid out names no payer */ }
    return null
}

async function search(mint: PublicKey, pool: PublicKey, activationUnix: number): Promise<Launch | 'unknown' | null> {
    const address = metadataAddress(mint)
    const conn = connection as Connection
    const tried = new Set<string>()   // transactions that were read whole and are not the launch
    let silent = false                // a list or a transaction was asked for and no answer came
    /** The launch, when one of the rows of its moment holds it. The oldest row first: a launch is the first of its moment. */
    const among = async (rows: Row[], get: (signature: string) => Promise<VersionedTransactionResponse | null>): Promise<Launch | null> => {
        const ofTheMoment = rows.filter(r => !r.err && !tried.has(r.signature) && (typeof r.blockTime !== 'number' || Math.abs(r.blockTime - activationUnix) <= SAME_MOMENT))
        for (const r of ofTheMoment.reverse().slice(0, CANDIDATES)) {
            const tx = await get(r.signature).catch(() => null)
            if (!tx) { silent = true; continue }
            const payer = launchPayer(tx, pool, mint)
            if (payer) return { payer, signature: r.signature }
            // a transaction served WITHOUT its inner instructions has not been read whole
            if (tx.meta && tx.meta.innerInstructions == null) silent = true; else tried.add(r.signature)
        }
        return null
    }
    let before: string | undefined
    for (let page = 0; page < PAGES; page++) {
        let rows: Row[]
        try { rows = await conn.getSignaturesForAddress(address, { limit: PAGE, before }) } catch { silent = true; break }
        const launch = await among(rows, signature => conn.getTransaction(signature, { maxSupportedTransactionVersion: 1 }))
        if (launch) return launch
        // a page that is not full is where this endpoint's list ends, and one whose last row is older than the launch has passed it
        const last = rows[rows.length - 1]
        if (rows.length < PAGE || (typeof last.blockTime === 'number' && last.blockTime < activationUnix - SAME_MOMENT)) break
        before = last.signature
    }
    // An endpoint that keeps history and rests at this moment is not among the ones asked below, and its list has not
    // been read: that is no answer yet, where 'unknown' would say every list was read.
    if (deepHistoryResting()) silent = true
    for (const e of deepHistoryEndpoints()) {
        const list = await deepSignatures(e, address)
        if (!list) { silent = true; continue }
        const launch = await among(list.rows, signature => askEndpoint(e, c => c.getTransaction(signature, { maxSupportedTransactionVersion: 1 })))
        if (launch) return launch
    }
    return silent ? null : 'unknown'
}

const launches = new Map<string, Launch>()
const unknownAt = new Map<string, number>()
const searches = new Map<string, Promise<Launch | 'unknown' | null>>()
/** Forgets what the session has found (the tests). */
export function forgetLaunches() { launches.clear(); unknownAt.clear(); searches.clear() }

/**
 * The launch of the token `mint` in `pool`, which was activated at `activationUnix`: ONE search per token at a time,
 * its answer kept as the note at the top says.
 */
export function launchOf(mint: PublicKey, pool: PublicKey, activationUnix: number): Promise<Launch | 'unknown' | null> {
    const key = mint.toBase58()
    const kept = launches.get(key)
    if (kept) return Promise.resolve(kept)
    const at = unknownAt.get(key)
    if (at !== undefined && Date.now() - at < UNKNOWN_KEPT_MS) return Promise.resolve('unknown')
    let running = searches.get(key)
    if (!running) {
        running = search(mint, pool, activationUnix)
            .catch(() => null)
            .then(r => {
                searches.delete(key)
                if (r === 'unknown') unknownAt.set(key, Date.now())
                else if (r) { launches.set(key, r); unknownAt.delete(key) }
                return r
            })
        searches.set(key, running)
    }
    return running
}
