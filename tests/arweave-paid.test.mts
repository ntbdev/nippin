// The paid upload route's retry logic, against a fake Turbo service — the
// real one is never reached from here.
//
//   node tests/run.mjs arweave-paid.test
//
// What is checked: one payment per launch however often the user
// clicks — the same Uploader, a new Uploader (the next click), a new
// module state with the tab's storage (a reload) — the pending credit is
// picked up when it lands, and the id travels uncut.
import { readFileSync } from 'node:fs'
import { Keypair } from '@solana/web3.js'
import bs58 from 'bs58'
import { Uploader, loadPendingTopUp, savePendingTopUp, TOP_UP_FORGET_MS, type Payer, type PaidQuote, type TopUpChain } from '../lib/arweave.ts'
import { Transaction } from '@solana/web3.js'
import { signing, nameOf } from './fixtures/fake-turbo.mts'

let checks = 0, failed = 0
const ok = (c: boolean, what: string, detail = '') => { checks++; if (!c) failed++; console.log(`  ${c ? 'OK  ' : 'FAIL'}  ${what}${detail ? `  — ${detail}` : ''}`) }

// --- the fake service -------------------------------------------------------
const log: string[] = []
let fundStatus: 'pending' | 'confirmed' | 'failed' = 'pending'
let transfers = 0
const fakeTurbo = {
    // the free route refuses for payment; the paid key (privateKey given) uploads
    async upload(_p: unknown) {
        if (freeRoute) { log.push('upload:free'); throw new Error('402 Payment Required: free tier exhausted') }
        log.push('upload:paid'); return { id: 'ITEM' + (++items), winc: '1234' }
    },
    async topUpWithTokens() { throw new Error('the SDK must not build the transfer') },
    async getTurboCryptoWallets() { return { solana: Keypair.generate().publicKey.toBase58() } },
    async submitFundTransaction(p: { txId: string }) {
        log.push(`ask:${p.txId.slice(0, 4)}`)
        return { id: p.txId, status: fundStatus, winc: fundStatus === 'confirmed' ? '99999' : '0', quantity: '1', owner: 'w', token: 'solana' }
    },
}
signing(fakeTurbo)
let freeRoute = true, items = 0
// the free route signs with a fresh throwaway key too; the PAID client is the one whose key received a transfer
const paidKeys = new Set<string>()
const isPaidClient = (cfg: { privateKey?: string }) => Boolean(cfg.privateKey) && paidKeys.has(Keypair.fromSecretKey(bs58.decode(cfg.privateKey!)).publicKey.toBase58())
const factory = { authenticated: (cfg: { privateKey?: string }) => { freeRoute = !isPaidClient(cfg); return fakeTurbo as never } }
const quote = async (_b: number[]): Promise<PaidQuote> => ({ lamports: 500_000, winc: '1000', perSolWinc: '2000' })
const wallet = Keypair.generate()
// the wallet signs the transfer it is handed (and records the throwaway key the memo names)
const signTransaction = async <T,>(t: T): Promise<T> => {
    const tx = t as unknown as Transaction
    const memo = tx.instructions.find(ix => ix.keys.length === 0)!.data.toString()
    paidKeys.add(memo.replace('turboCreditDestinationAddress=', ''))
    log.push(`sign:${tx.instructions.length}ix`)
    tx.sign(wallet)
    return t
}
const payer: Payer = { wallet: { publicKey: wallet.publicKey, signTransaction }, rpcUrl: 'http://127.0.0.1:1', plannedBytes: [1000, 2000] }
// the chain, faked: a blockhash, a broadcast that counts, a memory of what was broadcast
const broadcast = new Set<string>()
let sendThrows = false
const fakeChain = (): TopUpChain => ({
    latestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1_000 }),
    sendRaw: async (bytes) => {
        transfers++
        const tx = Transaction.from(bytes)
        const sig = bs58.encode(tx.signature!)
        log.push(`transfer:${sig.slice(0, 4)}`)
        if (sendThrows) throw new Error('network: the send never left')
        broadcast.add(sig)
        return sig
    },
    known: async (txId) => broadcast.has(txId),
})
const chain = fakeChain
const data = new Uint8Array(100)

// a tab's sessionStorage
const store = new Map<string, string>()
;(globalThis as any).sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } }
savePendingTopUp(null)

console.log('\n1. THE FIRST CLICK: free refused, one transfer, the credit does not land in time')
{
    const up = new Uploader(payer, { factory, quote, chain, waitMs: 10 })
    const r = await up.upload(data, 'image/png')
    ok(!r.ok && r.error === 'arweavePaidPending', 'the result says the payment is pending, not failed', !r.ok ? r.error : 'ok?!')
    ok(!r.ok && String(r.params?.id).length >= 86, 'the full transaction id is in the message (a real signature, not cut)', !r.ok ? String(r.params?.id).length + ' chars' : '')
    ok(transfers === 1, 'exactly one transfer was sent', `${transfers}`)
    const p = loadPendingTopUp()
    ok(p !== null && p.lamports === 500_000 && broadcast.has(p.txId) && typeof p.sentAt === 'number', 'the payment is remembered with its key, id, amount and time — the id is the one that was broadcast')
    ok(log.indexOf(log.find(l => l.startsWith('sign'))!) < log.indexOf(log.find(l => l.startsWith('transfer'))!), 'the wallet signed before the broadcast (the record is written in between)')
    ok(store.has('nippin.arweave.pendingTopUp'), 'and written to the tab\'s storage')
    ok(!up.paid, 'nothing was uploaded on credit yet')
}

console.log('\n2. THE SECOND CLICK (a new Uploader): still pending — no second transfer')
{
    const up = new Uploader(payer, { factory, quote, chain, waitMs: 10 })
    log.length = 0
    const r = await up.upload(data, 'image/png')
    ok(!r.ok && r.error === 'arweavePaidPending', 'still pending', !r.ok ? r.error : 'ok?!')
    ok(transfers === 1, 'NO second transfer', `${transfers} in all`)
    ok(broadcast.size > 0 && log.some(l => l.startsWith('ask:') && l.slice(4) === [...broadcast][0].slice(0, 4)), 'the service was asked about the FIRST transaction', log.join(' '))
}

console.log('\n3. A RELOAD (module state gone, the tab\'s storage kept): the credit has landed — resumed, uploads run on it')
{
    // simulate the reload: wipe the module's memory, keep the storage
    const raw = store.get('nippin.arweave.pendingTopUp')!
    savePendingTopUp(null); store.set('nippin.arweave.pendingTopUp', raw)
    fundStatus = 'confirmed'
    const up = new Uploader(payer, { factory, quote, chain, waitMs: 10 })
    log.length = 0
    const r1 = await up.upload(data, 'image/png')
    ok(r1.ok && !r1.free && nameOf(r1.id) === 'ITEM1', 'the first file is uploaded on the credit', r1.ok ? `${nameOf(r1.id)} winc ${r1.winc}` : r1.error)
    ok(transfers === 1, 'still exactly one transfer for the whole launch', `${transfers}`)
    ok(up.paid && up.paidLamports === 500_000 && up.paidWinc === '99999', 'the Uploader knows what the wallet paid and what was credited', `${up.paidLamports} lamports, winc ${up.paidWinc}`)
    ok(loadPendingTopUp()?.credited === true && store.has('nippin.arweave.pendingTopUp'), 'the record is kept once credited, marked so, for the clicks still to come')
    const r2 = await up.upload(data, 'application/json')
    ok(r2.ok && nameOf(r2.id) === 'ITEM2' && !log.some(l => l.startsWith('transfer')), 'the next file of the launch uploads on the same credit, no new payment', log.filter(l => l.startsWith('transfer')).join(' ') || 'no transfer')
}

console.log('\n4. THE SERVICE CALLS A TRANSFER FAILED: the record is dropped, the id stays as the receipt, the next click may pay afresh')
{
    savePendingTopUp(null)   // the credit of section 3 is spent (an upload on it would answer 402 and drop the record); a fresh launch
    fundStatus = 'failed'
    const up = new Uploader(payer, { factory, quote, chain, waitMs: 10 })
    const r = await up.upload(data, 'image/png')
    ok(!r.ok && r.error === 'arweavePaidFailed' && broadcast.has(String(r.params?.id)), 'failed, with the transaction id', !r.ok ? `${r.error} ${String(r.params?.msg)} ${String(r.params?.id).slice(0, 6)}` : '')
    ok(loadPendingTopUp() === null, 'nothing pending any more')
    ok(transfers === 2, 'this click paid once (a fresh payment, since none was pending)', `${transfers} in all`)
}

console.log('\n5. THE WALLET DECLINES: no record, nothing remembered')
{
    const declining: Payer = { ...payer, wallet: { publicKey: wallet.publicKey, signTransaction: async () => { throw new Error('User rejected the request.') } } }
    const up = new Uploader(declining, { factory, quote, chain, waitMs: 10 })
    const r = await up.upload(data, 'image/png')
    ok(!r.ok && r.error === 'arweavePaidDeclined', 'declined is declined', !r.ok ? r.error : '')
    ok(loadPendingTopUp() === null, 'and nothing is remembered')
}

console.log('\n5a. THE WALLET RETURNS ANOTHER TRANSFER: refused before the broadcast, nothing remembered')
{
    // the wallet hands back a transfer of the same shape with the lamports tenfold and the memo kept
    const { SystemProgram, PublicKey } = await import('@solana/web3.js')
    const tampering: Payer = { ...payer, wallet: { publicKey: wallet.publicKey, signTransaction: async <T,>(t: T): Promise<T> => {
        const tx = t as unknown as Transaction
        const memo = tx.instructions.find(ix => ix.keys.length === 0)!
        const transfer = tx.instructions.find(ix => ix.keys.length > 0)!
        const other = new Transaction({ feePayer: tx.feePayer!, blockhash: tx.recentBlockhash!, lastValidBlockHeight: tx.lastValidBlockHeight! })
        other.add(SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: new PublicKey(transfer.keys[1].pubkey), lamports: 5_000_000 }))   // tenfold
        other.add(memo)
        other.sign(wallet)
        return other as unknown as T
    } } }
    const before = { transfers, broadcast: broadcast.size }
    const up = new Uploader(tampering, { factory, quote, chain, waitMs: 10 })
    const r = await up.upload(data, 'image/png')
    ok(!r.ok && r.error === 'arweavePaidFailed' && /other than the top-up/.test(String(r.params?.msg)), 'the tampered transfer is refused with its own sentence', !r.ok ? `${r.error}: ${String(r.params?.msg).slice(0, 60)}` : 'ok?!')
    ok(transfers === before.transfers && broadcast.size === before.broadcast, 'nothing was broadcast', `${transfers - before.transfers} transfer(s)`)
    ok(loadPendingTopUp() === null, 'and nothing is remembered (the record is written only after the compare)')
}

console.log('\n5b. THE WALLET DOES NOT SIGN AND DID NOT DECLINE: said as the wallet\'s failure, not as the service\'s; nothing remembered')
{
    // what a wallet adapter puts around whatever its sign step threw (`.error`), and what the mobile protocol does (`.cause`)
    const wrapped = (inner: unknown, message = 'sign failed') => Object.assign(new Error(message), { name: 'WalletSignTransactionError', error: inner })
    const caused = (inner: unknown, message = 'sign failed') => Object.assign(new Error(message, { cause: inner }), { name: 'WalletSignTransactionError' })
    const answering = async (thrown: unknown) => {
        savePendingTopUp(null)
        const notSigning: Payer = { ...payer, wallet: { publicKey: wallet.publicKey, signTransaction: async () => { throw thrown } } }
        const up = new Uploader(notSigning, { factory, quote, chain, waitMs: 10 })
        const before = transfers
        const r = await up.upload(data, 'image/png')
        return { key: r.ok ? 'ok?!' : r.error, params: r.ok ? undefined : r.params, clean: transfers === before && loadPendingTopUp() === null && up.paidLamports === 0 && up.signedTopUps.length === 0 && !up.paid }
    }
    const locked = await answering(new Error('the device is locked'))
    ok(locked.key === 'arweavePaidNotSigned' && locked.params === undefined, 'a sign step that fails is "the wallet did not sign the payment, so nothing was paid" — not "the upload service did not answer" — and carries no raw message', `${locked.key} ${JSON.stringify(locked.params ?? null)}`)
    ok(locked.clean, '…nothing was sent, nothing is remembered, nothing was paid')
    const underWrapper = [await answering(wrapped(new Error('The wallet session was closed before connection.'))), await answering(wrapped(undefined, '')), await answering('no wallet answered')]
    ok(underWrapper.every(a => a.key === 'arweavePaidNotSigned' && a.clean), 'the same under the adapter\'s wrapper, with no message at all, and for a thrown text', underWrapper.map(a => a.key).join(' '))
    const declines = [
        await answering(wrapped(Object.assign(new Error('Transaction rejected'), { code: 4001 }), 'Transaction rejected')), await answering(caused(Object.assign(new Error('not signed'), { code: -3 }))),
        await answering(new Error('Approval Denied')), await answering(wrapped(Object.assign(new Error('x'), { code: 4001 }))),
    ]
    ok(declines.every(a => a.key === 'arweavePaidDeclined' && a.clean), 'a decline is read the way every send reads one: a provider\'s code 4001 under the wrapper, the mobile protocol\'s -3 at .cause, "Transaction rejected", "Approval Denied"', declines.map(a => a.key).join(' '))
    const always = [await answering(new Error('User rejected the request.')), await answering(new Error('The user rejected the request')), await answering(new Error('cancel'))]
    ok(always.every(a => a.key === 'arweavePaidDeclined' && a.clean), '…and the words this path has always read as a decline still are one', always.map(a => a.key).join(' '))
    const dict = String(readFileSync(new URL('../lib/i18n.tsx', import.meta.url), 'utf8'))
    ok(/^    arweavePaidNotSigned: 'The wallet did not sign the payment, so nothing was paid\. Press Launch again; if it happens again, check your wallet\.',$/m.test(dict)
        && /^    arweavePaidNotSigned: '钱包没有为这笔付款签名，所以没有支付任何费用。请再次点击“发行”；如果再次发生，请检查你的钱包。',$/m.test(dict), 'the sentence stands in both languages, word for word')
}

console.log('\n6. THE SEND NEVER LEAVES (signed, then the network fails): the record exists, and is forgotten once the chain has never seen it for long enough')
{
    fundStatus = 'pending'; sendThrows = true
    const up = new Uploader(payer, { factory, quote, chain, waitMs: 10 })
    const r = await up.upload(data, 'image/png')
    ok(!r.ok && r.error === 'arweavePaidFailed', 'the failed send is reported', !r.ok ? `${r.error}: ${String(r.params?.msg).slice(0, 40)}` : '')
    const p = loadPendingTopUp()
    ok(p !== null && !broadcast.has(p.txId), 'the record was written before the broadcast — it names a signature the chain never saw')
    sendThrows = false
    // a minute later: still remembered (the chain may just be slow), no second payment
    const up2 = new Uploader(payer, { factory, quote, chain, waitMs: 10 })
    const before = transfers
    await up2.upload(data, 'image/png')
    ok(transfers === before, 'within the forget window the record is resumed, not paid again', `${transfers - before} new transfers`)
    // ten minutes later: the chain has never seen it → forgotten, paid afresh
    savePendingTopUp({ ...p!, sentAt: Date.now() - TOP_UP_FORGET_MS - 1 })
    fundStatus = 'confirmed'
    const up3 = new Uploader(payer, { factory, quote, chain, waitMs: 10 })
    const r3 = await up3.upload(data, 'image/png')
    ok(r3.ok && transfers === before + 1, 'past the forget window a never-seen record is dropped and the launch pays once, afresh', r3.ok ? 'uploaded' : r3.error)
}

console.log('\n7. THE MONEY BOUNDS: the transfer carries the QUOTED lamports, a quote over the cap sends nothing, the quote\'s own arithmetic')
{
    const { SystemProgram } = await import('@solana/web3.js')
    const { PAID_UPLOAD_MAX_LAMPORTS } = await import('../lib/gateways.ts')
    const { quotePaid, PAID_TOP_UP_BUFFER, DATA_ITEM_OVERHEAD } = await import('../lib/arweave.ts')
    ok(PAID_UPLOAD_MAX_LAMPORTS === 20_000_000, 'the most a launch may pay for its uploads is 0.02 SOL: 20,000,000 lamports', `${PAID_UPLOAD_MAX_LAMPORTS}`)
    const SERVICE = Keypair.generate().publicKey.toBase58()
    const savedWallets = fakeTurbo.getTurboCryptoWallets
    fakeTurbo.getTurboCryptoWallets = async () => ({ solana: SERVICE })
    const handed: { to: string; lamports: bigint; memo: string }[] = [], sent: bigint[] = []
    const transferOf = (tx: Transaction) => tx.instructions.find(ix => ix.programId.equals(SystemProgram.programId))!
    const reading: Payer = { ...payer, wallet: { publicKey: wallet.publicKey, signTransaction: async <T,>(t: T): Promise<T> => {
        const tx = t as unknown as Transaction
        handed.push({ to: transferOf(tx).keys[1].pubkey.toBase58(), lamports: transferOf(tx).data.readBigUInt64LE(4), memo: tx.instructions.find(ix => ix.keys.length === 0)!.data.toString() })
        return signTransaction(t)
    } } }
    const readingChain = (): TopUpChain => { const c = fakeChain(); return { ...c, sendRaw: async (bytes) => { sent.push(transferOf(Transaction.from(bytes)).data.readBigUInt64LE(4)); return c.sendRaw(bytes) } } }
    const quoting = (lamports: number) => async (_b: number[]): Promise<PaidQuote> => ({ lamports, winc: '1000', perSolWinc: '2000' })
    try {
        // (a) the transfer's amount
        savePendingTopUp(null); fundStatus = 'confirmed'; sendThrows = false
        const t0 = transfers
        const up = new Uploader(reading, { factory, quote: quoting(777_777), chain: readingChain, waitMs: 10 })
        const r = await up.upload(data, 'image/png')
        ok(r.ok && transfers === t0 + 1, 'a launch quoted 777,777 lamports pays once and uploads on the credit', r.ok ? `${transfers - t0} transfer` : r.error)
        ok(handed.length === 1 && handed[0].lamports === 777_777n && handed[0].to === SERVICE, 'the transfer the wallet is handed carries exactly the quoted lamports, to the service\'s wallet', handed[0] ? `${handed[0].lamports} lamports` : 'nothing handed')
        ok(sent.length === 1 && sent[0] === 777_777n, 'the transfer that is broadcast carries the same figure', `${sent[0]}`)
        ok(up.paidLamports === 777_777 && loadPendingTopUp()?.lamports === 777_777, 'what the Uploader reports as paid and what the record remembers is that figure too', `${up.paidLamports} / ${loadPendingTopUp()?.lamports}`)
        ok(/^turboCreditDestinationAddress=[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(handed[0]?.memo ?? ''), 'the memo names the throwaway key the credit goes to, and nothing else')
        // (b) the cap: one lamport over it, nothing reaches the wallet; exactly at it, the launch pays
        savePendingTopUp(null)
        const n1 = handed.length, t1 = transfers
        const over = new Uploader(reading, { factory, quote: quoting(PAID_UPLOAD_MAX_LAMPORTS + 1), chain: readingChain, waitMs: 10 })
        const ro = await over.upload(data, 'image/png')
        ok(!ro.ok && ro.error === 'arweavePaidTooExpensive' && ro.params?.sol === '0.0200' && ro.params?.max === '0.02', 'a quote one lamport over the cap is refused, naming the quote and the cap', !ro.ok ? `${ro.error} ${JSON.stringify(ro.params)}` : 'uploaded?!')
        ok(handed.length === n1 && transfers === t1 && loadPendingTopUp() === null, '… nothing was handed to the wallet, nothing was sent, nothing is remembered', `${handed.length - n1} handed, ${transfers - t1} sent`)
        const at = new Uploader(reading, { factory, quote: quoting(PAID_UPLOAD_MAX_LAMPORTS), chain: readingChain, waitMs: 10 })
        const ra = await at.upload(data, 'image/png')
        ok(ra.ok && handed.length === n1 + 1 && handed.at(-1)!.lamports === 20_000_000n && sent.at(-1) === 20_000_000n, 'a quote exactly at the cap is paid: the transfer carries 20,000,000 lamports', ra.ok ? `${handed.at(-1)?.lamports}` : ra.error)
        savePendingTopUp(null)
        // (c) the quote's arithmetic, the service's two answers stubbed: lamports = ceil(winc ÷ winc-per-SOL × 1e9 × 1.25)
        const { TurboFactory } = await import('@ardrive/turbo-sdk/web')
        const factoryObject = TurboFactory as unknown as { unauthenticated: unknown }
        const savedUnauthenticated = factoryObject.unauthenticated
        const askedFor: number[][] = []
        let perSol = '4000000000', each = '1000000'
        factoryObject.unauthenticated = () => ({
            getUploadCosts: async (p: { bytes: number[] }) => { askedFor.push(p.bytes); return p.bytes.map(() => ({ winc: each })) },
            getWincForToken: async (_p: { tokenAmount: number }) => ({ winc: perSol }),
        })
        try {
            const q = await quotePaid([1_000, 50_000])
            ok(PAID_TOP_UP_BUFFER === 1.25 && DATA_ITEM_OVERHEAD === 2048, 'the buffer on the quote is 25%, the signed item\'s overhead 2,048 bytes — as literals')
            ok(askedFor.length === 1 && askedFor[0].join() === '3048,52048', 'the service is asked for the signed items\' sizes: each file plus the overhead', askedFor[0]?.join())
            ok(q.lamports === 625_000 && q.winc === '2000000' && q.perSolWinc === '4000000000', '2,000,000 winc at 4,000,000,000 winc per SOL is 500,000 lamports; with the buffer 625,000', `${q.lamports}`)
            each = '1'; const one = await quotePaid([10])
            ok(one.lamports === 1, 'the figure is rounded UP: one winc costs one lamport, not none', `${one.lamports}`)
            perSol = '0'
            ok(await quotePaid([10]).then(() => false, e => /no SOL rate/.test(String(e))), 'a service that names no SOL rate is an error, not a free upload')
        } finally { factoryObject.unauthenticated = savedUnauthenticated }
    } finally { fakeTurbo.getTurboCryptoWallets = savedWallets; savePendingTopUp(null) }
}

console.log('\n8. THE PAID ROUTE FAILS BEFORE ANY PAYMENT: "nothing was paid", no raw error, no receipt that does not exist')
{
    // the service answers the price request with something the app cannot read
    savePendingTopUp(null)
    freeRoute = true
    const before = transfers
    const broken = async (): Promise<PaidQuote> => { throw new TypeError("Cannot read properties of undefined (reading 'toString')") }
    const up = new Uploader(payer, { factory, quote: broken, chain, waitMs: 10 })
    const r = await up.upload(data, 'image/png')
    ok(!r.ok && r.error === 'arweavePaidNotStarted' && r.params === undefined, 'a failure before the transfer was built has its own key and carries no raw message', !r.ok ? `${r.error} ${JSON.stringify(r.params ?? null)}` : 'ok?!')
    ok(transfers === before && loadPendingTopUp() === null && up.paidLamports === 0, 'nothing was sent, nothing is remembered, nothing was paid')
    // …while a failure AFTER the transfer went out keeps the sentence with the receipt
    sendThrows = true
    const up2 = new Uploader(payer, { factory, quote, chain, waitMs: 10 })
    const r2 = await up2.upload(data, 'image/png')
    sendThrows = false
    ok(!r2.ok && r2.error !== 'arweavePaidNotStarted', 'a failure once the transfer was on its way is not "nothing was paid"', !r2.ok ? r2.error : 'ok?!')
    savePendingTopUp(null)
}

console.log('\n9. A FILE OVER THE CEILING IS REFUSED BEFORE ANYTHING IS ASKED')
{
    const { MAX_UPLOAD_BYTES } = await import('../lib/gateways.ts')
    savePendingTopUp(null)
    const asked = log.length, paidBefore = transfers
    const up = new Uploader(payer, { factory, quote, chain, waitMs: 10 })
    const r = await up.upload(new Uint8Array(MAX_UPLOAD_BYTES + 1), 'image/png')
    ok(MAX_UPLOAD_BYTES === 102_400, 'the ceiling of one file is 100 KiB: 102,400 bytes', `${MAX_UPLOAD_BYTES}`)
    ok(!r.ok && r.error === 'arweaveTooLarge' && r.params?.max === 100 && r.params?.size === 100, 'a file of 102,401 bytes: "too large", with the ceiling named', r.ok ? 'uploaded' : `${r.error} ${JSON.stringify(r.params ?? {})}`)
    ok(log.length === asked && transfers === paidBefore && loadPendingTopUp() === null && !up.paid, '…and neither the upload service nor the wallet was asked for anything', `${log.length - asked} call(s), ${transfers - paidBefore} transfer(s)`)
}

console.log('\n10. WHAT THE FORM IS TOLD OF A PAYMENT, AND A TRANSFER THE ENDPOINT REFUSED')
{
    const { SendTransactionError } = await import('@solana/web3.js')
    // a payment that goes through: "paying" is said before the wallet is asked, the transfer is the uploader's, the credit its ground
    savePendingTopUp(null)
    freeRoute = true; fundStatus = 'confirmed'; sendThrows = false
    const order: string[] = []
    const mark = log.length
    const up = new Uploader(payer, { factory, quote, chain, waitMs: 10, onPaying: () => { order.push(log.slice(mark).some(l => l.startsWith('sign:')) ? 'after the wallet' : 'before the wallet') } })
    const r = await up.upload(data, 'image/png')
    const id = loadPendingTopUp()?.txId ?? ''
    ok(r.ok && order.join() === 'before the wallet', 'the paid route says it begins before the wallet is asked, once', order.join())
    ok(up.signedTopUps.length === 1 && up.signedTopUps[0] === id && up.creditedTopUp?.txId === id && up.creditedTopUp.lamports === 500_000, 'the uploader names the transfer the wallet signed and the credited one it uploads on: one and the same', `${up.signedTopUps.length} signed, credited ${up.creditedTopUp?.lamports}`)
    // the next click: a new uploader on the same credited payment signed nothing itself
    freeRoute = true
    const up2 = new Uploader(payer, { factory, quote, chain, waitMs: 10 })
    const r2 = await up2.upload(data, 'image/png')
    ok(r2.ok && up2.signedTopUps.length === 0 && up2.creditedTopUp?.txId === id, 'a click that resumes the payment stands on it and has signed none of its own', `${up2.signedTopUps.length} signed`)
    // the preflight's word that the wallet lacks the SOL: the transfer never left, so nothing is remembered and nothing counts as signed
    savePendingTopUp(null)
    freeRoute = true
    const refusing = (words: string, logs: string[]) => (): TopUpChain => ({ ...fakeChain(), sendRaw: async () => { throw new SendTransactionError({ action: 'send', signature: '', transactionMessage: words, logs }) } })
    const before = transfers
    const short = new Uploader(payer, { factory, quote, chain: refusing('Transaction simulation failed: Error processing Instruction 0: custom program error: 0x1', ['Program log: Transfer: insufficient lamports 100, need 500000']), waitMs: 10 })
    const rs = await short.upload(data, 'image/png')
    ok(!rs.ok && rs.error === 'txInsufficientFunds' && loadPendingTopUp() === null && short.signedTopUps.length === 0 && transfers === before, 'a wallet without the SOL for the transfer: "not enough", no record of a transfer that never left, none counted', !rs.ok ? rs.error : 'ok?!')
    const dead = new Uploader(payer, { factory, quote, chain: refusing('Transaction simulation failed: Blockhash not found', []), waitMs: 10 })
    const rd = await dead.upload(data, 'image/png')
    ok(!rd.ok && rd.error === 'arweavePaidFailed' && loadPendingTopUp() !== null && dead.signedTopUps.length === 1 && rd.params?.id === loadPendingTopUp()!.txId, 'any other refusal may be one endpoint\'s while another took the bytes: the record stays, the transfer counts as signed and the sentence names its id', !rd.ok ? `${rd.error}, ${dead.signedTopUps.length} signed` : 'ok?!')
    savePendingTopUp(null)
    // …while a send that failed without an answer may be out: the record stays and the transfer counts as signed
    sendThrows = true
    const lost = new Uploader(payer, { factory, quote, chain, waitMs: 10 })
    await lost.upload(data, 'image/png')
    ok(loadPendingTopUp() !== null && lost.signedTopUps.length === 1 && lost.signedTopUps[0] === loadPendingTopUp()!.txId, 'a send that got no answer keeps its record and its place among the signed', `${lost.signedTopUps.length} signed`)
    sendThrows = false; savePendingTopUp(null)
    // "402" inside another message is not the service's payment refusal
    const saying = (e: unknown) => {
        const failing = signing({ upload: async (..._args: never[]): Promise<unknown> => { throw e } })
        return new Uploader(null, { factory: { authenticated: () => failing as never } }).upload(data, 'image/png')
    }
    const withStatus = Object.assign(new Error('Insufficient Turbo credits to complete this purchase. Top up your balance and retry.'), { status: 402 })
    const [a, b, c, d] = await Promise.all([saying(new Error('Failed request (Status 402): Payment Required')), saying(withStatus), saying(new Error('upload of 402113 bytes timed out after 30402 ms')), saying(new Error('Failed request (Status 502): Bad Gateway for item 9402aa'))])
    ok(!a.ok && a.error === 'arweaveOverFreeLimit' && !b.ok && b.error === 'arweaveOverFreeLimit', 'the service\'s payment refusal is read off its status, in the SDK\'s words and in its error\'s own field')
    ok(!c.ok && c.error === 'arweaveFailed' && !d.ok && d.error === 'arweaveFailed', 'a 402 that is part of a size, a duration or an id is no payment refusal', `${!c.ok && c.error} / ${!d.ok && d.error}`)
}

console.log(`\n${failed === 0 ? `${checks} CHECKS, ALL PASS` : `${failed} OF ${checks} CHECKS FAILED`}`)
process.exit(failed ? 1 : 0)
