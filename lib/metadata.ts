/**
 * The token's metadata document: what a launch writes to Arweave for
 * ever, and how the app reads it back.
 *
 * WHY THIS FILE EXISTS
 * ====================
 * The config's `tokenAuthorityOption` is Immutable, so whatever the JSON
 * says at launch is what the token says for ever — there is no second
 * chance and no backend to fill the gaps from later. Everything a token
 * page needs has to be in this document, and it has to be right the
 * first time. That is why the form has a preview step that shows the
 * exact bytes before the signature.
 *
 * THREE LAYERS IN ONE DOCUMENT
 * ============================
 *   1. The Metaplex standard: `name`, `symbol`, `description`, `image`,
 *      `external_url`, `properties.files`, `properties.category`. Every
 *      wallet and explorer reads these.
 *   2. The pump.fun convention, which most Solana sites read for socials:
 *      top-level `website`, `twitter`, `telegram`, `createdOn`,
 *      `showName`; and the token-list convention `extensions`.
 *   3. Our own block, `nippin`: category, tags, language, banner, extra
 *      links, and a version number so a later reader knows what shape
 *      to expect.
 *
 * WHAT IS NOT IN IT
 * =================
 * `createdOn` is written only when NEXT_PUBLIC_SITE_URL is set. A
 * placeholder would be in the token for ever; an absent field is merely
 * absent.
 *
 * READING IS DEFENSIVE
 * ====================
 * A document at a token's URI can be written by anyone — a token made
 * outside this app, with any JSON. `parseMeta` takes what fits (strings
 * of the right shape, https links only, lengths capped) and drops the
 * rest. A `javascript:` link, a 10 MB description, a number where a
 * string belongs: none of it reaches the page.
 */
import { PublicKey } from '@solana/web3.js'
import { sanitizeText, byteLength } from './input.ts'
import { GATEWAY, INSTANT_GATEWAY, OTHER_GATEWAYS, MAX_UPLOAD_BYTES, IPFS_GATEWAYS, IPFS_SUBDOMAIN_GATEWAYS, sandboxUrl, ipfsSubdomainUrl } from './gateways.ts'
import { connection } from './constants.ts'
import { timeoutSignal } from './rpc.ts'

// ---------------------------------------------------------------------------
// Limits. Characters are code points, so a CJK description of 2,000
// characters is 6,000 bytes; the byte ceiling of the whole document is
// checked separately in buildMetaJson.
// ---------------------------------------------------------------------------
export const MAX_DESCRIPTION_CHARS = 2_000
export const MAX_LINK_CHARS = 200
export const MAX_TAGS = 5
export const MAX_TAG_CHARS = 20
export const MAX_EXTRA_LINKS = 3
const MAX_LINK_LABEL_CHARS = 30
/** The document's own version, for readers that come later. */
export const META_VERSION = 1

/** The ten categories. Keys, never labels. */
export const CATEGORIES = [
    'meme', 'animals', 'people', 'ai', 'gaming', 'community', 'art', 'sports', 'utility', 'other',
] as const
export type Category = typeof CATEGORIES[number]

/** The language the texts are written in — the app's two, nothing else. */
export const LANGUAGES = ['en', 'zh'] as const
export type MetaLang = typeof LANGUAGES[number]

/**
 * Which of the two a token's texts are written in — read off the texts, not asked of the creator: Chinese when the
 * description carries a Han character, English otherwise; an empty description leaves the name to decide, by the same
 * rule. The build form writes the answer into the metadata (`nippin.language`) and shows it in the preview.
 */
export function languageOf(description: string, name: string): MetaLang {
    const text = description.trim() !== '' ? description : name
    return /\p{Script=Han}/u.test(text) ? 'zh' : 'en'
}

/**
 * The site's own address, for `createdOn`. Empty until the domain is
 * known; then the field appears in every launch from that build on.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/+$/, '')

// ---------------------------------------------------------------------------
// Validators. Each returns the value as it will be stored, or an i18n
// key. Nothing here throws; the form shows the key's sentence.
// ---------------------------------------------------------------------------
type Checked = { ok: true; value: string } | { ok: false; error: string; params?: Record<string, string | number> }

/** Code points, not UTF-16 units — an emoji is one character. */
export const charLength = (s: string) => [...s].length

/** How many lines a text of several lines keeps (the description). */
export const MAX_TEXT_LINES = 50
/**
 * A text of several lines, tidied — the same on writing (`checkText`) and on reading (`lines`): invisible characters out
 * line by line, Windows line ends normalised, runs of blank lines collapsed to one, trimmed; and `MAX_TEXT_LINES` lines at
 * the most — a line break past that reads as a space. (Two thousand characters written as a thousand lines of one letter
 * would otherwise stand a thousand lines tall above the trade box.)
 */
function tidyLines(text: string): string {
    const all = text.replace(/\r\n?/g, '\n').split('\n').map(l => sanitizeText(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim().split('\n')
    if (all.length <= MAX_TEXT_LINES) return all.join('\n')
    return [...all.slice(0, MAX_TEXT_LINES - 1), all.slice(MAX_TEXT_LINES - 1).filter(l => l !== '').join(' ')].join('\n')
}

/**
 * Multi-line text: tidied (`tidyLines`) and capped by characters. Empty
 * is fine — the description is optional.
 */
function checkText(input: unknown, max: number, tooLong: string): Checked {
    const raw = tidyLines(String(input ?? ''))
    if (charLength(raw) > max) return { ok: false, error: tooLong, params: { len: charLength(raw), max } }
    return { ok: true, value: raw }
}
export const checkDescription = (input: unknown) => checkText(input, MAX_DESCRIPTION_CHARS, 'descriptionTooLong')

/**
 * An https link, and only that: an internal IP (a tracking pixel),
 * credentials in the URL, plain http and `javascript:` are refused. A
 * link is stored exactly as normalised by the URL parser, so what the
 * page later renders is what was checked.
 */
export function checkLink(input: unknown): Checked {
    const raw = sanitizeText(input)
    if (raw === '') return { ok: true, value: '' }
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`
    let u: URL
    try { u = new URL(withScheme) } catch { return { ok: false, error: 'linkInvalid' } }
    if (u.protocol !== 'https:') return { ok: false, error: 'linkNotHttps' }
    if (u.username || u.password) return { ok: false, error: 'linkHasCredentials' }
    const host = u.hostname.toLowerCase()
    // a real public host: at least one dot, no raw IP, no localhost
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.endsWith('.local') || host === 'localhost')
        return { ok: false, error: 'linkInvalid' }
    const value = u.toString()
    if (charLength(value) > MAX_LINK_CHARS) return { ok: false, error: 'linkTooLong', params: { max: MAX_LINK_CHARS } }
    return { ok: true, value }
}

/** `@handle`, `handle`, or an x.com / twitter.com URL → https://x.com/handle. */
export function checkTwitter(input: unknown): Checked {
    const raw = sanitizeText(input)
    if (raw === '') return { ok: true, value: '' }
    const m = raw.match(/^@?([A-Za-z0-9_]{1,15})$/)
        ?? raw.match(/^(?:https?:\/\/)?(?:www\.)?(?:x\.com|twitter\.com)\/@?([A-Za-z0-9_]{1,15})\/?(?:[?#].*)?$/i)
    if (!m) return { ok: false, error: 'twitterInvalid' }
    return { ok: true, value: `https://x.com/${m[1]}` }
}

/**
 * `@handle`, `handle`, or a t.me URL → https://t.me/handle (Telegram handles are 5–32 letters, digits, underscores);
 * an INVITE link → as it is: https://t.me/+<code>, or the older https://t.me/joinchat/<code>.
 *
 * The "+" of an invite link is kept. `t.me/+AbCd…` and `t.me/AbCd…` are two addresses — the second is a username,
 * which somebody else can register later — and the link is written into the token's document for good.
 */
export function checkTelegram(input: unknown): Checked {
    const raw = sanitizeText(input)
    if (raw === '') return { ok: true, value: '' }
    const host = '^(?:https?:\\/\\/)?(?:www\\.)?(?:t\\.me|telegram\\.me)\\/', tail = '\\/?(?:[?#].*)?$'
    const invite = raw.match(new RegExp(`${host}(\\+|joinchat\\/)([A-Za-z0-9_-]{5,64})${tail}`, 'i'))
    if (invite) return { ok: true, value: `https://t.me/${invite[1] === '+' ? '+' : 'joinchat/'}${invite[2]}` }
    const m = raw.match(/^@?([A-Za-z0-9_]{5,32})$/) ?? raw.match(new RegExp(`${host}([A-Za-z0-9_]{5,32})${tail}`, 'i'))
    if (!m || m[1].toLowerCase() === 'joinchat') return { ok: false, error: 'telegramInvalid' }
    return { ok: true, value: `https://t.me/${m[1]}` }
}

/** A discord.gg or discord.com/invite link, nothing else. */
export function checkDiscord(input: unknown): Checked {
    const raw = sanitizeText(input)
    if (raw === '') return { ok: true, value: '' }
    const m = raw.match(/^(?:https?:\/\/)?(?:www\.)?(?:discord\.gg\/|discord\.com\/invite\/)([A-Za-z0-9-]{2,64})\/?(?:[?#].*)?$/i)
    if (!m) return { ok: false, error: 'discordInvalid' }
    return { ok: true, value: `https://discord.gg/${m[1]}` }
}

/**
 * Tags: up to five, each one to twenty characters of letters, digits or
 * CJK, lower-cased, de-duplicated. Typed as one line, split on commas —
 * the full-width and the ideographic one a Chinese keyboard types among
 * them — and whitespace.
 */
export function checkTags(input: unknown): { ok: true; value: string[] } | { ok: false; error: string; params?: Record<string, string | number> } {
    const parts = sanitizeText(input).toLowerCase().split(/[,，、\s#]+/).map(s => s.trim()).filter(Boolean)
    const out: string[] = []
    for (const p of parts) {
        if (!/^[\p{L}\p{N}]+$/u.test(p)) return { ok: false, error: 'tagInvalid', params: { tag: p.slice(0, 24) } }
        if (charLength(p) > MAX_TAG_CHARS) return { ok: false, error: 'tagTooLong', params: { max: MAX_TAG_CHARS } }
        if (!out.includes(p)) out.push(p)
    }
    if (out.length > MAX_TAGS) return { ok: false, error: 'tooManyTags', params: { max: MAX_TAGS } }
    return { ok: true, value: out }
}

export function checkCategory(input: unknown): { ok: true; value: Category } | { ok: false; error: string } {
    const v = String(input ?? '')
    return (CATEGORIES as readonly string[]).includes(v) ? { ok: true, value: v as Category } : { ok: false, error: 'categoryMissing' }
}

type ExtraLink = { label: string; url: string }

/** Up to three labelled https links. A row with neither label nor URL is skipped. */
export function checkExtraLinks(rows: { label: unknown; url: unknown }[]): { ok: true; value: ExtraLink[] } | { ok: false; error: string; params?: Record<string, string | number> } {
    const out: ExtraLink[] = []
    for (const r of rows) {
        const label = sanitizeText(r.label)
        const url = checkLink(r.url)
        if (label === '' && (url.ok && url.value === '')) continue
        if (!url.ok) return url
        if (url.value === '') return { ok: false, error: 'linkInvalid' }
        if (label === '') return { ok: false, error: 'linkLabelMissing' }
        if (charLength(label) > MAX_LINK_LABEL_CHARS) return { ok: false, error: 'linkLabelTooLong', params: { max: MAX_LINK_LABEL_CHARS } }
        out.push({ label, url: url.value })
    }
    if (out.length > MAX_EXTRA_LINKS) return { ok: false, error: 'tooManyLinks', params: { max: MAX_EXTRA_LINKS } }
    return { ok: true, value: out }
}

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------
export type MetaFields = {
    name: string
    symbol: string
    description: string
    imageUrl: string
    imageType: string
    bannerUrl?: string
    bannerType?: string
    website?: string
    twitter?: string
    telegram?: string
    discord?: string
    category: Category
    tags: string[]
    language: MetaLang
    links?: ExtraLink[]
}

/**
 * The exact bytes that go to Arweave. Built in one place so the preview
 * shows what the upload sends — the same function, the same string.
 * Keys with nothing in them are left out rather than written empty.
 */
export function buildMetaJson(f: MetaFields): { json: string; bytes: number; ok: boolean } {
    const files: { uri: string; type: string }[] = [{ uri: f.imageUrl, type: f.imageType }]
    if (f.bannerUrl) files.push({ uri: f.bannerUrl, type: f.bannerType ?? 'image/webp' })
    const doc: Record<string, unknown> = {
        name: f.name,
        symbol: f.symbol,
        description: f.description,
        image: f.imageUrl,
    }
    if (f.website) doc.external_url = f.website
    doc.properties = { files, category: 'image' }
    // the pump.fun convention
    if (f.website) doc.website = f.website
    if (f.twitter) doc.twitter = f.twitter
    if (f.telegram) doc.telegram = f.telegram
    if (SITE_URL) doc.createdOn = SITE_URL
    doc.showName = true
    // the token-list convention
    const ext: Record<string, string> = {}
    if (f.website) ext.website = f.website
    if (f.twitter) ext.twitter = f.twitter
    if (f.telegram) ext.telegram = f.telegram
    if (f.discord) ext.discord = f.discord
    if (Object.keys(ext).length) doc.extensions = ext
    // ours
    const nippin: Record<string, unknown> = { v: META_VERSION, category: f.category, language: f.language }
    if (f.tags.length) nippin.tags = f.tags
    if (f.bannerUrl) nippin.banner = f.bannerUrl
    if (f.links && f.links.length) nippin.links = f.links
    doc.nippin = nippin
    const json = JSON.stringify(doc)
    const bytes = byteLength(json)
    return { json, bytes, ok: bytes <= MAX_UPLOAD_BYTES }
}

// ---------------------------------------------------------------------------
// Reading it back
// ---------------------------------------------------------------------------
type TokenMeta = {
    name: string
    symbol: string
    description: string
    image: string
    banner: string
    website: string
    twitter: string
    telegram: string
    discord: string
    category: Category | ''
    tags: string[]
    language: MetaLang | ''
    links: ExtraLink[]
    /** Where the document was read from, and the on-chain URI. */
    uri: string
    /** True when the document carries our block — launched through this app or one like it. */
    ours: boolean
}

const cut = (s: string, max: number): string => charLength(s) > max ? [...s].slice(0, max).join('') : s
/** One line off a document: a name, a ticker. */
const str = (v: unknown, max: number): string => typeof v === 'string' ? cut(sanitizeText(v), max) : ''
/** A text of several lines off a document — the description: tidied as it was on writing (`tidyLines`), so its line breaks stay. */
const lines = (v: unknown, max: number): string => typeof v === 'string' ? cut(tidyLines(v), max) : ''
/**
 * A text, or nothing — what a checker is handed off a document. The checkers read their input with `String()`, and a
 * list nested five thousand deep ends that in the engine's stack: only a text reaches them.
 */
const text = (v: unknown): string | undefined => typeof v === 'string' ? v : undefined
/** A link off the chain is shown only if it would have passed the form. */
const link = (v: unknown): string => {
    const c = checkLink(v)
    return c.ok ? c.value : ''
}
/**
 * An image URL — the same rule as the document's (`documentSources`):
 * only a content-addressed store, read through a gateway this app names —
 * an Arweave id through our gateways, an IPFS id through a public IPFS
 * gateway. Any https host loaded would make every token image a tracking
 * pixel for every visitor of the lists (the host sees the address and the
 * time of each look). Everything this app launches is on Arweave, so
 * nothing of ours is lost; a foreign image on a private server is simply
 * not shown.
 */
const imageUrl = (v: unknown): string => {
    if (typeof v !== 'string' || charLength(v) > 500) return ''
    const { urls } = documentSources(v.trim())
    return urls[0] ?? ''
}

/** Takes what fits out of any JSON; never throws. */
export function parseMeta(doc: unknown, uri = ''): TokenMeta {
    const d = (doc && typeof doc === 'object' ? doc : {}) as Record<string, unknown>
    const ext = (d.extensions && typeof d.extensions === 'object' ? d.extensions : {}) as Record<string, unknown>
    const own = (d.nippin && typeof d.nippin === 'object' ? d.nippin : null) as Record<string, unknown> | null
    const twitter = checkTwitter(text(d.twitter) ?? text(ext.twitter))
    const telegram = checkTelegram(text(d.telegram) ?? text(ext.telegram))
    const discord = checkDiscord(text(ext.discord) ?? text(d.discord))
    // tags one by one: the good ones are kept, a bad one drops only itself
    const tags: string[] = []
    if (Array.isArray(own?.tags)) {
        for (const raw of own!.tags) {
            if (typeof raw !== 'string' || tags.length >= MAX_TAGS) continue
            const c = checkTags(raw)
            if (c.ok && c.value.length === 1 && !tags.includes(c.value[0])) tags.push(c.value[0])
        }
    }
    const cat = checkCategory(text(own?.category))
    const links: ExtraLink[] = []
    if (Array.isArray(own?.links)) {
        for (const l of own!.links.slice(0, MAX_EXTRA_LINKS)) {
            if (!l || typeof l !== 'object') continue
            const r = checkExtraLinks([{ label: text((l as Record<string, unknown>).label), url: text((l as Record<string, unknown>).url) }])
            if (r.ok && r.value.length) links.push(r.value[0])
        }
    }
    return {
        name: str(d.name, 32),
        symbol: str(d.symbol, 10),
        description: lines(d.description, MAX_DESCRIPTION_CHARS),
        image: imageUrl(d.image),
        banner: imageUrl(own?.banner),
        website: link(text(d.external_url) ?? text(d.website) ?? text(ext.website)),
        twitter: twitter.ok ? twitter.value : '',
        telegram: telegram.ok ? telegram.value : '',
        discord: discord.ok ? discord.value : '',
        category: cat.ok ? cat.value : '',
        tags,
        language: typeof own?.language === 'string' && (LANGUAGES as readonly string[]).includes(own.language) ? own.language as MetaLang : '',
        links,
        uri,
        ours: own !== null && typeof own.v === 'number',
    }
}

// ---------------------------------------------------------------------------
// The chain side: the Metaplex metadata account, where the URI lives
// ---------------------------------------------------------------------------
export const TOKEN_METADATA_PROGRAM = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s')

export function metadataAddress(mint: PublicKey): PublicKey {
    return PublicKey.findProgramAddressSync(
        [Buffer.from('metadata'), TOKEN_METADATA_PROGRAM.toBuffer(), mint.toBuffer()], TOKEN_METADATA_PROGRAM)[0]
}

/**
 * Name, symbol and URI out of the account's bytes. The layout: key u8,
 * update authority 32, mint 32, then three Borsh strings each stored as
 * u32 length + bytes padded to a fixed width (32, 10, 200).
 */
export function decodeMetadataAccount(data: Uint8Array): { name: string; symbol: string; uri: string } | null {
    const d = Buffer.from(data)
    if (d.length < 65 + 4 + 32 + 4 + 10 + 4 + 200) return null
    const read = (o: number, width: number) => {
        const n = Math.min(d.readUInt32LE(o), width)
        return [d.subarray(o + 4, o + 4 + n).toString('utf8').replace(/\0+$/, ''), o + 4 + width] as const
    }
    const [name, o1] = read(65, 32)
    const [symbol, o2] = read(o1, 10)
    const [uri] = read(o2, 200)
    return { name: sanitizeText(name), symbol: sanitizeText(symbol), uri: uri.trim() }
}

/** The most bytes of a document that are read: twice the upload ceiling — a bigger one is not one of ours. */
export const MAX_DOCUMENT_BYTES = 2 * MAX_UPLOAD_BYTES

/**
 * Where a token's document may be READ from: the token's URI names a
 * host, and that host would see every visitor's address and which token
 * they looked at. So only content-addressed stores are read, through
 * gateways this app names: an Arweave id (43 characters) through our
 * gateways, an IPFS id (`ipfs://…` or `https://<any>/ipfs/<cid>`)
 * through public IPFS gateways. Any other URI is NOT fetched; the page
 * shows the chain's name and symbol. Returns the candidate URLs, or []
 * with the host that was not read.
 */
export function documentSources(uri: string): { urls: string[]; host: string | null } {
    if (!/^(https:\/\/|ipfs:\/\/|ar:\/\/)/i.test(uri)) return { urls: [], host: null }
    const ar = uri.match(/^(?:https:\/\/[^/]+\/|ar:\/\/)([A-Za-z0-9_-]{43})\/?$/)?.[1]
    if (ar) {
        // the gateways redirect `/<id>` to a sandbox host of their own and this app refuses redirects: the sandbox
        // address is named directly, the plain one kept behind it for a gateway that serves without redirecting
        // (`sandboxUrl`, lib/gateways.ts)
        const ours = [INSTANT_GATEWAY, ...OTHER_GATEWAYS, GATEWAY].filter((g, i, a) => a.indexOf(g) === i)
        return { urls: [...ours.map(g => sandboxUrl(g, ar)), ...ours.map(g => `${g}/${ar}`)], host: null }
    }
    // the path after the CID may only be plain segments — `..` walks out of /ipfs/ to any path of the public gateway, and
    // `/ipns/<name>` would be a mutable target
    const cid = uri.match(/^ipfs:\/\/([A-Za-z0-9]+(?:\/[A-Za-z0-9._-]+)*\/?)$/i)?.[1] ?? uri.match(/^https:\/\/[^/]+\/ipfs\/([A-Za-z0-9]+(?:\/[A-Za-z0-9._-]+)*\/?)$/i)?.[1]
    if (cid && /(^|\/)\.\.?(\/|$)/.test(cid)) return { urls: [], host: null }
    if (cid) {
        // two of the gateways answer a path with a redirect to a host per id, which this app refuses: that host is named
        // directly, behind the gateway that serves a path, and the two paths are kept last (`ipfsSubdomainUrl`, lib/gateways.ts)
        const hosts = IPFS_SUBDOMAIN_GATEWAYS.map(g => ipfsSubdomainUrl(g, cid)).filter((u): u is string => u !== null)
        const paths = IPFS_GATEWAYS.map(g => g + cid)
        return { urls: [paths[0], ...hosts, ...paths.slice(1)], host: null }
    }
    try { return { urls: [], host: new URL(uri).hostname } } catch { return { urls: [], host: null } }
}

/**
 * A gateway that gave no answer in TIME stands at the back of the line for a minute: the next document and the next
 * picture ask the other gateways first instead of waiting on it again. To the back only — it is still asked when the
 * others have nothing. A gateway also holds a request open for an id that NOBODY serves, so one such id puts every
 * gateway of its kind back, and the order among them is what it was: an id cannot take a gateway away from the ids it
 * does serve. Only a timeout counts; an address that refuses at once (a redirect, an error) says nothing of the kind.
 */
const GATEWAY_REST_MS = 60_000
const standsBackUntil = new Map<string, number>()   // a gateway's host → until when
const GATEWAY_HOSTS = [GATEWAY, ...OTHER_GATEWAYS, ...IPFS_GATEWAYS].map(g => new URL(g).host)
/** The gateway an address is read through: the gateway's own host also for an address on a host per id; any other address is its own. */
function gatewayOf(url: string): string {
    try { const host = new URL(url).host; return GATEWAY_HOSTS.find(g => host === g || host.endsWith(`.${g}`)) ?? host } catch { return url }
}
/** The addresses of one id in the order they are asked NOW: as given, those of a gateway that stands back last. */
function inLine(urls: string[]): string[] {
    const now = Date.now()
    const back = (u: string) => (standsBackUntil.get(gatewayOf(u)) ?? 0) > now
    return [...urls.filter(u => !back(u)), ...urls.filter(back)]
}
/** What a request to `url` showed of its gateway: it answered (any status), or `failure` is why it did not. */
function gatewaySaid(url: string, failure?: unknown) {
    if (failure === undefined) standsBackUntil.delete(gatewayOf(url))
    else if ((failure as { name?: unknown } | null)?.name === 'TimeoutError') standsBackUntil.set(gatewayOf(url), Date.now() + GATEWAY_REST_MS)
}
/** Forgets which gateways stand back (the tests). */
export function forgetSlowGateways() { standsBackUntil.clear() }

/** Reads a response up to `max` bytes; null when the body is larger (by its header or by what arrives). */
export async function readCapped(r: Response, max: number): Promise<string | null> {
    const all = await readCappedBytes(r, max)
    return all === null ? null : new TextDecoder().decode(all)
}
/** The same, as bytes. */
export async function readCappedBytes(r: Response, max: number): Promise<Uint8Array | null> {
    const declared = Number(r.headers.get('content-length') ?? '0')
    if (declared > max) return null
    if (!r.body) { const b = new Uint8Array(await r.arrayBuffer()); return b.byteLength > max ? null : b }
    const reader = r.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > max) { await reader.cancel().catch(() => undefined); return null }
        chunks.push(value)
    }
    const all = new Uint8Array(total)
    let o = 0
    for (const c of chunks) { all.set(c, o); o += c.byteLength }
    return all
}

/**
 * A token's image. The app reads the image itself, as it reads the document — from the first of its id's addresses
 * that answers, no redirect followed, nothing of the reader sent along — up to `MAX_IMAGE_BYTES` (four of the app's own
 * uploads), and the component that draws it measures it first: more than `MAX_IMAGE_SIDE` pixels a side is not drawn.
 * An image that fails either bound is simply absent.
 */
export const MAX_IMAGE_BYTES = 4 * MAX_UPLOAD_BYTES
export const MAX_IMAGE_SIDE = 4_096
/**
 * How large a picture is DRAWN as it is: the app's own widest upload, the banner (lib/image.ts). A larger one — up to
 * `MAX_IMAGE_SIDE` — is drawn from a copy brought down to this on its longer side, made once (components/TokenImage.tsx):
 * decoded, a picture of 4,096 × 4,096 holds 64 MiB for as long as it is on the page, and a list shows fifty. The copy is a
 * still picture; a picture within the bound is drawn as it is, an animated one with its frames.
 */
export const MAX_DRAWN_SIDE = 1_200
/** The size a picture is drawn at: its own within `MAX_DRAWN_SIDE`, else scaled so that its longer side is that. */
export function drawnSize(width: number, height: number): { width: number; height: number; scaled: boolean } {
    const longer = Math.max(width, height)
    if (longer <= MAX_DRAWN_SIDE) return { width, height, scaled: false }
    return { width: Math.max(1, Math.round(width * MAX_DRAWN_SIDE / longer)), height: Math.max(1, Math.round(height * MAX_DRAWN_SIDE / longer)), scaled: true }
}
/**
 * The kinds of image the app draws are the four it takes for an upload itself (lib/image.ts): PNG, JPEG, WebP, GIF. Any
 * other kind is absent like an image past a bound. An SVG above all: it is a drawing the browser computes, it declares its
 * own size, and neither bound above bounds it — one of 1,239 bytes that declares 64 × 64 pixels can take a tab to 4.5 GB —
 * and the lists put a token's image on every visitor's screen.
 *
 * Which of those four a file is, read from its FIRST BYTES — or null. The header is not asked: a gateway sends the same
 * picture as `image/png` and, a second later, as `application/octet-stream`, another sends no type at all; and a header
 * is only what the uploader of a file says it is.
 */
function imageKindOf(b: Uint8Array): string | null {
    const at = (o: number, ...v: number[]) => b.length >= o + v.length && v.every((x, i) => b[o + i] === x)
    if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
    if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg'
    if (at(0, 0x47, 0x49, 0x46, 0x38) && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'image/gif'
    if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp'
    return null
}
/** Whether a picture of this size may be drawn. */
export function imageFits(width: number, height: number): boolean {
    return width > 0 && height > 0 && width <= MAX_IMAGE_SIDE && height <= MAX_IMAGE_SIDE
}
/**
 * The image at ONE address: a blob of the kind its bytes are; `'none'` when the address ANSWERED (status 200) and what it
 * holds is no picture the app draws — a body that begins as none of the four kinds, or one past the limit; null when it
 * gave no answer (no connection, no reply in time, any other status — a gateway says 202 while it does not hold the
 * bytes yet).
 */
async function imageAt(url: string): Promise<Blob | 'none' | null> {
    try {
        const r = await fetch(url, { signal: timeoutSignal(15_000), redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' })
        gatewaySaid(url)
        if (r.status !== 200) return null
        const bytes = await readCappedBytes(r, MAX_IMAGE_BYTES)
        const type = bytes === null ? null : imageKindOf(bytes)
        return bytes === null || type === null ? 'none' : new Blob([bytes as BlobPart], { type })
    } catch (e) { gatewaySaid(url, e); return null }
}
/**
 * A token's picture, or null. The address a document's picture is kept under (`imageUrl`) is the FIRST of the addresses
 * its id can be read at; when that one gives no answer the same id is asked of the others, one after another, as the
 * document is (`documentSources`). The first address that answers ends the walk, picture or not: the id names the
 * bytes, so what one gateway holds under it the next holds too, and a body that is no picture is not read six times.
 * An address that names no id this app reads is asked as it stands. Never throws.
 */
export async function fetchImage(url: string): Promise<Blob | null> {
    const { urls } = documentSources(url)
    for (const u of inLine(urls.length ? urls : [url])) { const got = await imageAt(u); if (got) return got === 'none' ? null : got }
    return null
}

export type FetchedMeta = {
    onChain: { name: string; symbol: string; uri: string }
    meta: TokenMeta | null
    /** The host of a URI this app does not read (not Arweave, not IPFS); null otherwise. */
    unreadHost: string | null
}

/**
 * The token's document, read through whichever gateway answers. A fresh
 * launch is on turbo-gateway.com at once and on arweave.net minutes
 * later (lib/arweave.ts), so the instant gateway is tried first. Null
 * when there is no metadata account; `meta` null when there is no URI,
 * the URI is not content-addressed (then `unreadHost` names it), the
 * document is over MAX_DOCUMENT_BYTES or is no JSON, or no gateway serves
 * it — the page then shows the chain's name and symbol only. `within`:
 * the time the caller gives the walk — a list gives `LIST_DOCUMENT_MS`;
 * an answer the time ran out on is not kept.
 */
export async function fetchTokenMeta(mint: PublicKey, known?: { name: string; symbol: string; uri: string }, within?: number): Promise<FetchedMeta | null> {
    // Read once per page load: the metadata is immutable and the document
    // content-addressed, so a list refreshing every minute need not ask
    // again for what cannot change. Only a complete answer is kept — a
    // missing account or an unserved document is asked again next time,
    // because those DO change (a fresh launch reaches arweave.net minutes
    // later). What an address ANSWERED is complete too, when it is no
    // document: the id names the bytes, and they will be no document the
    // next time either (`settled`).
    const key = mint.toBase58()
    const cached = metaCache.get(key)
    if (cached) return cached
    const fetched = await fetchTokenMetaUncached(mint, known, within)
    if (fetched && (fetched.meta || settled.has(fetched))) metaCache.set(key, fetched)
    return fetched
}
const metaCache = new Map<string, FetchedMeta>()
/** The answers "this id holds no document": an address served its bytes, and they are too large or no JSON. */
const settled = new WeakSet<FetchedMeta>()

/**
 * A queue emptied by at most `limit` readers at a time: each takes the next item when its own is done, and an item put
 * in while a reader's place is free starts one. A read that fails ends that item, not its reader. `alive`: false once
 * the page is left — the readers stop and what still waits is dropped.
 */
export function readersOf<T>(limit: number, read: (item: T) => Promise<void>, alive: () => boolean): { add(items: T[]): void; running(): number; waiting(): number } {
    const queue: T[] = []
    let running = 0
    const start = () => {
        if (!alive()) { queue.length = 0; return }
        // a reader takes its first item the moment it starts: what is asked here is whether anything still WAITS
        while (running < limit && queue.length > 0) {
            running++
            void (async () => {
                do {
                    const item = queue.shift()!
                    try { await read(item) } catch { /* that item's failure, not the reader's */ }
                } while (queue.length > 0 && alive())
                running--
            })()
        }
    }
    return { add(items) { queue.push(...items); start() }, running: () => running, waiting: () => queue.length }
}

/**
 * Runs `work` when every `work` handed in before it is done: ONE at a time, in the order they came. One that fails
 * does not stop the line.
 */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = turns.then(work, work)
    turns = mine.then(() => undefined, () => undefined)
    return mine
}
let turns: Promise<unknown> = Promise.resolve()

/**
 * What the CHAIN says of a token — its name, its ticker, the address of its document — read once a page and shared by
 * everyone who asks: the token page shows the name the moment it is read and does not wait for the walk to the
 * document. Null where there is no metadata account or it could not be read; that answer is not kept.
 */
export function onChainMeta(mint: PublicKey): Promise<FetchedMeta['onChain'] | null> {
    const key = mint.toBase58()
    let read = onChainReads.get(key)
    if (!read) {
        read = connection.getAccountInfo(metadataAddress(mint)).then(info => info ? decodeMetadataAccount(info.data) : null, () => null)
        onChainReads.set(key, read)
        void read.then(c => { if (!c) onChainReads.delete(key) })
    }
    return read
}
const onChainReads = new Map<string, Promise<FetchedMeta['onChain'] | null>>()

/** How long ONE address of a document is waited for, in milliseconds. */
const ADDRESS_MS = 8_000
/**
 * How long a LIST waits for one token's document, in milliseconds — one address's own time. A token page walks every
 * address of its one document; a list has fifty rows a page and six readers, and a document that no address serves
 * would hold a reader for the whole walk. Past this time the row stays without its picture, nothing is kept, and the
 * token's own page reads the document as it always does.
 */
export const LIST_DOCUMENT_MS = 8_000

/**
 * `known`: the metadata account as a list has ALREADY read it. `within`: the time the caller gives the whole walk; an
 * address is asked for what is left of it and never for more than its own time.
 */
async function fetchTokenMetaUncached(mint: PublicKey, known?: { name: string; symbol: string; uri: string }, within?: number): Promise<FetchedMeta | null> {
    const onChain = known ?? await onChainMeta(mint)
    if (!onChain) return null
    const { urls, host } = documentSources(onChain.uri)
    const started = Date.now()
    for (const u of inLine(urls)) {
        const wait = within === undefined ? ADDRESS_MS : Math.min(ADDRESS_MS, within - (Date.now() - started))
        if (wait <= 0) break
        let body: string | null
        try {
            const r = await fetch(u, { signal: timeoutSignal(wait), redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' })
            gatewaySaid(u)
            if (r.status !== 200) continue      // 202: the gateway does not hold the bytes yet
            body = await readCapped(r, MAX_DOCUMENT_BYTES)
        } catch (e) {
            // no answer here: the next address. A gateway cut short by the caller's time has not had its own, and
            // says nothing about itself.
            if (wait === ADDRESS_MS) gatewaySaid(u, e)
            continue
        }
        // This address ANSWERED, and that ends the walk, document or not: the id names the bytes, so what one gateway
        // holds under it the next holds too — bytes that are no JSON are not read at every address in turn.
        try {
            if (body === null) throw new Error('too large')
            return { onChain, meta: parseMeta(JSON.parse(body), onChain.uri), unreadHost: null }
        } catch {
            const none: FetchedMeta = { onChain, meta: null, unreadHost: null }
            settled.add(none)
            return none
        }
    }
    return { onChain, meta: null, unreadHost: host }
}
