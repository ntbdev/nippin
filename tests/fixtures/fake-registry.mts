/**
 * A registry in memory, for the list reader's tests (tests/catalog.test.mts) and for the builders of a trade
 * (tests/app-transactions.test.mts).
 *
 * N tokens on the two configs: the index of each config, its cold and
 * meter pages (in chunks of `capacity`), the DBC pools — encoded with the
 * DBC SDK's own coder, so the app's decoders read them —, the DAMM v2
 * pools of the graduated ones (the cp-amm coder), star accounts, metadata
 * accounts and the SOL/USDC reference; behind a connection that honours
 * `dataSlice`, refuses more than a hundred accounts in one request as a
 * node does, and COUNTS: requests, accounts and the bytes it hands over.
 *
 * The environment (program ids, config addresses) must be set before this
 * file is imported: it imports lib/.
 */
import { Keypair, PublicKey, type Connection } from '@solana/web3.js'
import BN from 'bn.js'

const reg = await import('../../lib/registry.ts')
const burn = await import('../../lib/burn.ts')
const dbc = await import('../../lib/dbc.ts')
const damm = await import('../../lib/damm.ts')
const { QUOTES } = await import('../../lib/constants.ts')
const { metadataAddress, TOKEN_METADATA_PROGRAM } = await import('../../lib/metadata.ts')

export type FakeToken = {
    quote: 'SOL' | 'USDC'
    pool: PublicKey
    mint: PublicKey
    activation: number
    /** The meter row as stored. */
    feeSeen: BN; score: BN; scoreUnix: number
    /** The DBC pool's trading fee counter as it stands on the chain. */
    fee: BN
    migrated?: boolean
    /** A graduated pool's DAMM LP fee counter. */
    dammFee?: BN
    stars?: { count: number; score: BN; unix: number }
    name?: string; symbol?: string
}

type Account = { owner: PublicKey; data: Buffer }
type Idl = { accounts: { name: string; discriminator: number[] }[]; types: { name: string; type: { kind: string; fields?: { name: string; type: unknown }[]; variants?: { name: string }[] } }[] }
type Program = { idl: Idl; coder: { accounts: { accountLayouts: Map<string, { layout: { encode: (o: unknown, b: Buffer) => number } }> } } }

/** The zero value of an IDL type, so an account can be encoded whole. */
function zeroOf(ty: unknown, types: Idl['types']): unknown {
    if (typeof ty === 'string') return ty === 'bool' ? false : ty === 'pubkey' ? PublicKey.default : ty === 'string' ? '' : ['u8', 'u16', 'u32', 'i8', 'i16', 'i32'].includes(ty) ? 0 : new BN(0)
    const t = ty as { array?: [unknown, number]; vec?: unknown; option?: unknown; defined?: { name: string } }
    if (t.array) return Array.from({ length: t.array[1] }, () => zeroOf(t.array![0], types))
    if (t.vec) return []
    if (t.option) return null
    const def = types.find(x => x.name === t.defined!.name)!
    return def.type.kind === 'struct' ? Object.fromEntries(def.type.fields!.map(f => [f.name, zeroOf(f.type, types)])) : { [def.type.variants![0].name]: {} }
}
function encode(program: Program, name: string, patch: (o: Record<string, any>) => void): Buffer {
    const acc = program.idl.accounts.find(a => a.name === name)!
    const obj = zeroOf({ defined: { name } }, program.idl.types) as Record<string, unknown>
    patch(obj)
    const buf = Buffer.alloc(8192), len = program.coder.accounts.accountLayouts.get(name)!.layout.encode(obj, buf)
    return Buffer.concat([Buffer.from(acc.discriminator), buf.subarray(0, len)])
}

const u64 = (v: BN | number) => new BN(v).toArrayLike(Buffer, 'le', 8)
const i64 = (v: number) => new BN(v).toTwos(64).toArrayLike(Buffer, 'le', 8)
const TOKEN_STARS_DISCRIMINATOR = Buffer.from([189, 249, 128, 28, 25, 75, 23, 214])
/** The sqrt price every fake pool carries unless a test changes the pool: 2^64 × 0.05 — 0.0025 raw quote per raw token. */
const FAKE_SQRT_PRICE = new BN('18446744073709551616').divn(20)

export function fakeToken(i: number, over: Partial<FakeToken> = {}): FakeToken {
    return {
        quote: 'SOL', pool: Keypair.generate().publicKey, mint: Keypair.generate().publicKey,
        activation: 1_700_000_000 + i * 60, feeSeen: new BN(0), score: new BN(0), scoreUnix: 1_700_000_000 + i * 60 + 600, fee: new BN(0),
        ...over,
    }
}

export function fakeRegistry(tokens: FakeToken[], opts: { reference?: { sol: BN; usdc: BN } | null; capacity?: number } = {}) {
    const capacity = opts.capacity ?? reg.PAGE_CAPACITY
    const program = reg.registryProgram()!, burnProgram = burn.burnAddresses()!.program
    const accounts = new Map<string, Account>()
    const set = (k: PublicKey, owner: PublicKey, data: Buffer) => { accounts.set(k.toBase58(), { owner, data }) }

    const dbcProgram = (dbc.client as unknown as { state: { program: Program } }).state.program
    const cpProgram = (damm.cpAmm as unknown as { _program: Program })._program
    // one pool encoded whole; the others are that one with the registry's five fields written over it
    const template = encode(dbcProgram, 'virtualPool', o => { o.poolState.sqrtPrice = FAKE_SQRT_PRICE; o.poolState.quoteReserve = new BN(1_000_000_000) })
    const poolBytes = (t: FakeToken) => {
        const d = Buffer.from(template)
        new PublicKey(QUOTES[t.quote].config).toBuffer().copy(d, reg.DBC_CONFIG_OFFSET)
        t.mint.toBuffer().copy(d, reg.DBC_BASE_MINT_OFFSET)
        u64(t.activation).copy(d, reg.DBC_ACTIVATION_OFFSET)
        d[reg.DBC_IS_MIGRATED_OFFSET] = t.migrated ? 1 : 0
        u64(t.fee).copy(d, reg.DBC_TRADING_FEE_OFFSET)
        return d
    }
    const starBytes = (t: FakeToken) => {
        const d = Buffer.alloc(89)
        TOKEN_STARS_DISCRIMINATOR.copy(d, 0); d[8] = 255; t.mint.toBuffer().copy(d, 9)
        u64(t.stars!.count).copy(d, 41); i64(t.stars!.unix).copy(d, 49); u64(t.stars!.score).copy(d, 57); i64(t.stars!.unix).copy(d, 65)
        return d
    }
    const metaBytes = (t: FakeToken) => {
        const d = Buffer.alloc(679)
        d[0] = 4; t.mint.toBuffer().copy(d, 33)
        const str = (o: number, s: string, w: number) => { d.writeUInt32LE(w, o); Buffer.from(s, 'utf8').subarray(0, w).copy(d, o + 4) }
        str(65, t.name ?? '', 32); str(65 + 36, t.symbol ?? '', 10); str(65 + 36 + 14, '', 200)
        return d
    }
    const tokenAccount = (amount: BN) => { const d = Buffer.alloc(165); u64(amount).copy(d, 64); return d }

    const put = (t: FakeToken) => {
        set(t.pool, burn.DBC_PROGRAM, poolBytes(t))
        if (t.migrated) {
            const quoteMint = QUOTES[t.quote].mint
            const data = encode(cpProgram, 'pool', o => { o.tokenAMint = t.mint; o.tokenBMint = quoteMint; o.sqrtPrice = FAKE_SQRT_PRICE.muln(2); o.metrics.totalLpBFee = t.dammFee ?? new BN(0) })
            set(reg.dammPoolAddress(t.mint, quoteMint), burn.DAMM_V2_PROGRAM, data)
        }
        if (t.stars) set(burn.starAddress(t.mint)!, burnProgram, starBytes(t))
        if (t.name !== undefined) set(metadataAddress(t.mint), TOKEN_METADATA_PROGRAM, metaBytes(t))
    }
    /** The pages and the index of each config, from the tokens as they stand (call again after adding one). */
    const pages = () => {
        for (const key of ['SOL', 'USDC'] as const) {
            const config = new PublicKey(QUOTES[key].config)
            const mine = tokens.filter(t => t.quote === key)
            const chunks = Math.max(1, Math.ceil(mine.length / capacity))
            for (let c = 0; c < chunks; c++) {
                const part = mine.slice(c * capacity, (c + 1) * capacity)
                const header = (disc: Buffer, kind: number, entry: number) => {
                    const h = Buffer.alloc(reg.PAGE_HEADER_LEN)
                    disc.copy(h, 0); h[8] = reg.SCHEMA; h[9] = 255; h[10] = kind; h.writeUInt16LE(c, 12); h.writeUInt16LE(entry, 14)
                    h.writeUInt32LE(part.length, 16); h.writeUInt32LE(capacity, 20); config.toBuffer().copy(h, 24); i64(1_700_000_000).copy(h, 56)
                    return h
                }
                const cold = Buffer.concat([header(reg.REGISTRY_PAGE_DISCRIMINATOR, reg.KIND_COLD, reg.COLD_ENTRY_LEN), ...part.map(t => {
                    const r = Buffer.alloc(reg.COLD_ENTRY_LEN); t.pool.toBuffer().copy(r, 0); u64(t.activation).copy(r, 32); return r
                })])
                const hot = Buffer.concat([header(reg.METER_PAGE_DISCRIMINATOR, reg.KIND_HOT, reg.HOT_ENTRY_LEN), ...part.map(t => {
                    const r = Buffer.alloc(reg.HOT_ENTRY_LEN); u64(t.feeSeen).copy(r, 0); u64(t.score).copy(r, 8); i64(t.scoreUnix).copy(r, 16); return r
                })])
                set(reg.registryPageAddress(config, c)!, program, cold)
                set(reg.meterPageAddress(config, c)!, program, hot)
            }
            const idx = Buffer.alloc(reg.INDEX_LEN)
            reg.INDEX_DISCRIMINATOR.copy(idx, 0); idx[8] = reg.SCHEMA; idx[9] = 255; idx.writeUInt16LE(chunks - 1, 14); u64(mine.length).copy(idx, 16); config.toBuffer().copy(idx, 24); i64(1_700_000_000).copy(idx, 56)
            set(reg.indexAddress(config)!, program, idx)
        }
    }
    tokens.forEach(put)
    pages()
    if (opts.reference !== null) {
        const r = opts.reference ?? { sol: new BN('150000000000000'), usdc: new BN('22500000000000') }   // 150,000 SOL against 22.5M USDC: $150
        set(burn.RAYDIUM_SOL_VAULT, burn.TOKEN_PROGRAM, tokenAccount(r.sol))
        set(burn.RAYDIUM_USDC_VAULT, burn.TOKEN_PROGRAM, tokenAccount(r.usdc))
    }

    const stats = { requests: 0, bytes: 0, log: [] as string[], asked: new Map<string, number>() }
    type Slice = { dataSlice?: { offset: number; length: number } } | undefined
    const hand = (k: PublicKey, cfg: Slice) => {
        const b58 = k.toBase58()
        stats.asked.set(b58, (stats.asked.get(b58) ?? 0) + 1)
        const a = accounts.get(b58)
        if (!a) return null
        const data = cfg?.dataSlice ? a.data.subarray(cfg.dataSlice.offset, cfg.dataSlice.offset + cfg.dataSlice.length) : a.data
        stats.bytes += data.length
        return { owner: a.owner, data: Buffer.from(data), lamports: 1, executable: false }
    }
    const conn = {
        async getMultipleAccountsInfo(keys: PublicKey[], cfg?: Slice) {
            if (keys.length > 100) throw new Error(`${keys.length} accounts in one request: a node takes a hundred`)
            stats.requests++; stats.log.push(`many:${keys.length}${cfg?.dataSlice ? `:slice${cfg.dataSlice.length}` : ''}`)
            return keys.map(k => hand(k, cfg))
        },
        async getAccountInfo(key: PublicKey, cfg?: Slice) {
            stats.requests++; stats.log.push(`one${cfg?.dataSlice ? `:slice${cfg.dataSlice.length}` : ''}`)
            return hand(key, cfg)
        },
    } as unknown as Connection
    return {
        conn, stats, accounts,
        reset: () => { stats.requests = 0; stats.bytes = 0; stats.log = []; stats.asked = new Map() },
        /** Adds a token: its accounts, and the pages written again. */
        add: (t: FakeToken) => { tokens.push(t); put(t); pages() },
    }
}
