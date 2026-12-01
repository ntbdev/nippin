/**
 * Proves that the readback check also FAILS when it should.
 * A check that is always green is worthless.
 */
// A placeholder program id when none is given, because this test is
// arithmetic: it compares stored fields against wanted ones, and the
// feeClaimer is one field among them. Both configs derive that claimer
// from the burn program, so without an address `wantedValues` cannot be
// built at all and the test would refuse to run in a fresh checkout.
// The placeholder is the one the build itself suggests for a dry run,
// and a wrong claimer still shows up as a difference — which is what
// this test is about.
if (!process.env.NIPPIN_BURN_PROGRAM) {
    process.env.NIPPIN_BURN_PROGRAM = '11111111111111111111111111111111'
}

import { Connection, PublicKey } from '@solana/web3.js'
import { LIVE_NODE, liveOptions, liveSection } from './fixtures/live.mjs'
import { DynamicBondingCurveClient } from '@meteora-ag/dynamic-bonding-curve-sdk'
// Imported with await, not with a plain `import`: those are hoisted and
// run before the line above that supplies a placeholder program id, so a
// static import here would read the environment too early and build.mjs
// would abort before this file's first statement.
const { diff, wantedValues, irreversibleChecks, curveChecks, sentChecks } = await import('../scripts/config-readback.mjs')
const {
    MIGRATED_POOL_FEE_BPS, CREATOR_TRADING_FEE_PCT, burnVault, burnClaimer, build, QUOTES,
} = await import('../scripts/build.mjs')

const USDC = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
const conn = new Connection(LIVE_NODE, liveOptions)   // one rule for the three files that read mainnet (tests/fixtures/live.mjs)
const client = new DynamicBondingCurveClient(conn, 'confirmed')

let failures = 0
const t = (name, ok, note = '') => {
    if (!ok) failures++
    console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name.padEnd(52)}${note}`)
}

// --- Test 1: a FOREIGN config must report differences.
// Needs the network. If that is unavailable, tests 2 and 3 still run —
// those are the actual safeguard and are purely arithmetic.
let foreign = null
await liveSection(t, 'the test against a real mainnet config', async () => {
    foreign = await client.state.getPoolConfig('FbKf76ucsQssF7XZBuzScdJfugtsSKwZFYztKsMEhWZM')
})
if (foreign) {
    const d1 = diff(foreign, USDC, 'USDC')
    t('foreign config (moonshot) is reported as different', d1.off.length > 0,
        `${d1.off.length} of ${d1.count} fields`)
    // Compounding stands at 0 on both, so it distinguishes nothing. The split does:
    // Moonshot runs cTFP 100, we run 70.
    t('among them the cTFP split', d1.off.includes('creatorTradingFeePercentage'),
        `stored ${d1.actual.creatorTradingFeePercentage}, wanted ${CREATOR_TRADING_FEE_PCT}`)
    t('among them the LP fee', d1.off.includes('migratedPoolFeeBps'),
        `stored ${d1.actual.migratedPoolFeeBps}, wanted ${MIGRATED_POOL_FEE_BPS}`)
    t('among them the feeClaimer', d1.off.includes('feeClaimer'),
        'foreign, not ours')
    console.log('\n  Differences reported against moonshot:')
    for (const k of d1.off) {
        console.log(`     ${k.padEnd(44)} want ${String(d1.want[k]).slice(0, 20).padEnd(22)}`
            + ` actual ${String(d1.actual[k]).slice(0, 20)}`)
    }
}

// --- Test 2: a config that MATCHES must report nothing.
// Built from the wanted values themselves, as a stand-in account.
const want = wantedValues(USDC, 'USDC')
const stub = {
    feeClaimer: want.feeClaimer, leftoverReceiver: want.leftoverReceiver, quoteMint: USDC,
    poolFees: {
        baseFee: {
            cliffFeeNumerator: want.cliffFeeNumerator, baseFeeMode: 0,
            firstFactor: Number(want['baseFee.firstFactor']),
            secondFactor: want['baseFee.secondFactor'],
            thirdFactor: want['baseFee.thirdFactor'],
        },
        dynamicFee: { initialized: 0 },
    },
    creatorTradingFeePercentage: Number(want.creatorTradingFeePercentage),
    creatorPermanentLockedLiquidityPercentage: Number(want.creatorPermanentLockedLiquidityPercentage),
    partnerPermanentLockedLiquidityPercentage: Number(want.partnerPermanentLockedLiquidityPercentage),
    creatorLiquidityPercentage: 0, partnerLiquidityPercentage: 0,
    migrationFeePercentage: Number(want.migrationFeePercentage),
    creatorMigrationFeePercentage: Number(want.creatorMigrationFeePercentage),
    poolCreationFee: Number(want.poolCreationFee),
    migratedCollectFeeMode: Number(want.migratedCollectFeeMode),
    migratedPoolFeeBps: Number(want.migratedPoolFeeBps),
    migratedCompoundingFeeBps: Number(want.migratedCompoundingFeeBps),
    migratedDynamicFee: 0, tokenUpdateAuthority: 1, tokenDecimal: 6, tokenType: 0,
    activationType: 1, collectFeeMode: 0, migrationOption: 1,
}
const d2 = diff(stub, USDC, 'USDC')
t('matching config is recognised as identical', d2.off.length === 0,
    d2.off.length ? 'wrongly reported: ' + d2.off.join(', ') : `${d2.count}/${d2.count}`)

// --- Test 3: a single altered value MUST be noticed.
for (const field of ['migratedCompoundingFeeBps', 'migratedCollectFeeMode', 'feeClaimer',
    'creatorTradingFeePercentage', 'migrationFeePercentage']) {
    const broken = { ...stub }
    if (field === 'feeClaimer') broken.feeClaimer = USDC.toBase58()
    else broken[field] = Number(stub[field]) + 7
    const d = diff(broken, USDC, 'USDC')
    t(`tampering with ${field} is detected`, d.off.includes(field),
        d.off.includes(field) ? '' : 'LET THROUGH')
}

// --- Test 4: the fee ramp's four fields are compared one by one. A
// config that kept the 10% start but lost the ramp (zero steps) would
// charge 10% FOR EVER — the single most expensive thing a clamped
// field could do here, so each factor gets its own tamper.
for (const [field, tamper] of [
    ['cliffFeeNumerator', { cliffFeeNumerator: 9_000_000 }],     // flat 0.9%, no ramp
    ['baseFee.firstFactor', { firstFactor: 0 }],                  // ramp lost, 10% for ever
    ['baseFee.secondFactor', { secondFactor: 90 }],               // ten times slower
    ['baseFee.thirdFactor', { thirdFactor: 455_000 }],            // ten times shallower
]) {
    const broken = { ...stub, poolFees: { ...stub.poolFees, baseFee: { ...stub.poolFees.baseFee, ...tamper } } }
    const d = diff(broken, USDC, 'USDC')
    t(`tampering with the ramp's ${field} is detected`, d.off.includes(field),
        d.off.includes(field) ? '' : 'LET THROUGH')
}

// --- Test 5: the irreversible fields, each by name (step 3). The
// matching stub passes every one; a config with the VAULT as fee
// claimer fails exactly the claimer checks; each other field has its own
// tamper. The claimer PDA and the vault PDA derive from the same program
// id and differ, so the stub can tell them apart.
{
    const all = irreversibleChecks(stub, USDC, 'USDC')
    t(`the irreversible fields all pass on the matching config (${all.length})`, all.length === 10 && all.every(([, ok]) => ok),
        all.filter(([, ok]) => !ok).map(([n]) => n).join('; '))
    t('the claimer PDA and the vault PDA differ', !burnClaimer().equals(burnVault()))
    const toVault = irreversibleChecks({ ...stub, feeClaimer: burnVault().toBase58() }, USDC, 'USDC')
    t('a config with the vault as fee claimer fails the claimer checks and nothing else',
        toVault.filter(([, ok]) => !ok).length === 2 && toVault[0][1] === false && toVault[1][1] === false)
    for (const [field, value, idx] of [
        ['quoteMint', '11111111111111111111111111111111', 2],
        ['activationType', 0, 3], ['collectFeeMode', 1, 4], ['tokenType', 1, 5],
        ['partnerPermanentLockedLiquidityPercentage', 0, 6], ['migrationOption', 0, 7],
        ['tokenUpdateAuthority', 0, 8], ['leftoverReceiver', USDC.toBase58(), 9],
    ]) {
        const r = irreversibleChecks({ ...stub, [field]: value }, USDC, 'USDC')
        t(`an irreversible field gone wrong is named: ${field}`, r[idx][1] === false && r.filter(([, ok]) => !ok).length === 1,
            r[idx][1] === false ? '' : 'LET THROUGH')
    }
    // and the diff sees the token type too
    const d = diff({ ...stub, tokenType: 1 }, USDC, 'USDC')
    t('tampering with tokenType is detected by the field diff', d.off.includes('tokenType'))
}

// --- Test 6: the curve and the supply as sent. The 27 fields and the ten leave out the threshold, the start price, the curve,
// the migration fee option, the vesting and the supply; `curveChecks` reads those.
const { default: BN } = await import('bn.js')
const SPLIT = { SOL: ['799999997742128', '200000002257872'], USDC: ['799999993414760', '200000006585240'] }
for (const key of ['SOL', 'USDC']) {
    const p = build(QUOTES[key])
    // a stand-in account as the program stores what was sent: twenty curve slots, the unused ones zero
    const zero = { sqrtPrice: 0, liquidity: 0 }
    const noVesting = { isInitialized: 0, vestingPercentage: 0, bpsPerPeriod: 0, numberOfPeriods: 0, frequency: 0, cliffDurationFromMigrationTime: 0 }
    const stored = {
        migrationQuoteThreshold: p.migrationQuoteThreshold, sqrtStartPrice: p.sqrtStartPrice, migrationFeeOption: p.migrationFeeOption,
        curve: [...p.curve, ...Array.from({ length: 20 - p.curve.length }, () => zero)],
        lockedVestingConfig: { ...p.lockedVesting, padding: 0 }, preMigrationTokenSupply: p.tokenSupply?.preMigrationTokenSupply ?? 0, postMigrationTokenSupply: p.tokenSupply?.postMigrationTokenSupply ?? 0,
        enableFirstSwapWithMinFee: 0, migratedPoolBaseFeeMode: 0, migratedPoolBaseFeeBytes: Array(16).fill(0),
        partnerLiquidityVestingInfo: { ...noVesting }, creatorLiquidityVestingInfo: { ...noVesting },
        transferFeeBasisPoints: 0, transferFeeWithheldAuthority: 0, migratedTransferFeeAuthorityOption: 0, transferFeeFlag: 0,
        poolFees: { dynamicFee: { initialized: 0, maxVolatilityAccumulator: 0, variableFeeControl: 0, binStep: 0, filterPeriod: 0, decayPeriod: 0, reductionFactor: 0, binStepU128: 0 } },
        migrationSqrtPrice: p.curve[0].sqrtPrice,
        swapBaseAmount: new BN(SPLIT[key][0]), migrationBaseThreshold: new BN(SPLIT[key][1]), version: 1, quoteTokenFlag: 0, fixedTokenSupplyFlag: 1,
    }
    const all = curveChecks(stored, key)
    t(`${key}: the curve and the supply all pass on a config stored as sent (${all.length})`, all.length === 18 && all.every(([, ok]) => ok), all.filter(([, ok]) => !ok).map(([n, , note]) => `${n}: ${note}`).join('; ').slice(0, 160))
    const bent = [
        ['a threshold of 1', { migrationQuoteThreshold: 1 }, 0], ['a start price of 1', { sqrtStartPrice: 1 }, 1],
        ['no curve at all', { curve: Array.from({ length: 20 }, () => zero) }, 2],
        ['a second curve point nobody sent', { curve: [...p.curve, { sqrtPrice: 5, liquidity: 7 }, ...Array.from({ length: 19 - p.curve.length }, () => zero)] }, 2],
        ['another migration fee option', { migrationFeeOption: Number(p.migrationFeeOption) === 0 ? 1 : 0 }, 3],
        ['a vesting', { lockedVestingConfig: { ...p.lockedVesting, amountPerPeriod: 1_000_000, numberOfPeriod: 12, frequency: 3600 } }, 4],
        ['another supply', { preMigrationTokenSupply: 123, postMigrationTokenSupply: 456 }, 5],
        ['the first swap at the minimum fee', { enableFirstSwapWithMinFee: 1 }, 6],
        ['a base-fee scheduler in the migrated pool (the mode)', { migratedPoolBaseFeeMode: 1 }, 7],
        ['a base-fee scheduler in the migrated pool (its bytes)', { migratedPoolBaseFeeBytes: [0, 0, 0, 9, ...Array(12).fill(0)] }, 7],
        ['half of the partner\'s liquidity vesting', { partnerLiquidityVestingInfo: { ...noVesting, isInitialized: 1, vestingPercentage: 50, bpsPerPeriod: 1000, numberOfPeriods: 10, frequency: 3600 } }, 8],
        ['half of the creator\'s liquidity vesting', { creatorLiquidityVestingInfo: { ...noVesting, isInitialized: 1, vestingPercentage: 50 } }, 8],
        ['a transfer fee of 5%', { transferFeeBasisPoints: 500, transferFeeFlag: 1 }, 9],
        ['dynamic-fee parameters while the fee is off', { poolFees: { dynamicFee: { initialized: 0, maxVolatilityAccumulator: 14_460_000, variableFeeControl: 956, binStep: 1, filterPeriod: 10, decayPeriod: 120, reductionFactor: 5000, binStepU128: 0 } } }, 10],
        ['a doubled migration price', { migrationSqrtPrice: p.curve[0].sqrtPrice.muln(2) }, 11],
        ['one token unit moved from the curve to the pool (the sum intact)', { swapBaseAmount: new BN(SPLIT[key][0]).subn(1), migrationBaseThreshold: new BN(SPLIT[key][1]).addn(1) }, [12, 13]],
        ['a swap base amount of 1', { swapBaseAmount: new BN(1) }, [12, 14]],
        ['a migration base threshold of 999,999,999.999999 tokens', { migrationBaseThreshold: new BN('999999999999999') }, [13, 14]],
        ['config version 9', { version: 9 }, 15],
        ['the quote token flag set', { quoteTokenFlag: 1 }, 16],
        ['the fixed-supply flag cleared', { fixedTokenSupplyFlag: 0 }, 17],
    ]
    for (const [what, change, idx] of bent) {
        const r = curveChecks({ ...stored, ...change }, key), wanted = [idx].flat()
        const named = r.map(([, ok], i) => ok ? -1 : i).filter(i => i >= 0)
        t(`${key}: ${what} is named, and nothing else`, JSON.stringify(named) === JSON.stringify(wanted), JSON.stringify(named) === JSON.stringify(wanted) ? '' : named.length ? `named ${named.join(', ')}, wanted ${wanted.join(', ')}` : 'LET THROUGH')
    }
}

// --- An ACCOUNT. Every stand-in above is an object typed by hand with the key names the read-back uses. Here the config an
// honest program stores is ENCODED with the SDK's own coder, each of its bytes is changed in turn, and the bytes are decoded
// and read back: a change the read-back does not name may lie in a padding field only. And a field that is MISSING — what a
// renamed field of a later SDK looks like — is not "none": each of the nine fields the "none is sent" checks read is named.
console.log('\n  an account encoded by the SDK, changed byte by byte; a field that is missing')
{
    const sdk = await import('@meteora-ag/dynamic-bonding-curve-sdk')
    const coder = client.state.program.coder.accounts, idl = sdk.DynamicBondingCurveIdl
    const name = coder.accountLayouts.has('poolConfig') ? 'poolConfig' : 'PoolConfig', entry = coder.accountLayouts.get(name)
    const camel = (s) => s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase())
    const zeroOf = (type) => {
        if (typeof type === 'string') return type === 'pubkey' ? PublicKey.default : type === 'bool' ? false : type === 'string' ? '' : new BN(0)
        if (type.array) return Array.from({ length: type.array[1] }, () => zeroOf(type.array[0]))
        if (type.defined) return Object.fromEntries(idl.types.find(x => x.name === type.defined.name).type.fields.map(f => [camel(f.name), zeroOf(f.type)]))
        if (type.option) return null
        throw new Error('type ' + JSON.stringify(type))
    }
    /** Everything but the padding fields, as text: two decodings that differ in a padding byte only are equal here. */
    const named = (o) => o && typeof o === 'object' && !o.toBase58 && !BN.isBN(o) ? (Array.isArray(o) ? o.map(named) : Object.fromEntries(Object.entries(o).filter(([k]) => !/^padding/i.test(k)).map(([k, v]) => [k, named(v)]))) : (o?.toString?.() ?? o)
    const { feeClaimerFor } = await import('../scripts/build.mjs')
    for (const key of ['SOL', 'USDC']) {
        const q = QUOTES[key], mint = new PublicKey(q.mint), p = build(q)
        const c = zeroOf({ defined: { name: 'PoolConfig' } })
        c.quoteMint = mint; c.feeClaimer = feeClaimerFor(key); c.leftoverReceiver = new PublicKey('1nc1nerator11111111111111111111111111111111')
        c.poolFees.baseFee = { ...c.poolFees.baseFee, ...p.poolFees.baseFee }
        c.collectFeeMode = 0; c.migrationOption = 1; c.activationType = 1; c.tokenDecimal = 6; c.version = 1; c.tokenType = 0; c.quoteTokenFlag = 0; c.fixedTokenSupplyFlag = 1
        c.partnerPermanentLockedLiquidityPercentage = 30; c.creatorPermanentLockedLiquidityPercentage = 70; c.migrationFeeOption = 6; c.creatorTradingFeePercentage = 70; c.tokenUpdateAuthority = 1
        c.swapBaseAmount = new BN(SPLIT[key][0]); c.migrationBaseThreshold = new BN(SPLIT[key][1]); c.migrationQuoteThreshold = p.migrationQuoteThreshold
        c.migrationSqrtPrice = sdk.getMigrationThresholdPrice(p.migrationQuoteThreshold, p.sqrtStartPrice, p.curve)
        c.preMigrationTokenSupply = p.tokenSupply.preMigrationTokenSupply; c.postMigrationTokenSupply = p.tokenSupply.postMigrationTokenSupply
        c.migratedPoolFeeBps = 90; c.poolCreationFee = new BN(50_000_000); c.sqrtStartPrice = p.sqrtStartPrice; c.curve[0] = p.curve[0]
        const room = Buffer.alloc(4096), n = entry.layout.encode(c, room, 8); Buffer.from(entry.discriminator).copy(room, 0)
        const bytes = room.subarray(0, 8 + n)
        const named3 = (o) => [diff(o, mint, key).off, irreversibleChecks(o, mint, key).filter(([, ok]) => !ok).map(([what]) => what), curveChecks(o, key).filter(([, ok]) => !ok).map(([what]) => what)]
        const failing = (o) => named3(o).flat().length
        const honest = coder.decode(name, bytes)
        t(`${key}: the config an honest program stores, encoded by the SDK (${bytes.length} bytes) and decoded: nothing is named`, bytes.length === 1048 && failing(honest) === 0, named3(honest).flat().join('; ').slice(0, 120))
        const whole = JSON.stringify(named(honest))
        let noticed = 0, padding = 0; const missed = []
        for (let i = 8; i < bytes.length; i++) {
            const b = Buffer.from(bytes); b[i] ^= 0x01
            let d = null; try { d = coder.decode(name, b) } catch { noticed++; continue }
            if (failing(d) > 0) noticed++; else if (JSON.stringify(named(d)) === whole) padding++; else missed.push(i)
        }
        t(`${key}: each of its 1,040 bytes changed in turn — the read-back names the change, or the byte lies in a padding field`, missed.length === 0 && noticed + padding === 1040 && noticed >= 900, `${noticed} named, ${padding} padding, ${missed.length} missed${missed.length ? ` (bytes ${missed.slice(0, 12).join(', ')})` : ''}`)
        // a field that is not there at all
        const without = (path) => { const o = coder.decode(name, bytes); const ks = path.split('.'); let at = o; for (const k of ks.slice(0, -1)) at = at[k]; delete at[ks[ks.length - 1]]; return o }
        const gone = ['lockedVestingConfig', 'enableFirstSwapWithMinFee', 'migratedPoolBaseFeeMode', 'migratedPoolBaseFeeBytes', 'partnerLiquidityVestingInfo', 'creatorLiquidityVestingInfo', 'transferFeeBasisPoints', 'transferFeeFlag', 'poolFees.dynamicFee']
            .map(path => [path, curveChecks(without(path), key).filter(([, ok]) => !ok).length])
        t(`${key}: a stored config WITHOUT one of nine fields the "none is sent" checks read — each is named`, gone.every(([, n]) => n >= 1), gone.filter(([, n]) => n === 0).map(([k]) => k).join(', '))
    }
}
// --- What a BUILT transaction carries is compared with what is wanted BEFORE it is sent.
// `sentChecks` reads the instruction's decoded parameters and its accounts.
console.log('\n  what a built instruction carries, against what is wanted')
for (const q of Object.values(QUOTES)) {
    const mint = new PublicKey(q.mint), p = build(q)
    const { feeClaimerFor, LEFTOVER_RECEIVER } = await import('../scripts/build.mjs')
    const keys = [PublicKey.unique(), feeClaimerFor(q.key), LEFTOVER_RECEIVER, mint]
    const good = sentChecks(p, keys, mint, q.key)
    t(`${q.key}: the parameters build() gives carry the 27 fields, the threshold and the curve wanted`, good.off.length === 0 && good.count === 27 && good.thresholdOk && good.curveOk, good.off.join(', '))
    const fee = sentChecks({ ...p, creatorTradingFeePercentage: 71 }, keys, mint, q.key)
    t(`${q.key}: a creator share of 71 where 70 is wanted is named, and nothing else`, JSON.stringify(fee.off) === '["creatorTradingFeePercentage"]' && fee.thresholdOk && fee.curveOk, fee.off.join(', '))
    const twice = sentChecks({ ...p, migrationQuoteThreshold: p.migrationQuoteThreshold.muln(2) }, keys, mint, q.key)
    t(`${q.key}: twice the threshold is named — against the constant, not against build()`, !twice.thresholdOk && twice.thresholdWanted === String(BigInt(q.threshold) * 10n ** BigInt(q.dec)) && twice.off.length === 0, `${twice.thresholdSent} / ${twice.thresholdWanted}`)
    const claimer = sentChecks(p, [keys[0], PublicKey.unique(), keys[2], keys[3]], mint, q.key)
    const curve = sentChecks({ ...p, curve: [{ ...p.curve[0], liquidity: p.curve[0].liquidity.addn(1) }] }, keys, mint, q.key)
    t(`${q.key}: another fee claimer among the accounts, and a curve point moved by one unit, are each named`, JSON.stringify(claimer.off) === '["feeClaimer"]' && !curve.curveOk && curve.off.length === 0, `${claimer.off.join(', ')} / ${curve.curveOk}`)
}
console.log(`\n  ${failures === 0
    ? 'The check works in both directions.'
    : failures + ' test case(s) failed.'}`)
process.exit(failures === 0 ? 0 : 1)
