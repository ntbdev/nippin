/**
 * Uploading metadata and image to Arweave — permanent, and free while the
 * network's free allowance lasts (the paid route: further down).
 *
 * ---------------------------------------------------------------------
 * THE ROUTE
 *
 * A free upload needs a SIGNED data item, i.e. upload() with a signer.
 * The unsigned route (`uploadRawX402Data()`) has NO free allowance: it
 * charges every upload (ardriveapp/turbo-sdk, PR 535). MEASURED against
 * the real service:
 *
 *   unsigned, 145 bytes   ->  402 Payment Required, about 0.021 USDC
 *   unsigned, 120 KB      ->  402
 *   unsigned, 300 KB      ->  402
 *
 * MEASURED with a freshly generated key holding nothing:
 *
 *   key balance            effectiveBalance "0"
 *   145 bytes of JSON      accepted, winc 0
 *    80 KiB                accepted, winc 0
 *   100 KiB                accepted, winc 0
 *   110 KiB                rejected, 402
 *   300 KiB                rejected, 402
 *
 * Both things that matter follow from that: below the limit it is free,
 * and above it the upload is rejected rather than charged. The second is
 * not enforced by a size check but by the key owning nothing it could
 * pay with.
 *
 * ---------------------------------------------------------------------
 * THE KEY
 *
 * On the free route it is generated in the browser, used once and
 * forgotten: stored nowhere, never shown, never reused, and it holds no
 * balance.
 *
 * The creator's wallet is NOT touched on the free route. That is
 * deliberate: an extra signature dialog for an upload that is free anyway
 * would be pure friction — and it would tie the launching address to the
 * Arweave data item without that helping anyone. (The paid route's key is
 * kept for the launch and holds the upload credit the wallet paid for:
 * further down.)
 *
 * ---------------------------------------------------------------------
 * WHEN IT BECOMES RETRIEVABLE — measured, not estimated
 *
 * "Accepted" and "retrievable" are two different things, and which is
 * which depends on the gateway. MEASURED immediately after the upload:
 *
 *   turbo-gateway.com   200, identical content   <- IMMEDIATELY
 *   ar-io.dev           200, identical content   <- IMMEDIATELY
 *   arweave.net         404
 *   permagate.io        404
 *
 * The service's receipt says why: `dataCaches` and `fastFinalityIndexes`
 * both name exactly "turbo-gateway.com". The data item sits there from
 * the first second; every other gateway has to fetch it first.
 *
 * The same measurement against uploads a good hour old:
 *
 *   turbo-gateway.com   200      arweave.net   200
 *   ar-io.dev           200      permagate.io  404
 *
 * Two things follow. First: arweave.net catches up — the 404 right after
 * the upload is temporary. Exactly how long is not pinned down; a good
 * hour passed between the two measurements. Second: permagate.io does
 * not serve these data items at all, not even after an hour. It is
 * therefore useless as a fallback gateway and not in the list
 * (lib/gateways.ts).
 *
 * For the app this means: the URI inside the token deliberately keeps
 * pointing at arweave.net — the best-known and longest-lived gateway,
 * and the token is permanent while the delay is not. INSTANT_GATEWAY is
 * there for looking during the first few minutes.
 */
import { TurboFactory } from '@ardrive/turbo-sdk/web'
import {
    Connection, Keypair, PublicKey, SendTransactionError, SystemProgram, Transaction, TransactionInstruction, VersionedTransaction,
} from '@solana/web3.js'
import bs58 from 'bs58'
import { sha256 } from '@noble/hashes/sha2'
import { isSharedOrigin } from './rpc.ts'
import { isRejection, sameMessage } from './tx.ts'
import { connection } from './constants.ts'

export { MAX_UPLOAD_BYTES } from './gateways.ts'
import { GATEWAY, INSTANT_GATEWAY, MAX_UPLOAD_BYTES, PAID_UPLOAD_MAX_LAMPORTS } from './gateways.ts'

type UploadResult =
    | {
        ok: true
        id: string
        /** The permanent URL. Exactly this goes into the token. */
        url: string
        /** The same data through the gateway that serves immediately. */
        instantUrl: string
        /** True on the free route; false when credits paid for it. */
        free: boolean
        /** What the service charged, in winc ("0" on the free route). */
        winc: string
    }
    | { ok: false; error: string; params?: Record<string, string | number> }

/**
 * =====================================================================
 * THE PAID ROUTE — the fallback when the free one refuses
 * =====================================================================
 *
 * The free route has a lifetime allowance per wallet AND per network
 * (`/info` of the upload service: `freeTier { lifetimeBytes 10 MiB,
 * ipBytes 10 MiB, maxItemBytes 107520 }`). Fresh keys sidestep the
 * wallet half; nothing sidesteps the network half. Sixty to a hundred
 * launches from behind one carrier NAT or office gateway, ever, and the
 * free route answers 402 to everyone behind it. A launch must not die on
 * that, so when the free upload is refused for payment the creator's
 * wallet pays — a few cents: the rate card says 1 GiB = $76.17, so 100
 * KiB is about 0.7 cent and a whole launch (image, banner, JSON) under 3
 * cents.
 *
 * HOW IT PAYS, AND WHY THIS WAY
 *
 * Turbo keeps a credit balance per address. The obvious design — sign
 * the data items with the creator's wallet and let the SDK top that
 * address up — costs one wallet prompt per file (a message signature
 * each) plus one for the transfer, and ties the creator's address to the
 * Arweave items for ever. The SDK offers a better shape: a SOL transfer
 * with a memo `turboCreditDestinationAddress=<address>` credits ANOTHER
 * address. So the top-up goes to a throwaway key, once, sized for every
 * file of the launch, and the throwaway key uploads exactly as on the
 * free route. One wallet prompt — an ordinary transfer the wallet shows
 * in SOL — and the items carry a key that was never anything else.
 *
 * Whatever credit is left on the throwaway key after the launch (the
 * buffer below) is lost with the key. It is a fraction of a cent.
 *
 * WHAT IS CAPPED
 *
 * PAID_UPLOAD_MAX_LAMPORTS bounds the transfer. If the service ever
 * quoted more than that for a launch, the launch stops before the wallet
 * is asked, with the figure in the message. The cap is generous against
 * that rate (about fifty launches' worth) and tiny against a mistake.
 *
 * MAINNET ONLY. The payment service credits a transfer it finds on
 * Solana mainnet, and nothing anywhere else. The app therefore offers
 * the paid route only on mainnet; off it a 402 is the end of the launch.
 *
 * NO TEST RUNS IT END TO END. The paid route spends real SOL at
 * upload.ardrive.io and payment.ardrive.io, which no test does.
 * `scripts/arweave-paid-probe.mjs` exercises the whole of it — quote,
 * top-up with memo, credited upload from the throwaway key — with a few
 * cents of real SOL, and the app's code path is the same functions.
 */

/** Credits bought over the quote, so a rate that moves between quote and upload does not strand the launch. */
export const PAID_TOP_UP_BUFFER = 1.25

/** A decline, by the words the paid route has always read as one (`topUp`). */
const DECLINED = /user rejected|rejected the request|cancel/i

/** What the app needs from a connected wallet to pay: the adapter's own shape, narrowed. */
type PayingWallet = {
    publicKey: { toString(): string }
    signTransaction: <T extends Transaction | VersionedTransaction>(tx: T) => Promise<T>
    signMessage?: (message: Uint8Array) => Promise<Uint8Array>
}

export type Payer = {
    wallet: PayingWallet
    /** The address the Turbo SDK names its Solana connection after (`gatewayUrl`): the app's first endpoint. The transfer itself leaves through the app's failover connection (`chainFor`). */
    rpcUrl: string
    /** Every file of the launch, in bytes, so one top-up covers all of them. */
    plannedBytes: number[]
}

export type PaidQuote = { lamports: number; winc: string; perSolWinc: string }

/** What a signed data item adds to its payload: ANS-104 header and tags, about 1.5 KiB; quoted at 2 KiB. */
export const DATA_ITEM_OVERHEAD = 2048

/**
 * What the paid route would charge for these files, in lamports — the
 * service's own quote through the SDK, with the buffer, before any
 * wallet is involved. The cap is checked against it, so the figure that
 * decides is the service's and not ours.
 */
export async function quotePaid(bytes: number[]): Promise<PaidQuote> {
    const turbo = TurboFactory.unauthenticated({ token: 'solana' })
    const [costs, perSol] = await Promise.all([
        // The service charges for the signed item, not the payload.
        turbo.getUploadCosts({ bytes: bytes.map(b => b + DATA_ITEM_OVERHEAD) }),
        turbo.getWincForToken({ tokenAmount: 1_000_000_000 }),
    ])
    const winc = costs.reduce((a, c) => a + BigInt(c.winc), 0n)
    const perSolWinc = BigInt(perSol.winc)
    if (perSolWinc === 0n) throw new Error('no SOL rate')
    // ceil(winc / perSolWinc * 1e9 * buffer)
    const lamports = Number((winc * 1_000_000_000n * BigInt(Math.round(PAID_TOP_UP_BUFFER * 1000)) + perSolWinc * 1000n - 1n) / (perSolWinc * 1000n))
    return { lamports, winc: winc.toString(), perSolWinc: perSolWinc.toString() }
}

/**
 * A top-up that left the wallet but has not been credited yet. Kept in
 * module state and in the tab's sessionStorage, so a retry — the same
 * Uploader, a new one on the next click, or the same tab after a reload
 * — RESUMES this payment instead of sending a second one. The secret is
 * the throwaway key's: it never holds SOL, only a few cents of upload
 * credit, and dies with the launch.
 */
type PendingTopUp = {
    secret: string; txId: string; lamports: number; sentAt?: number
    /**
     * Set once the service has credited the transfer. The credited key stays
     * remembered, with what the service said it holds, until an upload on it
     * answers 402: only then is the credit spent and a fresh payment due.
     */
    credited?: boolean; winc?: string
    /** Set once an upload on this key went through: a credited key that has uploaded nothing and is refused has NOT spent its credit. */
    used?: boolean
}
/** How long a credited key that never uploaded is waited for before a click may pay afresh. */
export const PAID_KEY_PATIENCE_MS = 10 * 60_000
const PENDING_KEY = 'nippin.arweave.pendingTopUp'
let pendingTopUp: PendingTopUp | null = null
export function loadPendingTopUp(): PendingTopUp | null {
    if (pendingTopUp) return pendingTopUp
    if (isSharedOrigin()) return null      // the storage rule: under a gateway path only the module remembers
    try {
        const raw = globalThis.sessionStorage?.getItem(PENDING_KEY)
        if (raw) {
            const p = JSON.parse(raw)
            if (typeof p?.secret === 'string' && typeof p?.txId === 'string' && typeof p?.lamports === 'number') pendingTopUp = p
        }
    } catch { /* no storage, or nothing readable: then only the module remembers */ }
    return pendingTopUp
}
export function savePendingTopUp(p: PendingTopUp | null): void {
    pendingTopUp = p
    if (isSharedOrigin()) return
    try {
        if (p) globalThis.sessionStorage?.setItem(PENDING_KEY, JSON.stringify(p))
        else globalThis.sessionStorage?.removeItem(PENDING_KEY)
    } catch { /* no storage: the module state still covers retries within the page */ }
}

/** How long one attempt waits for the service to credit a sent transfer; the SDK's own on-demand path waits the same. */
const TOP_UP_WAIT_MS = 120_000
/** A remembered transfer the chain has never seen after this long is treated as never sent (its blockhash is long dead). */
export const TOP_UP_FORGET_MS = 10 * 60_000
/** Solana's Memo program: the SDK's top-up carries `turboCreditDestinationAddress=<address>` in a memo, and so does ours. */
const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')

/** The three chain calls the top-up needs — replaceable for the test. */
export type TopUpChain = {
    latestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: number }>
    sendRaw(bytes: Uint8Array): Promise<string>
    /** True when the chain knows the signature (landed, failed or not), false when it has never seen it. */
    known(txId: string): Promise<boolean>
}
function chainFor(): TopUpChain {
    // the app's failover connection (`rpcFetch`: every endpoint in turn) does the three calls
    const conn = connection as Connection
    return {
        latestBlockhash: () => conn.getLatestBlockhash('confirmed'),
        sendRaw: bytes => conn.sendRawTransaction(bytes, { skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3 }),
        known: async txId => (await conn.getSignatureStatuses([txId], { searchTransactionHistory: true })).value[0] !== null,
    }
}

/**
 * One launch's uploads. Free first; the paid route from the first 402
 * on, if a payer is given — the allowance that refused once is gone for
 * everyone on this network, so there is no point asking it again.
 * `paidLamports` is what the wallet was charged, for the "done" screen.
 */
export class Uploader {
    private paidKey: Keypair | null = null
    private payer: Payer | null
    paidLamports = 0
    paidWinc = '0'
    /** The top-up transfers the wallet signed for THIS uploader and the app handed to the chain, by id. */
    signedTopUps: string[] = []
    /** The credited top-up this uploader's paid key stands on — its own, or one an earlier click paid. */
    creditedTopUp: { txId: string; lamports: number } | null = null
    /** Called when the paid route begins — before the wallet is asked, or a payment under way is waited for. */
    private onPaying: () => void
    /** A transfer was signed and broadcast by the top-up of the CURRENT upload() call — a resumed payment is not one. */
    private sentThisCall = false
    /** The SDK's factory, the quote, the chain calls and the credit wait — replaceable so the paid route's logic can be tested without the service. */
    private factory: Pick<typeof TurboFactory, 'authenticated'>
    private quote: (bytes: number[]) => Promise<PaidQuote>
    private chain: () => TopUpChain
    private waitMs: number

    // No parameter property: Node's type stripping (which the stress
    // tests run under) does not support that TypeScript-only syntax.
    constructor(payer: Payer | null, opts: { factory?: Pick<typeof TurboFactory, 'authenticated'>; quote?: (bytes: number[]) => Promise<PaidQuote>; chain?: () => TopUpChain; waitMs?: number; onPaying?: () => void } = {}) {
        this.payer = payer
        this.onPaying = opts.onPaying ?? (() => undefined)
        this.factory = opts.factory ?? TurboFactory
        this.quote = opts.quote ?? quotePaid
        this.chain = opts.chain ?? chainFor
        this.waitMs = opts.waitMs ?? TOP_UP_WAIT_MS
    }

    get paid() { return this.paidKey !== null }

    async upload(data: Uint8Array, contentType: string): Promise<UploadResult> {
        if (data.length > MAX_UPLOAD_BYTES) {
            return { ok: false, error: 'arweaveTooLarge', params: { size: Math.round(data.length / 1024), max: Math.round(MAX_UPLOAD_BYTES / 1024) } }
        }
        this.sentThisCall = false
        let paidNow = false   // a payment made by THIS call — it is never followed by a second one
        if (!this.paidKey) {
            const r = await uploadWith(client(this.factory), data, contentType, true)
            if (r.ok || r.error !== 'arweaveOverFreeLimit' || !this.payer) return r
            // The free route is shut for this network. Pay, once, for
            // every file still to come (this one included).
            this.onPaying()
            const paid = await this.topUp()
            if (!paid.ok) return paid
            paidNow = this.sentThisCall   // a payment resumed from an earlier click is not a payment of this one
        }
        const onKey = () => uploadWith(
            this.factory.authenticated({ privateKey: bs58.encode(this.paidKey!.secretKey), token: 'solana' }),
            data, contentType, false)
        // an upload that went through on the paid key: the record remembers that its credit has been drawn on
        const drawn = (x: UploadResult): UploadResult => { const rec = loadPendingTopUp(); if (x.ok && rec?.credited && !rec.used) savePendingTopUp({ ...rec, used: true }); return x }
        const refusedAfterPayment = (): UploadResult => ({ ok: false, error: 'arweavePaidRefused', params: { id: loadPendingTopUp()?.txId ?? '—' } })
        const r = drawn(await onKey())
        if (!r.ok && r.error === 'arweaveOverFreeLimit' && this.payer) {
            // The service refuses the upload on the paid key. Two different things:
            //  - the key was paid for in THIS call, or it is credited and has never uploaded anything (and is young): its credit is not
            //    spent — the service does not show it yet, or asks more than was paid. Paying again would be a second payment in one
            //    click. Nothing is paid here: the record stays, and the message says what happened.
            //  - the key has uploaded before (the credit of an earlier launch is spent), or it has waited PAID_KEY_PATIENCE_MS without
            //    ever being accepted: this click pays afresh, once — the wallet asks — and a refusal after THAT is reported the same way.
            const rec = loadPendingTopUp()
            const young = rec?.sentAt === undefined || Date.now() - rec.sentAt < PAID_KEY_PATIENCE_MS
            if (paidNow || (rec?.credited && !rec.used && young)) return refusedAfterPayment()
            if (rec?.credited) savePendingTopUp(null)
            this.paidKey = null
            this.creditedTopUp = null
            this.onPaying()
            const paid = await this.topUp()
            if (!paid.ok) return paid
            const again = drawn(await onKey())
            if (!again.ok && again.error === 'arweaveOverFreeLimit') return refusedAfterPayment()
            return again
        }
        return r
    }

    private async topUp(): Promise<{ ok: true } | { ok: false; error: string; params?: Record<string, string | number> }> {
        const p = this.payer!
        // A payment already on its way is resumed, never repeated.
        const resumed = loadPendingTopUp()
        try {
            const turbo = this.factory.authenticated({
                walletAdapter: {
                    publicKey: p.wallet.publicKey,
                    signTransaction: p.wallet.signTransaction,
                    // Never called on the transfer path; the SDK insists on its presence.
                    signMessage: p.wallet.signMessage ?? (async () => { throw new Error('signMessage unsupported') }),
                },
                token: 'solana',
                gatewayUrl: p.rpcUrl,
            })
            const chain = this.chain()
            let key: Keypair, txId: string, lamports: number
            let r: { status: 'pending' | 'confirmed' | 'failed'; winc?: string }
            let pending = resumed
            if (pending && pending.sentAt && Date.now() - pending.sentAt > TOP_UP_FORGET_MS) {
                // A record the chain has never seen, long after its blockhash died: it was never sent
                // (the wallet declined after we remembered it, the send threw). Pay afresh instead of
                // waiting on it for ever; a record the chain DOES know is kept whatever its age.
                let known = true
                try { known = await chain.known(pending.txId) } catch { /* unreachable chain: keep the record */ }
                if (!known) { savePendingTopUp(null); pending = null }
            }
            if (pending?.credited) {
                // paid and credited on an earlier click of this launch: upload on that key, no service round trip
                this.paidKey = Keypair.fromSecretKey(bs58.decode(pending.secret))
                this.paidLamports = pending.lamports
                this.paidWinc = pending.winc ?? '0'
                this.creditedTopUp = { txId: pending.txId, lamports: pending.lamports }
                return { ok: true }
            }
            if (pending) {
                key = Keypair.fromSecretKey(bs58.decode(pending.secret))
                txId = pending.txId
                lamports = pending.lamports
                r = { status: 'pending' }
                // ask the service once right away; the loop below asks again
                try { r = await turbo.submitFundTransaction({ txId }) } catch { /* ask again below */ }
            } else {
                const q = await this.quote(p.plannedBytes)
                if (q.lamports > PAID_UPLOAD_MAX_LAMPORTS) {
                    return { ok: false, error: 'arweavePaidTooExpensive', params: { sol: (q.lamports / 1e9).toFixed(4), max: (PAID_UPLOAD_MAX_LAMPORTS / 1e9).toFixed(2) } }
                }
                key = Keypair.generate()
                lamports = q.lamports
                // THE TRANSFER, BUILT HERE and not by the SDK: the SDK signs, sends and
                // then waits for finality over one WebSocket before it returns the id — a
                // throw anywhere in between loses the credit. Built here, the signature
                // is known BEFORE the broadcast, so the record exists before any SOL can
                // leave. Same shape as the SDK's: a plain transfer to the service's SOL
                // wallet plus the memo that credits the throwaway key.
                const target = new PublicKey((await turbo.getTurboCryptoWallets()).solana)
                const payerKey = new PublicKey(p.wallet.publicKey.toString())
                const { blockhash, lastValidBlockHeight } = await chain.latestBlockhash()
                const tx = new Transaction({ feePayer: payerKey, blockhash, lastValidBlockHeight })
                tx.add(SystemProgram.transfer({ fromPubkey: payerKey, toPubkey: target, lamports }))
                tx.add(new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(`turboCreditDestinationAddress=${key.publicKey.toBase58()}`) }))
                const handed = new VersionedTransaction(tx.compileMessage())   // the message as handed over, compiled before the wallet sees it
                // A transfer the wallet does not sign is the wallet's, and is said so: nothing is signed, nothing is
                // remembered, nothing can leave. A decline is read the way every other send reads one (`isRejection`,
                // lib/tx.ts: its codes and its words, under an adapter's wrapper too) and by the words this route has
                // always known; anything else is "the wallet did not sign the payment" — not the service's failure.
                let signed: Transaction
                try { signed = await p.wallet.signTransaction(tx) }
                catch (e) { return { ok: false, error: isRejection(e) || DECLINED.test(e instanceof Error ? e.message : String(e)) ? 'arweavePaidDeclined' : 'arweavePaidNotSigned' } }
                this.sentThisCall = true   // from here on a transfer of this call may be out
                // The same rule as every other send (`lib/tx.ts` `sameMessage`) — the bytes the wallet hands back must be
                // THIS transfer and memo (what a wallet may add is allowed, as there: its Lighthouse guards, one priority fee)
                if (!sameMessage(signed.serialize({ requireAllSignatures: false, verifySignatures: false }), handed)) throw new Error('the wallet returned a transaction other than the top-up it was handed; nothing was sent')
                const sig = signed.signatures.find(s => s.publicKey.equals(payerKey))?.signature
                if (!sig) throw new Error('the wallet returned no signature')
                txId = bs58.encode(sig)
                // From this line on the wallet HAS signed and the SOL may leave: remember
                // it before the broadcast, so no retry pays a second time.
                savePendingTopUp({ secret: bs58.encode(key.secretKey), txId, lamports, sentAt: Date.now() })
                try {
                    await chain.sendRaw(signed.serialize())
                } catch (e) {
                    // The send asks every endpoint in turn, so a failure — one endpoint's refusal too — does not say that
                    // no endpoint took the bytes: the record stays and the transfer counts as signed here. One answer
                    // is certain: the preflight's word that the wallet lacks the SOL, which every endpoint gives of the
                    // same balance. That transfer never left, so its record goes and the next click pays afresh instead
                    // of waiting on an id the chain has never seen.
                    const lacks = e instanceof SendTransactionError && /insufficient (lamports|funds)|no record of a prior credit/i.test(`${e.message} ${(e.logs ?? []).join(' ')}`)
                    if (!lacks) { this.signedTopUps.push(txId); throw e }
                    savePendingTopUp(null)
                    this.sentThisCall = false
                    return { ok: false, error: 'txInsufficientFunds' }
                }
                this.signedTopUps.push(txId)
                r = { status: 'pending' }
                try { r = await turbo.submitFundTransaction({ txId }) } catch { /* the loop below asks again */ }
            }
            // The transfer is on the chain; the credit may still be on its
            // way. Ask again every three seconds for up to two minutes,
            // as the SDK's own on-demand path does, before uploading on
            // a balance that is not there yet.
            const until = Date.now() + this.waitMs
            while (r.status === 'pending' && Date.now() < until) {
                await new Promise(res => setTimeout(res, Math.min(3_000, this.waitMs)))
                try { r = { ...r, ...(await turbo.submitFundTransaction({ txId })) } } catch { /* ask again */ }
            }
            if (r.status === 'pending') {
                // Still not credited: the payment is kept, the next click resumes it.
                return { ok: false, error: 'arweavePaidPending', params: { id: txId } }
            }
            if (r.status !== 'confirmed') {
                // The service calls the transfer failed. The record is dropped so a
                // retry can pay afresh; the id stays in the message as the receipt.
                savePendingTopUp(null)
                return { ok: false, error: 'arweavePaidFailed', params: { msg: `top-up ${r.status}`, id: txId } }
            }
            // credited: the key is kept for the clicks still to come, not dropped
            savePendingTopUp({ secret: bs58.encode(key.secretKey), txId, lamports, credited: true, winc: String(r.winc ?? '0'), sentAt: loadPendingTopUp()?.sentAt ?? Date.now() })
            this.paidKey = key
            this.paidLamports = lamports
            this.paidWinc = String(r.winc ?? '0')
            this.creditedTopUp = { txId, lamports }
            return { ok: true }
        } catch (e) {
            const m = e instanceof Error ? e.message : String(e)
            if (DECLINED.test(m)) return { ok: false, error: 'arweavePaidDeclined' }
            // A failure BEFORE a transfer of this call was built, with no payment of an earlier click pending, has no receipt
            // and nothing to do with the wallet's money. It has its own sentence: nothing was paid.
            if (!this.sentThisCall && !loadPendingTopUp()) return { ok: false, error: 'arweavePaidNotStarted' }
            // The id is known whenever the transfer was sent (it is remembered above).
            return { ok: false, error: 'arweavePaidFailed', params: { msg: m.slice(0, 400), id: loadPendingTopUp()?.txId ?? '—' } }
        }
    }
}

type TurboClient = ReturnType<typeof TurboFactory.authenticated>

/**
 * The id of an upload is not the service's to say. An upload is a data item (ANS-104) signed HERE, by the throwaway
 * key, and the item's id is the SHA-256 of that signature.
 *
 * So the signing is watched: every signature the client's key makes while this one upload runs is hashed, and the id
 * the service answers with must be one of those. The bytes that are sent are untouched (the library signs and posts
 * exactly as before). A client whose signing cannot be watched gets `null`, and the upload is refused: the check does
 * not fall away silently. Proof against the library itself: `tests/app-money.test.mts`, section 8.
 */
function watchSigning(turbo: TurboClient): { ids: Set<string>; stop: () => void } | null {
    const key = (turbo as { signer?: { signer?: { sign?: (message: Uint8Array) => Promise<Uint8Array> | Uint8Array } } }).signer?.signer
    if (!key || typeof key.sign !== 'function') return null
    const ids = new Set<string>()
    const sign = key.sign
    const own = Object.prototype.hasOwnProperty.call(key, 'sign')
    key.sign = async (message: Uint8Array) => {
        const signature = await sign.call(key, message)
        ids.add(idOfSignature(signature))
        return signature
    }
    return { ids, stop: () => { if (own) key.sign = sign; else delete key.sign } }
}

/** A data item's id: the SHA-256 of its signature, in base64url without padding (ANS-104). */
function idOfSignature(signature: Uint8Array): string {
    return Buffer.from(sha256(signature)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * The upload's body goes out as a WHOLE, never as a stream.
 *
 * The library hands `fetch` the signed data item as a `ReadableStream` and decides by the browser's NAME whether that
 * can be sent: a user agent with "Safari" and without "Chrome" gets a Blob, every other one the stream. WebKit cannot
 * send a stream as a request body, and every browser on an iPhone is WebKit — but the browsers built into wallet apps
 * there name themselves after the wallet, without the word "Safari". They were handed the stream, and the upload
 * failed with WebKit's "ReadableStream uploading is not supported" (seen on a real iPhone in three wallets' browsers;
 * a fourth, whose browser names Safari, uploaded).
 *
 * So the name is not asked: while an upload runs, a request body that is a `ReadableStream` is read to its end and
 * sent as a Blob, in every browser. The bytes are the same ones the library signed (the id check below holds them to
 * that), and the files are small (`MAX_UPLOAD_BYTES`). `fetch` is the page's again when the last running upload ends.
 */
let bufferedUploads = 0
let pageFetch: typeof fetch | null = null
export async function withWholeBodies<T>(run: () => Promise<T>): Promise<T> {
    const g = globalThis as { fetch: typeof fetch }
    if (bufferedUploads++ === 0) {
        const page = pageFetch = g.fetch
        g.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            if (!init || typeof ReadableStream === 'undefined' || !(init.body instanceof ReadableStream)) return page.call(globalThis, input, init)
            const whole: RequestInit & { duplex?: unknown } = { ...init, body: await new Response(init.body).blob() }
            delete whole.duplex
            return page.call(globalThis, input, whole)
        }) as typeof fetch
    }
    try { return await run() } finally {
        if (--bufferedUploads === 0 && pageFetch) { g.fetch = pageFetch; pageFetch = null }
    }
}

async function uploadWith(turbo: TurboClient, data: Uint8Array, contentType: string, mustBeFree: boolean): Promise<UploadResult> {
    const watch = watchSigning(turbo)
    try {
        const r = await withWholeBodies(() => turbo.upload({
            data,
            dataItemOpts: { tags: [{ name: 'Content-Type', value: contentType }] },
        }))
        const id = r?.id
        if (!id) return { ok: false, error: 'arweaveNoId' }
        if (!watch || !watch.ids.has(id)) return { ok: false, error: 'arweaveWrongId' }
        const winc = String(r?.winc ?? '0')
        const free = winc === '0'
        // On the free route, anything charged contradicts the measurement
        // and must not pass silently. On the paid route a charge is the point.
        if (mustBeFree && !free) return { ok: false, error: 'arweaveCharged', params: { winc } }
        return { ok: true, id, url: `${GATEWAY}/${id}`, instantUrl: `${INSTANT_GATEWAY}/${id}`, free, winc }
    } catch (e) {
        return { ok: false, ...errorKey(e) }
    } finally {
        watch?.stop()
    }
}

/**
 * Creates a throwaway signer. Deliberately new on every call: there is
 * no reason to use the same key twice, and a long-lived one would only
 * be something to lose or mix up.
 */
function client(factory: Pick<typeof TurboFactory, 'authenticated'> = TurboFactory) {
    const kp = Keypair.generate()
    return factory.authenticated({
        privateKey: bs58.encode(kp.secretKey),
        token: 'solana',
    })
}

function errorKey(e: unknown): { error: string; params?: Record<string, string | number> } {
    const m = e instanceof Error ? e.message : String(e)
    // The service's "payment required": the SDK's own errors carry the status (`Failed request (Status 402): …`, its
    // `InsufficientCreditsError`), a bare answer reads "402 Payment Required". A 402 inside an id, a size or a duration
    // of some other message is not one.
    const status = (e as { status?: unknown } | null)?.status
    if (status === 402 || /\(status 402\)|\b402 payment required\b|payment required|insufficient (turbo )?(credits|balance)/i.test(m)) return { error: 'arweaveOverFreeLimit' }
    if (/fetch failed|network|ENOTFOUND|ECONNREFUSED|Failed to fetch/i.test(m)) {
        return { error: 'arweaveUnreachable' }
    }
    return { error: 'arweaveFailed', params: { msg: m.slice(0, 160) } }
}

/** Upload the shrunk image (or banner) through the given uploader. */
export function uploadImage(up: Uploader, bytes: Uint8Array, mime: string) {
    return up.upload(bytes, mime)
}

/**
 * Upload the metadata document, exactly the string lib/metadata.ts
 * built and the preview showed. The returned URL is the URI written
 * immutably into the token.
 */
export function uploadMetadata(up: Uploader, json: string) {
    return up.upload(new TextEncoder().encode(json), 'application/json')
}
