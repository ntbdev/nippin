/**
 * How many accounts one `getMultipleAccounts` may carry — and what to do when a read wants more.
 *
 * The RPC's own limit is a hundred. The free endpoints take fewer, and each says so in its own way: one answers HTTP 403
 * with "A maximum of 10 accounts is allowed", one answers "Too many inputs provided; max 50" on some of its nodes, one
 * answers 429 from the third account on.
 *
 * One layer, under every reader: a `getMultipleAccounts` with more keys than the endpoint takes leaves as several
 * requests of at most that many, sent together, and comes back as ONE answer — every account in its place, the lowest
 * slot of the parts as its slot. A part that fails is the failure of the whole read: nothing is handed on half.
 * The readers (and the SDKs' own multi-account reads) stay as they are.
 *
 * The parts are read a moment apart at worst, so two accounts of one read can be a slot apart where one request gave
 * one slot. Every figure the app derives from such a read is one endpoint's word about one moment already; what a
 * transaction may take is bounded by the amounts it carries, not by this read.
 */

type FetchFn = typeof fetch
type Body = { jsonrpc?: string; id?: unknown; method?: string; params?: unknown[] }

/** More parts than this and the endpoint is not the one to ask for this read (`lib/rpc.ts` passes it over)… */
export const MAX_SPLITS = 5
/** …unless no other endpoint answered: then up to this many (ten requests of ten at once passed on the endpoint of ten). */
export const MAX_SPLITS_LAST = 10

/** The keys of a single `getMultipleAccounts` request body; null for anything else. */
export function accountsAsked(body: unknown): { rpc: Body; keys: unknown[] } | null {
    try {
        const rpc = JSON.parse(String(body ?? '')) as Body
        if (Array.isArray(rpc) || rpc?.method !== 'getMultipleAccounts' || !Array.isArray(rpc.params) || !Array.isArray(rpc.params[0])) return null
        return { rpc, keys: rpc.params[0] as unknown[] }
    } catch { return null }
}

/** The limit an endpoint names in its refusal — "A maximum of 10 accounts is allowed", "Too many inputs provided; max 50" — or null. */
export function limitSaid(message: unknown): number | null {
    const m = /\bmax(?:imum)?(?:\s+of)?\s*:?\s*(\d{1,3})\b/i.exec(String(message ?? ''))
    const n = m ? Number(m[1]) : 0
    return n >= 1 && n < 100 ? n : null
}

/**
 * Sends one `getMultipleAccounts` as requests of at most `max` keys and joins the answers. The first part that is not
 * a plain result is returned as it came (its status, its body), so the caller sees that failure and no half answer.
 * `inTurn`: the parts one after another (an endpoint that refuses a burst), stopping at the first that fails.
 */
export async function splitAccounts(fetchFn: FetchFn, url: RequestInfo | URL, init: RequestInit | undefined, max: number, inTurn = false): Promise<Response> {
    const asked = accountsAsked(init?.body)
    if (!asked || asked.keys.length <= max || max < 1) return fetchFn(url, init)
    const { rpc, keys } = asked
    const parts: unknown[][] = []
    for (let i = 0; i < keys.length; i += max) parts.push(keys.slice(i, i + max))
    const ask = async (part: unknown[], i: number) => {
        const res = await fetchFn(url, { ...init, body: JSON.stringify({ ...rpc, id: `${String(rpc.id ?? 0)}.${i}`, params: [part, ...(rpc.params as unknown[]).slice(1)] }) })
        if (!res.ok) return { res, value: null as unknown[] | null, context: null as { slot?: number } | null }
        const j = await res.clone().json().catch(() => null) as { result?: { context?: { slot?: number }; value?: unknown[] } } | null
        const value = Array.isArray(j?.result?.value) && j!.result!.value!.length === part.length ? j!.result!.value! : null
        return { res, value, context: j?.result?.context ?? null }
    }
    let answers: Awaited<ReturnType<typeof ask>>[] = []
    if (inTurn) for (let i = 0; i < parts.length; i++) { const a = await ask(parts[i], i); answers.push(a); if (a.value === null) break }
    else answers = await Promise.all(parts.map(ask))
    const failed = answers.find(a => a.value === null)
    if (failed) return failed.res
    const slots = answers.map(a => a.context?.slot).filter((s): s is number => typeof s === 'number')
    const context = { ...(answers[0].context ?? {}), ...(slots.length ? { slot: Math.min(...slots) } : {}) }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: rpc.id ?? null, result: { context, value: answers.flatMap(a => a.value!) } }), { status: 200, headers: { 'content-type': 'application/json' } })
}

/**
 * A `fetch` for a plain Connection (the launch scripts): no read leaves with more than `max` accounts. Ten is the
 * limit of the built-in list's first endpoint — and the endpoint a script is pointed at with `--rpc` is the
 * operator's choice.
 */
export function withAccountLimit(fetchFn: FetchFn, max = 10): FetchFn {
    return ((url, init) => accountsAsked(init?.body) ? splitAccounts(fetchFn, url, init, max) : fetchFn(url, init)) as FetchFn
}
