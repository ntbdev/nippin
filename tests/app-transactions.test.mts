/**
 * THE APP'S TRANSACTIONS AND LISTS, AGAINST FAKES
 *
 * The way from a click to a transaction, each driven through the app's
 * own code with fake connections.
 *
 *   1 the last buy of a curve has a figure 2 the chain's own refusal of a
 *   buy past the curve's end has its text 3 a trade in a graduated pool is
 *   built without a search 4 a quote is looked at again when the build has
 *   returned 5 a launch and a first trade read eighty bytes of the
 *   registry's page 6 the app's own send goes out again until the verdict
 *   7 a launch tried again is the same token and the same files 8 the
 *   lookup table is asked for again 9 a price and a simulation are one
 *   endpoint's word; the result still takes two
 *
 * and what a stranger can do to the app's readers:
 *
 *  10 a lost page never leaves the app's own address 11 the tab's word counts
 *  only where nothing can be stored, never in a frame 12 inside another page's
 *  frame the app draws a link and nothing else 13 the RPC field does not show
 *  the reader's key 14 a token that carries the name NIPPIN is marked 15 under
 *  a gateway path the text names what the wallet's own code keeps 16 a lost
 *  page finds its way also where a missing file is answered with a page and
 *  status 200
 *
 * and what the app says and how it is laid out:
 *
 *  17  four sentences about money say what is true
 *  18  a state has its own words: a full curve, a failed read, a payment, a refusal
 *  19  the small sentences
 *  20  an amount field takes what a Chinese keyboard types
 *  21  a phone, a keyboard, a screen reader
 *
 * (A page of the registry that answers one registration behind its count is in
 * tests/catalog.test.mts, section 11.)
 *
 *   node tests/run.mjs app-transactions.test
 */
const JITO_HOST = 'mainnet.block-engine.jito.wtf'
let jitoTakes = true
const jitoSeen: string[] = []
/** Section 9: JSON-RPC hosts answered here, each by its own handler, and every request counted by host and method. */
type RpcRequest = { method: string; params: unknown[]; id: number }
const rpcScript = new Map<string, (r: RpcRequest) => unknown>()
const rpcCalls: { host: string; method: string }[] = []
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url
    const answer = rpcScript.get(new URL(url).host)
    if (answer) {
        const body = JSON.parse(String(init?.body ?? '{}')) as RpcRequest | RpcRequest[]
        const one = (r: RpcRequest) => { rpcCalls.push({ host: new URL(url).host, method: r.method }); return { jsonrpc: '2.0', id: r.id, result: answer(r) } }
        return new Response(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (new URL(url).host === JITO_HOST) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { params?: string[] }
        jitoSeen.push(String(body.params?.[0] ?? ''))
        if (!jitoTakes) return new Response('no', { status: 503 })
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: '1'.repeat(64) }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    throw new TypeError(`no network in this test (${new URL(url).host})`)
}) as typeof fetch

process.env.NEXT_PUBLIC_CLUSTER = 'mainnet-beta'
process.env.NEXT_PUBLIC_RPC_URL = 'https://build.example/rpc'
process.env.NEXT_PUBLIC_BURN_PROGRAM ||= '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z'
process.env.NEXT_PUBLIC_REGISTRY_PROGRAM ||= 'AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg'
process.env.NEXT_PUBLIC_CONFIG_SOL ||= '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo'
process.env.NEXT_PUBLIC_CONFIG_USDC ||= '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7'
process.env.NEXT_PUBLIC_APP_FEE_WALLET ||= 'ETBJtqgQhryPyEttzJ7cybYXGGWQ2Rk3tbuC5GvQgz5s'
process.env.NEXT_PUBLIC_LOOKUP_TABLE ||= 'BB2fd5DT4KkihiHBwdFCVwRv9cbnzyiMtRCdTZzknb4q'

import { readFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import { AddressLookupTableAccount, Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import type { Connection } from '@solana/web3.js'
import BN from 'bn.js'
const sdk = await import('@meteora-ag/dynamic-bonding-curve-sdk')
const { derivePositionNftAccount } = await import('@meteora-ag/cp-amm-sdk')
const { connection, QUOTES } = await import('../lib/constants.ts')
const rpc = await import('../lib/rpc.ts')
const tx = await import('../lib/tx.ts')
const dbc = await import('../lib/dbc.ts')
const damm = await import('../lib/damm.ts')
const burn = await import('../lib/burn.ts')
const reg = await import('../lib/registry.ts')
const lookup = await import('../lib/lookup.ts')
const amount = await import('../lib/amount.ts')
const quoteAge = await import('../lib/quoteAge.ts')
const { describeTxError, describeBuildError } = await import('../lib/useTx.ts')
const { fakeRegistry, fakeToken } = await import('./fixtures/fake-registry.mts')
const { build: buildConfig, QUOTES: CONFIG_QUOTES } = await import('../scripts/build.mjs')

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const line = (c = '-', n = 92) => c.repeat(n)
let failures = 0, checks = 0
const t = (name: string, ok: boolean, note = '') => { checks++; if (!ok) failures++; console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name.padEnd(86)}${note}`) }
/** A source file without its comment lines: the few places where the code itself is read. */
const code = (rel: string) => String(readFileSync(join(root, rel), 'utf8')).split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
const text = (rel: string) => String(readFileSync(join(root, rel), 'utf8'))
/** A text key is in both languages when it stands twice in the dictionary file. */
const inBothLanguages = (key: string) => (text('lib/i18n.tsx').match(new RegExp(`^\\s+${key}:`, 'gm')) ?? []).length === 2
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
const kp = () => Keypair.generate().publicKey
const conn = connection as unknown as Record<string, unknown>
const cp = damm.cpAmm as unknown as Record<string, unknown>
const client = dbc.client as unknown as { state: Record<string, unknown>; pool: Record<string, unknown> }
const realNow = Date.now

console.log(line('=')); console.log('THE APP\'S TRANSACTIONS AND LISTS, AGAINST FAKES'); console.log(line('='))

// ------------------------------------------------------------------------------------------------
console.log(`\n1. THE LAST BUY OF A CURVE HAS A FIGURE\n${line()}`)
{
    // A curve completes only with a buy of what is left, to the raw unit: one unit more is refused, one less leaves a new
    // remainder. Both configs as `scripts/build.mjs` makes them,
    // a pool brought to 99% with the SDK's own arithmetic, then the app's quote asked for too much.
    const saved = { gai: conn.getAccountInfo, slot: conn.getSlot, bt: conn.getBlockTime, getPool: client.state.getPool }
    try {
        conn.getAccountInfo = async () => null
        conn.getSlot = async () => 1
        conn.getBlockTime = async () => Math.floor(realNow() / 1000)
        for (const key of ['SOL', 'USDC'] as const) {
            const dec = key === 'SOL' ? sdk.TokenDecimal.NINE : sdk.TokenDecimal.SIX
            const c = buildConfig({ ...CONFIG_QUOTES[key], dec })
            const config = {
                collectFeeMode: c.collectFeeMode, sqrtStartPrice: c.sqrtStartPrice, migrationQuoteThreshold: c.migrationQuoteThreshold, migrationSqrtPrice: c.curve.at(-1)!.sqrtPrice, curve: c.curve,
                enableFirstSwapWithMinFee: c.enableFirstSwapWithMinFee, quoteTokenFlag: 0, transferFeeFlag: 0, transferFeeBasisPoints: 0, tokenType: 0,
                poolFees: { baseFee: c.poolFees.baseFee, dynamicFee: { initialized: 0, binStep: 0, variableFeeControl: 0 } },
            } as unknown as import('../lib/dbc.ts').PoolConfig
            const point = new BN(Math.floor(realNow() / 1000))
            const threshold = new BN(c.migrationQuoteThreshold.toString())
            type Pool = { poolState: Record<string, unknown> & { quoteReserve: BN } }
            const sdkQuote = (pool: Pool, raw: BN) => sdk.swapQuote(pool as never, config as never, false, raw, 100, false, point, false)
            const accepted = (pool: Pool, raw: BN) => { try { sdkQuote(pool, raw); return true } catch { return false } }
            const after = (pool: Pool, raw: BN): Pool => { const r = sdkQuote(pool, raw); return { poolState: { ...pool.poolState, sqrtPrice: r.nextSqrtPrice, quoteReserve: pool.poolState.quoteReserve.add(r.actualInputAmount), hasSwap: 1 } } }
            const empty: Pool = { poolState: { sqrtPrice: c.sqrtStartPrice, quoteReserve: new BN(0), activationPoint: new BN(0), hasSwap: 0, volatilityTracker: { volatilityAccumulator: new BN(0) }, config: new PublicKey(QUOTES[key].config) } }
            const pool = after(empty, threshold.muln(99).divn(100).muln(10_000).divn(9_910))
            // the figure, found here without the app: the largest gross buy the SDK's arithmetic accepts
            let lo = new BN(0), hi = threshold.muln(3)
            while (hi.sub(lo).gtn(1)) { const mid = lo.add(hi).shrn(1); if (accepted(pool, mid)) lo = mid; else hi = mid }
            const largest = lo
            const unit = 10 ** QUOTES[key].decimals
            t(`${key}: at 99% the curve takes ${Number(largest.toString()) / unit} ${key} at most, one raw unit more is refused, and that buy completes the pool`,
                !largest.isZero() && accepted(pool, largest) && !accepted(pool, largest.addn(1)) && after(pool, largest).poolState.quoteReserve.gte(threshold) && !after(pool, largest.subn(1)).poolState.quoteReserve.gte(threshold), `${largest.toString()} raw`)

            const found = { address: kp(), pool, config, configAddress: new PublicKey(QUOTES[key].config), quote: QUOTES[key], row: { isMigrated: false } } as unknown as import('../lib/dbc.ts').FoundPool
            client.state.getPool = async () => pool
            dbc.forgetFeeAccounts()
            let err: unknown = null
            try { await dbc.quoteSwap({ found, amountInRaw: largest.muln(2), sell: false }) } catch (e) { err = e }
            const max = (err as { maxRaw?: BN | null } | null)?.maxRaw ?? null
            t(`${key}: the app's quote for twice that is refused as too large — and the refusal carries the figure, to the raw unit`,
                err instanceof Error && err.message === 'swapTooLargeBuy' && BN.isBN(max) && max.eq(largest), max ? `${max.toString()} raw` : `no figure (${err instanceof Error ? err.message : err})`)
            err = null
            try { await dbc.quoteSwap({ found, amountInRaw: largest.addn(1), sell: false }) } catch (e) { err = e }
            t(`${key}: one raw unit above the figure: refused, the same figure`, BN.isBN((err as { maxRaw?: BN } | null)?.maxRaw) && (err as { maxRaw: BN }).maxRaw.eq(largest))
            let quoted: Awaited<ReturnType<typeof dbc.quoteSwap>> | null = null
            try { quoted = await dbc.quoteSwap({ found, amountInRaw: largest, sell: false }) } catch { quoted = null }
            t(`${key}: the figure itself is quoted (it is the buy that completes the curve)`, quoted !== null && !quoted.amountOutRaw.isZero() && quoted.inputs.raw === largest.toString())
            const asText = amount.rawToText(largest, QUOTES[key].decimals)
            const back = asText ? amount.parseAmount(asText, QUOTES[key].decimals, amount.MAX_SOL) : null
            t(`${key}: the figure as the field takes it — every digit, no rounding — reads back to the same raw amount`, !!back && back.ok && back.raw.eq(largest) && !back.truncated, asText || 'no rawToText')
        }
    } finally {
        conn.getAccountInfo = saved.gai; conn.getSlot = saved.slot; conn.getBlockTime = saved.bt; client.state.getPool = saved.getPool
        dbc.forgetFeeAccounts()
    }
    t('whole amounts and trailing zeros: 1 SOL is "1", 1.5 USDC is "1.5", one lamport is "0.000000001"',
        amount.rawToText(new BN(1_000_000_000), 9) === '1' && amount.rawToText(new BN(1_500_000), 6) === '1.5' && amount.rawToText(new BN(1), 9) === '0.000000001' && amount.rawToText(new BN(0), 6) === '0')
    const box = code('components/BuySell.tsx')
    t('the trade box draws that refusal with the figure the curve has left, and under it a button that puts the same figure into the field',
        /\{quoteErr === 'swapTooLargeBuyLeft' && left \? t\(quoteErr, \{ max: rawToText\(left, q\.decimals\), unit: q\.symbol \}\) : t\(quoteErr\)\}/.test(box)
        && /<button className="ghost" data-testid="buy-what-is-left" onClick=\{\(\) => \{ setAmount\(rawToText\(left, q\.decimals\)\); setQuoteErr\(null\);/.test(box))
    t('the sentence with the figure and the button\'s label are in both languages', inBothLanguages('swapTooLargeBuyLeft') && inBothLanguages('swapBuyWhatIsLeft'))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n2. THE CHAIN'S OWN REFUSAL OF A BUY PAST THE CURVE'S END HAS ITS TEXT\n${line()}`)
{
    // the exact-in swap fails with 6033 (InsufficientLiquidity) when another buy took the room between the quote and the
    // landing: it reads as 6012 does
    const DBC = burn.DBC_PROGRAM.toBase58()
    const sim = describeTxError(new tx.TxError('simulationFailed', 'x', { code: 6033, program: DBC, instruction: 4 }))
    const landed = describeTxError(new tx.TxError('failed', 'x', { code: 6033, program: DBC, instruction: 4, signature: 'sig' }))
    t('code 6033 at the simulation: "too large for the curve"', sim.key === 'swapTooLargeBuy', sim.key)
    t('code 6033 landed: the same sentence, with the signature', landed.key === 'swapTooLargeBuy' && landed.signature === 'sig', landed.key)
    t('6012 keeps its text, and an unnamed code its number', describeTxError(new tx.TxError('simulationFailed', 'x', { code: 6012, program: DBC })).key === 'swapTooLargeBuy'
        && describeTxError(new tx.TxError('simulationFailed', 'x', { code: 6040, program: DBC })).key === 'txProgramRefused')
}

// ------------------------------------------------------------------------------------------------
console.log(`\n3. A TRADE IN A GRADUATED POOL IS BUILT WITHOUT A SEARCH\n${line()}`)
{
    // A trade in a graduated pool takes the migration's position from the registry's row — one row of the cold page — and
    // waits for the search of the pool's history no longer than MIGRATION_WAIT_MS. Five thousand tokens in the chunk; three
    // of them graduated.
    const N = 5_000
    const q = QUOTES.SOL
    const configSol = new PublicKey(q.config)
    const tokens = Array.from({ length: N }, (_, i) => fakeToken(i))
    const fake = fakeRegistry(tokens)
    const a = burn.burnAddresses()!
    const coldAddress = reg.registryPageAddress(configSol, 0)!
    const markerOf = (index: number) => { const mk = Buffer.alloc(reg.MARKER_LEN); reg.MARKER_DISCRIMINATOR.copy(mk, 0); mk.writeUInt32LE(index, 8); mk.writeUInt16LE(0, 12); mk[14] = 255; return mk }
    const graduated = (index: number, rowPosition: PublicKey | null) => {
        const tok = tokens[index]
        fake.accounts.set(reg.markerAddress(tok.pool)!.toBase58(), { owner: reg.registryProgram()!, data: markerOf(index) })
        if (rowPosition) {
            const page = fake.accounts.get(coldAddress.toBase58())!.data
            const o = reg.PAGE_HEADER_LEN + index * reg.COLD_ENTRY_LEN
            rowPosition.toBuffer().copy(page, o + 40); new BN(1_000).toArrayLike(Buffer, 'le', 16).copy(page, o + 72)
        }
        const poolState = { baseMint: tok.mint, config: configSol, creator: kp(), sqrtPrice: new BN('4295048016'), quoteReserve: new BN(1), isMigrated: 1, activationPoint: new BN(tok.activation), metrics: { totalTradingQuoteFee: new BN(5) } }
        const pool = { poolState } as unknown as import('../lib/dbc.ts').VirtualPool
        const found = { address: tok.pool, pool, config: { tokenType: 0 }, configAddress: configSol, quote: q, row: { isMigrated: true } } as unknown as import('../lib/dbc.ts').FoundPool
        const dp = { address: reg.dammPoolAddress(tok.mint, q.mint), state: { tokenAMint: tok.mint, tokenBMint: q.mint, tokenAFlag: 0, tokenBFlag: 0 }, aIsBase: true } as unknown as import('../lib/damm.ts').DammPool
        return { found, dp }
    }
    const nftMint = kp()
    const rowPosition = kp(), migrationPosition = kp()
    const withRow = graduated(2_500, rowPosition), bareA = graduated(2_501, null), bareB = graduated(2_502, null), bareC = graduated(2_503, null), bareD = graduated(2_504, null)
    const strayPosition = kp(), stray = graduated(2_505, strayPosition)   // its row names a position that is no position of its pool
    const bareE = graduated(2_506, null)

    // the pool's history, per DAMM pool: what `getSignaturesForAddress` lists and what `getTransaction` answers
    const listOf = new Map([withRow, bareA, bareB, bareC, bareD, bareE, stray].map(x => [damm.migrationAnchorOf(x.dp)?.toBase58() ?? '', x.dp.address.toBase58()]))
    const history = new Map<string, { sigs: string[]; tx: (sig: string) => Promise<unknown> }>()
    const asked = { signatures: new Map<string, number>(), transactions: 0 }
    let gate: Promise<void> = Promise.resolve(), open = () => undefined as void
    const shut = () => { gate = new Promise<void>(r => { open = r }) }
    const junk = Array.from({ length: 300 }, (_, i) => `junk${i}`)
    const saved = { gai: conn.getAccountInfo, gmai: conn.getMultipleAccountsInfo, gs: conn.getSignaturesForAddress, gt: conn.getTransaction, swap: cp.swap, fps: cp.fetchPositionState }
    const tradeIx = new TransactionInstruction({ programId: burn.DAMM_V2_PROGRAM, keys: [], data: Buffer.from([2]) })
    const owner = kp()
    const trade = (x: { found: import('../lib/dbc.ts').FoundPool; dp: import('../lib/damm.ts').DammPool }) =>
        damm.dammSwapIxs({ found: x.found, damm: x.dp, owner, amountInRaw: new BN(1_000_000_000), sell: false, minimumAmountOut: new BN(1), referral: null })
    const hung: unique symbol = Symbol('hung')
    const within = async <T,>(p: Promise<T>, ms: number): Promise<T | typeof hung> => (await Promise.race([p, sleep(ms).then((): typeof hung => hung)])) as T | typeof hung
    const claims = (b: import('../lib/dbc.ts').RideAlong) => b.optional.filter(o => o.kind === 'lpClaim').map(o => b.instructions[o.index]).filter(ix => ix.programId.equals(a.program))
    // the creation of the vault's account for a token: an associated-account instruction whose owner is the vault and whose mint the token
    const createsVaultAccount = (ix: TransactionInstruction, mint: PublicKey) => !ix.programId.equals(a.program) && !!ix.keys[2]?.pubkey.equals(a.vaultAuthority) && !!ix.keys[3]?.pubkey.equals(mint)
    const positionsAsked: string[] = []
    const recordsPosition = (b: import('../lib/dbc.ts').RideAlong, position: PublicKey) => b.instructions.some(ix => ix.programId.equals(reg.registryProgram()!) && ix.keys.some(k => k.pubkey.equals(position)))
    try {
        conn.getAccountInfo = fake.conn.getAccountInfo; conn.getMultipleAccountsInfo = fake.conn.getMultipleAccountsInfo
        conn.getSignaturesForAddress = async (address: PublicKey, o: { limit: number; before?: string }) => {
            const key = listOf.get(address.toBase58()) ?? address.toBase58()
            asked.signatures.set(key, (asked.signatures.get(key) ?? 0) + 1)
            const sigs = history.get(key)?.sigs ?? []
            const start = o.before ? sigs.indexOf(o.before) + 1 : 0
            return sigs.slice(start, start + o.limit).map(signature => ({ signature, err: null }))
        }
        conn.getTransaction = async (sig: string) => { asked.transactions++; await gate; for (const h of history.values()) if (h.sigs.includes(sig)) return h.tx(sig); return null }
        cp.swap = async () => ({ instructions: [tradeIx] })
        cp.fetchPositionState = async (k: PublicKey) => {
            positionsAsked.push(k.toBase58())
            const of = k.equals(rowPosition) ? withRow : k.equals(migrationPosition) ? bareD : null
            if (!of) throw new Error('no such position')
            return { pool: of.dp.address, nftMint, permanentLockedLiquidity: new BN(5_000) }
        }
        dbc.forgetFeeAccounts(); dbc.forgetVaultAccounts()

        // (a) the registry's row names the position, and the search of the history does not answer: the build waits for it a
        //     bounded time, once, and carries the row's claim
        const waitMs = damm.MIGRATION_WAIT_MS
        history.set(withRow.dp.address.toBase58(), { sigs: junk, tx: async () => null })
        shut()
        fake.reset(); asked.transactions = 0
        const started = realNow()
        const first = await within(trade(withRow), waitMs + 3_000)
        const tookA = realNow() - started
        t(`the row names our position and the search of the history does not answer: the trade is built after ${waitMs / 1000} s at most`, first !== hung && tookA >= waitMs - 250, first === hung ? `still building after ${waitMs + 3_000} ms (it waits for the search)` : `${tookA} ms`)
        const built = first === hung ? null : first
        t('… and it carries the claim of the row\'s position', !!built && claims(built).length === 1 && claims(built)[0].keys.some(k => k.pubkey.equals(rowPosition)), built ? `${claims(built).length} claim(s)` : '')
        const lp = built ? built.optional.filter(o => o.kind === 'lpClaim') : []
        t('… and in front of it the creation of the vault\'s account for the token, there for that claim alone (`onlyFor` it)',
            !!built && lp.length === 2 && createsVaultAccount(built.instructions[lp[0].index], tokens[2_500].mint) && lp[0].onlyFor === lp[1].index && lp[1].index === lp[0].index + 1 && built.instructions[lp[1].index] === claims(built)[0],
            lp.map(o => `${o.index}${o.onlyFor === undefined ? '' : ` only for ${o.onlyFor}`}`).join(', '))
        const bytesA = fake.stats.bytes
        t('the registry gave its marker, its index and 88 bytes of the page for it — one row', first !== hung && bytesA === reg.MARKER_LEN + reg.INDEX_LEN + reg.COLD_ENTRY_LEN && fake.stats.asked.get(coldAddress.toBase58()) === 1, `${bytesA} bytes of account data, the page asked ${fake.stats.asked.get(coldAddress.toBase58()) ?? 0} time(s)`)
        t('the pool\'s place in the registry was asked for once', first !== hung && fake.stats.asked.get(reg.markerAddress(withRow.found.address)!.toBase58()) === 1, `${fake.stats.asked.get(reg.markerAddress(withRow.found.address)!.toBase58()) ?? 0} time(s)`)
        const tAgain = realNow()
        const again = await within(trade(withRow), 2_000)
        t('… and the next trade of that pool is built at once, with the row\'s claim: the wait was for once', again !== hung && realNow() - tAgain < 1_000 && claims(again as import('../lib/dbc.ts').RideAlong).length === 1, again === hung ? 'still building after 2 s' : `${realNow() - tAgain} ms`)
        open(); await sleep(50)

        // (b) the row names nothing and the search is slow: the same bounded wait, once, then the trade goes without a claim
        history.set(bareA.dp.address.toBase58(), { sigs: junk, tx: async () => null })
        shut()
        const t0 = realNow()
        const second = await within(trade(bareA), waitMs + 3_000)
        const tookB = realNow() - t0
        t(`the row names nothing: the build waits for the search ${waitMs / 1000} s at most, then goes without the claim`, second !== hung && tookB >= waitMs - 250 && claims(second as import('../lib/dbc.ts').RideAlong).length === 0, second === hung ? `still building after ${waitMs + 3_000} ms` : `${tookB} ms`)
        const t1 = realNow()
        const third = await within(trade(bareA), 2_000)
        t('… and the next trade of that pool does not wait a second time for the same search', third !== hung && realNow() - t1 < 1_000, third === hung ? 'still building after 2 s' : `${realNow() - t1} ms`)
        open(); await sleep(50)

        // (c) a search that read forty candidates and found no migration is not made again in this session — when every
        //     list that can be had was read: the endpoint that keeps history answered, and holds nothing of the address.
        //     One that had five signatures to look at (a young pool, a lagging endpoint) is made again after the retry
        //     time, and so is one made while that endpoint RESTED: its list was not among what was read.
        const VIBE = 'public.rpc.solanavibestation.com', vibe = rpc.healthOf('vibestation'), vibeWas = { state: vibe.state, restUntil: vibe.restUntil }
        rpcScript.set(VIBE, r => r.method === 'getSignaturesForAddress' ? [] : null)
        Object.assign(vibe, { state: 'ok', restUntil: 0 })
        rpc.setOneAtATimeGapMs(0)   // forty questions to that endpoint: its pause of a second between two is tried in endpoints.test
        history.set(bareB.dp.address.toBase58(), { sigs: junk, tx: async () => null })
        history.set(bareC.dp.address.toBase58(), { sigs: junk.slice(0, 5), tx: async () => null })
        history.set(bareE.dp.address.toBase58(), { sigs: junk, tx: async () => null })
        await within(trade(bareB), 8_000); await within(trade(bareC), 8_000); await sleep(50)
        const askedVibe = rpcCalls.filter(c => c.host === VIBE && c.method === 'getSignaturesForAddress').length
        Object.assign(vibe, { state: 'down', restUntil: realNow() + 10 * damm.MIGRATION_RETRY_MS })
        await within(trade(bareE), 8_000); await sleep(50)
        Date.now = () => realNow() + damm.MIGRATION_RETRY_MS + 1_000
        await within(trade(bareB), 8_000); await within(trade(bareC), 8_000); await within(trade(bareE), 8_000); await sleep(50)
        Date.now = realNow
        rpcScript.delete(VIBE); Object.assign(vibe, vibeWas); rpc.setOneAtATimeGapMs(rpc.ONE_AT_A_TIME_GAP_MS)
        const searchesB = asked.signatures.get(bareB.dp.address.toBase58()) ?? 0, searchesC = asked.signatures.get(bareC.dp.address.toBase58()) ?? 0, searchesE = asked.signatures.get(bareE.dp.address.toBase58()) ?? 0
        t('forty candidates read and no migration among them, the endpoint that keeps history asked and holding nothing of it: remembered, the next trade a minute later does not search again', searchesB === 1 && askedVibe >= 1, `${searchesB} search(es), that endpoint asked ${askedVibe} time(s)`)
        t('five signatures and no migration among them (a young pool, a lagging endpoint): asked again after the retry time', searchesC === 2, `${searchesC} search(es)`)
        t('forty candidates read while the endpoint that keeps history RESTED: its list was not among what was read — not remembered for the session, asked again after the retry time', searchesE === 2, `${searchesE} search(es)`)

        // (d) the row names nothing and the search answers: the claim of the migration's position rides, and `record_position` with it
        const payer = kp()
        const MIGRATE = Buffer.from([156, 169, 230, 103, 53, 228, 80, 64])
        const nftAccount = derivePositionNftAccount(nftMint)
        const migrate = new TransactionInstruction({
            programId: burn.DBC_PROGRAM,
            keys: [kp(), kp(), kp(), kp(), bareD.dp.address, migrationPosition, nftAccount, nftMint, burn.DAMM_V2_PROGRAM].map(k => ({ pubkey: k, isSigner: false, isWritable: false })),
            data: Buffer.concat([MIGRATE, Buffer.alloc(4)]),
        })
        const message = new TransactionMessage({ payerKey: payer, recentBlockhash: kp().toBase58(), instructions: [migrate] }).compileToLegacyMessage()
        history.set(bareD.dp.address.toBase58(), { sigs: ['trade2', 'trade1', 'migration'], tx: async sig => sig === 'migration' ? { transaction: { message }, meta: { loadedAddresses: undefined, innerInstructions: [], err: null } } : null })
        const positionData = Buffer.alloc(reg.DAMM_POSITION_MIN_LEN); reg.DAMM_POSITION_DISCRIMINATOR.copy(positionData, 0); bareD.dp.address.toBuffer().copy(positionData, reg.DAMM_POSITION_POOL_OFFSET); nftMint.toBuffer().copy(positionData, reg.DAMM_POSITION_NFT_MINT_OFFSET)
        fake.accounts.set(migrationPosition.toBase58(), { owner: burn.DAMM_V2_PROGRAM, data: positionData })
        const nftData = Buffer.alloc(165); nftMint.toBuffer().copy(nftData, 0); a.claimer.toBuffer().copy(nftData, 32); nftData.writeBigUInt64LE(1n, 64)
        fake.accounts.set(nftAccount.toBase58(), { owner: burn.TOKEN_2022_PROGRAM, data: nftData })
        const fourth = await within(trade(bareD), 8_000)
        const b4 = fourth === hung ? null : fourth
        t('the row names nothing and the search finds the migration: its position is claimed and written into the row by this trade',
            !!b4 && claims(b4).length === 1 && claims(b4)[0].keys.some(k => k.pubkey.equals(migrationPosition)) && recordsPosition(b4, migrationPosition), b4 ? `${claims(b4).length} claim(s), record_position ${recordsPosition(b4, migrationPosition) ? 'rides' : 'does NOT ride'}` : 'still building after 8 s')

        // (e) the row names a position that is not the pool's: no claim is built, and the creation that stood for it is taken out again
        const fifth = await within(trade(stray), 8_000)
        t('a row whose position is not the pool\'s: the position is looked at, no claim rides — and neither does the creation of the vault\'s account, so the trader pays no rent for nothing',
            fifth !== hung && positionsAsked.includes(strayPosition.toBase58()) && fifth.optional.every(o => o.kind !== 'lpClaim') && !fifth.instructions.some(ix => createsVaultAccount(ix, tokens[2_505].mint)),
            fifth === hung ? 'still building after 8 s' : `${fifth.optional.filter(o => o.kind === 'lpClaim').length} rider(s) of the kind`)

        // (f) the token page starts the search when it loads, so a trade seconds later finds it done
        const page = code('components/TokenDetail.tsx')
        t('the token page starts the search with the pool it has just read: `warmMigrationLookup(pool)` beside `setDamm(pool)`', /if \(pool\) \{ setDamm\(pool\); warmMigrationLookup\(pool\) \}/.test(page))
    } finally {
        open()
        Date.now = realNow
        conn.getAccountInfo = saved.gai; conn.getMultipleAccountsInfo = saved.gmai; conn.getSignaturesForAddress = saved.gs; conn.getTransaction = saved.gt
        cp.swap = saved.swap; cp.fetchPositionState = saved.fps
        dbc.forgetFeeAccounts(); dbc.forgetVaultAccounts()
    }
}

// ------------------------------------------------------------------------------------------------
console.log(`\n4. A QUOTE IS LOOKED AT AGAIN WHEN THE BUILD HAS RETURNED\n${line()}`)
{
    // "a quote is fifteen seconds old at most" held at the click; the build behind it reads the chain for seconds, and
    // the minimum the trade carries is the quote's
    const made = { instructions: [] as TransactionInstruction[] }
    const slow = async () => { await sleep(60); return made }
    const takenAt = realNow() - (quoteAge.QUOTE_MAX_AGE_MS - 20)   // fresh at the click, old 60 ms later
    let err: unknown = null, got: unknown = null
    try { got = await quoteAge.builtWhileFresh(slow, () => quoteAge.quoteFresh(takenAt, Date.now())) } catch (e) { err = e }
    t('a quote that turned fifteen seconds old while the transaction was built: nothing is handed on to be signed', got === null && err instanceof Error && err.message === 'quoteStale', err instanceof Error ? err.message : 'the old quote would be sent')
    err = null; got = null
    try { got = await quoteAge.builtWhileFresh(slow, () => quoteAge.quoteFresh(realNow(), Date.now())) } catch (e) { err = e }
    t('a quote still fresh when the build returns goes on as built', got === made && err === null)
    t('it is reported as what it is — nothing was sent, ask for a new price — in both languages', describeBuildError(new Error('quoteStale')).key === 'quoteStale' && inBothLanguages('quoteStale'), describeBuildError(new Error('quoteStale')).key)
    const box = code('components/BuySell.tsx'), swap = code('components/NippinSwap.tsx')
    t('the trade box and the NIPPIN swap both build under that check', /build: \(\) => builtWhileFresh\(/.test(box) && /build: \(\) => builtWhileFresh\(/.test(swap))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n5. A LAUNCH AND A FIRST TRADE READ EIGHTY BYTES OF THE REGISTRY'S PAGE\n${line()}`)
{
    // `poolRegistration` — asked by every launch and by every first trade of a token — reads the marker, the index and
    // the header of the current cold page: eighty bytes of the page, however many tokens it holds
    const configSol = new PublicKey(QUOTES.SOL.config)
    for (const [n, capacity, full] of [[5_000, undefined, false], [200, 200, true]] as const) {
        const fake = fakeRegistry(Array.from({ length: n }, (_, i) => fakeToken(i)), capacity ? { capacity } : {})
        const r = await reg.poolRegistration(kp(), configSol, fake.conn)
        t(`${n} tokens in the chunk${full ? ' (it is full)' : ''}: a pool the registry does not know costs the marker, the index and the page's header`,
            !!r && r.kind === 'unregistered' && r.currentChunk === 0 && r.chunkFull === full && fake.stats.bytes <= reg.INDEX_LEN + reg.PAGE_HEADER_LEN, `${fake.stats.bytes} bytes of account data [${fake.stats.log.join(' ')}]`)
    }
    // the row of one registered pool, as the owner's script and the rehearsal read it
    const tokens = Array.from({ length: 5_000 }, (_, i) => fakeToken(i))
    const fake = fakeRegistry(tokens)
    const index = 4_321, position = kp()
    const mk = Buffer.alloc(reg.MARKER_LEN); reg.MARKER_DISCRIMINATOR.copy(mk, 0); mk.writeUInt32LE(index, 8); mk.writeUInt16LE(0, 12); mk[14] = 255
    fake.accounts.set(reg.markerAddress(tokens[index].pool)!.toBase58(), { owner: reg.registryProgram()!, data: mk })
    const page = fake.accounts.get(reg.registryPageAddress(configSol, 0)!.toBase58())!.data
    const o = reg.PAGE_HEADER_LEN + index * reg.COLD_ENTRY_LEN
    position.toBuffer().copy(page, o + 40); new BN('340282366920938463463374607431768211455').toArrayLike(Buffer, 'le', 16).copy(page, o + 72)
    const row = await damm.registryRowPosition({ address: tokens[index].pool, configAddress: configSol } as never, fake.conn)
    t('the row of a registered pool: its position and its locked liquidity (a full u128), from 88 bytes of the page',
        !!row && !!row.position && row.position.equals(position) && row.locked.toString() === '340282366920938463463374607431768211455' && fake.stats.bytes <= reg.MARKER_LEN + reg.INDEX_LEN + reg.COLD_ENTRY_LEN, `${fake.stats.bytes} bytes of account data [${fake.stats.log.join(' ')}]`)
    // a node that has the marker and not yet the row answers a shorter slice: no row, not a row of zeros
    fake.accounts.set(reg.registryPageAddress(configSol, 0)!.toBase58(), { owner: reg.registryProgram()!, data: page.subarray(0, o + 40) })
    const short = await damm.registryRowPosition({ address: tokens[index].pool, configAddress: configSol } as never, fake.conn)
    t('a page that ends inside the row asked for: no row', short === null)
}

// ------------------------------------------------------------------------------------------------
console.log(`\n6. THE APP'S OWN SEND GOES OUT AGAIN UNTIL THE VERDICT\n${line()}`)
{
    const BLOCKHASH = { blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N', lastValidBlockHeight: 1_000 }
    const payer = Keypair.generate()
    const pid = new PublicKey('8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z')
    const sent: { bytes: string; options: Record<string, unknown> }[] = []
    const endpoint = { getLatestBlockhash: async () => BLOCKHASH, simulateTransaction: async () => ({ value: { err: null, logs: [], unitsConsumed: 1000 } }), sendRawTransaction: async (b: Uint8Array, o?: Record<string, unknown>) => { sent.push({ bytes: Buffer.from(b).toString('base64'), options: o ?? {} }); return 'x' } } as unknown as Connection
    const built = await tx.buildTx({ payer: payer.publicKey, instructions: [new TransactionInstruction({ programId: pid, keys: [], data: Buffer.from([1]) })], conn: endpoint, lookupTables: [] })
    const signOnly = { publicKey: payer.publicKey, signTransaction: async <T extends VersionedTransaction>(v: T) => { v.sign([payer]); return v } }
    const sigBytes = new Uint8Array(64).fill(7)
    const sendsItself = {
        publicKey: payer.publicKey, standard: true,
        wallet: { accounts: [{ address: payer.publicKey.toBase58(), chains: ['solana:mainnet'], features: ['solana:signAndSendTransaction'] }], features: { 'solana:signAndSendTransaction': { signAndSendTransaction: async () => [{ signature: sigBytes }] } } },
    }
    type Sent = Awaited<ReturnType<typeof tx.sendViaWalletDetailed>> & { resend?: () => Promise<unknown> }
    const own = await tx.sendViaWalletDetailed(signOnly as never, built, endpoint) as Sent
    t('a wallet that only signs: the app sends, once, and hands back the way to send the same bytes again', own.route === 'endpoint' && sent.length === 1 && typeof own.resend === 'function')
    await own.resend?.(); await own.resend?.()
    t('sent again: the SAME signed bytes and no retries asked of the node (the app repeats, not the node) — the first send with the node\'s preflight, the repeats without it',
        sent.length === 3 && sent.every(s => s.bytes === sent[0].bytes && s.options.maxRetries === 0) && sent.map(s => s.options.skipPreflight).join(',') === 'false,true,true', `${sent.length} send(s): skipPreflight ${sent.map(s => s.options.skipPreflight).join(',')}`)
    const deaf = { ...endpoint, sendRawTransaction: async () => { sent.push({ bytes: '', options: {} }); throw new Error('fetch failed') } } as unknown as Connection
    const lost = await tx.sendViaWalletDetailed(signOnly as never, built, deaf) as Sent
    let threw = false
    try { await lost.resend?.() } catch { threw = true }
    t('a send nobody acknowledged can be sent again too — and a repeat that fails throws nothing', lost.route === 'unacknowledged' && typeof lost.resend === 'function' && !threw)
    const theirs = await tx.sendViaWalletDetailed(sendsItself as never, built, endpoint) as Sent
    t('a wallet that broadcasts itself: the app never held the bytes and repeats nothing', theirs.route === 'wallet' && theirs.resend === undefined)
    sent.length = 0; jitoSeen.length = 0; jitoTakes = true
    const viaJito = await tx.sendViaWalletDetailed(signOnly as never, built, endpoint, { jito: true }) as Sent
    t('Jito took it: nothing is repeated through the public endpoints (the bytes stay out of the public mempool)', viaJito.route === 'jito' && viaJito.resend === undefined && sent.length === 0 && jitoSeen.length === 1)
    jitoTakes = false
    const fellBack = await tx.sendViaWalletDetailed(signOnly as never, built, endpoint, { jito: true }) as Sent
    t('Jito did not take it and the endpoint did: repeated like any send of the app\'s own', fellBack.route === 'jito-fallback' && typeof fellBack.resend === 'function')

    // the confirmation's loop: when it repeats, and when it stops
    type Status = { slot: number; err: unknown; confirmationStatus: string } | null
    const poller = (statusAt: (poll: number) => Status, validUntil = Infinity) => {
        let polls = 0
        return {
            polls: () => polls,
            conn: {
                getSignatureStatuses: async () => ({ value: [statusAt(polls++)] }),
                isBlockhashValid: async () => ({ value: polls < validUntil }),
                getBlockHeight: async () => 1,
            } as unknown as Connection,
        }
    }
    const confirm = (p: ReturnType<typeof poller>, resend: () => Promise<unknown>, extra: Record<string, unknown> = {}) =>
        tx.confirmSignature('sig', 1_000, { conn: p.conn, witnesses: [p.conn, p.conn], intervalMs: 10, blockhash: BLOCKHASH.blockhash, resend, resendEveryMs: 30, ...extra } as never)
    {
        const at: number[] = []
        const p = poller(n => n < 14 ? null : { slot: 9, err: null, confirmationStatus: 'confirmed' })
        const begun = realNow()
        const r = await confirm(p, async () => { at.push(realNow()) })
        const atConfirm = at.length; await sleep(120)
        const gaps = at.map((x, i) => x - (i ? at[i - 1] : begun))
        t('unknown to the endpoint for a while, then confirmed: sent again meanwhile — never sooner than the pause asked for — and not once after the verdict', r.slot === 9 && atConfirm >= 2 && gaps.every(g => g >= 25) && at.length === atConfirm, `${atConfirm} repeat(s) before the verdict (gaps ${gaps.join(', ')} ms at a pause of 30), ${at.length - atConfirm} after`)
    }
    {
        let repeats = 0
        const p = poller(n => n < 12 ? { slot: 9, err: null, confirmationStatus: 'processed' } : { slot: 9, err: null, confirmationStatus: 'confirmed' })
        await confirm(p, async () => { repeats++ })
        t('the endpoint has it in a block ("processed"): nothing is sent again while that is so', repeats === 0, `${repeats} repeat(s)`)
    }
    {
        let repeats = 0, err: unknown = null
        const p = poller(() => null, 5)
        try { await confirm(p, async () => { repeats++ }) } catch (e) { err = e }
        const atExpiry = repeats; await sleep(120)
        t('never seen and the blockhash past on both endpoints: "expired", and nothing is sent after that', err instanceof tx.TxError && err.kind === 'expired' && repeats === atExpiry, `${atExpiry} repeat(s) before, ${repeats - atExpiry} after`)
    }
    {
        let calls = 0
        const p = poller(n => n < 14 ? null : { slot: 3, err: null, confirmationStatus: 'finalized' })
        const r = await confirm(p, async () => { calls++; if (calls === 1) throw new Error('fetch failed'); return new Promise(() => undefined) })
        t('a repeat that fails, then one that never answers: the wait goes on to its verdict, and no second repeat starts while one is out', r.slot === 3 && calls === 2, `${calls} call(s)`)
    }
    {
        const p = poller(n => n < 6 ? null : { slot: 4, err: null, confirmationStatus: 'confirmed' })
        const r = await tx.confirmSignature('sig', 1_000, { conn: p.conn, witnesses: [p.conn, p.conn], intervalMs: 10, blockhash: BLOCKHASH.blockhash })
        t('without a way to repeat (the wallet sent): the wait goes on to its verdict', r.slot === 4)
    }
    const src = code('lib/tx.ts')
    t('`runTx` hands the repeat to the confirmation, and the pause between two repeats is a few seconds',
        /confirmSignature\(signature, built\.lastValidBlockHeight, \{ onStatus: opts\.onStatus, blockhash: built\.blockhash, resend \}\)/.test(src)
        && tx.RESEND_EVERY_MS >= 2_000 && tx.RESEND_EVERY_MS <= 10_000, String(tx.RESEND_EVERY_MS))
    {
        const expired = [...text('lib/i18n.tsx').matchAll(/^\s+txExpired: '((?:[^'\\]|\\.)*)',$/gm)].map(m => m[1])
        t('"expired" says no second transaction was sent, in both languages',
            expired.length === 2 && /No second transaction was sent/.test(expired[0]) && /没有发送第二笔交易/.test(expired[1]), expired.map(s => s.slice(0, 40)).join(' | '))
    }
}

// ------------------------------------------------------------------------------------------------
console.log(`\n7. A LAUNCH TRIED AGAIN IS THE SAME TOKEN AND THE SAME FILES\n${line()}`)
{
    const memoLib = await import('../lib/launchMemo.ts')
    const shows = (id: string) => ({ uri: `https://arweave.net/${id}`, instantUrl: `https://instant.example/${id}` })
    {
        const memo = new memoLib.LaunchMemo()
        let uploads = 0
        const upload = (id: string) => async () => { uploads++; return { ok: true as const, url: `https://arweave.net/${id}` } }
        const picture = new Uint8Array([1, 2, 3, 4]), banner = new Uint8Array([9, 9, 9])
        // click 1: three files; the wallet then declines the launch
        const p1 = await memo.file('image', picture, 'image/webp', upload('P1'))
        memo.payments(['T1'], { txId: 'T1', lamports: 700 })   // click 1's uploader: the wallet signed transfer T1, and it was credited
        const b1 = await memo.file('banner', banner, 'image/webp', upload('B1'))
        const m1 = await memo.file('meta', '{"name":"x"}', 'application/json', upload('M1'))
        const mint1 = memo.mintFor('creator|x|X|https://arweave.net/M1|SOL', shows('M1'))
        // click 2, nothing changed
        const p2 = await memo.file('image', picture.slice(), 'image/webp', upload('P2'))
        const b2 = await memo.file('banner', banner.slice(), 'image/webp', upload('B2'))
        const m2 = await memo.file('meta', '{"name":"x"}', 'application/json', upload('M2'))
        const mint2 = memo.mintFor('creator|x|X|https://arweave.net/M1|SOL', shows('M1'))
        t('a second click on an unchanged form uploads nothing: the three files of the first click are used', uploads === 3 && p2.url === p1.url && b2.url === b1.url && m2.url === m1.url, `${uploads} upload(s) for two clicks`)
        t('… and signs with the same mint key: the second transaction creates the same token or nothing', mint2.publicKey.equals(mint1.publicKey) && Buffer.from(mint2.secretKey).equals(Buffer.from(mint1.secretKey)))
        memo.payments([], { txId: 'T1', lamports: 700 })   // click 2's uploader stood on the same credited transfer and signed nothing
        t('what the wallet paid is counted once, whichever click uploads on it', memo.paid() === 700, `${memo.paid()} lamports`)
        {
            const m = new memoLib.LaunchMemo()
            m.payments(['T2'], { txId: 'T2', lamports: 900 })
            t('a payment that was credited counts although no file went up after it', m.paid() === 900, `${m.paid()} lamports`)
            m.payments([], { txId: 'T0', lamports: 5_000 })
            t('a credit an earlier page or another wallet paid for is not this form\'s payment', m.paid() === 900, `${m.paid()} lamports`)
            m.payments(['T3'], null)
            t('a transfer that was signed and never credited is not counted as paid', m.paid() === 900)
            m.payments([], { txId: 'T3', lamports: 100 })
            t('… until a later click finds it credited: then it is', m.paid() === 1_000, `${m.paid()} lamports`)
        }
        // the picture is changed: it alone is uploaded again; the document names another picture, so it is another document
        const p3 = await memo.file('image', new Uint8Array([1, 2, 3, 5]), 'image/webp', upload('P3'))
        const b3 = await memo.file('banner', banner, 'image/webp', upload('B3'))
        t('a changed picture is uploaded; the banner that did not change is not', uploads === 4 && p3.url === 'https://arweave.net/P3' && b3.url === b1.url, `${uploads} upload(s)`)
        const same = await memo.file('image', new Uint8Array([1, 2, 3, 5]), 'image/png', upload('P4'))
        t('the same bytes under another type are another file', uploads === 5 && same.url === 'https://arweave.net/P4')
        t('another name, another document, another quote or another wallet is another mint', !memo.mintFor('creator|y|X|https://arweave.net/M1|SOL', shows('M1')).publicKey.equals(mint1.publicKey) && !memo.mintFor('creator|x|X|https://arweave.net/M1|USDC', shows('M1')).publicKey.equals(mint1.publicKey))
        const none = memo.attempted().length
        memo.sent('creator|x|X|https://arweave.net/M1|USDC', null)       // the wallet declined that one: nothing left the app
        memo.sent('creator|x|X|https://arweave.net/M1|SOL', 'sig1', { blockhash: 'H1', lastValidBlockHeight: 77 })
        memo.sent('no such launch', 'sig?')
        const attempted = memo.attempted()
        t('the form\'s earlier launches are the keys a transaction was begun with — not a key that was made and never used — in the order the keys were made, each with what its launch shows and what its run left behind',
            none === 0 && attempted.length === 2 && attempted[0].mint.equals(mint1.publicKey) && attempted[0].id === 'creator|x|X|https://arweave.net/M1|SOL' && attempted[0].shows.uri === 'https://arweave.net/M1'
            && attempted[0].shows.instantUrl === 'https://instant.example/M1' && attempted[0].signature === 'sig1' && JSON.stringify(attempted[0].out) === '[{"blockhash":"H1","lastValidBlockHeight":77}]'
            && attempted[1].id === 'creator|x|X|https://arweave.net/M1|USDC' && attempted[1].signature === null && attempted[1].out.length === 0, `${none} → ${attempted.length} key(s)`)
        {
            // the transaction a key's token was created by — the link of a launch found to have landed — where that can be told
            const L = 'creator|l|L|https://arweave.net/ML|SOL'
            /** One key and its runs, each with the signature it left (or none) and whether its transaction could still land when it ended: `landedBy/signature`. */
            const by = (runs: [string | null, boolean][]) => {
                const m = new memoLib.LaunchMemo(); m.mintFor(L, shows('ML'))
                runs.forEach(([signature, couldLand], n) => m.sent(L, signature, couldLand ? { blockhash: `H${n}`, lastValidBlockHeight: 77 + n } : null))
                const a = m.attempted()[0]
                return `${a.landedBy}/${a.signature}`
            }
            const told = [
                by([['S1', true]]),                    // one transaction that could still land
                by([['S1', true], ['S2', false]]),     // …and a second run whose transaction landed and failed: the token is the first one's
                by([['S0', false], ['S1', true]]),     // a run whose transaction landed and failed, then one that could still land
                by([['S1', true], [null, false]]),     // …and a click the wallet declined
                by([['S1', true], ['S1', true]]),      // the same transaction on its way twice
            ]
            t('the transaction a key\'s token was created by can be told where ONE transaction of the key alone could still land when its run ended, and its signature is known: a run before or after it whose transaction landed and failed, a click the wallet declined and the same transaction a second time change nothing — and the key\'s last signature stays what it was',
                told.join(' ') === 'S1/S1 S1/S2 S1/S1 S1/S1 S1/S1', told.join(' '))
            const untold = [
                by([['S1', true], ['S2', true]]),      // two that could still land
                by([[null, true]]),                    // one that could still land, its signature not known (a wallet that sends by itself)
                by([[null, true], ['S2', true]]),
                by([['S1', true], [null, true]]),
                by([['S1', false]]),                   // none that could: its transaction landed and failed
                by([[null, false]]),
            ]
            t('…and cannot be told where two of them could still land, where one of them left no signature, or where none could: no transaction is named then',
                untold.join(' ') === 'null/S2 null/null null/S2 null/S1 null/S1 null/null', untold.join(' '))
        }
        // the form's first click, and every click after one has reached its transaction
        const fresh = new memoLib.LaunchMemo()
        const before = fresh.reachedTransaction()
        fresh.mintFor('creator|x|X|https://arweave.net/M1|SOL', shows('M1'))
        t('a form whose click has been handed a mint key has reached its transaction; a new form has not', !before && fresh.reachedTransaction())
        {
            // another wallet on the same page: what was the first wallet's goes, its keys stay
            const page = new memoLib.LaunchMemo()
            page.forWallet('ONE')
            const pic = await page.file('image', picture, 'image/webp', async () => ({ ok: true as const, url: 'https://arweave.net/P-ONE' }))
            page.payments(['T1'], { txId: 'T1', lamports: 700 })
            const one = memoLib.launchIdOf({ creator: 'ONE', name: 'x', symbol: 'X', document: 'https://arweave.net/M-ONE', quote: 'SOL' })
            const key = page.mintFor(one, shows('M-ONE'))
            page.sent(one, 'sigONE', { blockhash: 'H1', lastValidBlockHeight: 77 })
            page.forWallet('ONE')
            const same = page.has('image', picture, 'image/webp') && page.paid() === 700 && page.reachedTransaction() && page.kept<{ url: string }>('image', picture, 'image/webp')?.url === pic.url
            page.forWallet('TWO')
            const a = page.attempted()
            t('the same wallet again forgets nothing; ANOTHER wallet starts without the first one\'s uploads, without what it paid and as a wallet that has reached no transaction — and with every key the first one began: its launch may still land',
                same && !page.has('image', picture, 'image/webp') && page.kept('image', picture, 'image/webp') === null && page.paid() === 0 && !page.reachedTransaction()
                && a.length === 1 && a[0].id === one && a[0].mint.equals(key.publicKey) && a[0].signature === 'sigONE' && JSON.stringify(a[0].out) === '[{"blockhash":"H1","lastValidBlockHeight":77}]'
                && page.mintFor(one, shows('M-ONE')).publicKey.equals(key.publicKey), `${a.length} key(s) kept`)
            t('a launch is known by its creator, name, symbol, document address and quote — one more or one less is another launch',
                one === 'ONE|x|X|https://arweave.net/M-ONE|SOL' && new Set([one, ...(['creator', 'name', 'symbol', 'document', 'quote'] as const).map(k => memoLib.launchIdOf({ creator: 'ONE', name: 'x', symbol: 'X', document: 'https://arweave.net/M-ONE', quote: 'SOL', [k]: 'other' }))]).size === 6)
        }
        {
            // the launch a click makes, known before anything is uploaded — only when every file of it is one the form has kept
            const kept = new memoLib.LaunchMemo()
            const up = (id: string) => async () => ({ ok: true as const, url: `https://arweave.net/${id}` })
            const docOf = (name: string) => (imageUrl: string, bannerUrl: string | undefined) => ({ name, symbol: 'X', json: JSON.stringify({ name, image: imageUrl, banner: bannerUrl ?? null }) })
            const img = { bytes: picture, mime: 'image/webp' }, ban = { bytes: banner, mime: 'image/webp' }
            const none = memoLib.knownLaunch(kept, 'ONE', 'SOL', { image: img, banner: null, document: docOf('x') })
            await kept.file('image', picture, 'image/webp', up('P'))
            const onlyPicture = memoLib.knownLaunch(kept, 'ONE', 'SOL', { image: img, banner: null, document: docOf('x') })
            await kept.file('meta', docOf('x')('https://arweave.net/P', undefined).json, 'application/json', up('M'))
            const all = memoLib.knownLaunch(kept, 'ONE', 'SOL', { image: img, banner: null, document: docOf('x') })
            const renamed = memoLib.knownLaunch(kept, 'ONE', 'SOL', { image: img, banner: null, document: docOf('y') })
            const otherPicture = memoLib.knownLaunch(kept, 'ONE', 'SOL', { image: { bytes: new Uint8Array([9, 9]), mime: 'image/webp' }, banner: null, document: docOf('x') })
            const withBanner = memoLib.knownLaunch(kept, 'ONE', 'SOL', { image: img, banner: ban, document: docOf('x') })
            const noDocument = memoLib.knownLaunch(kept, 'ONE', 'SOL', { image: img, banner: null, document: () => null })
            const usdc = memoLib.knownLaunch(kept, 'ONE', 'USDC', { image: img, banner: null, document: docOf('x') })
            t('a click\'s launch is known before anything is uploaded only when it uploads nothing — the picture, the banner if there is one and the document they give are all kept: then it is that launch\'s id; a changed name, picture or banner, or a document that cannot be made, is a launch not known yet',
                none === null && onlyPicture === null && all === memoLib.launchIdOf({ creator: 'ONE', name: 'x', symbol: 'X', document: 'https://arweave.net/M', quote: 'SOL' })
                && renamed === null && otherPicture === null && withBanner === null && noDocument === null && usdc === memoLib.launchIdOf({ creator: 'ONE', name: 'x', symbol: 'X', document: 'https://arweave.net/M', quote: 'USDC' }), `${all}`)
        }
        // an upload that failed is not kept as if it had been made
        const memo2 = new memoLib.LaunchMemo()
        let tries = 0
        const failing = async () => { tries++; return tries === 1 ? { ok: false as const, error: 'arweaveFailed' } : { ok: true as const, url: 'https://arweave.net/OK' } }
        const f1 = await memo2.file('image', picture, 'image/webp', failing), f2 = await memo2.file('image', picture, 'image/webp', failing)
        t('an upload that failed is tried again by the next click', !f1.ok && f2.ok && tries === 2)
    }

    // --- The form's earlier launches, asked about before a click uploads or builds (`earlierLaunches`, lib/launchMemo.ts) ---
    {
        const { LaunchMemo, earlierLaunches, heldKey, lookAgain, launchFailureKey, LOOK_TRIES, LOOK_PAUSE_MS } = memoLib
        type Reads = import('../lib/launchMemo.ts').LaunchReads
        type Earlier = import('../lib/launchMemo.ts').Earlier
        const fast = { pauseMs: 1 }
        const A = 'creator|a|A|https://arweave.net/DA|SOL', B = 'creator|b|B|https://arweave.net/DB|SOL'
        const HASH = 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N', LAST = 1_000, SLOT = 50_000
        /**
         * A chain of the test's own. `witnesses`: what each says of its height and of the blockhash, or `null` for one that cannot be
         * asked. `tokens`: the mints that exist. `lookAt`: the slot the node of the look stands at, call after call (the last one
         * stays); a node behind `minSlot` refuses, and one that is behind sees no token that landed since. `lookFails`: how many
         * looks fail before one answers.
         */
        const chain = (o: { witnesses: ({ height: number; valid: boolean; slot: number } | null)[]; tokens?: PublicKey[]; lookAt?: number[]; lookFails?: number; lookSays?: unknown }) => {
            const asked = { witnesses: 0, looks: 0, minSlots: [] as (number | undefined)[] }
            const reads: Reads = {
                witnesses: o.witnesses.map(w => async () => { asked.witnesses++; if (!w) throw new Error('this witness cannot be asked'); return w }),
                exist: async (mints, minSlot) => {
                    const n = asked.looks++; asked.minSlots.push(minSlot)
                    if (n < (o.lookFails ?? 0)) throw new Error('the read failed')
                    if (o.lookSays !== undefined) return o.lookSays as boolean[]
                    const at = o.lookAt ? o.lookAt[Math.min(n, o.lookAt.length - 1)] : SLOT
                    if (minSlot !== undefined && at < minSlot) throw new Error('Minimum context slot has not been reached')
                    return mints.map(m => at >= SLOT && (o.tokens ?? []).some(x => x.equals(m)))
                },
            }
            return { reads, asked }
        }
        const current = (height: number) => ({ height, valid: height <= LAST, slot: SLOT })
        const stateOf = async (p: Promise<Earlier>) => { try { const e = await p; return e.state === 'clear' ? 'clear' : `${e.state}:${e.key.id}` } catch { return 'throws' } }
        /** A form whose first launch (key A) left it; `out`: its transaction may still land. */
        const formAfterA = (out: boolean) => {
            const memo = new LaunchMemo()
            const a = memo.mintFor(A, shows('DA'))
            memo.sent(A, 'sigA', out ? { blockhash: HASH, lastValidBlockHeight: LAST } : null)
            return { memo, a: a.publicKey }
        }

        // the single cases
        {
            const c = chain({ witnesses: [current(900), current(900)] })
            const first = await stateOf(earlierLaunches(new LaunchMemo(), null, c.reads, fast)), known = await stateOf(earlierLaunches(new LaunchMemo(), A, c.reads, fast))
            const unused = new LaunchMemo(); unused.mintFor(A, shows('DA')); unused.mintFor(B, shows('DB'))   // keys made, and the build failed before any wallet was asked
            const second = await stateOf(earlierLaunches(unused, B, c.reads, fast)), still = await stateOf(earlierLaunches(unused, null, c.reads, fast))
            t('a form no transaction was begun on asks the chain nothing — on its first click, and after a click whose build failed before the wallet: both are clear, whether the click\'s launch is known yet or not',
                first === 'clear' && known === 'clear' && second === 'clear' && still === 'clear' && c.asked.witnesses === 0 && c.asked.looks === 0, `${first} / ${second}; ${c.asked.looks} look(s)`)
        }
        {
            const f = formAfterA(true), c = chain({ witnesses: [current(900), current(900)] })
            const same = await stateOf(earlierLaunches(f.memo, A, c.reads, fast))
            t('the unchanged form, its earlier transaction still on its way: clear — the same key makes the same token or nothing — and no witness is asked',
                same === 'clear' && c.asked.witnesses === 0 && c.asked.looks === 1 && c.asked.minSlots[0] === undefined, `${same}; ${c.asked.witnesses} witness request(s)`)
        }
        {
            const f = formAfterA(true), c = chain({ witnesses: [current(900), current(900)], tokens: [f.a] })
            const e = await earlierLaunches(f.memo, A, c.reads, fast)
            t('the unchanged form, and its earlier launch has landed after all: the click is told so, with that key\'s mint, the transaction it was created by and its document',
                e.state === 'landed' && e.key.mint.equals(f.a) && e.key.landedBy === 'sigA' && e.key.signature === 'sigA' && e.key.shows.uri === 'https://arweave.net/DA' && e.key.shows.instantUrl === 'https://instant.example/DA', e.state)
        }
        {
            // the unchanged form was sent a second time while the first transaction was on its way; the first one landed, and the second landed and failed
            const f = formAfterA(true), c = chain({ witnesses: [current(900), current(900)], tokens: [f.a] })
            f.memo.sent(A, 'sigA2', null)
            const e = await earlierLaunches(f.memo, A, c.reads, fast)
            const twice = formAfterA(true); twice.memo.sent(A, 'sigA2', { blockhash: 'H2', lastValidBlockHeight: LAST + 40 })
            const e2 = await earlierLaunches(twice.memo, A, chain({ witnesses: [current(900), current(900)], tokens: [twice.a] }).reads, fast)
            t('a launch sent twice — the first transaction landed, the second landed and failed: the token is shown with the FIRST transaction, not with the last one the key signed; where both could still land, with none',
                e.state === 'landed' && e.key.mint.equals(f.a) && e.key.landedBy === 'sigA' && e.key.signature === 'sigA2'
                && e2.state === 'landed' && e2.key.mint.equals(twice.a) && e2.key.landedBy === null && e2.key.signature === 'sigA2', e.state === 'landed' ? `${e.key.landedBy}` : e.state)
        }
        {
            const f = formAfterA(false); f.memo.mintFor(B, shows('DB'))
            const c = chain({ witnesses: [current(900), current(900)], tokens: [f.a] })
            const e = await earlierLaunches(f.memo, B, c.reads, fast)
            t('the form was CHANGED, and the launch it made before the change has landed: the click is shown the EARLIER token and its document, not its own',
                e.state === 'landed' && e.key.id === A && e.key.mint.equals(f.a) && e.key.shows.uri === 'https://arweave.net/DA', e.state === 'landed' ? e.key.id : e.state)
            const before = await earlierLaunches(f.memo, null, c.reads, fast)
            t('…and so is a click that will upload first — its launch not known yet: the same token, before any file goes up', before.state === 'landed' && before.key.id === A && before.key.mint.equals(f.a))
        }
        {
            const f = formAfterA(true); f.memo.mintFor(B, shows('DB'))
            const c = chain({ witnesses: [current(900), current(900)] })
            const e = await earlierLaunches(f.memo, B, c.reads, fast)
            t('the form was changed while the earlier transaction can still land: the click with the new key is held — `pending`, with the earlier key and its signature',
                e.state === 'pending' && e.key.id === A && e.key.signature === 'sigA' && c.asked.witnesses === 2 && f.memo.attempted()[0].out.length === 1, e.state)
            const last = chain({ witnesses: [{ height: LAST, valid: false, slot: SLOT }, { height: LAST, valid: false, slot: SLOT }] })
            const atLast = await stateOf(earlierLaunches(f.memo, B, last.reads, fast))
            t('…held at the transaction\'s last block too: a witness AT that block is not past it, whatever it calls the blockhash', atLast === `pending:${A}`, atLast)
        }
        {
            // a click that will upload makes a launch not known yet (`thisId` null): every earlier key is another key — the form's own from before too
            const f = formAfterA(true)
            const young = chain({ witnesses: [current(900), current(900)] }), over = chain({ witnesses: [current(LAST + 1), current(LAST + 1)] })
            const held = await stateOf(earlierLaunches(f.memo, null, young.reads, fast))
            const free = await stateOf(earlierLaunches(f.memo, null, over.reads, fast))
            t('a click that will upload first — the form changed, or another wallet on it — is held while the earlier transaction can still land, before a file goes up; once that is over it is clear',
                held === `pending:${A}` && young.asked.witnesses === 2 && free === 'clear' && over.asked.minSlots[0] === SLOT, `${held} → ${free}`)
        }
        {
            // why a click is held: a witness says the transaction can still land ("wait a moment") — or none says so and fewer than two could be asked
            const witnessedBy = async (witnesses: ({ height: number; valid: boolean; slot: number } | null)[]) => {
                const f = formAfterA(true); f.memo.mintFor(B, shows('DB'))
                const e = await earlierLaunches(f.memo, B, chain({ witnesses }).reads, fast)
                return e.state === 'pending' ? `${e.witnessed}:${heldKey(e)}` : e.state
            }
            const wait = 'true:launchEarlierPending', cannot = 'false:launchEarlierUnchecked'
            const lagging = { height: LAST - 400, valid: false, slot: SLOT - 900 }
            const got = [
                await witnessedBy([current(900), current(900)]), await witnessedBy([current(900)]), await witnessedBy([current(900), null]), await witnessedBy([lagging, lagging]),
                await witnessedBy([current(LAST + 1), lagging]), await witnessedBy([{ height: LAST + 1, valid: true, slot: SLOT }, current(LAST + 1)]),
                await witnessedBy([current(LAST + 50)]), await witnessedBy([current(LAST + 50), null]), await witnessedBy([null, null]), await witnessedBy([]),
                await witnessedBy([{ height: LAST + 1, valid: false, slot: Number.NaN }, current(LAST + 1)]), await witnessedBy([{ height: LAST + 1, valid: 'false' as unknown as boolean, slot: SLOT }, current(LAST + 1)]),
                await witnessedBy([{ height: Number.NaN, valid: false, slot: SLOT }, current(LAST + 1)]),   // a witness that named no height has said nothing — not "it can still land"
            ]
            t('a held click is told the true reason: "Wait a moment" where a witness that answered says the earlier transaction can still land — by its height or by the blockhash; where none says so and fewer than two answered in words the form can read, that it cannot be checked now',
                got.join(' ') === [wait, wait, wait, wait, wait, wait, cannot, cannot, cannot, cannot, cannot, cannot, cannot].join(' '), got.join(' '))
            const two = new LaunchMemo(); two.mintFor(A, shows('DA')); two.sent(A, 'sigA', { blockhash: HASH, lastValidBlockHeight: LAST }); two.sent(A, 'sigA2', { blockhash: 'H2', lastValidBlockHeight: LAST + 5_000 }); two.mintFor(B, shows('DB'))
            // the one witness that answers stands nine blocks past the first transaction's last block and far before the second's
            const mixed = await earlierLaunches(two, B, { witnesses: [async () => current(LAST + 9), async () => { throw new Error('cannot be asked') }], exist: async m => m.map(() => false) }, fast)
            t('…and of two earlier transactions — one that the single witness calls over, one that it calls alive — the click waits for the one that is alive', mixed.state === 'pending' && mixed.witnessed === true && two.attempted()[0].out.length === 2)
            const C = 'creator|c|C|https://arweave.net/DC|SOL'
            const both = new LaunchMemo(); both.mintFor(A, shows('DA')); both.sent(A, 'sigA', { blockhash: HASH, lastValidBlockHeight: LAST }); both.mintFor(C, shows('DC')); both.sent(C, 'sigC', { blockhash: 'H3', lastValidBlockHeight: LAST }); both.mintFor(B, shows('DB'))
            const firstHeld = await earlierLaunches(both, B, chain({ witnesses: [current(900), current(900)] }).reads, fast)
            t('…and of two earlier keys whose transactions can both still land, the click is held with the key that was made first', firstHeld.state === 'pending' && firstHeld.key.id === A && firstHeld.key.signature === 'sigA', firstHeld.state === 'pending' ? firstHeld.key.id : firstHeld.state)
        }
        {
            const f = formAfterA(true); f.memo.mintFor(B, shows('DB'))
            const c = chain({ witnesses: [{ height: LAST + 1, valid: false, slot: SLOT - 3 }, { height: LAST + 7, valid: false, slot: SLOT }] })
            const e = await stateOf(earlierLaunches(f.memo, B, c.reads, fast))
            t('two witnesses past the last block, both calling the blockhash no longer valid, and no token at their slot or later: clear — and the look was read at the later witness\'s slot',
                e === 'clear' && c.asked.witnesses === 2 && c.asked.looks === 1 && c.asked.minSlots[0] === SLOT, `${e}; minSlot ${c.asked.minSlots[0]}`)
            const again = chain({ witnesses: [current(LAST + 9), current(LAST + 9)] })
            const second = await stateOf(earlierLaunches(f.memo, B, again.reads, fast))
            t('…and what is over is forgotten: the next click asks no witness about it', second === 'clear' && f.memo.attempted()[0].out.length === 0 && again.asked.witnesses === 0, `${again.asked.witnesses} witness request(s)`)
        }
        {
            const f = formAfterA(true); f.memo.mintFor(B, shows('DB'))
            const c = chain({ witnesses: [current(LAST + 1), current(LAST + 1)], tokens: [f.a] })
            const e = await stateOf(earlierLaunches(f.memo, B, c.reads, fast))
            t('two witnesses past the last block, and the token is there — it landed in its last blocks: `landed`, never clear', e === `landed:${A}`, e)
        }
        {
            // the node of the look is behind the witnesses: it has not seen the block the token landed in
            const f = formAfterA(true); f.memo.mintFor(B, shows('DB'))
            const behind = chain({ witnesses: [current(LAST + 1), current(LAST + 1)], tokens: [f.a], lookAt: [SLOT - 40] })
            const e1 = await stateOf(earlierLaunches(f.memo, B, behind.reads, fast))
            t(`a look answered by a node BEHIND the witnesses is no answer: it is refused at their slot, made ${LOOK_TRIES} times and then thrown — never "no token"`,
                e1 === 'throws' && behind.asked.looks === LOOK_TRIES && behind.asked.minSlots.every(s => s === SLOT) && f.memo.attempted()[0].out.length === 1, `${e1}; ${behind.asked.looks} look(s)`)
            const catches = chain({ witnesses: [current(LAST + 1), current(LAST + 1)], tokens: [f.a], lookAt: [SLOT - 40, SLOT - 2, SLOT] })
            const e2 = await stateOf(earlierLaunches(f.memo, B, catches.reads, fast))
            t('…and once that node has caught up, the look finds the token', e2 === `landed:${A}` && catches.asked.looks === 3, `${e2}; ${catches.asked.looks} look(s)`)
        }
        {
            const f = formAfterA(true); f.memo.mintFor(B, shows('DB'))
            const one = await stateOf(earlierLaunches(f.memo, B, chain({ witnesses: [current(LAST + 50)] }).reads, fast))
            const down = await stateOf(earlierLaunches(f.memo, B, chain({ witnesses: [current(LAST + 50), null] }).reads, fast))
            const none = await stateOf(earlierLaunches(f.memo, B, chain({ witnesses: [] }).reads, fast))
            t('one witness is not two: with a single endpoint, with one that cannot be asked, or with none, the earlier transaction stays pending',
                one === `pending:${A}` && down === `pending:${A}` && none === `pending:${A}` && f.memo.attempted()[0].out.length === 1, `${one} / ${down} / ${none}`)
        }
        {
            // a node that is behind does not know a young blockhash yet and calls it "not valid" as well
            const f = formAfterA(true); f.memo.mintFor(B, shows('DB'))
            const young = { height: LAST - 400, valid: false, slot: SLOT - 900 }
            const both = await stateOf(earlierLaunches(f.memo, B, chain({ witnesses: [young, young] }).reads, fast))
            const oneOf = await stateOf(earlierLaunches(f.memo, B, chain({ witnesses: [current(LAST + 1), young] }).reads, fast))
            t('"not valid" from a witness that is not past the last block is "not seen yet", not "too old": two such witnesses, or one beside a witness that is past, leave it pending',
                both === `pending:${A}` && oneOf === `pending:${A}`, `${both} / ${oneOf}`)
            // …and a last block that was named too low does not make a blockhash old that a witness still calls valid
            const low = new LaunchMemo(); low.mintFor(A, shows('DA')); low.sent(A, null, { blockhash: HASH, lastValidBlockHeight: 0 }); low.mintFor(B, shows('DB'))
            const lied = await stateOf(earlierLaunches(low, B, chain({ witnesses: [{ height: 900, valid: true, slot: SLOT }, { height: 900, valid: true, slot: SLOT }] }).reads, fast))
            const unknown = new LaunchMemo(); unknown.mintFor(A, shows('DA')); unknown.sent(A, null, { blockhash: '', lastValidBlockHeight: Number.POSITIVE_INFINITY }); unknown.mintFor(B, shows('DB'))
            const never = await stateOf(earlierLaunches(unknown, B, chain({ witnesses: [{ height: 9e15, valid: false, slot: SLOT }, { height: 9e15, valid: false, slot: SLOT }] }).reads, fast))
            t('a last block named too low is not believed over a witness that calls the blockhash valid; a transaction whose blockhash the app does not hold is past no block',
                lied === `pending:${A}` && never === `pending:${A}`, `${lied} / ${never}`)
            const odd = await stateOf(earlierLaunches(f.memo, B, chain({ witnesses: [{ height: LAST + 1, valid: false, slot: Number.NaN }, current(LAST + 1)] }).reads, fast))
            const word = await stateOf(earlierLaunches(f.memo, B, chain({ witnesses: [{ height: LAST + 1, valid: 'false' as unknown as boolean, slot: SLOT }, current(LAST + 1)] }).reads, fast))
            t('a witness whose answer carries no slot, or anything but a plain "not valid", has not said "past"', odd === `pending:${A}` && word === `pending:${A}`, `${odd} / ${word}`)
        }
        {
            const f = formAfterA(false)
            const twice = chain({ witnesses: [], lookFails: LOOK_TRIES - 1 }), thrice = chain({ witnesses: [], lookFails: LOOK_TRIES })
            const e1 = await stateOf(earlierLaunches(f.memo, A, twice.reads, fast)), e2 = await stateOf(earlierLaunches(f.memo, A, thrice.reads, fast))
            const unknownYet = await stateOf(earlierLaunches(f.memo, null, chain({ witnesses: [], lookFails: 99 }).reads, fast))
            t(`a look that fails is made again, ${LOOK_TRIES} times in all (${LOOK_PAUSE_MS} ms apart); failing still it is thrown — for a click whose launch is known and for one that will upload — and never taken for "no token"`,
                e1 === 'clear' && twice.asked.looks === LOOK_TRIES && e2 === 'throws' && thrice.asked.looks === LOOK_TRIES && unknownYet === 'throws' && LOOK_TRIES >= 2 && LOOK_PAUSE_MS >= 500, `${e1} after ${twice.asked.looks}; ${e2} after ${thrice.asked.looks}`)
            const short = await stateOf(earlierLaunches(f.memo, A, chain({ witnesses: [], lookSays: [] }).reads, fast))
            const words = await stateOf(earlierLaunches(f.memo, A, chain({ witnesses: [], lookSays: ['no'] }).reads, fast))
            const nothing = await stateOf(earlierLaunches(f.memo, A, chain({ witnesses: [], lookSays: [null] }).reads, fast))
            t('a look that answers for another list, or with anything but a yes or a no for each key, has not answered', short === 'throws' && words === 'throws' && nothing === 'throws', `${short} / ${words} / ${nothing}`)
            let n = 0, slept = 0
            const started = Date.now()
            const got = await lookAgain(async () => { if (++n < 3) throw new Error('x'); return n }, { tries: 3, pauseMs: 30 })
            slept = Date.now() - started
            t('the pause between two looks is kept', got === 3 && slept >= 55, `${slept} ms for two pauses of 30`)
        }
        {
            // an address that only holds lamports is no token — what the form's own reads answer is in the block below
            const f = formAfterA(true); f.memo.mintFor(B, shows('DB'))
            const first = await stateOf(earlierLaunches(f.memo, B, chain({ witnesses: [current(900), current(900)] }).reads, fast))
            const landedNow = await stateOf(earlierLaunches(f.memo, B, chain({ witnesses: [current(950), current(950)], tokens: [f.a] }).reads, fast))
            t('the story of the gap this closes: "sent but not confirmed", the form changed, Launch pressed again at once — held; the earlier launch lands — shown, and no second key ever built',
                first === `pending:${A}` && landedNow === `landed:${A}`, `${first} → ${landedNow}`)
        }

        // THE MATRIX. The earlier launch (key A) in every state it can be in; the next click on the unchanged form (key A) and on a
        // changed one (key B); the witnesses and the node of the look in every state THEY can be in. Each case is held against the
        // truth of the test's chain, not against the function's own rule:
        //   SAFE  a click is `clear` — it builds — only when no token of A exists and, for another key, A's transaction can no longer land;
        //   TRUE  `landed` is said only of a token that exists, and it is A's;
        //   LIVE  two witnesses that answer for the chain as it is, and a look that answers, give the one right answer.
        {
            const earlier = [
                { name: 'never left the app', out: false, token: false, height: 900 },
                { name: 'on its way, young', out: true, token: false, height: 900 },
                { name: 'on its way, at its last block', out: true, token: false, height: LAST },
                { name: 'expired, not landed', out: true, token: false, height: LAST + 1 },
                { name: 'landed while young, unheard', out: true, token: true, height: 950 },
                { name: 'landed in its last blocks, unheard', out: true, token: true, height: LAST + 1 },
            ]
            const lagging = { height: LAST - 400, valid: false, slot: SLOT - 900 }   // has not seen the blockhash yet
            const witnessStates: { name: string; honest: boolean; of: (h: number) => ({ height: number; valid: boolean; slot: number } | null)[] }[] = [
                { name: 'both current', honest: true, of: h => [current(h), current(h)] },
                { name: 'second behind', honest: false, of: h => [current(h), lagging] },
                { name: 'both behind', honest: false, of: () => [lagging, lagging] },
                { name: 'second cannot be asked', honest: false, of: h => [current(h), null] },
                { name: 'one witness only', honest: false, of: h => [current(h)] },
                { name: 'first says "past" whatever the chain', honest: false, of: h => [{ height: LAST + 500, valid: false, slot: SLOT }, current(h)] },
            ]
            const lookStates: { name: string; answers: boolean; lookAt?: number[]; lookFails?: number }[] = [
                { name: 'answers', answers: true },
                { name: 'behind twice, then caught up', answers: true, lookAt: [SLOT - 40, SLOT - 1, SLOT] },
                { name: 'behind for good', answers: false, lookAt: [SLOT - 40] },
                { name: 'fails twice, then answers', answers: true, lookFails: 2 },
                { name: 'fails for good', answers: false, lookFails: 99 },
            ]
            let cases = 0
            const unsafe: string[] = [], untrue: string[] = [], dead: string[] = [], misled: string[] = []
            for (const a of earlier) for (const changed of [false, true]) for (const w of witnessStates) for (const l of lookStates) {
                cases++
                const f = formAfterA(a.out)
                if (changed) f.memo.mintFor(B, shows('DB'))
                const said = w.of(a.height)
                const c = chain({ witnesses: said, tokens: a.token ? [f.a] : [], lookAt: l.lookAt, lookFails: l.lookFails })
                const e = await earlierLaunches(f.memo, changed ? B : A, c.reads, fast).catch(() => null)
                const got = e === null ? 'throws' : e.state === 'clear' ? 'clear' : `${e.state}:${e.key.id}`
                // the reason a held click is given, against what the witnesses of the case said
                if (e?.state === 'pending' && e.witnessed !== said.some(s => s !== null && !(s.height > LAST && s.valid === false))) misled.push(`${a.name} / ${w.name}: witnessed ${e.witnessed}`)
                const label = `${a.name} / ${changed ? 'changed' : 'unchanged'} / ${w.name} / look ${l.name}: ${got}`
                const canStillLand = a.out && !a.token && a.height <= LAST
                if (got === 'clear' && changed && (a.token || canStillLand)) unsafe.push(label)
                if (got.startsWith('landed') && (!a.token || got !== `landed:${A}`)) untrue.push(label)
                if (got.startsWith('pending') && (!changed || !a.out || got !== `pending:${A}`)) untrue.push(label)
                if (w.honest && l.answers && !l.lookAt) {
                    const want = a.token ? `landed:${A}` : changed && canStillLand ? `pending:${A}` : 'clear'
                    if (got !== want) dead.push(`${label} (want ${want})`)
                }
            }
            t(`${cases} cases — the earlier launch in 6 states, the form unchanged and changed, the witnesses in 6 states, the look in 5: SAFE in every one`, cases === 360 && unsafe.length === 0, unsafe.slice(0, 2).join('; '))
            t('…TRUE in every one: `landed` only of a token that exists, `pending` only of another key\'s transaction', untrue.length === 0, untrue.slice(0, 2).join('; '))
            t('…and LIVE: two witnesses that answer for the chain as it is and a look that answers give the one right answer', dead.length === 0, dead.slice(0, 2).join('; '))
            t('…and a held click is never told "wait a moment" unless a witness that answered says the earlier transaction can still land, nor "it cannot be checked" where one says so', misled.length === 0, misled.slice(0, 2).join('; '))
        }

        // which failures leave a transaction on its way, and which have the form's own sentence
        {
            const kinds = ['noEndpoint', 'sendRefused', 'simulationFailed', 'tooLarge', 'rejected', 'walletUnsupported', 'walletTampered', 'walletFailed', 'failed', 'expired', 'unknown'] as const
            const may = kinds.filter(k => tx.mayStillLand(new tx.TxError(k, 'x'), true))
            const unasked = kinds.filter(k => tx.mayStillLand(new tx.TxError(k, 'x'), false))
            t('of the eleven ways a run can fail, two leave its transaction on its way — "sent but not confirmed" and its kin, and "expired", which is two endpoints\' word on the blockhash alone — and none before the wallet was asked; an error that is none of the eleven counts as "sent but not confirmed"',
                may.join(',') === 'expired,unknown' && unasked.length === 0 && tx.mayStillLand(new Error('anything'), true) && !tx.mayStillLand(new Error('anything'), false) && kinds.every(k => typeof tx.txErrorKey(new tx.TxError(k, 'x')) === 'string'), may.join(','))
            const own = ['txSimulationFailed', 'txWalletTampered', 'txWalletFailed', 'txWalletGuardFailed', 'txFailed', 'txExpired']
            const dictionary = text('lib/i18n.tsx')
            const sentences = (key: string) => [...dictionary.matchAll(new RegExp(`^\\s+${key}: '((?:[^'\\\\]|\\\\.)*)',`, 'gm'))].map(m => m[1])
            const TAIL = ['Do not reload this page: press Launch again here. The same token address is used, so no second token can be created.', '请不要刷新本页面：直接在此再次点击“发行”。系统会使用同一个代币地址，因此不会创建第二个代币。']
            const AFTER = [' If it happens again, check your wallet (on desktop, its extension).', '如果再次发生，请检查你的钱包（桌面端：钱包扩展）。']
            const wrong = own.filter(k => {
                const mine = launchFailureKey(k), s = sentences(mine), ordinary = sentences(k)
                if (mine !== `launchT${k.slice(1)}` || s.length !== 2 || ordinary.length !== 2) return true
                return [0, 1].some(i => {
                    const body = k === 'txWalletTampered' ? (s[i].endsWith(AFTER[i]) ? s[i].slice(0, -AFTER[i].length) : '') : s[i]
                    // the form's sentence: the ordinary one's first sentence(s), then the two sentences every one of them ends in — and no advice to reload
                    return !body.endsWith(TAIL[i]) || /Reload and try again|reload and try again|刷新后重试/.test(s[i]) || !/Reload|reload|刷新后重试/.test(ordinary[i])
                })
            })
            t('the six failures of the launch\'s transaction whose ordinary sentence says "Reload" have the form\'s own, in both languages: each ends "Do not reload this page: press Launch again here. …"',
                wrong.length === 0, wrong.join(', '))
            t('every other failure keeps its own key — "sent but not confirmed" says to look it up, and names no reload',
                ['txUnknown', 'walletRejected', 'txInsufficientFunds', 'txNoEndpoint', 'txSendRefused', 'txTooLarge', 'txBuildFailed', 'constructor', '__proto__', 'toString', ''].every(k => launchFailureKey(k) === k)
                && sentences('txUnknown').length === 2 && !/[Rr]eload|刷新/.test(sentences('txUnknown').join(' ')))
            const guard = sentences('launchTxWalletGuardFailed'), pending = sentences('launchEarlierPending'), unchecked = sentences('launchEarlierUnchecked'), silent = sentences('launchWalletSilent')
            t('the wallet\'s own guard on a launch: "no token was created", not "nothing was traded" — in both languages', guard.length === 2 && /no token was created/.test(guard[0]) && !/traded/.test(guard[0]) && /没有创建代币/.test(guard[1]) && !/成交/.test(guard[1]))
            t('the held click and the silent wallet have their sentences in both languages',
                pending[0] === 'Your earlier attempt may still go through, so nothing was sent now. Wait a moment, then press Launch again.' && pending[1] === '你之前的那次尝试仍有可能成功，所以这次没有发送任何交易。请稍等片刻，然后再次点击“发行”。'
                && silent.length === 2 && /Confirm or decline there\./.test(silent[0]) && /fill in the form again — the files are then uploaded again\.$/.test(silent[0]) && /请在钱包中确认或拒绝。/.test(silent[1]) && /文件将再次上传。$/.test(silent[1]))
            t('…and so has the click held because fewer than two endpoints answer: it says that this cannot be checked now, that nothing was sent, and both ways on — never "wait a moment"',
                unchecked.length === 2 && unchecked[0] === 'Your earlier attempt may still go through, and right now this cannot be checked: fewer than two RPC endpoints answer. Nothing was sent now. Press Launch again in a few minutes. If that does not help, check your wallet’s history; if no token was created, reload this page and fill in the form again — the files are then uploaded again.'
                && unchecked[1] === '你之前的那次尝试仍有可能成功，而现在无法核实：应答的 RPC 节点不足两个。这次没有发送任何交易。请过几分钟再点击“发行”。如果仍然不行，请查看钱包的交易记录；如果没有创建代币，请刷新本页面并重新填写表单——文件将再次上传。'
                && !/Wait a moment|稍等片刻/.test(unchecked.join(' ')) && heldKey({ witnessed: true }) === 'launchEarlierPending' && heldKey({ witnessed: false }) === 'launchEarlierUnchecked')
        }

        // what the form's own reads ask the endpoints (`launchReads`, lib/dbc.ts)
        {
            const FIRST = 'build.example', SECOND = 'solana-rpc.publicnode.com'
            const health = ['build', 'publicnode', 'pocket'].map(id => { const h = rpc.healthOf(id); const was = { state: h.state, restUntil: h.restUntil }; h.state = 'ok'; h.restUntil = 0; return { h, was } })
            const seen: { host: string; method: string; params: unknown[] }[] = []
            const account = (owner: string, lamports = 1_461_600, space = 82) => ({ data: [Buffer.alloc(space).toString('base64'), 'base64'], executable: false, lamports, owner, rentEpoch: 0, space })
            /** A node: its height and its slot as the epoch info names them, its word on the blockhash — said at `saidAt`, another slot where a second node of the endpoint answers. */
            const node = (host: string, height: number | null, valid: boolean, slot: number, saidAt = slot) => rpcScript.set(host, r => {
                seen.push({ host, method: r.method, params: r.params })
                if (r.method === 'getEpochInfo') return height === null ? { absoluteSlot: slot, epoch: 1, slotIndex: 1, slotsInEpoch: 432_000 } : { absoluteSlot: slot, blockHeight: height, epoch: 1, slotIndex: 1, slotsInEpoch: 432_000 }
                if (r.method === 'getBlockHeight') return slot   // what one built-in endpoint answers at "confirmed": the slot — never asked
                if (r.method === 'isBlockhashValid') return { context: { slot: saidAt }, value: valid }
                if (r.method === 'getMultipleAccounts') return { context: { slot: 77_000 }, value: [account(burn.TOKEN_PROGRAM.toBase58()), account(burn.TOKEN_2022_PROGRAM.toBase58()), account('11111111111111111111111111111111', 5_000, 0), null] }
                return null
            })
            try {
                node(FIRST, 1_001, false, 60_001); node(SECOND, 1_002, false, 60_002)
                const reads = dbc.launchReads()
                const said = await Promise.all(reads.witnesses.map(w => w(HASH)))
                const order = (host: string) => seen.filter(s => s.host === host).map(s => s.method).join(',')
                t('the two witnesses are the two endpoints an expiry is asked of, each asked at its own address: its height first — the epoch info\'s, never `getBlockHeight` — then the blockhash, both as of "confirmed"',
                    reads.witnesses.length === 2 && order(FIRST) === 'getEpochInfo,isBlockhashValid' && order(SECOND) === 'getEpochInfo,isBlockhashValid'
                    && JSON.stringify(said) === JSON.stringify([{ height: 1_001, valid: false, slot: 60_001 }, { height: 1_002, valid: false, slot: 60_002 }])
                    && seen.every(s => JSON.stringify(s.params).includes('"confirmed"')) && seen.filter(s => s.method === 'isBlockhashValid').every(s => s.params[0] === HASH), `${order(FIRST)} | ${order(SECOND)}`)
                node(SECOND, 1_002, false, 60_050, 60_010)
                const heightLater = await dbc.launchReads().witnesses[1](HASH)
                node(SECOND, 1_002, false, 60_010, 60_050)
                const wordLater = await dbc.launchReads().witnesses[1](HASH)
                t('a witness\'s slot is the LATER of its two answers\' — the one its height was said at and the one its word on the blockhash was said at: the look that follows is read no earlier than the slot at which the witness was past the last block',
                    heightLater.slot === 60_050 && wordLater.slot === 60_050 && heightLater.height === 1_002 && heightLater.valid === false, `${heightLater.slot} / ${wordLater.slot}`)
                node(SECOND, null, false, 60_003)
                const bare = await dbc.launchReads().witnesses[1](HASH)
                t('a witness whose answer names no height has named none: it is past no block', Number.isNaN(bare.height) && bare.valid === false && bare.slot === 60_003, JSON.stringify(bare))
                seen.length = 0
                const four = [kp(), kp(), kp(), kp()]
                const found = await reads.exist(four, 60_002)
                const req = seen.find(s => s.method === 'getMultipleAccounts')
                const opts = (req?.params[1] ?? {}) as { commitment?: string; minContextSlot?: number }
                t('the look is ONE request for all the mints, as of "confirmed" and at the witnesses\' slot or later; a token is an account a token program owns — an address that only holds lamports is none, and no account is none',
                    JSON.stringify(found) === '[true,true,false,false]' && seen.length === 1 && JSON.stringify(req?.params[0]) === JSON.stringify(four.map(k => k.toBase58())) && opts.commitment === 'confirmed' && opts.minContextSlot === 60_002, JSON.stringify(found))
                seen.length = 0
                await reads.exist(four)
                t('…and a look with no witness before it names no slot', seen.length === 1 && !('minContextSlot' in ((seen[0].params[1] ?? {}) as object)) && JSON.stringify(seen[0].params[1]).includes('"confirmed"'), JSON.stringify(seen[0]?.params[1]))
            } finally {
                rpcScript.delete(FIRST); rpcScript.delete(SECOND)
                for (const { h, was } of health) { h.state = was.state; h.restUntil = was.restUntil }
            }
        }
    }

    const form = code('components/LaunchForm.tsx')
    t('the form keeps ONE memory for its life — another wallet is told to it, and no second memory is ever made — and asks it for the three files and for the mint key (no key is made per click)',
        /useRef\(new LaunchMemo\(\)\)/.test(form) && (form.match(/new LaunchMemo\(/g) ?? []).length === 1 && /const who = publicKey\.toBase58\(\)\s+(?:\/\/[^\n]*\s+)?memo\.current\.forWallet\(who\)/.test(form)
        && (form.match(/memo\.current\.file\(/g) ?? []).length === 3 && /memo\.current\.mintFor\(/.test(form) && !/Keypair\.generate\(\)/.test(form))
    t('the wallet\'s balance is looked at before any upload, on the first click with that wallet only: a later click may follow a launch that landed and took the SOL',
        /if \(!memo\.current\.reachedTransaction\(\)\) \{\s+const balance = await \(connection as Connection\)\.getBalance\(publicKey\)\.catch\(\(\) => null\)\s+if \(balance !== null && balance < LAUNCH_NEEDS_AT_LEAST_LAMPORTS\) \{ fail\('txInsufficientFunds'\); return \}\s+\}\s+const payer: Payer \| null/.test(form)
        && form.indexOf('memo.current.reachedTransaction()') < form.indexOf('new Uploader('))
    const constants = await import('../lib/constants.ts')
    t('what a launch takes is the figure the form names — the creation fee and the rent, 0.075 SOL: a wallet that holds less is told so before it uploads',
        /const LAUNCH_NEEDS_AT_LEAST_LAMPORTS = Math\.round\(\(POOL_CREATION_FEE_SOL \+ LAUNCH_RENT_SOL_APPROX\) \* 1e9\)/.test(form)
        && Math.round((constants.POOL_CREATION_FEE_SOL + constants.LAUNCH_RENT_SOL_APPROX) * 1e9) === 75_000_000 && Number(dbc.launchTotalSol()) * 1e9 === 75_000_000, `${dbc.launchTotalSol()} SOL`)
    t('no click uploads or builds before the form\'s earlier launches have been asked about — once, with the click\'s own launch where it is known already: one that landed is shown, another key\'s transaction on its way holds the click with the sentence of its case, a failed look ends it — each before the balance is read, before the uploader is made and before `launchIxs`',
        /const known = knownLaunch\(memo\.current, who, quoteKey, \{\s+image, banner: banner\?\.ok \? banner : null,\s+document: \(imageUrl, bannerUrl\) => \{ const f = fields\(imageUrl, bannerUrl\); const doc = f \? buildMetaJson\(f\) : null; return f && doc\?\.ok \? \{ name: f\.name, symbol: f\.symbol, json: doc\.json \} : null \},\s+\}\)\s+let earlier: Earlier\s+try \{ earlier = await earlierLaunches\(memo\.current, known, reads\) \} catch \{ fail\('txBuildFailed'\); return \}\s+if \(earlier\.state === 'landed'\) \{ showLanded\(earlier\.key\); return \}\s+if \(earlier\.state === 'pending'\) \{ fail\(heldKey\(earlier\), undefined, earlier\.key\.signature\); return \}/.test(form)
        && form.indexOf('earlierLaunches(memo.current, known, reads)') < form.indexOf('getBalance(publicKey)') && form.indexOf('getBalance(publicKey)') < form.indexOf('new Uploader(') && form.indexOf('new Uploader(') < form.indexOf('launchIxs({')
        && /const reads = launchReads\(\)/.test(form) && (form.match(/earlierLaunches\(/g) ?? []).length === 1 && (form.match(/launchIxs\(/g) ?? []).length === 1 && (form.match(/tx\.run\(/g) ?? []).length === 1)
    t('the key a click signs with is the key of its launch — the id made of the creator, the name, the symbol, the document\'s address and the quote, the same id the form\'s memory was asked about',
        /const launchId = launchIdOf\(\{ creator: who, name: f\.name, symbol: f\.symbol, document: m\.url, quote: quoteKey \}\)\s+const baseMint = memo\.current\.mintFor\(launchId, \{ uri: m\.url, instantUrl: m\.instantUrl \}\)\s+setSt\(\{ k: 'busy', step: 'stepBuildTx' \}\)\s+const built = await launchIxs\(/.test(form)
        && /memo\.current\.file\('meta', doc\.json, 'application\/json', /.test(form) && /memo\.kept<\{ url: string \}>\('meta', doc\.json, 'application\/json'\)/.test(code('lib/launchMemo.ts')))
    t('a launch found to have landed is shown with ITS mint and document and with the transaction it was created by where that can be told — a card without one draws no transaction link — and the form says the earlier attempt went through',
        /const showLanded = \(key: Attempted\) => setSt\(\{\s+k: 'done', mint: key\.mint\.toBase58\(\), sig: key\.landedBy \?\? '', uri: key\.shows\.uri, instantUrl: key\.shows\.instantUrl,\s+paidLamports: paidSoFar\(\), stripped: \[\], earlier: true,\s+\}\)/.test(form)
        && /\{st\.sig && \(\s+<a href=\{explorerUrl\('tx', st\.sig\)\} target="_blank" rel="noreferrer">\s+<button className="ghost">\{t\('viewTx'\)\}<\/button>\s+<\/a>\s+\)\}/.test(form) && !/key\.signature \?\? ''/.test(form)
        && /\{st\.earlier && <div className="notice">\{t\('launchAlreadyLanded'\)\}<\/div>\}/.test(form) && inBothLanguages('launchAlreadyLanded'))
    t('a run that failed leaves its signature and — when its transaction may still land — that transaction in the form\'s memory, and is shown in the form\'s own sentence',
        /const d = tx\.lastError\.current\s+memo\.current\.sent\(launchId, d\?\.signature \?\? null, tx\.mayLand\.current\)\s+fail\(d \? launchFailureKey\(d\.key\) : 'failed', d\?\.params, d\?\.signature \?\? null, d\?\.detail\)/.test(form)
        && /if \(mayStillLand\(e, asked\)\) mayLand\.current = handed \?\? \{ blockhash: '', lastValidBlockHeight: Number\.POSITIVE_INFINITY \}/.test(code('lib/useTx.ts'))
        && /if \(s\.state === 'built'\) \{ stripped = s\.built\.stripped; handed = \{ blockhash: s\.built\.blockhash, lastValidBlockHeight: s\.built\.lastValidBlockHeight \}; return \}\s+if \(s\.state === 'signing'\) \{ asked = true; setStatus\(\{ state: 'signing', stripped \}\) \}/.test(code('lib/useTx.ts'))
        && (code('lib/useTx.ts').match(/mayLand\.current = null/g) ?? []).length === 2)
    t('one launch at a time: a second click finds the first under way and ends there, the guard is let go when the click ends however it ends, and Back and Launch are disabled while the form is busy — and a click that follows an earlier attempt says what it does first, "Checking your earlier attempt" (in Chinese the same), where a first click says "Image to Arweave"',
        /if \(launching\.current\) return[^\n]*\n\s+launching\.current = true\s+setSt\(\{ k: 'busy', step: memo\.current\.attempted\(\)\.length > 0 \? 'stepEarlier' : 'stepImage' \}\)/.test(form)
        && /\} finally \{\s+launching\.current = false\s+\}/.test(form) && (form.match(/launching\.current = /g) ?? []).length === 2
        && /<button className="ghost" onClick=\{\(\) => setStep\('form'\)\} disabled=\{st\.k === 'busy'\}>\{t\('btnBack'\)\}<\/button>\s+<button onClick=\{launch\} disabled=\{!ready\}>/.test(form)
        && /const ready = Boolean\(publicKey\) && configured && fieldsOk && previewDoc\?\.ok === true\s+&& !imageBusy && !bannerBusy && st\.k !== 'busy' && !tx\.busy\n/.test(form)
        && inBothLanguages('stepEarlier') && /^\s+stepEarlier: 'Checking your earlier attempt',$/m.test(text('lib/i18n.tsx')) && /^\s+stepEarlier: '正在核实你之前的那次尝试',$/m.test(text('lib/i18n.tsx')))
    t('a failure before anything was signed is said as one — "could not be prepared", never "sent but not confirmed" — the card of a launch that went through carries the signature of its own run, and a new preview clears the failure of the click before',
        /const d = describeBuildError\(e\)\s+fail\(d\.key, d\.params, d\.signature\)/.test(form) && (form.match(/describeBuildError\(e\)/g) ?? []).length === 1
        && /k: 'done', mint: baseMint\.publicKey\.toBase58\(\), sig: r\.signature,/.test(form)
        && /onClick=\{\(\) => \{ setSt\(\{ k: 'idle' \}\); setStep\('preview'\) \}\}/.test(form))
    t('the confirmation asks its witnesses about the blockhash as of "confirmed", the commitment of every verdict it reads',
        /c\.isBlockhashValid\(opts\.blockhash, \{ commitment: 'confirmed' \}\)\.then\(r => !r\.value\)/.test(code('lib/tx.ts')) && (code('lib/tx.ts').match(/isBlockhashValid\(/g) ?? []).length === 1)
    t('the launch form\'s line for a wallet that stays silent is its own: it names the reload as the last way, and what a reload costs',
        /\{st\.k === 'busy' && walletSilent && <p className="hint" role="status" data-testid="tx-wallet-silent">\{t\('launchWalletSilent'\)\}<\/p>\}/.test(form) && !/t\('txWalletSilent'\)/.test(form))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n8. THE LOOKUP TABLE IS ASKED FOR AGAIN\n${line()}`)
{
    const address = lookup.lookupTableAddress()!
    const addresses = Array.from({ length: 12 }, kp)
    const table = new AddressLookupTableAccount({ key: address, state: { deactivationSlot: BigInt('0xffffffffffffffff'), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, authority: undefined, addresses } })
    process.env.NEXT_PUBLIC_LOOKUP_TABLE_HASH = await lookup.tableHash(addresses)
    let reads = 0, fail = true
    const endpoint = { getAddressLookupTable: async () => { reads++; if (fail) throw new Error('fetch failed'); return { context: { slot: 1 }, value: table } } } as unknown as Connection
    try {
        lookup.forgetLookupTables()
        const first = await lookup.tableState(endpoint)
        t('the read of the table fails: the state is "unread" — not "this build has no table"', first === 'unread', String(first))
        const again = await lookup.tableState(endpoint)
        t('asked again within half a minute: still unread, and the endpoint is not asked a second time yet', again === 'unread' && reads === 1, `${reads} read(s)`)
        fail = false
        Date.now = () => realNow() + 31_000
        const later = await lookup.tableState(endpoint)
        t('half a minute later the table is read again, and the route is back without a reload', later === 'ok' && reads === 2, `${later}, ${reads} read(s)`)
        Date.now = () => realNow() + 3_600_000
        t('a table once read is kept for the session', await lookup.tableState(endpoint) === 'ok' && reads === 2)
    } finally {
        Date.now = realNow
        lookup.forgetLookupTables()
        delete process.env.NEXT_PUBLIC_LOOKUP_TABLE_HASH
    }
    const swap = code('components/NippinSwap.tsx'), stars = code('components/StarBox.tsx')
    t('the swap and the star box ask on every refresh', [swap, stars].every(c => /setTable\(await tableState\(\)\)/.test(c)))
    t('…and say which it is: no table in this build, or a table that could not be read just now', [swap, stars].every(c => /table === 'none' \? t\('swapNeedsTable'\) : t\('swapTableUnread'\)/.test(c)) && inBothLanguages('swapTableUnread'))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n9. A PRICE AND A SIMULATION ARE ONE ENDPOINT'S WORD; THE RESULT STILL TAKES TWO\n${line()}`)
{
    // Measured on mainnet: the second built-in endpoint answers up to 25 slots — ten seconds — behind the first, so an honest
    // pair disagrees. So neither a price nor a simulation takes a second opinion. What tells the reader "failed" or "expired —
    // try again" is still two endpoints' word.
    const BLOCKHASH = { blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N', lastValidBlockHeight: 1_000 }
    const FIRST = 'build.example', SECOND = 'solana-rpc.publicnode.com', THIRD = 'solana.api.pocket.network'
    for (const id of ['build', 'publicnode', 'pocket']) { const h = rpc.healthOf(id); h.state = 'ok'; h.restUntil = 0 }
    const two = rpc.twoEndpoints().map(e => e.id).join(',')
    t('the app has two endpoints here: the build\'s own and the first built-in one', two === 'build,publicnode', two)

    // (a) the simulation: the first endpoint says the recording fails; the second would have simulated the same bytes clean
    const pid = new PublicKey('8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z')
    const ix = (tag: number) => new TransactionInstruction({ programId: pid, keys: [], data: Buffer.from([tag]) })
    const clean = { context: { slot: 1 }, value: { err: null, logs: [], unitsConsumed: 1_000, accounts: null, returnData: null } }
    let firstSimulations = 0
    rpcScript.set(FIRST, r => r.method === 'getLatestBlockhash' ? { context: { slot: 1 }, value: BLOCKHASH }
        // index 0 of the compiled message is the compute-budget instruction: the trade is 1, the recording 2
        : r.method === 'simulateTransaction' ? (firstSimulations++ === 0 ? { context: { slot: 1 }, value: { err: { InstructionError: [2, { Custom: 7016 }] }, logs: [], unitsConsumed: 0, accounts: null, returnData: null } } : clean)
        : null)
    for (const host of [SECOND, THIRD]) rpcScript.set(host, r => r.method === 'getLatestBlockhash' ? { context: { slot: 1 }, value: BLOCKHASH } : r.method === 'simulateTransaction' ? clean : null)
    rpcCalls.length = 0
    let built: Awaited<ReturnType<typeof tx.buildTx>> | null = null, err: unknown = null
    try { built = await tx.buildTx({ payer: kp(), instructions: [ix(0), ix(1)], optional: [{ index: 1, kind: 'record' }], lookupTables: [] }) } catch (e) { err = e }
    t('the first endpoint\'s simulation says the recording fails, the second would have seen nothing wrong: the recording is left out and the trade is built',
        !!built && built.stripped.map(s => s.index).join(',') === '1' && built.instructions.length === 1, built ? `stripped ${built.stripped.map(s => s.kind).join(',')}` : `refused: ${String((err as Error)?.message).slice(0, 70)}`)
    const elsewhere = rpcCalls.filter(c => c.host !== FIRST)
    t('…and no other endpoint was asked anything for it', elsewhere.length === 0 && rpcCalls.filter(c => c.method === 'simulateTransaction').length === 3, `${rpcCalls.length} request(s), ${elsewhere.length} of them to another endpoint`)
    for (const host of [FIRST, SECOND, THIRD]) rpcScript.delete(host)

    // (b) the price: the second endpoint's connection is watched while the curve, the graduated pool and a config are read
    const second = rpc.connectionFor(rpc.twoEndpoints()[1]) as unknown as { getAccountInfo: unknown }
    const saved = { second: second.getAccountInfo, gai: conn.getAccountInfo, slot: conn.getSlot, bt: conn.getBlockTime, getPool: client.state.getPool, swapQuote: client.pool.swapQuote, fetchPool: cp.fetchPoolState, getQuote: cp.getQuote }
    let askedSecond = 0
    try {
        second.getAccountInfo = async () => { askedSecond++; return { data: Buffer.alloc(424, 7), owner: PublicKey.default, lamports: 1, executable: false, rentEpoch: 0 } }
        conn.getAccountInfo = async () => null
        conn.getSlot = async () => 1
        conn.getBlockTime = async () => Math.floor(realNow() / 1000)
        client.state.getPool = async () => ({ poolState: { sqrtPrice: new BN('18446744073709551616'), activationPoint: new BN(0), config: new PublicKey(QUOTES.SOL.config) } })
        client.pool.swapQuote = () => ({ outputAmount: new BN(5), minimumAmountOut: new BN(4), tradingFee: new BN(0), protocolFee: new BN(0) })
        cp.fetchPoolState = async () => ({ sqrtPrice: new BN('18446744073709551616'), tokenAMint: QUOTES.SOL.mint, tokenBMint: kp(), activationPoint: new BN(0), poolFees: {} })
        cp.getQuote = () => ({ swapOutAmount: new BN(5), minSwapOutAmount: new BN(4), totalFee: new BN(0), priceImpact: 0 })
        dbc.forgetFeeAccounts()
        const found = { address: kp(), configAddress: kp(), quote: QUOTES.SOL, config: {} } as unknown as import('../lib/dbc.ts').FoundPool
        const dp = { address: kp(), aIsBase: false } as unknown as import('../lib/damm.ts').DammPool
        const outcome = async (p: Promise<unknown>) => { try { await p; return 'quoted' } catch (e) { return String((e as Error).message).slice(0, 40) } }
        const curve = await outcome(dbc.quoteSwap({ found, amountInRaw: new BN(1e9), sell: false, slippageBps: 100 }))
        const pool = await outcome(damm.quoteDammSwap({ damm: dp, quote: QUOTES.SOL, amountInRaw: new BN(1e9), sell: false, slippageBps: 100 }))
        await dbc.poolConfigOf(kp()).catch(() => null)
        t('a quote on the curve, a quote in a graduated pool and the reading of a config: the second endpoint is asked for no account', curve === 'quoted' && pool === 'quoted' && askedSecond === 0, `${curve} / ${pool}; second asked ${askedSecond}×`)
    } finally {
        second.getAccountInfo = saved.second
        conn.getAccountInfo = saved.gai; conn.getSlot = saved.slot; conn.getBlockTime = saved.bt
        client.state.getPool = saved.getPool; client.pool.swapQuote = saved.swapQuote; cp.fetchPoolState = saved.fetchPool; cp.getQuote = saved.getQuote
        dbc.forgetFeeAccounts()
    }

    // (c) the result still takes two endpoints
    type Status = { slot: number; err: unknown; confirmationStatus: string } | null
    const witness = (status: Status, blockhashValid = true) => ({ getSignatureStatuses: async () => ({ value: [status] }), isBlockhashValid: async () => ({ value: blockhashValid }), getBlockHeight: async () => 1 }) as unknown as Connection
    const landed = { slot: 5, err: null, confirmationStatus: 'confirmed' }, failed = { slot: 5, err: { InstructionError: [1, { Custom: 6002 }] }, confirmationStatus: 'confirmed' }
    const verdict = async (primary: Connection, other: Connection) => {
        try { const r = await tx.confirmSignature('sig', 1_000, { conn: primary, witnesses: [primary, other], intervalMs: 5, maxSeconds: 0.4, blockhash: BLOCKHASH.blockhash }); return `confirmed in slot ${r.slot}` }
        catch (e) { return e instanceof tx.TxError ? `${e.kind}${/disagree/.test(e.message) ? ' (the endpoints disagree)' : ''}` : String(e) }
    }
    t('"confirmed" on the first endpoint alone is no verdict while the second has not seen the transaction; seen by both, it is', await verdict(witness(landed), witness(null)) === 'unknown' && await verdict(witness(landed), witness(landed)) === 'confirmed in slot 5')
    t('"failed" on the first and "landed" on the second is no "failed — try again": the outcome is unknown, look it up', await verdict(witness(failed), witness(landed)) === 'unknown (the endpoints disagree)')
    t('"expired" takes both: the blockhash past on one endpoint and still valid on the other is not expired; past on both, never seen, it is', await verdict(witness(null, false), witness(null, true)) === 'unknown' && await verdict(witness(null, false), witness(null, false)) === 'expired')
}

// ------------------------------------------------------------------------------------------------
console.log(`\n10. A LOST PAGE NEVER LEAVES THE APP'S OWN ADDRESS\n${line()}`)
{
    const { lostPathTarget, LOST_PATH_SCRIPT } = await import('../lib/lostPath.ts')
    const ORIGIN = 'https://app.example', id = 'A'.repeat(43), mint = 'So11111111111111111111111111111111111111112'
    /** Where the browser lands for `location.replace(target)`: the URL parser's own answer (it reads a backslash as a slash). */
    const landsOn = (target: string) => { try { return new URL(target, ORIGIN + '/').origin } catch { return 'no address at all' } }
    const hostile = ['//evil.example/a/b', '//evil.example/a/', '///evil.example/a/b', '/\\evil.example/a/b', '/\\/evil.example/a/b', `//evil.example/token/${mint}`,
        '//evil.example/a/b/c', `/${id}//evil.example/a/b`, `/${id}/\\evil.example/a/b`, '//evil.example//a', '/\\\\evil.example/a/b']
    const left = hostile.filter(p => { const to = lostPathTarget(p); return to !== null && landsOn(to) !== ORIGIN })
    t(`${hostile.length} paths that begin with two slashes or a backslash: none is sent to another site`, left.length === 0, left.map(p => `${p} → ${lostPathTarget(p)}`).join('; '))
    t('…they go one level up on the app\'s own address, as any lost path does — at the root and under a gateway path',
        lostPathTarget('//evil.example/a/b') === '/evil.example/a' && lostPathTarget(`/${id}//evil.example/a/b`) === `/${id}/evil.example/a`, `${lostPathTarget('//evil.example/a/b')} · ${lostPathTarget(`/${id}//evil.example/a/b`)}`)
    // every path of up to four segments out of these parts, followed step by step as the browser would
    const parts = ['', 'a', 'evil.example', '\\', '\\evil.example', 'token', mint, id]
    let tried = 0
    const away: string[] = [], endless: string[] = []
    const walk = (prefix: string, depth: number) => {
        for (const p of parts) {
            const path = prefix + '/' + p
            tried++
            let at: string | null = path, steps = 0
            while (at !== null && steps < 12) {
                const to = lostPathTarget(at)
                if (to !== null && (landsOn(to) !== ORIGIN || /^[\/\\]{2}/.test(to))) { away.push(`${path}: ${at} → ${to}`); break }
                at = to === null ? null : new URL(to, ORIGIN + '/').pathname
                steps++
            }
            if (steps >= 12) endless.push(path)
            if (depth > 1) walk(path, depth - 1)
        }
    }
    walk('', 4)
    t(`${tried} paths made of empty segments, backslashes, a host name, "token", a mint and a 43-character id, each followed to its end: no step leaves the address, no target begins with two slashes`, away.length === 0, `${away.length} left: ${away.slice(0, 2).join('; ')}`)
    t('…and each ends at a page within twelve steps', endless.length === 0, endless.slice(0, 3).join('; '))
    // the inline script of the page's head IS that function
    const listeners: Record<string, ((e: unknown) => void)[]> = {}
    let went: string | null = null
    const els = Array.from({ length: 9 }, (_, i) => ({ tagName: 'SCRIPT', src: `https://app.example//evil.example/a/_next/static/chunks/${i}.js` }))
    const env = {
        addEventListener: (k: string, f: (e: unknown) => void) => { (listeners[k] ??= []).push(f) },
        document: { querySelectorAll: () => els },
        location: { pathname: '//evil.example/a/b', replace: (to: string) => { went = to } },
    }
    new Function('addEventListener', 'document', 'location', LOST_PATH_SCRIPT)(env.addEventListener, env.document, env.location)
    for (const el of els) listeners.error.forEach(f => f({ target: el }))
    listeners.load.forEach(f => f({}))
    t('the page\'s own script, every script failed at "//evil.example/a/b": it goes to "/evil.example/a", on the app\'s address', went === '/evil.example/a' && landsOn(String(went)) === ORIGIN, String(went))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n11. THE TAB'S WORD COUNTS ONLY WHERE NOTHING CAN BE STORED, AND NEVER IN A FRAME\n${line()}`)
{
    const tab = await import('../lib/tabMemory.ts')
    const FORGED = 'nippin:{"ok":"7616082b","lang":"zh"}', id = 'A'.repeat(43)
    type Shape = { path: string; name: string; storage: 'keeps' | 'refused' | 'full'; frame?: 'framed' | 'hidden' }
    const page = (o: Shape) => {
        const kept = new Map<string, string>(), calls: string[] = []
        const storage = {
            getItem: (k: string) => { calls.push(`get ${k}`); return kept.get(k) ?? null },
            setItem: (k: string, v: string) => { calls.push(`set ${k}`); if (o.storage === 'full') throw new Error('QuotaExceededError'); kept.set(k, v) },
            removeItem: (k: string) => { calls.push(`remove ${k}`); kept.delete(k) },
        }
        const w: Record<string, unknown> = { name: o.name, location: { pathname: o.path } }
        w.self = w
        if (o.frame === 'hidden') Object.defineProperty(w, 'top', { get() { throw new Error('SecurityError') } })
        else w.top = o.frame === 'framed' ? { name: 'the page around it' } : w
        if (o.storage === 'refused') Object.defineProperty(w, 'localStorage', { get() { throw new Error('SecurityError: The operation is insecure.') } })
        else w.localStorage = storage
        return { w, kept, calls }
    }
    const read = (o: Shape) => {
        const p = page(o)
        ;(globalThis as unknown as { window: unknown }).window = p.w
        try { const r = tab.tabRead(); return { ...p, ok: r.ok, lang: r.lang, framed: tab.isFramed() } }
        finally { delete (globalThis as unknown as { window?: unknown }).window }
    }
    const own = read({ path: '/catalog', name: FORGED, storage: 'keeps' })
    t('the app\'s own address, a browser that keeps what is stored, a tab name that carries the mark: it does not count — the gate stands', own.ok === undefined && own.lang === undefined, `ok ${own.ok}, lang ${own.lang}`)
    t('…and the look left nothing in the storage', own.kept.size === 0, [...own.kept.keys()].join(','))
    const fresh = read({ path: '/catalog', name: '', storage: 'keeps' })
    t('a first visit (the tab has no name): nothing is read and the storage is not touched', fresh.ok === undefined && fresh.calls.length === 0, fresh.calls.join(', '))
    const refused = read({ path: '/catalog', name: FORGED, storage: 'refused' }), full = read({ path: '/catalog', name: FORGED, storage: 'full' })
    t('a browser that refuses site data, or whose storage takes nothing: there the tab is the memory, and its word counts', refused.ok === '7616082b' && refused.lang === 'zh' && full.ok === '7616082b', `${refused.ok} / ${full.ok}`)
    const shared = read({ path: `/${id}/catalog`, name: FORGED, storage: 'keeps' })
    t('under a gateway path the tab is the memory too — and the shared storage is not touched to find that out', shared.ok === '7616082b' && shared.lang === 'zh' && shared.calls.length === 0, `ok ${shared.ok}; ${shared.calls.join(', ')}`)
    const framedCases = [read({ path: '/catalog', name: FORGED, storage: 'keeps', frame: 'framed' }), read({ path: '/catalog', name: FORGED, storage: 'refused', frame: 'framed' }),
        read({ path: `/${id}/catalog`, name: FORGED, storage: 'keeps', frame: 'framed' }), read({ path: `/${id}/`, name: FORGED, storage: 'keeps', frame: 'hidden' })]
    t('inside a frame the tab\'s word never counts — own address, refused storage, gateway path, and a frame that hides what is around it',
        framedCases.every(c => c.ok === undefined && c.lang === undefined && c.framed === true), framedCases.map(c => `${c.ok}/${c.framed}`).join(' '))
    t('a page that is nobody\'s frame is not taken for one', own.framed === false && shared.framed === false)
    // writing: both fields survive a change of one, whether or not the tab's word counts here
    const p = page({ path: '/catalog', name: FORGED, storage: 'keeps' })
    ;(globalThis as unknown as { window: unknown }).window = p.w
    tab.tabWrite({ lang: 'en' })
    delete (globalThis as unknown as { window?: unknown }).window
    t('writing one field keeps the other, also where the tab\'s word does not count', p.w.name === 'nippin:{"ok":"7616082b","lang":"en"}', String(p.w.name))
    const shell = code('components/Shell.tsx')
    t('the gate asks the stored mark first and the tab second', /\(!isSharedOrigin\(\) && readMark\(\) === FINE_PRINT_MARK\) \|\| tabRead\(\)\.ok === FINE_PRINT_MARK/.test(shell))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n12. INSIDE ANOTHER PAGE'S FRAME THE APP DRAWS A LINK AND NOTHING ELSE\n${line()}`)
{
    const providers = code('components/Providers.tsx')
    t('the outermost component asks whether the page is framed before anything of the app is put on it', /import \{ isFramed \} from '@\/lib\/tabMemory'/.test(providers) && /const \[framed, setFramed\] = useState<boolean \| null>\(null\)/.test(providers))
    t('framed: no wallet layer, no connection, no page — the link alone; unknown (the first render): nothing', /\{framed === null \? null : framed \? <Framed \/> : \(/.test(providers))
    t('framed: the endpoints are not probed either', /const f = isFramed\(\)\s*\n\s*setFramed\(f\)\s*\n\s*if \(!f\) void probeAll\(\)/.test(providers))
    t('the link opens the app\'s own address in the whole window, and hands the framing page nothing', /<a href=\{here\} target="_top" rel="noopener noreferrer">\{t\('framedOpen'\)\}<\/a>/.test(providers))
    t('its two sentences are in both languages', inBothLanguages('framedNotice') && inBothLanguages('framedOpen'))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n13. THE RPC FIELD DOES NOT SHOW THE READER'S KEY\n${line()}`)
{
    const field = code('components/RpcSettings.tsx')
    const keyed = 'https://rpc.example/v2/SECRETKEY123?key=ALSOSECRET456'   // (not the provider's usual name for the parameter: the tree's own scan refuses a keyed address in any file)
    t('the address as it may be shown: scheme, host and "…" — no path, no query', rpc.shownAddress(keyed) === 'https://rpc.example/…')
    t('the field starts empty: the stored address is not put back into it', /const \[http, setHttp\] = useState\(''\)/.test(field) && !/value=\{current/.test(field))
    t('what is stored is named in its place the way the table names it', /placeholder=\{current \? shownAddress\(current\.http\) : 'https:\/\/…'\}/.test(field))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n14. A TOKEN THAT CARRIES THE NAME NIPPIN IS MARKED AS NOT THE APP'S NIPPIN\n${line()}`)
{
    const alike = await import('../lib/nameAlike.ts')
    const is = (name: string | null, symbol: string | null, mint = 'So11111111111111111111111111111111111111112') => alike.namedLikeNippin(name, symbol, mint)
    const yes = [['NIPPIN', 'NIPPIN'], ['nippin', 'X'], ['Some coin', 'Nippin'], [' NIPPIN ', ''], ['\uff2e\uff29\uff30\uff30\uff29\uff2e', ''], ['N I P P I N', ''], ['N.I.P.P.I.N', ''], ['$NIPPIN', ''],
        ['NIPPIN 2.0', ''], ['Official Nippin', 'ONIP'], ['NIP\u200bPIN', ''], ['', 'NIPPIN\u202e'], ['N\u0406PP\u0406N', ''], ['\u039d\u0399\u03a1\u03a1\u0399\u039d', ''], ['NlPPlN', ''], ['N1PP1N', '']] as const
    const no = [['Nippon', 'NPN'], ['PIPPIN', 'PIP'], ['', ''], [null, null], ['Filler 13', 'F13'], ['NIP', 'PIN']] as const
    const missed = yes.filter(([n, s]) => is(n, s) !== true), wrong = no.filter(([n, s]) => is(n, s) !== false)
    t(`${yes.length} names and tickers that read NIPPIN — other case, spaces, dots, wide letters, hidden characters, look-alike letters, an addition before or after: marked`, missed.length === 0, missed.map(([n, s]) => JSON.stringify([n, s])).join(' '))
    t(`${no.length} that do not (Nippon, PIPPIN, nothing at all, the two halves in two fields): not marked`, wrong.length === 0, wrong.map(([n, s]) => JSON.stringify([n, s])).join(' '))
    t('the app\'s own NIPPIN is never marked, whatever its name says', is('NIPPIN', 'NIPPIN', burn.NIPPIN_MINT.toBase58()) === false)
    const detail = code('components/TokenDetail.tsx'), cat = code('components/Catalog.tsx'), box = code('components/BuySell.tsx')
    t('the token page says so beside the name', /const alike = namedLikeNippin\(title, ticker, mint\)/.test(detail) && /\{alike && <span className="not-nippin" data-testid="not-nippin">\{t\('notNippin'\)\}<\/span>\}/.test(detail))
    t('…and in the trade box, where the amount is named in the token\'s ticker', /<BuySell found=\{found\} damm=\{damm\} symbol=\{ticker\} alike=\{alike\} unitAlike=\{unitAlike\} \/>/.test(detail) && /\{alike && <div className="hint warn" data-testid="not-nippin-box">\{t\('notNippin'\)\}<\/div>\}/.test(box))
    t('the catalog says so in the row', /\{mint && namedLikeNippin\(r\.name, r\.symbol, mint\) && <span className="not-nippin">\{t\('notNippin'\)\}<\/span>\}/.test(cat))
    t('the sentence is in both languages', inBothLanguages('notNippin'))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n15. UNDER A GATEWAY PATH THE TEXT NAMES WHAT THE WALLET'S OWN CODE KEEPS\n${line()}`)
{
    const pkg = (rel: string) => { try { return String(readFileSync(join(root, 'node_modules', rel), 'utf8')) } catch { return '' } }
    const solflare = pkg('@solflare-wallet/sdk/lib/esm/index.js'), mobile = pkg('@solana-mobile/wallet-standard-mobile/lib/esm/index.browser.js')
    t('the two records are what the installed packages write: Solflare\'s chosen route, the mobile adapter\'s authorization', /solflarePreferredWalletAdapter/.test(solflare) && /SolanaMobileWalletAdapterDefaultAuthorizationCache/.test(mobile) && /localStorage/.test(mobile),
        `${/solflarePreferredWalletAdapter/.test(solflare)} / ${/SolanaMobileWalletAdapterDefaultAuthorizationCache/.test(mobile)}`)
    const doc = text('docs/app.md').replace(/\s+/g, ' ')
    t('docs/app.md names all three records by their keys',
        /`nippinWallet`/.test(doc) && /`solflarePreferredWalletAdapter`/.test(doc) && /`SolanaMobileWalletAdapterDefaultAuthorizationCache`/.test(doc))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n16. A LOST PAGE FINDS ITS WAY ALSO WHERE A MISSING FILE IS ANSWERED WITH A PAGE AND STATUS 200\n${line()}`)
{
    // Two of the three gateways the app names answer EVERY path a manifest does not know with the fallback page and
    // status 200 — also the scripts a lost page asks for. Such a file loads, is run, and fails on its first character:
    // no load error at the script element, an error at the window that names the file. The guard counts both.
    const { LOST_PATH_SCRIPT } = await import('../lib/lostPath.ts')
    const BASE = 'https://app.example', id = 'A'.repeat(43), mint = 'So11111111111111111111111111111111111111112'
    type Happened = { noLoad?: number[]; noScript?: number[]; times?: number; elsewhere?: string[] }
    const run = (pathname: string, scripts: number, h: Happened) => {
        const listeners: Record<string, ((e: unknown) => void)[]> = {}
        let went: string | null = null
        const dir = pathname.slice(0, pathname.lastIndexOf('/') + 1)
        const els = Array.from({ length: scripts }, (_, i) => ({ tagName: 'SCRIPT', src: `${BASE}${dir}_next/static/chunks/${i}.js` }))
        const win = { the: 'window' }
        const env = {
            addEventListener: (k: string, f: (e: unknown) => void) => { (listeners[k] ??= []).push(f) },
            // the page's scripts as the guard reads them: the `nomodule` one, which a current browser never asks for, is not among them
            document: { querySelectorAll: (sel: string) => /:not\(\[nomodule\]\)/.test(sel) ? els : [...els, { tagName: 'SCRIPT', src: `${BASE}${dir}_next/static/chunks/polyfills.js` }] },
            location: { pathname, replace: (to: string) => { went = to } },
        }
        new Function('addEventListener', 'document', 'location', LOST_PATH_SCRIPT)(env.addEventListener, env.document, env.location)
        const fire = (e: unknown) => listeners.error.forEach(f => f(e))
        for (const i of h.noLoad ?? []) fire({ target: els[i] })                                  // the file did not load (an error status): an error at its element
        for (const i of h.noScript ?? []) for (let n = 0; n < (h.times ?? 1); n++) fire({ target: win, filename: els[i].src, message: 'Uncaught SyntaxError: Unexpected token \'<\'' })   // it loaded and is no script: an error at the window, with the file's address
        for (const f of h.elsewhere ?? []) fire({ target: win, filename: f, message: 'Uncaught Error: something else' })
        listeners.load.forEach(f => f({}))
        return went
    }
    const all = (n: number) => Array.from({ length: n }, (_, i) => i)
    const lost = [run('/catalog/', 9, { noScript: all(9) }), run(`/token/${mint}`, 9, { noScript: all(9) }), run('/a/b', 9, { noScript: all(9) })]
    t('every script came back as a page with status 200: "/catalog/" goes to "/catalog", "/token/<mint>" to "/token?mint=<mint>", "/a/b" to "/a"',
        lost[0] === '/catalog' && lost[1] === `/token?mint=${mint}` && lost[2] === '/a', lost.map(String).join(' · '))
    t('…under a gateway path too', run(`/${id}/catalog/`, 9, { noScript: all(9) }) === `/${id}/catalog` && run(`/${id}/token/${mint}`, 9, { noScript: all(9) }) === `/${id}/token?mint=${mint}`)
    t('some scripts did not load and the rest are no scripts: it goes', run('/catalog/', 9, { noLoad: [0, 1, 2], noScript: [3, 4, 5, 6, 7, 8] }) === '/catalog')
    t('all but one: it stays — a page with one broken file is not a lost page, and a copy under a folder of its own is not sent away',
        run('/catalog/', 9, { noScript: all(8) }) === null && run('/apps/nippin/catalog', 9, { noScript: [4] }) === null && run('/catalog/', 9, { noLoad: all(4), noScript: [4, 5, 6, 7] }) === null)
    t('one script that throws fourteen times is one script: it stays', run('/catalog/', 9, { noScript: [0], times: 14 }) === null && run('/catalog/', 2, { noScript: [0], times: 14 }) === null)
    t('errors in files that are not this page\'s scripts do not count: an extension\'s file, another page\'s chunk, a chunk the page does not carry, no address at all',
        run('/catalog/', 3, { noScript: [0, 1], elsewhere: ['chrome-extension://abc/_next/static/chunks/2.js', `${BASE}/other/_next/static/chunks/2.js`, `${BASE}/catalog/_next/static/chunks/99.js`, ''] }) === null)
    t('a page where a page can be is never sent anywhere, whatever failed', run('/catalog', 9, { noScript: all(9) }) === null && run(`/${id}/token`, 9, { noLoad: all(9) }) === null && run('/', 9, { noScript: all(9) }) === null)
    t('a path that begins with two slashes, every script a page: it stays on the app\'s own address', run('//evil.example/a/b', 9, { noScript: all(9) }) === '/evil.example/a')
    t('the load errors alone still do it (status 404), and a page without scripts is left alone', run('/catalog/', 9, { noLoad: all(9) }) === '/catalog' && run('/catalog/', 0, {}) === null)
    t('the guard\'s text carries nothing that would end the script element it is written into', !/<\/script/i.test(LOST_PATH_SCRIPT) && !/<!--/.test(LOST_PATH_SCRIPT))
}

// ================================================================================================
// What the app SAYS and how it is laid out.
// ================================================================================================
/** A sentence of the dictionary as it is written there: 0 = English, 1 = Chinese. */
const said = (key: string, lang: 0 | 1) => [...text('lib/i18n.tsx').matchAll(new RegExp(`^\\s+${key}: '((?:[^'\\\\]|\\\\.)*)',`, 'gm'))][lang]?.[1] ?? ''
const css = () => text('app/globals.css')
/** The rules inside `@media (max-width: 640px) { … }` of the style sheet (the first such block: the phone's). */
const phoneRules = () => { const s = css(), a = s.indexOf('@media (max-width: 640px) {'); let depth = 0, i = s.indexOf('{', a); const from = i + 1; for (; i < s.length; i++) { if (s[i] === '{') depth++; else if (s[i] === '}' && --depth === 0) break } return s.slice(from, i) }

// ------------------------------------------------------------------------------------------------
console.log(`\n17. FOUR SENTENCES ABOUT MONEY SAY WHAT IS TRUE\n${line()}`)
{
    const panel = code('components/BurnPanel.tsx')
    t('the tile "Discount now" shows the discount against the pool now, with its sign — it may be negative', /const now = s \? discountNow\(s\) : null/.test(panel)
        && /data-testid="discount-now">\{now \? `\$\{now\.realBps < 0 \? '−' : '\+'\}\$\{pct\(Math\.abs\(now\.realBps\)\)\}%` : '—'\}/.test(panel))
    t('…and under it the ramp\'s figure, named as the ramp\'s and as priced at the hour\'s lowest rate — both languages', /data-testid="discount-ramp"[^>]*>\{t\('burnDiscountRamp', \{ pct: pct\(now\.rampBps\) \}\)\}/.test(panel)
        && /^ramp \{pct\}% · priced at the lowest rate of the last hour$/.test(said('burnDiscountRamp', 0)) && /\{pct\}%/.test(said('burnDiscountRamp', 1)) && /最低价/.test(said('burnDiscountRamp', 1)), `${said('burnDiscountRamp', 0)} / ${said('burnDiscountRamp', 1)}`)
    const star = [said('starsWhat', 0)], starZh = [said('starsWhat', 1)]
    t('the star box: "A star costs about $10 in NIPPIN, priced at the lowest rate of the last hour." — both languages',
        star.every(s => s.startsWith('A star costs about $10 in NIPPIN, priced at the lowest rate of the last hour.')) && starZh.every(s => /约 10 美元/.test(s) && /过去一小时的最低价/.test(s)), star[0].slice(0, 90))
    t('…the terms and the fees text say the same of the price',
        ['termsHow3'].every(k => /A star is about \{usd\} dollars of NIPPIN, priced at the lowest NIPPIN rate of the last hour/.test(said(k, 0)) && /过去一小时/.test(said(k, 1)))
        && ['feesStars1'].every(k => /at the lowest NIPPIN rate of the last hour, no discount/.test(said(k, 0)) && /过去一小时/.test(said(k, 1))))
    const lobby = code('app/page.tsx')
    t('the lobby\'s sign is "{pct}% creator fee", and so is its spoken name',
        /aria-label=\{`\$\{t\('badgeCreatorBig', \{ pct: creator \}\)\} \$\{t\('badgeCreatorSmall'\)\}`\}/.test(lobby) && said('badgeCreatorSmall', 0) === 'creator fee')
    {
        const say = damm.impactWorthSaying
        t('a sale of dust is not told "this pool is thin": a price impact is said above 1% — and only when the least that comes out is a thousand units or more',
            say(29.41, new BN(3)) === false && say(1.18, new BN(999)) === false && say(1.18, new BN(1_000)) === true && say(0.99, new BN(5_000_000)) === false && say(12, new BN(5_000_000)) === true
            && /impactWorthSaying\(\(quote as DammQuote\)\.priceImpactPct, quote\.minimumAmountOut\)/.test(code('components/BuySell.tsx')))
    }
    t('the launch form: "Launching costs about 0.075 SOL. 0.045 SOL of it goes to the NIPPIN burn." — the figures from the constants',
        said('launchFee', 0) === 'Launching costs about {total} SOL. {burn} SOL of it goes to the NIPPIN burn.' && /\{total\}/.test(said('launchFee', 1)) && /\{burn\}/.test(said('launchFee', 1))
        && dbc.launchTotalSol() === '0.075' && dbc.launchBurnSol() === '0.045' && /t\('launchFee', \{ total: launchTotalSol\(\), burn: launchBurnSol\(\) \}\)/.test(code('components/LaunchForm.tsx')),
        `${said('launchFee', 0)} · ${dbc.launchTotalSol()} / ${dbc.launchBurnSol()}`)
    t('…and the fine print names the rent as a figure', /\{rent\}/.test(said('feesLaunch1', 0)))
    t('…and it names what is not rent in that figure: 0.01 SOL that Metaplex\'s program charges for the metadata account (measured on mainnet: a fresh metadata account holds its rent and 10,000,000 lamports) — in both languages',
        /0\.01 SOL that Metaplex/.test(said('feesLaunch1', 0)) && /Metaplex[^。]*0\.01 SOL/.test(said('feesLaunch1', 1)) && /\{rent\}/.test(said('feesLaunch1', 1)) && /nobody’s fee/.test(said('feesLaunch1', 0)))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n18. A STATE HAS ITS OWN WORDS: A FULL CURVE, A FAILED READ, A PAYMENT, A REFUSAL\n${line()}`)
{
    const saved = { gai: conn.getAccountInfo, slot: conn.getSlot, bt: conn.getBlockTime, getPool: client.state.getPool, swapQuote: client.pool.swapQuote }
    try {
        conn.getAccountInfo = async () => null
        conn.getSlot = async () => 1
        conn.getBlockTime = async () => Math.floor(realNow() / 1000)
        client.state.getPool = async () => ({ poolState: { sqrtPrice: new BN('18446744073709551616'), activationPoint: new BN(0), config: new PublicKey(QUOTES.SOL.config) } })
        client.pool.swapQuote = () => { throw new Error('Pool is completed') }
        dbc.forgetFeeAccounts()
        const found = { address: kp(), configAddress: kp(), quote: QUOTES.SOL, config: {} } as unknown as import('../lib/dbc.ts').FoundPool
        const why = async (sell: boolean) => dbc.quoteSwap({ found, amountInRaw: new BN(1e9), sell, slippageBps: 100 }).then(() => 'quoted', e => String((e as Error).message))
        const [buy, sell] = [await why(false), await why(true)]
        t('a quote on a curve that is complete and not yet moved: its own key, buy and sell', buy === 'swapCurveGraduating' && sell === 'swapCurveGraduating', `${buy} / ${sell}`)
    } finally {
        conn.getAccountInfo = saved.gai; conn.getSlot = saved.slot; conn.getBlockTime = saved.bt; client.state.getPool = saved.getPool; client.pool.swapQuote = saved.swapQuote
        dbc.forgetFeeAccounts()
    }
    t('…the sentence and the status "graduating" are in both languages, and the token page shows the status for a full curve that has not moved',
        inBothLanguages('swapCurveGraduating') && inBothLanguages('statusGraduating') && /row\.isMigrated \? <span className="ok">\{t\('graduated'\)\}<\/span> : row\.progressPct >= 100 \? t\('statusGraduating'\) : t\('statusOnCurve'\)/.test(code('components/TokenDetail.tsx')))

    {
        const savedGai = conn.getAccountInfo
        try {
            conn.getAccountInfo = async () => { throw new Error('fetch failed') }
            const failed = await dbc.poolConfigOf(kp()).then(c => c === null ? 'no config' : 'a config', e => `thrown: ${String((e as Error).message)}`)
            conn.getAccountInfo = async () => null
            const absent = await dbc.poolConfigOf(kp()).then(c => c === null ? 'no config' : 'a config', () => 'thrown')
            t('a config that could not be READ is a failed read (thrown), an account that is not there is "no config"', failed === 'thrown: fetch failed' && absent === 'no config', `${failed} / ${absent}`)
        } finally { conn.getAccountInfo = savedGai }
        const detail = code('components/TokenDetail.tsx')
        t('…and the token page keeps the two apart by their keys, not by a sentence in the language of the moment', /setErr\('poolNotFoundMsg'\)/.test(detail) && /setErr\('tokenLoadFailed'\)/.test(detail)
            && /err === 'poolNotFoundMsg' \? t\('poolNotFoundMsg'\) : t\(isSharedOrigin\(\) \? 'tokenLoadFailedShared' : 'tokenLoadFailed'\)/.test(detail) && !/setErr\(t\(/.test(detail) && !/setErr\(e instanceof Error/.test(detail))
    }

    {
        const DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN', REG = process.env.NEXT_PUBLIC_REGISTRY_PROGRAM!
        const landed = describeTxError(new tx.TxError('failed', 'x', { code: 6099, program: DBC, signature: 'S' })), refused = describeTxError(new tx.TxError('simulationFailed', 'x', { code: 6099, program: DBC }))
        const regLanded = describeTxError(new tx.TxError('failed', 'x', { code: 7503, program: REG, signature: 'S' })), regRefused = describeTxError(new tx.TxError('simulationFailed', 'x', { code: 7503, program: REG }))
        t('a refusal that LANDED has its own sentence — "nothing but the network fee was paid" — Meteora\'s and the registry\'s, both languages',
            landed.key === 'txProgramRefusedLanded' && landed.params?.code === 6099 && regLanded.key === 'txRegistryRefusedLanded' && typeof regLanded.params?.name === 'string'
            && ['txProgramRefusedLanded', 'txRegistryRefusedLanded'].every(k => /nothing but the network fee was paid/.test(said(k, 0)) && /网络费/.test(said(k, 1))), `${landed.key} / ${regLanded.key}`)
        t('…a refusal in the simulation was never sent, and says so', refused.key === 'txProgramRefused' && regRefused.key === 'txRegistryRefused'
            && ['txProgramRefused', 'txRegistryRefused'].every(k => /Nothing was sent\.$/.test(said(k, 0))))
    }

    const box = code('components/BuySell.tsx')
    t('a buy\'s quote names what leaves the wallet in all, to the unit — the typed amount and the app\'s share — where the two differ',
        /const leaves = !sell && quote && quoteMatches && \(!quote\.appFeeRaw\.isZero\(\) \|\| jito\) \? buyLeaves\(\{ amountRaw: new BN\(quote\.inputs\.raw\), appFeeRaw: quote\.appFeeRaw, quoteKey: q\.key, jito \}\) : null/.test(box)
        && /\{leaves && <div className="hint" data-testid="trade-leaves">/.test(box) && /t\('tradeLeavesWallet', \{ total: rawToText\(leaves\.totalRaw, q\.decimals\), unit: q\.symbol \}\)/.test(box) && inBothLanguages('tradeLeavesWallet') && /\{total\} \{unit\}/.test(said('tradeLeavesWallet', 0)))

    const form = code('components/LaunchForm.tsx')
    t('a launch that fails after a paid upload says what the wallet paid for the files, and that a new attempt does not pay for them again',
        /\{st\.paidLamports > 0 && <div style=\{\{ fontSize: 13, marginTop: 8 \}\} data-testid="paid-then-failed">\{t\('paidThenFailed', \{ sol: \(st\.paidLamports \/ 1e9\)\.toFixed\(5\) \}\)\}<\/div>\}/.test(form)
        && /const fail = \(key: string, params\?: Params, sig: string \| null = null, detail\?: TxDetail\) => setSt\(\{ k: 'error', key, params, sig, paidLamports: paidSoFar\(\), detail \}\)/.test(form) && /const paidSoFar = \(\) => \{ notePayments\(\); return memo\.current\.paid\(\) \}/.test(form) && /notePayments = \(\) => memo\.current\.payments\(up\.signedTopUps, up\.creditedTopUp\)/.test(form) && !/setSt\(\{ k: 'error'/.test(form.replace(/const fail = [^\n]*/, '')) && inBothLanguages('paidThenFailed') && /\{sol\} SOL/.test(said('paidThenFailed', 0)))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n19. THE SMALL SENTENCES: WHERE NOTHING WAS SENT, WHAT WAS LEFT OUT, WHAT IS NOT READ YET, WHAT IS TOO SMALL TO SHOW\n${line()}`)
{
    const shell = code('components/Shell.tsx')
    t('with no endpoint a PAGE says that no endpoint answers — not "Nothing was sent." on a page where nothing was being sent', /\{t\('pageNoEndpoint'\)\} \{t\(shared \? 'rpcSeeFooterShared' : 'rpcSeeFooter'\)\}/.test(shell)
        && !/t\('txNoEndpoint'\)/.test(shell) && inBothLanguages('pageNoEndpoint') && !/sent/i.test(said('pageNoEndpoint', 0)) && /Nothing was sent/.test(said('txNoEndpoint', 0)))
    t('the note about left-out parts ends "The rest went through unchanged."', /\{what\}\. The rest went through unchanged\.$/.test(said('txStripped', 0)))
    const form = code('components/LaunchForm.tsx')
    t('…and a launch whose registration was left out says what that means: not in the catalog until someone trades the token through the app',
        /\(st\.unregistered \|\| st\.stripped\.some\(k => k === 'register' \|\| k === 'openChunk'\)\) && <div className="notice" data-testid="launch-not-registered">\{t\('launchNotRegistered'\)\}<\/div>/.test(form) && inBothLanguages('launchNotRegistered') && /catalog/.test(said('launchNotRegistered', 0)))
    {
        const trades = await import('../lib/trades.ts')
        const pool = kp()
        const sigs = Array.from({ length: 20 }, (_, i) => ({ signature: `sig${i}`, err: null }))
        const fake = { getSignaturesForAddress: async (_pool: unknown, o?: { before?: string }) => o?.before ? [] : sigs, getTransaction: async (s: string) => { const n = Number(s.slice(3)); if (n % 3 === 0) throw new Error('429 Too Many Requests'); if (n % 3 === 1) return null; return { meta: null, transaction: { message: {} } } } } as unknown as Connection
        const r = await trades.tradesPage({ curvePool: pool, dammPool: null, aIsBase: true, quote: QUOTES.SOL, cursor: null, limit: 20, conn: fake }).catch(e => ({ thrown: String(e) })) as { trades?: unknown[]; unread?: number; thrown?: string }
        t('a page of 20 signatures of which 7 reads were refused and 7 came back empty: the page says 14 were not read', r.unread === 14 && Array.isArray(r.trades), `unread ${r.unread}${r.thrown ? `, ${r.thrown}` : ''}`)
        const detail = code('components/TokenDetail.tsx')
        t('…the list says how many are missing and offers to read again; a first load that failed has the same button', /\{unread > 0 && \(/.test(detail) && /t\('tradesUnread', \{ n: unread \}\)/.test(detail)
            && (detail.match(/<button className="ghost" data-testid="trades-retry" onClick=\{\(\) => loadMore\(true\)\}/g) ?? []).length === 2 && inBothLanguages('tradesUnread') && inBothLanguages('tradesRetry'))
    }
    const claim = code('components/ClaimPanel.tsx')
    t('the claim panel says "Loading…" until its first read has answered', /const \[loaded, setLoaded\] = useState\(false\)/.test(claim) && /setLoaded\(true\)/.test(claim)
        && /\{!loaded && <div className="hint" style=\{\{ marginTop: 12 \}\} data-testid="claim-loading">\{t\('loading'\)\}<\/div>\}/.test(claim) && /\{loaded && nothing && !curveUnreadable/.test(claim))
    {
        const b = (await import('../lib/prices.ts')).belowShown
        t('an amount too small for the digits shown is known as such: 0.000012 at four digits, a lamport at six, half a cent at two — and zero, or what rounds to the last digit, is not',
            b(0.000012, 4) === true && b(0.000000001, 6) === true && b(0.004, 2) === true && b(0, 4) === false && b(0.00006, 4) === false && b(0.0001, 4) === false && b(12, 0) === false && b(0.4, 0) === true)
        const detail = code('components/TokenDetail.tsx'), box = code('components/BuySell.tsx')
        t('…the trade list and the trade box write "< 0.0001" and "< $0.01" there', /const least = \(v: number, max = 6, min = 0, lead = ''\) => belowShown\(v, max\) \? `< \$\{lead\}\$\{num\(10 \*\* -max, max, min\)\}` : `\$\{lead\}\$\{num\(v, max, min\)\}`/.test(detail)
            && /least\(r\.quote, 4\)/.test(detail) && /least\(d, 2, 2, '\$'\)/.test(detail) && /least\(r\.token, 0\)/.test(detail) && /belowShown/.test(box) && /least\(quote\.amountOut\)/.test(box))
        {
            // a guaranteed minimum is cut to the digits shown, never rounded up (`floorShown`) — held against whole-number arithmetic
            const floor = (await import('../lib/prices.ts')).floorShown
            const { lessJitoTip } = await import('../lib/handover.ts')
            const grids = [
                { name: 'SOL at six digits', decimals: 9, digits: 6, most: 100_000n * 10n ** 9n },
                { name: 'USDC at six', decimals: 6, digits: 6, most: 10n ** 9n * 10n ** 6n },
                { name: 'a token at six', decimals: 6, digits: 6, most: 10n ** 9n * 10n ** 6n },
                { name: 'NIPPIN at two', decimals: 6, digits: 2, most: 10n ** 9n * 10n ** 6n },
            ]
            let seed = 0x2545F491
            const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 2 ** 32 }
            const wrong: string[] = []
            let cases = 0, cut = 0
            for (const g of grids) {
                const step = 10n ** BigInt(g.decimals - g.digits)
                const want = (raw: bigint) => Number(raw / step) / 10 ** g.digits
                const edges = [0n, 1n, step - 1n, step, step + 1n, 2n * step - 1n, 1_005_000_000n, 1_004_999_999n, 290_000_000n, 123_456_999n, 999_999_999_999n, g.most - 1n, g.most]
                const raws = [...edges, ...Array.from({ length: 20_000 }, () => BigInt(Math.floor(rnd() * 2 ** 26)) * BigInt(Math.floor(rnd() * 2 ** 26)) % (g.most + 1n)), ...Array.from({ length: 5_000 }, () => BigInt(Math.floor(rnd() * 2_000_000_000)))]
                for (const raw of raws) {
                    cases++
                    const v = Number(raw.toString()) / 10 ** g.decimals        // as the boxes make the figure
                    const got = floor(v, g.digits)
                    if (got !== want(raw)) wrong.push(`${g.name}: ${raw} → ${got}, want ${want(raw)}`)
                    if (raw % step !== 0n) cut++
                    if (g.decimals === 9 && raw >= 100_000n) {                 // …and less Jito's tip, as a sell through Jito shows it
                        cases++
                        const tipped = floor(lessJitoTip(v, { unit: 'SOL', jito: true }), g.digits)
                        if (tipped !== want(raw - 100_000n)) wrong.push(`${g.name} less the tip: ${raw} → ${tipped}, want ${want(raw - 100_000n)}`)
                    }
                }
            }
            t(`"At least …" is cut to the digits shown and never rounded up: ${cases} amounts — lamports, USDC, token and NIPPIN units up to the largest a box takes, with and without Jito's tip — each equal to whole-number arithmetic`,
                wrong.length === 0 && cut > 20_000 && floor(0.1234569, 6) === 0.123456 && floor(1.005, 3) === 1.005 && floor(123.459999, 2) === 123.45 && floor(0.0000009, 6) === 0, wrong.slice(0, 2).join('; '))
            const swapBox = code('components/NippinSwap.tsx')
            t('…the trade box draws both its minimums through it — a buy\'s tokens, a sell\'s proceeds — and writes "< 0.000001" for one that is something and less than the last digit; the NIPPIN swap\'s minimum likewise',
                /const atLeast = \(v: number, max = 6\) => v > 0 && v < 10 \*\* -max \? `< \$\{num\(10 \*\* -max, max\)\}` : num\(floorShown\(v, max\), max\)/.test(box)
                && /t\('minKeep', \{ min: atLeast\(lessJitoTip\(quote\.minNetOut \?\? 0, \{ unit: q\.key, jito \}\)\), unit: unitOut, slippage: slippageBps \/ 100 \}\)/.test(box)
                && /t\('minGuaranteed', \{ min: atLeast\(Number\(quote\.minimumAmountOut\.toString\(\)\) \/ 10 \*\* TOKEN_DECIMALS\), unit: unitOut, slippage: slippageBps \/ 100 \}\)/.test(box)
                && !/min: least\(/.test(box) && /min: outAtLeast\(quote\.minOut\)/.test(swapBox) && !/min: out\(/.test(swapBox))
            const note = [...text('lib/i18n.tsx').matchAll(/^\s+sellLessFees: '((?:[^'\\]|\\.)*)',/gm)].map(m => m[1])
            t('a sell says of what it keeps what a buy says of what it takes — "Less the network’s own fee and rent." under its minimum, in both languages; no figure, no fee line',
                note.length === 2 && note[0] === 'Less the network’s own fee and rent.' && note[1] === '另需扣除网络自身的费用和租金。'
                && /\{t\('minKeep', [^\n]+\n(?:\s*\{\/\*[^\n]*\*\/\}\n)?\s*<div className="hint" data-testid="sell-less-fees">\{t\('sellLessFees'\)\}<\/div>/.test(text('components/BuySell.tsx'))
                && (box.match(/sellLessFees/g) ?? []).length === 1 && !/sellLessFees/.test(swapBox))
        }
    }
    const rpcField = code('components/RpcSettings.tsx'), launch = code('components/LaunchForm.tsx')
    t('the RPC field keeps the KEY of its refusal and translates it when drawn', /const \[err, setErr\] = useState<string \| null>\(null\)/.test(rpcField) && /\{err && <div className="hint err">\{t\(err\)\}<\/div>\}/.test(rpcField) && !/setErr\(t\(/.test(rpcField) && !/setErr\(sentence\(/.test(rpcField))
    t('the launch form keeps key and figures of its error, the key of its step and the kinds of what was left out', (launch.match(/\{failureText\(t, st\)\}/g) ?? []).length === 2 && !/\{t\(st\.key, st\.params\)\}/.test(launch) && !/k: 'error', msg: t\(/.test(launch) && !/step: t\('/.test(launch) && !/step: stepOf\(t\(/.test(launch)
        && /stripped: r\.built\.stripped\.map\(s => s\.kind\)/.test(launch) && /st\.stripped\.map\(k => t\(`optional_\$\{k\}`\)\)\.join\(t\('listSep'\)\)/.test(launch))
    t('six Chinese sentences say what the English ones say: the discount rises steadily (not in steps), the rebate is 返还 as everywhere, "paid out" is 发放, and the three claims that can be left out are collected INTO the burn vault (领取到销毁金库), as in English, and not from it',
        /逐渐上升/.test(said('feesBurn1', 1)) && !/阶梯上升/.test(said('feesBurn1', 1)) && /返还/.test(said('optional_reward', 1)) && !/返利/.test(text('lib/i18n.tsx')) && /也没有发放/.test(said('burnPriceMoved', 1)) && !/也没有付款/.test(said('burnPriceMoved', 1))
        && said('optional_claim', 1) === '将手续费领取到销毁金库' && said('optional_creationClaim', 1) === '将创建费领取到销毁金库' && said('optional_lpClaim', 1) === '将池子手续费领取到销毁金库'
        && ['optional_claim', 'optional_creationClaim', 'optional_lpClaim'].every(k => / into the burn vault$/.test(said(k, 0))))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n20. AN AMOUNT FIELD TAKES WHAT A CHINESE KEYBOARD TYPES\n${line()}`)
{
    const read = (s: string, decimals = 9) => { const r = amount.parseAmount(s, decimals, 100_000); return r.ok ? r.raw.toString() : r.error }
    t('full-width digits are the digits they stand for: "\uff11\uff12" is 12, "\uff10.\uff15" is 0.5', read('\uff11\uff12') === '12000000000' && read('\uff10.\uff15') === '500000000', `${read('\uff11\uff12')} / ${read('\uff10.\uff15')}`)
    t('the ideographic full stop, the full-width full stop and the full-width comma are the decimal separator: "1\u30025", "1\uff0e5", "1\uff0c5"', read('1\u30025') === '1500000000' && read('1\uff0e5') === '1500000000' && read('1\uff0c5') === '1500000000', `${read('1\u30025')} / ${read('1\uff0e5')} / ${read('1\uff0c5')}`)
    t('all together, as typed: "\uff11\uff12\u3002\uff13\uff14"', read('\uff11\uff12\u3002\uff13\uff14') === '12340000000')
    t('two separators are still one too many, whichever they are', read('1\u30022\u30023') === 'amountOneSeparator' && read('1.2\u30023') === 'amountOneSeparator')
    t('what is no digit of the amount stays refused: Arabic-Indic digits, a superscript, a hidden character, a full-width letter', read('\u0661\u0662') === 'amountDigitsOnly' && read('\u00b3') === 'amountDigitsOnly' && read('1\u200b') === 'amountDigitsOnly' && read('\uff21') === 'amountDigitsOnly')
    t('the rest: "1.5", ",5", "1e5", "-1", empty', read('1.5') === '1500000000' && read(',5') === '500000000' && read('1e5') === 'amountNoExponent' && read('-1') === 'amountNegative' && read('') === 'amountEmpty')
}

// ------------------------------------------------------------------------------------------------
console.log(`\n21. A PHONE, A KEYBOARD, A SCREEN READER\n${line()}`)
{
    const phone = phoneRules(), sheet = css()
    t('lists on a phone: the name column that stays put is narrow there, and the mark of a token named NIPPIN goes under the name', /\.catalog-table td\.name \{ max-width: 132px; \}/.test(phone) && /\.catalog-table \.not-nippin \{ display: block;/.test(phone))
    t('the token page on a phone: the trade box stands before the stars, the creator and the holders', /\.trade-side \{ order: -1; \}/.test(phone) && /<div className="stack trade-side">/.test(code('components/TokenDetail.tsx')))
    t('a token\'s banner has a fixed shape, three to one, whatever picture the document names', /\.token-banner \{[^}]*aspect-ratio: 3 \/ 1;[^}]*object-fit: cover;/.test(sheet)
        && /<TokenImage src=\{m\.banner\} alt="" data-testid="token-banner" className="token-banner" \/>/.test(code('components/TokenDetail.tsx')))
    const gate = code('components/Gate.tsx')
    t('the terms in the gate can be reached and scrolled by keyboard, and have a name', /<div className="gate-body" ref=\{boxRef\} tabIndex=\{0\} role="region" aria-label=\{t\('feesTitle'\)\}>/.test(gate) && /\.gate-body:focus-visible \{ outline:/.test(sheet))
    t('…and on an upright phone the window is wider and higher (86% of the width, 46% of the height, at least 300 px)', /\.gate-window \{ width: 86vw;/.test(phone)
        && /\.gate-window \{ max-height: none; flex: 0 0 auto; min-height: 0; height: max\(46vh, 300px\); \}/.test(sheet) && /\.gate-window \{ height: max\(46dvh, 300px\); \}/.test(sheet))
    t('the lobby\'s footer — the only way to the terms, Verify and the RPC field — is 14 px, white, with the ink\'s outline as the lobby\'s labels have it',
        /html\.lobby footer \{[^}]*font-size: 14px;[^}]*color: #fff;/.test(sheet) && /html\.lobby footer > a, html\.lobby footer \.verify-link \{[^}]*color: #fff;[^}]*font-size: 14px;[^}]*-webkit-text-stroke: 3px var\(--border\);[^}]*paint-order: stroke fill;/.test(sheet))
    t('…nothing lies behind the words — no band and no plate — and with the Verify card open on a phone the two are plain text again',
        !/html\.lobby footer \{[^}]*background:/.test(sheet) && !/html\.lobby footer > a, html\.lobby footer \.verify-link \{[^}]*background:/.test(sheet) && /html\.lobby\.verify-open footer > a, html\.lobby\.verify-open footer \.verify-link \{[^}]*-webkit-text-stroke: 0;/.test(phone))
    const form = code('components/LaunchForm.tsx'), burnPanel = code('components/BurnPanel.tsx'), swapBox = code('components/NippinSwap.tsx'), box = code('components/BuySell.tsx'), rpcField = code('components/RpcSettings.tsx')
    // (the name is each field's FIRST attribute, so that this reading of the source can see it; a tick box is named by the label around it)
    const unnamed = (src: string) => (src.match(/<(input|textarea)(?! aria-label=| type="checkbox")[^\n]{0,60}/g) ?? [])
    const fields = [form, burnPanel, swapBox, box, rpcField].flatMap(unnamed), named = [form, burnPanel, swapBox, box, rpcField].join('\n').match(/<(input|textarea) aria-label=/g) ?? []
    t(`every field of the build form, the burn boxes, the swap, the trade box and the RPC settings has a name a screen reader can say (${named.length} fields in the source)`, fields.length === 0 && named.length === 16, fields.slice(0, 2).join(' | ').slice(0, 160))
    t('…the two-way switches say which side is chosen: the quote of a launch, Buy/Sell, the swap\'s direction; the "+" has a name',
        /onClick=\{\(\) => setQuoteKey\(q\.key\)\} aria-pressed=\{quoteKey === q\.key\}/.test(form) && /onClick=\{\(\) => reset\(false\)\} disabled=\{tx\.busy\} aria-pressed=\{!sell\}/.test(box) && /onClick=\{\(\) => reset\(true\)\} disabled=\{tx\.busy\} aria-pressed=\{sell\}/.test(box)
        && /onClick=\{\(\) => reset\(\{ sell: false \}\)\} disabled=\{tx\.busy\} aria-pressed=\{!sell\}/.test(swapBox) && /onClick=\{\(\) => reset\(\{ sell: true \}\)\} disabled=\{tx\.busy\} aria-pressed=\{sell\}/.test(swapBox) && /aria-label=\{t\('linkAdd'\)\}/.test(form) && inBothLanguages('linkAdd'))
    t('…and the wallet button shows where the keyboard is', /\.wallet-adapter-button:not\(\[disabled\]\):focus-visible \{\s*outline: 3px solid var\(--accent\);/.test(text('app/wallet-adapter.css')))
    // the warning colour on white, by the WCAG formula
    {
        const hex = (/^\s+--warn: (#[0-9a-f]{6});/m.exec(sheet) ?? [])[1] ?? null   // not found: no colour was measured, and the check fails
        const lum = (h: string) => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
        const ratio = hex === null ? 0 : 1.05 / (lum(hex) + 0.05)
        t('the colour of the small warning texts stands at 4.5 to 1 or more on white', hex !== null && ratio >= 4.5 && /^\.hint\.warn \{ color: var\(--warn\); \}$/m.test(sheet), `${hex}: ${ratio.toFixed(2)} to 1`)
    }
    t('the Verify card open on a phone: the footer leaves the picture and flows under it, so its links cannot slide under the header', /document\.documentElement\.classList\.toggle\('verify-open', open\)/.test(code('components/Verify.tsx'))
        && /html\.lobby\.verify-open footer \{ position: static;/.test(phone))
}

console.log(`\n${line('=')}\n${failures === 0 ? `${checks} CHECKS, ALL PASS.` : `${failures} OF ${checks} CHECKS FAILED.`}\n${line('=')}`)
process.exit(failures ? 1 : 0)
