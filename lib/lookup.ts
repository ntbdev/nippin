/**
 * The app's address lookup table — one table, created once at launch
 * (`scripts/create-lookup-table.mjs`, ≈ 0.02 SOL of rent), its address in
 * `NEXT_PUBLIC_LOOKUP_TABLE`.
 *
 * Why: a two-hop NIPPIN–USDC swap names 32 distinct accounts and is 1,277
 * bytes as a plain message — over the 1,232-byte limit (measured by
 * simulation: pump's buy alone carries 26 accounts). With the table,
 * every address in it costs one byte instead of thirty-two. Every
 * transaction the app builds uses the table when it can be read; it is
 * never required for a one-hop trade, and the two-hop routes and the
 * stars paid in SOL or USDC say so when it is missing.
 *
 * A CURVE TRADE with all its riders — the fee claim, the recording, the
 * rebate, the registration and the touch — is 1,321 bytes with 32
 * accounts without the table, so the guard leaves the registration and
 * the touch out (size first, last rider first) and a token traded only
 * without the table never reaches the lists. With the table it fits. So
 * the table is part of the launch (the checklist's step 9), not a
 * convenience for the two-hop swaps; and the registry's pages and the
 * DBC pool authority are in it for that reason. The pages of the first
 * `LOOKUP_CHUNKS` chunks of each config go in AHEAD (they are PDAs,
 * derivable before they exist): 10 chunks × 10,000 pools per config,
 * so the table is FROZEN after the fill (`create-lookup-table.mjs`,
 * `--freeze`): no key left that could deactivate it and strip the
 * riders off every trade. Past 100,000 pools of one config a second
 * table is created and the app built with both (`lookupTables()`
 * already returns a list); the frozen one is never touched.
 *
 * What goes in (`lookupTableAddresses()`, the static part — the script
 * adds pump's fee recipients, which it reads from the chain): programs,
 * the burn program's PDAs and vault accounts, the registry's root and
 * indices and the pages of the first `LOOKUP_CHUNKS` chunks, our DBC
 * configs and Meteora's authorities, the pump pool with its accounts,
 * the Raydium pool with its accounts, the three mints, the fee wallet
 * with its USDC and WSOL accounts, and the rewards pot and the
 * instructions sysvar, which every trade's `reward_trade` names. Nothing
 * per token: a pool's own accounts cannot be known in advance.
 *
 * Addresses put into a table are only ever REPLACED by their index: the
 * compiler substitutes an address with its table slot when the two are
 * equal, so a wrong or missing entry costs bytes, never correctness.
 * Until the freeze the table's authority can add addresses (harmless) or
 * deactivate the table (the app then builds without it); it can never
 * change what an index means once written. Frozen, it has no authority
 * at all.
 */
import { PublicKey, SystemProgram, ComputeBudgetProgram, AddressLookupTableAccount } from '@solana/web3.js'
import type { Connection } from '@solana/web3.js'
import { sha256 } from '@noble/hashes/sha2'
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token'
import {
    GLOBAL_CONFIG_PDA, PUMP_AMM_FEE_CONFIG_PDA, PUMP_AMM_EVENT_AUTHORITY_PDA, PUMP_FEE_PROGRAM_ID, GLOBAL_VOLUME_ACCUMULATOR_PDA, PUMP_AMM_PROGRAM_ID,
    coinCreatorVaultAuthorityPda, coinCreatorVaultAtaPda, poolV2Pda,
} from '@pump-fun/pump-swap-sdk'
import { connection } from './constants.ts'
import { secondOpinionAccount } from './rpc.ts'
import {
    burnAddresses, DBC_PROGRAM, DAMM_V2_PROGRAM, dammPoolAuthority, dbcPoolAuthority,
    PUMP_POOL, PUMP_POOL_BASE_ACCOUNT, PUMP_POOL_QUOTE_ACCOUNT, NIPPIN_MINT, WSOL_MINT, USDC_MINT,
    RAYDIUM_SOL_VAULT, RAYDIUM_USDC_VAULT, INSTRUCTIONS_SYSVAR,
} from './burn.ts'
import { registryProgram, rootAddress, indexAddress, registryPageAddress, meterPageAddress, ourConfigs, DAMM_MIGRATION_CONFIG } from './registry.ts'
import { RAYDIUM_AMM_V4, RAYDIUM_SOL_USDC_POOL, RAYDIUM_AUTHORITY } from './raydium.ts'
import { appFeeWallet } from './dbc.ts'

export const LOOKUP_TABLE = process.env.NEXT_PUBLIC_LOOKUP_TABLE ?? ''

/**
 * The frozen table's CONTENT, pinned at build time — the sha256 over its addresses in order
 * (`scripts/create-lookup-table.mjs --check` prints it once the table is frozen). The table never changes after the
 * freeze, so the build can know it: a served copy whose hash is not this one is not the table, whoever served it,
 * and no endpoint — not the primary, not the second — has a say. Empty: the two-endpoint rule below stands as it is.
 */
function lookupTableHash(): string { return (process.env.NEXT_PUBLIC_LOOKUP_TABLE_HASH ?? '').trim().toLowerCase() }
/**
 * sha256, hex, over the addresses' 32 bytes each, in table order — the figure the script prints and the build pins.
 * Computed in JS (`@noble/hashes`, web3.js's own sha256, already in the bundle for PDA derivation), not with
 * `crypto.subtle` — that API exists only in a SECURE CONTEXT. On a plain-http origin that is not localhost (a gateway
 * opened over http, an old WebView) `crypto.subtle` is undefined. The pin decides on every origin; the function stays
 * async for its callers and the tests.
 */
export async function tableHash(addresses: PublicKey[]): Promise<string> {
    return Buffer.from(sha256(Buffer.concat(addresses.map(k => k.toBuffer())))).toString('hex')
}

/** How many chunks per config the table carries ahead (2 pages each): 10 × PAGE_CAPACITY pools before a second table is needed. */
export const LOOKUP_CHUNKS = 10

export function lookupTableAddress(): PublicKey | null {
    if (!LOOKUP_TABLE) return null
    try { return new PublicKey(LOOKUP_TABLE) } catch { return null }
}

/** Meteora's `__event_authority` PDA of a program. */
const eventAuthorityOf = (program: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from('__event_authority')], program)[0]

/**
 * The static addresses the table should hold, deduplicated, in a stable
 * order. `coinCreator` is the pump pool's coin creator (read from the
 * pool by the script); without it the creator-vault pair is left out.
 */
export function lookupTableAddresses(opts: { coinCreator?: PublicKey | null } = {}): PublicKey[] {
    const out: PublicKey[] = [
        // programs
        SystemProgram.programId, ComputeBudgetProgram.programId, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID,
        DBC_PROGRAM, DAMM_V2_PROGRAM, PUMP_AMM_PROGRAM_ID, PUMP_FEE_PROGRAM_ID, RAYDIUM_AMM_V4,
        // mints
        NIPPIN_MINT, WSOL_MINT, USDC_MINT,
        // Meteora
        eventAuthorityOf(DBC_PROGRAM), eventAuthorityOf(DAMM_V2_PROGRAM), dammPoolAuthority(), dbcPoolAuthority(), DAMM_MIGRATION_CONFIG, ...ourConfigs(),
        // pump
        GLOBAL_CONFIG_PDA, PUMP_AMM_FEE_CONFIG_PDA, PUMP_AMM_EVENT_AUTHORITY_PDA, GLOBAL_VOLUME_ACCUMULATOR_PDA,
        PUMP_POOL, PUMP_POOL_BASE_ACCOUNT, PUMP_POOL_QUOTE_ACCOUNT, poolV2Pda(NIPPIN_MINT),
        // Raydium
        RAYDIUM_SOL_USDC_POOL, RAYDIUM_AUTHORITY, RAYDIUM_SOL_VAULT, RAYDIUM_USDC_VAULT,
    ]
    if (opts.coinCreator && !opts.coinCreator.equals(PublicKey.default)) {
        const authority = coinCreatorVaultAuthorityPda(opts.coinCreator)
        out.push(authority, coinCreatorVaultAtaPda(authority, WSOL_MINT, TOKEN_PROGRAM_ID))
    }
    const a = burnAddresses()
    // the pot and the instructions sysvar ride in every trade's reward_trade — without them in the frozen table each
    // costs 32 bytes instead of one on every rebate trade, for ever (measured: 62 bytes a trade)
    if (a) out.push(a.program, a.vaultAuthority, a.claimer, a.eventAuthority, a.stats, a.history, a.vaultNippin, a.vaultQuote, a.vaultUsdc, a.pot, INSTRUCTIONS_SYSVAR)
    const r = registryProgram(), root = rootAddress()
    if (r && root) {
        out.push(r, root, PublicKey.findProgramAddressSync([Buffer.from('__event_authority')], r)[0])
        for (const c of ourConfigs()) {
            const i = indexAddress(c); if (i) out.push(i)
            // the chunks' two pages each, ahead: every trade's register and touch name the current chunk's
            for (let chunk = 0; chunk < LOOKUP_CHUNKS; chunk++) {
                const p = registryPageAddress(c, chunk), m = meterPageAddress(c, chunk)
                if (p) out.push(p)
                if (m) out.push(m)
            }
        }
    }
    const fee = appFeeWallet()
    // the fee wallet, its USDC account (the USDC fee's destination) and its WSOL account (Meteora's referral on every
    // curve and pool trade: 32 bytes a trade without it)
    if (fee) out.push(fee, getAssociatedTokenAddressSync(USDC_MINT, fee, true), getAssociatedTokenAddressSync(WSOL_MINT, fee, true))
    const seen = new Set<string>()
    return out.filter(k => { const s = k.toBase58(); if (seen.has(s)) return false; seen.add(s); return true })
}

/** What the two-hop routes have of their table: none named in this build, a table read, or a table named and not usable right now. */
export type TableState = 'none' | 'ok' | 'unread'
/**
 * Whether the routes that need the table have it right now: 'none' — this build names no table; 'ok' — it was read;
 * 'unread' — it is named and no usable copy came (the read failed, or the copy was not the frozen table). The panels
 * ask on every refresh.
 */
export async function tableState(conn: Connection = connection as Connection): Promise<TableState> {
    if (!lookupTableAddress()) return 'none'
    return (await lookupTables(conn)).length > 0 ? 'ok' : 'unread'
}

let cache: { at: number; tables: Promise<AddressLookupTableAccount[]> } | null = null
const RETRY_MS = 30_000
/** Forget the cached reading (the tests' hook). */
export function forgetLookupTables() { cache = null }

/**
 * The table, read once and kept; an unreadable or deactivated table is
 * `[]` (asked again after half a minute). Never throws: a missing table
 * only costs bytes.
 */
export function lookupTables(conn: Connection = connection as Connection): Promise<AddressLookupTableAccount[]> {
    const address = lookupTableAddress()
    if (!address) return Promise.resolve([])
    if (cache && Date.now() - cache.at < RETRY_MS) return cache.tables
    const tables = conn.getAddressLookupTable(address)
        .then(async r => {
            const t = r.value
            if (!t) return []
            if (t.state.deactivationSlot !== BigInt('0xffffffffffffffff')) return []
            // A pinned hash decides alone — a copy that is not the frozen table is refused whoever served it, a copy that
            // is needs no second opinion (one read fewer, and the second endpoint cannot veto the table)
            const pinned = lookupTableHash()
            if (pinned) {
                if (await tableHash(t.state.addresses) !== pinned) return []
                cache = { at: Number.MAX_SAFE_INTEGER / 2, tables: Promise.resolve([t]) }
                return [t]
            }
            // The message is compiled against THIS copy of the table, and the runtime resolves its indices against the
            // chain's. A primary that serves a permuted copy makes the app emit, for the fee wallet, the index of
            // another of the table's addresses — the fee then lands there (measured: the vault's WSOL account), the
            // rebate's check fails, and the trade may fail whole. The table is frozen, so a second endpoint's copy must
            // list the same addresses in the same order (the fields the runtime resolves indices against; authority and
            // slots are not compared); when it answers and is not, no table is used (bytes, not correctness — the riders
            // that no longer fit are dropped, and the trade's status line names them).
            const other = await secondOpinionAccount(address)
            if (other) {
                let theirs: ReturnType<typeof AddressLookupTableAccount.deserialize> | null = null
                try { theirs = AddressLookupTableAccount.deserialize(other) } catch { theirs = null }   // not a table at all: no opinion
                const same = !theirs || (theirs.addresses.length === t.state.addresses.length && theirs.addresses.every((k, i) => k.equals(t.state.addresses[i])))
                if (!same) return []
            }
            cache = { at: Number.MAX_SAFE_INTEGER / 2, tables: Promise.resolve([t]) }   // good: keep for the session
            return [t]
        })
        .catch(() => [] as AddressLookupTableAccount[])
    cache = { at: Date.now(), tables }
    return tables
}
