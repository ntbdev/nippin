/**
 * APP SECURITY: WHAT A LYING ENDPOINT, SERVICE OR HISTORY CAN MAKE THE APP DO
 *
 * Every section plays an attacker who controls ONE thing the app trusts —
 * the RPC endpoint's answers, the Turbo service, the DAMM pool's signature
 * history, the shape of a token document — and asserts what the app must
 * do regardless.
 *
 *   node tests/run.mjs app-security.test
 */
import BN from 'bn.js'

// No request leaves this file. The app's built-in endpoints are its list here, and a read that goes round the stand-in
// connection of a section — the endpoint that keeps history is asked through a connection of its own — would reach a
// real host: every address is refused at once, as a host that cannot be reached is. A section that needs an answer
// puts its own stand-in in this one's place.
globalThis.fetch = (async (input: RequestInfo | URL) => {
    throw new TypeError(`Failed to fetch (${new URL(String(input instanceof Request ? input.url : input)).host}: this file asks no real host)`)
}) as typeof fetch

process.env.NEXT_PUBLIC_CLUSTER = 'mainnet-beta'
process.env.NEXT_PUBLIC_BURN_PROGRAM ||= '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z'
process.env.NEXT_PUBLIC_REGISTRY_PROGRAM ||= 'AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg'
process.env.NEXT_PUBLIC_CONFIG_SOL ||= '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo'
process.env.NEXT_PUBLIC_CONFIG_USDC ||= '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7'
process.env.NEXT_PUBLIC_APP_FEE_WALLET ||= 'ETBJtqgQhryPyEttzJ7cybYXGGWQ2Rk3tbuC5GvQgz5s'
process.env.NEXT_PUBLIC_LOOKUP_TABLE ||= 'BB2fd5DT4KkihiHBwdFCVwRv9cbnzyiMtRCdTZzknb4q'   // section 9: a table address so the reader has one to read

// web3.js reads nothing of our environment, so it may be imported statically — and its classes then serve as types too
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token'
const bs58 = (await import('bs58')).default
const tx = await import('../lib/tx.ts')
const sendViaWallet = async (...a: Parameters<typeof tx.sendViaWalletDetailed>) => (await tx.sendViaWalletDetailed(...a)).signature
const { connection, QUOTES } = await import('../lib/constants.ts')
const arweave = await import('../lib/arweave.ts')
const { signing } = await import('./fixtures/fake-turbo.mts')
const metadata = await import('../lib/metadata.ts')
const gateways = await import('../lib/gateways.ts')
const damm = await import('../lib/damm.ts')
const registry = await import('../lib/registry.ts')
const burn = await import('../lib/burn.ts')
const dbc = await import('../lib/dbc.ts')
const hand = await import('../lib/handover.ts')
const rpc = await import('../lib/rpc.ts')
const lookup = await import('../lib/lookup.ts')
const { AddressLookupTableAccount } = await import('@solana/web3.js')
const { derivePositionNftAccount } = await import('@meteora-ag/cp-amm-sdk')

type Conn = import('@solana/web3.js').Connection
const line = (c = '-', n = 92) => c.repeat(n)
let failures = 0, checks = 0
const t = (name: string, ok: boolean, note = '') => {
    checks++
    if (!ok) failures++
    console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name.padEnd(78)}${note}`)
}
const BLOCKHASH = { blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N', lastValidBlockHeight: 1_000 }
const pid = new PublicKey('8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z')
const ix = (tag: number, keys: import('@solana/web3.js').PublicKey[] = []) => new TransactionInstruction({ programId: pid, keys: keys.map(k => ({ pubkey: k, isSigner: false, isWritable: false })), data: Buffer.from([tag]) })

console.log(line('='))
console.log('APP SECURITY: WHAT A LYING ENDPOINT, SERVICE OR HISTORY CAN MAKE THE APP DO')
console.log(line('='))

console.log(`\n1. THE SIGNATURE COMES FROM THE SIGNED BYTES, NOT FROM WHAT THE ENDPOINT ANSWERS\n${line()}`)
{
    const payer = Keypair.generate()
    const fake = { getLatestBlockhash: async () => BLOCKHASH, simulateTransaction: async () => ({ value: { err: null, logs: [], unitsConsumed: 1000 } }) } as unknown as Conn
    const built = await tx.buildTx({ payer: payer.publicKey, instructions: [ix(1)], conn: fake })
    const lie = bs58.encode(new Uint8Array(64).fill(3))      // a signature of nothing: the app would poll it for ever
    let sent: Uint8Array | null = null
    const lyingRpc = { ...fake, sendRawTransaction: async (b: Uint8Array) => { sent = b; return lie } } as unknown as Conn
    const legacySign = { publicKey: payer.publicKey, signTransaction: async <T extends VersionedTransaction>(v: T) => { v.sign([payer]); return v } }
    const got = await sendViaWallet(legacySign, built, lyingRpc)
    const truth = bs58.encode(VersionedTransaction.deserialize(sent!).signatures[0])
    t('route 3 (a signer-only wallet): the signature returned is the one IN the bytes that were sent', got === truth, got === lie ? 'the endpoint’s invented signature was believed' : '')
    // the same through Wallet Standard signTransaction (route 2)
    const standardSign = {
        publicKey: payer.publicKey, standard: true,
        wallet: {
            accounts: [{ address: payer.publicKey.toBase58(), chains: ['solana:mainnet'], features: ['solana:signTransaction'] }],
            features: { 'solana:signTransaction': { signTransaction: async (i: { transaction: Uint8Array }) => { const v = VersionedTransaction.deserialize(i.transaction); v.sign([payer]); return [{ signedTransaction: v.serialize() }] } } },
        },
    }
    const got2 = await sendViaWallet(standardSign, built, lyingRpc)
    t('route 2 (Wallet Standard sign-only): likewise', got2 === bs58.encode(VersionedTransaction.deserialize(sent!).signatures[0]))
    // and through Jito: the block engine answers a signature of its own choosing
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input)
        if (!url.includes('jito')) return realFetch(input)
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: lie }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    try {
        const viaJito = await tx.sendViaWalletDetailed(standardSign, built, lyingRpc, { jito: true })
        t('Jito: the route is jito and the signature is still the bytes’ own', viaJito.route === 'jito' && viaJito.signature === bs58.encode(VersionedTransaction.deserialize(sent!).signatures[0]))
    } finally { globalThis.fetch = realFetch }
    const unsigned = await tx.buildTx({ payer: payer.publicKey, instructions: [ix(2)], conn: fake })
    t('a transaction with an empty payer signature cannot yield a signature', (() => { try { tx.signatureOf(unsigned.tx.serialize()); return false } catch { return true } })())
}

console.log(`\n2. A FINAL VERDICT NEEDS A SECOND WITNESS (a lying primary must not cause a second send)\n${line()}`)
{
    const sig = 'x'.repeat(10)
    const fast = { intervalMs: 5, maxSeconds: 1 }
    const says = (answers: (null | { slot: number; err: unknown; confirmationStatus: string })[]) => {
        let i = 0
        return { getSignatureStatuses: async () => ({ value: [answers[Math.min(i++, answers.length - 1)]] }) } as unknown as Conn
    }
    const witness = (answer: null | { slot: number; err: unknown; confirmationStatus: string }) => ({
        isBlockhashValid: async () => ({ value: true }),
        getSignatureStatuses: async () => ({ value: [answer] }),
    }) as unknown as Conn
    const landed = { slot: 7, err: null, confirmationStatus: 'confirmed' }
    const failed = { slot: 7, err: { InstructionError: [1, { Custom: 1 }] }, confirmationStatus: 'confirmed' }
    // the primary lies "failed" (the text then says "reload and try again"); the honest witness saw it land
    let err: unknown = null, out: { slot: number } | null = null
    try { out = await tx.confirmSignature(sig, 1_000, { ...fast, conn: says([failed]), witnesses: [witness(failed), witness(landed)], blockhash: 'B' }) } catch (e) { err = e }
    t('primary "failed", a witness "confirmed, err null": NOT reported as failed (that invites a second buy) — reported as unknown, with no result', err instanceof tx.TxError && err.kind === 'unknown' && out === null, err instanceof tx.TxError ? err.kind : out ? `confirmed at slot ${out.slot}` : '')
    // the primary lies "confirmed" for a transaction that failed on chain
    err = null; out = null
    try { out = await tx.confirmSignature(sig, 1_000, { ...fast, conn: says([landed]), witnesses: [witness(landed), witness(failed)], blockhash: 'B' }) } catch (e) { err = e }
    t('primary "confirmed", a witness "failed": NOT reported as done — reported as unknown', out === null && err instanceof tx.TxError && err.kind === 'unknown', out ? 'the panel would say "Bought."' : err instanceof tx.TxError ? err.kind : '')
    // both agree: the verdict stands, with one extra call at most
    err = null; out = null
    try { out = await tx.confirmSignature(sig, 1_000, { ...fast, conn: says([landed]), witnesses: [witness(landed), witness(landed)], blockhash: 'B' }) } catch (e) { err = e }
    t('both say landed: confirmed', out?.slot === 7)
    err = null
    try { await tx.confirmSignature(sig, 1_000, { ...fast, conn: says([failed]), witnesses: [witness(failed), witness(failed)], blockhash: 'B' }) } catch (e) { err = e }
    t('both say failed: failed, with the code', err instanceof tx.TxError && err.kind === 'failed' && err.code === 1)
    // the witness has not seen it yet: wait, then the verdict when it does
    let n = 0
    const slowWitness = { isBlockhashValid: async () => ({ value: true }), getSignatureStatuses: async () => ({ value: [n++ < 2 ? null : landed] }) } as unknown as Conn
    out = null
    try { out = await tx.confirmSignature(sig, 1_000, { ...fast, conn: says([landed]), witnesses: [witness(landed), slowWitness], blockhash: 'B' }) } catch (e) { err = e }
    t('a witness that has not indexed it yet is asked again; the verdict comes when it has', out?.slot === 7 && n >= 3, `${n} witness polls`)
    // with one endpoint only, its word must suffice (as the guard does)
    out = null
    try { out = await tx.confirmSignature(sig, 1_000, { ...fast, conn: says([landed]), witnesses: [], blockhash: 'B' }) } catch (e) { err = e }
    t('with no second endpoint the one answer must suffice', out?.slot === 7)
}

console.log(`\n3. ONE PAYMENT PER LAUNCH, EVEN WHEN THE CLICK AFTER THE CREDIT LANDED MAKES A NEW UPLOADER\n${line()}`)
{
    let fundStatus: 'pending' | 'confirmed' | 'failed' = 'confirmed'
    let transfers = 0, items = 0, freeRoute = true
    const paidKeys = new Set<string>()
    const credit = new Map<string, number>()       // key → uploads it can still pay
    const fakeTurbo = {
        async upload() {
            if (freeRoute) throw new Error('402 Payment Required: free tier exhausted')
            const k = currentKey!
            if ((credit.get(k) ?? 0) <= 0) throw new Error('402 Payment Required: insufficient balance')
            credit.set(k, credit.get(k)! - 1)
            return { id: 'ITEM' + (++items), winc: '1234' }
        },
        async getTurboCryptoWallets() { return { solana: Keypair.generate().publicKey.toBase58() } },
        async submitFundTransaction(p: { txId: string }) { return { id: p.txId, status: fundStatus, winc: '99999', quantity: '1', owner: 'w', token: 'solana' } },
    }
    signing(fakeTurbo)
    let currentKey: string | null = null
    const factory = { authenticated: (cfg: { privateKey?: string }) => { const k = cfg.privateKey ? Keypair.fromSecretKey(bs58.decode(cfg.privateKey)).publicKey.toBase58() : null; freeRoute = !(k && paidKeys.has(k)); currentKey = k; return fakeTurbo as never } }
    const quote = async () => ({ lamports: 500_000, winc: '1000', perSolWinc: '2000' })
    const wallet = Keypair.generate()
    const signTransaction = async <T,>(x: T): Promise<T> => {
        const tr = x as unknown as Transaction
        const memo = tr.instructions.find(i => i.keys.length === 0)!.data.toString().replace('turboCreditDestinationAddress=', '')
        paidKeys.add(memo); credit.set(memo, 4)     // one payment buys four uploads (the 1.25 buffer)
        tr.sign(wallet); return x
    }
    const payer = { wallet: { publicKey: wallet.publicKey, signTransaction }, rpcUrl: 'http://127.0.0.1:1', plannedBytes: [1000, 2000, 300] }
    const broadcast = new Set<string>()
    const chain = () => ({
        latestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1_000 }),
        sendRaw: async (bytes: Uint8Array) => { transfers++; const sig = bs58.encode(Transaction.from(bytes).signature!); broadcast.add(sig); return sig },
        known: async (id: string) => broadcast.has(id),
    })
    const store = new Map<string, string>()
    ;(globalThis as any).sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } }
    arweave.savePendingTopUp(null)
    const data = new Uint8Array(100)

    // click 1: free refused → pays → credited → the image and the banner upload; then the wallet DECLINES the launch transaction
    const up1 = new arweave.Uploader(payer, { factory, quote, chain, waitMs: 10 })
    const a = await up1.upload(data, 'image/webp'); const b = await up1.upload(data, 'image/webp')
    t('click 1: one transfer, two files on the credit', a.ok && b.ok && transfers === 1, `${transfers} transfer(s)`)
    // click 2: a later click's NEW Uploader (the form makes one per click; it uploads only what changed — here every file is uploaded again, the worst case)
    const up2 = new arweave.Uploader(payer, { factory, quote, chain, waitMs: 10 })
    const c = await up2.upload(data, 'image/webp')
    t('click 2: the first file uploads on the SAME credit — no second wallet prompt, no second transfer', c.ok && transfers === 1, `${transfers} transfer(s) in all`)
    const d = await up2.upload(data, 'image/webp')
    t('click 2: the second file too (the buffer covers it)', d.ok && transfers === 1, `${transfers} transfer(s) in all`)
    // the credit is now spent (4 uploads); the fifth file must pay AFRESH — exactly once, and the old record is gone
    const e = await up2.upload(data, 'application/json')
    const after = arweave.loadPendingTopUp()
    t('when the credit is really spent the app pays once more (a real second payment, not a phantom one)', e.ok && transfers === 2, `${transfers} transfer(s), ${e.ok ? 'uploaded' : e.error}; the record of the new payment ${after ? 'kept' : 'gone'}`)
}

console.log(`\n4. THE MIGRATION IS THE TRANSACTION THAT CREATED THE POOL, NOT WHATEVER NAMED IT FIRST\n${line()}`)
{
    const a = burn.burnAddresses()!
    const pool = Keypair.generate().publicKey
    const dammPool = { address: pool, state: {} as never, aIsBase: true }
    const sigOf = (n: number) => bs58.encode(Buffer.alloc(64, n))
    // one real position of the claimer, created by the migration
    const nftMint = Keypair.generate().publicKey
    const position = Keypair.generate().publicKey
    const nftAccount = derivePositionNftAccount(nftMint)
    const positionData = Buffer.alloc(registry.DAMM_POSITION_MIN_LEN)
    registry.DAMM_POSITION_DISCRIMINATOR.copy(positionData, 0)
    pool.toBuffer().copy(positionData, registry.DAMM_POSITION_POOL_OFFSET)
    nftMint.toBuffer().copy(positionData, registry.DAMM_POSITION_NFT_MINT_OFFSET)
    const nftData = Buffer.alloc(165); a.claimer.toBuffer().copy(nftData, 32)
    const payer = Keypair.generate().publicKey
    // the real migration carries the DBC program's `migration_damm_v2` with the DAMM pool in its fifth slot (virtual_pool, metadata, config, authority, POOL, …)
    const MIGRATE = Buffer.from([156, 169, 230, 103, 53, 228, 80, 64])
    const migrateIx = (poolKey: PublicKey, extra: PublicKey[]) => new TransactionInstruction({
        programId: burn.DBC_PROGRAM,
        keys: [Keypair.generate().publicKey, Keypair.generate().publicKey, Keypair.generate().publicKey, Keypair.generate().publicKey, poolKey, ...extra].map(k => ({ pubkey: k, isSigner: false, isWritable: false })),
        data: Buffer.concat([MIGRATE, Buffer.alloc(4)]),
    })
    const legacyMsg = (ixs: TransactionInstruction[]) => new TransactionMessage({ payerKey: payer, recentBlockhash: BLOCKHASH.blockhash, instructions: ixs }).compileToLegacyMessage()
    const migrationIxs = [migrateIx(pool, [position, nftAccount, nftMint, burn.DAMM_V2_PROGRAM])]
    const junkIxs = (extra: PublicKey[] = []) => [ix(0, [burn.DAMM_V2_PROGRAM, pool, ...extra])]
    // an attacker who knows the trick: the DBC program named too, and a `migration_damm_v2`-shaped instruction with ANOTHER pool in slot 4 (his own, or none)
    const cleverJunkIxs = (extra: PublicKey[] = []) => [migrateIx(Keypair.generate().publicKey, [pool, burn.DAMM_V2_PROGRAM, ...extra])]
    const txOf = (ixs: TransactionInstruction[], poolLamports: [number, number]) => {
        const message = legacyMsg(ixs)
        const all = message.getAccountKeys().keySegments().flat()
        const i = all.findIndex(k => k.equals(pool))
        const pre = all.map(() => 1_000_000), post = all.map(() => 1_000_000)
        pre[i] = poolLamports[0]; post[i] = poolLamports[1]
        return { transaction: { message }, meta: { preBalances: pre, postBalances: post, loadedAddresses: undefined, innerInstructions: [], err: null } }
    }
    const migrationKeys = migrationIxs, junkKeys = junkIxs()
    const conn = connection as unknown as Record<string, unknown>
    const saved = { gs: conn.getSignaturesForAddress, gt: conn.getTransaction, gm: conn.getMultipleAccountsInfo, ga: conn.getAccountInfo, fp: (damm.cpAmm as unknown as Record<string, unknown>).fetchPositionState }
    let current: { sigs: { signature: string; err: unknown; slot?: number; blockTime?: number | null }[]; txs: Record<string, unknown> }
    let fetched: string[] = []
    conn.getSignaturesForAddress = async (_addr: PublicKey, o: { before?: string }) => { const i = o.before ? current.sigs.findIndex(s => s.signature === o.before) + 1 : 0; return current.sigs.slice(i) }
    conn.getTransaction = async (sig: string) => { fetched.push(sig); return current.txs[sig] ?? null }
    conn.getMultipleAccountsInfo = async (keys: PublicKey[]) => keys.map(k => k.equals(position) ? { owner: burn.DAMM_V2_PROGRAM, data: positionData } : null)
    conn.getAccountInfo = async (k: PublicKey) => k.equals(nftAccount) ? { data: nftData } : null
    ;(damm.cpAmm as unknown as Record<string, unknown>).fetchPositionState = async (k: PublicKey) => ({ pool, nftMint, position: k })
    try {
        // the honest case: trade, trade, migration (newest first)
        current = { sigs: [{ signature: sigOf(3), err: null }, { signature: sigOf(2), err: null }, { signature: sigOf(1), err: null }], txs: { [sigOf(1)]: txOf(migrationKeys, [0, 5_000_000]), [sigOf(2)]: txOf(junkKeys, [0, 0]), [sigOf(3)]: txOf(junkKeys, [0, 0]) } }
        fetched = []
        const honest = await damm.positionsFromMigration(dammPool, a.claimer)
        t('the honest history: the claimer’s position is found in the migration', honest.length === 1 && honest[0].position.equals(position), `${fetched.length} transaction(s) read`)
        // a FAILED transaction that named the pool before the migration (a migrator’s failed attempt, or an attacker’s 5,000-lamport transaction)
        current = { sigs: [{ signature: sigOf(3), err: null }, { signature: sigOf(1), err: null }, { signature: sigOf(9), err: { InstructionError: [0, 'Custom'] } }], txs: { [sigOf(1)]: txOf(migrationKeys, [0, 5_000_000]), [sigOf(3)]: txOf(junkKeys, [0, 0]) } }
        fetched = []
        const withFailed = await damm.positionsFromMigration(dammPool, a.claimer)
        t('an older FAILED transaction does not blind the lookup', withFailed.length === 1 && withFailed[0].position.equals(position), withFailed.length ? '' : 'nothing found: the LP claim would never ride for this token')
        // a SUCCESSFUL junk transaction naming the derived pool address before the migration (anyone can: the address is derivable from the mint)
        current = { sigs: [{ signature: sigOf(3), err: null }, { signature: sigOf(1), err: null }, { signature: sigOf(8), err: null }], txs: { [sigOf(8)]: txOf(junkKeys, [0, 0]), [sigOf(1)]: txOf(migrationKeys, [0, 5_000_000]), [sigOf(3)]: txOf(junkKeys, [0, 0]) } }
        fetched = []
        const withJunk = await damm.positionsFromMigration(dammPool, a.claimer)
        t('an older junk transaction that did NOT create the pool is skipped; the creating one is parsed', withJunk.length === 1 && withJunk[0].position.equals(position), withJunk.length ? `${fetched.length} transaction(s) read` : 'nothing found')
        // the attacker’s junk transaction names positions HE created with owner = the claimer, after the migration: thirty of them
        const junkPositions = Array.from({ length: 30 }, () => Keypair.generate().publicKey)
        const junkMints = junkPositions.map(() => Keypair.generate().publicKey)
        const junkNfts = junkMints.map(m => derivePositionNftAccount(m))
        const junkData = junkPositions.map((_, i) => { const d = Buffer.alloc(registry.DAMM_POSITION_MIN_LEN); registry.DAMM_POSITION_DISCRIMINATOR.copy(d, 0); pool.toBuffer().copy(d, registry.DAMM_POSITION_POOL_OFFSET); junkMints[i].toBuffer().copy(d, registry.DAMM_POSITION_NFT_MINT_OFFSET); return d })
        conn.getMultipleAccountsInfo = async (keys: PublicKey[]) => keys.map(k => { const j = junkPositions.findIndex(p => p.equals(k)); return j >= 0 ? { owner: burn.DAMM_V2_PROGRAM, data: junkData[j] } : k.equals(position) ? { owner: burn.DAMM_V2_PROGRAM, data: positionData } : null })
        conn.getAccountInfo = async (k: PublicKey) => (k.equals(nftAccount) || junkNfts.some(n => n.equals(k))) ? { data: nftData } : null
        ;(damm.cpAmm as unknown as Record<string, unknown>).fetchPositionState = async (k: PublicKey) => ({ pool, nftMint: junkMints[junkPositions.findIndex(p => p.equals(k))] ?? nftMint, position: k })
        const poisonKeys = junkIxs(junkPositions)
        current = { sigs: [{ signature: sigOf(1), err: null }, { signature: sigOf(8), err: null }], txs: { [sigOf(8)]: txOf(poisonKeys, [0, 0]), [sigOf(1)]: txOf(migrationKeys, [0, 5_000_000]) } }
        const poisoned = await damm.positionsFromMigration(dammPool, a.claimer)
        t('thirty gifted positions named by the junk transaction do not reach the rider list', poisoned.length === 1 && poisoned[0].position.equals(position), `${poisoned.length} position(s) → ${poisoned.length} LP-claim rider(s) on every trade`)
        // the attacker funds the derived address beforehand (0 → 1,000 lamports) and names the DBC program: a balance rule would take his transaction for the creation
        current = { sigs: [{ signature: sigOf(1), err: null }, { signature: sigOf(7), err: null }], txs: { [sigOf(7)]: txOf(cleverJunkIxs(junkPositions), [0, 1_000]), [sigOf(1)]: txOf(migrationKeys, [1_000, 5_000_000]) } }
        const funded = await damm.positionsFromMigration(dammPool, a.claimer)
        t('a junk transaction that FUNDS the address and names the DBC program is still not the migration; the pre-funded real one is', funded.length === 1 && funded[0].position.equals(position), `${funded.length} position(s)`)
        // FORTY-FIVE successful junk transactions naming the address a day BEFORE the token graduates — more than the lookup reads — then
        // the migration, then three trades of the pool. The pool itself says when it was created: its activation point.
        conn.getMultipleAccountsInfo = async (keys: PublicKey[]) => keys.map(k => k.equals(position) ? { owner: burn.DAMM_V2_PROGRAM, data: positionData } : null)
        conn.getAccountInfo = async (k: PublicKey) => k.equals(nftAccount) ? { data: nftData } : null
        ;(damm.cpAmm as unknown as Record<string, unknown>).fetchPositionState = async (k: PublicKey) => ({ pool, nftMint, position: k })
        const DAY_BEFORE = 1_790_000_000, CREATED = DAY_BEFORE + 86_400, CREATED_SLOT = 400_000_000
        const planted = Array.from({ length: 45 }, (_, i) => ({ signature: sigOf(100 + i), err: null, slot: CREATED_SLOT - 216_000 + i, blockTime: DAY_BEFORE + i }))
        const migrated = { signature: sigOf(1), err: null, slot: CREATED_SLOT, blockTime: CREATED - 1 }                 // a second before the pool's own figure, as measured on mainnet
        const tradesAfter = [2, 3, 4].map(n => ({ signature: sigOf(n), err: null, slot: CREATED_SLOT + n, blockTime: CREATED + n }))
        const txs = Object.fromEntries([...planted, ...tradesAfter].map(r => [r.signature, txOf(junkKeys, [0, 0])]).concat([[migrated.signature, txOf(migrationKeys, [0, 5_000_000])]]))
        const newestFirst = <T,>(rows: T[]) => [...rows].reverse()
        current = { sigs: newestFirst([...planted, migrated, ...tradesAfter]), txs }
        const poolAt = (state: object) => ({ address: pool, state: state as never, aIsBase: true })
        fetched = []
        const blind = await damm.positionsFromMigration(dammPool, a.claimer)
        t('read oldest first, forty-five rows planted before the graduation are all the lookup reads: forty of them, and the migration is not among them', blind.length === 0 && fetched.length === 40 && !fetched.includes(migrated.signature), `${fetched.length} read, ${blind.length} position(s)`)
        fetched = []
        const bySecond = await damm.positionsFromMigration(poolAt({ activationType: 1, activationPoint: new BN(CREATED) }), a.claimer)
        t('the pool says the SECOND it was created in: the transaction nearest that second is read first — the migration, in one read', bySecond.length === 1 && bySecond[0].position.equals(position) && fetched.join() === migrated.signature, `${fetched.length} read`)
        fetched = []
        const bySlot = await damm.positionsFromMigration(poolAt({ activationType: 0, activationPoint: new BN(CREATED_SLOT) }), a.claimer)
        t('a pool that counts in SLOTS: the transaction nearest that slot is read first', bySlot.length === 1 && bySlot[0].position.equals(position) && fetched.join() === migrated.signature, `${fetched.length} read`)
        // two transactions of the very second: the older one first (a pool is created before it is traded)
        current = { sigs: newestFirst([...planted, { ...migrated, blockTime: CREATED }, { ...tradesAfter[0], blockTime: CREATED }, tradesAfter[1]]), txs }
        fetched = []
        const sameSecond = await damm.positionsFromMigration(poolAt({ activationType: 1, activationPoint: new BN(CREATED) }), a.claimer)
        t('of two transactions equally near, the older is read first', sameSecond.length === 1 && fetched.join() === migrated.signature, `${fetched.length} read`)
        // rows that carry no time stand behind every row that does; an activation type the app does not know leaves the order as it was
        current = { sigs: newestFirst([...planted.map(r => ({ ...r, blockTime: null as number | null })), migrated, ...tradesAfter]), txs }
        fetched = []
        const untimed = await damm.positionsFromMigration(poolAt({ activationType: 1, activationPoint: new BN(CREATED) }), a.claimer)
        t('a row without a time is read after every row that has one', untimed.length === 1 && fetched.join() === migrated.signature, `${fetched.length} read`)
        current = { sigs: newestFirst([...planted.slice(0, 5), migrated, ...tradesAfter]), txs }
        fetched = []
        const unknownType = await damm.positionsFromMigration(poolAt({ activationType: 7, activationPoint: new BN(CREATED) }), a.claimer)
        t('an activation type the app does not know: oldest first, as without the pool\'s word', unknownType.length === 1 && fetched.length === 6 && fetched[0] === planted[0].signature && fetched[5] === migrated.signature, `${fetched.length} read`)
    } finally {
        conn.getSignaturesForAddress = saved.gs; conn.getTransaction = saved.gt; conn.getMultipleAccountsInfo = saved.gm; conn.getAccountInfo = saved.ga
        ;(damm.cpAmm as unknown as Record<string, unknown>).fetchPositionState = saved.fp
    }
}

console.log(`\n5. OPTIONAL RIDERS NEVER BLOCK THE TRADE, HOWEVER MANY THERE ARE\n${line()}`)
{
    const payer = Keypair.generate().publicKey
    const fake = { getLatestBlockhash: async () => BLOCKHASH, simulateTransaction: async () => ({ value: { err: null, logs: [], unitsConsumed: 9_000 } }) } as unknown as Conn
    // a trade of 900 bytes plus twelve riders of ~80 bytes each: four would fit, eight must go
    const trade = Array.from({ length: 13 }, (_, i) => new TransactionInstruction({ programId: pid, keys: [{ pubkey: Keypair.generate().publicKey, isSigner: false, isWritable: false }], data: Buffer.alloc(28, i) }))
    const riders = Array.from({ length: 12 }, (_, i) => new TransactionInstruction({ programId: pid, keys: [{ pubkey: Keypair.generate().publicKey, isSigner: false, isWritable: false }], data: Buffer.alloc(40, 100 + i) }))
    const optional = riders.map((_, i) => ({ index: trade.length + i, kind: 'lpClaim' as const }))
    let err: unknown = null, built: import('../lib/tx.ts').BuiltTx | null = null
    try { built = await tx.buildTx({ payer, instructions: [...trade, ...riders], optional, conn: fake }) } catch (e) { err = e }
    t('twelve riders over the limit: the trade is built with as many as fit, never refused', built !== null && built.size <= 1232 && built.instructions.length >= trade.length, built ? `${built.size} bytes, ${built.stripped.length} stripped` : err instanceof tx.TxError ? `${err.kind}: ${err.message}` : String(err))
    t('… and what was sent did simulate clean (the compute limit comes from a simulation, not the floor)', built !== null && built.unitsConsumed === 9_000)
    // the other half of the invariant: a loop that ends without a clean simulation must not hand back a transaction
    let n = 0
    const neverClean = { getLatestBlockhash: async () => BLOCKHASH, simulateTransaction: async () => { n++; return { value: { err: { InstructionError: [1, { Custom: 1 }] }, logs: [], unitsConsumed: 0 } } } } as unknown as Conn
    err = null; built = null
    const many = Array.from({ length: 8 }, (_, i) => ix(i))
    try { built = await tx.buildTx({ payer, instructions: many, optional: many.map((_, i) => ({ index: i, kind: 'record' as const })), conn: neverClean }) } catch (e) { err = e }
    t('a transaction that never simulates clean is refused, not sent with a guessed limit', built === null && err instanceof tx.TxError, built ? `built with ${built.unitsConsumed} CU?!` : `${(err as Error).message.slice(0, 60)} after ${n} simulations`)
}

// ---------------------------------------------------------------------------------------
// 6. PROPERTIES THAT HOLD — pinned so a later change cannot loosen them unnoticed
// ---------------------------------------------------------------------------------------
console.log(`\n6. PROPERTIES THAT HOLD\n${line()}`)
{
    // 6a. a token document's URI or image can send a visitor only to OUR gateways, whatever it says
    const exact = new Set([gateways.INSTANT_GATEWAY, gateways.GATEWAY, ...gateways.OTHER_GATEWAYS, ...gateways.IPFS_GATEWAYS.map(g => g.replace(/\/ipfs\/$/, ''))].map(g => new URL(g).host))
    const arweaveHosts = [gateways.INSTANT_GATEWAY, gateways.GATEWAY, ...gateways.OTHER_GATEWAYS].map(g => new URL(g).host)
    const ipfsHosts = gateways.IPFS_SUBDOMAIN_GATEWAYS.map(g => 'ipfs.' + new URL(g).host)
    const ours = { has: (host: string) => exact.has(host) || arweaveHosts.some(g => host.endsWith('.' + g) && /^[a-z2-7]{52}$/.test(host.slice(0, -g.length - 1))) || ipfsHosts.some(g => host.endsWith('.' + g) && /^b[a-z2-7]{58}$/.test(host.slice(0, -g.length - 1))) }
    const id43 = 'A'.repeat(43)
    const hostile = [
        'https://px.attacker.example/a.png', 'https://arweave.net.attacker.example/' + id43, 'https://attacker.example/' + id43 + '/x',
        'https://attacker.example/ipfs/QmX/../../../etc', 'ipfs://QmX/..\\..\\attacker.example', 'https://ipfs.io.attacker.example/ipfs/QmX',
        'https://attacker.example@arweave.net/' + id43, 'https://arweave.net/' + id43 + '?r=attacker.example', 'https://arweave.net/' + id43 + '#x',
        'https://arweave.net/' + id43 + '/', 'ar://' + id43, 'ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/a.png',
        'https://cloudflare-ipfs.com/ipfs/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG', 'javascript:alert(1)', 'http://arweave.net/' + id43,
        'https://arweave.net/' + id43.slice(0, 42), 'https://arweave.net/' + id43 + 'B', 'https://[::1]/' + id43, 'https://127.0.0.1/' + id43,
        'https://arweave.net/%2e%2e/' + id43, 'ipfs://../../' + id43, 'ipfs://QmX%2F%2E%2E%2F%2E%2E%2Fattacker',
    ]
    let leaks: string[] = []
    for (const u of hostile) {
        const { urls } = metadata.documentSources(u)
        for (const x of urls) { try { if (!ours.has(new URL(x).host)) leaks.push(`${u} → ${x}`) } catch { leaks.push(`${u} → ${x} (unparsable)`) } }
        const img = metadata.parseMeta({ image: u, nippin: { banner: u } }, u)
        for (const x of [img.image, img.banner].filter(Boolean)) { try { if (!ours.has(new URL(x).host)) leaks.push(`image ${u} → ${x}`) } catch { leaks.push(`image ${u} → ${x} (unparsable)`) } }
    }
    t('no hostile URI or image field yields a URL on a host other than our gateways', leaks.length === 0, leaks[0] ?? `${hostile.length} inputs`)
    const normal = metadata.documentSources('https://arweave.net/' + id43)
    t('… and the plain Arweave form still resolves through every gateway of ours, the instant one first', normal.urls.length >= 2 && new URL(normal.urls[0]).host.endsWith('.' + new URL(gateways.INSTANT_GATEWAY).host) && normal.urls.includes(`${gateways.GATEWAY}/${id43}`))

    // 6b. a document whose body is bigger than its header admits is refused
    const big = 'x'.repeat(metadata.MAX_DOCUMENT_BYTES + 1)
    const lying = new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(big.slice(0, 1000))); c.enqueue(new TextEncoder().encode(big.slice(1000))); c.close() } }), { headers: { 'content-length': '100' } })
    t('a body over the cap is refused even when content-length says 100', (await metadata.readCapped(lying, metadata.MAX_DOCUMENT_BYTES)) === null)
    const honest = new Response('{"name":"x"}', { headers: { 'content-length': '12' } })
    t('… and an honest small body is read', (await metadata.readCapped(honest, metadata.MAX_DOCUMENT_BYTES)) === '{"name":"x"}')

    // 6c. the top-up record names the signature computed from the wallet's bytes, not what the endpoint answers
    const wallet = Keypair.generate()
    const store = new Map<string, string>()
    ;(globalThis as any).sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } }
    arweave.savePendingTopUp(null)
    let realSig = ''
    const fakeTurbo = { async upload() { throw new Error('402 Payment Required') }, async getTurboCryptoWallets() { return { solana: Keypair.generate().publicKey.toBase58() } }, async submitFundTransaction(p: { txId: string }) { return { id: p.txId, status: 'pending', winc: '0', quantity: '1', owner: 'w', token: 'solana' } } }
    const up = new arweave.Uploader({ wallet: { publicKey: wallet.publicKey, signTransaction: async <T,>(x: T) => { (x as unknown as Transaction).sign(wallet); return x } }, rpcUrl: 'http://127.0.0.1:1', plannedBytes: [10] },
        { factory: { authenticated: () => fakeTurbo as never }, quote: async () => ({ lamports: 1000, winc: '1', perSolWinc: '2' }), waitMs: 10,
            chain: () => ({ latestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1 }), sendRaw: async (b: Uint8Array) => { realSig = bs58.encode(Transaction.from(b).signature!); return bs58.encode(Buffer.alloc(64, 5)) }, known: async () => false }) })
    await up.upload(new Uint8Array(10), 'image/webp')
    const rec = arweave.loadPendingTopUp()
    t('the remembered top-up id is the wallet’s signature, whatever the endpoint answered', rec !== null && rec.txId === realSig && rec.txId !== bs58.encode(Buffer.alloc(64, 5)))
    arweave.savePendingTopUp(null)

    // 6d. the app fee goes to the compiled-in wallet, as a plain transfer the wallet shows; nothing read from a chain decides the receiver
    const feeIxs = dbc.appFeeIxs(wallet.publicKey, QUOTES.SOL, new BN(4_500_000), null)
    const feeWallet = dbc.appFeeWallet()!
    t('the SOL fee is one SystemProgram transfer to NEXT_PUBLIC_APP_FEE_WALLET', feeIxs.length === 1 && feeIxs[0].programId.equals(SystemProgram.programId) && feeIxs[0].keys[1].pubkey.equals(feeWallet) && Buffer.from(feeIxs[0].data).readBigUInt64LE(4) === 4_500_000n)
    t('0.45% of 1 SOL is 0.0045 SOL', dbc.appFeeOn(new BN(1_000_000_000)).toNumber() === 4_500_000)
}

// ---------------------------------------------------------------------------------------
// 7. PROPERTY — the curve trade: the fee the quote shows is the fee the transaction pays
// ---------------------------------------------------------------------------------------
console.log(`\n7. THE CURVE TRADE: THE FEE THE QUOTE SHOWS IS THE FEE THE TRANSACTION PAYS\n${line()}`)
{
    const owner = Keypair.generate().publicKey
    const feeWallet = dbc.appFeeWallet()!
    const feeUsdcAta = getAssociatedTokenAddressSync(QUOTES.USDC.mint, feeWallet, true)
    const tokenAccount = (amount: number) => { const d = Buffer.alloc(165); d.writeBigUInt64LE(BigInt(amount), 64); return { owner: TOKEN_PROGRAM_ID, data: d, lamports: 1, executable: false } }
    let feeUsdcExists = true
    const conn = connection as unknown as Record<string, unknown>
    const saved = { gai: conn.getAccountInfo, gmai: conn.getMultipleAccountsInfo, slot: conn.getSlot, bt: conn.getBlockTime }
    const client = dbc.client as unknown as { state: Record<string, unknown>; pool: Record<string, unknown> }
    const savedClient = { getPool: client.state.getPool, swapQuote: client.pool.swapQuote, swap: client.pool.swap }
    const seen: { swapQuote: Record<string, unknown>[]; swap: Record<string, unknown>[] } = { swapQuote: [], swap: [] }
    const tradeIx = new TransactionInstruction({ programId: burn.DBC_PROGRAM, keys: [], data: Buffer.from([1]) })
    const poolOf = (q: typeof QUOTES.SOL) => {
        const address = Keypair.generate().publicKey, baseMint = Keypair.generate().publicKey
        const poolState = { baseMint, config: new PublicKey(q.config), creator: owner, sqrtPrice: new BN('4295048016'), quoteReserve: new BN(1_000_000_000), isMigrated: 0, activationPoint: new BN(1_700_000_000), metrics: { totalTradingQuoteFee: new BN(5) } }
        const pool = { poolState } as unknown as import('../lib/dbc.ts').VirtualPool
        return { address, pool, config: { tokenType: 0 } as unknown as import('../lib/dbc.ts').PoolConfig, configAddress: new PublicKey(q.config), quote: q, row: dbc.toRow(address, pool, q) } as import('../lib/dbc.ts').FoundPool
    }
    try {
        conn.getAccountInfo = async (k: PublicKey) => (k.equals(feeUsdcAta) && feeUsdcExists) ? tokenAccount(1) : null
        conn.getMultipleAccountsInfo = async (keys: PublicKey[]) => keys.map(() => tokenAccount(1))   // the vault's accounts exist; the registry reads decode to nothing
        conn.getSlot = async () => 1
        conn.getBlockTime = async () => 1_700_000_100
        client.state.getPool = async (_a: PublicKey) => current.pool
        client.pool.swapQuote = (args: Record<string, unknown>) => { seen.swapQuote.push(args); return { outputAmount: new BN(777_000_000), minimumAmountOut: new BN(770_000_000), tradingFee: new BN(9_000_000), protocolFee: new BN(2_000_000) } }
        client.pool.swap = async (args: Record<string, unknown>) => { seen.swap.push(args); return { instructions: [tradeIx] } }
        let current = poolOf(QUOTES.SOL)
        const feeTransfer = (ixs: TransactionInstruction[]) => ixs.filter(ix => ix.programId.equals(SystemProgram.programId) && ix.keys[1]?.pubkey.equals(feeWallet))
        const tokenTransfer = (ixs: TransactionInstruction[]) => ixs.filter(ix => ix.programId.equals(TOKEN_PROGRAM_ID) && ix.data[0] === 3 && ix.keys[1]?.pubkey.equals(feeUsdcAta))
        // a buy of 1 SOL: the quote's fee is 0.45% of the SOL in; the transaction's transfer carries exactly that
        const buyIn = new BN(1_000_000_000)
        const qb = await dbc.quoteSwap({ found: current, amountInRaw: buyIn, sell: false })
        {
            const handed = seen.swapQuote.at(-1)!.currentPoint as BN, nowS = Math.floor(Date.now() / 1000)
            const cp = Number(handed.toString())
            conn.getBlockTime = async () => nowS + 3_600
            await dbc.quoteSwap({ found: current, amountInRaw: buyIn, sell: false })
            const ahead = Number((seen.swapQuote.at(-1)!.currentPoint as BN).toString())
            conn.getBlockTime = async () => 1_700_000_100
            t('the ramp\'s clock handed to the SDK is max(chain time, browser clock − 60 s): a chain in 2023 is bounded up to now − 60 s, a chain an hour ahead is taken', cp >= nowS - 61 && cp <= nowS - 59 && ahead === nowS + 3_600, `handed ${cp} (now ${nowS}), ahead ${ahead}`)
        }
        {
            const none = seen.swapQuote.at(-1)!.slippageBps
            await dbc.quoteSwap({ found: current, amountInRaw: buyIn, sell: false, slippageBps: 250 })
            const chosen = seen.swapQuote.at(-1)!
            await dbc.quoteSwap({ found: current, amountInRaw: new BN(123_456), sell: true, slippageBps: 300 })
            const sold = seen.swapQuote.at(-1)!
            t('the curve\'s quote asks the SDK with the slippage chosen (250 on a buy, 300 on a sell), with the default, 100, when none is given — and with the amount and the side typed',
                none === 100 && chosen.slippageBps === 250 && chosen.swapBaseForQuote === false && (chosen.amountIn as BN).eq(buyIn)
                && sold.slippageBps === 300 && sold.swapBaseForQuote === true && (sold.amountIn as BN).eqn(123_456), `none ${none}, chosen ${chosen.slippageBps}, sell ${sold.slippageBps}`)
        }
        const bb = await hand.tradeIxsFor({ found: current, damm: null, owner, quote: { ...qb, venue: 'curve' }, rebate: true })   // as the trade box builds it while its light is green (lib/handover.ts)
        t('the trade box\'s hand-over builds the curve buy from the quote alone: the SDK is asked for the amount typed and the minimum the box showed (770,000,000)',
            (seen.swap.at(-1)!.amountIn as BN).eq(buyIn) && (seen.swap.at(-1)!.minimumAmountOut as BN).eq(qb.minimumAmountOut) && (seen.swap.at(-1)!.minimumAmountOut as BN).eq(new BN(770_000_000)) && String(seen.swap.at(-1)!.referralTokenAccount) === String(qb.referral), `${seen.swap.at(-1)!.amountIn} / ${seen.swap.at(-1)!.minimumAmountOut} / ${String(seen.swap.at(-1)!.referralTokenAccount).slice(0, 8)} vs ${String(qb.referral).slice(0, 8)}`)
        {
            const closed = await hand.tradeIxsFor({ found: current, damm: null, owner, quote: { ...qb, venue: 'curve' }, rebate: false })
            const unread = await hand.tradeIxsFor({ found: current, damm: null, owner, quote: { ...qb, venue: 'curve' } })   // the light not read yet
            const riders = (r: { optional: { kind: string }[] }) => r.optional.filter(o => o.kind === 'reward' || o.kind === 'rewardAccount').length
            t('the rebate rides only while the light is KNOWN to be green: red, a curve trade is built without the reward and without the creation of the trader\'s NIPPIN account — two instructions fewer, every other rider at its place',
                riders(bb) === 2 && riders(closed) === 0 && closed.instructions.length === bb.instructions.length - 2 && closed.optional.length === bb.optional.length - 2
                && closed.optional.every(o => o.index < closed.instructions.length) && closed.optional.filter(o => o.kind === 'record').every(o => closed.instructions[o.index].programId.equals(burn.burnAddresses()!.program)),
                `${riders(bb)} / ${riders(closed)} riders, ${bb.instructions.length} / ${closed.instructions.length} instructions`)
            t('…and not read yet is not green: the trade is built as with the light red — no trader pays an account\'s rent for a rebate that may pay nothing',
                riders(unread) === 0 && unread.instructions.length === closed.instructions.length && unread.optional.map(o => `${o.kind}@${o.index}`).join() === closed.optional.map(o => `${o.kind}@${o.index}`).join(),
                `${riders(unread)} rider(s), ${unread.instructions.length} instructions`)
        }
        const buyFee = feeTransfer(bb.instructions)
        t('SOL buy: one fee transfer to the fee wallet, and its lamports are the quote\'s appFeeRaw', buyFee.length === 1 && Buffer.from(buyFee[0].data).readBigUInt64LE(4) === BigInt(qb.appFeeRaw.toString()), `${buyFee.length} transfer(s), ${buyFee[0] ? Buffer.from(buyFee[0].data).readBigUInt64LE(4) : '-'} vs quote ${qb.appFeeRaw}`)
        t('… which is 0.45% of the SOL paid in', qb.appFeeRaw.eq(dbc.appFeeOn(buyIn)) && qb.appFeeRaw.eqn(4_500_000))
        // a sell: the fee is on the guaranteed minimum out (it can never fail for lack of funds); the transfer carries that
        const sellIn = new BN(123_456_789)
        const qs = await dbc.quoteSwap({ found: current, amountInRaw: sellIn, sell: true })
        const bs = await hand.tradeIxsFor({ found: current, damm: null, owner, quote: { ...qs, venue: 'curve' }, rebate: true })
        const sellFee = feeTransfer(bs.instructions)
        t('SOL sell: the fee transfer carries the quote\'s appFeeRaw, computed on the minimum out', sellFee.length === 1 && Buffer.from(sellFee[0].data).readBigUInt64LE(4) === BigInt(qs.appFeeRaw.toString()) && qs.appFeeRaw.eq(dbc.appFeeOn(qs.minimumAmountOut)))
        t('… and the quote\'s net figures are out minus that fee', qs.netOut === Number(qs.amountOutRaw.sub(qs.appFeeRaw).toString()) / 1e9 && qs.minNetOut === Number(qs.minimumAmountOut.sub(qs.appFeeRaw).toString()) / 1e9)
        t('"You receive" on the curve is the SDK\'s out in whole units: 777 tokens on the buy, 0.777 SOL on the sell; the minimum 770 / 0.77 raw-exact',
            qb.amountOut === 777 && qs.amountOut === 0.777 && qb.amountOutRaw.eq(new BN(777_000_000)) && qb.minimumAmountOut.eq(new BN(770_000_000)) && qs.minimumAmountOut.eq(new BN(770_000_000)), `${qb.amountOut} / ${qs.amountOut}`)
        t('the swap is built with the quote\'s minimum and the referral the quote named', (seen.swap.at(-1)!.minimumAmountOut as BN).eq(qs.minimumAmountOut) && (seen.swap.at(-1)!.amountIn as BN).eq(sellIn) && seen.swap.at(-1)!.referralTokenAccount === qs.referral)
        // the riders: the claim, the recording, the rebate (the trader's NIPPIN account first when it
        // does not exist yet, then the reward), nothing else (the fake registry has no index), each at its own index
        const kinds = bs.optional.map(o => `${o.kind}@${o.index}`)
        const riderProgram = (o: { kind: string; index: number }) => bs.instructions[o.index]?.programId.equals(o.kind === 'rewardAccount' ? ASSOCIATED_TOKEN_PROGRAM_ID : burn.burnAddresses()!.program)
        t('the riders after the trade and the fee: claim, record and reward, at the indices of their instructions', bs.optional.every(riderProgram) && ['claim', 'record', 'reward'].every(k => bs.optional.some(o => o.kind === k)), kinds.join(' '))
        const acct = bs.optional.find(o => o.kind === 'rewardAccount'), rew = bs.optional.find(o => o.kind === 'reward')!
        t('the reward comes last, and the creation of the trader\'s NIPPIN account right before it, the reward depending on it', rew.index === bs.instructions.length - 1 && !!acct && acct.index === rew.index - 1 && acct.dependents?.length === 1 && acct.dependents[0] === rew.index, kinds.join(' '))
        t('the reward instruction: the burn program, the trader signing, the instructions sysvar among its accounts', Buffer.from(bs.instructions[rew.index].data).equals(Buffer.from([84, 114, 23, 251, 223, 249, 110, 43])) && bs.instructions[rew.index].keys[0].pubkey.equals(owner) && bs.instructions[rew.index].keys[0].isSigner && bs.instructions[rew.index].keys.some(k => k.pubkey.equals(burn.INSTRUCTIONS_SYSVAR)))
        // The creation is there for the reward alone (onlyFor), and the reward names the traded token's DBC pool
        t('the account creation is for the reward alone (onlyFor), and the reward names the token\'s DBC pool as launch_pool (position 13), not its config',
            !!acct && acct.onlyFor === rew.index && bs.instructions[rew.index].keys[13].pubkey.equals(current.address) && !bs.instructions[rew.index].keys[13].pubkey.equals(current.configAddress), `onlyFor ${acct?.onlyFor}, launch_pool ${bs.instructions[rew.index].keys[13]?.pubkey.toBase58().slice(0, 8)}`)
        {
            const traderNippin = burn.ataOf(owner, burn.NIPPIN_MINT, TOKEN_2022_PROGRAM_ID)
            const gai = conn.getAccountInfo as (k: PublicKey) => Promise<unknown>
            conn.getAccountInfo = async (k: PublicKey) => k.equals(traderNippin) ? { owner: TOKEN_2022_PROGRAM_ID, data: Buffer.alloc(170), lamports: 1_513_840, executable: false } : gai(k)
            const again = await dbc.swapIxs({ found: current, owner, amountInRaw: sellIn, sell: true, minimumAmountOut: qs.minimumAmountOut, referral: qs.referral })
            const acct2 = again.optional.find(o => o.kind === 'rewardAccount'), rew2 = again.optional.find(o => o.kind === 'reward')
            t('the idempotent creation rides even when the trader\'s NIPPIN account already exists (no cache, no chain read)',
                !!acct2 && !!rew2 && acct2.index === rew2.index - 1 && acct2.onlyFor === rew2.index && again.instructions[acct2.index].programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID) && again.instructions[acct2.index].data[0] === 1,
                again.optional.map(o => `${o.kind}@${o.index}`).join(' '))
            conn.getAccountInfo = gai
        }
        // USDC with the fee wallet's USDC account: the quote says charged, the transfer is a token transfer of exactly that
        current = poolOf(QUOTES.USDC)
        dbc.forgetFeeAccounts()
        const usdcIn = new BN(50_000_000)
        const qu = await dbc.quoteSwap({ found: current, amountInRaw: usdcIn, sell: false })
        const bu = await dbc.swapIxs({ found: current, owner, amountInRaw: usdcIn, sell: false, minimumAmountOut: qu.minimumAmountOut, referral: qu.referral })
        const usdcFee = tokenTransfer(bu.instructions)
        t('USDC buy with the fee account: a token transfer into it of the quote\'s appFeeRaw; the SDK was told hasReferral', usdcFee.length === 1 && Buffer.from(usdcFee[0].data).readBigUInt64LE(1) === BigInt(qu.appFeeRaw.toString()) && qu.appFeeRaw.eqn(225_000) && seen.swapQuote.at(-1)!.hasReferral === true && qu.referral !== null && qu.referral.equals(feeUsdcAta))
        // USDC without it (checklist step 8a not done yet): the quote says zero and the transaction carries no fee — what the box must say
        feeUsdcExists = false
        dbc.forgetFeeAccounts()
        const q0 = await dbc.quoteSwap({ found: current, amountInRaw: usdcIn, sell: false })
        const b0 = await dbc.swapIxs({ found: current, owner, amountInRaw: usdcIn, sell: false, minimumAmountOut: q0.minimumAmountOut, referral: q0.referral })
        t('USDC buy without the fee account: the quote says zero fee and no referral, and the transaction carries no fee transfer', q0.appFeeRaw.isZero() && q0.referral === null && tokenTransfer(b0.instructions).length === 0 && feeTransfer(b0.instructions).length === 0 && seen.swapQuote.at(-1)!.hasReferral === false)
        // the account appears between the quote and the build (or its first read failed and the second answers): the build follows the QUOTE
        feeUsdcExists = true
        dbc.forgetFeeAccounts()
        const bLate = await dbc.swapIxs({ found: current, owner, amountInRaw: usdcIn, sell: false, minimumAmountOut: q0.minimumAmountOut, referral: q0.referral })
        t('a quote that showed no fee is built without one even when the fee account can be read by then: the box\'s figure is the transaction\'s', tokenTransfer(bLate.instructions).length === 0 && feeTransfer(bLate.instructions).length === 0)
        feeUsdcExists = false
        dbc.forgetFeeAccounts()
        {
            const real = client.pool.swapQuote
            const refusal = (p: Promise<unknown>) => p.then(() => 'quoted', (e: Error) => e.message)
            client.pool.swapQuote = () => ({ outputAmount: new BN(0), minimumAmountOut: new BN(0), tradingFee: new BN(0), protocolFee: new BN(0) })
            const nothing = await refusal(dbc.quoteSwap({ found: current, amountInRaw: new BN(1), sell: false }))
            client.pool.swapQuote = () => ({ outputAmount: new BN(1), minimumAmountOut: new BN(0), tradingFee: new BN(0), protocolFee: new BN(0) })
            const noMinimum = await refusal(dbc.quoteSwap({ found: current, amountInRaw: new BN(2), sell: true }))
            client.pool.swapQuote = real
            t('a curve trade that gives nothing, or whose guaranteed minimum is nothing, is refused with the key `swapTooSmall`', nothing === 'swapTooSmall' && noMinimum === 'swapTooSmall', `${nothing} / ${noMinimum}`)
        }
        t('the quote carries its inputs for the button\'s guard', q0.inputs.pool === current.address.toBase58() && q0.inputs.raw === usdcIn.toString() && q0.inputs.sell === false && q0.inputs.slippageBps === 100)
    } finally {
        conn.getAccountInfo = saved.gai; conn.getMultipleAccountsInfo = saved.gmai; conn.getSlot = saved.slot; conn.getBlockTime = saved.bt
        client.state.getPool = savedClient.getPool; client.pool.swapQuote = savedClient.swapQuote; client.pool.swap = savedClient.swap
        dbc.forgetFeeAccounts(); dbc.forgetVaultAccounts()
    }
}

// ---------------------------------------------------------------------------------------
// 8. PROPERTY — the pool trade (DAMM v2): the same fee, the same riders, the reward naming the DBC pool
// ---------------------------------------------------------------------------------------
console.log(`\n8. THE POOL TRADE: THE FEE, THE RIDERS, AND THE REWARD'S LAUNCH POOL\n${line()}`)
{
    const owner = Keypair.generate().publicKey
    const feeWallet = dbc.appFeeWallet()!
    const conn = connection as unknown as Record<string, unknown>
    const saved = { gai: conn.getAccountInfo, gmai: conn.getMultipleAccountsInfo, gsfa: conn.getSignaturesForAddress }
    const cp = damm.cpAmm as unknown as Record<string, unknown>
    const savedSwap = cp.swap
    const seen: Record<string, unknown>[] = []
    const tradeIx = new TransactionInstruction({ programId: burn.DAMM_V2_PROGRAM, keys: [], data: Buffer.from([2]) })
    const q = QUOTES.SOL
    const baseMint = Keypair.generate().publicKey, dbcPool = Keypair.generate().publicKey, dammAddress = Keypair.generate().publicKey
    const poolState = { baseMint, config: new PublicKey(q.config), creator: owner, sqrtPrice: new BN('4295048016'), quoteReserve: new BN(1_000_000_000), isMigrated: 1, activationPoint: new BN(1_700_000_000), metrics: { totalTradingQuoteFee: new BN(5) } }
    const pool = { poolState } as unknown as import('../lib/dbc.ts').VirtualPool
    const found = { address: dbcPool, pool, config: { tokenType: 0 } as unknown as import('../lib/dbc.ts').PoolConfig, configAddress: new PublicKey(q.config), quote: q, row: dbc.toRow(dbcPool, pool, q) } as import('../lib/dbc.ts').FoundPool
    const dp = { address: dammAddress, state: { tokenAMint: baseMint, tokenBMint: q.mint, tokenAFlag: 1, tokenBFlag: 0 } as unknown as import('@meteora-ag/cp-amm-sdk').PoolState, aIsBase: true } as import('../lib/damm.ts').DammPool
    try {
        conn.getAccountInfo = async () => null                                   // no fee WSOL account, no trader NIPPIN account, no vault base account
        conn.getMultipleAccountsInfo = async (keys: PublicKey[]) => keys.map(() => null)   // the registry has no index
        conn.getSignaturesForAddress = async () => []                            // no migration transaction within reach
        cp.swap = async (args: Record<string, unknown>) => { seen.push(args); return { instructions: [tradeIx] } }
        dbc.forgetFeeAccounts(); dbc.forgetVaultAccounts()
        const amountIn = new BN(2_000_000_000)
        const b = await damm.dammSwapIxs({ found, damm: dp, owner, amountInRaw: amountIn, sell: false, minimumAmountOut: new BN(1), referral: null })
        const fee = b.instructions.filter(ix => ix.programId.equals(SystemProgram.programId) && ix.keys[1]?.pubkey.equals(feeWallet))
        t('DAMM buy of 2 SOL: one fee transfer to the fee wallet of 0.45% of the SOL in', fee.length === 1 && Buffer.from(fee[0].data).readBigUInt64LE(4) === 9_000_000n, `${fee.length} transfer(s)`)
        const kinds = b.optional.map(o => `${o.kind}@${o.index}`)
        const rew = b.optional.find(o => o.kind === 'reward'), acct = b.optional.find(o => o.kind === 'rewardAccount')
        t('the riders: the recording, the trader\'s NIPPIN account and the reward, each at its instruction (no index, no known position: nothing else)',
            !!rew && !!acct && b.optional.some(o => o.kind === 'record') && b.optional.length === 3 && b.instructions[rew.index].programId.equals(burn.burnAddresses()!.program)
            && acct.index === rew.index - 1 && acct.onlyFor === rew.index && acct.dependents?.length === 1 && acct.dependents[0] === rew.index, kinds.join(' '))
        t('the reward names the token\'s DBC pool as launch_pool, not the DAMM pool (the program derives the DAMM pool from the mints)', !!rew && b.instructions[rew.index].keys[13].pubkey.equals(dbcPool) && !b.instructions[rew.index].keys[13].pubkey.equals(dammAddress))
        t('the swap was asked with the quote in, the token out, the amount and the minimum given', (seen.at(-1)!.inputTokenMint as PublicKey).equals(q.mint) && (seen.at(-1)!.outputTokenMint as PublicKey).equals(baseMint) && (seen.at(-1)!.amountIn as BN).eq(amountIn) && (seen.at(-1)!.minimumAmountOut as BN).eqn(1))
    } finally {
        conn.getAccountInfo = saved.gai; conn.getMultipleAccountsInfo = saved.gmai; conn.getSignaturesForAddress = saved.gsfa
        cp.swap = savedSwap
        dbc.forgetFeeAccounts(); dbc.forgetVaultAccounts()
    }
}

// ---------------------------------------------------------------------------------------
// 8b. PROPERTY — the pool trade's QUOTE in numbers, a buy and a sell, and a SELL built from that quote.
// ---------------------------------------------------------------------------------------
console.log(`\n8b. THE POOL TRADE'S QUOTE: THE MINIMUM, THE FEE, THE SLIPPAGE AND "YOU RECEIVE" ARE THE SDK'S FIGURES\n${line()}`)
{
    const owner = Keypair.generate().publicKey
    const feeWallet = dbc.appFeeWallet()!
    const feeUsdcAta = getAssociatedTokenAddressSync(QUOTES.USDC.mint, feeWallet, true)
    const tokenAccount = () => { const d = Buffer.alloc(165); d.writeBigUInt64LE(1n, 64); return { owner: TOKEN_PROGRAM_ID, data: d, lamports: 1, executable: false } }
    let feeUsdcExists = true
    const conn = connection as unknown as Record<string, unknown>
    const saved = { gai: conn.getAccountInfo, gmai: conn.getMultipleAccountsInfo, gsfa: conn.getSignaturesForAddress, slot: conn.getSlot }
    const cp = damm.cpAmm as unknown as Record<string, unknown>
    const savedCp = { swap: cp.swap, getQuote: cp.getQuote, fetchPoolState: cp.fetchPoolState }
    const asked: Record<string, unknown>[] = [], swaps: Record<string, unknown>[] = []
    const tradeIx = new TransactionInstruction({ programId: burn.DAMM_V2_PROGRAM, keys: [], data: Buffer.from([2]) })
    // what the SDK answers, whatever it is asked: figures no rule of ours produces by accident
    const OUT = new BN(987_654_321), MIN = new BN(950_000_000)
    const make = (q: typeof QUOTES.SOL) => {
        const baseMint = Keypair.generate().publicKey, dbcPool = Keypair.generate().publicKey, address = Keypair.generate().publicKey
        const poolState = { baseMint, config: new PublicKey(q.config), creator: owner, sqrtPrice: new BN('4295048016'), quoteReserve: new BN(1_000_000_000), isMigrated: 1, activationPoint: new BN(1_700_000_000), metrics: { totalTradingQuoteFee: new BN(5) } }
        const pool = { poolState } as unknown as import('../lib/dbc.ts').VirtualPool
        const found = { address: dbcPool, pool, config: { tokenType: 0 } as unknown as import('../lib/dbc.ts').PoolConfig, configAddress: new PublicKey(q.config), quote: q, row: dbc.toRow(dbcPool, pool, q) } as import('../lib/dbc.ts').FoundPool
        const state = { tokenAMint: baseMint, tokenBMint: q.mint, tokenAFlag: 1, tokenBFlag: 0 } as unknown as import('@meteora-ag/cp-amm-sdk').PoolState
        return { baseMint, found, state, dp: { address, state, aIsBase: true } as import('../lib/damm.ts').DammPool }
    }
    const lamportsOf = (ix: TransactionInstruction) => Buffer.from(ix.data).readBigUInt64LE(4)
    try {
        conn.getAccountInfo = async (k: PublicKey) => (k.equals(feeUsdcAta) && feeUsdcExists) ? tokenAccount() : null
        conn.getMultipleAccountsInfo = async (keys: PublicKey[]) => keys.map(() => null)   // the registry has no index
        conn.getSignaturesForAddress = async () => []
        conn.getSlot = async () => 4242
        let current = make(QUOTES.SOL)
        cp.fetchPoolState = async () => current.state
        cp.getQuote = (args: Record<string, unknown>) => { asked.push(args); return { swapOutAmount: OUT, minSwapOutAmount: MIN, priceImpact: { toString: () => '0.25' } } }
        cp.swap = async (args: Record<string, unknown>) => { swaps.push(args); return { instructions: [tradeIx] } }
        dbc.forgetFeeAccounts(); dbc.forgetVaultAccounts()

        // --- a BUY of 2 SOL at 2.5% slippage
        const buyIn = new BN(2_000_000_000)
        const qb = await damm.quoteDammSwap({ damm: current.dp, quote: QUOTES.SOL, amountInRaw: buyIn, sell: false, slippageBps: 250 })
        const ab = asked.at(-1)!
        t('buy: the SDK is asked with the amount in, SOL as the input, the re-read pool and the slippage chosen (250)',
            (ab.inAmount as BN).eq(buyIn) && (ab.inputTokenMint as PublicKey).equals(QUOTES.SOL.mint) && ab.slippage === 250 && ab.poolState === current.state && ab.currentSlot === 4242, `slippage ${ab.slippage}`)
        t('buy: the decimals of A are the token\'s (6), of B the quote\'s (9); no referral without a fee token account', ab.tokenADecimal === 6 && ab.tokenBDecimal === 9 && ab.hasReferral === false && qb.referral === null)
        t('buy: the minimum handed to the button is the SDK\'s minSwapOutAmount (950,000,000 raw), not zero', qb.minimumAmountOut.eq(MIN), `${qb.minimumAmountOut}`)
        t('buy: "You receive" is the SDK\'s out in whole tokens — 987.654321 — and the raw figure is the SDK\'s', qb.amountOutRaw.eq(OUT) && qb.amountOut === 987.654321, `${qb.amountOut}`)
        t('buy: the fee shown is 0.45% of the SOL in — 9,000,000 lamports, 0.009 SOL — and a buy has no net figures', qb.appFeeRaw.eq(dbc.appFeeOn(buyIn)) && qb.appFeeRaw.eqn(9_000_000) && qb.appFee === 0.009 && qb.netOut === null && qb.minNetOut === null, `${qb.appFeeRaw}`)
        t('buy: the price impact as the SDK gave it, the inputs for the button\'s guard',
            qb.priceImpactPct === 0.25 && qb.inputs.pool === current.dp.address.toBase58() && qb.inputs.raw === buyIn.toString() && qb.inputs.sell === false && qb.inputs.slippageBps === 250)
        const bb = await hand.tradeIxsFor({ found: current.found, damm: current.dp, owner, quote: { ...qb, venue: 'damm' }, rebate: true })   // as the trade box builds it while its light is green (lib/handover.ts)
        {
            const closed = await hand.tradeIxsFor({ found: current.found, damm: current.dp, owner, quote: { ...qb, venue: 'damm' }, rebate: false })
            const unread = await hand.tradeIxsFor({ found: current.found, damm: current.dp, owner, quote: { ...qb, venue: 'damm' } })   // the light not read yet
            const riders = (r: { optional: { kind: string }[] }) => r.optional.filter(o => o.kind === 'reward' || o.kind === 'rewardAccount').length
            t('the light red, or not read yet: a trade in a graduated token\'s pool is built without the reward and without the creation of the trader\'s NIPPIN account — two instructions fewer, every other rider at its place',
                riders(bb) === 2 && riders(closed) === 0 && closed.instructions.length === bb.instructions.length - 2 && closed.optional.length === bb.optional.length - 2 && closed.optional.every(o => o.index < closed.instructions.length)
                && riders(unread) === 0 && unread.instructions.length === closed.instructions.length,
                `${riders(bb)} / ${riders(closed)} / ${riders(unread)} riders, ${bb.instructions.length} / ${closed.instructions.length} instructions`)
        }
        const buyFee = bb.instructions.filter(ix => ix.programId.equals(SystemProgram.programId) && ix.keys[1]?.pubkey.equals(feeWallet))
        t('a BUY built from the quote: one fee transfer, its lamports the quote\'s appFeeRaw; the swap carries the quote\'s minimum', buyFee.length === 1 && lamportsOf(buyFee[0]) === BigInt(qb.appFeeRaw.toString()) && (swaps.at(-1)!.minimumAmountOut as BN).eq(MIN))
        // the buttons of the trade box: 1, 2, 3, 5 and 10%
        { const k = await import('../lib/constants.ts'); t('the slippage a trade box offers is 1, 2, 3, 5 or 10% (100 … 1,000 bps), the first of them the default', k.TRADE_SLIPPAGE_OPTIONS_BPS.join() === '100,200,300,500,1000' && k.DEFAULT_SLIPPAGE_BPS === 100, k.TRADE_SLIPPAGE_OPTIONS_BPS.join()) }
        // no slippage given: the default
        const qd = await damm.quoteDammSwap({ damm: current.dp, quote: QUOTES.SOL, amountInRaw: buyIn, sell: false })
        t('no slippage given: the SDK is asked with the default, 100 (1%)', asked.at(-1)!.slippage === 100 && qd.inputs.slippageBps === 100, `asked ${asked.at(-1)!.slippage}`)

        // --- a SELL of 123.456789 tokens at 3%
        const sellIn = new BN(123_456_789)
        const qs = await damm.quoteDammSwap({ damm: current.dp, quote: QUOTES.SOL, amountInRaw: sellIn, sell: true, slippageBps: 300 })
        const as = asked.at(-1)!
        t('sell: the SDK is asked with the tokens in, the token\'s mint as the input and the slippage chosen (300)', (as.inAmount as BN).eq(sellIn) && (as.inputTokenMint as PublicKey).equals(current.baseMint) && as.slippage === 300)
        t('sell: the fee is 0.45% of the guaranteed MINIMUM out — 4,275,000 lamports — not of the expected out and not of the tokens in',
            qs.appFeeRaw.eq(dbc.appFeeOn(MIN)) && qs.appFeeRaw.eqn(4_275_000) && qs.appFee === 0.004275, `${qs.appFeeRaw}`)
        t('sell: "You receive" in whole SOL (0.987654321), the minimum the SDK\'s, the net figures out minus that fee',
            qs.amountOut === 0.987654321 && qs.minimumAmountOut.eq(MIN) && qs.netOut === (987_654_321 - 4_275_000) / 1e9 && qs.minNetOut === (950_000_000 - 4_275_000) / 1e9, `${qs.amountOut} / ${qs.netOut} / ${qs.minNetOut}`)
        const bs = await hand.tradeIxsFor({ found: current.found, damm: current.dp, owner, quote: { ...qs, venue: 'damm' }, rebate: true })
        const sellFee = bs.instructions.filter(ix => ix.programId.equals(SystemProgram.programId) && ix.keys[1]?.pubkey.equals(feeWallet))
        t('a SELL built from the quote: one fee transfer to the fee wallet, its lamports the quote\'s appFeeRaw (4,275,000)',
            sellFee.length === 1 && lamportsOf(sellFee[0]) === BigInt(qs.appFeeRaw.toString()) && lamportsOf(sellFee[0]) === 4_275_000n, `${sellFee.length} transfer(s), ${sellFee[0] ? lamportsOf(sellFee[0]) : '-'}`)
        const ss = swaps.at(-1)!
        t('… and the swap is asked with the token in, SOL out, the tokens sold and the quote\'s minimum', (ss.inputTokenMint as PublicKey).equals(current.baseMint) && (ss.outputTokenMint as PublicKey).equals(QUOTES.SOL.mint) && (ss.amountIn as BN).eq(sellIn) && (ss.minimumAmountOut as BN).eq(MIN))

        // --- a USDC pool: the fee only into the fee wallet's existing USDC account, and the SDK told of the referral
        current = make(QUOTES.USDC)
        dbc.forgetFeeAccounts()
        const usdcIn = new BN(50_000_000)
        const qu = await damm.quoteDammSwap({ damm: current.dp, quote: QUOTES.USDC, amountInRaw: usdcIn, sell: false })
        t('USDC buy with the fee account: 0.45% of the USDC in (225,000 raw, 0.225 USDC), the referral named, the SDK told hasReferral, B\'s decimals 6',
            qu.appFeeRaw.eqn(225_000) && qu.appFee === 0.225 && qu.referral !== null && qu.referral.equals(feeUsdcAta) && asked.at(-1)!.hasReferral === true && asked.at(-1)!.tokenBDecimal === 6, `${qu.appFeeRaw}`)
        const bu = await damm.dammSwapIxs({ found: current.found, damm: current.dp, owner, amountInRaw: usdcIn, sell: false, minimumAmountOut: qu.minimumAmountOut, referral: qu.referral })
        const usdcFee = bu.instructions.filter(ix => ix.programId.equals(TOKEN_PROGRAM_ID) && ix.data[0] === 3 && ix.keys[1]?.pubkey.equals(feeUsdcAta))
        t('… and the transaction carries a token transfer of exactly that into the account, the swap the referral', usdcFee.length === 1 && Buffer.from(usdcFee[0].data).readBigUInt64LE(1) === 225_000n && swaps.at(-1)!.referralTokenAccount === qu.referral)
        feeUsdcExists = false
        dbc.forgetFeeAccounts()
        const q0 = await damm.quoteDammSwap({ damm: current.dp, quote: QUOTES.USDC, amountInRaw: usdcIn, sell: false })
        const b0 = await damm.dammSwapIxs({ found: current.found, damm: current.dp, owner, amountInRaw: usdcIn, sell: false, minimumAmountOut: q0.minimumAmountOut, referral: q0.referral })
        t('USDC buy without the fee account: the quote says zero fee and no referral, the SDK is told so, and the transaction carries no fee transfer',
            q0.appFeeRaw.isZero() && q0.appFee === 0 && q0.referral === null && asked.at(-1)!.hasReferral === false && b0.instructions.every(ix => !(ix.programId.equals(TOKEN_PROGRAM_ID) && ix.data[0] === 3) && !(ix.programId.equals(SystemProgram.programId) && ix.keys[1]?.pubkey.equals(feeWallet))))
        {
            const real = cp.getQuote
            const refusal = (p: Promise<unknown>) => p.then(() => 'quoted', (e: Error) => e.message)
            cp.getQuote = () => { throw new Error('Amount out must be greater than 0') }
            const thrown = await refusal(damm.quoteDammSwap({ damm: current.dp, quote: QUOTES.USDC, amountInRaw: new BN(1), sell: true }))
            cp.getQuote = () => ({ swapOutAmount: new BN(1), minSwapOutAmount: new BN(0), totalFee: new BN(0), priceImpact: { toString: () => '0' } })
            const noMinimum = await refusal(damm.quoteDammSwap({ damm: current.dp, quote: QUOTES.USDC, amountInRaw: new BN(1), sell: false }))
            cp.getQuote = () => { throw new Error('some other failure') }
            const other = await refusal(damm.quoteDammSwap({ damm: current.dp, quote: QUOTES.USDC, amountInRaw: new BN(1), sell: true }))
            cp.getQuote = real
            t('a pool trade too small to pay anything is refused with `swapTooSmall` — the SDK\'s refusal and a minimum of nothing alike; any other failure stays what it was', thrown === 'swapTooSmall' && noMinimum === 'swapTooSmall' && other === 'some other failure', `${thrown} / ${noMinimum} / ${other}`)
        }
    } finally {
        conn.getAccountInfo = saved.gai; conn.getMultipleAccountsInfo = saved.gmai; conn.getSignaturesForAddress = saved.gsfa; conn.getSlot = saved.slot
        cp.swap = savedCp.swap; cp.getQuote = savedCp.getQuote; cp.fetchPoolState = savedCp.fetchPoolState
        dbc.forgetFeeAccounts(); dbc.forgetVaultAccounts()
    }
}

// ---------------------------------------------------------------------------------------
// 8c. PROPERTY — the launch transaction and the creator's claim.
// ---------------------------------------------------------------------------------------
console.log(`\n8c. THE LAUNCH: THE CREATOR IS THE LAUNCHER, AND NOTHING THE APP ADDS CAN FAIL IT; THE CREATOR'S CLAIM\n${line()}`)
{
    const { deriveDbcPoolAddress } = await import('@meteora-ag/dynamic-bonding-curve-sdk')
    const creator = Keypair.generate().publicKey, baseMint = Keypair.generate().publicKey
    const conn = connection as unknown as Record<string, unknown>
    const saved = { gai: conn.getAccountInfo, gmai: conn.getMultipleAccountsInfo }
    const client = dbc.client as unknown as { creator: Record<string, unknown>; state: Record<string, unknown> }
    const savedClient = { createPool: client.creator.createPool, claim: client.creator.claimCreatorTradingFee, metrics: client.state.getPoolFeeMetrics }
    const seen: Record<string, unknown>[] = []
    const sdkIxs = [new TransactionInstruction({ programId: burn.DBC_PROGRAM, keys: [], data: Buffer.from([7]) }), new TransactionInstruction({ programId: burn.DBC_PROGRAM, keys: [], data: Buffer.from([8]) })]
    try {
        conn.getAccountInfo = async () => null
        conn.getMultipleAccountsInfo = async (keys: PublicKey[]) => keys.map(() => null)   // no registry index, no vault account yet
        client.creator.createPool = async (args: Record<string, unknown>) => { seen.push(args); return { instructions: sdkIxs } }
        for (const key of ['SOL', 'USDC'] as const) {
            const q = QUOTES[key], config = new PublicKey(q.config)
            dbc.forgetFeeAccounts(); dbc.forgetVaultAccounts()
            const l = await dbc.launchIxs({ name: 'Test Coin', symbol: 'TEST', uri: 'https://arweave.net/abc', creator, baseMint, quote: key })
            const a = seen.at(-1)!
            t(`${key} launch: the SDK is asked with the launcher as payer AND as poolCreator (who earns the creator fee for good), the ${key} config and the mint`,
                (a.payer as PublicKey).equals(creator) && (a.poolCreator as PublicKey).equals(creator) && !(a.poolCreator as PublicKey).equals(dbc.appFeeWallet()!) && (a.config as PublicKey).equals(config) && (a.baseMint as PublicKey).equals(baseMint),
                `poolCreator ${(a.poolCreator as PublicKey).toBase58().slice(0, 8)}`)
            t(`${key} launch: name, symbol and document are handed on as given; the SDK's instructions come first, untouched; the pool is the DBC pool of (quote, mint, config)`,
                a.name === 'Test Coin' && a.symbol === 'TEST' && a.uri === 'https://arweave.net/abc' && l.instructions[0] === sdkIxs[0] && l.instructions[1] === sdkIxs[1] && l.pool.equals(deriveDbcPoolAddress(q.mint, baseMint, config)))
            const added = l.instructions.map((_, i) => i).slice(sdkIxs.length)
            const kinds = l.optional.map(o => `${o.kind}@${o.index}`).join(' ')
            t(`${key} launch: EVERY instruction the app adds after them is optional — a failing claim or recording never fails the launch`,
                added.length >= 2 && added.every(i => l.optional.filter(o => o.index === i).length === 1) && l.optional.every(o => o.index >= sdkIxs.length && o.index < l.instructions.length), kinds)
            const claim = l.optional.filter(o => o.kind === 'creationClaim').map(o => l.instructions[o.index]).filter(ix => ix.programId.equals(burn.burnAddresses()!.program))
            const record = l.optional.filter(o => o.kind === 'record')
            t(`${key} launch: among them the creation-fee claim (the burn program, naming this config and this pool) and, last, the recording`,
                claim.length === 1 && claim[0].keys.some(k => k.pubkey.equals(config)) && claim[0].keys.some(k => k.pubkey.equals(l.pool)) && record.length === 1 && record[0].index === l.instructions.length - 1, kinds)
        }
        // a registry read that fails is not "nothing to register": the builder says which it was, and the launch is built all the same
        {
            dbc.forgetFeeAccounts(); dbc.forgetVaultAccounts()
            const launch = () => dbc.launchIxs({ name: 'Test Coin', symbol: 'TEST', uri: 'https://arweave.net/abc', creator, baseMint, quote: 'SOL' })
            const none = await launch()
            conn.getAccountInfo = async () => { throw new Error('the endpoint does not answer') }
            conn.getMultipleAccountsInfo = async () => { throw new Error('the endpoint does not answer') }
            const unread = await launch().catch(e => String(e))
            conn.getAccountInfo = async () => null
            conn.getMultipleAccountsInfo = async (keys: PublicKey[]) => keys.map(() => null)
            t('the launch\'s builder says what became of the registration: "none" where the registry has no index, "unread" where its read failed — and that launch is built all the same, the SDK\'s instructions first, no registration among its riders',
                none.registration === 'none' && typeof unread !== 'string' && unread.registration === 'unread' && unread.instructions[0] === sdkIxs[0] && unread.instructions[1] === sdkIxs[1] && unread.optional.every(o => o.kind !== 'register' && o.kind !== 'openChunk'),
                `${none.registration} / ${typeof unread === 'string' ? unread : unread.registration}`)
        }
        // what the creator can claim, in whole units of each side
        const pool = Keypair.generate().publicKey
        client.state.getPoolFeeMetrics = async () => ({ current: { creatorQuoteFee: new BN(1_234_567_890), creatorBaseFee: new BN(5_500_000) } })
        const cs = await dbc.claimableOf(pool, QUOTES.SOL), cu = await dbc.claimableOf(pool, QUOTES.USDC)
        t('the creator\'s claimable: 1,234,567,890 raw is 1.23456789 SOL and 1,234.56789 USDC; 5,500,000 raw is 5.5 tokens; the raw figures are the pool\'s',
            cs.quote === 1.23456789 && cu.quote === 1234.56789 && cs.base === 5.5 && cu.base === 5.5 && cs.quoteRaw.eq(new BN(1_234_567_890)) && cs.baseRaw.eq(new BN(5_500_000)), `${cs.quote} SOL / ${cu.quote} USDC / ${cs.base} tokens`)
        // the creator's claim
        const claimIx = new TransactionInstruction({ programId: burn.DBC_PROGRAM, keys: [], data: Buffer.from([9]) })
        const claims: Record<string, unknown>[] = []
        client.creator.claimCreatorTradingFee = async (args: Record<string, unknown>) => { claims.push(args); return { instructions: [claimIx] } }
        const c = await dbc.creatorClaimIxs({ creator, pool, maxBaseAmount: new BN(5), maxQuoteAmount: new BN(7) })
        const ca = claims.at(-1)!
        t('the creator\'s claim: the SDK is asked with the creator as creator and payer, the pool and the two caps as given',
            (ca.creator as PublicKey).equals(creator) && (ca.payer as PublicKey).equals(creator) && (ca.pool as PublicKey).equals(pool) && (ca.maxBaseAmount as BN).eqn(5) && (ca.maxQuoteAmount as BN).eqn(7))
        t('… its instruction comes first; the one thing the app adds is the recording, optional',
            c.instructions[0] === claimIx && c.instructions.length === 2 && c.optional.length === 1 && c.optional[0].kind === 'record' && c.optional[0].index === 1, c.optional.map(o => `${o.kind}@${o.index}`).join(' '))
    } finally {
        conn.getAccountInfo = saved.gai; conn.getMultipleAccountsInfo = saved.gmai
        client.creator.createPool = savedClient.createPool; client.creator.claimCreatorTradingFee = savedClient.claim; client.state.getPoolFeeMetrics = savedClient.metrics
        dbc.forgetFeeAccounts(); dbc.forgetVaultAccounts()
    }
}

// ---------------------------------------------------------------------------------------
// 9. The lookup table's second copy and the image's path
// ---------------------------------------------------------------------------------------
console.log(`\n9. THE LOOKUP TABLE IS NOT ONE ENDPOINT'S WORD (A PRICE IS); A DOCUMENT CANNOT STEER THE IMAGE OFF /ipfs/\n${line()}`)
{
    // the lookup table: the app compiles against the copy it is served; the runtime resolves against the chain's — a permuted copy
    // from the primary redirects every table-resolved account (the fee wallet among them) to another of the table's addresses
    const key = lookup.lookupTableAddress()!
    const addrs = [Keypair.generate().publicKey, Keypair.generate().publicKey, Keypair.generate().publicKey, Keypair.generate().publicKey]
    const U64_MAX = BigInt('0xffffffffffffffff')
    const tableBytes = (list: PublicKey[]) => {   // the account as the chain holds it: a 56-byte header (type 1, never deactivated, no authority), then the keys
        const meta = Buffer.alloc(56); meta.writeUInt32LE(1, 0); meta.writeBigUInt64LE(U64_MAX, 4); meta.writeBigUInt64LE(0n, 12); meta[20] = 0; meta[21] = 0
        return Buffer.concat([meta, ...list.map(k => Buffer.from(k.toBytes()))])
    }
    const primaryServes = (list: PublicKey[]) => ({ getAddressLookupTable: async () => ({ context: { slot: 1 }, value: new AddressLookupTableAccount({ key, state: AddressLookupTableAccount.deserialize(tableBytes(list)) }) }) }) as unknown as Conn
    const second = (() => { const e = rpc.twoEndpoints()[1]; return e ? rpc.connectionFor(e) : null })()
    t('the test has a second endpoint whose connection it can stand in for', !!second, second ? rpc.twoEndpoints()[1]?.id : 'none')
    if (second) {
        const realGai = second.getAccountInfo
        const secondServes = (data: Buffer | null) => { (second as { getAccountInfo: unknown }).getAccountInfo = async () => (data ? { data, owner: PublicKey.default, lamports: 1, executable: false, rentEpoch: 0 } : null) }
        // honest pair: the same bytes from both → the table is used
        lookup.forgetLookupTables(); secondServes(tableBytes(addrs))
        const agree = await lookup.lookupTables(primaryServes(addrs))
        t('both endpoints serve the same table: it is used (one table, all addresses)', agree.length === 1 && agree[0].state.addresses.length === 4 && agree[0].state.addresses[3].equals(addrs[3]))
        // the primary permutes two slots, the second is honest → NO table this session
        lookup.forgetLookupTables(); secondServes(tableBytes(addrs))
        const permuted = [addrs[0], addrs[2], addrs[1], addrs[3]]
        const lied = await lookup.lookupTables(primaryServes(permuted))
        t('the primary serves a permuted copy and the second the real one: no table is used', lied.length === 0, `tables ${lied.length}`)
        // the second has no account / cannot answer → the one reading must suffice (the guard's and the confirmation's rule)
        lookup.forgetLookupTables(); secondServes(null)
        const alone = await lookup.lookupTables(primaryServes(addrs))
        t('the second endpoint has no copy to give: the one reading must suffice, the table is used', alone.length === 1)
        const secondId = rpc.twoEndpoints()[1]!.id, secondHealthBefore = { ...rpc.healthOf(secondId) }
        lookup.forgetLookupTables(); (second as { getAccountInfo: unknown }).getAccountInfo = async () => { throw new Error('fetch failed') }
        const unreachable = await lookup.lookupTables(primaryServes(addrs))
        t('the second endpoint unreachable: the one reading must suffice', unreachable.length === 1)
        t('…and the second that threw is marked down and rests', rpc.healthOf(secondId).state === 'down' && rpc.healthOf(secondId).restUntil > Date.now(), rpc.healthOf(secondId).state)
        Object.assign(rpc.healthOf(secondId), secondHealthBefore)   // as it was (not `ok`: an `ok` second would outrank an untested primary and the roles would swap)
        {
            const pending = new Promise<never>(() => { /* never answers */ })
            ;(second as { getAccountInfo: unknown }).getAccountInfo = async () => pending
            rpc.setSecondOpinionTimeoutMs(150)
            const t0 = Date.now()
            const none = await Promise.race([rpc.secondOpinionAccount(key), new Promise(res => setTimeout(() => res('HUNG'), 3_000))])
            const ms = Date.now() - t0
            rpc.setSecondOpinionTimeoutMs(rpc.SECOND_OPINION_TIMEOUT_MS)
            t('a second that never answers: no opinion within the cap (150 ms here, 5 s in the app), and it rests as down', none === null && ms >= 140 && ms < 2_000 && rpc.healthOf(secondId).state === 'down', `${none === 'HUNG' ? 'still waiting after 3 s' : 'null'} after ${ms} ms, ${rpc.healthOf(secondId).state}`)
            rpc.healthOf(secondId).restUntil = 0           // the 30 s have passed: the second is asked again, its state still "down"
            secondServes(tableBytes(addrs))
            const again = await rpc.secondOpinionAccount(key)
            const okAgain = rpc.healthOf(secondId).state
            Object.assign(rpc.healthOf(secondId), secondHealthBefore, { fails: 0, answered: false })   // an `ok` second would outrank the untested primary here and the roles would swap; the count of failures in a row starts afresh too
            ;(second as { getAccountInfo: unknown }).getAccountInfo = async () => { throw new Error('429 Too Many Requests') }
            await rpc.secondOpinionAccount(key)
            const throttled = rpc.healthOf(secondId), restMs = throttled.restUntil - Date.now()
            t('…a rested second that answers again is ok again; one answering 429 rests as throttled for about 10 s, not down for 30', again !== null && okAgain === 'ok' && throttled.state === 'throttled' && restMs > 5_000 && restMs <= 10_000, `${okAgain}; ${throttled.state} ${restMs} ms`)
            Object.assign(rpc.healthOf(secondId), secondHealthBefore)
            Object.assign(rpc.healthOf(secondId), { state: 'throttled', restUntil: 0 })
            secondServes(tableBytes(addrs))
            const afterThrottle = await rpc.secondOpinionAccount(key)
            const okAfterThrottle = rpc.healthOf(secondId).state
            Object.assign(rpc.healthOf(secondId), secondHealthBefore)
            t('…and a second rested as THROTTLED that answers again is ok again as well', afterThrottle !== null && okAfterThrottle === 'ok', okAfterThrottle)
            // a page that keeps the probe of the page before it: both endpoints "ok", neither has answered on this page yet
            const firstId = rpc.twoEndpoints()[0]!.id, firstHealthBefore = { ...rpc.healthOf(firstId) }
            Object.assign(rpc.healthOf(firstId), { state: 'ok', restUntil: 0, answered: false }); Object.assign(rpc.healthOf(secondId), { state: 'ok', restUntil: 0, answered: false })
            secondServes(tableBytes(addrs))
            const opinion = await rpc.secondOpinionAccount(key)
            const counted = `${rpc.healthOf(secondId).answered === true}/${rpc.healthOf(firstId).answered === true}`
            Object.assign(rpc.healthOf(firstId), firstHealthBefore); Object.assign(rpc.healthOf(secondId), secondHealthBefore)
            t('…and on a page that keeps the probe of the page before it, a second opinion given counts as an answer of the endpoint that gave it — and of no other', opinion !== null && counted === 'true/false', counted)
        }
        // a second that answers with bytes that are not a table at all: no opinion (the one reading must suffice), never a crash
        lookup.forgetLookupTables(); secondServes(Buffer.from([1, 2, 3]))
        const garbage = await lookup.lookupTables(primaryServes(addrs))
        t('a second endpoint answering garbage for the table account: no opinion, the table is used, nothing throws', garbage.length === 1)
        {
            const deactivated = tableBytes(addrs); deactivated.writeBigUInt64LE(5n, 4)
            lookup.forgetLookupTables(); secondServes(deactivated)
            const dead = await lookup.lookupTables({ getAddressLookupTable: async () => ({ context: { slot: 1 }, value: new AddressLookupTableAccount({ key, state: AddressLookupTableAccount.deserialize(deactivated) }) }) } as unknown as Conn)
            t('a DEACTIVATED table (deactivationSlot set) is not used, whatever both endpoints say', dead.length === 0, `${dead.length} table(s)`)
        }
        {
            const pinned = await lookup.tableHash(addrs)
            process.env.NEXT_PUBLIC_LOOKUP_TABLE_HASH = pinned
            let asked = 0
            ;(second as { getAccountInfo: unknown }).getAccountInfo = async () => { asked++; return null }
            lookup.forgetLookupTables()
            const pinnedLie = await lookup.lookupTables(primaryServes(permuted))
            t('pinned hash, the primary permutes, the second unreachable: NO table (the pin refuses it)', pinnedLie.length === 0 && asked === 0, `tables ${pinnedLie.length}, second asked ${asked}×`)
            lookup.forgetLookupTables()
            ;(second as { getAccountInfo: unknown }).getAccountInfo = async () => { asked++; return { data: tableBytes(permuted), owner: PublicKey.default, lamports: 1, executable: false, rentEpoch: 0 } }
            const pinnedHonest = await lookup.lookupTables(primaryServes(addrs))
            t('pinned hash, the primary honest, the second hostile (a permuted copy): the table IS used and the second was never asked', pinnedHonest.length === 1 && asked === 0, `tables ${pinnedHonest.length}, second asked ${asked}×`)
            t('the hash is 64 hex characters and changes with one address', /^[0-9a-f]{64}$/.test(pinned) && await lookup.tableHash(permuted) !== pinned)
            const { createHash } = await import('node:crypto')
            t('tableHash is sha256 over the addresses\' 32 bytes in table order (a second implementation agrees; reversed order does not)',
                pinned === createHash('sha256').update(Buffer.concat(addrs.map(k => k.toBuffer()))).digest('hex') && pinned !== createHash('sha256').update(Buffer.concat([...addrs].reverse().map(k => k.toBuffer()))).digest('hex'))
            process.env.NEXT_PUBLIC_LOOKUP_TABLE_HASH = ` ${pinned.toUpperCase()}\n`
            lookup.forgetLookupTables(); asked = 0
            const pinnedUpper = await lookup.lookupTables(primaryServes(addrs))
            t('the pin in upper case with whitespace around it still names the table (trimmed, lower-cased)', pinnedUpper.length === 1 && asked === 0, `tables ${pinnedUpper.length}`)
            {
                const cryptoObj = globalThis.crypto as unknown as Record<string, unknown>
                const desc = Object.getOwnPropertyDescriptor(cryptoObj, 'subtle')
                Object.defineProperty(cryptoObj, 'subtle', { value: undefined, configurable: true })
                let noSubtle: string | null = null
                try { noSubtle = await lookup.tableHash(addrs) } catch { noSubtle = null } finally { if (desc) Object.defineProperty(cryptoObj, 'subtle', desc); else delete cryptoObj.subtle }
                t('tableHash gives the pin with crypto.subtle UNDEFINED (an insecure origin): the hash is computed in JS, not with the Web Crypto API', noSubtle === pinned && typeof (globalThis.crypto as unknown as { subtle?: unknown }).subtle !== 'undefined', noSubtle === null ? 'threw' : noSubtle === pinned ? 'equal' : 'differs')
            }
            delete process.env.NEXT_PUBLIC_LOOKUP_TABLE_HASH
        }
        ;(second as { getAccountInfo: unknown }).getAccountInfo = realGai
        lookup.forgetLookupTables()
    }

    // the IPFS rule: only plain segments after the CID — `..` walked out of /ipfs/ to any path of the public gateway, /ipns/ would be mutable
    const cid = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
    const srcOf = (uri: string) => metadata.documentSources(uri)
    const honest = srcOf(`ipfs://${cid}/image.png`), honestHttps = srcOf(`https://nftstorage.link/ipfs/${cid}/a/b.json`), bare = srcOf(`ipfs://${cid}`)
    const walked = srcOf(`ipfs://${cid}/../../x`), walked2 = srcOf(`https://ipfs.io/ipfs/${cid}/a/../../ipns/name`), dot = srcOf(`ipfs://${cid}/./x`), query = srcOf(`ipfs://${cid}/x?y=1`)
    const asHost = 'bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'   // the same id as a gateway writes it into a host name
    const keeps = (u: string, path: string) => u.endsWith(`/ipfs/${cid}${path && '/' + path}`) || (new URL(u).host.startsWith(`${asHost}.ipfs.`) && new URL(u).pathname === `/${path}`)
    t('an honest ipfs:// and https://…/ipfs/ path keeps its segments at every address it is asked for — the three gateways\' paths and the id\'s own host on two of them; a bare CID too',
        honest.urls.length === 5 && honest.urls.every(u => keeps(u, 'image.png')) && honestHttps.urls.length === 5 && honestHttps.urls.every(u => keeps(u, 'a/b.json')) && bare.urls.length === 5 && bare.urls.every(u => keeps(u, '')) && honest.host === null)
    t('`..`, `.` and a query after the CID yield no source at all (never a request to the gateway\'s root or an /ipns/ name)',
        walked.urls.length === 0 && walked2.urls.length === 0 && dot.urls.length === 0 && query.urls.length === 0 && walked.host === null, `${walked.urls.length} ${walked2.urls.length} ${dot.urls.length} ${query.urls.length}`)

    // A PRICE IS ONE ENDPOINT'S WORD. The second built-in endpoint was measured up to 25 slots behind the first, so an honest pair of
    // readings disagrees; a quote's price, its fee settings and its config take no second opinion. The hostile second copies are served
    // below: every quote is made and the second endpoint is asked for nothing. The second endpoint's bytes are a real Anchor-encoded
    // account of the SDK's own layout; the primary's reading is stubbed on the SDK object.
    if (second) {
        const realGai = second.getAccountInfo
        let askedSecond = 0
        const serve = (data: Buffer | null) => { (second as { getAccountInfo: unknown }).getAccountInfo = async () => { askedSecond++; return data ? { data, owner: PublicKey.default, lamports: 1, executable: false, rentEpoch: 0 } : null } }
        const conn = connection as unknown as Record<string, unknown>
        const savedConn = { gai: conn.getAccountInfo, slot: conn.getSlot, bt: conn.getBlockTime }
        const savedQuotes = { swapQuote: (dbc.client as any).pool.swapQuote, getQuote: (damm.cpAmm as any).getQuote }
        conn.getAccountInfo = async () => null                 // no fee account: no referral, no network
        conn.getSlot = async () => 1; conn.getBlockTime = async () => 1_700_000_100
        ;(dbc.client as any).pool.swapQuote = () => ({ outputAmount: new BN(1), minimumAmountOut: new BN(1), tradingFee: new BN(0), protocolFee: new BN(0) })
        ;(damm.cpAmm as any).getQuote = () => ({ swapOutAmount: new BN(1), minSwapOutAmount: new BN(1), totalFee: new BN(0), priceImpact: 0 })
        dbc.forgetFeeAccounts()
        const zeroOf = (ty: any, types: any[]): any => {   // the zero value of an IDL type, so an account can be encoded whole
            if (typeof ty === 'string') return ty === 'bool' ? false : ty === 'pubkey' ? PublicKey.default : ty === 'string' ? '' : ['u8', 'u16', 'u32', 'i8', 'i16', 'i32'].includes(ty) ? 0 : new BN(0)
            if (ty.array) return Array.from({ length: ty.array[1] }, () => zeroOf(ty.array[0], types))
            if (ty.vec) return []
            if (ty.option) return null
            const def = types.find((x: any) => x.name === ty.defined.name)
            return def.type.kind === 'struct' ? Object.fromEntries(def.type.fields.map((f: any) => [f.name, zeroOf(f.type, types)])) : { [def.type.variants[0].name]: {} }
        }
        const encode = (program: any, name: string, patch: (o: any) => void): Buffer => {   // Anchor's coder encodes into 1,000 bytes; a DAMM pool is larger
            const acc = program.idl.accounts.find((a: any) => a.name === name), obj = zeroOf({ defined: { name } }, program.idl.types); patch(obj)
            const buf = Buffer.alloc(8192), len = program.coder.accounts.accountLayouts.get(name).layout.encode(obj, buf)
            return Buffer.concat([Buffer.from(acc.discriminator), buf.subarray(0, len)])
        }
        const root2 = new BN('18446744073709551616'), off = (ppm: number) => root2.muln(1_000_000 + ppm).divn(1_000_000)
        const outcome = async (p: Promise<unknown>) => { try { await p; return 'quoted' } catch (e) { return (e as Error).message.slice(0, 30) } }
        const dbcState = (dbc.client as any).state, cp = damm.cpAmm as any
        const realGetPool = dbcState.getPool, realFetch = cp.fetchPoolState
        dbcState.getPool = async () => { const v = zeroOf({ defined: { name: 'virtualPool' } }, dbcState.program.idl.types); v.poolState.sqrtPrice = root2; return v }
        cp.fetchPoolState = async () => { const v = zeroOf({ defined: { name: 'pool' } }, cp._program.idl.types); v.sqrtPrice = root2; v.tokenAMint = QUOTES.SOL.mint; return v }
        const found = { address: Keypair.generate().publicKey, configAddress: Keypair.generate().publicKey, quote: QUOTES.SOL } as unknown as import('../lib/dbc.ts').FoundPool
        const dp = { address: Keypair.generate().publicKey, aIsBase: false } as unknown as import('../lib/damm.ts').DammPool
        serve(encode(dbcState.program, 'virtualPool', o => { o.poolState.sqrtPrice = off(200_000) }))
        const dbcLie = await outcome(dbc.quoteSwap({ found, amountInRaw: new BN(1e9), sell: false, slippageBps: 100 }))
        serve(encode(cp._program, 'pool', o => { o.sqrtPrice = off(200_000) }))
        const dammLie = await outcome(damm.quoteDammSwap({ damm: dp, quote: QUOTES.SOL, amountInRaw: new BN(1e9), sell: false, slippageBps: 100 }))
        t('the second endpoint\'s pool account carries sqrtPrice × 1.2: quoteSwap and quoteDammSwap quote from the first endpoint\'s reading', dbcLie === 'quoted' && dammLie === 'quoted', `${dbcLie} / ${dammLie}`)
        serve(encode(dbcState.program, 'virtualPool', o => { o.poolState.sqrtPrice = root2; o.poolState.activationPoint = new BN(1) }))
        const dbcClock = await outcome(dbc.quoteSwap({ found, amountInRaw: new BN(1e9), sell: false, slippageBps: 100 }))
        serve(encode(cp._program, 'pool', o => { o.sqrtPrice = root2; o.tokenAMint = QUOTES.SOL.mint; o.activationPoint = new BN(1) }))
        const dammClock = await outcome(damm.quoteDammSwap({ damm: dp, quote: QUOTES.SOL, amountInRaw: new BN(1e9), sell: false, slippageBps: 100 }))
        serve(encode(cp._program, 'pool', o => { o.sqrtPrice = root2; o.tokenAMint = QUOTES.SOL.mint; o.poolFees.protocolFeePercent = 1 }))
        const dammFees = await outcome(damm.quoteDammSwap({ damm: dp, quote: QUOTES.SOL, amountInRaw: new BN(1e9), sell: false, slippageBps: 100 }))
        t('the same price but another activationPoint (DBC and DAMM) or other DAMM poolFees at the second: quoted all the same', dbcClock === 'quoted' && dammClock === 'quoted' && dammFees === 'quoted', `${dbcClock} / ${dammClock} / ${dammFees}`)
        serve(encode(dbcState.program, 'poolConfig', () => {}))
        const dbcOther = await outcome(dbc.quoteSwap({ found, amountInRaw: new BN(1e9), sell: false, slippageBps: 100 }))
        serve(encode(cp._program, 'config', () => {}))
        const dammOther = await outcome(damm.quoteDammSwap({ damm: dp, quote: QUOTES.SOL, amountInRaw: new BN(1e9), sell: false, slippageBps: 100 }))
        t('an account of another type at the second: both quoted', dbcOther === 'quoted' && dammOther === 'quoted', `${dbcOther} / ${dammOther}`)
        serve(encode(cp._program, 'pool', o => { o.sqrtPrice = root2; o.tokenAMint = QUOTES.SOL.mint }))
        const dammSame = await outcome(damm.quoteDammSwap({ damm: dp, quote: QUOTES.SOL, amountInRaw: new BN(1e9), sell: false, slippageBps: 100 }))
        t('an identical DAMM copy at the second: quoted — and in all eight cases the second endpoint was asked for no account', dammSame === 'quoted' && askedSecond === 0, `${dammSame}, second asked ${askedSecond}×`)
        {
            const cfgHonest = encode(dbcState.program, 'poolConfig', () => {})
            const cfgBent = encode(dbcState.program, 'poolConfig', o => { o.poolFees.baseFee.cliffFeeNumerator = new BN(1) })   // one field: the ramp's start
            const samePool = encode(dbcState.program, 'virtualPool', o => { o.poolState.sqrtPrice = root2 })
            const primaryServesConfig = (bytes: Buffer) => { conn.getAccountInfo = async () => ({ data: bytes, owner: PublicKey.default, lamports: 1, executable: false, rentEpoch: 0 }) }
            const disputed = Keypair.generate().publicKey, agreed = Keypair.generate().publicKey
            primaryServesConfig(cfgHonest); serve(cfgBent)
            const cfg1 = await dbc.poolConfigOf(disputed)
            serve(samePool)
            const bent = await outcome(dbc.quoteSwap({ found: { ...found, configAddress: disputed }, amountInRaw: new BN(1e9), sell: false, slippageBps: 100 }))
            primaryServesConfig(cfgHonest); serve(cfgHonest)
            const cfg2 = await dbc.poolConfigOf(agreed)
            serve(samePool)
            const same = await outcome(dbc.quoteSwap({ found: { ...found, configAddress: agreed }, amountInRaw: new BN(1e9), sell: false, slippageBps: 100 }))
            t('the config the second holds differs in one field: nobody asks it — the first endpoint\'s copy is the config and the quote is made', cfg1 !== null && bent === 'quoted' && askedSecond === 0, `cfg ${cfg1 === null ? 'NULL' : 'decoded'}; ${bent}; second asked ${askedSecond}×`)
            t('the same config bytes at both endpoints: the quote is made', cfg2 !== null && same === 'quoted' && askedSecond === 0, same)
            const flaky = Keypair.generate().publicKey
            conn.getAccountInfo = async () => { throw new Error('fetch failed') }
            const first = await dbc.poolConfigOf(flaky).then(c => c === null ? 'no config' : 'decoded', () => 'failed')
            primaryServesConfig(cfgHonest); serve(cfgHonest)
            const second2 = await dbc.poolConfigOf(flaky)
            t('a config read that failed (a hiccup) is a failure to its caller and is asked again on the next read — not remembered, and not answered, as "no config"', first === 'failed' && second2 !== null, `${first} then ${second2 === null ? 'null' : 'decoded'}`)
            conn.getAccountInfo = async () => null
        }
        conn.getAccountInfo = savedConn.gai; conn.getSlot = savedConn.slot; conn.getBlockTime = savedConn.bt
        ;(dbc.client as any).pool.swapQuote = savedQuotes.swapQuote; (damm.cpAmm as any).getQuote = savedQuotes.getQuote
        dbc.forgetFeeAccounts()
        dbcState.getPool = realGetPool; cp.fetchPoolState = realFetch
        ;(second as { getAccountInfo: unknown }).getAccountInfo = realGai
    }
}

console.log('\n' + line('='))
console.log(failures === 0 ? `${checks} CHECKS, ALL PASS.` : `${failures} OF ${checks} CHECKS FAILED.`)
console.log(line('='))
process.exit(failures === 0 ? 0 : 1)
