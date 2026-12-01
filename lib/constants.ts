/**
 * The values the app displays and computes with. The config values
 * themselves live on chain and are immutable — they are repeated here
 * only so the app can display and compute with them.
 */
import { Connection, PublicKey } from '@solana/web3.js'
import { CLUSTER, allEndpoints, rpcFetch } from './rpc.ts'

// --- Environment ----------------------------------------------------------
export { CLUSTER }

/**
 * The endpoint the Connection is NAMED after — the first of the list
 * (lib/rpc.ts: the user's, the build's, then the built-in ones). Named
 * only: every request the Connection makes goes through `rpcFetch`,
 * which walks the whole list and fails over. Exported for the one
 * caller that wants a URL (the upload's paid route, `LaunchForm`).
 */
export const RPC_URL = allEndpoints()[0]?.http ?? 'https://solana-rpc.publicnode.com'

/**
 * The one connection.
 *
 * The Connection fails over: its `fetch` is lib/rpc.ts's `rpcFetch`.
 * web3.js's own retry-on-429 is off — a 429 moves to the next endpoint
 * instead of sleeping.
 */
export const connection = new Connection(RPC_URL, {
    commitment: 'confirmed',
    fetch: rpcFetch,
    disableRetryOnRateLimit: true,
})

export const SOL_MINT = new PublicKey('So11111111111111111111111111111111111111112')
export const USDC_MINT = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')

/**
 * The two quote currencies, each with its own on-chain config.
 *
 * Every computation takes its decimals and its threshold from the
 * entry below, not from a global constant.
 */
export type QuoteKey = 'SOL' | 'USDC'

export type Quote = {
    key: QuoteKey
    /** What the user sees next to an amount. */
    symbol: string
    mint: PublicKey
    decimals: number
    /** Quote amount at which the pool migrates. */
    threshold: number
    /** Address of the on-chain config. */
    config: string
}

export const QUOTES: Record<QuoteKey, Quote> = {
    SOL: {
        key: 'SOL',
        symbol: 'SOL',
        mint: SOL_MINT,
        decimals: 9,
        threshold: 85,
        config: process.env.NEXT_PUBLIC_CONFIG_SOL ?? '',
    },
    USDC: {
        key: 'USDC',
        symbol: 'USDC',
        mint: USDC_MINT,
        decimals: 6,
        threshold: 10_000,
        config: process.env.NEXT_PUBLIC_CONFIG_USDC ?? '',
    },
}

/** Which quote currencies actually have a config address configured. */
export const availableQuotes = (): Quote[] =>
    Object.values(QUOTES).filter((q) => q.config !== '')

export const DEFAULT_QUOTE: QuoteKey = 'SOL'

// --- Launch, curve and fees -------------------------------------------------
/**
 * Fees exactly as they stand in the config. For display only — the
 * amounts a quote shows come from the SDK with the current time, so they
 * are right in every second; these constants label them.
 *
 * The curve fee is a ramp: CURVE_START_FEE_PCT in the first seconds
 * after a pool opens, falling in equal steps over CURVE_RAMP_SECONDS to
 * CURVE_FEE_PCT, which then holds for ever. compare.mjs checks all
 * three against build.mjs.
 */
export const CURVE_START_FEE_PCT = 10
export const CURVE_RAMP_SECONDS = 180
/** The curve fee after the ramp, and the only fee the pool ever has. */
export const CURVE_FEE_PCT = 0.9
export const LP_FEE_PCT = 0.9
/**
 * Meteora's share, fixed in the program and identical in BOTH phases.
 *
 * Meteora's documentation ("Protocol Revenues") lists 20/80 for DAMM v2
 * "standard and launch pools", the program carries PROTOCOL_FEE_PERCENT =
 * 20, and three migrated Customizable pools were measured actually
 * handing over 19.74 to 20.00%.
 */
export const PROTOCOL_SHARE = 0.20
export const CREATOR_TRADING_FEE_PCT = 70    // cTFP in the config
export const CREATOR_LP_PCT = 70             // creatorPermanentLockedLiquidityPercentage
/** Share of the LP fee that flows back into the locked position. 0 = off. */
export const COMPOUNDING_FEE_BPS = 0

/** Derived from the above: what actually reaches the creator. */
export const CREATOR_CURVE_RATE =
    CURVE_FEE_PCT * (1 - PROTOCOL_SHARE) * CREATOR_TRADING_FEE_PCT / 100   // 0.504%
/** The creator's share of the LP fee, before compounding. */
const CREATOR_LP_GROSS =
    LP_FEE_PCT * (1 - PROTOCOL_SHARE) * CREATOR_LP_PCT / 100               // 0.504%
/** What compounds permanently into the locked pool. Zero when off. */
export const LP_COMPOUND_RATE = CREATOR_LP_GROSS * COMPOUNDING_FEE_BPS / 10000  // 0.000%
/** What the creator can actually claim from the pool. */
export const CREATOR_LP_RATE = CREATOR_LP_GROSS - LP_COMPOUND_RATE         // 0.504%

/** What the platform receives — the same rate in both phases. */
export const PLATFORM_CURVE_RATE =
    CURVE_FEE_PCT * (1 - PROTOCOL_SHARE) * (100 - CREATOR_TRADING_FEE_PCT) / 100  // 0.216%
export const PLATFORM_LP_RATE =
    LP_FEE_PCT * (1 - PROTOCOL_SHARE) * (100 - CREATOR_LP_PCT) / 100              // 0.216%

/**
 * Fee charged by the app itself, on top of the curve, as a separate
 * transfer in the same transaction.
 *
 * This is deliberately NOT part of the config. It only applies to trades
 * that go through this app; anyone building their own transaction pays
 * the curve fee and nothing else. That is a property of the bonding
 * curve, not a gap in this app.
 *
 * At 0.45% an in-app trade costs 1.35%. Every curve and DAMM v2 swap
 * also names the app wallet's token account as Meteora's referral,
 * which pays 20% of Meteora's own 20% share — 0.036% of volume. The same
 * 0.45% is charged on a star purchase.
 */
export const APP_FEE_PCT = 0.45
export const APP_FEE_BPS = 45

/** Where the app fee goes. Empty means: charge nothing. */
export const APP_FEE_WALLET = process.env.NEXT_PUBLIC_APP_FEE_WALLET ?? ''

/** Every token's supply, whole tokens. */
export const TOTAL_SUPPLY = 1_000_000_000

/**
 * What the config charges to create a pool, in whole SOL. Mirrors
 * POOL_CREATION_FEE_SOL in build.mjs; compare.mjs checks the two agree.
 *
 * Charged by the DBC program, not by this app, so it applies to every
 * pool created from the config and not only to the ones launched here.
 * Of it, Meteora keeps 10% and the rest goes to the config's
 * feeClaimer — which on both configs is the money program's claimer PDA
 * (the vault's WSOL account receives), so it ends up destroyed rather
 * than earned.
 *
 * In SOL even for the USDC config: the field is a lamport amount.
 */
export const POOL_CREATION_FEE_SOL = 0.05
/** The part of that fee that reaches the config's feeClaimer, the burn vault: Meteora keeps a tenth (the note above). */
export const POOL_CREATION_FEE_VAULT_SHARE = 0.9
/**
 * The rent of the accounts a launch creates (mint, pool, metadata, two vaults, the registry's two rows and its
 * marker), as an upper figure for the form: measured 0.0245 SOL at 6,960 lamports a byte, plus the registry's part —
 * ≈ 0.0013 SOL at mainnet's 5,080 lamports a byte, 0.0018 at 6,960. Mainnet charges 5,080 a byte, so the real
 * figure is lower. "about" on screen, never "exactly". Not all of it is rent: 0.01 SOL is what Metaplex's program
 * charges for the metadata account (measured on mainnet — two metadata accounts created that minute held 13,733,800
 * lamports each, their rent of 3,733,800 and 10,000,000 more). The terms say so (`feesLaunch1`).
 */
export const LAUNCH_RENT_SOL_APPROX = 0.025
/** Decimals of the launched token (tokenBaseDecimal in the config). */
export const TOKEN_DECIMALS = 6

// NIPPIN's mint is `NIPPIN_MINT` in lib/burn.ts, the one definition the app, the swap and the lookup table use.

/**
 * Slippage for swaps, in basis points: the trader's choice, out of these
 * steps. The app turns it into `minimumAmountOut`, and the DBC program
 * enforces that on chain — a swap that would pay less is refused and
 * nothing moves. The default is 1%: at 3%, curve buys of 0.5 SOL and more
 * are sandwichable (a 5 SOL buy loses up to 0.16 SOL); Jito for larger
 * trades stays optional.
 */
export const DEFAULT_SLIPPAGE_BPS = 100
export const TRADE_SLIPPAGE_OPTIONS_BPS = [100, 200, 300, 500, 1000] as const

/**
 * Metaplex allows at most 200 bytes for the metadata URI.
 * An Arweave URL is about 57 characters, so it fits comfortably.
 */
export const MAX_URI_LENGTH = 200

/** A transaction or an account on Solscan (`/tx/…`, `/account/…`). */
export const explorerUrl = (kind: 'tx' | 'address', value: string) =>
    `https://solscan.io/${kind === 'address' ? 'account' : kind}/${value}`
