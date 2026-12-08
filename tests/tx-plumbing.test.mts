/**
 * THE TRANSACTION PLUMBING, TESTED WITHOUT A CHAIN
 *
 * lib/rpc.ts and lib/tx.ts carry these rules: failover per request, a
 * startup probe with the genesis check, the per-transaction simulation
 * guard (one endpoint's word), sending through the wallet with the chain
 * named, confirmation by polling with a two-endpoint expiry. None of that
 * can be proven on the real endpoints by a test (it may count on one
 * public node at most), so every rule is driven through a fake `fetch` and
 * fake connections that answer exactly what the rule has to handle.
 *
 * Section 7 is LIVE but read-only: a real `simulateTransaction` against
 * the Labs node (reachable from Node, not from a browser), signing and
 * sending nothing. Set TX_LIVE=0 to skip it.
 *
 *   npm run test:tx
 */

// The fake fetch has to be in place BEFORE web3.js loads: it captures
// globalThis.fetch at import time. So: patch, then import dynamically.
type Rpc = { method: string; params: unknown[]; id: number }
type Answer = { status?: number; result?: unknown; error?: { code: number; message: string } } | 'network'
const script = new Map<string, (rpc: Rpc) => Answer | Promise<Answer>>()     // by host (a handler may answer late)
const calls: { host: string; method: string; url?: string }[] = []
const realFetch = globalThis.fetch
const VIBE = 'public.rpc.solanavibestation.com'
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url
    const host = new URL(url).host
    const handler = script.get(host)
    // the third built-in endpoint gives no answer in this file unless a section scripts it:
    // no test asks a real built-in endpoint
    if (!handler && host === VIBE) { calls.push({ host, method: 'unscripted' }); throw new TypeError('Failed to fetch') }
    if (!handler) return realFetch(input, init)
    const body = init?.body ? JSON.parse(String(init.body)) as Rpc | Rpc[] : { method: 'GET', params: [], id: 0 }
    const one = Array.isArray(body) ? body[0] : body
    calls.push({ host, method: one.method, url })
    const a = await handler(one)
    if (a === 'network') throw new TypeError('Failed to fetch')
    const status = a.status ?? 200
    const payload = a.error ? { jsonrpc: '2.0', id: one.id, error: a.error } : { jsonrpc: '2.0', id: one.id, result: a.result }
    return new Response(status === 200 ? JSON.stringify(Array.isArray(body) ? [payload] : payload) : 'nope', {
        status, headers: { 'content-type': 'application/json' },
    })
}) as typeof fetch

process.env.NEXT_PUBLIC_CLUSTER = 'mainnet-beta'
process.env.NEXT_PUBLIC_RPC_URL = 'https://build.example/rpc?key=none'
process.env.NEXT_PUBLIC_BURN_PROGRAM = '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z'

const web3 = await import('@solana/web3.js')
const { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, TransactionInstruction, VersionedTransaction } = web3
const bs58 = (await import('bs58')).default
const { LIVE_NODE, liveOptions, liveSection, nodeDidNotAnswer } = await import('./fixtures/live.mjs')
const rpc = await import('../lib/rpc.ts')
rpc.setOneAtATimeGapMs(0)   // the pause between two requests to the third built-in endpoint is tried in endpoints.test
const tx = await import('../lib/tx.ts')
const sendViaWallet = async (...a: Parameters<typeof tx.sendViaWalletDetailed>) => (await tx.sendViaWalletDetailed(...a)).signature
const { connection } = await import('../lib/constants.ts')

const line = (c = '-', n = 92) => c.repeat(n)
let failures = 0
const t = (name: string, ok: boolean, note = '') => {
    if (!ok) failures++
    console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name.padEnd(70)}${note}`)
}
const GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const BLOCKHASH = { blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N', lastValidBlockHeight: 1_000 }
const healthy = (rpc_: Rpc): Answer => {
    switch (rpc_.method) {
        case 'getHealth': return { result: 'ok' }
        case 'getGenesisHash': return { result: GENESIS }
        case 'getLatestBlockhash': return { result: { context: { slot: 1 }, value: BLOCKHASH } }
        case 'getMultipleAccounts': return { result: { context: { slot: 1 }, value: [null, null] } }
        case 'getSignaturesForAddress': return { result: [] }
        case 'getBlockHeight': return { result: 900 }
        default: return { result: null }
    }
}

console.log(line('='))
console.log('THE TRANSACTION PLUMBING — RULES DRIVEN THROUGH FAKES')
console.log(line('='))

// --- 1. the list ---------------------------------------------------------------
console.log(`\n1. THE ENDPOINT LIST\n${line()}`)
{
    const eps = rpc.allEndpoints()
    t('the build endpoint comes first, then PublicNode, Pocket, Vibe Station', eps.map(e => e.id).join(',') === 'build,publicnode,pocket,vibestation')
    t('the Labs public node is not on the list (403 from any foreign Origin)', !eps.some(e => /api\.mainnet-beta\.solana\.com/.test(e.http)))
    t('Vibe Station is the last of the list, at its public address', eps.find(e => e.id === 'vibestation')!.http === `https://${VIBE}` && rpc.allEndpoints().map(e => e.id).join(',') === 'build,publicnode,pocket,vibestation')
    t('the build URL keeps its path and query verbatim', eps[0].http === 'https://build.example/rpc?key=none')
    t('the Connection is named after the first endpoint', connection.rpcEndpoint === 'https://build.example/rpc?key=none')
    t('the chain the wallet is told is mainnet, explicitly', rpc.WALLET_CHAIN === 'solana:mainnet')
    t('the user URL validator takes http(s) with path and query, and nothing else',
        rpc.validateRpcUrl(' https://my.node.example:8899/path?x=1 ') === 'https://my.node.example:8899/path?x=1'
        && rpc.validateRpcUrl('http://localhost:8899') === 'http://localhost:8899/'
        && rpc.validateRpcUrl('wss://my.node.example') === null && rpc.validateRpcUrl('ftp://x') === null
        && rpc.validateRpcUrl('not a url') === null && rpc.validateRpcUrl('') === null)
    t('without a window there is no shared origin and no stored user endpoint', rpc.isSharedOrigin() === false && rpc.getUserRpc() === null && rpc.setUserRpc({ http: 'https://x.example/' }) === false)
}

// --- 2. failover per request ----------------------------------------------------
console.log(`\n2. FAILOVER PER REQUEST\n${line()}`)
{
    script.clear(); calls.length = 0
    script.set('build.example', () => ({ status: 429 }))
    script.set('solana-rpc.publicnode.com', healthy)
    script.set('solana.api.pocket.network', healthy)
    const bh = await connection.getLatestBlockhash()
    t('a 429 on the first endpoint moves the request to the second', bh.blockhash === BLOCKHASH.blockhash && calls.map(c => c.host).join(' > ') === 'build.example > solana-rpc.publicnode.com')
    t('and the first rests as throttled for ten seconds', rpc.healthOf('build').state === 'throttled' && rpc.healthOf('build').restUntil > Date.now() + 8_000 && !rpc.usable(rpc.allEndpoints()[0]))
    t('the second is marked ok with a latency', rpc.healthOf('publicnode').state === 'ok' && typeof rpc.healthOf('publicnode').latencyMs === 'number')
    calls.length = 0
    await connection.getLatestBlockhash()
    t('the next request skips the resting endpoint without asking it', calls.map(c => c.host).join(' > ') === 'solana-rpc.publicnode.com')
    // a 5xx rests for thirty seconds; a network error too
    script.set('solana-rpc.publicnode.com', () => ({ status: 503 }))
    calls.length = 0
    await connection.getLatestBlockhash()
    t('a 503 rests the endpoint for thirty seconds and the third answers', rpc.healthOf('publicnode').state === 'down' && rpc.healthOf('publicnode').restUntil > Date.now() + 25_000 && calls[calls.length - 1].host === 'solana.api.pocket.network')
    script.set('solana.api.pocket.network', () => 'network')
    let threw: unknown = null
    try { await connection.getLatestBlockhash() } catch (e) { threw = e }
    t('when every endpoint fails the caller gets the failure, not a hang', threw !== null && rpc.healthOf('pocket').state === 'down' && rpc.noEndpointAvailable())
    // a 403 is for the session
    rpc.healthOf('build').restUntil = 0; rpc.healthOf('build').state = 'untested'
    script.set('build.example', () => ({ status: 403 }))
    script.set('solana-rpc.publicnode.com', healthy); rpc.healthOf('publicnode').restUntil = 0; rpc.healthOf('publicnode').state = 'untested'
    calls.length = 0
    await connection.getLatestBlockhash()
    t('a 403 blocks the endpoint for the session', rpc.healthOf('build').state === 'blocked' && rpc.healthOf('build').restUntil === 0 && !rpc.usable(rpc.allEndpoints()[0]))
    // the ordering: ok first, untested next, resting-but-past last
    const order = rpc.orderedEndpoints().map(e => e.id)
    t('healthy endpoints are asked before untested ones', order[0] === 'publicnode', order.join(','))
    // web3.js's own retry on 429 is off: one request per endpoint, no sleeping
    script.set('solana-rpc.publicnode.com', () => ({ status: 429 }))
    script.set('solana.api.pocket.network', healthy); rpc.healthOf('pocket').restUntil = 0; rpc.healthOf('pocket').state = 'untested'
    calls.length = 0
    const t0 = Date.now()
    await connection.getLatestBlockhash()
    t('a 429 costs one request, not web3.js’s five retries with backoff', calls.filter(c => c.host === 'solana-rpc.publicnode.com').length === 1 && Date.now() - t0 < 2_000, `${Date.now() - t0} ms`)

    const sideCall = (method: string) => rpc.rpcFetch('https://ignored.example', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params: [] }) }).then(r => r.json() as Promise<{ result?: unknown; error?: unknown }>)
    // PublicNode answers a side read with a 403 and the NEXT ordinary request with a 429 — it is not asked one (`noSideReads`;
    // tried on its own in endpoints.test, section 10). The rule is driven through the endpoints that are.
    const vibeWas = { state: rpc.healthOf('vibestation').state, restUntil: rpc.healthOf('vibestation').restUntil, handler: script.get(VIBE) }
    for (const id of ['build', 'publicnode', 'pocket', 'vibestation']) { const h = rpc.healthOf(id); h.state = 'ok'; h.restUntil = 0 }
    rpc.forgetRefusedMethods()
    script.set('build.example', (r) => r.method === 'getTokenLargestAccounts' ? { status: 429 } : healthy(r))
    script.set('solana-rpc.publicnode.com', (r) => r.method === 'getTokenLargestAccounts' ? { status: 403 } : healthy(r))
    script.set('solana.api.pocket.network', (r) => r.method === 'getTokenLargestAccounts' ? { status: 403 } : healthy(r))
    script.set(VIBE, (r) => r.method === 'getTokenLargestAccounts' ? { result: 'LARGEST' } : healthy(r))
    calls.length = 0
    const largest = await sideCall('getTokenLargestAccounts')
    t('a side method refused with 429 and 403 is answered by the next endpoint that is asked — PublicNode, between them, is passed over', largest.result === 'LARGEST' && calls.map(c => c.host).join(' > ') === `build.example > solana.api.pocket.network > ${VIBE}`, calls.map(c => c.host).join(' > '))
    t('…and neither refusing endpoint is benched: both stay ok and usable', rpc.healthOf('build').state === 'ok' && rpc.healthOf('pocket').state === 'ok' && rpc.allEndpoints()[2].id === 'pocket' && rpc.usable(rpc.allEndpoints()[0]) && rpc.usable(rpc.allEndpoints()[2]))
    t('…so the second opinion is still there (two endpoints, the first two of the list)', rpc.twoEndpoints().map(e => e.id).join(',') === 'build,publicnode', rpc.twoEndpoints().map(e => e.id).join(','))
    calls.length = 0
    await sideCall('getTokenLargestAccounts')
    t('the refusal is remembered per endpoint and method: the next such read goes straight to the one that answers', calls.map(c => c.host).join(' > ') === VIBE)
    calls.length = 0
    await connection.getLatestBlockhash()
    t('…while every other request still asks the first endpoint', calls.map(c => c.host).join(' > ') === 'build.example')
    script.set('build.example', (r) => r.method === 'getTokenAccountsByOwner' ? { error: { code: -32601, message: 'Method not found' } } : healthy(r))
    script.set('solana.api.pocket.network', (r) => r.method === 'getTokenAccountsByOwner' ? { result: 'ACCOUNTS' } : healthy(r))
    calls.length = 0
    const owned = await sideCall('getTokenAccountsByOwner')
    t('a side method answered with HTTP 200 and a JSON-RPC error moves on too', owned.result === 'ACCOUNTS' && calls.map(c => c.host).join(' > ') === 'build.example > solana.api.pocket.network' && rpc.healthOf('build').state === 'ok')
    script.set('build.example', (r) => r.method === 'getTokenAccountsByOwner' ? { status: 429 } : healthy(r))
    script.set('solana-rpc.publicnode.com', (r) => r.method === 'getTokenAccountsByOwner' ? { status: 429 } : healthy(r))
    script.set('solana.api.pocket.network', (r) => r.method === 'getTokenAccountsByOwner' ? { status: 429 } : healthy(r))
    script.set(VIBE, (r) => r.method === 'getTokenAccountsByOwner' ? { status: 429 } : healthy(r))
    rpc.forgetRefusedMethods()
    const none = await rpc.rpcFetch('https://ignored.example', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'getTokenAccountsByOwner', params: [] }) })
    t('refused by every endpoint: the caller gets the last refusal, and all three endpoints are still usable', none.status === 429 && !rpc.noEndpointAvailable() && ['build', 'publicnode', 'pocket'].every(id => rpc.healthOf(id).state === 'ok'))
    script.set('build.example', () => ({ status: 429 }))
    await connection.getLatestBlockhash()
    t('a load-bearing method refused still rests the endpoint (the rule above is for the two side reads only)', rpc.healthOf('build').state === 'throttled')
    rpc.forgetRefusedMethods()
    { const h = rpc.healthOf('vibestation'); h.state = vibeWas.state; h.restUntil = vibeWas.restUntil; if (vibeWas.handler) script.set(VIBE, vibeWas.handler); else script.delete(VIBE) }
}

// --- 2b --------------------------------------------------------------------
console.log(`\n2b. THE ENDPOINT RULES\n${line()}`)
{
    // the defaults every test above overrides with its own short values
    t('the defaults, as figures: an endpoint is given 20 s, the second opinion 5 s', rpc.RPC_TIMEOUT_MS === 20_000 && rpc.SECOND_OPINION_TIMEOUT_MS === 5_000, `${rpc.RPC_TIMEOUT_MS} / ${rpc.SECOND_OPINION_TIMEOUT_MS}`)
    t('the side reads (a refusal there never rests the endpoint) are exactly the two holder lists — nothing a transaction depends on',
        [...rpc.SIDE_METHODS].sort().join() === 'getTokenAccountsByOwner,getTokenLargestAccounts' && !rpc.SIDE_METHODS.has('simulateTransaction') && !rpc.SIDE_METHODS.has('getSignatureStatuses') && !rpc.SIDE_METHODS.has('getLatestBlockhash'), [...rpc.SIDE_METHODS].join())
    const fresh = () => {
        for (const id of ['build', 'publicnode', 'pocket']) { const h = rpc.healthOf(id); h.state = 'untested'; h.restUntil = 0; h.note = null; h.fails = 0; h.answered = false }
        rpc.forgetRefusedMethods(); script.clear(); calls.length = 0
        script.set('build.example', healthy); script.set('solana-rpc.publicnode.com', healthy); script.set('solana.api.pocket.network', healthy)
    }
    const OTHER = 'GfVcyD4kkTrj4bKc7WA9sZCin9JDbdT4Zkd3EittNR1W'
    const otherChain = (r: Rpc): Answer => r.method === 'getLatestBlockhash' ? { result: { context: { slot: 1 }, value: { ...BLOCKHASH, blockhash: OTHER } } } : healthy(r)

    // a read that was on its way when the probe's verdict landed must not undo the verdict
    for (const verdict of ['wrongChain', 'blocked'] as const) {
        fresh()
        script.set('build.example', r => { rpc.healthOf('build').state = verdict; return otherChain(r) })   // the verdict lands while the read is in flight
        const bh = await connection.getLatestBlockhash()
        t(`a read in flight does not undo the probe's "${verdict}"`, rpc.healthOf('build').state === verdict && !rpc.usable(rpc.allEndpoints()[0]), rpc.healthOf('build').state)
        t(`…and that endpoint's answer is not the one the caller gets: the next endpoint's is`, bh.blockhash === BLOCKHASH.blockhash && calls.map(c => c.host).join(' > ') === 'build.example > solana-rpc.publicnode.com', bh.blockhash.slice(0, 8))
    }
    fresh()
    script.set('build.example', r => { rpc.healthOf('build').state = 'wrongChain'; return otherChain(r) })
    script.set('solana-rpc.publicnode.com', () => ({ status: 503 })); script.set('solana.api.pocket.network', () => 'network')
    let alone: unknown = null
    try { await connection.getLatestBlockhash() } catch (e) { alone = e }
    t('…not even when every other endpoint fails: another chain\'s answer is never handed on', alone !== null, alone === null ? 'answered' : 'threw')

    // the first endpoint of the list after a hiccup: first again once its rest is over
    fresh()
    for (const id of ['build', 'publicnode', 'pocket']) { rpc.healthOf(id).state = 'ok'; rpc.healthOf(id).answered = true }   // all three have answered before
    script.set('build.example', () => ({ status: 429 }))
    await connection.getLatestBlockhash()
    const firstRest = rpc.healthOf('build').restUntil - Date.now()
    t('one 429: the first endpoint rests ten seconds, the next answers', rpc.healthOf('build').state === 'throttled' && firstRest > 8_000 && firstRest <= 10_000 && rpc.orderedEndpoints()[0].id === 'publicnode')
    rpc.healthOf('build').restUntil = Date.now() - 1
    t('its rest over, it is FIRST again', rpc.orderedEndpoints().map(e => e.id).join(',') === 'build,publicnode,pocket', rpc.orderedEndpoints().map(e => e.id).join(','))
    script.set('build.example', healthy); calls.length = 0
    await connection.getLatestBlockhash()
    t('…the next request asks it first, and it reads "ok" again', calls[0].host === 'build.example' && calls.length === 1 && rpc.healthOf('build').state === 'ok')
    // an endpoint that keeps failing does not get a request every ten seconds: each failure in a row doubles its rest
    script.set('build.example', () => ({ status: 429 }))
    const rests: number[] = []
    for (let i = 0; i < 8; i++) { await connection.getLatestBlockhash(); rests.push(Math.round((rpc.healthOf('build').restUntil - Date.now()) / 1000)); rpc.healthOf('build').restUntil = Date.now() - 1 }
    t('an endpoint that fails again and again rests twice as long each time, five minutes at most', rests.join(',') === '10,20,40,80,160,300,300,300', rests.join(','))
    script.set('build.example', healthy)
    await connection.getLatestBlockhash()
    script.set('build.example', () => ({ status: 429 }))
    await connection.getLatestBlockhash()
    t('…and one good answer starts the count afresh', Math.round((rpc.healthOf('build').restUntil - Date.now()) / 1000) === 10)
    t('an endpoint that has never answered still waits behind the ones that have', (() => { fresh(); rpc.healthOf('publicnode').state = 'ok'; return rpc.orderedEndpoints().map(e => e.id).join(',') === 'publicnode,build,pocket' })())
    t('…also one that FAILED without ever answering, once its rest is over (a dead endpoint does not climb over a working one)', (() => {
        fresh(); rpc.healthOf('publicnode').state = 'ok'; const h = rpc.healthOf('build'); h.state = 'down'; h.restUntil = Date.now() - 1
        return rpc.orderedEndpoints().map(e => e.id).join(',') === 'publicnode,build,pocket' })())

    // a browser without AbortSignal.timeout (Safari 15, old WebViews)
    const saved = AbortSignal.timeout
    ;(AbortSignal as unknown as { timeout?: unknown }).timeout = undefined
    try {
        fresh()
        let read: unknown = null
        try { read = await connection.getLatestBlockhash() } catch (e) { read = e }
        t('without AbortSignal.timeout a read still succeeds', !(read instanceof Error) && rpc.healthOf('build').state === 'ok', read instanceof Error ? read.message.slice(0, 60) : '')
        const signal = rpc.timeoutSignal(30)
        await new Promise(r => setTimeout(r, 90))
        t('…and the stand-in still gives up after the time asked for', signal.aborted && !rpc.timeoutSignal(60_000).aborted)
    } finally { AbortSignal.timeout = saved }
    t('with AbortSignal.timeout it is the browser\'s own', rpc.timeoutSignal(60_000) instanceof AbortSignal)

    // the probe's "refuses this app (403)"
    fresh()
    script.set('build.example', r => r.method === 'getHealth' ? { error: { code: -32005, message: 'Node is behind by 1403 slots' } } : healthy(r))
    let h = await rpc.probeEndpoint(rpc.allEndpoints()[0])
    t('a node whose getHealth says "behind by 1403 slots" is not "refuses this app (403)": it answers', h.state === 'ok' && /1403/.test(h.note ?? ''), `${h.state} — ${h.note}`)
    fresh()
    script.set('build.example', r => r.method === 'getMultipleAccounts' ? { status: 403 } : healthy(r))
    h = await rpc.probeEndpoint(rpc.allEndpoints()[0])
    t('a real HTTP 403 to one of the calls still is', h.state === 'blocked', `${h.state} — ${h.note}`)
    fresh()
    script.set('build.example', r => r.method === 'getSignaturesForAddress' ? { error: { code: -32052, message: 'API key is not allowed to access method' } } : healthy(r))
    h = await rpc.probeEndpoint(rpc.allEndpoints()[0])
    t('…and so is a provider\'s "API key is not allowed"', h.state === 'blocked', `${h.state} — ${h.note}`)

    // the reader's own endpoint: what is refused, and why
    const why = (v: string) => rpc.rpcUrlProblem(v)
    t('a URL with a user name and a password is refused, with its own reason (a browser cannot call it)',
        rpc.validateRpcUrl('https://user:pass@rpc.example/') === null && why('https://user:pass@rpc.example/') === 'credentials')
    t('plain http to another host has its own reason too', why('http://example.com') === 'plainHttp' && why('http://localhost:8899') === null)
    t('the other refusals and the good ones', why('not a url') === 'notUrl' && why('ftp://x') === 'scheme' && why('wss://x.example') === 'scheme' && why('') === 'notUrl'
        && why('https://my.node.example:8899/path?x=1') === null && why('ws://localhost:8900') === 'scheme')
    // the row of the footer
    t('the footer\'s row shows an endpoint\'s scheme and host, never its path or its key', rpc.shownAddress('https://rpc.example.org/v1/abcdef0123456789?' + 'api-key' + '=SECRETSECRET') === 'https://rpc.example.org/…'
        && rpc.shownAddress('https://solana-rpc.publicnode.com') === 'https://solana-rpc.publicnode.com' && rpc.shownAddress('http://127.0.0.1:8899/') === 'http://127.0.0.1:8899' && rpc.shownAddress('junk') === '…')
    fresh(); script.clear()
}

// --- 3. the probe and the genesis check -------------------------------------------
console.log(`\n3. THE PROBE AND THE GENESIS CHECK\n${line()}`)
{
    for (const id of ['build', 'publicnode', 'pocket']) { const h = rpc.healthOf(id); h.state = 'untested'; h.restUntil = 0 }
    script.set('build.example', (r) => r.method === 'getGenesisHash' ? { result: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' } : healthy(r))
    script.set('solana-rpc.publicnode.com', healthy)
    script.set('solana.api.pocket.network', (r) => r.method === 'getSignaturesForAddress' ? { error: { code: -32601, message: 'Method not found' } } : healthy(r))
    const eps = rpc.allEndpoints()
    const [b, p, k] = await Promise.all([rpc.probeEndpoint(eps[0]), rpc.probeEndpoint(eps[1]), rpc.probeEndpoint(eps[2])])
    t('an endpoint on another chain is wrongChain and never used', b.state === 'wrongChain' && !rpc.usable(eps[0]), b.note ?? '')
    t('a healthy endpoint is ok with its genesis recorded', p.state === 'ok' && p.genesis === GENESIS && typeof p.latencyMs === 'number')
    t('an endpoint missing one method is still ok, with the note', k.state === 'ok' && /Method not found/.test(k.note ?? ''))
    script.set('solana.api.pocket.network', () => ({ status: 403 }))
    const k2 = await rpc.probeEndpoint(eps[2])
    t('a 403 everywhere is blocked', k2.state === 'blocked')
    script.set('solana.api.pocket.network', () => 'network')
    const k3 = await rpc.probeEndpoint(eps[2])
    t('no answer at all is down', k3.state === 'down')
    script.set('solana.api.pocket.network', (r) => r.method === 'getHealth' ? healthy(r) : { status: 429 })
    const k4 = await rpc.probeEndpoint(eps[2])
    t('a 429 among the calls is throttled', k4.state === 'throttled')
    script.set('solana.api.pocket.network', () => ({ error: { code: -32601, message: 'Method not found' } }))
    const k5 = await rpc.probeEndpoint(eps[2])
    t('an endpoint answering 200 with a JSON-RPC error to every method is DOWN, not "answers"', k5.state === 'down', `${k5.state}: ${k5.note}`)
    script.set('solana.api.pocket.network', (r) => r.method === 'getLatestBlockhash' ? { error: { code: -32005, message: 'Node is unhealthy' } } : healthy(r))
    const k6 = await rpc.probeEndpoint(eps[2])
    t('an endpoint that answers everything but the blockhash call is DOWN (no transaction can do without it)', k6.state === 'down' && /getLatestBlockhash/.test(k6.note ?? ''), `${k6.state}: ${k6.note}`)
    script.set('solana.api.pocket.network', (r) => r.method === 'getHealth' ? { result: 'behind' } : healthy(r))
    const k7 = await rpc.probeEndpoint(eps[2])
    t('a getHealth body other than "ok" is noted, the endpoint still ok (the blockhash answers)', k7.state === 'ok' && /getHealth/.test(k7.note ?? ''), `${k7.state}: ${k7.note}`)
    script.set('solana.api.pocket.network', (r) => r.method === 'getGenesisHash' ? { error: { code: -32601, message: 'Method not found' } } : healthy(r))
    const k8 = await rpc.probeEndpoint(eps[2])
    t('an endpoint that refuses getGenesisHash alone stays ok with the note (the chain check is bypassed there)', k8.state === 'ok' && k8.genesis === null, `${k8.state}: ${k8.note}`)
    script.set('solana.api.pocket.network', healthy)
    for (const id of ['pocket']) { const h = rpc.healthOf(id); h.state = 'untested'; h.restUntil = 0 }
    await rpc.probeEndpoint(eps[2])
    script.set(VIBE, healthy)
    t('the Vibe Station entry is probed like the others (HTTP)', (await rpc.probeEndpoint(eps[3])).state === 'ok')
    const snap = rpc.rpcSnapshot()
    t('the snapshot lists every endpoint with its health', snap.length === 4 && snap[0].health.state === 'wrongChain' && snap[1].health.state === 'ok')
    // the probe runs once; a reset lets it run again
    const once = rpc.probeAll()
    t('probeAll returns the same promise until reset', rpc.probeAll() === once)
    await once
    rpc.resetProbe()
    t('and a different one after', rpc.probeAll() !== once)
    await rpc.probeAll()

    // the kept result: a tab's sessionStorage holds the probe for a minute;
    // the next page takes it instead of asking again
    const store = new Map<string, string>()
    const fakeWindow = {
        location: { pathname: '/', origin: 'https://nippin.example' },
        sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } },
        localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    }
    ;(globalThis as unknown as { window: unknown }).window = fakeWindow
    try {
        rpc.resetProbe()
        calls.length = 0
        await rpc.probeAll()
        const probed = calls.length
        const kept = store.get('nippinProbe')
        t('the probe is kept in sessionStorage with its time', probed > 0 && !!kept && typeof JSON.parse(kept!).at === 'number', `${probed} calls`)
        rpc.resetProbe(); store.set('nippinProbe', kept!)      // a new page: the module forgets, the tab remembers
        for (const id of ['build', 'publicnode', 'pocket']) { const h = rpc.healthOf(id); h.state = 'untested' }
        calls.length = 0
        await rpc.probeAll()
        t('a kept result under a minute old is taken: no call, the states restored', calls.length === 0 && rpc.healthOf('publicnode').state === 'ok' && rpc.healthOf('build').state === 'wrongChain')
        rpc.resetProbe(); store.set('nippinProbe', JSON.stringify({ ...JSON.parse(kept!), at: Date.now() - 61_000 }))
        calls.length = 0
        await rpc.probeAll()
        t('a kept result over a minute old is probed again', calls.length === probed)
        rpc.resetProbe(); store.set('nippinProbe', JSON.stringify({ at: Date.now(), health: { build: { state: 'ok' } } }))
        calls.length = 0
        await rpc.probeAll()
        t('a kept result that does not cover the list is probed again', calls.length === probed)
        rpc.resetProbe(); store.set('nippinProbe', JSON.stringify({ at: Date.now(), health: { build: { state: 'rm -rf' }, publicnode: { state: 'ok' }, pocket: { state: 'ok' } } }))
        calls.length = 0
        await rpc.probeAll()
        t('a kept result with a state that is not one of ours is probed again', calls.length === probed)
        rpc.resetProbe()
        t('reset forgets the kept result too', !store.has('nippinProbe'))
        script.set('solana.api.pocket.network', () => 'network')
        await rpc.probeAll()
        t('a probe with an endpoint down is not kept: the next page probes again', rpc.healthOf('pocket').state === 'down' && !store.has('nippinProbe'))
        script.set('solana.api.pocket.network', (r) => r.method === 'getHealth' ? healthy(r) : { status: 429 })
        rpc.resetProbe(); await rpc.probeAll()
        t('nor one with an endpoint throttled', rpc.healthOf('pocket').state === 'throttled' && !store.has('nippinProbe'))
        script.set('solana.api.pocket.network', healthy)
        rpc.resetProbe(); rpc.setLeaving(true); await rpc.probeAll()
        t('a page that is being left stores nothing, whatever the probe said', rpc.healthOf('pocket').state === 'ok' && !store.has('nippinProbe'))
        rpc.setLeaving(false); rpc.resetProbe(); await rpc.probeAll()
        t('…and a page that stays stores a clean result', store.has('nippinProbe'))
        rpc.resetProbe()
        script.set('solana.api.pocket.network', (r) => new Promise(res => setTimeout(() => res(healthy(r)), 150)))   // one endpoint stalls the probe
        const inFlight = rpc.probeAll()
        rpc.resetProbe()                                   // the paste: the module forgets while the probe is still running
        await inFlight
        t('a probe in flight when the endpoint changed does not store its result', !store.has('nippinProbe'))
        await rpc.probeAll()
        t('…and the probe started after the change does', store.has('nippinProbe'))
        script.set('solana.api.pocket.network', healthy)
        rpc.resetProbe()
        store.set('nippinProbe', kept!)
        // a gateway path: no storage. `isSharedOrigin` is decided once per module, so a fresh instance.
        fakeWindow.location.pathname = '/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ/'
        // the query string defeats the module cache (a fresh module decides `isSharedOrigin` afresh); the type is the module's
        // @ts-expect-error — a query on a module path is not a module specifier the compiler knows; Node resolves it
        const rpc2 = await import('../lib/rpc.ts?shared-origin') as typeof rpc
        calls.length = 0
        await rpc2.probeAll()
        t('on a shared origin nothing is kept or taken', rpc2.isSharedOrigin() && calls.length === probed && store.get('nippinProbe') === kept)
    } finally {
        delete (globalThis as unknown as { window?: unknown }).window
        rpc.resetProbe()
        await rpc.probeAll()
    }
}

// --- 4. the simulation guard ----------------------------------------------------
console.log(`\n4. THE SIMULATION GUARD (per transaction, one endpoint's word)\n${line()}`)
{
    const payer = Keypair.generate().publicKey
    const pid = new PublicKey('8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z')
    const ix = (tag: number) => new TransactionInstruction({ programId: pid, keys: [], data: Buffer.from([tag]) })
    // five instructions: 0 trade, 1 record, 2 openChunk, 3 register, 4 touch
    const instructions = [ix(0), ix(1), ix(2), ix(3), ix(4)]
    const optional: import('../lib/tx.ts').Optional[] = [
        { index: 1, kind: 'record' },
        { index: 2, kind: 'openChunk', dependents: [3, 4] },
        { index: 3, kind: 'register', dependents: [4] },
        { index: 4, kind: 'touch' },
    ]
    /** A fake connection: `fails` maps the tag byte of the failing live instruction to a custom code. */
    const fake = (fails: Record<number, number | 'other'>, units = 123_456) => ({
        getLatestBlockhash: async () => BLOCKHASH,
        simulateTransaction: async (vt: import('@solana/web3.js').VersionedTransaction) => {
            // the compiled message: index 0 is the compute budget; the rest carry our tag bytes
            const msg = vt.message
            for (let i = 1; i < msg.compiledInstructions.length; i++) {
                const tag = msg.compiledInstructions[i].data[0]
                if (tag in fails) {
                    const f = fails[tag]
                    return { value: { err: { InstructionError: [i, f === 'other' ? 'ProgramFailedToComplete' : { Custom: f }] }, logs: ['Program log: boom'], unitsConsumed: 0 } }
                }
            }
            return { value: { err: null, logs: [], unitsConsumed: units } }
        },
    }) as unknown as import('@solana/web3.js').Connection

    const clean = await tx.buildTx({ payer, instructions, optional, conn: fake({}) })
    t('a clean simulation strips nothing and sets the compute limit from the consumption',
        clean.stripped.length === 0 && clean.instructions.length === 5 && clean.unitsConsumed === 123_456
        && clean.tx.message.compiledInstructions.length === 6 && clean.size <= 1232 && clean.lastValidBlockHeight === 1_000)
    {
        const cb = clean.tx.message.compiledInstructions[0]
        const units = Buffer.from(cb.data).readUInt32LE(1)
        t('the limit is consumption × 1.15 + 20,000', cb.data[0] === 2 && units === Math.ceil(123_456 * 1.15) + 20_000, `${units} CU`)
    }
    const small = await tx.buildTx({ payer, instructions, optional, conn: fake({}, 1_000) })
    t('and never below the floor', Buffer.from(small.tx.message.compiledInstructions[0].data).readUInt32LE(1) === 50_000)

    const rec = await tx.buildTx({ payer, instructions, optional, conn: fake({ 1: 7016 }) })
    t('a recording that fails in the simulation is stripped, the trade goes on',
        rec.stripped.map(s => s.index).join(',') === '1' && rec.instructions.length === 4)
    const reg = await tx.buildTx({ payer, instructions, optional, conn: fake({ 3: 7503 }) })
    t('a failing register takes its touch with it', reg.stripped.map(s => s.index).sort().join(',') === '3,4' && reg.instructions.length === 3)
    const open = await tx.buildTx({ payer, instructions, optional, conn: fake({ 2: 7504 }) })
    t('a failing open_chunk takes register and touch with it', open.stripped.map(s => s.index).sort().join(',') === '2,3,4' && open.instructions.length === 2)
    const two = await tx.buildTx({ payer, instructions, optional, conn: fake({ 1: 7016, 4: 7507 }) })
    t('two independent failures are repaired in two passes', two.stripped.map(s => s.index).sort().join(',') === '1,4' && two.instructions.length === 3)

    let err: unknown = null
    try { await tx.buildTx({ payer, instructions, optional, conn: fake({ 0: 6001 }) }) } catch (e) { err = e }
    t('a failure in the trade itself is reported and nothing is built', err instanceof tx.TxError && err.kind === 'simulationFailed' && err.code === 6001 && err.instruction === 0)
    t('… and names the program the failing instruction called (codes are per program: pump 6004 is not Meteora 6004)', err instanceof tx.TxError && err.program === pid.toBase58())
    // the Jito tip: added by runTx as the last instruction, a plain transfer to one of the eight accounts, never below the minimum
    const tipped = tx.withJitoTip(payer, [ix(0), ix(1)])
    const tipIx = tipped[tipped.length - 1]
    t('with Jito chosen the tip rides last, 0.0001 SOL to one of the eight tip accounts',
        tipped.length === 3 && tipIx.programId.equals(SystemProgram.programId) && tx.JITO_TIP_ACCOUNTS.some(a => a.equals(tipIx.keys[1].pubkey))
        && Buffer.from(tipIx.data).readBigUInt64LE(4) === BigInt(tx.JITO_DEFAULT_TIP_LAMPORTS) && tx.JITO_DEFAULT_TIP_LAMPORTS >= tx.JITO_MIN_TIP_LAMPORTS)
    t('a tip under the minimum is raised to it', Buffer.from(tx.withJitoTip(payer, [], 1)[0].data).readBigUInt64LE(4) === BigInt(tx.JITO_MIN_TIP_LAMPORTS))
    t('the default tip IS 100,000 lamports (0.0001 SOL) and the minimum 1,000 — the figures, not the constants', tx.JITO_DEFAULT_TIP_LAMPORTS === 100_000 && tx.JITO_MIN_TIP_LAMPORTS === 1_000 && Buffer.from(tipIx.data).readBigUInt64LE(4) === 100_000n, `${tx.JITO_DEFAULT_TIP_LAMPORTS} / ${tx.JITO_MIN_TIP_LAMPORTS}`)
    t('the eight tip accounts are Jito\'s eight, address by address',
        tx.JITO_TIP_ACCOUNTS.map(a => a.toBase58()).join(' ') === ['96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5', 'HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe', 'Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY', 'ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49',
            'DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh', 'ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt', 'DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL', '3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT'].join(' '))
    t('the one program whose appended instructions a wallet\'s answer may carry is Lighthouse, by its address', tx.LIGHTHOUSE_PROGRAM.toBase58() === 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95')
    // A failure that is not a program error at a required instruction may be a rider's: one more simulation without any rider.
    type Sim = (vt: import('@solana/web3.js').VersionedTransaction) => Promise<unknown>
    let sims = 0
    const counting = (simulate: Sim) => ({ getLatestBlockhash: async () => BLOCKHASH, simulateTransaction: async (vt: import('@solana/web3.js').VersionedTransaction) => { sims++; return simulate(vt) } }) as unknown as import('@solana/web3.js').Connection
    const of = (fails: Record<number, number | 'other'>) => (fake(fails) as unknown as { simulateTransaction: Sim }).simulateTransaction
    const limitOf = (b: { tx: import('@solana/web3.js').VersionedTransaction }) => Buffer.from(b.tx.message.compiledInstructions[0].data).readUInt32LE(1)
    {
        const bare = await tx.buildTx({ payer, instructions, optional, conn: counting(of({ 1: 'other' })) })
        t('a failure at a rider that is no program error (a panic, a compute overrun) takes every rider off: the trade goes out bare after one more simulation and the finished message\'s own, the four riders named as left out',
            bare.instructions.length === 1 && bare.stripped.map(x => x.index).sort().join(',') === '1,2,3,4' && sims === 3 && bare.tx.message.compiledInstructions.length === 2,
            `${bare.instructions.length} instruction(s), ${sims} simulations`)
        sims = 0
        const rentShort: Sim = async vt => vt.message.compiledInstructions.length > 2
            ? { value: { err: { InsufficientFundsForRent: { account_index: 0 } }, logs: [], unitsConsumed: 0 } }
            : { value: { err: null, logs: [], unitsConsumed: 5_000 } }
        const lean = await tx.buildTx({ payer, instructions, optional, conn: counting(rentShort) })
        t('a failure no instruction is named for (the riders\' rent) is tried once without them too, and the trade that fits goes out', lean.instructions.length === 1 && lean.stripped.length === 4 && sims === 3, `${sims} simulations`)
        sims = 0; err = null
        try { await tx.buildTx({ payer, instructions, optional, conn: counting(of({ 0: 'other' })) }) } catch (e) { err = e }
        t('when the trade fails without its riders as well, the FIRST failure is reported and nothing is built',
            err instanceof tx.TxError && err.kind === 'simulationFailed' && err.instruction === 0 && sims === 2, `${sims} simulations`)
        sims = 0; err = null
        try { await tx.buildTx({ payer, instructions, optional, conn: counting(of({ 0: 6001 })) }) } catch (e) { err = e }
        t('a program error at the trade itself is the trade\'s own: refused after the one simulation', err instanceof tx.TxError && err.code === 6001 && sims === 1, `${sims} simulation(s)`)
        sims = 0; err = null
        try { await tx.buildTx({ payer, instructions: [ix(0)], conn: counting(of({ 0: 'other' })) }) } catch (e) { err = e }
        t('a transaction without riders has nothing to leave out: refused after the one simulation', err instanceof tx.TxError && err.kind === 'simulationFailed' && sims === 1)
        {
            // THE FINISHED MESSAGE, ONCE MORE. The guard's simulations run under the whole budget; the last one runs the
            // message the wallet will be handed, its limit in it.
            const limitsSeen: number[] = []
            const watching = (simulate: Sim): Sim => async vt => { limitsSeen.push(Buffer.from(vt.message.compiledInstructions[0].data).readUInt32LE(1)); return simulate(vt) }
            sims = 0
            const twice = await tx.buildTx({ payer, instructions, optional, conn: counting(watching(of({}))) })
            t('a clean build simulates twice: under the whole budget, then the finished message with its own limit in it',
                sims === 2 && limitsSeen.join(',') === `${tx.MAX_COMPUTE_UNITS},${limitOf(twice)}` && limitOf(twice) === Math.ceil(123_456 * 1.15) + 20_000, limitsSeen.join(','))
            // clean under the whole budget, out of compute under the limit the transaction carries
            const underLimit = (fail: unknown): Sim => async vt => Buffer.from(vt.message.compiledInstructions[0].data).readUInt32LE(1) === tx.MAX_COMPUTE_UNITS
                ? { value: { err: null, logs: [], unitsConsumed: 123_456 } }
                : { value: { err: fail, logs: ['Program log: boom'], unitsConsumed: 0 } }
            sims = 0; err = null
            try { await tx.buildTx({ payer, instructions, optional, conn: counting(underLimit({ InstructionError: [1, 'ProgramFailedToComplete'] })) }) } catch (e) { err = e }
            t('a finished message that fails its simulation is refused — simulationFailed, the instruction and its program named — and nothing is built',
                err instanceof tx.TxError && err.kind === 'simulationFailed' && tx.txErrorKey(err) === 'txSimulationFailed' && err.instruction === 0 && err.program === pid.toBase58() && sims === 2, `${sims} simulations`)
            sims = 0; err = null
            try { await tx.buildTx({ payer, instructions, optional, conn: counting(underLimit({ InstructionError: [2, { Custom: 7016 }] })) }) } catch (e) { err = e }
            t('…a rider\'s program error there too: nothing is stripped any more, the transaction stops (the code and the caller\'s own numbering kept)',
                err instanceof tx.TxError && err.kind === 'simulationFailed' && err.code === 7016 && err.instruction === 1 && sims === 2, `${sims} simulations`)
            // the numbering after a strip: the recording (1) left out by the guard, the finished message fails at its second instruction — the caller's 2
            sims = 0; err = null
            const afterStrip: Sim = async vt => Buffer.from(vt.message.compiledInstructions[0].data).readUInt32LE(1) === tx.MAX_COMPUTE_UNITS
                ? of({ 1: 7016 })(vt)
                : { value: { err: { InstructionError: [2, { Custom: 6001 }] }, logs: [], unitsConsumed: 0 } }
            try { await tx.buildTx({ payer, instructions, optional, conn: counting(afterStrip) }) } catch (e) { err = e }
            t('…and after a strip the failing instruction is named in the caller\'s numbering', err instanceof tx.TxError && err.kind === 'simulationFailed' && err.code === 6001 && err.instruction === 2 && sims === 3, `${sims} simulations`)
            sims = 0; err = null
            const dies: Sim = async vt => { if (Buffer.from(vt.message.compiledInstructions[0].data).readUInt32LE(1) !== tx.MAX_COMPUTE_UNITS) throw new Error('fetch failed'); return { value: { err: null, logs: [], unitsConsumed: 123_456 } } }
            try { await tx.buildTx({ payer, instructions, optional, conn: counting(dies) }) } catch (e) { err = e }
            t('…and an endpoint that does not answer that simulation is noEndpoint: nothing is built without it', err instanceof tx.TxError && err.kind === 'noEndpoint' && sims === 2)
        }
        const silent = await tx.buildTx({ payer, instructions, optional, conn: counting(async () => ({ value: { err: null, logs: [] } })) })
        t('a simulation that names no consumption gets the whole budget, not the floor', limitOf(silent) === tx.MAX_COMPUTE_UNITS && tx.MAX_COMPUTE_UNITS === 1_400_000, `${limitOf(silent)} CU`)
    }
    err = null
    try { await tx.buildTx({ payer, instructions: [ix(0)], conn: { getLatestBlockhash: async () => { throw new Error('nope') } } as unknown as import('@solana/web3.js').Connection }) } catch (e) { err = e }
    t('no blockhash means noEndpoint, said plainly', err instanceof tx.TxError && err.kind === 'noEndpoint')
    // extra signers are signed in the app; the size is checked
    const mint = Keypair.generate()
    const signed = await tx.buildTx({ payer, instructions: [SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: mint.publicKey, lamports: 1, space: 0, programId: SystemProgram.programId })], extraSigners: [mint], conn: fake({}) })
    t('an extra signer (the launch’s mint) is signed in the app, the payer’s slot left for the wallet',
        signed.tx.signatures.length === 2 && signed.tx.signatures[1].some(b => b !== 0) && signed.tx.signatures[0].every(b => b === 0))
    err = null
    const big = Array.from({ length: 40 }, (_, i) => new TransactionInstruction({ programId: pid, keys: [{ pubkey: Keypair.generate().publicKey, isSigner: false, isWritable: false }], data: Buffer.alloc(20, i) }))
    try { await tx.buildTx({ payer, instructions: big, conn: fake({}) }) } catch (e) { err = e }
    t('a transaction over 1,232 bytes with nothing optional is refused before signing', err instanceof tx.TxError && err.kind === 'tooLarge')
    // over the limit WITH optional instructions: the last optional goes first until it fits
    const wide = (tag: number) => new TransactionInstruction({ programId: pid, keys: [], data: Buffer.alloc(100, tag) })
    const fat = [...big.slice(0, 18), wide(1), wide(4)]
    const trimmed = await tx.buildTx({ payer, instructions: fat, optional: [{ index: 18, kind: 'record' }, { index: 19, kind: 'touch' }], conn: fake({}) })
    t('optional instructions that do not fit are left out, the last first, until it fits', trimmed.stripped.map(s => s.index).join(',') === '19,18' && trimmed.instructions.length === 18 && trimmed.size <= 1232, `${trimmed.size} bytes, stripped ${trimmed.stripped.map(s => s.index).join(',')}`)
    const slim = [...big.slice(0, 18), new TransactionInstruction({ programId: pid, keys: [], data: Buffer.alloc(10, 1) })]   // 1,216 + 14 = 1,230 bytes
    const fits = await tx.buildTx({ payer, instructions: slim, optional: [{ index: 18, kind: 'record' }], conn: fake({}) })
    t('and one that fits stays', fits.stripped.length === 0 && fits.instructions.length === 19 && fits.size <= 1232, `${fits.size} bytes`)
    const atLimit = await tx.buildTx({ payer, instructions: [...big.slice(0, 18), new TransactionInstruction({ programId: pid, keys: [], data: Buffer.alloc(13, 1) })], optional: [{ index: 18, kind: 'record' }], conn: fake({}) })
    const overByOne = await tx.buildTx({ payer, instructions: [...big.slice(0, 18), new TransactionInstruction({ programId: pid, keys: [], data: Buffer.alloc(14, 1) })], optional: [{ index: 18, kind: 'record' }], conn: fake({}) })
    t('exactly 1,232 bytes is the limit, not over it: nothing stripped; one byte more strips the optional', atLimit.size === 1232 && atLimit.stripped.length === 0 && overByOne.stripped.length === 1 && overByOne.size < 1232, `${atLimit.size} / ${overByOne.size} bytes`)
    // `onlyFor` — the trader's NIPPIN account creation exists for the reward alone and goes when the reward goes,
    // by a program error (the reward refused) and by size (the reward, the later optional, is the size victim)
    const ride: import('../lib/tx.ts').Optional[] = [{ index: 1, kind: 'rewardAccount', dependents: [2], onlyFor: 2 }, { index: 2, kind: 'reward' }]
    const refused = await tx.buildTx({ payer, instructions: [ix(0), ix(1), ix(2)], optional: ride, conn: fake({ 2: 7022 }) })
    t('a refused reward takes the account creation that was there for it alone (onlyFor): no rent for nothing', refused.stripped.map(s => s.index).sort().join(',') === '1,2' && refused.instructions.length === 1, `stripped ${refused.stripped.map(s => s.index).join(',')}`)
    const noAccount = await tx.buildTx({ payer, instructions: [ix(0), ix(1), ix(2)], optional: ride, conn: fake({ 1: 1 }) })
    t('a refused account creation takes the reward that depends on it (dependents)', noAccount.stripped.map(s => s.index).sort().join(',') === '1,2' && noAccount.instructions.length === 1, `stripped ${noAccount.stripped.map(s => s.index).join(',')}`)
    const fatRide = [...big.slice(0, 17), new TransactionInstruction({ programId: pid, keys: [], data: Buffer.alloc(10, 9) }), wide(7)]   // 1,160 + 14 + 104 = 1,278 bytes
    const sized = await tx.buildTx({ payer, instructions: fatRide, optional: [{ index: 17, kind: 'rewardAccount', dependents: [18], onlyFor: 18 }, { index: 18, kind: 'reward' }], conn: fake({}) })
    t('a size strip of the reward takes its account creation with it (onlyFor on the size path too)', sized.stripped.map(s => s.index).sort().join(',') === '17,18' && sized.instructions.length === 17 && sized.size <= 1232, `${sized.size} bytes, stripped ${sized.stripped.map(s => s.index).join(',')}`)
    const lost = await tx.buildTx({ payer, instructions: [ix(0), ix(1), ix(2)], optional: ride, conn: fake({ 2: 'other' }) })
    t('a reward failing with no program error does not refuse the trade: it goes out without the reward and its account creation', lost.instructions.length === 1 && lost.stripped.map(s => s.index).sort().join(',') === '1,2', `stripped ${lost.stripped.map(s => s.index).join(',')}`)
    // the error reader
    t('InstructionError is read for index and custom code', JSON.stringify(tx.instructionFailure({ err: { InstructionError: [3, { Custom: 7015 }] }, logs: [], accounts: null, unitsConsumed: 0, returnData: null } as never)) === JSON.stringify({ index: 3, custom: 7015, raw: { Custom: 7015 }, logs: [] })
        && tx.instructionFailure({ err: 'AccountNotFound', logs: [] } as never) === null)
}

// --- 5. sending through the wallet ----------------------------------------------------
console.log(`\n5. SENDING THROUGH THE WALLET\n${line()}`)
{
    const payer = Keypair.generate()
    const pid = new PublicKey('8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z')
    const fake = { getLatestBlockhash: async () => BLOCKHASH, simulateTransaction: async () => ({ value: { err: null, logs: [], unitsConsumed: 1000 } }), sendRawTransaction: async () => 'raw' } as unknown as import('@solana/web3.js').Connection
    const built = await tx.buildTx({ payer: payer.publicKey, instructions: [new TransactionInstruction({ programId: pid, keys: [], data: Buffer.from([1]) })], conn: fake })
    const sig = new Uint8Array(64).fill(7)
    const sig58 = (await import('bs58')).default.encode(sig)
    const seen: { chain?: string; via?: string }[] = []
    const standard = (chains: string[], features: string[]) => ({
        publicKey: payer.publicKey, standard: true,
        wallet: {
            accounts: [{ address: payer.publicKey.toBase58(), chains, features }],
            features: {
                'solana:signAndSendTransaction': { signAndSendTransaction: async (i: { chain: string; transaction: Uint8Array }) => { seen.push({ chain: i.chain, via: 'sas' }); return [{ signature: sig }] } },
                // a wallet SIGNS: the bytes come back with the payer's signature in them
                'solana:signTransaction': { signTransaction: async (i: { chain: string; transaction: Uint8Array }) => { seen.push({ chain: i.chain, via: 'sign' }); const v = VersionedTransaction.deserialize(i.transaction); v.sign([payer]); return [{ signedTransaction: v.serialize() }] } },
            },
        },
    })
    const sendOptions: Record<string, unknown>[] = []
    const sendRaw = { ...fake, sendRawTransaction: async (_: Uint8Array, o?: Record<string, unknown>) => { seen.push({ via: 'raw' }); sendOptions.push(o ?? {}); return sig58 } } as unknown as import('@solana/web3.js').Connection
    // what the payer's signature over this message IS (ed25519 is deterministic); the endpoint's answer `sig58` is a different value on purpose
    const ownSig = (() => { const v = VersionedTransaction.deserialize(built.tx.serialize()); v.sign([payer]); return (bs58 as { encode(b: Uint8Array): string }).encode(v.signatures[0]) })()
    t('a Wallet Standard wallet signs AND sends, the chain named explicitly as solana:mainnet',
        await sendViaWallet(standard(['solana:mainnet'], ['solana:signAndSendTransaction']), built, sendRaw) === sig58 && seen.pop()?.chain === 'solana:mainnet')
    t('a sign-only Wallet Standard wallet signs and the app sends the raw transaction',
        await sendViaWallet(standard(['solana:mainnet'], ['solana:signTransaction']), built, sendRaw) === ownSig && seen.map(s => s.via).join(',') === 'sign,raw')
    t('… with no retries asked of the endpoint and WITH its preflight (skipPreflight: false, at "confirmed")', sendOptions.length === 1 && sendOptions[0].maxRetries === 0 && sendOptions[0].skipPreflight === false && sendOptions[0].preflightCommitment === 'confirmed', JSON.stringify(sendOptions[0] ?? null))
    seen.length = 0
    let err: unknown = null
    try { await sendViaWallet(standard(['solana:testnet'], ['solana:signAndSendTransaction']), built, sendRaw) } catch (e) { err = e }
    t('an account without the mainnet chain is refused, not sent on another chain', err instanceof tx.TxError && err.kind === 'walletUnsupported')
    const legacySign = { publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(v: T) => { v.sign([payer]); return v } }
    t('a legacy adapter that signs: the app sends, and reports the signature from the bytes, not the endpoint’s answer', await sendViaWallet(legacySign, built, sendRaw) === ownSig)
    const adapterOptions: (Record<string, unknown> | undefined)[] = []
    const legacySend = { publicKey: payer.publicKey, sendTransaction: async (_v: unknown, _c: unknown, o?: Record<string, unknown>) => { adapterOptions.push(o); return Buffer.from(sig).toString('base64') } }
    t('a legacy adapter that only sends (the mobile adapter): its base64 signature is normalised', await sendViaWallet(legacySend, built, sendRaw) === sig58)
    t('… and it is handed the connection with the preflight asked for (skipPreflight: false)', adapterOptions.length === 1 && adapterOptions[0]?.skipPreflight === false && adapterOptions[0]?.preflightCommitment === 'confirmed', JSON.stringify(adapterOptions[0] ?? null))
    {
        // the wait on a wallet that only signs ends with its answer, before the app checks and sends it
        const order: string[] = []
        const watched = { ...fake, sendRawTransaction: async () => { order.push('send'); return sig58 } } as unknown as import('@solana/web3.js').Connection
        await tx.sendViaWalletDetailed(standard(['solana:mainnet'], ['solana:signTransaction']), built, watched, {}, [], () => order.push('answered'))
        const signOnlyOrder = order.join(',')
        order.length = 0
        await tx.sendViaWalletDetailed(standard(['solana:mainnet'], ['solana:signAndSendTransaction']), built, watched, {}, [], () => order.push('answered'))
        let refusedAfter: unknown = null; const before = order.length
        try { await tx.sendViaWalletDetailed({ publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(_v: T) => VersionedTransaction.deserialize(new VersionedTransaction(built.tx.message).serialize()) as unknown as T }, built, watched, {}, [], () => order.push('answered')) } catch (e) { refusedAfter = e }
        t('a wallet that only signs: the app is told the wallet has answered once, before it sends; a wallet that sends itself gives no such word; an answer the app then refuses was an answer all the same',
            signOnlyOrder === 'answered,send' && before === 0 && order.join(',') === 'answered' && refusedAfter instanceof tx.TxError && refusedAfter.kind === 'walletFailed', `${signOnlyOrder} | ${order.join(',')}`)
    }
    err = null
    try { await sendViaWallet({ publicKey: payer.publicKey, signTransaction: async () => { throw new Error('User rejected the request') } }, built, sendRaw) } catch (e) { err = e }
    t('a declined signature is "rejected"', err instanceof tx.TxError && err.kind === 'rejected' && tx.txErrorKey(err) === 'walletRejected')
    err = null
    try { await sendViaWallet({ publicKey: null }, built, sendRaw) } catch (e) { err = e }
    t('no wallet is walletUnsupported', err instanceof tx.TxError && err.kind === 'walletUnsupported')
    {
        const sentBefore = seen.length
        const tamperer = {
            publicKey: payer.publicKey,
            signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(_v: T) => {
                const other = new VersionedTransaction(new (await import('@solana/web3.js')).TransactionMessage({
                    payerKey: payer.publicKey, recentBlockhash: BLOCKHASH.blockhash,
                    instructions: [new TransactionInstruction({ programId: pid, keys: [], data: Buffer.from([2]) })],   // not the instruction the app built
                }).compileToV0Message())
                other.sign([payer])
                return other as unknown as T
            },
        }
        err = null
        try { await sendViaWallet(tamperer, built, sendRaw) } catch (e) { err = e }
        t('a wallet that returns ANOTHER transaction than it was handed is refused, nothing sent',
            err instanceof tx.TxError && err.kind === 'walletTampered' && tx.txErrorKey(err) === 'txWalletTampered' && seen.length === sentBefore && !seen.slice(sentBefore).some(s => s.via === 'raw'), err instanceof Error ? err.message.slice(0, 60) : '')
        t('…and the refusal carries WHAT differed (here: the app\'s compute-unit limit is gone)', err instanceof tx.TxError && err.edit !== null && err.edit.what === 'computeBudget', err instanceof tx.TxError ? JSON.stringify(err.edit) : '')
        const signedHonest = (() => { const v = VersionedTransaction.deserialize(built.tx.serialize()); v.sign([payer]); return v.serialize() })()
        t('sameMessage: the honestly signed bytes ARE the built message; garbage and another message are not',
            tx.sameMessage(signedHonest, built.tx) && !tx.sameMessage(new Uint8Array([1, 2, 3]), built.tx)
            && !tx.sameMessage((() => { const v = new VersionedTransaction(built.tx.message); const b = v.serialize(); b[b.length - 1] ^= 0xff; return b })(), built.tx))
        {
            const { TransactionMessage: TM } = await import('@solana/web3.js')
            const ours = TM.decompile(built.tx.message)
            const guard = (data: number[]) => new TransactionInstruction({ programId: tx.LIGHTHOUSE_PROGRAM, keys: [{ pubkey: payer.publicKey, isSigner: false, isWritable: false }], data: Buffer.from(data) })
            const returns = (ixs: import('@solana/web3.js').TransactionInstruction[]) => { const v = new VersionedTransaction(new TM({ payerKey: ours.payerKey, recentBlockhash: ours.recentBlockhash, instructions: ixs }).compileToV0Message()); v.sign([payer]); return v.serialize() }
            const guarded = returns([...ours.instructions, guard([8, 1]), guard([6, 2])])
            t('a wallet that APPENDS Lighthouse guards (Phantom) is accepted: our instructions first and unchanged, the extras Lighthouse-only',
                tx.sameMessage(guarded, built.tx, built.tables))
            t('…wherever the guards sit (first, between, last)', tx.sameMessage(returns([guard([8]), ...ours.instructions]), built.tx, built.tables) && tx.sameMessage(returns([ours.instructions[0], guard([8]), ...ours.instructions.slice(1)]), built.tx, built.tables))
            t('…while an extra of another program (a transfer), a dropped or re-ordered instruction of ours, a Lighthouse call with a foreign signer and a Lighthouse MEMORY WRITE (variant 0; the payer pays its rent) or MEMORY CLOSE (1) are refused',
                !tx.sameMessage(returns([...ours.instructions.slice(1), ours.instructions[0], guard([8])]), built.tx, built.tables)
                && !tx.sameMessage(returns([...ours.instructions, SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: pid, lamports: 1 })]), built.tx, built.tables)
                && !tx.sameMessage(returns([guard([8])]), built.tx, built.tables)
                && !tx.sameMessage(returns([...ours.instructions, new TransactionInstruction({ programId: tx.LIGHTHOUSE_PROGRAM, keys: [{ pubkey: Keypair.generate().publicKey, isSigner: true, isWritable: false }], data: Buffer.from([5]) })]), built.tx, built.tables)
                && !tx.sameMessage(returns([guard([0, 7, 0, 0, 0, 0, 0, 0, 0, 0]), ...ours.instructions, guard([5, 0])]), built.tx, built.tables)
                && !tx.sameMessage(returns([...ours.instructions, guard([1, 7, 0, 0, 0, 0, 0, 0, 0, 0])]), built.tx, built.tables)
                && !tx.sameMessage(returns([...ours.instructions, guard([])]), built.tx, built.tables))
            const guardedWallet = { publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(_v: T) => VersionedTransaction.deserialize(guarded) as unknown as T }
            seen.length = 0
            t('…and such a wallet\'s trade is SENT (the signature read off the returned bytes)', await sendViaWallet(guardedWallet, built, sendRaw) === (bs58 as { encode(b: Uint8Array): string }).encode(VersionedTransaction.deserialize(guarded).signatures[0]) && seen.map(s => s.via).join(',') === 'raw')
            {
                const landedMsg = VersionedTransaction.deserialize(guarded).message
                const fakeConn = { getTransaction: async () => ({ transaction: { message: landedMsg, signatures: ['sig'] }, meta: { loadedAddresses: { writable: [], readonly: [] } } }) } as unknown as import('@solana/web3.js').Connection
                t('programOfLandedInstruction reads the failing instruction\'s program off the LANDED transaction (index 3 → Lighthouse, index 1 → ours, index 9 → none, a dead endpoint → none)',
                    await tx.programOfLandedInstruction(fakeConn, 'sig', 3) === tx.LIGHTHOUSE_PROGRAM.toBase58() && await tx.programOfLandedInstruction(fakeConn, 'sig', 1) === pid.toBase58() && await tx.programOfLandedInstruction(fakeConn, 'sig', 9) === null
                    && await tx.programOfLandedInstruction({ getTransaction: async () => { throw new Error('down') } } as unknown as import('@solana/web3.js').Connection, 'sig', 3) === null)
                t('…and an answer whose first signature is not the one asked for is read as nothing (another transaction\'s body cannot dress the failure)',
                    await tx.programOfLandedInstruction(fakeConn, 'otherSig', 3) === null)
            }
            const detailed = await tx.sendViaWalletDetailed(guardedWallet, built, sendRaw)
            t('the send reports the signed message\'s programs, guards included', !!detailed.programs && detailed.programs.length === 4 && detailed.programs[3] === tx.LIGHTHOUSE_PROGRAM.toBase58() && detailed.programs[1] === pid.toBase58(), detailed.programs?.map(p => p.slice(0, 6)).join(','))
            {
                // the chain says instruction 3 failed with 6001 (Lighthouse AssertionFailed): the key must be the wallet guard's, not Meteora's
                const { describeTxError } = await import('../lib/useTx.ts')
                const landedAtGuard = new tx.TxError('failed', 'landed and failed', { signature: 'x', code: 6001, instruction: 2 })
                landedAtGuard.program = detailed.programs![landedAtGuard.instruction! + 1] ?? null
                const atOurs = new tx.TxError('failed', 'landed and failed', { signature: 'x', code: 6002, instruction: 0 })
                atOurs.program = detailed.programs![atOurs.instruction! + 1] ?? null
                t('a failure AT the guard reads as the wallet\'s guard (txWalletGuardFailed), one at our instruction (6002 → swapSlippage)',
                    landedAtGuard.program === tx.LIGHTHOUSE_PROGRAM.toBase58() && describeTxError(landedAtGuard).key === 'txWalletGuardFailed' && atOurs.program === pid.toBase58() && describeTxError(atOurs).key === 'swapSlippage', `${describeTxError(landedAtGuard).key} / ${describeTxError(atOurs).key}`)
            }
            {
                // THE WALLET'S OWN PRIORITY FEE. What Phantom was seen to return for this app's transactions on mainnet: its
                // price (2,500,000 micro-lamports a unit) in SECOND place, behind the app's untouched limit, and two or three
                // Lighthouse assertions at the end.
                const price = (micro: number | bigint) => ComputeBudgetProgram.setComputeUnitPrice({ microLamports: micro })
                const asPhantom = (guards: number, micro: number | bigint = 2_500_000) => returns([ours.instructions[0], price(micro), ...ours.instructions.slice(1), ...Array.from({ length: guards }, () => guard([5, 0, 1]))])
                const says = (bytes: Uint8Array, b = built) => { const e = tx.walletEdits(bytes, b.tx, b.tables); return e.ok ? 'ok' : e.what }
                const limit = Buffer.from(ours.instructions[0].data).readUInt32LE(1)
                t('the transaction as Phantom returns it — its price behind the app\'s limit, two or three guards at the end — is accepted', says(asPhantom(2)) === 'ok' && says(asPhantom(3)) === 'ok' && tx.sameMessage(asPhantom(2), built.tx, built.tables), `limit ${limit}`)
                t('…a price with no guard beside it too, and wherever it stands (first, last)', says(asPhantom(0)) === 'ok' && says(returns([price(1), ...ours.instructions])) === 'ok' && says(returns([...ours.instructions, price(1)])) === 'ok')
                // the cap is on the FEE: the price times the limit the app set, rounded up
                const atCap = BigInt(tx.MAX_WALLET_PRIORITY_FEE_LAMPORTS) * 1_000_000n / BigInt(limit)
                const over = tx.walletEdits(asPhantom(2, atCap + 1n), built.tx, built.tables)
                t(`the cap (${tx.MAX_WALLET_PRIORITY_FEE_LAMPORTS} lamports = 0.01 SOL over the app's limit): the largest price that stays within it is accepted, one micro-lamport more refused with the fee it makes`,
                    tx.MAX_WALLET_PRIORITY_FEE_LAMPORTS === 10_000_000 && tx.priorityFeeLamports(atCap, limit) <= 10_000_000n && says(asPhantom(2, atCap)) === 'ok'
                    && !over.ok && over.what === 'priorityFee' && over.lamports === Number(tx.priorityFeeLamports(atCap + 1n, limit)) && over.lamports > 10_000_000, JSON.stringify(over))
                t('the fee is the chain\'s arithmetic: micro-lamports a unit times the units, a millionth, rounded UP', tx.priorityFeeLamports(2_500_000n, 140_224) === 350_560n && tx.priorityFeeLamports(1n, 1) === 1n && tx.priorityFeeLamports(0n, 1_400_000) === 0n && tx.priorityFeeLamports(1_000_000n, 3) === 3n)
                const huge = tx.walletEdits(asPhantom(0, (1n << 64n) - 1n), built.tx, built.tables)
                t('a price of the largest u64 is refused, and its figure is still a number that can be drawn', !huge.ok && huge.what === 'priorityFee' && Number.isSafeInteger(huge.lamports), JSON.stringify(huge))
                const heap = new TransactionInstruction({ programId: ComputeBudgetProgram.programId, keys: [], data: Buffer.from([1, 0, 0, 1, 0]) })   // RequestHeapFrame
                const loaded = new TransactionInstruction({ programId: ComputeBudgetProgram.programId, keys: [], data: Buffer.from([4, 0, 0, 16, 0]) })   // SetLoadedAccountsDataSizeLimit
                const priceWithAccount = new TransactionInstruction({ programId: ComputeBudgetProgram.programId, keys: [{ pubkey: payer.publicKey, isSigner: false, isWritable: false }], data: price(1).data })
                t('the compute budget is the app\'s: a SECOND price, a changed limit, a limit taken out, a heap frame, a loaded-data limit, a price that names an account — each refused as "computeBudget"',
                    [returns([...ours.instructions, price(1), price(1)]),
                        returns([ComputeBudgetProgram.setComputeUnitLimit({ units: limit + 1 }), ...ours.instructions.slice(1)]),
                        returns([...ours.instructions.slice(1), price(1)]),
                        returns([...ours.instructions, heap]), returns([...ours.instructions, loaded]), returns([...ours.instructions, priceWithAccount]),
                    ].every(b => says(b) === 'computeBudget'))
                // A LIMIT OF THE WALLET'S OWN. What Solflare and the OKX extension were seen to return for this app's
                // transactions on mainnet: Solflare its limit in the place of the app's (1.5 times what its own simulation
                // used), a price of 100,000 and two guards at the end; OKX its limit there (4 times), its price second.
                const ownLimit = (units: number) => ComputeBudgetProgram.setComputeUnitLimit({ units })
                const asSolflare = (units: number, micro: number | bigint = 100_000) => returns([ownLimit(units), ...ours.instructions.slice(1), price(micro), guard([5, 0, 1]), guard([5, 0, 1])])
                const asOkx = (units: number, micro: number | bigint = 82_164) => returns([ownLimit(units), price(micro), ...ours.instructions.slice(1)])
                const consumed = built.unitsConsumed
                const rules = (bytes: Uint8Array, c: number = consumed) => { const e = tx.walletEdits(bytes, built.tx, built.tables, c); return e.ok ? 'ok' : e.what }
                t('the transaction as Solflare returns it — its own limit in the place of the app\'s, 1.5 times the consumption, its price and two guards at the end — is accepted; as the OKX extension returns it — 4 times, its price second — too',
                    consumed === 1000 && limit === 50_000 && rules(asSolflare(1500)) === 'ok' && rules(asOkx(4000)) === 'ok', `consumed ${consumed}, the app's limit ${limit}`)
                t('…a limit with no price beside it, one above the app\'s own and one below it (the app pads small transactions more than 1.5 times): accepted while it covers the consumption',
                    rules(returns([ownLimit(1500), ...ours.instructions.slice(1)])) === 'ok' && rules(asSolflare(limit * 4)) === 'ok' && rules(asSolflare(limit - 1)) === 'ok')
                t('the two bounds: exactly the consumption and exactly 1,400,000 are accepted; one unit below the consumption and one above the network\'s most are refused as "computeBudget"',
                    rules(asSolflare(consumed, 1)) === 'ok' && rules(asSolflare(tx.MAX_COMPUTE_UNITS, 1)) === 'ok' && rules(asSolflare(consumed - 1, 1)) === 'computeBudget' && rules(asSolflare(tx.MAX_COMPUTE_UNITS + 1, 1)) === 'computeBudget')
                t('…a build whose simulation named no consumption stands for the whole budget: only 1,400,000 itself is accepted',
                    rules(asSolflare(tx.MAX_COMPUTE_UNITS, 1), tx.MAX_COMPUTE_UNITS) === 'ok' && rules(asSolflare(tx.MAX_COMPUTE_UNITS - 1, 1), tx.MAX_COMPUTE_UNITS) === 'computeBudget')
                t('ONE limit for one, in its place: a second limit beside the app\'s, two of the wallet\'s, the wallet\'s at the end, a limit that names an account — each refused',
                    rules(returns([...ours.instructions, ownLimit(1500)])) === 'computeBudget' && rules(returns([ownLimit(1500), ownLimit(1500), ...ours.instructions.slice(1)])) === 'computeBudget'
                    && rules(returns([...ours.instructions.slice(1), ownLimit(1500)])) === 'ownChanged'
                    && rules(returns([new TransactionInstruction({ programId: ComputeBudgetProgram.programId, keys: [{ pubkey: payer.publicKey, isSigner: false, isWritable: false }], data: ownLimit(1500).data }), ...ours.instructions.slice(1)])) === 'computeBudget',
                    `${rules(returns([...ours.instructions, ownLimit(1500)]))} ${rules(returns([ownLimit(1500), ownLimit(1500), ...ours.instructions.slice(1)]))} ${rules(returns([...ours.instructions.slice(1), ownLimit(1500)]))}`)
                t('…and the rest of the rule stands beside a limit of the wallet\'s: a second price, a heap frame, a transfer added, an instruction of ours dropped, another blockhash',
                    rules(returns([ownLimit(1500), ...ours.instructions.slice(1), price(1), price(1)])) === 'computeBudget' && rules(returns([ownLimit(1500), ...ours.instructions.slice(1), heap])) === 'computeBudget'
                    && rules(returns([ownLimit(1500), ...ours.instructions.slice(1), SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: pid, lamports: 1 })])) === 'program' && rules(returns([ownLimit(1500), price(1)])) === 'ownChanged'
                    && rules((() => { const v = new VersionedTransaction(new TM({ payerKey: ours.payerKey, recentBlockhash: '9zZQQgQhYBdTu2uN7f1tEuvgXEmhvoo3QwGtmHo3CM9y', instructions: [ownLimit(1500), ...ours.instructions.slice(1)] }).compileToV0Message()); v.sign([payer]); return v.serialize() })()) === 'signers')
                t('a check that is not told the consumption accepts no other limit than the app\'s', says(asSolflare(1500)) === 'computeBudget' && says(asOkx(4000)) === 'computeBudget' && !tx.sameMessage(asOkx(4000), built.tx, built.tables))
                {
                    // the cap is on the fee the transaction will PAY: the price times the limit it carries — the wallet's
                    const theirs = tx.MAX_COMPUTE_UNITS
                    const atTheirCap = BigInt(tx.MAX_WALLET_PRIORITY_FEE_LAMPORTS) * 1_000_000n / BigInt(theirs)
                    const overTheirs = tx.walletEdits(asSolflare(theirs, atTheirCap + 1n), built.tx, built.tables, consumed)
                    t('the fee cap counts the limit the transaction carries: under a limit of 1,400,000 the largest price within 0.01 SOL is accepted and one micro-lamport more refused with the fee it makes — a price that would cost far less under the app\'s own limit',
                        rules(asSolflare(theirs, atTheirCap)) === 'ok' && !overTheirs.ok && overTheirs.what === 'priorityFee' && overTheirs.lamports === Number(tx.priorityFeeLamports(atTheirCap + 1n, theirs)) && overTheirs.lamports > 10_000_000
                        && tx.priorityFeeLamports(atTheirCap + 1n, limit) < 1_000_000n && says(asPhantom(0, atTheirCap + 1n)) === 'ok', JSON.stringify(overTheirs))
                }
                {
                    // the send: such a wallet's trade goes out, one whose limit does not cover the consumption does not
                    const returnsBytes = (bytes: Uint8Array) => ({ publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(_v: T) => VersionedTransaction.deserialize(bytes) as unknown as T })
                    seen.length = 0
                    const viaSolflare = await tx.sendViaWalletDetailed(returnsBytes(asSolflare(1500)), built, sendRaw)
                    const viaOkx = await tx.sendViaWalletDetailed(returnsBytes(asOkx(4000)), built, sendRaw)
                    t('a wallet that returns the trade with a limit of its own: SENT, the signature the returned bytes\' own, the programs in the wire order',
                        viaSolflare.signature === (bs58 as { encode(b: Uint8Array): string }).encode(VersionedTransaction.deserialize(asSolflare(1500)).signatures[0]) && viaOkx.route === 'endpoint' && seen.map(x => x.via).join(',') === 'raw,raw'
                        && viaSolflare.programs?.join(',') === [ComputeBudgetProgram.programId, pid, ComputeBudgetProgram.programId, tx.LIGHTHOUSE_PROGRAM, tx.LIGHTHOUSE_PROGRAM].map(k => k.toBase58()).join(','), viaSolflare.programs?.map(x => x.slice(0, 6)).join(','))
                    seen.length = 0
                    let short: unknown = null
                    try { await tx.sendViaWalletDetailed(returnsBytes(asSolflare(consumed - 1)), built, sendRaw) } catch (e) { short = e }
                    t('…one whose limit is below what the app\'s simulation consumed: nothing sent, "walletTampered", what differed the compute budget',
                        short instanceof tx.TxError && short.kind === 'walletTampered' && short.edit?.what === 'computeBudget' && seen.length === 0)
                }
                const transfer = SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: pid, lamports: 1 })
                const added = tx.walletEdits(returns([ours.instructions[0], price(1), ...ours.instructions.slice(1), transfer, guard([5])]), built.tx, built.tables)
                const memoryWrite = tx.walletEdits(returns([...ours.instructions, guard([0, 7, 0, 0, 0, 0, 0, 0, 0, 0])]), built.tx, built.tables)
                t('with a price present: a transfer added is refused and NAMED by its program; a Lighthouse memory write likewise',
                    !added.ok && added.what === 'program' && added.program === SystemProgram.programId.toBase58() && !memoryWrite.ok && memoryWrite.what === 'program' && memoryWrite.program === tx.LIGHTHOUSE_PROGRAM.toBase58())
                t('…an instruction of ours dropped, re-ordered or changed in a byte is "ownChanged"',
                    says(returns([ours.instructions[0], price(1)])) === 'ownChanged' && says(returns([ours.instructions[1], ours.instructions[0], price(1)])) === 'ownChanged'
                    && says(returns([ours.instructions[0], price(1), new TransactionInstruction({ programId: ours.instructions[1].programId, keys: ours.instructions[1].keys, data: Buffer.from([...ours.instructions[1].data, 9]) })])) === 'ownChanged')
                t('…another blockhash, or a guard a stranger signs, is "signers"; bytes that are no transaction are "unreadable"',
                    says((() => { const v = new VersionedTransaction(new TM({ payerKey: ours.payerKey, recentBlockhash: '9zZQQgQhYBdTu2uN7f1tEuvgXEmhvoo3QwGtmHo3CM9y', instructions: [...ours.instructions, price(1)] }).compileToV0Message()); v.sign([payer]); return v.serialize() })()) === 'signers'
                    && says(returns([...ours.instructions, price(1), new TransactionInstruction({ programId: tx.LIGHTHOUSE_PROGRAM, keys: [{ pubkey: Keypair.generate().publicKey, isSigner: true, isWritable: false }], data: Buffer.from([5]) })])) === 'signers'
                    && says(new Uint8Array([1, 2, 3])) === 'unreadable')
                // the send: such a wallet's trade goes out, and one over the cap does not
                const phantomWallet = (bytes: Uint8Array) => ({ publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(_v: T) => VersionedTransaction.deserialize(bytes) as unknown as T })
                seen.length = 0
                const out = await tx.sendViaWalletDetailed(phantomWallet(asPhantom(2)), built, sendRaw)
                t('a wallet that returns the trade with its priority fee and its guards: SENT, the signature the returned bytes\' own, the programs in the wire order (budget, budget, ours, Lighthouse, Lighthouse)',
                    out.signature === (bs58 as { encode(b: Uint8Array): string }).encode(VersionedTransaction.deserialize(asPhantom(2)).signatures[0]) && seen.map(x => x.via).join(',') === 'raw'
                    && out.programs?.length === 5 && out.programs[0] === ComputeBudgetProgram.programId.toBase58() && out.programs[1] === ComputeBudgetProgram.programId.toBase58() && out.programs[2] === pid.toBase58() && out.programs[4] === tx.LIGHTHOUSE_PROGRAM.toBase58(), out.programs?.map(x => x.slice(0, 6)).join(','))
                seen.length = 0
                let refused: unknown = null
                try { await tx.sendViaWalletDetailed(phantomWallet(asPhantom(2, atCap + 1n)), built, sendRaw) } catch (e) { refused = e }
                const { describeTxError, failureText, walletEditDetail } = await import('../lib/useTx.ts')
                const d = describeTxError(refused)
                t('…one whose fee is over the cap: nothing sent, "walletTampered" with the fee, and the failure carries the sentence\'s key with the fee and the cap in SOL',
                    refused instanceof tx.TxError && refused.kind === 'walletTampered' && refused.edit?.what === 'priorityFee' && seen.length === 0
                    && d.key === 'txWalletTampered' && d.signature === null && d.detail?.key === 'txDiffPriorityFee' && d.detail.params?.cap === '0.01' && /^0\.01\d+$/.test(String(d.detail.params?.fee)), JSON.stringify(d))
                const keys = (['computeBudget', 'ownChanged', 'signers', 'tooLarge', 'unreadable'] as const).map(what => walletEditDetail({ what }).key)
                t('each of the seven reasons has its own key; the added program is named by its address',
                    keys.join(',') === 'txDiffComputeBudget,txDiffOwnChanged,txDiffSigners,txDiffTooLarge,txDiffUnreadable' && walletEditDetail({ what: 'priorityFee', lamports: 12_345_678 }).params?.fee === '0.012345678'
                    && walletEditDetail({ what: 'program', program: 'ComputeBudget111111111111111111111111111111' }).key === 'txDiffProgram' && walletEditDetail({ what: 'program', program: 'ComputeBudget111111111111111111111111111111' }).params?.program === 'ComputeBudget111111111111111111111111111111')
                {
                    // IN A BROWSER the app's `Buffer` is the bundler's (Next's compiled `buffer`), not Node's — and that one has
                    // no 64-bit read. The check runs here with exactly that Buffer in the global's place: what a wallet's price
                    // costs must be read without it (a DataView), or every answer with a price ends as "unreadable".
                    const { createRequire } = await import('node:module')
                    const BrowserBuffer = createRequire(import.meta.url)('next/dist/compiled/buffer').Buffer as typeof Buffer
                    const asInBrowser = <T,>(run: () => T): T => { const nodes = globalThis.Buffer; globalThis.Buffer = BrowserBuffer; try { return run() } finally { globalThis.Buffer = nodes } }
                    const inBrowser = (bytes: Uint8Array) => asInBrowser(() => { const e = tx.walletEdits(bytes, built.tx, built.tables); return e.ok ? 'ok' : e.what })
                    t('the browser bundle\'s Buffer is not Node\'s: it has no readBigUInt64LE (what the check must not lean on)',
                        typeof (BrowserBuffer.prototype as unknown as Record<string, unknown>).readBigUInt64LE === 'undefined' && typeof (Buffer.prototype as unknown as Record<string, unknown>).readBigUInt64LE === 'function' && BrowserBuffer !== Buffer)
                    t('with that Buffer in place — as in a browser — the transaction as Phantom returns it is accepted, with two guards, three, and none',
                        inBrowser(asPhantom(2)) === 'ok' && inBrowser(asPhantom(3)) === 'ok' && inBrowser(asPhantom(0)) === 'ok', `${inBrowser(asPhantom(2))} ${inBrowser(asPhantom(3))} ${inBrowser(asPhantom(0))}`)
                    t('…and a limit of the wallet\'s own is read there as in Node: Solflare\'s and OKX\'s shapes accepted, one below the consumption refused',
                        asInBrowser(() => rules(asSolflare(1500))) === 'ok' && asInBrowser(() => rules(asOkx(4000))) === 'ok' && asInBrowser(() => rules(asSolflare(consumed - 1))) === 'computeBudget')
                    const overThere = asInBrowser(() => tx.walletEdits(asPhantom(2, atCap + 1n), built.tx, built.tables))
                    t('…the cap holds there to the micro-lamport, and each refusal is named as in Node',
                        inBrowser(asPhantom(2, atCap)) === 'ok' && !overThere.ok && overThere.what === 'priorityFee' && overThere.lamports === Number(tx.priorityFeeLamports(atCap + 1n, limit))
                        && inBrowser(returns([...ours.instructions, price(1), price(1)])) === 'computeBudget' && inBrowser(returns([ComputeBudgetProgram.setComputeUnitLimit({ units: limit + 1 }), ...ours.instructions.slice(1)])) === 'computeBudget'
                        && inBrowser(returns([ours.instructions[0], price(1), ...ours.instructions.slice(1), transfer])) === 'program' && inBrowser(returns([ours.instructions[0], price(1)])) === 'ownChanged' && inBrowser(new Uint8Array([1, 2, 3])) === 'unreadable',
                        JSON.stringify(overThere))
                    const { readdirSync, readFileSync: read } = await import('node:fs')
                    const sources = ['lib', 'components', 'app'].flatMap(dir => (readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true }) as string[]).filter(f => /\.tsx?$/.test(f)).map(f => `${dir}/${f}`))
                    const stripped = (rel: string) => read(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '')
                    const leaning = sources.filter(f => /\.(read|write)Big(U)?Int64(LE|BE)\(/.test(stripped(f)))
                    t(`no file of the app (${sources.length} read: lib, components, app) calls a 64-bit reader or writer of Buffer — a browser has none`, sources.length >= 50 && leaning.length === 0, leaning.join(', '))
                }
                const fakeT = (k: string, p?: Record<string, string | number>) => `<${k}${p ? ' ' + Object.entries(p).map(([a, b]) => `${a}=${b}`).join(' ') : ''}>`
                t('the failure is drawn as ONE text: its sentence, then the frame around the detail\'s own; a failure without a detail is its sentence alone',
                    failureText(fakeT, { key: 'txWalletTampered', detail: { key: 'txDiffProgram', params: { program: 'X' } } }) === '<txWalletTampered> <txWalletDiffered detail=<txDiffProgram program=X>>'
                    && failureText(fakeT, { key: 'swapSlippage', params: { a: 1 } }) === '<swapSlippage a=1>')
            }
        }
        {
            const { AddressLookupTableAccount, TransactionMessage: TM } = await import('@solana/web3.js')
            const feeWallet = Keypair.generate().publicKey, pot = Keypair.generate().publicKey, thief = Keypair.generate().publicKey
            const table = new AddressLookupTableAccount({ key: Keypair.generate().publicKey, state: { deactivationSlot: BigInt('0xffffffffffffffff'), lastExtendedSlot: 1, lastExtendedSlotStartIndex: 0, authority: undefined, addresses: [feeWallet, pot, Keypair.generate().publicKey] } })
            const ours2 = [
                SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: feeWallet, lamports: 4_500_000 }),
                new TransactionInstruction({ programId: pid, keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: true }, { pubkey: pot, isSigner: false, isWritable: true }, { pubkey: feeWallet, isSigner: false, isWritable: false }], data: Buffer.from([7, 1, 2, 3]) }),
            ]
            const built2 = await tx.buildTx({ payer: payer.publicKey, instructions: ours2, conn: fake, lookupTables: [table] })
            const d = TM.decompile(built2.tx.message, { addressLookupTableAccounts: [table] })
            const guard = (data: number[] = [5, 0, 1]) => new TransactionInstruction({ programId: tx.LIGHTHOUSE_PROGRAM, keys: [{ pubkey: payer.publicKey, isSigner: false, isWritable: false }], data: Buffer.from(data) })
            const returns = (ixs: import('@solana/web3.js').TransactionInstruction[], blockhash = d.recentBlockhash) => { const v = new VersionedTransaction(new TM({ payerKey: payer.publicKey, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message([table])); v.sign([payer]); return v.serialize() }
            const ourIx = (i: number, patch: Partial<{ keys: import('@solana/web3.js').AccountMeta[]; data: Buffer }>) => new TransactionInstruction({ programId: d.instructions[i].programId, keys: patch.keys ?? d.instructions[i].keys, data: patch.data ?? d.instructions[i].data })
            t('a table-compiled message with a guard appended is accepted when the tables are handed over, and variant 2 (the first assertion) counts as a guard',
                tx.sameMessage(returns([...d.instructions, guard()]), built2.tx, built2.tables) && tx.sameMessage(returns([...d.instructions, guard([2, 0])]), built2.tx, built2.tables))
            t('…and is refused when the check is not handed the tables (the message cannot be read)', !tx.sameMessage(returns([...d.instructions, guard()]), built2.tx, []))
            t('with a guard present: our fee transfer\'s lamports tenfold, its destination swapped, the pot replaced, a data byte of ours changed, the pot made read-only, a System transfer added after the guard, another blockhash — each refused',
                !tx.sameMessage(returns([SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: feeWallet, lamports: 45_000_000 }), ...d.instructions.slice(1), guard()]), built2.tx, built2.tables)
                && !tx.sameMessage(returns([SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: thief, lamports: 4_500_000 }), ...d.instructions.slice(1), guard()]), built2.tx, built2.tables)
                && !tx.sameMessage(returns([...d.instructions.slice(0, 2), ourIx(2, { keys: d.instructions[2].keys.map((k, i) => i === 1 ? { ...k, pubkey: thief } : k) }), guard()]), built2.tx, built2.tables)
                && !tx.sameMessage(returns([...d.instructions.slice(0, 2), ourIx(2, { data: Buffer.from([7, 1, 2, 4]) }), guard()]), built2.tx, built2.tables)
                && !tx.sameMessage(returns([...d.instructions.slice(0, 2), ourIx(2, { keys: d.instructions[2].keys.map((k, i) => i === 1 ? { ...k, isWritable: false } : k) }), guard()]), built2.tx, built2.tables)
                && !tx.sameMessage(returns([...d.instructions, guard(), SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: thief, lamports: 1 })]), built2.tx, built2.tables)
                && !tx.sameMessage(returns([...d.instructions, guard()], '9zZQQgQhYBdTu2uN7f1tEuvgXEmhvoo3QwGtmHo3CM9y'), built2.tx, built2.tables))
            const guardedWallet2 = { publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(_v: T) => VersionedTransaction.deserialize(returns([...d.instructions, guard()])) as unknown as T }
            t('…and the SEND path hands the tables over: a table-compiled trade with a guard appended is sent', await sendViaWallet(guardedWallet2, built2, sendRaw) === (bs58 as { encode(b: Uint8Array): string }).encode(VersionedTransaction.deserialize(returns([...d.instructions, guard()])).signatures[0]))
            const detailed2 = await tx.sendViaWalletDetailed(guardedWallet2, built2, sendRaw)
            t('…and reports the signed message\'s programs for a TABLE-compiled trade too (the tables handed to signedPrograms), the guard last', detailed2.programs?.length === 4 && detailed2.programs[3] === tx.LIGHTHOUSE_PROGRAM.toBase58() && detailed2.programs[1] === SystemProgram.programId.toBase58(), detailed2.programs?.map(x => x.slice(0, 6)).join(',') ?? 'null')
        }
        {
            const { TransactionMessage: TM } = await import('@solana/web3.js')
            const { ed25519 } = await import('@noble/curves/ed25519')
            const mint = Keypair.generate()
            const launch = await tx.buildTx({ payer: payer.publicKey, instructions: [SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: mint.publicKey, lamports: 1, space: 0, programId: SystemProgram.programId })], extraSigners: [mint], conn: fake })
            const d = TM.decompile(launch.tx.message)
            const guard = new TransactionInstruction({ programId: tx.LIGHTHOUSE_PROGRAM, keys: [{ pubkey: payer.publicKey, isSigner: false, isWritable: false }], data: Buffer.from([5, 0, 1]) })
            // the wallet re-compiles with the guard, keeps the mint's OLD signature bytes in the mint's slot (what a real wallet does: it signs its own key only)
            const walletReturns = () => {
                const v = new VersionedTransaction(new TM({ payerKey: payer.publicKey, recentBlockhash: d.recentBlockhash, instructions: [...d.instructions, guard] }).compileToV0Message())
                const mintIdx = v.message.staticAccountKeys.findIndex(k => k.equals(mint.publicKey))
                v.signatures[mintIdx] = launch.tx.signatures[launch.tx.message.staticAccountKeys.findIndex(k => k.equals(mint.publicKey))]
                v.sign([payer])
                return v
            }
            const valid = (v: import('@solana/web3.js').VersionedTransaction) => v.message.staticAccountKeys.slice(0, v.message.header.numRequiredSignatures).map((k, i) => ed25519.verify(v.signatures[i], v.message.serialize(), k.toBytes()))
            t('the shape: a guard-appended launch as the wallet returns it has a VALID payer signature and an INVALID mint signature', valid(walletReturns()).join(',') === 'true,false')
            let sent: Uint8Array | null = null
            const capture = { ...fake, sendRawTransaction: async (b: Uint8Array) => { sent = b; return 'raw' } } as unknown as import('@solana/web3.js').Connection
            const guardWallet = { publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(_v: T) => walletReturns() as unknown as T }
            await tx.sendViaWalletDetailed(guardWallet, launch, capture, {}, [mint])
            const onWire = VersionedTransaction.deserialize(sent!)
            t('with the extra signers handed to the send, the bytes on the wire carry BOTH signatures valid over the wallet\'s message (the guard in it)', valid(onWire).join(',') === 'true,true' && onWire.message.compiledInstructions.length === d.instructions.length + 1, valid(onWire).join(','))
            {
                // A LAUNCH AS PHANTOM RETURNS IT when it is handed without a signature (the wallet signs first): its priority
                // fee behind the app's limit, its guards at the end, the mint's slot still empty.
                let handed: import('@solana/web3.js').VersionedTransaction | null = null
                const phantomLaunch = () => {
                    const v = new VersionedTransaction(new TM({ payerKey: payer.publicKey, recentBlockhash: d.recentBlockhash, instructions: [d.instructions[0], ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2_500_000 }), ...d.instructions.slice(1), guard, guard] }).compileToV0Message())
                    v.sign([payer])
                    return v
                }
                const phantom = { publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(v: T) => { handed = VersionedTransaction.deserialize(v.serialize()); return phantomLaunch() as unknown as T } }
                t('the shape: such a launch comes back with the payer\'s signature valid and the mint\'s slot empty', valid(phantomLaunch()).join(',') === 'true,false' && phantomLaunch().signatures[1].every(x => x === 0))
                sent = null
                const r = await tx.sendViaWalletDetailed(phantom, launch, capture, {}, [mint])
                const wire = VersionedTransaction.deserialize(sent!)
                t('a launch returned with the wallet\'s priority fee and two guards is SENT: the wallet was handed empty slots, the mint signed after it over the wallet\'s message, both signatures valid on the wire, three instructions more than built',
                    handed !== null && (handed as import('@solana/web3.js').VersionedTransaction).signatures.every(sg => sg.every(x => x === 0)) && r.route === 'endpoint'
                    && valid(wire).join(',') === 'true,true' && wire.message.compiledInstructions.length === d.instructions.length + 3 && wire.serialize().length <= tx.TX_SIZE_LIMIT, `${valid(wire).join(',')} ${wire.serialize().length} bytes`)
                t('…and the programs it reports are the wire\'s: budget, budget, System, Lighthouse, Lighthouse', r.programs?.join(',') === [ComputeBudgetProgram.programId, ComputeBudgetProgram.programId, SystemProgram.programId, tx.LIGHTHOUSE_PROGRAM, tx.LIGHTHOUSE_PROGRAM].map(k => k.toBase58()).join(','))
            }
            {
                // A LAUNCH AS SOLFLARE RETURNS IT: its own limit in the place of the app's, its price and its guards at the end,
                // the mint's slot still empty.
                const solflareLaunch = (units: number) => {
                    const v = new VersionedTransaction(new TM({ payerKey: payer.publicKey, recentBlockhash: d.recentBlockhash, instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units }), ...d.instructions.slice(1), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 100_000 }), guard, guard] }).compileToV0Message())
                    v.sign([payer])
                    return v
                }
                const solflare = (units: number) => ({ publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(_v: T) => solflareLaunch(units) as unknown as T })
                sent = null
                const r = await tx.sendViaWalletDetailed(solflare(Math.ceil(launch.unitsConsumed * 1.5)), launch, capture, {}, [mint])
                const wire = VersionedTransaction.deserialize(sent!)
                t('a launch returned with a limit of the wallet\'s own, its price and two guards is SENT: the mint signed after the wallet over the wallet\'s message, both signatures valid on the wire, the wallet\'s limit in it',
                    r.route === 'endpoint' && valid(wire).join(',') === 'true,true' && wire.message.compiledInstructions.length === d.instructions.length + 3
                    && Buffer.from(wire.message.compiledInstructions[0].data).readUInt32LE(1) === Math.ceil(launch.unitsConsumed * 1.5), `${valid(wire).join(',')} limit ${Buffer.from(wire.message.compiledInstructions[0].data).readUInt32LE(1)}`)
                sent = null
                let low: unknown = null
                try { await tx.sendViaWalletDetailed(solflare(launch.unitsConsumed - 1), launch, capture, {}, [mint]) } catch (e) { low = e }
                t('…and one whose limit does not cover the consumption is refused before the mint signs: nothing on the wire', low instanceof tx.TxError && low.kind === 'walletTampered' && low.edit?.what === 'computeBudget' && sent === null)
            }
            const honestWallet = { publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(v: T) => { v.sign([payer]); return v } }
            sent = null
            await tx.sendViaWalletDetailed(honestWallet, launch, capture, {}, [mint])
            t('…and an unchanged message goes out with both signatures valid and the same instruction count (the re-sign over an unchanged message rewrites the same bytes)', valid(VersionedTransaction.deserialize(sent!)).join(',') === 'true,true' && VersionedTransaction.deserialize(sent!).message.compiledInstructions.length === d.instructions.length)
            {
                const zeroingWallet = { publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(v: T) => { v.sign([payer]); v.signatures[v.message.staticAccountKeys.findIndex(k => k.equals(mint.publicKey))] = new Uint8Array(64); return v } }
                sent = null
                await tx.sendViaWalletDetailed(zeroingWallet, launch, capture, {}, [mint])
                t('a wallet that returns the UNCHANGED message with the mint\'s signature slot zeroed: the send repairs the slot, both signatures valid on the wire', valid(VersionedTransaction.deserialize(sent!)).join(',') === 'true,true')
            }
            {
                // THE WALLET SIGNS FIRST. What the wallet is handed when the app has a signer of its own (the launch's mint):
                // every signature slot empty — Phantom blocks a request whose transaction already carries a signature.
                const empty = (v: import('@solana/web3.js').VersionedTransaction) => v.signatures.every(sg => sg.every(x => x === 0))
                const mintIdx = launch.tx.message.staticAccountKeys.findIndex(k => k.equals(mint.publicKey))
                t('the launch as built still carries the mint\'s signature (the size is checked with it, and a wallet that broadcasts needs it)', launch.tx.signatures[mintIdx].some(x => x !== 0) && launch.tx.signatures[0].every(x => x === 0))
                let handed: import('@solana/web3.js').VersionedTransaction | null = null
                const legacy = { publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(v: T) => { handed = VersionedTransaction.deserialize(v.serialize()); v.sign([payer]); return v } }
                sent = null
                await tx.sendViaWalletDetailed(legacy, launch, capture, {}, [mint])
                t('a legacy adapter that signs is handed the launch with EVERY signature slot empty and the message as built', handed !== null && empty(handed) && Buffer.from((handed as import('@solana/web3.js').VersionedTransaction).message.serialize()).equals(Buffer.from(launch.tx.message.serialize())))
                t('…the mint signs after it: both signatures valid on the wire', valid(VersionedTransaction.deserialize(sent!)).join(',') === 'true,true')
                // a Wallet Standard wallet that can do both: asked to SIGN (not to sign-and-send), handed empty slots, the app sends
                const via: string[] = []
                let std: import('@solana/web3.js').VersionedTransaction | null = null
                const both = (features: string[]) => ({
                    publicKey: payer.publicKey, standard: true,
                    wallet: {
                        accounts: [{ address: payer.publicKey.toBase58(), chains: ['solana:mainnet'], features }],
                        features: {
                            'solana:signAndSendTransaction': { signAndSendTransaction: async (i: { transaction: Uint8Array }) => { via.push('sas'); std = VersionedTransaction.deserialize(i.transaction); return [{ signature: new Uint8Array(64).fill(7) }] } },
                            'solana:signTransaction': { signTransaction: async (i: { transaction: Uint8Array }) => { via.push('sign'); std = VersionedTransaction.deserialize(i.transaction); const v = VersionedTransaction.deserialize(i.transaction); v.sign([payer]); return [{ signedTransaction: v.serialize() }] } },
                        },
                    },
                })
                sent = null
                const r1 = await tx.sendViaWalletDetailed(both(['solana:signAndSendTransaction', 'solana:signTransaction']), launch, capture, {}, [mint])
                t('a Wallet Standard wallet that can sign AND send is asked only to SIGN a launch (no Jito ticked), handed empty slots, and the app sends',
                    via.join(',') === 'sign' && std !== null && empty(std) && r1.route === 'endpoint' && sent !== null && valid(VersionedTransaction.deserialize(sent!)).join(',') === 'true,true', `${via.join(',')} ${r1.route}`)
                via.length = 0; std = null; sent = null
                const r2 = await tx.sendViaWalletDetailed(both(['solana:signAndSendTransaction', 'solana:signTransaction']), built, capture, {}, [])
                t('…while a transaction WITHOUT a signer of the app\'s (a trade) still goes the wallet\'s own way: sign-and-send, nothing sent by the app', via.join(',') === 'sas' && r2.route === 'wallet' && sent === null, `${via.join(',')} ${r2.route}`)
                via.length = 0; std = null; sent = null
                const r3 = await tx.sendViaWalletDetailed(both(['solana:signAndSendTransaction']), launch, capture, {}, [mint])
                t('a wallet that can ONLY sign-and-send is handed the launch with the mint\'s signature in it (it broadcasts the bytes itself: they must be complete)',
                    via.join(',') === 'sas' && std !== null && (std as import('@solana/web3.js').VersionedTransaction).signatures[mintIdx].some(x => x !== 0) && r3.route === 'wallet' && sent === null, `${via.join(',')} ${r3.route}`)
                // the mobile adapter's send (route 4): the same — complete bytes
                let mobile: import('@solana/web3.js').VersionedTransaction | null = null
                const r4 = await tx.sendViaWalletDetailed({ publicKey: payer.publicKey, sendTransaction: async (v: import('@solana/web3.js').VersionedTransaction) => { mobile = v; return (await import('bs58')).default.encode(new Uint8Array(64).fill(9)) } } as never, launch, capture, {}, [mint])
                t('…and so is an adapter that can only SEND', mobile !== null && (mobile as import('@solana/web3.js').VersionedTransaction).signatures[mintIdx].some(x => x !== 0) && r4.route === 'adapter')
            }
            {
                const withGuardData = (n: number) => new VersionedTransaction(new TM({ payerKey: payer.publicKey, recentBlockhash: d.recentBlockhash, instructions: [...d.instructions, new TransactionInstruction({ programId: tx.LIGHTHOUSE_PROGRAM, keys: [{ pubkey: payer.publicKey, isSigner: false, isWritable: false }], data: Buffer.concat([Buffer.from([5, 0, 1]), Buffer.alloc(n)]) })] }).compileToV0Message())
                const padding = 1_180 - withGuardData(0).message.serialize().length   // the MESSAGE lands at ≈ 1,180 bytes: under web3.js's buffer, the transaction (two signatures) over the packet
                const fatWallet = { publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(_v: T) => { const v = withGuardData(padding); v.sign([payer]); return v as unknown as T } }
                const size = fatWallet.signTransaction(launch.tx).then(v => v.serialize().length)
                let kind = 'none', what = 'none'
                try { await tx.sendViaWalletDetailed(fatWallet, launch, capture, {}, [mint]) } catch (e) { kind = e instanceof tx.TxError ? e.kind : 'other'; what = e instanceof tx.TxError ? e.edit?.what ?? 'none' : 'other' }
                t(`a wallet answer over the packet limit (${await size} bytes, the message itself under 1,232) is refused as walletTampered before anything is sent, and named "tooLarge"`, (await size) > tx.TX_SIZE_LIMIT && kind === 'walletTampered' && what === 'tooLarge')
                {
                    const withAcceptedGuard = (n: number) => new VersionedTransaction(new TM({ payerKey: payer.publicKey, recentBlockhash: d.recentBlockhash, instructions: [...d.instructions, new TransactionInstruction({ programId: tx.LIGHTHOUSE_PROGRAM, keys: [{ pubkey: payer.publicKey, isSigner: false, isWritable: false }], data: Buffer.concat([Buffer.from([8]), Buffer.alloc(n)]) })] }).compileToV0Message())
                    let pad = 0, at = -1, v = withAcceptedGuard(0)
                    for (pad = 0; pad <= 1_400; pad++) { v = withAcceptedGuard(pad); v.sign([payer]); const len = v.serialize().length; if (len === tx.TX_SIZE_LIMIT) { at = pad; break } if (len > tx.TX_SIZE_LIMIT) break }
                    if (at >= 0) {
                        const over = withAcceptedGuard(at + 1); over.sign([payer])
                        t(`a wallet answer of exactly ${tx.TX_SIZE_LIMIT} bytes with an accepted guard is accepted (the limit is inclusive), one byte more refused`,
                            tx.sameMessage(v.serialize(), launch.tx, launch.tables) && !tx.sameMessage(over.serialize(), launch.tx, launch.tables))
                    } else {
                        // no padding lands on the limit exactly; assert the nearest at-or-under is accepted and the next over refused
                        const under = withAcceptedGuard(pad - 1); under.sign([payer]); const overV = withAcceptedGuard(pad); overV.sign([payer])
                        t(`the nearest answer at or under ${tx.TX_SIZE_LIMIT} bytes (${under.serialize().length}) is accepted, the next over (${overV.serialize().length}) refused`,
                            under.serialize().length <= tx.TX_SIZE_LIMIT && tx.sameMessage(under.serialize(), launch.tx, launch.tables) && !tx.sameMessage(overV.serialize(), launch.tx, launch.tables))
                    }
                }
            }
            // the wallet's own guard FAILING on chain reads as the guard's, not as the app's first instruction's
            const ourPrograms = tx.signedPrograms(walletReturns().serialize())
            t('signedPrograms on the launch names compute budget, System and Lighthouse in the wire order', ourPrograms?.length === 3 && ourPrograms[2] === tx.LIGHTHOUSE_PROGRAM.toBase58() && ourPrograms[1] === SystemProgram.programId.toBase58())
        }
        {
            const kinds: string[] = []
            const kindOf = async (adapter: import('../lib/tx.ts').AdapterLike) => { try { await sendViaWallet(adapter, built, sendRaw); return 'sent' } catch (e) { return e instanceof tx.TxError ? e.kind : 'other' } }
            kinds.push(await kindOf({ publicKey: payer.publicKey, signTransaction: async () => undefined as never }))
            kinds.push(await kindOf({ publicKey: payer.publicKey, signTransaction: async () => ({}) as never }))
            kinds.push(await kindOf({ publicKey: payer.publicKey, signTransaction: async () => { throw new Error('Unexpected error') } }))
            kinds.push(await kindOf({ publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(v: T) => new VersionedTransaction(v.message) as unknown as T }))   // returned unsigned (a fresh object: `built.tx` itself was signed in place by a case above)
            const std = (out: unknown) => ({ publicKey: payer.publicKey, standard: true, wallet: { accounts: [{ address: payer.publicKey.toBase58(), chains: ['solana:mainnet'], features: ['solana:signTransaction'] }], features: { 'solana:signTransaction': { signTransaction: async () => out } } } })
            kinds.push(await kindOf(std([])))
            kinds.push(await kindOf(std(undefined)))
            kinds.push(await kindOf(std([{ signedTransaction: 'not bytes' }])))
            kinds.push(await kindOf({ ...std([]), wallet: { ...std([]).wallet, features: { 'solana:signTransaction': { signTransaction: async () => { throw new Error('Unexpected error') } } } } }))
            t('a sign-only wallet that returns undefined, an object, throws "Unexpected error", returns the bytes unsigned, or (Wallet Standard) returns [], undefined or a string: walletFailed every time', kinds.every(k => k === 'walletFailed'), kinds.join(','))
            {
                const { WalletSignTransactionError } = await import('@solana/wallet-adapter-base')
                // the wallet-adapter WalletError convention: the inner error at .error
                const wrappedError = (msg: string, cause?: unknown) => ({ publicKey: payer.publicKey, signTransaction: async () => { throw new WalletSignTransactionError(msg, cause) } })
                // the REAL Mobile Wallet Adapter: a plain Error with the protocol error (code -3) on the standard .cause
                const wrappedCause = (msg: string, cause?: unknown) => ({ publicKey: payer.publicKey, signTransaction: async () => { throw new Error(msg, { cause }) } })
                const k = [
                    await kindOf(wrappedError('Found no installed wallet that supports the mobile wallet protocol.', new Error('Found no installed wallet that supports the mobile wallet protocol.'))),
                    await kindOf(wrappedError('The wallet session dropped unexpectedly (1006: ).', new Error('The wallet session dropped unexpectedly (1006: ).'))),
                    await kindOf(wrappedError('Connected wallet does not support signing transactions', new Error('Connected wallet does not support signing transactions'))),
                    await kindOf(wrappedError('not signed', { code: -3, message: 'not signed' })),                                  // MWA ERROR_NOT_SIGNED at .error.code: the user declined
                    await kindOf(wrappedError('User rejected the request.', { code: 4001, message: 'User rejected the request.' })),  // a provider's decline at .error.code
                    await kindOf(wrappedCause('not signed', Object.assign(new Error('not signed'), { code: -3 }))),                  // MWA decline, code at .cause.code, no decline WORD
                    await kindOf(wrappedCause('The user did not authorize signing', Object.assign(new Error('authorize'), { code: -3 }))),
                    await kindOf(wrappedCause('The wallet session was closed before connection.', Object.assign(new Error('closed'), { code: -5 }))),  // ERROR_SESSION_CLOSED: a transport failure, NOT a decline
                    await kindOf(wrappedError('Connection closed', new Error('Connection closed'))),                                 // "closed" must not read as a decline
                    await kindOf(wrappedError('WebSocket is already in CLOSING or CLOSED state.', new Error('CLOSING or CLOSED'))),
                ]
                t('the decline is read off the CAUSE chain by CODE (-3/4001) — wallet not found, session dropped, unsupported, and every "closed"/transport failure → walletFailed; a decline at .error.code OR .cause.code (worded or not) → rejected',
                  k.join(',') === 'walletFailed,walletFailed,walletFailed,rejected,rejected,rejected,rejected,walletFailed,walletFailed,walletFailed', k.join(','))
            }
            t('…while a wallet that only SENDS and throws stays unknown (it may have broadcast), and a decline stays rejected',
                await kindOf({ publicKey: payer.publicKey, sendTransaction: async () => { throw new Error('Unexpected error') } }) === 'unknown' && await kindOf({ publicKey: payer.publicKey, signTransaction: async () => { throw new Error('User rejected the request') } }) === 'rejected')
        }
    }
    {
        const { TransactionMessage: TM, AddressLookupTableAccount: ALT } = await import('@solana/web3.js')
        const { describeTxError } = await import('../lib/useTx.ts')
        const { ed25519 } = await import('@noble/curves/ed25519')
        const sigOnWire: string[] = []
        let landedErr: unknown = null
        let broadcast: import('@solana/web3.js').VersionedTransaction | null = null   // what a broadcasting wallet sent (the chain's copy)
        let chainTable: import('@solana/web3.js').AddressLookupTableAccount | null = null   // the table a TABLE-compiled broadcast was built with
        const chain = (r: Rpc): Answer => {
            switch (r.method) {
                case 'simulateTransaction': return { result: { context: { slot: 1 }, value: { err: null, logs: [], unitsConsumed: 1000, accounts: null } } }
                case 'sendTransaction': { sigOnWire.push(String(r.params[0])); return { result: tx.signatureOf(Buffer.from(String(r.params[0]), 'base64')) } }
                case 'getSignatureStatuses': return { result: { context: { slot: 9 }, value: [{ slot: 9, confirmations: null, err: landedErr, confirmationStatus: 'confirmed' }] } }
                case 'getTransaction': {
                    if (!broadcast) return { result: null }
                    const m = broadcast.message
                    const lookups = m.addressTableLookups.map(l => ({ accountKey: l.accountKey.toBase58(), writableIndexes: l.writableIndexes, readonlyIndexes: l.readonlyIndexes }))
                    const keys = m.getAccountKeys({ addressLookupTableAccounts: chainTable ? [chainTable] : [] })
                    const loaded = { writable: (keys.accountKeysFromLookups?.writable ?? []).map(k => k.toBase58()), readonly: (keys.accountKeysFromLookups?.readonly ?? []).map(k => k.toBase58()) }
                    return { result: { slot: 9, blockTime: 1, version: 0, meta: { err: landedErr, fee: 5000, preBalances: [], postBalances: [], loadedAddresses: loaded },
                        transaction: { signatures: broadcast.signatures.map(s => bs58.encode(s)), message: { header: m.header, accountKeys: m.staticAccountKeys.map(k => k.toBase58()), recentBlockhash: m.recentBlockhash,
                            instructions: m.compiledInstructions.map(ci => ({ programIdIndex: ci.programIdIndex, accounts: ci.accountKeyIndexes, data: bs58.encode(ci.data) })), addressTableLookups: lookups } } } }
                }
                default: return healthy(r)
            }
        }
        for (const h of ['build.example', 'solana-rpc.publicnode.com', 'solana.api.pocket.network', VIBE]) script.set(h, chain)
        for (const id of ['build', 'publicnode', 'pocket', 'vibestation']) { const h = rpc.healthOf(id); h.state = 'untested'; h.restUntil = 0 }
        const guard = new TransactionInstruction({ programId: tx.LIGHTHOUSE_PROGRAM, keys: [{ pubkey: payer.publicKey, isSigner: false, isWritable: false }], data: Buffer.from([5, 0, 1]) })
        // a wallet that re-compiles with a guard (appended, as Phantom documents; or first, after the compute budget) and signs its own key only
        const withGuard = <T extends import('@solana/web3.js').VersionedTransaction>(v: T, where: 'last' | 'first'): T => {
            const d = TM.decompile(v.message)
            const ixs = where === 'last' ? [...d.instructions, guard] : [d.instructions[0], guard, ...d.instructions.slice(1)]
            const w = new VersionedTransaction(new TM({ payerKey: payer.publicKey, recentBlockhash: d.recentBlockhash, instructions: ixs }).compileToV0Message())
            for (let i = 0; i < v.signatures.length; i++) if (!v.signatures[i].every(b => b === 0)) w.signatures[i] = v.signatures[i]   // the app's signatures kept in their slots
            w.sign([payer]); return w as unknown as T
        }
        const appendsGuard = { publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(v: T) => withGuard(v, 'last') }
        const ours = [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 }), new TransactionInstruction({ programId: pid, keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: true }], data: Buffer.from([1]) })]
        const fails = async (adapter: import('../lib/tx.ts').AdapterLike) => tx.runTx({ adapter, payer: payer.publicKey, instructions: ours, lookupTables: [] }).then(() => null, e => e as import('../lib/tx.ts').TxError)
        const says = (e: import('../lib/tx.ts').TxError | null) => e instanceof tx.TxError ? `${e.kind} ix ${e.instruction} program ${e.program?.slice(0, 6)} → ${describeTxError(e).key}` : String(e)
        // (1) the sign-only route: the chain says instruction 3 (the guard, after compute budget + 2 of ours) failed with 6001
        landedErr = { InstructionError: [3, { Custom: 6001 }] }
        const atGuard = await fails(appendsGuard)
        t('runTx (sign-only route): a landed failure AT the wallet\'s appended guard is attributed to Lighthouse by the SIGNED numbering — txWalletGuardFailed',
            atGuard instanceof tx.TxError && atGuard.kind === 'failed' && atGuard.instruction === 2 && atGuard.program === tx.LIGHTHOUSE_PROGRAM.toBase58() && describeTxError(atGuard).key === 'txWalletGuardFailed', says(atGuard))
        landedErr = { InstructionError: [2, { Custom: 6002 }] }
        const atOurs = await fails(appendsGuard)
        t('…and a landed failure at OUR second instruction, with the guard present, is attributed to our program (6002 → swapSlippage, not the guard)',
            atOurs instanceof tx.TxError && atOurs.program === pid.toBase58() && describeTxError(atOurs).key === 'swapSlippage', says(atOurs))
        // (2) the BROADCAST route (signAndSendTransaction, the mobile adapter): the app never holds the bytes — the landed transaction
        // is read back; the guard sits FIRST here, so the app's own list would name our System transfer: the landed transaction must win
        const broadcasts = { publicKey: payer.publicKey, sendTransaction: async (v: import('@solana/web3.js').VersionedTransaction) => { broadcast = withGuard(v, 'first'); return tx.signatureOf(broadcast.serialize()) } }
        landedErr = { InstructionError: [1, { Custom: 6001 }] }
        const viaBroadcast = await fails(broadcasts)
        t('runTx (broadcast route): the guard\'s failure is attributed by the LANDED transaction (one getTransaction), before the app\'s own list — txWalletGuardFailed',
            viaBroadcast instanceof tx.TxError && viaBroadcast.program === tx.LIGHTHOUSE_PROGRAM.toBase58() && describeTxError(viaBroadcast).key === 'txWalletGuardFailed', says(viaBroadcast))
        broadcast = null
        // (2b) the same route with the app's TABLE — the desktop-Phantom-without-Jito route on a real trade, where every rider's account comes
        // through the table: the landed v0 message carries address-table lookups and can be read only with `meta.loadedAddresses` handed to
        // `getAccountKeys` (dropped → web3.js throws → null → the app's own list names our transfer)
        {
            const feeWallet2 = Keypair.generate().publicKey, pot2 = Keypair.generate().publicKey
            chainTable = new ALT({ key: Keypair.generate().publicKey, state: { deactivationSlot: BigInt('0xffffffffffffffff'), lastExtendedSlot: 1, lastExtendedSlotStartIndex: 0, authority: undefined, addresses: [feeWallet2, pot2, Keypair.generate().publicKey] } })
            const tableT = chainTable
            const oursT = [
                SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: feeWallet2, lamports: 4_500_000 }),
                new TransactionInstruction({ programId: pid, keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: true }, { pubkey: pot2, isSigner: false, isWritable: true }], data: Buffer.from([7, 1, 2, 3]) }),
            ]
            const broadcastsT = { publicKey: payer.publicKey, sendTransaction: async (v: import('@solana/web3.js').VersionedTransaction) => {
                const d = TM.decompile(v.message, { addressLookupTableAccounts: [tableT] })
                const w = new VersionedTransaction(new TM({ payerKey: payer.publicKey, recentBlockhash: d.recentBlockhash, instructions: [d.instructions[0], guard, ...d.instructions.slice(1)] }).compileToV0Message([tableT]))
                w.sign([payer]); broadcast = w; return tx.signatureOf(w.serialize())
            } }
            landedErr = { InstructionError: [1, { Custom: 6001 }] }
            const viaTable = await tx.runTx({ adapter: broadcastsT, payer: payer.publicKey, instructions: oursT, lookupTables: [tableT] }).then(() => null, e => e as import('../lib/tx.ts').TxError)
            t('runTx (broadcast route, TABLE-compiled, the guard first): the landed v0 message is read with its loadedAddresses — the guard\'s failure is Lighthouse\'s (txWalletGuardFailed), not our transfer\'s',
                (broadcast as import('@solana/web3.js').VersionedTransaction | null)?.message.addressTableLookups.length === 1 && viaTable instanceof tx.TxError && viaTable.program === tx.LIGHTHOUSE_PROGRAM.toBase58() && describeTxError(viaTable).key === 'txWalletGuardFailed', says(viaTable))
            broadcast = null; chainTable = null
        }
        // (3) through runTx: the launch (the mint an extra signer) through the guard-appending wallet — both signatures valid on the wire
        landedErr = null; sigOnWire.length = 0
        const mint = Keypair.generate()
        const launched = await tx.runTx({ adapter: appendsGuard, payer: payer.publicKey, extraSigners: [mint], lookupTables: [],
            instructions: [SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: mint.publicKey, lamports: 1, space: 0, programId: SystemProgram.programId })] }).then(r => r, e => e as import('../lib/tx.ts').TxError)
        const wire = sigOnWire.length ? VersionedTransaction.deserialize(Buffer.from(sigOnWire[0], 'base64')) : null
        const valid = wire ? wire.message.staticAccountKeys.slice(0, wire.message.header.numRequiredSignatures).map((k, i) => ed25519.verify(wire.signatures[i], wire.message.serialize(), k.toBytes())) : []
        t('runTx: the co-signed launch through a guard-appending wallet goes on the wire with BOTH signatures valid over the wallet\'s message (the extra signers handed down)',
            !(launched instanceof tx.TxError) && wire !== null && wire.message.compiledInstructions.length === 3 && valid.join(',') === 'true,true', `${launched instanceof tx.TxError ? launched.kind : 'landed'}; ${valid.join(',')}`)
        {
            // the wait on the wallet ends with its answer: `signed` stands between `signing` and `sent` where the wallet only signs — and nowhere where it broadcasts itself
            landedErr = null
            const states = async (adapter: import('../lib/tx.ts').AdapterLike) => {
                const seen: string[] = []
                await tx.runTx({ adapter, payer: payer.publicKey, instructions: ours, lookupTables: [], onStatus: s => { if (seen[seen.length - 1] !== s.state) seen.push(s.state) } }).catch(e => seen.push(`threw ${(e as { kind?: string }).kind}`))
                return seen.join(' ')
            }
            const signs = await states({ publicKey: payer.publicKey, signTransaction: async <T extends import('@solana/web3.js').VersionedTransaction>(v: T) => { v.sign([payer]); return v } })
            const sendsItself = await states({ publicKey: payer.publicKey, sendTransaction: async (v: import('@solana/web3.js').VersionedTransaction) => { const c = VersionedTransaction.deserialize(v.serialize()); c.sign([payer]); return tx.signatureOf(c.serialize()) } })
            t('runTx: a wallet that only signs — building, built, signing, SIGNED (the wallet has answered, the app is sending), sent, confirmed; a wallet that broadcasts itself gives no "signed"',
                /^building built signing signed sent( pending)* confirmed$/.test(signs) && /^building built signing sent( pending)* confirmed$/.test(sendsItself), `${signs} | ${sendsItself}`)
            const { afterSilence, WALLET_SILENT_AFTER_MS } = await import('../lib/useTx.ts')
            const said: boolean[] = [], counted: boolean[] = []
            const idle = afterSilence(false, v => said.push(v), 20)
            afterSilence(true, v => said.push(v), 20)?.()   // a wait that ended before its time
            afterSilence(true, v => counted.push(v), 20)
            await new Promise(r => setTimeout(r, 90))
            t('the count behind "Your wallet has not answered yet": nothing while nobody waits and nothing after a wait that ended in time; a wait that lasts is said once its time is over — 60 seconds in the app',
                idle === undefined && said.join() === 'false,false' && counted.join() === 'false,true' && WALLET_SILENT_AFTER_MS === 60_000, `${said.join()} | ${counted.join()}`)
        }
        for (const h of ['build.example', 'solana-rpc.publicnode.com', 'solana.api.pocket.network']) script.set(h, healthy)
        for (const id of ['build', 'publicnode', 'pocket']) { const h = rpc.healthOf(id); h.state = 'untested'; h.restUntil = 0 }
    }
    // Jito as an option: sign-only, the signed bytes to the block engine, our endpoint when Jito will not take them
    {
        const jitoSig = (await import('bs58')).default.encode(new Uint8Array(64).fill(9))
        script.set('mainnet.block-engine.jito.wtf', (r) => r.method === 'sendTransaction' ? { result: jitoSig } : { error: { code: -32601, message: 'no' } })
        seen.length = 0
        const viaJito = await tx.sendViaWalletDetailed(standard(['solana:mainnet'], ['solana:signAndSendTransaction', 'solana:signTransaction']), built, sendRaw, { jito: true })
        t('with Jito on, a wallet that can sign is asked to SIGN only and the bytes go to the block engine (the signature is the bytes’ own, not the engine’s answer)', viaJito.route === 'jito' && viaJito.signature === ownSig && viaJito.signature !== jitoSig && seen.map(x => x.via).join(',') === 'sign')
        const postedTo = calls.filter(c => c.host === 'mainnet.block-engine.jito.wtf').at(-1)?.url
        t('…and they are posted to the block engine\'s transactions address with bundleOnly=true (without it the engine also forwards them the ordinary way)',
            postedTo === 'https://mainnet.block-engine.jito.wtf/api/v1/transactions?bundleOnly=true' && tx.JITO_SEND_URL === postedTo, String(postedTo))
        script.set('mainnet.block-engine.jito.wtf', () => ({ status: 429 }))
        seen.length = 0
        const fallback = await tx.sendViaWalletDetailed(standard(['solana:mainnet'], ['solana:signTransaction']), built, sendRaw, { jito: true })
        t('when Jito refuses (429), the same signed bytes go through our endpoint, and the route says so', fallback.route === 'jito-fallback' && fallback.signature === ownSig && seen.map(x => x.via).join(',') === 'sign,raw')
        script.set('mainnet.block-engine.jito.wtf', () => 'network')
        const dead = await tx.sendViaWalletDetailed(standard(['solana:mainnet'], ['solana:signTransaction']), built, sendRaw, { jito: true })
        t('when Jito is unreachable, likewise', dead.route === 'jito-fallback')
        seen.length = 0
        const noSign = await tx.sendViaWalletDetailed(standard(['solana:mainnet'], ['solana:signAndSendTransaction']), built, sendRaw, { jito: true })
        t('a wallet that cannot sign without sending goes the ordinary way, and the route says so', noSign.route === 'wallet-no-jito' && seen.map(x => x.via).join(',') === 'sas')
        const tip = tx.jitoTipIx(payer.publicKey, 10)
        t('the tip is a plain transfer to one of the eight accounts, never below 1,000 lamports',
            tip.programId.equals(SystemProgram.programId) && tx.JITO_TIP_ACCOUNTS.some(a => a.equals(tip.keys[1].pubkey)) && Buffer.from(tip.data).readBigUInt64LE(4) === 1000n && tx.JITO_TIP_ACCOUNTS.length === 8)
        script.delete('mainnet.block-engine.jito.wtf')
    }
    t('the signature normaliser takes base58, base64 and bytes, and refuses junk',
        tx.normaliseSignature(sig58) === sig58 && tx.normaliseSignature(Buffer.from(sig).toString('base64')) === sig58 && tx.normaliseSignature(sig) === sig58
        && (() => { try { tx.normaliseSignature('zzz'); return false } catch (e) { return e instanceof tx.TxError } })()
        && (() => { try { tx.normaliseSignature(new Uint8Array(32)); return false } catch (e) { return e instanceof tx.TxError } })())
}

// --- 6. confirmation ---------------------------------------------------------------
console.log(`\n6. CONFIRMATION BY POLLING\n${line()}`)
{
    const sig = 'x'.repeat(10)
    const statuses = (answers: (null | { slot: number; err: unknown; confirmationStatus: string })[]) => {
        let i = 0
        return { getSignatureStatuses: async () => ({ value: [answers[Math.min(i++, answers.length - 1)]] }) } as unknown as import('@solana/web3.js').Connection
    }
    const fast = { intervalMs: 5, maxSeconds: 2 }
    // the processed answer carries ANOTHER slot than the confirmed one: a caller that took "processed" would return 4
    const ok = await tx.confirmSignature(sig, 1_000, { ...fast, conn: statuses([null, { slot: 4, err: null, confirmationStatus: 'processed' }, { slot: 5, err: null, confirmationStatus: 'confirmed' }]), witnesses: [] })
    t('processed is not enough; confirmed with err null is', ok.slot === 5, `slot ${ok.slot}`)
    let err: unknown = null
    try { await tx.confirmSignature(sig, 1_000, { ...fast, conn: statuses([{ slot: 6, err: { InstructionError: [2, { Custom: 7015 }] }, confirmationStatus: 'confirmed' }]), witnesses: [] }) } catch (e) { err = e }
    t('a landed failure is "failed" with the program code and the instruction', err instanceof tx.TxError && err.kind === 'failed' && err.code === 7015 && err.instruction === 1 && err.signature === sig)
    const witness = (height: number, known: boolean) => ({
        getBlockHeight: async () => height,
        getSignatureStatuses: async () => ({ value: [known ? { slot: 1, err: null, confirmationStatus: 'confirmed' } : null] }),
    }) as unknown as import('@solana/web3.js').Connection
    err = null
    try { await tx.confirmSignature(sig, 1_000, { ...fast, conn: statuses([null]), witnesses: [witness(1_200, false), witness(1_150, false)] }) } catch (e) { err = e }
    t('unknown everywhere with both witnesses past the block height: expired, nothing resent', err instanceof tx.TxError && err.kind === 'expired' && err.signature === sig)
    err = null
    try { await tx.confirmSignature(sig, 1_000, { ...fast, conn: statuses([null]), witnesses: [witness(1_200, false), witness(900, false)] }) } catch (e) { err = e }
    t('one witness still before the height: not expired, the wait runs out as "unknown" with the signature', err instanceof tx.TxError && err.kind === 'unknown' && err.signature === sig)
    err = null
    try { await tx.confirmSignature(sig, 1_000, { ...fast, conn: statuses([null]), witnesses: [witness(1_200, true), witness(1_200, false)] }) } catch (e) { err = e }
    t('a witness that knows the signature prevents "expired"', err instanceof tx.TxError && err.kind === 'unknown')
    const bhWitness = (valid: boolean, known: boolean) => ({
        getBlockHeight: async () => { throw new Error('must not be asked when the blockhash is given') },
        isBlockhashValid: async () => ({ value: valid }),
        getSignatureStatuses: async () => ({ value: [known ? { slot: 1, err: null, confirmationStatus: 'confirmed' } : null] }),
    }) as unknown as import('@solana/web3.js').Connection
    err = null
    try { await tx.confirmSignature(sig, 0, { ...fast, conn: statuses([null]), witnesses: [bhWitness(false, false), bhWitness(false, false)], blockhash: 'B' }) } catch (e) { err = e }
    t('with the blockhash given, both witnesses saying it is no longer valid and unknown: expired (the primary’s height is not consulted)', err instanceof tx.TxError && err.kind === 'expired')
    err = null
    try { await tx.confirmSignature(sig, 0, { ...fast, conn: statuses([null]), witnesses: [bhWitness(false, false), bhWitness(true, false)], blockhash: 'B' }) } catch (e) { err = e }
    t('a lying primary height (0) cannot make it "expired" while one honest witness still finds the blockhash valid', err instanceof tx.TxError && err.kind === 'unknown')
    err = null
    try { await tx.confirmSignature(sig, 1_000, { ...fast, conn: statuses([null]), witnesses: [witness(1_200, false)] }) } catch (e) { err = e }
    t('with one witness only there is never an "expired" verdict', err instanceof tx.TxError && err.kind === 'unknown')
    const seen: string[] = []
    await tx.confirmSignature(sig, 1_000, { ...fast, conn: statuses([null, { slot: 9, err: null, confirmationStatus: 'finalized' }]), witnesses: [], onStatus: s => seen.push(s.state) })
    t('the caller is told pending (with the signature) and then confirmed', seen[0] === 'pending' && seen[seen.length - 1] === 'confirmed')
    {
        const realNow = Date.now, START = 1_800_000_000_000
        let clock = START, polled = 0
        let e: unknown = null
        Date.now = () => (clock += 10_000)
        try { await tx.confirmSignature(sig, 1_000, { intervalMs: 1, conn: { getSignatureStatuses: async () => { polled++; return { value: [null] } } } as unknown as import('@solana/web3.js').Connection, witnesses: [] }) } catch (x) { e = x } finally { Date.now = realNow }
        const waited = (clock - START) / 1000
        t('no wait given: the status is asked for 90 s (CONFIRM_MAX_SECONDS) before "sent but not confirmed" — not 9 s, not 900',
            tx.CONFIRM_MAX_SECONDS === 90 && tx.CONFIRM_INTERVAL_MS === 1_500 && e instanceof tx.TxError && e.kind === 'unknown' && waited >= 90 && waited <= 130 && polled >= 3 && polled <= 13, `${waited} s on the test's clock, ${polled} polls`)
    }
    {
        // the kinds as the type lists them, so that a twelfth is tried too
        const { readFileSync } = await import('node:fs')
        const source = readFileSync(new URL('../lib/tx.ts', import.meta.url), 'utf8'), dictionary = readFileSync(new URL('../lib/i18n.tsx', import.meta.url), 'utf8')
        const kinds = [...source.slice(source.indexOf('export type TxErrorKind ='), source.indexOf('export class TxError')).matchAll(/^\s+\| '([A-Za-z]+)'/gm)].map(m => m[1])
        const keys = kinds.map(k => tx.txErrorKey(new tx.TxError(k as import('../lib/tx.ts').TxErrorKind, 'x')))
        const twice = (key: string) => (dictionary.match(new RegExp(`^\\s+${key}: '`, 'gm')) ?? []).length === 2
        t('every error kind has a text key of its own — eleven kinds, eleven keys, "unknown" alone reads txUnknown — and each key is a sentence in both languages',
            kinds.length === 11 && new Set(keys).size === 11 && keys.every((key, i) => (key === 'txUnknown') === (kinds[i] === 'unknown') && twice(key)) && tx.txErrorKey(new Error('weird')) === 'txUnknown',
            kinds.map((k, i) => `${k}→${keys[i]}`).filter((_, i) => (keys[i] === 'txUnknown') !== (kinds[i] === 'unknown') || !twice(keys[i])).join(' ') || `${kinds.length} kinds`)
    }
    t('walletFailed maps to txWalletFailed (and not to txUnknown)', tx.txErrorKey(new tx.TxError('walletFailed', 'x')) === 'txWalletFailed')
}

// --- 7. live, read-only: a real simulation against the Labs node -------------------
// A funded system account nobody here chose, for a simulation that needs a payer: the identity of a validator that leads one
// of the next slots (it pays for its votes, so it holds SOL). Read live — no wallet of anybody's is named in this file.
const NO_FUNDED_LEADER = 'none of the next leaders’ identities holds 0.1 SOL'
async function fundedLeader(conn: InstanceType<typeof Connection>): Promise<InstanceType<typeof PublicKey>> {
    const leaders = [...new Set((await conn.getSlotLeaders(await conn.getSlot(), 40)).map(k => k.toBase58()))].slice(0, 8).map(k => new PublicKey(k))
    const infos = await conn.getMultipleAccountsInfo(leaders)
    const i = infos.findIndex(a => !!a && a.owner.equals(SystemProgram.programId) && a.data.length === 0 && a.lamports >= 100_000_000)
    if (i < 0) throw new Error(NO_FUNDED_LEADER)
    return leaders[i]
}
console.log(`\n7. LIVE, READ-ONLY: A REAL SIMULATION (signs nothing, sends nothing)\n${line()}`)
if (process.env.TX_LIVE === '0') {
    console.log('  skipped (TX_LIVE=0)')
} else {
    // one rule for the three files that read mainnet (tests/fixtures/live.mjs): a node that does not answer skips the section whole
    const labs = new Connection(LIVE_NODE, liveOptions)
    await liveSection(t, 'the live simulation', async (t) => {
        const genesis = await labs.getGenesisHash()
        t('the Labs node answers mainnet’s genesis hash', genesis === rpc.GENESIS_HASH['mainnet-beta'])
        // a self-transfer of one lamport from a funded account: simulates clean (no signature is checked)
        const funded = await fundedLeader(labs)
        const built = await tx.buildTx({ payer: funded, instructions: [SystemProgram.transfer({ fromPubkey: funded, toPubkey: funded, lamports: 1 })], conn: labs })
        t('a real simulation runs and reports its compute units', built.unitsConsumed > 0 && built.unitsConsumed < 10_000 && built.size < 300, `${built.unitsConsumed} CU, ${built.size} bytes, limit ${Buffer.from(built.tx.message.compiledInstructions[0].data).readUInt32LE(1)}`)
        // an unfunded payer fails the simulation: reported as simulationFailed, nothing built
        const broke = Keypair.generate().publicKey
        let err: unknown = null
        try { await tx.buildTx({ payer: broke, instructions: [SystemProgram.transfer({ fromPubkey: broke, toPubkey: funded, lamports: 1 })], conn: labs }) } catch (e) { err = e }
        // a refusal that is the NODE's (a 429 in the middle of the simulation) is not this check's failure: it skips the section
        if (err && !(err instanceof tx.TxError && err.kind === 'simulationFailed') && nodeDidNotAnswer(err)) throw err
        t('a transaction that would fail is refused before signing', err instanceof tx.TxError && err.kind === 'simulationFailed', err instanceof Error ? err.message.slice(0, 70) : '')
    }, [NO_FUNDED_LEADER])
}

console.log(`\n8. AN ENDPOINT'S STATE, AND THE RULE OF THE LIVE SECTIONS\n${line()}`)
{
    const h = rpc.healthOf('pocket')
    const before = { ...h }
    h.state = 'ok'; h.restUntil = 0
    const usableWhenOk = rpc.usable(rpc.allEndpoints()[2])
    h.state = 'down'; h.restUntil = Date.now() + 10_000
    const unusableWhenResting = !rpc.usable(rpc.allEndpoints()[2])
    Object.assign(h, before)
    t('a healthy endpoint is usable and a resting one is not', usableWhenOk && unusableWhenResting)
    // the rule of the three live sections (tests/fixtures/live.mjs)
    const named = (name: string, message: string, code?: string) => Object.assign(new Error(message), { name, ...(code ? { cause: { code } } : {}) })
    const byStatus = ['HTTP 403', 'HTTP 429', 'HTTP 500', 'HTTP 501', 'HTTP 502', 'HTTP 503', 'HTTP 504'], byWords = ['Forbidden', 'Too Many Requests', 'Internal Server Error', 'Bad Gateway', 'Service Unavailable', 'Gateway Timeout'], otherFigures = ['HTTP 505', 'behind by 1403 slots', '4290 lamports', 'slot 5031']
    t('the live sections skip for a refusal by its status ALONE (403, 429, 500 to 504) and by the status\'s words alone — not for a 505, nor for those digits inside another figure',
        byStatus.every(m => nodeDidNotAnswer(new Error(m))) && byWords.every(m => nodeDidNotAnswer(new Error(m))) && otherFigures.every(m => !nodeDidNotAnswer(new Error(m))),
        [...byStatus, ...byWords].filter(m => !nodeDidNotAnswer(new Error(m))).concat(otherFigures.filter(m => nodeDidNotAnswer(new Error(m)))).join(', '))
    // a code that stands ALONE: the message says nothing the rule knows, so it is the code that decides — and the same message without one is no skip
    const byCode = ['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'ENETUNREACH', 'EHOSTUNREACH', 'EAI_AGAIN', 'ETIMEDOUT', 'EPIPE', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT']
    t('…for a network error by its CODE alone — the message beside it says nothing — for "other side closed" as its cause, and for a timeout by its name; not for the same message without a code, nor for an error that merely speaks of a network, a timeout or something aborted',
        byCode.every(code => nodeDidNotAnswer(named('TypeError', 'the request did not come back', code))) && !nodeDidNotAnswer(named('TypeError', 'the request did not come back'))
        && nodeDidNotAnswer(Object.assign(new TypeError('the request did not come back'), { cause: { message: 'other side closed' } })) && nodeDidNotAnswer(named('TimeoutError', 'signal timed'))
        && !nodeDidNotAnswer(new Error('the network fee was not counted')) && !nodeDidNotAnswer(new Error('expected a timeout of 20 s')) && !nodeDidNotAnswer(named('TypeError', 'signal.aborted is not a function')))
    // an answer cut off in its body: the platform says "terminated" and no more, what it was stands in the cause
    t('…and for an answer cut off in its body — "terminated" with the HTTP client\'s own code or "other side closed" as its cause, or bare — but not for a message that merely holds the word',
        nodeDidNotAnswer(named('TypeError', 'terminated', 'UND_ERR_SOCKET')) && nodeDidNotAnswer(Object.assign(new TypeError('terminated'), { cause: { message: 'other side closed' } })) && nodeDidNotAnswer(new TypeError('terminated'))
        && !nodeDidNotAnswer(new Error('the validator was terminated by the test')) && !nodeDidNotAnswer(new Error('terminated: expected 3 accounts')))
    // The APP hands such an error on: `buildTx` is given a connection whose blockhash read, or whose simulation, ends as the platform ends a request
    // without an answer. What it throws carries the app's own sentence and the first error's — the first error's name and cause are gone.
    {
        const payer = Keypair.generate().publicKey
        const quiet = (where: 'blockhash' | 'simulation', e: unknown) => ({
            getLatestBlockhash: async () => { if (where === 'blockhash') throw e; return BLOCKHASH },
            simulateTransaction: async () => { throw e },
        }) as unknown as import('@solana/web3.js').Connection
        const handedOn = (where: 'blockhash' | 'simulation', e: unknown) => tx.buildTx({ payer, instructions: [new TransactionInstruction({ programId: payer, keys: [], data: Buffer.from([0]) })], conn: quiet(where, e) }).then(() => null, (thrown: unknown) => thrown as { kind?: string; message?: string })
        const timedOut = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError'), cutOff = () => Object.assign(new TypeError('terminated'), { cause: { code: 'UND_ERR_SOCKET' } })
        const skipped = [await handedOn('simulation', timedOut()), await handedOn('blockhash', timedOut()), await handedOn('simulation', cutOff()), await handedOn('blockhash', cutOff())]
        const failed = await handedOn('simulation', new TypeError('simulate is not a function'))
        t('…and for a timeout and a cut-off answer the APP has handed on — what `buildTx` throws after a blockhash read and after a simulation that ended so — but not for a simulation that failed for another reason',
            skipped.every(e => e instanceof tx.TxError && e.kind === 'noEndpoint' && nodeDidNotAnswer(e)) && failed instanceof tx.TxError && !nodeDidNotAnswer(failed)
            && skipped[0]?.message === 'The simulation could not run: The operation was aborted due to timeout' && skipped[3]?.message === 'No endpoint answered getLatestBlockhash: terminated', skipped.map(e => e?.message).join(' | '))
    }
}

console.log('\n' + line('='))
console.log(failures === 0 ? 'THE PLUMBING HOLDS: failover, probe, guard, send and confirm behave as the rules say.' : `${failures} PROBLEM(S).`)
console.log(line('='))
globalThis.fetch = realFetch
process.exit(failures === 0 ? 0 : 1)
