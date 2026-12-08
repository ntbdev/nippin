/**
 * THE APP'S MONEY PATHS AND WHAT A STRANGER CAN PUT ON A PAGE
 *
 *   1  the wallet's answer is held against a copy the wallet never saw
 *   2  a counter that only grows is turned into a figure without `toNumber()`
 *   3  a stranger's token named after a unit the app pays in — SOL, USDC — is marked, and its amount reads "tokens"
 *   4  the stars: both swap-paid ways need the address table; the app fee of a star paid in NIPPIN is built in the hand-over
 *   5  a graduated token's pool: a refresh that fails keeps the pool the page has
 *   6  a launch whose registry read failed says that the token is not in the catalog yet
 *   7  a refusal is shown with the endpoint's own words, not with the library's note to developers
 *   8  the mark "Not this app's NIPPIN": accents and further look-alike letters; the mark is never cut; the address under the name, the ticker's width
 *   9  hidden characters: the one direction mark, the selectors, a pile of accents
 *  10  a token's image is bounded in bytes and in pixels
 *  11  a lost path keeps its query; the app's own address is not a gateway path
 *  12  a trade's figures count Jito's tip while the box is ticked: what a buy takes, what a sell brings
 *  13  the token page says when its figures are old, and reads the dollar price with every refresh
 *  14  five places: a quote dropped for its age, the creator's fees, the burn field,
 *      a trade that gives nothing, the build form's button
 *  15  the star box names the SOL fee; the burn button says "up to"
 *  16  access: what happens is announced, the wallet window's close button has a name, two labels are in both languages
 *  17  the header's five links and its rows on a phone, the "graduated" mark under a long name, the lobby's doors in a low window
 *  18  the recorded hour: thirty minutes are thirty minutes of cover only while they are young
 *  19  functions the pages call: candles, top traders, largest holders, the creator's holding and share,
 *      the creator's pool claims, a stranger's document read under its cap
 *  20  a token's document cannot take the token page away
 *  21  a document is read at one address, a gateway that gave no answer in time stands back, the chain's name does not wait
 *
 * (What rides along with a trade when the rebate is closed, and what the launch's builder says of its registration, are
 * held in app-security.test, beside the builders' fixtures;
 * the sentence of a landed "pool is completed" in tx-errors.test; the multisig's tools in scripts-fake-rpc.test.)
 *
 *   node tests/run.mjs app-surface.test
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import BN from 'bn.js'
import { Keypair, PublicKey, SendTransactionError, SystemProgram, VersionedTransaction, type Connection } from '@solana/web3.js'

const FEE_WALLET = Keypair.generate().publicKey
process.env.NEXT_PUBLIC_CLUSTER = 'mainnet-beta'
process.env.NEXT_PUBLIC_RPC_URL = ''
process.env.NEXT_PUBLIC_BURN_PROGRAM = '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z'
process.env.NEXT_PUBLIC_APP_FEE_WALLET = FEE_WALLET.toBase58()
// no test of this file asks an endpoint: every send goes through a connection handed in
const noNetwork = (async (input: RequestInfo | URL) => { throw new TypeError(`no network in this test (${String(input).slice(0, 60)})`) }) as typeof fetch
globalThis.fetch = noNetwork

const root = fileURLToPath(new URL('..', import.meta.url))
const text = (rel: string) => String(readFileSync(join(root, rel), 'utf8'))
/** A source file without its comments (a commented-out line is not code). */
const code = (rel: string) => text(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '')
const line = (c = '-', n = 100) => c.repeat(n)
let failures = 0, checks = 0
const t = (name: string, ok: boolean, note = '') => {
    checks++
    if (!ok) failures++
    console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name}${note ? `   [${note}]` : ''}`)
}
const dict = text('lib/i18n.tsx')
const said = (key: string) => dict.split('\n').filter(l => new RegExp(`^\\s+${key}: `).test(l))
const inBothLanguages = (key: string) => said(key).length === 2

console.log(`${line('=')}\nTHE APP'S MONEY PATHS AND WHAT A STRANGER CAN PUT ON A PAGE\n${line('=')}`)
try {
    const tx = await import('../lib/tx.ts')
    const { describeTxError } = await import('../lib/useTx.ts')
    const payer = Keypair.generate(), to = Keypair.generate().publicKey
    const quiet = { getLatestBlockhash: async () => ({ blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N', lastValidBlockHeight: 1_000 }), simulateTransaction: async () => ({ value: { err: null, logs: [], unitsConsumed: 1000 } }) } as never
    const build = () => tx.buildTx({ payer: payer.publicKey, instructions: [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: to, lamports: 1_000 })], conn: quiet })
    /** The lamports of the transfer a serialized transaction carries (its last instruction: u32 kind, u64 lamports). */
    const lamportsOf = (raw: Uint8Array) => { const m = VersionedTransaction.deserialize(raw).message; return Number(Buffer.from(m.compiledInstructions[m.compiledInstructions.length - 1].data).readBigUInt64LE(4)) }

    // ------------------------------------------------------------------------------------------------
    console.log(`\n1. THE WALLET'S ANSWER IS HELD AGAINST A COPY THE WALLET NEVER SAW\n${line()}`)
    {
        const sent: Uint8Array[] = []
        const conn = { sendRawTransaction: async (raw: Uint8Array) => { sent.push(Uint8Array.from(raw)); return 'x' } } as unknown as Connection
        const outcome = async (wallet: { publicKey: PublicKey; signTransaction: (v: VersionedTransaction) => Promise<VersionedTransaction | undefined> }) => {
            sent.length = 0
            const built = await build()
            const before = Buffer.from(built.tx.message.serialize())
            try { const r = await tx.sendViaWalletDetailed(wallet as never, built, conn); return { route: r.route as string, kind: null as string | null, built, before } }
            catch (e) { return { route: null, kind: (e as { kind?: string }).kind ?? String(e), built, before } }
        }
        /** Changes the transfer of the object it is given to 0.999 SOL and signs it. */
        const change = (v: VersionedTransaction) => {
            const ci = v.message.compiledInstructions[v.message.compiledInstructions.length - 1]
            const data = Buffer.from(ci.data); data.writeBigUInt64LE(999_000_000n, 4); ci.data = data
            v.signatures = v.signatures.map(() => new Uint8Array(64)); v.sign([payer]); return v
        }
        let handed: VersionedTransaction | null = null
        const honest = await outcome({ publicKey: payer.publicKey, signTransaction: async (v) => { handed = v; v.sign([payer]); return v } })
        t('a wallet that signs the object it is handed and returns it: sent — the transfer of 1,000 lamports the app built', honest.route === 'endpoint' && sent.length === 1 && lamportsOf(sent[0]) === 1_000, `${honest.route ?? honest.kind}, ${sent.length} sent`)
        t('…what the wallet is handed is a COPY: not the object the app keeps and compares with', handed !== null && handed !== honest.built.tx)
        const inPlace = await outcome({ publicKey: payer.publicKey, signTransaction: async (v) => change(v) })
        t('a wallet that CHANGES the object it is handed (0.999 SOL for 1,000 lamports), signs and returns it: "the wallet returned another transaction", nothing sent',
            inPlace.kind === 'walletTampered' && sent.length === 0, `${inPlace.route ?? inPlace.kind}, ${sent.length} sent${sent.length ? ` (${lamportsOf(sent[0])} lamports)` : ''}`)
        t('…and the transaction the app built is as it was built', Buffer.from(inPlace.built.tx.message.serialize()).equals(inPlace.before))
        const nothing = await outcome({ publicKey: payer.publicKey, signTransaction: async (v) => { change(v); return undefined } })
        t('…the same wallet returning NOTHING (two adapter libraries then hand back the object they were given): nothing sent', nothing.kind !== null && sent.length === 0, `${nothing.route ?? nothing.kind}`)
        const other = await outcome({ publicKey: payer.publicKey, signTransaction: async (v) => change(VersionedTransaction.deserialize(v.serialize())) })
        t('a wallet that returns ANOTHER object with a changed message: refused', other.kind === 'walletTampered' && sent.length === 0, `${other.route ?? other.kind}`)
        // a wallet that can only send: it changes the object it is given and broadcasts it itself
        let given: VersionedTransaction | null = null
        const kept = await build(), keptBytes = Buffer.from(kept.tx.message.serialize())
        const viaAdapter = await tx.sendViaWalletDetailed({ publicKey: payer.publicKey, sendTransaction: async (v: VersionedTransaction) => { given = v; return tx.signatureOf(change(v).serialize()) } } as never, kept, conn)
            .then(r => r.route as string, e => (e as { kind?: string }).kind ?? String(e))
        t('the adapter that broadcasts itself is handed a copy too: what it changes is not the transaction the app keeps', viaAdapter === 'adapter' && given !== null && given !== kept.tx && Buffer.from(kept.tx.message.serialize()).equals(keptBytes), viaAdapter)
    }

    // ------------------------------------------------------------------------------------------------
    console.log(`\n2. A COUNTER THAT ONLY GROWS BECOMES A FIGURE WITHOUT toNumber()\n${line()}`)
    {
        const { rawToFloat } = await import('../lib/amount.ts')
        const at = (v: string) => { try { return rawToFloat(new BN(v), 6) } catch (e) { return `THROWS ${(e as Error).message}` } }
        t('2^53 − 1 raw NIPPIN reads 9,007,199,254.740991', at('9007199254740991') === 9007199254.740991, String(at('9007199254740991')))
        t('2^53 — where BN.toNumber() throws — still reads a figure, and so does the largest u64 (18,446,744,073,709.55 NIPPIN)',
            typeof at('9007199254740992') === 'number' && Math.abs((at('9007199254740992') as number) - 9007199254.740992) < 1e-3 && typeof at('18446744073709551615') === 'number' && Math.abs((at('18446744073709551615') as number) - 18446744073709.55) < 1, `${at('9007199254740992')} / ${at('18446744073709551615')}`)
        const panel = code('components/BurnPanel.tsx')
        t('the burn panel draws the pot\'s two counters through it — no toNumber() on a counter of the Stats account', /potCounters', \{ in: num\(rawToFloat\(s\.stats\.starNippinPaid, NIPPIN_DECIMALS\), 0\), out: num\(rawToFloat\(s\.stats\.potRebateNippin, NIPPIN_DECIMALS\), 0\) \}/.test(panel) && !/s\.stats\.\w+\.toNumber\(\)/.test(panel))
    }

    // ------------------------------------------------------------------------------------------------
    console.log(`\n3. A STRANGER'S TOKEN NAMED AFTER A UNIT THE APP PAYS IN\n${line()}`)
    {
        const alike = await import('../lib/nameAlike.ts')
        const is = (name: string | null, symbol: string | null) => alike.namedLikeUnit(name, symbol)
        const usdc = [['Anything', 'USDC'], ['USDC', 'XYZ'], ['x', 'usdc'], ['x', ' USDC '], ['x', '$USDC'], ['x', 'U.S.D.C'], ['x', 'USD\u0421'], ['x', 'U\u0405DC'], ['x', '\uff35\uff33\uff24\uff23'], ['x', 'USDC\u200b'], ['USD Coin', 'x'], ['x', 'USD\u00c7'], ['x', 'US\u13a0C'], ['x', '\u144cSDC'],
            ['x', 'USDC\u{1f17f}'], ['x', '\u{1f170}USDC'], ['x', 'US\u{1f17e}DC\ufe0f']] as const
        const sol = [['Anything', 'SOL'], ['SOL', 'XYZ'], ['x', 'sol'], ['x', 'S0L'], ['x', 'S\u041eL'], ['x', 'SO1'], ['x', 'WSOL'], ['Wrapped SOL', 'x'], ['Solana', 'x'], ['x', 'S\u00d6L']] as const
        const no = [['Solid', 'SLD'], ['Console', 'CON'], ['USDCat', 'CAT'], ['Resolve', 'RSLV'], ['Sol Invictus', 'SUN'], ['', ''], [null, null], ['NIPPIN', 'NIPPIN'], ['Filler 13', 'F13'], ['US', 'DC']] as const
        const missedU = usdc.filter(([n, s]) => is(n, s) !== 'USDC'), missedS = sol.filter(([n, s]) => is(n, s) !== 'SOL'), wrong = no.filter(([n, s]) => is(n, s) !== null)
        t(`${usdc.length} names and tickers that read USDC — other case, spaces, dots, a dollar sign, wide and look-alike letters, an accent, a hidden character, the unit's long name: marked "USDC"`, missedU.length === 0, missedU.map(x => JSON.stringify(x)).join(' '))
        t(`${sol.length} that read SOL (a zero for the O, a one for the L, WSOL, "Solana", "Wrapped SOL"): marked "SOL"`, missedS.length === 0, missedS.map(x => JSON.stringify(x)).join(' '))
        t(`${no.length} that merely contain the letters (Solid, Console, USDCat, Sol Invictus), or nothing: not marked — the WHOLE name or ticker must read as the unit`, wrong.length === 0, wrong.map(x => JSON.stringify(x)).join(' '))
        const further = [['x', '\u054fOL', 'SOL'], ['x', '\ua4e2\ua4f3\ua4e1', 'SOL'], ['x', '\ua731\u1d0f\u029f', 'SOL'], ['x', 'SO\u13de', 'SOL'], ['\u0405\u043el\u0430n\u0430', 'x', 'SOL'],
            ['x', 'U\u054fDC', 'USDC'], ['x', 'USD\u13df', 'USDC'], ['x', 'USD\u2ca4', 'USDC'], ['x', '\ua4f4SDC', 'USDC'], ['x', 'USD\u03f2', 'USDC']] as const
        const missedF = further.filter(([n, s, unit]) => is(n, s) !== unit)
        t(`${further.length} more, in letters of alphabets Unicode lists as look-alikes — an Armenian S, Lisu and Cherokee letters, small capitals, a Coptic C, the lunate sigma, "Solana" in Cyrillic: each marked as its unit`, missedF.length === 0, missedF.map(x => JSON.stringify(x)).join(' '))
        const detail = code('components/TokenDetail.tsx'), box = code('components/BuySell.tsx'), list = code('components/Catalog.tsx')
        t('the token page marks it beside the name and hands the unit to the trade box', /const unitAlike = namedLikeUnit\(title, ticker\)/.test(detail) && /unitAlike && <span className="not-nippin" data-testid="not-unit">\{t\('notUnit', \{ unit: unitAlike \}\)\}<\/span>/.test(detail) && /<BuySell found=\{found\} damm=\{damm\} symbol=\{ticker\} alike=\{alike\} unitAlike=\{unitAlike\} \/>/.test(detail))
        t('the trade box says so and writes the amount as "tokens" — never the ticker — for such a token', /const tokenUnit = unitAlike \? t\('unitTokens'\) : \(symbol \|\| t\('unitTokens'\)\)/.test(box) && /unitAlike && <div className="hint warn" data-testid="not-unit-box">\{t\('notUnit', \{ unit: unitAlike \}\)\}<\/div>/.test(box))
        t('the catalog marks it in its row', /namedLikeUnit\(r\.name, r\.symbol\)/.test(list) && /t\('notUnit', \{ unit: /.test(list))
        t('the mark and the word are there in both languages', inBothLanguages('notUnit') && inBothLanguages('unitTokens') && said('notUnit').every(l => /\{unit\}/.test(l)) && /'tokens'/.test(said('unitTokens')[0] ?? ''))
    }

    // ------------------------------------------------------------------------------------------------
    console.log(`\n4. THE STARS: THE TABLE FOR BOTH SWAP-PAID WAYS; THE APP FEE BUILT IN THE HAND-OVER\n${line()}`)
    {
        const star = code('components/StarBox.tsx')
        t('stars paid in SOL need the address table as stars paid in USDC do: the notice and the stopped button for both', /const needsTable = pay !== 'NIPPIN' && table !== null && table !== 'ok'/.test(star))
        const hand = await import('../lib/handover.ts')
        const offer = hand.starCarried(3, new BN(2_000_000), 1, new BN(1_000_000_000))
        t('what a star purchase carries names the app fee too: 0.45% of the stars\' value — 4,500,000 lamports on 1 SOL — beside the count and the cap', offer.n === 3 && offer.cap.eqn(2_020_000) && offer.feeLamports.eqn(4_500_000), `fee ${offer.feeLamports.toString()}`)
        const buyer = Keypair.generate().publicKey, mint = Keypair.generate().publicKey
        const ixs = hand.starIxsFor({ buyer, mint, offer: { n: 3, cap: new BN(2_020_000), feeLamports: new BN(4_500_000) } })
        const transfer = ixs?.find(ix => ix.programId.equals(SystemProgram.programId))
        t('the hand-over builds the purchase AND the fee\'s transfer: the buyer pays exactly that fee to the app\'s fee wallet, after the star instruction',
            !!ixs && ixs.length === 2 && ixs[0].programId.toBase58() === '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z' && !!transfer && transfer.keys[0].pubkey.equals(buyer) && transfer.keys[1].pubkey.equals(FEE_WALLET) && Buffer.from(transfer.data).readBigUInt64LE(4) === 4_500_000n, `${ixs?.length} instruction(s)`)
        const free = hand.starIxsFor({ buyer, mint, offer: { n: 1, cap: new BN(1), feeLamports: new BN(0) } })
        t('…a fee of nothing: no transfer', !!free && free.length === 1)
        t('the star box builds through it and names no transfer of its own', /starIxsFor\(\{ buyer: publicKey, mint: mintKey, offer: o \}\)/.test(star) && !/SystemProgram/.test(star) && !/appFeeWallet/.test(star)
            && /return starCarried\(n, c\.cost, slippagePct, valueLamports\)/.test(star))
    }

    // ------------------------------------------------------------------------------------------------
    console.log(`\n5. A GRADUATED TOKEN'S POOL: A REFRESH THAT FAILS KEEPS THE POOL THE PAGE HAS\n${line()}`)
    {
        const detail = code('components/TokenDetail.tsx')
        t('the page takes a pool only from a read that gave one: `setDamm` stands once, behind `if (pool)`, and what became of the read is kept in the next line',
            /if \(pool\) \{ setDamm\(pool\); warmMigrationLookup\(pool\) \}\s+setDammRead\(pool \? 'read' : 'failed'\)/.test(detail) && (detail.match(/\bsetDamm\(/g) ?? []).length === 1)
        t('"could not be read right now" is said after a read that failed — before the first answer the place says "Loading…"',
            /dammRead === 'pending'\s*\? <div className="hint" data-testid="pool-loading">\{t\('loading'\)\}<\/div>\s*: <div className="notice">\{t\('migratedNoPool'\)\}<\/div>/.test(detail))
    }

    // ------------------------------------------------------------------------------------------------
    console.log(`\n6. A LAUNCH WHOSE REGISTRY READ FAILED SAYS THAT THE TOKEN IS NOT IN THE CATALOG YET\n${line()}`)
    {
        const form = code('components/LaunchForm.tsx')
        t('the form shows "not in the catalog until someone trades the token through the app" for a registration left out by the simulation AND for one that was never built',
            /\(st\.unregistered \|\| st\.stripped\.some\(k => k === 'register' \|\| k === 'openChunk'\)\) && <div className="notice" data-testid="launch-not-registered">\{t\('launchNotRegistered'\)\}<\/div>/.test(form)
            && /unregistered: built\.registration === 'unread'/.test(form))
    }

    // ------------------------------------------------------------------------------------------------
    console.log(`\n7. A REFUSAL IS SHOWN WITH THE ENDPOINT'S OWN WORDS\n${line()}`)
    {
        // a connection handed in answers through web3.js, whose error carries the node's words and not its code: the code is put beside them here, as the node sent it
        const saying = (words: string, code?: number) => ({ sendRawTransaction: async () => { throw Object.assign(new SendTransactionError({ action: 'simulate', signature: '', transactionMessage: words }), code === undefined ? {} : { code }) } }) as unknown as Connection
        const built = await build()
        const wallet = { publicKey: payer.publicKey, signTransaction: async (v: VersionedTransaction) => { v.sign([payer]); return v } } as never
        let err: unknown = null
        try { await tx.sendViaWalletDetailed(wallet, built, saying('Transaction simulation failed: Blockhash not found', -32002)) } catch (e) { err = e }
        const d = err ? describeTxError(err) : null
        t('the endpoint refuses with "Transaction simulation failed: Blockhash not found" (-32002): the sentence carries those words alone',
            d?.key === 'txSendRefused' && d.params?.msg === 'Transaction simulation failed: Blockhash not found', JSON.stringify(d?.params?.msg))
        let behind: unknown = null, went: string | null = null
        try { went = (await tx.sendViaWalletDetailed(wallet, built, saying('Node is behind by 180 slots', -32005))).route } catch (e) { behind = e }
        let bare: unknown = null, wentBare: string | null = null
        try { wentBare = (await tx.sendViaWalletDetailed(wallet, built, saying('Node is behind by 180 slots'))).route } catch (e) { bare = e }
        t('…"Node is behind by 180 slots" (-32005) is no refusal, and neither is an error that names no code: no "nothing was sent" — the transaction goes on to its confirmation',
            behind === null && went === 'unacknowledged' && bare === null && wentBare === 'unacknowledged', `${went ?? (behind as { kind?: string })?.kind} / ${wentBare ?? (bare as { kind?: string })?.kind}`)
        let dup: unknown = null, wentDup: string | null = null
        try { wentDup = (await tx.sendViaWalletDetailed(wallet, built, saying('Transaction simulation failed: This transaction has already been processed', -32002))).route } catch (e) { dup = e }
        t('…and "This transaction has already been processed", under the very code a refusal carries (-32002), is none: the chain has the bytes — no "nothing was sent"',
            dup === null && wentDup === 'unacknowledged', `${wentDup ?? (dup as { kind?: string })?.kind}`)
    }

    // ------------------------------------------------------------------------------------------------
    console.log(`\n8. THE MARK "NOT THIS APP'S NIPPIN": ACCENTS AND FURTHER LOOK-ALIKE LETTERS; THE MARK IS NEVER CUT\n${line()}`)
    {
        const { namedLikeNippin } = await import('../lib/nameAlike.ts')
        const M = 'So11111111111111111111111111111111111111112'
        const yes = ['N\u00cdPP\u00cdN', 'N\u00ccPP\u00ccN', 'N\u0130PP\u0130N', 'N\u1ecaPP\u1ecaN', '\u0143IPPIN', '\u00d1IPPIN', 'NI\u1e56\u1e56IN', 'N\u04c0PP\u04c0N', 'N\u04cfPP\u04cfN', '\ua4e0\ua4f2\ua4d1\ua4d1\ua4f2\ua4e0', '\u0274\u026a\u1d18\u1d18\u026a\u0274', 'N\u0196PP\u0196N', 'N\u01c0PP\u01c0N', '\u2c9aIPPI\u2c9a', 'N\u0197PP\u0197N', 'NI\u0301PPI\u0301N',
            'NI\u13e2\u13e2IN', 'N\u13a5PP\u13a5N', 'NI\u2ca2\u2ca2IN', 'ni\u2ca3\u2ca3in', 'NI\u01a4\u01a4IN', 'ni\u01a5\u01a5in', 'NI\u146d\u146dIN', 'N\u{1f170}IPPIN', 'NIPPIN\u{1f17f}']
        const missed = yes.filter(s => !namedLikeNippin(s, '', M) || !namedLikeNippin('x', s, M))
        t(`${yes.length} spellings with an accent, a dot, a stroke, or a letter of another alphabet that draws as N, I or P: every one marked, as a name and as a ticker`, missed.length === 0, missed.map(s => JSON.stringify(s)).join(' '))
        const no = ['Nippon', 'PIPPIN', 'N\u00edp', 'NAPPIN', '']
        t('…and what does not read NIPPIN is still not marked', no.every(s => !namedLikeNippin(s, s, M)), no.filter(s => namedLikeNippin(s, s, M)).join(' '))
        const further = ['\u0578ippi\u0578', '\u0578\u0456\u0440\u0440\u0456\u0578', 'N\u2c92PP\u2c92N', 'N\ua7aePP\ua7aeN', 'N\u2223PP\u2223N', 'N\u2502PP\u2502N', 'NI\u2c63\u2c63IN', 'NI\u048e\u048eIN', '\u019dIPPI\u019d', '\u2c9b\u2c93\u2ca3\u2ca3\u2c93\u2c9b']
        const missedF = further.filter(s => !namedLikeNippin(s, '', M) || !namedLikeNippin('x', s, M))
        t(`${further.length} more — an Armenian vo for the n, a Coptic iauda and the capital of the small-capital I, a "divides" sign and a line of box drawing for the upright stroke, a P with a stroke, a Cyrillic er with a tick, an N with a hook: every one marked`, missedF.length === 0, missedF.map(s => JSON.stringify(s)).join(' '))
        // the table itself
        const source = text('lib/nameAlike.ts'), body = (source.match(/const LOOK_ALIKES: Record<string, string> = \{\n([\s\S]*?)\n\}\n/) ?? [])[1] ?? ''
        const table = new Function(`return {${body}}`)() as Record<string, string>
        const all = Object.values(table).flatMap(v => [...v]), sorted = (v: string) => [...v].every((c, i, a) => i === 0 || a[i - 1].codePointAt(0)! < c.codePointAt(0)!)
        t('the table of look-alikes: thirteen letters, each with its characters in the order of their code points; no character stands under two letters, none is a Latin letter, and the only digits are the 0, the 1 and the 5 of a spelling in digits',
            Object.keys(table).join('') === 'acdeilnoprsuw' && Object.values(table).every(sorted) && new Set(all).size === all.length && all.length > 500 && all.every(c => !/^[a-z]$/i.test(c)) && all.filter(c => /^[0-9]$/.test(c)).sort().join('') === '015', `${all.length} characters`)
        // the row of a list: the name gives way, a mark keeps its width
        const list = code('components/Catalog.tsx'), sheet = text('app/globals.css')
        t('a row of the lists: the picture, the name and the marks stand on a line of their own in the cell — the name is the part that gives way and ends in "…", the picture and the marks keep their width — so no name, however long, pushes a mark out of the cell',
            /<td className="name">\s*\{\}\s*<div className="name-line">[\s\S]*?<span className="ok graduated">[\s\S]*?<span className="not-nippin">\{t\('notNippin'\)\}<\/span>\}[\s\S]*?<\/div>\s*\{\}\s*\{mint && <div className="mint-line mono"[^>]*>[^<]*<\/div>\}\s*<\/td>/.test(list)
            && /\.catalog-table \.name-line \{ display: flex; align-items: center; overflow: hidden; \}/.test(sheet) && /\.catalog-table \.name-line > a \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; \}/.test(sheet)
            && /\.catalog-table \.name-line > \.thumb, \.catalog-table \.name-line > \.graduated, \.catalog-table \.name-line > \.not-nippin \{ flex: none; \}/.test(sheet))
        t('…on a phone the marks stand under the name: the line is a block there, and the name ends in "…" where the line ends — the cell itself cuts nothing',
            /\.catalog-table \.name-line \{ display: block; text-overflow: ellipsis; \}/.test(sheet) && /\.catalog-table td\.name \{ max-width: 260px; font-weight: 700; \}/.test(sheet) && /\.catalog-table td\.name \{ max-width: 132px; \}/.test(sheet))
        t('under the name a row shows a piece of the token\'s ADDRESS — its first six and its last six characters, the whole address as the title: a name, a ticker and a picture are anyone\'s to copy, the address is not',
            /\{mint && <div className="mint-line mono" title=\{mint\}>\{mint\.slice\(0, 6\)\}…\{mint\.slice\(-6\)\}<\/div>\}/.test(list)
            && /\.catalog-table \.mint-line \{ margin: 2px 0 0 38px; font-size: 11px; font-weight: 400; color: var\(--muted\); \}/.test(sheet) && /\.catalog-table \.mint-line \{ margin-left: 0; font-size: 10px; \}/.test(sheet))
        t('the ticker\'s cell has a width and ends in "…": ten bytes can be three glyphs each several letters wide, and one row\'s ticker does not widen the column of every row',
            /<td className="mono ticker">\{r\.symbol \?\? ''\}<\/td>/.test(list) && /\.catalog-table td\.ticker \{ box-sizing: content-box; max-width: 12ch; overflow: hidden; text-overflow: ellipsis; \}/.test(sheet) && /\.catalog-table td \{[^}]*white-space: nowrap;/.test(sheet))
        t('…the twelve characters are the TEXT\'s room: the cell\'s padding is not counted in, so a ticker of ten letters — the form\'s longest — stands whole where the table has no width to spare',
            /\* \{ box-sizing: border-box;/.test(sheet) && /\.catalog-table td\.ticker \{ box-sizing: content-box; max-width: 12ch;/.test(sheet) && /\.catalog-table td \{ padding: 10px 12px;/.test(sheet))
        t('between a phone and a wide window (641 to 1,179 px) the marks stand under the name as well, in line with it: a name and three marks do not fit one line of the cell there',
            /@media \(min-width: 641px\) and \(max-width: 1179px\) \{\s*\.catalog-table \.name-line \{ display: block; text-overflow: ellipsis; \}\s*\.catalog-table \.name-line > \.graduated, \.catalog-table \.name-line > \.not-nippin \{ display: block; margin: 2px 0 0 38px; \}\s*\}/.test(sheet))
    }

    // ------------------------------------------------------------------------------------------------
    console.log(`\n9. HIDDEN CHARACTERS: THE DIRECTION MARK, THE SELECTORS, A PILE OF ACCENTS\n${line()}`)
    {
        const { sanitizeText } = await import('../lib/input.ts')
        const hidden = [0x061c, 0x034f, 0x17b4, 0x17b5, 0x180b, 0x180c, 0x180d, 0x180f, 0x2065, 0x206a, 0x206f, 0xfe00, 0xfe0e, 0xe0100, 0xe01ef, 0xfffc, 0xfff0, 0x1d173, 0x1d17a, 0x13430, 0x1bca0]
        const left = hidden.filter(cp => sanitizeText(`a${String.fromCodePoint(cp)}b`) !== 'ab')
        t(`${hidden.length} characters nobody sees — U+061C, the variation selectors, the fillers and format marks: every one stripped`,
            left.length === 0, left.map(cp => 'U+' + cp.toString(16).toUpperCase()).join(' '))
        const blank = [0x1d159, 0x16fe4].map(cp => String.fromCodePoint(cp)), beside = [0x1d158, 0x1d15a, 0x16fe3].map(cp => String.fromCodePoint(cp))
        t('two characters whose glyph is BLANK — the null notehead U+1D159, the Khitan filler U+16FE4 — are stripped: a name of eight of them is no name, and a row shows the address; the characters beside them in their blocks stay',
            blank.every(c => sanitizeText(`a${c}b`) === 'ab' && sanitizeText(c.repeat(8)) === '') && beside.every(c => sanitizeText(`a${c}b`) === `a${c}b`), blank.concat(beside).map(c => `${c.codePointAt(0)!.toString(16)}:${Array.from(sanitizeText(`a${c}b`)).length}`).join(' '))
        t('the emoji selector U+FE0F stays where it follows a pictograph (a red heart stays red) and goes anywhere else', sanitizeText('I \u2764\ufe0f it') === 'I \u2764\ufe0f it' && sanitizeText('ab\ufe0fc') === 'abc')
        t('…a RUN of selectors is one: two of them alone are no name, three behind a letter leave the letter (two names that read the same do not differ by them), a pictograph keeps ONE, a keycap keeps its own',
            sanitizeText('\ufe0f\ufe0f') === '' && sanitizeText('\ufe0f') === '' && sanitizeText('A\ufe0f\ufe0f\ufe0f') === 'A' && sanitizeText('\u2764\ufe0f\ufe0f\ufe0f') === '\u2764\ufe0f' && sanitizeText('#\ufe0f\u20e3') === '#\ufe0f\u20e3' && sanitizeText('1\ufe0f\ufe0f\u20e3') === '1\ufe0f\u20e3',
            [sanitizeText('\ufe0f\ufe0f'), sanitizeText('A\ufe0f\ufe0f\ufe0f'), sanitizeText('\u2764\ufe0f\ufe0f\ufe0f')].map(s => Array.from(s).length).join(' '))
        const tags = [0xe0000, 0xe0001, 0xe007f, 0xe0080, 0xe00ff, 0xe01f0, 0xe0400, 0xe0800, 0xe0fff].map(cp => String.fromCodePoint(cp))
        t('the whole block a browser draws as nothing — U+E0000 to U+E0FFF, its tags and its unassigned places alike — is stripped: a name of eight U+E0080 is no name; the character after the block stays',
            tags.every(c => sanitizeText(`a${c}b`) === 'ab') && sanitizeText('\u{E0080}'.repeat(8)) === '' && sanitizeText('a\u{E1000}b') === 'a\u{E1000}b', tags.filter(c => sanitizeText(`a${c}b`) !== 'ab').map(c => 'U+' + c.codePointAt(0)!.toString(16).toUpperCase()).join(' '))
        const pile = 'e' + '\u0301'.repeat(15)
        t('fifteen accents stacked on one letter (they draw over the row above): four are kept', sanitizeText(pile) === ('e' + '\u0301'.repeat(4)).normalize('NFC') && Array.from(sanitizeText(pile).normalize('NFD')).length === 5, String(Array.from(sanitizeText(pile).normalize('NFD')).length - 1))
        const kept = ['Vi\u1ec7t Nam', 'vie\u0302\u0323t', '\u0e01\u0e49\u0e33', '\u0645\u064f\u062d\u064e\u0645\u0651\u064e\u062f', '\u05e9\u05b8\u05c1\u05dc\u05d5\u05b9\u05dd', 'caf\u00e9', '\ud83d\ude80 rocket']
        t('what people write is kept: Vietnamese, Thai, Arabic and Hebrew with their marks, an accent, an emoji', kept.every(s => sanitizeText(s) === s.normalize('NFC')), kept.filter(s => sanitizeText(s) !== s.normalize('NFC')).join(' | '))
    }

    // ------------------------------------------------------------------------------------------------
    console.log(`\n10. A TOKEN'S IMAGE IS BOUNDED IN BYTES AND IN PIXELS\n${line()}`)
    {
        const meta = await import('../lib/metadata.ts')
        t('the limits as figures: 400 KiB a file (four of the app\'s own uploads), 4,096 pixels a side', meta.MAX_IMAGE_BYTES === 409_600 && meta.MAX_IMAGE_SIDE === 4_096, `${meta.MAX_IMAGE_BYTES} / ${meta.MAX_IMAGE_SIDE}`)
        // a body of `n` bytes that BEGINS as a picture of `kind` does (null: bytes that are no picture), served under the header `type`
        const SIGNATURE: Record<string, number[]> = { 'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'image/jpeg': [0xff, 0xd8, 0xff, 0xe0], 'image/gif': [0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 'image/webp': [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50] }
        const bytesOf = (n: number, kind: string | null) => { const b = new Uint8Array(n); if (kind) b.set(SIGNATURE[kind]); return b }
        const body = (n: number, type: string | null = 'image/png', declare = true, kind: string | null = 'image/png') => new Response(bytesOf(n, kind), { headers: { ...(type === null ? {} : { 'content-type': type }), ...(declare ? { 'content-length': String(n) } : {}) } })
        const streamed = (n: number) => new Response(new ReadableStream({ start(c) { for (let left = n, first = true; left > 0; left -= 65_536, first = false) { const b = new Uint8Array(Math.min(65_536, left)); if (first) b.set(SIGNATURE['image/png']); c.enqueue(b) } c.close() } }), { headers: { 'content-type': 'image/png' } })
        const rc = meta.readCappedBytes
        t('a body is read up to the limit and no further: at the limit it is whole, one byte over — declared or not — it is nothing',
            (await rc(body(1_000), 1_000))?.length === 1_000 && (await rc(body(1_001), 1_000)) === null && (await rc(streamed(200_000), 100_000)) === null && (await rc(streamed(90_000), 100_000))?.length === 90_000)
        const asked: { url: string; init?: RequestInit }[] = []
        let next: () => Response = () => body(5_000)
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => { asked.push({ url: String(input), init }); return next() }) as typeof fetch
        const get = () => meta.fetchImage('https://abc.arweave.net/id')
        const ok = await get()
        t('an image of 5,000 bytes: read by the app itself — no redirect followed, no credentials, no referrer — and handed on as a blob of its type',
            ok instanceof Blob && ok.size === 5_000 && ok.type === 'image/png' && asked.length === 1 && asked[0].init?.redirect === 'error' && asked[0].init?.credentials === 'omit' && asked[0].init?.referrerPolicy === 'no-referrer')
        next = () => streamed(24 * 1024 * 1024)
        t('an image of 24 MiB behind a small picture: not shown', (await get()) === null)
        next = () => body(5_000, 'text/html', true, null)
        t('a body that is no image: not shown', (await get()) === null)
        // The kind is read from the picture's FIRST BYTES, not from the header. The gateway a token's picture is read from sent the
        // same real picture as `image/png` and, a second later, as `application/octet-stream` (two of six real pictures, about every
        // second time); another gateway sent no type at all. And a header is what the uploader of a file says it is.
        const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><defs><g id="a"><circle r="30"/></g></defs><use href="#a"/></svg>')
        const drawn: string[] = []
        for (const type of ['image/svg+xml', 'image/png', 'application/octet-stream', null]) { next = () => new Response(svg, { headers: type === null ? {} : { 'content-type': type } }); drawn.push(String((await get())?.type ?? null)) }
        t('an SVG is no picture here — it is a drawing the browser computes, and 1,239 bytes of one took a tab to 4.5 GB (measured): not shown, whatever the header calls it', drawn.every(x => x === 'null'), drawn.join())
        const kinds: string[] = [], real: string[] = [], others: string[] = []
        for (const k of ['image/png', 'image/jpeg', 'image/webp', 'image/gif']) { next = () => body(5_000, k, true, k); kinds.push(String((await get())?.type ?? null)) }
        for (const type of ['application/octet-stream', null, 'text/plain', 'binary/octet-stream', 'image/svg+xml']) { next = () => body(5_000, type, true, 'image/jpeg'); real.push(String((await get())?.type ?? null)) }
        t('a real picture the gateway serves WITHOUT calling it an image — as application/octet-stream, with no type at all — is shown, as the kind its bytes are', real.every(x => x === 'image/jpeg'), real.join())
        const strangers: Uint8Array[] = [new Uint8Array(5_000), new TextEncoder().encode('BM' + 'x'.repeat(200)), Uint8Array.from([0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, ...new Array(64).fill(0)]), Uint8Array.from([0x89, 0x50, 0x4e]), Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x38, 0x61, 0, 0]), Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45])]
        for (const b of strangers) { next = () => new Response(b as unknown as BodyInit, { headers: { 'content-type': 'image/png' } }); others.push(String((await get())?.type ?? null)) }
        t('…the four kinds the app itself takes for an upload are shown, each by its own first bytes — PNG, JPEG, WebP, GIF — and bytes that begin as none of them are not, though the header says image/png (nothing, a BMP, an AVIF, half a signature, a sound file)', kinds.join() === 'image/png,image/jpeg,image/webp,image/gif' && others.every(x => x === 'null'), `${kinds.join()} / ${others.join()}`)
        next = () => new Response('nope', { status: 404 })
        t('an address that answers 404: not shown', (await get()) === null)
        globalThis.fetch = (async () => { throw new TypeError('Failed to fetch') }) as typeof fetch
        t('an address that does not answer: not shown, and nothing thrown', (await get()) === null)
        {
            // a picture's address is the FIRST of the addresses its id can be read at (a measured id and its label, as in stress7)
            const id = 'bVLEkL1SOPFCzIYi8T_QNnh17VlDp4RylU6YTwCMVRw', label = 'nvjmjef5ki4pcqwmqyrpcp6qgz4hl3kziotyi4uvj2me6aemkuoa'
            asked.length = 0
            globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
                asked.push({ url: String(input), init })
                const host = new URL(String(input)).host
                if (host.endsWith('turbo-gateway.com')) throw new TypeError('Failed to fetch')
                return host === `${label}.ar-io.dev` ? new Response('nope', { status: 404 }) : body(5_000)
            }) as typeof fetch
            const walked = await meta.fetchImage(`https://${label}.turbo-gateway.com/${id}`)
            t('the gateway a picture\'s address names gives no answer and the next a 404: the same id is asked of the third, and its picture is shown — each request as the first: no redirect, no credentials',
                walked instanceof Blob && walked.size === 5_000 && asked.map(a => new URL(a.url).host).join() === `${label}.turbo-gateway.com,${label}.ar-io.dev,${label}.arweave.net` && asked.every(a => a.url.endsWith(`/${id}`) && a.init?.redirect === 'error' && a.init?.credentials === 'omit'),
                asked.map(a => new URL(a.url).host.replace(label, '<label>')).join())
        }
        {
            // the first address that ANSWERS ends the walk: the id names the bytes, the next gateway holds the same
            const id = 'bVLEkL1SOPFCzIYi8T_QNnh17VlDp4RylU6YTwCMVRw', label = 'nvjmjef5ki4pcqwmqyrpcp6qgz4hl3kziotyi4uvj2me6aemkuoa'
            const first = `https://${label}.turbo-gateway.com/${id}`
            const walk = async (answer: (host: string) => Response) => {
                asked.length = 0
                globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => { asked.push({ url: String(input), init }); return answer(new URL(String(input)).host) }) as typeof fetch
                const got = await meta.fetchImage(first)
                return `${got instanceof Blob ? 'picture' : 'none'} after ${asked.length}`
            }
            const drawing = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')
            const noPicture = await walk(() => new Response(drawing, { headers: { 'content-type': 'image/svg+xml' } }))
            const tooLarge = await walk(() => streamed(meta.MAX_IMAGE_BYTES + 1))
            const pending = await walk(host => host.endsWith('turbo-gateway.com') ? new Response('Pending', { status: 202 }) : body(5_000))
            t('an address that ANSWERS ends the walk: a body that is no picture, or a picture past the limit, is asked for ONCE and not at each of the id\'s six addresses — and a gateway that says 202 (it does not hold the bytes yet) has not answered: the next is asked',
                noPicture === 'none after 1' && tooLarge === 'none after 1' && pending === 'picture after 2' && meta.documentSources(first).urls.length === 6, `${noPicture}; ${tooLarge}; ${pending}`)
        }
        globalThis.fetch = noNetwork
        t('10,000 × 10,000 pixels in 309 KiB: past the ceiling — as is one side alone; 4,096 × 4,096 fits; a picture of no size does not', !meta.imageFits(10_000, 10_000) && !meta.imageFits(4_097, 10) && !meta.imageFits(10, 4_097) && meta.imageFits(4_096, 4_096) && !meta.imageFits(0, 0))
        const detail = code('components/TokenDetail.tsx'), list = code('components/Catalog.tsx'), img = text('components/TokenImage.tsx')
        t('the token page and the catalog draw a token\'s image through that reader — no address a document names goes into an <img> as it is',
            !/<img[^>]*src=\{m\.(image|banner)\}/.test(detail) && !/<img[^>]*src=\{images\.get/.test(list) && /<TokenImage src=\{m\.banner\}/.test(detail) && /<TokenImage src=\{m\.image\}/.test(detail) && /<TokenImage[^>]*src=\{images\.get\(mint\)!\}[^>]*lazy/.test(list))
        t('…and the picture is measured before it is drawn: one past the ceiling never reaches the page', /fetchImage\(src\)/.test(img) && /imageFits\(probe\.naturalWidth, probe\.naturalHeight\)/.test(img) && /URL\.revokeObjectURL/.test(img))
        // decoded, a picture of 4,096 × 4,096 holds 64 MiB for as long as it is on the page — and a list shows fifty
        const image = await import('../lib/image.ts')
        const size = (w: number, h: number) => { const s = meta.drawnSize(w, h); return `${s.width}x${s.height}${s.scaled ? ' copy' : ''}` }
        t('a picture is DRAWN as it is up to 1,200 pixels a side — the app\'s own widest upload, the banner; a larger one from a copy brought down to that on its longer side, its shape kept',
            meta.MAX_DRAWN_SIDE === 1_200 && image.BANNER_MAX_EDGE === meta.MAX_DRAWN_SIDE && size(1_200, 1_200) === '1200x1200' && size(1_200, 400) === '1200x400' && size(28, 28) === '28x28'
            && size(4_096, 4_096) === '1200x1200 copy' && size(1_201, 1_201) === '1200x1200 copy' && size(4_096, 1_024) === '1200x300 copy' && size(1_024, 4_096) === '300x1200 copy' && size(4_096, 1) === '1200x1 copy',
            [size(4_096, 4_096), size(4_096, 1_024), size(1_200, 400), size(4_096, 1)].join(', '))
        const drawing = code('components/TokenImage.tsx')
        t('…the picture component draws by that size: within the bound the picture itself (an animated one keeps its frames), past it the copy, made in its turn and scaled from the bytes where the browser can (from the picture where it cannot) — and the large picture is let go before the copy is shown',
            /const size = drawnSize\(probe\.naturalWidth, probe\.naturalHeight\)\s*if \(!size\.scaled\) \{ made = address; setUrl\(address\); return \}\s*const copy = await inTurn\(async \(\) => alive \? smallerCopy\(blob, probe, size\.width, size\.height\) : null\)\s*probe\.onload = probe\.onerror = null\s*probe\.removeAttribute\('src'\)\s*URL\.revokeObjectURL\(address\)\s*if \(!copy \|\| !alive\) return\s*made = URL\.createObjectURL\(copy\)\s*setUrl\(made\)/.test(drawing)
            && /canvas\.width = width\s*canvas\.height = height/.test(drawing) && /scaled = await createImageBitmap\(bytes, \{ resizeWidth: width, resizeHeight: height, resizeQuality: 'medium' \}\)/.test(drawing) && /pen\.drawImage\(scaled \?\? picture, 0, 0, width, height\)\s*scaled\?\.close\(\)\s*canvas\.toBlob\(copy => \{ canvas\.width = canvas\.height = 0; done\(copy\) \}, 'image\/webp', 0\.9\)/.test(drawing))
    }

    // ------------------------------------------------------------------------------------------------
    console.log(`\n11. A LOST PATH KEEPS ITS QUERY; THE APP'S OWN ADDRESS IS NOT A GATEWAY PATH\n${line()}`)
    {
        const lost = await import('../lib/lostPath.ts')
        const MINT = '345pmRqfyVbmvBvFXHXZbHkbzEq3HUuBPiaw9pTPc6qL'
        t('/token/?mint=… leads to /token?mint=…', lost.lostPathTarget('/token/', `?mint=${MINT}`, '') === `/token?mint=${MINT}`, String(lost.lostPathTarget('/token/', `?mint=${MINT}`, '')))
        t('/catalog/?utm=1#frag keeps both; a target that brings its own query (/token/<mint>) keeps only the fragment',
            lost.lostPathTarget('/catalog/', '?utm=1', '#frag') === '/catalog?utm=1#frag' && lost.lostPathTarget(`/token/${MINT}`, '?x=1', '#f') === `/token?mint=${MINT}#f`)
        t('…called with the path alone, it answers too', lost.lostPathTarget('/catalog/') === '/catalog' && lost.lostPathTarget('/catalog') === null)
        t('the guard in the page hands it the query and the fragment', /target\(location\.pathname,location\.search,location\.hash\)/.test(lost.LOST_PATH_SCRIPT))
        const rpc = await import('../lib/rpc.ts')
        const ID = 'a'.repeat(43)
        t('a page under a gateway path whose own scripts lie under that path: shared', rpc.sharedPath(`/${ID}/`, `/${ID}/_next/static/chunks/x.js`) && rpc.sharedPath(`/${ID}/catalog`, `/${ID}/_next/static/chunks/x.js`))
        t('the app\'s OWN address with a first segment of 43 characters (the fallback page: its scripts come from /_next/): NOT shared',
            !rpc.sharedPath(`/${ID}`, '/_next/static/chunks/x.js') && !rpc.sharedPath(`/${MINT.slice(0, 43)}`, '/_next/static/chunks/x.js'))
        t('…where the page cannot tell where its scripts came from, the path alone decides', rpc.sharedPath(`/${ID}/`) && rpc.sharedPath(`/${ID}`, null) && !rpc.sharedPath('/catalog', null))
        const tab = code('lib/tabMemory.ts')
        t('the tab\'s memory asks the same rule with the same evidence (no rule of its own for what a gateway path is)', /if \(sharedPath\(path, pageScripts\(\)\)\) return said/.test(tab) && /sharedOrigin = sharedPath\(window\.location\.pathname, pageScripts\(\)\)/.test(code('lib/rpc.ts')))
    }
    console.log(`\n12. A TRADE'S FIGURES COUNT JITO'S TIP WHILE THE BOX IS TICKED: WHAT A BUY TAKES, WHAT A SELL BRINGS\n${line()}`)
    {
        const handover = await import('../lib/handover.ts')
        const one = new BN(1_000_000_000), fee = new BN(4_500_000)
        const plain = handover.buyLeaves({ amountRaw: one, appFeeRaw: fee, quoteKey: 'SOL', jito: false })
        const tipped = handover.buyLeaves({ amountRaw: one, appFeeRaw: fee, quoteKey: 'SOL', jito: true })
        const usdc = handover.buyLeaves({ amountRaw: new BN(50_000_000), appFeeRaw: new BN(225_000), quoteKey: 'USDC', jito: true })
        const usdcPlain = handover.buyLeaves({ amountRaw: new BN(50_000_000), appFeeRaw: new BN(225_000), quoteKey: 'USDC', jito: false })
        t('a buy of 1 SOL, the box not ticked: 1.0045 SOL in all, no tip named', plain.totalRaw.toString() === '1004500000' && plain.tipLamports === null, `${plain.totalRaw}`)
        t('…ticked, on a SOL pool: the tip is IN the sum — 1.0046 SOL', tipped.totalRaw.toString() === String(1_004_500_000 + tx.JITO_DEFAULT_TIP_LAMPORTS) && tx.JITO_DEFAULT_TIP_LAMPORTS === 100_000 && tipped.tipLamports === null, `${tipped.totalRaw}`)
        t('…ticked, on a USDC pool: the sum stays in USDC and the tip is named beside it, in lamports of SOL', usdc.totalRaw.toString() === '50225000' && usdc.tipLamports === tx.JITO_DEFAULT_TIP_LAMPORTS && usdcPlain.tipLamports === null, `${usdc.totalRaw} + ${usdc.tipLamports}`)
        const less = handover.lessJitoTip
        t('a SELL through Jito: where it pays out SOL the figure is less by the tip — 0.777 reads 0.7769 — and never below nothing; where it pays out USDC or NIPPIN, and without Jito, the figure stands',
            Math.abs(less(0.777, { unit: 'SOL', jito: true }) - 0.7769) < 1e-12 && less(0.00005, { unit: 'SOL', jito: true }) === 0 && less(12.5, { unit: 'USDC', jito: true }) === 12.5 && less(40, { unit: 'NIPPIN', jito: true }) === 40 && less(0.777, { unit: 'SOL', jito: false }) === 0.777)
        const box = code('components/BuySell.tsx'), swapBox = code('components/NippinSwap.tsx')
        t('…and both boxes draw a sell\'s two figures through it: "You keep about" and "At least" in the trade box, "You receive" and "At least" in the NIPPIN swap',
            (box.match(/lessJitoTip\(quote\.(?:netOut \?\? quote\.amountOut|minNetOut \?\? 0), \{ unit: q\.key, jito \}\)/g) ?? []).length === 2
            && /const out = \(raw: BN\) => num\(lessJitoTip\(Number\(raw\.toString\(\)\) \/ 10 \*\* TOKEN_DECIMALS\[to\], \{ unit: to, jito \}\)/.test(swapBox) && /\{out\(quote\.amountOut\)\}/.test(swapBox)
            && /const outAtLeast = \(raw: BN\) => num\(floorShown\(lessJitoTip\(Number\(raw\.toString\(\)\) \/ 10 \*\* TOKEN_DECIMALS\[to\], \{ unit: to, jito \}\), to === 'NIPPIN' \? 2 : 6\), to === 'NIPPIN' \? 2 : 6\)/.test(swapBox) && /min: outAtLeast\(quote\.minOut\)/.test(swapBox))
        const more = handover.plusJitoTip
        t('what a swap says leaves the wallet "at most": paid in SOL through Jito, the tip is IN the figure — 0.5 SOL reads 0.5001; paid in USDC or NIPPIN, and without Jito, the figure stands',
            more(new BN(500_000_000), { unit: 'SOL', jito: true }).toString() === String(500_000_000 + tx.JITO_DEFAULT_TIP_LAMPORTS) && more(new BN(500_000_000), { unit: 'SOL', jito: false }).toString() === '500000000'
            && more(new BN(12_500_000), { unit: 'USDC', jito: true }).toString() === '12500000' && more(new BN(40_000_000), { unit: 'NIPPIN', jito: true }).toString() === '40000000'
            && /t\('swapMaxIn', \{ max: fmt\(plusJitoTip\(quote\.maxIn, \{ unit: from, jito \}\), from\), unit: from, slippage: slippageBps \/ 100 \}\)/.test(swapBox) && !/fmt\(quote\.maxIn, from\)/.test(swapBox))
        t('the trade box takes the sum from that one function and has the sentence with the tip in both languages', /buyLeaves\(\{/.test(box) && /tradeLeavesWalletTip/.test(box) && inBothLanguages('tradeLeavesWalletTip') && said('tradeLeavesWalletTip').every(l => /\{tip\} SOL/.test(l) && /Jito/.test(l)))
    }

    console.log(`\n12b. THE TRADE BOX SAYS WHAT THE WALLET HOLDS, AND "MAX" WRITES WHAT CAN BE TRADED\n${line()}`)
    {
        const dbc = await import('../lib/dbc.ts'), handover = await import('../lib/handover.ts')
        const { QUOTES, APP_FEE_BPS } = await import('../lib/constants.ts')
        const { Keypair, PublicKey } = await import('@solana/web3.js')
        const { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } = await import('@solana/spl-token')
        const owner = Keypair.generate().publicKey, mint = Keypair.generate().publicKey
        const found = (key: 'SOL' | 'USDC') => ({ quote: QUOTES[key], pool: { poolState: { baseMint: mint } }, config: { tokenType: 0 } }) as unknown as Parameters<typeof dbc.tradeBalanceKeys>[1]
        const account = (amount: bigint) => { const data = Buffer.alloc(165); data.writeBigUInt64LE(amount, 64); return { lamports: 2_039_280, data } }
        const tokenAta = getAssociatedTokenAddressSync(mint, owner, true, TOKEN_PROGRAM_ID), usdcAta = getAssociatedTokenAddressSync(QUOTES.USDC.mint, owner, true)
        const solKeys = dbc.tradeBalanceKeys(owner, found('SOL')), usdcKeys = dbc.tradeBalanceKeys(owner, found('USDC'))
        t('the accounts read in one request: the wallet and its account of the token on a SOL pool, and its USDC account too on a USDC pool',
            solKeys.length === 2 && solKeys[0].equals(owner) && solKeys[1].equals(tokenAta) && usdcKeys.length === 3 && usdcKeys[1].equals(tokenAta) && usdcKeys[2].equals(usdcAta) && !usdcAta.equals(PublicKey.default))
        const sol = dbc.tradeBalancesFrom(found('SOL'), [{ lamports: 227_209_000, data: Buffer.alloc(0) }, account(1_234_567_890n)])
        const usdc = dbc.tradeBalancesFrom(found('USDC'), [{ lamports: 227_209_000, data: Buffer.alloc(0) }, account(5n), account(50_000_000n)])
        t('on a SOL pool the buy is paid from the wallet\'s lamports, on a USDC pool from its USDC account; the token is the token account\'s amount on both',
            sol.quote.toString() === '227209000' && sol.token.toString() === '1234567890' && usdc.quote.toString() === '50000000' && usdc.token.toString() === '5')
        const none = dbc.tradeBalancesFrom(found('USDC'), [null, null, null])
        t('an account that does not exist holds nothing (a wallet that never held the token, or USDC)', none.quote.isZero() && none.token.isZero() && dbc.tradeBalancesFrom(found('SOL'), [null, null]).quote.isZero())
        let threw = false
        try { await dbc.tradeBalances(owner, found('SOL'), { getMultipleAccountsInfo: async () => { throw new Error('down') } } as never) } catch { threw = true }
        const asked: unknown[] = []
        const read = await dbc.tradeBalances(owner, found('USDC'), { getMultipleAccountsInfo: async (k: unknown[]) => { asked.push(k); return [{ lamports: 1, data: Buffer.alloc(0) }, account(7n), account(9n)] } } as never)
        t('a read the chain did not answer THROWS — the box prints no line then, unknown is not zero; a read that answers is one request', threw && asked.length === 1 && (asked[0] as unknown[]).length === 3 && read.token.toString() === '7' && read.quote.toString() === '9')
        // "max" on a buy paid in a token: the app's share is a transfer on top of the typed amount
        const fits = (held: BN) => { const a = handover.largestBuyWithin(held); return a.add(dbc.appFeeOn(a)).lte(held) && a.addn(1).add(dbc.appFeeOn(a.addn(1))).gt(held) }
        const sample = [1, 2, 221, 222, 223, 1_000, 10_045, 10_046, 50_000_000, 123_456_789, 999_999_999_999].map(n => new BN(n))
        t(`the largest buy within a balance: the amount whose app share (${APP_FEE_BPS / 100}%) on top still fits, and one unit more does not — for every balance tried`,
            dbc.appFeeWallet() !== null && sample.every(fits) && handover.largestBuyWithin(new BN(50_000_000)).toString() === '49776008' && handover.largestBuyWithin(new BN(0)).isZero(),
            sample.filter(h => !fits(h)).map(String).join(',') || handover.largestBuyWithin(new BN(50_000_000)).toString())
        const box = code('components/BuySell.tsx')
        t('the trade box prints the line under its amount field with the swap box\'s sentence, of what the amount is typed in: the token on a sell, the pool\'s quote on a buy',
            /const heldIn = held \? \(sell \? held\.token : held\.quote\) : null/.test(box) && /\{publicKey && heldIn && \(\s*<div className="hint" data-testid="trade-held">\s*\{t\('swapYouHold', \{ amount: [^}]+, unit: unitIn \}\)\}/.test(box) && inBothLanguages('swapYouHold'))
        t('…"max" beside it: all of the token on a sell, the largest buy that fits on a USDC pool, none on a SOL pool; the figure goes into the field digit for digit',
            /const maxIn = heldIn && heldIn\.gtn\(0\) \? \(sell \? heldIn : q\.key === 'SOL' \? null : largestBuyWithin\(heldIn\)\) : null/.test(box)
            && /\{maxIn && maxIn\.gtn\(0\) && <> · <button className="ghost" data-testid="trade-max"[^>]*onClick=\{\(\) => \{ setAmount\(rawToText\(maxIn, decimals\)\); setQuoteErr\(null\); if \(done\) tx\.reset\(\) \}\}>\{t\('swapMax'\)\}<\/button><\/>\}/.test(box) && inBothLanguages('swapMax'))
        t('…read for the wallet and the pool of this render, again every twenty seconds and after a trade; a reading for another wallet is not drawn, a failed one clears the line',
            /try \{ const h = await tradeBalances\(who, foundNow\.current\); if \(same\(\)\) setHeld\(h\) \} catch \{ if \(same\(\)\) setHeld\(null\) \}/.test(box) && /\}, \[publicKey, poolKey\]\)/.test(box)
            && /setInterval\(\(\) => \{ void loadHeld\(\) \}, 20_000\)/.test(box) && /setAmount\(''\); setQuote\(null\); void loadHeld\(\)/.test(box))
    }

    console.log(`\n13. THE TOKEN PAGE SAYS WHEN ITS FIGURES ARE OLD, AND READS THE DOLLAR PRICE WITH EVERY REFRESH\n${line()}`)
    {
        const page = code('components/TokenDetail.tsx')
        const load = page.slice(page.indexOf('const load = async () => {'), page.indexOf('const i = setInterval(load, 15_000)'))
        t('a refresh that fails AFTER a first good read shows one notice above the figures', /data-testid="token-stale"/.test(page) && /t\('tokenRefreshFailed'\)/.test(page) && inBothLanguages('tokenRefreshFailed'))
        t('…also when a graduated token\'s pool is the read that failed', /const stale = /.test(page) && /dammRead === 'failed'/.test(page.slice(page.indexOf('const stale = '), page.indexOf('const stale = ') + 200)))
        t('the SOL price behind every dollar figure is read inside the 15-second refresh, and only a read that gave a price takes the place of the last one',
            /burnState\(\)\.then\(s => \{ if \(alive && s\?\.usdcPerSol\) setUsdPerSol\(s\.usdcPerSol\) \}\)\.catch\(\(\) => undefined\)/.test(load) && (page.match(/\bsetUsdPerSol\(/g) ?? []).length === 1)
    }

    console.log(`\n14. FIVE PLACES: A QUOTE DROPPED FOR ITS AGE, THE CREATOR'S FEES, THE BURN FIELD, A TRADE THAT GIVES NOTHING, THE BUILD FORM'S BUTTON\n${line()}`)
    {
        const box = code('components/BuySell.tsx'), swap = code('components/NippinSwap.tsx')
        t('a quote dropped because it is 15 seconds old leaves a line in the trade box and in the NIPPIN swap',
            [box, swap].every(c => /setExpired\(true\)/.test(c) && /t\('quoteExpired'\)/.test(c) && /data-testid="quote-expired"/.test(c)) && inBothLanguages('quoteExpired'))
        {
            // the clock behind it (`quoteClock`, lib/quoteAge.ts), run with a short life in the test's own time
            const age = await import('../lib/quoteAge.ts')
            const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
            const LIFE = age.QUOTE_MAX_AGE_MS
            let dropped = 0
            const drop = () => { dropped++ }
            const taken = Date.now() - (LIFE - 60)                       // a quote with 60 ms left
            const stop = age.quoteClock(true, taken, false, drop)
            const before = dropped
            await wait(120)
            const ran = dropped
            const held = age.quoteClock(true, taken, true, drop)        // the same quote, old by now, while a transaction is on its way
            await wait(40)
            const whileHeld = dropped
            const after = age.quoteClock(true, taken, false, drop)      // the verdict is in: the clock runs again, and the old quote goes at once
            const atOnce = dropped
            const none = age.quoteClock(false, taken, false, drop)      // no quote, no clock
            const fresh = age.quoteClock(true, Date.now(), false, drop) // a clock that is stopped drops nothing
            fresh?.()
            await wait(30)
            t('the quote\'s clock: it drops the quote when it is fifteen seconds old — not before; a quote already that old goes at once; without a quote no clock runs, and a stopped clock drops nothing',
                typeof stop === 'function' && before === 0 && ran === 1 && atOnce === 2 && after === undefined && none === undefined && typeof fresh === 'function' && dropped === 2, `${before} → ${ran} → ${atOnce} → ${dropped}`)
            t('…and while a transaction of the box is on its way the clock stands still: the quote on the screen is neither dropped nor called old — the wallet is open over it',
                held === undefined && whileHeld === ran, `${whileHeld} drop(s) while held`)
            const effect = /useEffect\(\(\) => quoteClock\(quote !== null, quoteAt, tx\.busy, \(\) => \{ setQuote\(null\); setExpired\(true\) \}\), \[quote, quoteAt, tx\.busy\]\)/
            t('both boxes run that one clock, held for as long as their transaction is busy; an old quote is still never sent — the click and the build look at its age themselves',
                [box, swap].every(c => effect.test(c) && !/QUOTE_MAX_AGE_MS/.test(c) && (c.match(/quoteFresh\(quoteAt, Date\.now\(\)\)/g) ?? []).length === 2 && /builtWhileFresh\(/.test(c))
                && /const busy = status\.state === 'building' \|\| status\.state === 'signing' \|\| status\.state === 'sent'/.test(code('lib/useTx.ts')))
        }
        t('the creator\'s panel answers unreadable fees with a sentence about fees', /t\('claimUnreadable'\)/.test(code('components/ClaimPanel.tsx')) && !/quoteFailed/.test(code('components/ClaimPanel.tsx')) && inBothLanguages('claimUnreadable'))
        const burn = code('components/BurnPanel.tsx')
        t('the burn field: an empty field says nothing, a number above the maximum gets the sentence for too much, any other refusal the amount parser\'s own',
            /if \(!parsed\.ok\) return parsed\.error === 'amountEmpty' \? \{ reason: 'empty' as const, \.\.\.none \}\s+: parsed\.error === 'amountAboveMaximum' \? \{ reason: 'tooBig' as const, \.\.\.none \}\s+: \{ reason: 'amount' as const, error: parsed\.error, params: parsed\.params, \.\.\.none \}/.test(burn)
            && /\{o\.reason === 'empty' \? null\s+: o\.reason === 'amount' \? <p className="sub">\{t\(o\.error, o\.params\)\}<\/p>/.test(burn) && /: o\.reason === 'tooBig' \? <p className="sub">\{t\('burnAmountTooBig', /.test(burn))
        t('a trade that gives nothing has the swap box\'s sentence under a key the trade box shows', inBothLanguages('swapTooSmall') && said('swapTooSmall').map(l => l.split(': ').slice(1).join(': ')).join('|') === said('swapRefused_tooSmall').map(l => l.split(': ').slice(1).join(': ')).join('|')
            && /throw new Error\('swapTooSmall'\)/.test(code('lib/dbc.ts')) && /throw new Error\('swapTooSmall'\)/.test(code('lib/damm.ts')))
        const form = code('components/LaunchForm.tsx')
        t('the build form\'s button names an empty name and an empty symbol, as it names a missing image and category', /nameOk\.error === 'nameEmpty' \? t\('nameEmpty'\)/.test(form) && /symbolOk\.error === 'symbolEmpty' \? t\('symbolEmpty'\)/.test(form))
    }

    console.log(`\n15. THE STAR BOX NAMES THE SOL FEE; THE BURN BUTTON SAYS "UP TO"\n${line()}`)
    {
        const star = code('components/StarBox.tsx'), burn = code('components/BurnPanel.tsx')
        t('stars paid in NIPPIN: the cost line names the SOL that leaves with them (the app fee the hand-over carries)', /t\(o\.feeLamports\.isZero\(\) \? 'starsCost' : 'starsCostFee'/.test(star) && /fee: /.test(star) && inBothLanguages('starsCostFee') && said('starsCostFee').every(l => /\{fee\} SOL/.test(l)))
        t('the burn button names the most NIPPIN the transaction may take — the cap, "up to"', /t\('burnButton', \{ nippin: nip\(o\.cap!\)/.test(burn) && /Burn up to \{nippin\} NIPPIN/.test(said('burnButton')[0] ?? '') && /最多 \{nippin\} NIPPIN/.test(said('burnButton')[1] ?? ''))
    }

    console.log(`\n16. ACCESS: WHAT HAPPENS IS ANNOUNCED; THE WALLET WINDOW'S CLOSE BUTTON HAS A NAME\n${line()}`)
    {
        const status = code('components/TxStatus.tsx')
        t('the status line of every panel is a live region: role="status" while it works and when it is done, role="alert" for the reason it failed; the counting seconds are kept from the reader',
            (status.match(/role="status"/g) ?? []).length >= 4 && (status.match(/role="alert"/g) ?? []).length === 1 && /aria-hidden="true">\(\{status\.seconds\}s\)/.test(status))
        const box = code('components/BuySell.tsx')
        t('…and the trade box\'s quote and refusal too', /role="status"[^>]*data-testid="trade-quote"|data-testid="trade-quote"[^>]*role="status"/.test(box) && /className="notice err"[^>]*role="alert"/.test(box))
        const prov = code('components/Providers.tsx')
        t('the wallet window\'s close button is given a name when the window opens', /wallet-adapter-modal-button-close/.test(prov) && /setAttribute\('aria-label', t\('dismiss'\)\)/.test(prov))
        t('the language switch and the price chart are named in the reader\'s language', /aria-label=\{t\('languageLabel'\)\}/.test(code('components/LanguageSwitch.tsx')) && /aria-label=\{t\('chartLabel'\)\}/.test(code('components/TokenDetail.tsx')) && inBothLanguages('languageLabel') && inBothLanguages('chartLabel'))
    }
    console.log(`\n17. THE HEADER'S LINKS AND ROWS, THE "GRADUATED" MARK, THE LOBBY'S DOORS IN A LOW WINDOW\n${line()}`)
    {
        const sheet = text('app/globals.css')
        const phone = sheet.slice(sheet.lastIndexOf('@media (max-width: 640px) {', sheet.indexOf('.door.object.scroll { width: min(')))
        {
            const shell = code('components/Shell.tsx')
            const links = [...shell.slice(shell.indexOf('<nav>'), shell.indexOf('</nav>')).matchAll(/<a href="\.\/([a-z]+)">\{t\('([A-Za-z]+)'\)\}<\/a>/g)].map(m => `${m[1]}:${m[2]}`)
            t('the header holds five links — Build, Burn & Earn, Catalog, Trending, New Token — the last two under the names the lobby\'s doors carry',
                links.join(' ') === 'build:navBuild burn:navBurn catalog:navCatalog trending:trending new:newlyLaunched' && /\{t\('trending'\)\}/.test(code('app/page.tsx')) && /\{t\('newlyLaunched'\)\}/.test(code('app/page.tsx')) && inBothLanguages('trending') && inBothLanguages('newlyLaunched'), links.join(' '))
            t('between a phone and a wide window the bar grows instead of breaking a button: the row wraps, the links wrap, no text breaks inside one',
                /@media \(min-width: 641px\) and \(max-width: 1100px\) \{\s*\n\s*header\.top \.inner \{ flex-wrap: wrap; height: auto; min-height: 68px; padding-top: 8px; padding-bottom: 8px; row-gap: 8px; \}\s*\n\s*header\.top nav \{ flex-wrap: wrap; \}\s*\n\s*header\.top nav > a, header\.top nav button \{ white-space: nowrap; \}\s*\n\}/.test(sheet))
        }
        t('the header on a phone: the wallet button stands on the last row, right of the language switch',
            /header\.top nav \.row \{ order: 3; \}\s*\n\s*header\.top nav \.wallet-adapter-dropdown, header\.top nav > button \{ order: 4; margin-left: auto; \}/.test(phone))
        t('the tick box of the gate shows where the keyboard stands: an outline when it is focused by a key',
            /\.gate-check input:focus-visible \{ outline: 2px solid #0a52a8; outline-offset: 2px; \}/.test(sheet) && sheet.indexOf('.gate-check input:focus-visible') > sheet.indexOf('.gate-check input {'))
        t('the "graduated" mark goes under the name on a phone, as the mark of a token named NIPPIN does', /\.catalog-table \.graduated \{ display: block; margin: 2px 0 0; \}/.test(phone))
        t('the lobby\'s doors are sized from the room the field has: the field\'s height is a variable, each door at most its row\'s share of the lower 56% less the footer — and never wider than it was; rows are not pressed together',
            /\.field \{ --fh: max\(100vh, 177\.8vw\); height: var\(--fh\); \}/.test(phone) && /@supports \(height: 100dvh\) \{ \.field \{ --fh: max\(100dvh, 177\.8vw\); \} \}/.test(phone)
            && /\.doors \{ --u: calc\(var\(--fh\) \* 0\.56 - 64px\); grid-auto-rows: max-content;/.test(phone) && /\.door\.object\.door-build, \.door\.object\.door-burn \{ width: min\(100%, calc\(var\(--u\)/.test(phone)
            && /\.door\.object\.door-catalog \{ width: min\(46vw, calc\(var\(--u\)/.test(phone) && /\.door\.object\.scroll \{ width: min\(32vw, calc\(var\(--u\)/.test(phone))
        t('the lobby\'s footer takes no tap with its box — its two controls and the opened card do', /html\.lobby footer \{[^}]*pointer-events: none;/.test(sheet) && /html\.lobby footer > a, html\.lobby footer \.verify-link, html\.lobby footer \.verify \.card \{ pointer-events: auto; \}/.test(sheet))
    }

    console.log(`\n18. THE RECORDED HOUR: THIRTY MINUTES ARE THIRTY MINUTES OF COVER ONLY WHILE THEY ARE YOUNG\n${line()}`)
    {
        const burn = await import('../lib/burn.ts')
        const NOW = 29_000_000
        const hist = (minutes: number[]) => ({ bump: 250, buckets: minutes.map(minute => ({ minute })) }) as unknown as import('../lib/burn.ts').PriceHistory
        const run = (n: number, endedAgo: number) => hist(Array.from({ length: n }, (_, i) => NOW - endedAgo - i))
        t('a run of thirty recordings that ends now keeps the hour open for 31 minutes without another one', burn.coverLasts(run(30, 0), NOW) === 31 && burn.coverageAt(run(30, 0), NOW) === 30, `${burn.coverLasts(run(30, 0), NOW)}`)
        const aged = [10, 20, 25, 29].map(a => burn.coverLasts(run(30, a), NOW))
        t('the same thirty, ended 10 / 20 / 25 / 29 minutes ago: 21 / 11 / 6 / 2 minutes — all four still count as "30 of 60 covered"', aged.join(' / ') === '21 / 11 / 6 / 2' && [10, 20, 25, 29].every(a => burn.coverageAt(run(30, a), NOW) === 30), aged.join(' / '))
        t('28 recorded minutes, or thirty that ended half an hour ago and more, do not carry the next minute\'s trade: 0', burn.coverLasts(run(28, 0), NOW) === 0 && burn.coverLasts(run(30, 31), NOW) === 0 && burn.coverLasts(hist([]), NOW) === 0)
        const hour = code('scripts/record-hour.mjs')
        t('record-hour stops on the young minutes and names the cover\'s length', /const enough = \(c\) => c\.minutes >= target && c\.young >= target - 1/.test(hour) && /if \(enough\(now\)\) break/.test(hour) && /burn\.coverLasts\(s\.historyRaw, nowMinute\)/.test(hour))
    }
    console.log(`\n19. FUNCTIONS THE PAGES CALL\n${line()}`)
    {
        const trades = await import('../lib/trades.ts'), dbc = await import('../lib/dbc.ts'), damm = await import('../lib/damm.ts'), meta = await import('../lib/metadata.ts')
        const { deriveTokenVaultAddress } = await import('@meteora-ag/cp-amm-sdk')
        const { QUOTES } = await import('../lib/constants.ts')
        const A = Keypair.generate().publicKey, B = Keypair.generate().publicKey
        const tr = (unix: number, side: 'buy' | 'sell', trader: PublicKey, quote: number, price: number) => ({ signature: `s${unix}`, slot: unix, unix, side, trader, quoteRaw: new BN(Math.round(quote * 1e9)), tokenRaw: new BN(0), quote, token: quote / price, price }) as unknown as import('../lib/trades.ts').Trade
        // four trades, two buckets of five minutes (900…1199 and 1200…1499)
        const cs = trades.candles([tr(1300, 'buy', B, 4, 7), tr(1000, 'buy', A, 1, 2), tr(1190, 'buy', A, 3, 3), tr(1100, 'sell', B, 2, 5)], 300)
        t('candles: four trades in two buckets — open, high, low and CLOSE of each, as figures',
            cs.length === 2 && JSON.stringify(cs[0]) === JSON.stringify({ unix: 900, open: 2, high: 5, low: 2, close: 3 }) && JSON.stringify(cs[1]) === JSON.stringify({ unix: 1200, open: 7, high: 7, low: 7, close: 7 }), JSON.stringify(cs))
        const raw = (unix: number, units: number, price: number, side: 'buy' | 'sell' = 'buy') => ({ ...tr(unix, side, A, units / 1e9, price), quoteRaw: new BN(units) })
        const painted = trades.candles([tr(1000, 'buy', A, 1, 2), raw(1010, 2, 3.63), raw(1020, 999, 2.5), raw(1025, 3, 0.9, 'sell'), raw(1030, 1_000, 2.1), raw(1300, 5, 9)], 300)
        t('a trade of under a thousand raw units is no part of a candle: by rounding alone a buy of two lamports stands at 1.8 times the price, and it costs a transaction fee — it paints no high and no low, a bucket that holds nothing else has no candle, and from a thousand units on a trade counts',
            trades.MIN_CANDLE_QUOTE_RAW === 1_000 && painted.length === 1 && JSON.stringify(painted[0]) === JSON.stringify({ unix: 900, open: 2, high: 2.1, low: 2, close: 2.1 }), JSON.stringify(painted))
        const top = trades.topTraders([tr(1, 'buy', A, 1, 1), tr(2, 'sell', A, 3, 1), tr(3, 'buy', B, 2, 1)])
        t('top traders: three trades of two wallets — bought, sold, the count and the order as figures',
            top.length === 2 && top[0].trader.equals(A) && top[0].bought === 1 && top[0].sold === 3 && top[0].trades === 2 && top[1].trader.equals(B) && top[1].bought === 2 && top[1].sold === 0 && top[1].trades === 1,
            top.map(x => `${x.bought}/${x.sold}/${x.trades}`).join(' '))
        // one token account: the mint at byte 0, the owner at byte 32
        const mint = Keypair.generate().publicKey, holder = Keypair.generate().publicKey, account = Keypair.generate().publicKey
        const tokenAccount = (owner: PublicKey, raw: bigint) => { const d = Buffer.alloc(165); mint.toBuffer().copy(d, 0); owner.toBuffer().copy(d, 32); d.writeBigUInt64LE(raw, 64); return d }
        const holdersConn = { getTokenLargestAccounts: async () => ({ value: [{ address: account, uiAmountString: '250000000', uiAmount: 250_000_000 }] }), getMultipleAccountsInfo: async () => [{ data: tokenAccount(holder, 250_000_000_000_000n) }] } as unknown as Connection
        const hs = await trades.largestHolders(mint, 1_000_000_000, holdersConn)
        t('largest holders: the owner of an account is read at byte 32 (bytes 0–32 are the mint), its share a figure — 25%', !!hs && hs.length === 1 && hs[0].owner !== null && hs[0].owner.equals(holder) && !hs[0].owner.equals(mint) && hs[0].amount === 250_000_000 && hs[0].sharePct === 25, hs?.[0]?.owner?.toBase58().slice(0, 8) ?? '')
        const conn = (await import('../lib/constants.ts')).connection as unknown as Record<string, unknown>, savedInfo = conn.getAccountInfo
        try {
            conn.getAccountInfo = async () => ({ data: tokenAccount(holder, 1_234_000_000n) })
            const held = await dbc.holdingOf(holder, mint)
            t('the creator\'s holding: 1,234,000,000 raw units are 1,234 tokens — six decimals', held === 1_234, String(held))
        } finally { conn.getAccountInfo = savedInfo }
        t('the share of the supply: ten million tokens are 1%', dbc.supplyPct(10_000_000) === 1 && dbc.supplyPct(1_000_000_000) === 100, String(dbc.supplyPct(10_000_000)))
        {
            const { explorerUrl } = await import('../lib/constants.ts')
            t('a link to an address goes to Solscan\'s account page and one to a transaction to its tx page',
                explorerUrl('address', mint.toBase58()) === `https://solscan.io/account/${mint.toBase58()}` && explorerUrl('tx', 'abc') === 'https://solscan.io/tx/abc', explorerUrl('address', mint.toBase58()))
        }
        // the creator's pool claims: a position's fees with the token as A and as B; the claim's two vaults
        const cp = damm.cpAmm as unknown as Record<string, unknown>, savedCp = { get: cp.getPositionsByUserAndTokenMint, claim: cp.claimPositionFee }
        const zero32 = Array(32).fill(0), quoteMint = QUOTES.SOL.mint, pool = Keypair.generate().publicKey
        const position = (aIsToken: boolean) => ({
            position: Keypair.generate().publicKey, positionNftAccount: Keypair.generate().publicKey, pool,
            poolState: { tokenAMint: aIsToken ? mint : quoteMint, tokenBMint: aIsToken ? quoteMint : mint, tokenAFlag: 0, tokenBFlag: 0, feeAPerLiquidity: zero32, feeBPerLiquidity: zero32, rewardInfos: [], liquidity: new BN(0) },
            positionState: { unlockedLiquidity: new BN(0), vestedLiquidity: new BN(0), permanentLockedLiquidity: new BN(0), feeAPerTokenCheckpoint: zero32, feeBPerTokenCheckpoint: zero32,
                feeAPending: new BN(aIsToken ? 5_000_000 : 400_000_000), feeBPending: new BN(aIsToken ? 400_000_000 : 5_000_000), rewardInfos: [] },
        })
        const found = { pool: { poolState: { baseMint: mint } }, quote: QUOTES.SOL } as unknown as import('../lib/dbc.ts').FoundPool
        try {
            const figures: string[] = []
            for (const aIsToken of [true, false]) {
                cp.getPositionsByUserAndTokenMint = async () => [position(aIsToken)]
                const r = await damm.lpPositionsOf(holder, found, null)
                figures.push(`${r.source} ${r.positions[0]?.baseFee} / ${r.positions[0]?.quoteFee} ${damm.hasLpFee(r.positions[0])}`)
            }
            t('a position\'s claimable fees: 5 tokens and 0.4 SOL come back as 5 and 0.4 — with the token as A and with the token as B',
                figures.join(' | ') === 'owner 5 / 0.4 true | owner 5 / 0.4 true', figures.join(' | '))
            // the owner's own query refused and no pool in hand: before graduation there is no position; after it the pool was not read
            cp.getPositionsByUserAndTokenMint = async () => { throw new Error('refused') }
            const sourceOf = async (isMigrated: boolean) => (await damm.lpPositionsOf(holder, { ...found, row: { isMigrated } } as unknown as import('../lib/dbc.ts').FoundPool, null)).source
            t('without the pool, a token on the curve has no position ("none") and a graduated one\'s could not be read ("unavailable") — not "nothing to claim"',
                await sourceOf(false) === 'none' && await sourceOf(true) === 'unavailable', `${await sourceOf(false)} / ${await sourceOf(true)}`)
            let asked: Record<string, unknown> | null = null
            cp.claimPositionFee = async (args: Record<string, unknown>) => { asked = args; return { instructions: [SystemProgram.transfer({ fromPubkey: holder, toPubkey: holder, lamports: 1 })] } }
            const p = position(true)
            const claim = await damm.creatorLpClaimIxs(holder, p as unknown as Parameters<typeof damm.creatorLpClaimIxs>[1])
            const a = asked as unknown as { tokenAVault: PublicKey; tokenBVault: PublicKey; tokenAMint: PublicKey; tokenBMint: PublicKey }
            t('the creator\'s pool claim names vault A as the vault of mint A and vault B as the vault of mint B',
                !!a && a.tokenAMint.equals(mint) && a.tokenBMint.equals(quoteMint) && a.tokenAVault.equals(deriveTokenVaultAddress(mint, pool)) && a.tokenBVault.equals(deriveTokenVaultAddress(quoteMint, pool)) && !a.tokenAVault.equals(a.tokenBVault)
                && claim.optional.every(o => o.kind === 'record') && claim.instructions.length === 1 + claim.optional.length)
        } finally { cp.getPositionsByUserAndTokenMint = savedCp.get; cp.claimPositionFee = savedCp.claim }
        // a stranger's document: the one fetch of it reads no more than the cap
        const doc = (bytes: number) => { const body = JSON.stringify({ name: 'Doc', symbol: 'DOC', description: '' }); return body.slice(0, -2) + ' '.repeat(Math.max(0, bytes - body.length)) + '"}' }
        const served = async (bytes: number) => {
            globalThis.fetch = (async () => new Response(doc(bytes), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
            try { return await meta.fetchTokenMeta(Keypair.generate().publicKey, { name: 'Doc', symbol: 'DOC', uri: 'https://arweave.net/' + 'a'.repeat(43) }) } finally { globalThis.fetch = noNetwork }
        }
        const atCap = await served(meta.MAX_DOCUMENT_BYTES), over = await served(meta.MAX_DOCUMENT_BYTES + 1)
        t(`a token's document of exactly ${meta.MAX_DOCUMENT_BYTES.toLocaleString('en-US')} bytes is read; one byte more and it is not`,
            !!atCap?.meta && atCap.meta.name === 'Doc' && !!over && over.meta === null && over.onChain.name === 'Doc', `${atCap?.meta ? 'read' : 'not read'} / ${over?.meta ? 'read' : 'not read'}`)
    }

    // ------------------------------------------------------------------------------------------------
    console.log(`\n20. A TOKEN'S DOCUMENT CANNOT TAKE THE TOKEN PAGE AWAY\n${line()}`)
    {
        const detail = code('components/TokenDetail.tsx'), route = code('app/token/page.tsx')
        t('the token page stands behind a guard: a page that fails while it is drawn is drawn once more WITHOUT the document — once: the guard keeps in mind that it has, and a page that fails without the document as well is handed on to the framework',
            /static getDerivedStateFromError\(error: unknown\) \{ return \{ failed: error \?\? new Error\('[^']+'\) \} \}\s*componentDidCatch\(\) \{ this\.setState\(s => s\.noDoc \? null : \{ noDoc: true, failed: undefined \}\) \}\s*render\(\) \{\s*if \(this\.state\.noDoc && this\.state\.failed !== undefined\) throw this\.state\.failed\s*return <TokenPage mint=\{this\.props\.mint\} noDoc=\{this\.state\.noDoc \|\| this\.state\.failed !== undefined\} \/>\s*\}/.test(detail))
        t('…the document reaches the page through ONE name, and without the document that name holds nothing: the chain\'s name and ticker stand, and the page says that the document could not be read',
            /const m = noDoc \? null : meta\?\.meta \?\? null/.test(detail) && (detail.match(/meta\??\.meta\b/g) ?? []).length === 2
            && /\{\(meta === null \|\| \(meta && !meta\.unreadHost && \(noDoc \|\| !meta\.meta\)\)\) && <div className="hint"[^>]*>\{t\('tokenNoMeta'\)\}<\/div>\}/.test(detail))
        t('…and each mint has a page of its own: what the guard has learnt of one token is not said of the next', /<TokenDetail key=\{mint\} mint=\{mint\} \/>/.test(route))
    }

    // ------------------------------------------------------------------------------------------------
    console.log(`\n21. A DOCUMENT IS READ AT ONE ADDRESS, A GATEWAY THAT GAVE NO ANSWER IN TIME STANDS BACK, THE CHAIN'S NAME DOES NOT WAIT\n${line()}`)
    {
        const meta = await import('../lib/metadata.ts')
        const { connection } = await import('../lib/constants.ts')
        const id = 'bVLEkL1SOPFCzIYi8T_QNnh17VlDp4RylU6YTwCMVRw', label = 'nvjmjef5ki4pcqwmqyrpcp6qgz4hl3kziotyi4uvj2me6aemkuoa'   // a measured id and its label, as in section 10
        const known = { name: 'Doc', symbol: 'DOC', uri: `https://arweave.net/${id}` }
        const asked: string[] = []
        const serve = (answer: (gateway: string) => Response | Promise<Response>) => {
            asked.length = 0
            globalThis.fetch = (async (input: RequestInfo | URL) => { const host = new URL(String(input)).host; asked.push(host); return answer(host.replace(`${label}.`, '')) }) as typeof fetch
        }
        const walk = () => asked.map(h => h.startsWith(label) ? `id.${h.slice(label.length + 1)}` : h).join(' ')
        const document = () => new Response(JSON.stringify({ name: 'Doc' }), { status: 200 })
        const read = (mint = Keypair.generate().publicKey) => meta.fetchTokenMeta(mint, known)
        const next = () => { asked.length = 0; return read() }        // another token with the same document: what is asked for it alone
        try {
            // what an address ANSWERED is the document, or it is none: the id names the bytes
            const mintA = Keypair.generate().publicKey
            serve(() => new Response('<html>no document</html>', { status: 200 }))
            const noJson = await read(mintA), first = asked.length
            const again = await read(mintA)
            t('bytes that are no JSON are read at ONE address of their id, not at each of the six — and not again on this page', meta.documentSources(known.uri).urls.length === 6 && noJson?.meta === null && noJson.unreadHost === null && noJson.onChain.name === 'Doc' && first === 1 && asked.length === 1 && again === noJson, `${first} request(s), then ${asked.length - first}`)
            serve(() => new Response('x'.repeat(meta.MAX_DOCUMENT_BYTES + 1), { status: 200 }))
            const tooLarge = await read()
            t('…and so is a document past the cap', tooLarge?.meta === null && asked.length === 1, `${asked.length} request(s)`)
            serve(g => g === 'turbo-gateway.com' ? new Response('Pending', { status: 202 }) : document())
            const pending = await read()
            t('a gateway that says 202 — it does not hold the bytes yet — has not answered: the next address is asked and its document read', pending?.meta?.name === 'Doc' && walk() === 'id.turbo-gateway.com id.ar-io.dev', walk())
            const mintB = Keypair.generate().publicKey
            serve(() => { throw new TypeError('Failed to fetch') })
            const unserved = await read(mintB), all = asked.length
            serve(document)
            const later = await read(mintB)
            t('an id that NO address serves is asked at all six and is not kept: a fresh launch reaches the gateways minutes later, and the next look reads it', unserved?.meta === null && all === 6 && later?.meta?.name === 'Doc' && asked.length === 1, `${all} request(s), then ${asked.length}`)

            // a gateway that gave no answer in TIME stands at the back of the line for the next document and the next picture
            const inTime = () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError') }
            meta.forgetSlowGateways()
            serve(g => g === 'turbo-gateway.com' ? inTime() : document())
            await read(); const slow = walk()
            await next(); const after = walk()
            t('the first gateway gives no answer in time: the document comes from the second — and the NEXT document asks the second first, the slow one not at all', slow === 'id.turbo-gateway.com id.ar-io.dev' && after === 'id.ar-io.dev', `${slow} | ${after}`)
            asked.length = 0
            await meta.fetchImage(`https://${label}.turbo-gateway.com/${id}`)
            t('…and so does the next picture, whose address names the slow gateway', walk() === 'id.ar-io.dev', walk())
            serve(g => g === 'turbo-gateway.com' ? document() : new Response('nope', { status: 404 }))
            const last = await read(); const backOnly = walk()
            await next(); const restored = walk()
            t('to the BACK only: when the others have nothing it is still asked, after them — and a gateway that answers stands at its place again', last?.meta?.name === 'Doc' && backOnly === 'id.ar-io.dev id.arweave.net ar-io.dev arweave.net id.turbo-gateway.com' && restored === 'id.turbo-gateway.com', `${backOnly} | ${restored}`)
            serve(g => g === 'turbo-gateway.com' ? (() => { throw new TypeError('Failed to fetch') })() : document())
            await read(); await next()
            t('only a timeout counts: a gateway that refuses at once is asked first again the next time', walk() === 'id.turbo-gateway.com id.ar-io.dev', walk())
            serve(inTime)
            await read(); const nobody = asked.length
            serve(document)
            await next()
            t('an id NOBODY serves is held open by every gateway: all of them stand back, so the order among them is what it was — an id cannot take a gateway away from the ids it does serve', nobody === 6 && walk() === 'id.turbo-gateway.com', `${nobody} request(s), then ${walk()}`)
            meta.forgetSlowGateways()

            // a LIST gives one document the time of one address. The clock is this section's own: an address that holds a
            // request lets its time pass and then says "timeout", as the platform does.
            const clock = Date.now
            let passed = 0
            Date.now = () => clock() + passed
            try {
                const held = (ms: number): never => { passed += ms; throw new DOMException('The operation was aborted due to timeout', 'TimeoutError') }
                const listed = (mint = Keypair.generate().publicKey) => meta.fetchTokenMeta(mint, known, meta.LIST_DOCUMENT_MS)
                const refuses = () => new Response('nope', { status: 404 })
                serve(g => g === 'turbo-gateway.com' ? (() => { throw new TypeError('Failed to fetch') })() : document())
                const second = await listed()
                t('a LIST reads a document with a time of its own: an address that refuses at once costs it none, and the document is read at the next', second?.meta?.name === 'Doc' && walk() === 'id.turbo-gateway.com id.ar-io.dev', walk())
                const mintK = Keypair.generate().publicKey
                serve(document)
                const forList = await listed(mintK); asked.length = 0
                const forPage = await read(mintK)
                t('…and a document a list has read is the page\'s too: kept, not asked for again', forList?.meta?.name === 'Doc' && forPage === forList && asked.length === 0, `${asked.length} request(s)`)
                let nth = 0
                serve(() => { nth++; if (nth === 1) { passed += 7_000; return refuses() } return held(1_000) })
                const cut = await listed(), cutWalk = walk()
                serve(g => g === 'turbo-gateway.com' ? refuses() : document())
                await next(); const lineCut = walk()
                t('…its time may run out at a LATER address — seven seconds lost at one that had nothing, one more at the next: the walk ends there, eight seconds in all — and the gateway that was cut short, not having had its own time, does not stand back',
                    cut?.meta === null && cutWalk === 'id.turbo-gateway.com id.ar-io.dev' && lineCut === 'id.turbo-gateway.com id.ar-io.dev', `${cutWalk} | ${lineCut}`)
                meta.forgetSlowGateways()
                serve(() => held(8_000))
                const before = passed
                await read()
                t('the token page still gives its ONE document every address, each its own eight seconds: six requests, forty-eight seconds', asked.length === 6 && passed - before === 48_000, `${asked.length} request(s), ${(passed - before) / 1000} s`)
                meta.forgetSlowGateways()
            } finally { Date.now = clock }

            // the list's readers
            {
                const never = () => new Promise<void>(() => {})
                const counts = [1, 2, 3, 6, 7, 11, 12].map(n => { const r = meta.readersOf<number>(6, never, () => true); r.add(Array.from({ length: n }, (_, i) => i)); return `${n}:${r.running()}+${r.waiting()}` })
                t('the list\'s readers: n documents put in at once start as many readers as there are documents, six at the most, and the rest wait — one for one, two for two, six from six on',
                    counts.join(' ') === '1:1+0 2:2+0 3:3+0 6:6+0 7:6+1 11:6+5 12:6+6', counts.join(' '))
                const begun: number[] = [], done = new Map<number, () => void>()
                const hold = (i: number) => new Promise<void>(end => { begun.push(i); done.set(i, end) })
                const turn = () => new Promise<void>(r => setTimeout(r, 0))
                const two = meta.readersOf<number>(6, hold, () => true)
                two.add([0, 1]); const both = begun.join()
                two.add([2]); const later = begun.join()
                t('…of two documents the second is read while the first is HELD, and one put in later starts a reader of its own beside the held ones', both === '0,1' && later === '0,1,2' && two.running() === 3 && two.waiting() === 0, `${both} | ${later}`)
                begun.length = 0; done.clear()
                const pair = meta.readersOf<number>(2, hold, () => true)
                pair.add([10, 11, 12, 13, 14]); const first = begun.join()
                done.get(11)?.(); await turn(); const next3 = begun.join()
                done.get(10)?.(); done.get(12)?.(); await turn(); const next5 = begun.join()
                done.get(13)?.(); done.get(14)?.(); await turn()
                t('…a reader takes the NEXT document when its own is done: each is read once, in the order put in, and the readers end when nothing waits', first === '10,11' && next3 === '10,11,12' && next5 === '10,11,12,13,14' && pair.running() === 0 && pair.waiting() === 0, `${first} | ${next3} | ${next5}; ${pair.running()} running`)
                const read: number[] = []
                const failing = meta.readersOf<number>(1, async i => { read.push(i); if (i === 0) throw new Error('this one fails') }, () => true)
                failing.add([0, 1, 2]); await turn(); await turn()
                t('…a read that FAILS ends that document, not its reader: the next ones are read', read.join() === '0,1,2' && failing.running() === 0, read.join())
                begun.length = 0; done.clear()
                let here = true
                const leaving = meta.readersOf<number>(1, hold, () => here)
                leaving.add([20, 21, 22]); here = false
                done.get(20)?.(); await turn()
                leaving.add([23]); await turn()
                t('…and a page that is left reads no more: the reader ends with the document it had, what waited is dropped and nothing new is begun', begun.join() === '20' && leaving.running() === 0 && leaving.waiting() === 0, `${begun.join()}; ${leaving.running()} running, ${leaving.waiting()} waiting`)
            }

            // one copy of a picture at a time
            {
                const log: string[] = [], ends = new Map<string, (v: string) => void>()
                const work = (name: string) => () => new Promise<string>(end => { log.push(`${name} begun`); ends.set(name, v => { log.push(`${name} done`); end(v) }) })
                const turn = () => new Promise<void>(r => setTimeout(r, 0))
                const a = meta.inTurn(work('a')), b = meta.inTurn(async () => { log.push('b begun'); throw new Error('b fails') }), c = meta.inTurn(work('c'))
                await turn(); const atFirst = log.join()
                ends.get('a')!('A'); await turn(); const afterA = log.join()
                ends.get('c')!('C')
                const got = [await a, await b.then(() => 'no failure', (e: Error) => e.message), await c]
                t('the smaller copies of large pictures are made ONE at a time, in the order they were asked for: the second begins only when the first is done, one that fails does not stop the line, and each caller gets its own answer',
                    atFirst === 'a begun' && afterA === 'a begun,a done,b begun,c begun' && got.join() === 'A,b fails,C', `${atFirst} | ${afterA} | ${got.join()}`)
            }

            // the chain's name: one read, shared, and handed on before the walk to the document has ended
            const account = (name: string) => { const b = Buffer.alloc(607); b[0] = 4; const put = (o: number, s: string, width: number) => { b.writeUInt32LE(width, o); Buffer.from(s).copy(b, o + 4); return o + 4 + width }; put(put(put(65, name, 32), 'CHN', 10), known.uri, 200); return { data: b } }
            const conn = connection as unknown as { getAccountInfo: (k: PublicKey) => Promise<unknown> }
            const savedGet = conn.getAccountInfo
            let reads = 0, fails = false
            conn.getAccountInfo = async () => { reads++; if (fails) throw new Error('no answer'); return account('On Chain') }
            try {
                const mint = Keypair.generate().publicKey
                let release: (r: Response) => void = () => undefined
                serve(() => new Promise<Response>(r => { release = r }))                       // the gateway holds the request open
                let documentRead = false
                const fetched = meta.fetchTokenMeta(mint).then(m => { documentRead = true; return m })
                const [one, two] = await Promise.all([meta.onChainMeta(mint), meta.onChainMeta(mint)])
                t('the chain\'s name and ticker are handed on while the gateway still holds the document\'s request open — and the account is read ONCE for the page and the document together',
                    one?.name === 'On Chain' && one.symbol === 'CHN' && one === two && !documentRead && reads === 1, `${reads} read(s), document ${documentRead ? 'read' : 'pending'}`)
                release(document())
                const whole = await fetched
                t('…the document, once read, carries that same answer', whole?.onChain === one && whole?.meta?.name === 'Doc' && reads === 1)
                fails = true
                const other = Keypair.generate().publicKey
                const none = await meta.onChainMeta(other)
                fails = false
                const then = await meta.onChainMeta(other)
                t('a read that failed is not kept: the next one asks again', none === null && then?.name === 'On Chain' && reads === 3, `${reads} read(s)`)
            } finally { conn.getAccountInfo = savedGet }
            const detail = code('components/TokenDetail.tsx')
            t('the token page asks for the chain\'s name on its own and shows it — the headline, the ticker and the marks that hang on the name — before the document is there',
                /void onChainMeta\(mintKey\)\.then\(c => \{ if \(alive\) setChain\(c\) \}\)\s*fetchTokenMeta\(mintKey\)/.test(detail)
                && /const title = \(meta\?\.onChain \?\? chain\)\?\.name \|\| m\?\.name \|\| /.test(detail) && /const ticker = \(meta\?\.onChain \?\? chain\)\?\.symbol \|\| m\?\.symbol \|\| ''/.test(detail)
                && /const alike = namedLikeNippin\(title, ticker, mint\)/.test(detail) && /const unitAlike = namedLikeUnit\(title, ticker\)/.test(detail))
        } finally { globalThis.fetch = noNetwork; meta.forgetSlowGateways() }
    }

    console.log(`\nTHE WALLET WINDOW, A WALLET THAT STAYS SILENT, AND THE GATE ON A BROWSER WITHOUT dvh\n${line()}`)
    {
        const prov = code('components/Providers.tsx'), css = text('app/globals.css'), pkg = JSON.parse(text('package.json')) as { dependencies: Record<string, string> }
        t('three adapters are registered, each from its own package: Phantom, Solflare, Coinbase — and the three packages are dependencies',
            /const wallets = useMemo\(\(\) => \[\s*new PhantomWalletAdapter\(\),\s*new SolflareWalletAdapter\(\),\s*new CoinbaseWalletAdapter\(\),\s*\], \[\]\)/.test(prov)
            && ['phantom', 'solflare', 'coinbase'].every(w => new RegExp(`from '@solana/wallet-adapter-${w}'`).test(prov) && typeof pkg.dependencies[`@solana/wallet-adapter-${w}`] === 'string')
            && Object.keys(pkg.dependencies).filter(d => /^@solana\/wallet-adapter-/.test(d)).sort().join(' ') === '@solana/wallet-adapter-coinbase @solana/wallet-adapter-phantom @solana/wallet-adapter-react @solana/wallet-adapter-react-ui @solana/wallet-adapter-solflare')
        t('the wallet window carries one sentence of the app\'s own under its list — put in when the window opens, taken out when it closes — in both languages',
            /<WalletWindowHint \/>/.test(prov) && /document\.querySelector\('\.wallet-adapter-modal-wrapper'\)/.test(prov) && /made\.className = 'wallet-window-hint'/.test(prov) && /made\.textContent = t\('walletNotListed'\)/.test(prov)
            && /return \(\) => \{ clearTimeout\(id\); made\?\.remove\(\) \}/.test(prov) && inBothLanguages('walletNotListed'))
        t('…shown where the pointer is a finger and nothing hovers, hidden everywhere else, and last in the window\'s column',
            /\.wallet-window-hint \{\s*display: none; order: 99;/.test(css) && /@media \(hover: none\) and \(pointer: coarse\) \{\s*\.wallet-window-hint \{ display: block; \}\s*\}/.test(css)
            && (css.replace(/\/\*[\s\S]*?\*\//g, '').match(/\.wallet-window-hint/g) ?? []).length === 2)
        const useTx = await import('../lib/useTx.ts')
        const status = code('components/TxStatus.tsx'), form = code('components/LaunchForm.tsx')
        t('a wallet is waited on for 60 seconds before the panels say it has not answered', useTx.WALLET_SILENT_AFTER_MS === 60_000 && /useEffect\(\(\) => afterSilence\(waiting, setSilent\), \[waiting\]\)/.test(code('lib/useTx.ts')) && /ms: number = WALLET_SILENT_AFTER_MS/.test(code('lib/useTx.ts')))
        t('the status line counts only while the wallet is asked, and draws the sentence under "Confirm in your wallet…": the one that names the Jito box where the panel offers it unticked, the other everywhere else',
            /const silent = useWalletSilent\(status\.state === 'signing' && !status\.answered\)/.test(status)
            && /\{strippedNote\(status\.stripped\)\}\s*\{silent && <span className="hint"[^>]*data-testid="tx-wallet-silent">\{t\(jitoOffered \? 'txWalletSilentJito' : 'txWalletSilent'\)\}<\/span>\}/.test(status))
        t('once a wallet that only signs has answered, the line reads "Sending…" — in the status line and on the launch form\'s button — until the send is out',
            /\{status\.answered \? t\('stepSending'\) : <>\{t\('stepConfirmWallet'\)\}…<\/>\}\{strippedNote\(status\.stripped\)\}/.test(status)
            && /tx\.status\.state === 'signing' && tx\.status\.answered \? t\('stepSending'\)/.test(form) && inBothLanguages('stepSending') && said('stepSending')[0].includes("'Sending…'"))
        const lines = ['BuySell', 'NippinSwap', 'ClaimPanel', 'StarBox', 'BurnPanel'].map(c => (code(`components/${c}.tsx`).match(/<TxStatusLine [^>]*\/>/g) ?? []).join(' '))
        t('the trade box and the swap say whether their Jito box is unticked; the claim, the stars and the burn have none and say nothing of it',
            lines.slice(0, 2).every(l => /jitoOffered=\{!jito\}/.test(l)) && lines.slice(2).every(l => l !== '' && !/jitoOffered/.test(l)), lines.map(l => /jitoOffered/.test(l) ? 'jito' : 'plain').join(' '))
        t('the launch form, whose button is its status line, draws a sentence under its buttons while the wallet is asked — its own: a reload there costs the form and its files',
            /const walletSilent = useWalletSilent\(tx\.status\.state === 'signing' && !tx\.status\.answered\)/.test(form) && /\{st\.k === 'busy' && walletSilent && <p className="hint" role="status" data-testid="tx-wallet-silent">\{t\('launchWalletSilent'\)\}<\/p>\}/.test(form) && !/txWalletSilent/.test(form)
            && inBothLanguages('launchWalletSilent') && said('launchWalletSilent').every(l => !/Jito/.test(l)))
        t('both sentences are there in both languages; the one names the box by the words on the box, the other names no Jito',
            inBothLanguages('txWalletSilent') && inBothLanguages('txWalletSilentJito') && said('txWalletSilentJito')[0].includes('“Send through Jito”') && said('tradeJito')[0].includes('\'Send through Jito\'')
            && said('txWalletSilentJito')[1].includes('“通过 Jito 发送”') && said('tradeJito')[1].includes('\'通过 Jito 发送\'') && said('txWalletSilent').every(l => !/Jito/.test(l)))
        t('…and the count ends when a wallet that only signs has answered: the send path says so before it checks and sends the answer, and the status carries it',
            /const sendRaw = async \(answer: Uint8Array\)[^\n]*\n\s*onAnswer\?\.\(\)/.test(code('lib/tx.ts')) && /\(\) => opts\.onStatus\?\.\(\{ state: 'signed' \}\)/.test(code('lib/tx.ts'))
            && /if \(s\.state === 'signed'\) setStatus\(\{ state: 'signing', stripped, answered: true \}\)/.test(code('lib/useTx.ts')))
        t('the notice for a browser without a wallet names the three extensions, and on a phone the wallet app\'s own browser — in both languages',
            dict.includes("'Phantom, Solflare or Coinbase Wallet extension and reload. On a phone: open this page '") && dict.includes("'inside your wallet app’s own browser.'")
            && dict.includes("安装 Phantom、Solflare 或 Coinbase Wallet 扩展后刷新页面。") && dict.includes("'手机上：请在钱包 App 自带的浏览器中打开本页。'") && !/Phantom or Solflare|Phantom 或 Solflare/.test(dict))
        // the gate's heights: `vh` in the rule, `dvh` inside @supports — never both in one rule (the build keeps the last only)
        const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/\.gate-(?:window|logo) \{[^}]*\}/g) ?? []
        const twice = rules.filter(r => { const props = r.slice(r.indexOf('{') + 1, -1).split(';').map(d => d.split(':')[0].trim()).filter(Boolean); return new Set(props).size !== props.length })
        t('no rule of the gate declares a property twice (a height in vh and again in dvh)', rules.length >= 7 && twice.length === 0, `${rules.length} rule(s), ${twice.length} with a property twice`)
        t('…each of the gate\'s four heights stands in vh in its rule and in dvh inside @supports (height: 100dvh): the window\'s most, the phone\'s, the upright phone\'s window and logo',
            /max-height: min\(max\(min\(32vh, 300px\), 250px\), calc\(100vh - 20px\)\);\n\s+display: flex/.test(css) && /@supports \(height: 100dvh\) \{\s*\.gate-window \{ max-height: min\(max\(min\(32vh, 300px\), 250px\), calc\(100dvh - 20px\)\); \}\s*\}/.test(css)
            && /\.gate-window \{ width: 86vw; max-width: 340px; max-height: calc\(100vh - 24px\); \}\s*@supports \(height: 100dvh\) \{ \.gate-window \{ max-height: calc\(100dvh - 24px\); \} \}/.test(css)
            && /max-height: 40vh; object-fit: contain;/.test(css) && /height: max\(46vh, 300px\); \}\s*@supports \(height: 100dvh\) \{\s*\.gate-logo \{ max-height: 40dvh; \}\s*\.gate-window \{ height: max\(46dvh, 300px\); \}\s*\}/.test(css))
        t('…the lobby picture\'s height and the opened Verify card\'s likewise',
            /width: 100%; height: max\(100vh, 56\.25vw\); margin: 0;/.test(css) && /@supports \(height: 100dvh\) \{ \.field \{ height: max\(100dvh, 56\.25vw\); \} \}/.test(css)
            && /max-height: calc\(100vh - 150px\); overflow-y: auto;/.test(css) && /@supports \(height: 100dvh\) \{ html\.lobby footer \.verify \.card \{ max-height: calc\(100dvh - 150px\); \} \}/.test(css))
        {
            const up = await import('../scripts/upload-plan.mjs') as { contentStop: (o: { files: string[]; read: (f: string) => string; hash: string }) => string | null; manifestOf: (keys: Record<string, string>, ids: Record<string, string>) => unknown }
            const asked: string[] = []
            const toy: Record<string, string> = { 'a.js': 'var h="HASH"', 's.css': '.a{color:red}', 'p.html': '<p>x</p>', 'n.txt': 'https://fonts.googleapis.com', 'i.png': 'fonts.gstatic.com' }
            const stop = up.contentStop({ files: Object.keys(toy), read: f => { asked.push(f); return toy[f] }, hash: 'HASH' })
            const fontsOf = (line: string) => up.contentStop({ files: ['a.js'], read: () => `var h="HASH";${line}`, hash: 'HASH' })
            t('the export\'s check before the upload reads its scripts, style sheets and pages and no other file — a text file or a picture is never opened — and stops on either of the two Google Fonts hosts, each alone',
                stop === null && asked.join(' ') === 'a.js s.css p.html' && /Google Fonts/.test(fontsOf('"https://fonts.googleapis.com/css2"') ?? '') && /Google Fonts/.test(fontsOf('"https://fonts.gstatic.com/s/x.woff2"') ?? '') && fontsOf('"https://fonts.example.com"') === null, `${stop} | ${asked.join(' ')}`)
            const refuses = (ids: Record<string, string>) => { try { up.manifestOf({ 'index.html': 'index.html', '404.html': '404.html', 'catalog': 'catalog.html' }, ids); return false } catch { return true } }
            t('the manifest is not written with an id that is missing or empty: the index, the fallback and every key\'s file need one',
                refuses({ 'index.html': 'I', 'catalog.html': 'C' }) && refuses({ 'index.html': 'I', '404.html': '', 'catalog.html': 'C' }) && refuses({ 'index.html': 'I', '404.html': 'F' })
                && refuses({ 'index.html': 'I', '404.html': 'F', 'catalog.html': '' }) && !refuses({ 'index.html': 'I', '404.html': 'F', 'catalog.html': 'C' }))
            const site = code('scripts/upload-site.mjs')
            t('the upload script, after the build: the mobile wallet modal\'s three Google Fonts links are taken out of the built scripts, the export\'s files are listed in sorted order without the checksum list and the manifest, each line of the checksum list is the hash, two spaces and the name, and the build was handed the source hash',
                /for \(const l of FONT_LINKS\) t = t\.split\(l\)\.join\(''\)\s+if \(t !== before\) \{ writeFileSync\(f, t\); patched\+\+ \}/.test(site) && (site.match(/'<link [^']*fonts\.(googleapis|gstatic)\.com[^']*>',/g) ?? []).length === 3
                && /const files = walk\(outDir\)\.map\(p => relative\(outDir, p\)\.split\(sep\)\.join\('\/'\)\)\.filter\(f => f !== SUMS && f !== 'manifest\.json'\)\.sort\(\)/.test(site)
                && /return `\$\{createHash\('sha256'\)\.update\(b\)\.digest\('hex'\)\}  \$\{f\}`/.test(site) && /writeFileSync\(join\(outDir, SUMS\), sums\.join\('\\n'\) \+ '\\n'\)/.test(site)
                && /spawnSync\('npx', \['next', 'build'\], \{ cwd: root, stdio: 'inherit', env: \{ \.\.\.process\.env, NEXT_TELEMETRY_DISABLED: '1', NEXT_PUBLIC_BUILD_HASH: src\.hash \} \}\)/.test(site))
        }
        const plan = await import('../scripts/upload-plan.mjs') as { dvhWithoutFallback: (css: string) => string | null }
        const sheets = ['app/globals.css', 'app/wallet-adapter.css'].map(f => text(f).replace(/\/\*[\s\S]*?\*\//g, ''))
        t('no style sheet of the app holds a length in dvh outside @supports (height: 100dvh) — read with the function the build stops on', sheets.every(s => plan.dvhWithoutFallback(s) === null) && (sheets[0].match(/dvh/g) ?? []).length >= 12, sheets.map(s => plan.dvhWithoutFallback(s) ?? 'none').join(' | '))
        t('that function: a dvh inside the block is none, also inside a media block and beside other rules; one outside is named by its rule — also one inside the block of another condition; a class that merely holds the letters is none',
            plan.dvhWithoutFallback('.a{height:1vh}@supports (height:100dvh){.a{height:1dvh}}') === null
            && plan.dvhWithoutFallback('@media (max-width:640px){.a{height:1vh}@supports (height:100dvh){.a{height:max(46dvh,300px)}.b{max-height:40dvh}}.c{x:1}}') === null
            && plan.dvhWithoutFallback('.a{color:red}.b{max-height:calc(100dvh - 24px)}') === '.b{max-height:calc(100dvh - 24px)}'
            && plan.dvhWithoutFallback('@supports (height:100dvh){.a{height:1dvh}}.b{height:2dvh}') === '.b{height:2dvh}' && plan.dvhWithoutFallback('.advh{color:red}') === null && plan.dvhWithoutFallback('') === null
            // the block of ANOTHER condition is no shelter: only `@supports (height:100dvh)` says that the browser knows the unit
            && plan.dvhWithoutFallback('@supports (display:grid){.a{height:1dvh}}') === '.a{height:1dvh}' && plan.dvhWithoutFallback('@supports (height:100vh){.a{height:1dvh}}') === '.a{height:1dvh}')
        {
            // the scan is one walk through the sheet: a long text without a brace, full of the letters, costs no more than its length
            const started = Date.now()
            const run = plan.dvhWithoutFallback(' 1dvh'.repeat(60_000)), behind = plan.dvhWithoutFallback('.a{color:red}' + ' 1dvh'.repeat(60_000))
            const unclosed = plan.dvhWithoutFallback('.a{' + ' 1dvh'.repeat(60_000)), condition = plan.dvhWithoutFallback('.a{' + ' 1dvh'.repeat(60_000) + '{x:1}}')
            const ms = Date.now() - started
            const none = plan.dvhWithoutFallback('@media (min-height:50dvh){.a{color:red}}'), nested = plan.dvhWithoutFallback('@media (max-width:9px){.a{x:1}.b{height:7.5dvh;y:2}.c{z:3}}')
            const named = plan.dvhWithoutFallback('.a{color:red}  .first{height:1dvh} .second{height:2dvh}')
            t('…a length in dvh counts where it stands in a rule — the first such rule is named, with its selector, to its closing brace; in a condition, or outside any rule, it is none; and four texts of 300,000 characters, with no brace or with one that never closes, are read in a moment',
                run === null && behind === null && unclosed === null && condition === null && none === null && nested === '.b{height:7.5dvh;y:2}' && named === '.first{height:1dvh}' && ms < 500, `${ms} ms`)
        }
    }

    console.log(`\nA WALLET PICKED THAT CANNOT ANSWER, A BROWSER TOO OLD FOR THE APP, AND THE SMALL THINGS OF A PAGE\n${line()}`)
    {
        const useTx = await import('../lib/useTx.ts')
        const pick = useTx.pickedCannotAnswer
        t('a wallet PICKED from the window that cannot answer here is known as such: the window open, the wallet neither installed nor loadable — a wallet that answers, no wallet, or one remembered while the window is shut, is not',
            pick(true, 'NotDetected') && pick(true, 'Unsupported') && !pick(true, 'Installed') && !pick(true, 'Loadable') && !pick(false, 'NotDetected') && !pick(false, 'Installed') && !pick(true, null) && !pick(false, null))
        const prov = code('components/Providers.tsx')
        t('…such a pick is answered at once — the notice a tap on "Connect" would have brought — and the selection is taken back, so the button reads "Connect Wallet" and opens the window again',
            /function WalletPickGuard\(\{ onCannotAnswer \}: \{ onCannotAnswer: \(\) => void \}\) \{\s+const \{ wallet, select \} = useWallet\(\)\s+const \{ visible \} = useWalletModal\(\)\s+const windowOpen = useRef\(visible\); windowOpen\.current = visible\s+useEffect\(\(\) => \{\s+if \(!pickedCannotAnswer\(windowOpen\.current, wallet \? String\(wallet\.readyState\) : null\)\) return\s+onCannotAnswer\(\)\s+select\(null\)\s+\}, \[wallet, select, onCannotAnswer\]\)/.test(prov)
            && /const cannotAnswer = useCallback\(\(\) => onError\(\{ name: 'WalletNotReadyError', message: '[^']+' \}\), \[onError\]\)/.test(prov)
            && /<WalletModalProvider>\s+<WalletWindowName \/>\s+<WalletWindowHint \/>\s+<WalletPickGuard onCannotAnswer=\{cannotAnswer\} \/>/.test(prov)
            && useTx.walletErrorKey({ name: 'WalletNotReadyError', message: 'x' }).key === 'walletNotReady' && said('walletNotReady')[0].includes('\'No wallet found in this browser. ') && said('walletSelect')[0].includes('walletSelect: \'Connect Wallet\',') && inBothLanguages('walletNotReady'))

        t('…and the notice ends when a wallet has connected — the next pick may be one that answers, and the notice would stand beside its button; only the moment of connecting ends it',
            /function WalletNoticeEnds\(\{ onConnected \}: \{ onConnected: \(\) => void \}\) \{\s+const \{ connected \} = useWallet\(\)\s+useEffect\(\(\) => \{ if \(connected\) onConnected\(\) \}, \[connected, onConnected\]\)\s+return null\s+\}/.test(prov)
            && /const noticeEnds = useCallback\(\(\) => setError\(null\), \[\]\)/.test(prov) && /<WalletPickGuard onCannotAnswer=\{cannotAnswer\} \/>\s+<WalletNoticeEnds onConnected=\{noticeEnds\} \/>/.test(prov)
            && (prov.match(/setError\(null\)/g) ?? []).length === 2)
        t('the page-top notice is set through `walletNotice`: a transaction the wallet did not sign or send raises none there — the launch form\'s own sentence says "Do not reload this page", and the ordinary one up there said "Reload" — and takes down the notice that still stands, which speaks of an earlier answer',
            /setError\(walletNotice\(e\)\)/.test(prov) && !/if \(said\) setError\(said\)/.test(prov) && (prov.match(/setError\(/g) ?? []).length === 3
            && !/setError\(walletErrorKey\(e\)\)/.test(prov) && /import \{ walletNotice, pickedCannotAnswer \} from '@\/lib\/useTx'/.test(prov)
            && useTx.walletNotice({ name: 'WalletSignTransactionError', message: 'x' }) === null && useTx.walletNotice({ name: 'WalletNotReadyError', message: 'x' })?.key === 'walletNotReady')
        const buySell = code('components/BuySell.tsx'), swapBox = code('components/NippinSwap.tsx'), starBox = code('components/StarBox.tsx')
        t('while a transaction of a box is on its way, the buttons that would clear its status line are disabled — Buy and Sell, the swap\'s pairs and its two directions, the currency a star is paid in: a buy that lands is not announced under the other tab, and the word it lands with is its side\'s; every other reset of a box waits for the verdict, and a box\'s own `reset` is called by those buttons alone',
            /onClick=\{\(\) => reset\(false\)\} disabled=\{tx\.busy\} aria-pressed=\{!sell\}>\{t\('buy'\)\}/.test(buySell) && /onClick=\{\(\) => reset\(true\)\} disabled=\{tx\.busy\} aria-pressed=\{sell\}>\{t\('sell'\)\}/.test(buySell)
            && (buySell.match(/onClick=\{\(\) => reset\(/g) ?? []).length === 2
            && /aria-pressed=\{p === pair\} disabled=\{tx\.busy\} onClick=\{\(\) => reset\(\{ pair: p \}\)\}/.test(swapBox)
            && /onClick=\{\(\) => reset\(\{ sell: false \}\)\} disabled=\{tx\.busy\}/.test(swapBox) && /onClick=\{\(\) => reset\(\{ sell: true \}\)\} disabled=\{tx\.busy\}/.test(swapBox) && (swapBox.match(/onClick=\{\(\) => reset\(/g) ?? []).length === 3
            && /onClick=\{\(\) => \{ setPay\(p\); tx\.reset\(\) \}\} disabled=\{tx\.busy\} aria-pressed=\{pay === p\}/.test(starBox)
            && [buySell, swapBox, starBox].every(s => (s.match(/tx\.reset\(\)/g) ?? []).length - (s.match(/if \(done\) tx\.reset\(\)/g) ?? []).length === 1)
            // `reset(` that is no method of another object — the function itself and its callers: the two tabs; the pairs' button and the two directions; none in the star box
            && ([[buySell, 3], [swapBox, 4], [starBox, 0]] as const).every(([s, n]) => (s.match(/(?<![.\w])reset\(/g) ?? []).length === n)
            && /<TxStatusLine status=\{tx\.status\} doneText=\{sell \? t\('sold'\) : t\('bought'\)\} /.test(buySell))

        const old = await import('../lib/tooOld.ts')
        const page = (mark: boolean) => {
            const calls: string[] = []
            const win: Record<string, unknown> = {}
            const el = { removeAttribute: (n: string) => { calls.push(`show:${n}`) } }
            const doc = { getElementById: (id: string) => { calls.push(`find:${id}`); return el } }
            if (mark) new Function('window', old.CAN_READ_SCRIPT)(win)          // a browser that cannot read a static block runs none of that script
            new Function('window', 'document', old.TOO_OLD_SCRIPT)(win, doc)
            return { calls, win }
        }
        const reads = page(true), cannot = page(false)
        let alone = true
        try { new Function('window', 'document', old.TOO_OLD_SCRIPT)({}, { getElementById: () => null }) } catch { alone = false }
        t('a browser that reads the app\'s scripts sets the mark and never touches the page; one that cannot read a static block has no mark, and the line is shown — once, by taking its `hidden` away',
            reads.win[old.READS_MARK] === 1 && reads.calls.length === 0 && cannot.win[old.READS_MARK] === undefined && cannot.calls.join(',') === `find:${old.TOO_OLD_ID},show:hidden` && alone, `${reads.calls.length} / ${cannot.calls.join(',')}`)
        t('the first of the two scripts IS a static block — what the app\'s own scripts need; the second is plain ES5, and neither carries anything that would end the script element it is written into',
            /\(class\{static\{window\.__nippinReads=1\}\}\)/.test(old.CAN_READ_SCRIPT) && !/=>|\blet\b|\bconst\b|\bclass\b|`|\?\.|\?\?|\.\.\./.test(old.TOO_OLD_SCRIPT) && /^\(function\(\)\{if\(window\.__nippinReads!==1\)\{var e=document\.getElementById\('too-old'\);if\(e\)e\.removeAttribute\('hidden'\)\}\}\)\(\)$/.test(old.TOO_OLD_SCRIPT)
            && [old.CAN_READ_SCRIPT, old.TOO_OLD_SCRIPT, old.TOO_OLD_EN, old.TOO_OLD_ZH].every(x => !/<\/script|<!--|</.test(x)))
        const layout = text('app/layout.tsx'), css = text('app/globals.css').replace(/\/\*[\s\S]*?\*\//g, '')
        t('every page carries the line, hidden, in both languages, and the two scripts behind it — in front of everything the app draws',
            /<body>\s+(?:\{\/\*[\s\S]*?\*\/\}\s+)?<p id=\{TOO_OLD_ID\} className="too-old" hidden><span lang="en">\{TOO_OLD_EN\}<\/span><br \/><span lang="zh">\{TOO_OLD_ZH\}<\/span><\/p>\s+<script dangerouslySetInnerHTML=\{\{ __html: CAN_READ_SCRIPT \}\} \/>\s+<script dangerouslySetInnerHTML=\{\{ __html: TOO_OLD_SCRIPT \}\} \/>\s+<Providers>/.test(layout)
            && old.TOO_OLD_EN === 'This browser is too old for this app. Please update it, or open this page in a current browser.' && old.TOO_OLD_ZH === '此浏览器版本过旧，无法运行本应用。请更新浏览器，或使用新版浏览器打开本页面。')
        t('…and no rule of the style sheet can show it: the line\'s own rule names no `display`, and the hidden one says "none"',
            /\.too-old \{ max-width: 560px; margin: 64px auto 0; padding: 0 16px; text-align: center; \}\s+\.too-old\[hidden\] \{ display: none; \}/.test(css) && (css.match(/\.too-old/g) ?? []).length === 2)

        const detail = code('components/TokenDetail.tsx'), form = code('components/LaunchForm.tsx')
        t('the ticker beside a token\'s name carries neither the title\'s outline nor its drop: around the muted letters they left them unreadable',
            /h1 \.muted \{ -webkit-text-stroke: 0; text-shadow: none; \}/.test(css) && (css.match(/h1 \.muted/g) ?? []).length === 1 && /<h1 data-testid="token-title" style=\{\{ margin: 0 \}\}>\{title\} \{ticker && <span className="muted" style=\{\{ fontWeight: 500 \}\}>\{ticker\}<\/span>\}/.test(detail))
        t('the preview\'s "Show" / "Hide" button keeps its word in one piece beside the long line it stands next to',
            /<button className="ghost" style=\{\{ padding: '2px 10px', fontSize: 13, whiteSpace: 'nowrap', flex: 'none' \}\} onClick=\{\(\) => setShowJson\(v => !v\)\}>/.test(form))
        t('a label and what it names are joined by the language\'s own mark: ": " in English, the full-width colon and no space in Chinese — the token page\'s category and tags',
            said('labelSep').length === 2 && said('labelSep')[0].includes('labelSep: \': \',') && said('labelSep')[1].includes('labelSep: \'：\',') && /\{t\('tokenCategory'\)\}\{t\('labelSep'\)\}\{t\(`cat_\$\{m\.category\}`\)\}/.test(detail) && /\{t\('tokenTags'\)\}\{t\('labelSep'\)\}\{m\.tags\.map/.test(detail) && !/\{t\('token(?:Category|Tags)'\)\}: /.test(detail))
        t('"max" beside a balance reads "最大" in Chinese; a transaction that landed and failed is said without a word about burning, on every panel, in both languages',
            said('swapMax')[0].includes('swapMax: \'max\',') && said('swapMax')[1].includes('swapMax: \'最大\',') && said('txFailed').length === 2
            && said('txFailed')[0].includes('txFailed: \'The transaction landed and failed; nothing but the network fee was paid. Reload and try again.\',') && said('txFailed')[1].includes('txFailed: \'交易上链后失败；除网络费外没有付款。请刷新后重试。\','))
        t('the burn page\'s state line takes the lines its sentence needs — in one line it is wider than a phone — with its light in the middle of the first of them',
            /\.sub \.lamp \{ font-size: inherit; color: inherit; white-space: normal; align-items: flex-start; \}\s+\.sub \.lamp i \{ margin-top: calc\(\(1\.5em - 14px\) \/ 2\); \}/.test(css)
            && /\.lamp i \{\s+width: 14px; height: 14px;/.test(css) && /^body \{[^}]*\bline-height: 1\.5;/m.test(css)
            && /<p className="sub" data-testid="burn-ramp">\s+<span className=\{`lamp \$\{status\.open \? 'on' : 'off'\}`\}><i aria-hidden="true" \/><strong>/.test(code('components/BurnPanel.tsx')))
    }
} catch (e) {
    failures++
    console.log(`  FAIL  the test itself stopped: ${(e as Error)?.stack ?? e}`)
}

console.log(`\n${line('=')}`)
console.log(failures === 0 ? `${checks} CHECKS, ALL PASS.` : `${failures} OF ${checks} CHECKS FAILED.`)
console.log(line('='))
process.exit(failures === 0 ? 0 : 1)
