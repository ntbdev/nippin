/**
 * The registry, as the app sees it — program `nippin-registry`, schema 1.
 *
 * Why it exists: `getProgramAccounts` over every DBC pool of our two
 * configs is a call most public RPC endpoints refuse, and one that grows
 * with every launch. The registry is an append-only list of OUR pools
 * that any endpoint serves with plain `getAccountInfo`:
 *
 *   - `RegistryRoot`   `["root"]`                     counters
 *   - `RegistryIndex`  `["index", config]`            the config's current chunk
 *   - `RegistryPage`   `["registry", config, chunk]`  the COLD page: one 88-byte
 *                      row per pool (pool, activation, DAMM position, locked)
 *   - `MeterPage`      `["meter", config, chunk]`     the HOT page: one 24-byte
 *                      row per pool (fee_seen, score, score_unix)
 *   - `EntryMarker`    `["entry", pool]`              where a pool's row is
 *
 * A chunk holds up to 10,000 rows; pages start as an 80-byte header and
 * grow by one row per registration, the registering payer paying the
 * rent (≈ 0.0013 SOL). `open_chunk(n)` creates the next chunk once the
 * current one is full — the app prepends it when `register` would fail
 * with `ChunkFull`; for a chunk that is open already it is a no-op.
 *
 * The score: an exponentially weighted sum of the fee the pool took,
 * half-life 24 hours, in raw quote units; `touch` brings a row to the
 * present and rides in every trade. The app shows `shownScore` — the
 * decayed score plus the fee since the last touch, aged from half the
 * gap — so a token nobody touched still ranks. A migrated pool's
 * counter is the frozen DBC fee plus the DAMM v2 pool's LP fee, so a
 * graduated token keeps its trend; such a touch carries the DAMM pool
 * as a remaining account.
 *
 * `decay` and `applyTouch` mirror the program's integer arithmetic, and
 * `tests/stress6-burn.mts` compares them against the METER table the
 * program's tests print; `shownScore` is the lists' own reading of a row at
 * the moment it is shown, built from the two.
 */
import { Connection, PublicKey, TransactionInstruction } from '@solana/web3.js'
import BN from 'bn.js'
import { connection, QUOTES } from './constants.ts'
import {
    DAMM_V2_PROGRAM, DBC_PROGRAM, SYSTEM_PROGRAM,
    USDC_MINT, WSOL_MINT, RAYDIUM_SOL_VAULT, RAYDIUM_USDC_VAULT, usdcToLamports, tokenAmountOf,
} from './burn.ts'

/** Empty until the registry program is deployed and the address is set. */
export const REGISTRY_PROGRAM = process.env.NEXT_PUBLIC_REGISTRY_PROGRAM ?? ''

/**
 * The DAMM v2 config the DBC migration creates pools under — pinned in
 * both programs at build time (`NIPPIN_DAMM_MIGRATION_CONFIG`); the app
 * must derive the same pool address, or a migrated pool's touch is
 * refused with `WrongDammPool`.
 */
// `||`, not `??`: `.env.local.example` ships the line EMPTY ("set it only to override"),
// and an empty variable is ''.
export const DAMM_MIGRATION_CONFIG = new PublicKey(
    process.env.NEXT_PUBLIC_DAMM_MIGRATION_CONFIG || 'A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck')

// --- Mirrors of the program's constants ---------------------------------------

export const SCHEMA = 1
export const PAGE_CAPACITY = 10_000
export const PAGE_HEADER_LEN = 8 + 72
export const COLD_ENTRY_LEN = 88
export const HOT_ENTRY_LEN = 24
export const MARKER_LEN = 8 + 8
export const ROOT_LEN = 8 + 32
export const INDEX_LEN = 8 + 56
export const KIND_COLD = 0
export const KIND_HOT = 1
export const RAMP_SECONDS = 180
export const HALF_LIFE_SECONDS = 86_400
export const MAX_FEE_DELTA = new BN('1000000000000')

/** DBC `VirtualPool`: the fields the program reads, by offset. */
export const DBC_POOL_LEN = 424
const DBC_POOL_DISCRIMINATOR = Buffer.from([0xd5, 0xe0, 0x05, 0xd1, 0x62, 0x45, 0x77, 0x5c])
export const DBC_CONFIG_OFFSET = 72
export const DBC_BASE_MINT_OFFSET = 136
export const DBC_ACTIVATION_OFFSET = 296
export const DBC_IS_MIGRATED_OFFSET = 305
export const DBC_TRADING_FEE_OFFSET = 336

/** DAMM v2 `Pool` and `Position`: the fields the program reads, by offset. */
const DAMM_POOL_DISCRIMINATOR = Buffer.from([241, 154, 109, 4, 17, 177, 109, 188])
export const DAMM_POOL_TOKEN_A_OFFSET = 168
export const DAMM_POOL_TOKEN_B_OFFSET = 200
export const DAMM_POOL_LP_B_FEE_OFFSET = 584
const DAMM_POOL_MIN_LEN = DAMM_POOL_LP_B_FEE_OFFSET + 16
export const DAMM_POSITION_DISCRIMINATOR = Buffer.from([170, 188, 143, 228, 122, 64, 247, 208])
export const DAMM_POSITION_POOL_OFFSET = 8
export const DAMM_POSITION_NFT_MINT_OFFSET = 40
export const DAMM_POSITION_LOCKED_OFFSET = 184
export const DAMM_POSITION_MIN_LEN = DAMM_POSITION_LOCKED_OFFSET + 16

/**
 * 2^(−i/64) in Q32, i = 0..=64 — the program's table, copied; stress6
 * compares it word for word against the table the program prints.
 */
export const DECAY_Q32: readonly bigint[] = [
    4294967296n, 4248701965n, 4202935003n, 4157661043n, 4112874773n, 4068570940n, 4024744348n, 3981389855n,
    3938502376n, 3896076880n, 3854108391n, 3812591987n, 3771522796n, 3730896002n, 3690706840n, 3650950594n,
    3611622603n, 3572718252n, 3534232978n, 3496162267n, 3458501653n, 3421246719n, 3384393094n, 3347936457n,
    3311872529n, 3276197082n, 3240905930n, 3205994934n, 3171459999n, 3137297074n, 3103502151n, 3070071267n,
    3037000500n, 3004285971n, 2971923842n, 2939910317n, 2908241642n, 2876914102n, 2845924021n, 2815267765n,
    2784941738n, 2754942382n, 2725266179n, 2695909648n, 2666869345n, 2638141863n, 2609723834n, 2581611923n,
    2553802834n, 2526293303n, 2499080105n, 2472160047n, 2445529972n, 2419186755n, 2393127307n, 2367348571n,
    2341847524n, 2316621173n, 2291666561n, 2266980759n, 2242560872n, 2218404036n, 2194507417n, 2170868212n,
    2147483648n,
]

/**
 * Anchor discriminators: sha256("global:<name>")[0..8] for instructions,
 * sha256("account:<Name>")[0..8] for accounts. Computed, not transcribed;
 * stress6 recomputes them.
 */
const IX_INITIALIZE_REGISTRY = Buffer.from([189, 181, 20, 17, 174, 57, 249, 59])
const IX_OPEN_CHUNK = Buffer.from([155, 75, 98, 161, 7, 120, 134, 140])
const IX_REGISTER = Buffer.from([211, 124, 67, 15, 211, 194, 178, 240])
const IX_TOUCH = Buffer.from([80, 157, 106, 220, 181, 72, 101, 81])
const IX_RECORD_POSITION = Buffer.from([121, 236, 13, 250, 155, 214, 140, 173])
export const ROOT_DISCRIMINATOR = Buffer.from([41, 63, 56, 95, 151, 58, 221, 79])
export const INDEX_DISCRIMINATOR = Buffer.from([56, 60, 148, 134, 170, 251, 17, 27])
export const REGISTRY_PAGE_DISCRIMINATOR = Buffer.from([190, 151, 207, 163, 226, 253, 16, 250])
export const METER_PAGE_DISCRIMINATOR = Buffer.from([65, 18, 65, 24, 230, 144, 140, 119])
export const MARKER_DISCRIMINATOR = Buffer.from([88, 182, 74, 135, 253, 146, 202, 54])

/**
 * The program's error codes a trade can run into (offset 7500 = 0x1d4c).
 * DBC's and DAMM's start at 6000, the money program's at 7000, so a code
 * says which program refused.
 */
export const REGISTRY_ERROR_CODES = {
    UnknownConfig: 7500, NotAPool: 7501, WrongPda: 7502, ChunkFull: 7503, ChunkNotNext: 7504,
    ChunkNotFull: 7505, PagesOutOfStep: 7506, NotRegistered: 7507, RowOutOfRange: 7508,
    NotMigrated: 7509, WrongPosition: 7510, PositionNotBetter: 7511, DammPoolMissing: 7512,
    WrongDammPool: 7513,
} as const
type RegistryErrorName = keyof typeof REGISTRY_ERROR_CODES
export function registryErrorName(message: string): RegistryErrorName | null {
    const code = (message.toLowerCase().match(/custom program error: 0x([0-9a-f]+)/) ?? [])[1]
    if (!code) return null
    const n = parseInt(code, 16)
    for (const [name, value] of Object.entries(REGISTRY_ERROR_CODES)) {
        if (n === value) return name as RegistryErrorName
    }
    return null
}

// --- Addresses ----------------------------------------------------------------

/** The registry program's id, or null when none is set. */
export function registryProgram(): PublicKey | null {
    if (!REGISTRY_PROGRAM) return null
    try { return new PublicKey(REGISTRY_PROGRAM) } catch { return null }
}

const u16le = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b }

export function rootAddress(): PublicKey | null {
    const p = registryProgram()
    return p && PublicKey.findProgramAddressSync([Buffer.from('root')], p)[0]
}
export function indexAddress(config: PublicKey): PublicKey | null {
    const p = registryProgram()
    return p && PublicKey.findProgramAddressSync([Buffer.from('index'), config.toBuffer()], p)[0]
}
export function registryPageAddress(config: PublicKey, chunk: number): PublicKey | null {
    const p = registryProgram()
    return p && PublicKey.findProgramAddressSync([Buffer.from('registry'), config.toBuffer(), u16le(chunk)], p)[0]
}
export function meterPageAddress(config: PublicKey, chunk: number): PublicKey | null {
    const p = registryProgram()
    return p && PublicKey.findProgramAddressSync([Buffer.from('meter'), config.toBuffer(), u16le(chunk)], p)[0]
}
export function markerAddress(pool: PublicKey): PublicKey | null {
    const p = registryProgram()
    return p && PublicKey.findProgramAddressSync([Buffer.from('entry'), pool.toBuffer()], p)[0]
}

/**
 * Mirrors `damm_pool_address`: PDA("pool", migration config, max(mints),
 * min(mints)) under DAMM v2 — the pool the migration creates for a token.
 */
export function dammPoolAddress(mintA: PublicKey, mintB: PublicKey): PublicKey {
    const [first, second] = Buffer.compare(mintA.toBuffer(), mintB.toBuffer()) > 0 ? [mintA, mintB] : [mintB, mintA]
    return PublicKey.findProgramAddressSync(
        [Buffer.from('pool'), DAMM_MIGRATION_CONFIG.toBuffer(), first.toBuffer(), second.toBuffer()],
        DAMM_V2_PROGRAM)[0]
}

/** The quote mint of one of our configs; null for a foreign config. */
export function quoteMintOfConfig(config: PublicKey): PublicKey | null {
    if (QUOTES.SOL.config && config.toBase58() === QUOTES.SOL.config) return WSOL_MINT
    if (QUOTES.USDC.config && config.toBase58() === QUOTES.USDC.config) return USDC_MINT
    return null
}
/** Both configured configs. */
export function ourConfigs(): PublicKey[] {
    const out: PublicKey[] = []
    for (const q of [QUOTES.SOL, QUOTES.USDC]) {
        if (!q.config) continue
        try { out.push(new PublicKey(q.config)) } catch { /* unset or malformed: skip */ }
    }
    return out
}

// --- Decoders -----------------------------------------------------------------

type RegistryRoot = { schema: number; bump: number; poolsRegistered: BN; chunksOpened: BN; createdUnix: number }
type RegistryIndex = { schema: number; bump: number; currentChunk: number; total: BN; config: PublicKey; createdUnix: number }
type PageHeader = {
    schema: number; bump: number; kind: number; chunk: number; entrySize: number
    count: number; capacity: number; config: PublicKey; createdUnix: number
}
type ColdEntry = { pool: PublicKey; activationPoint: BN; dammPosition: PublicKey | null; positionLocked: BN }
export type HotEntry = { feeSeen: BN; score: BN; scoreUnix: number }
export type EntryMarker = { index: number; chunk: number; bump: number }

const i64 = (d: Buffer, o: number) => new BN(d.subarray(o, o + 8), 'le').fromTwos(64).toNumber()
const u64 = (d: Buffer, o: number) => new BN(d.subarray(o, o + 8), 'le')

export function decodeRoot(data: Buffer | Uint8Array): RegistryRoot | null {
    const d = Buffer.from(data)
    if (d.length < ROOT_LEN || !d.subarray(0, 8).equals(ROOT_DISCRIMINATOR)) return null
    return { schema: d[8], bump: d[9], poolsRegistered: u64(d, 16), chunksOpened: u64(d, 24), createdUnix: i64(d, 32) }
}

export function decodeIndex(data: Buffer | Uint8Array): RegistryIndex | null {
    const d = Buffer.from(data)
    if (d.length < INDEX_LEN || !d.subarray(0, 8).equals(INDEX_DISCRIMINATOR)) return null
    return {
        schema: d[8], bump: d[9], currentChunk: d.readUInt16LE(14), total: u64(d, 16),
        config: new PublicKey(d.subarray(24, 56)), createdUnix: i64(d, 56),
    }
}

/** The 72-byte header both page kinds share (after the discriminator). */
export function decodePageHeader(data: Buffer | Uint8Array, disc: Buffer): PageHeader | null {
    const d = Buffer.from(data)
    if (d.length < PAGE_HEADER_LEN || !d.subarray(0, 8).equals(disc)) return null
    return {
        schema: d[8], bump: d[9], kind: d[10], chunk: d.readUInt16LE(12), entrySize: d.readUInt16LE(14),
        count: d.readUInt32LE(16), capacity: d.readUInt32LE(20),
        config: new PublicKey(d.subarray(24, 56)), createdUnix: i64(d, 56),
    }
}

/** The cold page: header and the rows it holds (`count` of them, never past the data). */
export function decodeRegistryPage(data: Buffer | Uint8Array): { header: PageHeader; rows: ColdEntry[] } | null {
    const d = Buffer.from(data)
    const header = decodePageHeader(d, REGISTRY_PAGE_DISCRIMINATOR)
    if (!header || header.kind !== KIND_COLD || header.entrySize !== COLD_ENTRY_LEN) return null
    const n = Math.min(header.count, Math.floor((d.length - PAGE_HEADER_LEN) / COLD_ENTRY_LEN))
    const rows: ColdEntry[] = []
    for (let i = 0; i < n; i++) rows.push(coldRowAt(d, PAGE_HEADER_LEN + i * COLD_ENTRY_LEN))
    return { header, rows }
}

/** One cold row, 88 bytes at `o`: pool, activation point, the DAMM position and its locked liquidity (u128). */
function coldRowAt(d: Buffer, o: number): ColdEntry {
    const pos = new PublicKey(d.subarray(o + 40, o + 72))
    const lo = u64(d, o + 72), hi = u64(d, o + 80)
    return {
        pool: new PublicKey(d.subarray(o, o + 32)),
        activationPoint: u64(d, o + 32),
        dammPosition: pos.equals(PublicKey.default) ? null : pos,
        positionLocked: hi.shln(64).add(lo),
    }
}
/** One meter row, 24 bytes at `o`. */
function hotRowAt(d: Buffer, o: number): HotEntry {
    return { feeSeen: u64(d, o), score: u64(d, o + 8), scoreUnix: i64(d, o + 16) }
}

/** The hot page: header and its rows. */
export function decodeMeterPage(data: Buffer | Uint8Array): { header: PageHeader; rows: HotEntry[] } | null {
    const d = Buffer.from(data)
    const header = decodePageHeader(d, METER_PAGE_DISCRIMINATOR)
    if (!header || header.kind !== KIND_HOT || header.entrySize !== HOT_ENTRY_LEN) return null
    const n = Math.min(header.count, Math.floor((d.length - PAGE_HEADER_LEN) / HOT_ENTRY_LEN))
    const rows: HotEntry[] = []
    for (let i = 0; i < n; i++) rows.push(hotRowAt(d, PAGE_HEADER_LEN + i * HOT_ENTRY_LEN))
    return { header, rows }
}

export function decodeMarker(data: Buffer | Uint8Array): EntryMarker | null {
    const d = Buffer.from(data)
    if (d.length < MARKER_LEN || !d.subarray(0, 8).equals(MARKER_DISCRIMINATOR)) return null
    return { index: d.readUInt32LE(8), chunk: d.readUInt16LE(12), bump: d[14] }
}

/**
 * Mirrors `parse_dbc_pool`: the four fields the registry reads off a DBC
 * pool, after the same checks (owner, length, discriminator, one of our
 * configs). Null for anything else.
 */
export type DbcPoolFields = { config: PublicKey; baseMint: PublicKey; activationPoint: BN; tradingFee: BN; migrated: boolean }
export function parseDbcPool(owner: PublicKey, data: Buffer | Uint8Array): DbcPoolFields | null {
    const d = Buffer.from(data)
    if (!owner.equals(DBC_PROGRAM) || d.length !== DBC_POOL_LEN) return null
    if (!d.subarray(0, 8).equals(DBC_POOL_DISCRIMINATOR)) return null
    const config = new PublicKey(d.subarray(DBC_CONFIG_OFFSET, DBC_CONFIG_OFFSET + 32))
    if (!quoteMintOfConfig(config)) return null
    return {
        config,
        baseMint: new PublicKey(d.subarray(DBC_BASE_MINT_OFFSET, DBC_BASE_MINT_OFFSET + 32)),
        activationPoint: u64(d, DBC_ACTIVATION_OFFSET),
        tradingFee: u64(d, DBC_TRADING_FEE_OFFSET),
        migrated: d[DBC_IS_MIGRATED_OFFSET] === 1,
    }
}

/** Mirrors `parse_damm_pool`: `metrics.total_lp_b_fee` clamped to u64, or null. */
export function parseDammPoolFee(owner: PublicKey, data: Buffer | Uint8Array, baseMint: PublicKey, quoteMint: PublicKey): BN | null {
    const d = Buffer.from(data)
    if (!owner.equals(DAMM_V2_PROGRAM) || d.length < DAMM_POOL_MIN_LEN) return null
    if (!d.subarray(0, 8).equals(DAMM_POOL_DISCRIMINATOR)) return null
    if (!d.subarray(DAMM_POOL_TOKEN_A_OFFSET, DAMM_POOL_TOKEN_A_OFFSET + 32).equals(baseMint.toBuffer())) return null
    if (!d.subarray(DAMM_POOL_TOKEN_B_OFFSET, DAMM_POOL_TOKEN_B_OFFSET + 32).equals(quoteMint.toBuffer())) return null
    const fee = new BN(d.subarray(DAMM_POOL_LP_B_FEE_OFFSET, DAMM_POOL_LP_B_FEE_OFFSET + 16), 'le')
    const max = new BN('18446744073709551615')
    return fee.gt(max) ? max : fee
}

/** Mirrors `parse_damm_position`: (pool, nft mint, permanently locked liquidity), or null. */
export function parseDammPosition(owner: PublicKey, data: Buffer | Uint8Array): { pool: PublicKey; nftMint: PublicKey; locked: BN } | null {
    const d = Buffer.from(data)
    if (!owner.equals(DAMM_V2_PROGRAM) || d.length < DAMM_POSITION_MIN_LEN) return null
    if (!d.subarray(0, 8).equals(DAMM_POSITION_DISCRIMINATOR)) return null
    return {
        pool: new PublicKey(d.subarray(DAMM_POSITION_POOL_OFFSET, DAMM_POSITION_POOL_OFFSET + 32)),
        nftMint: new PublicKey(d.subarray(DAMM_POSITION_NFT_MINT_OFFSET, DAMM_POSITION_NFT_MINT_OFFSET + 32)),
        locked: new BN(d.subarray(DAMM_POSITION_LOCKED_OFFSET, DAMM_POSITION_LOCKED_OFFSET + 16), 'le'),
    }
}

// --- The score, mirrored --------------------------------------------------------

const Q32 = 1n << 32n
const U64_MAX_BIG = (1n << 64n) - 1n
const toBig = (x: BN) => BigInt(x.toString())
const toBN = (x: bigint) => new BN(x.toString())
const satAdd = (a: bigint, b: bigint) => { const s = a + b; return s > U64_MAX_BIG ? U64_MAX_BIG : s }
const satSub = (a: bigint, b: bigint) => a > b ? a - b : 0n
const minBig = (a: bigint, b: bigint) => a < b ? a : b

/**
 * Mirrors `decay`: x × 2^(−dt / 24 h) in integers — whole half-lives a
 * shift, the fraction a Q32 factor from the table with linear
 * interpolation. `dt <= 0` leaves x as it is.
 */
export function decayBig(x: bigint, dt: number): bigint {
    if (dt <= 0 || x === 0n) return x
    const k = Math.floor(dt / HALF_LIFE_SECONDS)
    if (k >= 64) return 0n
    const v = x >> BigInt(k)
    const r = BigInt(dt % HALF_LIFE_SECONDS)
    const pos = r * 64n * Q32 / BigInt(HALF_LIFE_SECONDS)
    const i = Number(pos >> 32n)
    const f = pos & 0xffff_ffffn
    const a = DECAY_Q32[i]
    const b = DECAY_Q32[i + 1]
    const factor = a - (((a - b) * f) >> 32n)
    return (v * factor) >> 32n
}
export function decay(x: BN, dt: number): BN {
    return toBN(decayBig(toBig(x), dt))
}

/**
 * Mirrors `apply_touch`, on a copy of the row. Inside the ramp a touch
 * snapshots; so does the first touch after it, whose gap began inside the
 * ramp and carries the ramp's fee.
 */
export function applyTouch(row: HotEntry, now: number, activation: number, fee: BN): HotEntry {
    const rampEnd = activation + RAMP_SECONDS
    if (now < rampEnd) {
        return { feeSeen: fee.clone(), score: row.score.clone(), scoreUnix: now }
    }
    const dt = Math.max(now - row.scoreUnix, 0)
    const delta = row.scoreUnix < rampEnd ? 0n : minBig(satSub(toBig(fee), toBig(row.feeSeen)), toBig(MAX_FEE_DELTA))
    const decayed = decayBig(toBig(row.score), dt)
    const score = satAdd(decayed, decayBig(delta, Math.floor(dt / 2)))
    return { feeSeen: fee.clone(), score: toBN(score), scoreUnix: now }
}

/**
 * What a touch at `now` would store (`apply_touch`), given the
 * pool's live counter — the decayed score plus the fee since the last
 * touch, aged from half the gap; nothing pending inside the ramp or across
 * a gap that began in it.
 */
export function shownScore(row: HotEntry, now: number, activation: number, liveFee: BN): BN {
    const rampEnd = activation + RAMP_SECONDS
    if (now < rampEnd) return row.score.clone()
    const dt = Math.max(now - row.scoreUnix, 0)
    const pending = row.scoreUnix < rampEnd ? 0n : minBig(satSub(toBig(liveFee), toBig(row.feeSeen)), toBig(MAX_FEE_DELTA))
    return toBN(satAdd(decayBig(toBig(row.score), dt), decayBig(pending, Math.floor(dt / 2))))
}

/**
 * The score as the list shows it: SOL (or USDC) of VOLUME per 24 hours.
 * `score × ln 2 ÷ 0.0072` — the score is a half-life-24 h sum of a 0.9%
 * fee of which 80% is "trading fee" (the program's own comment). In the
 * quote's whole units.
 */
export function scoreToVolumePerDay(score: BN, quoteDecimals: number): number {
    return Number(score.toString()) / 10 ** quoteDecimals * Math.LN2 / 0.0072
}

// --- Instructions ---------------------------------------------------------------

type Key = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }
const k = (pubkey: PublicKey, isWritable = false, isSigner = false): Key => ({ pubkey, isSigner, isWritable })

/** Creates the root. Once per deployment, by anyone. Order mirrors `InitializeRegistry`. */
export function initializeRegistryIx(payer: PublicKey): TransactionInstruction | null {
    const p = registryProgram(), root = rootAddress()
    if (!p || !root) return null
    return new TransactionInstruction({
        programId: p,
        keys: [k(payer, true, true), k(root, true), k(SYSTEM_PROGRAM)],
        data: IX_INITIALIZE_REGISTRY,
    })
}

/**
 * Opens chunk `chunk` of `config`: chunk 0 creates the index too; a later
 * chunk needs the previous cold page (full) passed in — for chunk 0 any
 * account may stand there (the program does not read it); the root is
 * passed. Order mirrors `OpenChunk`.
 */
export function openChunkIx(payer: PublicKey, config: PublicKey, chunk: number): TransactionInstruction | null {
    const p = registryProgram(), root = rootAddress(), index = indexAddress(config)
    const reg = registryPageAddress(config, chunk), met = meterPageAddress(config, chunk)
    const prev = chunk === 0 ? root : registryPageAddress(config, chunk - 1)
    if (!p || !root || !index || !reg || !met || !prev) return null
    return new TransactionInstruction({
        programId: p,
        keys: [
            k(payer, true, true), k(root, true), k(config), k(index, true), k(prev),
            k(reg, true), k(met, true), k(SYSTEM_PROGRAM),
        ],
        data: Buffer.concat([IX_OPEN_CHUNK, u16le(chunk)]),
    })
}

/**
 * Registers `pool` in its config's current chunk. Idempotent. The payer
 * pays the rows and the marker. For a MIGRATED pool the DAMM pool
 * follows as the remaining account. Order mirrors `Register`.
 */
export function registerIx(opts: {
    payer: PublicKey
    pool: PublicKey
    config: PublicKey
    chunk: number
    /** The migration's DAMM pool, required when the pool is migrated. */
    dammPool?: PublicKey
}): TransactionInstruction | null {
    const p = registryProgram(), root = rootAddress(), index = indexAddress(opts.config)
    const reg = registryPageAddress(opts.config, opts.chunk), met = meterPageAddress(opts.config, opts.chunk)
    const marker = markerAddress(opts.pool)
    if (!p || !root || !index || !reg || !met || !marker) return null
    return new TransactionInstruction({
        programId: p,
        keys: [
            k(opts.payer, true, true), k(root, true), k(opts.pool), k(index, true),
            k(reg, true), k(met, true), k(marker, true), k(SYSTEM_PROGRAM),
            ...(opts.dammPool ? [k(opts.dammPool)] : []),
        ],
        data: IX_REGISTER,
    })
}

/**
 * Brings `pool`'s meter to the present. No signer; rides after the swap
 * in every trade. For a MIGRATED pool the DAMM pool follows as the
 * remaining account. Order mirrors `Touch`.
 */
export function touchIx(opts: { pool: PublicKey; config: PublicKey; chunk: number; dammPool?: PublicKey }): TransactionInstruction | null {
    const p = registryProgram(), marker = markerAddress(opts.pool), met = meterPageAddress(opts.config, opts.chunk)
    if (!p || !marker || !met) return null
    return new TransactionInstruction({
        programId: p,
        keys: [k(opts.pool), k(marker), k(met, true), ...(opts.dammPool ? [k(opts.dammPool)] : [])],
        data: IX_TOUCH,
    })
}

/**
 * Records a graduated pool's DAMM v2 position (held by the money
 * program's claimer PDA) in its cold row. No signer. Order mirrors
 * `RecordPosition`.
 */
export function recordPositionIx(opts: {
    pool: PublicKey; config: PublicKey; chunk: number; position: PublicKey; positionNftAccount: PublicKey
}): TransactionInstruction | null {
    const p = registryProgram(), marker = markerAddress(opts.pool), reg = registryPageAddress(opts.config, opts.chunk)
    if (!p || !marker || !reg) return null
    return new TransactionInstruction({
        programId: p,
        keys: [k(opts.pool), k(marker), k(reg, true), k(opts.position), k(opts.positionNftAccount)],
        data: IX_RECORD_POSITION,
    })
}

// --- What a trade appends: register or touch, with the chunk and the DAMM pool --

export type PoolRegistration =
    | { kind: 'registered'; marker: EntryMarker }
    | { kind: 'unregistered'; currentChunk: number; chunkFull: boolean }
    | { kind: 'noIndex' }

/** A slice of an account: its first 80 bytes — a page's header (an index, 64 bytes, comes whole). */
const HEAD = { dataSlice: { offset: 0, length: PAGE_HEADER_LEN } }

/**
 * Where `pool` stands in the registry: registered (its marker), or not —
 * then the config's current chunk and whether that chunk is full (so the
 * caller prepends `open_chunk`). `noIndex` when the config was never
 * opened (launch checklist step 8). One `getMultipleAccountsInfo`, and for
 * a pool that is not registered the current page's HEADER — eighty bytes.
 */
export async function poolRegistration(
    pool: PublicKey, config: PublicKey, conn: Connection = connection as Connection,
): Promise<PoolRegistration | null> {
    const marker = markerAddress(pool), index = indexAddress(config)
    if (!marker || !index) return null
    const [m, i] = await conn.getMultipleAccountsInfo([marker, index])
    const mk = m ? decodeMarker(m.data) : null
    if (mk) return { kind: 'registered', marker: mk }
    const idx = i ? decodeIndex(i.data) : null
    if (!idx) return { kind: 'noIndex' }
    const pageAddr = registryPageAddress(config, idx.currentChunk)!
    const page = await conn.getAccountInfo(pageAddr, HEAD)
    const header = page ? decodePageHeader(page.data, REGISTRY_PAGE_DISCRIMINATOR) : null
    return { kind: 'unregistered', currentChunk: idx.currentChunk, chunkFull: !!header && header.count >= header.capacity }
}

/**
 * The instructions a trade of `pool` appends so the registry learns of
 * it: `open_chunk` when the current chunk is full, `register` when the
 * pool is new, `touch` always (a fresh registration already snapshots
 * the fee; the touch after it is a no-op the program accepts). For a
 * migrated pool the derived DAMM pool rides along.
 */
export function registryIxsForTrade(opts: {
    payer: PublicKey
    pool: PublicKey
    fields: DbcPoolFields
    registration: PoolRegistration
}): TransactionInstruction[] {
    const quote = quoteMintOfConfig(opts.fields.config)
    if (!quote) return []
    const dammPool = opts.fields.migrated ? dammPoolAddress(opts.fields.baseMint, quote) : undefined
    const out: TransactionInstruction[] = []
    const r = opts.registration
    if (r.kind === 'noIndex') return []
    let chunk: number
    if (r.kind === 'registered') {
        chunk = r.marker.chunk
    } else {
        chunk = r.currentChunk + (r.chunkFull ? 1 : 0)
        if (r.chunkFull) {
            const open = openChunkIx(opts.payer, opts.fields.config, chunk)
            if (open) out.push(open)
        }
        const reg = registerIx({ payer: opts.payer, pool: opts.pool, config: opts.fields.config, chunk, dammPool })
        if (reg) out.push(reg)
    }
    const touch = touchIx({ pool: opts.pool, config: opts.fields.config, chunk, dammPool })
    if (touch) out.push(touch)
    return out
}

// --- Reading the lists ----------------------------------------------------------
//
// A list reads what it shows.
//
//   "New"        the TAIL of each config's current cold page, as a slice of the account: 88 bytes a row
//                (`newlyLaunched`).
//   "Trending"   every METER page — the stored score of every pool, 24 bytes a row (`allMeterRows`) — and then,
//                exactly, only the candidates those scores name (`lib/catalog.ts`).
//   A cold row never changes once it is written (a pool and its activation point), so a page reads each
//   once, as a slice (`coldRows`).
//
// `registeredPools` and `trending` further down read EVERYTHING. They are the exact reference the tests
// hold the lists against and what the rehearsal reads; no page of the app calls them.

type RegisteredPool = {
    pool: PublicKey
    config: PublicKey
    quoteMint: PublicKey
    chunk: number
    index: number
    activationPoint: number
    dammPosition: PublicKey | null
    positionLocked: BN
    meter: HotEntry | null
}

/**
 * Every page address of a config, chunk 0 up to the index's current
 * chunk. For `registeredPools`, the reference that reads every page
 * whole.
 */
export async function pageAddresses(config: PublicKey, conn: Connection = connection as Connection): Promise<{ chunk: number; registry: PublicKey; meter: PublicKey }[]> {
    const index = indexAddress(config)
    if (!index) return []
    const info = await conn.getAccountInfo(index)
    const idx = info ? decodeIndex(info.data) : null
    if (!idx) return []
    const out = []
    for (let c = 0; c <= idx.currentChunk; c++) {
        out.push({ chunk: c, registry: registryPageAddress(config, c)!, meter: meterPageAddress(config, c)! })
    }
    return out
}

/**
 * All registered pools of a config, cold and hot rows joined. Reads the
 * index, then every page pair. Null when the registry is not set up.
 */
export async function registeredPools(config: PublicKey, conn: Connection = connection as Connection): Promise<RegisteredPool[] | null> {
    const quoteMint = quoteMintOfConfig(config)
    if (!quoteMint) return null
    const pages = await pageAddresses(config, conn)
    if (pages.length === 0) return null
    const infos = await conn.getMultipleAccountsInfo(pages.flatMap(p => [p.registry, p.meter]))
    const out: RegisteredPool[] = []
    pages.forEach((p, i) => {
        const cold = infos[2 * i] ? decodeRegistryPage(infos[2 * i]!.data) : null
        const hot = infos[2 * i + 1] ? decodeMeterPage(infos[2 * i + 1]!.data) : null
        if (!cold) return
        cold.rows.forEach((row, j) => {
            out.push({
                pool: row.pool, config, quoteMint, chunk: p.chunk, index: j,
                activationPoint: row.activationPoint.toNumber(),
                dammPosition: row.dammPosition, positionLocked: row.positionLocked,
                meter: hot?.rows[j] ?? null,
            })
        })
    })
    return out
}

type ConfigPlace = { config: PublicKey; quoteMint: PublicKey; currentChunk: number; total: number }

/** Where each of our configs stands — its current chunk and its row count — from both indexes in ONE read. Empty when the registry is not set up. */
export async function configPlaces(conn: Connection = connection as Connection): Promise<ConfigPlace[]> {
    const configs: { config: PublicKey; quoteMint: PublicKey; index: PublicKey }[] = []
    for (const config of ourConfigs()) {
        const quoteMint = quoteMintOfConfig(config), index = indexAddress(config)
        if (quoteMint && index) configs.push({ config, quoteMint, index })
    }
    if (!configs.length) return []
    const infos = await conn.getMultipleAccountsInfo(configs.map(c => c.index))
    const out: ConfigPlace[] = []
    configs.forEach((c, i) => {
        const idx = infos[i] ? decodeIndex(infos[i]!.data) : null
        if (idx) out.push({ config: c.config, quoteMint: c.quoteMint, currentChunk: idx.currentChunk, total: idx.total.toNumber() })
    })
    return out
}

/**
 * One cold row of a page: 88 bytes of the account and nothing else. Null when the page cannot be read, is not the
 * registry's, or ends before the row does (a node that has the pool's marker and not yet its row).
 */
export async function coldRow(config: PublicKey, chunk: number, index: number, conn: Connection = connection as Connection): Promise<ColdEntry | null> {
    const program = registryProgram(), page = registryPageAddress(config, chunk)
    if (!program || !page) return null
    const info = await conn.getAccountInfo(page, { dataSlice: { offset: PAGE_HEADER_LEN + index * COLD_ENTRY_LEN, length: COLD_ENTRY_LEN } })
    if (!info || !info.owner.equals(program) || info.data.length !== COLD_ENTRY_LEN) return null
    return coldRowAt(Buffer.from(info.data), 0)
}

/**
 * Rows `from` up to `to` (exclusive) of a page pair's cold page — and of its meter page when `withMeter` — each as a
 * slice of the account: 88 (24) bytes a row and nothing else of the page. Null when a page cannot be read.
 *
 * A slice SHORTER than was asked for gives the whole rows that arrived: the caller's count comes from another request
 * — the index, or the meter page — and a node that has not yet seen the newest registration answers one row short. The
 * page's own reader, `decodeRegistryPage`, takes the rows that are there. With the meter beside it, the shorter of the
 * two decides, so no row comes without its pool or without its score.
 */
export async function pageRows(
    config: PublicKey, chunk: number, from: number, to: number, withMeter: boolean, conn: Connection = connection as Connection,
): Promise<{ cold: ColdEntry[]; hot: HotEntry[] | null } | null> {
    if (to <= from) return { cold: [], hot: withMeter ? [] : null }
    const program = registryProgram(), coldPage = registryPageAddress(config, chunk), hotPage = meterPageAddress(config, chunk)
    if (!program || !coldPage || !hotPage) return null
    const n = to - from
    const slice = (entry: number) => ({ dataSlice: { offset: PAGE_HEADER_LEN + from * entry, length: n * entry } })
    const [c, h] = await Promise.all([
        conn.getAccountInfo(coldPage, slice(COLD_ENTRY_LEN)),
        withMeter ? conn.getAccountInfo(hotPage, slice(HOT_ENTRY_LEN)) : Promise.resolve(null),
    ])
    if (!c || !c.owner.equals(program)) return null
    if (withMeter && (!h || !h.owner.equals(program))) return null
    const cd = Buffer.from(c.data), hd = h ? Buffer.from(h.data) : null
    const got = Math.min(n, Math.floor(cd.length / COLD_ENTRY_LEN), hd ? Math.floor(hd.length / HOT_ENTRY_LEN) : n)
    return {
        cold: Array.from({ length: got }, (_, i) => coldRowAt(cd, i * COLD_ENTRY_LEN)),
        hot: hd ? Array.from({ length: got }, (_, i) => hotRowAt(hd, i * HOT_ENTRY_LEN)) : null,
    }
}

/**
 * The newest `limit` pools across both configs, by activation point
 * descending — "New Token". Rows are appended in registration order, so
 * the last rows of the current page are the newest. This reads those
 * rows and no others: both indexes in one read, then the tail of each
 * config's current cold page as a slice (`pageRows`), with the meter's
 * rows beside them when `withMeter`. In chunk 0 the index's total IS the
 * page's row count; in a later chunk the page's header says it, and a
 * page opened a moment ago is filled up from the end of the full one
 * before it.
 */
export async function newlyLaunched(limit: number, conn: Connection = connection as Connection, withMeter = false): Promise<RegisteredPool[]> {
    const places = await configPlaces(conn)
    const out: RegisteredPool[] = []
    const countOf = async (p: ConfigPlace, chunk: number): Promise<number | null> => {
        if (chunk === 0 && p.currentChunk === 0) return p.total
        const info = await conn.getAccountInfo(registryPageAddress(p.config, chunk)!, HEAD)
        const h = info ? decodePageHeader(info.data, REGISTRY_PAGE_DISCRIMINATOR) : null
        return h && h.kind === KIND_COLD && h.entrySize === COLD_ENTRY_LEN ? h.count : null
    }
    await Promise.all(places.map(async p => {
        let wanted = limit
        for (let chunk = p.currentChunk; chunk >= 0 && wanted > 0; chunk--) {
            const count = await countOf(p, chunk)
            if (count === null) return
            const from = Math.max(0, count - wanted)
            const rows = await pageRows(p.config, chunk, from, count, withMeter, conn)
            if (!rows) return
            rows.cold.forEach((row, j) => out.push({
                pool: row.pool, config: p.config, quoteMint: p.quoteMint, chunk, index: from + j,
                activationPoint: row.activationPoint.toNumber(),
                dammPosition: row.dammPosition, positionLocked: row.positionLocked, meter: rows.hot ? rows.hot[j] : null,
            }))
            wanted -= rows.cold.length
        }
    }))
    out.sort((a, b) => b.activationPoint - a.activationPoint)
    return out.slice(0, limit)
}

type MeterRows = { config: PublicKey; quoteMint: PublicKey; chunk: number; rows: HotEntry[] }

/**
 * The stored score of EVERY registered pool — 24 bytes a row, 240 KB for ten thousand — and the accounts `also` names
 * (the lists ask for the SOL/USDC reference here, so it is read once a refresh and arrives with the scores it
 * converts), in as few requests as there can be: the two indexes, the first meter page of each config and `also` go
 * out together — one request, and the whole reading while no config has opened a second chunk (ten thousand
 * tokens); the further pages follow, a hundred a request.
 */
export async function allMeterRows(
    also: PublicKey[] = [], conn: Connection = connection as Connection,
): Promise<{ pages: MeterRows[]; also: ({ data: Uint8Array; owner: PublicKey } | null)[] }> {
    const configs: { config: PublicKey; quoteMint: PublicKey; index: PublicKey }[] = []
    for (const config of ourConfigs()) {
        const quoteMint = quoteMintOfConfig(config), index = indexAddress(config)
        if (quoteMint && index) configs.push({ config, quoteMint, index })
    }
    if (!configs.length) return { pages: [], also: also.map(() => null) }
    const n = configs.length
    const infos = await conn.getMultipleAccountsInfo([...configs.map(c => c.index), ...configs.map(c => meterPageAddress(c.config, 0)!), ...also])
    const pages: MeterRows[] = []
    const places: ConfigPlace[] = []
    configs.forEach((c, i) => {
        const idx = infos[i] ? decodeIndex(infos[i]!.data) : null
        if (!idx) return
        places.push({ config: c.config, quoteMint: c.quoteMint, currentChunk: idx.currentChunk, total: idx.total.toNumber() })
        const hot = infos[n + i] ? decodeMeterPage(infos[n + i]!.data) : null
        if (hot) pages.push({ config: c.config, quoteMint: c.quoteMint, chunk: 0, rows: hot.rows })
    })
    const further = places.flatMap(p => Array.from({ length: p.currentChunk }, (_, k) => ({ place: p, chunk: k + 1, address: meterPageAddress(p.config, k + 1)! })))
    for (let i = 0; i < further.length; i += 100) {
        const part = further.slice(i, i + 100)
        const more = await conn.getMultipleAccountsInfo(part.map(w => w.address))
        part.forEach((w, j) => {
            const hot = more[j] ? decodeMeterPage(more[j]!.data) : null
            if (hot) pages.push({ config: w.place.config, quoteMint: w.place.quoteMint, chunk: w.chunk, rows: hot.rows })
        })
    }
    return { pages, also: infos.slice(2 * n) }
}

/**
 * The exact reference (no page calls it — the lists rank the candidates the
 * stored scores name, `lib/catalog.ts`, and the tests hold them against
 * this). Every registered pool with a meter row, ranked by its shown score
 * at `now`. The LIVE fee counter of each pool is read (a curve pool's
 * trading fee, a migrated pool's DAMM LP fee — the same two counters the
 * program's `touch` reads), so volume that happened outside the app counts
 * from the moment it happened, not from the next app trade; and a USDC
 * config's scores — in USDC's raw units — are converted to lamports at the
 * Raydium reference before the ranking, so a dollar of fee ranks the same
 * under either config. `score` is returned in lamports for every row; the
 * display converts per quote. Graduated tokens stay.
 */
export async function trending(limit: number, now: number, conn: Connection = connection as Connection): Promise<(RegisteredPool & { score: BN })[]> {
    const rows: RegisteredPool[] = []
    for (const config of ourConfigs()) {
        const r = await registeredPools(config, conn)
        if (r) for (const x of r) if (x.meter) rows.push(x)
    }
    if (!rows.length) return []
    // the live fee counters: the DBC pools, then the DAMM pools of the migrated ones
    const liveFee = new Map<string, BN>()
    const chunk = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))
    const migrated: { key: string; damm: PublicKey; quote: PublicKey; base: PublicKey; dbcFee: BN }[] = []
    for (const part of chunk(rows, 100)) {
        const infos = await conn.getMultipleAccountsInfo(part.map(r => r.pool)).catch(() => null)
        if (!infos) break
        infos.forEach((info, i) => {
            const r = part[i]
            const f = info ? parseDbcPool(info.owner, info.data) : null
            if (!f) return
            if (f.migrated) migrated.push({ key: r.pool.toBase58(), damm: dammPoolAddress(f.baseMint, r.quoteMint), quote: r.quoteMint, base: f.baseMint, dbcFee: f.tradingFee })
            else liveFee.set(r.pool.toBase58(), f.tradingFee)
        })
    }
    for (const part of chunk(migrated, 100)) {
        const infos = await conn.getMultipleAccountsInfo(part.map(m => m.damm)).catch(() => null)
        if (!infos) break
        infos.forEach((info, i) => {
            const m = part[i]
            const fee = info ? parseDammPoolFee(info.owner, info.data, m.base, m.quote) : null
            // the program's counter for a migrated pool is the frozen DBC fee PLUS the DAMM LP fee (`fee_with_damm`); the
            // row's fee_seen was written against that sum, so the live counter must be the sum too
            if (fee) liveFee.set(m.key, m.dbcFee.add(fee))
        })
    }
    // the SOL/USDC reference, once, for the USDC config's units
    const hasUsdc = rows.some(r => r.quoteMint.equals(USDC_MINT))
    let ref: { sol: BN; usdc: BN } | null = null
    if (hasUsdc) {
        const [s, u] = await conn.getMultipleAccountsInfo([RAYDIUM_SOL_VAULT, RAYDIUM_USDC_VAULT]).catch(() => [null, null])
        const sol = tokenAmountOf(s), usdc = tokenAmountOf(u)
        if (sol && usdc && !sol.isZero() && !usdc.isZero()) ref = { sol, usdc }
    }
    const all = rows.map(r => {
        const raw = shownScore(r.meter!, now, r.activationPoint, liveFee.get(r.pool.toBase58()) ?? r.meter!.feeSeen)
        const score = r.quoteMint.equals(USDC_MINT) && ref ? usdcToLamports(raw, ref.sol, ref.usdc) : raw
        return { ...r, score }
    })
    all.sort((a, b) => b.score.cmp(a.score))
    return all.slice(0, limit)
}
