/**
 * A stand-in upload client that SIGNS, the way the real one does.
 *
 * The app believes an upload's id only when it is the SHA-256 of a
 * signature the client's own key made during that upload (`watchSigning`,
 * lib/arweave.ts). A stand-in whose `upload` answers `{ id: 'ITEM1' }` out
 * of thin air is refused, as it should be. `signing` gives a stand-in a
 * key and lets every successful `upload` sign once and answer with that
 * signature's id; `nameOf` gives back the id the stand-in had chosen, for
 * the tests that tell their items apart.
 *
 * The real library's own signing and posting is driven in
 * tests/app-money.test.mts, section 8.
 */
import { randomBytes } from 'crypto'
import { sha256 } from '@noble/hashes/sha2'

const names = new Map<string, string>()

export const nameOf = (id: string): string => names.get(id) ?? id

export function signing<T extends { upload: (...args: never[]) => Promise<unknown> }>(fake: T): T {
    const key = { sign: async (_message: Uint8Array): Promise<Uint8Array> => new Uint8Array(randomBytes(64)) }
    const upload = fake.upload as (...args: unknown[]) => Promise<unknown>
    return Object.assign(fake, {
        signer: { signer: key },
        async upload(...args: unknown[]) {
            const r = await upload.apply(fake, args) as { id?: unknown } | undefined
            if (!r || typeof r.id !== 'string') return r
            // `key.sign` is looked up now: it is the app's watching wrapper while an upload runs
            const id = Buffer.from(sha256(await key.sign(new Uint8Array(32)))).toString('base64url')
            names.set(id, r.id)
            return { ...r, id }
        },
    })
}
