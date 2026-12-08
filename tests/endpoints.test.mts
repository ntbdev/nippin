/**
 * THE ENDPOINTS AS THEY ANSWER TODAY
 *
 * Measured, read-only, against the built-in list: one endpoint takes ten accounts in one `getMultipleAccounts` and answers
 * more with HTTP 403 and a JSON-RPC error; one takes fifty on some of its nodes and returns most transactions without their
 * inner instructions; a third takes two and keeps weeks of history. Every rule below is driven through a fake
 * `fetch` that answers exactly as the endpoints did.
 *
 *   node tests/run.mjs endpoints.test
 */

type Rpc = { method: string; params: unknown[]; id: number }
type Answer = { status?: number; result?: unknown; error?: { code: number; message: string; data?: unknown }; html?: string } | 'network' | 'hang'
const script = new Map<string, (rpc: Rpc) => Answer | Promise<Answer>>()
const calls: { host: string; method: string; keys: number; arg: string; before: string; skip: unknown; cfg: string }[] = []
/** What a `sendTransaction` was asked with beside the bytes — its second parameter, the keys in order of their names. */
const sendConfig = (rpc: Rpc): string => rpc.method === 'sendTransaction' ? JSON.stringify(Object.entries((rpc.params?.[1] ?? {}) as Record<string, unknown>).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : ''
const HOST = { build: 'build.example', publicnode: 'solana-rpc.publicnode.com', pocket: 'solana.api.pocket.network', vibe: 'public.rpc.solanavibestation.com' }
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url
    const host = new URL(url).host
    const handler = script.get(host)
    if (!handler) throw new TypeError(`Failed to fetch (no handler for ${host}: this test asks no real endpoint)`)
    const one = JSON.parse(String(init?.body ?? '{}')) as Rpc
    calls.push({ host, method: one.method, keys: one.method === 'getMultipleAccounts' ? (one.params[0] as unknown[]).length : 0, arg: typeof one.params?.[0] === 'string' ? one.params[0] as string : '', before: String((one.params?.[1] as { before?: string } | undefined)?.before ?? ''), skip: (one.params?.[1] as { skipPreflight?: unknown } | undefined)?.skipPreflight, cfg: sendConfig(one) })
    const a = await handler(one)
    if (a === 'network') throw new TypeError('Failed to fetch')
    // no answer at all: the request ends when its own signal does (the caller's timeout), as a browser's fetch does
    if (a === 'hang') return new Promise<Response>((_, reject) => { const sig = init?.signal; if (!sig) return; const end = () => reject(sig.reason ?? new DOMException('aborted', 'AbortError')); if (sig.aborted) end(); else sig.addEventListener('abort', end, { once: true }) })
    const status = a.status ?? 200
    if (a.html !== undefined) return new Response(a.html, { status, headers: { 'content-type': 'text/html' } })
    const payload = a.error ? { jsonrpc: '2.0', id: one.id, error: a.error } : { jsonrpc: '2.0', id: one.id, result: a.result }
    return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
}) as typeof fetch

process.env.NEXT_PUBLIC_CLUSTER = 'mainnet-beta'
process.env.NEXT_PUBLIC_RPC_URL = ''
process.env.NEXT_PUBLIC_BURN_PROGRAM = '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z'

const { Keypair, PublicKey } = await import('@solana/web3.js')
const rpc = await import('../lib/rpc.ts')
rpc.setOneAtATimeGapMs(0)   // the pause between two requests to the endpoint that takes two a second: tried on its own in section 5
const accounts = await import('../lib/accounts.ts')
const { connection } = await import('../lib/constants.ts')

const line = (c = '-', n = 92) => c.repeat(n)
let checks = 0, failures = 0
const t = (name: string, ok: boolean, note = '') => { checks++; if (!ok) failures++; console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name}${note ? `   [${note}]` : ''}`) }
const section = (s: string) => console.log(`\n${line()}\n${s}\n${line()}`)

const KEYS = Array.from({ length: 120 }, () => Keypair.generate().publicKey)
/** An account's answer that names its own key, so that an order can be checked. */
const acc = (k: string) => ({ data: [Buffer.from(k).toString('base64'), 'base64'], executable: false, lamports: 1, owner: '11111111111111111111111111111111', rentEpoch: 0, space: k.length })
const GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
/** An endpoint that answers everything, and a `getMultipleAccounts` of up to `max` keys; beyond that as `over` says. */
const node = (max: number, over: (n: number) => Answer, slot = 100, more: (r: Rpc) => Answer | null = () => null) => (r: Rpc): Answer => {
    const m = more(r); if (m) return m
    switch (r.method) {
        case 'getHealth': return { result: 'ok' }
        case 'getGenesisHash': return { result: GENESIS }
        case 'getLatestBlockhash': return { result: { context: { slot }, value: { blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N', lastValidBlockHeight: 1_000 } } }
        case 'getMultipleAccounts': { const keys = r.params[0] as string[]; return keys.length > max ? over(keys.length) : { result: { context: { slot }, value: keys.map(acc) } } }
        case 'getSignaturesForAddress': return { result: [] }
        default: return { result: null }
    }
}
const TEN = (): Answer => ({ status: 403, error: { code: -32602, message: 'A maximum of 10 accounts is allowed. No limit on a dedicated node: https://example.org' } })
const FIFTY = (): Answer => ({ error: { code: -32602, message: 'Too many inputs provided; max 50' } })
const TWO = (): Answer => ({ status: 429, html: '<html><head><title>429 Too Many Requests</title></head></html>' })
const fresh = () => { for (const e of rpc.allEndpoints()) { const h = rpc.healthOf(e.id); h.state = 'untested'; h.restUntil = 0; h.answered = false } rpc.forgetRefusedMethods(); rpc.forgetLearnedLimits(); calls.length = 0 }
const asked = (host: string, method = 'getMultipleAccounts') => calls.filter(c => c.host === host && c.method === method)
const named = (infos: ({ data: Buffer } | null)[]) => infos.map(i => i ? i.data.toString() : null)

try {
    // ---------------------------------------------------------------------------------------------------------------
    section('1. THE BUILT-IN LIST: three endpoints that answer HTTP, each with what it takes')
    {
        const eps = rpc.allEndpoints()
        t('three built-in endpoints answer HTTP, in this order: PublicNode, Pocket, Vibe Station', eps.map(e => e.id).join(',') === 'publicnode,pocket,vibestation', eps.map(e => e.id).join(','))
        const by = Object.fromEntries(eps.map(e => [e.id, e]))
        t('each carries the most accounts it takes in one request — 10, 50 and 2 (measured)', by.publicnode?.maxAccounts === 10 && by.pocket?.maxAccounts === 50 && by.vibestation?.maxAccounts === 2)
        t('Vibe Station is the one marked as keeping history far back, at its public HTTPS address', by.vibestation?.deepHistory === true && by.vibestation?.http === `https://${HOST.vibe}` && !by.publicnode?.deepHistory && !by.pocket?.deepHistory)
        t('the probe asks for no more accounts than the smallest of them takes', rpc.PROBE_ACCOUNT_COUNT <= 2, String(rpc.PROBE_ACCOUNT_COUNT))
    }

    // ---------------------------------------------------------------------------------------------------------------
    section('2. A READ OF MANY ACCOUNTS IS SPLIT TO WHAT THE ENDPOINT TAKES — the burn state reads twelve, the lists a hundred')
    {
        script.set(HOST.publicnode, node(10, TEN)); script.set(HOST.pocket, node(50, FIFTY)); script.set(HOST.vibe, node(2, TWO)); fresh()
        const twelve = KEYS.slice(0, 12)
        const infos = await connection.getMultipleAccountsInfo(twelve)
        t('twelve accounts through the app\'s connection: answered, each account in its place', named(infos).join() === twelve.map(k => k.toBase58()).join())
        t('…by the FIRST endpoint, in two requests of ten and two — and no other endpoint was asked', asked(HOST.publicnode).map(c => c.keys).join('+') === '10+2' && asked(HOST.pocket).length === 0 && asked(HOST.vibe).length === 0, calls.map(c => `${c.host.split('.')[0]}:${c.keys}`).join(' '))
        t('…and the first endpoint is not blocked: it is "ok"', rpc.healthOf('publicnode').state === 'ok' && rpc.usable(rpc.allEndpoints()[0]))
        fresh()
        const forty = KEYS.slice(0, 40)
        const got = await connection.getMultipleAccountsInfo(forty)
        t('forty accounts: four requests of ten to the first endpoint, the answers joined in order', asked(HOST.publicnode).map(c => c.keys).join('+') === '10+10+10+10' && named(got).join() === forty.map(k => k.toBase58()).join())
        fresh()
        const hundred = KEYS.slice(0, 100)
        const all = await connection.getMultipleAccountsInfo(hundred)
        t('a hundred (a page of the catalog) would be ten requests there — more than five parts: that endpoint is passed over, the next takes them in two of fifty',
            asked(HOST.publicnode).length === 0 && asked(HOST.pocket).map(c => c.keys).join('+') === '50+50' && named(all).join() === hundred.map(k => k.toBase58()).join(), calls.map(c => `${c.host.split('.')[0]}:${c.keys}`).join(' '))
        t('…and the endpoint that was passed over is not marked for it', rpc.healthOf('publicnode').state !== 'blocked' && rpc.healthOf('publicnode').state !== 'down' && rpc.healthOf('publicnode').state !== 'throttled', rpc.healthOf('publicnode').state)
        // the first two out: the third takes ten accounts as five requests of two, and no more than that
        script.set(HOST.publicnode, () => 'network'); script.set(HOST.pocket, () => 'network'); fresh()
        const ten = KEYS.slice(0, 10)
        const viaThird = await connection.getMultipleAccountsInfo(ten)
        t('with the first two not answering, ten accounts come from the third in five requests of two', asked(HOST.vibe).map(c => c.keys).join('+') === '2+2+2+2+2' && named(viaThird).join() === ten.map(k => k.toBase58()).join())
        // …one after another: it takes two requests a second and refuses a burst now and then
        {
            let now = 0, most = 0
            const inner = node(2, TWO)
            script.set(HOST.vibe, async (r) => { now++; most = Math.max(most, now); await new Promise(res => setTimeout(res, 5)); now--; return inner(r) }); fresh()
            await connection.getMultipleAccountsInfo(ten)
            t('…and the third gets its parts ONE AFTER ANOTHER (never two requests of one read in flight)', most === 1 && asked(HOST.vibe).length === 5, `most ${most}`)
            script.set(HOST.vibe, node(2, TWO))
        }
        // the last resort: an endpoint that was passed over for too many parts is asked after all when nobody else answered — in up to ten
        fresh()
        const viaThird12 = await connection.getMultipleAccountsInfo(twelve).catch(e => String((e as Error).message))
        t('twelve are six requests there: more than five, so the third is passed over first — and asked as the LAST RESORT when the others gave no answer (the burn state is read)',
            Array.isArray(viaThird12) && asked(HOST.vibe).map(c => c.keys).join('+') === '2+2+2+2+2+2' && named(viaThird12 as never).join() === twelve.map(k => k.toBase58()).join(), String(viaThird12).slice(0, 70))
        fresh()
        let threw = ''
        try { await connection.getMultipleAccountsInfo(KEYS.slice(0, 22)) } catch (e) { threw = String((e as Error).message) }
        t('…twenty-two would be eleven: more than ten parts, the third is not asked at all and the read fails', threw !== '' && asked(HOST.vibe).length === 0, threw.slice(0, 70))
        fresh(); rpc.healthOf('publicnode').state = 'blocked'; rpc.healthOf('pocket').state = 'blocked'
        threw = ''
        try { await connection.getMultipleAccountsInfo(KEYS.slice(0, 22)) } catch (e) { threw = String((e as Error).message) }
        t('…and when it is the only endpoint left, the failure says what it is: "No RPC endpoint takes 22 accounts in one read"', /No RPC endpoint takes 22 accounts in one read/.test(threw) && asked(HOST.vibe).length === 0, threw.slice(0, 70))
        fresh()
        t('…the third is still usable afterwards (single reads, transactions and signatures go on)', rpc.usable(rpc.allEndpoints().find(e => e.id === 'vibestation')!))
        script.set(HOST.publicnode, node(10, TEN)); script.set(HOST.pocket, () => 'network'); fresh()
        const page = await connection.getMultipleAccountsInfo(hundred).catch(e => String((e as Error).message))
        t('a page of a hundred with the endpoint of fifty NOT ANSWERING: the first takes it after all, in ten requests of ten (measured: ten at once pass) — the lists do not hang on one endpoint',
            Array.isArray(page) && asked(HOST.publicnode).map(c => c.keys).join('+') === Array(10).fill('10').join('+') && named(page as never).join() === hundred.map(k => k.toBase58()).join(), String(page).slice(0, 70))
        script.set(HOST.pocket, node(50, FIFTY)); fresh()
        await connection.getMultipleAccountsInfo(hundred)
        t('…and with the endpoint of fifty answering, the first is still passed over for a hundred (two requests there, not ten here)', asked(HOST.publicnode).length === 0 && asked(HOST.pocket).length === 2)
        script.set(HOST.publicnode, node(10, TEN)); script.set(HOST.pocket, node(50, FIFTY))
    }
    {
        // a part that fails makes the whole read fail on that endpoint — nothing is handed on half
        let n = 0
        script.set(HOST.publicnode, node(10, TEN, 100, (r) => r.method === 'getMultipleAccounts' && ++n === 2 ? { status: 429 } : null)); fresh()
        const twenty = KEYS.slice(0, 20)
        const infos = await connection.getMultipleAccountsInfo(twenty)
        t('one part of a split read answered 429: the endpoint rests as throttled and the NEXT endpoint answers the whole read', rpc.healthOf('publicnode').state === 'throttled' && asked(HOST.pocket).map(c => c.keys).join() === '20' && named(infos).join() === twenty.map(k => k.toBase58()).join())
        script.set(HOST.publicnode, node(10, TEN))
    }
    {
        // the slot of a joined answer is the lowest of its parts
        let n = 0
        const res = await accounts.splitAccounts((async (_u: unknown, init?: RequestInit) => {
            const b = JSON.parse(String(init!.body)) as Rpc; n++
            return new Response(JSON.stringify({ jsonrpc: '2.0', id: b.id, result: { context: { slot: n === 1 ? 205 : 203, apiVersion: 'x' }, value: (b.params[0] as string[]).map(acc) } }), { status: 200 })
        }) as typeof fetch, 'https://x.example', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 'abc', method: 'getMultipleAccounts', params: [KEYS.slice(0, 5).map(k => k.toBase58()), { encoding: 'base64', commitment: 'confirmed' }] }) }, 3)
        const j = await res.json() as { id: string; result: { context: { slot: number }; value: unknown[] } }
        t('a joined answer carries the request\'s own id, every account, and the LOWEST slot of its parts', j.id === 'abc' && j.result.value.length === 5 && j.result.context.slot === 203 && n === 2)
        t('what an endpoint SAYS it takes is read out of its refusal: "A maximum of 10 accounts…" → 10, "…max 50" → 50, a sentence without a figure → nothing',
            accounts.limitSaid('A maximum of 10 accounts is allowed. No limit on a dedicated node') === 10 && accounts.limitSaid('Too many inputs provided; max 50') === 50 && accounts.limitSaid('Method not found') === null && accounts.limitSaid('max 0') === null)
        const plain = accounts.withAccountLimit(globalThis.fetch, 10)
        script.set('script.example', node(10, TEN)); calls.length = 0
        const r2 = await plain('https://script.example/', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'getMultipleAccounts', params: [KEYS.slice(0, 12).map(k => k.toBase58()), { encoding: 'base64' }] }) })
        const j2 = await r2.json() as { result: { value: unknown[] } }
        t('the same layer for a script\'s plain connection: twelve accounts leave as ten and two', asked('script.example').map(c => c.keys).join('+') === '10+2' && j2.result.value.length === 12)
        calls.length = 0
        await plain('https://script.example/', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'getAccountInfo', params: [KEYS[0].toBase58()] }) })
        await plain('https://script.example/', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'getMultipleAccounts', params: [KEYS.slice(0, 10).map(k => k.toBase58())] }) })
        t('…any other request, and a read of ten or fewer, goes out as it is', calls.length === 2 && calls[1].keys === 10)
    }
    {
        // an endpoint whose limit is not known says it: learned, and the same read answered by the same endpoint
        script.set(HOST.publicnode, node(4, () => ({ status: 403, error: { code: -32602, message: 'A maximum of 4 accounts is allowed.' } }))); fresh()
        const nine = KEYS.slice(0, 9)
        const infos = await connection.getMultipleAccountsInfo(nine)
        t('an endpoint that refuses nine and says "a maximum of 4": the limit is learned and the SAME endpoint answers in parts of four — not blocked, nobody else asked',
            named(infos).join() === nine.map(k => k.toBase58()).join() && asked(HOST.publicnode).map(c => c.keys).join('+') === '9+4+4+1' && asked(HOST.pocket).length === 0 && rpc.healthOf('publicnode').state === 'ok', asked(HOST.publicnode).map(c => c.keys).join('+'))
        calls.length = 0
        await connection.getMultipleAccountsInfo(nine)
        t('…and the next read is split at once (no second refusal)', asked(HOST.publicnode).map(c => c.keys).join('+') === '4+4+1')
        // a limit said that is too small for five parts: the others first — and when none answers, the same read from this endpoint after all
        script.set(HOST.publicnode, node(3, () => ({ status: 403, error: { code: -32602, message: 'A maximum of 3 accounts is allowed.' } }))); script.set(HOST.pocket, () => 'network'); script.set(HOST.vibe, () => 'network'); fresh()
        const twenty = KEYS.slice(0, 20)
        const late = await connection.getMultipleAccountsInfo(twenty).catch(e => String((e as Error).message))
        t('an endpoint that says "a maximum of 3" to a read of twenty (seven parts): the others are asked first; none answers — the SAME read is answered by it after all, in parts of three',
            Array.isArray(late) && named(late as never).join() === twenty.map(k => k.toBase58()).join() && asked(HOST.publicnode).slice(-7).map(c => c.keys).join('+') === '3+3+3+3+3+3+2' && asked(HOST.pocket).length === 1, String(late).slice(0, 60) + ' | ' + asked(HOST.publicnode).map(c => c.keys).join('+'))
        script.set(HOST.publicnode, node(10, TEN)); script.set(HOST.pocket, node(50, FIFTY)); script.set(HOST.vibe, node(2, TWO))
    }

    // ---------------------------------------------------------------------------------------------------------------
    section('3. A 403 THAT REFUSES ONE REQUEST IS NOT A 403 THAT REFUSES THE APP')
    {
        script.set(HOST.publicnode, node(10, TEN, 100, (r) => r.method === 'getProgramAccounts' ? { status: 403, error: { code: -32601, message: 'Method is not available on this endpoint' } } : null))
        script.set(HOST.pocket, node(50, FIFTY, 100, (r) => r.method === 'getProgramAccounts' ? { result: [] } : null)); fresh()
        const got = await connection.getProgramAccounts(new PublicKey('11111111111111111111111111111111'))
        t('a 403 with a JSON-RPC error in it (a method this endpoint does not give) moves THIS request to the next endpoint', Array.isArray(got) && asked(HOST.pocket, 'getProgramAccounts').length === 1)
        t('…and the endpoint stays in the list for everything else', rpc.healthOf('publicnode').state !== 'blocked' && rpc.usable(rpc.allEndpoints()[0]), rpc.healthOf('publicnode').state)
        calls.length = 0
        await connection.getProgramAccounts(new PublicKey('11111111111111111111111111111111'))
        await connection.getLatestBlockhash()
        t('…the refusal is remembered for that method (the next such request goes straight on), any other request goes to the first endpoint',
            asked(HOST.publicnode, 'getProgramAccounts').length === 0 && asked(HOST.publicnode, 'getLatestBlockhash').length === 1)
        script.set(HOST.publicnode, () => ({ status: 403, html: 'Access forbidden' })); fresh()
        await connection.getLatestBlockhash()
        t('a 403 without such an answer (the endpoint refuses this origin) blocks the endpoint for the page', rpc.healthOf('publicnode').state === 'blocked')
        script.set(HOST.publicnode, () => ({ status: 403, error: { code: 403, message: 'Access forbidden' } })); fresh()
        await connection.getLatestBlockhash()
        t('…and so does a 403 whose JSON carries the HTTP code as its error (what the public Labs node sends a foreign page)', rpc.healthOf('publicnode').state === 'blocked')
        script.set(HOST.publicnode, node(10, TEN)); script.set(HOST.pocket, node(50, FIFTY))
    }

    // ---------------------------------------------------------------------------------------------------------------
    section('4. A TRANSACTION WITHOUT ITS INNER INSTRUCTIONS IS NOT A TRANSACTION READ')
    {
        const whole = { slot: 5, blockTime: 1, version: 0, transaction: { signatures: ['s'], message: { accountKeys: [], instructions: [], recentBlockhash: '11111111111111111111111111111111', header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 0 } } }, meta: { err: null, fee: 5000, innerInstructions: [], logMessages: [], preBalances: [], postBalances: [], loadedAddresses: { writable: [], readonly: [] } } }
        const bare = { ...whole, meta: { err: null, fee: 5000, preBalances: [], postBalances: [] } }
        const ask = (h: string) => asked(h, 'getTransaction').length
        const SIG = '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW'
        script.set(HOST.publicnode, node(10, TEN, 100, (r) => r.method === 'getTransaction' ? { result: bare } : null))
        script.set(HOST.pocket, node(50, FIFTY, 100, (r) => r.method === 'getTransaction' ? { result: whole } : null)); fresh()
        const got = await connection.getTransaction(SIG, { maxSupportedTransactionVersion: 1 })
        t('the first endpoint returns the transaction without inner instructions: the next endpoint is asked and ITS whole answer is handed on', got?.meta?.innerInstructions !== undefined && got?.meta?.innerInstructions !== null && ask(HOST.publicnode) === 1 && ask(HOST.pocket) === 1)
        calls.length = 0
        await connection.getTransaction(SIG, { maxSupportedTransactionVersion: 1 })
        t('…remembered: the next transaction is asked of the endpoint that gives them whole, at once', ask(HOST.publicnode) === 0 && ask(HOST.pocket) === 1)
        t('…and the endpoint that gave it bare stays in the list for everything else', rpc.healthOf('publicnode').state === 'ok')
        script.set(HOST.pocket, node(50, FIFTY, 100, (r) => r.method === 'getTransaction' ? { result: bare } : null))
        script.set(HOST.vibe, node(2, TWO, 100, (r) => r.method === 'getTransaction' ? { result: bare } : null)); fresh()
        const none = await connection.getTransaction(SIG, { maxSupportedTransactionVersion: 1 })
        t('no endpoint has it whole: the caller gets the bare one (it can see that the inner instructions are missing) — every endpoint was asked once', none !== null && (none.meta as { innerInstructions?: unknown }).innerInstructions == null && ask(HOST.publicnode) + ask(HOST.pocket) + ask(HOST.vibe) === 3)
        calls.length = 0
        const again = await connection.getTransaction(SIG, { maxSupportedTransactionVersion: 1 })
        t('…and with every endpoint remembered as giving them bare, a transaction is still asked for (once) rather than not at all', again !== null && calls.filter(c => c.method === 'getTransaction').length === 1)
        script.set(HOST.publicnode, node(10, TEN, 100, (r) => r.method === 'getTransaction' ? { result: null } : null)); fresh()
        const unknown = await connection.getTransaction(SIG, { maxSupportedTransactionVersion: 1 })
        t('a transaction the endpoint does not know (null) is an answer, not a refusal: nobody else is asked', unknown === null && ask(HOST.pocket) === 0)
        script.set(HOST.publicnode, node(10, TEN)); script.set(HOST.pocket, node(50, FIFTY)); script.set(HOST.vibe, node(2, TWO))
    }

    // ---------------------------------------------------------------------------------------------------------------
    section('5. THE TRADE LIST: A BARE TRANSACTION IS UNREAD; OLDER HISTORY IS ASKED OF THE ENDPOINT THAT KEEPS IT; THE END IS NAMED')
    {
        const { tradesPage } = await import('../lib/trades.ts')
        const { QUOTES } = await import('../lib/constants.ts')
        const pool = Keypair.generate().publicKey, now = 1_763_000_000
        const row = (name: string, unix: number) => ({ signature: name, slot: unix, err: null as unknown, memo: null, blockTime: unix, confirmationStatus: 'finalized' })
        const recent = Array.from({ length: 7 }, (_, i) => row(`recent${i}`, now - i * 60))                 // newest first; the oldest is 360 s old
        const older = Array.from({ length: 25 }, (_, i) => row(`older${i}`, now - 200_000 - i * 60))
        // a landed transaction that holds no swap (the paging is what is tried here; what a trade reads as is app-pins's section 8)
        const whole = { slot: 5, blockTime: 1, version: 'legacy', transaction: { signatures: ['s'], message: { accountKeys: ['11111111111111111111111111111111'], instructions: [], recentBlockhash: '11111111111111111111111111111111', header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 0 } } }, meta: { err: null, fee: 5000, innerInstructions: [], logMessages: [], preBalances: [], postBalances: [] } }
        const bare = { ...whole, meta: { err: null, fee: 5000, preBalances: [], postBalances: [] } }
        const holds = (list: ReturnType<typeof row>[], tx: unknown = whole) => (r: Rpc): Answer | null => {
            if (r.method === 'getSignaturesForAddress') { const cfg = r.params[1] as { limit: number; before?: string }; const from = cfg.before ? list.findIndex(s => s.signature === cfg.before) + 1 : 0; return { result: cfg.before && from === 0 ? [] : list.slice(from, from + cfg.limit) } }
            if (r.method === 'getTransaction') return { result: list.some(s => s.signature === r.params[0]) ? tx : null }
            return null
        }
        // The endpoint that keeps history, as measured. Its recent ledger holds the first `local` rows. Asked WITHOUT a start: those rows alone (the
        // page is cut where the ledger ends) — or, when the ledger holds none of the address, the newest of its long-term store. Asked on
        // from a row INSIDE the ledger: the rest of the ledger, and from the ledger's last row the long-term store. Asked on from a row
        // of the long-term store: JSON-RPC error -32020 — one page of it is all that can be had.
        const keeps = (list: ReturnType<typeof row>[], local: number, tx: unknown = whole) => (r: Rpc): Answer | null => {
            if (r.method === 'getSignaturesForAddress') {
                const cfg = r.params[1] as { limit: number; before?: string }
                if (!cfg.before) return { result: local > 0 ? list.slice(0, Math.min(local, cfg.limit)) : list.slice(0, cfg.limit) }
                const i = list.findIndex(x => x.signature === cfg.before)
                if (i < 0 || i >= local) return { error: { code: -32020, message: `Transaction ${cfg.before} not found` } }
                return { result: i + 1 < local ? list.slice(i + 1, Math.min(local, i + 1 + cfg.limit)) : list.slice(i + 1, i + 1 + cfg.limit) }
            }
            if (r.method === 'getTransaction') return { result: list.some(x => x.signature === r.params[0]) ? tx : null }
            return null
        }
        const at = (host: string, method: string) => calls.filter(c => c.host === host && c.method === method)
        const trades = await import('../lib/trades.ts')
        const forget = () => trades.forgetDeepLists()
        const page = (cursor: unknown, since?: number) => tradesPage({ curvePool: pool, dammPool: null, aIsBase: true, quote: QUOTES.SOL, cursor: cursor as never, limit: 20, since })
        script.set(HOST.publicnode, node(10, TEN, 100, holds(recent))); script.set(HOST.pocket, node(50, FIFTY, 100, holds(recent))); script.set(HOST.vibe, node(2, TWO, 100, keeps([...recent, ...older], 12))); fresh()
        forget()
        const p1 = await page(null, now - 300_000)
        t('a short page from the usual endpoint is not the end: the endpoint that keeps history is asked WITHOUT a start — a start older than its ledger is an error there — then on from its OWN last row, through its ledger into ONE page of its long-term store; a start in that store is refused, and that is where its list ends',
            at(HOST.vibe, 'getSignaturesForAddress').map(c => c.before).join() === ',older4,older24' && at(HOST.vibe, 'getSignaturesForAddress').every(c => !c.before.startsWith('recent')), JSON.stringify(at(HOST.vibe, 'getSignaturesForAddress').map(c => c.before)))
        t('…the seven recent transactions were read at the usual endpoint, the twenty-five older ones at the one that has them — what the list had already shown is not read twice',
            at(HOST.publicnode, 'getTransaction').length === 7 && at(HOST.vibe, 'getTransaction').length === 25 && at(HOST.vibe, 'getTransaction').every(c => c.arg.startsWith('older')) && at(HOST.publicnode, 'getTransaction').every(c => c.arg.startsWith('recent')))
        t('…a long-term page SHORTER than what was asked for is the rest of the pool: "the pool\'s first transaction", not "where history ends" — nothing is counted unread, and the refused start has not rested the endpoint',
            p1.cursor.exhausted === true && p1.cursor.end === 'start' && p1.unread === 0 && rpc.healthOf('vibestation').state !== 'down', `${JSON.stringify(p1.cursor)} ${rpc.healthOf('vibestation').state}`)
        calls.length = 0
        const p2 = await page({ source: 'curve', before: 'older9', exhausted: false, deep: 'vibestation' }, now - 300_000)
        t('a list that already reads from that endpoint goes on from the row it stands at, out of what the session has read there: no list is asked for again (it is 228 KB for a thousand rows), the usual endpoints are not asked for signatures they do not hold',
            at(HOST.vibe, 'getSignaturesForAddress').length === 0 && at(HOST.publicnode, 'getSignaturesForAddress').length === 0 && at(HOST.vibe, 'getTransaction').length === 15 && p2.cursor.exhausted === true && p2.cursor.end === 'start', JSON.stringify(p2.cursor))
        calls.length = 0; forget()
        const p2b = await page({ source: 'curve', before: 'older9', exhausted: false, deep: 'vibestation' }, now - 300_000)
        t('…and in a session that has not (a reload): the same rows, the list read there once more from its start',
            at(HOST.vibe, 'getSignaturesForAddress').map(c => c.before).join() === ',older4,older24' && at(HOST.vibe, 'getTransaction').length === 15 && at(HOST.vibe, 'getTransaction').every(c => Number(c.arg.slice(5)) >= 10) && p2b.cursor.end === 'start', JSON.stringify(at(HOST.vibe, 'getSignaturesForAddress').map(c => c.before)))
        // NO ANSWER from the endpoint a list is read from is not the end of the list
        {
            const standing = { source: 'curve', before: 'older9', exhausted: false, deep: 'vibestation' }
            const outcome = (p: Promise<{ cursor: unknown }>) => p.then(r => ({ thrown: false, cursor: JSON.stringify(r.cursor) }), () => ({ thrown: true, cursor: '' }))
            script.set(HOST.vibe, node(2, TWO, 100, r => r.method === 'getSignaturesForAddress' ? TWO() : null)); fresh(); forget()
            const silent = await outcome(page(standing, now - 300_000))
            t('a list read from the endpoint that keeps history, and that endpoint answers its question with a 429: the read FAILS — the page says the trades could not be read — and the list is not called ended; the usual endpoints are not asked for rows they do not hold',
                silent.thrown && rpc.healthOf('vibestation').state === 'throttled' && at(HOST.publicnode, 'getSignaturesForAddress').length === 0, silent.cursor)
            const resting = await outcome(tradesPage({ curvePool: pool, dammPool: Keypair.generate().publicKey, aIsBase: true, quote: QUOTES.SOL, cursor: { source: 'damm', before: 'older9', exhausted: false, deep: 'vibestation' } as never, limit: 20 }))
            t('…and while it RESTS (it is in no list of usable endpoints then), for a graduated token\'s pool: the same — the list does not jump to the curve\'s trades and leave the pool\'s older ones out', resting.thrown && !rpc.usable(rpc.allEndpoints().find(e => e.id === 'vibestation')!), resting.cursor)
            script.set(HOST.vibe, node(2, TWO, 100, keeps([...recent, ...older], 12))); fresh(); forget()
            const back = await page(standing, now - 300_000)
            t('…asked again from the same row once it answers: the fifteen rows after it, to the pool\'s first transaction', at(HOST.vibe, 'getTransaction').length === 15 && back.cursor.exhausted === true && back.cursor.end === 'start', JSON.stringify(back.cursor))
        }
        // a pool nobody has traded for days: the usual endpoints hold nothing of it, and neither does the recent ledger of the one that keeps history
        script.set(HOST.publicnode, node(10, TEN, 100, holds([]))); script.set(HOST.pocket, node(50, FIFTY, 100, holds([]))); script.set(HOST.vibe, node(2, TWO, 100, keeps(older, 0))); fresh(); forget()
        const quiet = await page(null, now - 300_000)
        t('a pool with no trade for days: nothing at the usual endpoints — its whole list comes from the endpoint that keeps history, asked without a starting signature',
            at(HOST.vibe, 'getSignaturesForAddress').map(c => c.before).join() === ',older24' && at(HOST.vibe, 'getTransaction').length === 25 && quiet.cursor.exhausted === true && quiet.cursor.end === 'start', JSON.stringify(at(HOST.vibe, 'getSignaturesForAddress').map(c => c.before)))
        {
            const made = row('made0', now + 50)
            script.set(HOST.publicnode, node(10, TEN, 100, holds([made]))); script.set(HOST.pocket, node(50, FIFTY, 100, holds([made]))); script.set(HOST.vibe, node(2, TWO, 100, keeps([made, ...older], 1))); fresh()
            const again = await page(null, now - 300_000)
            t('a trade made in that pool, and the list read anew while the walk is kept: the kept walk does not hold the new row, so that list is walked ONCE more — the older trades are still there, under the new one',
                at(HOST.publicnode, 'getTransaction').map(c => c.arg).join() === 'made0' && at(HOST.vibe, 'getTransaction').length === 25 && at(HOST.vibe, 'getSignaturesForAddress').map(c => c.before).join() === ',made0,older24' && again.cursor.exhausted === true && again.cursor.end === 'start',
                `${at(HOST.vibe, 'getTransaction').length} read there, lists asked ${JSON.stringify(at(HOST.vibe, 'getSignaturesForAddress').map(c => c.before))}; ${JSON.stringify(again.cursor)}`)
        }
        // more than one page of the long-term store cannot be had: a thousand rows there, and the start for the next page is refused
        {
            const big = Array.from({ length: 1_005 }, (_, i) => row(`big${i}`, now - 300_000 - i))
            script.set(HOST.vibe, node(2, TWO, 100, keeps(big, 0))); fresh(); forget()
            const vibe = rpc.allEndpoints().find(e => e.id === 'vibestation')!
            const far = await trades.deepSignatures(vibe, pool)
            t('a pool with more than a thousand old transactions: one page of a thousand is read, the start for the next is refused — the list is NOT called whole (the page says "older trades may exist")',
                !!far && far.rows.length === 1_000 && far.whole === false && at(HOST.vibe, 'getSignaturesForAddress').map(c => c.before).join() === ',big999' && rpc.healthOf('vibestation').state !== 'down', far ? `${far.rows.length} rows, whole ${far.whole}` : 'no answer')
            // the usual endpoint's last row lies before everything the other one can give: nothing to add, and no claim that the list is whole
            script.set(HOST.publicnode, node(10, TEN, 100, holds([row('elsewhere', now - 900_000)]))); script.set(HOST.pocket, node(50, FIFTY, 100, holds([row('elsewhere', now - 900_000)]))); script.set(HOST.vibe, node(2, TWO, 100, keeps(big, 0))); fresh(); forget()
            const cut = await page(null)
            t('a list that already stands further back than that endpoint reaches (a busy pool: its answer is its recent ledger): nothing is added, nothing shown twice, and the end is "where history ends"',
                at(HOST.vibe, 'getTransaction').length === 0 && cut.cursor.exhausted === true && cut.cursor.end === 'history', JSON.stringify(cut.cursor))
        }
        // what is NEW: the trades made after the list was read
        {
            const live = [row('new1', now + 30), row('new0', now + 10), ...recent]
            let untilAsked: (string | undefined)[] = []
            // asked "until" a signature it does not hold, each of the three endpoints answers a JSON-RPC error, not rows (-32020 "not found"; one of them
            // -32011 at another hour)
            const since = (list: ReturnType<typeof row>[]) => (r: Rpc): Answer | null => {
                if (r.method === 'getSignaturesForAddress') { const cfg = r.params[1] as { limit: number; until?: string }; untilAsked.push(cfg.until); const end = cfg.until ? list.findIndex(x => x.signature === cfg.until) : -1; if (cfg.until && end < 0) return { error: { code: -32020, message: `Transaction ${cfg.until} not found` } }; return { result: (end < 0 ? list : list.slice(0, end)).slice(0, cfg.limit) } }
                if (r.method === 'getTransaction') return { result: list.some(x => x.signature === r.params[0]) ? whole : null }
                return null
            }
            script.set(HOST.publicnode, node(10, TEN, 100, since(recent))); script.set(HOST.pocket, node(50, FIFTY, 100, since(recent))); script.set(HOST.vibe, node(2, TWO)); fresh()
            const ask = (until: string | null, limit = 20) => trades.tradesSince({ pool, source: 'curve', aIsBase: true, quote: QUOTES.SOL, until, limit })
            const first = await tradesPage({ curvePool: pool, dammPool: null, aIsBase: true, quote: QUOTES.SOL, cursor: null, limit: 20, since: now - 400 })
            t('a page read from the start names the newest transaction it saw — the mark the next look asks from', first.newest === 'recent0', String(first.newest))
            calls.length = 0; untilAsked = []
            const idle = await ask('recent0')
            t('nothing new since the list was read: ONE request, no transaction read, the mark stays', idle.trades.length === 0 && idle.unread === 0 && idle.newest === 'recent0' && idle.gap === false && calls.length === 1 && untilAsked.join() === 'recent0', `${calls.length} request(s), until ${untilAsked.join()}`)
            script.set(HOST.publicnode, node(10, TEN, 100, since(live))); script.set(HOST.pocket, node(50, FIFTY, 100, since(live))); fresh(); calls.length = 0
            const two = await ask('recent0')
            t('two transactions since: those two are read and no other, and the mark moves to the newest', two.newest === 'new1' && two.gap === false && at(HOST.publicnode, 'getTransaction').map(c => c.arg).join() === 'new1,new0' && two.unread === 0, at(HOST.publicnode, 'getTransaction').map(c => c.arg).join())
            calls.length = 0
            const crowded = await ask('recent0', 1)
            t('more new ones than one look reads: said as a gap — the page reads its list anew instead of showing a list with a hole — and a look that finds a gap reads none of them', crowded.gap === true && crowded.trades.length === 0 && at(HOST.publicnode, 'getTransaction').length === 0, `${at(HOST.publicnode, 'getTransaction').length} read`)
            const told = (e: unknown) => String((e as Error)?.message ?? e)
            script.set(HOST.publicnode, node(10, TEN, 100, since([]))); script.set(HOST.pocket, node(50, FIFTY, 100, since([]))); fresh(); untilAsked = []
            const still = await ask('older0').catch(told)
            t('a mark the endpoint does not hold (a pool with no trade for days): its error is not the look\'s end — the pool is asked once more WITHOUT a mark; nothing there is nothing new, and the mark stays',
                typeof still !== 'string' && still.trades.length === 0 && still.newest === 'older0' && still.gap === false && untilAsked.join() === 'older0,', typeof still === 'string' ? still : `asked until ${JSON.stringify(untilAsked)}`)
            const made = [row('made0', now + 50)]
            script.set(HOST.publicnode, node(10, TEN, 100, since(made))); script.set(HOST.pocket, node(50, FIFTY, 100, since(made))); fresh()
            const one = await ask('older0').catch(told)
            t('…a trade made in that pool since: it is read, and the mark moves to it — a signature the endpoint holds, so the next look is one request again',
                typeof one !== 'string' && one.newest === 'made0' && one.gap === false && at(HOST.publicnode, 'getTransaction').map(c => c.arg).join() === 'made0', typeof one === 'string' ? one : String(one.newest))
            const filled = Array.from({ length: 10 }, (_, k) => row(`filled${k}`, now + 100 - k))
            script.set(HOST.publicnode, node(10, TEN, 100, since(filled))); script.set(HOST.pocket, node(50, FIFTY, 100, since(filled))); fresh()
            const many = await ask('older0', 1).catch(told)
            t('…as many rows as the look asked for (ten signatures to each transaction it reads) and the mark not among them: more may lie behind — a gap, as with a mark that is held', typeof many !== 'string' && many.gap === true && at(HOST.publicnode, 'getTransaction').length === 0, typeof many === 'string' ? many : '')
            // the endpoints differ: one that refuses the question with a mark and holds the mark all the same
            script.set(HOST.publicnode, node(10, TEN, 100, r => r.method === 'getSignaturesForAddress' && (r.params[1] as { until?: string }).until ? { error: { code: -32011, message: 'Transaction history is not available from this node' } } : since(live)(r))); fresh()
            const above = await ask('recent0').catch(told)
            t('…and where the list asked without a mark holds the mark: what stands above it is read and nothing else — no row the page already shows',
                typeof above !== 'string' && above.newest === 'new1' && above.gap === false && at(HOST.publicnode, 'getTransaction').map(c => c.arg).join() === 'new1,new0', typeof above === 'string' ? above : at(HOST.publicnode, 'getTransaction').map(c => c.arg).join())
            // transactions that FAILED stand in a pool's list and are never read: they use up no look
            const failedRow = (name: string, unix: number) => ({ ...row(name, unix), err: { InstructionError: [0, { Custom: 1 }] } })
            const noisy = [...Array.from({ length: 30 }, (_, k) => failedRow(`failed${k}`, now + 90 - k)), ...live]
            script.set(HOST.publicnode, node(10, TEN, 100, since(noisy))); script.set(HOST.pocket, node(50, FIFTY, 100, since(noisy))); fresh()
            const through = await ask('recent0').catch(told)
            t('thirty failed transactions and two that landed since the mark, for a look that reads twenty: no gap — the two are read, no failed one is, and the mark moves to the newest signature',
                typeof through !== 'string' && through.gap === false && through.newest === 'failed0' && at(HOST.publicnode, 'getTransaction').map(c => c.arg).join() === 'new1,new0', typeof through === 'string' ? through : at(HOST.publicnode, 'getTransaction').map(c => c.arg).join())
            const flood = [...Array.from({ length: 200 }, (_, k) => failedRow(`flood${k}`, now + 400 - k)), ...live]
            script.set(HOST.publicnode, node(10, TEN, 100, since(flood))); script.set(HOST.pocket, node(50, FIFTY, 100, since(flood))); fresh()
            const full = await ask('recent0').catch(told)
            t('…failed ones enough to fill the answer (two hundred signatures are asked for): what lies behind them is not known — a gap, and nothing is read', typeof full !== 'string' && full.gap === true && at(HOST.publicnode, 'getTransaction').length === 0)
            const page8 = (await import('node:fs')).readFileSync(new URL('../components/TokenDetail.tsx', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
            t('the token page looks every fifteen seconds, puts what is new on top of the rows it has — the pages "Load more" fetched stay — and reads the list anew only on a gap',
                /tradesSince\(/.test(page8) && /setInterval\(look, 15_000\)/.test(page8) && /setRows\(prev => \[\.\.\.fresh, \.\.\.prev\]\)/.test(page8) && /if \(r\.gap\) \{ void loadMore\(true\); return \}/.test(page8))
            t('…a look does nothing while a read of the list is under way, and drops its answer when one began meanwhile',
                /if \(busy \|\| reads\.current\.under > 0 \|\| /.test(page8) && /if \(reads\.current\.begun !== begun\) return/.test(page8) && /reads\.current\.under\+\+; reads\.current\.begun\+\+/.test(page8) && /finally \{ reads\.current\.under--; setLoading\(false\) \}/.test(page8))
        }
        script.set(HOST.publicnode, node(10, TEN, 100, holds(recent))); script.set(HOST.pocket, node(50, FIFTY, 100, holds(recent)))
        script.set(HOST.vibe, () => 'network'); fresh(); forget()
        const p3 = await page(null, now - 300_000)
        t('the endpoint that keeps history does not answer, and the oldest trade seen is long after the pool began: the list ends "where the endpoints\' history ends"', p3.cursor.exhausted === true && p3.cursor.end === 'history', JSON.stringify(p3.cursor))
        fresh()
        const p4 = await page(null, now - 400)
        t('…the same, but the oldest transaction seen is the pool\'s own beginning (within two minutes of it): the list is whole', p4.cursor.exhausted === true && p4.cursor.end === 'start', JSON.stringify(p4.cursor))
        fresh()
        const p5 = await page(null)
        t('…and when the pool\'s beginning is not known, a list that could not be followed back is not called whole', p5.cursor.end === 'history')
        script.set(HOST.publicnode, node(10, TEN, 100, holds(recent, bare))); script.set(HOST.pocket, node(50, FIFTY, 100, holds(recent, bare))); fresh()
        const p6 = await page(null, now - 400)
        t('seven transactions that every endpoint returns without inner instructions: seven UNREAD, not seven "no trade"', p6.unread === 7 && p6.trades.length === 0, `unread ${p6.unread}`)
        // the pace at the endpoint that keeps history: one read at a time, a pause between two
        {
            let now_ = 0, most = 0; const starts: number[] = []
            const inner = node(2, TWO, 100, keeps([...recent, ...older], 12))
            script.set(HOST.publicnode, node(10, TEN, 100, holds(recent))); script.set(HOST.pocket, node(50, FIFTY, 100, holds(recent)))
            script.set(HOST.vibe, async (r) => { if (r.method !== 'getTransaction') return inner(r); starts.push(Date.now()); now_++; most = Math.max(most, now_); await new Promise(res => setTimeout(res, 3)); now_--; return inner(r) }); fresh()
            rpc.setOneAtATimeGapMs(25)
            await page({ source: 'curve', before: 'older9', exhausted: false, deep: 'vibestation' }, now - 300_000)
            const gaps = starts.slice(1).map((s, i) => s - starts[i])
            t('the transactions of an old page are read there ONE AT A TIME with a pause between two starts (it takes two requests a second; one refusal rests it and the rest of the page would be unread)',
                starts.length === 15 && most === 1 && Math.min(...gaps) >= 20, `${starts.length} reads, most in flight ${most}, smallest gap ${Math.min(...gaps)} ms`)
            t('…the pause is one second as built (measured: a request started every 450 ms — four of ten answered 429; every 1,000 ms — none)', rpc.ONE_AT_A_TIME_GAP_MS === 1_000, String(rpc.ONE_AT_A_TIME_GAP_MS))
            // the same rule for an ORDINARY read that reaches that endpoint because the others gave no answer: seven reads asked for at once
            script.set(HOST.publicnode, () => 'network'); script.set(HOST.pocket, () => 'network'); fresh()
            starts.length = 0; most = 0
            const got = await Promise.all(recent.map(s => connection.getTransaction(s.signature, { maxSupportedTransactionVersion: 1 }).then(x => !!x, () => false)))
            const gaps2 = starts.slice(1).map((s, i) => s - starts[i])
            t('…and for reads that only fail over to it (the first two not answering, seven transactions asked for at once): one at a time there too, the same pause',
                got.every(Boolean) && starts.length === 7 && most === 1 && Math.min(...gaps2) >= 20, `${starts.length} reads, most in flight ${most}, smallest gap ${Math.min(...gaps2)} ms`)
            rpc.setOneAtATimeGapMs(0)
        }
        // FAILED transactions in front of a pool's trades, and transactions that landed and hold no trade
        {
            const failedRow = (name: string, unix: number) => ({ ...row(name, unix), err: { InstructionError: [0, { Custom: 1 }] } })
            const front = Array.from({ length: 60 }, (_, k) => failedRow(`failed${k}`, now + 1_000 - k)), behind = Array.from({ length: 100 }, (_, k) => row(`landed${k}`, now - k * 60))
            script.set(HOST.publicnode, node(10, TEN, 100, holds([...front, ...behind]))); script.set(HOST.pocket, node(50, FIFTY, 100, holds([...front, ...behind]))); script.set(HOST.vibe, node(2, TWO)); fresh(); forget()
            const past = await page(null)
            t('sixty failed transactions in front of a pool\'s list: three pages of them ask for no transaction and are not the reading\'s three — the reading goes on and reads the sixty that landed behind them',
                at(HOST.publicnode, 'getTransaction').length === 60 && at(HOST.publicnode, 'getTransaction').every(c => c.arg.startsWith('landed')) && at(HOST.publicnode, 'getSignaturesForAddress').length === 6 && past.scanned === 120 && past.cursor.before === 'landed59' && past.cursor.exhausted === false,
                `${at(HOST.publicnode, 'getTransaction').length} read, ${at(HOST.publicnode, 'getSignaturesForAddress').length} pages, scanned ${past.scanned}, ${JSON.stringify(past.cursor)}`)
            const nothingBut = Array.from({ length: 300 }, (_, k) => failedRow(`failed${k}`, now + 1_000 - k))
            script.set(HOST.publicnode, node(10, TEN, 100, holds(nothingBut))); script.set(HOST.pocket, node(50, FIFTY, 100, holds(nothingBut))); fresh(); forget()
            const turned = await page(null)
            t('…and a list of nothing but failed ones: ten pages are turned and no more — two hundred transactions looked at, none asked for, and the list is not called ended',
                at(HOST.publicnode, 'getSignaturesForAddress').length === 10 && at(HOST.publicnode, 'getTransaction').length === 0 && turned.scanned === 200 && turned.trades.length === 0 && turned.cursor.before === 'failed199' && turned.cursor.exhausted === false,
                `${at(HOST.publicnode, 'getSignaturesForAddress').length} pages, scanned ${turned.scanned}, ${JSON.stringify(turned.cursor)}`)
            const idle = Array.from({ length: 80 }, (_, k) => row(`idle${k}`, now - k * 60))
            script.set(HOST.publicnode, node(10, TEN, 100, holds(idle))); script.set(HOST.pocket, node(50, FIFTY, 100, holds(idle))); fresh(); forget()
            const read = await page(null)
            t('transactions that LANDED and hold no trade (anyone can name a pool in a transfer to himself) are known for what they are only once read: a reading reads sixty, finds no trade, and says how many it looked at — the list goes on, and the page says that and no more',
                at(HOST.publicnode, 'getTransaction').length === 60 && read.trades.length === 0 && read.unread === 0 && read.scanned === 60 && read.cursor.before === 'idle59' && read.cursor.exhausted === false, `${at(HOST.publicnode, 'getTransaction').length} read, scanned ${read.scanned}, ${JSON.stringify(read.cursor)}`)
        }
        calls.length = 0
        const own = { getSignaturesForAddress: async () => recent, getTransaction: async () => null }
        const p7 = await tradesPage({ curvePool: pool, dammPool: null, aIsBase: true, quote: QUOTES.SOL, cursor: null, limit: 20, since: now - 400, conn: own as never })
        t('a connection handed in is the caller\'s whole world: no other endpoint is asked', calls.length === 0 && p7.unread === 7 && p7.cursor.exhausted === true)
        script.set(HOST.publicnode, node(10, TEN)); script.set(HOST.pocket, node(50, FIFTY)); script.set(HOST.vibe, node(2, TWO))
    }

    // ---------------------------------------------------------------------------------------------------------------
    section('6. AN OLD MIGRATION: THE POOL\'S FIRST TRANSACTIONS ARE ASKED OF THE ENDPOINT THAT STILL HAS THEM')
    {
        const damm = await import('../lib/damm.ts')
        const poolAddress = Keypair.generate().publicKey, holder = Keypair.generate().publicKey
        const row = (name: string) => ({ signature: name, slot: 1, err: null, memo: null, blockTime: 1, confirmationStatus: 'finalized' })
        const recent = Array.from({ length: 3 }, (_, i) => row(`r${i}`)), old = Array.from({ length: 4 }, (_, i) => row(`o${i}`))
        const sigs = (list: ReturnType<typeof row>[]) => (r: Rpc): Answer | null => {
            if (r.method === 'getSignaturesForAddress') { const cfg = r.params[1] as { limit: number; before?: string }; const from = cfg.before ? list.findIndex(s => s.signature === cfg.before) + 1 : 0; return { result: cfg.before && from === 0 ? [] : list.slice(from, from + cfg.limit) } }
            if (r.method === 'getTransaction') return { result: null }
            return null
        }
        script.set(HOST.publicnode, node(10, TEN, 100, sigs(recent))); script.set(HOST.pocket, node(50, FIFTY, 100, sigs(recent))); script.set(HOST.vibe, node(2, TWO, 100, (r) => {
            // as measured: its recent ledger holds the three recent rows and two of the old ones; a page is cut where that ledger ends
            if (r.method !== 'getSignaturesForAddress') return sigs([...recent, ...old])(r)
            const list = [...recent, ...old], cfg = r.params[1] as { limit: number; before?: string }, from = cfg.before ? list.findIndex(s => s.signature === cfg.before) + 1 : 0
            if (cfg.before && (from === 0 || from > 5)) return { error: { code: -32020, message: `Transaction ${cfg.before} not found` } }   // a start outside its ledger: an error
            return { result: from < 5 ? list.slice(from, 5) : list.slice(from, from + cfg.limit) }
        })); fresh()
        const out = await damm.positionsFromMigration({ address: poolAddress } as never, holder, 5, 4)
        const v = calls.filter(c => c.host === HOST.vibe)
        t('the list ends early at the usual endpoint and the migration is not among what it gave: the one that keeps history is asked from ITS start, on from its own last row, and one page into its long-term store — a start in that store is refused',
            v.filter(c => c.method === 'getSignaturesForAddress').map(c => c.before).join() === ',o1,o3', JSON.stringify(v.filter(c => c.method === 'getSignaturesForAddress').map(c => c.before)))
        t('…and the OLDEST transactions — the candidates for the migration — are asked for there when the usual endpoint no longer has them',
            v.filter(c => c.method === 'getTransaction').map(c => c.arg).join() === 'o3,o2,o1,o0' && out.length === 0, v.filter(c => c.method === 'getTransaction').map(c => c.arg).join())
        {
            const { QUOTES } = await import('../lib/constants.ts'); const dbcSdk = await import('@meteora-ag/dynamic-bonding-curve-sdk')
            const configWas = QUOTES.SOL.config; (QUOTES.SOL as { config: string }).config = Keypair.generate().publicKey.toBase58()
            const base = Keypair.generate().publicKey
            const curve = dbcSdk.deriveDbcPoolAddress(QUOTES.SOL.mint, base, new PublicKey(QUOTES.SOL.config))
            const anchor = PublicKey.findProgramAddressSync([Buffer.from('damm_v2'), curve.toBuffer()], dbcSdk.DYNAMIC_BONDING_CURVE_PROGRAM_ID)[0].toBase58()
            const graduated = { address: poolAddress, aIsBase: true, state: { tokenAMint: base, tokenBMint: QUOTES.SOL.mint } }
            const anchored = (list: ReturnType<typeof row>[]) => (r: Rpc): Answer | null => {
                if (r.method === 'getSignaturesForAddress') return { result: r.params[0] === anchor ? ((r.params[1] as { before?: string }).before ? [] : list) : Array.from({ length: (r.params[1] as { limit: number }).limit }, (_, i) => row(`trade${i}`)) }
                if (r.method === 'getTransaction') return { result: null }
                return null
            }
            t('the address is the one the SDK derives for the migration\'s metadata account', damm.migrationAnchor(curve).toBase58() === anchor)
            script.set(HOST.publicnode, node(10, TEN, 100, anchored([row('migration')]))); script.set(HOST.pocket, node(50, FIFTY, 100, anchored([row('migration')]))); script.set(HOST.vibe, node(2, TWO, 100, anchored([row('migration')]))); fresh()
            await damm.positionsFromMigration(graduated as never, holder)
            const lists = calls.filter(c => c.method === 'getSignaturesForAddress')
            t('a graduated pool, however many trades it has had: the lookup reads the list of the migration\'s own address — one row — and never the pool\'s',
                lists.length >= 1 && lists.every(c => c.arg === anchor) && lists.filter(c => c.host === HOST.publicnode).length === 1 && calls.filter(c => c.method === 'getTransaction' && c.arg !== 'migration').length === 0 && calls.length <= 6,
                `${calls.length} requests; lists of ${[...new Set(lists.map(c => c.arg === anchor ? 'the migration\'s address' : 'ANOTHER'))].join()}`)
            // an old migration: the usual endpoints no longer hold that row; the endpoint that keeps history does, asked without a start
            script.set(HOST.publicnode, node(10, TEN, 100, anchored([]))); script.set(HOST.pocket, node(50, FIFTY, 100, anchored([]))); script.set(HOST.vibe, node(2, TWO, 100, (r) => {
                if (r.method === 'getSignaturesForAddress') return (r.params[1] as { before?: string }).before ? { error: { code: -32020, message: 'Transaction migration not found' } } : { result: [row('migration')] }
                return r.method === 'getTransaction' ? { result: null } : null
            })); fresh()
            await damm.positionsFromMigration(graduated as never, holder)
            const vOld = calls.filter(c => c.host === HOST.vibe)
            t('a migration older than the usual endpoints\' history: the endpoint that keeps it is asked for that list without a start, and for the transaction — and is not rested by the start it refuses',
                vOld.filter(c => c.method === 'getSignaturesForAddress').every(c => c.arg === anchor) && vOld.filter(c => c.method === 'getSignaturesForAddress')[0]?.before === '' && vOld.filter(c => c.method === 'getTransaction').map(c => c.arg).join() === 'migration' && rpc.healthOf('vibestation').state !== 'down',
                JSON.stringify(vOld.map(c => `${c.method}:${c.before || c.arg.slice(0, 9)}`)))
            ;(QUOTES.SOL as { config: string }).config = configWas
        }
        script.set(HOST.publicnode, node(10, TEN)); script.set(HOST.pocket, node(50, FIFTY)); script.set(HOST.vibe, node(2, TWO))
    }

    // ---------------------------------------------------------------------------------------------------------------
    section('7. SENDING: "NOTHING WAS SENT" ONLY WHEN EVERY ENDPOINT THAT WAS ASKED SAID NO')
    {
        const { TransactionInstruction, VersionedTransaction } = await import('@solana/web3.js')
        const tx = await import('../lib/tx.ts')
        const payer = Keypair.generate()
        const fakeConn = { getLatestBlockhash: async () => ({ blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N', lastValidBlockHeight: 1_000 }), simulateTransaction: async () => ({ value: { err: null, logs: [], unitsConsumed: 1000 } }) } as never
        const built = await tx.buildTx({ payer: payer.publicKey, instructions: [new TransactionInstruction({ programId: new PublicKey('8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z'), keys: [], data: Buffer.from([1]) })], conn: fakeConn })
        const signer = { publicKey: payer.publicKey, signTransaction: async (v: InstanceType<typeof VersionedTransaction>) => { const c = VersionedTransaction.deserialize(v.serialize()); c.sign([payer]); return c } }
        const REFUSE: Answer = { error: { code: -32002, message: 'Transaction simulation failed: Blockhash not found' } }
        const sends = (a: Answer | 'take') => (r: Rpc): Answer | null => r.method === 'sendTransaction' ? (a === 'take' ? { result: 'x' } : a) : null
        const NAME: Record<string, string> = { [HOST.publicnode]: 'publicnode', [HOST.pocket]: 'pocket', [HOST.vibe]: 'vibestation', [HOST.build]: 'build' }
        const route = () => calls.filter(c => c.method === 'sendTransaction').map(c => NAME[c.host] ?? c.host).join(' → ')
        const send = async () => { try { const r = await tx.sendViaWalletDetailed(signer as never, built); return { route: r.route, signature: r.signature, kind: null as string | null } } catch (e) { return { route: null, signature: (e as { signature?: string }).signature ?? null, kind: (e as { kind?: string }).kind ?? String(e) } } }
        const set = (a: Answer | 'take', b: Answer | 'take', c: Answer | 'take') => { script.set(HOST.publicnode, node(10, TEN, 100, sends(a))); script.set(HOST.pocket, node(50, FIFTY, 100, sends(b))); script.set(HOST.vibe, node(2, TWO, 100, sends(c))); fresh() }
        set('take', 'take', 'take')
        const a = await send()
        t('the first endpoint takes the bytes: sent, and nobody else is asked', a.route === 'endpoint' && route() === 'publicnode', `${a.route} | ${route()}`)
        set('network', REFUSE, REFUSE)
        const b = await send()
        t('the first endpoint gives NO ANSWER (it may hold the bytes) and the others refuse: NOT "nothing was sent" — the transaction goes on to its confirmation with its signature',
            b.route === 'unacknowledged' && typeof b.signature === 'string' && b.kind === null, `${b.route ?? b.kind} | ${route()}`)
        t('…and each endpoint was asked itself, in the order of the list (the silent one was not hidden behind the next one\'s answer)', route() === 'publicnode → pocket → vibestation', route())
        for (const [what, first] of [['a 503', { status: 503, html: 'bad gateway' }], ['a 504', { status: 504, html: 'timeout' }], ['a 429', { status: 429, html: 'slow down' }],
            ['a body with neither a result nor an error', {}], ['a result that is no string', { result: 12345 }]] as [string, Answer][]) {
            set(first, REFUSE, REFUSE)
            const r = await send()
            t(`…the same when the first endpoint answers ${what} — no word about the transaction`, r.route === 'unacknowledged', `${r.route ?? r.kind}`)
        }
        set(REFUSE, REFUSE, REFUSE)
        const c = await send()
        t('EVERY endpoint answers with a refusal: "the endpoints refused the transaction", no signature to look up — nothing was sent', c.kind === 'sendRefused' && c.signature === null && route() === 'publicnode → pocket → vibestation', `${c.kind} | ${route()}`)
        set(REFUSE, 'take', REFUSE)
        const d = await send()
        t('the first refuses, the second takes it: sent', d.route === 'endpoint' && route() === 'publicnode → pocket', `${d.route ?? d.kind} | ${route()}`)
        set('network', 'network', 'take')
        const e = await send()
        t('two endpoints silent, the third takes it: sent — and the silent ones rest as "not answering"', e.route === 'endpoint' && route() === 'publicnode → pocket → vibestation' && rpc.healthOf('publicnode').state === 'down' && rpc.healthOf('pocket').state === 'down', `${e.route ?? e.kind} | ${rpc.healthOf('publicnode').state}`)
        set('take', 'take', 'take')
        for (const x of rpc.allEndpoints()) rpc.healthOf(x.id).state = 'blocked'
        const g = await send()
        t('no endpoint may be asked at all (every one refuses this page): "no RPC endpoint answers, nothing was sent" — the signed bytes never left the app', g.kind === 'noEndpoint' && route() === '', `${g.route ?? g.kind} | ${route()}`)
        script.set(HOST.publicnode, node(10, TEN)); script.set(HOST.pocket, node(50, FIFTY)); script.set(HOST.vibe, node(2, TWO)); fresh()
    }

    // ---------------------------------------------------------------------------------------------------------------
    section('7b. THE FIRST SEND IN EVERY COMBINATION: JITO AND THREE ENDPOINTS, EACH TAKING THE BYTES, REFUSING THEM OR SAYING NOTHING')
    {
        const { TransactionInstruction, VersionedTransaction } = await import('@solana/web3.js')
        const bs58 = (await import('bs58')).default
        const tx = await import('../lib/tx.ts')
        const payer = Keypair.generate()
        const fakeConn = { getLatestBlockhash: async () => ({ blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N', lastValidBlockHeight: 1_000 }), simulateTransaction: async () => ({ value: { err: null, logs: [], unitsConsumed: 1000 } }) } as never
        const built = await tx.buildTx({ payer: payer.publicKey, instructions: [new TransactionInstruction({ programId: new PublicKey('8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z'), keys: [], data: Buffer.from([1]) })], conn: fakeConn })
        const signer = { publicKey: payer.publicKey, signTransaction: async (v: InstanceType<typeof VersionedTransaction>) => { const c = VersionedTransaction.deserialize(v.serialize()); c.sign([payer]); return c } }
        const JITO = 'mainnet.block-engine.jito.wtf'
        const IDS = ['publicnode', 'pocket', 'vibestation'] as const
        const HOSTS = [HOST.publicnode, HOST.pocket, HOST.vibe]
        const SIG = bs58.encode(new Uint8Array(64).fill(7))
        const NAME7: Record<string, string> = { [HOST.publicnode]: 'publicnode', [HOST.pocket]: 'pocket', [HOST.vibe]: 'vibestation', [JITO]: 'jito' }
        type Says = 'take' | 'refuse' | 'silent' | 'skip' | 'none'
        // what an endpoint can do with the bytes, and what that says about them: `take` — they are out; `refuse` — the node
        // answered that it did not take them (the three codes); `silent` — no word about them; `skip` — it is not asked
        const NODE: Record<string, { a: Answer | 'take' | 'rest'; says: Says }> = {
            take: { a: 'take', says: 'take' },
            already: { a: { error: { code: -32002, message: 'Transaction simulation failed: This transaction has already been processed', data: { err: 'AlreadyProcessed', logs: [] } } }, says: 'silent' },   // out by another hand: no word about THIS send, and no refusal
            pre: { a: { error: { code: -32002, message: 'Transaction simulation failed: Blockhash not found', data: { err: 'BlockhashNotFound', logs: [] } } }, says: 'refuse' },
            sig: { a: { error: { code: -32003, message: 'Transaction signature verification failure' } }, says: 'refuse' },
            params: { a: { error: { code: -32602, message: 'invalid transaction: Transaction failed to sanitize accounts offsets correctly' } }, says: 'refuse' },
            behind: { a: { error: { code: -32005, message: 'Node is behind by 180 slots' } }, says: 'silent' },
            network: { a: 'network', says: 'silent' },
            http503: { a: { status: 503, html: 'bad gateway' }, says: 'silent' },
            rest: { a: 'rest', says: 'skip' },
        }
        const BLOCK: Record<string, { a: Answer | 'take' | null; says: Says }> = {
            none: { a: null, says: 'none' },
            take: { a: 'take', says: 'take' },
            http429: { a: { status: 429, error: { code: -32097, message: 'Rate limit exceeded. Limit: 1 per second for txn requests' } }, says: 'refuse' },
            http400: { a: { status: 400, html: 'bad request' }, says: 'refuse' },
            params: { a: { error: { code: -32602, message: 'Invalid params' } }, says: 'refuse' },
            inner: { a: { error: { code: -32603, message: 'Internal error' } }, says: 'silent' },
            http500: { a: { status: 500, html: 'oops' }, says: 'silent' },
            network: { a: 'network', says: 'silent' },
            unreadable: { a: { html: '<html>ok</html>' }, says: 'silent' },
        }
        const onSend = (a: Answer | 'take') => (r: Rpc): Answer | null => r.method === 'sendTransaction' ? (a === 'take' ? { result: SIG } : a) : null
        const arrange = (j: string, e: string[]) => {
            HOSTS.forEach((h, i) => script.set(h, node(50, FIFTY, 100, onSend(NODE[e[i]].a === 'rest' ? 'take' : NODE[e[i]].a as Answer | 'take'))))
            const b = BLOCK[j].a
            if (b === null) script.delete(JITO); else script.set(JITO, r => onSend(b)(r) ?? { result: null })
            fresh()
            IDS.forEach((id, i) => { if (NODE[e[i]].a === 'rest') { const h = rpc.healthOf(id); h.state = 'down'; h.restUntil = Date.now() + 600_000 } })
        }
        type Out = { route: string | null; kind: string | null; resend?: () => Promise<unknown> }
        const send = async (j: string): Promise<Out> => {
            try { const r = await tx.sendViaWalletDetailed(signer as never, built, undefined, { jito: j !== 'none' }); return { route: r.route, kind: null, resend: r.resend } }
            catch (err) { return { route: null, kind: (err as { kind?: string }).kind ?? String(err) } }
        }
        const sent = () => calls.filter(c => c.method === 'sendTransaction')
        // what a send is asked with beside the bytes: the app's first send and a repeat after a refusal ask the node's preflight
        // at `confirmed`, a plain repeat skips it, nobody is asked to retry, and Jito is told the encoding alone
        const WITH_PREFLIGHT = JSON.stringify([['encoding', 'base64'], ['maxRetries', 0], ['preflightCommitment', 'confirmed']])
        const WITHOUT_PREFLIGHT = JSON.stringify([['encoding', 'base64'], ['maxRetries', 0], ['preflightCommitment', 'processed'], ['skipPreflight', true]])
        const TO_JITO = JSON.stringify([['encoding', 'base64']])
        // the outcome by the rule alone, not by the code: who is asked, what the app may say, how the repeats go out
        const rule = (j: string, e: string[]) => {
            const js = BLOCK[j].says
            if (js === 'take') return { out: 'jito', asked: [] as string[], preflightOnRepeats: null as boolean | null }
            const asked: string[] = []
            let refused = false, silent = js === 'silent'
            for (let i = 0; i < 3; i++) {
                const says = NODE[e[i]].says
                if (says === 'skip') continue
                asked.push(HOSTS[i])
                if (says === 'take') return { out: js === 'none' ? 'endpoint' : 'jito-fallback', asked, preflightOnRepeats: refused }
                if (says === 'refuse') refused = true; else silent = true
            }
            if (silent) return { out: 'unacknowledged', asked, preflightOnRepeats: refused }
            return { out: refused ? 'sendRefused' : 'noEndpoint', asked, preflightOnRepeats: null }
        }
        const bad = { outcome: [] as string[], asked: [] as string[], first: [] as string[], nothingSent: [] as string[], repeats: [] as string[], rests: [] as string[] }
        // which of the endpoints a send was put to gave an ANSWER — a result, a refusal, or any other JSON-RPC error — and which none
        const ANSWERS = new Set(['take', 'already', 'pre', 'sig', 'params', 'behind'])
        const endpointOf = (id: string) => rpc.allEndpoints().find(x => x.id === id)!
        const tally: Record<string, number> = {}
        let cases = 0
        const names = Object.keys(NODE)
        for (const j of Object.keys(BLOCK)) for (const a of names) for (const b of names) for (const c of names) {
            const e = [a, b, c], label = `${j} | ${e.join(' ')}`
            cases++
            arrange(j, e)
            const out = await send(j)
            const first = sent()
            const want = rule(j, e)
            const got = out.route ?? out.kind ?? '?'
            tally[got] = (tally[got] ?? 0) + 1
            if (got !== want.out) bad.outcome.push(`${label}: ${got}, the rule says ${want.out}`)
            // Jito first when it is asked for, then the endpoints in the list's order, each once, up to the one that takes the bytes
            const wantAsked = [...(j === 'none' ? [] : [JITO]), ...want.asked]
            if (first.map(x => x.host).join(' ') !== wantAsked.join(' ')) bad.asked.push(`${label}: asked ${first.map(x => NAME7[x.host] ?? x.host).join(' → ') || 'nobody'}`)
            // every first send to an endpoint asks for the node's preflight
            if (first.some(x => x.cfg !== (x.host === JITO ? TO_JITO : WITH_PREFLIGHT))) bad.first.push(label)
            // THE RULE: "nothing was sent" — a refusal, or no endpoint — only when nobody who was handed the bytes took them or was silent
            const handed = [...(j === 'none' ? [] : [BLOCK[j].says]), ...e.map(x => NODE[x].says).filter((x, i) => first.some(f => f.host === HOSTS[i]))]
            if (out.kind !== null && handed.some(x => x !== 'refuse')) bad.nothingSent.push(`${label}: ${out.kind}`)
            if (out.kind !== null && out.kind !== 'sendRefused' && out.kind !== 'noEndpoint') bad.outcome.push(`${label}: threw ${out.kind}`)
            // an endpoint that ANSWERED the send stays in use, whatever it answered — the confirmation needs it as a witness; one that gave no answer rests
            IDS.forEach((id, i) => {
                if (!first.some(f => f.host === HOSTS[i])) return
                if (rpc.usable(endpointOf(id)) !== ANSWERS.has(e[i])) bad.rests.push(`${label}: ${id} ${rpc.usable(endpointOf(id)) ? 'in use' : 'rests'} after "${e[i]}"`)
            })
            // the repeats: the same bytes to every endpoint that could be asked, never to Jito — without the preflight, unless an endpoint has refused them
            if ((out.resend !== undefined) !== (want.preflightOnRepeats !== null)) bad.repeats.push(`${label}: ${out.resend ? 'a' : 'no'} way to repeat`)
            if (out.resend) {
                calls.length = 0
                await out.resend()
                const again = sent(), usableThen = HOSTS.filter((_, i) => NODE[e[i]].says !== 'skip')
                const wantSkip = want.preflightOnRepeats ? undefined : true
                if (again.map(x => x.host).sort().join(' ') !== [...usableThen].sort().join(' ') || again.some(x => x.skip !== wantSkip) || again.some(x => x.cfg !== (want.preflightOnRepeats ? WITH_PREFLIGHT : WITHOUT_PREFLIGHT)) || again.some(x => x.arg !== first.find(f => f.host !== JITO)?.arg && first.some(f => f.host !== JITO)))
                    bad.repeats.push(`${label}: repeats to ${again.map(x => `${NAME7[x.host]}(skipPreflight ${String(x.skip)})`).join(', ')}`)
            }
        }
        const show = (l: string[]) => l.length ? `${l.length}: ${l.slice(0, 3).join(' ;; ')}` : ''
        t(`${cases} combinations (Jito: not asked for, takes, refuses three ways, silent four ways; each endpoint: takes, says the chain has it already, refuses three ways, silent three ways, resting): the outcome is the rule's in every one`,
            cases === 9 * 9 ** 3 && bad.outcome.length === 0, show(bad.outcome) || Object.entries(tally).map(([k, n]) => `${k} ${n}`).join(', '))
        t('…Jito is asked first when it is asked for, then the endpoints in the list\'s order, each once, and nobody after the one that takes the bytes', bad.asked.length === 0, show(bad.asked))
        t('…every first send to an endpoint asks for the node\'s preflight at `confirmed` and for no retries of the node\'s own, and Jito is told the encoding alone', bad.first.length === 0, show(bad.first))
        t('…THE RULE: "nothing was sent" is said in no combination in which somebody who was handed the bytes took them or gave no word about them', bad.nothingSent.length === 0 && (tally.sendRefused ?? 0) > 0 && (tally.noEndpoint ?? 0) > 0, show(bad.nothingSent))
        t('…the repeats go to every endpoint that could be asked and never to Jito, the same bytes: without the preflight — and WITH it in every combination in which an endpoint has refused the bytes', bad.repeats.length === 0, show(bad.repeats))
        t('…and an endpoint that ANSWERED the send — with a result, a refusal, or any other JSON-RPC error — stays in use; only one that gave no answer rests', bad.rests.length === 0, show(bad.rests))

        // single cases beside the table
        arrange('none', ['take', 'take', 'take'])
        for (const h of HOSTS) script.set(h, node(50, FIFTY, 100, onSend({ error: { code: -32603, message: 'upstream request timeout' } })))
        const relay = await send('none')
        t('an endpoint that answers a JSON-RPC error which is no refusal ("upstream request timeout", -32603) has said nothing about the bytes: not "nothing was sent"', relay.route === 'unacknowledged' && relay.kind === null, relay.route ?? relay.kind ?? '')
        arrange('none', ['take', 'take', 'take'])
        script.set(HOSTS[0], node(50, FIFTY, 100, onSend({ error: { code: -32005, message: 'Node is behind by 180 slots' } })))
        const behindFirst = await send('none')
        const witnesses = rpc.twoEndpoints().map(x => x.id).join(',')
        t('the first endpoint answers "Node is behind", the second takes the bytes: the first is still one of the two an expiry is asked of — it answered, and is not rested for it', behindFirst.route === 'endpoint' && sent().length === 2 && witnesses === 'publicnode,pocket' && rpc.healthOf('publicnode').state === 'ok', `${behindFirst.route ?? behindFirst.kind} | witnesses ${witnesses} | ${rpc.healthOf('publicnode').state}`)
        arrange('none', ['take', 'take', 'take'])
        script.set(HOSTS[0], node(50, FIFTY, 100, onSend({ error: { code: -32601, message: 'Method not found' } })))
        const noSends = await send('none')
        t('…and an endpoint that takes no sends at all ("Method not found", -32601) is passed by and stays in use for everything else', noSends.route === 'endpoint' && rpc.usable(endpointOf('publicnode')) && rpc.healthOf('publicnode').state === 'ok', `${noSends.route ?? noSends.kind} | ${rpc.healthOf('publicnode').state}`)
        arrange('none', ['take', 'take', 'take'])
        script.set(HOSTS[0], node(50, FIFTY, 100, onSend({ error: { code: -32002, message: 'Transaction simulation failed: This transaction has already been processed' } })))
        for (const h of HOSTS.slice(1)) script.set(h, node(50, FIFTY, 100, onSend(NODE.pre.a as Answer)))
        const dup = await send('none')
        t('"already been processed", said in words alone, and every other endpoint refuses: the chain has the bytes — not "nothing was sent"; the node that said so is not rested for it', dup.route === 'unacknowledged' && sent().length === 3 && rpc.healthOf('publicnode').state === 'ok', `${dup.route ?? dup.kind} | ${sent().length} asked | ${rpc.healthOf('publicnode').state}`)
        arrange('none', ['take', 'take', 'take'])
        script.set(HOSTS[0], node(50, FIFTY, 100, onSend({ error: { code: -32002, message: 'Transaction simulation failed', data: { err: 'AlreadyProcessed', logs: [] } } })))
        for (const h of HOSTS.slice(1)) script.set(h, node(50, FIFTY, 100, onSend(NODE.pre.a as Answer)))
        const dupData = await send('none')
        t('…and said by the simulation\'s error alone (`data.err: "AlreadyProcessed"`, no such words beside it): the same', dupData.route === 'unacknowledged' && dupData.kind === null && sent().length === 3, `${dupData.route ?? dupData.kind} | ${sent().length} asked`)
        arrange('none', ['take', 'take', 'take'])
        for (const h of HOSTS) script.set(h, node(50, FIFTY, 100, onSend({ status: 500, error: { code: -32002, message: 'Transaction simulation failed: Blockhash not found', data: { err: 'BlockhashNotFound', logs: [] } } })))
        const wrapped = await send('none')
        t('a refusal in the body of an HTTP 500 is no refusal: an answer that is not 2xx has said nothing about the bytes — not "nothing was sent"', wrapped.route === 'unacknowledged' && wrapped.kind === null && sent().length === 3, `${wrapped.route ?? wrapped.kind} | ${sent().length} asked`)
        {
            // the first send's request as it leaves the app, beside the request web3.js itself makes for the same send
            arrange('none', ['take', 'take', 'take'])
            const went = await send('none')
            const mine = sent()[0]
            calls.length = 0
            await rpc.connectionFor(rpc.orderedEndpoints()[0]).sendRawTransaction(Buffer.from(mine?.arg ?? '', 'base64'), { skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 0 })
            const theirs = sent()[0]
            t('the first send\'s request is the one web3.js makes for the same send, field for field: the transaction in base64, its encoding, no retries, the preflight at `confirmed`',
                went.route === 'endpoint' && mine?.host === HOSTS[0] && theirs?.host === HOSTS[0] && mine.arg.length > 100 && mine.arg === theirs.arg && mine.cfg === theirs.cfg && mine.cfg === WITH_PREFLIGHT, `${mine?.cfg} | web3.js: ${theirs?.cfg}`)
        }
        t('the three codes a node refuses with are -32002, -32003 and -32602, and Jito is waited on for ten seconds', [...tx.REFUSAL_CODES].sort().join() === '-32002,-32003,-32602' && tx.JITO_TIMEOUT_MS === 10_000)
        {
            // Jito takes the connection and never answers: the wait ends, and the bytes go the ordinary way
            tx.setJitoTimeoutMs(80)
            const guard = <T,>(p: Promise<T>) => Promise.race([p, new Promise<'STILL WAITING'>(r => setTimeout(() => r('STILL WAITING'), 3_000))])
            arrange('none', ['take', 'take', 'take']); script.set(JITO, () => 'hang')
            const t0 = Date.now()
            const late = await guard(send('take'))
            const waited = Date.now() - t0
            t('Jito takes the connection and never answers: after the wait the same bytes go through the endpoints, and the route says Jito did not take them', late !== 'STILL WAITING' && late.route === 'jito-fallback' && waited >= 70 && waited < 2_000, late === 'STILL WAITING' ? late : `${late.route ?? late.kind} after ${waited} ms`)
            arrange('none', ['pre', 'pre', 'pre']); script.set(JITO, () => 'hang')
            const lost = await guard(send('take'))
            t('…and when every endpoint then refuses: not "nothing was sent" — Jito may hold the bytes', lost !== 'STILL WAITING' && lost.route === 'unacknowledged', lost === 'STILL WAITING' ? lost : lost.route ?? lost.kind ?? '')
            tx.setJitoTimeoutMs(tx.JITO_TIMEOUT_MS)
            // Jito answers with a result that is no signature: no answer the app can read — the bytes may be with it
            arrange('none', ['pre', 'pre', 'pre']); script.set(JITO, r => r.method === 'sendTransaction' ? { result: 'ok' } : { result: null })
            const odd = await send('take')
            t('Jito answers a result that is no signature: that is no answer the app can read — the bytes go the ordinary way, and when every endpoint refuses, not "nothing was sent"', odd.route === 'unacknowledged' && odd.kind === null && sent().length === 4, `${odd.route ?? odd.kind} | ${sent().length} asked`)
        }
        {
            // the bytes that are checked are the bytes that are sent — to every endpoint, however late: a wallet's own array, rewritten after the check, is not read again
            const other = await tx.buildTx({ payer: payer.publicKey, instructions: [new TransactionInstruction({ programId: new PublicKey('8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z'), keys: [], data: Buffer.from([2]) })], conn: fakeConn })
            const otherBytes = (() => { const v = VersionedTransaction.deserialize(other.tx.serialize()); v.sign([payer]); return v.serialize() })()
            const rewriting = {
                publicKey: payer.publicKey, standard: true,
                wallet: {
                    accounts: [{ address: payer.publicKey.toBase58(), chains: ['solana:mainnet'], features: ['solana:signTransaction'] }],
                    features: { 'solana:signTransaction': { signTransaction: async (i: { transaction: Uint8Array }) => { const v = VersionedTransaction.deserialize(i.transaction); v.sign([payer]); const mine = v.serialize(); setTimeout(() => mine.set(otherBytes.subarray(0, mine.length)), 5); return [{ signedTransaction: mine }] } } },
                },
            }
            arrange('none', ['take', 'take', 'take'])
            script.set(HOSTS[0], node(50, FIFTY, 100, r => r.method === 'sendTransaction' ? new Promise<Answer>(res => setTimeout(() => res('network'), 40)) as never : null))
            let r: Awaited<ReturnType<typeof tx.sendViaWalletDetailed>> | null = null
            try { r = await tx.sendViaWalletDetailed(rewriting as never, built) } catch { /* shown below */ }
            const got = sent()
            t('a wallet that rewrites the array it handed back, after the check: the second endpoint is sent the bytes the first was sent — the checked ones — and a repeat the same', r?.route === 'endpoint' && got.length === 2 && got[0].arg === got[1].arg && tx.signatureOf(Buffer.from(got[1].arg, 'base64')) === r.signature
                && await (async () => { calls.length = 0; await r!.resend?.(); return sent().length === 3 && sent().every(x => x.arg === got[0].arg) })(), `${r?.route} | ${got.length} sends, same bytes ${got[0]?.arg === got[1]?.arg}`)
        }
        script.delete(JITO)
        script.set(HOST.publicnode, node(10, TEN)); script.set(HOST.pocket, node(50, FIFTY)); script.set(HOST.vibe, node(2, TWO)); fresh()
    }

    // ---------------------------------------------------------------------------------------------------------------
    section('8. THE TOKEN PAGE: WHAT IT HANDS THE TRADE LIST, AND WHAT IT SAYS AT THE LIST\'S END')
    {
        const { readFileSync } = await import('node:fs')
        const page = readFileSync(new URL('../components/TokenDetail.tsx', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
        const dict = readFileSync(new URL('../lib/i18n.tsx', import.meta.url), 'utf8')
        t('the page tells the list when the pool began (`since: found.row.activationUnix`) — without it no list could be called whole', /tradesPage\(\{[^}]*since: found\.row\.activationUnix/.test(page))
        t('the sentence at the list\'s end is drawn only for a list that ended where history ends', /cursor\?\.exhausted && cursor\.end === 'history'[^\n]*t\('tradesHistoryEnds'\)/.test(page) && (page.match(/tradesHistoryEnds/g) ?? []).length === 1)
        t('…with the way out — the reader\'s own RPC — only where one can be set (not under a gateway path, where the app keeps no settings)', /\{t\('tradesHistoryEnds'\)\}\{!isSharedOrigin\(\) && <> \{t\('rpcSeeFooter'\)\}<\/>\}/.test(page))
        t('the list is read anew when the pool\'s ADDRESS changes, not every time the pool is read again: the effect depends on the two addresses as text',
            /const curveKey = found\.address\.toBase58\(\), dammKey = damm\?\.address\.toBase58\(\) \?\? ''/.test(page) && /useEffect\(\(\) => \{ void loadMore\(true\) \}, \[curveKey, dammKey\]\)/.test(page) && !/\[found\.address, damm\?\.address\]/.test(page))
        const lines = dict.split('\n').filter(l => /^\s+tradesHistoryEnds: /.test(l))
        t('the sentence is there in both languages, and says that older trades may exist', lines.length === 2 && /older trades may exist/.test(lines[0]) && /更早的成交/.test(lines[1]) && lines.every(l => !/RPC/.test(l)))
        t('"No recent trades found." is said of a list that was read to its END; a reading that met no trade and has not reached the end is said as what it is — so many transactions looked at, none a trade — above "Load more"',
            /\{rows\.length === 0 && cursor\?\.exhausted && !loading && !failed && unread === 0 && <div className="notice">\{t\('tradesNone'\)\}<\/div>\}/.test(page)
            && /\{idle > 0 && cursor && !cursor\.exhausted && !loading && !failed && <p className="hint" data-testid="trades-none-read">\{t\('tradesNoneRead', \{ n: idle \}\)\}<\/p>\}\s*\{cursor && !cursor\.exhausted && \(/.test(page) && (page.match(/t\('tradesNone'\)/g) ?? []).length === 1)
        t('…the number is the reading\'s own count, kept only for a reading with no trade, nothing unread and more of the list to come', /setIdle\(r\.trades\.length === 0 && r\.unread === 0 && !r\.cursor\.exhausted \? r\.scanned : 0\)/.test(page))
        const noneRead = dict.split('\n').filter(l => /^\s+tradesNoneRead: /.test(l)), more = dict.split('\n').filter(l => /^\s+loadMore: /.test(l)).map(l => (l.match(/: '(.+)',$/) ?? [])[1])
        t('…the sentence is there in both languages, carries the number, and names the button by the button\'s own words', noneRead.length === 2 && more.length === 2 && noneRead.every((l, k) => /\{n\}/.test(l) && l.includes(`“${more[k]}”`)), JSON.stringify(more))
    }

    // ---------------------------------------------------------------------------------------------------------------
    section('9. THE STARTUP PROBE: FIVE QUESTIONS AT ONCE — BUT ONE AT A TIME TO THE ENDPOINT THAT REFUSES A BURST')
    {
        const most: Record<string, number> = {}, now: Record<string, number> = {}
        const slow = (host: string, inner: (r: Rpc) => Answer) => async (r: Rpc): Promise<Answer> => {
            now[host] = (now[host] ?? 0) + 1; most[host] = Math.max(most[host] ?? 0, now[host])
            await new Promise(res => setTimeout(res, 15))
            now[host]--
            return inner(r)
        }
        script.set(HOST.publicnode, slow(HOST.publicnode, node(10, TEN))); script.set(HOST.pocket, slow(HOST.pocket, node(50, FIFTY))); script.set(HOST.vibe, slow(HOST.vibe, node(2, TWO))); fresh()
        rpc.resetProbe()
        await rpc.probeAll()
        const per = (h: string) => calls.filter(c => c.host === h).length
        t('every endpoint is asked the probe\'s five questions and reads "ok"', [HOST.publicnode, HOST.pocket, HOST.vibe].every(h => per(h) === 5) && ['publicnode', 'pocket', 'vibestation'].every(id => rpc.healthOf(id).state === 'ok'), `${per(HOST.publicnode)}/${per(HOST.pocket)}/${per(HOST.vibe)} ${rpc.healthOf('vibestation').state}`)
        t('PublicNode and Pocket get them together', most[HOST.publicnode] === 5 && most[HOST.pocket] === 5, `${most[HOST.publicnode]}/${most[HOST.pocket]}`)
        t('Vibe Station gets them ONE AT A TIME (measured: two requests a second pass, a burst of five is refused now and then — and a refused probe is not kept for the next page)', most[HOST.vibe] === 1, String(most[HOST.vibe]))
        t('…and the list marks it so', rpc.allEndpoints().find(e => e.id === 'vibestation')?.oneAtATime === true && rpc.allEndpoints().filter(e => e.oneAtATime).length === 1)
        // a page that KEEPS the probe of the page before it: every endpoint "ok", none has answered on this page yet
        script.set(HOST.publicnode, node(10, TEN)); script.set(HOST.pocket, node(50, FIFTY)); script.set(HOST.vibe, node(2, TWO)); fresh()
        for (const e of rpc.allEndpoints()) rpc.healthOf(e.id).state = 'ok'
        await connection.getLatestBlockhash()
        { const h = rpc.healthOf('publicnode'); h.state = 'throttled'; h.restUntil = Date.now() - 1 }   // one 429 since, its ten seconds over
        t('on such a page the first endpoint answers a read, is refused once and rests: its rest over, it stands at its place in the list again — first, not behind the two that never answered',
            asked(HOST.publicnode, 'getLatestBlockhash').length === 1 && rpc.orderedEndpoints()[0]?.id === 'publicnode', rpc.orderedEndpoints().map(e => e.id).join())
        // the same page, and the first endpoint's one answer was to a question put to it ALONE (the trade history's reads)
        fresh()
        for (const e of rpc.allEndpoints()) rpc.healthOf(e.id).state = 'ok'
        const alone = await rpc.askEndpoint(rpc.allEndpoints().find(e => e.id === 'publicnode')!, c => c.getLatestBlockhash())
        { const h = rpc.healthOf('publicnode'); h.state = 'throttled'; h.restUntil = Date.now() - 1 }
        t('…and an answer to a question put to that endpoint alone counts as well: its rest over, it stands first again',
            alone !== null && asked(HOST.publicnode, 'getLatestBlockhash').length === 1 && asked(HOST.pocket, 'getLatestBlockhash').length === 0 && rpc.orderedEndpoints()[0]?.id === 'publicnode', rpc.orderedEndpoints().map(e => e.id).join())
        script.set(HOST.publicnode, node(10, TEN)); script.set(HOST.pocket, node(50, FIFTY)); script.set(HOST.vibe, node(2, TWO)); fresh(); rpc.resetProbe()
    }

    // ------------------------------------------------------------------------------------------------
    section('10. A SIDE READ THAT COSTS THE NEXT READ, AN OLD SIGNATURE THAT IS AN ERROR, AND A VERDICT THAT STANDS')
    {
        // PublicNode answers the token page's two side reads with HTTP 403 at once — and the next ordinary request with a 429, three
        // seconds late (four of four; without a side read before it: none of three). It is not asked for them.
        const mint = Keypair.generate().publicKey, owner = Keypair.generate().publicKey
        const largest = { result: { context: { slot: 100 }, value: [{ address: KEYS[0].toBase58(), amount: '5', decimals: 6, uiAmount: 0.000005, uiAmountString: '0.000005' }] } }
        const side = (r: Rpc): Answer | null => r.method === 'getTokenLargestAccounts' ? largest : r.method === 'getTokenAccountsByOwner' ? { result: { context: { slot: 100 }, value: [] } } : null
        const refuses = (r: Rpc): Answer | null => r.method === 'getTokenLargestAccounts' || r.method === 'getTokenAccountsByOwner' ? { status: 403, error: { code: -32602, message: 'Request blocked' } } : null
        script.set(HOST.publicnode, node(10, TEN, 100, refuses)); script.set(HOST.pocket, node(50, FIFTY, 100, r => refuses(r) ? { error: { code: -32010, message: 'excluded from account secondary indexes' } } : null)); script.set(HOST.vibe, node(2, TWO, 100, side)); fresh()
        const holders = await connection.getTokenLargestAccounts(mint).then(x => x.value.length, () => -1)
        const held = await connection.getTokenAccountsByOwner(owner, { mint }).then(x => x.value.length, () => -1)
        const asked = (host: string) => calls.filter(c => c.host === host && (c.method === 'getTokenLargestAccounts' || c.method === 'getTokenAccountsByOwner')).length
        t('the two side reads of the token page are never sent to the endpoint that answers them with a 403 and the NEXT request with a 429: it is passed over, and the endpoint that serves them answers',
            holders === 1 && held === 0 && asked(HOST.publicnode) === 0 && asked(HOST.vibe) === 2, `holders ${holders}, held ${held}; asked: publicnode ${asked(HOST.publicnode)}, pocket ${asked(HOST.pocket)}, vibe ${asked(HOST.vibe)}`)
        t('…the list marks that endpoint, and no other; it stays in the list for everything else', rpc.allEndpoints().filter(e => e.noSideReads).map(e => e.id).join() === 'publicnode' && rpc.usable(rpc.allEndpoints().find(e => e.id === 'publicnode')!) && rpc.healthOf('publicnode').state !== 'blocked')
        // Vibe Station answers `getSignaturesForAddress` with `before` a signature older than its recent ledger: HTTP 200 and JSON-RPC
        // error -32020 (anchors 20, 50 and 245 hours old; an anchor up to 12 hours old gave rows). That is an answer about one question.
        const vibe = rpc.allEndpoints().find(e => e.id === 'vibestation')!
        script.set(HOST.vibe, node(2, TWO, 100, r => r.method === 'getSignaturesForAddress' ? { error: { code: -32020, message: 'Transaction older9 not found' } } : null)); fresh()
        const rows = await rpc.askEndpoint(vibe, c => c.getSignaturesForAddress(mint, { limit: 20, before: 'older9' }))
        t('an old signature the endpoint calls an error (-32020) refuses that one question and does NOT rest the endpoint',
            rows === null && rpc.usable(vibe) && rpc.healthOf('vibestation').state !== 'down', `${rows === null ? 'null' : 'rows'}, ${rpc.healthOf('vibestation').state}`)
        script.set(HOST.vibe, node(2, TWO, 100, r => r.method === 'getTransaction' ? { error: { code: -32005, message: 'Node is unhealthy' } } : null)); fresh()
        const sick = await rpc.askEndpoint(vibe, c => c.getTransaction('older9', { maxSupportedTransactionVersion: 1 }))
        t('any other JSON-RPC error (-32005 "Node is unhealthy") rests the endpoint as a failure does: it is not asked again and again', sick === null && rpc.healthOf('vibestation').state === 'down' && !rpc.usable(vibe), rpc.healthOf('vibestation').state)
        script.set(HOST.vibe, () => 'network'); fresh()
        const none = await rpc.askEndpoint(vibe, c => c.getSignaturesForAddress(mint, { limit: 20 }))
        t('…an endpoint that does not answer at all still rests', none === null && rpc.healthOf('vibestation').state === 'down' && !rpc.usable(vibe))
        // The probe's verdict on an endpoint lands while a question to that endpoint is on its way (a page's first reads start with the probe).
        const lands = (verdict: 'wrongChain' | 'blocked', answer: Answer | null) => (r: Rpc): Answer | null => { if (r.method !== 'getSignaturesForAddress' && r.method !== 'getLatestBlockhash') return null; rpc.healthOf(r.method === 'getLatestBlockhash' ? 'publicnode' : 'vibestation').state = verdict; return answer }
        for (const verdict of ['wrongChain', 'blocked'] as const) {
            script.set(HOST.vibe, node(2, TWO, 100, lands(verdict, { result: [{ signature: 'other-chain', slot: 1, err: null, memo: null, blockTime: 1 }] }))); fresh()
            const handed = await rpc.askEndpoint(vibe, c => c.getSignaturesForAddress(mint, { limit: 20 }))
            t(`a question put to ONE endpoint, and the verdict "${verdict}" lands while it is on its way: the answer is not handed on and the verdict stands — it is not "ok" again`,
                handed === null && rpc.healthOf('vibestation').state === verdict && !rpc.usable(vibe), `${handed === null ? 'null' : 'rows'}, ${rpc.healthOf('vibestation').state}`)
            script.set(HOST.vibe, node(2, TWO, 100, lands(verdict, 'network'))); fresh()
            await rpc.askEndpoint(vibe, c => c.getSignaturesForAddress(mint, { limit: 20 }))
            t(`…and when the question FAILS instead, "${verdict}" is not written over by a rest that ends: the endpoint stays out`, rpc.healthOf('vibestation').state === verdict && !rpc.usable(vibe), rpc.healthOf('vibestation').state)
            script.set(HOST.publicnode, node(10, TEN, 100, lands(verdict, 'network'))); script.set(HOST.vibe, node(2, TWO)); fresh()
            const read = await connection.getLatestBlockhash().then(() => 'answered', () => 'threw')
            t(`…nor by a read of the app's connection that fails there: "${verdict}" stands and the next endpoint answers`, read === 'answered' && rpc.healthOf('publicnode').state === verdict && calls.some(c => c.host === HOST.pocket && c.method === 'getLatestBlockhash'), `${read}, ${rpc.healthOf('publicnode').state}`)
        }
        script.set(HOST.publicnode, node(10, TEN)); script.set(HOST.pocket, node(50, FIFTY)); script.set(HOST.vibe, node(2, TWO)); fresh()
    }
    // ---------------------------------------------------------------------------------------------------------------
    section('11. WHO LAUNCHED A TOKEN: THE WALLET THAT PAID, OUT OF THE LAUNCH TRANSACTION — NEVER THE POOL\'S CREATOR FIELD')
    {
        const { readFileSync } = await import('node:fs')
        const launcher = await import('../lib/launcher.ts')
        const trades = await import('../lib/trades.ts')
        const { createDbcProgram } = await import('@meteora-ag/dynamic-bonding-curve-sdk')
        // Two launches made on a local validator against the DBC program itself, as the node returned them. Each was made by THREE wallets — one pays
        // the transaction fee, one pays for the launch, one is named creator. The first is a legacy transaction; the second a v0 transaction that
        // takes most of its accounts out of a lookup table and has another instruction in front of the launch.
        type Made = { mint: string; pool: string; metadata: string; feePayer: string; payer: string; creator: string; activationUnix: number; row: { signature: string; blockTime: number; err: null }; transaction: { version: unknown; meta: { innerInstructions?: unknown[]; loadedAddresses: { writable: string[]; readonly: string[] } } } }
        const { legacy: A, v0: B } = JSON.parse(readFileSync(new URL('./fixtures/launch.json', import.meta.url), 'utf8')) as { legacy: Made; v0: Made }
        const idl = createDbcProgram(connection as never).idl
        const accountOf = (instruction: string, account: string) => idl.instructions.find(i => i.name === instruction)?.accounts.find(a => a.name === account) as { signer?: boolean } | undefined
        t('why the pool\'s creator field names nobody for certain: the NEW creator is no signer of the program\'s `transfer_pool_creator` — whoever holds the field hands it to any address',
            accountOf('transferPoolCreator', 'creator')?.signer === true && !!accountOf('transferPoolCreator', 'newCreator') && accountOf('transferPoolCreator', 'newCreator')?.signer !== true)
        t('…while the payer of each of its two initialize instructions is one, and each names its pool and its mint',
            ['initializeVirtualPoolWithSplToken', 'initializeVirtualPoolWithToken2022'].every(n => accountOf(n, 'payer')?.signer === true && !!accountOf(n, 'pool') && !!accountOf(n, 'baseMint')))

        const key = (s: string) => new PublicKey(s)
        const other = (name: string, unix: number) => ({ signature: name, slot: unix, err: null, memo: null, blockTime: unix, confirmationStatus: 'finalized' })
        // a landed transaction that is no launch, whole and without its inner instructions
        const idle = { slot: 5, blockTime: 1, version: 'legacy', transaction: { signatures: ['s'], message: { accountKeys: ['11111111111111111111111111111111'], instructions: [], recentBlockhash: '11111111111111111111111111111111', header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 0 } } }, meta: { err: null, fee: 5000, innerInstructions: [], logMessages: [], preBalances: [], postBalances: [] } }
        const idleBare = { ...idle, meta: { err: null, fee: 5000, preBalances: [], postBalances: [] } }
        /** An endpoint whose list of the address is `rows` (newest first) and that serves `txs` by signature. */
        const lists = (rows: { signature: string }[], txs: Record<string, unknown>) => (r: Rpc): Answer | null => {
            if (r.method === 'getSignaturesForAddress') { const cfg = r.params[1] as { limit: number; before?: string }; const from = cfg.before ? rows.findIndex(s => s.signature === cfg.before) + 1 : 0; return { result: cfg.before && from === 0 ? [] : rows.slice(from, from + cfg.limit) } }
            if (r.method === 'getTransaction') return { result: txs[r.params[0] as string] ?? null }
            return null
        }
        /** The endpoint that keeps history, for an address its recent ledger holds nothing of: one page of its long-term store, and a start in that store is refused. */
        const store = (rows: { signature: string }[], txs: Record<string, unknown>) => (r: Rpc): Answer | null => {
            if (r.method === 'getSignaturesForAddress') { const cfg = r.params[1] as { limit: number; before?: string }; return cfg.before ? { error: { code: -32020, message: `Transaction ${cfg.before} not found` } } : { result: rows.slice(0, cfg.limit) } }
            if (r.method === 'getTransaction') return { result: txs[r.params[0] as string] ?? null }
            return null
        }
        const usual = (more: (r: Rpc) => Answer | null) => { script.set(HOST.publicnode, node(10, TEN, 100, more)); script.set(HOST.pocket, node(50, FIFTY, 100, more)) }
        const at = (host: string, method: string) => calls.filter(c => c.host === host && c.method === method)
        const anew = () => { fresh(); launcher.forgetLaunches(); trades.forgetDeepLists() }
        const launchOf = (m: Made, pool = m.pool, mint = m.mint, when = m.activationUnix) => launcher.launchOf(key(mint), key(pool), when)
        const said = (r: Awaited<ReturnType<typeof launcher.launchOf>>) => r === null ? 'no answer' : r === 'unknown' ? 'unknown' : r.payer.toBase58()

        // a token of today
        usual(lists([A.row], { [A.row.signature]: A.transaction })); script.set(HOST.vibe, node(2, TWO)); anew()
        const young = await launchOf(A)
        t('a token of today: the list of its metadata account holds the launch, and the wallet named is the one that PAID for it — not the one that paid the transaction\'s fee, not the one named creator',
            said(young) === A.payer && A.payer !== A.feePayer && A.payer !== A.creator && young !== null && young !== 'unknown' && young.signature === A.row.signature, said(young))
        t('…two requests, both to the first endpoint: the list of the METADATA account (the pool\'s grows with every trade) and the one transaction of the pool\'s first second',
            calls.length === 2 && at(HOST.publicnode, 'getSignaturesForAddress')[0]?.arg === A.metadata && at(HOST.publicnode, 'getTransaction')[0]?.arg === A.row.signature, calls.map(c => `${c.host.split('.')[0]}:${c.method}`).join(' '))
        calls.length = 0
        const kept = await launchOf(A)
        t('…a launch does not change: the answer is kept for the session — asked again, no request', said(kept) === A.payer && calls.length === 0)
        usual(lists([B.row], { [B.row.signature]: B.transaction })); anew()
        const tabled = await launchOf(B)
        t('a launch sent as a v0 transaction — its accounts out of a lookup table, another instruction in front of it: the payer is read at its place among the instruction\'s accounts all the same',
            said(tabled) === B.payer && B.payer !== B.feePayer && B.payer !== B.creator && B.transaction.version === 0 && B.transaction.meta.loadedAddresses.writable.length + B.transaction.meta.loadedAddresses.readonly.length > 0, said(tabled))
        // every endpoint serves the transaction WITHOUT its inner instructions (the connection hands such a one on only when no endpoint has it whole)
        const bareLaunch = lists([A.row], { [A.row.signature]: { ...A.transaction, meta: { ...A.transaction.meta, innerInstructions: undefined } } })
        usual(bareLaunch); script.set(HOST.vibe, node(2, TWO, 100, bareLaunch)); anew()
        const topmost = await launchOf(A)
        t('…and a launch that stands at the TOP of its transaction is read even where no endpoint serves the transaction with its inner instructions', said(topmost) === A.payer && at(HOST.vibe, 'getTransaction').length === 1, said(topmost))
        script.set(HOST.vibe, node(2, TWO))
        usual(lists([A.row], { [A.row.signature]: A.transaction })); anew()
        const otherPool = await launchOf(A, B.pool); launcher.forgetLaunches()
        const otherMint = await launchOf(A, A.pool, B.mint)
        t('the instruction must be the launch of THIS pool and THIS mint: a transaction of the right second that launched another names nobody here', said(otherPool) === 'unknown' && said(otherMint) === 'unknown', `${said(otherPool)} / ${said(otherMint)}`)

        // an old token
        usual(lists([], {})); script.set(HOST.vibe, node(2, TWO, 100, store([A.row], { [A.row.signature]: A.transaction }))); anew()
        const old = await launchOf(A)
        t('a token older than the usual endpoints\' day and a half: their lists hold nothing of it — the endpoint that keeps history is walked as the trade list walks it, and the launch is read THERE',
            said(old) === A.payer && at(HOST.publicnode, 'getTransaction').length === 0 && at(HOST.vibe, 'getTransaction').map(c => c.arg).join() === A.row.signature && at(HOST.vibe, 'getSignaturesForAddress').map(c => c.before).join() === `,${A.row.signature}`,
            `${said(old)}; lists asked there ${JSON.stringify(at(HOST.vibe, 'getSignaturesForAddress').map(c => c.before.slice(0, 8)))}`)

        // rows that are not the launch
        const strangers = Array.from({ length: 40 }, (_, k) => other(`stranger${k}`, A.activationUnix + 86_400 * 30 - k * 3_600))
        const failed = { ...other('failed-launch', A.activationUnix), err: { InstructionError: [0, { Custom: 6000 }] } }
        const amid = [...strangers, other('planted-after', A.activationUnix + 60), A.row, failed, other('planted-before', A.activationUnix - 60), other('a-day-before', A.activationUnix - 86_400)]
        usual(lists(amid, { [A.row.signature]: A.transaction, 'planted-after': idle, 'planted-before': idle, 'a-day-before': idle, 'failed-launch': A.transaction })); script.set(HOST.vibe, node(2, TWO)); anew()
        const found = await launchOf(A)
        t('other people\'s transactions name a token\'s metadata account, and anyone can plant a row in a list: the rows of other days — forty later, one a day earlier — are never read, and a failed transaction of the very second is not read either; the rows of the launch\'s own minutes are read oldest first, and only the one that holds the instruction counts',
            said(found) === A.payer && found !== null && found !== 'unknown' && found.signature === A.row.signature && at(HOST.publicnode, 'getTransaction').map(c => c.arg).join() === `planted-before,${A.row.signature}`, at(HOST.publicnode, 'getTransaction').map(c => c.arg.slice(0, 14)).join())
        const buried = [A.row, ...Array.from({ length: 12 }, (_, k) => other(`early${11 - k}`, A.activationUnix - 20 - k))]
        const idleAll = Object.fromEntries(buried.map(r => [r.signature, r.signature === A.row.signature ? A.transaction : idle]))
        usual(lists(buried, idleAll)); script.set(HOST.vibe, node(2, TWO, 100, store(buried, idleAll))); anew()
        const none = await launchOf(A)
        t('more rows planted in that minute than a search reads — five in each list: the search ends and names NOBODY. Whoever buries a launch gets no wallet shown; he cannot get another one shown',
            said(none) === 'unknown' && at(HOST.publicnode, 'getTransaction').length === 5 && at(HOST.vibe, 'getTransaction').length === 5 && [...at(HOST.publicnode, 'getTransaction'), ...at(HOST.vibe, 'getTransaction')].map(c => c.arg).join() === 'early0,early1,early2,early3,early4,early5,early6,early7,early8,early9',
            `${said(none)}; read ${[...at(HOST.publicnode, 'getTransaction'), ...at(HOST.vibe, 'getTransaction')].map(c => c.arg).join()}`)
        calls.length = 0
        t('…"not found" stands for a while: asked again at the page\'s next refresh, no request', said(await launchOf(A)) === 'unknown' && calls.length === 0)

        // no answer is not "not found"
        script.set(HOST.publicnode, () => 'network'); script.set(HOST.pocket, () => 'network'); script.set(HOST.vibe, () => 'network'); anew()
        const silent = await launchOf(A)
        usual(lists([A.row], { [A.row.signature]: A.transaction })); script.set(HOST.vibe, node(2, TWO)); fresh()
        const then = await launchOf(A)
        t('no endpoint answers: "no answer" — which is not "not found" — and nothing is kept: the next refresh asks again and has the wallet', said(silent) === 'no answer' && said(then) === A.payer && calls.length === 2, `${said(silent)} → ${said(then)}`)
        usual(lists([A.row], {})); anew()
        const unserved = await launchOf(A)
        t('a row of the minute whose transaction no endpoint serves: "no answer" — the launch may be that very one', said(unserved) === 'no answer' && at(HOST.publicnode, 'getTransaction').length === 1, said(unserved))
        const routed = lists([other('routed', A.activationUnix)], { routed: idleBare })
        usual(routed); script.set(HOST.vibe, node(2, TWO, 100, routed)); anew()
        const unseen = await launchOf(A)
        t('a transaction of the minute that came WITHOUT its inner instructions and shows no launch at its top has not been read whole — a launch made through another program is an inner instruction: "no answer", not "not found"', said(unseen) === 'no answer', said(unseen))

        // the endpoint that keeps history RESTS: its list has not been read
        const rests = (state: 'down' | 'throttled') => Object.assign(rpc.healthOf('vibestation'), { state, restUntil: Date.now() + 30_000 })
        usual(lists([], {})); script.set(HOST.vibe, node(2, TWO, 100, store([A.row], { [A.row.signature]: A.transaction }))); anew(); rests('down')
        const resting = await launchOf(A), askedThere = at(HOST.vibe, 'getSignaturesForAddress').length
        calls.length = 0
        const stillResting = await launchOf(A), askedAgain = at(HOST.publicnode, 'getSignaturesForAddress').length
        rpc.healthOf('vibestation').restUntil = 0
        const itsRestOver = await launchOf(A)
        anew(); rests('throttled')
        const throttled = await launchOf(A)
        t('the endpoint that keeps history RESTS while an old token\'s launch is looked for — down, or throttled: it is not asked, and that is "no answer", not "not found"; nothing is kept, the next refresh asks again, and with its rest over the launch is read there',
            said(resting) === 'no answer' && askedThere === 0 && said(stillResting) === 'no answer' && askedAgain > 0 && said(itsRestOver) === A.payer && said(throttled) === 'no answer', `${said(resting)} → ${said(stillResting)} → ${said(itsRestOver)}; throttled: ${said(throttled)}`)
        const verdicts: string[] = []
        for (const verdict of ['blocked', 'wrongChain'] as const) { anew(); rpc.healthOf('vibestation').state = verdict; verdicts.push(said(await launchOf(A))) }
        t('…under a VERDICT — it refuses this app, or is on another chain — it is not asked again on this page: every list that can be had was read, and that is "not found"', verdicts.join() === 'unknown,unknown', verdicts.join())
        usual(lists([A.row], { [A.row.signature]: A.transaction })); anew(); rests('down')
        const usualHasIt = await launchOf(A)
        t('…and a launch that stands in the usual endpoints\' own list is read there, whether that endpoint rests or not', said(usualHasIt) === A.payer && at(HOST.vibe, 'getSignaturesForAddress').length === 0, said(usualHasIt))
        fresh()

        // the page
        const page = readFileSync(new URL('../components/TokenDetail.tsx', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
        const claim = readFileSync(new URL('../components/ClaimPanel.tsx', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
        const dict = readFileSync(new URL('../lib/i18n.tsx', import.meta.url), 'utf8')
        t('the token page\'s "Creator" card shows that wallet and what IT holds; the pool\'s creator field is drawn nowhere on the page',
            /const who = await launchOf\(mintKey, res\.address, res\.row\.activationUnix\)/.test(page) && /holdingOf\(who\.payer, mintKey, /.test(page) && /href=\{explorerUrl\('address', launch\.payer\.toBase58\(\)\)\}[^\n]*>\{launch\.payer\.toBase58\(\)\}<\/a>/.test(page) && !/\.creator\b/.test(page))
        t('…nobody is named while the launch has not been read; when it is not found the card says so, with the way out — the reader\'s own RPC — where one can be set; no answer leaves the card as it stands',
            /\{launch === undefined && <div className="mono" style=\{\{ fontSize: 13 \}\}>…<\/div>\}/.test(page) && /\{launch === 'unknown' && <div className="hint" data-testid="creator-not-found">\{t\('creatorNotFound'\)\}\{!isSharedOrigin\(\) && <> \{t\('rpcSeeFooter'\)\}<\/>\}<\/div>\}/.test(page)
            && /if \(!alive \|\| who === null\) return\s+setLaunch\(who\)\s+if \(who === 'unknown'\) return/.test(page))
        t('…the claim panel still goes by the pool\'s creator field: that is the wallet Meteora pays', /const creator = found\.row\.creator/.test(claim) && /publicKey\?\.toBase58\(\) === creator/.test(claim))
        const sentence = dict.split('\n').filter(l => /^\s+creatorNotFound: /.test(l))
        t('…the sentence is there in both languages and names no wallet', sentence.length === 2 && /launch transaction was not found/.test(sentence[0]) && /没有找到发行交易/.test(sentence[1]) && sentence.every(l => !/\{/.test(l)))
        script.set(HOST.publicnode, node(10, TEN)); script.set(HOST.pocket, node(50, FIFTY)); script.set(HOST.vibe, node(2, TWO)); fresh()
    }
} catch (e) {
    failures++
    console.log(`  FAIL  the test itself stopped: ${(e as Error)?.stack ?? e}`)
}
console.log('\n' + line('='))
console.log(failures === 0 ? `${checks} CHECKS, ALL PASS.` : `${failures} OF ${checks} CHECKS FAILED.`)
console.log(line('='))
process.exit(failures === 0 ? 0 : 1)
