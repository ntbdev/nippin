/**
 * Compares the app's display values (lib/constants.ts) with the real
 * config (build.mjs).
 *
 * Why this file exists: the app's display values are a copy of the
 * config's, and a copy drifts. This checks it.
 *
 * constants.ts cannot import build.mjs: it runs in the browser and would
 * drag the whole SDK into the bundle. So the copy stays — but it must not
 * drift unnoticed.
 *
 *   node scripts/compare.mjs
 */
import { checkArgs, startedAs } from './args.mjs'
if (startedAs(import.meta.url)) checkArgs(process.argv.slice(2), { usage: 'usage: node scripts/compare.mjs   (no arguments)' })
import { spawnSync } from 'child_process'
// lib/constants.ts is TypeScript: re-run under Node's own loader when needed, as the launch scripts do
{
    const flags = Number(process.versions.node.split('.')[0]) < 23 ? ['--experimental-strip-types', '--no-warnings'] : []
    if (startedAs(import.meta.url) && flags.length && !process.execArgv.includes('--experimental-strip-types')) {
        const r = spawnSync(process.execPath, [...flags, process.argv[1], ...process.argv.slice(2)], { stdio: 'inherit' })
        process.exit(r.status ?? 1)
    }
}
import { PROTOCOL_FEE_PERCENT } from '@meteora-ag/dynamic-bonding-curve-sdk'
import {
    build, END_FEE_BPS, MIGRATED_POOL_FEE_BPS, COMPOUNDING_FEE_BPS,
    CREATOR_TRADING_FEE_PCT, CREATOR_LP_PCT, TOTAL_SUPPLY, QUOTES, DEV_BUY_ALLOWED,
    POOL_CREATION_FEE_SOL, START_FEE_BPS, DURATION,
} from './build.mjs'

// Meteora's share: the SDK's own constant — on the curve and in the migrated pool (the header of build.mjs)
const PROT = PROTOCOL_FEE_PERCENT / 100

const app = await import(new URL('../lib/constants.ts', import.meta.url).href)

/** A numeric constant of the app, as the app itself computes it. */
function fromApp(name) {
    return typeof app[name] === 'number' && Number.isFinite(app[name]) ? { value: app[name] } : { missing: true }
}

const pairs = [
    ['CURVE_FEE_PCT', END_FEE_BPS / 100, 'curve fee after the ramp, in per cent'],
    ['CURVE_START_FEE_PCT', START_FEE_BPS / 100, 'curve fee at the start of the ramp'],
    ['CURVE_RAMP_SECONDS', DURATION, 'length of the ramp, seconds'],
    ['LP_FEE_PCT', MIGRATED_POOL_FEE_BPS / 100, 'pool fee, in per cent'],
    ['COMPOUNDING_FEE_BPS', COMPOUNDING_FEE_BPS, 'share that compounds'],
    ['CREATOR_TRADING_FEE_PCT', CREATOR_TRADING_FEE_PCT, 'cTFP'],
    ['CREATOR_LP_PCT', CREATOR_LP_PCT, 'creator locked liquidity'],
    ['TOTAL_SUPPLY', TOTAL_SUPPLY, 'total supply'],
    ['POOL_CREATION_FEE_SOL', POOL_CREATION_FEE_SOL, 'fee to create a pool, in SOL'],
    ['PROTOCOL_SHARE', PROT, "Meteora's share, the SDK's constant"],
    ['TOKEN_DECIMALS', build(QUOTES.SOL).tokenDecimal, 'token decimals, as the config is built'],
]

/**
 * Threshold and decimals live in the app per quote currency, inside the
 * QUOTES object.
 */
function quoteFromApp(key, field) {
    const v = app.QUOTES?.[key]?.[field]
    return typeof v === 'number' && Number.isFinite(v) ? { value: v } : { missing: true }
}
const quotePairs = []
for (const [key, q] of Object.entries(QUOTES)) {
    quotePairs.push([`QUOTES.${key}.threshold`, quoteFromApp(key, 'threshold'),
        q.threshold, `threshold in ${key}`])
    // dec is an enum in the build (TokenDecimal) whose value is the number.
    quotePairs.push([`QUOTES.${key}.decimals`, quoteFromApp(key, 'decimals'),
        Number(q.dec), `decimals of ${key}`])
}

const line = (c = '-', n = 76) => c.repeat(n)
console.log(line('='))
console.log('COMPARE  app display  against  config')
console.log(line('='))
console.log(`\n  ${'constant'.padEnd(26)}${'app'.padStart(14)}${'config'.padStart(14)}  meaning`)
console.log('  ' + line('-', 74))

let failures = 0, compared = 0
for (const [name, want, meaning] of pairs) {
    compared++
    const a = fromApp(name)
    const ok = !a.missing && a.value === want
    if (!ok) failures++
    console.log(`  ${ok ? ' ' : '!'} ${name.padEnd(24)}`
        + String(a.missing ? 'MISSING' : a.value).padStart(14)
        + String(want).padStart(14) + '  ' + meaning)
}

// Threshold and decimals per quote currency.
for (const [name, a, want, meaning] of quotePairs) {
    compared++
    const ok = !a.missing && a.value === want
    if (!ok) failures++
    console.log(`  ${ok ? ' ' : '!'} ${name.padEnd(24)}`
        + String(a.missing ? 'MISSING' : a.value).padStart(14)
        + String(want).padStart(14) + '  ' + meaning)
}

// Derived display values, as shown on the page
const curveDist = END_FEE_BPS / 100 * (1 - PROT)
const lpDist = MIGRATED_POOL_FEE_BPS / 100 * (1 - PROT)
const crCurve = curveDist * CREATOR_TRADING_FEE_PCT / 100
const lpGross = lpDist * CREATOR_LP_PCT / 100
const lpCompound = lpGross * COMPOUNDING_FEE_BPS / 10000
console.log(`\n  What the app shows from this (the app's figure, the config's):`)
for (const [name, want, meaning] of [
    ['CREATOR_CURVE_RATE', crCurve, 'creator on the curve'],
    ['CREATOR_LP_RATE', lpGross - lpCompound, 'creator in pool, claimable'],
    ['LP_COMPOUND_RATE', lpCompound, 'compounding into the pool'],
    ['PLATFORM_CURVE_RATE', curveDist - crCurve, 'platform on the curve'],
    ['PLATFORM_LP_RATE', lpDist - lpGross, 'platform in the pool'],
]) {
    compared++
    const a = fromApp(name)
    const ok = !a.missing && Math.abs(a.value - want) < 1e-9
    if (!ok) failures++
    console.log(`  ${ok ? ' ' : '!'} ${name.padEnd(24)}${(a.missing ? 'MISSING' : a.value.toFixed(3) + '%').padStart(14)}${(want.toFixed(3) + '%').padStart(14)}  ${meaning}`)
}
console.log(`    dev buy at launch          ${DEV_BUY_ALLOWED ? 'offered' : 'not offered'}`)

const EXPECTED_VALUES = 20
if (compared !== EXPECTED_VALUES) { failures++; console.log(`  ! ${compared} values were compared, ${EXPECTED_VALUES} are this script's`) }
console.log('\n' + line('='))
if (failures === 0) {
    console.log(`COMPARE OK — ${compared} values agree.`)   // every row compared
} else {
    console.log(`${failures} MISMATCH(ES). The app shows something different from what the config does.`)
}
console.log(line('='))
process.exit(failures === 0 ? 0 : 1)
