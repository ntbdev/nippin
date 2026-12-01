/**
 * What one launch form has already made — its uploads and its mint keys —
 * kept for the life of the form.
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
 * or nothing (the mint and the pool exist — the simulation before the
 * wallet stops it, and the form looks for the token first). A file is
 * the same while its bytes and its type are; a launch is the same while
 * its creator, name, symbol, document address and quote are. The keys
 * live in memory only and are gone with the page.
 */
import { Keypair } from '@solana/web3.js'

type KeptFile = { content: Uint8Array; mime: string; result: unknown }

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])
const bytesOf = (content: Uint8Array | string) => typeof content === 'string' ? new TextEncoder().encode(content) : content

export class LaunchMemo {
    private files = new Map<string, KeptFile>()
    private mints = new Map<string, { pair: Keypair; signature: string | null }>()
    /** The top-up transfers the wallet signed through this form, and the credited ones its uploads stood on (lamports by transfer id). */
    private signedTopUps = new Set<string>()
    private creditedTopUps = new Map<string, number>()

    /** True when this form has uploaded exactly these bytes of this type under `kind` — the next `file` call for them uploads nothing. */
    has(kind: string, content: Uint8Array | string, mime: string): boolean {
        const kept = this.files.get(kind)
        return !!kept && kept.mime === mime && sameBytes(kept.content, bytesOf(content))
    }

    /**
     * The upload of `content` under `kind` ('image', 'banner', 'meta'): what `make` answers — or, when this form has
     * uploaded exactly these bytes of this type under this kind before, that upload's answer, and `make` is not called.
     * An upload that failed is not kept.
     */
    async file<T extends { ok: boolean }>(kind: string, content: Uint8Array | string, mime: string, make: () => Promise<T>): Promise<T> {
        const bytes = bytesOf(content)
        const kept = this.files.get(kind)
        if (kept && kept.mime === mime && sameBytes(kept.content, bytes)) return kept.result as T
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

    /** The mint key of the launch `id` names (creator, name, symbol, document address, quote): the same key for the same launch, for as long as the form lives. */
    mintFor(id: string): Keypair {
        let kept = this.mints.get(id)
        if (!kept) { kept = { pair: Keypair.generate(), signature: null }; this.mints.set(id, kept) }
        return kept.pair
    }

    /** True when a key for this launch was handed out before: an earlier click of the same launch. */
    usedBefore(id: string): boolean { return this.mints.has(id) }

    /** True when a click of this form has reached its transaction — a mint key was handed out, for whichever launch. */
    reachedTransaction(): boolean { return this.mints.size > 0 }

    /** The signature of this launch's last transaction that left the app, when one is known — for the link of a launch found to have landed. */
    sent(id: string, signature: string | null): void {
        const kept = this.mints.get(id)
        if (kept && signature) kept.signature = signature
    }
    signatureOf(id: string): string | null { return this.mints.get(id)?.signature ?? null }
}
