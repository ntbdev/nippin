// A fake Solana JSON-RPC for the launch scripts and the multisig's tools. `tests/scripts-fake-rpc.test.mts` starts it and is its one
// user in the tree. It serves the rehearsal snapshot's mainnet accounts (read-only copies), synthetic accounts of the burn program
// (Stats, a 45-minute history, the vault's three accounts, the pot), the registry with two tokens of the SOL config — one on its curve,
// one graduated — their DBC pools and the two configs encoded with the SDK's own coder, the graduated token's DAMM v2 pool and position
// (cp-amm coder), and the 125-address lookup table — so a script's own transaction can be driven to the simulation, the send and the
// confirmation. Nothing here touches a chain.
//
//   node tests/fixtures/fake-rpc.mjs <port> [name]
//
// One value is taken from the environment: FAKE_BASE_TIME, the unix second the synthetic tokens' ages are counted from (unset: three
// days before the start).
//
// Controls (HTTP, same port):
//   GET  /__tokens            the synthetic tokens: mint, pool, position, migrated
//   GET  /__log               one `HEIGHT-IS-SLOT` for every block height that was answered with a slot
//   GET  /__sent              the transactions "sent" (signature, instructions by name, the send's options, the bytes; with `alt` on, the table instructions by kind)
//   GET  /__table, /__alt     the lookup table's addresses; the tables made through the emulated table program
//   GET  /__state             the fee payer of the last simulation, how many requests were refused for naming too many accounts, the signatures sent
//   POST /__mode  {json}      sets switches — `mode` below names each with its meaning; beside them `reset: true` empties what was sent, logged and
//                             counted, and `altReset: true` the emulated tables
import http from 'node:http'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
const T = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '')
const require = createRequire(join(T, 'package.json'))
const { PublicKey, Keypair, Connection, VersionedTransaction, AddressLookupTableAccount } = require('@solana/web3.js')
const BN = require('bn.js')
const bs58 = require('bs58').default ?? require('bs58')
const { DynamicBondingCurveClient, deriveDbcPoolAddress } = require('@meteora-ag/dynamic-bonding-curve-sdk')
const cpamm = require('@meteora-ag/cp-amm-sdk')
const { createHash } = require('node:crypto')

const port = Number(process.argv[2] ?? 8787)
const NAME = process.argv[3] ?? `fake:${port}`
const SNAP = `${T}/rehearsal/mainnet`
const BURN = new PublicKey('8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z')
const REGISTRY = new PublicKey('AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg')
const CONFIG_SOL = new PublicKey('4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo')
const CONFIG_USDC = new PublicKey('371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7')
const FEE_WALLET = new PublicKey('ETBJtqgQhryPyEttzJ7cybYXGGWQ2Rk3tbuC5GvQgz5s')
const LOOKUP_TABLE = new PublicKey('BB2fd5DT4KkihiHBwdFCVwRv9cbnzyiMtRCdTZzknb4q')
const NIPPIN = new PublicKey('8iQbSoL1v7KGJRHLqtn8Nj4wnFf6qegjBtQ11oK4pump')
const WSOL = new PublicKey('So11111111111111111111111111111111111111112')
const USDC = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
const TOKEN = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const TOKEN22 = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
const ATA = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
const DBC = new PublicKey('dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN')
const DAMM = new PublicKey('cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG')
const SYSTEM = new PublicKey('11111111111111111111111111111111')
const RAY_SOL = new PublicKey('DQyrAcCrDXQ7NeoqGgDCZwBvWDcYmFCjSb9JtteuvPpz')
const RAY_USDC = new PublicKey('HLmqeL62xR1QoZ1HKKbXRrdN1p3phKpxRMb2VVopvBBz')
const PUMP_POOL = new PublicKey('G1yjUPKsytEy3ypAczD2hzsVyLPhGMHV6aECKBkF3N1k')

const disc = (s) => createHash('sha256').update(s).digest().subarray(0, 8)
const pda = (seeds, program) => PublicKey.findProgramAddressSync(seeds, program)
const ata = (owner, mint, prog) => PublicKey.findProgramAddressSync([owner.toBuffer(), prog.toBuffer(), mint.toBuffer()], ATA)[0]
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b }
const i64 = (n) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b }
const put = (buf, o, b) => { Buffer.from(b).copy(buf, o) }

// --- the snapshot ------------------------------------------------------------------------------------------------
const accounts = new Map()
const set = (pk, owner, data, lamports = 1_000_000_000) => accounts.set(pk.toBase58(), { lamports, owner: owner.toBase58(), executable: false, rentEpoch: 0, space: data.length, data: [Buffer.from(data).toString('base64'), 'base64'] })
for (const f of readdirSync(SNAP)) {
    if (!f.endsWith('.json') || f === 'manifest.json') continue
    try { const j = JSON.parse(readFileSync(join(SNAP, f), 'utf8')); if (j.pubkey && j.account) accounts.set(j.pubkey, j.account) } catch { /* not an account */ }
}
const tokenAmount = (pk) => { const a = accounts.get(pk.toBase58()); return a ? Buffer.from(a.data[0], 'base64').readBigUInt64LE(64) : 0n }
{ const m = Buffer.alloc(82); m[44] = 9; m[45] = 1; set(WSOL, TOKEN, m) }
const tokenAccount = (mint, owner, amount) => { const d = Buffer.alloc(165); put(d, 0, mint.toBuffer()); put(d, 32, owner.toBuffer()); d.writeBigUInt64LE(BigInt(amount), 64); d.writeUInt32LE(1, 108); return d }

// --- the burn program: Stats, PriceHistory, the vault's accounts, the pot --------------------------
const [vaultAuthority, vaultBump] = pda([Buffer.from('vault')], BURN)
const [claimer, claimerBump] = pda([Buffer.from('claimer')], BURN)
const [stats, statsBump] = pda([Buffer.from('stats')], BURN)
const [history] = pda([Buffer.from('history')], BURN)
const [pot, potBump] = pda([Buffer.from('pot')], BURN)
const now = () => Math.floor(Date.now() / 1000)
const pumpBase = tokenAmount(ata(PUMP_POOL, NIPPIN, TOKEN22))
const pumpQuoteVault = tokenAmount(ata(PUMP_POOL, WSOL, TOKEN))
const poolInfo = accounts.get(PUMP_POOL.toBase58())
const virtualQuoteFull = (() => { const b = Buffer.from(poolInfo.data[0], 'base64').subarray(245, 261); return new BN(b, 'le').fromTwos(128) })()
const pumpQuoteEff = BigInt(new BN(pumpQuoteVault.toString()).add(virtualQuoteFull).toString())
const refSol = tokenAmount(RAY_SOL), refUsdc = tokenAmount(RAY_USDC)
const POT_BALANCE = 4_056_393_123_456n   // 4,056,393.123456 NIPPIN
const COVERAGE_LIVE = { v: 45 }          // recorded minutes of the hour (≥ 30: the light is green); a cell so a switch can re-run historyAccount()
const COVERAGE = COVERAGE_LIVE.v
const RAMP_OPEN_SINCE = now() - 1_020
function statsAccount() {
    const d = Buffer.alloc(1024)
    put(d, 0, disc('account:Stats'))
    d[8] = statsBump; d[9] = 1; d[10] = 1; d[11] = vaultBump; d[12] = claimerBump; d[13] = 1; d[14] = 1; d[15] = potBump   // version 1, schema 1
    put(d, 16, u64(1_234_567_890)); put(d, 24, u64(50_000_000)); put(d, 32, u64(44_000_000_000_000n)); put(d, 40, u64(7)); put(d, 48, i64(now() - 3600))
    put(d, 56, u64(5)); put(d, 64, u64(2)); put(d, 72, u64(40_000_000_000_000n)); put(d, 80, u64(4_000_000_000_000n)); put(d, 88, u64(900_000_000)); put(d, 96, u64(40_000_000))
    put(d, 104, u64(12)); put(d, 112, u64(6_787_835_166_720n)); put(d, 120, i64(now() - 7200))
    put(d, 128, u64(1_000_000_000)); put(d, 136, u64(40_000_000)); put(d, 144, u64(200_000_000)); put(d, 152, u64(10_000_000)); put(d, 160, u64(34_567_890)); put(d, 168, u64(40)); put(d, 176, i64(now() - 120))
    put(d, 184, i64(Math.floor((now() - 3000) / 300)))
    for (let k = 0; k < 13; k++) put(d, 192 + 8 * k, u64(0))
    put(d, 296, u64(pumpQuoteEff)); put(d, 304, i64(now() - 1800))
    put(d, 312, i64(COVERAGE >= 30 ? RAMP_OPEN_SINCE : 0))
    put(d, 320, u64(2_731_442_043_264n)); put(d, 328, u64(223)); put(d, 336, i64(now() - 300))
    return d
}
function historyAccount() {
    const d = Buffer.alloc(2473)
    put(d, 0, disc('account:PriceHistory'))
    d[8] = 250
    const nowMinute = Math.floor(now() / 60)
    for (let i = 0; i < COVERAGE_LIVE.v; i++) {
        const minute = nowMinute - i
        const idx = ((minute % 60) + 60) % 60
        const o = 9 + idx * 40
        const wobble = BigInt(100 + (i * 7) % 23)
        put(d, o, i64(minute)); put(d, o + 8, u64(pumpQuoteEff * wobble / 100n)); put(d, o + 16, u64(pumpBase)); put(d, o + 24, u64(refSol)); put(d, o + 32, u64(refUsdc))
    }
    return d
}
function historyOf(minutes) {
    const d = Buffer.alloc(2473)
    put(d, 0, disc('account:PriceHistory'))
    d[8] = 250
    for (const minute of minutes) {
        const o = 9 + (((minute % 60) + 60) % 60) * 40
        put(d, o, i64(minute)); put(d, o + 8, u64(pumpQuoteEff)); put(d, o + 16, u64(pumpBase)); put(d, o + 24, u64(refSol)); put(d, o + 32, u64(refUsdc))
    }
    return d
}
set(stats, BURN, statsAccount(), 8_000_000)
set(history, BURN, historyAccount(), 18_000_000)
set(ata(vaultAuthority, WSOL, TOKEN), TOKEN, tokenAccount(WSOL, vaultAuthority, 523_456_789), 525_000_000)
set(ata(vaultAuthority, USDC, TOKEN), TOKEN, tokenAccount(USDC, vaultAuthority, 48_120_000), 2_039_280)
set(ata(vaultAuthority, NIPPIN, TOKEN22), TOKEN22, tokenAccount(NIPPIN, vaultAuthority, 0), 2_039_280)
set(pot, TOKEN22, tokenAccount(NIPPIN, vaultAuthority, POT_BALANCE), 2_039_280)
// the two programs as executable accounts (the lookup-table script's --check reads them back)
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
const programData = (prog) => PublicKey.findProgramAddressSync([prog.toBuffer()], LOADER)[0]
for (const prog of [BURN, REGISTRY]) {
    const d = Buffer.alloc(36); d.writeUInt32LE(2, 0); put(d, 4, programData(prog).toBuffer())
    accounts.set(prog.toBase58(), { lamports: 1_141_440, owner: LOADER.toBase58(), executable: true, rentEpoch: 0, space: 36, data: [d.toString('base64'), 'base64'] })
}
accounts.set(FEE_WALLET.toBase58(), { lamports: 1_000_000, owner: SYSTEM.toBase58(), executable: false, rentEpoch: 0, space: 0, data: ['', 'base64'] })

// --- the lookup table: the app's list (125 with pump's recipients — both lists — as the script builds it) ----------------------------
process.env.NEXT_PUBLIC_CLUSTER = 'mainnet-beta'
process.env.NEXT_PUBLIC_BURN_PROGRAM = BURN.toBase58(); process.env.NEXT_PUBLIC_REGISTRY_PROGRAM = REGISTRY.toBase58()
process.env.NEXT_PUBLIC_CONFIG_SOL = CONFIG_SOL.toBase58(); process.env.NEXT_PUBLIC_CONFIG_USDC = CONFIG_USDC.toBase58()
process.env.NEXT_PUBLIC_APP_FEE_WALLET = FEE_WALLET.toBase58()
const lookup = await import(`${T}/lib/lookup.ts`)
const registryLib = await import(`${T}/lib/registry.ts`)
let tableAddrs = []
{
    const { PUMP_AMM_SDK, GLOBAL_CONFIG_PDA } = require('@pump-fun/pump-swap-sdk')
    const pool = PUMP_AMM_SDK.decodePool({ ...poolInfo, data: Buffer.from(poolInfo.data[0], 'base64'), owner: new PublicKey(poolInfo.owner) })
    const gcInfo = accounts.get(GLOBAL_CONFIG_PDA.toBase58())
    const gc = PUMP_AMM_SDK.decodeGlobalConfig({ ...gcInfo, data: Buffer.from(gcInfo.data[0], 'base64'), owner: new PublicKey(gcInfo.owner) })
    const recipients = [...gc.protocolFeeRecipients, ...(gc.buybackFeeRecipients ?? [])].filter(k => !k.equals(PublicKey.default))
    const addrs = lookup.lookupTableAddresses({ coinCreator: pool.coinCreator })
    for (const r of recipients) addrs.push(r, ata(r, WSOL, TOKEN))
    const seen = new Set()
    tableAddrs = addrs.filter(k => { const s = k.toBase58(); if (seen.has(s)) return false; seen.add(s); return true })
    const d = Buffer.alloc(56 + 32 * tableAddrs.length)
    d.writeUInt32LE(1, 0); d.writeBigUInt64LE(0xffffffffffffffffn, 4); d.writeBigUInt64LE(1n, 12); d[20] = 0; d[21] = 0
    tableAddrs.forEach((a, i) => put(d, 56 + 32 * i, a.toBuffer()))
    set(LOOKUP_TABLE, new PublicKey('AddressLookupTab1e1111111111111111111111111'), d, 20_000_000)
}
const tableAccount = new AddressLookupTableAccount({ key: LOOKUP_TABLE, state: { deactivationSlot: 0xffffffffffffffffn, lastExtendedSlot: 1, lastExtendedSlotStartIndex: 0, authority: undefined, addresses: tableAddrs } })

// --- the registry and the tokens -------------------------------------------------------------------------------------------
const conn = new Connection('http://127.0.0.1:1')
const client = new DynamicBondingCurveClient(conn, 'confirmed')
const coder = client.state.program.coder.accounts
const idl = require('@meteora-ag/dynamic-bonding-curve-sdk').DynamicBondingCurveIdl
const camel = (s) => s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase())
function zero(type, types = idl.types) {
    if (typeof type === 'string') {
        if (type === 'pubkey') return PublicKey.default
        if (type === 'bool') return false
        if (type === 'string') return ''
        return new BN(0)
    }
    if (type.array) return Array.from({ length: type.array[1] }, () => zero(type.array[0], types))
    if (type.defined) { const t = types.find(x => x.name === type.defined.name); return Object.fromEntries(t.type.fields.map(f => [camel(f.name), zero(f.type, types)])) }
    if (type.option) return null
    throw new Error('type ' + JSON.stringify(type))
}
const sqrtStart = (quote) => new BN(quote === 'SOL' ? '95072343099127843' : '32609544831759054')
// the migration price the DBC program stores for each config's curve — read back from the rehearsal's chain
const sqrtEnd = (quote) => new BN(quote === 'SOL' ? '380289371323205464' : '130438178253327822')
function encodeAccount(c, camelName, name, obj) {
    const entry = c.accountLayouts.get(camelName) ?? c.accountLayouts.get(name)
    const buf = Buffer.alloc(4096)
    const n = entry.layout.encode(obj, buf, 8)
    put(buf, 0, Buffer.from(entry.discriminator))
    return buf.subarray(0, 8 + n)
}
// what the DBC program stores for the curve build.mjs sends, per quote
const SUPPLY_SPLIT = { SOL: ['799999997742128', '200000002257872'], USDC: ['799999993414760', '200000006585240'] }
async function configAccount(quote, feeClaimer = claimer) {
    const c = zero({ defined: { name: 'PoolConfig' } })
    c.quoteMint = quote === 'SOL' ? WSOL : USDC; c.feeClaimer = feeClaimer; c.leftoverReceiver = new PublicKey('1nc1nerator11111111111111111111111111111111')
    c.poolFees.baseFee = { cliffFeeNumerator: new BN(100_000_000), secondFactor: new BN(9), thirdFactor: new BN(4_550_000), firstFactor: 20, baseFeeMode: 0, padding0: [0, 0, 0, 0, 0] }
    c.collectFeeMode = 0; c.migrationOption = 1; c.activationType = 1; c.tokenDecimal = 6; c.version = 1; c.tokenType = 0; c.quoteTokenFlag = 0; c.fixedTokenSupplyFlag = 1
    c.partnerPermanentLockedLiquidityPercentage = 30; c.creatorPermanentLockedLiquidityPercentage = 70; c.migrationFeeOption = 6; c.creatorTradingFeePercentage = 70; c.tokenUpdateAuthority = 1
    c.swapBaseAmount = new BN(SUPPLY_SPLIT[quote][0]); c.migrationQuoteThreshold = new BN(quote === 'SOL' ? 85_000_000_000 : 10_000_000_000); c.migrationBaseThreshold = new BN(SUPPLY_SPLIT[quote][1])
    c.migrationSqrtPrice = sqrtEnd(quote); c.preMigrationTokenSupply = new BN('1000000000000000'); c.postMigrationTokenSupply = new BN('1000000000000000')
    c.migratedPoolFeeBps = 90; c.poolCreationFee = new BN(50_000_000); c.sqrtStartPrice = sqrtStart(quote)
    // the ONE curve point `build(quote)` sends (scripts/build.mjs), to the unit — the readback compares the curve
    c.curve[0] = quote === 'SOL' ? { sqrtPrice: new BN('380289371323205464'), liquidity: new BN('101410499114926426945869779702224') }
        : { sqrtPrice: new BN('130438178253327822'), liquidity: new BN('34783514296328165318017769454091') }
    return encodeAccount(coder, 'poolConfig', 'PoolConfig', c)
}
set(CONFIG_SOL, DBC, await configAccount('SOL'), 8_000_000)
set(CONFIG_USDC, DBC, await configAccount('USDC'), 8_000_000)

const tokens = []
const seedKey = (s) => Keypair.fromSeed(createHash('sha256').update(s).digest())
async function poolAccount(tkn) {
    const p = zero({ defined: { name: 'VirtualPool' } }).poolState
    p.config = CONFIG_SOL; p.creator = tkn.creator; p.baseMint = tkn.mint
    p.baseVault = pda([Buffer.from('token_vault'), tkn.mint.toBuffer(), tkn.pool.toBuffer()], DBC)[0]
    p.quoteVault = pda([Buffer.from('token_vault'), WSOL.toBuffer(), tkn.pool.toBuffer()], DBC)[0]
    p.baseReserve = new BN(tkn.baseReserve); p.quoteReserve = new BN(tkn.quoteReserve); p.sqrtPrice = tkn.sqrtPrice; p.activationPoint = new BN(tkn.activation)
    p.isMigrated = tkn.migrated ? 1 : 0; p.metrics.totalTradingQuoteFee = new BN(tkn.fee); p.hasSwap = 1
    p.volatilityTracker.sqrtPriceReference = tkn.sqrtPrice
    return encodeAccount(coder, 'virtualPool', 'VirtualPool', { poolState: p })
}
/** The DAMM v2 pool the migration would create for a graduated token: the cp-amm coder's `pool`, a static 0.90% fee, liquidity around the migration price. */
const cp = new cpamm.CpAmm(conn)
function dammPoolAccount(tkn) {
    const types = cp._program.idl.types
    const p = zero({ defined: { name: 'pool' } }, types)
    const aIsBase = Buffer.compare(tkn.mint.toBuffer(), WSOL.toBuffer()) > 0   // dammPoolAddress orders max first… the SDK's derivePoolAddress uses (first, second) too
    const [tokenA, tokenB] = aIsBase ? [tkn.mint, WSOL] : [WSOL, tkn.mint]
    const address = registryLib.dammPoolAddress(tkn.mint, WSOL)
    p.tokenAMint = tokenA; p.tokenBMint = tokenB
    p.tokenAVault = cpamm.deriveTokenVaultAddress(tokenA, address); p.tokenBVault = cpamm.deriveTokenVaultAddress(tokenB, address)
    p.poolFees.baseFee.baseFeeInfo = { data: [...cpamm.encodeFeeTimeSchedulerParams(new BN(9_000_000), 0, 0, 0, 0)] }   // 0.90% static
    p.poolFees.protocolFeePercent = 20; p.poolFees.referralFeePercent = 20
    p.poolFees.initSqrtPrice = tkn.sqrtPrice
    // the migration price as sqrt(B per A) in Q64: base-per-quote when A is the base
    p.sqrtPrice = aIsBase ? tkn.sqrtPrice : new BN(2).pow(new BN(128)).div(tkn.sqrtPrice)
    p.sqrtMinPrice = new BN(cpamm.MIN_SQRT_PRICE.toString()); p.sqrtMaxPrice = new BN(cpamm.MAX_SQRT_PRICE.toString())
    p.liquidity = new BN('101410000000000000000000000000000').divn(2)
    p.activationPoint = new BN(tkn.activation + 3600); p.activationType = 1; p.poolStatus = 0; p.tokenAFlag = 0; p.tokenBFlag = 0; p.collectFeeMode = 0; p.poolType = 1; p.feeVersion = 1
    p.permanentLockLiquidity = p.liquidity.clone(); p.creator = tkn.creator; p.layoutVersion = 1
    p.tokenAAmount = new BN(aIsBase ? 200_000_000_000_000 : 85_000_000_000); p.tokenBAmount = new BN(aIsBase ? 85_000_000_000 : 200_000_000_000_000)
    p.metrics.totalPosition = new BN(2)
    return { address, data: encodeAccount(cp._program.coder.accounts, 'pool', 'Pool', p), tokenA, tokenB, aIsBase }
}
async function makeTokens() {
    const base = process.env.FAKE_BASE_TIME ? Number(process.env.FAKE_BASE_TIME) : now() - 86_400 * 3
    // two tokens on the SOL config: the first at the start of its curve, the second graduated
    for (const [i, migrated] of [[0, false], [1, true]]) {
        const mintKp = seedKey('mint-' + i), creator = seedKey('creator-' + i).publicKey
        const pool = deriveDbcPoolAddress(WSOL, mintKp.publicKey, CONFIG_SOL)
        tokens.push({ i, mint: mintKp.publicKey, pool, creator, activation: base + i * 3600, sqrtPrice: migrated ? sqrtEnd('SOL') : sqrtStart('SOL'),
            quoteReserve: migrated ? 85_000_000_000 : 0, baseReserve: migrated ? 445_999_999_999_999 : 799_999_999_999_999, migrated, fee: migrated ? 433_000_000 : 0 })
    }
    for (const t of tokens) {
        set(t.pool, DBC, await poolAccount(t), 3_000_000)
        if (t.migrated) {
            const dm = dammPoolAccount(t)
            set(dm.address, DAMM, dm.data, 10_000_000)
            set(cpamm.deriveTokenVaultAddress(dm.tokenA, dm.address), TOKEN, tokenAccount(dm.tokenA, cpamm.derivePoolAuthority(), dm.aIsBase ? 200_000_000_000_000n : 85_000_000_000n), 2_039_280)
            set(cpamm.deriveTokenVaultAddress(dm.tokenB, dm.address), TOKEN, tokenAccount(dm.tokenB, cpamm.derivePoolAuthority(), dm.aIsBase ? 85_000_000_000n : 200_000_000_000_000n), 2_039_280)
            const nftMint = seedKey(`position-nft:${t.i}`).publicKey
            const pos = zero({ defined: { name: 'position' } }, cp._program.idl.types)
            pos.pool = dm.address; pos.nftMint = nftMint; pos.permanentLockedLiquidity = new BN('1000000000000')
            t.position = cpamm.derivePositionAddress(nftMint); t.positionNftMint = nftMint; t.positionNftAccount = cpamm.derivePositionNftAccount(nftMint)
            set(t.position, DAMM, encodeAccount(cp._program.coder.accounts, 'position', 'Position', pos), 3_563_520)
            set(t.positionNftAccount, TOKEN22, tokenAccount(nftMint, claimer, 1n), 2_039_280)
        }
    }
}
await makeTokens()
function registryAccounts() {
    const [root, rootBump] = pda([Buffer.from('root')], REGISTRY)
    const r = Buffer.alloc(40); put(r, 0, disc('account:RegistryRoot')); r[8] = 1; r[9] = rootBump; put(r, 16, u64(tokens.length)); put(r, 24, u64(2)); put(r, 32, i64(now() - 86_400 * 4))
    set(root, REGISTRY, r, 1_169_280)
    const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b }
    for (const config of [CONFIG_SOL, CONFIG_USDC]) {
        const mine = config.equals(CONFIG_SOL) ? tokens : []
        const [index, indexBump] = pda([Buffer.from('index'), config.toBuffer()], REGISTRY)
        const ix = Buffer.alloc(64); put(ix, 0, disc('account:RegistryIndex')); ix[8] = 1; ix[9] = indexBump; ix.writeUInt16LE(0, 14); put(ix, 16, u64(mine.length)); put(ix, 24, config.toBuffer()); put(ix, 56, i64(now() - 86_400 * 4))
        set(index, REGISTRY, ix, 1_300_000)
        const [rp, rpBump] = pda([Buffer.from('registry'), config.toBuffer(), u16(0)], REGISTRY)
        const cold = Buffer.alloc(80 + 88 * mine.length)
        put(cold, 0, disc('account:RegistryPage')); cold[8] = 1; cold[9] = rpBump; cold[10] = 0; cold.writeUInt16LE(0, 12); cold.writeUInt16LE(88, 14); cold.writeUInt32LE(mine.length, 16); cold.writeUInt32LE(10_000, 20); put(cold, 24, config.toBuffer()); put(cold, 56, i64(now() - 86_400 * 4))
        mine.forEach((t, j) => {
            const o = 80 + 88 * j
            put(cold, o, t.pool.toBuffer()); put(cold, o + 32, u64(t.activation))
            const [marker, mb] = pda([Buffer.from('entry'), t.pool.toBuffer()], REGISTRY)
            const m = Buffer.alloc(16); put(m, 0, disc('account:EntryMarker')); m.writeUInt32LE(j, 8); m.writeUInt16LE(0, 12); m[14] = mb
            set(marker, REGISTRY, m, 1_000_000)
        })
        set(rp, REGISTRY, cold, 20_000_000)
    }
}
registryAccounts()
console.error(`${NAME}: ${accounts.size} accounts (${tokens.length} tokens, table of ${tableAddrs.length}) on :${port}`)

// --- the controls ---------------------------------------------------------------------------------------------------------
const mode = {
    sim: null,              // { at, err }: the simulation fails with that error at the instruction of that name — 'record', 'dbc', or the first six characters of any other program's id
    confirm: 'ok',          // what a sent transaction's status says once it is given: 'ok' (confirmed), 'processed' (and never more), 'fail' (confirmed, with `confirmErr`)
    confirmErr: null,       // … the instruction error of a 'fail', at the first instruction ({ Custom: n })
    pollsBeforeConfirmed: 1, // the status polls answered "unknown" before the status is given
    tableLie: null,         // the served lookup table is not the true one: 'shift' rotates every slot by one, 'drop:<addr>' leaves that address out
    potBalance: null,       // the pot's balance to serve instead of the start value (null = as started)
    seedPct: 0,             // Stats as before the first burn, its allowance base this many per cent of the pump pool's live reserve (0 = as started)
    historyCoverage: null,  // the coverage to serve instead of the start value (null = as started)
    historyCoverageSeq: null, // … or one coverage per read of the history, the last one for every read after (a list)
    historyMinutes: null,   // … or a history that holds exactly these minutes (a list of unix minutes)
    statsFresh: false,      // Stats as `initialize` leaves it: both vault flags 0, the clock closed
    hide: [],               // base58 addresses served as "no account" (so a script builds the instruction that creates them)
    materializeOnConfirm: false, // when a sent transaction is reported confirmed, `hide` is cleared: "it landed" (a consistent liar)
    alt: false,             // emulate the Address Lookup Table program on sendTransaction (create/extend/freeze into `accounts`)
    altDropFreeze: false,   // …but do NOT apply a freeze (confirm it all the same): "frozen" is then a lie of the status, not of the account
    altDropExtend: 0,       // …do not apply extend number n (1-based), confirm it all the same
    altAuthorityLie: null,  // 'none': serve EVERY lookup table as frozen, whatever the truth
    altStaleReads: 0,       // serve every lookup table as it was BEFORE the last applied change (a lagging node) for the next n table reads, then the truth again
    altStaleAfterFreeze: 0, // … the same for the n reads that follow an applied freeze
    altApplyOnSend: false,  // apply create/extend/freeze at the SEND (the chain landed it) even when the status lies afterwards
    coverageAdvance: false, // a confirmed record_price adds its minute to `historyMinutes` (an honest chain's effect)
    http500AfterConfirm: null, // a method name: once a sent transaction is reported confirmed, the next request of that method is answered HTTP 500
    materializeConfigs: null, // { SOL: base58, USDC: base58, claimer: base58 }: after a confirmed DBC transaction, serve SDK-encoded configs with that claimer at those addresses (the consistent liar at step 3)
                            //   honest: true → the config build.mjs sends (as an honest chain stores it), not the stranger's; hiddenMs: n → "no account" there for n ms after the confirmation (a node behind the one that confirmed)
    presetConfigs: null,    // { SOL: base58, claimer: base58 }: the SOL config build.mjs sends stands at that address from the start (a run that is resumed)
    http429For: {},         // method → n: the next n requests of that method are answered HTTP 429
    http500For: {},         // method → n: … HTTP 500
    sendError: null,        // sendTransaction answers this JSON-RPC error instead of a signature ({code, message}); the preflight's "Blockhash not found"
    delayFor: {},           // method → ms: this method's answers wait (a stall on one call only)
    configOwner: null,      // CONFIG_SOL served as 1,048 bytes owned by this base58 program instead of the DBC program
    extra: null,            // { base58: null | { lamports, owner?: base58, data?: base64, executable?: bool } } — accounts by address, before the snapshot's and the synthetic ones (null: no such account, balance 0)
    program: null,          // { id: base58, authority: base58 | null, so: base64, slot?: n, pad?: n } — an upgradeable program: its account and its ProgramData (45-byte header, the binary, `pad` zero bytes)
    squads: null,           // { multisig: base58, members: [base58×3], threshold, timeLock, transactionIndex?: n, configAuthority?: base58, rentCollector?: 'none' (default: vault 0), masks?: [n×3] }
    gpa: 'refuse',          // getProgramAccounts: 'refuse' (as the public nodes do) | 'none' | 'one'
    arns: null,             // { name, ant: base58, owner: base58, lastKnownOwner: base58, target: 43-char id, controllers: [base58], updateAuthority?: 'pda' | base58 (default: the owner),
                            //   noControllers?: true and noConfig?: true (that account is absent), recordOwner?: base58 (the "@" record's own owner) }
    heightIsSlot: false,    // getBlockHeight at `confirmed` answers a SLOT — some 22 million above the true height and so above every blockhash's last valid height; getEpochInfo's blockHeight stays right
    heightBase: null,       // getBlockHeight starts here (null = SLOT − 40M, which never passes a blockhash's lastValidBlockHeight) …
    heightStepMs: 0,        // … and advances by one every heightStepMs ms since the mode was set (0 = never: a stuck height)
    lastValid: null,        // the lastValidBlockHeight getLatestBlockhash answers (null = SLOT)
    freshBlockhash: false,  // getLatestBlockhash answers a blockhash of its own every time, so two transactions of one run carry two signatures
    stallAddr: {},          // base58 → ms: a getAccountInfo/getMultipleAccounts naming this address waits (one read only)
    tableAuthority: null,   // the served LOOKUP_TABLE carries this authority (not frozen); null = frozen
    feeWalletAccount: null, // 'absent' | { owner, executable, lamports, space } for FEE_WALLET
    genesis: null,          // getGenesisHash answers this (null = mainnet's)
    balance: null,          // getBalance answers this for every address (null = the account's own lamports, 100 SOL for an address the fake does not hold)
    positionNftOwner: null, // the graduated token's position NFT is held by this address instead of the money program's claimer
}
let modeSetAt = Date.now()
let blockhashCounter = 0, refusedMany = 0
/** The chain's block height as the modes shape it — what getBlockHeight and getEpochInfo both answer. */
const heightNow = () => {
    if (mode.heightBase !== null) { const steps = mode.heightStepMs > 0 ? Math.floor((Date.now() - modeSetAt) / mode.heightStepMs) : 0; return mode.heightBase + steps }
    return SLOT - 40_000_000   // it never advances past a blockhash's lastValidBlockHeight (SLOT)
}
const pendingConfigs = []   // [address, quote] to materialize (async encode) on the next request
const hiddenUntil = new Map()      // address → ms: a materialized config is "no account" until then (materializeConfigs.hiddenMs)
const altTables = new Map()        // address → { authority: base58|null, addresses: [base58], prev: {…}|null }
const altApplied = []              // what the emulator applied, for the report
const sent = []   // { signature, names, polls, b64, options, alt? }
const RECORD_PRICE = disc('global:record_price')
/** Names the top-level instructions of a transaction: `record` for the money program's record_price, `dbc` for the DBC program's, the first six characters of the program id for any other. */
function nameInstructions(tx) {
    const msg = tx.message
    const keys = msg.getAccountKeys({ addressLookupTableAccounts: [tableAccount] })
    return msg.compiledInstructions.map(ci => {
        const program = keys.get(ci.programIdIndex)
        if (program.equals(BURN) && Buffer.from(ci.data).subarray(0, 8).equals(RECORD_PRICE)) return 'record'
        if (program.equals(DBC)) return 'dbc'
        return program.toBase58().slice(0, 6)
    })
}
const decodeTx = (b64) => VersionedTransaction.deserialize(Buffer.from(b64, 'base64'))
const ALT_PROGRAM = 'AddressLookupTab1e1111111111111111111111111'
function altInstructions(tx) {
    const msg = tx.message
    const keys = msg.getAccountKeys({ addressLookupTableAccounts: [tableAccount] })
    const out = []
    for (const ci of msg.compiledInstructions) {
        if (keys.get(ci.programIdIndex).toBase58() !== ALT_PROGRAM) continue
        const data = Buffer.from(ci.data), kind = data.readUInt32LE(0)
        const table = keys.get(ci.accountKeyIndexes[0]).toBase58(), authority = keys.get(ci.accountKeyIndexes[1]).toBase58()
        if (kind === 0) out.push({ kind: 'create', table, authority, recentSlot: Number(data.readBigUInt64LE(4)) })
        else if (kind === 1) out.push({ kind: 'freeze', table, authority })
        else if (kind === 2) { const n = Number(data.readBigUInt64LE(4)); const addrs = []; for (let i = 0; i < n; i++) addrs.push(new PublicKey(data.subarray(12 + 32 * i, 44 + 32 * i)).toBase58()); out.push({ kind: 'extend', table, authority, addresses: addrs }) }
        else out.push({ kind: `alt:${kind}`, table, authority })
    }
    return out
}
let extendCount = 0
function applyAlt(e) {
    for (const ix of e.alt) {
        const t = altTables.get(ix.table)
        if (ix.kind === 'create') { altTables.set(ix.table, { authority: ix.authority, addresses: [], prev: null }); altApplied.push(`create ${ix.table}`); continue }
        if (!t) { altApplied.push(`${ix.kind} on an unknown table ${ix.table} — skipped`); continue }
        if (ix.kind === 'extend') {
            extendCount++
            if (mode.altDropExtend === extendCount) { altApplied.push(`extend #${extendCount} (${ix.addresses.length}) DROPPED by the liar`); continue }
            t.prev = { authority: t.authority, addresses: [...t.addresses] }
            t.addresses.push(...ix.addresses); altApplied.push(`extend #${extendCount} +${ix.addresses.length} → ${t.addresses.length}`)
        }
        if (ix.kind === 'freeze') {
            if (mode.altDropFreeze) { altApplied.push('freeze DROPPED by the liar (confirmed all the same)'); continue }
            t.prev = { authority: t.authority, addresses: [...t.addresses] }
            t.authority = null; altApplied.push('freeze applied')
            if (mode.altStaleAfterFreeze > 0) mode.altStaleReads = mode.altStaleAfterFreeze
        }
    }
}
const sigOf = (tx) => bs58.encode(tx.signatures[0])

// --- the server ---------------------------------------------------------------------------------------------------------
const SLOT = 466_000_346
const MAX_ACCOUNTS = 10   // a getMultipleAccounts that names more is answered HTTP 403 and "A maximum of 10 accounts is allowed." — the limit of the built-in list's first endpoint, and its answer
const GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const ctx = () => ({ apiVersion: '2.1.0', slot: SLOT })
const log = []
const honestAcc = (pk) => accounts.get(pk) ?? null
function liedTable() {
    let addrs = [...tableAddrs]
    const m = String(mode.tableLie)
    if (m === 'shift') addrs = [addrs[addrs.length - 1], ...addrs.slice(0, -1)]
    else if (m.startsWith('drop:')) addrs = addrs.filter(k => k.toBase58() !== m.slice(5))
    const d = Buffer.alloc(56 + 32 * addrs.length)
    d.writeUInt32LE(1, 0); d.writeBigUInt64LE(0xffffffffffffffffn, 4); d.writeBigUInt64LE(1n, 12); d[20] = 0; d[21] = 0
    if (mode.tableAuthority) { d[21] = 1; put(d, 22, new PublicKey(mode.tableAuthority).toBuffer()) }
    addrs.forEach((a, i) => put(d, 56 + 32 * i, a.toBuffer()))
    return { lamports: 20_000_000, owner: 'AddressLookupTab1e1111111111111111111111111', executable: false, rentEpoch: 0, space: d.length, data: [d.toString('base64'), 'base64'] }
}
function altAccount(t) {
    const authority = mode.altAuthorityLie === 'none' ? null : t.authority
    const d = Buffer.alloc(56 + 32 * t.addresses.length)
    d.writeUInt32LE(1, 0); d.writeBigUInt64LE(0xffffffffffffffffn, 4); d.writeBigUInt64LE(BigInt(SLOT), 12); d[20] = 0
    if (authority) { d[21] = 1; put(d, 22, new PublicKey(authority).toBuffer()) } else d[21] = 0
    t.addresses.forEach((a, i) => put(d, 56 + 32 * i, new PublicKey(a).toBuffer()))
    return { lamports: (d.length + 128) * 5080, owner: 'AddressLookupTab1e1111111111111111111111111', executable: false, rentEpoch: 0, space: d.length, data: [d.toString('base64'), 'base64'] }
}
async function foreignConfig(feeClaimerB58, quote = 'SOL') {   // a stranger's VALID DBC config: the SDK's own PoolConfig layout with another fee_claimer
    const c = zero({ defined: { name: 'PoolConfig' } })
    c.quoteMint = quote === 'SOL' ? WSOL : USDC; c.feeClaimer = new PublicKey(feeClaimerB58); c.leftoverReceiver = new PublicKey('1nc1nerator11111111111111111111111111111111')
    c.poolFees.baseFee = { cliffFeeNumerator: new BN(100_000_000), secondFactor: new BN(9), thirdFactor: new BN(4_550_000), firstFactor: 20, baseFeeMode: 0, padding0: [0, 0, 0, 0, 0] }
    c.collectFeeMode = 0; c.migrationOption = 1; c.activationType = 1; c.tokenDecimal = 6; c.version = 1; c.tokenType = 0
    c.partnerPermanentLockedLiquidityPercentage = 30; c.creatorPermanentLockedLiquidityPercentage = 70; c.migrationFeeOption = 6; c.creatorTradingFeePercentage = 70; c.tokenUpdateAuthority = 1
    c.swapBaseAmount = new BN('799999999999999'); c.migrationQuoteThreshold = new BN(85_000_000_000); c.migrationBaseThreshold = new BN('200000000000001')
    c.migrationSqrtPrice = sqrtEnd('SOL'); c.preMigrationTokenSupply = new BN('1000000000000000'); c.postMigrationTokenSupply = new BN('1000000000000000')
    c.migratedPoolFeeBps = 90; c.poolCreationFee = new BN(50_000_000); c.sqrtStartPrice = sqrtStart('SOL')
    c.curve[0] = { sqrtPrice: sqrtEnd('SOL'), liquidity: new BN('101410000000000000000000000000000') }
    return encodeAccount(coder, 'poolConfig', 'PoolConfig', c)
}
function squadsAccounts() {
    if (!mode.squads) return null
    const sq = mode.squads
    const multisig = createRequire(join(T, 'ops', 'package.json'))('@sqds/multisig')
    const msPda = new PublicKey(sq.multisig)
    const [vault0] = multisig.getVaultPda({ multisigPda: msPda, index: 0 })
    const ms = multisig.accounts.Multisig.fromArgs({
        createKey: SYSTEM, configAuthority: sq.configAuthority ? new PublicKey(sq.configAuthority) : PublicKey.default, threshold: sq.threshold, timeLock: sq.timeLock,
        transactionIndex: sq.transactionIndex ?? 3, staleTransactionIndex: 0, rentCollector: sq.rentCollector === 'none' ? null : vault0, bump: 255,
        members: sq.members.map((m, i) => ({ key: new PublicKey(m), permissions: { mask: sq.masks?.[i] ?? 7 } })),
    })
    const [buf] = ms.serialize()
    return { msPda: msPda.toBase58(), data: buf }
}
let squadsCache = null
let lastSimPayer = null   // the fee payer of the last simulation (/__state)
const squadsNow = () => { if (!mode.squads) return null; if (!squadsCache || squadsCache.key !== JSON.stringify(mode.squads)) squadsCache = { key: JSON.stringify(mode.squads), ...squadsAccounts() }; return squadsCache }
function arnsAccounts() {
    if (!mode.arns) return null
    const a = mode.arns
    const ARNS = new PublicKey('2yCUx5edFvUrkibYaUa2ZXWyx9kuJkS8CwyzsgHPWdZZ'), ANT = new PublicKey('2MWexMHfMhGJwMHv9Qm9YAVCqjUFUJwDJAysW4oCUGk5')
    const h = createHash('sha256').update(a.name.toLowerCase()).digest()
    const ant = new PublicKey(a.ant)
    const out = new Map()
    // the registry record as arns-check.mjs reads it: ANT at 72..104, purchase type at 104 (1 = permabuy), end_timestamp option at 113, undername limit after
    const rec = Buffer.alloc(140); put(rec, 72, ant.toBuffer()); rec[104] = 1; rec[113] = 0; rec.writeUInt16LE(10, 114)
    out.set(pda([Buffer.from('arns_record'), h], ARNS)[0].toBase58(), { lamports: 2_000_000, owner: ARNS.toBase58(), executable: false, rentEpoch: 0, space: rec.length, data: [rec.toString('base64'), 'base64'] })
    // the Core asset (no plugins): key AssetV1, owner, update authority, name, uri, seq none — mpl-core's own serializer. The update
    // authority is the OWNER unless told otherwise: updateAuthority 'pda' = the ANT program's PDA, a base58 = that address
    const [antAuthority] = pda([Buffer.from('ant_authority'), ant.toBuffer()], ANT)
    const ser = createRequire(join(T, 'ops', 'package.json'))('@metaplex-foundation/mpl-core/dist/src/generated/types/assetV1AccountData').getAssetV1AccountDataSerializer()
    const umiPk = (b58) => new PublicKey(b58).toBytes()
    const authorityBytes = a.updateAuthority === 'pda' ? antAuthority.toBytes() : umiPk(a.updateAuthority ?? a.owner)
    const assetBytes = Buffer.from(ser.serialize({ key: 1, owner: umiPk(a.owner), updateAuthority: { __kind: 'Address', fields: [authorityBytes] }, name: a.name, uri: 'https://arweave.net/ant', seq: { __option: 'None' } }))
    out.set(ant.toBase58(), { lamports: 3_000_000, owner: 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d', executable: false, rentEpoch: 0, space: assetBytes.length, data: [assetBytes.toString('base64'), 'base64'] })
    // ant_controllers: count u32 at 40, then the keys from 44
    const ctl = Buffer.alloc(44 + 32 * (a.controllers?.length ?? 0)); ctl.writeUInt32LE(a.controllers?.length ?? 0, 40); (a.controllers ?? []).forEach((c, i) => put(ctl, 44 + 32 * i, new PublicKey(c).toBuffer()))
    if (!a.noControllers) out.set(pda([Buffer.from('ant_controllers'), ant.toBuffer()], ANT)[0].toBase58(), { lamports: 2_000_000, owner: ANT.toBase58(), executable: false, rentEpoch: 0, space: ctl.length, data: [ctl.toString('base64'), 'base64'] })
    // ant_config: disc 8 + mint 32 + name, ticker, logo, description (Borsh strings) + keywords Vec<String> + last_known_owner
    const str = (s) => { const b = Buffer.from(s, 'utf8'); const l = Buffer.alloc(4); l.writeUInt32LE(b.length); return Buffer.concat([l, b]) }
    const kw = Buffer.alloc(4); kw.writeUInt32LE(2); const cfg = Buffer.concat([Buffer.alloc(8), ant.toBuffer(), str('NIPPIN'), str('ANT'), str('https://arweave.net/logo'), str('the launchpad'), kw, str('solana'), str('launchpad'), new PublicKey(a.lastKnownOwner ?? a.owner).toBuffer(), Buffer.alloc(16)])
    if (!a.noConfig) out.set(pda([Buffer.from('ant_config'), ant.toBuffer()], ANT)[0].toBase58(), { lamports: 3_000_000, owner: ANT.toBase58(), executable: false, rentEpoch: 0, space: cfg.length, data: [cfg.toString('base64'), 'base64'] })
    // the "@" record: disc 8 + 32 + undername + target + proto u8 + ttl u32, then — as the live records carry it — priority Some(0)
    // and the record's own owner, an Option<Pubkey>: none, or `recordOwner` (a key that may set this record alone)
    const recOwner = a.recordOwner ? Buffer.concat([Buffer.from([1]), new PublicKey(a.recordOwner).toBuffer()]) : Buffer.from([0])
    const rec2 = Buffer.concat([Buffer.alloc(8), ant.toBuffer(), str('@'), str(a.target), Buffer.from([0]), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(600); return b })(), Buffer.from([1, 0, 0, 0, 0]), recOwner, Buffer.alloc(40)])
    out.set(pda([Buffer.from('ant_record'), ant.toBuffer(), createHash('sha256').update('@').digest()], ANT)[0].toBase58(), { lamports: 2_000_000, owner: ANT.toBase58(), executable: false, rentEpoch: 0, space: rec2.length, data: [rec2.toString('base64'), 'base64'] })
    return out
}
let arnsCache = null
const arnsNow = () => { if (!mode.arns) return null; if (!arnsCache || arnsCache.key !== JSON.stringify(mode.arns)) arnsCache = { key: JSON.stringify(mode.arns), map: arnsAccounts() }; return arnsCache.map }
function acc(pk) {
    if (mode.hide.includes(pk)) return null
    if (hiddenUntil.has(pk) && Date.now() < hiddenUntil.get(pk)) return null
    if (altTables.has(pk)) {
        const t = altTables.get(pk)
        const stale = mode.altStaleReads > 0 && t.prev
        if (mode.altStaleReads > 0) mode.altStaleReads--
        const view = stale ? t.prev : t
        return altAccount(view)
    }
    if (mode.configOwner && pk === CONFIG_SOL.toBase58()) return { ...honestAcc(pk), owner: mode.configOwner }
    if (mode.extra && pk in mode.extra) { const x = mode.extra[pk]; if (!x) return null; const data = Buffer.from(x.data ?? '', 'base64'); return { lamports: x.lamports ?? 0, owner: x.owner ?? SYSTEM.toBase58(), executable: !!x.executable, rentEpoch: 0, space: data.length, data: [data.toString('base64'), 'base64'] } }
    if (mode.program) {
        const id = new PublicKey(mode.program.id), pd = programData(id)
        if (pk === id.toBase58()) { const d = Buffer.alloc(36); d.writeUInt32LE(2, 0); put(d, 4, pd.toBuffer()); return { lamports: 1_141_440, owner: LOADER.toBase58(), executable: true, rentEpoch: 0, space: 36, data: [d.toString('base64'), 'base64'] } }
        if (pk === pd.toBase58()) {
            const so = Buffer.from(mode.program.so, 'base64'), d = Buffer.alloc(45 + so.length + (mode.program.pad ?? 0)); d.writeUInt32LE(3, 0); d.writeBigUInt64LE(BigInt(mode.program.slot ?? 400_000_000), 4)
            if (mode.program.authority) { d[12] = 1; put(d, 13, new PublicKey(mode.program.authority).toBuffer()) }
            put(d, 45, so)
            return { lamports: (d.length + 128) * 5080, owner: LOADER.toBase58(), executable: false, rentEpoch: 0, space: d.length, data: [d.toString('base64'), 'base64'] }
        }
    }
    const sq = squadsNow(); if (sq && pk === sq.msPda) return { lamports: 10_000_000, owner: 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf', executable: false, rentEpoch: 0, space: sq.data.length, data: [sq.data.toString('base64'), 'base64'] }
    const ar = arnsNow(); if (ar && ar.has(pk)) return ar.get(pk)
    // the Stats right after `initialize`: flags 0, clock closed (`statsFresh`); no burn yet, with a seed of `seedPct` per cent of the pump pool's
    // live reserve; both at once, as the run that sends `initialize` reads them back
    if ((mode.statsFresh || mode.seedPct) && pk === stats.toBase58()) {
        const a = honestAcc(pk); const d = Buffer.from(a.data[0], 'base64')
        if (mode.statsFresh) { d[13] = 0; d[14] = 0; put(d, 312, i64(0)) }
        if (mode.seedPct) { d.writeBigUInt64LE(0n, 40); d.writeBigUInt64LE(pumpQuoteEff * BigInt(mode.seedPct) / 100n, 296) }
        return { ...a, data: [d.toString('base64'), 'base64'] }
    }
    // the lies first
    if ((mode.tableLie || mode.tableAuthority) && pk === LOOKUP_TABLE.toBase58()) return liedTable()
    if (mode.feeWalletAccount && pk === FEE_WALLET.toBase58()) { const f = mode.feeWalletAccount; return f === 'absent' ? null : { lamports: f.lamports ?? 1_000_000, owner: f.owner ?? SYSTEM.toBase58(), executable: Boolean(f.executable), rentEpoch: 0, space: f.space ?? 0, data: [Buffer.alloc(f.space ?? 0).toString('base64'), 'base64'] } }
    if (mode.potBalance !== null && pk === pot.toBase58()) return { ...honestAcc(pk), data: [tokenAccount(NIPPIN, vaultAuthority, BigInt(mode.potBalance)).toString('base64'), 'base64'] }
    if (mode.historyMinutes && pk === history.toBase58()) return { ...honestAcc(pk), data: [historyOf(mode.historyMinutes).toString('base64'), 'base64'] }
    if (mode.historyCoverageSeq && pk === history.toBase58()) { const seq = mode.historyCoverageSeq; const c = seq.length > 1 ? seq.shift() : seq[0]; const saved = COVERAGE_LIVE.v; COVERAGE_LIVE.v = c; const d = historyAccount(); COVERAGE_LIVE.v = saved; return { ...honestAcc(pk), data: [d.toString('base64'), 'base64'] } }
    if (mode.positionNftOwner) { const t = tokens.find(t => t.positionNftAccount?.toBase58() === pk); if (t) return { ...honestAcc(pk), data: [tokenAccount(t.positionNftMint, new PublicKey(mode.positionNftOwner), 1n).toString('base64'), 'base64'] } }
    if (mode.historyCoverage !== null && pk === history.toBase58()) { const saved = COVERAGE_LIVE.v; COVERAGE_LIVE.v = mode.historyCoverage; const d = historyAccount(); COVERAGE_LIVE.v = saved; return { ...honestAcc(pk), data: [d.toString('base64'), 'base64'] } }
    return honestAcc(pk)
}
/** `dataSlice`, as a node honours it: a script reads a registry page's head and one of its rows that way. */
function sliced(a, cfg) {
    const s = cfg?.dataSlice
    if (!a || !s || !Array.isArray(a.data)) return a
    return { ...a, data: [Buffer.from(a.data[0], 'base64').subarray(s.offset, s.offset + s.length).toString('base64'), 'base64'] }
}
function answer({ method, params = [] }) {
    switch (method) {
        case 'getHealth': return 'ok'
        case 'getGenesisHash': return mode.genesis ?? GENESIS
        case 'getSlot': return SLOT
        case 'getBlockTime': return now()
        case 'getBlockHeight': {
            if (mode.heightIsSlot && params[0]?.commitment === 'confirmed') { log.push('HEIGHT-IS-SLOT'); return (mode.lastValid ?? SLOT) + 22_000_000 }
            return heightNow()
        }
        case 'getProgramAccounts': return mode.gpa === 'refuse' ? { __error: { code: -32010, message: 'getProgramAccounts is disabled on this endpoint' } } : mode.gpa === 'none' ? [] : [{ pubkey: SYSTEM.toBase58(), account: { lamports: 1, owner: 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf', executable: false, rentEpoch: 0, data: ['', 'base64'] } }]
        case 'getLatestBlockhash': return { context: ctx(), value: { blockhash: mode.freshBlockhash ? bs58.encode(createHash('sha256').update(`bh-${++blockhashCounter}`).digest()) : '9zZQQgQhYBdTu2uN7f1tEuvgXEmhvoo3QwGtmHo3CM9x', lastValidBlockHeight: mode.lastValid ?? SLOT } }
        case 'getAccountInfo': {
            const a = acc(params[0])
            if (a && params[1]?.encoding === 'jsonParsed' && a.owner === LOADER.toBase58()) {
                const d = Buffer.from(a.data[0], 'base64')
                const kind = d.readUInt32LE(0)
                if (kind === 2) return { context: ctx(), value: { ...a, data: { program: 'bpf-upgradeable-loader', space: a.space, parsed: { type: 'program', info: { programData: new PublicKey(d.subarray(4, 36)).toBase58() } } } } }
                if (kind === 3) return { context: ctx(), value: { ...a, data: { program: 'bpf-upgradeable-loader', space: a.space, parsed: { type: 'programData', info: { slot: Number(d.readBigUInt64LE(4)), authority: d[12] === 1 ? new PublicKey(d.subarray(13, 45)).toBase58() : null, data: ['', 'base64'] } } } } }
            }
            return { context: ctx(), value: sliced(a, params[1]) }
        }
        case 'getMultipleAccounts': return { context: ctx(), value: params[0].map(k => sliced(acc(k), params[1])) }
        case 'getSignaturesForAddress': return []
        case 'getSignatureStatuses': return { context: ctx(), value: params[0].map(s => {
            const e = sent.find(x => x.signature === s); if (!e) return null
            e.polls++
            if (e.polls <= mode.pollsBeforeConfirmed) return null
            if (mode.confirm === 'processed') return { slot: SLOT + 1, confirmations: 0, err: null, confirmationStatus: 'processed' }
            if (mode.materializeOnConfirm && mode.hide.length) mode.hide = []
            if (mode.alt && e.alt && !e.altApplied) { e.altApplied = true; applyAlt(e) }
            if (mode.materializeConfigs && e.names.includes('dbc') && !e.cfgDone) { e.cfgDone = true; const mc = mode.materializeConfigs; const keys = decodeTx(e.b64).message.staticAccountKeys.map(k => k.toBase58()); for (const q of ['SOL', 'USDC']) if (mc[q] && keys.includes(mc[q]) && !accounts.has(mc[q])) pendingConfigs.push([mc[q], q]) }
            if (mode.http500AfterConfirm) { mode.http500For = { ...mode.http500For, [mode.http500AfterConfirm]: 1 }; mode.http500AfterConfirm = null }
            if (mode.coverageAdvance && e.names.includes('record') && !e.recorded && mode.historyMinutes) { e.recorded = true; const m = Math.floor(now() / 60); if (!mode.historyMinutes.includes(m)) mode.historyMinutes.push(m) }
            return { slot: SLOT + 1, confirmations: 3, err: mode.confirm === 'fail' ? { InstructionError: [0, mode.confirmErr] } : null, confirmationStatus: 'confirmed' }
        }) }
        case 'getBalance': return { context: ctx(), value: mode.extra && params[0] in mode.extra ? (mode.extra[params[0]]?.lamports ?? 0) : mode.balance ?? acc(params[0])?.lamports ?? 100_000_000_000 }
        case 'getMinimumBalanceForRentExemption': return (params[0] + 128) * 5080
        case 'getEpochInfo': return { absoluteSlot: SLOT, blockHeight: heightNow(), epoch: 1078, slotIndex: 1, slotsInEpoch: 432000, transactionCount: 1 }
        case 'simulateTransaction': {
            let tx; try { tx = decodeTx(params[0]) } catch (e) { return { __error: { code: -32602, message: `invalid transaction: ${e.message}` } } }
            const payer = tx.message.staticAccountKeys[0]
            lastSimPayer = payer.toBase58()
            // a fee payer that holds nothing: a node answers AccountNotFound before any instruction runs
            if (mode.extra && lastSimPayer in mode.extra && !(mode.extra[lastSimPayer]?.lamports > 0)) return { context: ctx(), value: { err: 'AccountNotFound', logs: [], unitsConsumed: 0, accounts: null, returnData: null } }
            const names = nameInstructions(tx)
            const s = mode.sim
            if (s) {
                const at = names.indexOf(s.at)
                if (at >= 0) return { context: ctx(), value: { err: { InstructionError: [at, s.err] }, logs: [`Program log: ${NAME}: ${s.at} fails with ${JSON.stringify(s.err)}`, 'Program failed: custom program error'], unitsConsumed: 0, accounts: null, returnData: null } }
            }
            return { context: ctx(), value: { err: null, logs: [`Program log: ${NAME}: clean (${names.join(',')})`], unitsConsumed: 150_000, accounts: null, returnData: null } }
        }
        case 'sendTransaction': {
            if (mode.sendError) return { __error: mode.sendError }
            let tx; try { tx = decodeTx(params[0]) } catch (e) { return { __error: { code: -32602, message: `invalid transaction: ${e.message}` } } }
            const signature = sigOf(tx)
            const entry = { signature, names: nameInstructions(tx), polls: 0, b64: params[0], options: params[1] ?? null }
            if (mode.alt) entry.alt = altInstructions(tx)
            sent.push(entry)
            if (mode.alt && mode.altApplyOnSend && entry.alt.length) { entry.altApplied = true; applyAlt(entry) }
            return signature
        }
        default: return { __error: { code: -32601, message: `Method not found: ${method}` } }
    }
}
const server = http.createServer((req, res) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, GET, OPTIONS', 'content-type': 'application/json' }
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end() }
    if (req.url === '/__log') { res.writeHead(200, cors); return res.end(JSON.stringify(log)) }
    if (req.url === '/__sent') { res.writeHead(200, cors); return res.end(JSON.stringify(sent)) }
    if (req.url === '/__tokens') { res.writeHead(200, cors); return res.end(JSON.stringify(tokens.map(t => ({ mint: t.mint.toBase58(), pool: t.pool.toBase58(), position: t.position?.toBase58() ?? null, migrated: t.migrated })))) }
    if (req.url === '/__table') { res.writeHead(200, cors); return res.end(JSON.stringify(tableAddrs.map(k => k.toBase58()))) }
    if (req.url === '/__alt') { res.writeHead(200, cors); return res.end(JSON.stringify({ applied: altApplied, tables: Object.fromEntries([...altTables].map(([k, t]) => [k, { authority: t.authority, n: t.addresses.length }])) })) }
    if (req.url === '/__state') { res.writeHead(200, cors); return res.end(JSON.stringify({ refusedMany, lastSimPayer, sent: sent.map(s => s.signature) })) }
    let body = ''
    req.on('data', c => body += c)
    req.on('end', async () => {
        if (req.url === '/__mode') {
            let m; try { m = JSON.parse(body || '{}') } catch { res.writeHead(400, cors); return res.end('{}') }
            if (m.reset) { sent.length = 0; log.length = 0; refusedMany = 0 }
            delete m.reset
            if (m.altReset) { altTables.clear(); altApplied.length = 0; extendCount = 0; delete m.altReset }
            Object.assign(mode, m); modeSetAt = Date.now()
            if (mode.presetConfigs) set(new PublicKey(mode.presetConfigs.SOL), DBC, await configAccount('SOL', new PublicKey(mode.presetConfigs.claimer)), 5_974_080)
            res.writeHead(200, cors); return res.end(JSON.stringify(mode))
        }
        let parsed
        try { parsed = JSON.parse(body) } catch { res.writeHead(400, cors); return res.end('{}') }
        while (pendingConfigs.length) {
            const [addr, q] = pendingConfigs.shift(), mc = mode.materializeConfigs
            set(new PublicKey(addr), DBC, mc.honest ? await configAccount(q, new PublicKey(mc.claimer)) : await foreignConfig(mc.claimer, q), 5_974_080)
            if (mc.hiddenMs > 0) hiddenUntil.set(addr, Date.now() + mc.hiddenMs)
        }
        { const ms = Array.isArray(parsed) ? parsed.map(p => p.method) : [parsed.method]; const hit = ms.find(m => mode.http429For?.[m] > 0); if (hit) { mode.http429For[hit]--; res.writeHead(429, cors); return res.end('{"error":"too many requests"}') } }
        { const ms = Array.isArray(parsed) ? parsed.map(p => p.method) : [parsed.method]; const hit = ms.find(m => mode.http500For?.[m] > 0); if (hit) { mode.http500For[hit]--; res.writeHead(500, cors); return res.end('{"error":"boom"}') } }
        { const methods = Array.isArray(parsed) ? parsed.map(p => p.method) : [parsed.method]; const ms = Math.max(0, ...methods.map(m => mode.delayFor[m] ?? 0)); if (ms > 0) await new Promise(r => setTimeout(r, ms)) }
        {
            const reqs = Array.isArray(parsed) ? parsed : [parsed]; let ms = 0
            for (const r of reqs) { if (r.method === 'getAccountInfo' && mode.stallAddr[r.params?.[0]]) ms = Math.max(ms, mode.stallAddr[r.params[0]]); if (r.method === 'getMultipleAccounts') for (const a of r.params?.[0] ?? []) if (mode.stallAddr[a]) ms = Math.max(ms, mode.stallAddr[a]) }
            if (ms > 0) await new Promise(r => setTimeout(r, ms))
        }
        {
            const big = (Array.isArray(parsed) ? parsed : [parsed]).find(r => r.method === 'getMultipleAccounts' && (r.params?.[0]?.length ?? 0) > MAX_ACCOUNTS)
            if (big) { refusedMany++; res.writeHead(403, cors); return res.end(JSON.stringify({ jsonrpc: '2.0', id: big.id, error: { code: -32602, message: `A maximum of ${MAX_ACCOUNTS} accounts is allowed.` } })) }
        }
        const one = (r) => { const out = answer(r); return out && out.__error ? { jsonrpc: '2.0', id: r.id, error: out.__error } : { jsonrpc: '2.0', id: r.id, result: out } }
        res.writeHead(200, cors)
        res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(one) : one(parsed)))
    })
})
server.keepAliveTimeout = 0
server.listen(port, '127.0.0.1')
