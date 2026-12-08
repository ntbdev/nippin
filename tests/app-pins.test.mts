/**
 * SINGLE RULES OF THE APP, EACH AGAINST A FIGURE WRITTEN OUT HERE
 *
 * Each section runs the code one rule sits in and compares the outcome
 * with a figure or a sentence written out in this file:
 *
 *   1  the hand-over: the bound a box showed is the bound its transaction
 *      carries
 *   2  the limits of a list and of a file, as figures
 *   3  every refusal of an amount has its own sentence
 *   4  every invisible character is stripped from a name
 *   5  the document names this site when the build names one
 *   6  every kind of failed transaction has its own sentence
 *   7  "Burn: open" and its five ways of being closed
 *   8  a trade is read out of its transaction: buy and sell, curve and pool
 *
 * (Other checks of this kind are held where their fixtures are: the
 * builders in stress6-burn and app-security.test, the paid upload in
 * arweave-paid.test, the scripts in scripts-fake-rpc.test.)
 *
 *   node tests/run.mjs app-pins.test
 */
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import BN from 'bn.js'
import bs58 from 'bs58'
import { Keypair, Message, PublicKey, type VersionedTransactionResponse } from '@solana/web3.js'

// section 5 needs a build that names its site: the variable is read once, when lib/metadata.ts is loaded
process.env.NEXT_PUBLIC_SITE_URL = 'https://launch.example/'

const root = fileURLToPath(new URL('..', import.meta.url))
const text = (rel: string) => String(readFileSync(join(root, rel), 'utf8'))
/** A source file without its comments (a commented-out line is not code). */
const code = (rel: string) => text(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '')
const line = (c = '-', n = 100) => c.repeat(n)
let failures = 0, checks = 0
const t = (name: string, ok: boolean, note = '') => {
    checks++
    if (!ok) failures++
    console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name}${note ? `   ${note}` : ''}`)
}

// ------------------------------------------------------------------------------------------------
console.log(`\n1. THE HAND-OVER: THE BOUND A BOX SHOWED IS THE BOUND ITS TRANSACTION CARRIES\n${line()}`)
{
    const hand = await import('../lib/handover.ts')
    const b = hand.burnCarried({ floor: new BN(1_000_000), spend: new BN(123_456) }, 5)
    t('a burn at 5% slippage: the cap is the quoted NIPPIN plus 5% — 1,050,000 for 1,000,000 — and the payout is the one quoted',
        b.cap.eqn(1_050_000) && b.spend.eqn(123_456) && b.floor.eqn(1_000_000), `cap ${b.cap.toString()}`)
    t('…rounded up: 1 unit at 1% is capped at 2, and without slippage the cap is the quote itself',
        hand.burnCarried({ floor: new BN(1), spend: new BN(1) }, 1).cap.eqn(2) && hand.burnCarried({ floor: new BN(777), spend: new BN(1) }, 0).cap.eqn(777))
    const s = hand.starCarried(3, new BN(2_000_000), 1)
    t('three stars at 1% slippage: the cap is the cost plus 1% — 2,020,000 for 2,000,000 — and the count is the one chosen', s.n === 3 && s.cost.eqn(2_000_000) && s.cap.eqn(2_020_000) && s.feeLamports.isZero(), `cap ${s.cap.toString()}`)
    // no component is run by any test: these lines hold the three calls to the functions that are
    const buy = code('components/BuySell.tsx'), burn = code('components/BurnPanel.tsx'), star = code('components/StarBox.tsx')
    t('the trade box builds through tradeIxsFor({ found, damm, owner, quote, rebate }) and names no minimum of its own (no builder is called in the component); the rebate rides only while the light is known to be green',
        /build: \(\) => builtWhileFresh\(\(\) => tradeIxsFor\(\{ found, damm, owner: publicKey, quote, rebate: pot\?\.open === true \}\), \(\) => quoteFresh\(quoteAt, Date\.now\(\)\)\)/.test(buy)
        && !/minimumAmountOut\s*:/.test(buy) && !/\b(swapIxs|dammSwapIxs)\(/.test(buy) && !/\.divn\(|\.muln\(/.test(buy.slice(buy.indexOf('async function go()'), buy.indexOf('const leaves'))))
    t('the burn box takes its cap from burnCarried(r, slippagePct) and builds through burnIxsFor(side, { caller, offer: { spend, cap }, state }) — no cap of its own',
        /return \{ reason: null, \.\.\.burnCarried\(r, slippagePct\), effectiveBps \}/.test(burn) && /burnIxsFor\(side, \{ caller: publicKey, offer: \{ spend: o\.spend, cap: o\.cap \}, state \}\)/.test(burn)
        && !/maxDelivery/.test(burn) && !/withSlippage\(/.test(burn) && !/\b(burnQuotedIxs|burnUsdcIxs)\(/.test(burn))
    t('the star box takes its cap and its fee from starCarried(n, c.cost, slippagePct, valueLamports) and builds through starIxsFor({ buyer, mint, offer }) — no cap of its own (the fee and its transfer too)',
        /return starCarried\(n, c\.cost, slippagePct, valueLamports\)/.test(star) && /const instructions = starIxsFor\(\{ buyer: publicKey, mint: mintKey, offer: o \}\)/.test(star)
        && !/maxNippin\s*:/.test(star) && !/withSlippage\(/.test(star) && !/\bstarIx\(/.test(star))
    const lib = code('lib/handover.ts')
    t('the hand-over itself passes the quote\'s minimum and the offer\'s cap on unchanged (the instructions are decoded in app-security.test and stress6-burn)',
        (lib.match(/minimumAmountOut: q\.minimumAmountOut,/g) ?? []).length === 2 && (lib.match(/maxDelivery: p\.offer\.cap,/g) ?? []).length === 2 && /maxNippin: p\.offer\.cap \}/.test(lib) && /amountInRaw = new BN\(q\.inputs\.raw\)/.test(lib))

    const now = { pool: 'P', raw: '1000', sell: false, slippageBps: 100 }
    t('a trade quote belongs to the inputs on the screen only while pool, amount, side and slippage are its own — each one changed alone, no quote, no inputs: not this quote',
        hand.tradeQuoteIsFor({ ...now }, now) && !hand.tradeQuoteIsFor({ ...now, pool: 'Q' }, now) && !hand.tradeQuoteIsFor({ ...now, raw: '1001' }, now) && !hand.tradeQuoteIsFor({ ...now, sell: true }, now)
        && !hand.tradeQuoteIsFor({ ...now, slippageBps: 1000 }, now) && !hand.tradeQuoteIsFor(null, now) && !hand.tradeQuoteIsFor(undefined, now) && !hand.tradeQuoteIsFor({ ...now }, null))
    const swapNow = { pair: 'NIPPIN_SOL', sell: false, raw: '1000', slippageBps: 100 }, swapIn = { pair: 'NIPPIN_SOL', sell: false, amountRaw: new BN(1000), slippageBps: 100 }
    t('…the same for a swap quote: pair, side, amount and slippage',
        hand.swapQuoteIsFor(swapIn, swapNow) && !hand.swapQuoteIsFor({ ...swapIn, pair: 'NIPPIN_USDC' }, swapNow) && !hand.swapQuoteIsFor({ ...swapIn, sell: true }, swapNow)
        && !hand.swapQuoteIsFor({ ...swapIn, amountRaw: new BN(1001) }, swapNow) && !hand.swapQuoteIsFor({ ...swapIn, slippageBps: 50 }, swapNow) && !hand.swapQuoteIsFor(null, swapNow) && !hand.swapQuoteIsFor(swapIn, null))
    const swapBox = code('components/NippinSwap.tsx')
    t('the trade box and the swap box ask those functions and send nothing while the quote is not theirs; the swap box and the star box hand their builders the quote itself',
        /const quoteMatches = tradeQuoteIsFor\(quote\?\.inputs, inputsNow\)/.test(buy) && /async function go\(\) \{\s*if \(!publicKey \|\| !quote \|\| !quoteMatches \|\| !parsed\?\.ok\) return/.test(buy)
        && /const quoteMatches = swapQuoteIsFor\(quote\?\.inputs, inputsNow\)/.test(swapBox) && /if \(!publicKey \|\| !market \|\| !quote \|\| !quoteMatches\) return/.test(swapBox)
        && /builtWhileFresh\(\(\) => buildSwap\(market, publicKey, quote\), \(\) => quoteFresh\(quoteAt, Date\.now\(\)\)\)/.test(swapBox)
        && /const q = swapOffer\(\)/.test(star) && /const instructions = await buildStarSwap\(market, publicKey, mintKey, q\)/.test(star))
    const useTx = code('lib/useTx.ts')
    t('one run at a time: `run` returns before anything else while a run is open, takes the run once the wallet is known and gives it back whatever happens',
        /\}\): Promise<\{ signature: string; slot: number; built: BuiltTx \} \| null> => \{\s*if \(running\.current\) return null/.test(useTx)
        // nothing is awaited between taking the run and the `try`, and the `finally` that gives it back is the end of `run`
        && /running\.current = true\n(?:(?!.*\bawait\b)(?!\s*try \{).*\n)*\s+try \{/.test(useTx) && /\} finally \{\s*running\.current = false\s*\}\s*\}, \[wallet, publicKey\]\)/.test(useTx)
        && (useTx.match(/running\.current = /g) ?? []).length === 2)
    const notes = (state: 'sent' | 'done' | 'error') => (['jito', 'jito-fallback', 'wallet-no-jito', 'unacknowledged', 'wallet', 'endpoint', 'adapter', undefined] as const).map(r => { const n = hand.routeNote(r, state); return n === null ? '-' : 'mark' in n ? n.mark : n.key }).join(' ')
    t('the note on the way a transaction went stays when it is done — "Jito", "Jito did not take it", "this wallet cannot send through Jito"; "no endpoint acknowledged it" only while it confirms; the ordinary ways: none; beside a failure: none at all',
        notes('sent') === 'Jito txJitoFallback txJitoUnavailable txUnacknowledged - - - -' && notes('done') === 'Jito txJitoFallback txJitoUnavailable - - - - -' && notes('error') === '- - - - - - - -', `${notes('sent')} / ${notes('done')} / ${notes('error')}`)
    const statusLine = code('components/TxStatus.tsx')
    t('the status line draws that note while the transaction confirms and when it is done, and the failure\'s line draws none and carries no route',
        /routeNote\(status\.route, 'sent'\)/.test(statusLine) && /routeNote\(status\.route, 'done'\)/.test(statusLine) && (statusLine.match(/routeNote\(/g) ?? []).length === 2 && !/status\.route ===/.test(statusLine)
        && /setStatus\(\{ state: 'error', key: d\.key, params: d\.params, signature: d\.signature \?\? signature, detail: d\.detail \}\)/.test(useTx) && !/state: 'error'[^}\n]*route/.test(useTx))
    const detail = code('components/TokenDetail.tsx'), list = code('components/Catalog.tsx'), providers = code('components/Providers.tsx')
    t('a stranger\'s text where it meets the page: the token page takes the chain\'s name and ticker before the document\'s, the catalog\'s row leads to its own mint, and no wallet connects on its own under a shared gateway path',
        /const title = \(meta\?\.onChain \?\? chain\)\?\.name \|\| m\?\.name \|\| /.test(detail) && /const ticker = \(meta\?\.onChain \?\? chain\)\?\.symbol \|\| m\?\.symbol \|\| ''/.test(detail)
        && /<a href=\{`\.\/token\?mint=\$\{mint\}`\}>/.test(list) && /window\.location\.href = `\.\/token\?mint=\$\{mint\}`/.test(list) && (list.match(/token\?mint=/g) ?? []).length === 2
        && /const \[shared\] = useState\(\(\) => isSharedOrigin\(\)\)/.test(providers) && /<WalletProvider wallets=\{wallets\} autoConnect=\{!shared\}/.test(providers) && (providers.match(/autoConnect/g) ?? []).length === 1)
    t('the swap box says where the middle step\'s surplus goes in BOTH directions of the two-step pair, and the token page\'s line of category, tags and language begins without a separator',
        /\{quote\.minOut\.eq\(quote\.amountOut\) && quote\.hops === 2 && <div className="hint">\{t\('swapExactOut'\)\}<\/div>\}/.test(swapBox)
        && /\{quote\.hops === 2 && quote\.inputs\.sell && <div className="hint">\{t\('swapSolLeftover'\)\}<\/div>\}/.test(swapBox)
        && /\{m\.tags\.length > 0 && <span>\{m\.category \? ' · ' : ''\}\{t\('tokenTags'\)\}/.test(detail) && /\{m\.language && <span>\{m\.category \|\| m\.tags\.length > 0 \? ' · ' : ''\}\{m\.language\.toUpperCase\(\)\}<\/span>\}/.test(detail)
        && !/<span> · \{/.test(detail.slice(detail.indexOf('data-testid="token-meta"'), detail.indexOf('data-testid="token-meta"') + 900)))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n2. THE LIMITS OF A LIST AND OF A FILE, AS FIGURES\n${line()}`)
{
    const { LIST_LIMIT } = await import('../lib/catalog.ts')
    const { TARGET_BYTES } = await import('../lib/image.ts')
    const { MAX_UPLOAD_BYTES } = await import('../lib/gateways.ts')
    t('Trending and New Token hold a hundred rows', LIST_LIMIT === 100, String(LIST_LIMIT))
    t('a picture is shrunk to 80 KiB — 81,920 bytes — which is under the 100 KiB (102,400 bytes) an upload may have',
        TARGET_BYTES === 81_920 && MAX_UPLOAD_BYTES === 102_400 && TARGET_BYTES < MAX_UPLOAD_BYTES, `${TARGET_BYTES} / ${MAX_UPLOAD_BYTES}`)
}

// ------------------------------------------------------------------------------------------------
console.log(`\n3. EVERY REFUSAL OF AN AMOUNT HAS ITS OWN SENTENCE\n${line()}`)
{
    const { parseAmount } = await import('../lib/amount.ts')
    const rows: [string, string][] = [
        ['', 'amountEmpty'], ['   ', 'amountEmpty'],
        ['-1', 'amountNegative'], ['-0.5', 'amountNegative'],
        ['0', 'amountZero'], ['0.0', 'amountZero'], ['0,000', 'amountZero'],
        ['abc', 'amountDigitsOnly'], ['1 000', 'amountDigitsOnly'],
        ['1e5', 'amountNoExponent'], ['0x10', 'amountNotDecimal'], ['Infinity', 'amountNotANumber'], ['1.2.3', 'amountOneSeparator'],
        ['100001', 'amountAboveMaximum'], ['0.0000000001', 'amountBelowSmallestUnit'],
    ]
    const bad = rows.filter(([input, key]) => { const r = parseAmount(input, 9, 100_000); return r.ok || r.error !== key })
    t(`fifteen inputs, each refused with the key of its own sentence — a negative amount is "negative", a zero is "zero"`,
        rows.length === 15 && bad.length === 0, bad.map(([input, key]) => { const r = parseAmount(input, 9, 100_000); return `"${input}": ${r.ok ? 'accepted' : r.error}, not ${key}` }).join('; '))
    const max = parseAmount('100000', 9, 100_000)
    t('…and the largest amount itself is taken', max.ok && max.raw.toString() === '100000000000000')
}

// ------------------------------------------------------------------------------------------------
console.log(`\n4. EVERY INVISIBLE CHARACTER IS STRIPPED FROM A NAME\n${line()}`)
{
    const { sanitizeText } = await import('../lib/input.ts')
    // both ends of every range the code names, written here as code points (not copied out of the code's own pattern)
    const INVISIBLE = [0x00, 0x1f, 0x7f, 0x9f, 0xad, 0x115f, 0x1160, 0x180e, 0x200b, 0x200f, 0x2028, 0x2029, 0x202a, 0x202e, 0x2060, 0x2064, 0x2066, 0x2069, 0x2800, 0x3164, 0xfeff, 0xffa0, 0xfff9, 0xfffb, 0xe0000, 0xe007f]
    const left = INVISIBLE.filter(cp => sanitizeText(`a${String.fromCodePoint(cp)}b`) !== 'ab')
    t(`26 code points — the soft hyphen U+00AD among them — each written between "a" and "b": "ab" is what is left`, INVISIBLE.length === 26 && left.length === 0, left.map(cp => `U+${cp.toString(16).toUpperCase()} stays`).join(', '))
    const VISIBLE = [0x41, 0xe9, 0x4e2d, 0x1f600, 0x2d]
    const lost = VISIBLE.filter(cp => sanitizeText(`a${String.fromCodePoint(cp)}b`) !== `a${String.fromCodePoint(cp)}b`)
    t('…and what can be seen stays: a letter, an accented letter, a Chinese character, an emoji, the hyphen', lost.length === 0, lost.map(cp => `U+${cp.toString(16).toUpperCase()} lost`).join(', '))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n5. THE DOCUMENT NAMES THIS SITE WHEN THE BUILD NAMES ONE\n${line()}`)
{
    const { buildMetaJson, SITE_URL } = await import('../lib/metadata.ts')
    const { json, ok } = buildMetaJson({ name: 'A', symbol: 'A', description: '', imageUrl: 'https://arweave.net/' + 'a'.repeat(43), imageType: 'image/webp', category: 'other', tags: [], language: 'en' })
    const doc = JSON.parse(json) as { createdOn?: string }
    t('with NEXT_PUBLIC_SITE_URL set, `createdOn` is that address without its last slash — and no other',
        ok && SITE_URL === 'https://launch.example' && doc.createdOn === 'https://launch.example', `createdOn = ${doc.createdOn}`)
}

// ------------------------------------------------------------------------------------------------
console.log(`\n6. EVERY KIND OF FAILED TRANSACTION HAS ITS OWN SENTENCE\n${line()}`)
{
    const tx = await import('../lib/tx.ts')
    const WANT: Record<string, string> = {
        noEndpoint: 'txNoEndpoint', sendRefused: 'txSendRefused', simulationFailed: 'txSimulationFailed', tooLarge: 'txTooLarge', rejected: 'walletRejected',
        walletUnsupported: 'txWalletUnsupported', walletTampered: 'txWalletTampered', walletFailed: 'txWalletFailed', failed: 'txFailed', expired: 'txExpired', unknown: 'txUnknown',
    }
    const bad = Object.entries(WANT).filter(([kind, key]) => tx.txErrorKey(new tx.TxError(kind as never, 'x')) !== key)
    t('eleven kinds, eleven keys, pair by pair', Object.keys(WANT).length === 11 && bad.length === 0 && new Set(Object.values(WANT)).size === 11,
        bad.map(([kind, key]) => `${kind} → ${tx.txErrorKey(new tx.TxError(kind as never, 'x'))}, not ${key}`).join('; '))
    const said = text('lib/i18n.tsx')
    const unsaid = Object.values(WANT).filter(key => (said.match(new RegExp(`^\\s+${key}: `, 'gm')) ?? []).length !== 2)
    t('…and each key has its sentence in both languages', unsaid.length === 0, unsaid.join(', '))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n7. "BURN: OPEN" AND ITS FIVE WAYS OF BEING CLOSED\n${line()}`)
{
    const { burnStatus } = await import('../lib/burnStatus.ts')
    const burn = await import('../lib/burn.ts')
    type S = Parameters<typeof burnStatus>[0]
    const state = (o: { paused?: boolean; pool?: boolean; history?: { canPress: boolean; coverage: number } | null; sol?: BN; usdc?: BN }): S => ({
        pumpPaused: o.paused ?? false, poolOk: o.pool ?? true, history: o.history === undefined ? { canPress: true, coverage: 60 } : o.history,
        waitingRaw: o.sol ?? burn.MIN_BURN_LAMPORTS, waitingUsdcRaw: o.usdc ?? burn.MIN_BURN_USDC,
    }) as unknown as S
    const one = new BN(1)
    const rows: [string, ReturnType<typeof burnStatus>, string][] = [
        ['the chain does not answer (whatever was read before)', burnStatus(state({}), true), 'burnUnreadable'],
        ['no program named in this build', burnStatus(null), 'burnNotDeployed'],
        ['pump has paused the pool', burnStatus(state({ paused: true, pool: false, history: null })), 'burnClosedPaused'],
        ['the pool is too thin', burnStatus(state({ pool: false, history: null })), 'burnClosedPool'],
        ['the hour is not recorded yet', burnStatus(state({ history: { canPress: false, coverage: 12 } })), 'burnClosedThin'],
        ['no history account', burnStatus(state({ history: null })), 'burnClosedThin'],
        ['BOTH vaults under their minimum', burnStatus(state({ sol: burn.MIN_BURN_LAMPORTS.sub(one), usdc: burn.MIN_BURN_USDC.sub(one) })), 'burnClosedEmpty'],
        ['only the USDC vault under its minimum', burnStatus(state({ usdc: burn.MIN_BURN_USDC.sub(one) })), 'burnOpen'],
        ['only the SOL vault under its minimum', burnStatus(state({ sol: burn.MIN_BURN_LAMPORTS.sub(one) })), 'burnOpen'],
        ['both vaults at their minimum', burnStatus(state({})), 'burnOpen'],
    ]
    const bad = rows.filter(([, got, want]) => got.key !== want || got.open !== (want === 'burnOpen'))
    t('ten states and the word of each — the burn is closed as "empty" only when BOTH vaults are under their minimum', rows.length === 10 && bad.length === 0, bad.map(([what, got, want]) => `${what}: ${got.key}, not ${want}`).join('; '))
    const thin = rows[4][1]
    t('"closed" for a thin hour names its figures: 12 recorded of 60, 30 needed', thin.key === 'burnClosedThin' && thin.params.have === 12 && thin.params.of === burn.HISTORY_BUCKETS && thin.params.need === burn.MIN_HISTORY_COVERAGE && burn.HISTORY_BUCKETS === 60 && burn.MIN_HISTORY_COVERAGE === 30,
        thin.key === 'burnClosedThin' ? JSON.stringify(thin.params) : thin.key)

    // THE STAR BOX'S GREYED BUTTON carries the reason the box found; the Burn page's light carries the burn's.
    const { starClosedText } = await import('../lib/burnStatus.ts')
    const starThin = starClosedText('historyThin', state({ history: { canPress: false, coverage: 7 } }))
    t('the star button\'s sentence for each reason: the thin hour with its figures, the pool paused, the pool too thin, the reference too thin; a chain not read is "unknown"; any other reason is the bare "Stars: closed"',
        starThin.key === 'starsClosedThin' && starThin.params?.have === 7 && starThin.params.of === 60 && starThin.params.need === 30 && starClosedText('historyThin', null).params?.have === 0
        && starClosedText('paused', null).key === 'starsClosedPaused' && starClosedText('poolThin', null).key === 'starsClosedPool' && starClosedText('refThin', null).key === 'starsClosedRef'
        && starClosedText('unreadable', null).key === 'starsUnread' && ['notInitialised', 'unpriced', 'anything'].every(r => starClosedText(r, null).key === 'starsClosed'), JSON.stringify(starThin))
    const five = ['starsClosedThin', 'starsClosedPool', 'starsClosedPaused', 'starsClosedRef', 'starsClosedSwap']
    const dictText = text('lib/i18n.tsx')
    const lines = (k: string) => [...dictText.matchAll(new RegExp(`^    ${k}: '((?:[^'\\\\]|\\\\.)*)',`, 'gm'))].map(m => m[1])
    t('the five sentences stand in both languages, the star\'s three that the burn has too word for word the burn\'s with "Stars" (星星) in front',
        five.every(k => lines(k).length === 2)
        && (['Thin', 'Pool', 'Paused'] as const).every(w => lines(`starsClosed${w}`)[0] === lines(`burnClosed${w}`)[0].replace(/^Burn:/, 'Stars:') && lines(`starsClosed${w}`)[1] === lines(`burnClosed${w}`)[1].replace(/^销毁：/, '星星：'))
        && /\{unit\}/.test(lines('starsClosedSwap')[0]) && /\{unit\}/.test(lines('starsClosedSwap')[1]) && /\{have\}.*\{of\}.*\{need\}/.test(lines('starsClosedThin')[0]),
        five.filter(k => lines(k).length !== 2).join(','))
    const stars = code('components/StarBox.tsx')
    t('the star box draws that sentence on the greyed button, and calls a cost it cannot work out "unpriced" — no reason claimed that is not known',
        /const closed = o && 'reason' in o \? starClosedText\(o\.reason, state\) : null/.test(stars) && /data-closed=\{o\.reason\}>\{t\(closed!\.key, closed!\.params\)\}<\/button>/.test(stars)
        && /if \(!c \|\| !valueLamports\) return \{ reason: 'unpriced' \}/.test(stars) && !/t\(o\.reason === 'unreadable'/.test(stars))
    t('stars paid in SOL or USDC while only the swap is not to be had: the button says so with the currency; until the pools are read for this wallet nothing stands there',
        /\{sq && 'reason' in sq && !swapPending && <button disabled[^>]*data-closed=\{sq\.reason\}>\{t\('starsClosedSwap', \{ unit: pay \}\)\}<\/button>\}/.test(stars)
        && /const swapPending = pay !== 'NIPPIN' && !marketRead/.test(stars) && /useEffect\(\(\) => \{ setMarket\(null\); setMarketRead\(false\) \}, \[publicKey\]\)/.test(stars)
        && (stars.match(/setMarketRead\(true\)/g) ?? []).length === 2)
    const panel = code('components/BurnPanel.tsx')
    t('the Burn page\'s light says the status\'s own sentence, the reason with it (the one Verify has)',
        /<strong>\{t\(status\.key, 'params' in status \? status\.params : undefined\)\}<\/strong>/.test(panel) && !/status\.open \? t\('burnOpen'\) : t\('burnClosed'\)/.test(panel))
    t('each side keeps its field, "max now", the slippage and a button whatever the state: shut, the button is greyed out and says "Burn: closed", "max now" is greyed out, and the side\'s own sentence stands under the field',
        !/return <p className="sub">\{t\('burn(RefTooThin|Closed|TooLittle|PoolTooThin|AllowanceUsedUp)'/.test(panel)
        && /const blocked = why !== null \|\| !status\.open \|\| !b \|\| !b\.max/.test(panel)
        && /<button className="ghost" disabled=\{blocked\} data-testid=\{`burn-max-\$\{side\}`\}/.test(panel)
        && /\{field\}\s*\{why && <p className="sub" data-testid=\{`burn-why-\$\{side\}`\}>\{why\}<\/p>\}\s*<div className="row"[^>]*>\s*<button disabled data-testid=\{`burn-\$\{side\}`\} data-closed="">\{t\('burnClosed'\)\}<\/button>/.test(panel)
        && (panel.match(/\{field\}/g) ?? []).length === 2)
    t('…the four sentences of a side are the ones there were, in the order the panel has always looked, and none stands where the burn as a whole is closed',
        /const why = !sol && !s\.refOk \? t\('burnRefTooThin'\)\s*: !status\.open \? null\s*: inVault\.lt\(min\) \? t\('burnTooLittle', \{ have: quo\(side, inVault\), min: minText, symbol \}\)\s*: !b \|\| !h \? t\('burnPoolTooThin'\)\s*: !b\.max \? t\('burnAllowanceUsedUp'/.test(panel))
    t('the vault\'s tile: the address is the link, "Solscan" beside it a word in a note\'s grey and no second link to the same page',
        (panel.match(/href=\{vaultExplorerUrl\(s\.addresses\.vaultAuthority\)\}/g) ?? []).length === 1 && /<span className="sub" style=\{\{ margin: 0, fontSize: 12 \}\}>Solscan<\/span>/.test(panel))
}

// ------------------------------------------------------------------------------------------------
console.log(`\n8. A TRADE IS READ OUT OF ITS TRANSACTION: BUY AND SELL, CURVE AND POOL\n${line()}`)
{
    const { tradeOf } = await import('../lib/trades.ts')
    const burn = await import('../lib/burn.ts')
    const { QUOTES } = await import('../lib/constants.ts')
    const u8 = (v: number) => Buffer.from([v])
    const u64 = (v: number | bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b }
    const u128 = (v: bigint) => Buffer.concat([u64(v & 0xffffffffffffffffn), u64(v >> 64n)])
    // an Anchor event's first eight bytes: sha256("event:<Name>")
    const disc = (name: string) => createHash('sha256').update(`event:${name}`).digest().subarray(0, 8)
    const pool = Keypair.generate().publicKey, other = Keypair.generate().publicKey, config = Keypair.generate().publicKey, trader = Keypair.generate().publicKey
    // the curve's EvtSwap2 and the pool's EvtSwap2, field by field as the two programs' IDLs lay them out
    const curveEvent = (p: PublicKey, direction: 0 | 1, input: number, output: number, unix: number) => Buffer.concat([burn.EVENT_CPI_TAG, disc('EvtSwap2'), p.toBuffer(), config.toBuffer(), u8(direction), u8(0),
        u64(input), u64(0), u8(0),                                                                        // the parameters: amount 0, amount 1, mode
        u64(input), u64(input - 9), u64(0), u64(output), u128(95072343099127843n), u64(9), u64(0), u64(0),   // the result: in with the fee, in without, left, out, root price, three fees
        u64(1_000_000_000), u64(85_000_000_000), u64(unix)])
    const poolEvent = (p: PublicKey, direction: 0 | 1, input: number, output: number, unix: number) => Buffer.concat([burn.EVENT_CPI_TAG, disc('EvtSwap2'), p.toBuffer(), u8(direction), u8(1), u8(0),
        u64(input), u64(0), u8(0),
        u64(input), u64(input - 9), u64(0), u64(output), u128(95072343099127843n), u64(9), u64(0), u64(0), u64(0),
        u64(input), u64(output), u64(output), u64(unix), u64(1), u64(1)])
    const response = (program: PublicKey, data: Buffer, o: { err?: unknown; blockTime?: number | null } = {}) => ({
        slot: 4321, blockTime: o.blockTime === undefined ? 1_763_000_000 : o.blockTime,
        transaction: { signatures: ['sig'], message: new Message({ header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 1 }, accountKeys: [trader, program, pool],
            recentBlockhash: PublicKey.default.toBase58(), instructions: [{ programIdIndex: 1, accounts: [2], data: bs58.encode(Buffer.from([1])) }] }) },
        meta: { err: o.err ?? null, innerInstructions: [{ index: 0, instructions: [{ programIdIndex: 1, accounts: [], data: bs58.encode(data) }] }] },
    }) as unknown as VersionedTransactionResponse
    const SOL = QUOTES.SOL
    const buy = tradeOf(response(burn.DBC_PROGRAM, curveEvent(pool, 1, 2_000_000_000, 70_000_000_000_000, 1_763_000_111)), 'sig', pool, 'curve', SOL, true)
    t('a buy on the curve (direction 1): "buy", 2 SOL in, 70,000,000 tokens out, the payer the trader, the block\'s time',
        buy?.side === 'buy' && buy.quoteRaw.toString() === '2000000000' && buy.tokenRaw.toString() === '70000000000000' && buy.quote === 2 && buy.token === 70_000_000 && buy.trader.equals(trader) && buy.unix === 1_763_000_000 && buy.slot === 4321 && buy.venue === 'curve',
        buy ? `${buy.side} ${buy.quote} SOL / ${buy.token}` : 'no trade read')
    const sell = tradeOf(response(burn.DBC_PROGRAM, curveEvent(pool, 0, 35_000_000_000_000, 900_000_000, 1_763_000_111)), 'sig', pool, 'curve', SOL, true)
    t('a sale on the curve (direction 0): "sell", 35,000,000 tokens in, 0.9 SOL out',
        sell?.side === 'sell' && sell.tokenRaw.toString() === '35000000000000' && sell.quoteRaw.toString() === '900000000' && sell.quote === 0.9 && sell.token === 35_000_000, sell ? `${sell.side} ${sell.quote} SOL / ${sell.token}` : 'no trade read')
    t('the price is SOL per token: 2 / 70,000,000', buy !== null && Math.abs(buy.price - 2 / 70_000_000) < 1e-18)
    const noTime = tradeOf(response(burn.DBC_PROGRAM, curveEvent(pool, 1, 1_000, 1_000, 1_763_000_111), { blockTime: null }), 'sig', pool, 'curve', SOL, true)
    t('a block without a time: the event\'s own', noTime?.unix === 1_763_000_111)
    // the pool: direction 0 is A → B; which of the two is the token decides what a direction means
    const aSell = tradeOf(response(burn.DAMM_V2_PROGRAM, poolEvent(pool, 0, 5_000_000_000, 400_000_000, 1)), 'sig', pool, 'damm', SOL, true)
    const aBuy = tradeOf(response(burn.DAMM_V2_PROGRAM, poolEvent(pool, 1, 400_000_000, 5_000_000_000, 1)), 'sig', pool, 'damm', SOL, true)
    t('in the pool with the token as A: A → B is a sale (5,000 tokens for 0.4 SOL), B → A a buy', aSell?.side === 'sell' && aSell.token === 5_000 && aSell.quote === 0.4 && aSell.venue === 'damm' && aBuy?.side === 'buy' && aBuy.quote === 0.4 && aBuy.token === 5_000,
        `${aSell?.side} / ${aBuy?.side}`)
    const bBuy = tradeOf(response(burn.DAMM_V2_PROGRAM, poolEvent(pool, 0, 400_000_000, 5_000_000_000, 1)), 'sig', pool, 'damm', SOL, false)
    const bSell = tradeOf(response(burn.DAMM_V2_PROGRAM, poolEvent(pool, 1, 5_000_000_000, 400_000_000, 1)), 'sig', pool, 'damm', SOL, false)
    t('…and with the token as B the same two directions mean the reverse', bBuy?.side === 'buy' && bBuy.quote === 0.4 && bSell?.side === 'sell' && bSell.token === 5_000, `${bBuy?.side} / ${bSell?.side}`)
    t('a transaction that failed, another pool\'s swap, the other program\'s event and a transaction without an event are no trade of this pool',
        tradeOf(response(burn.DBC_PROGRAM, curveEvent(pool, 1, 1_000, 1_000, 1), { err: { InstructionError: [0, 'Custom'] } }), 'sig', pool, 'curve', SOL, true) === null
        && tradeOf(response(burn.DBC_PROGRAM, curveEvent(other, 1, 1_000, 1_000, 1)), 'sig', pool, 'curve', SOL, true) === null
        && tradeOf(response(burn.DAMM_V2_PROGRAM, poolEvent(pool, 1, 1_000, 1_000, 1)), 'sig', pool, 'curve', SOL, true) === null
        && tradeOf(response(burn.DBC_PROGRAM, Buffer.from([1, 2, 3])), 'sig', pool, 'curve', SOL, true) === null)
}

console.log(`\n${line('=')}\n${failures === 0 ? `${checks} CHECKS, ALL PASS.` : `${failures} OF ${checks} CHECKS FAILED.`}\n${line('=')}`)
process.exit(failures ? 1 : 0)
