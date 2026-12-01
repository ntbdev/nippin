/**
 * The SOL/USDC leg — Raydium AMM v4's SOL/USDC pool, the same pool the burn
 * program reads its reference price from, also SWAPPED against for
 * NIPPIN–USDC and SOL–USDC (built by hand, no SDK).
 *
 * What is pinned and why it is safe to pin:
 *   - the pool `58oQChx4…` (owner: the AMM v4 program `675kPX9M…`), its two
 *     vaults (the program's own constants), the authority PDA
 *     `5Q544fKr…` ("amm authority", nonce 254 — derived here and checked
 *     against the pool's nonce);
 *   - the instruction: `SwapBaseInV2`, tag 16, `amount_in u64`,
 *     `minimum_amount_out u64`, EIGHT accounts — token program, pool
 *     (writable), authority, coin vault (w), pc vault (w), user source (w),
 *     user destination (w), user owner (signer). The orderbook-era
 *     `SwapBaseIn` (tag 9) wants seventeen accounts of which ten are
 *     ignored; v2 is the program's own "orderbook disabled" variant.
 *     Source: raydium-io/raydium-amm `program/src/instruction.rs`,
 *     `processor.rs::process_swap_base_in_v2`.
 *   - the arithmetic (`processor.rs::process_swap_base_in`, the v2 shares
 *     it): fee = ceil(in × 25 / 10,000) from the pool's own fee fields;
 *     out = reserveOut × (in − fee) ÷ (reserveIn + in − fee), floored;
 *     reserves = vault balance − `need_take_pnl` of that side.
 *
 * VERIFIED by a read-only simulation on mainnet (nothing signed, nothing
 * sent): 10 USDC → 105,759,206 lamports, the program's `ray_log` out_amount
 * equal to this formula on the pool's reserves of that slot.
 *
 * What cannot be pinned: the program is upgradeable (Raydium's multisig).
 * A changed instruction fails the simulation guard before anything is
 * signed; the two routes that need this leg (NIPPIN–USDC, SOL–USDC) then
 * say so and the rest of the app is untouched.
 */
import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import type { AccountInfo } from '@solana/web3.js'
import { TOKEN_PROGRAM_ID } from '@solana/spl-token'
import { RAYDIUM_SOL_VAULT, RAYDIUM_USDC_VAULT, WSOL_MINT, USDC_MINT, tokenAmountOf } from './burn.ts'

export const RAYDIUM_AMM_V4 = new PublicKey('675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8')
export const RAYDIUM_SOL_USDC_POOL = new PublicKey('58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2')
/** "amm authority" — the one authority for every AMM v4 pool. */
export const RAYDIUM_AUTHORITY = new PublicKey('5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1')
const AUTHORITY_SEED = Buffer.from('amm authority')
export const SWAP_BASE_IN_V2 = 16

// AmmInfo (752 bytes): 32 u64 fields, then u128 u128 u64 u128 u128 u64, then the pubkeys from byte 336.
const O = {
    status: 0, nonce: 8,
    swapFeeNumerator: 176, swapFeeDenominator: 184,
    baseNeedTakePnl: 192, quoteNeedTakePnl: 200,
    baseVault: 336, quoteVault: 368, baseMint: 400, quoteMint: 432,
} as const
export const AMM_INFO_LEN = 752

/** The statuses under which the program swaps (`AmmStatus::swap_permission`): Initialized, SwapOnly, WaitingTrade (after its open time). */
const SWAP_STATUSES = new Set([1n, 6n, 7n])

type RaydiumPool = {
    status: bigint
    nonce: number
    feeNumerator: bigint
    feeDenominator: bigint
    baseNeedTakePnl: bigint
    quoteNeedTakePnl: bigint
}

/**
 * Decodes the pool account and checks it is the one pinned: vaults, mints
 * and the authority derived from its nonce must all match, or the pool is
 * refused (a changed layout would move every field).
 */
export function decodeRaydiumPool(data: Uint8Array): RaydiumPool | null {
    if (data.length !== AMM_INFO_LEN) return null
    // a DataView, not Buffer: the browser bundle's Buffer has no readBigUInt64LE
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    const u64 = (o: number) => view.getBigUint64(o, true)
    const pk = (o: number) => new PublicKey(data.subarray(o, o + 32))
    if (!pk(O.baseVault).equals(RAYDIUM_SOL_VAULT) || !pk(O.quoteVault).equals(RAYDIUM_USDC_VAULT)) return null
    if (!pk(O.baseMint).equals(WSOL_MINT) || !pk(O.quoteMint).equals(USDC_MINT)) return null
    const nonce = Number(u64(O.nonce))
    if (nonce > 255) return null
    try {
        if (!PublicKey.createProgramAddressSync([AUTHORITY_SEED, Buffer.from([nonce])], RAYDIUM_AMM_V4).equals(RAYDIUM_AUTHORITY)) return null
    } catch { return null }
    const feeDenominator = u64(O.swapFeeDenominator)
    if (feeDenominator === 0n) return null
    return {
        status: u64(O.status),
        nonce,
        feeNumerator: u64(O.swapFeeNumerator),
        feeDenominator,
        baseNeedTakePnl: u64(O.baseNeedTakePnl),
        quoteNeedTakePnl: u64(O.quoteNeedTakePnl),
    }
}

export type RaydiumState = {
    pool: RaydiumPool
    /** Lamports the program prices against: the vault less its take-pnl. */
    solReserve: bigint
    /** Raw USDC likewise. */
    usdcReserve: bigint
    open: boolean
}

/** The pool and its two vaults from account infos in hand (the swap page reads several things in one call); null when the pool is not the pinned one or a vault is missing. */
export function raydiumStateFrom(poolInfo: AccountInfo<Buffer> | null, solInfo: AccountInfo<Buffer> | null, usdcInfo: AccountInfo<Buffer> | null): RaydiumState | null {
    if (!poolInfo || !poolInfo.owner.equals(RAYDIUM_AMM_V4)) return null
    const pool = decodeRaydiumPool(poolInfo.data)
    const sol = tokenAmountOf(solInfo), usdc = tokenAmountOf(usdcInfo)
    if (!pool || !sol || !usdc) return null
    const solReserve = BigInt(sol.toString()) - pool.baseNeedTakePnl
    const usdcReserve = BigInt(usdc.toString()) - pool.quoteNeedTakePnl
    if (solReserve <= 0n || usdcReserve <= 0n) return null
    return { pool, solReserve, usdcReserve, open: SWAP_STATUSES.has(pool.status) }
}

export type RaydiumQuote = {
    amountIn: bigint
    fee: bigint
    amountOut: bigint
    /** Out at `slippageBps` below the quote — what the instruction insists on. */
    minOut: bigint
    /** 1 − realised price ÷ spot price, in basis points — what a thin pool costs on this size. */
    priceImpactBps: number
}

/**
 * The program's arithmetic, exactly: ceil fee, floor output, on the
 * reserves less take-pnl. `sell` = SOL in, USDC out.
 */
export function raydiumQuote(s: RaydiumState, amountIn: bigint, sell: boolean, slippageBps: number): RaydiumQuote | null {
    if (amountIn <= 0n || amountIn >= 1n << 64n) return null   // a u64 carries the amount
    const { feeNumerator: n, feeDenominator: d } = s.pool
    const fee = (amountIn * n + d - 1n) / d
    const inAfter = amountIn - fee
    if (inAfter <= 0n) return null
    const [reserveIn, reserveOut] = sell ? [s.solReserve, s.usdcReserve] : [s.usdcReserve, s.solReserve]
    const amountOut = reserveOut * inAfter / (reserveIn + inAfter)
    if (amountOut <= 0n || amountOut >= reserveOut) return null
    const minOut = amountOut * BigInt(10_000 - slippageBps) / 10_000n
    // spot: out per in before the size moved the price (fee excluded, so the impact is the depth alone)
    const spotOut = reserveOut * inAfter / reserveIn
    const priceImpactBps = spotOut > 0n ? Number((spotOut - amountOut) * 10_000n / spotOut) : 0
    return { amountIn, fee, amountOut, minOut, priceImpactBps }
}

/**
 * `SwapBaseInV2`. `source`/`destination` are the user's token accounts
 * (WSOL and USDC, in the order of the direction); the program reads the
 * direction off their mints.
 */
export function raydiumSwapIx(owner: PublicKey, source: PublicKey, destination: PublicKey, amountIn: bigint, minOut: bigint): TransactionInstruction {
    const data = Buffer.alloc(17)
    data[0] = SWAP_BASE_IN_V2
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    view.setBigUint64(1, amountIn, true)
    view.setBigUint64(9, minOut, true)
    return new TransactionInstruction({
        programId: RAYDIUM_AMM_V4,
        keys: [
            { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: RAYDIUM_SOL_USDC_POOL, isSigner: false, isWritable: true },
            { pubkey: RAYDIUM_AUTHORITY, isSigner: false, isWritable: false },
            { pubkey: RAYDIUM_SOL_VAULT, isSigner: false, isWritable: true },
            { pubkey: RAYDIUM_USDC_VAULT, isSigner: false, isWritable: true },
            { pubkey: source, isSigner: false, isWritable: true },
            { pubkey: destination, isSigner: false, isWritable: true },
            { pubkey: owner, isSigner: true, isWritable: false },
        ],
        data,
    })
}

/** The program's error codes a swap can hit (`error.rs`, enum order), for the message. */
export const RAYDIUM_ERRORS: Record<number, string> = {
    22: 'InvalidStatus',          // the pool is not swapping
    29: 'InvalidInput',           // nothing out
    30: 'ExceededSlippage',
    40: 'InsufficientFunds',      // the source too small, or the pool would run dry
    42: 'InvalidUserToken',       // (seen in a simulation as 0x2a)
}
