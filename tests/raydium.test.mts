// The hand-built Raydium leg (lib/raydium.ts): the decoder's checks, the
// quote against figures the program itself logged, the instruction's
// bytes — and, when the Labs node answers, a read-only simulation on
// mainnet that proves the layout again (nothing is signed or sent).
//   node tests/run.mjs raydium.test
import { PublicKey, Connection, TransactionMessage, VersionedTransaction, SystemProgram } from '@solana/web3.js'
import type { AccountInfo } from '@solana/web3.js'
import { LIVE_NODE, liveOptions, liveSection } from './fixtures/live.mjs'
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createSyncNativeInstruction, createCloseAccountInstruction, TOKEN_PROGRAM_ID } from '@solana/spl-token'
import {
    decodeRaydiumPool, raydiumStateFrom, raydiumQuote, raydiumSwapIx,
    RAYDIUM_AMM_V4, RAYDIUM_SOL_USDC_POOL, RAYDIUM_AUTHORITY, AMM_INFO_LEN, SWAP_BASE_IN_V2, RAYDIUM_ERRORS,
} from '../lib/raydium.ts'
import { RAYDIUM_SOL_VAULT, RAYDIUM_USDC_VAULT, WSOL_MINT, USDC_MINT } from '../lib/burn.ts'

let ok = 0, bad = 0
function t(name: string, cond: boolean, note = '') {
    if (cond) ok++; else bad++
    console.log(`  ${cond ? 'OK  ' : 'FAIL'}  ${name}${note ? '   ' + note : ''}`)
}
const line = () => '─'.repeat(70)
/** USDC per SOL as the pool prices it (the reserves' ratio). */
const usdcPerSol = (s: { usdcReserve: bigint; solReserve: bigint }) => Number(s.usdcReserve) / 1e6 / (Number(s.solReserve) / 1e9)

// a synthetic AmmInfo with the real pool's figures
type Over = Partial<{ status: number; nonce: number; feeNum: number; feeDen: number; pnlCoin: bigint; pnlPc: bigint; openTime: number; coinVault: PublicKey; pcVault: PublicKey; coinMint: PublicKey; pcMint: PublicKey }>
function ammInfo(over: Over = {}) {
    const d = Buffer.alloc(AMM_INFO_LEN)
    const w = (o: number, v: bigint | number) => d.writeBigUInt64LE(BigInt(v), o)
    w(0, over.status ?? 6); w(8, over.nonce ?? 254); w(32, 9); w(40, 6)
    w(176, over.feeNum ?? 25); w(184, over.feeDen ?? 10_000)
    w(192, over.pnlCoin ?? 215_368_517n); w(200, over.pnlPc ?? 19_660_354n); w(224, over.openTime ?? 0)
    ;(over.coinVault ?? RAYDIUM_SOL_VAULT).toBuffer().copy(d, 336)
    ;(over.pcVault ?? RAYDIUM_USDC_VAULT).toBuffer().copy(d, 368)
    ;(over.coinMint ?? WSOL_MINT).toBuffer().copy(d, 400)
    ;(over.pcMint ?? USDC_MINT).toBuffer().copy(d, 432)
    return d
}
const info = (data: Buffer, owner = RAYDIUM_AMM_V4): AccountInfo<Buffer> => ({ owner, data, lamports: 1, executable: false })
function tokenAccount(amount: bigint): AccountInfo<Buffer> { const d = Buffer.alloc(165); d.writeBigUInt64LE(amount, 64); return info(d, TOKEN_PROGRAM_ID) }
const state = (over: Over = {}, sol = 98_553_591_505_024n, usdc = 8_901_857_606_731n) => raydiumStateFrom(info(ammInfo(over)), tokenAccount(sol), tokenAccount(usdc))

console.log(`\n1. THE DECODER AND ITS CHECKS\n${line()}`)
{
    const p = decodeRaydiumPool(ammInfo())!
    t('the pinned pool decodes: status 6, nonce 254, fee 25/10000, the take-pnl fields',
        !!p && p.status === 6n && p.nonce === 254 && p.feeNumerator === 25n && p.feeDenominator === 10_000n && p.baseNeedTakePnl === 215_368_517n && p.quoteNeedTakePnl === 19_660_354n)
    t('the authority derived from the nonce is the pinned one', PublicKey.createProgramAddressSync([Buffer.from('amm authority'), Buffer.from([254])], RAYDIUM_AMM_V4).equals(RAYDIUM_AUTHORITY))
    t('another length → null', decodeRaydiumPool(Buffer.alloc(300)) === null)
    t('another vault key → null', decodeRaydiumPool(ammInfo({ coinVault: PublicKey.default })) === null)
    t('another mint → null', decodeRaydiumPool(ammInfo({ pcMint: WSOL_MINT })) === null)
    t('another nonce → the authority does not match → null', decodeRaydiumPool(ammInfo({ nonce: 253 })) === null)
    t('a zero fee denominator → null', decodeRaydiumPool(ammInfo({ feeDen: 0 })) === null)
    const s = state()!
    t('the state: reserves = vault − need_take_pnl, open', !!s && s.solReserve === 98_553_376_136_507n && s.usdcReserve === 8_901_837_946_377n && s.open)
    t('no pool account → null', raydiumStateFrom(null, tokenAccount(1n), tokenAccount(1n)) === null)
    t('another owner → null', raydiumStateFrom(info(ammInfo(), SystemProgram.programId), tokenAccount(1n), tokenAccount(1n)) === null)
    t('a vault that is not a token account → null', raydiumStateFrom(info(ammInfo()), info(Buffer.alloc(10), TOKEN_PROGRAM_ID), tokenAccount(1n)) === null)
    t('need_take_pnl above the vault → null (empty)', state({ pnlCoin: 10n }, 5n, 10n ** 13n) === null)
    t('status Disabled (2) → not open', state({ status: 2 })!.open === false)
    t('status Initialized (1) → open', state({ status: 1 })!.open === true)
    t('status WaitingTrade (7) → open (the program checks its open time itself)', state({ status: 7 })!.open === true)
    t('status WithdrawOnly (3), LiquidityOnly (4), OrderBookOnly (5) → not open', [3, 4, 5].every(st => state({ status: st })!.open === false))
}

console.log(`\n2. THE QUOTE AGAINST THE PROGRAM'S OWN FIGURES (ray_log of mainnet simulations)\n${line()}`)
{
    // the program logged pool_coin / pool_pc (its reserves of that slot) and the amount it paid
    const s1 = state({ pnlCoin: 0n, pnlPc: 0n }, 98_553_978_721_075n, 8_901_789_830_393n)!
    const q1 = raydiumQuote(s1, 100_000_000n, true, 100)!
    t('0.1 SOL → 9,009,810 USDC units, as the program paid', q1.amountOut === 9_009_810n, String(q1.amountOut))
    t('its fee is 0.25% of the input: 250,000 lamports', q1.fee === 250_000n)
    t('the minimum at 1% slippage is floored: 8,919,711', q1.minOut === 8_919_711n)
    const s2 = state({ pnlCoin: 0n, pnlPc: 0n }, 98_559_886_594_044n, 8_901_259_618_794n)!
    const q2 = raydiumQuote(s2, 100_000_001n, true, 100)!
    t('the odd amount 100,000,001 → 9,008,733, as the program paid', q2.amountOut === 9_008_733n, String(q2.amountOut))
    t('the fee on an odd amount rounds up: 250,001', q2.fee === 250_001n)
    t('the spot price is about 90.3 USDC per SOL', Math.abs(usdcPerSol(s1) - 90.32) < 0.05, usdcPerSol(s1).toFixed(3))
    t('a 0.1 SOL swap shows no impact at this depth', q1.priceImpactBps <= 1, `${q1.priceImpactBps} bps`)
    const big = raydiumQuote(s1, 10_000_000_000_000n, true, 100)!   // 10,000 SOL
    t('a 10,000 SOL swap shows its impact (about 9%)', big.priceImpactBps > 800 && big.priceImpactBps < 1000, `${big.priceImpactBps} bps`)
    const back = raydiumQuote(s1, 9_009_810n, false, 100)!
    t('the other direction: 9.00981 USDC → a little under 0.1 SOL (two fees)', back.amountOut < 100_000_000n && back.amountOut > 99_400_000n, String(back.amountOut))
    t('a zero or negative input → null', raydiumQuote(s1, 0n, true, 100) === null && raydiumQuote(s1, -5n, true, 100) === null)
    t('an input beyond a u64 (the instruction’s field) → null', raydiumQuote(s1, 1n << 64n, true, 100) === null && raydiumQuote(s1, (1n << 64n) - 1n, true, 100) !== null)
    t('the error table names slippage (30) and funds (40)', RAYDIUM_ERRORS[30] === 'ExceededSlippage' && RAYDIUM_ERRORS[40] === 'InsufficientFunds')
}

console.log(`\n3. THE INSTRUCTION'S BYTES\n${line()}`)
{
    const owner = new PublicKey('ETBJtqgQhryPyEttzJ7cybYXGGWQ2Rk3tbuC5GvQgz5s')   // a test address nobody holds a key for
    const inAcc = getAssociatedTokenAddressSync(WSOL_MINT, owner, true), outAcc = getAssociatedTokenAddressSync(USDC_MINT, owner, true)
    const ix = raydiumSwapIx(owner, inAcc, outAcc, 100_000_000n, 8_919_711n)
    const view = new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength)
    t('seventeen bytes: id 16, amount in, min out (little-endian u64s)',
        ix.data.length === 17 && ix.data[0] === SWAP_BASE_IN_V2 && view.getBigUint64(1, true) === 100_000_000n && view.getBigUint64(9, true) === 8_919_711n)
    const keys = ix.keys.map(k => k.pubkey.toBase58())
    t('eight accounts in Raydium’s order', keys.join(',') === [TOKEN_PROGRAM_ID, RAYDIUM_SOL_USDC_POOL, RAYDIUM_AUTHORITY, RAYDIUM_SOL_VAULT, RAYDIUM_USDC_VAULT, inAcc, outAcc, owner].map(k => k.toBase58()).join(','))
    t('writable: pool, both vaults, both user accounts; signer: the owner only',
        ix.keys.map(k => (k.isWritable ? 'w' : '-') + (k.isSigner ? 's' : '-')).join(' ') === '-- w- -- w- w- w- w- -s')
    t('the program is Raydium AMM v4', ix.programId.equals(RAYDIUM_AMM_V4))
}

// A funded system account nobody here chose, for a simulation that needs a payer: the identity of a validator that leads one
// of the next slots (it pays for its votes, so it holds SOL). Read live — no wallet of anybody's is named in this file.
const NO_FUNDED_LEADER = 'none of the next leaders’ identities holds 0.1 SOL'
async function fundedLeader(conn: Connection): Promise<PublicKey> {
    const leaders = [...new Set((await conn.getSlotLeaders(await conn.getSlot(), 40)).map(k => k.toBase58()))].slice(0, 8).map(k => new PublicKey(k))
    const infos = await conn.getMultipleAccountsInfo(leaders)
    const i = infos.findIndex(a => !!a && a.owner.equals(SystemProgram.programId) && a.data.length === 0 && a.lamports >= 100_000_000)
    if (i < 0) throw new Error(NO_FUNDED_LEADER)
    return leaders[i]
}
console.log(`\n4. LIVE: THE POOL AS IT IS AND A READ-ONLY SIMULATION (Labs node; skipped when it does not answer)\n${line()}`)
{
    // one rule for the three files that read mainnet (tests/fixtures/live.mjs): a node that does not answer skips the section whole
    const conn = new Connection(LIVE_NODE, liveOptions)
    await liveSection(t, 'the live pool and its simulation', async (t) => {
        const [poolInfo, solInfo, usdcInfo] = await conn.getMultipleAccountsInfo([RAYDIUM_SOL_USDC_POOL, RAYDIUM_SOL_VAULT, RAYDIUM_USDC_VAULT])
        const s = raydiumStateFrom(poolInfo, solInfo, usdcInfo)
        t('the pinned pool decodes from mainnet and is open', !!s && s.open, s ? `status ${s.pool.status}, ${s.solReserve} / ${s.usdcReserve}` : 'null')
        if (!s) throw new Error('no state')
        t('its price is in a believable band (20–2,000 USDC per SOL)', usdcPerSol(s) > 20 && usdcPerSol(s) < 2_000)
        const payer = await fundedLeader(conn)   // holds SOL, signs nothing here
        const amountIn = 10_000_000n   // 0.01 SOL
        const wsol = getAssociatedTokenAddressSync(WSOL_MINT, payer, true), usdc = getAssociatedTokenAddressSync(USDC_MINT, payer, true)
        const q = raydiumQuote(s, amountIn, true, 100)!
        const ixs = [
            createAssociatedTokenAccountIdempotentInstruction(payer, wsol, payer, WSOL_MINT),
            SystemProgram.transfer({ fromPubkey: payer, toPubkey: wsol, lamports: amountIn }),
            createSyncNativeInstruction(wsol),
            createAssociatedTokenAccountIdempotentInstruction(payer, usdc, payer, USDC_MINT),
            raydiumSwapIx(payer, wsol, usdc, amountIn, q.minOut),
            createCloseAccountInstruction(wsol, payer, payer),
        ]
        await new Promise(r => setTimeout(r, 2000))
        const { blockhash } = await conn.getLatestBlockhash()
        const tx = new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message())
        const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true })
        t('the simulation succeeds (nothing is signed or sent)', sim.value.err === null, JSON.stringify(sim.value.err))
        const logs = sim.value.logs ?? []
        t('the program saw eight accounts', logs.some(l => l.includes('Number of accounts: 8')))
        const rayLog = logs.find(l => l.includes('ray_log: '))
        if (rayLog) {
            const b = Buffer.from(rayLog.split('ray_log: ')[1], 'base64')
            const poolCoin = b.readBigUInt64LE(33), poolPc = b.readBigUInt64LE(41), out = b.readBigUInt64LE(49)
            const again = raydiumQuote({ ...s, solReserve: poolCoin, usdcReserve: poolPc }, amountIn, true, 100)!
            t('the quote from the reserves the program logged equals what it paid', again.amountOut === out, `${again.amountOut} vs ${out}`)
        } else t('the program logged its ray_log', false)
    }, [NO_FUNDED_LEADER])
}

console.log(`\n${line()}\n${bad === 0 ? 'THE RAYDIUM LEG HOLDS' : `${bad} PROBLEM(S)`}: ${ok} OK, ${bad} failed.`)
process.exit(bad === 0 ? 0 : 1)
