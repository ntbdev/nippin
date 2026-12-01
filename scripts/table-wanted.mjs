/**
 * The addresses the launch's lookup table has to hold for the environment of this process: the shared list of
 * lib/lookup.ts (the program ids, the configs and the fee wallet of .env.local) plus pump's fee recipients with
 * their WSOL accounts, which are read from the chain — BOTH of its lists: the eight protocol fee recipients and
 * the eight buyback fee recipients. Every pump trade names one of each, picked at random; a recipient the table does
 * not hold rides in full, with its WSOL account, in every NIPPIN swap that draws it — 62 bytes, for good once the
 * table is frozen.
 *
 * ONE definition for the script that builds the table (create-lookup-table.mjs) and the one that reads it back
 * before the upload (upload-site.mjs).
 *
 * Returns { wanted, seen, recipients, buyback, lookup, burn } — or { error } with a sentence when the chain does not
 * give what the list needs. Imports the app's libraries, so the environment must be loaded before the call.
 */
import { join } from 'path'
import { pathToFileURL } from 'url'

export async function wantedTableAddresses(conn, root) {
    const { PublicKey } = await import('@solana/web3.js')
    const { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } = await import('@solana/spl-token')
    const lookup = await import(pathToFileURL(join(root, 'lib/lookup.ts')).href)
    const burn = await import(pathToFileURL(join(root, 'lib/burn.ts')).href)
    const poolInfo = await conn.getAccountInfo(burn.PUMP_POOL)
    if (!poolInfo) return { error: 'the pump pool is not readable at this RPC' }
    const { PUMP_AMM_SDK, GLOBAL_CONFIG_PDA } = await import('@pump-fun/pump-swap-sdk')
    const pool = PUMP_AMM_SDK.decodePool(poolInfo)
    const gcInfo = await conn.getAccountInfo(GLOBAL_CONFIG_PDA)
    const gc = gcInfo ? PUMP_AMM_SDK.decodeGlobalConfig(gcInfo) : null
    const recipients = (gc?.protocolFeeRecipients ?? []).filter(k => !k.equals(PublicKey.default))
    if (!recipients.length) return { error: 'pump\'s global config has no fee recipients at this RPC — wrong cluster?' }
    const buyback = (gc?.buybackFeeRecipients ?? []).filter(k => !k.equals(PublicKey.default))

    const addresses = lookup.lookupTableAddresses({ coinCreator: pool.coinCreator })
    for (const r of [...recipients, ...buyback]) addresses.push(r, getAssociatedTokenAddressSync(burn.WSOL_MINT, r, true, TOKEN_PROGRAM_ID))
    const seen = new Set()
    const wanted = addresses.filter(k => { const s = k.toBase58(); if (seen.has(s)) return false; seen.add(s); return true })
    return { wanted, seen, recipients, buyback, lookup, burn }
}
