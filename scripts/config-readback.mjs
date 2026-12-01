/**
 * Reads a created config back off the chain and compares it field by field with build.mjs — 27 fields, the ten irreversible ones by name, and the curve, the supply, the stored
 * "none" fields and what the program derives from them (eighteen checks). An accepted transaction does not yet mean the values are actually in there — the program can clamp or
 * discard, especially for compoundingFeeBps and migratedCollectFeeMode.
 *
 * Its own module so it can be tested without a chain. A check you
 * cannot make fail is not a check.
 */
import {
    LEFTOVER_RECEIVER, feeClaimerFor, burnClaimer, burnVault, START_FEE_BPS, END_FEE_BPS, PERIODS, DURATION,
    MIGRATED_POOL_FEE_BPS,
    COMPOUNDING_FEE_BPS, CREATOR_TRADING_FEE_PCT, CREATOR_LP_PCT,
    MIGRATION_FEE_PCT, MIGRATION_FEE_CREATOR_PCT, POOL_CREATION_FEE_SOL,
    TOTAL_SUPPLY, QUOTES, build,
} from './build.mjs'
import { getMigrationThresholdPrice, getBaseTokenForSwap, getMigrationBaseToken, getMigrationQuoteAmountFromThreshold } from '@meteora-ag/dynamic-bonding-curve-sdk'

const s = (v) => v === null || v === undefined ? '-' : v.toString()

/**
 * The four on-chain fields of the fee scheduler, computed the way the
 * SDK computes them (getFeeSchedulerParams): both divisions floor. Kept
 * here, not copied from a printout, so that a change to the constants
 * changes the expectation with it — and so that the exactness argument
 * in build.mjs (20 steps land on exactly 0.90%) is checked, not
 * asserted: `endsAt` is what the fee will be for ever after the ramp.
 */
function schedulerFields() {
    const cliff = START_FEE_BPS * 100_000
    const periodFrequency = Math.floor(DURATION / PERIODS)
    const reduction = Math.floor((START_FEE_BPS - END_FEE_BPS) * 100_000 / PERIODS)
    return { cliff, periods: PERIODS, periodFrequency, reduction, endsAt: cliff - PERIODS * reduction }
}

/**
 * What the config MUST contain, derived from build.mjs.
 *
 * The fee claimer is read through a function, not a constant: it derives
 * from NIPPIN_BURN_PROGRAM, and without that variable the function throws
 * a sentence that names it.
 *
 * `quoteKey`: the function keeps the key so the mapping stays explicit.
 */
export function wantedValues(quoteMint, quoteKey) {
    return {
        feeClaimer: feeClaimerFor(quoteKey).toBase58(),
        leftoverReceiver: LEFTOVER_RECEIVER.toBase58(),
        quoteMint: quoteMint.toBase58(),
        // The ramp: start fee, steps, seconds per step, drop per step.
        cliffFeeNumerator: String(schedulerFields().cliff),
        'baseFee.firstFactor': String(schedulerFields().periods),
        'baseFee.secondFactor': String(schedulerFields().periodFrequency),
        'baseFee.thirdFactor': String(schedulerFields().reduction),
        baseFeeMode: '0',
        'dynamicFee.initialized': '0',
        creatorTradingFeePercentage: String(CREATOR_TRADING_FEE_PCT),
        creatorPermanentLockedLiquidityPercentage: String(CREATOR_LP_PCT),
        partnerPermanentLockedLiquidityPercentage: String(100 - CREATOR_LP_PCT),
        creatorLiquidityPercentage: '0',
        partnerLiquidityPercentage: '0',
        migrationFeePercentage: String(MIGRATION_FEE_PCT),
        creatorMigrationFeePercentage: String(MIGRATION_FEE_CREATOR_PCT),
        // In LAMPORTS, not in SOL. The config field is documented as
        // "pool creation fee in SOL lamports value" and the SDK converts
        // with nine decimals.
        poolCreationFee: String(Math.round(POOL_CREATION_FEE_SOL * 1e9)),
        migratedCollectFeeMode: String(COMPOUNDING_FEE_BPS > 0 ? 2 : 0),
        migratedPoolFeeBps: String(MIGRATED_POOL_FEE_BPS),
        migratedCompoundingFeeBps: String(COMPOUNDING_FEE_BPS),
        migratedDynamicFee: '0',
        tokenUpdateAuthority: '1',   // immutable
        tokenDecimal: '6',
        tokenType: '0',              // SPL token (the launched tokens; the app's token program follows it)
        activationType: '1',         // timestamp
        collectFeeMode: '0',         // quote token
        migrationOption: '1',        // DAMM v2
    }
}

/**
 * What a BUILT createConfig instruction carries, under the names of `wantedValues`. `p` is the instruction's decoded
 * `configParameters`; `keys` its accounts in the program's order — the config, the fee claimer, the leftover receiver,
 * the quote mint. The on-chain account names some of these fields differently (`actualValues`).
 */
function sentValues(p, keys) {
    return {
        feeClaimer: s(keys[1]),
        leftoverReceiver: s(keys[2]),
        quoteMint: s(keys[3]),
        cliffFeeNumerator: s(p.poolFees?.baseFee?.cliffFeeNumerator),
        'baseFee.firstFactor': s(p.poolFees?.baseFee?.firstFactor),
        'baseFee.secondFactor': s(p.poolFees?.baseFee?.secondFactor),
        'baseFee.thirdFactor': s(p.poolFees?.baseFee?.thirdFactor),
        baseFeeMode: s(p.poolFees?.baseFee?.baseFeeMode),
        'dynamicFee.initialized': p.poolFees?.dynamicFee ? '1' : '0',
        creatorTradingFeePercentage: s(p.creatorTradingFeePercentage),
        creatorPermanentLockedLiquidityPercentage: s(p.creatorPermanentLockedLiquidityPercentage),
        partnerPermanentLockedLiquidityPercentage: s(p.partnerPermanentLockedLiquidityPercentage),
        creatorLiquidityPercentage: s(p.creatorLiquidityPercentage),
        partnerLiquidityPercentage: s(p.partnerLiquidityPercentage),
        migrationFeePercentage: s(p.migrationFee?.feePercentage),
        creatorMigrationFeePercentage: s(p.migrationFee?.creatorFeePercentage),
        poolCreationFee: s(p.poolCreationFee),
        migratedCollectFeeMode: s(p.migratedPoolFee?.collectFeeMode),
        migratedPoolFeeBps: s(p.migratedPoolFee?.poolFeeBps),
        migratedCompoundingFeeBps: s(p.compoundingFeeBps ?? 0),
        migratedDynamicFee: s(p.migratedPoolFee?.dynamicFee),
        tokenUpdateAuthority: s(p.tokenUpdateAuthority),
        tokenDecimal: s(p.tokenDecimal),
        tokenType: s(p.tokenType),
        activationType: s(p.activationType),
        collectFeeMode: s(p.collectFeeMode),
        migrationOption: s(p.migrationOption),
    }
}

/**
 * The built instruction against what is wanted, BEFORE it is sent. The 27 fields against `wantedValues`; the threshold
 * against the quote's constant, in raw units; the start price, the curve, the migration fee option, the vesting, the
 * supply and the first-swap flag against what build() gives. Pure, so the test can bend each one.
 */
export function sentChecks(p, keys, quoteMint, quoteKey) {
    const want = wantedValues(quoteMint, quoteKey), sent = sentValues(p, keys)
    const off = Object.keys(want).filter(k => want[k] !== sent[k])
    const q = Object.values(QUOTES).find(x => x.key === quoteKey), b = build(q)
    const thresholdWanted = String(BigInt(q.threshold) * 10n ** BigInt(q.dec)), thresholdSent = s(p.migrationQuoteThreshold)
    const points = (list) => (list ?? []).map(x => `${s(x?.sqrtPrice)}/${s(x?.liquidity)}`).join(' ')
    const vesting = (o) => ['amountPerPeriod', 'cliffDurationFromMigrationTime', 'frequency', 'numberOfPeriod', 'cliffUnlockAmount'].map(k => s(o?.[k] ?? 0)).join('/')
    const supply = (o) => o ? `${s(o.preMigrationTokenSupply)}/${s(o.postMigrationTokenSupply)}` : '0/0'
    const figures = (o) => ({ sqrtStartPrice: s(o.sqrtStartPrice), curve: points(o.curve), migrationFeeOption: s(o.migrationFeeOption), lockedVesting: vesting(o.lockedVesting), tokenSupply: supply(o.tokenSupply), enableFirstSwapWithMinFee: String(Boolean(o.enableFirstSwapWithMinFee)) })
    const carried = figures(p), built = figures(b)
    const curveOff = Object.keys(built).filter(k => built[k] !== carried[k])
    return { want, sent, off, count: Object.keys(want).length, thresholdWanted, thresholdSent, thresholdOk: thresholdSent === thresholdWanted, figures: carried, curveOff, curveOk: curveOff.length === 0 && carried.curve !== '' }
}

/** What the config that was read actually contains. */
function actualValues(c) {
    return {
        feeClaimer: s(c.feeClaimer),
        leftoverReceiver: s(c.leftoverReceiver),
        quoteMint: s(c.quoteMint),
        cliffFeeNumerator: s(c.poolFees?.baseFee?.cliffFeeNumerator),
        'baseFee.firstFactor': s(c.poolFees?.baseFee?.firstFactor),
        'baseFee.secondFactor': s(c.poolFees?.baseFee?.secondFactor),
        'baseFee.thirdFactor': s(c.poolFees?.baseFee?.thirdFactor),
        baseFeeMode: s(c.poolFees?.baseFee?.baseFeeMode),
        'dynamicFee.initialized': s(c.poolFees?.dynamicFee?.initialized),
        creatorTradingFeePercentage: s(c.creatorTradingFeePercentage),
        creatorPermanentLockedLiquidityPercentage: s(c.creatorPermanentLockedLiquidityPercentage),
        partnerPermanentLockedLiquidityPercentage: s(c.partnerPermanentLockedLiquidityPercentage),
        creatorLiquidityPercentage: s(c.creatorLiquidityPercentage),
        partnerLiquidityPercentage: s(c.partnerLiquidityPercentage),
        migrationFeePercentage: s(c.migrationFeePercentage),
        creatorMigrationFeePercentage: s(c.creatorMigrationFeePercentage),
        poolCreationFee: s(c.poolCreationFee),
        migratedCollectFeeMode: s(c.migratedCollectFeeMode),
        migratedPoolFeeBps: s(c.migratedPoolFeeBps),
        migratedCompoundingFeeBps: s(c.migratedCompoundingFeeBps),
        migratedDynamicFee: s(c.migratedDynamicFee),
        tokenUpdateAuthority: s(c.tokenUpdateAuthority),
        tokenDecimal: s(c.tokenDecimal),
        tokenType: s(c.tokenType),
        activationType: s(c.activationType),
        collectFeeMode: s(c.collectFeeMode),
        migrationOption: s(c.migrationOption),
    }
}

/**
 * THE IRREVERSIBLE FIELDS, each by name (launch checklist, step 3). The
 * field-by-field diff above
 * already covers every one of them — but a diff of 27 fields is a list
 * someone has to read, and these are the ones whose mismatch means the
 * config is garbage AND the programs that pin its address need a new
 * build. So they are asserted separately, with the reason, and the
 * creation script refuses to call a config good while any of them fails.
 * Pure, so the test can break each one.
 */
export function irreversibleChecks(c, quoteMint, quoteKey) {
    const a = actualValues(c)
    const claimer = burnClaimer().toBase58()
    return [
        ['fee_claimer is the money program\'s claimer PDA', a.feeClaimer === claimer,
            `stored ${a.feeClaimer}, claimer ${claimer} (the vault ${burnVault().toBase58()} is not the claimer)`],
        ['the claimer per quote key agrees with it', a.feeClaimer === feeClaimerFor(quoteKey).toBase58(), ''],
        ['quote_mint is the one the programs pin', a.quoteMint === quoteMint.toBase58(), `stored ${a.quoteMint}`],
        ['activation_type is 1 (Timestamp) — the fee ramp counts seconds, the app reads the point as a time', a.activationType === '1', `stored ${a.activationType}`],
        ['collect_fee_mode is 0 (QuoteToken) — the claims pay the vault in the quote currency', a.collectFeeMode === '0', `stored ${a.collectFeeMode}`],
        ['token_type is 0 (SPL) — the token program the app and the registry assume', a.tokenType === '0', `stored ${a.tokenType}`],
        ['partner_permanent_locked_liquidity_percentage > 0 — the registry records a graduated pool\'s position only with permanently locked liquidity',
            Number(a.partnerPermanentLockedLiquidityPercentage) > 0, `stored ${a.partnerPermanentLockedLiquidityPercentage}`],
        ['migration_option is 1 (DAMM v2) — the pool the registry derives', a.migrationOption === '1', `stored ${a.migrationOption}`],
        ['token_update_authority is 1 (immutable)', a.tokenUpdateAuthority === '1', `stored ${a.tokenUpdateAuthority}`],
        ['leftover_receiver is the incinerator', a.leftoverReceiver === LEFTOVER_RECEIVER.toBase58(), `stored ${a.leftoverReceiver}`],
    ]
}

/**
 * THE CURVE AND THE SUPPLY, AS SENT. The 27 fields above leave out what
 * decides the price path and the graduation: the threshold, the start
 * price, the curve's points, the migration fee option, the vesting and the
 * supply. Each is compared with what `build(quote)` sends — the same call
 * the creation makes. Three stored figures are the program's own arithmetic
 * over them (the swap base amount, the migration base threshold, the
 * migration price). All three are compared, with the SDK's own functions
 * over the curve sent — and so are the three flags the program sets (the
 * config's version, the quote token's kind, the fixed supply), against what
 * the program of the rehearsal's snapshot stores: a program whose
 * arithmetic or layout changed since the rehearsal shows here, at step 3,
 * before anything is built on the config. A config is immutable, so a
 * failure here is as final as one of the ten. Pure, so the test can break
 * each one.
 */
const DBC_PROGRAM_ID = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN'
const DBC_CONFIG_LEN = 1_048
export function curveChecks(c, quoteKey) {
    const p = build(Object.values(QUOTES).find(q => q.key === quoteKey))
    const points = (list) => (list ?? []).map(x => `${s(x?.sqrtPrice)}/${s(x?.liquidity)}`)
    const sent = points(p.curve), stored = points(c.curve), used = stored.filter(x => x !== '0/0')
    const VESTING = ['amountPerPeriod', 'cliffDurationFromMigrationTime', 'frequency', 'numberOfPeriod', 'cliffUnlockAmount']
    const vesting = (o) => VESTING.map(k => s(o?.[k] ?? 0)).join('/')
    const vestingStored = (o) => VESTING.map(k => s(o?.[k] ?? '-')).join('/')
    const supplySent = p.tokenSupply ? `${s(p.tokenSupply.preMigrationTokenSupply)}/${s(p.tokenSupply.postMigrationTokenSupply)}` : '0/0'
    const supplyStored = `${s(c.preMigrationTokenSupply ?? 0)}/${s(c.postMigrationTokenSupply ?? 0)}`
    const pair = (a, b) => `sent ${a}, stored ${b}`
    const LIQ_VESTING = ['isInitialized', 'vestingPercentage', 'bpsPerPeriod', 'numberOfPeriods', 'frequency', 'cliffDurationFromMigrationTime']
    const liqVesting = (o) => LIQ_VESTING.map(k => s(o?.[k] ?? '-')).join('/')
    const NONE6 = LIQ_VESTING.map(() => '0').join('/')
    const TRANSFER = ['transferFeeBasisPoints', 'transferFeeWithheldAuthority', 'migratedTransferFeeAuthorityOption', 'transferFeeFlag']
    const transfer = TRANSFER.map(k => s(c[k] ?? '-')).join('/')
    const DYNAMIC = ['maxVolatilityAccumulator', 'variableFeeControl', 'binStep', 'filterPeriod', 'decayPeriod', 'reductionFactor', 'binStepU128']
    const dynamic = DYNAMIC.map(k => s(c.poolFees?.dynamicFee?.[k] ?? '-')).join('/')
    const feeBytes = c.migratedPoolBaseFeeBytes ? Array.from(c.migratedPoolBaseFeeBytes) : null
    const migrationPriceRaw = getMigrationThresholdPrice(p.migrationQuoteThreshold, p.sqrtStartPrice, p.curve)
    const migrationPrice = s(migrationPriceRaw)
    const swapBase = s(getBaseTokenForSwap(p.sqrtStartPrice, migrationPriceRaw, p.curve))
    const poolBase = s(getMigrationBaseToken(getMigrationQuoteAmountFromThreshold(p.migrationQuoteThreshold, p.migrationFee?.feePercentage ?? 0), migrationPriceRaw, p.migrationOption, p.migratedPoolFee?.collectFeeMode))
    const big = (v) => { try { return BigInt(s(v ?? 0)) } catch { return -1n } }
    const leftover = BigInt(TOTAL_SUPPLY) * 10n ** 6n - big(c.swapBaseAmount) - big(c.migrationBaseThreshold)
    return [
        ['the graduation threshold is the one sent', s(c.migrationQuoteThreshold) === s(p.migrationQuoteThreshold), pair(s(p.migrationQuoteThreshold), s(c.migrationQuoteThreshold))],
        ['the start price is the one sent', s(c.sqrtStartPrice) === s(p.sqrtStartPrice), pair(s(p.sqrtStartPrice), s(c.sqrtStartPrice))],
        ['the curve holds the points sent and no other', sent.length > 0 && used.length === sent.length && sent.every((x, i) => stored[i] === x), pair(sent.join(' '), used.join(' ') || 'none')],
        ['the migration fee option is the one sent', s(c.migrationFeeOption) === s(p.migrationFeeOption), pair(s(p.migrationFeeOption), s(c.migrationFeeOption))],
        ['the vesting is the one sent (none)', vestingStored(c.lockedVestingConfig) === vesting(p.lockedVesting), pair(vesting(p.lockedVesting), vestingStored(c.lockedVestingConfig))],
        ['the fixed token supply is the one sent', supplyStored === supplySent, pair(supplySent, supplyStored)],
        ['the first swap is NOT sold at the minimum fee (the flag sent is false)', s(c.enableFirstSwapWithMinFee ?? '-') === '0', `stored ${s(c.enableFirstSwapWithMinFee ?? '-')}`],
        ['the migrated pool has no base-fee scheduler (none is sent)', s(c.migratedPoolBaseFeeMode ?? '-') === '0' && feeBytes !== null && feeBytes.every(b => Number(b) === 0), `stored mode ${s(c.migratedPoolBaseFeeMode ?? '-')}, bytes ${feeBytes === null ? '-' : feeBytes.join(',') || 'none'}`],
        ['neither the partner\'s nor the creator\'s liquidity vests (none is sent)', liqVesting(c.partnerLiquidityVestingInfo) === NONE6 && liqVesting(c.creatorLiquidityVestingInfo) === NONE6, `stored partner ${liqVesting(c.partnerLiquidityVestingInfo)}, creator ${liqVesting(c.creatorLiquidityVestingInfo)}`],
        ['the launched token carries no transfer fee (none is sent)', transfer === '0/0/0/0', `stored ${transfer}`],
        ['the dynamic fee carries no parameters (it is off)', dynamic === DYNAMIC.map(() => '0').join('/'), `stored ${dynamic}`],
        ['the migration price is the one the threshold gives on the curve sent', s(c.migrationSqrtPrice ?? 0) === migrationPrice, pair(migrationPrice, s(c.migrationSqrtPrice ?? 0))],
        ['the tokens sold on the curve are the figure the curve sent gives (swap_base_amount)', s(c.swapBaseAmount ?? 0) === swapBase, `the SDK gives ${swapBase}, stored ${s(c.swapBaseAmount ?? 0)}`],
        ['the tokens kept for the pool are the figure the threshold gives (migration_base_threshold)', s(c.migrationBaseThreshold ?? 0) === poolBase, `the SDK gives ${poolBase}, stored ${s(c.migrationBaseThreshold ?? 0)}`],
        ['curve and pool together are the whole supply — nothing left over', leftover === 0n, `${leftover} raw units left over`],
        ['the config is of the version the rehearsal\'s program writes (1)', s(c.version ?? '-') === '1', `stored ${s(c.version ?? '-')} — the program stores another config version than the one rehearsed: compare the snapshot (rehearsal/fetch-mainnet.mjs --compare) before building on it`],
        ['the quote token is a plain SPL token (quote_token_flag 0)', s(c.quoteTokenFlag ?? '-') === '0', `stored ${s(c.quoteTokenFlag ?? '-')}`],
        ['the supply is fixed (fixed_token_supply_flag 1)', s(c.fixedTokenSupplyFlag ?? '-') === '1', `stored ${s(c.fixedTokenSupplyFlag ?? '-')}`],
    ]
}

/** Pure function, no network — so it can be tested. */
export function diff(c, quoteMint, quoteKey) {
    const want = wantedValues(quoteMint, quoteKey), actual = actualValues(c)
    const off = Object.keys(want).filter(k => want[k] !== actual[k])
    return { want, actual, off, count: Object.keys(want).length }
}

export async function compareConfig(
    client, address, quoteMint, quoteKey, label, results, log,
) {
    const reader = client.state?.program?.provider?.connection
    const raw = reader ? await reader.getAccountInfo(address) : null
    if (raw && (raw.owner.toBase58() !== DBC_PROGRAM_ID || raw.data.length !== DBC_CONFIG_LEN)) {
        log(`     NOT a DBC config: owner ${raw.owner.toBase58()}, ${raw.data.length} bytes (a config belongs to ${DBC_PROGRAM_ID} and has ${DBC_CONFIG_LEN} bytes).`)
        results.push([`${label}: values stored`, 'NO', 'not a DBC config account'])
        return { readable: true, identical: false, irreversibleOk: false, curveOk: false, count: 0, off: ['the account\'s owner or length'] }
    }
    const c = await client.state.getPoolConfig(address)
    if (!c) {
        log('     Config not readable — cannot compare.')
        results.push([`${label}: values stored`, 'UNCLEAR', 'not readable'])
        return { readable: false, identical: false, irreversibleOk: false }
    }
    const { want, actual, off, count } = diff(c, quoteMint, quoteKey)
    log(`\n     Read back and compared: ${count} fields`)
    if (off.length === 0) {
        log('     -> all identical. The program clamped nothing.')
    } else {
        log(`     -> ${off.length} DIFFERENCE(S):`)
        for (const k of off) {
            log(`        ${k.padEnd(44)} sent ${want[k]}  stored ${actual[k]}`)
        }
    }
    results.push([`${label}: values stored`, off.length === 0 ? 'YES' : 'NO',
        off.length === 0 ? `${count}/${count} fields` : off.join(', ').slice(0, 40)])

    const claimerOk = actual.feeClaimer === feeClaimerFor(quoteKey).toBase58()
    const leftoverOk = actual.leftoverReceiver === LEFTOVER_RECEIVER.toBase58()
    log(`     feeClaimer stored as sent:       ${claimerOk ? 'YES' : 'NO'}  (the claimer PDA)`)
    log(`     leftoverReceiver off-curve kept: ${leftoverOk ? 'YES' : 'NO'}`)
    results.push(['leftoverReceiver off-curve (incinerator)', leftoverOk ? 'YES' : 'NO',
        leftoverOk ? 'nobody can ever sign for it' : 'the program changed it'])

    // the irreversible fields, each by name
    const checks = irreversibleChecks(c, quoteMint, quoteKey)
    log(`\n     The irreversible fields:`)
    for (const [name, ok, note] of checks) log(`       ${ok ? 'OK  ' : 'FAIL'}  ${name}${ok ? '' : ' — ' + note}`)
    const bad = checks.filter(([, ok]) => !ok).length
    results.push([`${label}: the irreversible fields`, bad === 0 ? 'YES' : 'NO',
        bad === 0 ? `${checks.length} of ${checks.length}` : `${bad} wrong — this config is garbage`])
    // the curve and the supply as sent: as final as the ten, so they decide the same verdict
    const curve = curveChecks(c, quoteKey)
    log(`\n     The curve and the supply, as sent:`)
    for (const [name, ok, note] of curve) log(`       ${ok ? 'OK  ' : 'FAIL'}  ${name}${ok ? '' : ' — ' + note}`)
    const curveBad = curve.filter(([, ok]) => !ok).length
    results.push([`${label}: the curve and the supply as sent`, curveBad === 0 ? 'YES' : 'NO',
        curveBad === 0 ? `${curve.length} of ${curve.length}` : `${curveBad} wrong — this config is garbage`])
    const verdict = { readable: true, identical: off.length === 0, irreversibleOk: bad === 0 && curveBad === 0, curveOk: curveBad === 0, count, off }

    log(`     compoundingFeeBps stored:        ${actual.migratedCompoundingFeeBps} (wanted ${COMPOUNDING_FEE_BPS})`)
    log(`     migratedCollectFeeMode:          ${actual.migratedCollectFeeMode} (2 = compounding)`)

    if (c.swapBaseAmount && c.migrationBaseThreshold) {
        // In raw units with BigInt: the two amounts sum to exactly the
        // supply, and floating point would print that zero as "-0".
        const RAW = 10n ** 6n          // tokenBaseDecimal
        const curve = BigInt(c.swapBaseAmount.toString())
        const pool = BigInt(c.migrationBaseThreshold.toString())
        const total = BigInt(TOTAL_SUPPLY) * RAW
        const rest = total - curve - pool
        const asTokens = (raw) => {
            const whole = raw / RAW, frac = raw % RAW
            const f = frac < 0n ? -frac : frac
            const after = f === 0n ? '' : '.' + f.toString().padStart(6, '0').replace(/0+$/, '')
            return whole.toLocaleString('en-US') + after
        }
        log(`\n     supply on the curve:   ${asTokens(curve)} tokens`)
        log(`     supply into the pool:  ${asTokens(pool)} tokens`)
        log(`     leftover:              ${asTokens(rest)} tokens`
            + (rest === 0n ? '   (exactly zero)' : '   <- NOT ZERO'))
    }
    return verdict
}
