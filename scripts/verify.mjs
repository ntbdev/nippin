/** Logic check of every config entry, computed rather than asserted. */
import { checkArgs, startedAs } from './args.mjs'
if (startedAs(import.meta.url)) checkArgs(process.argv.slice(2), { usage: 'usage: node scripts/verify.mjs   (no arguments)' })
import { validateConfigParameters, MIN_FEE_NUMERATOR, MIN_MIGRATED_POOL_FEE_BPS,
         MIN_LOCKED_LIQUIDITY_BPS, PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS,
         PARTNER_AND_CREATOR_SURPLUS_SHARE, PROTOCOL_FEE_PERCENT,
       } from '@meteora-ag/dynamic-bonding-curve-sdk'
import { PublicKey } from '@solana/web3.js'
import Decimal from 'decimal.js'
Decimal.set({ precision: 50 })

// IMPORTANT: no second copy of the config values here. Everything comes
// from build.mjs so the two cannot drift apart.
import {
    build, QUOTES as Q_BUILD, LEFTOVER_RECEIVER as INC, LEFTOVER,
    START_FEE_BPS, END_FEE_BPS, PERIODS, DURATION,
    MIGRATED_POOL_FEE_BPS, COMPOUNDING_FEE_BPS,
    CREATOR_TRADING_FEE_PCT, CREATOR_LP_PCT, MIGRATION_FEE_PCT,
    PCT_ON_MIGRATION, TOTAL_SUPPLY, POOL_CREATION_FEE_SOL,
    claimerOf, vaultOf, feeClaimerFor,
} from './build.mjs'

const Q64 = new Decimal(2).pow(64)

// Decimals as a plain number alongside; the rest comes from build.mjs
const QUOTES = Object.fromEntries(Object.entries(Q_BUILD).map(
    ([n, q]) => [n, { ...q, decN: Number(q.dec), thr: q.threshold }]))

const mk = (q) => build(q)

// Expected values, derived rather than typed in.
//
// Meteora takes its protocol share in both phases — see the header of
// build.mjs. Both phases use the same arithmetic.
const PROT = 0.20
const EXPECT_CURVE = END_FEE_BPS / 100
const EXPECT_CURVE_DIST = EXPECT_CURVE * (1 - PROT)
const EXPECT_CREATOR_CURVE = EXPECT_CURVE_DIST * CREATOR_TRADING_FEE_PCT / 100
const EXPECT_PLATFORM_CURVE = EXPECT_CURVE_DIST - EXPECT_CREATOR_CURVE
const EXPECT_METEORA_CURVE = EXPECT_CURVE * PROT
const EXPECT_LP = MIGRATED_POOL_FEE_BPS / 100
const EXPECT_LP_DIST = EXPECT_LP * (1 - PROT)
const EXPECT_LP_GROSS = EXPECT_LP_DIST * CREATOR_LP_PCT / 100
const EXPECT_PLATFORM_LP = EXPECT_LP_DIST - EXPECT_LP_GROSS
const EXPECT_LP_COMPOUND = EXPECT_LP_GROSS * COMPOUNDING_FEE_BPS / 10000
const EXPECT_LP_CLAIMABLE = EXPECT_LP_GROSS - EXPECT_LP_COMPOUND
const EXPECT_LP_MODE = COMPOUNDING_FEE_BPS > 0 ? 2 : 0
const pct = (n) => n.toFixed(3) + '%'

// WHAT THIS FILE CANNOT CATCH, stated plainly: PROT appears on both sides
// of every comparison below but one — the line "Meteora LP" holds it
// against the SDK's own PROTOCOL_FEE_PERCENT, so a figure typed wrong HERE
// is caught. If the SDK's constant were not what the program on the chain
// takes, expectation and computation would still move together and nothing
// here would notice. This script checks that the config matches our intent,
// not that our understanding of Meteora matches reality. The second
// question is answered by reading real migrated pools on mainnet.

let fail = 0, ran = 0
const EXPECTED_CHECKS = 101
const check = (name, ok, got, want) => {
    ran++
    if (!ok) fail++
    console.log('  ' + (ok ? 'OK  ' : 'FAIL') + '  ' + name.padEnd(46)
        + String(got).padStart(16) + (want ? '   want ' + want : ''))
}
const line = (c = '-', n = 92) => c.repeat(n)

const MINTS = { SOL: ['So11111111111111111111111111111111111111112', 9, 'wrapped SOL'], USDC: ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 6, 'USDC'] }
const KNOWN = { program: new PublicKey('11111111111111111111111111111111'), claimer: 'Fm27F1quGwBccQrTPKLaQAfRah1yj3hiXetqmEi61gjV', vault: '58CDQ9Qgw1ZPedjaTtwrR2MSG4EmmguHSPE2bFtyfinD' }
console.log('\n' + line('='))
console.log('THE ADDRESSES A CONFIG IS CREATED WITH')
console.log(line('='))
check('a known program id gives its claimer PDA', claimerOf(KNOWN.program).toBase58() === KNOWN.claimer, claimerOf(KNOWN.program).toBase58().slice(0, 11) + '…', KNOWN.claimer.slice(0, 11) + '…')
check('…and its vault PDA is another address', vaultOf(KNOWN.program).toBase58() === KNOWN.vault && KNOWN.vault !== KNOWN.claimer, vaultOf(KNOWN.program).toBase58().slice(0, 11) + '…', KNOWN.vault.slice(0, 11) + '…')
check('no leftover; its receiver the incinerator', LEFTOVER === 0 && INC.toBase58() === '1nc1nerator11111111111111111111111111111111', `${LEFTOVER} → ${INC.toBase58().slice(0, 11)}…`, '0 → 1nc1nerator…')

for (const [qn, q] of Object.entries(QUOTES)) {
    const c = mk(q)
    const bf = c.poolFees.baseFee
    console.log('\n' + line('='))
    console.log(`QUOTE ${qn}  —  threshold ${q.thr}, quote decimals ${q.decN}`)
    console.log(line('='))

    // valid?
    let valid = true
    try { validateConfigParameters({ ...c, leftoverReceiver: INC }) } catch { valid = false }
    check('validateConfigParameters', valid, valid ? 'valid' : 'ERROR')
    check('quote mint and its decimals', MINTS[qn] !== undefined && q.mint === MINTS[qn][0] && q.decN === MINTS[qn][1], `${String(q.mint).slice(0, 8)}… / ${q.decN}`, MINTS[qn] ? `${MINTS[qn][2]} / ${MINTS[qn][1]}` : 'a known quote')
    check('fee claimer = the claimer PDA', feeClaimerFor(qn, KNOWN.program).toBase58() === KNOWN.claimer, feeClaimerFor(qn, KNOWN.program).toBase58().slice(0, 11) + '…', 'the claimer, not the vault')

    // --- curve fees: the anti-sniper ramp
    const cliff = Number(bf.cliffFeeNumerator.toString())
    const steps = Number(bf.firstFactor), every = Number(bf.secondFactor), drop = Number(bf.thirdFactor)
    check(`curve fee starts at ${pct(START_FEE_BPS / 100)}`, Math.abs(cliff / 1e9 * 100 - START_FEE_BPS / 100) < 1e-9,
        pct(cliff / 1e9 * 100), pct(START_FEE_BPS / 100))
    check('above program minimum', cliff >= MIN_FEE_NUMERATOR, cliff, '>= ' + MIN_FEE_NUMERATOR)
    check(`ramp: ${PERIODS} steps of ${DURATION / PERIODS}s`, steps === PERIODS && every === DURATION / PERIODS,
        `${steps} x ${every}s`, `${PERIODS} x ${DURATION / PERIODS}s`)
    // The end value is what the fee will be for ever after the ramp, so it
    // has to be EXACTLY the configured end — no floor-division residue.
    const endsAt = cliff - steps * drop
    check(`ramp ends at exactly ${pct(EXPECT_CURVE)} and stays there`, endsAt === END_FEE_BPS * 100_000,
        pct(endsAt / 1e9 * 100), pct(EXPECT_CURVE))
    check('ramp covers the whole duration', steps * every === DURATION, `${steps * every}s`, `${DURATION}s`)
    check('dynamic curve fee off', c.poolFees.dynamicFee === null, String(c.poolFees.dynamicFee), 'null')
    check('collectFeeMode QuoteToken', c.collectFeeMode === 0, c.collectFeeMode, '0')

    // --- split. The ramp changes the TOTAL over time, never the shares:
    // Meteora 20%, the rest 70/30 creator/platform at every moment. So
    // the split is checked twice — at the start fee and at the end fee —
    // and there is no separate pot for the sniper surcharge.
    check(`cTFP = ${CREATOR_TRADING_FEE_PCT}`,
        c.creatorTradingFeePercentage === CREATOR_TRADING_FEE_PCT,
        c.creatorTradingFeePercentage, CREATOR_TRADING_FEE_PCT)
    const splitAt = (numerator) => {
        const tot = numerator / 1e9 * 100, prot = tot * PROT, dist = tot - prot
        const cr = dist * c.creatorTradingFeePercentage / 100
        return { prot, cr, pl: dist - cr }
    }
    const atEnd = splitAt(endsAt), atStart = splitAt(cliff)
    check(`creator curve = ${pct(EXPECT_CREATOR_CURVE)} after the ramp`,
        Math.abs(atEnd.cr - EXPECT_CREATOR_CURVE) < 1e-9, pct(atEnd.cr), pct(EXPECT_CREATOR_CURVE))
    check(`platform curve = ${pct(EXPECT_PLATFORM_CURVE)} after the ramp`,
        Math.abs(atEnd.pl - EXPECT_PLATFORM_CURVE) < 1e-9, pct(atEnd.pl), pct(EXPECT_PLATFORM_CURVE))
    check(`Meteora curve = ${pct(EXPECT_METEORA_CURVE)} after the ramp`,
        Math.abs(atEnd.prot - EXPECT_METEORA_CURVE) < 1e-9, pct(atEnd.prot), pct(EXPECT_METEORA_CURVE))
    const startScale = START_FEE_BPS / END_FEE_BPS
    check(`at the start the same shares, ${startScale.toFixed(2)}x larger`,
        Math.abs(atStart.cr - EXPECT_CREATOR_CURVE * startScale) < 1e-9
        && Math.abs(atStart.pl - EXPECT_PLATFORM_CURVE * startScale) < 1e-9
        && Math.abs(atStart.prot - EXPECT_METEORA_CURVE * startScale) < 1e-9,
        `${pct(atStart.prot)} / ${pct(atStart.cr)} / ${pct(atStart.pl)}`,
        'Meteora / creator / platform')

    // --- LP
    const lpTot = c.migratedPoolFee.poolFeeBps / 100
    const lpDist = lpTot * (1 - PROT)
    const crLp = lpDist * c.creatorPermanentLockedLiquidityPercentage / 100
    const plLp = lpDist - crLp
    check(`LP fee = ${pct(EXPECT_LP)}`, c.migratedPoolFee.poolFeeBps === MIGRATED_POOL_FEE_BPS,
        pct(lpTot), pct(EXPECT_LP))
    check('above LP minimum', c.migratedPoolFee.poolFeeBps >= MIN_MIGRATED_POOL_FEE_BPS,
        c.migratedPoolFee.poolFeeBps, '>= ' + MIN_MIGRATED_POOL_FEE_BPS)
    check(`Meteora LP = ${pct(EXPECT_LP * PROT)}`, Math.abs(lpTot * PROTOCOL_FEE_PERCENT / 100 - EXPECT_LP * PROT) < 1e-9, pct(lpTot * PROTOCOL_FEE_PERCENT / 100), pct(EXPECT_LP * PROT))
    check(`creator LP gross = ${pct(EXPECT_LP_GROSS)}`, Math.abs(crLp - EXPECT_LP_GROSS) < 1e-9,
        pct(crLp), pct(EXPECT_LP_GROSS))
    check(`platform LP = ${pct(EXPECT_PLATFORM_LP)}`, Math.abs(plLp - EXPECT_PLATFORM_LP) < 1e-9,
        pct(plLp), pct(EXPECT_PLATFORM_LP))
    check(`of that claimable = ${pct(EXPECT_LP_CLAIMABLE)}`,
        Math.abs(crLp * (1 - COMPOUNDING_FEE_BPS / 10000) - EXPECT_LP_CLAIMABLE) < 1e-9,
        pct(crLp * (1 - COMPOUNDING_FEE_BPS / 10000)), pct(EXPECT_LP_CLAIMABLE))
    const builtCompoundBps = Number(c.compoundingFeeBps)
    check(`of that compounding = ${pct(EXPECT_LP_COMPOUND)}`,
        Math.abs(crLp * builtCompoundBps / 10000 - EXPECT_LP_COMPOUND) < 1e-9,
        pct(crLp * builtCompoundBps / 10000), pct(EXPECT_LP_COMPOUND))
    check(`creator / platform liquidity = ${CREATOR_LP_PCT}/${100 - CREATOR_LP_PCT}`,
        c.creatorPermanentLockedLiquidityPercentage === CREATOR_LP_PCT
        && c.partnerPermanentLockedLiquidityPercentage === 100 - CREATOR_LP_PCT,
        `${c.creatorPermanentLockedLiquidityPercentage}/${c.partnerPermanentLockedLiquidityPercentage}`,
        `${CREATOR_LP_PCT}/${100 - CREATOR_LP_PCT}`)
    check('dynamic LP fee off', c.migratedPoolFee.dynamicFee === 0, c.migratedPoolFee.dynamicFee, '0')
    check(`LP collectFeeMode = ${EXPECT_LP_MODE}${EXPECT_LP_MODE === 2 ? ' (Compounding)' : ' (QuoteToken)'}`,
        c.migratedPoolFee.collectFeeMode === EXPECT_LP_MODE,
        c.migratedPoolFee.collectFeeMode, EXPECT_LP_MODE)
    check(`compounding = ${COMPOUNDING_FEE_BPS} bps`, c.compoundingFeeBps === COMPOUNDING_FEE_BPS,
        c.compoundingFeeBps, COMPOUNDING_FEE_BPS)
    check('compounding within allowed range', c.compoundingFeeBps >= 0 && c.compoundingFeeBps <= 10000,
        c.compoundingFeeBps, '0..10000')
    check('compounding only allowed in mode 2',
        !(c.compoundingFeeBps > 0 && c.migratedPoolFee.collectFeeMode !== 2), 'consistent')
    check('migratedPoolBaseFeeMode flat', c.migratedPoolBaseFeeMode === 0
        && c.migratedPoolMarketCapFeeSchedulerParams.numberOfPeriod === 0,
        c.migratedPoolBaseFeeMode + '/' + c.migratedPoolMarketCapFeeSchedulerParams.numberOfPeriod, '0/0')

    // --- liquidity
    const lockSum = c.creatorPermanentLockedLiquidityPercentage + c.partnerPermanentLockedLiquidityPercentage
    const freeSum = c.creatorLiquidityPercentage + c.partnerLiquidityPercentage
    check('locked + free = 100', lockSum + freeSum === 100, `${lockSum}+${freeSum}`, '100')
    check('nothing withdrawable', freeSum === 0, freeSum + '%', '0')
    check('above lock minimum', lockSum * 100 >= MIN_LOCKED_LIQUIDITY_BPS, lockSum * 100 + ' bps',
        '>= ' + MIN_LOCKED_LIQUIDITY_BPS)

    // --- migration
    check(`migration fee = ${MIGRATION_FEE_PCT}`,
        c.migrationFee.feePercentage === MIGRATION_FEE_PCT,
        c.migrationFee.feePercentage, MIGRATION_FEE_PCT)
    check('migrationFeeOption Customizable', c.migrationFeeOption === 6, c.migrationFeeOption, '6')
    check('migrationOption DAMM v2', c.migrationOption === 1, c.migrationOption, '1')
    // In lamports, and compared against build.mjs rather than against a
    // literal.
    const feeLamports = Math.round(POOL_CREATION_FEE_SOL * 1e9)
    check(`pool creation fee = ${POOL_CREATION_FEE_SOL} SOL`,
        Number(c.poolCreationFee) === feeLamports,
        Number(c.poolCreationFee), String(feeLamports))

    // --- surplus
    //
    // The surplus above the threshold is split between partner and creator
    // by the same cTFP: with cTFP 70 the platform gets 30% of the
    // partner-and-creator share. A line for the reader, not a check: the
    // program on the chain does the split.
    const surplus = (res, thr, cTFP) => {
        const pc = Math.floor((res - thr) * PARTNER_AND_CREATOR_SURPLUS_SHARE / 100)
        const cr = Math.floor(pc * cTFP / 100); return { partner: pc - cr, creator: cr }
    }
    const s = surplus(1e12, 0.85e12, c.creatorTradingFeePercentage)
    const surplusTotal = s.partner + s.creator
    console.log('  (info) ' + 'the surplus splits by the same cTFP'.padEnd(46 - 2) + ((s.creator / surplusTotal * 100).toFixed(2) + '%').padStart(16) + '   creator / the rest to the platform')

    // --- token
    check('tokenType SPLToken', c.tokenType === 0, c.tokenType, '0')
    check('base decimals 6', c.tokenDecimal === 6, c.tokenDecimal, '6')
    check('token authority immutable', c.tokenUpdateAuthority === 1, c.tokenUpdateAuthority, '1')
    check('activationType Timestamp', c.activationType === 1, c.activationType, '1')
    check('no vesting', Number(c.lockedVesting.amountPerPeriod) === 0
        && Number(c.lockedVesting.numberOfPeriod) === 0, 'all zero')
    check('no liquidity vesting', c.partnerLiquidityVestingInfo.vestingPercentage === 0
        && c.creatorLiquidityVestingInfo.vestingPercentage === 0, '0/0')
    check('enableFirstSwapWithMinFee false', c.enableFirstSwapWithMinFee === false,
        String(c.enableFirstSwapWithMinFee), 'false')

    // --- curve shape
    const price = (sq) => new Decimal(sq.toString()).div(Q64).pow(2)
        .mul(new Decimal(10).pow(6 - q.decN))
    const pA = price(c.sqrtStartPrice), pB = price(c.curve.at(-1).sqrtPrice)
    const mult = pB.div(pA)
    check('single curve point', c.curve.length === 1, c.curve.length, '1')
    // The label deliberately carries no decimals. It is sixteen.
    check('multiple = 16x', Math.abs(mult.toNumber() - 16) < 0.01,
        mult.toNumber().toFixed(1) + 'x', '16.0x')
    check('end price > start price', pB.gt(pA), 'yes')
    check('supply 1000 million',
        Number(c.tokenSupply.preMigrationTokenSupply) / 1e6 === 1_000_000_000 && TOTAL_SUPPLY === 1_000_000_000,
        (Number(c.tokenSupply.preMigrationTokenSupply) / 1e6 / 1e6).toFixed(0) + ' million', '1000 million')
    check('pre = post supply',
        c.tokenSupply.preMigrationTokenSupply.toString() === c.tokenSupply.postMigrationTokenSupply.toString(),
        'equal')
    const thrUnits = Number(c.migrationQuoteThreshold.toString()) / 10 ** q.decN
    check('threshold correct', Math.abs(thrUnits - q.thr) < 1e-6, thrUnits, q.thr)

    // Market figures
    const mcStart = pA.mul(1e9), mcEnd = pB.mul(1e9)
    console.log('\n  Figures:')
    console.log('    start market cap      ' + mcStart.toFixed(2) + ' ' + qn)
    console.log('    market cap at graduation ' + mcEnd.toFixed(2) + ' ' + qn)
    console.log('    tokens on the curve   '
        + (TOTAL_SUPPLY * (100 - PCT_ON_MIGRATION) / 100).toLocaleString('en-US'))
    console.log('    pool receives         ' + q.thr + ' ' + qn + ' minus Meteora\'s '
        + PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS / 100 + '%')
}

console.log('\n' + line('='))
if (ran !== EXPECTED_CHECKS) { fail++; console.log(`  FAIL  ${ran} checks ran, ${EXPECTED_CHECKS} are this script's — a check was removed, added or skipped`) }
console.log(fail === 0 ? 'ALL CHECKS PASSED' : `${fail} CHECK(S) FAILED`)
console.log(line('='))

// Exit non-zero on failure, so `npm run validate` does not carry on to
// the next script with a failure scrolled past unseen.
process.exit(fail === 0 ? 0 : 1)
