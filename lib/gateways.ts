/**
 * The gateways and the upload limits — everything a page needs to SHOW
 * or CHECK an upload without carrying the uploader. `lib/arweave.ts`
 * (Turbo, ethers, viem: 1.57 MB) is loaded only when a launch actually
 * uploads.
 */
/**
 * The gateway written into the token URI. The data sits on Arweave
 * content-addressed, so ANY gateway can serve it — arweave.net is merely
 * the best-known gateway, not a dependency the way a domain of our own would
 * be. If it goes down, wallets try others.
 */
export const GATEWAY = 'https://arweave.net'

/**
 * The gateway that serves a fresh upload IMMEDIATELY. According to the
 * service's receipt it holds the data item from the first second
 * (`dataCaches` and `fastFinalityIndexes` name exactly this host), and
 * measured it answers 200 with identical content in the same second.
 *
 * For looking during the first few minutes only. NOT for the token URI:
 * this is the upload service's own gateway, so a dependency on exactly
 * one company.
 */
export const INSTANT_GATEWAY = 'https://turbo-gateway.com'

/** Further gateways a token's document and its pictures are read through (lib/metadata.ts). */
export const OTHER_GATEWAYS = [INSTANT_GATEWAY, 'https://ar-io.dev']

/**
 * The sandbox address of one Arweave id on one of the gateways above.
 *
 * These gateways answer `/<id>` with a REDIRECT to a host of their own per
 * id — `https://<label>.<gateway>/<id>`, the label being the id's 32 bytes
 * in lowercase base32 (measured on arweave.net and turbo-gateway.com; it
 * is what ar.io documents for its gateways). The app reads a token's
 * document and its pictures with redirects refused, so the plain address
 * never loads. The label is a function of the id alone, so the app names
 * the final address itself and no redirect is needed.
 */
export function sandboxUrl(gateway: string, id: string): string {
    const binary = atob(id.replace(/-/g, '+').replace(/_/g, '/') + '=')
    const g = new URL(gateway)
    return `${g.protocol}//${base32(Array.from(binary, c => c.charCodeAt(0)))}.${g.host}/${id}`
}
/** Bytes in lowercase base32 (a–z, 2–7), no padding. */
function base32(bytes: number[]): string {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
    let out = '', value = 0, bits = 0
    for (const b of bytes) {
        value = (value << 8) | b
        bits += 8
        while (bits >= 5) { out += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5 }
        value &= (1 << bits) - 1
    }
    if (bits > 0) out += alphabet[(value << (5 - bits)) & 31]
    return out
}

/** Public IPFS gateways a token document or image may be read through (the id is content-addressed, any of them serves it). */
export const IPFS_GATEWAYS = ['https://ipfs.io/ipfs/', 'https://dweb.link/ipfs/', 'https://w3s.link/ipfs/']
/** Those of them that serve an id under a host of its own, `<id>.ipfs.<gateway>`, and answer a path with a redirect to it. */
export const IPFS_SUBDOMAIN_GATEWAYS = ['https://dweb.link', 'https://w3s.link']

/**
 * The address of one IPFS id (with its path) under its own host on such a gateway, or null when the id cannot be written
 * as a host name.
 *
 * A host name does not tell upper case from lower, so the id stands there in its case-insensitive spelling: version 1,
 * base32 (`b…`). A version 0 id (`Qm…`, 46 characters of base58) is the same hash spelt otherwise and is rewritten —
 * the byte 1 for the version and 0x70 for the kind in front of its 34 bytes; a version 1 id in base32 is taken as it
 * stands; an id in any other spelling has no host here. That these gateways redirect a path is what the IPFS gateway
 * specification says of a subdomain gateway; it was not measured where this was written, and the path address stays
 * among the candidates.
 */
export function ipfsSubdomainUrl(gateway: string, cidPath: string): string | null {
    const [cid, ...rest] = cidPath.split('/')
    let host: string | null = null
    if (/^b[a-z2-7]{58}$/.test(cid)) host = cid
    else if (/^Qm[1-9A-HJ-NP-Za-km-z]{44}$/.test(cid)) {
        const digits = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
        let n = BigInt(0)
        for (const c of cid) n = n * BigInt(58) + BigInt(digits.indexOf(c))
        const hash: number[] = []
        for (; n > BigInt(0); n >>= BigInt(8)) hash.unshift(Number(n & BigInt(0xff)))
        if (hash.length === 34 && hash[0] === 0x12 && hash[1] === 0x20) host = 'b' + base32([1, 0x70, ...hash])
    }
    if (host === null) return null
    const g = new URL(gateway)
    return `${g.protocol}//${host}.ipfs.${g.host}/${rest.join('/')}`
}

/**
 * Upper bound for the payload of ONE file, in bytes.
 *
 * The service's free allowance applies to the finished data item, i.e.
 * payload plus about 1.5 KiB of header and tags. The documented figure
 * is 105 KiB (turbo-sdk PR 526). What was measured: 100 KiB passes,
 * 110 KiB does not.
 *
 * So 100 KiB is the largest value PROVEN to work — and that is what
 * stands here, not the documented one. Images are brought down to 80 KiB
 * by lib/image.ts anyway, so there is headroom.
 */
export const MAX_UPLOAD_BYTES = 100 * 1024

/** The most SOL a launch may spend on uploads, in lamports: 0.02 SOL. */
export const PAID_UPLOAD_MAX_LAMPORTS = 20_000_000
