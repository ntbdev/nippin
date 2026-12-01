// The NIPPIN swap (lib/nippinSwap.ts, lib/pumpswap.ts, lib/raydium.ts,
// lib/lookup.ts), OFFLINE: the market assembled from accounts captured on
// mainnet in two reads near slot 465,752,591 (tests/fixtures/swap-market.json:
// the pools and their vaults as read, the two users' own accounts under
// test addresses — only the owner field of a token account differs), every
// route's quote and transaction shape, the refusals, the price warning
// against the hour's mark, the stars paid in SOL/USDC, the transaction
// sizes with and without the lookup table. Nothing is read from the chain,
// nothing is signed. node tests/run.mjs swap.test
process.env.NEXT_PUBLIC_CLUSTER = 'mainnet-beta'
process.env.NEXT_PUBLIC_RPC_URL = 'https://api.mainnet-beta.solana.com'
process.env.NEXT_PUBLIC_CONFIG_SOL = '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo'
process.env.NEXT_PUBLIC_CONFIG_USDC = '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7'
process.env.NEXT_PUBLIC_BURN_PROGRAM = '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z'
process.env.NEXT_PUBLIC_REGISTRY_PROGRAM = 'AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg'
process.env.NEXT_PUBLIC_APP_FEE_WALLET = 'ETBJtqgQhryPyEttzJ7cybYXGGWQ2Rk3tbuC5GvQgz5s'   // the tests' fee wallet: the fixture's second user

import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, ComputeBudgetProgram, AddressLookupTableAccount, Keypair } from '@solana/web3.js'
import type { AccountInfo, TransactionInstruction } from '@solana/web3.js'
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token'
import BN from 'bn.js'
const swap = await import('../lib/nippinSwap.ts')
const pump = await import('../lib/pumpswap.ts')
const ray = await import('../lib/raydium.ts')
const lookup = await import('../lib/lookup.ts')
const burn = await import('../lib/burn.ts')
// the dynamic imports above are values; their TYPES come through these type-only imports (erased at run time)
import type { SwapMarket, SwapPair, SwapQuote } from '../lib/nippinSwap.ts'
import type { PumpBuyQuote, PumpSellQuote } from '../lib/pumpswap.ts'
import type { BurnState, PriceHistory } from '../lib/burn.ts'
const { appFeeOn } = await import('../lib/dbc.ts')
const { PUMP_AMM_PROGRAM_ID } = pump

let ok = 0, bad = 0
function t(name: string, cond: boolean, note = '') {
    if (cond) ok++; else bad++
    console.log(`  ${cond ? 'OK  ' : 'FAIL'}  ${name}${note ? '   ' + note : ''}`)
}
const line = () => '─'.repeat(70)
const bn = (x: bigint | number) => new BN(x.toString())
const fmt = (raw: BN, decimals: number) => (Number(raw.toString()) / 10 ** decimals).toFixed(decimals > 6 ? 2 : 6)

// --- the fixture ---------------------------------------------------------------------------
type Fixture = { capturedAt: string; nearSlot: number; feeWallet: string; users: Record<string, { user: string; accounts: { key: string; info: { owner: string; lamports: number; data: string } | null }[] }> }
const fixture = JSON.parse(readFileSync(new URL('./fixtures/swap-market.json', import.meta.url), 'utf8')) as Fixture
function marketOf(name: string) {
    const u = fixture.users[name]
    const user = new PublicKey(u.user)
    const keys = swap.swapMarketKeys(user)
    const infos: (AccountInfo<Buffer> | null)[] = u.accounts.map(a => a.info ? { owner: new PublicKey(a.info.owner), lamports: a.info.lamports, data: Buffer.from(a.info.data, 'base64'), executable: false } : null)
    return { user, keys, captured: u.accounts.map(a => a.key), market: swap.swapMarketFrom(user, infos), infos }
}
const T = marketOf('holder')     // a test address made from a hash (section 0); it holds NIPPIN; no WSOL, no USDC account
const A = marketOf('walletA')    // the fee wallet itself: a WSOL account, a USDC account, no NIPPIN account
const DEC = swap.TOKEN_DECIMALS

console.log(`\n0. THE FIXTURE (captured ${fixture.capturedAt} in two reads near slot ${fixture.nearSlot})\n${line()}`)
{
    t('the fixture names the fee wallet this test sets', fixture.feeWallet === process.env.NEXT_PUBLIC_APP_FEE_WALLET)
    t('its two users are test addresses: the fee wallet itself, and a point of the curve that is the sha256 of a sentence — a key for it exists nowhere',
        A.user.toBase58() === fixture.feeWallet && T.user.equals(new PublicKey(createHash('sha256').update('NIPPIN swap test: the holder #0').digest())) && PublicKey.isOnCurve(T.user.toBuffer()), T.user.toBase58())
    t('the keys the market reads today are the keys that were captured (same order)', T.keys.map(k => k.toBase58()).join() === T.captured.join() && A.keys.map(k => k.toBase58()).join() === A.captured.join())
    t('the pump state assembles: the pinned pool, 301 bytes, no extend needed', !!T.market.pump && T.market.pump.poolAccountInfo!.data.length === 301 && T.market.pump.poolKey.equals(burn.PUMP_POOL))
    t('the Raydium state assembles and is open', !!T.market.raydium && T.market.raydium.open)
    t('the fee wallet’s USDC account exists → USDC fees are charged', T.market.feeUsdcAccount !== null)
    t('the holder holds NIPPIN, no USDC account; wallet A the other way round', T.market.balances.NIPPIN.gtn(0) && !T.market.userUsdcExists && A.market.userUsdcExists && A.market.balances.NIPPIN.isZero())
    t('a placeholder user (no accounts of its own) reads the same pools with zero balances', (() => {
        const infos = T.infos.slice(); infos[7] = null; infos[8] = null; infos[12] = null; infos[13] = null   // the user's NIPPIN, WSOL, wallet, USDC
        const m = swap.swapMarketFrom(PublicKey.default, infos)
        return !!m.pump && !!m.raydium && m.balances.SOL.isZero() && m.balances.NIPPIN.isZero() && m.balances.USDC.isZero() && !m.userUsdcExists
    })())
    const broken = T.infos.slice(); broken[2] = null
    t('without the pump pool account there is no pump state (and no crash)', swap.swapMarketFrom(T.user, broken).pump === null)
    const foreign = T.infos.slice(); foreign[2] = { ...foreign[2]!, owner: SystemProgram.programId }
    t('a pool account owned by another program is refused', swap.swapMarketFrom(T.user, foreign).pump === null)
    const other = (find: PublicKey) => { const infos = T.infos.slice(), data = Buffer.from(infos[2]!.data), at = data.indexOf(find.toBuffer()); data[at] ^= 0xff; infos[2] = { ...infos[2]!, data }; return at >= 0 ? swap.swapMarketFrom(T.user, infos).pump : undefined }
    t('a pool account that names another base mint, another quote mint or another vault than the pinned ones is refused (four changed alone)',
        other(burn.NIPPIN_MINT) === null && other(burn.WSOL_MINT) === null && other(burn.PUMP_POOL_BASE_ACCOUNT) === null && other(burn.PUMP_POOL_QUOTE_ACCOUNT) === null)
    const noRay = T.infos.slice(); noRay[9] = null
    t('without the Raydium pool account there is no Raydium state', swap.swapMarketFrom(T.user, noRay).raydium === null)
}

// --- helpers for the shapes -------------------------------------------------------------------
const PUMP_BUY = Buffer.from('66063d1201daebea', 'hex'), PUMP_SELL = Buffer.from('33e685a4017f83ad', 'hex')
const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
function kind(ix: TransactionInstruction, m: SwapMarket): string {
    if (ix.programId.equals(SystemProgram.programId)) {
        const to = ix.keys[1]?.pubkey
        if (to?.equals(m.userWsolAccount)) return 'fund-wsol'
        if (to?.toBase58() === fixture.feeWallet) return 'fee-sol'
        return 'system'
    }
    if (ix.programId.equals(ATA_PROGRAM)) return 'create-' + (ix.keys[1].pubkey.equals(m.userWsolAccount) ? 'wsol' : ix.keys[1].pubkey.equals(m.userUsdcAccount) ? 'usdc' : ix.keys[1].pubkey.equals(m.userNippinAccount) ? 'nippin' : '?')
    if (ix.programId.equals(TOKEN_PROGRAM_ID)) {
        if (ix.data[0] === 17) return 'sync'
        if (ix.data[0] === 9) return 'close-wsol'
        if (ix.data[0] === 3) return ix.keys[1].pubkey.equals(m.feeUsdcAccount!) ? 'fee-usdc' : 'transfer'
        return 'token'
    }
    if (ix.programId.equals(PUMP_AMM_PROGRAM_ID)) return ix.data.subarray(0, 8).equals(PUMP_BUY) ? 'pump-buy' : ix.data.subarray(0, 8).equals(PUMP_SELL) ? 'pump-sell' : 'pump-?'
    if (ix.programId.equals(ray.RAYDIUM_AMM_V4)) return 'raydium'
    if (ix.programId.equals(burn.burnAddresses()!.program)) return 'star'
    return '?' + ix.programId.toBase58().slice(0, 6)
}
const shape = (ixs: TransactionInstruction[], m: SwapMarket) => ixs.map(ix => kind(ix, m)).join(' ')
const u64 = (b: Uint8Array, o: number) => new BN(b.subarray(o, o + 8), 'le')
const quoteOf = (m: SwapMarket, pair: SwapPair, sell: boolean, amount: number, slippageBps = 100) => {
    const [a, b] = swap.pairTokens(pair); const from = sell ? a : b
    return swap.quoteSwap(m, { pair, sell, amountRaw: new BN(Math.round(amount * 10 ** DEC[from])), slippageBps })
}
const isQuote = (q: ReturnType<typeof swap.quoteSwap>): q is SwapQuote => !('reason' in q)
type Wanted = { fee: { raw: BN; token: string }; raydium?: { amountIn: bigint; minOut: bigint }; pumpBuy?: { base: BN; maxQuote: BN }; pumpSell?: { base: BN; minQuote: BN } }
function amountsWrong(ixs: TransactionInstruction[], m: SwapMarket, want: Wanted): string {
    const wrong: string[] = []
    const of = (k: string) => ixs.filter(ix => kind(ix, m) === k)
    const feeSol = of('fee-sol'), feeUsdc = of('fee-usdc')
    if (want.fee.raw.isZero()) { if (feeSol.length + feeUsdc.length > 0) wrong.push('a fee transfer although the quote charges none') }
    else if (want.fee.token === 'SOL') { if (feeSol.length !== 1 || feeUsdc.length !== 0 || !u64(feeSol[0].data, 4).eq(want.fee.raw)) wrong.push(`the SOL fee transfer carries ${feeSol[0] ? u64(feeSol[0].data, 4) : 'nothing'}, the quote says ${want.fee.raw}`) }
    else if (feeUsdc.length !== 1 || feeSol.length !== 0 || !u64(feeUsdc[0].data, 1).eq(want.fee.raw)) wrong.push(`the USDC fee transfer carries ${feeUsdc[0] ? u64(feeUsdc[0].data, 1) : 'nothing'}, the quote says ${want.fee.raw}`)
    const rx = of('raydium')
    if (want.raydium) { if (rx.length !== 1 || !u64(rx[0].data, 1).eq(bn(want.raydium.amountIn)) || !u64(rx[0].data, 9).eq(bn(want.raydium.minOut))) wrong.push(`Raydium carries in ${rx[0] ? u64(rx[0].data, 1) : '-'} / minimum ${rx[0] ? u64(rx[0].data, 9) : '-'}, the leg says ${want.raydium.amountIn} / ${want.raydium.minOut}`) }
    else if (rx.length) wrong.push('a Raydium swap the quote has no leg for')
    const buys = of('pump-buy'), sells = of('pump-sell')
    if (want.pumpBuy) { if (buys.length !== 1 || !u64(buys[0].data, 8).eq(want.pumpBuy.base) || !u64(buys[0].data, 16).eq(want.pumpBuy.maxQuote)) wrong.push(`the pump buy carries out ${buys[0] ? u64(buys[0].data, 8) : '-'} / maximum in ${buys[0] ? u64(buys[0].data, 16) : '-'}, the leg says ${want.pumpBuy.base} / ${want.pumpBuy.maxQuote}`) }
    else if (buys.length) wrong.push('a pump buy the quote has no leg for')
    if (want.pumpSell) { if (sells.length !== 1 || !u64(sells[0].data, 8).eq(want.pumpSell.base) || !u64(sells[0].data, 16).eq(want.pumpSell.minQuote)) wrong.push(`the pump sell carries in ${sells[0] ? u64(sells[0].data, 8) : '-'} / minimum out ${sells[0] ? u64(sells[0].data, 16) : '-'}, the leg says ${want.pumpSell.base} / ${want.pumpSell.minQuote}`) }
    else if (sells.length) wrong.push('a pump sell the quote has no leg for')
    return wrong.join('; ')
}
const routeWrong = (ixs: TransactionInstruction[], m: SwapMarket, q: SwapQuote) => amountsWrong(ixs, m, {
    fee: q.appFee, raydium: q.legs.raydium,
    pumpBuy: q.legs.pump && !q.inputs.sell ? { base: q.amountOut, maxQuote: (q.legs.pump as PumpBuyQuote).maxQuote } : undefined,
    pumpSell: q.legs.pump && q.inputs.sell ? { base: q.amountIn, minQuote: (q.legs.pump as PumpSellQuote).minQuote } : undefined,
})

console.log(`\n1. NIPPIN–SOL AGAINST THE PUMP POOL\n${line()}`)
{
    const m = T.market
    const q = quoteOf(m, 'NIPPIN_SOL', false, 0.01)
    t('0.01 SOL buys NIPPIN: a quote', isQuote(q))
    if (isQuote(q)) {
        t('the app fee is 0.45% of what leaves the wallet, in SOL', q.appFee.raw.eq(appFeeOn(bn(10_000_000))) && q.appFee.token === 'SOL' && q.appFee.charged && q.appFee.raw.eq(new BN(45_000)))
        t('the pool is bought with the rest (budget = amount − fee)', q.legs.pump!.quote.eq(bn(10_000_000).sub(q.appFee.raw)))
        t('the buy is exact-out: minOut = amountOut (the max SOL in carries the slippage)', q.minOut.eq(q.amountOut) && (q.legs.pump as PumpBuyQuote).maxQuote.gt(q.legs.pump!.quote))
        t('about 49,000–51,000 NIPPIN for 0.01 SOL at the captured reserves', q.amountOut.gt(bn(49_000_000_000)) && q.amountOut.lt(bn(51_000_000_000)), fmt(q.amountOut, 6) + ' NIPPIN')
        t('pump’s fee is about 1.25% of the budget', Math.abs(Number(q.poolFees[0].raw.toString()) / Number(q.legs.pump!.quote.toString()) - 0.0125) < 0.0015, q.poolFees[0].raw.toString() + ' lamports')
        t('a small trade shows no impact', q.priceImpactBps < 5, `${q.priceImpactBps} bps`)
        const built = await swap.buildSwap(m, T.user, q)
        t('the shape: fee, create WSOL, fund, sync, [NIPPIN account exists], buy, close', shape(built.instructions, m) === 'fee-sol create-wsol fund-wsol sync pump-buy close-wsol', shape(built.instructions, m))
        const buy = built.instructions.find(ix => kind(ix, m) === 'pump-buy')!
        t('the buy carries baseOut and maxQuoteIn of the quote', u64(buy.data, 8).eq(q.amountOut) && u64(buy.data, 16).eq((q.legs.pump as PumpBuyQuote).maxQuote))
        const fund = built.instructions.find(ix => kind(ix, m) === 'fund-wsol')!
        t('the WSOL account is funded with maxQuoteIn, not more', u64(fund.data, 4).eq((q.legs.pump as PumpBuyQuote).maxQuote))
        const fee = built.instructions.find(ix => kind(ix, m) === 'fee-sol')!
        t('the fee transfer carries the app fee', u64(fee.data, 4).eq(q.appFee.raw))
        t('“at most” is the buy’s maximum SOL plus the app fee: what the two transfers can take together', !!q.maxIn && q.maxIn.eq((q.legs.pump as PumpBuyQuote).maxQuote.add(q.appFee.raw)) && q.maxIn.eq(u64(fund.data, 4).add(u64(fee.data, 4))), `${q.maxIn}`)
    }
    const qa = quoteOf(A.market, 'NIPPIN_SOL', false, 0.01)
    t('0.01 SOL buys NIPPIN for wallet A too: a quote', isQuote(qa))
    if (isQuote(qa)) {
        const built = await swap.buildSwap(A.market, A.user, qa)
        t('wallet A (no NIPPIN account yet): its creation rides along', shape(built.instructions, A.market).includes('create-nippin'), shape(built.instructions, A.market))
    }
    const s = quoteOf(m, 'NIPPIN_SOL', true, 1_000)
    t('1,000 NIPPIN sells for SOL: a quote', isQuote(s))
    if (isQuote(s)) {
        const leg = s.legs.pump as PumpSellQuote
        t('the fee is 0.45% of the SOL out, deducted: amountOut = quote − fee, minOut = min − fee', s.appFee.raw.eq(appFeeOn(leg.quote)) && s.amountOut.eq(leg.quote.sub(s.appFee.raw)) && s.minOut.eq(leg.minQuote.sub(s.appFee.raw)))
        t('about 0.00019 SOL for 1,000 NIPPIN', s.amountOut.gt(bn(170_000)) && s.amountOut.lt(bn(210_000)), fmt(s.amountOut, 9) + ' SOL')
        t('minOut < amountOut by the slippage', s.minOut.lt(s.amountOut) && s.minOut.gte(s.amountOut.muln(98).divn(100)))
        const built = await swap.buildSwap(m, T.user, s)
        t('the shape: create WSOL, sell, close, then the fee from the wallet', shape(built.instructions, m) === 'create-wsol pump-sell close-wsol fee-sol', shape(built.instructions, m))
        const sell = built.instructions.find(ix => kind(ix, m) === 'pump-sell')!
        t('the sell carries baseIn and minQuoteOut of the quote', u64(sell.data, 8).eq(s.amountIn) && u64(sell.data, 16).eq(leg.minQuote))
    }
    t('a sell so small the fee eats the minimum is refused as tooSmall', (() => { const r = quoteOf(m, 'NIPPIN_SOL', true, 0.000001); return !isQuote(r) && r.reason === 'tooSmall' })())
    t('without the pump state the pair is refused as noPump', (() => { const r = swap.quoteSwap({ ...m, pump: null }, { pair: 'NIPPIN_SOL', sell: false, amountRaw: bn(1e7), slippageBps: 100 }); return !isQuote(r) && r.reason === 'noPump' })())
    t('an empty amount is refused as amount', (() => { const r = swap.quoteSwap(m, { pair: 'NIPPIN_SOL', sell: false, amountRaw: new BN(0), slippageBps: 100 }); return !isQuote(r) && r.reason === 'amount' })())
}

console.log(`\n2. SOL–USDC AGAINST THE RAYDIUM POOL\n${line()}`)
{
    const m = A.market
    const q = quoteOf(m, 'SOL_USDC', true, 0.5)   // SOL → USDC
    t('0.5 SOL → USDC: a quote', isQuote(q))
    if (isQuote(q)) {
        const r = q.legs.raydium!
        t('the fee is 0.45% of the SOL in; the pool gets the rest', q.appFee.token === 'SOL' && q.appFee.raw.eq(appFeeOn(bn(500_000_000))) && r.amountIn === 500_000_000n - BigInt(q.appFee.raw.toString()))
        t('about 44–46 USDC at the captured reserves (≈ 90 USDC per SOL)', q.amountOut.gt(bn(40_000_000)) && q.amountOut.lt(bn(50_000_000)), fmt(q.amountOut, 6) + ' USDC')
        t('the quote equals the leg’s arithmetic (the Raydium test proves that against the program)', q.amountOut.eq(bn(r.amountOut)) && q.minOut.eq(bn(r.minOut)))
        t('Raydium’s fee is 0.25% of what it gets', bn(r.fee).eq(bn(r.amountIn).muln(25).addn(9_999).divn(10_000)))
        const built = await swap.buildSwap(m, A.user, q)
        t('the shape: fee, create WSOL (idempotent), fund, sync, [USDC exists], swap, close', shape(built.instructions, m) === 'fee-sol create-wsol fund-wsol sync raydium close-wsol', shape(built.instructions, m))
        const rx = built.instructions.find(ix => kind(ix, m) === 'raydium')!
        t('the swap carries amountIn and minOut of the leg, WSOL account in, USDC account out', u64(rx.data, 1).eq(bn(r.amountIn)) && u64(rx.data, 9).eq(bn(r.minOut)) && rx.keys[5].pubkey.equals(m.userWsolAccount) && rx.keys[6].pubkey.equals(m.userUsdcAccount))
        const fund = built.instructions.find(ix => kind(ix, m) === 'fund-wsol')!
        t('the WSOL account is funded with exactly the leg’s amountIn', u64(fund.data, 4).eq(bn(r.amountIn)), `${u64(fund.data, 4)} funded, ${r.amountIn} swapped`)
    }
    const b = quoteOf(m, 'SOL_USDC', false, 2)   // USDC → SOL
    t('2 USDC → SOL: a quote', isQuote(b))
    if (isQuote(b)) {
        const r = b.legs.raydium!
        t('the fee is 0.45% of the USDC in, charged (the fee wallet’s USDC account exists)', b.appFee.token === 'USDC' && b.appFee.charged && b.appFee.raw.eq(appFeeOn(bn(2_000_000))))
        t('about 0.021–0.023 SOL', b.amountOut.gt(bn(19_000_000)) && b.amountOut.lt(bn(25_000_000)), fmt(b.amountOut, 9) + ' SOL')
        const built = await swap.buildSwap(m, A.user, b)
        t('the shape: USDC fee, create WSOL, swap, close (the SOL lands in the wallet)', shape(built.instructions, m) === 'fee-usdc create-wsol raydium close-wsol', shape(built.instructions, m))
        const rx = built.instructions.find(ix => kind(ix, m) === 'raydium')!
        t('USDC account in, WSOL account out', rx.keys[5].pubkey.equals(m.userUsdcAccount) && rx.keys[6].pubkey.equals(m.userWsolAccount) && u64(rx.data, 1).eq(bn(r.amountIn)))
    }
    const noFeeAcc = { ...m, feeUsdcAccount: null }
    const b2 = quoteOf(noFeeAcc, 'SOL_USDC', false, 2)
    t('without the fee wallet’s USDC account the USDC fee is not charged, and the quote says so', isQuote(b2) && b2.appFee.raw.isZero() && !b2.appFee.charged && b2.legs.raydium!.amountIn === 2_000_000n)
    if (isQuote(b2)) { const built2 = await swap.buildSwap(noFeeAcc, A.user, b2); const wrong = routeWrong(built2.instructions, m, b2); t('… and the transaction built from it carries no fee transfer; the swap takes the whole 2 USDC', wrong === '' && shape(built2.instructions, m) === 'create-wsol raydium close-wsol', wrong || shape(built2.instructions, m)) }
    t('a closed pool is refused as raydiumClosed', (() => { const r = swap.quoteSwap({ ...m, raydium: { ...m.raydium!, open: false } }, { pair: 'SOL_USDC', sell: true, amountRaw: bn(1e8), slippageBps: 100 }); return !isQuote(r) && r.reason === 'raydiumClosed' })())
    t('no Raydium state is refused as noRaydium', (() => { const r = swap.quoteSwap({ ...m, raydium: null }, { pair: 'SOL_USDC', sell: true, amountRaw: bn(1e8), slippageBps: 100 }); return !isQuote(r) && r.reason === 'noRaydium' })())
}

console.log(`\n3. NIPPIN–USDC: TWO HOPS IN ONE TRANSACTION\n${line()}`)
{
    const m = A.market
    const q = quoteOf(m, 'NIPPIN_USDC', false, 2)   // USDC → SOL → NIPPIN
    t('2 USDC → NIPPIN: a quote with two hops', isQuote(q) && q.hops === 2)
    if (isQuote(q)) {
        const r = q.legs.raydium!, p = q.legs.pump as PumpBuyQuote
        t('the fee is 0.45% of the USDC in; the Raydium leg gets the rest', q.appFee.token === 'USDC' && r.amountIn === 2_000_000n - BigInt(q.appFee.raw.toString()))
        t('the buy’s maximum SOL never exceeds what the first leg guarantees at minimum', p.maxQuote.lte(bn(r.minOut)), `${p.maxQuote} ≤ ${r.minOut}`)
        t('the buy’s budget is the guaranteed minimum less the buy’s own slippage', p.quote.eq(bn(r.minOut).muln(10_000).divn(10_100)))
        t('about 100,000–110,000 NIPPIN for 2 USDC', q.amountOut.gt(bn(95_000_000_000)) && q.amountOut.lt(bn(115_000_000_000)), fmt(q.amountOut, 6) + ' NIPPIN')
        t('two pool fees, USDC then SOL', q.poolFees.length === 2 && q.poolFees[0].token === 'USDC' && q.poolFees[1].token === 'SOL')
        const built = await swap.buildSwap(m, A.user, q)
        t('the shape: USDC fee, create WSOL, Raydium, [create NIPPIN account], buy WITHOUT funding, close', shape(built.instructions, m) === 'fee-usdc create-wsol raydium create-nippin pump-buy close-wsol', shape(built.instructions, m))
        t('the note says the leftover WSOL comes back', built.note === 'wsolLeftoverReturns')
        const buy = built.instructions.find(ix => kind(ix, m) === 'pump-buy')!
        t('the buy’s maxQuoteIn is the budgeted maximum, its baseOut the quote', u64(buy.data, 16).eq(p.maxQuote) && u64(buy.data, 8).eq(q.amountOut))
    }
    const s = quoteOf(T.market, 'NIPPIN_USDC', true, 1_000)   // NIPPIN → SOL → USDC
    t('1,000 NIPPIN → USDC: a quote with two hops', isQuote(s) && s.hops === 2)
    if (isQuote(s)) {
        const r = s.legs.raydium!, p = s.legs.pump as PumpSellQuote
        t('the Raydium leg takes exactly the sell’s guaranteed minimum', r.amountIn === BigInt(p.minQuote.toString()))
        t('the fee is 0.45% of the USDC out, deducted', s.appFee.token === 'USDC' && s.appFee.raw.eq(appFeeOn(bn(r.amountOut))) && s.amountOut.eq(bn(r.amountOut).sub(s.appFee.raw)) && s.minOut.eq(bn(r.minOut).sub(s.appFee.raw)))
        t('about 0.017 USDC for 1,000 NIPPIN', s.amountOut.gt(bn(15_000)) && s.amountOut.lt(bn(20_000)), fmt(s.amountOut, 6) + ' USDC')
        const built = await swap.buildSwap(T.market, T.user, s)
        t('the shape: create USDC (the holder has none), create WSOL, sell WITHOUT close, Raydium, close, USDC fee', shape(built.instructions, T.market) === 'create-usdc create-wsol pump-sell raydium close-wsol fee-usdc', shape(built.instructions, T.market))
        const rx = built.instructions.find(ix => kind(ix, T.market) === 'raydium')!
        t('the Raydium swap takes the WSOL account in, the USDC account out, the sell’s minimum', rx.keys[5].pubkey.equals(T.market.userWsolAccount) && rx.keys[6].pubkey.equals(T.market.userUsdcAccount) && u64(rx.data, 1).eq(p.minQuote))
        t('the sell does not create the WSOL account twice and keeps no close inside', (built.instructions.filter(ix => kind(ix, T.market) === 'close-wsol').length === 1))
    }
    {
        const tiny = swap.quoteSwap(T.market, { pair: 'NIPPIN_USDC', sell: true, amountRaw: bn(100_000), slippageBps: 100 })
        const small = swap.quoteSwap(T.market, { pair: 'NIPPIN_USDC', sell: true, amountRaw: bn(150_000), slippageBps: 100 })
        const leg = pump.pumpSellQuote(T.market.pump!, bn(100_000), 100), rleg = leg ? ray.raydiumQuote(T.market.raydium!, BigInt(leg.minQuote.toString()), true, 100) : null
        t('0.1 NIPPIN → USDC: both legs quote, the guaranteed USDC is zero — refused as tooSmall', !!leg && !!rleg && rleg.minOut === 0n && !isQuote(tiny) && tiny.reason === 'tooSmall', isQuote(tiny) ? `quoted with a minimum of ${tiny.minOut}` : tiny.reason)
        t('0.15 NIPPIN → USDC is quoted, and its minimum is at least one unit', isQuote(small) && small.minOut.gten(1), isQuote(small) ? `${small.minOut}` : small.reason)
    }
    t('without the pump state: noPump; without Raydium: noRaydium', (() => {
        const a = swap.quoteSwap({ ...m, pump: null }, { pair: 'NIPPIN_USDC', sell: false, amountRaw: bn(2e6), slippageBps: 100 })
        const b = swap.quoteSwap({ ...m, raydium: null }, { pair: 'NIPPIN_USDC', sell: true, amountRaw: bn(1e9), slippageBps: 100 })
        return !isQuote(a) && a.reason === 'noPump' && !isQuote(b) && b.reason === 'noRaydium'
    })())
}

console.log(`\n4. THE SDK’S WRAPPING, TAKEN APART ONLY WHERE IT IS (pumpswap.ts)\n${line()}`)
{
    const s = T.market.pump!
    const q = pump.pumpBuyQuote(s, bn(10_000_000), 100)!
    const whole = await pump.pumpBuyIxs(s, q, 'wallet')
    const stripped = await pump.pumpBuyIxs(s, q, 'account')
    t('the SDK’s buy: create WSOL, fund, sync, buy, close (the holder’s NIPPIN account exists)', whole.length === 5 && stripped.length === 3)
    const same = (a: TransactionInstruction, b: TransactionInstruction) => a.programId.equals(b.programId) && Buffer.from(a.data).equals(Buffer.from(b.data)) && a.keys.length === b.keys.length
    t('“account” drops exactly the funding transfer and the SyncNative', whole[1].programId.equals(SystemProgram.programId) && whole[2].data[0] === 17 && same(stripped[0], whole[0]) && same(stripped[1], whole[3]) && same(stripped[2], whole[4]))
    t('a list without the funding transfer is refused, never silently rebuilt', (() => { try { pump.withoutFunding(stripped, s.userQuoteTokenAccount); return false } catch (e) { return /no funding transfer/.test(String(e)) } })())
    const sq = pump.pumpSellQuote(s, bn(1_000_000_000), 100)!
    const sellWhole = await pump.pumpSellIxs(s, sq, 'wallet'), sellOpen = await pump.pumpSellIxs(s, sq, 'account')
    t('the SDK’s sell: create WSOL, sell, close; “account” drops the close', sellWhole.length === 3 && sellOpen.length === 2 && sellWhole[2].data[0] === 9)
    t('a list without a close at the end is refused', (() => { try { pump.withoutClose(sellOpen, s.userQuoteTokenAccount); return false } catch (e) { return /no CloseAccount/.test(String(e)) } })())
    const forBase = pump.pumpBuyForBase(s, bn(1_000_000_000), 100)!
    t('an exact NIPPIN amount prices its maximum SOL; zero or negative → null', forBase.maxQuote.gtn(0) && pump.pumpBuyForBase(s, new BN(0), 100) === null && pump.pumpBuyQuote(s, new BN(-1), 100) === null)
    t('the spot reading takes the virtual correction off the vault (effective reserves)', pump.pumpSpot(s).quote.eq(s.poolQuoteAmount.add(s.pool.virtualQuoteReserves ?? new BN(0))))
}

console.log(`\n5. THE PRICE WARNING AGAINST THE HOUR’S MARK (5%)\n${line()}`)
{
    const s = T.market.pump!
    const spot = pump.pumpSpot(s)
    const now = 1_762_354_800   // some minute boundary
    const buckets = (sample: (i: number) => { q: BN; b: BN }) => Array.from({ length: burn.HISTORY_BUCKETS }, (_, i) => {
        const minute = Math.floor(now / 60) - i
        const idx = ((minute % burn.HISTORY_BUCKETS) + burn.HISTORY_BUCKETS) % burn.HISTORY_BUCKETS
        return { idx, minute, ...sample(i) }
    }).sort((a, b) => a.idx - b.idx).map(x => ({ minute: x.minute, reserveQuote: x.q, reserveBase: x.b, refSol: new BN(0), refUsdc: new BN(0) }))
    const state = (history: PriceHistory | null, q = spot.quote, b = spot.base): BurnState => ({
        poolQuoteRaw: q, poolNippinRaw: b, historyRaw: history, history: history ? { coverage: 60, canPress: true, newestAgeSeconds: 0, nowUnix: now } : null,
        refSolRaw: bn(T.market.raydium!.solReserve), refUsdcRaw: bn(T.market.raydium!.usdcReserve),
    } as unknown as BurnState)
    t('no burn state, or no history → no deviation, no warning', swap.markDeviation(null) === null && swap.markDeviation(state(null)) === null)
    {
        const unrecorded = swap.markUnrecorded
        const flatHour = buckets(() => ({ q: spot.quote, b: spot.base }))
        const never = flatHour.map(b => ({ ...b, minute: 0 })), stale = flatHour.map(b => ({ ...b, minute: b.minute - burn.HISTORY_BUCKETS }))
        t('an hour with no recorded minute — never written, or every minute older than the hour, or no history account: no deviation, and the box is told there is nothing to compare with',
            swap.markDeviation(state({ bump: 255, buckets: never })) === null && unrecorded(state({ bump: 255, buckets: never })) === true
            && unrecorded(state({ bump: 255, buckets: stale })) === true && unrecorded(state(null)) === true)
        t('…not when one minute is recorded, and not without a reading of the pool (nothing is known then)',
            unrecorded(state({ bump: 255, buckets: never.map((b, i) => i === 3 ? flatHour[3] : b) })) === false && unrecorded(state({ bump: 255, buckets: flatHour })) === false && unrecorded(null) === false
            && unrecorded({ poolQuoteRaw: null, poolNippinRaw: null, historyRaw: null, history: null } as unknown as BurnState) === false)
        const box = readFileSync(new URL('../components/NippinSwap.tsx', import.meta.url), 'utf8'), dict = readFileSync(new URL('../lib/i18n.tsx', import.meta.url), 'utf8')
        // the burn page's tile "Discount now" is the discount against the POOL'S PRICE NOW at the burn's minimum size — the ramp's
        // figure less what the hour's mark costs — and may be negative.
        {
            const now = burn.discountNow
            const ramped = (s: BurnState, bps: number) => ({ ...s, ramp: { discountBps: bps } }) as unknown as BurnState
            const flat = now(ramped(state({ bump: 255, buckets: flatHour }), 500))
            const risen = now(ramped(state({ bump: 255, buckets: buckets(i => i === 7 ? { q: spot.quote, b: spot.base.muln(108).divn(100) } : { q: spot.quote, b: spot.base }) }), 500))
            t('"Discount now": in a flat hour it is the ramp\'s 5%; with one minute of the hour 8% cheaper it is about −3% — below the pool\'s price now — under a ramp that still says 5%',
                !!flat && Math.abs(flat.realBps - 500) <= 1 && flat.rampBps === 500 && !!risen && risen.realBps < -200 && risen.realBps > -400 && risen.rampBps === 500, `flat ${flat?.realBps} bps, risen ${risen?.realBps} bps`)
            t('…and without a reading of the pool there is no figure', now({ poolQuoteRaw: null, poolNippinRaw: null, historyRaw: null, history: null } as unknown as BurnState) === null)
        }
        t('the swap box says it on the NIPPIN pairs, in both languages', /\{markUnrecorded\(burn\) && \(pair !== 'SOL_USDC'\) && \(\s*<div className="notice" style=\{\{ margin: '14px 0' \}\} data-testid="mark-none">\{t\('swapMarkNone'\)\}<\/div>/.test(box)
            && (dict.match(/^\s+swapMarkNone:/gm) ?? []).length === 2)
    }
    const flat = swap.markDeviation(state({ bump: 255, buckets: buckets(() => ({ q: spot.quote, b: spot.base })) }))!
    t('an hour at today’s price: deviation 0, no warning, coverage 60', !!flat && flat.bps === 0 && !flat.warn && flat.coverage === 60)
    // the hour's low: one minute had 8% more NIPPIN per SOL (a lower price) → the pool now is 8% ABOVE the mark
    const cheapMinute = buckets(i => i === 7 ? { q: spot.quote, b: spot.base.muln(108).divn(100) } : { q: spot.quote, b: spot.base })
    const above = swap.markDeviation(state({ bump: 255, buckets: cheapMinute }))!
    t('one minute 8% cheaper → now is ≈ 8% above the hour’s mark → warning', !!above && above.bps > 700 && above.bps < 900 && above.warn, `${above?.bps} bps`)
    const slightly = buckets(i => i === 7 ? { q: spot.quote, b: spot.base.muln(104).divn(100) } : { q: spot.quote, b: spot.base })
    const under = swap.markDeviation(state({ bump: 255, buckets: slightly }))!
    t('one minute 4% cheaper → ≈ 4% above → no warning (threshold 5%)', !!under && under.bps > 300 && under.bps < 500 && !under.warn, `${under?.bps} bps`)
    // the pool now 10% cheaper than every minute of the hour: below the mark, negative
    const below = swap.markDeviation(state({ bump: 255, buckets: buckets(() => ({ q: spot.quote, b: spot.base })) }, spot.quote, spot.base.muln(110).divn(100)))!
    t('the pool now 10% cheaper than the whole hour → ≈ −9% → warning the other way', !!below && below.bps < -800 && below.bps > -1000 && below.warn, `${below?.bps} bps`)
    t('the threshold constant is 5%', swap.MARK_WARNING_BPS === 500)
    t('the deviation is computed at the burn’s minimum size with discount zero (the program’s own arithmetic)', (() => {
        const n = burn.priceFloor(burn.MIN_BURN_LAMPORTS, spot.quote, spot.base, 0)
        return Math.abs(flat.now - burn.MIN_BURN_LAMPORTS.toNumber() / n.toNumber() * 10 ** burn.NIPPIN_DECIMALS) < 1e-9
    })())
}

console.log(`\n6. THE STARS, PAID WITH SOL OR USDC\n${line()}`)
{
    const m = A.market, s = m.pump!
    const spot = pump.pumpSpot(s)
    const now = 1_762_354_800
    const buckets = Array.from({ length: burn.HISTORY_BUCKETS }, (_, i) => {
        const minute = Math.floor(now / 60) - i
        return { idx: ((minute % burn.HISTORY_BUCKETS) + burn.HISTORY_BUCKETS) % burn.HISTORY_BUCKETS, minute }
    }).sort((a, b) => a.idx - b.idx).map(x => ({ minute: x.minute, reserveQuote: spot.quote, reserveBase: spot.base, refSol: new BN(0), refUsdc: new BN(0) }))
    const burnState = {
        poolQuoteRaw: spot.quote, poolNippinRaw: spot.base, historyRaw: { bump: 255, buckets }, history: { coverage: 60, canPress: true, newestAgeSeconds: 0, nowUnix: now },
        refSolRaw: bn(m.raydium!.solReserve), refUsdcRaw: bn(m.raydium!.usdcReserve),
    } as unknown as BurnState
    const p = burn.pricingInputs(burnState)!
    const cost3 = burn.starCost(3, p)!
    t('three stars cost three times one star in NIPPIN, at the mark', !!cost3 && cost3.cost.eq(cost3.one.muln(3)) && cost3.coverage === 60)
    const sol = swap.quoteStarSwap(m, burnState, 3, 'SOL', 1)
    t('three stars with SOL: a quote', !!sol && !('reason' in sol))
    if (sol && !('reason' in sol)) {
        t('the NIPPIN bought is the cost with the 1% margin, and the star may take at most that', sol.base.eq(burn.withSlippage(cost3.cost, 1)) && sol.maxNippin.eq(sol.base))
        t('the app fee is 0.45% of the buy’s expected cost, in SOL', sol.appFee.token === 'SOL' && sol.appFee.raw.eq(appFeeOn(sol.expectedIn.sub(sol.appFee.raw))))
        t('what leaves the wallet at most ≥ the expected (the slippage)', sol.maxIn.gte(sol.expectedIn))
        t('…and at most 1% more than the expected, at 1% slippage', sol.maxIn.lte(sol.expectedIn.muln(101).divn(100).addn(1)), `${fmt(sol.maxIn, 9)} against ${fmt(sol.expectedIn, 9)}`)
        t('three stars (30 USDC) cost about 0.3–0.4 SOL at ≈ 90 USDC per SOL', sol.expectedIn.gt(bn(280_000_000)) && sol.expectedIn.lt(bn(420_000_000)), fmt(sol.expectedIn, 9) + ' SOL')
        const mint = Keypair.generate().publicKey
        const ixs = (await swap.buildStarSwap(m, A.user, mint, sol))!
        t('the shape: SOL fee, [wallet A has a WSOL account], fund, sync, create NIPPIN account, buy, close, STAR', shape(ixs, m) === 'fee-sol fund-wsol sync create-nippin pump-buy close-wsol star', shape(ixs, m))
        const star = ixs[ixs.length - 1]
        t('the star instruction takes at most maxNippin, names three stars and the mint', star.data.length === 24 && u64(star.data, 8).eqn(3) && u64(star.data, 16).eq(sol.maxNippin) && star.keys[3].pubkey.equals(mint), `data ${star.data.length} bytes`)
        const wrong = amountsWrong(ixs, m, { fee: sol.appFee, pumpBuy: { base: sol.base, maxQuote: sol.legs.pumpMaxQuote } })
        t('the amounts: the SOL fee transfer carries the quote’s fee, the buy the NIPPIN and the maximum SOL of the quote', wrong === '', wrong)
        const fundStar = ixs.find(ix => kind(ix, m) === 'fund-wsol')!
        t('“at most” is the buy’s maximum SOL plus the fee, and the WSOL account is funded with exactly that maximum', sol.maxIn.eq(sol.legs.pumpMaxQuote.add(sol.appFee.raw)) && u64(fundStar.data, 4).eq(sol.legs.pumpMaxQuote))
    }
    const usdc = swap.quoteStarSwap(m, burnState, 2, 'USDC', 1)
    t('two stars with USDC: a quote through the SOL leg', !!usdc && !('reason' in usdc) && !!usdc.legs.raydium)
    if (usdc && !('reason' in usdc)) {
        const r = usdc.legs.raydium!
        t('the Raydium leg’s guaranteed minimum covers the buy’s maximum SOL', r.minOut >= BigInt(usdc.legs.pumpMaxQuote.toString()))
        t('two stars cost about 20–22 USDC plus the fee', usdc.expectedIn.gt(bn(19_000_000)) && usdc.expectedIn.lt(bn(23_000_000)), fmt(usdc.expectedIn, 6) + ' USDC')
        t('the app fee is in USDC, charged', usdc.appFee.token === 'USDC' && usdc.appFee.charged && usdc.appFee.raw.gtn(0))
        const ixs = (await swap.buildStarSwap(m, A.user, Keypair.generate().publicKey, usdc))!
        t('the shape: USDC fee, create WSOL, Raydium, create NIPPIN account, buy WITHOUT funding, close, STAR', shape(ixs, m) === 'fee-usdc create-wsol raydium create-nippin pump-buy close-wsol star', shape(ixs, m))
        const wrong = amountsWrong(ixs, m, { fee: usdc.appFee, raydium: usdc.legs.raydium, pumpBuy: { base: usdc.base, maxQuote: usdc.legs.pumpMaxQuote } })
        t('the amounts: the USDC fee transfer, the Raydium leg’s in and minimum, the buy’s NIPPIN and maximum SOL — each the quote’s', wrong === '', wrong)
        t('the fee is 0.45% of the USDC the Raydium leg takes, and “at most” is that USDC plus the fee', usdc.appFee.raw.eq(appFeeOn(bn(r.amountIn))) && usdc.maxIn.eq(bn(r.amountIn).add(usdc.appFee.raw)))
    }
    {
        const noFee = { ...m, feeUsdcAccount: null }
        const q0 = swap.quoteStarSwap(noFee, burnState, 2, 'USDC', 1)
        t('two stars with USDC, no fee account: the quote says zero fee, not charged, and “at most” is the Raydium leg’s USDC alone', !!q0 && !('reason' in q0) && q0.appFee.raw.isZero() && !q0.appFee.charged && q0.maxIn.eq(bn(q0.legs.raydium!.amountIn)), q0 && !('reason' in q0) ? `fee ${q0.appFee.raw}` : 'no quote')
        if (q0 && !('reason' in q0)) {
            const ixs0 = (await swap.buildStarSwap(noFee, A.user, Keypair.generate().publicKey, q0))!
            const wrong0 = amountsWrong(ixs0, m, { fee: q0.appFee, raydium: q0.legs.raydium, pumpBuy: { base: q0.base, maxQuote: q0.legs.pumpMaxQuote } })
            t('… and its transaction carries no fee transfer', wrong0 === '' && !shape(ixs0, m).includes('fee-') && !shape(ixs0, m).includes('transfer'), wrong0 || shape(ixs0, m))
        }
    }
    t('eleven stars through a swap are refused (at most ten)', swap.quoteStarSwap(m, burnState, 11, 'SOL', 1) === null && swap.MAX_STARS_APP === 10)
    t('no burn state → null; no pump → noPump', swap.quoteStarSwap(m, null, 1, 'SOL', 1) === null && (() => { const r = swap.quoteStarSwap({ ...m, pump: null }, burnState, 1, 'SOL', 1); return !!r && 'reason' in r && r.reason === 'noPump' })())
    // raydiumForOut: the inversion
    const want = 50_000_000n
    const inv = swap.raydiumForOut(m.raydium!, want, 100)!
    t('raydiumForOut: the minimum output at 1% covers the wanted lamports', !!inv && inv.minOut >= want, `${inv?.minOut} ≥ ${want}`)
    t('and one USDC unit less would not', (() => { const less = ray.raydiumQuote(m.raydium!, inv.amountIn - 1n, false, 100); return !!less && less.minOut < want })())
    t('an output beyond the reserve → null', swap.raydiumForOut(m.raydium!, m.raydium!.solReserve, 100) === null)
}

console.log(`\n7. SIZES: WITH AND WITHOUT THE LOOKUP TABLE\n${line()}`)
{
    const m = A.market
    const addresses = lookup.lookupTableAddresses({ coinCreator: m.pump!.pool.coinCreator })
    const recipients = m.pump!.globalConfig.protocolFeeRecipients.filter(k => !k.equals(PublicKey.default))
    for (const r of recipients) addresses.push(r, getAssociatedTokenAddressSync(burn.WSOL_MINT, r, true, TOKEN_PROGRAM_ID))
    const table = new AddressLookupTableAccount({ key: Keypair.generate().publicKey, state: { deactivationSlot: BigInt('0xffffffffffffffff'), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, authority: undefined, addresses } })
    t('the table holds under 256 addresses (its limit), the static part deduplicated', addresses.length < 256 && new Set(addresses.map(k => k.toBase58())).size === addresses.length, `${addresses.length} entries`)
    t('the table carries the rewards pot and the instructions sysvar', addresses.some(k => k.equals(burn.burnAddresses()!.pot)) && addresses.some(k => k.equals(burn.INSTRUCTIONS_SYSVAR)))
    const size = (ixs: TransactionInstruction[], tables: AddressLookupTableAccount[]) => {
        const msg = new TransactionMessage({ payerKey: A.user, recentBlockhash: '11111111111111111111111111111111', instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...ixs] }).compileToV0Message(tables)
        try { return new VersionedTransaction(msg).serialize().length } catch { return Infinity }   // too big to serialise at all
    }
    const routes: [SwapPair, boolean, number][] = [['NIPPIN_SOL', false, 0.01], ['NIPPIN_SOL', true, 1_000], ['SOL_USDC', true, 0.02], ['SOL_USDC', false, 2], ['NIPPIN_USDC', false, 2], ['NIPPIN_USDC', true, 1_000]]
    for (const [pair, sell, amount] of routes) {
        const mm = sell && pair !== 'SOL_USDC' ? T.market : m
        const user = mm === T.market ? T.user : A.user
        const q = quoteOf(mm, pair, sell, amount)
        if (!isQuote(q)) { t(`${pair} ${sell ? 'sell' : 'buy'} quotes`, false, q.reason); continue }
        const built = await swap.buildSwap(mm, user, q)
        { const wrong = routeWrong(built.instructions, mm, q); t(`${pair} ${sell ? 'sell' : 'buy '}: the fee transfer carries the quote’s fee and every pool instruction its leg’s amounts`, wrong === '', wrong) }
        const without = size(built.instructions, []), withT = size(built.instructions, [table])
        if (q.hops === 1) t(`${pair} ${sell ? 'sell' : 'buy '}: one hop fits without the table`, without <= 1232 && withT < without, `${without} → ${withT} bytes`)
        else t(`${pair} ${sell ? 'sell' : 'buy '}: two hops need the table — over 1,232 without, well under with`, without > 1232 && withT <= 1000, `${without} → ${withT} bytes`)
    }
    t('without NEXT_PUBLIC_LOOKUP_TABLE there is no table address and the reader yields []', lookup.lookupTableAddress() === null && (await lookup.lookupTables()).length === 0)
}

console.log(`\n${line()}\n${bad === 0 ? 'THE SWAP HOLDS' : `${bad} PROBLEM(S)`}: ${ok} OK, ${bad} failed.`)
process.exit(bad === 0 ? 0 : 1)
