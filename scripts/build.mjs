/**
 * NIPPIN Launchpad — the config
 * ==============================
 *
 * Two configs, one per quote token (SOL, USDC). No tiers, no packages.
 *
 *   Trading fee 0.90%, the same rate on the curve and in the LP.
 *   No compounding. No dynamic fees. Launch fee 0.05 SOL (the DBC program's pool creation fee).
 *
 * Arithmetic — both phases compute the same way:
 *   Meteora takes 20% of the fee in BOTH. That is what Meteora's own
 *   documentation says ("Protocol Revenues": DBC 20/80, DAMM v2 standard
 *   AND launch pools 20/80), it is PROTOCOL_FEE_PERCENT = 20 in the
 *   program, and it was measured on three migrated Customizable pools
 *   (19.74-20.00% actually handed over).
 *
 *   COMMON MISTAKE: the static DAMM v2 config belonging to Customizable
 *   (A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck) carries
 *   protocol_fee_percent = 0. It is NOT what governs — migration runs
 *   through InitializePoolWithDynamicConfig and sets the 20% anyway.
 *   Anyone verifying this has to read the POOL, not the config.
 *
 *   curve: 90 bps total, Meteora 18 bps, 72 bps to distribute.
 *          cTFP 70  ->  creator 50.4 bps, platform 21.6 bps.
 *   LP:    90 bps total, Meteora 18 bps, 72 bps to the position.
 *          liquidity 70/30  ->  creator 50.4 bps, platform 21.6 bps.
 *
 *   The trader pays the same rate before and after migration, and creator
 *   and platform receive the same before and after. Exactly 0.50 / 0.20 is
 *   not possible: every percentage field is a u8, so whole numbers only,
 *   and 0.72 does not divide into 0.50 + 0.20.
 *
 *   node scripts/build.mjs
 */

import { checkArgs, startedAs } from './args.mjs'
if (startedAs(import.meta.url)) checkArgs(process.argv.slice(2), { usage: 'usage: node scripts/build.mjs   (no arguments)' })
import { PublicKey } from '@solana/web3.js'
import {
    buildCurve,
    validateConfigParameters,
    ActivationType,
    BaseFeeMode,
    CollectFeeMode,
    DammV2DynamicFeeMode,
    MigratedCollectFeeMode,
    MigrationFeeOption,
    MigrationOption,
    TokenAuthorityOption,
    TokenDecimal,
    TokenType,
} from '@meteora-ag/dynamic-bonding-curve-sdk'

// --- Fees -----------------------------------------------------------------
// ANTI-SNIPER RAMP: 10% in the first seconds,
// falling in a straight line to 0.90% at 180 seconds, then 0.90% for
// ever. It applies to buys AND sells on the curve (the fee is taken in
// quote both ways), so a sniper who buys at second 0 and sells at
// second 30 pays about 18% for the round trip. The migrated DAMM v2
// pool is not affected and stays flat (MIGRATED_POOL_FEE_BPS).
//
// 10% is 11x the flat fee: a speed bump against a sniper who expects
// 2-3x, not a wall.
//
// The four numbers below go through the SDK's fee scheduler
// (getFeeSchedulerParams) and come out as four on-chain fields:
//   cliffFeeNumerator = START_FEE_BPS * 1e5         (100,000,000 = 10%)
//   firstFactor       = PERIODS                      (number of steps)
//   secondFactor      = floor(DURATION / PERIODS)    (seconds per step —
//                       seconds because activationType is Timestamp)
//   thirdFactor       = floor((start - end) * 1e5 / PERIODS)  (drop per step)
// and the fee at any moment is  cliff - min(step, PERIODS) * thirdFactor.
//
// WHY EXACTLY 20 STEPS. Both divisions floor. For the ramp to land on
// exactly 0.90% — and stay there for ever, because the end value never
// moves again — PERIODS must divide both DURATION (180) and the
// numerator distance (91,000,000). Their gcd is 20, so the only exact
// choices are 1, 2, 4, 5, 10 and 20 steps. Twenty is the finest: a step
// every 9 seconds, 0.455% each. Finer ramps (60 or 180 steps) would
// end at 0.900004% or 0.90001% permanently. Checked against
// the real program on a local validator, not just the SDK.
//
// enableFirstSwapWithMinFee MUST stay false below: with it on, the very
// first swap would pay the MINIMUM fee — and the first swap is the
// sniper's.
export const START_FEE_BPS = 1000  // 10% at activation
export const END_FEE_BPS = 90      // 0.90% from DURATION on, for ever
export const PERIODS = 20          // steps; see above for why exactly 20
export const DURATION = 180        // seconds
const DYNAMIC_FEE_CURVE = false   // off: the schedule alone sets the fee
export const MIGRATED_POOL_FEE_BPS = 90  // LP: flat, the same rate as the curve's end
// Compounding is OFF (0): compounding would send half the LP fee
// permanently back into the locked position, out of the creator's hands.
// Measured, only 1.23% of all pools on the program use it, and not one of
// the twelve largest launchpads. With 0 the program requires
// migratedCollectFeeMode: QuoteToken.
export const COMPOUNDING_FEE_BPS = 0

// --- Split ----------------------------------------------------------------
// Both numbers are deliberately equal: the same cut before and after
// migration. 70% of 72 bps = 50.4 bps creator, 21.6 bps platform.
export const CREATOR_TRADING_FEE_PCT = 70   // curve: 70% of 72 bps = 50.4 bps
export const CREATOR_LP_PCT = 70            // LP:    70% of 72 bps = 50.4 bps

// --- Migration ------------------------------------------------------------
// No migration fee. The platform's share comes from trading only, not
// from a one-off charge at graduation. Meteora's fixed 0.2%
// (PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS) applies independently of this and
// does not go to us.
export const MIGRATION_FEE_PCT = 0
export const MIGRATION_FEE_CREATOR_PCT = 0
export const PCT_ON_MIGRATION = 20          // 20% of supply into the pool

// --- Pool creation fee ----------------------------------------------------
// 0.05 SOL to create a pool. Measured on mainnet:
//
//   pools on this program                1,831,132
//   of those never swapped once          1,121,628  = 61.25%
//   rent a launch costs                  0.0245 SOL, itemised on a run
//                                        against the real program
//
// 61% of everything ever launched here was created and abandoned, at a
// cost of about a cent and a half. 0.05 SOL on top takes the price of one
// throwaway pool to 0.0745 SOL, roughly three times the rent. A thousand
// throwaway pools cost 50 SOL.
//
// Why it lives in the config and not in the frontend: creating a pool
// from an on-chain config is permissionless. A fee the app adds is paid
// by whoever uses the app and skipped by whoever writes the transaction
// himself — which is precisely the person launching a thousand pools. In
// the config the DBC program collects it from everyone or from nobody.
//
// Meteora keeps 10% (PROTOCOL_POOL_CREATION_FEE_PERCENT), so 0.045 SOL
// of it reaches the burn vault. It is charged in SOL for every config:
// the field is documented in the IDL as "pool creation fee in SOL
// lamports value" and the SDK converts it with nine decimals regardless
// of the quote currency, so the USDC config charges SOL too.
//
// The SDK accepts 0, or 0.001 to 100 SOL (MIN_POOL_CREATION_FEE /
// MAX_POOL_CREATION_FEE). Measured: of 560,667 configs on
// the program, 1,106 charge anything at all and 73 charge exactly 0.1.
//
// It is NOT the platform's income in the usual sense — the burn program's
// PDA is the feeClaimer on both configs, so the only thing that can be
// done with it is buy NIPPIN and destroy it.
export const POOL_CREATION_FEE_SOL = 0.05

// --- Token ----------------------------------------------------------------
export const TOTAL_SUPPLY = 1_000_000_000
// leftover 0: the 800 million curve tokens are sold in full, so there is
// nothing to withdraw. Should rounding leave dust, it goes to the
// incinerator — that address does NOT lie on the ed25519 curve, so no
// private key can exist for it. Provable, not promised.
export const LEFTOVER = 0
export const LEFTOVER_RECEIVER = new PublicKey('1nc1nerator11111111111111111111111111111111')

// --- Frontend, NOT part of the config -------------------------------------
// No dev buy. The frontend creates the pool empty (createPool rather than
// createPoolWithFirstBuy); anyone who wants tokens buys them afterwards on
// the curve like everyone else.
//
// Not enforceable, and named that way on purpose: creating a pool from
// an existing config is permissionless. A script can still call
// createPoolWithFirstBuy against this config and buy atomically. "No dev
// buy" is therefore a house rule of the frontend, not a property of the
// chain, and nothing protects against it: the token page shows what the
// wallet that paid for the launch holds, and a launcher can buy through
// another wallet.
export const DEV_BUY_ALLOWED = false

// NIPPIN burn. The burn is funded by the three channels the feeClaimer
// reaches on both configs:
// 21.6 bps on the curve, 21.6 bps in the migrated pool, and the pool
// creation fee. All three are claimable only by the burn program's PDA.
//
// NOT burned: the app's own 0.45% (APP_FEE_PCT and
// APP_FEE_WALLET in lib/constants.ts). That is a transfer this frontend adds beside the
// swap, it goes to an ordinary wallet, and no code path connects it to
// the vault.
//
// Also not ours to burn: the CREATOR's 50.4 bps on the curve and in the
// pool. In Meteora's vocabulary the creator is whoever launched the
// token and the partner is us; only the partner channel reaches the
// vault. "The creator keeps 0.504% permanently" is the promise this
// pad is built on.

// `key` is carried in the entry so a function given a quote can tell
// which one it has. The fee claimer differs between them, and inferring
// it from the mint would be the kind of guess this file avoids.
export const QUOTES = {
    SOL:  { key: 'SOL', mint: 'So11111111111111111111111111111111111111112', dec: TokenDecimal.NINE, threshold: 85 },
    // 10,000 USDC graduation.
    USDC: { key: 'USDC', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', dec: TokenDecimal.SIX, threshold: 10_000 },
}

// The feeClaimer: the money program's claimer PDA, computed below from
// the program's id — never a wallet.
//
// The leftoverReceiver is the incinerator: dust from rounding belongs to
// nobody. The address does NOT lie on the ed25519 curve, so no private key
// can exist for it.

// The money program's id. The fee claimer is the program's
// CLAIMER PDA, seeds ["claimer"] — it signs the three claims, and the
// receivers are the vault's own token accounts, so a hostile DBC/DAMM
// upgrade holding that signature could only ever deposit into the
// vault. A PDA derives from the program's ID alone, so the configs are
// created BEFORE the program is built and deployed: their addresses are
// compiled into both programs (`NIPPIN_CONFIG_SOL`/`_USDC` in the SBF
// build environment). The order is: generate the program keypairs →
// create the configs with the claimer PDA → build with the config
// addresses → deploy → initialize (launch checklist, steps 2, 3, 4, 6, 8).
// The feeClaimer is written once; the DBC program has no instruction to
// change it, and the programs pin the config addresses — a wrong config
// is garbage AND costs a new build with new config addresses.
//
// The variable is the SBF build's (`NIPPIN_BURN_PROGRAM`).
const BURN_PROGRAM_RAW = process.env.NIPPIN_BURN_PROGRAM ?? ''
export const BURN_PROGRAM = (() => {
    if (!BURN_PROGRAM_RAW) return null
    try { return new PublicKey(BURN_PROGRAM_RAW) }
    catch { throw new Error(`NIPPIN_BURN_PROGRAM is not a valid address: ${BURN_PROGRAM_RAW}`) }
})()

const needBurnProgram = () => {
    if (BURN_PROGRAM) return BURN_PROGRAM
    throw new Error(
        'NIPPIN_BURN_PROGRAM is not set.\n'
        + '  BOTH configs name the money program\'s claimer PDA as feeClaimer; it is\n'
        + '  derived from the program\'s id (the keypair generated in step 2 of the\n'
        + '  launch checklist — the program need not be deployed yet). The feeClaimer\n'
        + '  is written once and cannot be changed afterwards — a config built\n'
        + '  against the wrong address has permanently unclaimable platform fees.\n'
        + '  Call it as:  NIPPIN_BURN_PROGRAM=<program id> node scripts/build.mjs\n'
        + '  For a dry run:  NIPPIN_BURN_PROGRAM=11111111111111111111111111111111')
}

/**
 * The two derivations, for ANY program id — pure, so `npm run validate` can hold them against a known pair.
 */
export function vaultOf(program) { return PublicKey.findProgramAddressSync([Buffer.from('vault')], program)[0] }
export function claimerOf(program) { return PublicKey.findProgramAddressSync([Buffer.from('claimer')], program)[0] }

/** The money program's vault PDA — seeds ["vault"], as in the program. The vault's token accounts receive every claim. */
export function burnVault() {
    return vaultOf(needBurnProgram())
}

/** The money program's claimer PDA — seeds ["claimer"], as in the program. It signs the claims; both configs name it as feeClaimer. */
export function burnClaimer() {
    return claimerOf(needBurnProgram())
}

// The USDC config pays into the burn too: `crank_burn_quoted_usdc` sells
// the vault's USDC for NIPPIN directly, priced through the Raydium
// SOL/USDC pool. USDC trading fees are burned exactly like the SOL ones.
//
// Proven on a validator carrying the real mainnet USDC mint:
// the DBC program accepts real USDC as a quote mint with a PDA as
// feeClaimer and no token badge; a real-USDC pool's fee was claimed into
// the vault's own account; and a stranger's config pays this vault
// nothing.

/**
 * The fee claimer for one quote currency.
 *
 * Both are the same claimer PDA (the money is the vault's — the claimer
 * only signs). The function takes the key rather than the mint, because a
 * wrong mapping here is permanent: the feeClaimer is written into the
 * config once and cannot be changed, so a config built against the wrong
 * address has platform fees that nobody can ever claim.
 */
export function feeClaimerFor(quoteKey, program = needBurnProgram()) {
    if (quoteKey === 'SOL' || quoteKey === 'USDC') return claimerOf(program)
    throw new Error(`no fee claimer defined for quote ${quoteKey}`)
}

const line = (c = '-', n = 78) => c.repeat(n)

export function build(quote) {
    return buildCurve({
        percentageSupplyOnMigration: PCT_ON_MIGRATION,
        migrationQuoteThreshold: quote.threshold,
        token: {
            tokenType: TokenType.SPLToken,
            tokenBaseDecimal: TokenDecimal.SIX,
            tokenQuoteDecimal: quote.dec,
            tokenAuthorityOption: TokenAuthorityOption.Immutable,
            totalTokenSupply: TOTAL_SUPPLY,
            leftover: LEFTOVER,
        },
        fee: {
            baseFeeParams: {
                baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
                feeSchedulerParam: {
                    startingFeeBps: START_FEE_BPS,
                    endingFeeBps: END_FEE_BPS,
                    numberOfPeriod: PERIODS,
                    totalDuration: DURATION,
                },
            },
            dynamicFeeEnabled: DYNAMIC_FEE_CURVE,
            collectFeeMode: CollectFeeMode.QuoteToken,
            creatorTradingFeePercentage: CREATOR_TRADING_FEE_PCT,
            poolCreationFee: POOL_CREATION_FEE_SOL,
            enableFirstSwapWithMinFee: false,
        },
        migration: {
            migrationOption: MigrationOption.MET_DAMM_V2,
            // Customizable rather than FixedBps100, because Meteora's
            // prefab key had the dynamic fee switched on.
            migrationFeeOption: MigrationFeeOption.Customizable,
            migrationFee: {
                feePercentage: MIGRATION_FEE_PCT,
                creatorFeePercentage: MIGRATION_FEE_CREATOR_PCT,
            },
            migratedPoolFee: {
                // QuoteToken rather than Compounding: the LP fee stays
                // claimable instead of moving into the locked position.
                collectFeeMode: MigratedCollectFeeMode.QuoteToken,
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
    })
}

// The printout only runs when this file is started directly. On import
// (verify.mjs, compare.mjs and the other scripts) it stays quiet — they take their
// values from here so that no second copy exists.
if (startedAs(import.meta.url)) {
// ====================================================================
console.log(line('='))
console.log('NIPPIN LAUNCHPAD — THE CONFIG')
console.log(line('='))

console.log(`\n1. VALIDATION\n${line()}`)
const built = {}
let allOk = true
for (const [qn, q] of Object.entries(QUOTES)) {
    try {
        const cfg = build(q)
        validateConfigParameters({ ...cfg, leftoverReceiver: LEFTOVER_RECEIVER })
        built[qn] = cfg
        console.log(`  ${qn.padEnd(6)} threshold ${String(q.threshold).padStart(6)}`
            + `   cTFP ${cfg.creatorTradingFeePercentage}`
            + `   LP ${cfg.creatorPermanentLockedLiquidityPercentage}/`
            + `${cfg.partnerPermanentLockedLiquidityPercentage}`
            + `   dynFee ${cfg.poolFees.dynamicFee ? 'ON' : 'off'}`
            + `   -> OK`)
    } catch (e) {
        allOk = false
        console.log(`  ${qn.padEnd(6)} -> ERROR: ${e.message}`)
    }
}
console.log(`\n  ${Object.keys(QUOTES).length} configs -> `
    + (allOk ? 'all valid' : 'ERROR'))
if (!allOk) process.exitCode = 1

// --- Split ---------------------------------------------------------------
const PROT = 0.20
const curveTotal = END_FEE_BPS / 100
const curveDist = curveTotal * (1 - PROT)
const curveCreator = curveDist * CREATOR_TRADING_FEE_PCT / 100
const lpTotal = MIGRATED_POOL_FEE_BPS / 100
// Meteora takes 20% in both phases (documentation, program, three measured
// pools), so the same arithmetic as above.
const lpDist = lpTotal * (1 - PROT)
const lpCreator = lpDist * CREATOR_LP_PCT / 100
// Compounding takes a share of the pool fee and puts it back into the
// position. That position is locked for ever, so this part never comes out
// again — it only makes the pool deeper. COMPOUNDING_FEE_BPS is 0: nothing compounds.
const lpCompound = lpCreator * COMPOUNDING_FEE_BPS / 10000
const lpClaim = lpCreator - lpCompound

console.log(`\n\n2. SPLIT\n${line()}`)
const p2 = (n, d = 2) => (n.toFixed(d) + '%')
const row = (lbl, tot, prot, cr, mine) =>
    console.log('  ' + lbl.padEnd(22) + p2(tot).padStart(9)
        + p2(prot).padStart(11) + p2(cr, 3).padStart(10) + p2(mine, 3).padStart(9))

console.log('  ' + 'Level'.padEnd(22) + 'total'.padStart(9)
    + 'protocol'.padStart(11) + 'creator'.padStart(10) + 'you'.padStart(9))
console.log('  ' + line('-', 61))
row('curve', curveTotal, curveTotal * PROT,
    curveCreator, curveDist - curveCreator)
row('LP, claimable', lpTotal, lpTotal * PROT, lpClaim, lpDist - lpCreator)

console.log(`\n  The platform receives ${(curveDist - curveCreator).toFixed(3)}% on the curve `
    + `and ${(lpDist - lpCreator).toFixed(3)}% in the pool — the same cut in both phases.`)
console.log(`  The creator receives ${curveCreator.toFixed(3)}% on the curve and `
    + `${lpClaim.toFixed(3)}% claimable in the pool.`)
console.log(`  pump.fun pays the creator 0.300% on the curve.`)

// --- What is fixed -------------------------------------------------------
console.log(`\n\n3. WHAT THE CONFIG SAYS\n${line()}`)
const rows = [
    ['total curve fee', `${(END_FEE_BPS / 100).toFixed(2)}% from ${DURATION}s on`],
    ['anti-sniper ramp', `${START_FEE_BPS / 100}% -> ${END_FEE_BPS / 100}% in ${DURATION}s, `
        + `${PERIODS} steps of ${DURATION / PERIODS}s`],
    ['dynamic curve fee', DYNAMIC_FEE_CURVE ? 'ON' : 'off'],
    ['total LP fee', `${lpTotal.toFixed(2)}% flat`],
    ['dynamic LP fee', 'off'],
    ['LP collectFeeMode', 'QuoteToken'],
    ['compounding', `${COMPOUNDING_FEE_BPS} bps = ${(COMPOUNDING_FEE_BPS/100).toFixed(0)}% of the pool fee`],
    ['creatorTradingFeePercentage', String(CREATOR_TRADING_FEE_PCT)],
    ['liquidity creator/platform', `${CREATOR_LP_PCT}/${100 - CREATOR_LP_PCT}`],
    ['migration fee', `${MIGRATION_FEE_PCT}%, of which creator ${MIGRATION_FEE_CREATOR_PCT}%`],
    ['pool creation fee', `${POOL_CREATION_FEE_SOL} SOL`
        + ` (Meteora keeps 10%, so ${(POOL_CREATION_FEE_SOL * 0.9).toFixed(3)} SOL arrives)`],
    ['supply at migration', `${PCT_ON_MIGRATION}%`],
    ['threshold SOL / USDC', `${QUOTES.SOL.threshold} / ${QUOTES.USDC.threshold}`],
    ['token authority', 'immutable'],
    ['vesting', 'none'],
    ['leftover', `${LEFTOVER} tokens`],
    ['leftoverReceiver', 'incinerator (off-curve)'],
    ['feeClaimer SOL', BURN_PROGRAM
        ? `${burnClaimer().toBase58()} (the money program's claimer PDA)` : 'NOT SET — needs NIPPIN_BURN_PROGRAM'],
    ['feeClaimer USDC', BURN_PROGRAM
        ? `${burnClaimer().toBase58()} (the same claimer PDA)`
        : 'NOT SET — needs NIPPIN_BURN_PROGRAM'],
    ['the fees arrive at', BURN_PROGRAM
        ? `the vault PDA ${burnVault().toBase58()} (its token accounts)` : 'NOT SET — needs NIPPIN_BURN_PROGRAM'],
    ['platform share', `${(curveDist - curveCreator).toFixed(3)}% curve, `
        + `${(lpDist - lpCreator).toFixed(3)}% LP`],
    ['dev buy in the frontend', DEV_BUY_ALLOWED ? 'yes' : 'no (house rule, not enforceable)'],
    ['collectFeeMode', 'QuoteToken'],
    ['activationType', 'Timestamp'],
]
for (const [k, v] of rows) console.log(`  ${k.padEnd(32)}${v}`)

console.log(`\n  leftoverReceiver = incinerator (off-curve, unownable).`)
if (!BURN_PROGRAM) {
    console.log(`\n  WARNING: NIPPIN_BURN_PROGRAM is not set. NEITHER config can be`)
    console.log(`  created like this. The feeClaimer is the money program's claimer PDA,`)
    console.log(`  derived from the program's id — the feeClaimer is written once and`)
    console.log(`  no instruction can change it afterwards.`)
    console.log(`  Call it as:  NIPPIN_BURN_PROGRAM=<program id> node scripts/build.mjs`)
    console.log(`  To create them on chain:  node scripts/create-configs.mjs (see its header).`)
} else {
    console.log(`  feeClaimer, both = ${burnClaimer().toBase58()}`)
    console.log(`                     the money program's claimer PDA — it signs the claims;`)
    console.log(`                     the vault ${burnVault().toBase58()} receives.`)
    console.log(`                     Claim, burn, nothing else. USDC fees burn too.`)
}
console.log('\n' + line('='))
}
