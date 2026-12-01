/**
 * The paid upload route, exercised for real — from YOUR machine.
 *
 * The app's free route (lib/arweave.ts) has a lifetime allowance per
 * network. When it is used up, the launch falls back to the creator's
 * wallet: one SOL transfer to Turbo with a memo that credits a THROWAWAY
 * key, then the throwaway key uploads on those credits. That fallback
 * spends real SOL at upload.ardrive.io and payment.ardrive.io, which no
 * test does: it is written, type-checked and tested against a fake
 * service, and not run end to end before this probe. This script runs it.
 *
 * It spends real SOL on mainnet — a few cents — and writes ~120 KiB of
 * random bytes to Arweave for good. It makes the app's SDK calls in the
 * app's order. One thing differs, on purpose: the first item is 120 KiB,
 * above the size the service takes for free (`freeTier.maxItemBytes`
 * 107,520), where the app's files end at 100 KiB. While a network's
 * free allowance lasts the service charges nothing for an item under
 * that size, credits or not, so only an item above it shows from any
 * network that an upload is drawn from the credits:
 *
 *   1. quote      the service's price for a 120 KiB item and a 2 KiB
 *                 item in winc, and winc per SOL
 *   2. top-up     a transfer of the quoted lamports (× the buffer) to
 *                 Turbo's SOL wallet, memo = the throwaway's address,
 *                 signed by YOUR key — then the service is asked until
 *                 it reports the credit
 *   3. balance    the throwaway key's balance, which must be > 0 now
 *   4. upload     both items from the throwaway key, no funding mode —
 *                 the 120 KiB item charged from the credits (winc > 0),
 *                 the 2 KiB item accepted (free while the network's
 *                 allowance lasts, charged after it), ids returned
 *   5. readable   each item fetched back from turbo-gateway.com,
 *                 byte for byte
 *   6. leftovers  what credit stayed on the throwaway key (lost with it;
 *                 it says how big the buffer really is)
 *
 * What it needs:
 *   - a Solana keypair file holding a little mainnet SOL (0.01 is plenty)
 *   - a mainnet RPC (the public one works; set SOLANA_RPC to use yours)
 *
 *   node scripts/arweave-paid-probe.mjs ~/path/to/mainnet-key.json            # dry run: reads the key file and the payer's balance, spends nothing
 *   node scripts/arweave-paid-probe.mjs ~/path/to/mainnet-key.json --send     # the six steps, for real
 *
 * NEVER run this with a keypair you do not want on this machine.
 *
 * The figures in the comments above are the design, the printout is
 * the measurement.
 */
import { checkArgs, startedAs, readKeypair } from './args.mjs'
const USAGE = 'usage: node scripts/arweave-paid-probe.mjs <mainnet keypair json> [--dry-run | --send]   (without --send nothing is sent and nothing is spent)'
if (startedAs(import.meta.url)) checkArgs(process.argv.slice(2), { usage: USAGE, flags: ['--dry-run', '--send'], positional: 1 })
import { TurboFactory } from '@ardrive/turbo-sdk/node'
import { Connection, Keypair } from '@solana/web3.js'
import bs58 from 'bs58'
import { randomBytes } from 'node:crypto'

const args = process.argv.slice(2)
const keyPath = args.find(a => !a.startsWith('--'))
if (!keyPath) { console.log(USAGE); process.exit(2) }
if (args.includes('--send') && args.includes('--dry-run')) { console.log('--send and --dry-run contradict each other — give one.'); process.exit(2) }
const RPC = process.env.SOLANA_RPC ?? 'https://api.mainnet-beta.solana.com'
const BUFFER = 1.25                 // PAID_TOP_UP_BUFFER in lib/arweave.ts
const CAP_LAMPORTS = 20_000_000     // PAID_UPLOAD_MAX_LAMPORTS

const line = (c = '-', n = 78) => console.log(c.repeat(n))
let ok = 0, bad = 0
const check = (name, pass, note = '') => { console.log(`  ${pass ? 'OK  ' : 'FAIL'}  ${name.padEnd(60)} ${note}`); pass ? ok++ : bad++ }

let spending = 'Nothing was sent or spent.'
for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => {
    console.error(`\nSTOPPED: ${String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 200)}`)
    console.error(spending)
    process.exit(1)
})
let payer
try { payer = readKeypair(Keypair, keyPath) } catch (e) { console.log(`${keyPath}: ${e.message}`); process.exit(2) }
const conn = new Connection(RPC, 'confirmed')
const solBefore = await conn.getBalance(payer.publicKey)
line('=')
console.log('THE PAID UPLOAD ROUTE, FOR REAL')
line('=')
console.log(`  payer    ${payer.publicKey.toBase58()}  ${(solBefore / 1e9).toFixed(6)} SOL`)
if (solBefore < 5_000_000) { console.log('  the payer needs at least 0.005 SOL; stopping before anything is spent'); process.exit(2) }
if (!args.includes('--send')) {
    line('=')
    console.log(`${args.includes('--dry-run') ? '--dry-run' : 'no --send'}: nothing sent, nothing spent. With --send the probe buys upload credits with SOL from this key (the quote says how much; the cap is ${CAP_LAMPORTS / 1e9} SOL) and writes two items to Arweave for good.`)
    process.exit(0)
}

// --- 1. quote -----------------------------------------------------------------
console.log('\n1. THE QUOTE'); line()
const items = [randomBytes(120 * 1024), randomBytes(2 * 1024)]   // the first above the service's free item size (107,520 bytes), the second under it
const pub = TurboFactory.unauthenticated({ token: 'solana' })
const costs = await pub.getUploadCosts({ bytes: items.map(b => b.length + 2048) })   // DATA_ITEM_OVERHEAD: the signed item, not the payload
const perSol = await pub.getWincForToken({ tokenAmount: 1_000_000_000 })
const winc = costs.reduce((a, c) => a + BigInt(c.winc), 0n)
const perSolWinc = BigInt(perSol.winc)
const lamports = Number((winc * 1_000_000_000n * BigInt(Math.round(BUFFER * 1000)) + perSolWinc * 1000n - 1n) / (perSolWinc * 1000n))
console.log(`  120 KiB + 2 KiB = ${winc} winc; 1 SOL = ${perSolWinc} winc`)
console.log(`  top-up with the ${BUFFER}x buffer: ${lamports} lamports = ${(lamports / 1e9).toFixed(6)} SOL`)
check('the quote is under the app\'s cap', lamports > 0 && lamports <= CAP_LAMPORTS, `${lamports} of ${CAP_LAMPORTS}`)
if (!(lamports > 0 && lamports <= CAP_LAMPORTS)) { line('='); console.log(`${ok} ok, ${bad} failed — the quote is outside the cap; NOTHING was sent.`); process.exit(2) }

// --- 2. top-up to a throwaway key ---------------------------------------------
console.log('\n2. THE TOP-UP (one transfer, memo credits the throwaway key)'); line()
const throwaway = Keypair.generate()
console.log(`  throwaway ${throwaway.publicKey.toBase58()} (never funded on Solana; credits only)`)
const payerTurbo = TurboFactory.authenticated({ privateKey: bs58.encode(payer.secretKey), token: 'solana', gatewayUrl: RPC })
let fund
spending = 'The top-up of step 2 was sent or about to be: its SOL is spent if it landed — read the lines above before the probe is run again.'
try {
    fund = await payerTurbo.topUpWithTokens({ tokenAmount: lamports, turboCreditDestinationAddress: throwaway.publicKey.toBase58() })
} catch (e) {
    check('the top-up transaction went through', false, String(e.message ?? e).slice(0, 200))
    line('='); console.log(`${ok} ok, ${bad} failed — the top-up itself failed; nothing to upload with.`); process.exit(1)
}
console.log(`  tx ${fund.id}  status ${fund.status}  credited ${fund.winc ?? '?'} winc  recipient ${fund.recipient ?? '?'}`)
const until = Date.now() + 120_000
while (fund.status === 'pending' && Date.now() < until) {
    await new Promise(r => setTimeout(r, 3000))
    try { fund = { ...fund, ...(await payerTurbo.submitFundTransaction({ txId: fund.id })) } } catch { /* again */ }
    console.log(`  … ${fund.status}`)
}
check('the service confirmed the credit', fund.status === 'confirmed', fund.status)
check('the credit went to the throwaway key, not the payer', fund.recipient === throwaway.publicKey.toBase58(), `recipient ${fund.recipient ?? '-'}`)
const solAfterTopUp = await conn.getBalance(payer.publicKey)
console.log(`  payer paid ${((solBefore - solAfterTopUp) / 1e9).toFixed(6)} SOL (transfer + fee)`)

// --- 3. the throwaway's balance ------------------------------------------------
console.log('\n3. THE THROWAWAY KEY\'S BALANCE'); line()
const thr = TurboFactory.authenticated({ privateKey: bs58.encode(throwaway.secretKey), token: 'solana' })
const bal = await thr.getBalance()
console.log(`  winc ${bal.winc}  effective ${bal.effectiveBalance}`)
check('the throwaway key holds credits', BigInt(bal.effectiveBalance ?? 0) > 0n)
check('enough for both items', BigInt(bal.effectiveBalance ?? 0) >= winc, `${bal.effectiveBalance} vs ${winc} quoted`)

// --- 4. the uploads -------------------------------------------------------------
console.log('\n4. THE UPLOADS FROM THE THROWAWAY KEY'); line()
const ids = []
for (const [i, data] of items.entries()) {
    try {
        const r = await thr.upload({ data, dataItemOpts: { tags: [{ name: 'Content-Type', value: 'application/octet-stream' }] } })
        console.log(`  item ${i + 1}: ${data.length} bytes  id ${r.id}  winc ${r.winc}`)
        if (i === 0) check('item 1 (above the free size) was accepted and charged from the credits', Boolean(r.id) && String(r.winc) !== '0', `winc ${r.winc}`)
        else check('item 2 (under the free size) was accepted', Boolean(r.id), String(r.winc) === '0' ? 'winc 0: this network\'s free allowance took it' : `winc ${r.winc}: charged from the credits`)
        ids.push([r.id, data])
    } catch (e) {
        check(`item ${i + 1} was accepted`, false, String(e.message ?? e).slice(0, 200))
    }
}

// --- 5. readable ---------------------------------------------------------------------
console.log('\n5. READ BACK'); line()
for (const [id, data] of ids) {
    try {
        const r = await fetch(`https://turbo-gateway.com/${id}`, { signal: AbortSignal.timeout(20_000) })
        const got = Buffer.from(await r.arrayBuffer())
        check(`${id.slice(0, 10)}… is served, byte for byte`, r.status === 200 && got.equals(data), `${r.status}, ${got.length} bytes`)
    } catch (e) {
        check(`${id.slice(0, 10)}… is served`, false, String(e.message ?? e).slice(0, 120))
    }
}

// --- 6. leftovers ----------------------------------------------------------------------
console.log('\n6. WHAT THE BUFFER LEFT BEHIND'); line()
const left = await thr.getBalance()
console.log(`  ${left.effectiveBalance} winc stay on the throwaway key and are lost with it`)
console.log(`  = ${(Number(left.effectiveBalance) / Number(perSolWinc)).toFixed(8)} SOL`)

line('=')
console.log(`${ok} checks passed, ${bad} failed.`)
console.log(bad ? 'THE PAID ROUTE DID NOT WORK AS DESIGNED — keep this whole output.' : 'THE PAID ROUTE WORKS: one transfer from the payer, credits on a throwaway key, an upload charged from them, data served.')
line('=')
process.exit(bad ? 1 : 0)
