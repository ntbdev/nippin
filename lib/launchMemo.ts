/**
 * What one launch form has already made — its uploads and its mint keys —
 * kept for the life of the form, and what a click has to know of the
 * form's earlier launches before it uploads or builds anything.
 *
 * Made inside each click, a second click after "sent but not confirmed"
 * (or after an "expired" that was wrong) would upload the files again,
 * make ANOTHER mint key and send another `createPool`: with both landed,
 * the creator pays the creation fee and the rent twice and owns two
 * tokens of one name. And every click, a declined one too, would leave
 * one more copy of the picture and the text on Arweave — permanent, and
 * counted against the free allowance of the whole network address.
 *
 * With this memory a click on an unchanged form uploads nothing and signs
 * with the same mint key: the second transaction creates the SAME token
 * or nothing. A file is the same while its bytes and its type are; a
 * launch is the same while its creator, name, symbol, document address
 * and quote are (`launchIdOf`). The keys live in memory only and are gone
 * with the page. The uploads, and what was paid for them, are one
 * wallet's: another wallet on the same page starts without them
 * (`forWallet`) — and WITH the keys, for what the wallet before it began
 * can still land.
 *
 * A form that was CHANGED after a launch left it is another launch and
 * gets another key — and the earlier one may have landed, or may still.
 * So no click uploads or builds before `earlierLaunches` has answered for
 * every key a transaction of the form was begun with (`attempted`: a key
 * the form made and never began a transaction with has no token to find):
 *   - `landed`: the token of one of them exists. The click shows it —
 *     with the transaction it was created by where that can be told
 *     (`landedBy`) — and sends nothing.
 *   - `pending`: none exists, and a transaction of ANOTHER key than the
 *     click's may still land — it was handed to the wallet and is neither
 *     confirmed nor known to have failed or never to have left the app
 *     (`mayStillLand`, lib/tx.ts). The click sends nothing: two keys with
 *     a transaction each on its way are two tokens. (The click's OWN key
 *     needs no such wait: its next transaction creates the same token or
 *     nothing.) `witnessed` says which of two things holds the click: a
 *     witness that answered says the transaction can still land — or
 *     none says so, and fewer than two could be asked, so that it cannot
 *     be called over either.
 *   - `clear`: no token, and nothing of another key can land any more.
 *
 * A transaction can no longer land when its blockhash is past, and that
 * takes two witnesses: each is past the transaction's last block by its
 * own height AND calls the blockhash no longer valid. The height comes
 * first — a node that is behind does not know a young blockhash yet and
 * calls it "not valid" too; one that is past the last block has seen its
 * whole life. (The confirmation's "expired" — `confirmSignature`,
 * lib/tx.ts — rests on the blockhash alone, so a launch that ended
 * "expired" is asked about here like one that ended "sent but not
 * confirmed".) One witness, or one that cannot be asked, leaves the
 * transaction pending. The look for the tokens comes AFTER the witnesses
 * and is read at their slot or later (`minSlot`): a node behind them
 * cannot answer "no token" for a transaction that landed in between. A
 * look that fails is repeated and, failing still, thrown — never taken
 * for "no token".
 */
import { Keypair, type PublicKey } from '@solana/web3.js'

type KeptFile = { content: Uint8Array; mime: string; result: unknown }
/** What a launch shows of itself when its token is found: the document's address, and the link that answers at once. */
export type LaunchShows = { uri: string; instantUrl: string }
/** A transaction that may still land, as the witnesses are asked about it: the blockhash it was built on and the last block that can take it. */
export type MayLand = { blockhash: string; lastValidBlockHeight: number }
/** `couldLand`: the key's transactions that could still land when their run ended — each by its signature, one that left none as null. */
type KeptMint = { pair: Keypair; signature: string | null; shows: LaunchShows; ran: boolean; out: Map<string, number>; couldLand: Set<string | null> }
/**
 * A key a transaction of the form was begun with, as `earlierLaunches` reads it. `signature` is the last one a run of the
 * key left, and `out` are its transactions that may still land. `landedBy` is the transaction a token of this key was
 * created by, where that can be told: one transaction of the key alone could still land when its run ended, and its
 * signature is known. Null where two of them could, or where one left no signature (a wallet that sends by itself).
 */
export type Attempted = { id: string; mint: PublicKey; signature: string | null; landedBy: string | null; shows: LaunchShows; out: readonly MayLand[] }

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])
const bytesOf = (content: Uint8Array | string) => typeof content === 'string' ? new TextEncoder().encode(content) : content

/** The id a launch is known by in the form's memory: the same creator, name, symbol, document address and quote are the same launch. */
export function launchIdOf(l: { creator: string; name: string; symbol: string; document: string; quote: string }): string {
    return [l.creator, l.name, l.symbol, l.document, l.quote].join('|')
}

export class LaunchMemo {
    private files = new Map<string, KeptFile>()
    private mints = new Map<string, KeptMint>()
    /** The top-up transfers the wallet signed through this form, and the credited ones its uploads stood on (lamports by transfer id). */
    private signedTopUps = new Set<string>()
    private creditedTopUps = new Map<string, number>()
    /** The wallet the form is used with, and whether a click with THIS wallet has reached its transaction. */
    private wallet: string | null = null
    private reached = false

    /**
     * The wallet a click is made with. With another wallet than the click before, the form forgets what was that
     * wallet's — its uploads, what it paid for them, and that it had reached a transaction — and keeps every mint key:
     * a launch the wallet before began on this page may still land, and `earlierLaunches` asks about it all the same.
     */
    forWallet(address: string): void {
        if (this.wallet !== null && this.wallet !== address) {
            this.files.clear(); this.signedTopUps.clear(); this.creditedTopUps.clear(); this.reached = false
        }
        this.wallet = address
    }

    /**
     * The upload this form has kept for exactly these bytes of this type under `kind` — what the next `file` call for them
     * answers without uploading — or null.
     */
    kept<T>(kind: string, content: Uint8Array | string, mime: string): T | null {
        const kept = this.files.get(kind)
        return kept && kept.mime === mime && sameBytes(kept.content, bytesOf(content)) ? kept.result as T : null
    }

    /** True when this form has uploaded exactly these bytes of this type under `kind` — the next `file` call for them uploads nothing. */
    has(kind: string, content: Uint8Array | string, mime: string): boolean {
        return this.kept(kind, content, mime) !== null
    }

    /**
     * The upload of `content` under `kind` ('image', 'banner', 'meta'): what `make` answers — or, when this form has
     * uploaded exactly these bytes of this type under this kind before, that upload's answer, and `make` is not called.
     * An upload that failed is not kept.
     */
    async file<T extends { ok: boolean }>(kind: string, content: Uint8Array | string, mime: string, make: () => Promise<T>): Promise<T> {
        const bytes = bytesOf(content)
        const kept = this.kept<T>(kind, bytes, mime)
        if (kept !== null) return kept
        const result = await make()
        if (result.ok) this.files.set(kind, { content: bytes.slice(), mime, result })
        return result
    }

    /** What one click's uploader says of the payment: the transfers the wallet signed for it, and the credited one it uploaded on. */
    payments(signed: readonly string[], credited: { txId: string; lamports: number } | null): void {
        for (const id of signed) this.signedTopUps.add(id)
        if (credited) this.creditedTopUps.set(credited.txId, credited.lamports)
    }

    /**
     * What the wallet paid for uploads through THIS form, in lamports: the credited transfers the wallet signed here —
     * each once, whichever click made it or uploaded on it, and none that an earlier page or another wallet paid.
     */
    paid(): number {
        let sum = 0
        for (const [id, lamports] of this.creditedTopUps) if (this.signedTopUps.has(id)) sum += lamports
        return sum
    }

    /**
     * The mint key of the launch `id` names (`launchIdOf`): the same key for the same launch, for as long as the form
     * lives. `shows` is kept with a new key — what the form shows when that token is found.
     */
    mintFor(id: string, shows: LaunchShows): Keypair {
        let kept = this.mints.get(id)
        if (!kept) { kept = { pair: Keypair.generate(), signature: null, shows: { uri: shows.uri, instantUrl: shows.instantUrl }, ran: false, out: new Map(), couldLand: new Set() }; this.mints.set(id, kept) }
        this.reached = true
        return kept.pair
    }

    /** True when a click of this form, with the wallet it is used with now, has reached its transaction — a mint key was handed out. */
    reachedTransaction(): boolean { return this.reached }

    /**
     * A run of this launch's transaction has ended, and not in "launched": from here on its key is one of the form's
     * earlier launches. What the run left behind is kept with it: its signature when one is known and, when the
     * transaction MAY STILL LAND (`mayLand`), what the witnesses are asked about it — and the transaction itself, by its
     * signature or as one that left none: a token of this key is the work of one of THOSE (`landedBy`). A run whose
     * transaction cannot land made no token — nothing left the app, or the chain's own verdict is "landed and failed".
     */
    sent(id: string, signature: string | null, mayLand: MayLand | null = null): void {
        const kept = this.mints.get(id)
        if (!kept) return
        kept.ran = true
        if (signature) kept.signature = signature
        if (mayLand) { kept.out.set(mayLand.blockhash, mayLand.lastValidBlockHeight); kept.couldLand.add(signature || null) }
    }

    /** Every key a transaction of the form was begun with — whichever wallet it was begun with — in the order the keys were made. */
    attempted(): Attempted[] {
        return [...this.mints].filter(([, k]) => k.ran).map(([id, k]) => {
            const [only] = k.couldLand
            return {
                id, mint: k.pair.publicKey, signature: k.signature, landedBy: k.couldLand.size === 1 ? only ?? null : null, shows: k.shows,
                out: [...k.out].map(([blockhash, lastValidBlockHeight]) => ({ blockhash, lastValidBlockHeight })),
            }
        })
    }

    /** The transaction of `id` built on `blockhash` can no longer land, and has not: it is forgotten. */
    settled(id: string, blockhash: string): void { this.mints.get(id)?.out.delete(blockhash) }
}

/** The files of a click, as the form's memory is asked about them before anything is uploaded. */
export type ClickFiles = {
    image: { bytes: Uint8Array; mime: string }
    banner: { bytes: Uint8Array; mime: string } | null
    /** The document the two addresses give — its name, its symbol and its text — or null where none can be made of them. */
    document: (imageUrl: string, bannerUrl: string | undefined) => { name: string; symbol: string; json: string } | null
}

/**
 * The launch a click of `creator` makes, when that is known before anything is uploaded: every file of it — the
 * picture, the banner if there is one, and the document their addresses give — is one the form has kept, so the click
 * uploads nothing and signs with the key of that launch. Null when the click will upload: its document will stand at
 * a new address, and its launch is a new one.
 */
export function knownLaunch(memo: LaunchMemo, creator: string, quote: string, files: ClickFiles): string | null {
    const image = memo.kept<{ url: string }>('image', files.image.bytes, files.image.mime)
    const banner = files.banner ? memo.kept<{ url: string }>('banner', files.banner.bytes, files.banner.mime) : null
    if (!image || (files.banner && !banner)) return null
    const doc = files.document(image.url, banner?.url)
    const kept = doc ? memo.kept<{ url: string }>('meta', doc.json, 'application/json') : null
    return doc && kept ? launchIdOf({ creator, name: doc.name, symbol: doc.symbol, document: kept.url, quote }) : null
}

/** How often a look that fails is made in all, and the pause between two of them. */
export const LOOK_TRIES = 3
export const LOOK_PAUSE_MS = 1_000
type LookOptions = { tries?: number; pauseMs?: number }

/** `look`, made again while it throws — `tries` times in all, `pauseMs` apart; the last failure is thrown. A look that fails is no answer. */
export async function lookAgain<T>(look: () => Promise<T>, opts: LookOptions = {}): Promise<T> {
    const tries = Math.max(1, opts.tries ?? LOOK_TRIES), pauseMs = opts.pauseMs ?? LOOK_PAUSE_MS
    for (let n = 1; ; n++) {
        try { return await look() }
        catch (e) {
            if (n >= tries) throw e
            await new Promise(r => setTimeout(r, pauseMs))
        }
    }
}

/** What a witness says of a blockhash: its own block height, whether it still calls the blockhash valid, and its slot — the later of the two its answers were given at (`launchReads`, lib/dbc.ts). */
export type WitnessWord = { height: number; valid: boolean; slot: number }
/** What `earlierLaunches` asks the chain; the launch form hands in `launchReads()` (lib/dbc.ts), the tests a chain of their own. */
export type LaunchReads = {
    /** The witnesses of an expiry: each answers for a blockhash with its word; one that cannot be asked throws. */
    witnesses: readonly ((blockhash: string) => Promise<WitnessWord>)[]
    /** Which of the mints are tokens — one answer for the whole list, read at `minSlot` or later where one is given; throws when the read fails. */
    exist: (mints: readonly PublicKey[], minSlot?: number) => Promise<boolean[]>
}

/** The look itself: one yes or no per key. An answer for another list, or one that is neither, is no answer. */
async function tokensOf(keys: readonly Attempted[], exist: LaunchReads['exist'], minSlot: number | undefined, opts: LookOptions): Promise<boolean[]> {
    return lookAgain(async () => {
        const found = await exist(keys.map(k => k.mint), minSlot)
        if (!Array.isArray(found) || found.length !== keys.length || found.some(x => typeof x !== 'boolean')) throw new Error('the look did not answer for the keys it was asked about')
        return found
    }, opts)
}

/** A witness's word the form can read: a slot, a height, and a plain yes or no. Anything else is no word. */
const readable = (s: WitnessWord | null): s is WitnessWord => s !== null && Number.isSafeInteger(s.slot) && Number.isSafeInteger(s.height) && typeof s.valid === 'boolean'
/** By this witness's word the transaction is over: the witness is past its last block and calls its blockhash no longer valid. */
const pastBy = (s: WitnessWord, tx: MayLand) => s.height > tx.lastValidBlockHeight && s.valid === false

export type Earlier =
    | { state: 'clear' }
    | { state: 'landed'; key: Attempted }
    | { state: 'pending'; key: Attempted; witnessed: boolean }

/**
 * What a click has to know of the form's earlier launches before it uploads or builds (the note at the top of the
 * file): `landed`, `pending` or `clear`. `thisId` is the launch the click makes when that is known already — every
 * file of it is one the form has kept — and null when the click will upload: its launch is then a new one, and
 * every earlier key is another key. Throws when the look failed.
 */
export async function earlierLaunches(memo: LaunchMemo, thisId: string | null, reads: LaunchReads, opts: LookOptions = {}): Promise<Earlier> {
    const keys = memo.attempted()
    if (keys.length === 0) return { state: 'clear' }
    // 1. The witnesses: of every OTHER key, each transaction that may still land — can it, still?
    const past: { id: string; blockhash: string }[] = []
    let pending: Attempted | null = null, witnessed = false
    let minSlot: number | undefined
    for (const k of keys) {
        if (k.id === thisId) continue
        for (const tx of k.out) {
            const said = await Promise.all(reads.witnesses.map(w => w(tx.blockhash).then(s => s, () => null)))
            if (said.length >= 2 && said.every(s => readable(s) && pastBy(s, tx))) {
                past.push({ id: k.id, blockhash: tx.blockhash })
                for (const s of said) minSlot = Math.max(minSlot ?? 0, s!.slot)
                continue
            }
            if (!pending) pending = k
            // a witness whose word can be read and is not "over" says that the transaction can still land
            if (said.some(s => readable(s) && !pastBy(s, tx))) witnessed = true
        }
    }
    // 2. The look, at the witnesses' slot or later: every key's token, the click's own among them
    const found = await tokensOf(keys, reads.exist, minSlot, opts)
    const landed = found.indexOf(true)
    if (landed !== -1) return { state: 'landed', key: keys[landed] }
    // 3. No token: what is past is over for good
    for (const p of past) memo.settled(p.id, p.blockhash)
    return pending ? { state: 'pending', key: pending, witnessed } : { state: 'clear' }
}

/**
 * The sentence of a click that is held. A witness says the earlier transaction can still land: "Wait a moment" — its
 * blockhash lives about half a minute. No witness says so and fewer than two could be asked: waiting a moment
 * changes nothing, and the sentence says what does.
 */
export function heldKey(held: { witnessed: boolean }): string {
    return held.witnessed ? 'launchEarlierPending' : 'launchEarlierUnchecked'
}

/**
 * The failures of the launch's own transaction that have a sentence of the form's: the ordinary ones end in "Reload and
 * try again", and a reload loses the form's keys — the next launch would be made with a new one. The form's sentences
 * say to press Launch again where the form stands.
 */
const LAUNCH_SENTENCES: Record<string, string> = {
    txSimulationFailed: 'launchTxSimulationFailed',
    txWalletTampered: 'launchTxWalletTampered',
    txWalletFailed: 'launchTxWalletFailed',
    txWalletGuardFailed: 'launchTxWalletGuardFailed',
    txFailed: 'launchTxFailed',
    txExpired: 'launchTxExpired',
}
/** The text key the launch form shows for a failure of its transaction: the form's own sentence where it has one, else the key itself. */
export function launchFailureKey(key: string): string {
    return Object.prototype.hasOwnProperty.call(LAUNCH_SENTENCES, key) ? LAUNCH_SENTENCES[key] : key
}
