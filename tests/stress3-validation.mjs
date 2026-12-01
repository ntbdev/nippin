/**
 * STRESS TEST 3 — does the validation actually stop anything?
 *
 * `npm run validate` says "all valid". This file checks whether that
 * means anything: every parameter is pushed past its limit one at a
 * time, and the validation MUST refuse. Whatever gets through is a blind
 * spot.
 *
 * A check you cannot make fail is not a check.
 *
 *   node tests/run.mjs stress3-validation
 */
import {
    buildCurve, validateConfigParameters,
    ActivationType, BaseFeeMode, CollectFeeMode, DammV2DynamicFeeMode,
    MigratedCollectFeeMode, MigrationFeeOption, MigrationOption,
    TokenAuthorityOption, TokenDecimal, TokenType,
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import {
    LEFTOVER_RECEIVER, START_FEE_BPS, END_FEE_BPS, PERIODS, DURATION,
    MIGRATED_POOL_FEE_BPS, COMPOUNDING_FEE_BPS, CREATOR_TRADING_FEE_PCT,
    CREATOR_LP_PCT, MIGRATION_FEE_PCT, MIGRATION_FEE_CREATOR_PCT,
    PCT_ON_MIGRATION, POOL_CREATION_FEE_SOL, TOTAL_SUPPLY, LEFTOVER, QUOTES, build,
} from '../scripts/build.mjs'

/**
 * Our real values as the starting point, then one of them bent on
 * purpose.
 *
 * Every number here is imported from build.mjs rather than typed in
 * again.
 */
function params(changes = {}) {
    const p = {
        percentageSupplyOnMigration: PCT_ON_MIGRATION,
        migrationQuoteThreshold: QUOTES.SOL.threshold,
        token: {
            tokenType: TokenType.SPLToken,
            tokenBaseDecimal: TokenDecimal.SIX,
            tokenQuoteDecimal: TokenDecimal.NINE,
            tokenAuthorityOption: TokenAuthorityOption.Immutable,
            totalTokenSupply: TOTAL_SUPPLY,
            leftover: LEFTOVER,
        },
        fee: {
            baseFeeParams: {
                baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
                feeSchedulerParam: {
                    startingFeeBps: START_FEE_BPS, endingFeeBps: END_FEE_BPS,
                    numberOfPeriod: PERIODS, totalDuration: DURATION,
                },
            },
            dynamicFeeEnabled: false,
            collectFeeMode: CollectFeeMode.QuoteToken,
            creatorTradingFeePercentage: CREATOR_TRADING_FEE_PCT,
            poolCreationFee: POOL_CREATION_FEE_SOL,
            enableFirstSwapWithMinFee: false,
        },
        migration: {
            migrationOption: MigrationOption.MET_DAMM_V2,
            migrationFeeOption: MigrationFeeOption.Customizable,
            migrationFee: {
                feePercentage: MIGRATION_FEE_PCT,
                creatorFeePercentage: MIGRATION_FEE_CREATOR_PCT,
            },
            migratedPoolFee: {
                collectFeeMode: COMPOUNDING_FEE_BPS > 0
                    ? MigratedCollectFeeMode.Compounding
                    : MigratedCollectFeeMode.QuoteToken,
                dynamicFee: DammV2DynamicFeeMode.Disabled,
                poolFeeBps: MIGRATED_POOL_FEE_BPS,
                compoundingFeeBps: COMPOUNDING_FEE_BPS,
            },
        },
        liquidityDistribution: {
            partnerPermanentLockedLiquidityPercentage: 100 - CREATOR_LP_PCT,
            partnerLiquidityPercentage: 0,
            creatorPermanentLockedLiquidityPercentage: CREATOR_LP_PCT,
            creatorLiquidityPercentage: 0,
        },
        lockedVesting: {
            totalLockedVestingAmount: 0, numberOfVestingPeriod: 0,
            cliffUnlockAmount: 0, totalVestingDuration: 0,
            cliffDurationFromMigrationTime: 0,
        },
        activationType: ActivationType.Timestamp,
    }
    // set flat paths such as 'fee.creatorTradingFeePercentage'
    for (const [path, value] of Object.entries(changes)) {
        const parts = path.split('.')
        let o = p
        for (const k of parts.slice(0, -1)) o = o[k]
        o[parts.at(-1)] = value
    }
    return p
}

/**
 * A refusal is a sentence about the value ("… must be between 25 and 99",
 * "Sum of LP percentages must equal 100"). An exception out of the SDK's
 * arithmetic — its number parser on a negative or a zero ("Invalid
 * character", "Math operation overflow") — also stops the build, but it
 * is no validation: nobody decided that value was wrong.
 */
const CRASH = /^Invalid character|^Math operation overflow|TypeError|is not a function|Cannot read|undefined/

/** Builds and validates. Returns whether, where and how it fails. */
function attempt(changes) {
    let cfg
    try { cfg = buildCurve(params(changes)) }
    catch (e) { return { stage: 'buildCurve', msg: String(e.message), crash: CRASH.test(String(e.message)) } }
    try { validateConfigParameters({ ...cfg, leftoverReceiver: LEFTOVER_RECEIVER }) }
    catch (e) { return { stage: 'validate', msg: String(e.message), crash: CRASH.test(String(e.message)) } }
    return { stage: null }
}

const line = (c = '-', n = 104) => c.repeat(n)
console.log(line('='))
console.log('STRESS TEST 3 — IS INVALID INPUT REALLY REFUSED?')
console.log(line('='))

// First the normal case: that one MUST go through.
const normal = attempt({})
console.log(`\n  Our real values: ${normal.stage ? 'REFUSED (' + normal.msg + ')' : 'accepted'}`)
if (normal.stage) {
    console.log('\n  ABORTED: the real config is refused. Everything else is pointless then.')
    process.exit(1)
}
// …and the two configs as scripts/build.mjs itself builds them
for (const key of ['SOL', 'USDC']) {
    let said = 'accepted'
    try { validateConfigParameters({ ...build(QUOTES[key]), leftoverReceiver: LEFTOVER_RECEIVER }) } catch (e) { said = `REFUSED (${String(e.message)})` }
    console.log(`  The ${key} config of scripts/build.mjs: ${said}`)
    if (said !== 'accepted') { console.log('\n  ABORTED: a config the build script makes is refused.'); process.exit(1) }
}

// Now the attacks. Every one of them MUST be refused.
const attacks = [
    // --- fees
    [{ 'fee.baseFeeParams.feeSchedulerParam.startingFeeBps': 0 }, 'fee 0% (below the minimum of 25 bps)'],
    [{ 'fee.baseFeeParams.feeSchedulerParam.startingFeeBps': 1 }, 'fee 0.01%'],
    [{ 'fee.baseFeeParams.feeSchedulerParam.startingFeeBps': 24 }, 'fee just below the minimum'],
    [{ 'fee.baseFeeParams.feeSchedulerParam.startingFeeBps': 9901 }, 'fee 99.01% (above the maximum)'],
    [{ 'fee.baseFeeParams.feeSchedulerParam.startingFeeBps': 10001 }, 'fee above 100%'],
    [{ 'fee.baseFeeParams.feeSchedulerParam.startingFeeBps': -50 }, 'negative fee'],
    [{ 'fee.baseFeeParams.feeSchedulerParam.endingFeeBps': START_FEE_BPS + 10 },
        'ending fee HIGHER than the start (rising)'],
    // --- creator share
    [{ 'fee.creatorTradingFeePercentage': 101 }, 'cTFP 101%'],
    [{ 'fee.creatorTradingFeePercentage': -1 }, 'cTFP negative'],
    [{ 'fee.creatorTradingFeePercentage': 1000 }, 'cTFP 1000%'],
    // --- LP in the migrated pool
    [{ 'migration.migratedPoolFee.poolFeeBps': 9 }, 'LP fee 9 bps (below the minimum of 10)'],
    [{ 'migration.migratedPoolFee.poolFeeBps': 0 }, 'LP fee 0'],
    [{ 'migration.migratedPoolFee.poolFeeBps': 1001 }, 'LP fee 1001 bps (above the maximum of 1000)'],
    [{ 'migration.migratedPoolFee.poolFeeBps': 5000 }, 'LP fee 50%'],
    // --- compounding
    //
    // These three set compoundingFeeBps explicitly: compounding is off and
    // the baseline carries 0, so bending only the mode would change nothing
    // at all and the "attack" would come through for a reason that has
    // nothing to do with the validation.
    [{ 'migration.migratedPoolFee.collectFeeMode': MigratedCollectFeeMode.Compounding,
        'migration.migratedPoolFee.compoundingFeeBps': 10001 }, 'compounding above 10000'],
    [{ 'migration.migratedPoolFee.collectFeeMode': MigratedCollectFeeMode.Compounding,
        'migration.migratedPoolFee.compoundingFeeBps': -1 }, 'compounding negative'],
    [{ 'migration.migratedPoolFee.collectFeeMode': MigratedCollectFeeMode.QuoteToken,
        'migration.migratedPoolFee.compoundingFeeBps': 5000 }, 'compounding 5000 WITHOUT compounding mode'],
    // --- liquidity
    [{ 'liquidityDistribution.creatorPermanentLockedLiquidityPercentage': 101 }, 'locked 101%'],
    [{ 'liquidityDistribution.creatorPermanentLockedLiquidityPercentage': 50 },
        'sum comes to 80% instead of 100%'],
    [{ 'liquidityDistribution.creatorLiquidityPercentage': 50 }, 'sum comes to 150%'],
    [{ 'liquidityDistribution.creatorPermanentLockedLiquidityPercentage': 5 },
        'the creator\'s locked share at 5 beside the partner\'s 30: the sum is 35', /Sum of LP percentages must equal 100/],
    [{ 'liquidityDistribution.creatorPermanentLockedLiquidityPercentage': 5, 'liquidityDistribution.creatorLiquidityPercentage': 95,
        'liquidityDistribution.partnerPermanentLockedLiquidityPercentage': 0 },
        'only 5% locked, 95% withdrawable (below the minimum of 1000 bps)', /At least 1000 bps of migrated liquidity must be locked/],
    // --- migration
    [{ 'migration.migrationFee.feePercentage': 101 }, 'migration fee 101%'],
    [{ 'migration.migrationFee.feePercentage': -5 }, 'migration fee negative'],
    [{ 'migration.migrationFee.creatorFeePercentage': 101 }, 'creator share of the migration fee 101%'],
    // --- supply and threshold
    [{ percentageSupplyOnMigration: 0 }, '0% of the supply into the pool'],
    [{ percentageSupplyOnMigration: 100 }, '100% of the supply into the pool (nothing on the curve)'],
    [{ percentageSupplyOnMigration: 101 }, '101% of the supply'],
    [{ percentageSupplyOnMigration: -20 }, 'negative supply share'],
    [{ migrationQuoteThreshold: 0 }, 'threshold 0'],
    [{ migrationQuoteThreshold: -85 }, 'threshold negative'],
    [{ 'token.totalTokenSupply': 0 }, 'supply 0'],
    [{ 'token.totalTokenSupply': -1_000_000 }, 'supply negative'],
    [{ 'token.leftover': 2_000_000_000 }, 'leftover larger than the supply'],
    [{ 'token.leftover': -1 }, 'leftover negative'],
    [{ 'token.leftover': 800_000_001 }, 'leftover larger than the curve supply'],
    // --- vesting
    [{ 'lockedVesting.totalLockedVestingAmount': 1_000_000_000 }, 'a vesting amount without periods or a duration', /numberOfPeriod and totalVestingDuration must both be greater than zero/],
    [{ 'lockedVesting.totalLockedVestingAmount': 1_000_000_000, 'lockedVesting.numberOfVestingPeriod': 12, 'lockedVesting.totalVestingDuration': 31_536_000 },
        'the whole supply in a well-formed vesting', /exceed the total supply/],
    [{ 'lockedVesting.cliffUnlockAmount': 2_000_000_000 }, 'cliff larger than the vesting amount'],
]

console.log(`\n  ${'attack'.padEnd(58)}${'refused?'.padEnd(12)}by / reason`)
console.log('  ' + line('-', 102))

let letThrough = [], crashed = [], otherReason = []
for (const [changes, what, sentence] of attacks) {
    const r = attempt(changes)
    const ok = r.stage !== null
    if (!ok) letThrough.push([what, changes])
    else if (r.crash) crashed.push(what)
    else if (sentence && !sentence.test(r.msg)) otherReason.push([what, r.msg])
    console.log(`  ${(ok ? '' : '! ') + what.slice(0, 56).padEnd(ok ? 58 : 56)}`
        + (ok ? (r.crash ? 'crash' : 'yes') : 'NO').padEnd(12)
        + (ok ? `${r.stage}: ${r.msg.slice(0, 44)}` : 'COMES THROUGH'))
}

console.log('\n' + line('='))
const refused = attacks.length - letThrough.length - crashed.length
console.log(`${attacks.length} attacks: ${refused} refused by a sentence about the value, ${crashed.length} stopped by a crash of the SDK's arithmetic (nothing is built — but no validation said why), ${letThrough.length} through.`)
if (letThrough.length > 0) {
    console.log(`${letThrough.length} of ${attacks.length} attacks COME THROUGH:`)
    for (const [what, changes] of letThrough) {
        console.log(`   ${what}`)
        for (const [path, value] of Object.entries(changes)) {
            console.log(`      ${path} = ${value}`)
        }
    }
    console.log('\nThat does not mean the program accepts them — only that the')
    console.log('validation in the SDK does not catch them. Whatever gets through')
    console.log('has to be caught by the rehearsal, not by npm run validate.')
}
console.log(line('='))

/**
 * One blind spot is known and accepted: with totalLockedVestingAmount at
 * 0 the SDK does not look at cliffUnlockAmount at all, so a cliff larger
 * than the vesting amount passes. It is harmless here because we use no
 * vesting — both values are 0 in the real config.
 *
 * Everything beyond that KNOWN list is a new hole and ends the run with
 * a non-zero exit.
 */
const KNOWN = ['cliff larger than the vesting amount']
const surprises = letThrough.filter(([what]) => !KNOWN.includes(what))
if (surprises.length > 0) {
    console.log(`\n${surprises.length} of these are NEW — not on the known list:`)
    for (const [what] of surprises) console.log(`   ${what}`)
}
// The crashes are a known list too: seven values the SDK's number parser falls over before any rule is asked. One more is
// a value that used to be refused by name and no longer is; one fewer is a row to move — either way, look.
const KNOWN_CRASH = ['migration fee 101%', '0% of the supply into the pool', 'negative supply share', 'threshold 0', 'threshold negative', 'supply 0', 'supply negative']
const crashNews = [...crashed.filter(w => !KNOWN_CRASH.includes(w)).map(w => `${w} (now a crash)`), ...KNOWN_CRASH.filter(w => !crashed.includes(w)).map(w => `${w} (no longer a crash)`)]
if (crashNews.length > 0) {
    console.log(`\nThe list of crashes has changed:`)
    for (const w of crashNews) console.log(`   ${w}`)
}
console.log(`${attacks.filter(a => a[2]).length} rows name the sentence they must be refused with: ${otherReason.length} refused for another reason.`)
for (const [what, msg] of otherReason) console.log(`   ${what}: refused with "${msg.slice(0, 90)}"`)
process.exit(surprises.length === 0 && crashNews.length === 0 && otherReason.length === 0 ? 0 : 1)
