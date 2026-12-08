/**
 * THE APP'S MONEY PATHS, AGAINST FAKES
 *
 * The paths that carry a user's money, each driven through the app's own
 * code with a fake `fetch`, fake connections and a fake upload service.
 *
 *    1  a send whose answer is lost is not "Nothing was sent"
 *    2  a failure seen at "processed" is not a verdict
 *    3  a quote ages
 *    4  the discount the panel shows is the one the handler gives
 *   4a  what the burn panel is told: every figure of the state
 *   4b  the light beside Buy and Sell says what the next rebate is paid at
 *    5  the sentences exist in both languages
 *    6  the paid upload never pays twice in one click
 *    7  the terms' network section is three lines
 *    8  the id of an upload is the signed item's own, not what the service says
 *    9  a stranger's position in the registry's row does not keep ours out
 *   10  under a gateway path the gate opens once per tab, and the language stays
 *   11  a page served for a path it cannot be at finds its way
 *   12  too little in the wallet, the terms' mark, the catalog's table, a gateway path
 *
 *   node tests/run.mjs app-money.test
 */
type Rpc = { method: string; params: unknown[]; id: number }
type Answer = { status?: number; result?: unknown; error?: { code: number; message: string }; raw?: string } | 'network'
const script = new Map<string, (rpc: Rpc) => Answer | Promise<Answer>>()
const calls: { host: string; method: string }[] = []
const received: { host: string; b64: string }[] = []
/** Hosts that are not JSON-RPC: the fake upload service of section 8 answers the request as it came. */
const rawHosts = new Map<string, (url: string, init?: RequestInit) => Promise<Response>>()
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url
    const host = new URL(url).host
    const raw = rawHosts.get(host)
    if (raw) return raw(url, init)
    const handler = script.get(host)
    if (!handler) throw new TypeError(`no fake for ${host}`)
    const body = init?.body ? JSON.parse(String(init.body)) as Rpc | Rpc[] : { method: 'GET', params: [], id: 0 }
    const one = Array.isArray(body) ? body[0] : body
    calls.push({ host, method: one.method })
    if (one.method === 'sendTransaction') received.push({ host, b64: String(one.params[0]) })
    const a = await handler(one)
    if (a === 'network') throw new TypeError('Failed to fetch')
    const status = a.status ?? 200
    if (a.raw !== undefined) return new Response(a.raw, { status, headers: { 'content-type': 'text/html' } })
    const payload = a.error ? { jsonrpc: '2.0', id: one.id, error: a.error } : { jsonrpc: '2.0', id: one.id, result: a.result }
    return new Response(status === 200 ? JSON.stringify(Array.isArray(body) ? [payload] : payload) : 'nope', { status, headers: { 'content-type': 'application/json' } })
}) as typeof fetch

process.env.NEXT_PUBLIC_CLUSTER = 'mainnet-beta'
process.env.NEXT_PUBLIC_RPC_URL = 'https://build.example/rpc'          // the "build endpoint": first in the list
process.env.NEXT_PUBLIC_BURN_PROGRAM ||= '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z'
process.env.NEXT_PUBLIC_REGISTRY_PROGRAM ||= 'AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg'
process.env.NEXT_PUBLIC_CONFIG_SOL ||= '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo'
process.env.NEXT_PUBLIC_CONFIG_USDC ||= '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7'
process.env.NEXT_PUBLIC_APP_FEE_WALLET ||= 'ETBJtqgQhryPyEttzJ7cybYXGGWQ2Rk3tbuC5GvQgz5s'

import { readFileSync } from 'fs'
import { createHash } from 'crypto'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import { Keypair, PublicKey, SystemProgram, Transaction, VersionedTransaction } from '@solana/web3.js'
import type { Connection } from '@solana/web3.js'
import BN from 'bn.js'
const bs58 = (await import('bs58')).default
const rpc = await import('../lib/rpc.ts')
rpc.setOneAtATimeGapMs(0)   // the pause between two requests to the third built-in endpoint is tried in endpoints.test
const tx = await import('../lib/tx.ts')
const burn = await import('../lib/burn.ts')
const { describeTxError } = await import('../lib/useTx.ts')
const { QUOTE_MAX_AGE_MS, quoteFresh } = await import('../lib/quoteAge.ts')
const arweave = await import('../lib/arweave.ts')
const { signing } = await import('./fixtures/fake-turbo.mts')

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const line = (c = '-', n = 92) => c.repeat(n)
let failures = 0, checks = 0
const t = (name: string, ok: boolean, note = '') => { checks++; if (!ok) failures++; console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name.padEnd(86)}${note}`) }
/** A source file without its comment lines: the few places where the code itself is read. */
const code = (rel: string) => String(readFileSync(join(root, rel), 'utf8')).split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
const text = (rel: string) => String(readFileSync(join(root, rel), 'utf8'))

console.log(line('=')); console.log('THE APP\'S MONEY PATHS, AGAINST FAKES'); console.log(line('='))

// ------------------------------------------------------------------------------------------------
console.log(`\n1. A SEND WHOSE ANSWER IS LOST IS NOT "NOTHING WAS SENT"\n${line()}`)
{
    const BLOCKHASH = { blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N', lastValidBlockHeight: 1_000 }
    const base = (r: Rpc): Answer => {
        switch (r.method) {
            case 'getLatestBlockhash': return { result: { context: { slot: 1 }, value: BLOCKHASH } }
            case 'simulateTransaction': return { result: { context: { slot: 1 }, value: { err: null, logs: [], unitsConsumed: 1000 } } }
            case 'getSignatureStatuses': return { result: { context: { slot: 1 }, value: [null] } }            // nobody has seen it
            case 'isBlockhashValid': return { result: { context: { slot: 1 }, value: false } }                   // and the blockhash is past
            case 'getBlockHeight': return { result: 2_000 }
            default: return { result: null }
        }
    }
    const HOSTS = ['build.example', 'solana-rpc.publicnode.com', 'solana.api.pocket.network', 'public.rpc.solanavibestation.com']
    const payer = Keypair.generate()
    const signOnly = { publicKey: payer.publicKey, signTransaction: async <T extends VersionedTransaction>(v: T) => { v.sign([payer]); return v } }
    const ixs = [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1_000_000_000 })]
    const fresh = (setup: () => void) => {
        script.clear(); calls.length = 0; received.length = 0
        for (const id of ['build', 'publicnode', 'pocket', 'vibestation']) { const h = rpc.healthOf(id); h.state = 'ok'; h.restUntil = 0 }
        for (const h of HOSTS) script.set(h, base)
        setup()
    }
    const onSend = (h: string, a: Answer) => script.set(h, r => r.method === 'sendTransaction' ? a : base(r))
    const send = async (setup: () => void, jito = false) => {
        fresh(() => undefined)
        const built = await tx.buildTx({ payer: payer.publicKey, instructions: ixs, lookupTables: [] })
        fresh(setup)
        try { return { out: await tx.sendViaWalletDetailed(signOnly as never, built, undefined, { jito }), err: null as unknown } } catch (e) { return { out: null, err: e } }
    }
    const sigOfReceived = () => received.length ? tx.signatureOf(Buffer.from(received[0].b64, 'base64')) : null

    let r = await send(() => { onSend(HOSTS[0], 'network'); for (const h of HOSTS.slice(1)) onSend(h, { status: 503 }) })
    t('the first endpoint took the bytes and its answer was lost, the others 503: no error — the signature goes on to the confirmation',
        r.err === null && r.out?.route === 'unacknowledged' && r.out.signature === sigOfReceived() && received.length >= 1, r.err ? `threw ${(r.err as { kind?: string }).kind}` : r.out?.route)
    r = await send(() => { for (const h of HOSTS) onSend(h, { status: 504 }) })
    t('every endpoint took the bytes and its gateway answered 504: the same', r.err === null && r.out?.route === 'unacknowledged' && r.out.signature === sigOfReceived(), r.err ? `threw ${(r.err as { kind?: string }).kind}` : r.out?.route)
    r = await send(() => { script.set('mainnet.block-engine.jito.wtf', () => ({ raw: '<html>ok</html>' })); for (const h of HOSTS) onSend(h, { status: 503 }) }, true)
    t('Jito took it (an answer the app cannot read) and the endpoints 503: the same — never "Nothing was sent"', r.err === null && r.out?.route === 'unacknowledged' && typeof r.out.signature === 'string', r.err ? `threw ${(r.err as { kind?: string }).kind}` : r.out?.route)

    const refuse = { error: { code: -32002, message: 'Transaction simulation failed: Blockhash not found' } }
    r = await send(() => { for (const h of HOSTS) onSend(h, refuse) })
    const d = r.err ? describeTxError(r.err) : null
    const askedForSend = [...new Set(calls.filter(c => c.method === 'sendTransaction').map(c => c.host))]
    t('EVERY endpoint ANSWERS with a refusal: "sendRefused" with the endpoint\'s words, no signature — each of the four was asked itself',
        (r.err as { kind?: string } | null)?.kind === 'sendRefused' && d?.key === 'txSendRefused' && /Blockhash not found/.test(String(d?.params?.msg)) && d?.signature === null && askedForSend.length === 4, `${(r.err as { kind?: string } | null)?.kind}, asked ${askedForSend.join(' + ')}`)
    r = await send(() => { onSend(HOSTS[0], refuse); onSend(HOSTS[1], { result: '5'.repeat(88) }) })
    t('the first endpoint refuses and the second takes it: sent the ordinary way', r.err === null && r.out?.route === 'endpoint', r.err ? `threw ${(r.err as { kind?: string }).kind}` : r.out?.route)

    // the end of that path: the confirmation on the signature the send returned — two endpoints agree that the blockhash is past and
    // neither has seen it, so it is "expired", WITH the signature
    r = await send(() => { onSend(HOSTS[0], 'network'); for (const h of HOSTS.slice(1)) onSend(h, { status: 503 }) })
    const witness = () => ({ getSignatureStatuses: async () => ({ value: [null] }), isBlockhashValid: async () => ({ value: false }), getBlockHeight: async () => 2_000 }) as unknown as Connection
    let end: unknown = null
    try { const A = witness(); await tx.confirmSignature(r.out!.signature, 1_000, { conn: A, witnesses: [A, witness()], intervalMs: 5, maxSeconds: 5, blockhash: 'x' }) } catch (e) { end = e }
    const dEnd = end ? describeTxError(end) : null
    t('…and the confirmation ends in "expired" carrying that signature, so the panel can show it',
        (end as { kind?: string } | null)?.kind === 'expired' && dEnd?.signature === r.out?.signature && dEnd?.key === 'txExpired', `${(end as { kind?: string } | null)?.kind}, key ${dEnd?.key}`)
    script.clear()
}

// ------------------------------------------------------------------------------------------------
console.log(`\n2. A FAILURE SEEN AT "PROCESSED" IS NOT A VERDICT\n${line()}`)
{
    const SIG = '5'.repeat(88)
    const endpoint = (answer: (poll: number) => unknown) => {
        let poll = 0
        return { getSignatureStatuses: async () => ({ value: [answer(poll++)] }), isBlockhashValid: async () => ({ value: true }), getBlockHeight: async () => 1 } as unknown as Connection
    }
    const verdict = async (a: (p: number) => unknown, b: (p: number) => unknown) => {
        const A = endpoint(a), B = endpoint(b)
        try { const r = await tx.confirmSignature(SIG, 1000, { conn: A, witnesses: [A, B], intervalMs: 5, maxSeconds: 2, blockhash: 'x' }); return `confirmed in slot ${r.slot}` }
        catch (e) { return `TxError ${(e as { kind?: string }).kind}` }
    }
    const forkedFailure = { slot: 100, err: { InstructionError: [4, { Custom: 6002 }] }, confirmationStatus: 'processed' }
    const landedFine = { slot: 102, err: null, confirmationStatus: 'confirmed' }
    const landedFailed = { slot: 102, err: { InstructionError: [4, { Custom: 6002 }] }, confirmationStatus: 'confirmed' }
    let v = await verdict(p => p === 0 ? forkedFailure : landedFine, p => p === 0 ? forkedFailure : landedFine)
    t('both endpoints show the error at "processed" once, then the transaction confirmed without it: "confirmed"', v === 'confirmed in slot 102', v)
    v = await verdict(p => p === 0 ? forkedFailure : landedFailed, p => p === 0 ? forkedFailure : landedFailed)
    t('…and an error that IS confirmed on both is the failure it always was', v === 'TxError failed', v)
}

// ------------------------------------------------------------------------------------------------
console.log(`\n3. A QUOTE AGES\n${line()}`)
{
    t('a quote may stand fifteen seconds', QUOTE_MAX_AGE_MS === 15_000 && quoteFresh(1_000, 1_000) && quoteFresh(1_000, 16_000) && !quoteFresh(1_000, 16_001), String(QUOTE_MAX_AGE_MS))
    t('a clock that ran backwards makes it stale', !quoteFresh(1_000, 999))
    for (const f of ['components/BuySell.tsx', 'components/NippinSwap.tsx']) {
        const c = code(f)
        // the clock itself — what it drops, when, and that it stands still while a transaction of the box is on its way — is run in app-surface.test
        t(`${f}: the quote is stamped when it is taken, dropped by its clock, and refused in go() when it is old — and called old nowhere else`,
            /setQuote\(r\); setQuoteAt\(Date\.now\(\)\)/.test(c) && /useEffect\(\(\) => quoteClock\(quote !== null, quoteAt, tx\.busy, \(\) => \{ setQuote\(null\); setExpired\(true\) \}\), \[quote, quoteAt, tx\.busy\]\)/.test(c) && (c.match(/setExpired\(true\)/g) ?? []).length === 2 && /if \(!quoteFresh\(quoteAt, Date\.now\(\)\)\) \{ setQuote\(null\); setExpired\(true\); return \}/.test(c))
    }
}

// ------------------------------------------------------------------------------------------------
console.log(`\n4. THE DISCOUNT THE PANEL SHOWS IS THE ONE THE HANDLER GIVES\n${line()}`)
{
    // the hour holds 29 recorded minutes before this transaction's own sample and 30 with it; the clock is open for twenty minutes
    const now = 1_800_000_030, M = Math.floor(now / 60)
    const Q = new BN('60000000000'), B = new BN('280000000000000')
    const empty = () => ({ minute: 0, reserveQuote: new BN(0), reserveBase: new BN(0), refSol: new BN(0), refUsdc: new BN(0) })
    const buckets = Array.from({ length: 60 }, empty)
    for (let i = 1; i <= 29; i++) { const m = M - i; buckets[((m % 60) + 60) % 60] = { minute: m, reserveQuote: Q, reserveBase: B, refSol: new BN('100000000000000'), refUsdc: new BN('9000000000000') } }
    const raw = { bump: 255, buckets }
    const st = { head: Math.floor((now - 4000) / 300), buckets: Array.from({ length: 13 }, () => new BN(0)), base: Q, baseUnix: now - 1800, rampOpenSince: now - 1200, vaultSolFunded: true, vaultUsdcFunded: false }
    const after = burn.recordSample(raw, now, Q, B)!
    const handlerBps = burn.rampDiscountBps(burn.rampTouch(st, after, now).elapsed)
    const u64 = (v: BN | number) => new BN(v).toArrayLike(Buffer, 'le', 8)
    const i64 = (v: number) => new BN(v).toTwos(64).toArrayLike(Buffer, 'le', 8)
    const tok = (amount: BN | number) => { const d = Buffer.alloc(165); u64(amount).copy(d, 64); return d }
    const a = burn.burnAddresses()!
    const stats = Buffer.alloc(1024); burn.STATS_DISCRIMINATOR.copy(stats, 0); stats[9] = burn.PROGRAM_VERSION; stats[10] = burn.STATS_SCHEMA; stats[13] = 1; stats[14] = 0
    i64(st.head).copy(stats, 184); u64(st.base).copy(stats, 296); i64(st.baseUnix).copy(stats, 304); i64(st.rampOpenSince).copy(stats, 312)
    const hist = Buffer.alloc(burn.PRICE_HISTORY_LEN); Buffer.from([38, 241, 40, 19, 42, 228, 93, 152]).copy(hist, 0)
    raw.buckets.forEach((s, i) => { const o = 9 + i * 40; i64(s.minute).copy(hist, o); u64(s.reserveQuote).copy(hist, o + 8); u64(s.reserveBase).copy(hist, o + 16); u64(s.refSol).copy(hist, o + 24); u64(s.refUsdc).copy(hist, o + 32) })
    const pool = Buffer.alloc(301); burn.PUMP_POOL_DISCRIMINATOR.copy(pool, 0); burn.PUMP_POOL_QUOTE_ACCOUNT.toBuffer().copy(pool, 171)
    const mint = Buffer.alloc(82); u64(new BN('900000000000000')).copy(mint, 36)
    const by = new Map<string, { data: Buffer; owner: PublicKey }>([
        [a.vaultQuote.toBase58(), { data: tok(5_000_000_000), owner: burn.TOKEN_PROGRAM }], [burn.PUMP_POOL_BASE_ACCOUNT.toBase58(), { data: tok(B), owner: burn.TOKEN_2022_PROGRAM }],
        [burn.PUMP_POOL_QUOTE_ACCOUNT.toBase58(), { data: tok(Q), owner: burn.TOKEN_PROGRAM }], [burn.PUMP_POOL.toBase58(), { data: pool, owner: burn.PUMP_AMM_PROGRAM }],
        [a.stats.toBase58(), { data: stats, owner: a.program }], [burn.NIPPIN_MINT.toBase58(), { data: mint, owner: burn.TOKEN_2022_PROGRAM }],
        [a.vaultUsdc.toBase58(), { data: tok(0), owner: burn.TOKEN_PROGRAM }], [burn.RAYDIUM_SOL_VAULT.toBase58(), { data: tok(new BN('100000000000000')), owner: burn.TOKEN_PROGRAM }],
        [burn.RAYDIUM_USDC_VAULT.toBase58(), { data: tok(new BN('9000000000000')), owner: burn.TOKEN_PROGRAM }], [a.vaultNippin.toBase58(), { data: tok(0), owner: burn.TOKEN_2022_PROGRAM }],
        [a.history.toBase58(), { data: hist, owner: a.program }], [a.pot.toBase58(), { data: tok(new BN('1000000000000')), owner: burn.TOKEN_2022_PROGRAM }],
    ])
    const conn = { getMultipleAccountsInfo: async (ks: PublicKey[]) => ks.map(k => by.get(k.toBase58()) ?? null), getSlot: async () => 1, getBlockTime: async () => now }
    const s = await burn.burnState(conn as never)
    t('the fixture is the case: 29 minutes recorded before the sample, and the handler\'s order gives a discount', burn.coverageAt(raw, M) === 29 && handlerBps > 0, `${burn.coverageAt(raw, M)} minutes, ${handlerBps} bps`)
    t('burnState()\'s "Discount now" is the handler\'s', Boolean(s?.ramp) && s!.ramp!.discountBps === handlerBps, `panel ${s?.ramp?.discountBps} bps, handler ${handlerBps} bps`)
    {
        // the chain's clock is the only clock the state is cut with: asked twice, and without it the state is unread
        let asks = 0
        const second = await burn.burnState({ ...conn, getBlockTime: async () => (++asks === 1 ? null : now) } as never)
        t('a clock the chain does not give at the first asking is asked for again, and the state is cut with it', asks === 2 && second?.history?.nowUnix === now && second.ramp?.discountBps === handlerBps, `${asks} askings`)
        asks = 0
        let thrown: unknown = null
        try { await burn.burnState({ ...conn, getBlockTime: async () => { asks++; return null } } as never) } catch (e) { thrown = e }
        t('without the chain\'s clock the state is unread (ChainUnreadable): the browser\'s clock does not stand in', thrown instanceof burn.ChainUnreadable && asks === 2, String(thrown))
    }

    console.log(`\n4a. WHAT THE BURN PANEL IS TOLD: EVERY FIGURE OF THE STATE, FROM A CHAIN WHOSE FIGURES ARE KNOWN\n${line()}`)
    t('the vault: 5 SOL waiting, burnable; no USDC waiting, not burnable in USDC; all three vault accounts seen', s!.waiting === 5 && s!.waitingRaw.eq(new BN(5_000_000_000)) && s!.burnable && s!.waitingUsdc === 0 && !s!.burnableUsdc && s!.vaultHas.quote && s!.vaultHas.usdc && s!.vaultHas.nippin)
    t('the pool: 60 SOL and 280,000,000 NIPPIN, deep enough, not paused', s!.poolQuote === 60 && s!.poolNippin === 280_000_000 && s!.poolQuoteRaw!.eq(Q) && s!.poolNippinRaw!.eq(B) && s!.poolOk && !s!.pumpPaused)
    t('the reference: the SOL vault is the SOL side and the USDC vault the USDC side — 100,000 SOL and 9,000,000 USDC, 90 USDC per SOL',
        s!.refSolRaw!.eq(new BN('100000000000000')) && s!.refUsdcRaw!.eq(new BN('9000000000000')) && s!.usdcPerSol === 90 && s!.refOk, `${s!.usdcPerSol} USDC per SOL`)
    t('the supply: 900,000,000 left of a thousand million minted — 100,000,000 gone, 10%', s!.supply === 900_000_000 && s!.goneTotal === 100_000_000 && s!.goneShare === 10, `${s!.goneTotal} gone, ${s!.goneShare}%`)
    t('the pot: 1,000,000 NIPPIN', s!.pot === 1_000_000 && s!.potRaw!.eq(new BN('1000000000000')))
    t('the hour: 29 minutes recorded and this transaction\'s own make 30 — covered, the button may be pressed', s!.history!.coverage === 30 && s!.history!.canPress === true && s!.history!.nowUnix === now, `${s!.history!.coverage} minutes`)
    t('the ramp after twenty open minutes: 7.25% now, the next whole per cent (8%) in 300 s, the top in 17,100 s — counting DOWN',
        s!.ramp!.elapsed === 1200 && s!.ramp!.discountBps === 725 && s!.ramp!.nextBps === 800 && s!.ramp!.nextIn === 300 && s!.ramp!.nextIn === burn.rampSecondsFor(800)! - 1200 && s!.ramp!.fullIn === 17_100 && s!.ramp!.burnableNow,
        `elapsed ${s!.ramp!.elapsed} s, ${s!.ramp!.discountBps} bps, next ${s!.ramp!.nextBps} bps in ${s!.ramp!.nextIn} s, top in ${s!.ramp!.fullIn} s`)
    {
        // the edges, each on the same chain with one account changed
        const again = async (key: PublicKey, data: Buffer) => { const kept = by.get(key.toBase58())!; by.set(key.toBase58(), { ...kept, data }); const r = await burn.burnState(conn as never); by.set(key.toBase58(), kept); return r! }
        const atMin = await again(a.vaultQuote, tok(20_000_000)), under = await again(a.vaultQuote, tok(19_999_999))
        t('a vault holding EXACTLY the minimum (0.02 SOL) is burnable; one lamport less is not', atMin.burnable && atMin.waiting === 0.02 && !under.burnable, `${atMin.burnable} / ${under.burnable}`)
        const usdcAt = await again(a.vaultUsdc, tok(2_000_000)), usdcUnder = await again(a.vaultUsdc, tok(1_999_999))
        t('… and in USDC: exactly 2 USDC is burnable, one unit less is not', usdcAt.burnableUsdc && usdcAt.waitingUsdc === 2 && !usdcUnder.burnableUsdc)
        // one recorded minute fewer: 28 and the transaction's own are 29 — one short of the 30 the program asks for
        const thinner = Buffer.from(hist); const gone = M - 29, at = 9 + (((gone % 60) + 60) % 60) * 40; thinner.fill(0, at, at + 40)
        const thin = await again(a.history, thinner)
        t('28 recorded minutes and the transaction\'s own are 29: NOT covered — the button stays shut (30 is the program\'s figure)', thin.history!.coverage === 29 && thin.history!.canPress === false && burn.MIN_HISTORY_COVERAGE === 30, `${thin.history!.coverage} minutes, canPress ${thin.history!.canPress}`)
        const noVault = by.get(a.vaultUsdc.toBase58())!; by.delete(a.vaultUsdc.toBase58())
        const without = (await burn.burnState(conn as never))!; by.set(a.vaultUsdc.toBase58(), noVault)
        t('a vault account that does not exist is "not there", not "empty"', without.vaultHas.usdc === false && without.vaultHas.quote === true && without.waitingUsdc === 0)
    }

    console.log(`\n4b. THE LIGHT SAYS WHAT THE NEXT REBATE IS PAID AT\n${line()}`)
    t('a flat hour: the next rebate is paid at the live price (100%), and the light is green', s?.rebateShare === 100 && burn.rebateOpen(s!), `${s?.rebateShare}%`)
    // one minute recorded at four times the price: every rebate of the following hour is valued there
    const pumped = M - 7, slot = ((pumped % 60) + 60) % 60, o = 9 + slot * 40
    u64(Q.muln(2)).copy(hist, o + 8); u64(B.divn(2)).copy(hist, o + 16)
    const s2 = await burn.burnState(conn as never)
    t('one minute recorded at four times the price: the light is still green — and now says 25%', Boolean(s2) && burn.rebateOpen(s2!) && s2!.rebateShare === 25, `${s2?.rebateShare}%`)
    const fee = new BN(4_500_000), h2 = burn.decodePriceHistory(hist)!
    const paid = burn.rebateNippin(burn.recordSample(h2, now, Q, B)!, now, Q, B, fee)!, live = burn.payoutFromReserves(fee, Q, B)!
    t('…which is the handler\'s own arithmetic: `rebateNippin` over the live payout', s2?.rebateShare === paid.muln(100).div(live).toNumber() && burn.rebateShareOf(burn.recordSample(h2, now, Q, B)!, now, Q, B) === 25)
    const panel = code('components/BuySell.tsx'), i18n4 = text('lib/i18n.tsx')
    t('the trade box keeps the share of the state it read and writes the sentence with the share where it is below 100 — otherwise the one without; both languages',
        /setPot\(\{ open: rebateOpen\(s\), balance: s\.pot, share: s\.rebateShare \}\)/.test(panel)
        && /pot\.share !== null && pot\.share < 100 \? t\('rebateOnShare', \{ n: num\(pot\.balance \?\? 0, 0\), p: pot\.share \}\) : t\('rebateOn', \{ n: num\(pot\.balance \?\? 0, 0\) \}\)/.test(panel)
        && (i18n4.match(/^    rebateOnShare: .*\{p\}/gm) ?? []).length === 2)
}

// ------------------------------------------------------------------------------------------------
console.log(`\n5. THE SENTENCES EXIST IN BOTH LANGUAGES\n${line()}`)
{
    const i18n = text('lib/i18n.tsx')
    for (const k of ['txSendRefused', 'txUnacknowledged', 'arweavePaidRefused']) t(`the text "${k}" exists in both languages`, (i18n.match(new RegExp(`^    ${k}: `, 'gm')) ?? []).length === 2)
    // what a wallet's answer differed in: the frame and its seven sentences
    const both = (k: string) => [...i18n.matchAll(new RegExp(`^    ${k}: '((?:[^'\\\\]|\\\\.)*)',`, 'gm'))].map(m => m[1])
    const seven = ['txDiffPriorityFee', 'txDiffComputeBudget', 'txDiffProgram', 'txDiffOwnChanged', 'txDiffSigners', 'txDiffTooLarge', 'txDiffUnreadable']
    t('"What differed: …" and its seven sentences exist in both languages, the frame with its place for the sentence, the fee with its two figures, the program with its address',
        [...seven, 'txWalletDiffered'].every(k => both(k).length === 2) && both('txWalletDiffered').every(x => /\{detail\}/.test(x))
        && both('txDiffPriorityFee').every(x => /\{fee\} SOL/.test(x) && /\{cap\} SOL/.test(x)) && both('txDiffProgram').every(x => /\{program\}/.test(x)),
        [...seven, 'txWalletDiffered'].filter(k => both(k).length !== 2).join(','))
    t('…the seven are sentence PARTS: none begins with a capital or ends with a full stop of its own (the frame has both)',
        seven.every(k => /^[a-z]/.test(both(k)[0]) && !/[.。]$/.test(both(k)[0]) && !/[.。]$/.test(both(k)[1])) && both('txWalletDiffered')[0] === 'What differed: {detail}.' && both('txWalletDiffered')[1] === '不同之处：{detail}。')
    const drawn = [text('components/TxStatus.tsx'), text('components/LaunchForm.tsx')]
    t('every place that draws a transaction\'s failure draws it through the one function that adds the detail: the status line, and the build form twice',
        /\{failureText\(t, status\)\}/.test(drawn[0]) && !/\{t\(status\.key, status\.params\)\}/.test(drawn[0]) && (drawn[1].match(/\{failureText\(t, st\)\}/g) ?? []).length === 2)
}

// ------------------------------------------------------------------------------------------------
console.log(`\n6. THE PAID UPLOAD NEVER PAYS TWICE IN ONE CLICK\n${line()}`)
{
    const store = new Map<string, string>()
    ;(globalThis as unknown as { sessionStorage: unknown }).sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } }
    let transfers = 0, prompts = 0
    const wallet = Keypair.generate()
    const fakeTurbo = {
        async upload(): Promise<{ id: string; winc: string }> { throw new Error('402 Payment Required') },
        async getTurboCryptoWallets() { return { solana: Keypair.generate().publicKey.toBase58() } },
        async submitFundTransaction(p: { txId: string }) { return { id: p.txId, status: 'confirmed', winc: '99999' } },
    }
    signing(fakeTurbo)   // an upload's id is believed only when the client's own key signed for it (section 8)
    const factory = { authenticated: () => fakeTurbo as never, unauthenticated: () => fakeTurbo as never }
    const quote = async () => ({ lamports: 500_000, winc: '1000', perSolWinc: '2000' })
    const signTransaction = async <T,>(x: T): Promise<T> => { prompts++; (x as unknown as Transaction).sign(wallet); return x }
    const payer = { wallet: { publicKey: wallet.publicKey, signTransaction }, rpcUrl: 'http://127.0.0.1:1', plannedBytes: [1000] }
    const chain = () => ({
        latestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1000 }),
        sendRaw: async (bytes: Uint8Array) => { transfers++; return bs58.encode(Transaction.from(bytes).signature!) },
        known: async () => true,
    })
    const click = () => new arweave.Uploader(payer as never, { factory: factory as never, quote: quote as never, chain: chain as never, waitMs: 10 } as never).upload(new Uint8Array(100), 'image/png')

    arweave.savePendingTopUp(null)
    let r = await click()
    const rec1 = arweave.loadPendingTopUp()
    t('the service confirms the payment and still refuses the upload: ONE wallet prompt, ONE transfer', prompts === 1 && transfers === 1, `${prompts} prompt(s), ${transfers} transfer(s)`)
    t('…the message says a payment WAS made and names it — never "Nothing was paid"', !r.ok && r.error === 'arweavePaidRefused' && Boolean(rec1?.txId) && r.params?.id === rec1?.txId, !r.ok ? r.error : 'ok?!')
    t('…and the paid key is kept, credited and unused', Boolean(rec1?.credited) && !rec1?.used)
    r = await click()
    t('the next click pays NOTHING more while the key is young', prompts === 1 && transfers === 1 && !r.ok && r.error === 'arweavePaidRefused', `${prompts} prompt(s), ${transfers} transfer(s)`)
    arweave.savePendingTopUp({ ...arweave.loadPendingTopUp()!, sentAt: Date.now() - arweave.PAID_KEY_PATIENCE_MS - 1_000 })
    r = await click()
    t('after ten minutes without ever being accepted the next click pays afresh — once — and a refusal is still not "Nothing was paid"', prompts === 2 && transfers === 2 && !r.ok && r.error === 'arweavePaidRefused', `${prompts} prompt(s), ${transfers} transfer(s), ${!r.ok ? r.error : 'ok'}`)
    // the ordinary case beside it: the upload goes through on the paid key, and the record remembers that its credit was drawn on
    arweave.savePendingTopUp(null); prompts = 0; transfers = 0
    const freeRefusedThenPaid = signing({ ...fakeTurbo, async upload() { if (prompts === 0) throw new Error('402 Payment Required'); return { id: 'B'.repeat(43), winc: '10' } } })
    const factory2 = { authenticated: () => freeRefusedThenPaid as never, unauthenticated: () => freeRefusedThenPaid as never }
    r = await new arweave.Uploader(payer as never, { factory: factory2 as never, quote: quote as never, chain: chain as never, waitMs: 10 } as never).upload(new Uint8Array(100), 'image/png')
    t('the ordinary paid upload: one payment, the file up, and the record marked as drawn on', r.ok && prompts === 1 && transfers === 1 && arweave.loadPendingTopUp()?.used === true, r.ok ? `${prompts} prompt(s)` : r.error)
    arweave.savePendingTopUp(null)
}

// ------------------------------------------------------------------------------------------------
console.log(`\n7. THE TERMS' NETWORK SECTION IS THREE LINES\n${line()}`)
{
    const i18n = text('lib/i18n.tsx')
    t('the terms\' network section is three lines and no more — Solana, the Jito tip (MEV protection), no priority fee — in both languages',
        /^    feesNetwork1: 'The tokens are launched on Solana\.',$/m.test(i18n) && /^    feesNetwork1: '代币在 Solana 上发行。',$/m.test(i18n)
        && /^    feesNetwork2: 'With “send through Jito” on \(MEV protection\), a tip of \{sol\} SOL goes to Jito in the same transaction\.',$/m.test(i18n) && /^    feesNetwork2: '勾选“通过 Jito 发送”后（MEV 保护），同一笔交易中向 Jito 支付 \{sol\} SOL 小费。',$/m.test(i18n)
        && /^    feesNetwork3: 'The app sets no priority fee\.',$/m.test(i18n) && /^    feesNetwork3: '应用不设置优先费。',$/m.test(i18n)
        && /\{ k: 'feesNetworkH' \},\s*\{ k: 'feesNetwork1' \},\s*\{ k: 'feesNetwork2', p: \{[^}]*\} \},\s*\{ k: 'feesNetwork3' \},\s*\]/.test(code('components/FinePrint.tsx')))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n8. THE ID OF AN UPLOAD IS THE SIGNED ITEM'S OWN\n${line()}`)
{
    // The REAL upload library, its requests answered here: what it signs and what it posts are the library's own.
    const { TurboFactory } = await import('@ardrive/turbo-sdk/web')
    const { sha256 } = await import('@noble/hashes/sha2')
    const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64url')
    const host = 'upload.fake.test'
    let mode: 'honest' | 'another' | 'earlier' = 'honest'
    const posted: { path: string; own: string; signatureType: number; bytes: number }[] = []
    // how the body reached `fetch`: as a stream (what WebKit cannot send) or whole; and whether `duplex` was asked
    const shapes: { stream: boolean; blob: boolean; duplex: boolean }[] = []
    let webkit = false
    rawHosts.set(host, async (url, init) => {
        const stream = init?.body instanceof ReadableStream
        shapes.push({ stream, blob: init?.body instanceof Blob, duplex: !!init && 'duplex' in init })
        // every browser on an iPhone: a stream as a request body is refused, in these words
        if (webkit && stream) throw new TypeError('ReadableStream uploading is not supported')
        const body = new Uint8Array(await new Response(init?.body as BodyInit).arrayBuffer())
        // ANS-104: two bytes of signature type, then the signature (64 bytes for a Solana key); the id is its SHA-256
        const own = b64url(sha256(body.subarray(2, 66)))
        posted.push({ path: new URL(url).pathname, own, signatureType: body[0] | (body[1] << 8), bytes: body.length })
        const id = mode === 'honest' ? own : mode === 'earlier' ? posted[0].own : b64url(sha256(body))
        return new Response(JSON.stringify({ id, owner: 'x', dataCaches: [], fastFinalityIndexes: [], winc: '0' }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    const factory = { authenticated: (cfg: Record<string, unknown>) => TurboFactory.authenticated({ ...cfg, uploadServiceConfig: { url: `https://${host}` }, paymentServiceConfig: { url: `https://${host}` } } as never) }
    const upload = (bytes: Uint8Array, mime: string) => new arweave.Uploader(null, { factory: factory as never }).upload(bytes, mime)
    const image = new Uint8Array(300).fill(7), doc = new TextEncoder().encode('{"name":"x","image":"https://arweave.net/…"}')

    let r = await upload(image, 'image/webp')
    t('an honest service: the upload passes, one POST of one signed item (Solana signature, type 4)', r.ok && posted.length === 1 && posted[0].path === '/v1/tx/solana' && posted[0].signatureType === 4, r.ok ? `${posted.length} request(s)` : r.error)
    t('…and its id is the SHA-256 of the item\'s signature — the figure the app worked out itself', r.ok && r.id === posted[0].own && r.url.endsWith('/' + posted[0].own))
    mode = 'another'
    r = await upload(doc, 'application/json')
    t('a service that answers with ANOTHER id is refused (`arweaveWrongId`) — that id became the token\'s URI, for good', !r.ok && r.error === 'arweaveWrongId', r.ok ? `accepted ${r.id}` : r.error)
    mode = 'earlier'
    r = await upload(doc, 'application/json')
    t('…and so is the id of an EARLIER upload of the same launch (the image\'s id for the document)', !r.ok && r.error === 'arweaveWrongId', r.ok ? `accepted ${r.id}` : r.error)
    mode = 'honest'
    r = await upload(doc, 'application/json')
    t('the honest answer passes again, with the document\'s own id', r.ok && r.id === posted[posted.length - 1].own && r.id !== posted[0].own)
    // a client whose signer cannot be watched is not believed either: the check never falls away silently
    const blind = { authenticated: () => ({ async upload() { return { id: 'C'.repeat(43), winc: '0' } } }) }
    r = await new arweave.Uploader(null, { factory: blind as never }).upload(doc, 'application/json')
    t('a client whose signing cannot be watched: refused, the check does not fall away', !r.ok && r.error === 'arweaveWrongId', r.ok ? `accepted ${r.id}` : r.error)
    t('the text "arweaveWrongId" exists in both languages', (text('lib/i18n.tsx').match(/^    arweaveWrongId: /gm) ?? []).length === 2)

    // THE BODY GOES OUT WHOLE. The library decides by the browser's NAME whether it may hand `fetch` a stream; the
    // browsers inside wallet apps on an iPhone do not carry the name it looks for, and WebKit refuses the stream.
    t('every upload above reached `fetch` with its body WHOLE (a Blob), never as a stream, and without `duplex`',
        shapes.length === posted.length && shapes.length >= 4 && shapes.every(x => x.blob && !x.stream && !x.duplex), JSON.stringify(shapes.slice(0, 2)))
    {
        // the library by itself, in this runtime: the same client, asked directly, hands `fetch` the stream
        const { Keypair: K } = await import('@solana/web3.js')
        const direct = factory.authenticated({ privateKey: bs58.encode(K.generate().secretKey), token: 'solana' })
        const before = shapes.length
        await direct.upload({ data: image, dataItemOpts: { tags: [{ name: 'Content-Type', value: 'image/webp' }] } })
        t('the check bites: the library ALONE hands `fetch` a ReadableStream with `duplex` here (a name that is not Safari\'s)',
            shapes.length === before + 1 && shapes[before].stream && shapes[before].duplex, JSON.stringify(shapes[before] ?? null))
        webkit = true
        let alone: unknown = null
        // (the library writes its failure to the console as well: kept off this file's output)
        const loud = { log: console.log, warn: console.warn, error: console.error, debug: console.debug }
        console.log = console.warn = console.error = console.debug = () => undefined
        try { await direct.upload({ data: image, dataItemOpts: { tags: [{ name: 'Content-Type', value: 'image/webp' }] } }) } catch (e) { alone = e } finally { Object.assign(console, loud) }
        t('…and against a WebKit that refuses a stream the library alone FAILS, with the words seen on the iPhone',
            alone instanceof Error && /ReadableStream uploading is not supported/.test(String((alone as Error).message) + String(((alone as Error).cause as Error | undefined)?.message ?? '')), String((alone as Error | null)?.message ?? alone).slice(0, 120))
        const at = posted.length
        r = await upload(image, 'image/webp')
        t('the APP\'s upload passes against that same WebKit: the image is up, its id the signed item\'s own', r.ok && posted.length === at + 1 && r.id === posted[at].own, r.ok ? 'up' : `${r.error} ${JSON.stringify((r as { params?: unknown }).params ?? '')}`.slice(0, 160))
        r = await upload(doc, 'application/json')
        t('…and so does the document after it', r.ok && r.id === posted[posted.length - 1].own, r.ok ? 'up' : r.error)
        webkit = false
        // `fetch` is the page's own again once no upload runs — also when two overlap, and when one throws
        const page = globalThis.fetch
        let inside: typeof fetch | null = null
        await Promise.all([arweave.withWholeBodies(async () => { inside = globalThis.fetch; await new Promise(res => setTimeout(res, 5)) }), arweave.withWholeBodies(async () => { await new Promise(res => setTimeout(res, 1)) })])
        t('while an upload runs `fetch` is the wrapped one; when the last of two overlapping uploads has ended it is the page\'s again', inside !== null && inside !== page && globalThis.fetch === page)
        await arweave.withWholeBodies(async () => { throw new Error('x') }).catch(() => undefined)
        t('…and after an upload that threw', globalThis.fetch === page)
        // a body that is no stream passes through untouched
        let seenInit: RequestInit | undefined
        rawHosts.set('plain.fake.test', async (_u, init) => { seenInit = init; return new Response('{}', { status: 200 }) })
        const sent: RequestInit = { method: 'POST', body: '{"a":1}' }
        await arweave.withWholeBodies(() => fetch('https://plain.fake.test/x', sent))
        t('a request whose body is no stream is handed on as it came (the same init object)', seenInit === sent)
        rawHosts.delete('plain.fake.test')
    }
    rawHosts.delete(host)
}

// ------------------------------------------------------------------------------------------------
console.log(`\n9. A STRANGER'S POSITION IN THE ROW DOES NOT KEEP OURS OUT\n${line()}`)
{
    const damm = await import('../lib/damm.ts')
    const ours = Keypair.generate().publicKey, theirs = Keypair.generate().publicKey
    const lock = new BN('30000000000000000000')
    // the registry's rule (`position_verdict`, nippin-registry): a position is written when it holds MORE than the row's stored figure
    t('an empty row: ours is recorded', damm.positionBeatsRow({ position: null, locked: new BN(0) }, { position: ours, locked: lock }) === true)
    t('a stranger\'s position with one unit of locked dust in the row: ours is recorded over it',
        damm.positionBeatsRow({ position: theirs, locked: new BN(1) }, { position: ours, locked: lock }) === true)
    t('the row already names ours: nothing rides', damm.positionBeatsRow({ position: ours, locked: lock }, { position: ours, locked: lock }) === false)
    t('a gifted position with MORE locked liquidity in the row: nothing rides (the program would refuse: PositionNotBetter)',
        damm.positionBeatsRow({ position: theirs, locked: lock.addn(1) }, { position: ours, locked: lock }) === false
        && damm.positionBeatsRow({ position: theirs, locked: lock }, { position: ours, locked: lock }) === false)
    t('a position without locked liquidity is never recorded', damm.positionBeatsRow({ position: null, locked: new BN(0) }, { position: ours, locked: new BN(0) }) === false)
    const c = code('lib/damm.ts')
    t('the swap rides `record_position` on that verdict, with the session\'s ONE migration lookup',
        /positionBeatsRow\(row, \{ position: best\.position, locked: best\.positionState\.permanentLockedLiquidity \}\)/.test(c) && /migrationPositionsForBuild\(damm, a\.claimer\)/.test(c) && (c.match(/sessionMigrationLookup\(damm, /g) ?? []).length === 2
        && (c.match(/positionsFromMigration\(damm, /g) ?? []).length === 1, `${(c.match(/sessionMigrationLookup\(damm, /g) ?? []).length} place(s) ask the session's lookup, ${(c.match(/positionsFromMigration\(damm, /g) ?? []).length} direct lookup(s)`)
}

// ------------------------------------------------------------------------------------------------
console.log(`\n10. UNDER A GATEWAY PATH THE GATE OPENS ONCE PER TAB, AND THE LANGUAGE STAYS\n${line()}`)
{
    // every link of the export is a full page load, and under /<txid>/ nothing is stored. What a tab can carry without any
    // storage is its own name.
    const tab = await import('../lib/tabMemory.ts')
    const win = { name: '' }
    ;(globalThis as unknown as { window: unknown }).window = win
    t('an empty tab remembers nothing', tab.tabRead().ok === undefined && tab.tabRead().lang === undefined)
    tab.tabWrite({ ok: 'abc123' })
    tab.tabWrite({ lang: 'zh' })
    t('the acceptance and the language are written into the tab\'s name, and read back on the next page', tab.tabRead().ok === 'abc123' && tab.tabRead().lang === 'zh' && win.name.startsWith('nippin:'), win.name)
    tab.tabWrite({ lang: 'en' })
    t('one is changed without losing the other', tab.tabRead().ok === 'abc123' && tab.tabRead().lang === 'en')
    win.name = 'some-other-apps-window'
    t('a name that is not ours is read as nothing', tab.tabRead().ok === undefined && tab.tabRead().lang === undefined)
    const readAs = ['nippin:', 'nippin:{', 'nippin:[1]', 'nippin:{"ok":5,"lang":"xx"}', 'nippin:"x"'].map(junk => { win.name = junk; const r = tab.tabRead(); return { junk, r } })
    const something = readAs.filter(x => x.r.ok !== undefined || x.r.lang !== undefined)
    t('a broken name is read as nothing (five shapes)', readAs.length === 5 && something.length === 0, something.map(x => `${x.junk} → ${JSON.stringify(x.r)}`).join('; '))
    win.name = 'x'.repeat(5000)
    tab.tabWrite({ ok: 'm' })
    t('writing replaces a foreign name', tab.tabRead().ok === 'm')
    delete (globalThis as unknown as { window?: unknown }).window
    t('without a window (the server\'s render) nothing is read and nothing throws', tab.tabRead().ok === undefined && (tab.tabWrite({ ok: 'x' }), true))
    const shell = code('components/Shell.tsx'), i18n = code('lib/i18n.tsx')
    t('the gate takes the tab\'s acceptance beside the stored one, and writes it on "I agree"', /tabRead\(\)\.ok === FINE_PRINT_MARK/.test(shell) && /tabWrite\(\{ ok: FINE_PRINT_MARK \}\)/.test(shell))
    t('the language is written to the tab too, and read from it when the storage may not be used', /tabWrite\(\{ lang: l \}\)/.test(i18n) && /tabRead\(\)\.lang/.test(i18n))
    t('under a gateway path the language is not READ from the shared storage', /if \(!isSharedOrigin\(\)\) \{\s*const stored = window\.localStorage\.getItem\(KEY\)/.test(i18n))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n11. A PAGE SERVED FOR A PATH IT CANNOT BE AT FINDS ITS WAY\n${line()}`)
{
    const { lostPathTarget, LOST_PATH_SCRIPT } = await import('../lib/lostPath.ts')
    const id = 'A'.repeat(43), mint = 'So11111111111111111111111111111111111111112'
    const cases: [string, string | null][] = [
        ['/', null], ['/catalog', null], ['/token', null], ['/nope', null], [`/${id}`, null], [`/${id}/`, null], [`/${id}/catalog`, null],
        ['/catalog/', '/catalog'], [`/${id}/catalog/`, `/${id}/catalog`], ['/catalog//', '/catalog'],
        [`/token/${mint}`, `/token?mint=${mint}`], [`/${id}/token/${mint}`, `/${id}/token?mint=${mint}`], [`/token/${mint}/`, `/token?mint=${mint}`],
        ['/token/not-a-mint', '/token'], ['/a/b', '/a'], [`/${id}/a/b/c`, `/${id}/a/b`],
    ]
    const wrong = cases.filter(([p, want]) => lostPathTarget(p) !== want)
    t(`${cases.length} paths: a page where a page can be is left alone; "catalog/" is "catalog", "token/<mint>" is "token?mint=<mint>", anything else goes one level up`, wrong.length === 0, wrong.map(([p]) => `${p} → ${lostPathTarget(p)}`).join('; '))
    // each step goes up, so it ends
    let p: string | null = `/${id}/a/b/c/d/`, steps = 0
    while (p !== null && steps < 20) { p = lostPathTarget(p); steps++ }
    t('followed again and again it ends at a page (no loop)', p === null && steps <= 6, `${steps} steps`)
    // the inline script IS that function: evaluated as the page would, with a page whose every script failed
    const run = (pathname: string, scripts: number, failed: number) => {
        const listeners: Record<string, ((e: unknown) => void)[]> = {}
        let went: string | null = null
        const els = Array.from({ length: scripts }, (_, i) => ({ tagName: 'SCRIPT', src: `https://x.test${pathname}_next/static/chunks/${i}.js` }))
        const env = {
            addEventListener: (k: string, f: (e: unknown) => void) => { (listeners[k] ??= []).push(f) },
            // the page's scripts as the guard counts them: the `nomodule` one, which a current browser never loads and so never fails, is not among them
            document: { querySelectorAll: (sel: string) => /:not\(\[nomodule\]\)/.test(sel) ? els : [...els, { tagName: 'SCRIPT', src: `https://x.test${pathname}_next/static/chunks/polyfills.js` }] },
            location: { pathname, replace: (to: string) => { went = to } },
        }
        new Function('addEventListener', 'document', 'location', LOST_PATH_SCRIPT)(env.addEventListener, env.document, env.location)
        for (let i = 0; i < failed; i++) listeners.error.forEach(f => f({ target: els[i] }))
        listeners.error.forEach(f => f({ target: { tagName: 'IMG', src: 'https://x.test/_next/x.png' } }))
        listeners.load.forEach(f => f({}))
        return went
    }
    t('the page\'s own script: every script failed under "/catalog/" → it goes to "/catalog"', run('/catalog/', 9, 9) === '/catalog')
    t('…ONE script failed (a dropped connection) → it stays; a copy under a folder of its own is not sent away', run('/apps/nippin/catalog', 9, 1) === null && run('/catalog/', 9, 8) === null)
    t('…every script failed on a page where a page can be → it stays (nothing to go to)', run('/catalog', 9, 9) === null)
    t('the layout carries the script in every page\'s head', /<script dangerouslySetInnerHTML=\{\{ __html: LOST_PATH_SCRIPT \}\} \/>/.test(text('app/layout.tsx')))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n12. TOO LITTLE IN THE WALLET, THE TERMS' MARK, THE CATALOG'S TABLE, A GATEWAY PATH\n${line()}`)
{
    const i18n = text('lib/i18n.tsx')
    const both = (k: string) => (i18n.match(new RegExp(`^    ${k}: `, 'gm')) ?? []).length === 2
    const SYS = '11111111111111111111111111111111', TOK = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', T22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', DBCP = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN'
    const sim = (message: string, extra: Record<string, unknown> = {}) => describeTxError(new tx.TxError('simulationFailed', message, extra as never)).key
    const poor: [string, string][] = [
        ['a wallet with no SOL at all (the fee payer has no account)', sim('Simulation failed: "AccountNotFound"')],
        ['not enough for the network fee', sim('Simulation failed: "InsufficientFundsForFee"')],
        ['not enough for the rent of an account the transaction creates', sim('Simulation failed: {"InsufficientFundsForRent":{"account_index":3}}')],
        ['a transfer of more lamports than the wallet holds (System Program, 1)', sim('Instruction 2 failed with custom program error 0x1', { code: 1, instruction: 1, program: SYS, logs: ['Transfer: insufficient lamports 5000, need 100000000'] })],
        ['a transfer of more tokens than the account holds (Token program, 1)', sim('Instruction 3 failed with custom program error 0x1', { code: 1, instruction: 2, program: TOK, logs: ['Program log: Error: insufficient funds'] })],
        ['the same under Token-2022', sim('Instruction 3 failed with custom program error 0x1', { code: 1, instruction: 2, program: T22, logs: [] })],
        ['the same inside a swap (the pool program at the top, the token program\'s log beneath it)', sim('Instruction 4 failed with custom program error 0x1: Program log: Error: insufficient funds', { code: 1, instruction: 3, program: DBCP, logs: ['Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]', 'Program log: Error: insufficient funds'] })],
    ]
    for (const [what, key] of poor) t(`too little in the wallet — ${what}: its own sentence`, key === 'txInsufficientFunds', key)
    t('the controls: a slippage refusal of the pool, a refusal of our program and a plain simulation failure keep their sentences',
        sim('Instruction 4 failed with custom program error 0x1772', { code: 6002, instruction: 3, program: DBCP, logs: [] }) === 'swapSlippage'
        && sim('x', { code: 7015, instruction: 2 }) === 'burnAllowanceExhausted' && sim('The transaction kept failing after five repairs') === 'txSimulationFailed'
        && sim('Instruction 2 failed with custom program error 0x1', { code: 1, instruction: 1, program: DBCP, logs: ['Program log: something else'] }) === 'txSimulationFailed')
    t('…and a transaction that LANDED and failed with the token program\'s 1 is not "nothing was sent"', describeTxError(new tx.TxError('failed', 'landed', { signature: '5'.repeat(88), code: 1, instruction: 2, program: TOK } as never)).key === 'txFailed')
    t('the text "txInsufficientFunds" exists in both languages and says that nothing was sent', both('txInsufficientFunds') && /^    txInsufficientFunds: '[^\n]*Nothing was sent\.'/m.test(i18n))
    // the sentence the reader ticks — not in a restricted country, not on a sanctions list
    const fine = code('components/FinePrint.tsx'), gate = code('components/Gate.tsx')
    t('the terms\' mark covers the sentence the reader confirms with the tick (gateCountry), so a change to it brings the window back',
        /const keys = \[\.\.\.FINE_PRINT_SECTIONS\.flat\(\), \{ k: 'feesIntro' \}, \{ k: 'gateCountry' \}\]/.test(fine) && /t\('gateCountry'\)/.test(gate) && both('gateCountry'))
    const shown = [...new Set([...fine.matchAll(/k: '([A-Za-z0-9]+)'/g)].map(m => m[1]).concat(['feesIntro', 'gateCountry', 'feesTitle']))]
    const saidBoth = (k: string) => [...i18n.matchAll(new RegExp(`^    ${k}: '((?:[^'\\\\]|\\\\.)*)',`, 'gm'))].map(m => m[1])
    const firstPerson = shown.filter(k => { const [en, zh] = saidBoth(k); return en === undefined || zh === undefined || /\b(we|We|us|Us|our|Our|ours|ourselves)\b/.test(en) || /我们|我方|本团队|本平台/.test(zh) })
    t('the terms speak in no first person: no we, us or our in any sentence the fine print shows, in either language', shown.length >= 50 && firstPerson.length === 0, `${shown.length} keys; ${firstPerson.join(', ')}`)
    const months = 'January|February|March|April|May|June|July|August|September|October|November|December'
    const dated = new RegExp(`\\d{4}\\s*[-/.年]\\s*\\d{1,2}\\s*[-/.月]\\s*\\d{1,2}|\\b\\d{1,2}(?:st|nd|rd|th)? (?:${months})\\b|\\b(?:${months}) \\d{1,2}\\b`)
    t('the terms carry no date, however it is written, and name no fee wallet',
        shown.every(k => saidBoth(k).every(s => !dated.test(s))) && !/fee wallet/.test(shown.map(k => saidBoth(k)[0]).join('\n')))
    t('the disclaimer says the app is decentralised and that an uploaded version cannot be changed or deleted, in both languages',
        /^The app is decentralised: its files are stored on Arweave/.test(saidBoth('termsRisk3')[0] ?? '') && /去中心化/.test(saidBoth('termsRisk3')[1] ?? '')
        && /cannot be changed or deleted/.test(saidBoth('termsRisk4')[0] ?? '') && /无法删除/.test(saidBoth('termsRisk4')[1] ?? '') && /Nobody accepts liability/.test(saidBoth('termsRisk6')[0] ?? '') && both('termsRisk7'))
    const verifyCard = code('components/Verify.tsx')
    const cardTable = verifyCard.slice(verifyCard.indexOf('<table'), verifyCard.indexOf('</table>'))
    const cardRows = [...cardTable.matchAll(/<tr>\s*<td>\{t\('(\w+)'\)\}<\/td>/g)].map(m => m[1]), verifyKeys = [...new Set([...i18n.matchAll(/^    (verify\w+): /gm)].map(m => m[1]))].sort()
    t('the Verify card is exactly three rows — this build, the vault, the burn — and the dictionary has no `verify…` key beyond the eight they use',
        cardRows.join(',') === 'verifyBuild,verifyVault,verifyBurn' && (cardTable.match(/<tr[ >]/g) ?? []).length === 3
        && [...new Set([...cardTable.matchAll(/t\('(verify\w+)'/g)].map(m => m[1]))].sort().join(',') === 'verifyBuild,verifyBuildDev,verifyBurn,verifyRegistryRoot,verifyUnread,verifyVault'
        && verifyKeys.join(',') === 'verifyBuild,verifyBuildDev,verifyBurn,verifyLink,verifyRegistryRoot,verifyTitle,verifyUnread,verifyVault', `${cardRows.join(',')} | ${verifyKeys.join(',')}`)
    t('the Verify card says nothing of the burn before its first read has answered: the row shows "…" until then, and a read that failed counts as an answer',
        /const \[read, setRead\] = useState\(false\)/.test(verifyCard) && /\.then\(s => \{ if \(alive\) \{ setState\(s\); setUnreadable\(false\); setRead\(true\) \} \}\)/.test(verifyCard)
        && /\.catch\(\(\) => \{ if \(alive\) \{ setState\(null\); setUnreadable\(true\); setRead\(true\) \} \}\)/.test(verifyCard)
        && /<tr><td>\{t\('verifyBurn'\)\}<\/td><td colSpan=\{2\}>\{read \? t\(status\.key, 'params' in status \? status\.params : undefined\) : '…'\}<\/td><\/tr>/.test(verifyCard))
    // the pot is filled by the stars and a base amount; the NIPPIN-swap paragraph ends with the two pools
    const saidEn = (k: string) => saidBoth(k)[0] ?? '', saidZh = (k: string) => saidBoth(k)[1] ?? ''
    t('the intro says "the fees and where they go"; the pot is filled by the stars and a base amount; the NIPPIN-swap paragraph ends with the two pools',
        /; the fees and where they go; /.test(saidEn('feesIntro')) && /；费用及其去向；/.test(saidZh('feesIntro'))
        && /and a base amount \(up to 10% of the NIPPIN supply\); it pays/.test(saidEn('termsHowRewards')) && /and a base amount \(up to 10% of the NIPPIN supply\); nothing leaves it but rebates, no way back\./.test(saidEn('feesRewards2')) && /Raydium’s SOL\/USDC\.$/.test(saidEn('termsHow5')))
    const listed = fine.slice(fine.indexOf('const meteora = '), fine.indexOf('return sections')).replace(/\s+/g, ' ')
    const whole = createHash('sha256').update(listed + '\n' + shown.map(k => `${k}|${saidBoth(k).join('|')}`).join('\n')).digest('hex').slice(0, 16)
    t('the terms as a whole are the fixed text: the paragraphs, their order and every sentence in both languages (a digest)', listed.length > 500 && /const meteora = \(PROTOCOL_SHARE \* 100\)\.toFixed\(0\)/.test(listed) && /const rebate = APP_FEE_PCT\.toFixed\(2\)/.test(listed) && shown.length === 52 && whole === 'e496dece99358e01', `${shown.length} keys, digest ${whole}`)
    const cat = code('components/Catalog.tsx')
    t('the catalog: a full read that failed is said by the same notice and read again within the minute it names; "no match" is not said over a part of the tokens',
        /\.catch\(\(\) => \{\s*if \(!mounted\.current\) return\s*setFullFailed\(true\)\s*retryTimer\.current = setTimeout\(\(\) => setFullRetry\(n => n \+ 1\), FULL_RETRY_MS\)/.test(cat) && /const FULL_RETRY_MS = 30_000/.test(cat)
        && /total === 0 && \(loadingAll \|\| !fullFailed\) && </.test(cat) && /\[reader, heavy, ready, search, sort\.key, fullRetry\]/.test(cat))
    t('the catalog: a row opens its token on a plain click only — the name\'s own link, a modifier key and a text selection are left alone',
        /if \(e\.button !== 0 \|\| e\.metaKey \|\| e\.ctrlKey \|\| e\.shiftKey \|\| e\.altKey\) return/.test(cat) && /closest\('a'\) \|\| window\.getSelection\(\)\?\.toString\(\)\) return/.test(cat) && /onClick=\{mint \? e => openRow\(e, mint\) : undefined\}/.test(cat))
    t('the catalog: each picture is asked for once — a mint goes to the list\'s readers once (up to six of them, each taking the next mint when its own document is done: `readersOf`, held by app-surface.test), and a list gives one document the list\'s time',
        /const fresh = wanted\.split\(' '\)\.filter\(m => !asked\.current\.has\(m\)\)\s*for \(const m of fresh\) asked\.current\.add\(m\)\s*readers\.current!\.add\(fresh\)/.test(cat)
        && /readers\.current = readersOf<string>\(6, async mint => \{\s*const meta = await fetchTokenMeta\(new PublicKey\(mint\), onChain\.current\.get\(mint\), LIST_DOCUMENT_MS\)\.catch\(\(\) => null\)\s*if \(mounted\.current\) setImages\(prev => new Map\(prev\)\.set\(mint, meta\?\.meta\?\.image \?\? null\)\)\s*\}, \(\) => mounted\.current\)/.test(cat)
        && !/Promise\.all|splice\(0, 6\)|working\.current/.test(cat))
    t('the catalog: the error notice stands alone only while nothing has been read; after that the table stays and a notice goes above it',
        /if \(err && !keys\) return /.test(cat) && !/^\s*if \(err\) return /m.test(cat) && /\{\(err \|\| fullFailed\) && keys && </.test(cat) && /t\('listRefreshFailed'\)/.test(cat) && both('listRefreshFailed'))
    // under a gateway path Verify offers no RPC field (nothing is stored there)
    const shell = code('components/Shell.tsx'), detail = code('components/TokenDetail.tsx'), claim = code('components/ClaimPanel.tsx')
    t('under a gateway path the four hints do not send the reader to an RPC field that is not there',
        /\{t\('pageNoEndpoint'\)\} \{t\(shared \? 'rpcSeeFooterShared' : 'rpcSeeFooter'\)\}/.test(shell)
        && /t\(isSharedOrigin\(\) \? 'listLoadFailedHintShared' : 'listLoadFailedHint'\)/.test(cat)
        && /t\(isSharedOrigin\(\) \? 'tokenLoadFailedShared' : 'tokenLoadFailed'\)/.test(detail)
        && /t\(isSharedOrigin\(\) \? 'claimPositionUnavailableShared' : 'claimPositionUnavailable'\)/.test(claim))
    const sharedKeys = ['rpcSeeFooterShared', 'listLoadFailedHintShared', 'tokenLoadFailedShared', 'claimPositionUnavailableShared']
    t('the four texts for a gateway path exist in both languages and none of them names "Verify this app"',
        sharedKeys.every(both) && sharedKeys.every(k => !(i18n.match(new RegExp(`^    ${k}: [^\\n]*`, 'gm')) ?? []).some(l => /Verify this app|验证此应用/.test(l))))
}

console.log('\n' + line('='))
console.log(failures === 0 ? `${checks} CHECKS, ALL PASS.` : `${failures} OF ${checks} CHECKS FAILED`)
console.log(line('='))
process.exit(failures === 0 ? 0 : 1)
