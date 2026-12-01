/**
 * THE APP: A STALLING ENDPOINT, A SPENT CREDIT, AND PROPERTIES THAT HOLD
 *
 * What one party the app talks to can put before it — an endpoint that
 * never answers, an upload credit that is spent — and what the app must do
 * regardless; then single properties of the RPC field, of a shared address
 * and of the mark a migration is known by.
 *
 *   node tests/run.mjs app-stall.test
 */
process.env.NEXT_PUBLIC_CLUSTER = 'mainnet-beta'
process.env.NEXT_PUBLIC_RPC_URL = 'https://stalling.example/rpc'          // the "build endpoint": first in the list, and it never answers
process.env.NEXT_PUBLIC_BURN_PROGRAM ||= '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z'
process.env.NEXT_PUBLIC_REGISTRY_PROGRAM ||= 'AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg'
process.env.NEXT_PUBLIC_CONFIG_SOL ||= '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo'
process.env.NEXT_PUBLIC_CONFIG_USDC ||= '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7'
process.env.NEXT_PUBLIC_APP_FEE_WALLET ||= 'ETBJtqgQhryPyEttzJ7cybYXGGWQ2Rk3tbuC5GvQgz5s'

import { Keypair, Transaction } from '@solana/web3.js'
const bs58 = (await import('bs58')).default

const line = (c = '-', n = 92) => c.repeat(n)
let failures = 0, checks = 0
const t = (name: string, ok: boolean, note = '') => {
    checks++
    if (!ok) failures++
    console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name.padEnd(78)}${note}`)
}
const within = <T,>(p: Promise<T>, ms: number): Promise<{ done: true; value: T } | { done: false }> =>
    Promise.race([p.then(value => ({ done: true as const, value })), new Promise<{ done: false }>(r => setTimeout(() => r({ done: false }), ms))])

console.log(line('='))
console.log('THE APP: A STALLING ENDPOINT, A SPENT CREDIT, AND PROPERTIES THAT HOLD')
console.log(line('='))

console.log(`\n1. AN ENDPOINT THAT NEVER ANSWERS MUST BE GIVEN UP ON, NOT WAITED FOR\n${line()}`)
{
    const realFetch = globalThis.fetch
    const calls: string[] = []
    const okBody = (id: unknown, result: unknown) => new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), { status: 200, headers: { 'content-type': 'application/json' } })
    // stalling.example: the socket stays open and nothing ever comes back (a hostile user endpoint, or a free one under incident);
    // every other host answers at once. (`slotAnswered`: section 1e lets the staller answer ONE method, `getSlot`.)
    let slotAnswered = false
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input)
        calls.push(new URL(url).host)
        const body = JSON.parse(String(init?.body ?? '{}')) as { id: unknown; method: string; params?: unknown[] }
        if (url.startsWith('https://stalling.example') && !(slotAnswered && body.method === 'getSlot')) {
            return new Promise<Response>((_, reject) => { init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))) })
        }
        switch (body.method) {
            case 'getLatestBlockhash': return okBody(body.id, { context: { slot: 1 }, value: { blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N', lastValidBlockHeight: 1000 } })
            case 'getSignatureStatuses': return okBody(body.id, { context: { slot: 1 }, value: [{ slot: 7, err: null, confirmationStatus: 'confirmed', confirmations: 10 }] })
            case 'isBlockhashValid': return okBody(body.id, { context: { slot: 1 }, value: true })
            case 'getSlot': return okBody(body.id, 7)
            default: return okBody(body.id, null)
        }
    }) as typeof fetch
    try {
        const rpc = await import('../lib/rpc.ts')
        const { connection } = await import('../lib/constants.ts')
        const txmod = await import('../lib/tx.ts')
        const list = rpc.orderedEndpoints().map(e => e.id)
        t('the stalling endpoint is first in the list (the build endpoint, or a pasted user URL)', list[0] === 'build', list.join(' → '))
        // a short timeout for the test; the app's default is the module's constant
        rpc.setRpcTimeoutMs(300)
        // 1a. one read through the failover connection
        calls.length = 0
        const read = await within(connection.getLatestBlockhash('confirmed'), 3_000)
        t('a read through the failover connection comes back from the next endpoint', read.done, read.done ? `${calls.join(', ')}` : 'STALLED: nothing came back in 3 s — the page waits for ever')
        t('… and the staller is marked down', rpc.healthOf('build').state === 'down', rpc.healthOf('build').state)
        // 1b. the confirmation poll: a transaction the chain confirmed must be reported within the wait
        for (const e of rpc.allEndpoints()) { const h = rpc.healthOf(e.id); h.state = 'untested'; h.restUntil = 0 }
        calls.length = 0
        const began = Date.now()
        const confirm = await within(txmod.confirmSignature('x'.repeat(10), 1_000, { maxSeconds: 2, intervalMs: 20, blockhash: 'B' }).then(() => 'confirmed', e => `threw: ${(e as { kind?: string }).kind ?? e}`), 4_000)
        const took = Date.now() - began
        t('confirmSignature reports the confirmed transaction within its own maxSeconds (2 s) although the first endpoint stalls', confirm.done && confirm.value === 'confirmed' && took < 2_000,
            confirm.done ? `${confirm.value} after ${took} ms, ${calls.filter(h => h !== 'stalling.example').length} answered polls` : 'STALLED beyond maxSeconds: "Confirming …" would stand still until the user reloads and sends again')
        // 1c. the single-endpoint connection the second opinion uses
        for (const e of rpc.allEndpoints()) { const h = rpc.healthOf(e.id); h.state = 'untested'; h.restUntil = 0 }
        const single = rpc.connectionFor(rpc.allEndpoints()[0])
        // (in Node, web3.js's default fetch is not globalThis.fetch — an unpatched single connection fails on DNS here and would STALL in a browser; the patched one times out through its own fetch)
        const witness = await within(single.getLatestBlockhash('confirmed').then(() => 'answered').catch(e => `threw: ${(e as Error).message.slice(0, 70)}`), 3_000)
        t('a stalling WITNESS connection times out (and the one answer must suffice) instead of hanging the verdict', witness.done && /timeout|abort/i.test(String(witness.value)), witness.done ? String(witness.value) : 'STALLED: agreed() never returns')
        // 1d. the startup probe
        for (const e of rpc.allEndpoints()) { const h = rpc.healthOf(e.id); h.state = 'untested'; h.restUntil = 0 }
        const probe = await within(rpc.probeEndpoint(rpc.allEndpoints()[0], null), 3_000)
        t('the startup probe of a stalling endpoint ends (as "down"), it does not run for ever', probe.done && probe.value.state === 'down', probe.done ? probe.value.state : 'STALLED')

        // 1e. an endpoint that has answered NOTHING on this page is not waited for once another endpoint answers on it
        t('the wait for such an endpoint is five seconds of the twenty a request may take, and it is noted for a minute', rpc.OVERTAKEN_AFTER_MS === 5_000 && rpc.RPC_TIMEOUT_MS === 20_000 && rpc.SILENT_REST_MS === 60_000)
        const storage = (kept: Map<string, string>) => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v) }, removeItem: (k: string) => { kept.delete(k) } })
        const tab = new Map<string, string>()
        ;(globalThis as any).window = { location: { pathname: '/', origin: 'https://nippin.example' }, sessionStorage: storage(tab), localStorage: storage(new Map()) }
        const newPage = (mod: typeof rpc = rpc) => { for (const e of mod.allEndpoints()) { const h = mod.healthOf(e.id); h.state = 'untested'; h.restUntil = 0; h.answered = false; h.fails = 0; h.note = null } mod.forgetSilentNotes(); calls.length = 0 }
        const other = rpc.allEndpoints()[1]
        const timedRead = async () => { const began = Date.now(); const r = await within(connection.getLatestBlockhash('confirmed'), 4_000); return { done: r.done, ms: Date.now() - began, stalled: calls.filter(h => h === 'stalling.example').length } }
        const pause = (ms: number) => new Promise(r => setTimeout(r, ms))
        rpc.setRpcTimeoutMs(1_500); rpc.setOvertakenAfterMs(150)
        try {
            newPage()
            const lone = await timedRead()
            t('while NO other endpoint has answered on this page, a silent first endpoint keeps its whole time: a slow line is slow for all of them', lone.done && lone.ms >= 1_400 && lone.stalled === 1 && !tab.has('nippinSilent'), `${lone.ms} ms`)
            newPage(); tab.set('nippinProbe', JSON.stringify({ at: Date.now(), health: Object.fromEntries(rpc.allEndpoints().map(e => [e.id, { state: 'ok', restUntil: 0, latencyMs: 1, note: null, genesis: null }])) }))
            const early = timedRead()
            await rpc.askEndpoint(other, c => c.getLatestBlockhash('confirmed'))         // another endpoint answers at once (the probe, on a real page)
            const overtaken = await early
            t('another endpoint answers on this page: the silent one is given up on after the wait, not after the whole time, and the read comes back from the next endpoint', overtaken.done && overtaken.ms >= 120 && overtaken.ms < 1_000 && overtaken.stalled === 1, `${overtaken.ms} ms`)
            t('… it rests as "down"', rpc.healthOf('build').state === 'down' && !rpc.usable(rpc.allEndpoints()[0]), rpc.healthOf('build').state)
            const noted = JSON.parse(tab.get('nippinSilent') ?? '{}') as Record<string, number>
            t('… and the tab keeps a note of it: its id and until when — a minute, and no address', Object.keys(noted).join() === 'build' && noted.build > Date.now() + 55_000 && noted.build <= Date.now() + 60_000 && !/example|https?:/.test(tab.get('nippinSilent') ?? ''), tab.get('nippinSilent') ?? 'nothing kept')
            t('… and the probe\'s result kept for the next page is dropped: it says "ok" of this endpoint, and would stand over the note there', !tab.has('nippinProbe'))
            const kept = tab.get('nippinSilent')!
            newPage(); tab.clear()
            const late = timedRead()
            await pause(400)                                                              // the wait is over and nobody has answered yet …
            await rpc.askEndpoint(other, c => c.getLatestBlockhash('confirmed'))         // … then somebody does
            const afterwards = await late
            t('another endpoint answers only AFTER the wait: the silent one is given up on the moment it does', afterwards.done && afterwards.ms >= 380 && afterwards.ms < 1_000 && tab.has('nippinSilent'), `${afterwards.ms} ms`)
            newPage(); tab.clear()
            { const own = rpc.healthOf('build'); own.state = 'ok'; own.answered = true; const o = rpc.healthOf(other.id); o.state = 'ok'; o.answered = true }
            const slow = await timedRead()
            t('an endpoint that HAS answered on this page is slow, not silent: it keeps its whole time, and nothing is noted', slow.done && slow.ms >= 1_400 && slow.stalled === 1 && !tab.has('nippinSilent'), `${slow.ms} ms`)
            newPage(); tab.clear(); slotAnswered = true
            const watched = timedRead()
            await rpc.askEndpoint(other, c => c.getLatestBlockhash('confirmed'))
            const own = await rpc.askEndpoint(rpc.allEndpoints()[0], c => c.getSlot())      // …and inside the wait the watched endpoint answers another read
            const meanwhile = await watched
            slotAnswered = false
            t('an endpoint that answers ANOTHER read while it is watched is no longer silent: the read that waits for it keeps its whole time', own === 7 && meanwhile.done && meanwhile.ms >= 1_400 && !tab.has('nippinSilent'), `${meanwhile.ms} ms`)

            // a browser without `AbortSignal.any` (Chrome before 116, Safari before 17.4): both signals of a read still count
            const any = AbortSignal.any
            ;(AbortSignal as unknown as { any?: unknown }).any = undefined
            try {
                newPage(); tab.clear()
                const whole = await timedRead()
                newPage(); tab.clear()
                const sooner = timedRead()
                await rpc.askEndpoint(other, c => c.getLatestBlockhash('confirmed'))
                const given = await sooner
                t('in a browser without AbortSignal.any a read still ends at its timeout, and a silent endpoint is still given up on after the wait', whole.done && whole.ms >= 1_400 && whole.ms < 3_000 && given.done && given.ms >= 120 && given.ms < 1_000, `${whole.ms} ms, ${given.ms} ms`)
            } finally { AbortSignal.any = any }

            // 1f. the next page of the tab: the note is read before the first read
            newPage(); tab.set('nippinSilent', kept)
            const next = await timedRead()
            t('the next page starts with the noted endpoint resting: its first read does not go there at all', next.done && next.stalled === 0 && next.ms < 1_000 && rpc.healthOf('build').state === 'down' && rpc.healthOf('build').note === 'no answer on the page before', `${next.ms} ms, ${next.stalled} request(s) to the silent endpoint`)
            newPage(); tab.set('nippinSilent', JSON.stringify({ build: Date.now() + 600_000, [other.id]: Date.now() - 1, pocket: 'for ever', nobody: Date.now() + 30_000 }))
            t('a note that reaches further than a minute, one whose time is over, one that is no time and one for an id the list does not hold: none of them rests an endpoint',
                rpc.orderedEndpoints().map(e => e.id).join() === rpc.allEndpoints().map(e => e.id).join() && rpc.allEndpoints().every(e => rpc.healthOf(e.id).state === 'untested'), rpc.orderedEndpoints().map(e => e.id).join())
            newPage(); tab.set('nippinSilent', 'not JSON')
            t('nor does a note that cannot be read', rpc.orderedEndpoints()[0]?.id === 'build')
            rpc.resetProbe()
            t('forgetting the probe forgets the note too', !tab.has('nippinSilent'))

            // 1g. under a shared address the tab's storage belongs to every app of the gateway: nothing is noted there
            const sharedTab = new Map<string, string>()
            ;(globalThis as any).window = { location: { pathname: '/' + 'A'.repeat(43) + '/', origin: 'https://gw.example' }, sessionStorage: storage(sharedTab), localStorage: storage(new Map()) }
            const copy = 'silent-on-a-shared-origin'
            const onShared = await import(`../lib/rpc.ts?${copy}`) as typeof rpc   // a copy of the module of its own, as section 3 takes one per path
            onShared.setRpcTimeoutMs(1_500); onShared.setOvertakenAfterMs(150); newPage(onShared)
            const began = Date.now()
            const there = within(onShared.rpcFetch('', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLatestBlockhash', params: [] }) }).then(r => r.status), 4_000)
            await onShared.askEndpoint(onShared.allEndpoints()[1], c => c.getLatestBlockhash('confirmed'))
            const answer = await there
            t('under a shared address the silent endpoint is given up on just the same — and nothing is written into the storage', onShared.isSharedOrigin() && answer.done && answer.value === 200 && Date.now() - began < 1_000 && onShared.healthOf('build').state === 'down' && sharedTab.size === 0, `${Date.now() - began} ms, ${sharedTab.size} key(s)`)
            sharedTab.set('nippinSilent', JSON.stringify({ build: Date.now() + 30_000 })); newPage(onShared)
            t('… and a note found there is not believed', onShared.orderedEndpoints()[0]?.id === 'build')
        } finally { rpc.setOvertakenAfterMs(rpc.OVERTAKEN_AFTER_MS); delete (globalThis as any).window }
    } finally { globalThis.fetch = realFetch }
}

console.log(`\n2. WHEN THE REMEMBERED CREDIT IS SPENT, THE SAME CLICK PAYS ONCE MORE — AND SAYS SO TRUTHFULLY\n${line()}`)
{
    const arweave = await import('../lib/arweave.ts')
    const { signing } = await import('./fixtures/fake-turbo.mts')
    let transfers = 0, items = 0
    const paidKeys = new Set<string>()
    const credit = new Map<string, number>()
    let currentKey: string | null = null
    const fakeTurbo = {
        async upload() {
            const k = currentKey
            if (!k || !paidKeys.has(k)) throw new Error('402 Payment Required: free tier exhausted')
            if ((credit.get(k) ?? 0) <= 0) throw new Error('402 Payment Required: insufficient balance')
            credit.set(k, credit.get(k)! - 1)
            return { id: 'ITEM' + (++items), winc: '1234' }
        },
        async getTurboCryptoWallets() { return { solana: Keypair.generate().publicKey.toBase58() } },
        async submitFundTransaction(p: { txId: string }) { return { id: p.txId, status: 'confirmed', winc: '99999', quantity: '1', owner: 'w', token: 'solana' } },
    }
    signing(fakeTurbo)
    const factory = { authenticated: (cfg: { privateKey?: string }) => { currentKey = cfg.privateKey ? Keypair.fromSecretKey(bs58.decode(cfg.privateKey)).publicKey.toBase58() : null; return fakeTurbo as never } }
    const quote = async () => ({ lamports: 500_000, winc: '1000', perSolWinc: '2000' })
    const wallet = Keypair.generate()
    const signTransaction = async <T,>(x: T): Promise<T> => {
        const tr = x as unknown as Transaction
        const memo = tr.instructions.find(i => i.keys.length === 0)!.data.toString().replace('turboCreditDestinationAddress=', '')
        paidKeys.add(memo); credit.set(memo, 3)     // one payment buys three uploads: exactly one launch's files
        tr.sign(wallet); return x
    }
    const payer = { wallet: { publicKey: wallet.publicKey, signTransaction }, rpcUrl: 'http://127.0.0.1:1', plannedBytes: [1000, 2000, 300] }
    const broadcast = new Set<string>()
    const chain = () => ({
        latestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1_000 }),
        sendRaw: async (bytes: Uint8Array) => { transfers++; const sig = bs58.encode(Transaction.from(bytes).signature!); broadcast.add(sig); return sig },
        known: async (id: string) => broadcast.has(id),
    })
    const store = new Map<string, string>()
    ;(globalThis as any).sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } }
    arweave.savePendingTopUp(null)
    const data = new Uint8Array(100)

    // launch 1 in this tab: free refused → pays → three files on the credit → the launch lands
    const up1 = new arweave.Uploader(payer, { factory, quote, chain, waitMs: 10 })
    const r1 = [await up1.upload(data, 'image/webp'), await up1.upload(data, 'image/webp'), await up1.upload(data, 'application/json')]
    t('launch 1: one transfer, three files on it', r1.every(r => r.ok) && transfers === 1, `${transfers} transfer(s)`)
    t('… the credited key is remembered for the tab', arweave.loadPendingTopUp()?.credited === true)
    const firstKey = arweave.loadPendingTopUp()?.secret
    // launch 2 in the same tab (or launch 1's click after the creator changed to bigger files): the remembered key has nothing left
    const up2 = new arweave.Uploader(payer, { factory, quote, chain, waitMs: 10 })
    const r2 = await up2.upload(data, 'image/webp')
    t('launch 2, first file: the spent credit is noticed and the wallet pays afresh — ONCE — in the same click', r2.ok && transfers === 2, r2.ok ? `${transfers} transfer(s)` : `refused with "${r2.error}"; ${transfers} transfer(s)`)
    const r3 = await up2.upload(data, 'image/webp')
    t('… and the next file rides on the new credit without a third transfer', r3.ok && transfers === 2, `${transfers} transfer(s)`)
    t('… the new credited key replaced the spent one in the record: another key than launch 1\'s', arweave.loadPendingTopUp()?.credited === true && typeof firstKey === 'string' && typeof arweave.loadPendingTopUp()?.secret === 'string' && arweave.loadPendingTopUp()?.secret !== firstKey)
    // a key whose credit is spent AND whose fresh payment the wallet declines: one honest refusal, no loop
    const declining = { ...payer, wallet: { publicKey: wallet.publicKey, signTransaction: async <T,>(_x: T): Promise<T> => { throw new Error('User rejected the request.') } } }
    credit.set([...paidKeys].at(-1)!, 0)
    const up3 = new arweave.Uploader(declining, { factory, quote, chain, waitMs: 10 })
    const r4 = await up3.upload(data, 'image/webp')
    t('spent credit + a declined fresh payment: "declined", not "nothing was paid", and no second attempt', !r4.ok && r4.error === 'arweavePaidDeclined' && transfers === 2, `${r4.ok ? 'ok?!' : r4.error}, ${transfers} transfer(s)`)
    arweave.savePendingTopUp(null)
}

// ---------------------------------------------------------------------------------------
// 3. PROPERTIES THAT HOLD — pinned
// ---------------------------------------------------------------------------------------
console.log(`\n3. PROPERTIES THAT HOLD\n${line()}`)
{
    const rpc = await import('../lib/rpc.ts')
    // the RPC field: plain http only for localhost; credentials, javascript:, file: refused
    t('a remote plain-http RPC is refused by the field', rpc.validateRpcUrl('http://rpc.example/') === null)
    t('localhost plain http is allowed', rpc.validateRpcUrl('http://127.0.0.1:8899') !== null && rpc.validateRpcUrl('http://localhost:8899/x') !== null)
    t('javascript: and file: are not RPC URLs', rpc.validateRpcUrl('javascript:alert(1)') === null && rpc.validateRpcUrl('file:///etc/passwd') === null)
    t('a ws(s) address is no RPC address', rpc.validateRpcUrl('wss://x.example') === null && rpc.validateRpcUrl('ws://localhost:8900') === null)
    // the shared-origin test: a 43-character gateway path, with and without a trailing slash; an ArNS root is not shared
    const shared = async (path: string, n: number) => {
        (globalThis as any).window = { location: { pathname: path, origin: 'https://gw.example' } }
        try {
            const fresh = await import(`../lib/rpc.ts?shared-origin-${n}`) as typeof rpc   // a template specifier the compiler does not resolve; Node does (the query defeats the module cache)
            return fresh.isSharedOrigin()
        } finally { delete (globalThis as any).window }
    }
    const results = [await shared('/' + 'A'.repeat(43) + '/', 1), await shared('/' + 'A'.repeat(43), 2), await shared('/', 3), await shared('/tokens', 4), await shared('/' + 'A'.repeat(42) + '/', 5)]
    t('isSharedOrigin is true under /<43-char id>/ and /<43-char id>, false at /, /tokens and a 42-character path (the real function, fresh per path)', results.join(',') === 'true,true,false,false,false', results.join(','))
    // the mark a migration is known by is compiled in, not read from a chain
    const damm = await import('../lib/damm.ts')
    t('the migration is recognised by the discriminator of the DBC IDL', damm.DBC_MIGRATE_DAMM_V2_DISCRIMINATOR.equals(Buffer.from([156, 169, 230, 103, 53, 228, 80, 64])))
}

console.log('\n' + line('='))
console.log(failures === 0 ? `${checks} CHECKS, ALL PASS.` : `${failures} OF ${checks} CHECKS FAILED.`)
console.log(line('='))
process.exit(failures === 0 ? 0 : 1)
