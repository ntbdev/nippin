/**
 * THE CATALOG'S ARITHMETIC — `lib/catalog.ts`, `lib/prices.ts`
 *
 * The price of a graduated token from a DAMM v2 pool in either
 * orientation (the token as A or as B), the rows' search and sort, and
 * the launch age in days, weeks and months.
 *
 * Sections 5 to 9: what the lists READ. A registry in memory
 * (tests/fixtures/fake-registry.mts) behind a connection that counts
 * requests and bytes; the list reader's orders are held against
 * `registry.trending` and `registeredPools`, which read everything.
 * Section 11: a page that answers one registration behind the count
 * another request gave.
 *
 *   node tests/run.mjs catalog.test
 */
import { Keypair, PublicKey } from '@solana/web3.js'
import BN from 'bn.js'
import { randomBytes } from 'crypto'
import { readFileSync } from 'fs'
process.env.NEXT_PUBLIC_BURN_PROGRAM ??= '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z'
process.env.NEXT_PUBLIC_REGISTRY_PROGRAM ??= 'AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg'
process.env.NEXT_PUBLIC_CONFIG_SOL ||= '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo'
process.env.NEXT_PUBLIC_CONFIG_USDC ||= '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7'
const { dammPriceOf, priced, smallPrice } = await import('../lib/prices.ts')
const { filterAndSort, launchAge, ListReader, LIST_LIMIT, CANDIDATES, ROTATION, FRESH_MS } = await import('../lib/catalog.ts')
const reg = await import('../lib/registry.ts')
const burnLib = await import('../lib/burn.ts')
const { QUOTES } = await import('../lib/constants.ts')
const { metadataAddress } = await import('../lib/metadata.ts')
const { fakeRegistry, fakeToken } = await import('./fixtures/fake-registry.mts')
type FakeToken = import('./fixtures/fake-registry.mts').FakeToken
type CatalogRow = import('../lib/catalog.ts').CatalogRow
const { sqrtPriceToPrice } = await import('../lib/dbc.ts')
const { TOKEN_DECIMALS, TOTAL_SUPPLY } = await import('../lib/constants.ts')

let failures = 0
const t = (name: string, ok: boolean, note = '') => { if (!ok) failures++; console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name.padEnd(76)}${note}`) }
const close = (a: number, b: number, rel = 1e-9) => Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b))

// a sqrtPrice (Q64.64) for a raw B-per-A price
const sqrtQ64 = (rawPrice: number) => {
    const s = Math.sqrt(rawPrice)
    const hi = Math.floor(s), lo = Math.floor((s - hi) * 2 ** 32)   // (hi + lo/2^32) × 2^64 without losing the fraction
    return new BN(hi).shln(64).add(new BN(lo).shln(32))
}

console.log('\n1. THE PRICE OF A GRADUATED TOKEN, EITHER WAY ROUND')
{
    const token = Keypair.generate().publicKey, sol = new PublicKey('So11111111111111111111111111111111111111112')
    // 1 token (6 decimals) = 0.000004 SOL (9 decimals) = 4,000 lamports per 10^6 raw tokens: 0.004 raw per raw
    const want = 0.000004
    const asA = { sqrtPrice: sqrtQ64(0.004), tokenAMint: token, tokenBMint: sol }
    const pA = dammPriceOf(asA, token, 9)
    t('token as A: the curve\'s own formula, 4e-6 SOL per token', pA !== null && close(pA, want, 1e-6), `${pA}`)
    t('…and it equals sqrtPriceToPrice on the same sqrtPrice', pA !== null && close(pA, sqrtPriceToPrice(asA.sqrtPrice, 9)))
    // the quote as A: raw tokens per raw lamport = 1 / 0.004 = 250
    const asB = { sqrtPrice: sqrtQ64(250), tokenAMint: sol, tokenBMint: token }
    const pB = dammPriceOf(asB, token, 9)
    t('token as B: the inverse with the decimals swapped, the same 4e-6', pB !== null && close(pB, want, 1e-6), `${pB}`)
    t('a pool of two other mints prices nothing', dammPriceOf(asB, Keypair.generate().publicKey, 9) === null)
    // USDC quote (6 decimals): 1 token = 0.0005 USDC → raw per raw = 0.0005
    const usdc = Keypair.generate().publicKey
    const pU = dammPriceOf({ sqrtPrice: sqrtQ64(0.0005), tokenAMint: token, tokenBMint: usdc }, token, 6)
    t('a USDC pool: 5e-4 USDC per token', pU !== null && close(pU, 0.0005, 1e-6), `${pU}`)
    const row = { address: 'p', baseMint: token.toBase58(), creator: 'c', quote: 'SOL' as const, quoteReserve: 0, progressPct: 100, price: 1e-7, marketCap: 1e-7 * TOTAL_SUPPLY, isMigrated: true, activationUnix: 1 }
    const live = priced(row, asA)
    t('priced(): a migrated row takes the DAMM price and market cap', close(live.price, want, 1e-6) && close(live.marketCap, want * TOTAL_SUPPLY, 1e-6))
    t('…a row on the curve keeps its own', priced({ ...row, isMigrated: false }, asA).price === 1e-7)
    t('…and without a pool state nothing changes', priced(row, null).price === 1e-7)
    const shows = (await import('../lib/prices.ts')).hasLivePrice
    t('…so a graduated row has a price to SHOW only with its pool\'s state in hand — what it carries without is the curve\'s, frozen at the migration; a row on the curve always has one',
        shows(row, null) === false && shows(row, asA) === true && shows({ ...row, isMigrated: false }, null) === true && shows(row, { ...asA, tokenAMint: Keypair.generate().publicKey }) === false)
    const tokenPage = readFileSync(new URL('../components/TokenDetail.tsx', import.meta.url), 'utf8')
    t('…and the token page draws price and market cap through it: "…" in both tiles while the pool has not been read', /const live = hasLivePrice\(found\.row, damm\?\.state \?\? null\)/.test(tokenPage) && (tokenPage.match(/\{!live \? '…' : usd\(row\.(?:marketCap|price)\) !== null/g) ?? []).length === 2)
    t(`TOKEN_DECIMALS is ${TOKEN_DECIMALS} (the formula's constant)`, TOKEN_DECIMALS === 6)
}

console.log('\n2. SEARCH AND SORT')
{
    const mk = (name: string, symbol: string, stars: number, mcSol: number, vol: number, price: number, age: number, quote: 'SOL' | 'USDC' = 'SOL'): CatalogRow => ({
        pool: name, baseMint: `${name}Mint1111111111111111111111111111111111`, quote, name, symbol, stars,
        price, marketCap: quote === 'USDC' ? mcSol * 150 : mcSol, marketCapSol: mcSol, priceSol: quote === 'USDC' ? price / 150 : price, priceUsd: price * 150, marketCapUsd: mcSol * 150,
        uri: '', volumePerDay: quote === 'USDC' ? vol * 150 : vol, volumeSolPerDay: vol, volumeUsdPerDay: vol * 150, trendScore: vol, activationUnix: 1_000_000 - age, isMigrated: false,
    })
    const rows = [mk('Moonpaw', 'MPAW', 3, 100, 5, 1e-7, 10), mk('Blocko', 'BLK', 0, 500, 1, 5e-7, 30), mk('Pixel Pup', 'PUP', 7, 50, 9, 5e-8, 5), mk('Dollar', 'DLR', 1, 200, 2, 3e-5, 20, 'USDC')]
    const names = (xs: CatalogRow[]) => xs.map(r => r.name).join(',')
    t('default order: 24h volume, highest first', names(filterAndSort(rows, '', 'volume', true)) === 'Pixel Pup,Moonpaw,Dollar,Blocko')
    t('market cap sorts across quotes in SOL (the USDC row at 200 SOL between 500 and 100)', names(filterAndSort(rows, '', 'marketCap', true)) === 'Blocko,Dollar,Moonpaw,Pixel Pup')
    t('stars descending', names(filterAndSort(rows, '', 'stars', true)) === 'Pixel Pup,Moonpaw,Dollar,Blocko')
    // Trending sorts by the meter's score PLUS the stars' weight — a starred token with little volume may lead
    const starred = rows.map(r => r.name === 'Blocko' ? { ...r, trendScore: r.volumeSolPerDay! + 100 } : r)
    t('trend: the stars’ weight lifts a token above its volume rank (Blocko, 1 SOL of volume + 100 of weight, first)', names(filterAndSort(starred, '', 'trend', true)) === 'Blocko,Pixel Pup,Moonpaw,Dollar'
        && names(filterAndSort(rows, '', 'trend', true)) === names(filterAndSort(rows, '', 'volume', true)))
    t('launched: newest first', names(filterAndSort(rows, '', 'launched', true)) === 'Pixel Pup,Moonpaw,Dollar,Blocko')
    t('name ascending, text order', names(filterAndSort(rows, '', 'name', false)) === 'Blocko,Dollar,Moonpaw,Pixel Pup')
    t('ascending flips the order', names(filterAndSort(rows, '', 'volume', false)) === 'Blocko,Dollar,Moonpaw,Pixel Pup')
    t('search by name, case-folded', names(filterAndSort(rows, 'PIXEL', 'name', false)) === 'Pixel Pup')
    t('search by ticker', names(filterAndSort(rows, 'blk', 'name', false)) === 'Blocko')
    t('search by a piece of the mint', names(filterAndSort(rows, 'DollarMint', 'name', false)) === 'Dollar')
    t('no match: nothing', filterAndSort(rows, 'zzz', 'name', false).length === 0)
    const unread = { ...mk('x', 'x', 0, 1, 0, 1, 1), name: null, symbol: null, uri: null, baseMint: null, stars: null, price: null, marketCap: null, marketCapSol: null, priceSol: null, priceUsd: null, marketCapUsd: null }
    t('rows still without a name are not lost', filterAndSort([...rows, unread], '', 'name', false).length === 5)
    t('a row not read yet stands AFTER the known ones, whichever way the column is sorted', ['name', 'stars', 'marketCap', 'price'].every(k =>
        filterAndSort([unread, ...rows], '', k as 'name', true)[4].pool === 'x' && filterAndSort([unread, ...rows], '', k as 'name', false)[4].pool === 'x'))
    t('…and a search does not find it by a name it does not have yet', filterAndSort([...rows, unread], 'x', 'name', false).every(r => r.pool !== 'x' || r.name !== null))
    t('the input array is untouched', names(rows) === 'Moonpaw,Blocko,Pixel Pup,Dollar')
}

console.log('\n3. THE PRICE FOR THE EYE (the token page and the catalog)')
{
    t('at or above a cent: a plain decimal, four places', smallPrice(0.01) === '0.01' && smallPrice(1234.56789) === '1,234.5679')
    t('below a cent: the zero count as a subscript, then three digits', smallPrice(3.21e-8) === '0.0₇321' && smallPrice(0.00000286) === '0.0₅286')
    t('two zeros: "0.0₂…"; a zero count of two digits', smallPrice(0.00512) === '0.0₂512' && smallPrice(1.5e-12) === '0.0₁₁150')
    t('zero and nonsense stay "0"', smallPrice(0) === '0' && smallPrice(-1) === '0' && smallPrice(NaN) === '0')
    t('an exact power of ten keeps its size', smallPrice(0.001) === '0.0₂100' && smallPrice(1e-7) === '0.0₆100' && smallPrice(0.0001) === '0.0₃100')
    t('digits that round up to 1000 carry into the zero count', smallPrice(0.00099996) === '0.0₂100' && smallPrice(9.996e-7) === '0.0₅100' && smallPrice(0.0099999) === '0.0₁100' && smallPrice(0.00009996) === '0.0₃100')
    {
        // every three-digit mantissa and the band above it, over twelve decades: what is shown, read back, is the price to within the rounding
        const back = (s: string) => { const m = s.match(/^0\.0([₀-₉]+)(\d{3})$/); if (!m) return NaN; const z = Number([...m[1]].map(c => '₀₁₂₃₄₅₆₇₈₉'.indexOf(c)).join('')); return Number(m[2]) / 10 ** (z + 3) }
        let worst = 0, bad = ''
        for (let k = 3; k <= 14; k++) for (let m = 10000; m <= 99999; m += 7) {
            const v = m / 10 ** (k + 4), shown = smallPrice(v), err = Math.abs(back(shown) / v - 1)
            if (!(err <= 0.00501)) { bad ||= `${v} → ${shown}` } else if (err > worst) worst = err
        }
        t('read back, the shown price is the price to within half a per cent — 154,000 values over twelve decades', bad === '', bad || `worst ${(worst * 100).toFixed(3)}%`)
    }
}

console.log('\n3b. MONEY KEEPS ITS TWO DECIMALS')
{
    const { formatNumber } = await import('../lib/numbers.ts')
    t('"$10.4" is written "10.40", beside "30.18"', formatNumber(10.4, 'en-US', 2, 2) === '10.40' && formatNumber(30.18, 'en-US', 2, 2) === '30.18' && formatNumber(106.9, 'en-US', 2, 2) === '106.90' && formatNumber(7, 'en-US', 2, 2) === '7.00')
    t('everything else: at most `max` decimals, no padding', formatNumber(10.4, 'en-US', 2) === '10.4' && formatNumber(1234.5678, 'en-US') === '1,234.5678' && formatNumber(1234.5, 'en-US', 0) === '1,235')
    t('a minimum above the maximum does not throw (whole numbers stay whole)', formatNumber(1234.5, 'en-US', 0, 2) === '1,235')
    t('the Chinese locale groups the same way', formatNumber(1234.5, 'zh-Hans', 2, 2) === '1,234.50')
    const src = (f: string) => String(readFileSync(new URL(`../${f}`, import.meta.url)))
    const detail = src('components/TokenDetail.tsx')
    t('a sum in dollars or USDC is asked for with two decimals where it is drawn: the catalog\'s small sums, the trade table\'s two columns, the top traders\' two, the star box\'s price in USDC, the vault\'s USDC in the burn panel and in the footer',
        /const cash = \(v: number\) => v >= 100 \? num\(v, 0\) : num\(v, 2, 2\)/.test(src('components/Catalog.tsx'))
        && /\{quote\.key === 'USDC' \? least\(r\.quote, 2, 2\) : least\(r\.quote, 4\)\}/.test(detail) && /\{d === null \? '—' : least\(d, 2, 2, '\$'\)\}/.test(detail) && /\$\{num\(usd\(x\.bought\)!, 2, 2\)\}/.test(detail) && /\$\{num\(usd\(x\.sold\)!, 2, 2\)\}/.test(detail)
        && /: num\(Number\(v\.toString\(\)\) \/ 10 \*\* TOKEN_DECIMALS\[token\], 2, 2\)/.test(src('components/StarBox.tsx')) && /\{num\(s\.waitingUsdc, 2, 2\)\} USDC/.test(src('components/BurnPanel.tsx')) && /\$\{num\(state\.waitingUsdc, 2, 2\)\} USDC/.test(src('components/Verify.tsx')))
}

console.log('\n4. THE LAUNCH AGE')
{
    const now = 2_000_000_000
    const age = (s: number) => launchAge(now - s, now)
    t('under an hour: minutes (at least 1)', age(30).key === 'ageMinutes' && age(30).n === 1 && age(600).n === 10)
    t('under a day: hours', age(5 * 3600).key === 'ageHours' && age(5 * 3600).n === 5)
    t('under two weeks: days', age(13 * 86_400).key === 'ageDays' && age(13 * 86_400).n === 13)
    t('from two weeks: weeks', age(14 * 86_400).key === 'ageWeeks' && age(14 * 86_400).n === 2 && age(60 * 86_400).n === 8)
    t('from about two months: months', age(61 * 86_400).key === 'ageMonths' && age(61 * 86_400).n === 2 && age(365 * 86_400).n === 11)
    t('a time in the future reads as now', age(-100).key === 'ageMinutes' && age(-100).n === 1)
}

// ------------------------------------------------------------------------------------------------
// What the lists read
// ------------------------------------------------------------------------------------------------
const NOW = 1_800_000_000
const realNow = Date.now
let skew = 0
Date.now = () => realNow() + skew
const nextRefresh = () => { skew += 60_000 }
const key = () => new PublicKey(randomBytes(32))
const sol = (n: number) => new BN(Math.round(n * 1e9))
/** A registry of `n` tokens, a third of them on the USDC config, each with a stored score and a live counter ahead of it. */
const make = (n: number, shape: (i: number, t: FakeToken) => void = () => undefined): FakeToken[] => Array.from({ length: n }, (_, i) => {
    const usdc = i % 3 === 2
    const t = fakeToken(i, {
        pool: key(), mint: key(), quote: usdc ? 'USDC' : 'SOL',
        activation: NOW - 30 * 86_400 + i * 30,
        // a score that is NOT in registration order, in the quote's own raw units
        score: new BN(((i * 7919) % 1000 + 1) * (usdc ? 1_500_000 : 10_000_000)), scoreUnix: NOW - 3_600 - (i % 50) * 60,   // $1.50 is 0.01 SOL at $150
        feeSeen: new BN(1_000_000 + i), fee: new BN(1_000_000 + i + (i % 4 === 0 ? (usdc ? 37_500_000 : 250_000_000) : 0)),
    })
    shape(i, t)
    return t
})
/** The Trending key of a token worked out here, from the registry's own arithmetic: the shown score in lamports plus the stars' weight. */
const trendOf = (t: FakeToken, ref: { sol: BN; usdc: BN } | null): bigint | null => {
    const live = t.migrated ? t.fee.add(t.dammFee ?? new BN(0)) : t.fee
    const raw = reg.shownScore({ feeSeen: t.feeSeen, score: t.score, scoreUnix: t.scoreUnix }, NOW, t.activation, live)
    const meter = t.quote === 'SOL' ? BigInt(raw.toString()) : ref ? BigInt(burnLib.usdcToLamports(raw, ref.sol, ref.usdc).toString()) : null
    if (meter === null) return null
    return meter + (t.stars ? reg.decayBig(BigInt(t.stars.score.toString()), NOW - t.stars.unix) : 0n)
}
const REF = { sol: new BN('150000000000000'), usdc: new BN('22500000000000') }
const expectTrending = (tokens: FakeToken[]) => tokens.map(t => ({ t, k: trendOf(t, REF)! })).sort((a, b) => a.k === b.k ? 0 : a.k > b.k ? -1 : 1).slice(0, LIST_LIMIT).map(x => x.t.pool.toBase58())
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`

console.log('\n5. A HUNDRED TOKENS: THE ORDERS ARE THE EXACT ONES, WITH A FRACTION OF THE READS')
{
    const tokens = make(100, (i, t) => {
        if (i % 20 === 5) { t.migrated = true; t.dammFee = sol(0.4 + i / 100) }
        if (i % 9 === 1) t.stars = { count: i, score: sol(i % 2 ? 3 : 0.02), unix: NOW - 7_200 }
        t.name = `Token ${i}`; t.symbol = `T${i}`
    })
    const fake = fakeRegistry(tokens)
    // the reference: everything read
    const reference = await reg.trending(Number.MAX_SAFE_INTEGER, NOW, fake.conn)
    const oldRequests = fake.stats.requests, oldBytes = fake.stats.bytes
    fake.reset()

    const reader = new ListReader(fake.conn)
    const trending = await reader.order('trending', NOW)
    const first = { requests: fake.stats.requests, bytes: fake.stats.bytes }
    t('the fixture is read by the app\'s own decoders: every pool, 5 of them graduated', reference.length === 100 && tokens.filter(x => x.migrated).length === 5, `${reference.length} rows`)
    t('Trending is the hundred by the meter\'s score plus the stars\' weight — the order worked out from the registry\'s arithmetic', trending.map(r => r.pool).join() === expectTrending(tokens).join(), `first: ${trending[0]?.pool.slice(0, 6)}`)
    t('…the stars do move it: without their weight the order would be the reference\'s (`registry.trending`), and it is not', trending.map(r => r.pool).join() !== reference.map(r => r.pool.toBase58()).join())
    {
        const fakeBare = fakeRegistry(tokens.map(x => ({ ...x, stars: undefined })))
        const want = (await reg.trending(LIST_LIMIT, NOW, fakeBare.conn)).map(r => r.pool.toBase58()).join()
        t('…and with no stars at all the list IS `registry.trending`, row for row', (await new ListReader(fakeBare.conn).order('trending', NOW)).map(r => r.pool).join() === want)
    }
    t(`the first reading: ${first.requests} requests, ${kb(first.bytes)} (the reference alone, before names and stars: ${oldRequests} requests, ${kb(oldBytes)})`, first.requests <= 6, fake.stats.log.join(' '))
    t('every pool was asked for ONCE', tokens.every(x => fake.stats.asked.get(x.pool.toBase58()) === 1))
    t('the SOL/USDC reference was asked for once, in the request that brought the scores', fake.stats.asked.get(burnLib.RAYDIUM_SOL_VAULT.toBase58()) === 1 && fake.stats.asked.get(burnLib.RAYDIUM_USDC_VAULT.toBase58()) === 1)

    // the rows on the screen: fifty of them — pools already read this refresh, so only their names are asked for
    fake.reset()
    const screen = trending.slice(0, 50).map(r => r.pool)
    await reader.show(screen)
    t('the fifty rows on the screen: their names in ONE request, no pool read again', fake.stats.requests === 1 && tokens.every(x => !fake.stats.asked.has(x.pool.toBase58())), fake.stats.log.join(' '))
    const rows = reader.rows(screen, NOW)
    t('…and the rows are whole: name, ticker, the document\'s address (for the image — the metadata account is not read a second time for it), stars, price, market cap, the mint for the link', rows.every(r => r.name !== null && r.symbol !== null && r.uri !== null && r.stars !== null && r.price !== null && r.marketCap !== null && r.baseMint !== null))
    t('a row that was not on the screen has no name yet — and is listed as unread', reader.rows([trending[70].pool], NOW)[0].name === null && reader.unread([trending[70].pool, screen[0]]).join() === trending[70].pool)
    const grad = tokens.find(x => x.migrated)!
    await reader.show([grad.pool.toBase58()])
    const g = reader.row(grad.pool.toBase58(), NOW)!
    const onCurve = reader.row(tokens.find(x => !x.migrated && x.quote === grad.quote)!.pool.toBase58(), NOW)!
    t('a graduated token: its price is the DAMM pool\'s (twice the curve\'s sqrt price here: four times the price), its volume counts the DAMM fee', g.isMigrated && Math.abs(g.price! / onCurve.price! - 4) < 1e-9
        && g.volumePerDay === reg.scoreToVolumePerDay(reg.shownScore({ feeSeen: grad.feeSeen, score: grad.score, scoreUnix: grad.scoreUnix }, NOW, grad.activation, grad.fee.add(grad.dammFee!)), QUOTES[grad.quote].decimals), `${g.price} against ${onCurve.price}`)

    // the next refresh, a minute later: scores again, the candidates again, and nothing of the cold page
    nextRefresh(); fake.reset()
    await reader.order('trending', NOW)
    await reader.show(screen)
    const again = { requests: fake.stats.requests, bytes: fake.stats.bytes }
    t(`a refresh: ${again.requests} requests, ${kb(again.bytes)} — no cold row is read twice by a page`, again.requests <= 4 && !fake.stats.log.some(l => /^one:slice/.test(l)), fake.stats.log.join(' '))
    t('…the names are not asked for again: a name is read once per mint', !tokens.some(x => fake.stats.asked.has(metadataAddress(x.mint).toBase58())))

    // a token is registered: the next refresh reads ITS cold row, 88 bytes, and no other
    const late = fakeToken(100, { pool: key(), mint: key(), activation: NOW - 60, score: new BN(0), scoreUnix: NOW - 30, feeSeen: new BN(5), fee: new BN(5) })
    fake.add(late)
    nextRefresh(); fake.reset()
    const all = await reader.order('all', NOW)
    t('a newly registered token: one slice of 88 bytes brings its cold row, and it is in the catalog', fake.stats.log.filter(l => /^one:slice/.test(l)).join() === 'one:slice88' && all.some(r => r.pool === late.pool.toBase58()) && all.length === 101, fake.stats.log.join(' '))

    // New: the tails of the two current pages, as slices
    const fresh = new ListReader(fake.conn)
    fake.reset()
    const newest = await fresh.order('new', NOW)
    const wantNew = [...tokens].sort((a, b) => b.activation - a.activation).slice(0, LIST_LIMIT).map(x => x.pool.toBase58())
    t('New token: the hundred newest, newest first', newest.map(r => r.pool).join() === wantNew.join())
    t(`…read as slices of the two current pages: ${fake.stats.requests} requests, ${kb(fake.stats.bytes)}, no pool`, fake.stats.requests <= 5 && fake.stats.bytes <= 2 * 64 + 101 * (88 + 24) && !tokens.some(x => fake.stats.asked.has(x.pool.toBase58())), fake.stats.log.join(' '))
    t('…each row with its volume from the meter\'s slice beside it', newest.some(r => r.volumePerDay > 0))
    fake.reset()
    await fresh.show(newest.slice(0, 50).map(r => r.pool))
    t('…and the fifty on the screen: their pools, then names, stars and the reference together', fake.stats.requests <= 3 && fake.stats.asked.get(burnLib.RAYDIUM_SOL_VAULT.toBase58()) === 1, fake.stats.log.join(' '))
}

console.log('\n6. TEN THOUSAND TOKENS: WHAT A TAB READS DOES NOT GROW WITH THE REGISTRY')
{
    const tokens = make(10_000)
    const fake = fakeRegistry(tokens)
    const reader = new ListReader(fake.conn)
    const trending = await reader.order('trending', NOW)
    const first = { requests: fake.stats.requests, bytes: fake.stats.bytes }
    // the exact list, for comparison: every token's key
    const exact = expectTrending(tokens)
    const pools = tokens.filter(x => fake.stats.asked.has(x.pool.toBase58())).length
    t(`the first reading: ${first.requests} requests, ${kb(first.bytes)} — the scores of all, the cold rows once, ${pools} pools`, first.requests <= 16 && pools === CANDIDATES + ROTATION, fake.stats.log.join(' ').slice(0, 200))
    nextRefresh(); fake.reset()
    const second = await reader.order('trending', NOW)
    await reader.show(second.slice(0, 50).map(r => r.pool))
    t(`a refresh with fifty rows on the screen: ${fake.stats.requests} requests, ${kb(fake.stats.bytes)}`, fake.stats.requests <= 13 && fake.stats.bytes < 600_000, fake.stats.log.join(' ').slice(0, 200))
    // how near the candidates' list is to the exact one at the first reading
    const overlap = (a: string[], b: string[]) => a.filter(x => b.includes(x)).length
    console.log(`        (the first reading's hundred holds ${overlap(trending.map(r => r.pool), exact)} of the exact hundred; the rest would be pools whose volume is not in their stored score yet)`)
    // …and that the rotation closes the gap: on 1,500 tokens (twelve refreshes; on ten thousand it is ninety-seven, the same rule)
    {
        const some = make(1_500), fakeSome = fakeRegistry(some), turn = new ListReader(fakeSome.conn)
        for (let i = 0; i < Math.ceil(1_500 / ROTATION); i++) { await turn.order('trending', NOW); nextRefresh() }
        t('within (tokens ÷ 100) refreshes the rotation has looked at EVERY pool, whichever pools were candidates meanwhile', some.every(x => fakeSome.stats.asked.has(x.pool.toBase58())), `${some.filter(x => !fakeSome.stats.asked.has(x.pool.toBase58())).length} never asked`)
        const settled = await turn.order('trending', NOW)
        // two tokens with the very same key may stand either way round, so the KEYS are compared, place by place
        const keyOf = new Map(some.map(x => [x.pool.toBase58(), trendOf(x, REF)!]))
        t('…and the list is then the exact hundred: the same key in every place', settled.map(r => keyOf.get(r.pool)).join() === expectTrending(some).map(p => keyOf.get(p)).join(), `${overlap(settled.map(r => r.pool), expectTrending(some))} of 100 the same pools`)
    }

    const fresh = new ListReader(fake.conn)
    fake.reset()
    await fresh.order('new', NOW)
    t(`New token on ten thousand: ${fake.stats.requests} requests, ${kb(fake.stats.bytes)}`, fake.stats.requests <= 5 && fake.stats.bytes < 25_000, fake.stats.log.join(' '))
    fake.reset()
    const byDate = await fresh.order('all', NOW, false)
    t(`the catalog sorted by launch date: no pool is read for the order (${fake.stats.requests} requests)`, byDate.length === 10_000 && !tokens.some(x => fake.stats.asked.has(x.pool.toBase58())), fake.stats.log.join(' '))
}

console.log('\n7. A TOKEN OUTSIDE THE CANDIDATES IS FOUND: VOLUME ELSEWHERE, OR STARS')
{
    // 600 tokens; two of them have NOTHING in their stored score: one was traded outside the app (its live counter is far ahead),
    // one bought stars. Both belong at the top of Trending.
    const tokens = make(600, (i, t) => {
        if (i === 451) { t.score = new BN(0); t.fee = t.feeSeen.add(sol(500)) }
        if (i === 577) { t.score = new BN(0); t.fee = t.feeSeen; t.stars = { count: 40, score: sol(900), unix: NOW - 60 } }
    })
    const fake = fakeRegistry(tokens)
    const reader = new ListReader(fake.conn)
    const exact = expectTrending(tokens)
    const a = tokens[451].pool.toBase58(), b = tokens[577].pool.toBase58()
    t('the exact list has both in its first two places', exact.slice(0, 2).sort().join() === [a, b].sort().join())
    let seen = { a: 0, b: 0 }, list: string[] = []
    for (let n = 1; n <= 4; n++) {
        list = (await reader.order('trending', NOW)).map(r => r.pool)
        if (!seen.a && list.includes(a)) seen.a = n
        if (!seen.b && list.includes(b)) seen.b = n
        nextRefresh()
    }
    t('neither is in the first reading (their stored score names neither a candidate); both are in the list within three refreshes — 300 others, a hundred each refresh', seen.a > 1 && seen.a <= 3 && seen.b > 1 && seen.b <= 3, `found at refresh ${seen.a} and ${seen.b}`)
    t('…and STAY there once found (a find of the rotation is kept among the candidates)', list.slice(0, 2).sort().join() === [a, b].sort().join() && list.join() === exact.join())
    // up to the candidates' number nothing is approximate at all
    const small = make(CANDIDATES, (i, t) => { if (i === 123) { t.score = new BN(0); t.fee = t.feeSeen.add(sol(500)) } })
    const one = await new ListReader(fakeRegistry(small).conn).order('trending', NOW)
    t(`up to ${CANDIDATES} tokens every pool is a candidate: exact on the first reading`, one.map(r => r.pool).join() === expectTrending(small).join())
}

console.log('\n8. MORE THAN ONE CHUNK')
{
    // pages of 60: the SOL config holds 134 rows in three chunks (60, 60, 14), the USDC config 66 in two (60, 6)
    const tokens = make(200)
    const fake = fakeRegistry(tokens, { capacity: 60 })
    const reader = new ListReader(fake.conn)
    const trending = await reader.order('trending', NOW)
    t('Trending across five pages', trending.map(r => r.pool).join() === expectTrending(tokens).join())
    const all = await reader.order('all', NOW)
    t('the catalog holds every row of every chunk', all.length === 200 && new Set(all.map(r => r.pool)).size === 200)
    fake.reset()
    const newest = await new ListReader(fake.conn).order('new', NOW)
    const wantNew = [...tokens].sort((x, y) => y.activation - x.activation).slice(0, LIST_LIMIT).map(x => x.pool.toBase58())
    t('New token fills a young page up from the end of the full one before it', newest.map(r => r.pool).join() === wantNew.join(), fake.stats.log.join(' '))
    const viaRegistry = await reg.newlyLaunched(10, fake.conn)
    t('`registry.newlyLaunched(10)` — what the rehearsal calls — is the ten newest', viaRegistry.map(r => r.pool.toBase58()).join() === wantNew.slice(0, 10).join())
}

console.log('\n9. THE UNIT TRAVELS WITH THE FIGURE')
{
    const tokens = make(30)
    const usdc = tokens.find(x => x.quote === 'USDC')!, native = tokens.find(x => x.quote === 'SOL')!
    const raw = (x: FakeToken) => reg.shownScore({ feeSeen: x.feeSeen, score: x.score, scoreUnix: x.scoreUnix }, NOW, x.activation, x.fee)
    // with the reference: $150 a SOL
    const reader = new ListReader(fakeRegistry(tokens).conn)
    await reader.order('all', NOW)
    const u = reader.row(usdc.pool.toBase58(), NOW)!, n = reader.row(native.pool.toBase58(), NOW)!
    t('a USDC pool\'s volume is dollars as it stands; in SOL at the reference', u.volumePerDay === reg.scoreToVolumePerDay(raw(usdc), 6) && u.volumeUsdPerDay === u.volumePerDay && Math.abs(u.volumeSolPerDay! - u.volumePerDay / 150) < 1e-9, `${u.volumePerDay}`)
    t('a SOL pool\'s volume is SOL; in dollars at the reference', n.volumePerDay === reg.scoreToVolumePerDay(raw(native), 9) && n.volumeSolPerDay === n.volumePerDay && Math.abs(n.volumeUsdPerDay! - n.volumePerDay * 150) < 1e-6)
    // without it
    const blind = new ListReader(fakeRegistry(tokens, { reference: null }).conn)
    const rows = await blind.order('all', NOW)
    const u2 = blind.row(usdc.pool.toBase58(), NOW)!, n2 = blind.row(native.pool.toBase58(), NOW)!
    t('no reference: the USDC pool still shows its dollars, and is NOT given a SOL figure or a place among the SOL pools', u2.volumeUsdPerDay === u.volumePerDay && u2.volumeSolPerDay === null && u2.trendScore === null)
    t('no reference: the SOL pool shows SOL and no dollars', n2.volumeUsdPerDay === null && n2.volumePerDay === n.volumePerDay && n2.priceUsd === null && n2.price !== null)
    const sorted = filterAndSort(rows, '', 'volume', true)
    t('…sorted by volume, the SOL pools come first in their order and the USDC pools after them', sorted.findIndex(r => r.quote === 'USDC') === tokens.filter(x => x.quote === 'SOL').length)
    const list = await blind.order('trending', NOW)
    t('…and Trending still lists them all, the comparable ones first', list.length === 30 && list.findIndex(r => r.quote === 'USDC') === 20)
    // everything, for a search
    const fakeAll = fakeRegistry(make(250, (i, x) => { x.name = `Name ${i}`; x.symbol = `N${i}` }))
    const full = new ListReader(fakeAll.conn)
    const before = await full.order('all', NOW)
    let steps = 0
    fakeAll.reset()
    await full.everything(() => { steps++ })
    const afterRows = full.rows(before.map(r => r.pool), NOW)
    t(`a search loads everything, a hundred pools a step: ${steps} steps, ${fakeAll.stats.requests} requests, every row named`, steps === 3 && afterRows.every(r => r.name !== null && r.stars !== null) && filterAndSort(afterRows, 'name 249', 'name', false).length === 1, fakeAll.stats.log.join(' '))
    t('FRESH_MS is shorter than the refresh, so a refresh reads again', FRESH_MS < 60_000)
}
console.log('\n10. THE FIGURES A ROW SHOWS, WRITTEN OUT')
{
    const { toRow } = await import('../lib/dbc.ts')
    const poolOf = (sqrtPrice: BN, quoteReserve: BN, migrated = 0) => ({ poolState: { baseMint: key(), creator: key(), sqrtPrice, quoteReserve, isMigrated: migrated, activationPoint: new BN(1_700_000_123) } }) as unknown as import('../lib/dbc.ts').VirtualPool
    const thousandth = new BN(1).shln(64).divn(1000)   // sqrtPrice 2^64 ÷ 1000: a millionth of a raw quote unit for one raw token unit
    t('the supply every market cap is counted from is a thousand million tokens; the thresholds are 85 SOL and 10,000 USDC', TOTAL_SUPPLY === 1_000_000_000 && QUOTES.SOL.threshold === 85 && QUOTES.USDC.threshold === 10_000)
    const rs = toRow(key(), poolOf(thousandth, new BN(21_250_000_000)), QUOTES.SOL)
    t('toRow, SOL: that price is 1e-9 SOL a token, and the market cap a thousand million times it — 1 SOL', close(rs.price, 1e-9) && close(rs.marketCap, 1), `${rs.price} / ${rs.marketCap}`)
    t('toRow: 21.25 SOL in the pool are a quarter of the 85 SOL threshold — 25% progress; on the curve; the activation point as stored', rs.quoteReserve === 21.25 && close(rs.progressPct, 25) && !rs.isMigrated && rs.activationUnix === 1_700_000_123 && rs.quote === 'SOL', `${rs.progressPct}%`)
    const ru = toRow(key(), poolOf(thousandth, new BN(30_000_000_000), 1), QUOTES.USDC)
    t('toRow, USDC: the same price is 1e-6 USDC a token, 1,000 USDC of market cap; 30,000 USDC in the pool read 100%, not 300%; graduated', close(ru.price, 1e-6) && close(ru.marketCap, 1_000) && ru.progressPct === 100 && ru.isMigrated && ru.quoteReserve === 30_000, `${ru.price} / ${ru.marketCap} / ${ru.progressPct}%`)
    // the meter's score is a sum of the counted fee that halves every 24 hours. A steady volume V a day, at the 0.9% curve fee of which 80% is
    // counted, leaves a score of V × 0.0072 ÷ ln 2 — so the list shows score × ln 2 ÷ 0.0072
    t('the 24-hour volume: 72,000,000 lamports of score are 0.072 × ln 2 ÷ 0.0072 = 6.931471805599453 SOL a day; the same digits in micro-USDC are 6,931.47 USDC',
        close(reg.scoreToVolumePerDay(new BN(72_000_000), 9), 6.931471805599453, 1e-12) && close(reg.scoreToVolumePerDay(new BN(72_000_000), 6), 6931.471805599453, 1e-12), `${reg.scoreToVolumePerDay(new BN(72_000_000), 9)}`)
    const steady = (perDay: number, decimals: number) => new BN(Math.round(perDay * 0.0072 / Math.LN2 * 10 ** decimals))
    t('… and the score a steady 1,000 SOL a day leaves reads 1,000 SOL a day', close(reg.scoreToVolumePerDay(steady(1_000, 9), 9), 1_000, 1e-8))

    // the list's own rows, read through the reader from a registry in memory: one token on the curve, one graduated, each in SOL and in USDC
    const tokens = make(6, (i, x) => { if (i === 3 || i === 5) { x.migrated = true; x.dammFee = new BN(1) } x.name = `Figure ${i}`; x.symbol = `F${i}` })
    const fake = fakeRegistry(tokens)
    const reader = new ListReader(fake.conn)
    const keys = (await reader.order('all', NOW)).map(r => r.pool)
    await reader.show(keys)
    const rowOf = (i: number) => reader.row(tokens[i].pool.toBase58(), NOW)!
    // the registry in memory puts every curve at sqrtPrice 2^64 ÷ 20 (0.0025 raw for raw) and a graduated token's DAMM pool at twice that
    t('a SOL token on the curve: 0.0000025 SOL a token, 2,500 SOL of market cap', tokens[0].quote === 'SOL' && close(rowOf(0).price!, 2.5e-6) && close(rowOf(0).marketCap!, 2_500), `${rowOf(0).price} / ${rowOf(0).marketCap}`)
    t('a graduated SOL token: the DAMM pool\'s price, 0.00001 SOL, and ITS market cap, 10,000 SOL', tokens[3].quote === 'SOL' && rowOf(3).isMigrated && close(rowOf(3).price!, 1e-5) && close(rowOf(3).marketCap!, 10_000), `${rowOf(3).price} / ${rowOf(3).marketCap}`)
    t('a USDC token on the curve: 0.0025 USDC a token, 2,500,000 USDC of market cap; graduated: 0.01 USDC and 10,000,000', tokens[2].quote === 'USDC' && tokens[5].quote === 'USDC' && close(rowOf(2).price!, 0.0025) && close(rowOf(2).marketCap!, 2_500_000) && close(rowOf(5).price!, 0.01) && close(rowOf(5).marketCap!, 10_000_000))
    // $150 a SOL in the registry's reference pool: the dollar figures of a SOL token, the SOL figures of a USDC token
    t('at 150 USDC a SOL: the SOL token\'s market cap is $375,000, the USDC token\'s 16,666.67 SOL', close(rowOf(0).marketCapUsd!, 375_000, 1e-9) && close(rowOf(2).marketCapSol!, 2_500_000 / 150, 1e-9) && close(rowOf(0).priceUsd!, 2.5e-6 * 150, 1e-9))
    // a graduated token whose DAMM pool cannot be read keeps the figure its curve froze at — not zero, and not nothing
    const fake2 = fakeRegistry(tokens)
    fake2.accounts.delete(reg.dammPoolAddress(tokens[3].mint, QUOTES.SOL.mint).toBase58())
    const reader2 = new ListReader(fake2.conn)
    await reader2.show((await reader2.order('all', NOW)).map(r => r.pool))
    const frozen = reader2.row(tokens[3].pool.toBase58(), NOW)!
    t('a graduated token whose DAMM pool is not served shows NO price and no market cap — not the curve\'s, which froze at the migration (0.0000025 SOL, 2,500 SOL)',
        frozen.isMigrated && frozen.price === null && frozen.marketCap === null && frozen.priceUsd === null && frozen.marketCapSol === null && frozen.baseMint !== null, `${frozen.price} / ${frozen.marketCap}`)
}
Date.now = realNow

console.log('\n11. A PAGE THAT ANSWERS ONE REGISTRATION BEHIND ITS COUNT')
{
    // A list takes the COUNT from one request (the index, or the meter page) and the ROWS from another (a slice of the cold
    // page). When the second answer comes from a node that has not yet seen the newest registration, the slice is one row
    // short.
    const tokens: FakeToken[] = [
        ...Array.from({ length: 120 }, (_, i) => fakeToken(i, { score: new BN(1_000_000 + i), feeSeen: new BN(1), fee: new BN(1), name: `S${i}`, symbol: `S${i}` })),
        ...Array.from({ length: 30 }, (_, i) => fakeToken(200 + i, { quote: 'USDC' as const, score: new BN(1_000 + i), name: `U${i}`, symbol: `U${i}` })),
    ]
    const configSol = new PublicKey(QUOTES.SOL.config)
    const now = 1_700_000_000 + 400 * 60
    const cold = reg.registryPageAddress(configSol, 0)!.toBase58(), hot = reg.meterPageAddress(configSol, 0)!.toBase58()
    const behind = (which: ('cold' | 'hot')[]) => {
        const fake = fakeRegistry(tokens.slice())
        if (which.includes('cold')) { const a = fake.accounts.get(cold)!; fake.accounts.set(cold, { owner: a.owner, data: a.data.subarray(0, a.data.length - reg.COLD_ENTRY_LEN) }) }
        if (which.includes('hot')) { const h = fake.accounts.get(hot)!; fake.accounts.set(hot, { owner: h.owner, data: h.data.subarray(0, h.data.length - reg.HOT_ENTRY_LEN) }) }
        return fake
    }
    const sol = (rows: { config?: PublicKey; quote?: string }[]) => rows.filter(r => r.config ? r.config.equals(configSol) : r.quote === 'SOL').length
    const control = await reg.newlyLaunched(100, fakeRegistry(tokens.slice()).conn, true)
    t('the control: "New Token" is the hundred newest — 30 USDC and 70 SOL', control.length === 100 && sol(control) === 70, `${control.length} rows, ${sol(control)} SOL`)
    // the index already counts the newest registration; the cold page and the meter page do not hold its row yet
    const fresh = await reg.newlyLaunched(100, behind(['cold', 'hot']).conn, true)
    t('both pages one row behind the index: "New Token" shows the rows that arrived — 70 SOL still, the newest of them the 119th', fresh.length === 100 && sol(fresh) === 70
        && fresh.filter(r => r.config.equals(configSol)).every(r => r.index <= 118 && r.meter !== null) && fresh.some(r => r.config.equals(configSol) && r.index === 118), `${fresh.length} rows, ${sol(fresh)} SOL`)
    // the cold page alone behind (its rows and the meter's are two requests side by side): the shorter of the two decides
    const coldOnly = await reg.newlyLaunched(100, behind(['cold']).conn, true)
    t('the cold page alone behind: the same hundred, no row without its pool', coldOnly.length === 100 && sol(coldOnly) === 70 && coldOnly.every(r => !r.pool.equals(PublicKey.default)), `${coldOnly.length} rows, ${sol(coldOnly)} SOL`)
    const rows = await reg.pageRows(configSol, 0, 100, 120, true, behind(['hot']).conn)
    t('`pageRows` asked for rows 100 to 120 of a page whose meter holds 119: nineteen whole rows of each, not nothing', !!rows && rows.cold.length === 19 && rows.hot?.length === 19, rows ? `${rows.cold.length} cold, ${rows.hot?.length} hot` : 'null')
    // "Trending" and the catalog: the meter pages arrive with the indexes, the cold rows are the second request
    const lr = new ListReader(behind(['cold']).conn)
    const trending = await lr.order('trending', now)
    const all = await lr.order('all', now)
    t('"Trending" on a first reading with the cold page one row behind: a hundred SOL tokens', trending.length === 100 && sol(trending) === 100, `${trending.length} rows, ${sol(trending)} SOL`)
    t('…and the catalog holds the 119 SOL tokens whose rows arrived, beside the 30 USDC ones', all.length === 149 && sol(all) === 119, `${all.length} rows, ${sol(all)} SOL`)
    // a page that cannot be read at all is still "no rows of this page" — and a read of nothing is no row
    const gone = fakeRegistry(tokens.slice()); gone.accounts.delete(cold)
    t('a page that is not there gives no rows of it (and no error): the other config\'s tokens are shown', (await reg.pageRows(configSol, 0, 0, 120, true, gone.conn)) === null && sol(await reg.newlyLaunched(100, gone.conn, true)) === 0)
}

console.log(`\nTHE CATALOG HOLDS: ${failures === 0 ? 'every check OK' : `${failures} failed`}.`)
process.exit(failures ? 1 : 0)
