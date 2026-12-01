/**
 * Random differential test: the program's arithmetic against the app's
 * mirror in lib/burn.ts, on inputs neither side chose.
 *
 * stress6 compares the two on hand-picked tables (the measured pool, one
 * pumped hour, one sequence of burns). Hand-picked points are where the
 * author expected trouble; this asks the program's own test binary for
 * 1,501 RANDOM cases a table — floors, USDC conversions, twenty random
 * histories and twenty random SEQUENCES of burns through the whole
 * decision (`price_burn`: the hour, the damped base, the allowance ring)
 * — and recomputes every one with the functions the panel uses. Any
 * difference means the app would show a floor the chain refuses, a
 * coverage the chain does not see, or a "max now" the chain does not pay.
 *
 * The table comes from `tests/properties.rs::emit_random_table`, which
 * is an integration test of the crate, so it calls exactly the exported
 * functions the burn paths call. It is asked twice: for its fixed table (the
 * same cases in every run) and for one from a seed drawn at this run — the
 * seed is printed, and NIPPIN_DIFF_SEED=<seed> repeats exactly that table.
 *
 *   npm run test:differential
 *
 * The sequences run at one fixed discount (200 bps, the value both
 * sides pass in) and the ramp itself is replayed in stress6 section 3g
 * against the program's own ramp table.
 */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import BN from 'bn.js'
import {
    priceFloor, usdcToLamports, historyScan, priceBurn, recordSample,
    RAMP_MAX_BPS, HISTORY_BUCKETS, BUCKET_SECONDS,
    type AllowanceState, type PriceHistory,
} from '../lib/burn.ts'

let bad = 0
let n = 0
let quiet = false   // the counter-test's own FAIL line is its proof, not a failure of this run
const fail = (what: string) => { bad++; if (!quiet) console.log(`  FAIL  ${what}`) }

/**
 * The program's table: `emit_random_table` of tests/properties.rs, from its own fixed seed or — NIPPIN_DIFF_SEED — from the
 * one given. DIFF_CRATE_DIR points the run at another copy of the crate: at a deliberately broken one this script fails.
 */
function table(seed: string | null): string[] {
    const run = spawnSync('cargo', [
        'test', '--manifest-path', 'programs/nippin-burn/Cargo.toml', '--features', 'no-entrypoint',
        '--test', 'properties', '--', '--nocapture', 'emit_random_table',
    ], { cwd: process.env.DIFF_CRATE_DIR ?? 'burn-program', encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NIPPIN_DIFF_SEED: seed ?? '' } })
    if (run.status !== 0) {
        console.log(run.stdout); console.log(run.stderr)
        throw new Error('cargo test did not run')
    }
    const out = run.stdout
    const begin = out.indexOf('RANDOM_TABLE_BEGIN')
    const end = out.indexOf('RANDOM_TABLE_END')
    if (begin < 0 || end < 0) throw new Error('no table in the test output')
    return out.slice(begin, end).split('\n').map(l => l.trim()).filter(Boolean).slice(1)
}

const emptyHistory = (): PriceHistory => ({
    bump: 0,
    buckets: Array.from({ length: HISTORY_BUCKETS }, () => ({ minute: 0, reserveQuote: new BN(0), reserveBase: new BN(0), refSol: new BN(0), refUsdc: new BN(0) })),
})
/** One table against the app's mirror. Counts into `n` and `bad`; says what the sequences did. */
function compare(lines: string[]): { seed: string | null; histories: number; sequences: number; accepted: number; refused: number } {
    let seed: string | null = null
    const histories = new Map<string, { now: number; buckets: PriceHistory['buckets']; queries: string[][] }>()
    const sequences = new Map<string, { t0: number; history: PriceHistory; steps: string[][] }>()
    // The sequences run at this fixed discount on both sides; the ramp that
    // chooses the live discount is compared in stress6, not here.
    const SEQ_DISCOUNT_BPS = 200
    let rampMax: number | null = null

    for (const line of lines) {
        const f = line.split(/\s+/)
        switch (f[0]) {
            case 'FLOOR': {
                // FLOOR i spend q b discount floor
                n++
                const got = priceFloor(new BN(f[2]), new BN(f[3]), new BN(f[4]), Number(f[5]))
                if (!got.eq(new BN(f[6]))) fail(`floor case ${f[1]}: spend ${f[2]} q ${f[3]} b ${f[4]} d ${f[5]}: program ${f[6]}, app ${got.toString()}`)
                break
            }
            case 'SEED':
                seed = f[1]
                break
            case 'RAMP_MAX_BPS':
                rampMax = Number(f[1])
                break
            case 'USDC': {
                // USDC i spend ref_sol ref_usdc lamports
                n++
                const got = usdcToLamports(new BN(f[2]), new BN(f[3]), new BN(f[4]))
                if (!got.eq(new BN(f[5]))) fail(`usdc->lamports ${f[2]} at ${f[3]}/${f[4]}: program ${f[5]}, app ${got.toString()}`)
                break
            }
            case 'HISTORY':
                histories.set(f[1], { now: Number(f[2]), buckets: [], queries: [] })
                break
            case 'SLOT': {
                const h = histories.get(f[1])!
                h.buckets.push({ minute: Number(f[2]), reserveQuote: new BN(f[3]), reserveBase: new BN(f[4]), refSol: new BN(0), refUsdc: new BN(0) })
                break
            }
            case 'HWM':
                histories.get(f[1])!.queries.push(f)
                break
            case 'SEQ':
                sequences.set(f[1], { t0: Number(f[2]), history: emptyHistory(), steps: [] })
                break
            case 'SEQ_SLOT': {
                // the slots as the program holds them, in account order
                const s = sequences.get(f[1])!
                const minute = Number(f[2])
                const idx = ((minute % HISTORY_BUCKETS) + HISTORY_BUCKETS) % HISTORY_BUCKETS
                s.history.buckets[idx] = { minute, reserveQuote: new BN(f[3]), reserveBase: new BN(f[4]), refSol: new BN(0), refUsdc: new BN(0) }
                break
            }
            case 'STEP':
                sequences.get(f[1])!.steps.push(f)
                break
            default:
                fail(`unknown line: ${line}`)
        }
    }

    if (rampMax !== RAMP_MAX_BPS) fail(`the ramp's ceiling differs: program ${rampMax}, app ${RAMP_MAX_BPS}`)
    else n++

    for (const [id, h] of histories) {
        if (h.buckets.length !== HISTORY_BUCKETS) { fail(`history ${id}: ${h.buckets.length} slots`); continue }
        const history: PriceHistory = { bump: 0, buckets: h.buckets }
        for (const q of h.queries) {
            // HWM i spend discount coverage best min_quote
            n++
            const got = historyScan(history, h.now, new BN(q[2]), Number(q[3]))
            if (got.coverage !== Number(q[4]) || !got.best.eq(new BN(q[5])) || !got.minQuote.eq(new BN(q[6])))
                fail(`history ${id} at ${h.now}, spend ${q[2]} d ${q[3]}: program coverage ${q[4]} best ${q[5]} min ${q[6]}, app ${got.coverage} / ${got.best.toString()} / ${got.minQuote.toString()}`)
        }
    }

    // The sequences: replay the program's steps on the app's mirror. Between
    // two steps the hour is recorded every minute at the step's reading (as
    // the program's table did); a refused step leaves history and allowance
    // as they were.
    let accepted = 0, refused = 0
    for (const [id, s] of sequences) {
        let history = s.history
        let st: AllowanceState = { head: 0, buckets: Array.from({ length: 13 }, () => new BN(0)), base: new BN(0), baseUnix: 0, rampOpenSince: 0, vaultSolFunded: false, vaultUsdcFunded: false }
        let prev = s.t0
        for (const f of s.steps) {
            // STEP i step t q b spend OK floor allowance paid_before base paid | REFUSED code base paid
            n++
            const t = Number(f[3]), q = new BN(f[4]), b = new BN(f[5]), spend = new BN(f[6])
            for (let m = prev + BUCKET_SECONDS; m <= t; m += BUCKET_SECONDS) {
                const rec = recordSample(history, m, q, b)
                if (!rec) { fail(`sequence ${id} step ${f[2]}: the mirror refused to record a reading the program accepted`); break }
                history = rec
            }
            prev = t
            const r = priceBurn(history, st, t, q, b, spend, SEQ_DISCOUNT_BPS)
            if (f[7] === 'OK') {
                if (!r.ok) { fail(`sequence ${id} step ${f[2]}: program accepted, app refused (${r.why})`); continue }
                accepted++
                const [floor, allowance, paidBefore, base, paid] = [f[8], f[9], f[10], f[11], f[12]].map(x => new BN(x))
                const paidNow = r.state.buckets.reduce((a, x) => a.add(x), new BN(0))
                if (!r.quote.floor.eq(floor) || !r.quote.allowance.eq(allowance) || !r.quote.paidBefore.eq(paidBefore)
                    || !r.state.base.eq(base) || !paidNow.eq(paid))
                    fail(`sequence ${id} step ${f[2]}: program floor ${floor} allowance ${allowance} paid_before ${paidBefore} base ${base} paid ${paid}; `
                        + `app ${r.quote.floor} / ${r.quote.allowance} / ${r.quote.paidBefore} / ${r.state.base} / ${paidNow}`)
                // the recording the program made inside price_burn stays
                history = recordSample(history, t, q, b) ?? history
                st = r.state
            } else {
                if (r.ok) { fail(`sequence ${id} step ${f[2]}: program refused (${f[8]}), app accepted`); continue }
                refused++
                const expect = { 7003: 'poolTooThin', 7010: 'historyThin', 7015: 'allowanceExhausted' }[Number(f[8]) as 7003 | 7010 | 7015]
                if (r.why !== expect) fail(`sequence ${id} step ${f[2]}: program refused with ${f[8]}, app with ${r.why}`)
                // nothing changes on a refusal; the program's printed state agrees
                const paidNow = st.buckets.reduce((a, x) => a.add(x), new BN(0))
                if (!st.base.eq(new BN(f[9])) || !paidNow.eq(new BN(f[10])))
                    fail(`sequence ${id} step ${f[2]}: after the refusal program base ${f[9]} paid ${f[10]}, app ${st.base} / ${paidNow}`)
            }
        }
    }
    return { seed, histories: histories.size, sequences: sequences.size, accepted, refused }
}

// 1. the fixed table: the same cases in every run — what a red line is compared with
const fixedLines = table(null)
const fixed = compare(fixedLines)
if (fixed.accepted === 0 || fixed.refused === 0) fail(`the sequences did not exercise both outcomes (${fixed.accepted} accepted, ${fixed.refused} refused)`)
const nFixed = n

// 2. a table from a seed nobody chose. The seed is printed; NIPPIN_DIFF_SEED=<seed> repeats exactly this table.
const freshSeed = process.env.NIPPIN_DIFF_SEED?.trim() || (BigInt.asUintN(62, BigInt('0x' + randomBytes(8).toString('hex'))) | 1n).toString()
const fresh = compare(table(freshSeed))
if (fresh.seed !== freshSeed) fail(`the second table was not built from the seed sent (${freshSeed}): it says ${fresh.seed}`)
if (fresh.accepted === 0 || fresh.refused === 0) fail(`seed ${freshSeed}: the sequences did not exercise both outcomes (${fresh.accepted} accepted, ${fresh.refused} refused)`)

// 3. The check has to be able to fail: the SAME comparison, run on one row of the fixed table whose expected floor is off by
//    one raw unit, must report that row and nothing else.
{
    const row = fixedLines.find(l => l.startsWith('FLOOR '))!.split(/\s+/)
    row[6] = new BN(row[6]).addn(1).toString()
    const badBefore = bad, nBefore = n
    quiet = true
    compare([row.join(' '), `RAMP_MAX_BPS ${RAMP_MAX_BPS}`])
    quiet = false
    const caught = bad - badBefore
    bad = badBefore; n = nBefore
    if (caught !== 1) fail(`the counter-test: a floor off by one raw unit made ${caught} differences, not 1 — the comparison is not comparing`)
    else console.log('  OK    counter-test: the same comparison, run on a row whose expected floor is off by one raw unit, reports exactly that row')
}

console.log(`\n  ${n} random cases compared: ${nFixed} of the fixed table (${fixed.histories} histories, ${fixed.sequences} burn sequences: ${fixed.accepted} accepted, ${fixed.refused} refused)`)
console.log(`  and ${n - nFixed} from the seed ${freshSeed} (${fresh.sequences} burn sequences: ${fresh.accepted} accepted, ${fresh.refused} refused; NIPPIN_DIFF_SEED=${freshSeed} repeats them), ${bad} differ.`)
if (bad) { console.log('  THE APP AND THE PROGRAM DISAGREE.'); process.exit(1) }
console.log('  The app computes what the program computes, on inputs neither side chose.')
