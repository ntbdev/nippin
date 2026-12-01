/**
 * STRESS TEST 2 — the curve at its edges
 *
 * Simulates a pool from the empty start to past the graduation
 * threshold, using the SDK's real swapQuote function. No network needed.
 *
 * What is checked:
 *   - the smallest possible buy (1 lamport)
 *   - a buy that would hit the threshold exactly
 *   - a buy that overshoots the threshold by a long way
 *   - buying to the end: does the curve really run empty?
 *   - selling out of the empty pool
 *   - selling more than exists on the curve
 *   - does the price stay monotonic?
 *   - is the fee right at every step?
 *
 *   node tests/run.mjs stress2-curve
 */
import BN from 'bn.js'
import { swapQuote, TokenDecimal } from '@meteora-ag/dynamic-bonding-curve-sdk'
import { build, QUOTES, START_FEE_BPS, END_FEE_BPS, PERIODS, DURATION } from '../scripts/build.mjs'

const c = build({ ...QUOTES.SOL, dec: TokenDecimal.NINE })
const Q64 = 2 ** 64
const px = (sp) => { const s = Number(sp.toString()) / Q64; return s * s * 10 ** (6 - 9) }
const NOW = new BN(Math.floor(Date.now() / 1000))
const CURVE_SUPPLY = 800_000_000
const num = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 0 })

const cfg = {
    collectFeeMode: c.collectFeeMode,
    sqrtStartPrice: c.sqrtStartPrice,
    migrationQuoteThreshold: c.migrationQuoteThreshold,
    migrationSqrtPrice: c.curve.at(-1).sqrtPrice,
    curve: c.curve,
    enableFirstSwapWithMinFee: c.enableFirstSwapWithMinFee,
    quoteTokenFlag: 0, transferFeeFlag: 0, transferFeeBasisPoints: 0,
    poolFees: {
        baseFee: c.poolFees.baseFee,
        dynamicFee: { initialized: 0, binStep: 0, variableFeeControl: 0 },
    },
}
const newPool = () => ({
    poolState: {
        sqrtPrice: c.sqrtStartPrice, quoteReserve: new BN(0),
        activationPoint: new BN(0), hasSwap: 0,
        volatilityTracker: { volatilityAccumulator: new BN(0) },
    },
})
/**
 * `actualInputAmount` is the amount AFTER the fee is deducted, so what
 * lands in quoteReserve — not the gross amount that leaves the wallet.
 * Gross = actualInputAmount + tradingFee + protocolFee. Confuse the two
 * and the fee looks like "money that was not taken" and the curve looks
 * capped.
 */
const buy = (pool, lamports) => swapQuote(pool, cfg, false, new BN(lamports), 300, false, NOW, false)
const gross = (r) => Number(r.actualInputAmount.toString())
    + Number(r.tradingFee.toString()) + Number(r.protocolFee?.toString() ?? 0)
const sell = (pool, raw) => swapQuote(pool, cfg, true, new BN(raw), 300, false, NOW, false)


let failures = 0
const t = (name, ok, note = '') => {
    if (!ok) failures++
    console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name.padEnd(50)}${note}`)
}
const line = (c2 = '-', n = 92) => c2.repeat(n)
const THRESHOLD = Number(c.migrationQuoteThreshold.toString())

console.log(line('='))
console.log('STRESS TEST 2 — THE CURVE AT ITS EDGES')
console.log(line('='))
console.log(`\n  Threshold: ${(THRESHOLD / 1e9).toFixed(2)} SOL   fee: ${START_FEE_BPS / 100}% -> ${END_FEE_BPS / 100}% in ${DURATION} s`)
console.log(`  Start price: ${px(c.sqrtStartPrice).toExponential(4)} SOL/token\n`)

// ------------------------------------------------------ 0. the fee ramp
// The pool below has activationPoint 0 and is quoted at NOW, so every
// other section sees the fee AFTER the ramp. This one quotes a pool that
// activated at NOW, t seconds later, and must see the ramp itself:
// START at t=0, one step down at t=DURATION/PERIODS, END from t=DURATION
// on, and END for ever after. Buys and sells alike.
console.log('\n\n0. THE ANTI-SNIPER RAMP\n' + line())
{
    const step = DURATION / PERIODS
    const drop = (START_FEE_BPS - END_FEE_BPS) / PERIODS   // bps per step
    const expectBps = (t) => START_FEE_BPS - Math.min(Math.floor(t / step), PERIODS) * drop
    const freshAtNow = () => ({ poolState: { ...newPool().poolState, activationPoint: NOW } })
    const feePctAt = (t, isSell) => {
        const at = NOW.addn(t)
        if (!isSell) {
            const r = swapQuote(freshAtNow(), cfg, false, new BN(1e9), 300, false, at, false)
            return (gross(r) - Number(r.actualInputAmount.toString())) / gross(r) * 100
        }
        // sell: buy first (fee in quote on the way in), then sell the tokens at `at`
        const b = swapQuote(freshAtNow(), cfg, false, new BN(1e9), 300, false, at, false)
        const after = { poolState: { ...freshAtNow().poolState, sqrtPrice: b.nextSqrtPrice,
            quoteReserve: new BN(b.actualInputAmount.toString()), hasSwap: 1 } }
        const r = swapQuote(after, cfg, true, b.outputAmount, 300, false, at, false)
        const fees = Number(r.tradingFee.toString()) + Number(r.protocolFee?.toString() ?? 0)
        return fees / (Number(r.outputAmount.toString()) + fees) * 100
    }
    console.log('  seconds after activation   expected    buy pays    sell pays')
    let allOk = true
    for (const t of [0, step - 1, step, 2 * step, DURATION / 2, DURATION - 1, DURATION, DURATION + 1, 3600, 86400 * 30]) {
        const want = expectBps(t) / 100
        const buyPct = feePctAt(t, false), sellPct = feePctAt(t, true)
        const ok = Math.abs(buyPct - want) < 0.002 && Math.abs(sellPct - want) < 0.002
        if (!ok) allOk = false
        console.log(`  ${String(t).padStart(10)} s             ${want.toFixed(3).padStart(7)}%  `
            + `${buyPct.toFixed(3).padStart(7)}%   ${sellPct.toFixed(3).padStart(7)}%${ok ? '' : '   <- OFF'}`)
    }
    t(`the fee starts at ${START_FEE_BPS / 100}% and reaches ${END_FEE_BPS / 100}% at ${DURATION} s, buys and sells`, allOk)
}

// ------------------------------------------------------ 1. the smallest buy
console.log('1. THE SMALLEST POSSIBLE BUY\n' + line())
for (const lam of [1, 2, 10, 100, 1000, 10_000]) {
    try {
        const r = buy(newPool(), lam)
        const out = Number(r.outputAmount.toString())
        const fee = Number(r.tradingFee.toString())
        console.log(`  ${String(lam).padStart(7)} lamports -> ${String(out).padStart(10)} raw tokens`
            + `   fee ${String(fee).padStart(4)}`
            + (out === 0 ? '   <- NOTHING FOR THE MONEY' : ''))
        if (lam === 1) t('1 lamport does not throw — and buys nothing: 0 raw tokens, the lamport is the fee', out === 0 && fee === 1, `${out} tokens, fee ${fee}`)
    } catch (e) {
        t(`${lam} lamports does not throw`, false, String(e.message).slice(0, 50))
    }
}

// ------------------------------------- 2. hit the threshold / overshoot it
console.log('\n\n2. HITTING AND OVERSHOOTING THE THRESHOLD\n' + line())
const probes = [
    [THRESHOLD - 1, 'one lamport under the threshold'],
    [THRESHOLD, 'exactly the threshold'],
    [THRESHOLD + 1, 'one lamport over'],
    [THRESHOLD * 2, 'twice as much'],
    [THRESHOLD * 100, 'a hundred times as much'],
]
const probed = []
for (const [lam, what] of probes) {
    try {
        const r = buy(newPool(), Math.round(lam))
        const net = Number(r.actualInputAmount.toString())
        const fee = gross(r) - net
        const out = Number(r.outputAmount.toString()) / 1e6
        probed.push({ what, paid: Math.round(lam), net, fee, out })
        console.log(`  ${what.padEnd(32)} paid ${(Math.round(lam) / 1e9).toFixed(2).padStart(9)} SOL`
            + `  into the curve ${(net / 1e9).toFixed(2).padStart(9)}`
            + `  fee ${(fee / 1e9).toFixed(3).padStart(7)}`
            + `  tokens ${num(out).padStart(13)}`)
    } catch (e) {
        console.log(`  ${what.padEnd(32)} THROWS: ${String(e.message).slice(0, 44)}`)
        probed.push({ what, thrown: String(e.message) })
    }
}
{
    const near = probed.slice(0, 3), far = probed.slice(3)
    t('a buy of the threshold’s size (one lamport under, exactly, one over) goes through: the fee is 0.9% of what is paid, the rest goes into the curve and stays under the threshold',
        near.length === 3 && near.every(p => !p.thrown && p.net + p.fee === p.paid && Math.abs(p.fee / p.paid - 0.009) < 1e-6 && p.net < THRESHOLD && p.out > 0 && p.out < CURVE_SUPPLY),
        near.map(p => p.thrown ? `${p.what}: ${p.thrown.slice(0, 30)}` : `${(p.net / 1e9).toFixed(3)}+${(p.fee / 1e9).toFixed(3)}`).join(' · '))
    t('twice the threshold and a hundred times it are refused by the SDK’s own sentence — not filled in part', far.length === 2 && far.every(p => /insufficient|liquidity/i.test(p.thrown ?? '') && !/TypeError|undefined|is not a function/i.test(p.thrown ?? '')), far.map(p => p.thrown?.slice(0, 40) ?? 'went through').join(' · '))
}

// How much SOL GROSS does graduation really take?
{
    let lo = THRESHOLD, hi = THRESHOLD * 2, found = null
    for (let i = 0; i < 60; i++) {
        const mid = Math.round((lo + hi) / 2)
        try { buy(newPool(), mid); lo = mid; found = mid } catch { hi = mid }
        if (hi - lo <= 1) break
    }
    t('the search finds the largest buy the curve takes in one go', found !== null && found > THRESHOLD, String(found))
    if (found) {
        const r = buy(newPool(), found)
        const net = Number(r.actualInputAmount.toString())
        const out = Number(r.outputAmount.toString()) / 1e6
        console.log(`\n  Largest buy the curve accepts in one go:`)
        console.log(`    gross     ${(found / 1e9).toFixed(4)} SOL`)
        console.log(`    net       ${(net / 1e9).toFixed(4)} SOL   (threshold ${(THRESHOLD / 1e9).toFixed(2)})`)
        console.log(`    tokens    ${num(out)} of ${num(CURVE_SUPPLY)}`)
        console.log(`    unsold    ${num(CURVE_SUPPLY - out)} tokens`)
        t('net reaches the threshold', net >= THRESHOLD * 0.999,
            `${(net / 1e9).toFixed(4)} of ${(THRESHOLD / 1e9).toFixed(2)} SOL`)
        console.log(`\n  -> Graduation takes about ${(found / 1e9).toFixed(2)} SOL GROSS,`)
        console.log(`     not ${(THRESHOLD / 1e9).toFixed(0)}. The difference is the fee.`)
    }
}

// --------------------------------------------- 3. step by step to the end
console.log('\n\n3. IN STEPS UP TO GRADUATION\n' + line())
let pool = newPool()
let totalNet = 0, totalGross = 0, totalTokens = 0, totalFee = 0
let lastPrice = 0, monotonic = true, steps = 0, stoppedBy = ''
const STEP = Math.round(THRESHOLD / 200)   // 200 buys of ~0.425 SOL
console.log('  progress      price SOL/token    tokens cumulative   fee cumulative')
for (let i = 0; i < 1000; i++) {
    let r
    try { r = buy(pool, STEP) }
    catch (e) { stoppedBy = String(e.message); break }
    const net = Number(r.actualInputAmount.toString())
    if (net === 0) { stoppedBy = 'takes nothing more'; break }
    totalNet += net
    totalGross += gross(r)
    totalTokens += Number(r.outputAmount.toString())
    totalFee += gross(r) - net
    pool = {
        poolState: {
            ...pool.poolState,
            sqrtPrice: r.nextSqrtPrice,
            quoteReserve: pool.poolState.quoteReserve.add(new BN(net)),
            hasSwap: 1,
        },
    }
    const p = px(r.nextSqrtPrice)
    if (p < lastPrice) monotonic = false
    lastPrice = p
    steps++
    if (i % 40 === 0) {
        console.log(`  ${(totalNet / THRESHOLD * 100).toFixed(1).padStart(8)}%`
            + `   ${p.toExponential(4).padStart(14)}`
            + `   ${num(totalTokens / 1e6).padStart(16)}`
            + `   ${(totalFee / 1e9).toFixed(4).padStart(14)} SOL`)
    }
}
console.log(`\n  ${steps} buys, then stopped: ${stoppedBy}`)
console.log(`  paid ${(totalGross / 1e9).toFixed(4)} SOL gross,`
    + ` of which ${(totalNet / 1e9).toFixed(4)} into the curve,`
    + ` ${(totalFee / 1e9).toFixed(4)} fee`)
t('price rises monotonically', monotonic, `${steps} buys`)
t('curve reaches the threshold', totalNet / THRESHOLD > 0.99,
    `${(totalNet / 1e9).toFixed(3)} of ${(THRESHOLD / 1e9).toFixed(2)} SOL = ${(totalNet / THRESHOLD * 100).toFixed(2)}%`)
t('tokens stay below the curve supply', totalTokens / 1e6 <= CURVE_SUPPLY,
    `${num(totalTokens / 1e6)} of ${num(CURVE_SUPPLY)}`)
const feePct = totalFee / totalGross * 100
t(`total fee after the ramp comes out at ${END_FEE_BPS / 100}%`, Math.abs(feePct - END_FEE_BPS / 100) < 0.02,
    `measured ${feePct.toFixed(4)}% (pool activated long ago)`)

// Is the curve exhausted afterwards?
try {
    const r = buy(pool, STEP)
    const net = Number(r.actualInputAmount.toString())
    t('past the threshold the curve takes nothing more', net === 0,
        net === 0 ? 'takes 0' : `still takes ${(net / 1e9).toFixed(6)} SOL`)
} catch (e) {
    t('past the threshold it refuses instead of capping', /insufficient|liquidity|curve|exceed|not enough|complete/i.test(String(e.message)) && !/TypeError|undefined|is not a function/i.test(String(e.message)), String(e.message).slice(0, 44))
}

// ------------------------------------------------------------- 4. selling
console.log('\n\n4. SELLING\n' + line())
// out of the empty pool
try {
    const r = sell(newPool(), 1_000_000)
    const out = Number(r.outputAmount.toString())
    t('selling out of an empty pool yields nothing', out === 0, `${out} lamports back`)
} catch (e) {
    t('selling out of an empty pool throws in a controlled way', /insufficient|liquidity|curve|exceed|not enough|zero|amount/i.test(String(e.message)) && !/TypeError|undefined|is not a function/i.test(String(e.message)), String(e.message).slice(0, 44))
}
// sell everything back
try {
    const r = sell(pool, totalTokens)
    const out = Number(r.outputAmount.toString())
    console.log(`  selling everything back: ${num(totalTokens / 1e6)} tokens`
        + ` -> ${(out / 1e9).toFixed(4)} SOL`)
    console.log(`  net paid in:             ${(totalNet / 1e9).toFixed(4)} SOL`)
    console.log(`  difference (fees):       ${((totalNet - out) / 1e9).toFixed(4)} SOL`
        + ` = ${((totalNet - out) / totalNet * 100).toFixed(3)}%`)
    t('selling back never returns more than was paid in', out <= totalNet,
        out <= totalNet ? '' : 'MONEY PRINTER')
} catch (e) {
    t('selling back does not throw', false, String(e.message).slice(0, 50))
}
// sell more than exists
for (const [amount, what] of [[2_000_000_000_000_000, 'twice the total supply'],
                              [totalTokens * 10, 'ten times our own holding']]) {
    try {
        const r = sell(pool, Math.round(amount))
        const taken = Number(r.actualInputAmount.toString())
        const out = Number(r.outputAmount.toString())
        console.log(`  ${what.padEnd(30)} -> takes ${num(taken / 1e6).padStart(16)} tokens`
            + `, gives ${(out / 1e9).toFixed(4).padStart(10)} SOL`)
        t(`${what}: gives no more than the pool holds`, out <= totalNet,
            out <= totalNet ? '' : `gives ${(out / 1e9).toFixed(2)} SOL out of a pool holding ${(totalNet / 1e9).toFixed(2)}`)
    } catch (e) {
        console.log(`  ${what.padEnd(30)} -> THROWS: ${String(e.message).slice(0, 40)}`)
        t(`${what}: refused by the SDK’s own sentence`, /insufficient|liquidity|exceed|not enough/i.test(String(e.message)) && !/TypeError|undefined|is not a function/i.test(String(e.message)), String(e.message).slice(0, 50))
    }
}

console.log('\n' + line('='))
console.log(failures === 0 ? 'NOTHING ANOMALOUS IN THE CURVE.' : `${failures} ANOMALY/ANOMALIES.`)
console.log(line('='))
process.exit(failures === 0 ? 0 : 1)
