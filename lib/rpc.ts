/**
 * The RPC endpoints — the app's most fragile dependency:
 *
 *   - NO paid and NO account-bound access anywhere. The app ships a
 *     built-in list of endpoints that answer a browser without a key:
 *     PublicNode, Pocket Network and Solana Vibe Station (what each of
 *     the three gives stands at the list below). The app asks over
 *     HTTP alone and opens no WebSocket.
 *   - The Solana Labs public node is NOT on the list: it answers 403 to
 *     any POST whose Origin is not solana.com's, so an app served from an
 *     Arweave gateway cannot use it at all (measured).
 *   - FAILOVER on 429 and 5xx, per request: every call the app makes goes
 *     through `rpcFetch`, which walks the list in health order; a 429
 *     rests that endpoint for ten seconds, a 5xx or a network error for
 *     thirty, a 403 for the session — unless the 403 carries a JSON-RPC
 *     error: that refuses one request, not the app.
 *   - A PROBE at startup: four small calls per endpoint (`getHealth`,
 *     `getLatestBlockhash`, one `getMultipleAccounts`, one
 *     `getSignaturesForAddress`) plus `getGenesisHash`: in a mainnet build
 *     an endpoint that names another chain is taken out of use (the chain
 *     is verified, not inferred from the URL). No read waits for the probe,
 *     and an endpoint that refuses `getGenesisHash` alone stays in use with
 *     a note — until the verdict a pasted endpoint of another chain can
 *     answer the page's first reads.
 *   - THE USER FIELD is the floor: any https URL (plain http for
 *     `localhost` only), path and query kept verbatim, stored in
 *     localStorage, "reset to the built-in list". If every free
 *     endpoint vanishes the app still renders from Arweave and says
 *     what is missing, and reads again once somebody pastes an RPC.
 *   - A SHARED ORIGIN: served as `https://<gateway>/<txid>/` the app
 *     shares localStorage and wallet permissions with every other app on
 *     that gateway. Under such a path nothing is read from or written to
 *     storage and the wallet does not auto-connect; the ArNS name or a
 *     domain of our own is the canonical entry.
 *   - `getProgramAccounts` is served by none of the built-in endpoints
 *     (measured); no list in the app depends on it (the registry does
 *     that job). It stays an optional fast path on a user endpoint.
 *
 * Nothing here opens a connection on its own; `connection` in
 * constants.ts is a web3.js `Connection` whose `fetch` is `rpcFetch`.
 */
import { Connection, PublicKey } from '@solana/web3.js'
import { MAX_SPLITS, MAX_SPLITS_LAST, accountsAsked, limitSaid, splitAccounts } from './accounts.ts'

/** `mainnet-beta`, or `localnet`: the local validator of the rehearsal and of `next dev`. */
type Cluster = 'localnet' | 'mainnet-beta'
export const CLUSTER: Cluster = (process.env.NEXT_PUBLIC_CLUSTER ?? 'localnet') as Cluster

/** The genesis hash mainnet must answer (`getGenesisHash`); a local validator has one of its own. */
export const GENESIS_HASH = {
    'mainnet-beta': '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
} as const
/** The Wallet Standard chain identifier the wallet is told to broadcast on. */
export const WALLET_CHAIN = CLUSTER === 'mainnet-beta' ? 'solana:mainnet' : 'solana:localnet'

export type Endpoint = {
    id: string
    /** A built-in endpoint's name. The reader's own and the build's are named by the page, in its language (components/Verify.tsx). */
    label?: string
    /** The JSON-RPC address. */
    http: string
    /** The most accounts this endpoint takes in one `getMultipleAccounts`; absent: no limit known (the RPC's own hundred). */
    maxAccounts?: number
    /** Keeps transactions and signatures far beyond the others — weeks, where they keep a day and a half: asked for what is older. */
    deepHistory?: boolean
    /** Refuses a burst now and then (one request a second passes): the startup probe asks its questions one after another. */
    oneAtATime?: boolean
    /**
     * Is not asked the token page's two side reads (`SIDE_METHODS`). Measured: it answers them with HTTP 403 at once and
     * then the NEXT ordinary request with a 429, three seconds late (four of four; with no side read before it, none of
     * three) — so asking it once a page costs every page a refused read and the endpoint its place in the list.
     */
    noSideReads?: boolean
}

/**
 * The built-in list, in the order they are tried when all are healthy.
 * Measured: PublicNode 0.5–0.6 s per read, 0 × 429 under 20 parallel
 * calls; Pocket 0.6–1.2 s, documented 2,000 requests per IP per minute.
 * Asked as a page at an Arweave gateway asks, none of the three gives everything:
 *   PublicNode    ten accounts in one `getMultipleAccounts` (more: HTTP 403 with a JSON-RPC error); transactions whole;
 *                 about a day and a half of history; `getBlockHeight` at `confirmed` answers the SLOT (the app does not
 *                 ask it — `isBlockhashValid`, and `getEpochInfo` where it needs the height — and neither do the launch
 *                 scripts).
 *   Pocket        a hundred accounts, fifty on some of its nodes; most transactions WITHOUT their inner instructions,
 *                 which is where a trade is read; less history.
 *   Vibe Station  two accounts in one request (from the third on, 429); transactions whole and identical to PublicNode's;
 *                 the block height right; history for weeks (whole transactions 54 days old). While its own ledger (some
 *                 fourteen hours) holds anything for an address, a page of signatures comes from there alone and is CUT
 *                 where that ledger ends; asked on from the page's last signature — or for an address its ledger holds
 *                 nothing of — it answers from its long-term store. So only an EMPTY page is its last. Up to two requests
 *                 a second none was refused; at five about one in sixteen, and after a burst it refuses calm requests for
 *                 a while. A request started every 450 ms — four of ten answered 429; every second — none; and asked on
 *                 from a signature older than its own ledger it answers a JSON-RPC error (-32020), no rows. A free
 *                 service promises nothing, and the app works without it.
 */
export const BUILT_IN_ENDPOINTS: Endpoint[] = CLUSTER === 'mainnet-beta'
    ? [
        { id: 'publicnode', label: 'PublicNode', http: 'https://solana-rpc.publicnode.com', maxAccounts: 10, noSideReads: true },
        { id: 'pocket', label: 'Pocket Network', http: 'https://solana.api.pocket.network', maxAccounts: 50 },
        { id: 'vibestation', label: 'Solana Vibe Station', http: 'https://public.rpc.solanavibestation.com', maxAccounts: 2, deepHistory: true, oneAtATime: true },
    ]
    : []   // off mainnet the build's own endpoint (`NEXT_PUBLIC_RPC_URL`, the local validator) is the whole list

/**
 * `NEXT_PUBLIC_RPC_URL`, when set at build time, is one more endpoint in
 * front of the built-in list — the local validator for a localnet run,
 * or an endpoint of whoever builds their own copy. It ships to every
 * visitor's browser, so it must never carry a key.
 */
const BUILD_RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || null

// ---------------------------------------------------------------------------
// The shared-origin rule
// ---------------------------------------------------------------------------

/**
 * True when the app is served under a gateway PATH (`/<arweave txid>/`),
 * where storage and wallet permissions are shared with every other app on
 * that gateway. Decided on the first call and remembered: the path of a
 * page does not change while it is open.
 */
let sharedOrigin: boolean | null = null
export function isSharedOrigin(): boolean {
    if (sharedOrigin !== null) return sharedOrigin
    if (typeof window === 'undefined') return false
    sharedOrigin = sharedPath(window.location.pathname, pageScripts())
    return sharedOrigin
}
/**
 * The rule itself: a path that begins with an Arweave id — 43 characters of the base64url alphabet — AND a page
 * whose own scripts lie under that id. On the app's OWN address a first segment of 43 such characters (a mistyped
 * link, a Solana address of that length) is not "shared": there the scripts come from `/_next/`, not from under the
 * segment. `scripts`: the path of one of the page's scripts; absent or null — where that cannot be told — the path
 * alone decides.
 */
export function sharedPath(pathname: string, scripts?: string | null): boolean {
    const m = /^\/[A-Za-z0-9_-]{43}(?=\/|$)/.exec(pathname)
    if (!m) return false
    return typeof scripts === 'string' ? scripts.startsWith(m[0] + '/') : true
}
/** The path the page's own scripts were loaded from (the first `_next/` script of the document), or null where there is no document to ask. */
export function pageScripts(): string | null {
    try {
        const s = document.querySelector('script[src*="_next/"]') as HTMLScriptElement | null
        return s && s.src ? new URL(s.src, window.location.href).pathname : null
    } catch { return null }
}

// ---------------------------------------------------------------------------
// The user's own endpoint
// ---------------------------------------------------------------------------

const USER_RPC_KEY = 'nippinRpc'
type UserRpc = { http: string }

/** A pasted endpoint as it is kept — http(s), path and query verbatim — or null when it is not taken. */
export function validateRpcUrl(value: string): string | null {
    return rpcUrlProblem(value) === null ? new URL(value.trim()).toString() : null
}

export type RpcUrlProblem = 'notUrl' | 'scheme' | 'plainHttp' | 'credentials'
/**
 * Why a pasted endpoint is not taken, or null when it is.
 */
export function rpcUrlProblem(value: string): RpcUrlProblem | null {
    const s = value.trim()
    if (!s) return 'notUrl'
    let u: URL
    try { u = new URL(s) } catch { return 'notUrl' }
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !u.hostname) return 'scheme'
    // `fetch` refuses a URL with a user name or a password in it ("Request cannot be constructed from a URL that includes
    // credentials")
    if (u.username || u.password) return 'credentials'
    // plain http only for localhost (the CSP allows nothing else)
    if (u.protocol === 'http:' && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) return 'plainHttp'
    return null
}

/**
 * An endpoint's address as the Verify footer shows it: scheme and host, and "…" for whatever follows — never the path
 * or the query, where a provider's key lives. That panel is what a reader photographs when asked what the footer
 * says.
 */
export function shownAddress(url: string): string {
    try {
        const u = new URL(url)
        return `${u.protocol}//${u.host}${u.pathname.length > 1 || u.search ? '/…' : ''}`
    } catch { return '…' }
}

let userRpc: UserRpc | null | undefined
export function getUserRpc(): UserRpc | null {
    if (userRpc !== undefined) return userRpc
    userRpc = null
    if (typeof window === 'undefined' || isSharedOrigin()) return null
    try {
        const raw = window.localStorage.getItem(USER_RPC_KEY)
        if (raw) {
            const p = JSON.parse(raw) as Partial<UserRpc>
            const http = typeof p.http === 'string' ? validateRpcUrl(p.http) : null
            if (http) userRpc = { http }
        }
    } catch { /* private window, blocked storage: no user endpoint */ }
    return userRpc
}
/** Sets (or with null clears) the user's endpoint; refused under a shared origin. Returns whether it was stored. */
export function setUserRpc(value: UserRpc | null): boolean {
    if (typeof window === 'undefined' || isSharedOrigin()) return false
    userRpc = value
    try {
        if (value) window.localStorage.setItem(USER_RPC_KEY, JSON.stringify(value))
        else window.localStorage.removeItem(USER_RPC_KEY)
    } catch { /* storage blocked: the setting lives for this page only */ }
    for (const l of listeners) l()
    return true
}

/** The whole list in order of preference: the user's endpoint, the build's, the built-in ones. */
export function allEndpoints(): Endpoint[] {
    const out: Endpoint[] = []
    const u = getUserRpc()
    if (u) out.push({ id: 'user', http: u.http })
    if (BUILD_RPC_URL) out.push({ id: 'build', http: BUILD_RPC_URL })
    out.push(...BUILT_IN_ENDPOINTS)
    return out
}

// ---------------------------------------------------------------------------
// Health, as observed
// ---------------------------------------------------------------------------

type EndpointState = 'untested' | 'ok' | 'throttled' | 'down' | 'blocked' | 'wrongChain'
export type EndpointHealth = {
    state: EndpointState
    /** Until when the endpoint rests (throttled/down), ms since epoch. */
    restUntil: number
    /** The last probe's latency, ms, or null. */
    latencyMs: number | null
    /** What the last failure said, for the Verify footer. */
    note: string | null
    /** The genesis hash the endpoint answered, when probed. */
    genesis: string | null
    /** Failures in a row (429, 5xx, no answer): each doubles the rest; a good answer sets it back to 0. */
    fails?: number
    /**
     * Whether the endpoint has answered at least once on this page — a request, or the probe run on it; a probe result kept
     * from the page before does not count. Only such an endpoint returns to its place in the list after a rest.
     */
    answered?: boolean
}
const health = new Map<string, EndpointHealth>()
const listeners = new Set<() => void>()
export function onRpcChange(l: () => void): () => void {
    listeners.add(l)
    return () => { listeners.delete(l) }
}
function notify() { for (const l of listeners) l() }

export function healthOf(id: string): EndpointHealth {
    let h = health.get(id)
    if (!h) {
        h = { state: 'untested', restUntil: 0, latencyMs: null, note: null, genesis: null }
        health.set(id, h)
    }
    return h
}
function mark(id: string, state: EndpointState, restMs: number, note: string | null) {
    const h = healthOf(id)
    // `wrongChain` and `blocked` are the page's verdicts on an endpoint, and no request's outcome writes over them:
    // not "ok" (an answer happened to come) and not "down" or "throttled" (a rest ends, and the endpoint would be
    // usable again). Only a probe takes them back.
    if (h.state === 'wrongChain' || h.state === 'blocked') return
    h.state = state
    // an endpoint that fails again right after its rest rests twice as long each time (its rest over, an endpoint
    // is asked at its place in the list again — and a dead one must not cost a request every ten seconds)
    h.fails = state === 'throttled' || state === 'down' ? (h.fails ?? 0) + 1 : 0
    if (state === 'ok') h.answered = true
    const rest = restMs > 0 ? Math.min(restMs * 2 ** (h.fails > 0 ? h.fails - 1 : 0), REST_MAX_MS) : 0
    h.restUntil = rest > 0 ? Date.now() + rest : 0
    h.note = note
    notify()
}

const REST_THROTTLED_MS = 10_000
const REST_DOWN_MS = 30_000
const REST_MAX_MS = 300_000

/**
 * How long one request may take before the endpoint is given up on.
 * web3.js sets no timeout: an endpoint that accepts the connection and
 * never answers — a pasted hostile URL, or a free one under incident —
 * would stall the read, the startup probe and, worst, the confirmation
 * poll. A stalled request counts as `down` and the next endpoint is tried;
 * the single-endpoint connections (`connectionFor`) throw. Twenty seconds:
 * longer than any honest answer measured (0.5–1.2 s), shorter than a
 * blockhash's life (about half a minute: 150 blocks).
 */
export const RPC_TIMEOUT_MS = 20_000
let rpcTimeoutMs = RPC_TIMEOUT_MS
/** For the tests: the per-request timeout, ms. */
export function setRpcTimeoutMs(ms: number) { rpcTimeoutMs = ms }
/**
 * A signal that aborts after `ms`: `AbortSignal.timeout` where the browser has it (Chrome 103, Firefox 100, Safari 16),
 * an AbortController and a timer where it has not.
 */
export function timeoutSignal(ms: number): AbortSignal {
    if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms)
    const c = new AbortController()
    const timer = setTimeout(() => c.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms)
    ;(timer as unknown as { unref?: () => void }).unref?.()   // Node (the tests): the timer does not hold the process
    return c.signal
}
/** One signal that aborts when any of `signals` does: `AbortSignal.any` where the browser has it (Chrome 116, Firefox 124, Safari 17.4), listeners where it has not. */
function anySignal(signals: AbortSignal[]): AbortSignal {
    if (typeof AbortSignal.any === 'function') return AbortSignal.any(signals)
    const c = new AbortController()
    for (const s of signals) {
        if (s.aborted) { c.abort(s.reason); break }
        s.addEventListener('abort', () => c.abort(s.reason), { once: true })
    }
    return c.signal
}
/** `init` with a timeout signal added; the caller's own signal, if any, is kept. */
function timed(init: RequestInit | undefined): RequestInit {
    const timeout = timeoutSignal(rpcTimeoutMs)
    return { ...init, signal: init?.signal ? anySignal([init.signal, timeout]) : timeout }
}

/**
 * How long a read waits for an endpoint that has answered NOTHING on this page — no question of the probe, no read —
 * once another endpoint HAS answered on this page. An endpoint that takes the connection and never answers would
 * otherwise hold a page's first read for the whole `RPC_TIMEOUT_MS` with a working endpoint next in the list. Five
 * seconds: four times an honest answer (0.5–1.2 s). An endpoint that has answered anything is slow, not silent, and
 * keeps the whole time; and while no other endpoint has answered, every endpoint keeps it — a slow line is slow for
 * all of them. (A result of the probe kept from the page before is no answer on this page: there the rule waits for a
 * read to another endpoint.)
 */
export const OVERTAKEN_AFTER_MS = 5_000
let overtakenAfterMs = OVERTAKEN_AFTER_MS
/** For the tests. */
export function setOvertakenAfterMs(ms: number) { overtakenAfterMs = ms }
/**
 * The watch over one read: `signal` aborts the read when the rule above gives its endpoint up — the endpoint is then
 * noted as silent for the next pages too (`noteSilent`) — and `done` ends the watch when the read has ended on its
 * own. For an endpoint that has answered the watch ends by itself: at once, or the moment it answers another read
 * while this one is on its way.
 */
function overtaken(e: Endpoint): { signal: AbortSignal; done: () => void } {
    const c = new AbortController()
    const t0 = Date.now()
    let off = () => { /* set below */ }
    let timer: ReturnType<typeof setTimeout> | undefined
    const done = () => { off(); clearTimeout(timer) }
    const look = () => {
        if (healthOf(e.id).answered) { done(); return }
        if (Date.now() - t0 < overtakenAfterMs || !allEndpoints().some(o => o.id !== e.id && healthOf(o.id).state === 'ok' && healthOf(o.id).answered)) return
        done()
        noteSilent(e.id)
        c.abort(new DOMException('No answer while another endpoint answers', 'TimeoutError'))
    }
    off = onRpcChange(look)
    // a timer can fire a millisecond before the clock says its time is up: it then waits for what is left
    const arm = (ms: number) => {
        timer = setTimeout(() => {
            const left = overtakenAfterMs - (Date.now() - t0)
            if (left > 0) arm(left); else look()
        }, ms)
        ;(timer as unknown as { unref?: () => void }).unref?.()   // Node (the tests): the timer does not hold the process
    }
    arm(overtakenAfterMs)
    look()
    return { signal: c.signal, done }
}

/**
 * An endpoint given up on as silent is not asked first on the NEXT pages either: the static export loads every page
 * afresh, and each of them would wait its five seconds anew. The endpoint's id and the time until which it rests are
 * kept in this tab's sessionStorage — an id, never an address; not on a shared origin (the storage rule) — and a page
 * that starts inside that time starts with the endpoint resting as `down`. A minute at the most: a poisoned entry
 * could call an endpoint "down" for that long and no longer, and the probe of the new page sets an endpoint that
 * answers again back to `ok` at once. The probe's result kept for the next page goes with the note: it says "ok" of
 * this endpoint, and applied there it would stand over the note — the next page probes afresh.
 */
const SILENT_KEY = 'nippinSilent'
export const SILENT_REST_MS = 60_000
function noteSilent(id: string) {
    if (typeof window === 'undefined' || isSharedOrigin()) return
    try {
        window.sessionStorage.setItem(SILENT_KEY, JSON.stringify({ ...silentNotes(), [id]: Date.now() + SILENT_REST_MS }))
        window.sessionStorage.removeItem(PROBE_KEY)
    } catch { /* no storage: the next page learns it anew */ }
}
/** What is noted: endpoint id → until when it rests; only ids of this list, only times that lie ahead and no more than the rest ahead. */
function silentNotes(): Record<string, number> {
    const out: Record<string, number> = {}
    try {
        const kept = JSON.parse(window.sessionStorage.getItem(SILENT_KEY) ?? '{}') as Record<string, unknown>
        const now = Date.now()
        for (const e of allEndpoints()) { const until = kept?.[e.id]; if (typeof until === 'number' && until > now && until <= now + SILENT_REST_MS) out[e.id] = until }
    } catch { /* no storage, or nothing readable in it: nothing noted */ }
    return out
}
let silentRead = false
/** Applies the notes once a page, before its first read: an endpoint noted as silent rests as `down` until its time. */
function readSilentNotes() {
    if (silentRead) return
    silentRead = true
    if (typeof window === 'undefined' || isSharedOrigin()) return
    for (const [id, until] of Object.entries(silentNotes())) {
        const h = healthOf(id)
        if (h.state === 'untested') { h.state = 'down'; h.restUntil = until; h.note = 'no answer on the page before' }
    }
}
/** Forgets the notes and reads them anew at the next read (the tests). */
export function forgetSilentNotes() { silentRead = false }

/**
 * The pause between the starts of two requests to an endpoint marked `oneAtATime` (a burst is refused there now and then
 * — and one refusal rests the endpoint for everything). One second: with a request started every 450 ms, four of ten
 * were answered 429; with one every 1,000 ms, none of ten.
 */
export const ONE_AT_A_TIME_GAP_MS = 1_000
let oneAtATimeGapMs = ONE_AT_A_TIME_GAP_MS
/** For the tests. */
export function setOneAtATimeGapMs(ms: number) { oneAtATimeGapMs = ms }
const turns = new Map<string, Promise<void>>()
/**
 * EVERY request to such an endpoint — the probe's questions, the parts of a split read, the transactions of an old page,
 * a read that only fails over to it, a send — leaves after the one before it has ended, and no sooner than the pause
 * after that one's start. `start` is called when the turn comes: a request's timeout runs from then, not from the
 * moment it was asked for. Any other endpoint: at once.
 */
function inTurn<T>(e: Endpoint, start: () => Promise<T>): Promise<T> {
    if (!e.oneAtATime) return start()
    const before = turns.get(e.id) ?? Promise.resolve()
    let release!: () => void
    turns.set(e.id, new Promise<void>(r => { release = r }))
    return before.then(async () => {
        const t0 = Date.now()
        try { return await start() }
        finally { const rest = oneAtATimeGapMs - (Date.now() - t0); if (rest > 0) setTimeout(release, rest); else release() }
    })
}

/** Whether an endpoint may be tried right now. */
export function usable(e: Endpoint): boolean {
    const h = healthOf(e.id)
    if (h.state === 'blocked' || h.state === 'wrongChain') return false
    if ((h.state === 'throttled' || h.state === 'down') && Date.now() < h.restUntil) return false
    return true
}

/**
 * The endpoints in the order a request should try them now: the ones that have answered, in the order of the
 * list; then the ones that never have. An endpoint that HAS answered on this page and whose rest is over stands at its
 * place in the list again. The price is one request to learn whether it is back; `mark` doubles the rest of one that
 * is not. An endpoint that failed without ever answering stays behind the ones that work.
 */
export function orderedEndpoints(): Endpoint[] {
    readSilentNotes()
    const rank = (e: Endpoint) => {
        const h = healthOf(e.id)
        if (h.state === 'ok') return 0
        if (h.state === 'untested') return 1
        return h.answered ? 0 : 1   // resting, its rest over: back at its place if it has ever answered
    }
    return allEndpoints().filter(usable).sort((a, b) => rank(a) - rank(b))
}

/** True when no endpoint can be asked right now — the page says what is missing. */
export function noEndpointAvailable(): boolean {
    return orderedEndpoints().length === 0
}

// ---------------------------------------------------------------------------
// The failover fetch
// ---------------------------------------------------------------------------

type FetchFn = typeof fetch

/**
 * Methods a free endpoint may refuse while it serves everything else: the token page's two side reads — the largest
 * holders, and a wallet's token accounts. A 429, a 403, a 5xx or a JSON-RPC error to one of THESE moves the request on to
 * the next endpoint and is remembered per endpoint and method, but does not touch the endpoint's health.
 */
export const SIDE_METHODS = new Set(['getTokenLargestAccounts', 'getTokenAccountsByOwner'])
const refusedMethods = new Map<string, number>()   // `${endpoint id}|${method}` → not asked again before this time
/**
 * Three answers that say something about ONE REQUEST and nothing about the endpoint:
 *  - a 403 whose body is a JSON-RPC error (a negative code): the endpoint does not give this method, or not this much
 *    of it — the burn-state read of twelve accounts on the endpoint that takes ten, say. Only a 403 without such a
 *    body means "this origin is refused" and blocks the endpoint for the page.
 *  - a `getMultipleAccounts` of more accounts than the endpoint takes: it leaves in parts (lib/accounts.ts), or, when
 *    that would be more than MAX_SPLITS parts, this endpoint is passed over for this read. What an endpoint says it
 *    takes ("a maximum of 10") is learned.
 *  - a `getTransaction` that comes back with `meta` and WITHOUT `innerInstructions`: for the trade list that is no
 *    answer (a swap's event is an inner instruction). The next endpoint is asked; the endpoint is remembered for
 *    INCOMPLETE_REST_MS as not giving transactions whole. When no endpoint gives it whole, the caller gets the bare
 *    one and can see what is missing.
 */
const learnedLimits = new Map<string, number>()    // endpoint id → the most accounts it SAID it takes
/** Forgets what the endpoints said they take (the tests). */
export function forgetLearnedLimits() { learnedLimits.clear() }
const INCOMPLETE_REST_MS = 300_000
const accountLimitOf = (e: Endpoint): number | null => learnedLimits.get(e.id) ?? e.maxAccounts ?? null
/** A JSON-RPC error with a negative code in a response's body, or null. */
async function rpcErrorOf(res: Response): Promise<{ code: number; message: string } | null> {
    const b = await res.clone().json().catch(() => null) as { error?: { code?: unknown; message?: unknown } } | null
    return b && typeof b.error?.code === 'number' && b.error.code < 0 ? { code: b.error.code, message: String(b.error.message ?? '') } : null
}
/** True for a `getTransaction` result that has `meta` and no `innerInstructions`. */
async function bareTransaction(res: Response): Promise<boolean> {
    const b = await res.clone().json().catch(() => null) as { result?: { meta?: Record<string, unknown> | null } | null } | null
    return !!b?.result?.meta && b.result.meta.innerInstructions == null
}
/** The method of a single JSON-RPC request body; null for a batch or anything unreadable. */
function methodOf(init: RequestInit | undefined): string | null {
    try {
        const body = JSON.parse(String(init?.body ?? '')) as { method?: unknown }
        return !Array.isArray(body) && typeof body?.method === 'string' ? body.method : null
    } catch { return null }
}
/** Forgets which endpoint refused which side method (the user changed the endpoint; the tests). */
export function forgetRefusedMethods() { refusedMethods.clear() }

/**
 * The `fetch` the Connection is built with. The URL web3.js passes is the
 * Connection's own endpoint and is IGNORED: the request body goes to the
 * first usable endpoint; a 429 (throttled), 403 (blocked for the
 * session), 5xx or network failure (down) moves on to the next. When
 * every endpoint has refused, the last answer (or the last error) is
 * what the caller gets, so web3.js reports it as it would any failure.
 */
export const rpcFetch: FetchFn = async (_input, init) => {
    const list = orderedEndpoints()
    if (list.length === 0) throw new Error('No RPC endpoint is available')
    let lastResponse: Response | null = null
    let lastError: unknown = null
    const method = methodOf(init)
    const side = method !== null && SIDE_METHODS.has(method)
    const many = method === 'getMultipleAccounts' ? accountsAsked(init?.body)?.keys.length ?? 0 : 0
    // The second round — endpoints the first left out, asked only when the first gave nothing to return:
    //  - `remembered`: it refused this method a moment ago; asked again when NO endpoint answered or failed (better a bare answer than none)
    //  - `parts`: the read would be more than MAX_SPLITS requests there; the last resort when nobody else answered, in up to MAX_SPLITS_LAST
    const late: { e: Endpoint; why: 'remembered' | 'parts' }[] = []
    let tooMany = false
    for (let i = 0; i < list.length + late.length; i++) {
        const again = i >= list.length
        if (again && late[i - list.length].why === 'remembered' && (lastResponse || lastError)) continue
        const e = again ? late[i - list.length].e : list[i]
        if (side && e.noSideReads) continue   // it answers a side read with a 403 and the next request with a 429: not asked
        const t0 = Date.now()
        const refusedKey = `${e.id}|${method}`
        if (!again && method !== null && (refusedMethods.get(refusedKey) ?? 0) > Date.now()) { late.push({ e, why: 'remembered' }); continue }   // this endpoint refused this method a moment ago: the next one
        const limit = many ? accountLimitOf(e) : null
        if (limit !== null && many > limit * (again ? MAX_SPLITS_LAST : MAX_SPLITS)) {   // not this endpoint's read; it is not marked
            tooMany = true
            if (!again && many <= limit * MAX_SPLITS_LAST) late.push({ e, why: 'parts' })
            continue
        }
        // a stalled endpoint is `down` after rpcTimeoutMs, not waited for — and one that has answered nothing on this page is
        // given up on sooner once another endpoint answers (`overtaken`); an endpoint that takes one request at a time gets
        // it in its turn
        const send: FetchFn = (u, i) => inTurn(e, async () => {
            const watch = overtaken(e)
            try { return await fetch(u, timed({ ...i, signal: i?.signal ? anySignal([i.signal, watch.signal]) : watch.signal })) }
            finally { watch.done() }
        })
        try {
            let res = limit !== null && many > limit ? await splitAccounts(send, e.http, init, limit, e.oneAtATime === true) : await send(e.http, init)
            // what the endpoint says about ONE request
            if (!side && method !== null && (res.status === 403 || res.status === 200)) {
                const err = res.status === 403 || many ? await rpcErrorOf(res) : null
                const said = err && many ? limitSaid(err.message) : null
                if (said !== null && said < many && many <= said * MAX_SPLITS) {
                    learnedLimits.set(e.id, said)
                    res = await splitAccounts(send, e.http, init, said, e.oneAtATime === true)
                } else if ((said !== null && said < many) || (res.status === 403 && err)) {
                    if (said !== null && said < many) {   // it takes too few for this read: the next endpoint — and this one as the last resort
                        learnedLimits.set(e.id, said)
                        if (!again && many <= said * MAX_SPLITS_LAST && !late.some(l => l.e === e)) late.push({ e, why: 'parts' })
                    } else refusedMethods.set(refusedKey, Date.now() + REST_DOWN_MS)
                    // it answered: alive, at its place in the list for everything else
                    const h0 = healthOf(e.id); if (h0.state !== 'ok') { h0.latencyMs = Date.now() - t0; mark(e.id, 'ok', 0, null) } else h0.answered = true
                    lastResponse = res; continue
                }
                if (method === 'getTransaction' && res.status === 200 && await bareTransaction(res)) {
                    refusedMethods.set(refusedKey, Date.now() + INCOMPLETE_REST_MS)
                    const h0 = healthOf(e.id); if (h0.state !== 'ok') { h0.latencyMs = Date.now() - t0; mark(e.id, 'ok', 0, null) } else h0.answered = true
                    lastResponse = res; continue
                }
            }
            const h = healthOf(e.id)
            // The probe's verdict may have landed while this request was on its way (a page's first reads start together
            // with the probe). It stands: an answer from another chain is never handed on, and neither verdict is set back
            // to "ok" by a request that happened to be answered.
            if (h.state === 'wrongChain') { lastError = new Error('The endpoint answers for another chain'); continue }
            if (h.state === 'blocked') { lastResponse = res; continue }
            if (side) {
                // a side method refused says nothing about the endpoint: it stays in the list for everything else
                const refusedFor = res.status === 429 ? REST_THROTTLED_MS : res.status === 403 ? Infinity : res.status >= 500 ? REST_DOWN_MS
                    : (await res.clone().json().then(b => Boolean((b as { error?: unknown } | null)?.error), () => false)) ? REST_DOWN_MS : 0
                if (refusedFor) { refusedMethods.set(refusedKey, Date.now() + refusedFor); lastResponse = res; continue }
                return res
            }
            if (res.status === 429) { mark(e.id, 'throttled', REST_THROTTLED_MS, 'HTTP 429'); lastResponse = res; continue }
            if (res.status === 403) { mark(e.id, 'blocked', 0, 'HTTP 403'); lastResponse = res; continue }
            if (res.status >= 500) { mark(e.id, 'down', REST_DOWN_MS, `HTTP ${res.status}`); lastResponse = res; continue }
            if (h.state !== 'ok') { h.latencyMs = Date.now() - t0; mark(e.id, 'ok', 0, null) } else h.answered = true
            return res
        } catch (err) {
            if (side) { refusedMethods.set(refusedKey, Date.now() + REST_DOWN_MS); lastError = err; continue }
            mark(e.id, 'down', REST_DOWN_MS, (err as Error)?.message?.slice(0, 80) ?? 'network error')
            lastError = err
        }
    }
    if (lastResponse) return lastResponse
    throw lastError ?? new Error(tooMany ? `No RPC endpoint takes ${many} accounts in one read` : 'No RPC endpoint answered')
}

/**
 * A Connection bound to ONE endpoint, no failover — for what has to know
 * which endpoint it speaks to: a send through each, the second opinion on
 * a transaction's result and on the lookup table, the probe.
 */
const singles = new Map<string, Connection>()
export function connectionFor(e: Endpoint): Connection {
    let c = singles.get(e.id)
    if (!c) {
        c = new Connection(e.http, { commitment: 'confirmed', disableRetryOnRateLimit: true, fetch: ((input, init) => inTurn(e, () => fetch(input, timed(init)))) as FetchFn })
        singles.set(e.id, c)
    }
    return c
}

/** Two different usable endpoints, the first preferred — or one, or none. */
export function twoEndpoints(): Endpoint[] {
    return orderedEndpoints().slice(0, 2)
}

/** The usable endpoints that keep history far back — asked for what the others no longer hold. */
export function deepHistoryEndpoints(): Endpoint[] {
    return orderedEndpoints().filter(e => e.deepHistory === true)
}
/**
 * True while an endpoint that keeps history RESTS: it cannot be asked at this moment and will be asked again, so what it
 * holds has not been read. One under a verdict — another chain, a refusal of this app — does not rest: it is not asked
 * again on this page.
 */
export function deepHistoryResting(): boolean {
    return allEndpoints().some(e => e.deepHistory === true && !usable(e) && healthOf(e.id).state !== 'blocked' && healthOf(e.id).state !== 'wrongChain')
}
/** What a node answered to one `sendTransaction`: its result, or its JSON-RPC error — the code with it. */
export type SendAnswer = { result: string } | { error: { code: number; message: string; data?: unknown } }
/**
 * One `sendTransaction` to ONE endpoint, with the node's answer as it gave it. web3.js's `sendRawTransaction` keeps the
 * error's message and drops its CODE, and the code is what tells a node's refusal from any other error (`lib/tx.ts`,
 * `REFUSAL_CODES`) — so the first send is asked here, in the words of the JSON-RPC interface: the same request web3.js
 * makes, field for field. Resolves when the node ANSWERED in JSON-RPC, with its result or its error. Throws when there is
 * no such answer — no connection, the timeout, an HTTP status that is not 2xx, a body that is neither: the caller reads
 * that as no word about the transaction. The request leaves the way this endpoint's other requests leave
 * (`connectionFor`): in its turn, under the timeout. `base64`: the signed transaction.
 */
export async function sendTransactionTo(e: Endpoint, base64: string, opts: { skipPreflight: boolean; maxRetries: number }): Promise<SendAnswer> {
    const config: Record<string, unknown> = { encoding: 'base64', maxRetries: opts.maxRetries }
    if (opts.skipPreflight) config.skipPreflight = true
    config.preflightCommitment = opts.skipPreflight ? 'processed' : 'confirmed'
    const init: RequestInit = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'sendTransaction', params: [base64, config] }) }
    const res = await inTurn(e, () => fetch(e.http, timed(init)))
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`.trim())
    const answer = await res.json() as { result?: unknown; error?: { code?: unknown; message?: unknown; data?: unknown } | null } | null
    if (typeof answer?.result === 'string') return { result: answer.result }
    const error = answer?.error
    if (error && typeof error.code === 'number') return { error: { code: error.code, message: String(error.message ?? ''), data: error.data } }
    throw new Error('the endpoint answered neither a result nor an error')
}

/**
 * One question to ONE endpoint, round the failover — for a read only this endpoint can answer (history the others no longer
 * hold). Its health is kept as `rpcFetch` keeps it: a 429 rests it as throttled, any other failure as down, an answer after
 * a rest makes it `ok` again, and a verdict of the probe that landed while the question was on its way stands — the answer
 * of an endpoint on another chain, or of one that refuses this app, is not handed on. Never throws: `null` when there is no
 * answer. The JSON-RPC error -32020 ("not found") is an answer about this one question and leaves the endpoint where it
 * stands. Any other JSON-RPC error is about the endpoint and rests it as a failure does.
 */
export async function askEndpoint<T>(e: Endpoint, ask: (c: Connection) => Promise<T>): Promise<T | null> {
    const c = connectionFor(e)
    if (!usable(e)) return null
    try {
        const out = await ask(c)
        const h = healthOf(e.id)
        if (h.state === 'wrongChain' || h.state === 'blocked') return null
        if (h.state !== 'ok') { h.latencyMs = null; mark(e.id, 'ok', 0, null) } else h.answered = true
        return out
    } catch (err) {
        const msg = (err as Error)?.message ?? ''
        const code = (err as { code?: unknown } | null)?.code
        if (code === -32020) return null   // it answered: this one signature it does not hold
        if (/\b429\b|too many requests/i.test(msg)) mark(e.id, 'throttled', REST_THROTTLED_MS, 'HTTP 429')
        else mark(e.id, 'down', REST_DOWN_MS, msg.slice(0, 80) || 'no answer')
        return null
    }
}

/**
 * The SECOND endpoint's reading of one account — the second opinion on a
 * READ. One reader: the lookup table of a build that pins no hash
 * (lib/lookup.ts). `null` when there is no second endpoint, it cannot be
 * reached, or the account is absent there — the one reading then must
 * suffice.
 */
export async function secondOpinionAccount(address: PublicKey): Promise<Uint8Array | null> {
    const [, e] = twoEndpoints()
    const c = e ? connectionFor(e) : null
    if (!c || !e) return null
    // The second opinion waits `SECOND_OPINION_TIMEOUT_MS` at most (an honest answer measured 0.5–1.2 s), and an endpoint
    // that did not answer in time, or threw, rests as `down` like any failed request — the next reads do not stall on it,
    // and it is asked again after the rest.
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no second opinion within ${secondOpinionTimeoutMs} ms`)), secondOpinionTimeoutMs) })
    try {
        const info = await Promise.race([c.getAccountInfo(address), late])
        // an endpoint rested by THIS read and answering again is `ok` again — as `rpcFetch` marks the endpoints it reaches
        // (above)
        const h = healthOf(e.id)
        if (h.state === 'down' || h.state === 'throttled') { h.latencyMs = null; mark(e.id, 'ok', 0, null) } else if (h.state === 'ok') h.answered = true
        return info?.data ?? null
    } catch (err) {
        const msg = (err as Error)?.message ?? ''
        // a 429 is a throttle (10 s), as `rpcFetch` classifies it — not a 30-second "down"
        if (/\b429\b|too many requests/i.test(msg)) mark(e.id, 'throttled', REST_THROTTLED_MS, 'HTTP 429')
        else mark(e.id, 'down', REST_DOWN_MS, msg.slice(0, 80) || 'no second opinion')
        return null
    } finally { clearTimeout(timer) }
}
export const SECOND_OPINION_TIMEOUT_MS = 5_000
let secondOpinionTimeoutMs = SECOND_OPINION_TIMEOUT_MS
/** For the tests: how long the second opinion on a read may take. */
export function setSecondOpinionTimeoutMs(ms: number) { secondOpinionTimeoutMs = ms }

// ---------------------------------------------------------------------------
// The startup probe
// ---------------------------------------------------------------------------

/** Two accounts every endpoint on this cluster can serve, for the probe's `getMultipleAccounts` — two is what the smallest built-in endpoint takes in one request. */
const PROBE_ACCOUNTS = [
    new PublicKey('8iQbSoL1v7KGJRHLqtn8Nj4wnFf6qegjBtQ11oK4pump'),   // NIPPIN
    new PublicKey('G1yjUPKsytEy3ypAczD2hzsVyLPhGMHV6aECKBkF3N1k'),   // the pump pool
]
export const PROBE_ACCOUNT_COUNT = PROBE_ACCOUNTS.length

/**
 * Probes one endpoint with the four calls the app lives on, and the
 * genesis hash. Classifies: `ok`, `throttled` (a 429 among them),
 * `blocked` (403 or "personal token"/"API key" in an error), `down`
 * (no answer), `wrongChain` (another genesis). Never throws.
 */
export async function probeEndpoint(e: Endpoint, expectGenesis: string | null = CLUSTER === 'mainnet-beta' ? GENESIS_HASH['mainnet-beta'] : null): Promise<EndpointHealth> {
    const h = healthOf(e.id)
    const c = connectionFor(e)
    const t0 = Date.now()
    const call = async <T,>(f: () => Promise<T>): Promise<{ ok: true; v: T } | { ok: false; err: string }> => {
        try { return { ok: true, v: await f() } } catch (err) { return { ok: false, err: String((err as Error)?.message ?? err) } }
    }
    // an endpoint marked `oneAtATime` gets the five one after another (`inTurn`): a refused probe reads
    // "throttled", and such a result is not kept for the next page
    const [genesis, healthRes, blockhash, accounts, sigs] = await Promise.all([
        call(() => c.getGenesisHash()),
        // `getHealth` counts as answered only on HTTP 200 with the body `{"result":"ok"}` — a 200 carrying a JSON-RPC error to
        // every method (a provider's maintenance page, a hostile paste) is not an answer
        call(() => inTurn(e, () => fetch(e.http, timed({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getHealth' }) }))).then(async r => {
            if (r.status !== 200) throw new Error(`HTTP ${r.status}`)
            const body = await r.json().catch(() => null) as { result?: unknown; error?: { message?: string } } | null
            if (body?.result !== 'ok') throw new Error(`getHealth: ${body?.error?.message ?? JSON.stringify(body?.result ?? body)}`.slice(0, 80))
            return r.status
        })),
        call(() => c.getLatestBlockhash('confirmed')),
        call(() => c.getMultipleAccountsInfo(PROBE_ACCOUNTS)),
        call(() => c.getSignaturesForAddress(PROBE_ACCOUNTS[1], { limit: 1 })),
    ])
    h.latencyMs = Date.now() - t0
    h.genesis = genesis.ok ? genesis.v : null
    const results = [genesis, healthRes, blockhash, accounts, sigs]
    const errs = results.filter(r => !r.ok).map(r => (r as { err: string }).err)
    // getHealth is the LEAST load-bearing call — a node that serves the blockhash and the reads is usable even if getHealth alone
    // 429s or errors. The throttle/down decision is driven by the load-bearing calls (genesis, blockhash, the two reads); getHealth
    // only adds a note and the 403/api-key block signal.
    const load = [genesis, blockhash, accounts, sigs]
    const loadErrs = load.filter(r => !r.ok).map(r => (r as { err: string }).err)
    if (expectGenesis && genesis.ok && genesis.v !== expectGenesis) {
        h.state = 'wrongChain'; h.note = `genesis ${genesis.v.slice(0, 8)}…`; h.restUntil = 0
    } else if (errs.some(x => /(^|: )(HTTP )?403\b|\b403 forbidden\b|personal token|api key/i.test(x))) {
        // the STATUS 403 ("403 Forbidden: …" from web3.js, "HTTP 403" from the getHealth call), not the three digits anywhere:
        // "Node is behind by 1403 slots" read as "refuses this app" for the session
        h.state = 'blocked'; h.note = errs[0] ?? 'HTTP 403'; h.restUntil = 0
    } else if (loadErrs.some(x => /429|too many/i.test(x))) {
        h.state = 'throttled'; h.note = 'HTTP 429'; h.restUntil = Date.now() + REST_THROTTLED_MS
    } else if (loadErrs.length === load.length || !blockhash.ok) {
        // `ok` means the BLOCKHASH call answered — the one call no transaction can do without; an endpoint that answers
        // everything else and not that one is `down`
        h.state = 'down'; h.note = blockhash.ok ? loadErrs[0] : `getLatestBlockhash: ${(blockhash as { err: string }).err}`.slice(0, 80); h.restUntil = Date.now() + REST_DOWN_MS
    } else if (errs.length > 0) {
        // answers, but not to everything (a method missing): usable, noted
        h.state = 'ok'; h.note = errs[0].slice(0, 80); h.restUntil = 0; h.answered = true
    } else {
        h.state = 'ok'; h.note = null; h.restUntil = 0; h.answered = true
    }
    notify()
    return h
}

let probing: Promise<void> | null = null
/**
 * Which probe is current: `resetProbe` moves it on, and a probe that was already in flight when the user changed the
 * endpoint does not store its result.
 */
let probeGeneration = 0
/**
 * Probes every endpoint once, in parallel; later calls return the
 * same promise. A result younger than `PROBE_KEEP_MS` in this tab's
 * sessionStorage is taken instead: the static export loads every page
 * afresh, and five calls per endpoint before the first read, on every
 * click, is what the free endpoints' per-IP limits count. A failure
 * inside the minute is caught by the failover of each request anyway.
 * Not on a shared origin (the storage rule), and only the states are
 * stored, never an address — a poisoned entry could at worst call a
 * built-in endpoint "down" for a minute.
 */
export function probeAll(): Promise<void> {
    if (!probing) {
        const kept = loadProbe()
        const generation = probeGeneration
        probing = kept
            ? Promise.resolve(kept).then(() => undefined)
            : Promise.all(allEndpoints().map(e => probeEndpoint(e))).then(() => { if (generation === probeGeneration) storeProbe() })
    }
    return probing
}
/** Forgets the probe so the next `probeAll` runs again (after the user changed the endpoint); a probe still in flight will not store its result. */
export function resetProbe() {
    probing = null
    probeGeneration++
    forgetRefusedMethods()
    try { window.sessionStorage.removeItem(PROBE_KEY); window.sessionStorage.removeItem(SILENT_KEY) } catch { /* no storage: nothing to forget */ }
}

const PROBE_KEEP_MS = 60_000
const PROBE_KEY = 'nippinProbe'
type StoredProbe = { at: number; health: Record<string, EndpointHealth> }
const STATES: EndpointState[] = ['untested', 'ok', 'throttled', 'down', 'blocked', 'wrongChain']

/**
 * True once the page is being left: leaving while the startup probe is in flight aborts its requests, every endpoint
 * reads `down`, and the dying page must not store that.
 */
let leaving = false
/** What `pagehide` sets and `pageshow` clears (exported for the tests). */
export function setLeaving(v: boolean) { leaving = v }
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', () => setLeaving(true))
    window.addEventListener('pageshow', () => setLeaving(false))
}

function storeProbe() {
    if (typeof window === 'undefined' || isSharedOrigin()) return
    // never the result of a page that is going away, and never a `down` or `throttled` verdict: those are of the moment
    // (an aborted or a rate-limited probe), and kept for a minute they cost the next page its endpoints — it probes again
    if (leaving || allEndpoints().some(e => ['down', 'throttled'].includes(healthOf(e.id).state))) return
    try {
        const out: Record<string, EndpointHealth> = {}
        for (const e of allEndpoints()) out[e.id] = { ...healthOf(e.id) }
        window.sessionStorage.setItem(PROBE_KEY, JSON.stringify({ at: Date.now(), health: out } satisfies StoredProbe))
    } catch { /* private window, quota: the next page probes again */ }
}

/** The kept result, applied to the health map, or null when absent, stale, or not of this list. */
function loadProbe(): true | null {
    if (typeof window === 'undefined' || isSharedOrigin()) return null
    try {
        const raw = window.sessionStorage.getItem(PROBE_KEY)
        if (!raw) return null
        const s = JSON.parse(raw) as StoredProbe
        if (typeof s?.at !== 'number' || Date.now() - s.at > PROBE_KEEP_MS || Date.now() < s.at) return null
        const ids = allEndpoints().map(e => e.id)
        if (!s.health || typeof s.health !== 'object' || ids.some(id => !s.health[id])) return null
        for (const id of ids) {
            const h = s.health[id]
            if (!STATES.includes(h.state)) return null
            const mine = healthOf(id)
            mine.state = h.state
            mine.restUntil = typeof h.restUntil === 'number' ? h.restUntil : 0
            mine.latencyMs = typeof h.latencyMs === 'number' ? h.latencyMs : null
            mine.note = typeof h.note === 'string' ? h.note.slice(0, 120) : null
            mine.genesis = typeof h.genesis === 'string' ? h.genesis.slice(0, 64) : null
        }
        notify()
        return true
    } catch { return null }
}

/** A snapshot for the Verify footer and the RPC field: every endpoint with its health. */
export function rpcSnapshot(): { endpoint: Endpoint; health: EndpointHealth }[] {
    return allEndpoints().map(endpoint => ({ endpoint, health: healthOf(endpoint.id) }))
}
