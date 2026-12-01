/**
 * STRESS TEST 6 — the buy-and-burn, and whether its parts agree
 *
 * Three things can go wrong here that nothing else catches:
 *
 *   1. The app's price preview and the program's own calculation drift
 *      apart. Two implementations of one formula in two languages: the Rust tests
 *      print tables of real results and this file recomputes every row
 *      with lib/burn.ts and lib/registry.ts. A single disagreement is a
 *      failure.
 *
 *   2. The guards do not guard. A drained pool must be refused, a thin
 *      hour must be refused, a spend over the allowance must be refused.
 *      Those are checked here against the TypeScript side, and in Rust
 *      against the program itself.
 *
 *   3. The constants, the account lists and the byte offsets are mirrored
 *      by hand, so they can diverge silently. Every one is read out of the
 *      Rust source and compared; every builder is called and its account
 *      list measured against the struct it must match.
 *
 * What this CANNOT test: the instruction on a validator. That is the
 * local rehearsal (`rehearsal/`).
 *
 *   npm run stress:burn
 */
import { readFileSync } from 'fs'
import { execFileSync } from 'child_process'
import { PublicKey } from '@solana/web3.js'
import BN from 'bn.js'
import { createHash } from 'crypto'
import {
    // constants
    PRICE_HISTORY_LEN, decodePriceHistory,
    RAMP_FAST_BPS_PER_MINUTE, RAMP_FAST_SECONDS, RAMP_FAST_TOP_BPS, RAMP_SLOW_BPS_PER_MINUTE, RAMP_MAX_BPS, RAMP_FULL_SECONDS,
    rampDiscountBps, rampSecondsFor, rampTouch, priceBurnRamped, coverageAt, allowancePaidAt, burnableAt, minBurnBooking, burnPossible, statsVaultFunded, setVaultFunded,
    MIN_BURN_LAMPORTS, MIN_BURN_USDC, MIN_POOL_QUOTE_RESERVE, MIN_POOL_BASE_RESERVE,
    MIN_REF_SOL_RESERVE, MIN_REF_USDC_RESERVE, HISTORY_BUCKETS, BUCKET_SECONDS, MIN_HISTORY_COVERAGE,
    ALLOWANCE_BPS, ALLOWANCE_BUCKETS, ALLOWANCE_BUCKET_SECONDS, ALLOWANCE_BASE_RISE_BPS_PER_HOUR, ALLOWANCE_BASE_RISE_WINDOW,
    PUMP_QUOTE_VAULT_OFFSET, PUMP_VIRTUAL_QUOTE_OFFSET, PUMP_POOL_MIN_LEN, MAX_VIRTUAL_CORRECTION_BPS, PUMP_POOL_DISCRIMINATOR,
    STAR_PRICE_USDC, MAX_STARS_PER_INSTRUCTION, PROGRAM_VERSION, STATS_SCHEMA, STATS_LEN,
    NIPPIN_MINT, WSOL_MINT, USDC_MINT, PUMP_POOL, PUMP_AMM_PROGRAM, PUMP_POOL_QUOTE_ACCOUNT, PUMP_POOL_BASE_ACCOUNT,
    TOKEN_2022_PROGRAM, TOKEN_PROGRAM, RAYDIUM_SOL_VAULT, RAYDIUM_USDC_VAULT, DBC_PROGRAM, DAMM_V2_PROGRAM,
    BURN_SLIPPAGE_OPTIONS_PCT, BURN_SLIPPAGE_DEFAULT_PCT, EVENT_DISCRIMINATORS, EVENT_CPI_TAG, STATS_DISCRIMINATOR,
    // arithmetic
    priceFloor, poolDeepEnough, referenceDeepEnough, usdcToLamports, historyScan, floorAgainstHistory,
    recordSample, minuteOf, rateIsHigher, floorForSpend, spendForDelivery, withSlippage, effectiveDiscountBps, burnErrorKey,
    hourMinQuote, recordReference, referenceMark, usdcToLamportsAgainstHour, usdcLamportsFor, referenceMarkLow, usdcToLamportsAgainstHourLow,
    pumpVirtualQuote, effectiveQuoteReserve, allowanceOf, allowanceBaseCap, allowanceBaseUpdate, priceBurn, maxNow,
    starCost, decodeStats, decodeTokenStars, decodeEvent, parseEventsFromInner, rewardTradeIx, INSTRUCTIONS_SYSVAR, REBATE_BPS_OF_FEE_TRANSFER,
    payoutFromReserves, rebateNippin, rebateOpen, rebateCap, REBATE_CAP_BPS,
    // addresses and builders
    ataOf, burnAddresses, eventCpiKeys, starAddress, dbcPoolAuthority, dbcTokenVault, dbcEventAuthority, dammPoolAuthority, dammEventAuthority, SYSTEM_PROGRAM,
    initializeIx, recordPriceIx, burnQuotedIxs, burnUsdcIxs, claimCurveFeeIx, claimLpFeeIx, claimCreationFeeIx, starIx,
    type PriceHistory, type PricingInputs, type AllowanceState, type BurnState,
} from '../lib/burn.ts'
import {
    SCHEMA as REG_SCHEMA, PAGE_CAPACITY, PAGE_HEADER_LEN, COLD_ENTRY_LEN, HOT_ENTRY_LEN, MARKER_LEN, ROOT_LEN, INDEX_LEN,
    RAMP_SECONDS, HALF_LIFE_SECONDS, MAX_FEE_DELTA, DECAY_Q32,
    DBC_POOL_LEN, DBC_CONFIG_OFFSET, DBC_BASE_MINT_OFFSET, DBC_ACTIVATION_OFFSET, DBC_IS_MIGRATED_OFFSET, DBC_TRADING_FEE_OFFSET,
    DAMM_POOL_TOKEN_A_OFFSET, DAMM_POOL_TOKEN_B_OFFSET, DAMM_POOL_LP_B_FEE_OFFSET,
    DAMM_POSITION_POOL_OFFSET, DAMM_POSITION_NFT_MINT_OFFSET, DAMM_POSITION_LOCKED_OFFSET,
    ROOT_DISCRIMINATOR, INDEX_DISCRIMINATOR, REGISTRY_PAGE_DISCRIMINATOR, METER_PAGE_DISCRIMINATOR, MARKER_DISCRIMINATOR,
    REGISTRY_ERROR_CODES, registryErrorName,
    decay, applyTouch, shownScore, decodeRoot, decodeIndex, decodeRegistryPage, decodeMeterPage, decodeMarker,
    parseDbcPool, parseDammPoolFee, parseDammPosition, dammPoolAddress, DAMM_MIGRATION_CONFIG,
    rootAddress, indexAddress, registryPageAddress, meterPageAddress, markerAddress,
    initializeRegistryIx, openChunkIx, registerIx, touchIx, recordPositionIx, registryIxsForTrade,
    KIND_COLD, KIND_HOT,
    type HotEntry,
} from '../lib/registry.ts'
import { APP_FEE_BPS, APP_FEE_PCT, CURVE_FEE_PCT, LP_FEE_PCT } from '../lib/constants.ts'
import { burnIxsFor, starIxFor } from '../lib/handover.ts'

const line = (c = '-', n = 92) => c.repeat(n)
let failures = 0
const t = (name: string, ok: boolean, note = '') => {
    if (!ok) failures++
    console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name.padEnd(64)}${note}`)
}
const disc = (s: string) => Buffer.from(createHash('sha256').update(s).digest().subarray(0, 8))
const u64le = (v: BN | number) => new BN(v).toArrayLike(Buffer, 'le', 8)

/** The discount the mirror's hour checks run at: the ramp's two-minute reading. */
const REF_D = 200

/** One `cargo test` of the money program, its stdout lines. */
const cargoLines = (test: string, manifest = 'burn-program/programs/nippin-burn/Cargo.toml', extra: string[] = []): string[] => {
    try {
        const out = execFileSync('cargo', [
            'test', '--manifest-path', manifest, '--features', 'no-entrypoint', ...extra, '--', '--nocapture', test,
        ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 900_000, maxBuffer: 64 * 1024 * 1024 })
        return out.split('\n')
    } catch (e) {
        t(`cargo test ${test} ran`, false, String((e as Error).message).slice(0, 60))
        return []
    }
}

console.log(line('='))
console.log('STRESS TEST 6 — BUY AND BURN')
console.log(line('='))

// --- 1. the constants, read out of the Rust rather than retyped ---------
console.log(`\n1. CONSTANTS ON BOTH SIDES\n${line()}`)
// the program and its tests (src/tests.rs): the fixtures this file reads out of the Rust tests live there
const rust = readFileSync(new URL('../burn-program/programs/nippin-burn/src/lib.rs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../burn-program/programs/nippin-burn/src/tests.rs', import.meta.url), 'utf8')
const rustReg = readFileSync(new URL('../burn-program/programs/nippin-registry/src/lib.rs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../burn-program/programs/nippin-registry/src/tests.rs', import.meta.url), 'utf8')

const rustConstIn = (src: string, name: string): string | null => {
    const m = src.match(new RegExp(`pub const ${name}: (?:u64|usize|i64|u8|u16|u32) = ([0-9_]+)`))
    return m ? m[1].replace(/_/g, '') : null
}
const rustConst = (name: string) => rustConstIn(rust, name)
const pairs: [string, string][] = [
    ['RAMP_FAST_BPS_PER_MINUTE', String(RAMP_FAST_BPS_PER_MINUTE)],
    ['RAMP_FAST_SECONDS', String(RAMP_FAST_SECONDS)],
    ['RAMP_FAST_TOP_BPS', String(RAMP_FAST_TOP_BPS)],
    ['RAMP_SLOW_BPS_PER_MINUTE', String(RAMP_SLOW_BPS_PER_MINUTE)],
    ['RAMP_MAX_BPS', String(RAMP_MAX_BPS)],
    ['RAMP_FULL_SECONDS', String(RAMP_FULL_SECONDS)],
    ['MIN_BURN_LAMPORTS', MIN_BURN_LAMPORTS.toString()],
    ['MIN_BURN_USDC', MIN_BURN_USDC.toString()],
    ['MIN_POOL_QUOTE_RESERVE', MIN_POOL_QUOTE_RESERVE.toString()],
    ['MIN_POOL_BASE_RESERVE', MIN_POOL_BASE_RESERVE.toString()],
    ['MIN_REF_SOL_RESERVE', MIN_REF_SOL_RESERVE.toString()],
    ['MIN_REF_USDC_RESERVE', MIN_REF_USDC_RESERVE.toString()],
    ['HISTORY_BUCKETS', String(HISTORY_BUCKETS)],
    ['BUCKET_SECONDS', String(BUCKET_SECONDS)],
    ['MIN_HISTORY_COVERAGE', String(MIN_HISTORY_COVERAGE)],
    ['ALLOWANCE_BPS', String(ALLOWANCE_BPS)],
    ['ALLOWANCE_BUCKETS', String(ALLOWANCE_BUCKETS)],
    ['ALLOWANCE_BUCKET_SECONDS', String(ALLOWANCE_BUCKET_SECONDS)],
    ['ALLOWANCE_BASE_RISE_BPS_PER_HOUR', String(ALLOWANCE_BASE_RISE_BPS_PER_HOUR)],
    ['ALLOWANCE_BASE_RISE_WINDOW', String(ALLOWANCE_BASE_RISE_WINDOW)],
    ['PUMP_QUOTE_VAULT_OFFSET', String(PUMP_QUOTE_VAULT_OFFSET)],
    ['PUMP_VIRTUAL_QUOTE_OFFSET', String(PUMP_VIRTUAL_QUOTE_OFFSET)],
    ['MAX_VIRTUAL_CORRECTION_BPS', String(MAX_VIRTUAL_CORRECTION_BPS)],
    ['STAR_PRICE_USDC', STAR_PRICE_USDC.toString()],
    ['MAX_STARS_PER_INSTRUCTION', String(MAX_STARS_PER_INSTRUCTION)],
    ['PROGRAM_VERSION', String(PROGRAM_VERSION)],
    ['STATS_SCHEMA', String(STATS_SCHEMA)],
    ['REBATE_BPS_OF_FEE_TRANSFER', String(REBATE_BPS_OF_FEE_TRANSFER)],
]
for (const [name, ts] of pairs) {
    const rs = rustConst(name)
    t(`${name} agrees`, rs === ts, rs === ts ? ts : `rust ${rs ?? 'not found'}, ts ${ts}`)
}
t('PUMP_POOL_MIN_LEN is the virtual offset plus sixteen on both sides',
    /pub const PUMP_POOL_MIN_LEN: usize = PUMP_VIRTUAL_QUOTE_OFFSET \+ 16;/.test(rust) && PUMP_POOL_MIN_LEN === PUMP_VIRTUAL_QUOTE_OFFSET + 16)
t('the pump discriminator is the eight bytes the program pins',
    /PUMP_POOL_DISCRIMINATOR: \[u8; 8\] = \[0xf1, 0x9a, 0x6d, 0x04, 0x11, 0xb1, 0x6d, 0xbc\]/.test(rust)
    && PUMP_POOL_DISCRIMINATOR.equals(Buffer.from([0xf1, 0x9a, 0x6d, 0x04, 0x11, 0xb1, 0x6d, 0xbc])))
// The rebate is the app fee back, and the app fee is half the pool's trading fee — the program pays the
// fee transfer × REBATE_BPS_OF_FEE_TRANSFER, the terms say "half the pool's trading fee"; this pins the three
// numbers to one another so the word can never go stale on its own.
t('the rebate is the app fee back: 10,000 bps of the fee transfer', REBATE_BPS_OF_FEE_TRANSFER === 10_000)
t('… and the app fee is half the pool\'s trading fee, on the curve and in the pool (the terms\' "half")',
    APP_FEE_BPS * 2 === Math.round(CURVE_FEE_PCT * 100) && APP_FEE_BPS * 2 === Math.round(LP_FEE_PCT * 100) && APP_FEE_PCT * 100 === APP_FEE_BPS,
    `app ${APP_FEE_BPS} bps, curve ${CURVE_FEE_PCT}%, pool ${LP_FEE_PCT}%`)
t('Stats is a kilobyte', /pub const LEN: usize = 1_024/.test(rust.slice(rust.indexOf('impl Stats {'))) && STATS_LEN === 1_024)
{
    // the hour's account: a slot's fields in the program's order and the account's length, against the offsets the app reads at
    const at = rust.indexOf('pub struct PriceSample {'), fields = [...rust.slice(at, rust.indexOf('\n}', at)).matchAll(/^\s+pub ([a-z_]+): (?:i64|u64),$/gm)].map(m => m[1])
    const bytes = Buffer.alloc(PRICE_HISTORY_LEN); disc('account:PriceHistory').copy(bytes, 0); bytes[8] = 254
    fields.forEach((_, i) => bytes.writeBigUInt64LE(BigInt(101 + i), 9 + 3 * 8 * fields.length + 8 * i))
    const slot = decodePriceHistory(bytes)?.buckets[3]
    t('the hour\'s account: five eight-byte fields a slot, in the program\'s order — the minute, the pool\'s two reserves, the reference pair —, sixty slots behind the bump and 64 bytes of slack: 2,473 bytes, read by the app at those offsets',
        fields.join() === 'minute,reserve_quote,reserve_base,ref_sol,ref_usdc' && /pub const FIELDS: usize = 8 \+ 1 \+ HISTORY_BUCKETS \* \(8 \+ 8 \+ 8 \+ 8 \+ 8\);\s+pub const SLACK: usize = 64;\s+pub const LEN: usize = Self::FIELDS \+ Self::SLACK;/.test(rust.slice(rust.indexOf('impl PriceHistory {')))
        && PRICE_HISTORY_LEN === 8 + 1 + HISTORY_BUCKETS * 8 * fields.length + 64 && PRICE_HISTORY_LEN === 2_473 && decodePriceHistory(bytes)?.bump === 254
        && !!slot && slot.minute === 101 && slot.reserveQuote.eqn(102) && slot.reserveBase.eqn(103) && slot.refSol.eqn(104) && slot.refUsdc.eqn(105), fields.join())
    t('the registry\'s two kinds of page are 0 (the rows) and 1 (the meter) on both sides', rustConstIn(rustReg, 'KIND_COLD') === String(KIND_COLD) && rustConstIn(rustReg, 'KIND_HOT') === String(KIND_HOT) && KIND_COLD === 0 && KIND_HOT === 1)
}

// The discount ramps by TIME since the last burn.
{
    const code = rust.replace(/^\s*\/\/.*$/gm, '').replace(/\/\/\/.*$/gm, '')
    t('the ramp’s top cannot reach the value the floor refuses', RAMP_MAX_BPS < 10_000 && RAMP_MAX_BPS > 0, `${RAMP_MAX_BPS} bps`)
    t('the burn paths price through the ramp and record_price records the sample and the reference, then touches the clock',
        /price_burn_ramped\(\s*&mut ctx\.accounts\.history,\s*&mut ctx\.accounts\.stats,\s*now, q, b, spend,\s*\)/.test(code)
        && /price_burn_ramped\(\s*&mut ctx\.accounts\.history,\s*&mut ctx\.accounts\.stats,\s*now, q, b, spend_lamports,\s*\)/.test(code)
        && /record_sample\(&mut ctx\.accounts\.history, now, q, b\)\?;\s*let \(rs, ru\) = read_reference_or_zero\(&ctx\.accounts\.ref_sol_vault, &ctx\.accounts\.ref_usdc_vault\)\?;\s*record_reference\(&mut ctx\.accounts\.history, now, rs, ru\);\s*ramp_touch\(&mut ctx\.accounts\.stats, &ctx\.accounts\.history, now\);/.test(code))
    // The USDC burn and the star convert through the hour's reference mark, never the live pair alone
    t('the USDC burn and the star convert through the hour\'s reference mark',
        (code.match(/usdc_to_lamports_against_hour\(&ctx\.accounts\.history, now, (spend|STAR_PRICE_USDC), ref_sol, ref_usdc\)/g) ?? []).length === 2
        && /let base = hour_min_quote\(history, minute\)\.min\(allowance_base_cap\(stats, t\)\);/.test(code))
    // An empty vault stops the clock. Two flags written by the claims and the burns,
    // read by the two-state clock.
    t('the vault is the clock\'s third condition: two flags written by the three claims and the two burns, read by ramp_touch',
        /pub vault_sol_funded: u8,/.test(code) && /pub vault_usdc_funded: u8,/.test(code)
        && /pub fn stats_vault_funded\(stats: &Stats\) -> bool/.test(code)
        && /pub fn set_vault_funded\(stats: &mut Stats, quote_mint: &Pubkey, balance: u64\)/.test(code)
        && /pub fn burn_possible\(stats: &Stats, history: &PriceHistory, now: i64\) -> bool/.test(code)
        && /pub fn ramp_touch\(stats: &mut Stats, history: &PriceHistory, now: i64\) -> i64/.test(code)
        && (code.match(/set_vault_funded\(&mut ctx\.accounts\.stats, /g) ?? []).length === 7      // 3 claims, 2 × 2 burns
        && /let elapsed = ramp_touch\(stats, history, now\);/.test(code) && /stats\.ramp_open_since = 0;/.test(code))
    t('a star touches the clock too, and initialize seeds the allowance base from the pool',
        /price_floor\(&mut ctx\.accounts\.history, now, q, b, lamports, 0\)\?;[\s\S]{0,200}ramp_touch\(&mut ctx\.accounts\.stats, &ctx\.accounts\.history, now\);/.test(code)
        && /allowance_base_update\(s, now, q\);/.test(code) && /record_sample\(h, now, q, b\)\?;/.test(code))
}

// the registry's constants
const regPairs: [string, string][] = [
    ['SCHEMA', String(REG_SCHEMA)], ['PAGE_CAPACITY', String(PAGE_CAPACITY)],
    ['COLD_ENTRY_LEN', String(COLD_ENTRY_LEN)], ['HOT_ENTRY_LEN', String(HOT_ENTRY_LEN)],
    ['RAMP_SECONDS', String(RAMP_SECONDS)], ['HALF_LIFE_SECONDS', String(HALF_LIFE_SECONDS)],
    ['MAX_FEE_DELTA', MAX_FEE_DELTA.toString()],
    ['DBC_POOL_LEN', String(DBC_POOL_LEN)], ['DBC_CONFIG_OFFSET', String(DBC_CONFIG_OFFSET)],
    ['DBC_BASE_MINT_OFFSET', String(DBC_BASE_MINT_OFFSET)], ['DBC_ACTIVATION_OFFSET', String(DBC_ACTIVATION_OFFSET)],
    ['DBC_IS_MIGRATED_OFFSET', String(DBC_IS_MIGRATED_OFFSET)], ['DBC_TRADING_FEE_OFFSET', String(DBC_TRADING_FEE_OFFSET)],
    ['DAMM_POOL_TOKEN_A_OFFSET', String(DAMM_POOL_TOKEN_A_OFFSET)], ['DAMM_POOL_TOKEN_B_OFFSET', String(DAMM_POOL_TOKEN_B_OFFSET)],
    ['DAMM_POOL_LP_B_FEE_OFFSET', String(DAMM_POOL_LP_B_FEE_OFFSET)],
    ['DAMM_POSITION_POOL_OFFSET', String(DAMM_POSITION_POOL_OFFSET)], ['DAMM_POSITION_NFT_MINT_OFFSET', String(DAMM_POSITION_NFT_MINT_OFFSET)],
    ['DAMM_POSITION_LOCKED_OFFSET', String(DAMM_POSITION_LOCKED_OFFSET)],
]
for (const [name, ts] of regPairs) {
    const rs = rustConstIn(rustReg, name)
    t(`registry ${name} agrees`, rs === ts, rs === ts ? ts : `rust ${rs ?? 'not found'}, ts ${ts}`)
}
t('registry header and account lengths agree (80 / 16 / 40 / 64)',
    /PAGE_HEADER_LEN: usize = 8 \+ 72/.test(rustReg) && PAGE_HEADER_LEN === 80
    && /MARKER_LEN: usize = 8 \+ 8/.test(rustReg) && MARKER_LEN === 16
    && /ROOT_LEN: usize = 8 \+ 32/.test(rustReg) && ROOT_LEN === 40
    && /INDEX_LEN: usize = 8 \+ 56/.test(rustReg) && INDEX_LEN === 64)
{
    const m = rustReg.match(/pub const DECAY_Q32: \[u64; 65\] = \[([\s\S]*?)\];/)
    const words = m ? m[1].split(',').map(s => s.trim()).filter(Boolean) : []
    t('the decay table is the program’s, word for word', words.length === 65 && words.every((w, i) => BigInt(w) === DECAY_Q32[i]), `${words.length} words`)
}
t('the DAMM migration config is the registry’s host default unless the environment says otherwise',
    (process.env.NEXT_PUBLIC_DAMM_MIGRATION_CONFIG ?? 'A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck') === DAMM_MIGRATION_CONFIG.toBase58()
    && /pubkey!\("A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck"\)/.test(rustReg))

// --- 2. the formula, against the program's own output -------------------
console.log(`\n\n2. THE PRICE FLOOR, AGAINST THE PROGRAM'S OWN RESULTS\n${line()}`)
{
    const lines = cargoLines('emit_floor_table')
    const table = lines.filter(l => l.startsWith('FLOOR '))
    if (table.length === 0) {
        t('the program emitted rows to compare', false, 'no FLOOR lines')
    } else {
        console.log(`  ${table.length} row(s) from the program\n`)
        let agreed = 0
        for (const row of table) {
            const [, spend, rq, rb, bps, expect] = row.split(/\s+/)
            const ours = priceFloor(new BN(spend), new BN(rq), new BN(rb), Number(bps))
            // "ERR" from the program means it refused; the TypeScript side
            // returns 0 for the same inputs rather than throwing, because a
            // preview must not break the page.
            const ok = expect === 'ERR' ? ours.isZero() : ours.toString() === expect
            if (ok) agreed++
            console.log(`  ${ok ? '  ' : '! '}${spend.padStart(22)}${bps.padStart(7)}${expect.padStart(20)}${ours.toString().padStart(20)}`)
        }
        t('every row agrees', agreed === table.length, `${agreed} of ${table.length}`)
        const d = lines.find(l => l.startsWith('RAMP_MAX_BPS '))?.split(/\s+/)[1]
        const mb = lines.find(l => l.startsWith('MIN_BURN '))?.split(/\s+/)
        t('the program’s ramp top and minimums are the app’s', d === String(RAMP_MAX_BPS)
            && !!mb && mb[1] === MIN_BURN_LAMPORTS.toString() && mb[2] === MIN_BURN_USDC.toString(), `${d} bps, ${mb?.[1]} / ${mb?.[2]}`)
    }
}

// --- 2b. the USDC conversion, against the program's own output ---------
console.log(`\n\n2b. USDC INTO LAMPORTS, AGAINST THE PROGRAM\n${line()}`)
{
    const rows = cargoLines('emit_usdc_table').filter(l => l.startsWith('USDC '))
    if (rows.length === 0) {
        t('the program emitted USDC rows to compare', false, 'no USDC lines')
    } else {
        let agreed = 0
        for (const row of rows) {
            const [, spend, rs, ru, expect] = row.split(/\s+/)
            const ours = usdcToLamports(new BN(spend), new BN(rs), new BN(ru))
            const ok = expect === 'ERR' ? ours.gt(new BN('18446744073709551615')) : ours.toString() === expect
            if (ok) agreed++
        }
        t('every USDC row agrees', agreed === rows.length, `${agreed} of ${rows.length}`)
    }
    const tenUsdc = usdcToLamports(new BN(10_000_000), new BN('105573754895525'), new BN('10128744821945'))
    t('10 USDC converts to about 0.104 SOL', tenUsdc.gt(new BN(100_000_000)) && tenUsdc.lt(new BN(110_000_000)), `${tenUsdc.toString()} lamports`)
    t('an empty reference converts to nothing, it does not throw', usdcToLamports(new BN(10_000_000), new BN(0), new BN(1)).isZero())
    t('the reference guard accepts the measured depth and refuses a hundredth',
        referenceDeepEnough(new BN('105573754895525'), new BN('10128744821945')) && !referenceDeepEnough(new BN('105573754895'), new BN('101287448219')))
}

// --- 3. the guards ------------------------------------------------------
console.log(`\n\n3. THE GUARDS\n${line()}`)
const RQ = new BN('61717991849')          // measured
const RB = new BN('288143947928705')

t('the real pool is deep enough', poolDeepEnough(RQ, RB))
t('a pool drained of NIPPIN is refused', !poolDeepEnough(RQ, new BN(8)), '0.000008 NIPPIN, as the dead DAMM pool holds')
t('a pool drained of SOL is refused', !poolDeepEnough(new BN(1), RB))
t('missing reserves are refused', !poolDeepEnough(null, RB) && !poolDeepEnough(RQ, null))
t('exactly at the minimum is still accepted', poolDeepEnough(MIN_POOL_QUOTE_RESERVE, MIN_POOL_BASE_RESERVE))
t('one unit under the minimum is refused', !poolDeepEnough(MIN_POOL_QUOTE_RESERVE.subn(1), MIN_POOL_BASE_RESERVE))
{
    const drained = priceFloor(new BN('1000000000'), RQ, new BN(8), REF_D)
    t('a drained pool prices at almost nothing', drained.lten(1), `${drained.toString()} raw unit(s) for a whole SOL`)
    const thinnest = priceFloor(new BN('100000000000'), MIN_POOL_QUOTE_RESERVE, MIN_POOL_BASE_RESERVE, REF_D)
    t('and the thinnest allowed pool still prices sanely for 100 SOL', thinnest.gt(new BN('100000000000')), `${(Number(thinnest.toString()) / 1e6).toFixed(0)} NIPPIN`)
}
t('a full discount yields nothing', priceFloor(new BN('1000000000'), RQ, RB, 10_000).isZero())
t('a discount over 100% yields nothing', priceFloor(new BN('1000000000'), RQ, RB, 50_000).isZero())
t('empty reserves yield nothing', priceFloor(new BN('1000000000'), new BN(0), RB, 200).isZero() && priceFloor(new BN('1000000000'), RQ, new BN(0), 200).isZero())
{
    let rising = true, lastF = new BN(0)
    for (let sol = 1; sol <= 200; sol++) {
        const f = priceFloor(new BN(sol).mul(new BN(100_000_000)), RQ, RB, REF_D)
        if (f.lte(lastF)) rising = false
        lastF = f
    }
    t('at the fixed discount, more SOL always buys more NIPPIN', rising, '200 steps to 20 SOL')
    let falling = true, lastM = new BN('999999999999999')
    for (const bps of [0, 10, 25, 50, 100, 200, 1_000, 5_000, 9_999]) {
        const f = priceFloor(new BN('1000000000'), RQ, RB, bps)
        if (f.gte(lastM)) falling = false
        lastM = f
    }
    t('a higher discount always burns less', falling, '9 steps')
    // the caller's share at the fixed discount, exactly two per cent
    const spend = new BN('1000000000')
    const floor = priceFloor(spend, RQ, RB, REF_D), full = priceFloor(spend, RQ, RB, 0)
    const share = Number(full.sub(floor).toString()) / Number(full.toString()) * 100
    t('the caller keeps two per cent of the burn at 1 SOL', Math.abs(share - 2) < 0.001, `${share.toFixed(4)}%`)
}

// --- 3a. the pump pool, read as the program reads it -------------------
//
// The program's test carries the live pool account (301 bytes, read on
// mainnet) and the virtual reserve it holds. The app's reader must find
// the same field at the same offset, accept the same account, and refuse
// what the program refuses.
console.log(`\n\n3a. THE PUMP POOL, READ AS THE PROGRAM READS IT\n${line()}`)
{
    const m = rust.match(/const POOL_BYTES: \[u8; (\d+)\] = \[([\s\S]*?)\];/)
    const bytes = m ? Buffer.from(m[2].split(',').map(s => s.trim()).filter(Boolean).map(s => parseInt(s, 16))) : Buffer.alloc(0)
    const virtualRs = rust.match(/const VIRTUAL: i128 = (-?[0-9_]+);/)?.[1].replace(/_/g, '')
    const vaultRs = rust.match(/const RQ_VAULT: u64 = ([0-9_]+);/)?.[1].replace(/_/g, '')
    t('the live pool bytes were read out of the Rust test', m !== null && bytes.length === Number(m?.[1]) && !!virtualRs && !!vaultRs, `${bytes.length} bytes`)
    const v = pumpVirtualQuote(PUMP_AMM_PROGRAM, bytes)
    t('virtual_quote_reserves reads as the program reads it', v !== null && v.toString() === virtualRs, `${v?.toString()} vs ${virtualRs}`)
    t('the pool names the derived quote vault', bytes.length > 0 && new PublicKey(bytes.subarray(171, 203)).equals(PUMP_POOL_QUOTE_ACCOUNT))
    t('another owner, a short account, another discriminator, another vault: all refused',
        pumpVirtualQuote(DBC_PROGRAM, bytes) === null && pumpVirtualQuote(PUMP_AMM_PROGRAM, bytes.subarray(0, 260)) === null
        && pumpVirtualQuote(PUMP_AMM_PROGRAM, Buffer.concat([Buffer.alloc(8), bytes.subarray(8)])) === null
        && pumpVirtualQuote(PUMP_AMM_PROGRAM, Buffer.concat([bytes.subarray(0, 171), Buffer.alloc(32), bytes.subarray(203)])) === null)
    if (v && vaultRs) {
        const vault = new BN(vaultRs)
        const eff = effectiveQuoteReserve(vault, v)
        t('the effective reserve is vault plus virtual', eff !== null && eff.eq(vault.add(v)), `${eff?.toString()}`)
        const limit = vault.muln(MAX_VIRTUAL_CORRECTION_BPS).divn(10_000)
        t('a correction of exactly 2% is priced, one unit more is not',
            effectiveQuoteReserve(vault, limit) !== null && effectiveQuoteReserve(vault, limit.neg()) !== null
            && effectiveQuoteReserve(vault, limit.addn(1)) === null && effectiveQuoteReserve(vault, limit.addn(1).neg()) === null)
    }
    // the program's own check reads the same three things
    t('the program checks owner, length, discriminator and the quote-vault field',
        /\*owner == PUMP_AMM_PROGRAM/.test(rust) && /data\.len\(\) >= PUMP_POOL_MIN_LEN/.test(rust)
        && /data\[\.\.8\] == PUMP_POOL_DISCRIMINATOR/.test(rust) && /PUMP_QUOTE_VAULT_OFFSET\.\.PUMP_QUOTE_VAULT_OFFSET \+ 32\] == quote_vault/.test(rust))
    t('and reads the virtual reserve as a signed 128-bit integer', /i128::from_le_bytes\(raw\)/.test(rust))
    {
        // each handler that prices reads the pool through the one function, once (comments left out)
        const bodyOf = (name: string) => { const j = rust.indexOf(`    pub fn ${name}(`); return j < 0 ? '' : rust.slice(j, rust.indexOf('\n    }\n', j)).replace(/^\s*\/\/.*$/gm, '') }
        const reads = ['initialize', 'record_price', 'crank_burn_quoted', 'crank_burn_quoted_usdc', 'star_token'].map(name => [name, (bodyOf(name).match(/\bread_pump_reserves\(/g) ?? []).length] as const)
        t('record_price reads the pump pool through the function the burns, the stars and initialize read it through — `read_pump_reserves`, once in each handler',
            reads.every(([, n]) => n === 1), reads.map(([name, n]) => `${name} ${n}`).join(', '))
    }
}

// --- 3b. the high-water mark, against the program's own results --------
console.log(`\n\n3b. THE HIGH-WATER MARK, AGAINST THE PROGRAM'S OWN RESULTS\n${line()}`)
{
    const lines = cargoLines('emit_history_table').filter(l => l.startsWith('SAMPLE ') || l.startsWith('HWM '))
    const samples = lines.filter(l => l.startsWith('SAMPLE ')).map(l => {
        const [, ts, q, b] = l.split(/\s+/)
        return { minute: minuteOf(Number(ts)), reserveQuote: new BN(q), reserveBase: new BN(b), refSol: new BN(0), refUsdc: new BN(0) }
    })
    const hwmRows = lines.filter(l => l.startsWith('HWM '))
    if (samples.length === 0 || hwmRows.length === 0) {
        t('the program emitted history rows', false, `${samples.length} samples, ${hwmRows.length} HWM rows`)
    } else {
        const buckets = Array.from({ length: HISTORY_BUCKETS }, () => ({ minute: 0, reserveQuote: new BN(0), reserveBase: new BN(0), refSol: new BN(0), refUsdc: new BN(0) }))
        for (const smp of samples) buckets[((smp.minute % HISTORY_BUCKETS) + HISTORY_BUCKETS) % HISTORY_BUCKETS] = smp
        const history: PriceHistory = { bump: 0, buckets }
        t('the synthetic hour has sixty distinct minutes', samples.length === HISTORY_BUCKETS && new Set(samples.map(x => x.minute)).size === HISTORY_BUCKETS)
        let agreed = 0
        const bad: string[] = []
        for (const row of hwmRows) {
            const [, now, spend, bps, coverage, best, minQuote] = row.split(/\s+/)
            const ours = historyScan(history, Number(now), new BN(spend), Number(bps))
            if (String(ours.coverage) === coverage && ours.best.toString() === best && ours.minQuote.toString() === minQuote) agreed++
            else if (bad.length < 3) bad.push(`${spend}@${now}: rust ${coverage}/${best}/${minQuote}, ts ${ours.coverage}/${ours.best}/${ours.minQuote}`)
        }
        t('every high-water floor agrees, coverage and minimum included', agreed === hwmRows.length, `${agreed} of ${hwmRows.length}${bad.length ? ' — ' + bad.join('; ') : ''}`)
        const [, , , , lastCoverage] = hwmRows[hwmRows.length - 1].split(/\s+/)
        t('half an hour later half the hour has aged out', lastCoverage === '30', `${lastCoverage} slots`)
        const now = Number(hwmRows[0].split(/\s+/)[1])
        const spend = new BN('5000000000')
        const honest = floorAgainstHistory(spend, RQ, RB, REF_D, history, now)
        const k = RQ.mul(RB)
        const pq = RQ.add(new BN('400000000000')), pb = k.div(pq)
        const pumped = floorAgainstHistory(spend, pq, pb, REF_D, history, now)
        const bare = priceFloor(spend, pq, pb, REF_D)
        t('a 400 SOL pump inside the press does not lower the floor the app shows',
            pumped.floor.eq(honest.floor) && bare.muln(50).lt(honest.floor), `${(Number(bare.toString()) / 1e6).toFixed(0)} bare vs ${(Number(pumped.floor.toString()) / 1e6).toFixed(0)} with the mark`)
        t('a same-minute reading of an equal rate does not overwrite the slot (strict, as the program)', (() => {
            const h1 = recordSample(history, now, RQ, RB)!, h2 = recordSample(h1, now, RQ.muln(2), RB.muln(2))!
            const idx = ((minuteOf(now) % HISTORY_BUCKETS) + HISTORY_BUCKETS) % HISTORY_BUCKETS
            return !rateIsHigher(RQ, RB, RQ, RB) && h2.buckets[idx].reserveQuote.eq(h1.buckets[idx].reserveQuote) && recordSample(h1, now, RQ, RB.muln(2))!.buckets[idx].reserveBase.eq(RB.muln(2))
        })())
    }
}

// --- 3c. the inversion and the caller's cap -----------------------------
console.log(`\n\n3c. THE INVERSION (NIPPIN -> SPEND), THE SLIPPAGE CAP, THE ERROR CODES\n${line()}`)
{
    const now = 1_793_500_020
    const hist: PriceHistory = { bump: 0, buckets: Array.from({ length: HISTORY_BUCKETS }, () => ({ minute: 0, reserveQuote: new BN(0), reserveBase: new BN(0), refSol: new BN(0), refUsdc: new BN(0) })) }
    for (let i = 0; i < HISTORY_BUCKETS; i++) {
        const minute = minuteOf(now) - i
        hist.buckets[((minute % HISTORY_BUCKETS) + HISTORY_BUCKETS) % HISTORY_BUCKETS] = { minute, reserveQuote: RQ, reserveBase: RB, refSol: new BN(0), refUsdc: new BN(0) }
    }
    const p: PricingInputs = { poolQuoteRaw: RQ, poolNippinRaw: RB, history: hist, nowUnix: now, refSolRaw: new BN('105573754895525'), refUsdcRaw: new BN('10128744821945'), discountBps: REF_D }
    let seed = 0x2026_1105
    const rnd = () => { seed = (seed * 1_103_515_245 + 12_345) & 0x7fff_ffff; return seed / 0x7fff_ffff }
    for (const side of ['sol', 'usdc'] as const) {
        // the bounds a panel has: the minimum, and "max now" (here a vault of 5 SOL / 500 USDC)
        const minSpend = side === 'sol' ? MIN_BURN_LAMPORTS : MIN_BURN_USDC
        const maxSpend = side === 'sol' ? new BN('5000000000') : new BN('500000000')
        const lo = floorForSpend(side, minSpend, p)!, hi = floorForSpend(side, maxSpend, p)!
        t(`${side}: the bounds in NIPPIN are ordered and finite`, lo.floor.lt(hi.floor) && lo.floor.gtn(0), `${(Number(lo.floor.toString()) / 1e6).toFixed(0)} .. ${(Number(hi.floor.toString()) / 1e6).toFixed(0)} NIPPIN`)
        t(`${side}: the discount reported is the inputs’ (the ramp’s reading)`, lo.bps === REF_D && hi.bps === REF_D)
        t(`${side}: one unit under the smallest floor is "too small"`, spendForDelivery(side, lo.floor.subn(1), p, minSpend, maxSpend) === 'tooSmall')
        t(`${side}: exactly the smallest floor is the minimum spend`, (() => { const r = spendForDelivery(side, lo.floor, p, minSpend, maxSpend); return typeof r === 'object' && r !== null && r.spend.eq(minSpend) })())
        t(`${side}: exactly the largest floor is the maximum spend`, (() => { const r = spendForDelivery(side, hi.floor, p, minSpend, maxSpend); return typeof r === 'object' && r !== null && r.spend.eq(maxSpend) && r.floor.eq(hi.floor) })())
        t(`${side}: above the largest floor is "too big"`, spendForDelivery(side, hi.floor.addn(1), p, minSpend, maxSpend) === 'tooBig' && spendForDelivery(side, hi.floor.muln(3), p, minSpend, maxSpend) === 'tooBig')
        t(`${side}: a vault below the minimum is "too big" for any amount`, spendForDelivery(side, hi.floor, p, minSpend, minSpend.subn(1)) === 'tooBig')
        let exact = 0, monotone = 0
        const N = 60
        let prevSpend = new BN(0), prevN = new BN(0)
        const bad: string[] = []
        const span = hi.floor.sub(lo.floor)
        const asks: BN[] = Array.from({ length: N }, () => lo.floor.add(span.muln(Math.floor(rnd() * 1_000_000)).divn(1_000_000)))
        asks.sort((a, b) => a.cmp(b))
        for (const n of asks) {
            const r = spendForDelivery(side, n, p, minSpend, maxSpend)
            if (typeof r !== 'object' || r === null) { bad.push(`${n}: ${String(r)}`); continue }
            const next = floorForSpend(side, r.spend.addn(1), p)!
            if (r.floor.lte(n) && next.floor.gt(n)) exact++
            else if (bad.length < 3) bad.push(`${n}: spend ${r.spend} floor ${r.floor} next ${next.floor}`)
            if (n.gte(prevN) && r.spend.gte(prevSpend)) monotone++
            prevSpend = r.spend; prevN = n
        }
        t(`${side}: the inversion is exact for ${N} random amounts`, exact === N, `${exact}/${N}${bad.length ? ' — ' + bad.join('; ') : ''}`)
        t(`${side}: more NIPPIN never means less spend`, monotone === N)
    }
    // the effective discount: 2% in a flat hour, less when the mark is above the reading
    {
        const spend = new BN('1000000000')
        const flat = floorForSpend('sol', spend, p)!
        const eff = effectiveDiscountBps(spend, p, flat.floor)
        t('in a flat hour the effective discount is the nominal two per cent', Math.abs(eff - 200) <= 1, `${eff} bps`)
        // a pumped current reading: the mark demands the honest floor, the market says less — the effective discount turns negative
        const k = RQ.mul(RB)
        const pq = RQ.add(new BN('30000000000')), pb = k.div(pq)
        const pumpedInputs = { ...p, poolQuoteRaw: pq, poolNippinRaw: pb }
        const demanded = floorForSpend('sol', spend, pumpedInputs)!.floor
        const effPumped = effectiveDiscountBps(spend, pumpedInputs, demanded)
        t('after a 30 SOL pump the mark costs the caller more than the discount gives', effPumped < 0, `${effPumped} bps`)
    }
    t('slippage options are 1..5 whole per cent, default 1', JSON.stringify([...BURN_SLIPPAGE_OPTIONS_PCT]) === '[1,2,3,4,5]' && BURN_SLIPPAGE_DEFAULT_PCT === 1)
    t('the cap at 1% of 100 is 101, of 1 is 2 (rounded up), of 0 is 0', withSlippage(new BN(100), 1).eqn(101) && withSlippage(new BN(1), 1).eqn(2) && withSlippage(new BN(0), 1).eqn(0))
    t('the cap at 5% of 1,000,000 is 1,050,000', withSlippage(new BN(1_000_000), 5).eqn(1_050_000))
    // The program's error codes, as a wallet shows them: offset 7000 = 0x1b58.
    t('the refusals a caller can hit are recognised by hex code',
        burnErrorKey('custom program error: 0x1b63') === 'burnPriceMoved'
        && burnErrorKey('custom program error: 0x1b62') === 'burnHistoryThinError'
        && burnErrorKey('custom program error: 0x1b60') === 'burnSpendOutOfRange'
        && burnErrorKey('custom program error: 0x1b67') === 'burnAllowanceExhausted'
        && burnErrorKey('custom program error: 0x1b68') === 'burnPumpPaused'
        && burnErrorKey('custom program error: 0x1b58') === 'burnBelowMinimum'
        && burnErrorKey('custom program error: 0x1b5b') === 'burnPoolTooThin'
        && burnErrorKey('custom program error: 0x1b64') === 'starCountOutOfRange'
        && burnErrorKey('custom program error: 0x1b65') === 'starNotAMint'
        && burnErrorKey('custom program error: 0x1770') === null   // a DBC code is not ours
        && burnErrorKey('custom program error: 0x1d4c') === null)  // nor a registry code
    {
        const i = rust.indexOf('pub enum BurnError {')
        const enumBody = rust.slice(i, rust.indexOf('\n}', i))
        const variants = [...enumBody.matchAll(/^    (\w+),/gm)].map(m => m[1])
        const offset = Number(rust.match(/#\[error_code\(offset = (\d+)\)\]/)?.[1])
        t('the error enum starts at 7000', offset === 7000)
        const expect: [string, number][] = [['BelowMinimum', 7000], ['PoolTooThin', 7003], ['SpendOutOfRange', 7008], ['PriceHistoryTooThin', 7010],
            ['DeliveryAboveMax', 7011], ['StarCountOutOfRange', 7012], ['NotAMint', 7013], ['AllowanceExhausted', 7015], ['PumpPoolUnexpected', 7016], ['NotVaultOwned', 7017]]
        t('and every code the app names is that variant’s position', expect.every(([name, code]) => variants[code - offset] === name), variants.length + ' variants')
    }
    {
        const i = rustReg.indexOf('pub enum RegistryError {')
        const enumBody = rustReg.slice(i, rustReg.indexOf('\n}', i))
        const variants = [...enumBody.matchAll(/^    (\w+),/gm)].map(m => m[1])
        const offset = Number(rustReg.match(/#\[error_code\(offset = (\d+)\)\]/)?.[1])
        t('the registry’s enum starts at 7500 and the app’s codes are its variants', offset === 7500
            && Object.entries(REGISTRY_ERROR_CODES).every(([name, code]) => variants[code - offset] === name)
            && variants.length === Object.keys(REGISTRY_ERROR_CODES).length, `${variants.length} variants`)
        t('a registry refusal is read by its hex code', registryErrorName('custom program error: 0x1d4f') === 'ChunkFull' && registryErrorName('custom program error: 0x1d58') === 'DammPoolMissing' && registryErrorName('0x1b67') === null)
    }
}

// --- 3d. the stars, against the program's own results -------------------
console.log(`\n\n3d. THE STARS, AGAINST THE PROGRAM'S OWN RESULTS\n${line()}`)
{
    const lines = cargoLines('emit_star_table').filter(l => /^(REF|POOL|SAMPLE|STAR) /.test(l))
    const ref = lines.find(l => l.startsWith('REF '))?.split(/\s+/)
    const pool = lines.find(l => l.startsWith('POOL '))?.split(/\s+/)
    const samples = lines.filter(l => l.startsWith('SAMPLE ')).map(l => {
        const [, minute, q, b] = l.split(/\s+/)
        return { minute: Number(minute), reserveQuote: new BN(q), reserveBase: new BN(b), refSol: new BN(0), refUsdc: new BN(0) }
    })
    const starRows = lines.filter(l => l.startsWith('STAR '))
    if (!ref || !pool || samples.length === 0 || starRows.length === 0) {
        t('the program emitted the star table', false, `${samples.length} samples, ${starRows.length} STAR rows`)
    } else {
        const buckets = Array.from({ length: HISTORY_BUCKETS }, () => ({ minute: 0, reserveQuote: new BN(0), reserveBase: new BN(0), refSol: new BN(0), refUsdc: new BN(0) }))
        for (const smp of samples) buckets[((smp.minute % HISTORY_BUCKETS) + HISTORY_BUCKETS) % HISTORY_BUCKETS] = smp
        const history: PriceHistory = { bump: 0, buckets }
        const now = Number(starRows[0].split(/\s+/)[1])
        const inputs: PricingInputs = { poolQuoteRaw: new BN(pool[1]), poolNippinRaw: new BN(pool[2]), history, nowUnix: now, refSolRaw: new BN(ref[1]), refUsdcRaw: new BN(ref[2]), discountBps: 0 }   // a star: no discount
        let agreed = 0
        const bad: string[] = []
        let one: BN | null = null, ten: BN | null = null
        for (const row of starRows) {
            const [, , n, cost] = row.split(/\s+/)
            const ours = starCost(Number(n), inputs)
            if (ours && ours.cost.toString() === cost) agreed++
            else if (bad.length < 3) bad.push(`${n} stars: rust ${cost}, ts ${ours?.cost ?? 'null'}`)
            if (n === '1') one = new BN(cost)
            if (n === '10') ten = new BN(cost)
        }
        t('every star cost agrees with the program, one to ten (ten the most)', agreed === starRows.length, `${agreed} of ${starRows.length}${bad.length ? ' — ' + bad.join('; ') : ''}`)
        t('ten stars cost exactly ten times one', !!one && !!ten && ten.eq(one.muln(10)),
            one ? `one = ${one.toString()} raw ≈ ${(Number(one.toString()) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 0 })} NIPPIN` : '')
        t('zero stars, and one more than a purchase holds (eleven), price to nothing', MAX_STARS_PER_INSTRUCTION === 10 && starCost(0, inputs) === null && starCost(MAX_STARS_PER_INSTRUCTION + 1, inputs) === null)
        t('a fraction of a star prices to nothing', starCost(1.5, inputs) === null)
        {
            // MIN_HISTORY_COVERAGE − 1 slots filled (the current minute's own
            // recording counted): the program says PriceHistoryTooThin, the
            // mirror must say null, not a price.
            const blank = { minute: 0, reserveQuote: new BN(0), reserveBase: new BN(0), refSol: new BN(0), refUsdc: new BN(0) }
            const nowIdx = ((minuteOf(now) % HISTORY_BUCKETS) + HISTORY_BUCKETS) % HISTORY_BUCKETS
            const keep = (n: number) => {
                // keep the current slot and the n−1 before it, blank the rest
                const kept = new Set<number>()
                for (let i = 0; i < n; i++) kept.add(((nowIdx - i) % HISTORY_BUCKETS + HISTORY_BUCKETS) % HISTORY_BUCKETS)
                return { bump: 0, buckets: buckets.map((b, i) => kept.has(i) ? b : blank) } as PriceHistory
            }
            t(`with ${MIN_HISTORY_COVERAGE - 1} recorded minutes no star is priced`, starCost(1, { ...inputs, history: keep(MIN_HISTORY_COVERAGE - 1) }) === null)
            t(`with exactly ${MIN_HISTORY_COVERAGE} it is`, starCost(1, { ...inputs, history: keep(MIN_HISTORY_COVERAGE) }) !== null)
        }
        t('a thin reference prices to nothing', starCost(1, { ...inputs, refSolRaw: MIN_REF_SOL_RESERVE.subn(1) }) === null)
        t('a thin pool prices to nothing', starCost(1, { ...inputs, poolQuoteRaw: MIN_POOL_QUOTE_RESERVE.subn(1) }) === null)
        {
            const k = inputs.poolQuoteRaw.mul(inputs.poolNippinRaw)
            const pq = inputs.poolQuoteRaw.add(new BN('400000000000')), pb = k.div(pq)
            const pumped = starCost(1, { ...inputs, poolQuoteRaw: pq, poolNippinRaw: pb })
            t('a 400 SOL pump inside the purchase does not make a star cheaper', !!pumped && !!one && pumped.cost.eq(one))
        }
    }
}

// --- 3e. the hourly allowance, against the program's own results ---------
//
// The program prints a sequence of burns on an honest hour and what its
// ring answered to each: accepted with floor, allowance, paid-before and
// the base after, or refused with what stayed booked. The app's
// `priceBurn` replays the sequence; "max now" is derived from the same
// numbers, so one disagreement means the panel offers an amount the
// chain refuses.
console.log(`\n\n3e. THE HOURLY ALLOWANCE, AGAINST THE PROGRAM'S OWN RESULTS\n${line()}`)
{
    const lines = cargoLines('emit_allowance_table')
    const head = lines.find(l => l.startsWith('ALLOWANCE_BPS '))?.split(/\s+/)
    const rise = lines.find(l => l.startsWith('BASE_RISE '))?.split(/\s+/)
    const pool = lines.find(l => l.startsWith('POOL '))?.split(/\s+/)
    const burns = lines.filter(l => l.startsWith('BURN '))
    if (!head || !pool || !rise || burns.length === 0) {
        t('the program emitted the allowance table', false, `${burns.length} BURN rows`)
    } else {
        t('the ring’s constants are the app’s', head[1] === String(ALLOWANCE_BPS) && head[3] === String(ALLOWANCE_BUCKETS) && head[5] === String(ALLOWANCE_BUCKET_SECONDS)
            && rise[1] === String(ALLOWANCE_BASE_RISE_BPS_PER_HOUR) && rise[3] === String(ALLOWANCE_BASE_RISE_WINDOW))
        const q = new BN(pool[1]), b = new BN(pool[2]), NOW = Number(pool[3])
        // honest_hour(NOW): sixty readings ending at NOW
        let history: PriceHistory = { bump: 0, buckets: Array.from({ length: HISTORY_BUCKETS }, () => ({ minute: 0, reserveQuote: new BN(0), reserveBase: new BN(0), refSol: new BN(0), refUsdc: new BN(0) })) }
        for (let m = 0; m < HISTORY_BUCKETS; m++) history = recordSample(history, NOW - m * BUCKET_SECONDS, q, b)!
        let st: AllowanceState = { head: 0, buckets: Array.from({ length: ALLOWANCE_BUCKETS }, () => new BN(0)), base: new BN(0), baseUnix: 0, rampOpenSince: 0, vaultSolFunded: false, vaultUsdcFunded: false }
        let agreed = 0, accepted = 0, refused = 0
        const bad: string[] = []
        for (const row of burns) {
            const f = row.split(/\s+/)
            const now = Number(f[1]), spend = new BN(f[2])
            const dt = now - NOW
            for (let m = 0; m <= Math.floor(dt / 60); m++) history = recordSample(history, NOW + m * 60, q, b) ?? history
            const r = priceBurn(history, st, now, q, b, spend, REF_D)
            if (f[3] === 'OK') {
                const ok = r.ok && r.quote.floor.toString() === f[4] && r.quote.allowance.toString() === f[5] && r.quote.paidBefore.toString() === f[6] && r.state.base.toString() === f[7]
                if (ok) agreed++; else if (bad.length < 3) bad.push(`${f[2]}@${now}: rust OK ${f[4]}/${f[5]}/${f[6]}/${f[7]}, ts ${r.ok ? `${r.quote.floor}/${r.quote.allowance}/${r.quote.paidBefore}/${r.state.base}` : r.why}`)
                if (r.ok) st = r.state
                accepted++
            } else {
                const paid = st.buckets.reduce((a, x) => a.add(x), new BN(0))
                const ok = !r.ok && paid.toString() === f[4]
                if (ok) agreed++; else if (bad.length < 3) bad.push(`${f[2]}@${now}: rust REFUSED (paid ${f[4]}), ts ${r.ok ? 'accepted' : `${r.why}, paid ${paid}`}`)
                refused++
            }
            history = recordSample(history, now, q, b) ?? history
        }
        t('every burn of the sequence agrees: floor, allowance, paid, base, refusals', agreed === burns.length, `${agreed} of ${burns.length} (${accepted} accepted, ${refused} refused)${bad.length ? ' — ' + bad.join('; ') : ''}`)
        t('the sequence exercised both outcomes', accepted > 0 && refused > 0)
        // the allowance is two per cent of the base
        t('the allowance is two per cent of the base', allowanceOf(q).eq(q.muln(200).divn(10_000)))
        // the damped base: first update takes the minimum; then +5%/h at most
        {
            let s: AllowanceState = { head: 0, buckets: [], base: new BN(0), baseUnix: 0, rampOpenSince: 0, vaultSolFunded: false, vaultUsdcFunded: false }
            const first = allowanceBaseUpdate(s, NOW, q)
            t('the first base is the hour’s minimum as it is', first.base.eq(q) && allowanceBaseCap(s, NOW).eq(new BN('18446744073709551615')))
            s = first.state
            const upAtOnce = allowanceBaseUpdate(s, NOW, q.muln(2))
            t('a doubled minimum in the same second leaves the base where it was', upAtOnce.base.eq(q))
            const upHour = allowanceBaseUpdate(s, NOW + 3_600, q.muln(2))
            t('an hour later the base may rise five per cent', upHour.base.eq(q.add(q.muln(500).divn(10_000))))
            const upDay = allowanceBaseUpdate(s, NOW + 86_400, q.muln(2))
            t('a day later still only five per cent (one update, one window)', upDay.base.eq(upHour.base))
            const down = allowanceBaseUpdate(s, NOW + 10, q.divn(2))
            t('a halved minimum is followed down at once', down.base.eq(q.divn(2)))
        }
        // "max now" out of a state: the vault bounds it, then the allowance
        {
            const addresses = burnAddresses()
            if (addresses) {
                // the hour as the replay left it: readings up to the last burn's minute
                const END = Number(burns[burns.length - 1].split(/\s+/)[1])
                const fake = (waiting: BN, paid: BN[]): BurnState => ({
                    addresses, waiting: 0, waitingRaw: waiting, burnable: true, stats: null,
                    allowance: { head: Math.floor(END / ALLOWANCE_BUCKET_SECONDS), buckets: paid, base: q, baseUnix: END - 1_800, rampOpenSince: 0, vaultSolFunded: true, vaultUsdcFunded: true }, ramp: null,
                    supply: null, goneTotal: null, goneShare: null, poolNippin: null, poolQuote: null,
                    poolNippinRaw: b, poolQuoteRaw: q, poolQuoteVaultRaw: q, poolVirtualQuoteRaw: new BN(0), poolOk: true, pumpPaused: false,
                    history: { coverage: 60, canPress: true, newestAgeSeconds: 0, nowUnix: END }, historyRaw: history,
                    waitingUsdc: 0, waitingUsdcRaw: new BN('100000000000'), burnableUsdc: true,
                    refSolRaw: new BN('105573754895525'), refUsdcRaw: new BN('10128744821945'), usdcPerSol: 96, refOk: true,
                    vaultHas: { quote: true, nippin: true, usdc: true },
                    potRaw: null, pot: null, rebateShare: null,
                })
                const empty = Array.from({ length: ALLOWANCE_BUCKETS }, () => new BN(0))
                const allowance = allowanceOf(q)
                t('max now is the allowance when the vault holds more', maxNow('sol', fake(allowance.muln(10), empty)).eq(allowance))
                t('max now is the vault when it holds less', maxNow('sol', fake(new BN(300_000_000), empty)).eq(new BN(300_000_000)))
                const half = empty.map((x, i) => i === 3 ? allowance.divn(2) : x)
                t('what was paid in the window comes off', maxNow('sol', fake(allowance.muln(10), half)).eq(allowance.sub(allowance.divn(2))))
                const full = empty.map((x, i) => i === 3 ? allowance : x)
                t('a spent allowance leaves zero, never a negative', maxNow('sol', fake(allowance.muln(10), full)).isZero())
                const usdc = maxNow('usdc', fake(allowance.muln(10), empty))
                const expectUsdc = allowance.mul(new BN('10128744821945')).div(new BN('105573754895525'))
                t('the USDC side converts what is left through the reference, rounded down', usdc.eq(expectUsdc), `${usdc.toString()} raw USDC`)
                {
                    const marked = fake(allowance.muln(10), empty)
                    const live = { sol: marked.refSolRaw!, usdc: marked.refUsdcRaw! }
                    const idx = history.buckets.findIndex(x => x.minute !== 0 && x.minute <= Math.floor(END / 60) && Math.floor(END / 60) - x.minute < 60)
                    marked.historyRaw = { bump: 0, buckets: history.buckets.map((x, i) => i === idx ? { ...x, refSol: live.sol.muln(101).divn(100), refUsdc: live.usdc } : x) }
                    const maxU = maxNow('usdc', marked)
                    const through = (u: BN) => usdcToLamportsAgainstHour(marked.historyRaw!, END, u, live.sol, live.usdc)
                    t('a higher mark within the hour: the USDC "max now" is the largest amount the allowance takes through that mark',
                        idx >= 0 && through(maxU).lte(allowance) && through(maxU.addn(1)).gt(allowance), `${maxU.toString()} raw USDC`)
                    t('…and it is below what the live pair alone would name (that amount is over the allowance through the mark)', maxU.lt(expectUsdc) && through(expectUsdc).gt(allowance))
                }
                const thin = fake(allowance.muln(10), empty)
                thin.historyRaw = { bump: 0, buckets: history.buckets.map((x, i) => i < 40 ? { minute: 0, reserveQuote: new BN(0), reserveBase: new BN(0), refSol: new BN(0), refUsdc: new BN(0) } : x) }
                t('a thin hour means max now is zero', maxNow('sol', thin).isZero())
            } else {
                t('max now checks need NEXT_PUBLIC_BURN_PROGRAM', false, 'unset')
            }
        }
    }
}

// --- 3f. the meter, against the registry program's own results ----------
console.log(`\n\n3f. THE METER (DECAY, TOUCH), AGAINST THE REGISTRY PROGRAM\n${line()}`)
{
    const lines = cargoLines('emit_meter_table', 'burn-program/programs/nippin-registry/Cargo.toml')
    const head = lines.find(l => l.startsWith('HALF_LIFE '))?.split(/\s+/)
    const table = lines.find(l => l.startsWith('DECAY_Q32 '))?.split(/\s+/).slice(1)
    const decays = lines.filter(l => l.startsWith('DECAY '))
    const start = lines.find(l => l.startsWith('TOUCH_START '))?.split(/\s+/)
    const touches = lines.filter(l => l.startsWith('TOUCH '))
    if (!head || !table || decays.length === 0 || !start || touches.length === 0) {
        t('the registry program emitted the meter table', false, `${decays.length} DECAY, ${touches.length} TOUCH rows`)
    } else {
        t('half-life, ramp and the delta cap are the app’s', head[1] === String(HALF_LIFE_SECONDS) && head[3] === String(RAMP_SECONDS) && head[5] === MAX_FEE_DELTA.toString())
        t('the printed decay table equals the copied one', table.length === 65 && table.every((w, i) => BigInt(w) === DECAY_Q32[i]))
        let agreed = 0
        const bad: string[] = []
        for (const row of decays) {
            const [, dt, x, expect] = row.split(/\s+/)
            const ours = decay(new BN(x), Number(dt))
            if (ours.toString() === expect) agreed++; else if (bad.length < 3) bad.push(`decay(${x}, ${dt}): rust ${expect}, ts ${ours}`)
        }
        t('every decay agrees', agreed === decays.length, `${agreed} of ${decays.length}${bad.length ? ' — ' + bad.join('; ') : ''}`)
        const T0 = Number(start[1]), act = Number(start[2])
        let row: HotEntry = { feeSeen: new BN(0), score: new BN(0), scoreUnix: T0 }
        let ok = 0
        const badT: string[] = []
        for (const l of touches) {
            // TOUCH i now fee fee_seen score score_unix
            const f = l.split(/\s+/)
            row = applyTouch(row, Number(f[2]), act, new BN(f[3]))
            if (row.feeSeen.toString() === f[4] && row.score.toString() === f[5] && String(row.scoreUnix) === f[6]) ok++
            else if (badT.length < 3) badT.push(`touch ${f[1]}: rust ${f[4]}/${f[5]}/${f[6]}, ts ${row.feeSeen}/${row.score}/${row.scoreUnix}`)
        }
        t('every touch agrees: fee seen, score, time', ok === touches.length, `${ok} of ${touches.length}${badT.length ? ' — ' + badT.join('; ') : ''}`)
        // properties the display relies on
        const SOL = new BN('1000000000')
        t('a day halves, two days quarter, nothing at no time', decay(SOL, 86_400).eq(SOL.divn(2)) && decay(SOL, 172_800).eq(SOL.divn(4)) && decay(SOL, 0).eq(SOL))
        t('the shown score adds the pending fee from the midpoint', (() => {
            const r: HotEntry = { feeSeen: new BN(1_000_000), score: new BN(5_000_000), scoreUnix: T0 }
            const shown = shownScore(r, T0 + 7_200, act, new BN(3_000_000))
            return shown.eq(decay(new BN(5_000_000), 7_200).add(decay(new BN(2_000_000), 3_600)))
        })())
        t('a counter that fell counts as nothing new, a jump is capped', (() => {
            const r: HotEntry = { feeSeen: new BN(1_000_000), score: new BN(0), scoreUnix: T0 }
            return shownScore(r, T0 + 60, act, new BN(10)).isZero() && shownScore(r, T0 + 60, act, MAX_FEE_DELTA.muln(5)).eq(decay(MAX_FEE_DELTA, 30))
        })())
        t('inside the ramp a touch snapshots and scores nothing', (() => {
            const r = applyTouch({ feeSeen: new BN(0), score: new BN(0), scoreUnix: T0 }, T0 + 100, T0, new BN(7_000_000))
            return r.feeSeen.eqn(7_000_000) && r.score.isZero() && r.scoreUnix === T0 + 100
        })())
        t('a gap that began inside the ramp is a snapshot too: the snipe nobody touched counts for nothing', (() => {
            // the launch registers at activation with the counter at 0; the sniper buys through the DBC program and touches
            // nothing; the first app trade lands after the ramp — the program drops that gap, the display shows nothing for it
            const launched: HotEntry = { feeSeen: new BN(0), score: new BN(0), scoreUnix: T0 }
            const first = applyTouch(launched, T0 + 200, T0, new BN(1_525_000_000))
            const second = applyTouch(first, T0 + 260, T0, new BN(1_525_000_000 + 7_200_000))
            return first.score.isZero() && first.feeSeen.eq(new BN(1_525_000_000))
                && shownScore(launched, T0 + 200, T0, new BN(1_525_000_000)).isZero()
                && shownScore(launched, T0 + 100, T0, new BN(1_525_000_000)).isZero()
                && second.score.eq(decay(new BN(7_200_000), 30))
        })())
        t('the last second of the ramp snapshots, the first second after it scores', (() => {
            const fresh = { feeSeen: new BN(0), score: new BN(0), scoreUnix: T0 + RAMP_SECONDS }
            return applyTouch(fresh, T0 + RAMP_SECONDS - 1, T0, new BN(7_000_000)).score.isZero() && applyTouch(fresh, T0 + RAMP_SECONDS, T0, new BN(7_000_000)).score.gtn(0)
        })())
    }
}

// --- 3g. the ramp, against the program's own results --------------------
console.log(`\n\n3g. THE DISCOUNT RAMP, AGAINST THE PROGRAM'S OWN RESULTS\n${line()}`)
{
    const lines = cargoLines('emit_ramp_table')
    const head = lines.find(l => l.startsWith('RAMP '))?.split(/\s+/)
    const pool = lines.find(l => l.startsWith('POOL '))?.split(/\s+/)
    if (!head || !pool) {
        t('the program emitted the ramp table', false)
    } else {
        t('the ramp’s constants are the app’s', head.slice(1).join(' ') === [RAMP_FAST_BPS_PER_MINUTE, RAMP_FAST_SECONDS, RAMP_FAST_TOP_BPS, RAMP_SLOW_BPS_PER_MINUTE, RAMP_MAX_BPS, RAMP_FULL_SECONDS].join(' '))
        const discounts = lines.filter(l => l.startsWith('DISCOUNT ')).map(l => l.split(/\s+/))
        t(`the discount function agrees at every printed second (${discounts.length})`, discounts.length > 10 && discounts.every(([, e, bps]) => rampDiscountBps(Number(e)) === Number(bps)))
        t('its shape: 0 at a burn, 2% after two minutes, 5% at five, 50% at full, never more',
            rampDiscountBps(0) === 0 && rampDiscountBps(120) === 200 && rampDiscountBps(300) === 500 && rampDiscountBps(RAMP_FULL_SECONDS) === RAMP_MAX_BPS && rampDiscountBps(1e9) === RAMP_MAX_BPS)
        t('the inverse lands on the second: seconds for 5% = 300, for 50% = full, for 14% = 3,900', rampSecondsFor(500) === 300 && rampSecondsFor(RAMP_MAX_BPS) === RAMP_FULL_SECONDS && rampSecondsFor(1400) === 3_900 && rampSecondsFor(5_001) === null)
        // the day in the life: replay SAMPLE / TOUCH / FUND / BURN in order (the two-state clock)
        const q = new BN(pool[1]), b = new BN(pool[2])
        let history: PriceHistory = { bump: 0, buckets: Array.from({ length: HISTORY_BUCKETS }, () => ({ minute: 0, reserveQuote: new BN(0), reserveBase: new BN(0), refSol: new BN(0), refUsdc: new BN(0) })) }
        let st: AllowanceState = { head: 0, buckets: Array.from({ length: ALLOWANCE_BUCKETS }, () => new BN(0)), base: new BN(0), baseUnix: 0, rampOpenSince: 0, vaultSolFunded: false, vaultUsdcFunded: false }
        let agreed = 0, rows = 0
        const bad: string[] = []
        for (const l of lines) {
            const f = l.split(/\s+/)
            if (f[0] === 'SAMPLE') { history = recordSample(history, Number(f[1]), q, b) ?? history; continue }
            if (f[0] === 'FUND') { st = setVaultFunded(st, f[1] === 'sol' ? WSOL_MINT : USDC_MINT, new BN(f[2])); continue }
            if (f[0] === 'TOUCH') {
                // TOUCH t elapsed
                rows++
                const r = rampTouch(st, history, Number(f[1])); st = r.state
                if (r.elapsed === Number(f[2])) agreed++; else if (bad.length < 3) bad.push(`TOUCH@${f[1]}: rust ${f[2]}, ts ${r.elapsed}`)
                continue
            }
            if (f[0] === 'BURN') {
                rows++
                const now = Number(f[1]), spend = new BN(f[2])
                const r = priceBurnRamped(history, st, now, q, b, spend)
                if (f[3] === 'OK') {
                    const ok = r.ok && r.quote.floor.toString() === f[4] && String(r.quote.discountBps) === f[5] && String(r.quote.elapsed) === f[6] && r.quote.allowance.toString() === f[7] && r.quote.paidBefore.toString() === f[8]
                    if (ok) agreed++; else if (bad.length < 3) bad.push(`BURN@${now}: rust OK ${f.slice(4).join('/')}, ts ${r.ok ? `${r.quote.floor}/${r.quote.discountBps}/${r.quote.elapsed}/${r.quote.allowance}/${r.quote.paidBefore}` : r.why}`)
                    if (r.ok) { st = r.state; history = recordSample(history, now, q, b) ?? history }
                } else {
                    if (!r.ok) agreed++; else if (bad.length < 3) bad.push(`BURN@${now}: rust REFUSED, ts accepted`)
                }
            }
        }
        t(`the clock and the burns agree row for row (${agreed} of ${rows}: touches and burns, with an unfunded start, a fill, a payout and a thin stretch)`, rows > 40 && agreed === rows && lines.some(l => /^FUND sol /.test(l)), bad.join(' | '))
        t('the two-state clock by hand: closed while unfunded, opens at the first touch that finds a burn possible, shows the time since, closes again', (() => {
            const h = history
            const minute = Math.max(...h.buckets.map(x => x.minute))
            const t0 = minute * 60
            const s0: AllowanceState = { ...st, base: new BN(0), rampOpenSince: 0, vaultSolFunded: false, vaultUsdcFunded: false }
            const a0 = rampTouch(s0, h, t0)                                              // empty vault: closed
            const a1 = rampTouch(setVaultFunded(a0.state, WSOL_MINT, MIN_BURN_LAMPORTS), h, t0 + 60)   // funded: opens now
            const a2 = rampTouch(a1.state, h, t0 + 120)                                  // a minute later: 60
            const a3 = rampTouch(setVaultFunded(a2.state, WSOL_MINT, MIN_BURN_LAMPORTS.subn(1)), h, t0 + 180)   // emptied: closed
            const a4 = rampTouch(setVaultFunded(a3.state, USDC_MINT, MIN_BURN_USDC), h, t0 + 240)     // USDC fills it: opens now
            return a0.elapsed === 0 && a0.state.rampOpenSince === 0 && a1.elapsed === 0 && a1.state.rampOpenSince === t0 + 60
                && a2.elapsed === 60 && a3.elapsed === 0 && a3.state.rampOpenSince === 0 && a4.elapsed === 0 && a4.state.rampOpenSince === t0 + 240
                && statsVaultFunded(setVaultFunded(s0, WSOL_MINT, MIN_BURN_LAMPORTS)) && statsVaultFunded(setVaultFunded(s0, USDC_MINT, MIN_BURN_USDC))
                && !statsVaultFunded(setVaultFunded(setVaultFunded(s0, WSOL_MINT, MIN_BURN_LAMPORTS.subn(1)), USDC_MINT, MIN_BURN_USDC.subn(1)))
                && burnPossible(a2.state, h, t0 + 120) && !burnPossible(a3.state, h, t0 + 180)
        })())
        // the rules by hand, on the state the replay built
        const thinMinute = Math.max(...history.buckets.map(x => x.minute)) + HISTORY_BUCKETS
        t('coverageAt counts the sixty minutes ending with the minute', coverageAt(history, Math.max(...history.buckets.map(x => x.minute))) >= MIN_HISTORY_COVERAGE && coverageAt(history, thinMinute) === 0)
        t('allowancePaidAt counts a booking for at least sixty and at most sixty-five minutes', (() => {
            const head = Math.floor(1_000_000 / ALLOWANCE_BUCKET_SECONDS)
            const s0: AllowanceState = { ...st, head, buckets: Array.from({ length: ALLOWANCE_BUCKETS }, (_, i) => new BN(i === ((head % ALLOWANCE_BUCKETS) + ALLOWANCE_BUCKETS) % ALLOWANCE_BUCKETS ? 7 : 0)) }
            const t0 = head * ALLOWANCE_BUCKET_SECONDS
            return allowancePaidAt(s0, t0).eqn(7) && allowancePaidAt(s0, t0 + 3_599).eqn(7) && allowancePaidAt(s0, t0 + ALLOWANCE_BUCKETS * ALLOWANCE_BUCKET_SECONDS - 1).eqn(7) && allowancePaidAt(s0, t0 + ALLOWANCE_BUCKETS * ALLOWANCE_BUCKET_SECONDS).isZero()
        })())
        t('burnableAt: no base yet counts as open; an exhausted allowance as closed', (() => {
            const minute = Math.max(...history.buckets.map(x => x.minute))
            const open = burnableAt({ ...st, base: new BN(0) }, history, minute * 60)
            const full: AllowanceState = { ...st, base: new BN(1_000_000_000), head: Math.floor(minute * 60 / ALLOWANCE_BUCKET_SECONDS), buckets: Array.from({ length: ALLOWANCE_BUCKETS }, () => new BN(1_000_000_000)) }
            return open && !burnableAt(full, history, minute * 60)
        })())
        t('minBurnBooking: with only USDC in the vault the clock asks with the USDC minimum at the hour’s mark; with no pair in the hour no burn is possible', (() => {
            const minute = Math.max(...history.buckets.map(x => x.minute)), t0 = minute * 60
            const refSol = new BN('1000000000000000'), refUsdc = new BN('50000000000000')      // 50 USDC per SOL: 2 USDC book 0.04 SOL
            const bare = { ...history, buckets: history.buckets.map(b => ({ ...b, refSol: new BN(0), refUsdc: new BN(0) })) }
            let h = bare
            for (const b of bare.buckets) if (b.minute !== 0 && minute - b.minute < HISTORY_BUCKETS) h = recordReference(h, b.minute * 60, refSol, refUsdc)
            const base = hourMinQuote(h, minute), head = Math.floor(t0 / ALLOWANCE_BUCKET_SECONDS)
            const slot = ((head % ALLOWANCE_BUCKETS) + ALLOWANCE_BUCKETS) % ALLOWANCE_BUCKETS
            const left = (lamports: number, sol: boolean, usdc: boolean): AllowanceState => ({ ...st, base, baseUnix: t0, head, vaultSolFunded: sol, vaultUsdcFunded: usdc,
                buckets: Array.from({ length: ALLOWANCE_BUCKETS }, (_, i) => i === slot ? base.muln(ALLOWANCE_BPS).divn(10_000).subn(lamports) : new BN(0)) })
            const usdcOnly = left(30_000_000, false, true), roomy = left(50_000_000, false, true)
            return minBurnBooking(left(30_000_000, true, false), h, t0)!.eq(MIN_BURN_LAMPORTS) && minBurnBooking(usdcOnly, h, t0)!.eqn(40_000_000) && minBurnBooking(usdcOnly, bare, t0) === null
                && burnableAt(left(30_000_000, true, false), h, t0) && !burnableAt(usdcOnly, h, t0) && burnableAt(left(30_000_000, true, true), h, t0)
                && burnableAt(roomy, h, t0) && !burnableAt(roomy, bare, t0)
        })())
    }
}

// --- 3h. The would-be-base clock and the reference mark, against the program's own results
console.log(`\n\n3h. THE CLOCK ON THE WOULD-BE BASE AND THE REFERENCE MARK, AGAINST THE PROGRAM\n${line()}`)
{
    const lines = cargoLines('tables_for_the_mirror')
    const pool = lines.find(l => l.startsWith('BASE_POOL '))?.split(/\s+/)
    const ring = lines.find(l => l.startsWith('BASE_RING '))?.split(/\s+/)
    const clock = lines.filter(l => l.startsWith('BASE_CLOCK '))
    const writes = lines.filter(l => l.startsWith('REF_WRITE '))
    const slots = lines.filter(l => l.startsWith('REF_SLOT '))
    const queries = lines.filter(l => l.startsWith('REF_QUERY '))
    if (!pool || !ring || clock.length === 0 || writes.length === 0 || slots.length !== HISTORY_BUCKETS || queries.length === 0) {
        t('the program emitted the tables of the clock and of the reference mark', false, `${clock.length} clock rows, ${writes.length} writes, ${slots.length} slots, ${queries.length} queries`)
    } else {
        // A. the clock: honest_hour(NOW − 60), the ring as the program left it, then one dumped reading per row
        const RQ = new BN(pool[1]), RB = new BN(pool[2]), NOW = Number(pool[3])
        let h0: PriceHistory = { bump: 0, buckets: Array.from({ length: HISTORY_BUCKETS }, () => ({ minute: 0, reserveQuote: new BN(0), reserveBase: new BN(0), refSol: new BN(0), refUsdc: new BN(0) })) }
        for (let m = 0; m < HISTORY_BUCKETS; m++) h0 = recordSample(h0, NOW - 60 - m * BUCKET_SECONDS, RQ, RB)!
        const st: AllowanceState = {
            head: Number(ring[1]), base: new BN(ring[2]), baseUnix: Number(ring[3]), buckets: ring.slice(4, 4 + ALLOWANCE_BUCKETS).map(x => new BN(x)),
            rampOpenSince: 0, vaultSolFunded: true, vaultUsdcFunded: false,
        }
        let agree = 0, closed = 0
        const bad: string[] = []
        for (const row of clock) {
            const f = row.split(/\s+/)
            const tNow = Number(f[1]), gq = new BN(f[2]), gb = new BN(f[3])
            const h = recordSample(h0, tNow, gq, gb)!
            const mine = burnableAt(st, h, tNow)
            const hm = hourMinQuote(h, minuteOf(tNow)), cap = allowanceBaseCap(st, tNow)
            const ok = (mine ? '1' : '0') === f[4] && hm.toString() === f[5] && cap.toString() === f[6] && f[4] === f[7]
            if (ok) agree++; else if (bad.length < 3) bad.push(`t=${tNow}: rust ${f[4]}/${f[5]}/${f[6]} burn ${f[7]}, ts ${mine ? 1 : 0}/${hm}/${cap}`)
            if (f[4] === '0') closed++
        }
        t('the clock asks on the base the next burn would set: every row agrees (burnable, the hour’s minimum, the cap), and the burn itself agrees with the clock', agree === clock.length, `${agree} of ${clock.length}${bad.length ? ' — ' + bad.join('; ') : ''}`)
        t('a dumped reading that leaves less than a minimum closes the clock; the honest reading leaves it open', closed > 0 && closed < clock.length, `${closed} closed of ${clock.length}`)
        // B. the reference mark: replay the writes, compare every slot, then every query
        let h: PriceHistory = { bump: 0, buckets: Array.from({ length: HISTORY_BUCKETS }, () => ({ minute: 0, reserveQuote: new BN(0), reserveBase: new BN(0), refSol: new BN(0), refUsdc: new BN(0) })) }
        let lastT = -1
        for (const row of writes) {
            const f = row.split(/\s+/)
            const tW = Number(f[1])
            // the program recorded the pump reading of that minute before the reference writes (one per minute in the test)
            if (tW !== lastT) { h = recordSample(h, tW, RQ, RB) ?? h; lastT = tW }
            h = recordReference(h, tW, new BN(f[2]), new BN(f[3]))
        }
        // minutes with a sample but no reference write are in the slots too: the program sampled every minute
        const sampled = new Set(slots.map(l => l.split(/\s+/)[1]))
        for (const l of slots) {
            const f = l.split(/\s+/)
            if (f[1] !== '0' && !h.buckets.some(b => b.minute === Number(f[1]))) h = recordSample(h, Number(f[1]) * BUCKET_SECONDS, RQ, RB) ?? h
        }
        let slotsAgree = 0
        const badSlots: string[] = []
        for (const l of slots) {
            const f = l.split(/\s+/)
            const minute = Number(f[1])
            const mine = minute === 0 ? null : h.buckets.find(b => b.minute === minute)
            const ok = minute === 0 ? true : !!mine && mine.reserveQuote.toString() === f[2] && mine.reserveBase.toString() === f[3] && mine.refSol.toString() === f[4] && mine.refUsdc.toString() === f[5]
            if (ok) slotsAgree++; else if (badSlots.length < 3) badSlots.push(`minute ${minute}: rust ${f[4]}/${f[5]}, ts ${mine ? `${mine.refSol}/${mine.refUsdc}` : 'absent'}`)
        }
        t('the reference writes replay to the same sixty slots (within a minute the higher pair wins, (0, 0) never)', slotsAgree === slots.length && sampled.size > 1, `${slotsAgree} of ${slots.length}${badSlots.length ? ' — ' + badSlots.join('; ') : ''}`)
        let qAgree = 0, lowAgree = 0, lowDiffers = 0
        const badQ: string[] = [], badLow: string[] = []
        for (const l of queries) {
            const f = l.split(/\s+/)
            const now = Number(f[1]), ls = new BN(f[2]), lu = new BN(f[3])
            const m = referenceMark(h, now, ls, lu)
            const lam = m.usdc.isZero() ? new BN(0) : usdcToLamportsAgainstHour(h, now, new BN(10_000_000), ls, lu)
            const ok = m.sol.toString() === f[4] && m.usdc.toString() === f[5] && lam.toString() === f[6]
            if (ok) qAgree++; else if (badQ.length < 3) badQ.push(`now=${now}: rust ${f[4]}/${f[5]} → ${f[6]}, ts ${m.sol}/${m.usdc} → ${lam}`)
            const w = referenceMarkLow(h, now, ls, lu)
            const wlam = w.usdc.isZero() || w.sol.isZero() ? new BN(0) : usdcToLamportsAgainstHourLow(h, now, new BN(10_000_000), ls, lu)
            const okLow = f.length >= 10 && w.sol.toString() === f[7] && w.usdc.toString() === f[8] && wlam.toString() === f[9]
            if (okLow) lowAgree++; else if (badLow.length < 3) badLow.push(`now=${now}: rust ${f[7]}/${f[8]} → ${f[9]}, ts ${w.sol}/${w.usdc} → ${wlam}`)
            if (!w.usdc.isZero() && !m.usdc.isZero() && (w.sol.toString() !== m.sol.toString() || w.usdc.toString() !== m.usdc.toString())) lowDiffers++
        }
        t('the hour’s reference mark and the conversion through it agree on every query (live above, below, inside; dried-up; past the hour)', qAgree === queries.length, `${qAgree} of ${queries.length}${badQ.length ? ' — ' + badQ.join('; ') : ''}`)
        t('the LOW mark and the rebate’s conversion of a USDC fee through it agree on every query too — and it is another pair than the high mark on some of them', lowAgree === queries.length && queries.length > 0 && lowDiffers > 0, `${lowAgree} of ${queries.length}, another pair on ${lowDiffers}${badLow.length ? ' — ' + badLow.join('; ') : ''}`)
        // properties the panels rely on
        const live = { sol: new BN('99121803671745'), usdc: new BN('8844108152459') }
        const movedDown = { sol: live.sol.muln(80).divn(100), usdc: live.usdc }    // SOL bought on Raydium inside the transaction
        const p: PricingInputs = { poolQuoteRaw: RQ, poolNippinRaw: RB, history: h, nowUnix: NOW, refSolRaw: movedDown.sol, refUsdcRaw: movedDown.usdc, discountBps: 0 }
        const pLive: PricingInputs = { ...p, refSolRaw: live.sol, refUsdcRaw: live.usdc }
        t('a reference moved inside the transaction cannot make a USDC spend worth fewer lamports than the hour says', usdcLamportsFor(new BN(10_000_000), p)!.gte(usdcLamportsFor(new BN(10_000_000), pLive)!))
        t('without a history the mark is the live pair', usdcLamportsFor(new BN(10_000_000), { ...pLive, history: null })!.eq(usdcToLamports(new BN(10_000_000), live.sol, live.usdc)))
        t('a reference under its minimums prices nothing', usdcLamportsFor(new BN(10_000_000), { ...pLive, refSolRaw: new BN(1), refUsdcRaw: new BN(1) }) === null)
    }
}

// --- 3i. the Stats account, against the program's own bytes -------------
console.log(`\n\n3i. THE STATS ACCOUNT, AGAINST THE PROGRAM'S OWN SERIALIZATION\n${line()}`)
{
    const hex = cargoLines('the_stats_account_is_a_kilobyte_with_the_fields_where_the_app_expects_them').find(l => l.startsWith('STATS_BYTES '))?.split(/\s+/)[1]
    if (!hex) {
        t('the program printed its Stats bytes', false)
    } else {
        const bytes = Buffer.from(hex, 'hex')
        t('the serialized fields are 344 bytes (three words after the clock)', bytes.length === 344)
        const s = decodeStats(bytes)
        t('the decoder accepts the program’s bytes', s !== null)
        if (s) {
            const counters = [s.totalSolClaimed, s.totalUsdcClaimed, s.totalNippinBurned, s.burnCount, new BN(s.lastBurnUnix), s.burnCountSol, s.burnCountUsdc,
                s.burnNippinSol, s.burnNippinUsdc, s.burnPaidSol, s.burnPaidUsdc, s.starCount, s.starNippinPaid, new BN(s.lastStarUnix),
                s.claimedCurveSol, s.claimedCurveUsdc, s.claimedLpSol, s.claimedLpUsdc, s.claimedCreationSol, s.claimCount, new BN(s.lastClaimUnix), new BN(s.allowance.head)]
            t('bumps, version and schema decode (version 1, schema 1), the pot bump at 15', s.bump === 0xa1 && s.version === 1 && s.schema === 1 && s.vaultBump === 0xb2 && s.claimerBump === 0xc3 && s.potBump === 0xd4)
            t('the rebate counters decode at 320..344 (rebates out, rewards, last reward)', s.potRebateNippin.eqn(39) && s.rewardCount.eqn(40) && s.lastRewardUnix === 41)
            t('the twenty-two counters decode in the program’s order (1..22)', counters.every((c, i) => c.eqn(i + 1)))
            t('the ring, the base and its time decode', s.allowance.buckets[0].eqn(23) && s.allowance.buckets[12].eqn(35) && s.allowance.buckets[5].isZero() && s.allowance.base.eqn(36) && s.allowance.baseUnix === 37)
            t('the ramp’s clock decodes at 312, the two vault flags at 13 and 14', s.allowance.rampOpenSince === 38 && s.allowance.vaultSolFunded === true && s.allowance.vaultUsdcFunded === true)
        }
        const other = Buffer.from(bytes); other[10] = 2
        t('another schema than 1 does not decode', decodeStats(other) === null)
        t('a short account does not decode', decodeStats(bytes.subarray(0, 300)) === null)
        t('the discriminator is sha256("account:Stats")', STATS_DISCRIMINATOR.equals(disc('account:Stats')) && bytes.subarray(0, 8).equals(disc('account:Stats')))
    }
}

// --- 3j. the rebate, the cap, the light and the star account, against the program's own results
console.log(`\n\n3j. THE REBATE, THE CAP, THE LAMP AND THE STAR ACCOUNT, AGAINST THE PROGRAM\n${line()}`)
{
    const lines = cargoLines('emit_rebate_table')
    const rb = lines.indexOf('REBATE_TABLE_BEGIN'), re = lines.indexOf('REBATE_TABLE_END')
    const rows = rb >= 0 && re > rb ? lines.slice(rb + 1, re) : []
    const samples = rows.filter(l => l.startsWith('RSAMPLE ')), payouts = rows.filter(l => l.startsWith('PAYOUT ')), rebates = rows.filter(l => l.startsWith('REBATE ')), thin = rows.filter(l => l.startsWith('THIN '))
    if (!samples.length || !payouts.length || !rebates.length || thin.length !== 2) {
        t('the program emitted the rebate table', false, `${samples.length} samples, ${payouts.length} payouts, ${rebates.length} rebates, ${thin.length} thin rows`)
    } else {
        const buckets = Array.from({ length: HISTORY_BUCKETS }, () => ({ minute: 0, reserveQuote: new BN(0), reserveBase: new BN(0), refSol: new BN(0), refUsdc: new BN(0) }))
        for (const l of samples) { const [, minute, q, b] = l.split(/\s+/); buckets[((Number(minute) % HISTORY_BUCKETS) + HISTORY_BUCKETS) % HISTORY_BUCKETS] = { minute: Number(minute), reserveQuote: new BN(q), reserveBase: new BN(b), refSol: new BN(0), refUsdc: new BN(0) } }
        const history: PriceHistory = { bump: 0, buckets }
        let agreed = 0
        const bad: string[] = []
        for (const l of payouts) {
            const [, spend, q, b, expect] = l.split(/\s+/)
            const ours = payoutFromReserves(new BN(spend), new BN(q), new BN(b))
            if (ours && ours.toString() === expect) agreed++; else if (bad.length < 3) bad.push(`payout ${spend}: rust ${expect}, ts ${ours}`)
        }
        t('every payout agrees (rounded down, at odd spends too)', agreed === payouts.length, `${agreed} of ${payouts.length}${bad.length ? ' — ' + bad.join('; ') : ''}`)
        agreed = 0
        const distinct = new Set<string>()
        for (const l of rebates) {
            const [, now, lq, lb, fee, expect] = l.split(/\s+/)
            const ours = rebateNippin(history, Number(now), new BN(lq), new BN(lb), new BN(fee))
            if (ours !== null && ours.toString() === expect) agreed++; else if (bad.length < 6) bad.push(`rebate fee ${fee} at ${lq}/${lb}: rust ${expect}, ts ${ours}`)
            distinct.add(`${fee}`)
        }
        t(`every rebate agrees with the program on the mixed hour (${distinct.size} fees × 3 live readings)`, agreed === rebates.length, `${agreed} of ${rebates.length}${bad.length ? ' — ' + bad.join('; ') : ''}`)
        // the hour's pumped stretch, not the live reading, sets the rebate: the fewest NIPPIN of the hour
        const honestLive = rebates.find(l => l.split(/\s+/)[4] === '4500000')!.split(/\s+/)
        const liveOnly = payoutFromReserves(new BN(4_500_000), new BN(honestLive[2]), new BN(honestLive[3]))!
        t('the rebate is the FEWEST NIPPIN of the hour: well under what the live reading alone would give', new BN(honestLive[5]).lt(liveOnly.divn(10)), `${honestLive[5]} vs live ${liveOnly}`)
        const [, tNow, tFee, , t29] = thin[0].split(/\s+/), [, , , , t30] = thin[1].split(/\s+/)
        const flat = (n: number) => ({ bump: 0, buckets: Array.from({ length: HISTORY_BUCKETS }, (_, i) => i < n ? { minute: minuteOf(Number(tNow)) - i, reserveQuote: RQ, reserveBase: RB, refSol: new BN(0), refUsdc: new BN(0) } : { minute: 0, reserveQuote: new BN(0), reserveBase: new BN(0), refSol: new BN(0), refUsdc: new BN(0) }) } as PriceHistory)
        // Twenty-nine recorded minutes pay NOTHING and refuse nothing; thirty pay — program and mirror alike
        t('twenty-nine recorded minutes pay nothing (zero, no error), thirty pay', t29 === '0' && rebateNippin(flat(29), Number(tNow), RQ, RB, new BN(tFee))?.isZero() === true && (rebateNippin(flat(30), Number(tNow), RQ, RB, new BN(tFee))?.gtn(0) ?? false) && t30 !== '0' && t30 !== 'ERR', `rust ${t29} / ${t30}`)
    }
    // the cap: the app fee's share of the trade, rounded down — the program's `app_fee_cap`, the mirror's `rebateCap`
    {
        const cb = lines.indexOf('CAP_TABLE_BEGIN'), ce = lines.indexOf('CAP_TABLE_END')
        const caps = cb >= 0 && ce > cb ? lines.slice(cb + 1, ce) : []
        const bad: string[] = []
        for (const l of caps) { const [v, expect] = l.split(/\s+/); const ours = rebateCap(new BN(v)); if (ours.toString() !== expect) bad.push(`${v}: rust ${expect}, ts ${ours}`) }
        t(`the cap agrees with the program on ${caps.length} trade sizes`, caps.length >= 5 && bad.length === 0, bad.join('; '))
        t('the cap\'s rate is the app fee\'s, in the program, the mirror and the app alike', rustConst('APP_FEE_BPS') === String(REBATE_CAP_BPS) && REBATE_CAP_BPS === APP_FEE_BPS, `program ${rustConst('APP_FEE_BPS')}, mirror ${REBATE_CAP_BPS}, app ${APP_FEE_BPS}`)
        t('the swap discriminator the program matches is sha256("global:swap")', /METEORA_SWAP_DISCRIMINATOR: \[u8; 8\] = \[248, 198, 158, 145, 225, 117, 135, 200\]/.test(rust) && disc('global:swap').equals(Buffer.from([248, 198, 158, 145, 225, 117, 135, 200])))
        t('the DBC virtual pool discriminator the program matches is the SDK\'s', /DBC_VIRTUAL_POOL_DISCRIMINATOR: \[u8; 8\] = \[213, 224, 5, 209, 98, 69, 119, 92\]/.test(rust))
    }
    // the light's rule, every leg
    {
        const open = { potRaw: new BN(1), poolOk: true, pumpPaused: false, history: { canPress: true } } as unknown as BurnState
        t('the light is green only with a funded pot, a priced and unpaused pool and thirty minutes covered',
            rebateOpen(open) && !rebateOpen({ ...open, potRaw: new BN(0) }) && !rebateOpen({ ...open, potRaw: null }) && !rebateOpen({ ...open, poolOk: false })
            && !rebateOpen({ ...open, pumpPaused: true }) && !rebateOpen({ ...open, history: { canPress: false } } as unknown as BurnState) && !rebateOpen({ ...open, history: null } as unknown as BurnState))
    }
    // the star account, against the program's own bytes (score at 57, its time at 65)
    {
        const hex = cargoLines('the_star_account_is_sized_for_its_fields').find(l => l.startsWith('STAR_BYTES '))?.split(/\s+/)[1]
        if (!hex) t('the program printed its TokenStars bytes', false)
        else {
            const bytes = Buffer.from(hex, 'hex')
            const d = decodeTokenStars(bytes)
            t('TokenStars decodes the program’s bytes: bump 1, the NIPPIN mint, 7 stars, score 5, both times NOW (73 bytes)',
                bytes.length === 73 && !!d && d.bump === 1 && d.mint.equals(NIPPIN_MINT) && d.stars.eqn(7) && d.score.eqn(5) && d.lastStarUnix === d.scoreUnix && d.lastStarUnix > 1_700_000_000, d ? `score ${d.score}, scoreUnix ${d.scoreUnix}, lastStarUnix ${d.lastStarUnix}` : 'null')
            const unscored = decodeTokenStars(Buffer.concat([bytes.subarray(0, 57), Buffer.alloc(32)]))
            t('a star account with nothing but zeros behind its first 57 bytes reads as score 0 at time 0', !!unscored && unscored.stars.eqn(7) && unscored.score.isZero() && unscored.scoreUnix === 0)
        }
    }
}

// --- 3k. the builders, the accounts, the events ----------------------------
console.log(`\n\n3k. THE BUILDERS, WHAT THEY PASS, AND THE EVENTS\n${line()}`)
{
    const sample = new PublicKey('TYUMEF2CqAzNX5Hhzw1Xs8U1AMrJv6vjK9ySnSWpwF1')
    const a = burnAddresses()
    /** The number of account fields in one Accounts struct, plus the two `#[event_cpi]` adds. */
    const rustFields = (src: string, name: string): { fields: number; eventCpi: boolean; signers: number } => {
        const i = src.indexOf(`pub struct ${name}<'info> {`)
        if (i < 0) return { fields: 0, eventCpi: false, signers: 0 }
        const body = src.slice(i, src.indexOf('\n}', i))
        const before = src.slice(Math.max(0, i - 200), i)
        return {
            fields: (body.match(/^\s{4}pub [a-z_0-9]+:/gm) ?? []).length,
            eventCpi: /#\[event_cpi\]/.test(before),
            signers: (body.match(/Signer<'info>/g) ?? []).length,
        }
    }
    if (a) {
        const fakeState = (has: { quote: boolean; nippin: boolean; usdc: boolean }) => ({ addresses: a, vaultHas: has } as unknown as BurnState)
        const ixs = {
            Initialize: [initializeIx(PublicKey.default)!],
            RecordPrice: [recordPriceIx()!],
            CrankBurnQuoted: burnQuotedIxs({ caller: PublicKey.default, callerNippinAccount: sample, callerQuoteAccount: sample, spend: new BN(1), state: fakeState({ quote: true, nippin: true, usdc: true }) }),
            CrankBurnQuotedUsdc: burnUsdcIxs({ caller: PublicKey.default, callerNippinAccount: sample, callerUsdcAccount: sample, spend: new BN(1), state: fakeState({ quote: true, nippin: true, usdc: true }) }),
            CrankClaim: [claimCurveFeeIx({ config: sample, pool: sample, baseMint: sample, quoteMint: WSOL_MINT, baseTokenProgram: TOKEN_2022_PROGRAM })!],
            CrankClaimLp: [claimLpFeeIx({ pool: sample, position: sample, positionNftAccount: sample, tokenAMint: sample, tokenBMint: WSOL_MINT, tokenAVault: sample, tokenBVault: sample, tokenAProgram: TOKEN_2022_PROGRAM, tokenBProgram: TOKEN_PROGRAM, quoteMint: WSOL_MINT })!],
            CrankClaimCreationFee: [claimCreationFeeIx({ config: sample, pool: sample })!],
            StarToken: [starIx({ buyer: PublicKey.default, buyerNippinAccount: sample, mint: sample, stars: 7, maxNippin: new BN(123) })!],
            RewardTrade: [rewardTradeIx(PublicKey.default, sample)!],
        }
        for (const [struct, list] of Object.entries(ixs)) {
            const ix = list.find(x => x.programId.equals(a.program))!
            const r = rustFields(rust, struct)
            const expect = r.fields + (r.eventCpi ? 2 : 0)
            t(`${struct}: the app passes as many accounts as the program declares${r.eventCpi ? ' (+2 event CPI)' : ''}`, expect > 0 && ix.keys.length === expect, `program ${expect}, app ${ix.keys.length}`)
            t(`${struct}: the signers are the struct’s (${r.signers})`, ix.keys.filter(k => k.isSigner).length === r.signers)
            if (r.eventCpi) {
                const n = ix.keys.length
                t(`${struct}: the last two accounts are the event authority and the program`, ix.keys[n - 2].pubkey.equals(a.eventAuthority) && ix.keys[n - 1].pubkey.equals(a.program) && !ix.keys[n - 2].isWritable)
            }
        }
        t('the event authority is PDA ["__event_authority"] under the program', a.eventAuthority.equals(PublicKey.findProgramAddressSync([Buffer.from('__event_authority')], a.program)[0]) && eventCpiKeys(a).length === 2)
        t('the claimer is PDA ["claimer"], distinct from the vault', a.claimer.equals(PublicKey.findProgramAddressSync([Buffer.from('claimer')], a.program)[0]) && !a.claimer.equals(a.vaultAuthority))
        {
            const idl = JSON.parse(readFileSync(new URL('../burn-program/idl/nippin_burn.json', import.meta.url), 'utf8')) as { instructions: { name: string; accounts: { name: string; writable?: boolean; signer?: boolean }[] }[] }
            const snake = (x: string) => x.replace(/([A-Z])/g, (_, c, i) => (i ? '_' : '') + c.toLowerCase())
            const bad: string[] = []
            for (const [struct, list] of Object.entries(ixs)) {
                const ix = list.find(x => x.programId.equals(a.program))!
                const idlIx = idl.instructions.find(i => i.name === snake(struct))
                if (!idlIx) { bad.push(`${struct}: not in the IDL`); continue }
                if (idlIx.accounts.length !== ix.keys.length) { bad.push(`${struct}: ${idlIx.accounts.length} IDL accounts, ${ix.keys.length} keys`); continue }
                idlIx.accounts.forEach((acc, i) => {
                    if (!!acc.writable !== ix.keys[i].isWritable) bad.push(`${struct}.${acc.name}: IDL ${acc.writable ? 'writable' : 'read-only'}, app ${ix.keys[i].isWritable ? 'writable' : 'read-only'}`)
                    if (!!acc.signer !== ix.keys[i].isSigner) bad.push(`${struct}.${acc.name}: IDL ${acc.signer ? 'signer' : 'no signer'}, app ${ix.keys[i].isSigner ? 'signer' : 'no signer'}`)
                })
            }
            t(`every account's writable and signer flag is the IDL's, on all ${Object.keys(ixs).length} builders`, bad.length === 0, bad.slice(0, 3).join('; '))
            const rt = idl.instructions.find(i => i.name === 'reward_trade')!
            t('reward_trade carries sixteen accounts in the IDL, the launch pool before the event-CPI pair', rt.accounts.length === 16 && rt.accounts[13].name === 'launch_pool' && rt.accounts[12].name === 'instructions', rt.accounts.map(x => x.name).join(','))
        }
        t('seven structs emit (RewardTrade too), two do not', ['CrankClaim', 'CrankClaimLp', 'CrankClaimCreationFee', 'CrankBurnQuoted', 'CrankBurnQuotedUsdc', 'StarToken', 'RewardTrade'].every(s => rustFields(rust, s).eventCpi)
            && !rustFields(rust, 'Initialize').eventCpi && !rustFields(rust, 'RecordPrice').eventCpi)
        // the burn: the data, the pump accounts, the wrap/unwrap
        {
            const burn = ixs.CrankBurnQuoted.find(x => x.programId.equals(a.program))!
            t('the burn sends the discriminator, u64 spend, u64 max_delivery', burn.data.length === 24 && burn.data.subarray(0, 8).equals(disc('global:crank_burn_quoted'))
                && new BN(burn.data.subarray(8, 16), 'le').eqn(1) && new BN(burn.data.subarray(16, 24), 'le').isZero())
            t('the burn names the pinned pump pool and its two derived vaults', burn.keys[9].pubkey.equals(PUMP_POOL) && burn.keys[10].pubkey.equals(PUMP_POOL_BASE_ACCOUNT) && burn.keys[11].pubkey.equals(PUMP_POOL_QUOTE_ACCOUNT)
                && !burn.keys[9].isWritable && !burn.keys[10].isWritable && !burn.keys[11].isWritable)
            t('the burn’s stats and history are writable, the vault authority is not', burn.keys[1].isWritable && burn.keys[2].isWritable && !burn.keys[3].isWritable && burn.keys[3].pubkey.equals(a.vaultAuthority))
            const withWrap = burnQuotedIxs({ caller: PublicKey.default, callerNippinAccount: sample, callerQuoteAccount: sample, spend: new BN(1), state: fakeState({ quote: false, nippin: false, usdc: true }) })
            t('a caller gets create (idempotent) in front and close behind, and the vault’s missing accounts are created',
                withWrap.length === 5 && withWrap[4].programId.equals(TOKEN_PROGRAM) && withWrap[4].data[0] === 9 /* CloseAccount */
                && withWrap[2].keys[1].pubkey.equals(sample) && withWrap[4].keys[0].pubkey.equals(sample) && withWrap[4].keys[1].pubkey.equals(PublicKey.default))
            const existing = burnQuotedIxs({ caller: PublicKey.default, callerNippinAccount: sample, callerQuoteAccount: sample, spend: new BN(1), state: fakeState({ quote: true, nippin: true, usdc: true }) })
            t('the WSOL account is closed behind every burn, an existing one too', existing.length === 3 && existing[2].programId.equals(TOKEN_PROGRAM) && existing[2].data[0] === 9)
            {
                const offer = { spend: new BN(123_456), cap: new BN(1_050_000) }
                const st = fakeState({ quote: true, nippin: true, usdc: true })
                const mine = (list: { programId: PublicKey; keys: { pubkey: PublicKey }[]; data: Buffer }[]) => list.find(x => x.programId.equals(a.program))!
                const u = (ix: { data: Buffer }, at: number) => new BN(ix.data.subarray(at, at + 8), 'le').toString()
                const sol = mine(burnIxsFor('sol', { caller: sample, offer, state: st })), us = mine(burnIxsFor('usdc', { caller: sample, offer, state: st }))
                t('a burn as the box hands it over carries the offer: the payout asked for (123,456) and, as the most NIPPIN the caller delivers, the cap (1,050,000) — the SOL side and the USDC side',
                    u(sol, 8) === '123456' && u(sol, 16) === '1050000' && u(us, 8) === '123456' && u(us, 16) === '1050000'
                    && sol.data.subarray(0, 8).equals(disc('global:crank_burn_quoted')) && us.data.subarray(0, 8).equals(disc('global:crank_burn_quoted_usdc')), `cap ${u(sol, 16)} / ${u(us, 16)}`)
                t('…out of the caller’s own NIPPIN account, into the caller’s own WSOL account or USDC account',
                    sol.keys[5].pubkey.equals(ataOf(sample, NIPPIN_MINT, TOKEN_2022_PROGRAM)) && sol.keys[8].pubkey.equals(ataOf(sample, WSOL_MINT, TOKEN_PROGRAM))
                    && us.keys[5].pubkey.equals(ataOf(sample, NIPPIN_MINT, TOKEN_2022_PROGRAM)) && us.keys[8].pubkey.equals(ataOf(sample, USDC_MINT, TOKEN_PROGRAM)))
                const star = starIxFor({ buyer: sample, mint: PUMP_POOL, offer: { n: 7, cap: new BN(2_020_000) } })!
                t('a star purchase as the box hands it over carries the count (7) and the offer’s cap (2,020,000), from the buyer’s own NIPPIN account',
                    u(star, 8) === '7' && u(star, 16) === '2020000' && star.data.subarray(0, 8).equals(disc('global:star_token')) && star.keys[3].pubkey.equals(PUMP_POOL) && star.keys[5].pubkey.equals(ataOf(sample, NIPPIN_MINT, TOKEN_2022_PROGRAM)), `cap ${u(star, 16)}`)
            }
            const usdc = ixs.CrankBurnQuotedUsdc.find(x => x.programId.equals(a.program))!
            t('the USDC burn carries the two reference vaults, read-only', usdc.keys[12].pubkey.equals(RAYDIUM_SOL_VAULT) && usdc.keys[13].pubkey.equals(RAYDIUM_USDC_VAULT) && !usdc.keys[12].isWritable)
            // No vault account rides on record_price or behind the burns' token programs — the vault's
            // state is two flags in Stats; the event CPI pair follows the token programs directly
            // The two Raydium vaults ride on record_price, initialize, both burns and the stars (the reference
            // mark). Read, never called.
            const record = ixs.RecordPrice[0]
            t('record_price carries seven accounts (five + the two reference vaults) and the burns carry no vault account of the other currency',
                record.keys.length === 7 && record.keys[0].pubkey.equals(a.history) && record.keys[1].pubkey.equals(a.stats)
                && record.keys[5].pubkey.equals(RAYDIUM_SOL_VAULT) && record.keys[6].pubkey.equals(RAYDIUM_USDC_VAULT)
                && burn.keys[12].pubkey.equals(RAYDIUM_SOL_VAULT) && burn.keys[13].pubkey.equals(RAYDIUM_USDC_VAULT)
                && burn.keys[16].pubkey.equals(eventCpiKeys(a)[0].pubkey) && usdc.keys[16].pubkey.equals(eventCpiKeys(a)[0].pubkey))
            const init = ixs.Initialize[0]
            t('initialize carries the pinned pool and its two vaults to seed the allowance base, the two reference vaults, the pot with its mint and token program',
                init.keys.length === 14 && init.keys[5].pubkey.equals(PUMP_POOL) && init.keys[6].pubkey.equals(PUMP_POOL_BASE_ACCOUNT) && init.keys[7].pubkey.equals(PUMP_POOL_QUOTE_ACCOUNT)
                && init.keys[8].pubkey.equals(RAYDIUM_SOL_VAULT) && init.keys[9].pubkey.equals(RAYDIUM_USDC_VAULT)
                && init.keys[10].pubkey.equals(a.pot) && init.keys[10].isWritable && init.keys[11].pubkey.equals(NIPPIN_MINT) && init.keys[12].pubkey.equals(TOKEN_2022_PROGRAM) && init.keys[13].pubkey.equals(SYSTEM_PROGRAM))
        }
        // the claims: no signer, derived destinations
        {
            const claim = ixs.CrankClaim[0]
            t('the curve claim sends max_base = 0 and max_quote = u64::MAX', claim.data.length === 24 && new BN(claim.data.subarray(8, 16), 'le').isZero() && new BN(claim.data.subarray(16, 24), 'le').eq(new BN('18446744073709551615')))
            t('the curve claim’s quote receiver is the vault’s account for the pool’s quote', claim.keys[6].pubkey.equals(a.vaultQuote)
                && claimCurveFeeIx({ config: sample, pool: sample, baseMint: sample, quoteMint: USDC_MINT, baseTokenProgram: TOKEN_2022_PROGRAM })!.keys[6].pubkey.equals(a.vaultUsdc))
            t('the curve claim names the DBC program, its pool authority and event authority', claim.keys[14].pubkey.equals(DBC_PROGRAM)
                && claim.keys[2].pubkey.equals(PublicKey.findProgramAddressSync([Buffer.from('pool_authority')], DBC_PROGRAM)[0])
                && claim.keys[13].pubkey.equals(PublicKey.findProgramAddressSync([Buffer.from('__event_authority')], DBC_PROGRAM)[0]))
            const lp = ixs.CrankClaimLp[0]
            t('the LP claim names the DAMM program and puts the quote account where token B is', lp.keys[16].pubkey.equals(DAMM_V2_PROGRAM) && lp.keys[7].pubkey.equals(a.vaultQuote) && lp.keys[2].pubkey.equals(a.vaultQuote))
            const creation = ixs.CrankClaimCreationFee[0]
            t('the creation-fee claim pays into the vault’s WSOL account', creation.keys[4].pubkey.equals(a.vaultQuote) && creation.keys[4].isWritable && creation.data.equals(disc('global:crank_claim_creation_fee')))
            // the program derives the destinations itself (so the app's choice cannot steer the money)
            const quoteDerived = /let vault = vault_address\(a\.stats\.vault_bump\)\?;[\s\S]*require_keys_eq!\(\s*[a-z_.()]+,\s*associated_token_address\(&vault, &[A-Za-z_]+, &WSOL_TOKEN_PROGRAM\),\s*BurnError::WrongReserveAccount\s*\);/
            const othersOwned: Record<string, RegExp[]> = {
                crank_claim: [/require_vault_owned\(&a\.vault_base_account, &vault\)\?;/],
                crank_claim_lp: [/require_vault_owned\(&a\.vault_token_a_account, &vault\)\?;/, /require_vault_owned\(&a\.vault_token_b_account, &vault\)\?;/],
                crank_claim_creation_fee: [],
            }
            for (const fnName of ['crank_claim', 'crank_claim_lp', 'crank_claim_creation_fee']) {
                const j = rust.indexOf(`    pub fn ${fnName}(`)
                const fn = j < 0 ? '' : rust.slice(j, rust.indexOf('\n    }\n', j)).replace(/^\s*\/\/.*$/gm, '')
                t(`${fnName}: the account the quote is paid into is held against the address the program derives from its own vault${othersOwned[fnName].length ? ', and each other receiving account is checked to be the vault\'s' : ''}`,
                    quoteDerived.test(fn) && othersOwned[fnName].every(p => p.test(fn)))
            }
        }
        // the star
        {
            const star = ixs.StarToken[0]
            t('the star sends the discriminator, u64 stars, u64 max_nippin', star.data.length === 24 && star.data.subarray(0, 8).equals(disc('global:star_token'))
                && new BN(star.data.subarray(8, 16), 'le').eqn(7) && new BN(star.data.subarray(16, 24), 'le').eqn(123))
            t('the star account is the PDA ["stars", mint]', star.keys[4].pubkey.equals(PublicKey.findProgramAddressSync([Buffer.from('stars'), sample.toBuffer()], a.program)[0]) && star.keys[4].pubkey.equals(starAddress(sample)!) && star.keys[4].isWritable)
            t('the pot, the pool reserves, the reference and the token program are the pinned ones',
                star.keys[6].pubkey.equals(a.pot) && star.keys[6].isWritable
                && star.keys[7].pubkey.equals(PUMP_POOL) && star.keys[8].pubkey.equals(PUMP_POOL_BASE_ACCOUNT) && star.keys[9].pubkey.equals(PUMP_POOL_QUOTE_ACCOUNT)
                && star.keys[10].pubkey.equals(RAYDIUM_SOL_VAULT) && star.keys[11].pubkey.equals(RAYDIUM_USDC_VAULT) && star.keys[12].pubkey.equals(TOKEN_2022_PROGRAM))
        }
        {
            const fieldNames = (name: string): string[] => {
                const i = rust.indexOf(`pub struct ${name}<'info> {`)
                return i < 0 ? [] : (rust.slice(i, rust.indexOf('\n}', i)).match(/^\s{4}pub [a-z_0-9]+:/gm) ?? []).map(x => x.replace(/^\s+pub /, '').replace(':', ''))
            }
            const K = Object.fromEntries(['payer', 'nippinAcc', 'quoteAcc', 'config', 'pool', 'baseMint', 'position', 'nftAcc', 'tokenAVault', 'tokenBVault', 'tokenAMint', 'starMint', 'launchPool']
                .map((n, i) => [n, PublicKey.findProgramAddressSync([Buffer.from(`role-${n}`), Buffer.from([i])], a.program)[0]])) as Record<string, PublicKey>
            type TransactionInstructionLike = { programId: PublicKey; keys: { pubkey: PublicKey }[] }
            const own = (list: TransactionInstructionLike[]) => list.find(x => x.programId.equals(a.program))!
            const st = fakeState({ quote: true, nippin: true, usdc: true })
            const expect: Record<string, { ix: TransactionInstructionLike; keys: Record<string, PublicKey> }> = {
                Initialize: { ix: initializeIx(K.payer)!, keys: { payer: K.payer, stats: a.stats, history: a.history, vault_authority: a.vaultAuthority, claimer: a.claimer, pump_pool: PUMP_POOL, pool_base_token_account: PUMP_POOL_BASE_ACCOUNT, pool_quote_token_account: PUMP_POOL_QUOTE_ACCOUNT, ref_sol_vault: RAYDIUM_SOL_VAULT, ref_usdc_vault: RAYDIUM_USDC_VAULT, pot: a.pot, nippin_mint: NIPPIN_MINT, base_token_program: TOKEN_2022_PROGRAM, system_program: SYSTEM_PROGRAM } },
                RewardTrade: { ix: rewardTradeIx(K.payer, K.launchPool)!, keys: { payer: K.payer, stats: a.stats, history: a.history, vault_authority: a.vaultAuthority, pot: a.pot, trader_nippin_account: ataOf(K.payer, NIPPIN_MINT, TOKEN_2022_PROGRAM), pump_pool: PUMP_POOL, pool_base_token_account: PUMP_POOL_BASE_ACCOUNT, pool_quote_token_account: PUMP_POOL_QUOTE_ACCOUNT, ref_sol_vault: RAYDIUM_SOL_VAULT, ref_usdc_vault: RAYDIUM_USDC_VAULT, base_token_program: TOKEN_2022_PROGRAM, instructions: INSTRUCTIONS_SYSVAR, launch_pool: K.launchPool } },
                RecordPrice: { ix: recordPriceIx()!, keys: { history: a.history, stats: a.stats, pump_pool: PUMP_POOL, pool_base_token_account: PUMP_POOL_BASE_ACCOUNT, pool_quote_token_account: PUMP_POOL_QUOTE_ACCOUNT, ref_sol_vault: RAYDIUM_SOL_VAULT, ref_usdc_vault: RAYDIUM_USDC_VAULT } },
                CrankBurnQuoted: { ix: own(burnQuotedIxs({ caller: K.payer, callerNippinAccount: K.nippinAcc, callerQuoteAccount: K.quoteAcc, spend: new BN(1), state: st })), keys: {
                    payer: K.payer, stats: a.stats, history: a.history, vault_authority: a.vaultAuthority, nippin_mint: NIPPIN_MINT, caller_nippin_account: K.nippinAcc, vault_base_account: a.vaultNippin, vault_quote_account: a.vaultQuote,
                    caller_quote_account: K.quoteAcc, pump_pool: PUMP_POOL, pool_base_token_account: PUMP_POOL_BASE_ACCOUNT, pool_quote_token_account: PUMP_POOL_QUOTE_ACCOUNT, ref_sol_vault: RAYDIUM_SOL_VAULT, ref_usdc_vault: RAYDIUM_USDC_VAULT, base_token_program: TOKEN_2022_PROGRAM, quote_token_program: TOKEN_PROGRAM } },
                CrankBurnQuotedUsdc: { ix: own(burnUsdcIxs({ caller: K.payer, callerNippinAccount: K.nippinAcc, callerUsdcAccount: K.quoteAcc, spend: new BN(1), state: st })), keys: {
                    payer: K.payer, stats: a.stats, history: a.history, vault_authority: a.vaultAuthority, nippin_mint: NIPPIN_MINT, caller_nippin_account: K.nippinAcc, vault_base_account: a.vaultNippin, vault_quote_account: a.vaultUsdc,
                    caller_quote_account: K.quoteAcc, pump_pool: PUMP_POOL, pool_base_token_account: PUMP_POOL_BASE_ACCOUNT, pool_quote_token_account: PUMP_POOL_QUOTE_ACCOUNT, ref_sol_vault: RAYDIUM_SOL_VAULT, ref_usdc_vault: RAYDIUM_USDC_VAULT, base_token_program: TOKEN_2022_PROGRAM, quote_token_program: TOKEN_PROGRAM } },
                CrankClaim: { ix: claimCurveFeeIx({ config: K.config, pool: K.pool, baseMint: K.baseMint, quoteMint: WSOL_MINT, baseTokenProgram: TOKEN_2022_PROGRAM })!, keys: {
                    stats: a.stats, claimer: a.claimer, pool_authority: dbcPoolAuthority(), config: K.config, pool: K.pool, vault_base_account: a.vaultNippin, vault_quote_account: a.vaultQuote, base_vault: dbcTokenVault(K.pool, K.baseMint), quote_vault: dbcTokenVault(K.pool, WSOL_MINT),
                    base_mint: K.baseMint, quote_mint: WSOL_MINT, base_token_program: TOKEN_2022_PROGRAM, quote_token_program: TOKEN_PROGRAM, dbc_event_authority: dbcEventAuthority(), dbc_program: DBC_PROGRAM } },
                CrankClaimLp: { ix: claimLpFeeIx({ pool: K.pool, position: K.position, positionNftAccount: K.nftAcc, tokenAMint: K.tokenAMint, tokenBMint: WSOL_MINT, tokenAVault: K.tokenAVault, tokenBVault: K.tokenBVault, tokenAProgram: TOKEN_2022_PROGRAM, tokenBProgram: TOKEN_PROGRAM, quoteMint: WSOL_MINT })!, keys: {
                    stats: a.stats, claimer: a.claimer, vault_quote_account: a.vaultQuote, pool_authority: dammPoolAuthority(), pool: K.pool, position: K.position, vault_token_a_account: ataOf(a.vaultAuthority, K.tokenAMint, TOKEN_2022_PROGRAM), vault_token_b_account: a.vaultQuote,
                    token_a_vault: K.tokenAVault, token_b_vault: K.tokenBVault, token_a_mint: K.tokenAMint, token_b_mint: WSOL_MINT, position_nft_account: K.nftAcc, token_a_program: TOKEN_2022_PROGRAM, token_b_program: TOKEN_PROGRAM, damm_event_authority: dammEventAuthority(), damm_program: DAMM_V2_PROGRAM } },
                CrankClaimCreationFee: { ix: claimCreationFeeIx({ config: K.config, pool: K.pool })!, keys: { stats: a.stats, claimer: a.claimer, config: K.config, pool: K.pool, vault_quote_account: a.vaultQuote, dbc_event_authority: dbcEventAuthority(), dbc_program: DBC_PROGRAM, quote_token_program: TOKEN_PROGRAM } },
                StarToken: { ix: starIx({ buyer: K.payer, buyerNippinAccount: K.nippinAcc, mint: K.starMint, stars: 1, maxNippin: new BN(1) })!, keys: {
                    payer: K.payer, stats: a.stats, history: a.history, token_mint: K.starMint, token_stars: starAddress(K.starMint)!, buyer_nippin_account: K.nippinAcc, pot: a.pot, pump_pool: PUMP_POOL, pool_base_token_account: PUMP_POOL_BASE_ACCOUNT, pool_quote_token_account: PUMP_POOL_QUOTE_ACCOUNT,
                    ref_sol_vault: RAYDIUM_SOL_VAULT, ref_usdc_vault: RAYDIUM_USDC_VAULT, base_token_program: TOKEN_2022_PROGRAM, system_program: SYSTEM_PROGRAM } },
            }
            for (const [struct, { ix, keys }] of Object.entries(expect)) {
                const fields = fieldNames(struct)
                const bad: string[] = []
                fields.forEach((f, i) => {
                    const want = keys[f]
                    if (!want) { bad.push(`${f}: a field this table does not know`); return }
                    if (!ix.keys[i] || !ix.keys[i].pubkey.equals(want)) bad.push(`#${i} ${f}: app ${ix.keys[i]?.pubkey.toBase58().slice(0, 8) ?? 'missing'}, struct ${want.toBase58().slice(0, 8)}`)
                })
                t(`${struct}: every account is the one the struct’s field names, in its order (${fields.length})`, fields.length > 0 && bad.length === 0, bad.slice(0, 2).join('; '))
            }
        }
        // the instruction discriminators are computed, not transcribed
        const discOf = (ix: { data: Buffer }) => ix.data.subarray(0, 8)
        const snake = (name: string) => name.replace(/[A-Z]/g, (c, i) => (i ? '_' : '') + c.toLowerCase())
        const otherDisc = Object.entries(ixs).filter(([struct, list]) => !discOf(list.find(x => x.programId.equals(a.program))!).equals(disc(`global:${snake(struct)}`))).map(([struct]) => struct)
        t('the discriminator of each of the nine instructions is sha256("global:<name>")', Object.keys(ixs).length === 9 && otherDisc.length === 0, otherDisc.join(', '))
    } else {
        t('builder checks need NEXT_PUBLIC_BURN_PROGRAM', false, 'unset')
    }
    // the registry builders
    {
        const cfg = new PublicKey('4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo')
        if (rootAddress()) {
            const regIxs = {
                InitializeRegistry: initializeRegistryIx(PublicKey.default)!,
                OpenChunk: openChunkIx(PublicKey.default, cfg, 0)!,
                Register: registerIx({ payer: PublicKey.default, pool: sample, config: cfg, chunk: 0 })!,
                Touch: touchIx({ pool: sample, config: cfg, chunk: 0 })!,
                RecordPosition: recordPositionIx({ pool: sample, config: cfg, chunk: 0, position: sample, positionNftAccount: sample })!,
            }
            for (const [struct, ix] of Object.entries(regIxs)) {
                const r = rustFields(rustReg, struct)
                t(`registry ${struct}: the app passes as many accounts as the program declares`, r.fields > 0 && ix.keys.length === r.fields, `program ${r.fields}, app ${ix.keys.length}`)
                t(`registry ${struct}: the signers are the struct’s (${r.signers})`, ix.keys.filter(k => k.isSigner).length === r.signers)
            }
            t('a migrated pool’s touch and register carry the DAMM pool as one more account',
                touchIx({ pool: sample, config: cfg, chunk: 0, dammPool: sample })!.keys.length === 4 && registerIx({ payer: PublicKey.default, pool: sample, config: cfg, chunk: 0, dammPool: sample })!.keys.length === 9)
            t('open_chunk sends the chunk as u16', regIxs.OpenChunk.data.length === 10 && regIxs.OpenChunk.data.readUInt16LE(8) === 0 && openChunkIx(PublicKey.default, cfg, 7)!.data.readUInt16LE(8) === 7)
            {
                const regId = new PublicKey(process.env.NEXT_PUBLIC_REGISTRY_PROGRAM!)
                const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b }
                const pda = (...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, regId)[0]
                const role = (n: string) => pda(Buffer.from(`role-${n}`))
                const P = { payer: role('payer'), pool: role('pool'), position: role('position'), nft: role('nft') }
                const root = pda(Buffer.from('root')), index = pda(Buffer.from('index'), cfg.toBuffer()), marker = pda(Buffer.from('entry'), P.pool.toBuffer())
                const page = (seed: string, c: PublicKey, chunk: number) => pda(Buffer.from(seed), c.toBuffer(), u16(chunk))
                const wantReg: Record<string, { ix: { keys: { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[] }; keys: Record<string, PublicKey> }> = {
                    InitializeRegistry: { ix: initializeRegistryIx(P.payer)!, keys: { payer: P.payer, root, system_program: SYSTEM_PROGRAM } },
                    OpenChunk: { ix: openChunkIx(P.payer, cfg, 3)!, keys: { payer: P.payer, root, config: cfg, index, previous_registry_page: page('registry', cfg, 2), registry_page: page('registry', cfg, 3), meter_page: page('meter', cfg, 3), system_program: SYSTEM_PROGRAM } },
                    Register: { ix: registerIx({ payer: P.payer, pool: P.pool, config: cfg, chunk: 3 })!, keys: { payer: P.payer, root, pool: P.pool, index, registry_page: page('registry', cfg, 3), meter_page: page('meter', cfg, 3), marker, system_program: SYSTEM_PROGRAM } },
                    Touch: { ix: touchIx({ pool: P.pool, config: cfg, chunk: 3 })!, keys: { pool: P.pool, marker, meter_page: page('meter', cfg, 3) } },
                    RecordPosition: { ix: recordPositionIx({ pool: P.pool, config: cfg, chunk: 3, position: P.position, positionNftAccount: P.nft })!, keys: { pool: P.pool, marker, registry_page: page('registry', cfg, 3), position: P.position, position_nft_account: P.nft } },
                }
                const fieldsOf = (name: string): string[] => {
                    const i = rustReg.indexOf(`pub struct ${name}<'info> {`)
                    return i < 0 ? [] : (rustReg.slice(i, rustReg.indexOf('\n}', i)).match(/^\s{4}pub [a-z_0-9]+:/gm) ?? []).map(x => x.replace(/^\s+pub /, '').replace(':', ''))
                }
                const idlReg = JSON.parse(readFileSync(new URL('../burn-program/idl/nippin_registry.json', import.meta.url), 'utf8')) as { instructions: { name: string; accounts: { name: string; writable?: boolean; signer?: boolean }[] }[] }
                const snake = (x: string) => x.replace(/([A-Z])/g, (_, c, i) => (i ? '_' : '') + c.toLowerCase())
                for (const [struct, { ix, keys }] of Object.entries(wantReg)) {
                    const fields = fieldsOf(struct), bad: string[] = []
                    fields.forEach((fname, i) => {
                        const want = keys[fname]
                        if (!want) { bad.push(`${fname}: a field this table does not know`); return }
                        if (!ix.keys[i] || !ix.keys[i].pubkey.equals(want)) bad.push(`#${i} ${fname}: app ${ix.keys[i]?.pubkey.toBase58().slice(0, 8) ?? 'missing'}, struct ${want.toBase58().slice(0, 8)}`)
                    })
                    t(`registry ${struct}: every account is the one the struct’s field names, in its order (${fields.length})`, fields.length > 0 && fields.length === ix.keys.length && bad.length === 0, bad.slice(0, 2).join('; '))
                    const idlIx = idlReg.instructions.find(x => x.name === snake(struct)), flags: string[] = []
                    idlIx?.accounts.forEach((acc, i) => {
                        if (acc.name !== fields[i]) flags.push(`#${i}: IDL ${acc.name}, struct ${fields[i]}`)
                        if (!!acc.writable !== ix.keys[i]?.isWritable) flags.push(`${acc.name}: IDL ${acc.writable ? 'writable' : 'read-only'}, app ${ix.keys[i]?.isWritable ? 'writable' : 'read-only'}`)
                        if (!!acc.signer !== ix.keys[i]?.isSigner) flags.push(`${acc.name}: IDL ${acc.signer ? 'signer' : 'no signer'}, app ${ix.keys[i]?.isSigner ? 'signer' : 'no signer'}`)
                    })
                    t(`registry ${struct}: the IDL names the same accounts in the same order, and every writable and signer flag is the app’s`, !!idlIx && idlIx.accounts.length === ix.keys.length && flags.length === 0, flags.slice(0, 2).join('; '))
                }
                t('the first chunk’s open names the root where a later chunk names the page before it', openChunkIx(P.payer, cfg, 0)!.keys[4].pubkey.equals(root) && openChunkIx(P.payer, cfg, 1)!.keys[4].pubkey.equals(page('registry', cfg, 0)))
                const { lookupTableAddresses, LOOKUP_CHUNKS } = await import('../lib/lookup.ts')
                const listed = new Set(lookupTableAddresses().map(k => k.toBase58()))
                const cfgs = [cfg, new PublicKey(process.env.NEXT_PUBLIC_CONFIG_USDC!)]
                const missing: string[] = [], beyond: string[] = []
                for (const c of cfgs) for (const seed of ['registry', 'meter']) {
                    for (let chunk = 0; chunk < 10; chunk++) if (!listed.has(page(seed, c, chunk).toBase58())) missing.push(`${seed} page ${chunk}`)
                    for (const chunk of [10, 11, 19]) if (listed.has(page(seed, c, chunk).toBase58())) beyond.push(`${seed} page ${chunk}`)
                }
                t('the lookup table’s list holds the registry page and the meter page of chunks 0 to 9 of both configs — forty addresses, derived here from their seeds — and no page of a later chunk',
                    LOOKUP_CHUNKS === 10 && missing.length === 0 && beyond.length === 0, [missing.length ? `missing: ${missing.slice(0, 3).join(', ')}` : '', beyond.length ? `listed: ${beyond.slice(0, 3).join(', ')}` : ''].filter(Boolean).join('; '))
                t('…with the root, both configs’ indexes, the registry program and its event authority', [root, pda(Buffer.from('index'), cfgs[0].toBuffer()), pda(Buffer.from('index'), cfgs[1].toBuffer()), regId, pda(Buffer.from('__event_authority'))].every(k => listed.has(k.toBase58())))
            }
            t('the registry discriminators are sha256("global:<name>")',
                regIxs.InitializeRegistry.data.equals(disc('global:initialize_registry')) && regIxs.Register.data.equals(disc('global:register'))
                && regIxs.Touch.data.equals(disc('global:touch')) && regIxs.RecordPosition.data.equals(disc('global:record_position')) && regIxs.OpenChunk.data.subarray(0, 8).equals(disc('global:open_chunk')))
            t('the registry account discriminators are sha256("account:<Name>")',
                ROOT_DISCRIMINATOR.equals(disc('account:RegistryRoot')) && INDEX_DISCRIMINATOR.equals(disc('account:RegistryIndex')) && REGISTRY_PAGE_DISCRIMINATOR.equals(disc('account:RegistryPage'))
                && METER_PAGE_DISCRIMINATOR.equals(disc('account:MeterPage')) && MARKER_DISCRIMINATOR.equals(disc('account:EntryMarker')))
            const p = registryPageAddress(cfg, 1)!, m = meterPageAddress(cfg, 1)!
            t('pages are keyed by seed, config and little-endian chunk', !p.equals(m) && !p.equals(registryPageAddress(cfg, 0)!) && !p.equals(registryPageAddress(cfg, 256)!)
                && indexAddress(cfg)!.equals(PublicKey.findProgramAddressSync([Buffer.from('index'), cfg.toBuffer()], new PublicKey(process.env.NEXT_PUBLIC_REGISTRY_PROGRAM!))[0])
                && markerAddress(sample)!.equals(PublicKey.findProgramAddressSync([Buffer.from('entry'), sample.toBuffer()], new PublicKey(process.env.NEXT_PUBLIC_REGISTRY_PROGRAM!))[0]))
            // what a trade appends
            const fields = { config: cfg, baseMint: sample, activationPoint: new BN(1), tradingFee: new BN(2), migrated: false }
            const forNew = registryIxsForTrade({ payer: PublicKey.default, pool: sample, fields, registration: { kind: 'unregistered', currentChunk: 0, chunkFull: false } })
            const forFull = registryIxsForTrade({ payer: PublicKey.default, pool: sample, fields, registration: { kind: 'unregistered', currentChunk: 0, chunkFull: true } })
            const forKnown = registryIxsForTrade({ payer: PublicKey.default, pool: sample, fields, registration: { kind: 'registered', marker: { index: 5, chunk: 0, bump: 1 } } })
            const none = registryIxsForTrade({ payer: PublicKey.default, pool: sample, fields, registration: { kind: 'noIndex' } })
            t('a new pool gets register + touch; a full chunk gets open_chunk first; a known pool only touch; no index, nothing',
                forNew.length === 2 && forNew[0].data.equals(disc('global:register')) && forFull.length === 3 && forFull[0].data.subarray(0, 8).equals(disc('global:open_chunk')) && forFull[0].data.readUInt16LE(8) === 1
                && forKnown.length === 1 && forKnown[0].data.equals(disc('global:touch')) && none.length === 0)
        } else {
            t('registry builder checks need NEXT_PUBLIC_REGISTRY_PROGRAM', false, 'unset')
        }
    }
    // the account decoders, against buffers in the program's layouts
    {
        const buf = Buffer.alloc(89)
        disc('account:TokenStars').copy(buf, 0)
        buf[8] = 254
        sample.toBuffer().copy(buf, 9)
        u64le(12).copy(buf, 41)
        u64le(1_793_500_020).copy(buf, 49)
        const d = decodeTokenStars(buf)
        t('TokenStars decodes bump, mint, stars and time at the Rust offsets', !!d && d.bump === 254 && d.mint.equals(sample) && d.stars.eqn(12) && d.lastStarUnix === 1_793_500_020)
        const wrong = Buffer.from(buf); disc('account:Stats').copy(wrong, 0)
        t('another account type at the same length does not decode', decodeTokenStars(wrong) === null)
        const m = rust.match(/impl TokenStars \{[^}]*?pub const FIELDS: usize = ([0-9 +]+);/s)
        const fields = m ? m[1].split('+').map(x => Number(x.trim())).reduce((a, b) => a + b, 0) : -1
        t('the Rust account has 73 bytes of fields (8 + 1 + 32 + 8 + 8 + 8 + 8) in its 89 (score and its time inside the slack)', fields === 73 && /pub const SLACK: usize = 16;/.test(rust), m ? m[1] : 'FIELDS not found')
        // The burn program's decay table is the registry's, byte for byte, so the stars' weight and the meter fade alike
        const tableOf = (src: string) => (src.match(/pub const DECAY_Q32: \[u64; 65\] = \[([\s\S]*?)\];/) ?? [])[1]?.split(',').map(x => x.trim()).filter(Boolean) ?? []
        const burnTable = tableOf(rust), regTable = tableOf(rustReg)
        t('the money program carries the registry\'s DECAY_Q32 (65 entries, identical) and its half-life', burnTable.length === 65 && burnTable.every((w, i) => w === regTable[i]) && /pub const HALF_LIFE_SECONDS: i64 = 86_400;/.test(rust))
        const scoreLines = cargoLines('emit_star_score_table')
        const sb = scoreLines.indexOf('STAR_SCORE_TABLE_BEGIN'), se = scoreLines.indexOf('STAR_SCORE_TABLE_END')
        const scoreRows = sb >= 0 && se > sb ? scoreLines.slice(sb + 1, se) : []
        t('the star score decays as the app\'s registry arithmetic does (the program\'s table of ten ages)', scoreRows.length === 10 && scoreRows.every(r => { const [dt, v] = r.split(/\s+/); return decay(new BN('1000000000000'), Number(dt)).toString() === v }), scoreRows.length ? '' : 'no table')
        // registry pages: a cold page with two rows, a hot page with two rows, a marker, root and index
        const header = (d: Buffer, kind: number, entry: number, count: number) => {
            d[8] = 1; d[9] = 250; d[10] = kind; d.writeUInt16LE(3, 12); d.writeUInt16LE(entry, 14); d.writeUInt32LE(count, 16); d.writeUInt32LE(10_000, 20)
            cfgKey.toBuffer().copy(d, 24); u64le(1_793_500_020).copy(d, 56)
        }
        const cfgKey = new PublicKey('4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo')
        const cold = Buffer.alloc(80 + 2 * 88); disc('account:RegistryPage').copy(cold, 0); header(cold, 0, 88, 2)
        sample.toBuffer().copy(cold, 80); u64le(1_700_000_000).copy(cold, 112); WSOL_MINT.toBuffer().copy(cold, 120); u64le(5).copy(cold, 152); u64le(1).copy(cold, 160)
        PUMP_POOL.toBuffer().copy(cold, 168); u64le(1_700_000_060).copy(cold, 200)
        const cp = decodeRegistryPage(cold)
        t('a cold page decodes its header and rows (pool, activation, position, locked u128)', !!cp && cp.header.chunk === 3 && cp.header.count === 2 && cp.header.config.equals(cfgKey)
            && cp.rows[0].pool.equals(sample) && cp.rows[0].activationPoint.eq(new BN(1_700_000_000)) && !!cp.rows[0].dammPosition && cp.rows[0].dammPosition.equals(WSOL_MINT)
            && cp.rows[0].positionLocked.eq(new BN(1).shln(64).addn(5)) && cp.rows[1].pool.equals(PUMP_POOL) && cp.rows[1].dammPosition === null)
        const hot = Buffer.alloc(80 + 2 * 24); disc('account:MeterPage').copy(hot, 0); header(hot, 1, 24, 2)
        u64le(11).copy(hot, 80); u64le(22).copy(hot, 88); u64le(1_793_500_020).copy(hot, 96)
        const hp = decodeMeterPage(hot)
        t('a hot page decodes fee_seen, score, score_unix', !!hp && hp.rows.length === 2 && hp.rows[0].feeSeen.eqn(11) && hp.rows[0].score.eqn(22) && hp.rows[0].scoreUnix === 1_793_500_020)
        t('a cold page does not decode as hot, nor the reverse', decodeMeterPage(cold) === null && decodeRegistryPage(hot) === null)
        const shortCold = cold.subarray(0, 80 + 88 + 10)
        t('a page whose data ends mid-row yields only the whole rows', decodeRegistryPage(shortCold)!.rows.length === 1)
        const marker = Buffer.alloc(16); disc('account:EntryMarker').copy(marker, 0); marker.writeUInt32LE(777, 8); marker.writeUInt16LE(2, 12); marker[14] = 251
        const mk = decodeMarker(marker)
        t('a marker decodes index, chunk, bump', !!mk && mk.index === 777 && mk.chunk === 2 && mk.bump === 251)
        const root = Buffer.alloc(40); disc('account:RegistryRoot').copy(root, 0); root[8] = 1; root[9] = 252; u64le(9).copy(root, 16); u64le(2).copy(root, 24); u64le(1_793_500_020).copy(root, 32)
        const rt = decodeRoot(root)
        t('the root decodes its counters', !!rt && rt.poolsRegistered.eqn(9) && rt.chunksOpened.eqn(2) && rt.createdUnix === 1_793_500_020)
        const index = Buffer.alloc(64); disc('account:RegistryIndex').copy(index, 0); index[8] = 1; index[9] = 253; index.writeUInt16LE(4, 14); u64le(40_003).copy(index, 16); cfgKey.toBuffer().copy(index, 24); u64le(1_793_500_020).copy(index, 56)
        const ix = decodeIndex(index)
        t('the index decodes current chunk, total and config', !!ix && ix.currentChunk === 4 && ix.total.eqn(40_003) && ix.config.equals(cfgKey))
        // foreign layouts
        const dbc = Buffer.alloc(424); disc('account:VirtualPool').copy(dbc, 0); cfgKey.toBuffer().copy(dbc, 72); sample.toBuffer().copy(dbc, 136); u64le(1_700_000_000).copy(dbc, 296); dbc[305] = 1; u64le(123_456).copy(dbc, 336)
        t('the DBC pool discriminator is sha256("account:VirtualPool")', disc('account:VirtualPool').equals(Buffer.from([0xd5, 0xe0, 0x05, 0xd1, 0x62, 0x45, 0x77, 0x5c])))
        const cfgEnv = process.env.NEXT_PUBLIC_CONFIG_SOL
        if (cfgEnv === cfgKey.toBase58()) {
            const f = parseDbcPool(DBC_PROGRAM, dbc)
            t('a DBC pool of our config parses: config, base mint, activation, fee, migrated', !!f && f.config.equals(cfgKey) && f.baseMint.equals(sample) && f.activationPoint.eq(new BN(1_700_000_000)) && f.tradingFee.eqn(123_456) && f.migrated)
            const foreign = Buffer.from(dbc); sample.toBuffer().copy(foreign, 72)
            t('a pool of a foreign config, a wrong length, another owner: refused', parseDbcPool(DBC_PROGRAM, foreign) === null && parseDbcPool(DBC_PROGRAM, dbc.subarray(0, 423)) === null && parseDbcPool(DAMM_V2_PROGRAM, dbc) === null)
        } else {
            t('DBC pool parsing checks need NEXT_PUBLIC_CONFIG_SOL set to the localnet config', false, cfgEnv ?? 'unset')
        }
        const damm = Buffer.alloc(1112); disc('account:Pool').copy(damm, 0); sample.toBuffer().copy(damm, 168); WSOL_MINT.toBuffer().copy(damm, 200); new BN('77000000000').toArrayLike(Buffer, 'le', 16).copy(damm, 584)
        t('the DAMM pool discriminator equals pump’s (both sha256("account:Pool"))', disc('account:Pool').equals(PUMP_POOL_DISCRIMINATOR) && disc('account:Pool').equals(Buffer.from([241, 154, 109, 4, 17, 177, 109, 188])))
        t('a DAMM pool’s LP-B fee parses for the right mints only', parseDammPoolFee(DAMM_V2_PROGRAM, damm, sample, WSOL_MINT)!.eq(new BN('77000000000'))
            && parseDammPoolFee(DAMM_V2_PROGRAM, damm, WSOL_MINT, sample) === null && parseDammPoolFee(DBC_PROGRAM, damm, sample, WSOL_MINT) === null)
        const pos = Buffer.alloc(400); disc('account:Position').copy(pos, 0); PUMP_POOL.toBuffer().copy(pos, 8); sample.toBuffer().copy(pos, 40); new BN(1).shln(70).toArrayLike(Buffer, 'le', 16).copy(pos, 184)
        t('a DAMM position parses pool, NFT mint and locked u128', (() => { const p = parseDammPosition(DAMM_V2_PROGRAM, pos); return !!p && p.pool.equals(PUMP_POOL) && p.nftMint.equals(sample) && p.locked.eq(new BN(1).shln(70)) })()
            && disc('account:Position').equals(Buffer.from([170, 188, 143, 228, 122, 64, 247, 208])))
        t('the DAMM pool address orders the mints and uses the migration config', dammPoolAddress(sample, WSOL_MINT).equals(dammPoolAddress(WSOL_MINT, sample))
            && dammPoolAddress(sample, WSOL_MINT).equals(PublicKey.findProgramAddressSync([Buffer.from('pool'), DAMM_MIGRATION_CONFIG.toBuffer(),
                ...(Buffer.compare(sample.toBuffer(), WSOL_MINT.toBuffer()) > 0 ? [sample.toBuffer(), WSOL_MINT.toBuffer()] : [WSOL_MINT.toBuffer(), sample.toBuffer()])], DAMM_V2_PROGRAM)[0]))
    }
    // the events: discriminators, the self-CPI form, the log form
    t('the event discriminators are sha256("event:<Name>"), Rewarded included', EVENT_DISCRIMINATORS.Burned.equals(disc('event:Burned')) && EVENT_DISCRIMINATORS.Claimed.equals(disc('event:Claimed')) && EVENT_DISCRIMINATORS.Starred.equals(disc('event:Starred'))
        && EVENT_DISCRIMINATORS.Rewarded.equals(disc('event:Rewarded')))
    // Anchor keeps the tag as the u64 0x1d9acb512ea545e4 (= sha256("anchor:event")[..8]
    // read big-endian) and writes it little-endian, so on the wire the eight
    // bytes are reversed.
    t('the event-CPI tag is Anchor’s sha256("anchor:event")[..8], little-endian', EVENT_CPI_TAG.equals(Buffer.from(disc('anchor:event')).reverse()))
    {
        const starred = Buffer.concat([disc('event:Starred'), sample.toBuffer(), PublicKey.default.toBuffer(), u64le(3), new BN('1457425878777').toArrayLike(Buffer, 'le', 8), u64le(15), u64le(1_793_500_020)])
        const burned = Buffer.concat([disc('event:Burned'), PublicKey.default.toBuffer(), WSOL_MINT.toBuffer(), u64le(200_000_000), u64le(999), u64le(1_793_500_021), u64le(1_325)])
        const claimed = Buffer.concat([disc('event:Claimed'), sample.toBuffer(), USDC_MINT.toBuffer(), u64le(5_000), Buffer.from([2]), u64le(1_793_500_022)])
        const s = decodeEvent(starred), b = decodeEvent(burned), c = decodeEvent(claimed)
        t('a Starred event decodes to its fields', !!s && s.kind === 'Starred' && s.mint.equals(sample) && s.stars.eqn(3) && s.nippinPaid.eq(new BN('1457425878777')) && s.totalStars.eqn(15) && s.unix === 1_793_500_020)
        t('a Burned event decodes to its fields (with the ramp’s discount)', !!b && b.kind === 'Burned' && b.quoteMint.equals(WSOL_MINT) && b.spend.eq(new BN(200_000_000)) && b.nippinBurned.eqn(999) && b.unix === 1_793_500_021 && b.discountBps === 1_325)
        t('a Claimed event decodes to its fields, the kind a byte', !!c && c.kind === 'Claimed' && c.source.equals(sample) && c.gained.eqn(5_000) && c.claimKind === 2 && c.unix === 1_793_500_022)
        const rewarded = Buffer.concat([disc('event:Rewarded'), sample.toBuffer(), u64le(4_500_000), new BN('22752778063').toArrayLike(Buffer, 'le', 8), u64le(1_793_500_023)])
        const rw = decodeEvent(rewarded)
        t('a Rewarded event decodes to its fields: trader, fee 4,500,000 lamports, 22,752.778063 NIPPIN, time', !!rw && rw.kind === 'Rewarded' && rw.trader.equals(sample) && rw.feeLamports.eqn(4_500_000) && rw.nippin.eq(new BN('22752778063')) && rw.unix === 1_793_500_023)
        t('a truncated event is skipped, not misread', decodeEvent(starred.subarray(0, starred.length - 1)) === null && decodeEvent(Buffer.concat([disc('event:Other'), starred.subarray(8)])) === null)
        if (a) {
            const inner = [
                { programId: a.program, data: Buffer.concat([EVENT_CPI_TAG, burned]) },
                { programId: DBC_PROGRAM, data: Buffer.concat([EVENT_CPI_TAG, claimed]) },     // another program's self-CPI: skipped
                { programId: a.program, data: Buffer.concat([EVENT_CPI_TAG, claimed]) },
                { programId: a.program, data: burned },                                          // no tag: not an event
                { programId: TOKEN_PROGRAM, data: Buffer.from([3, 0, 0, 0, 0, 0, 0, 0, 0]) },
            ]
            const evs = parseEventsFromInner(inner)
            t('events are read off our own self-CPIs only, in order', evs.length === 2 && evs[0].kind === 'Burned' && evs[1].kind === 'Claimed')
        }
        const ord = (name: string) => {
            const i = rust.indexOf(`pub struct ${name} {`)
            const body = i < 0 ? '' : rust.slice(i, rust.indexOf('\n}', i))
            return (body.match(/^\s{4}pub (\w+):/gm) ?? []).map(x => x.replace(/^\s+pub /, '').replace(':', ''))
        }
        t('Burned’s fields are in the parser’s order', ord('Burned').join(',') === 'caller,quote_mint,spend,nippin_burned,unix,discount_bps')
        t('Claimed’s fields are in the parser’s order', ord('Claimed').join(',') === 'source,quote_mint,gained,kind,unix')
        t('Starred’s fields are in the parser’s order', ord('Starred').join(',') === 'mint,buyer,stars,nippin_paid,total_stars,unix')
        t('Rewarded’s fields are in the parser’s order', ord('Rewarded').join(',') === 'trader,fee_lamports,nippin,unix')
        t('the events are emitted through emit_cpi, not logs', (rust.match(/emit_cpi!\(/g) ?? []).length >= 6 && !/\bemit!\(/.test(rust.replace(/^\s*\/\/.*$/gm, '')))
    }
}

// --- 4. the addresses ---------------------------------------------------
console.log(`\n\n4. ADDRESSES\n${line()}`)
const rustPubkey = (name: string) => rust.match(new RegExp(`pub const ${name}: Pubkey = pubkey!\\("([^"]+)"\\)`))?.[1] ?? null
t('NIPPIN_MINT agrees', rustPubkey('NIPPIN_MINT') === NIPPIN_MINT.toBase58(), NIPPIN_MINT.toBase58().slice(0, 12) + '…')
t('WSOL_MINT agrees', rustPubkey('WSOL_MINT') === WSOL_MINT.toBase58())
t('the pinned pool agrees', rustPubkey('PUMP_POOL') === PUMP_POOL.toBase58(), PUMP_POOL.toBase58().slice(0, 12) + '…')
t('the pump AMM program agrees', rustPubkey('PUMP_AMM_PROGRAM') === PUMP_AMM_PROGRAM.toBase58())
t('USDC_MINT agrees', rustPubkey('USDC_MINT') === USDC_MINT.toBase58())
{
    const c = await import('../lib/constants.ts')
    t('constants.ts and burn.ts name the same USDC and SOL mints (defined twice, once each side)', c.USDC_MINT.equals(USDC_MINT) && c.SOL_MINT.equals(WSOL_MINT) && c.QUOTES.USDC.mint.equals(USDC_MINT) && c.QUOTES.SOL.mint.equals(WSOL_MINT))
}
t('the reference pool’s two vaults agree', rustPubkey('RAYDIUM_SOL_VAULT') === RAYDIUM_SOL_VAULT.toBase58() && rustPubkey('RAYDIUM_USDC_VAULT') === RAYDIUM_USDC_VAULT.toBase58())
t('the DBC and DAMM programs agree', rustPubkey('DBC_PROGRAM') === DBC_PROGRAM.toBase58() && rustPubkey('DAMM_V2_PROGRAM') === DAMM_V2_PROGRAM.toBase58())
{
    const ours = ataOf(PUMP_POOL, NIPPIN_MINT, TOKEN_2022_PROGRAM)
    const known = 'AGeQwd3JDaRs6yr7L8DQc4eNt8ixpBYYE7uMkizJtYAT'   // off a pump SDK instruction
    t('the pool’s NIPPIN reserve derives correctly', ours.toBase58() === known && PUMP_POOL_BASE_ACCOUNT.equals(ours), ours.toBase58() === known ? '' : `got ${ours.toBase58()}`)
    const q = ataOf(PUMP_POOL, WSOL_MINT, TOKEN_PROGRAM)
    t('the pool’s WSOL reserve derives correctly', q.toBase58() === '957tf248a8FvRhMxgC4dpbugQ3SufCFXyXaUHzbuuKz2' && PUMP_POOL_QUOTE_ACCOUNT.equals(q))
}

// --- 5. what the account constraints must forbid ----------------------
console.log(`\n\n5. WHAT THE ACCOUNT CONSTRAINTS FORBID\n${line()}`)
{
    const i = rust.indexOf("pub struct CrankBurnQuoted<'info> {")
    const body = i < 0 ? '' : rust.slice(i, rust.indexOf('\n}', i))
    t('CrankBurnQuoted: the NIPPIN token program is pinned', /#\[account\(address = NIPPIN_TOKEN_PROGRAM\)\]\s*\n\s*pub base_token_program/.test(body))
    t('CrankBurnQuoted: the WSOL token program is pinned', /#\[account\(address = WSOL_TOKEN_PROGRAM\)\]\s*\n\s*pub quote_token_program/.test(body))
    t('crank_burn_quoted pays out of the vault\'s WSOL account, derived in the handler', rust.includes('associated_token_address(&vault, &WSOL_MINT, &WSOL_TOKEN_PROGRAM)') && !/pub quote_mint/.test(body))
    t('CrankBurnQuoted: the pump pool is pinned', /address = PUMP_POOL\)\]\s*\n\s*pub pump_pool/.test(body))
    const j = rust.indexOf("pub struct CrankBurnQuotedUsdc<'info> {")
    const usdcBody = j < 0 ? '' : rust.slice(j, rust.indexOf('\n}', j))
    t('crank_burn_quoted_usdc pays out of the vault\'s USDC account, derived in the handler', rust.includes('associated_token_address(&vault, &USDC_MINT, &USDC_TOKEN_PROGRAM)') && !/pub quote_mint/.test(usdcBody))
    t('CrankBurnQuotedUsdc: both token programs and the reference are pinned', /#\[account\(address = NIPPIN_TOKEN_PROGRAM\)\]/.test(usdcBody) && /#\[account\(address = USDC_TOKEN_PROGRAM\)\]/.test(usdcBody)
        && /#\[account\(address = RAYDIUM_SOL_VAULT\)\]/.test(usdcBody) && /#\[account\(address = RAYDIUM_USDC_VAULT\)\]/.test(usdcBody))
    for (const [fnName, min] of [['crank_burn_quoted', 'MIN_BURN_LAMPORTS'], ['crank_burn_quoted_usdc', 'MIN_BURN_USDC']]) {
        const k = rust.indexOf(`pub fn ${fnName}(`)
        const fn = k < 0 ? '' : rust.slice(k, rust.indexOf('\n    }', k))
        t(`${fnName}: the caller names the amount, bounded by the minimum and the vault`, /spend: u64/.test(fn) && fn.includes(`spend >= ${min} && spend <= balance`) && /SpendOutOfRange/.test(fn))
        const capAt = fn.indexOf('within_delivery_cap(floor, max_delivery)'), pullAt = fn.indexOf('transfer_from_caller(')
        t(`${fnName}: checks max_delivery before anything is pulled, and prices through the ramp (price_burn_ramped)`, capAt > 0 && pullAt > capAt && /price_burn_ramped\(/.test(fn))
    }
    const burnTs = readFileSync(new URL('../lib/burn.ts', import.meta.url), 'utf8')
    t('the app sends the amount and the cap as two u64, in that order',
        /Buffer\.concat\(\[IX_CRANK_BURN_QUOTED, u64\(opts\.spend\), u64\(opts\.maxDelivery \?\? new BN\(0\)\)\]\)/.test(burnTs)
        && /Buffer\.concat\(\[IX_CRANK_BURN_QUOTED_USDC, u64\(opts\.spend\), u64\(opts\.maxDelivery \?\? new BN\(0\)\)\]\)/.test(burnTs))
    t('the burn claims nothing (claims ride on trades)', (() => {
        const k = rust.indexOf('pub fn crank_burn_quoted(')
        const fn = rust.slice(k, rust.indexOf('\n    }', k))
        return !/claim/.test(fn.replace(/^\s*\/\/.*$/gm, ''))
    })())
    t('the allow-list is one condition of exactly the two token programs, by their addresses',
        /fn require_known_token_program\(key: &Pubkey\) -> Result<\(\)> \{\s+require!\(\s+\*key == NIPPIN_TOKEN_PROGRAM \|\| \*key == WSOL_TOKEN_PROGRAM,\s+BurnError::WrongTokenProgram\s+\);\s+Ok\(\(\)\)\s+\}/.test(rust)
        && rustPubkey('NIPPIN_TOKEN_PROGRAM') === TOKEN_2022_PROGRAM.toBase58() && rustPubkey('WSOL_TOKEN_PROGRAM') === TOKEN_PROGRAM.toBase58())
    {
        // the CPI sites are `Instruction { program_id: … }` constructions; `TopIx { program_id }` (the sysvar's
        // list, read and never invoked) and the tests' fixtures are not
        const sites = [...rust.matchAll(/\bInstruction\s*\{\s*program_id:\s*([^,\n]+?)\s*,/g)].map(m => m[1].trim())
        const allowed = new Set(['DBC_PROGRAM', 'DAMM_V2_PROGRAM', 'token_program.key()'])
        const unknown = sites.filter(x => !allowed.has(x))
        t('every CPI target is accounted for (DBC, DAMM, a pinned token program)', sites.length >= 7 && unknown.length === 0, unknown.length ? `unrecognised: ${[...new Set(unknown)].join(', ')}` : `${sites.length} sites`)
    }
    t('the registry program makes no CPI but into the system program', !/program_id:/.test(rustReg) && (rustReg.match(/system_instruction::/g) ?? []).length >= 4)
}

{
    const a = burnAddresses()
    const pdas = a ? [a.program, a.stats, a.history, a.vaultAuthority, a.claimer, a.eventAuthority, a.vaultQuote, a.vaultNippin, a.vaultUsdc].map(k => k.toBase58()) : []
    t('the nine addresses of the program are derived and all distinct', pdas.length === 9 && new Set(pdas).size === 9)
}

console.log('\n' + line('='))
console.log(failures === 0
    ? 'THE PARTS AGREE. Preview and program compute the same floor, the same allowance and the same score, and the guards hold.'
    : `${failures} PROBLEM(S).`)
console.log(line('='))
process.exit(failures === 0 ? 0 : 1)
