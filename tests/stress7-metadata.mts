/**
 * STRESS TEST 7 — the launch fields, the document, and reading it back
 *
 * Everything a launch writes to Arweave is immutable, and everything the
 * token page shows comes from a document anyone could have written. So
 * three questions, each pushed past its limit:
 *
 *   1. Do the validators refuse what must not be stored — javascript:
 *      links, credentials in a URL, internal hosts, invisible characters,
 *      over-long texts counted in characters not bytes, wrong handles?
 *      And do they accept the ordinary forms people actually type?
 *   2. Is the document what the preview shows — every field in its
 *      layer, nothing empty written, no `createdOn` without a domain,
 *      the byte count the one checked against the upload ceiling?
 *   3. Does the reader take what fits and drop the rest — a hostile
 *      document with the wrong types, a 10 MB string, a `javascript:`
 *      link under the right key?
 *
 * A check you cannot make fail is not a check: with `checkLink` (plain http
 * accepted) or `documentSources` (a foreign host fetched) broken in a copy,
 * sections 1 and 8 fail.
 *
 *   npm run stress:metadata
 */
import {
    checkDescription, checkLink, checkTwitter, checkTelegram, checkDiscord,
    checkTags, checkCategory, checkExtraLinks, charLength,
    buildMetaJson, parseMeta, decodeMetadataAccount, metadataAddress,
    MAX_DESCRIPTION_CHARS, MAX_TEXT_LINES, MAX_TAGS, MAX_TAG_CHARS, MAX_EXTRA_LINKS, MAX_LINK_CHARS,
    CATEGORIES, SITE_URL, META_VERSION, TOKEN_METADATA_PROGRAM,
    documentSources, readCapped, MAX_DOCUMENT_BYTES,
    type MetaFields,
} from '../lib/metadata.ts'
import { sandboxUrl, ipfsSubdomainUrl, IPFS_GATEWAYS, GATEWAY } from '../lib/gateways.ts'
import { readFileSync } from 'node:fs'
import { MAX_UPLOAD_BYTES } from '../lib/arweave.ts'
import { byteLength } from '../lib/input.ts'
import { PublicKey } from '@solana/web3.js'

const line = (c = '-', n = 100) => c.repeat(n)
let failures = 0
const t = (name: string, ok: boolean, note = '') => {
    if (!ok) failures++
    console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name.padEnd(70)}${note}`)
}

console.log(line('='))
console.log('STRESS TEST 7 — THE LAUNCH FIELDS AND THE DOCUMENT')
console.log(line('='))

// --- 1. links --------------------------------------------------------------
console.log(`\n1. LINKS: WHAT MUST NOT BE STORED, AND WHAT MUST\n${line()}`)
const refusedLinks: [string, string][] = [
    ['javascript:alert(1)', 'javascript: scheme'],
    ['JavaScript:alert(1)', 'javascript: scheme, mixed case'],
    ['data:text/html,<script>', 'data: scheme'],
    ['http://example.com', 'plain http'],
    ['ftp://example.com/x', 'ftp'],
    ['https://user:pw@example.com', 'credentials in the URL'],
    ['https://user@example.com', 'a user name in the URL'],
    ['https://10.0.0.1/pixel.gif', 'an internal IP (tracking pixel)'],
    ['https://127.0.0.1/', 'loopback'],
    ['https://192.168.1.1', 'a private range'],
    ['https://localhost/', 'localhost'],
    ['https://printer.local/', 'an mDNS host'],
    ['https://example', 'a host without a dot'],
    ['https://', 'nothing after the scheme'],
    ['not a url at all', 'words'],
    ['https://exa mple.com', 'a space in the host'],
    ['https://example.com/' + 'a'.repeat(300), 'over the length'],
]
for (const [input, why] of refusedLinks) {
    const r = checkLink(input)
    t(`refused: ${why}`, !r.ok, r.ok ? `ACCEPTED as ${r.value}` : r.error)
}
const acceptedLinks: [string, string, string][] = [
    ['https://example.com', 'https://example.com/', 'a plain https site'],
    ['example.com', 'https://example.com/', 'a bare domain gets https'],
    ['www.example.com/page?x=1', 'https://www.example.com/page?x=1', 'a path and a query'],
    ['  https://example.com/a  ', 'https://example.com/a', 'surrounding spaces'],
    ['https://EXAMPLE.com/Path', 'https://example.com/Path', 'the host lower-cased, the path kept'],
    ['https://例子.测试', 'https://xn--fsqu00a.xn--0zwm56d/', 'an IDN host, as the parser stores it'],
    ['', '', 'empty is allowed (the field is optional)'],
    ['\u0000https://exam\u200bple.com', 'https://example.com/', 'invisible characters are stripped first, then the link is checked'],
]
for (const [input, want, why] of acceptedLinks) {
    const r = checkLink(input)
    t(`accepted: ${why}`, r.ok && r.value === want, r.ok ? r.value : r.error)
}

// --- 2. handles --------------------------------------------------------------
console.log(`\n2. HANDLES\n${line()}`)
const tw: [string, string | null][] = [
    ['@example', 'https://x.com/example'], ['example', 'https://x.com/example'],
    ['https://x.com/example', 'https://x.com/example'], ['twitter.com/@example/', 'https://x.com/example'],
    ['https://x.com/example?s=21', 'https://x.com/example'],
    ['@too_long_for_twitter_x', null], ['@has-dash', null], ['https://x.com/a/status/1', null],
    ['https://evil.com/x.com/example', null], ['', ''],
]
for (const [input, want] of tw) {
    const r = checkTwitter(input)
    t(`twitter ${JSON.stringify(input)} → ${want === null ? 'refused' : want || 'empty'}`,
        want === null ? !r.ok : r.ok && r.value === want, r.ok ? r.value : r.error)
}
const tg: [string, string | null][] = [
    ['@example_chat', 'https://t.me/example_chat'], ['t.me/example_chat', 'https://t.me/example_chat'],
    ['https://t.me/+AbCdEf123', 'https://t.me/+AbCdEf123'], ['t.me/+AbCdEf-12_3', 'https://t.me/+AbCdEf-12_3'], ['telegram.me/+AbCdEf123?x=1', 'https://t.me/+AbCdEf123'],
    ['https://t.me/joinchat/AbCdEf123456', 'https://t.me/joinchat/AbCdEf123456'],
    ['https://t.me/example_chat/', 'https://t.me/example_chat'], ['t.me/example-chat', null], ['t.me/+abc', null], ['t.me/joinchat/', null],
    ['abcd', null], ['@no', null], ['', ''],
]
for (const [input, want] of tg) {
    const r = checkTelegram(input)
    t(`telegram ${JSON.stringify(input)} → ${want === null ? 'refused' : want || 'empty'}`,
        want === null ? !r.ok : r.ok && r.value === want, r.ok ? r.value : r.error)
}
const dc: [string, string | null][] = [
    ['discord.gg/abc123', 'https://discord.gg/abc123'], ['https://discord.com/invite/abc123', 'https://discord.gg/abc123'],
    ['https://discord.com/channels/1/2', null], ['abc123', null], ['', ''],
]
for (const [input, want] of dc) {
    const r = checkDiscord(input)
    t(`discord ${JSON.stringify(input)} → ${want === null ? 'refused' : want || 'empty'}`,
        want === null ? !r.ok : r.ok && r.value === want, r.ok ? r.value : r.error)
}

// --- 3. texts ----------------------------------------------------------------
console.log(`\n3. TEXTS: CHARACTERS, NOT BYTES; INVISIBLES OUT\n${line()}`)
{
    const cjk = '汉'.repeat(MAX_DESCRIPTION_CHARS)
    const r = checkDescription(cjk)
    t(`${MAX_DESCRIPTION_CHARS} CJK characters (${byteLength(cjk)} bytes) are accepted`, r.ok && r.value === cjk)
    const over = checkDescription(cjk + '字')
    t('one more is refused, in characters', !over.ok && over.error === 'descriptionTooLong' && over.params?.len === MAX_DESCRIPTION_CHARS + 1)
    const emoji = '🐱'.repeat(MAX_DESCRIPTION_CHARS)
    t('an emoji counts as one character', checkDescription(emoji).ok && charLength(emoji) === MAX_DESCRIPTION_CHARS && emoji.length === 2 * MAX_DESCRIPTION_CHARS)
    const inv = checkDescription('hello\u200b wor\u202eld\u0000 there')
    t('zero-width, RTL override and null are stripped', inv.ok && inv.value === 'hello world there', inv.ok ? JSON.stringify(inv.value) : '')
    const nl = checkDescription('a\r\n\r\n\r\n\r\nb\r\nc   ')
    t('line ends normalised, blank runs collapsed, trimmed', nl.ok && nl.value === 'a\n\nb\nc', nl.ok ? JSON.stringify(nl.value) : '')
    t('empty texts are fine', checkDescription('').ok && checkDescription('   ').ok && checkDescription(undefined).ok)
    // a text keeps fifty lines; a line break past that reads as a space
    const fifty = Array.from({ length: MAX_TEXT_LINES }, (_, i) => `line ${i + 1}`).join('\n')
    const atLimit = checkDescription(fifty), oneMore = checkDescription(fifty + '\nthe last')
    t(`a description of ${MAX_TEXT_LINES} lines is kept as written; a line more joins the last one, a space between`, MAX_TEXT_LINES === 50 && atLimit.ok && atLimit.value === fifty && oneMore.ok && oneMore.value === fifty + ' the last', oneMore.ok ? `${oneMore.value.split('\n').length} lines` : '')
    // 2,000 characters as 667 lines of one letter with a blank line between each: 1,333 lines on the token page, above the trade box
    const letters = Array.from({ length: 667 }, (_, i) => String.fromCharCode(97 + i % 26))
    const tall = checkDescription(letters.join('\n\n'))
    t('667 one-letter lines with a blank line between each are fifty lines: the first lines as written, every letter kept, in its order', tall.ok && tall.value.split('\n').length === MAX_TEXT_LINES
        && tall.value.startsWith('a\n\nb\n\nc\n') && tall.value.replace(/\s/g, '') === letters.join('') && charLength(tall.value) <= MAX_DESCRIPTION_CHARS, tall.ok ? `${tall.value.split('\n').length} lines, ${charLength(tall.value)} characters` : tall.error)
    t('…and a stranger\'s document that holds them is READ as the same fifty lines', tall.ok && parseMeta({ description: letters.join('\r\n\r\n') }).description === tall.value)
}

// --- 4. tags, category, extra links -------------------------------------------
console.log(`\n4. TAGS, CATEGORY, EXTRA LINKS\n${line()}`)
{
    const r = checkTags('Dog, cat  dog #Moon 狗')
    t('tags split on commas, spaces and #, lower-cased, de-duplicated, CJK allowed', r.ok && r.value.join('|') === 'dog|cat|moon|狗', r.ok ? r.value.join('|') : r.error)
    t('a sixth tag is refused', !checkTags('a b c d e f').ok && checkTags('a b c d e').ok)
    t(`a tag over ${MAX_TAG_CHARS} characters is refused`, !checkTags('x'.repeat(MAX_TAG_CHARS + 1)).ok && checkTags('x'.repeat(MAX_TAG_CHARS)).ok)
    t('punctuation in a tag is refused', !checkTags('a.b').ok && !checkTags('<script>').ok && !checkTags('a-b').ok)
    t('empty tags are fine', checkTags('').ok && checkTags(', ,').ok)
    {
        const zh = checkTags('猫，狗、月亮')
        t('the commas a Chinese keyboard types separate tags too: "猫，狗、月亮" is three tags', zh.ok && zh.value.join('|') === '猫|狗|月亮', zh.ok ? zh.value.join('|') : zh.error)
    }
    t(`every one of the ${CATEGORIES.length} categories is accepted`, CATEGORIES.every(c => checkCategory(c).ok) && CATEGORIES.length === 10)
    t('anything else is not', !checkCategory('').ok && !checkCategory('Meme').ok && !checkCategory('nft').ok && !checkCategory(undefined).ok)
    const links = checkExtraLinks([{ label: 'Docs', url: 'docs.example.com' }, { label: '', url: '' }, { label: ' Blog ', url: 'https://blog.example.com/' }])
    t('extra links: empty rows skipped, bare domains completed, labels trimmed', links.ok && links.value.length === 2 && links.value[0].url === 'https://docs.example.com/' && links.value[1].label === 'Blog')
    t('a link without a label is refused', !checkExtraLinks([{ label: '', url: 'https://example.com' }]).ok)
    t('a label without a link is refused', !checkExtraLinks([{ label: 'x', url: '' }]).ok)
    t('a javascript: extra link is refused', !checkExtraLinks([{ label: 'x', url: 'javascript:alert(1)' }]).ok)
    t(`a ${MAX_EXTRA_LINKS + 1}th link is refused`, !checkExtraLinks(Array.from({ length: MAX_EXTRA_LINKS + 1 }, (_, i) => ({ label: 'l' + i, url: `https://e${i}.example.com` }))).ok)
    t('a label over the limit is refused', !checkExtraLinks([{ label: 'x'.repeat(31), url: 'https://example.com' }]).ok)
}

// --- 5. the document -------------------------------------------------------------
console.log(`\n5. THE DOCUMENT: EVERY FIELD IN ITS LAYER\n${line()}`)
const full: MetaFields = {
    name: 'Nippin Cat', symbol: 'NCAT', description: 'A cat.', imageUrl: 'https://arweave.net/' + 'a'.repeat(43), imageType: 'image/webp',
    bannerUrl: 'https://arweave.net/' + 'b'.repeat(43), bannerType: 'image/webp',
    website: 'https://ncat.example.com/', twitter: 'https://x.com/ncat', telegram: 'https://t.me/ncatchat', discord: 'https://discord.gg/ncat',
    category: 'animals', tags: ['cat', 'meme'], language: 'en', links: [{ label: 'Docs', url: 'https://docs.example.com/' }],
}
{
    const { json, bytes, ok } = buildMetaJson(full)
    const d = JSON.parse(json)
    t('Metaplex layer: name, symbol, description, image, external_url, properties.files, properties.category',
        d.name === 'Nippin Cat' && d.symbol === 'NCAT' && d.description === 'A cat.' && d.image === full.imageUrl && d.external_url === full.website
        && d.properties.category === 'image' && d.properties.files.length === 2 && d.properties.files[0].uri === full.imageUrl && d.properties.files[1].uri === full.bannerUrl)
    t('pump.fun layer: website, twitter, telegram, showName', d.website === full.website && d.twitter === full.twitter && d.telegram === full.telegram && d.showName === true)
    t('token-list layer: extensions with discord', d.extensions.website === full.website && d.extensions.discord === full.discord && d.extensions.twitter === full.twitter)
    t('our layer: nippin.v, category, language, tags, banner, links — and nothing else',
        d.nippin.v === META_VERSION && d.nippin.category === 'animals' && d.nippin.language === 'en' && d.nippin.tags.join() === 'cat,meme'
        && d.nippin.banner === full.bannerUrl && d.nippin.links[0].url === 'https://docs.example.com/' && Object.keys(d.nippin).sort().join() === 'banner,category,language,links,tags,v',
        Object.keys(d.nippin).sort().join())
    t('createdOn follows NEXT_PUBLIC_SITE_URL: absent without a domain (the launcher sets none; with one set it is run in app-pins.test)',
        SITE_URL ? d.createdOn === SITE_URL : !('createdOn' in d), SITE_URL ? `createdOn = ${d.createdOn}` : 'no domain set, no createdOn')
    t('the byte count is the UTF-8 length of the string', bytes === byteLength(json) && ok)
    // the bare minimum: nothing empty written
    const min = buildMetaJson({ name: 'A', symbol: 'A', description: '', imageUrl: full.imageUrl, imageType: 'image/webp', category: 'other', tags: [], language: 'zh' })
    const dm = JSON.parse(min.json)
    t('nothing empty is written: no website, twitter, telegram, extensions, banner, tags, links',
        !('website' in dm) && !('twitter' in dm) && !('external_url' in dm) && !('extensions' in dm) && !('banner' in dm.nippin) && !('tags' in dm.nippin) && !('links' in dm.nippin)
        && dm.description === '' && dm.properties.files.length === 1)
    // the ceiling: the largest texts the form allows must fit the upload
    const big = buildMetaJson({ ...full, description: '汉'.repeat(MAX_DESCRIPTION_CHARS), tags: Array.from({ length: MAX_TAGS }, () => '汉'.repeat(MAX_TAG_CHARS)), links: Array.from({ length: MAX_EXTRA_LINKS }, (_, i) => ({ label: '汉'.repeat(30), url: 'https://example.com/' + 'x'.repeat(MAX_LINK_CHARS - 21 - String(i).length) + i })) })
    t(`the largest document the form allows (${big.bytes} bytes, all CJK) fits the ${MAX_UPLOAD_BYTES}-byte upload`, big.ok && big.bytes < MAX_UPLOAD_BYTES, `${(big.bytes / 1024).toFixed(1)} KiB of ${MAX_UPLOAD_BYTES / 1024}`)
    // the preview is built with a stand-in for the picture's address: as long as the address the upload will give — the gateway and an id of 43
    const standIn = (readFileSync(new URL('../components/LaunchForm.tsx', import.meta.url), 'utf8').match(/^const PLACEHOLDER_URL = '(https:\/\/[^']+\/)' \+ '_'\.repeat\((\d+)\)$/m) ?? [])
    t('the stand-in the preview is built with is as long as a real address of the upload: the gateway of the token URI and 43 characters',
        standIn[1] === GATEWAY + '/' && Number(standIn[2]) === 43 && (standIn[1] + '_'.repeat(Number(standIn[2]))).length === full.imageUrl.length, `${standIn[1]} + ${standIn[2]}`)
}

// --- 6. reading it back ----------------------------------------------------------
console.log(`\n6. READING IT BACK: TAKE WHAT FITS, DROP THE REST\n${line()}`)
{
    const d = JSON.parse(buildMetaJson(full).json)
    const m = parseMeta(d, 'https://arweave.net/x')
    const viaOurGateway = (shown: string, id: string) => /^https:\/\/([a-z2-7]{52}\.)?(turbo-gateway\.com|ar-io\.dev|arweave\.net)\//.test(shown) && shown.endsWith('/' + id)
    t('our own document round-trips (images through our gateways)', m.name === 'Nippin Cat' && m.symbol === 'NCAT' && viaOurGateway(m.image, 'a'.repeat(43)) && viaOurGateway(m.banner, 'b'.repeat(43))
        && m.website === full.website && m.twitter === full.twitter && m.telegram === full.telegram && m.discord === full.discord
        && m.category === 'animals' && m.tags.join() === 'cat,meme' && m.language === 'en' && m.links.length === 1 && m.ours)
    {
        const text = 'First line.\nSecond line.\n\nThird paragraph.'
        const written = checkDescription(`  First line.  \r\nSecond line.\r\n\r\n\r\n\r\nThird paragraph.\u200b  `)
        const back = parseMeta({ name: 'A\nB', symbol: 'S\tY', description: text, image: 'https://arweave.net/' + 'a'.repeat(43), nippin: { v: 1 } }, 'https://arweave.net/x')
        t('a description is written with its lines (blank runs collapsed to one, invisible characters out)', written.ok && written.value === text, written.ok ? JSON.stringify(written.value) : written.error)
        t('…and read back with them: "First line.⏎Second line.⏎⏎Third paragraph."', back.description === text, JSON.stringify(back.description))
        const strangers = parseMeta({ description: '  First line.  \r\nSecond line.\r\n\r\n\r\n\r\nThird\u200b paragraph.\u202e  ' }).description
        t('…and a stranger\'s document is cleaned on READING as ours is on writing: Windows line ends, a run of blank lines, hidden characters, the spaces at a line\'s ends', strangers === text, JSON.stringify(strangers))
        t('a name and a ticker stay ONE line: a line break or a tab in them is not kept', back.name === 'AB' && back.symbol === 'SY', JSON.stringify([back.name, back.symbol]))
    }
    const hostile = parseMeta({
        name: 123, symbol: ['x'], description: 'x'.repeat(10_000_000), image: 'javascript:alert(1)',
        external_url: 'javascript:alert(1)', website: 'http://evil.example.com', twitter: 'https://evil.com/x.com/a', telegram: 7,
        extensions: { discord: 'https://discord.com/channels/1/2' },
        nippin: { v: 'one', category: 'nft', tags: ['ok', 'bad tag!', 5], banner: 'data:text/html,<script>', links: [{ label: 'x', url: 'javascript:1' }, 'str', null], language: 'xx' },
    })
    t('a number where a string belongs reads as empty', hostile.name === '' && hostile.symbol === '')
    t('a 10 MB description is cut to the limit', charLength(hostile.description) === MAX_DESCRIPTION_CHARS)
    t('javascript: and data: never become an image or a link', hostile.image === '' && hostile.banner === '' && hostile.website === '' && hostile.links.length === 0)
    t('a wrong twitter, telegram, discord read as empty', hostile.twitter === '' && hostile.telegram === '' && hostile.discord === '')
    t('an unknown category and language read as empty; the one good tag survives', hostile.category === '' && hostile.language === '' && hostile.tags.join() === 'ok')
    t('a document without a numeric nippin.v is not ours', !hostile.ours)
    const foreign = parseMeta({ name: 'Pump Thing', symbol: 'PT', description: 'd', image: 'https://ipfs.io/ipfs/Qm123', twitter: 'https://twitter.com/pumpthing', createdOn: 'https://pump.fun' })
    t('a pump.fun-style document reads: name, image, twitter; not ours', foreign.name === 'Pump Thing' && foreign.image === 'https://ipfs.io/ipfs/Qm123' && foreign.twitter === 'https://x.com/pumpthing' && !foreign.ours)
    t('an ipfs:// image is routed through a gateway', parseMeta({ image: 'ipfs://Qm123' }).image === 'https://ipfs.io/ipfs/Qm123')
    t('garbage in, empty out, no throw', (() => { try { return [null, 'str', [], 42].every(junk => { const m = parseMeta(junk); return m.name === '' && m.image === '' && m.links.length === 0 && !m.ours }) } catch { return false } })())
    // every field under every shape a document can give it: what the page is handed has the type the page draws
    {
        const shapes: unknown[] = [null, true, 7, 'en', ['en'], [['zh']], { en: 1 }, [], {}, 'x'.repeat(50)]
        const texts = ['name', 'symbol', 'description', 'image', 'banner', 'website', 'twitter', 'telegram', 'discord', 'category', 'language', 'uri'] as const
        const typed = (m: ReturnType<typeof parseMeta>) => texts.every(k => typeof m[k] === 'string') && typeof m.ours === 'boolean'
            && Array.isArray(m.tags) && m.tags.every(x => typeof x === 'string') && Array.isArray(m.links) && m.links.every(l => typeof l.label === 'string' && typeof l.url === 'string')
        const wrong: string[] = []
        for (const s of shapes) {
            for (const doc of [
                { name: s, symbol: s, description: s, image: s, external_url: s, website: s, twitter: s, telegram: s, discord: s, extensions: s, nippin: s },
                { extensions: { website: s, twitter: s, discord: s }, nippin: { v: s, category: s, tags: s, language: s, banner: s, links: s } },
                { nippin: { v: 1, tags: [s, s], links: [s, { label: s, url: s }] } },
            ]) { try { if (!typed(parseMeta(doc))) wrong.push(JSON.stringify(doc).slice(0, 70)) } catch { wrong.push(`threw: ${JSON.stringify(doc).slice(0, 70)}`) } }
        }
        t(`every field under ${shapes.length} shapes — nothing, a flag, a number, a list, a list in a list, an object: what the page is handed is a text where it draws a text and a list of texts where it draws a list`, wrong.length === 0, wrong.slice(0, 3).join(' | '))
        const listed = parseMeta({ nippin: { v: 1, language: ['en'] } }), nested = parseMeta({ nippin: { v: 1, language: [['zh']] } })
        t('a language that is a LIST holding a known language is no language (the page calls a text\'s method on it); the same word as a text is one',
            listed.language === '' && nested.language === '' && parseMeta({ nippin: { v: 1, language: 'en' } }).language === 'en', JSON.stringify([listed.language, nested.language]))
        // a list nested five thousand deep — ten kilobytes of document: turned into a text it ends in the engine's stack
        const deep = JSON.parse('['.repeat(5_000) + '"en"' + ']'.repeat(5_000)) as unknown
        const thrown: string[] = []
        for (const doc of [
            { name: deep, symbol: deep, description: deep, image: deep, external_url: deep, website: deep, twitter: deep, telegram: deep, discord: deep },
            { extensions: { website: deep, twitter: deep, discord: deep }, nippin: { v: 1, category: deep, tags: [deep, deep], language: deep, banner: deep, links: [deep, { label: deep, url: deep }] } },
        ]) { try { const m = parseMeta(doc); if (!typed(m) || texts.some(k => k !== 'uri' && m[k] !== '') || m.tags.length || m.links.length) thrown.push('a field is not empty') } catch (e) { thrown.push(`threw ${(e as Error).name}`) } }
        t('a list nested 5,000 deep under every field: nothing is thrown, and every field reads as empty', thrown.length === 0, thrown.join(', '))
    }
}

// --- 7. the chain side -------------------------------------------------------------
console.log(`\n7. THE METADATA ACCOUNT\n${line()}`)
{
    // the layout checked on the local validator: "B 3" / "B3" / https://example.invalid/b.json
    const buf = Buffer.alloc(607)
    buf[0] = 4
    const put = (o: number, s: string, width: number) => { buf.writeUInt32LE(width, o); Buffer.from(s).copy(buf, o + 4); return o + 4 + width }
    let o = put(65, 'B 3', 32); o = put(o, 'B3', 10); put(o, 'https://example.invalid/b.json', 200)
    const d = decodeMetadataAccount(buf)
    t('name, symbol and uri decode at the Rust offsets, padding stripped', !!d && d.name === 'B 3' && d.symbol === 'B3' && d.uri === 'https://example.invalid/b.json')
    t('a short account does not decode', decodeMetadataAccount(buf.subarray(0, 300)) === null)
    const hid = Buffer.alloc(607); hid[0] = 4
    const putH = (o: number, s: string, width: number) => { hid.writeUInt32LE(width, o); Buffer.from(s).copy(hid, o + 4); return o + 4 + width }
    let oh = putH(65, '\u202eCDSU\u200b', 32); oh = putH(oh, 'C\u200bD\u202e', 10); putH(oh, 'https://example.invalid/c.json', 200)
    const dh = decodeMetadataAccount(hid)
    t('a name and a ticker with a direction override and a hidden character decode clean: "CDSU", "CD"', !!dh && dh.name === 'CDSU' && dh.symbol === 'CD', JSON.stringify(dh && [dh.name, dh.symbol]))
    const mint = new PublicKey('TYUMEF2CqAzNX5Hhzw1Xs8U1AMrJv6vjK9ySnSWpwF1')
    t('the PDA is ["metadata", program, mint] under the Metaplex program',
        metadataAddress(mint).toBase58() === '7KjZ47S3B79Nx2oQ12QnimMvZbwUPR5Yw2qEKnnrXvhu' && TOKEN_METADATA_PROGRAM.toBase58() === 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s')
}

console.log(`\n8. TRUST BOUNDARIES: WHERE A DOCUMENT IS READ FROM, HOW MUCH, WHAT AN IMAGE MAY POINT AT\n${line()}`)
{
    const ar = documentSources('https://arweave.net/' + 'a'.repeat(43))
    t('an Arweave id is read through our gateways only, the instant one first', ar.urls.length >= 3 && /^https:\/\/[a-z2-7]{52}\.turbo-gateway\.com\//.test(ar.urls[0]) && ar.urls.every(u => /^https:\/\/([a-z2-7]{52}\.)?(turbo-gateway\.com|ar-io\.dev|arweave\.net)\//.test(u)) && ar.host === null)
    const realId = 'bVLEkL1SOPFCzIYi8T_QNnh17VlDp4RylU6YTwCMVRw', realLabel = 'nvjmjef5ki4pcqwmqyrpcp6qgz4hl3kziotyi4uvj2me6aemkuoa'
    t('the sandbox address of a real id is the one the gateways redirect to (measured)', sandboxUrl('https://arweave.net', realId) === `https://${realLabel}.arweave.net/${realId}` && sandboxUrl('https://turbo-gateway.com', realId) === `https://${realLabel}.turbo-gateway.com/${realId}`)
    const real = documentSources('ar://' + realId)
    t('a document is asked for at the sandbox addresses first — instant gateway, ar-io.dev, arweave.net — then at the plain ones', real.urls.length === 6 && real.urls[0] === `https://${realLabel}.turbo-gateway.com/${realId}` && real.urls[1] === `https://${realLabel}.ar-io.dev/${realId}` && real.urls[2] === `https://${realLabel}.arweave.net/${realId}` && real.urls[3] === `https://turbo-gateway.com/${realId}` && real.urls[5] === `https://arweave.net/${realId}`, real.urls[0])
    t('an image is read from the sandbox address of the instant gateway (no redirect — the app\'s reads refuse one)', parseMeta({ image: 'https://arweave.net/' + realId }).image === `https://${realLabel}.turbo-gateway.com/${realId}`)
    t('the IPFS gateways are exactly three: ipfs.io, dweb.link, w3s.link — each under /ipfs/', IPFS_GATEWAYS.join(' ') === 'https://ipfs.io/ipfs/ https://dweb.link/ipfs/ https://w3s.link/ipfs/', IPFS_GATEWAYS.join(' '))
    // the label's alphabet to its last symbol: the one measured id above has no "7" in its label
    const ones = '_'.repeat(42) + '8', zeros = 'A'.repeat(43)   // 32 bytes of 0xff, 32 bytes of zero, as base64url
    t('the sandbox label is lower-case base32 (a–z, 2–7) to its last symbol: 32 bytes of 0xff are fifty-one "7" and a "q", 32 zero bytes fifty-two "a"',
        sandboxUrl('https://arweave.net', ones) === `https://${'7'.repeat(51)}q.arweave.net/${ones}` && sandboxUrl('https://ar-io.dev', zeros) === `https://${'a'.repeat(52)}.ar-io.dev/${zeros}`, sandboxUrl('https://arweave.net', ones).slice(8, 62))
    const foreign = documentSources('https://evil.example/' + 'a'.repeat(43))
    t('the same id under a stranger’s host: read through OUR gateways, the stranger never contacted', foreign.urls.every(u => !u.includes('evil.example')) && foreign.urls.length === ar.urls.length)
    const ipfs = documentSources('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/meta.json')
    t('an IPFS id (ipfs://) goes through the public IPFS gateways', ipfs.urls.length === 5 && ipfs.urls[0] === 'https://ipfs.io/ipfs/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/meta.json')
    const ipfsHttp = documentSources('https://my-pinning.example/ipfs/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG')
    t('an IPFS path under any host: the cid through the public gateways, the host not contacted', ipfsHttp.urls.length === 5 && ipfsHttp.urls.every(u => !u.includes('my-pinning')))
    const V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG', V1 = 'bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'   // one hash in its two spellings
    t('an IPFS id under its own host on a gateway that redirects a path there: a version 0 id rewritten as version 1 in base32, a version 1 id as it stands, the path kept — and no host for an id in another spelling',
        ipfsSubdomainUrl('https://dweb.link', `${V0}/a/meta.json`) === `https://${V1}.ipfs.dweb.link/a/meta.json` && ipfsSubdomainUrl('https://w3s.link', V1) === `https://${V1}.ipfs.w3s.link/`
        && ipfsSubdomainUrl('https://dweb.link', 'Qm123') === null && ipfsSubdomainUrl('https://dweb.link', V1.toUpperCase()) === null && ipfsSubdomainUrl('https://dweb.link', 'z' + V0.slice(1)) === null, String(ipfsSubdomainUrl('https://dweb.link', `${V0}/a/meta.json`)))
    t('…and a document or picture is asked for at the gateway that serves a path first, then at those two hosts, the two paths last',
        ipfsHttp.urls.join(' ') === `https://ipfs.io/ipfs/${V0} https://${V1}.ipfs.dweb.link/ https://${V1}.ipfs.w3s.link/ https://dweb.link/ipfs/${V0} https://w3s.link/ipfs/${V0}`, ipfsHttp.urls.join(' '))
    const own = documentSources('https://token-project.example/meta.json')
    t('any other host is NOT fetched and is named for the page', own.urls.length === 0 && own.host === 'token-project.example')
    t('http, data and javascript URIs are not fetched and name no host', ['http://x.example/a', 'data:application/json,{}', 'javascript:alert(1)', ''].every(u => documentSources(u).urls.length === 0 && documentSources(u).host === null))
    // the capped read
    const body = (bytes: number, headers: Record<string, string> = {}) => new Response(new Uint8Array(bytes).fill(0x61), { status: 200, headers })
    t('a document under the cap is read whole', (await readCapped(body(1000), 2000))?.length === 1000)
    t('a Content-Length over the cap is refused before a byte is read', (await readCapped(body(10, { 'content-length': String(MAX_DOCUMENT_BYTES + 1) }), MAX_DOCUMENT_BYTES)) === null)
    t('a body over the cap without a Content-Length is cut off at the cap and refused', (await readCapped(body(MAX_DOCUMENT_BYTES + 1), MAX_DOCUMENT_BYTES)) === null)
    t('the cap is twice the upload ceiling', MAX_DOCUMENT_BYTES === 2 * 100 * 1024)
    // no host named by a document is loaded: a private one, a public one, a bare IP — all the same
    const hosts = ['localhost', 'printer.local', '127.0.0.1', '169.254.169.254', '[::1]', 'token-project.example', 'cdn.example.com']
    t('an image on ANY plain https host is not loaded — private or public', hosts.every(h => parseMeta({ name: 'X', image: `https://${h}/a.png` }).image === ''), hosts.filter(h => parseMeta({ name: 'X', image: `https://${h}/a.png` }).image !== '').join(','))
    const m = parseMeta({ name: 'X', image: 'https://127.0.0.1/a.png', nippin: { v: 1, banner: 'https://evil.local/b.png' } })
    t('image and banner alike', m.image === '' && m.banner === '')
    const m2 = parseMeta({ name: 'X', image: 'https://user:pw@arweave.net/abc', nippin: { v: 1, banner: 'ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG' } })
    t('credentials in an image URL are refused; an ipfs:// image goes through ipfs.io', m2.image === '' && m2.banner === 'https://ipfs.io/ipfs/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG')
    t('a plain https image on a foreign public host is NOT loaded; an Arweave id on any host is, through our gateway',
        parseMeta({ image: 'https://example.com/pixel.png' }).image === '' && parseMeta({ image: 'https://arweave.net/abc' }).image === ''
        && /^https:\/\/([a-z2-7]{52}\.)?(turbo-gateway\.com|ar-io\.dev|arweave\.net)\/[A-Za-z0-9_-]{43}$/.test(parseMeta({ image: 'https://some.host.example/' + 'c'.repeat(43) }).image))
    // the invisible characters (lib/input.ts)
    const { sanitizeText } = await import('../lib/input.ts')
    t('Hangul fillers, the braille blank, tag characters and U+2028 are stripped', sanitizeText('a\u3164\u115f\u1160\uffa0b\u2800c\u{E0041}\u{E0042}d\u2028e') === 'abcde')
    t('letters of every script, emoji and Hangul syllables stay', sanitizeText('ok 中文 émoji 🚀 한글 Ελληνικά') === 'ok 中文 émoji 🚀 한글 Ελληνικά')
}

{
    // THE LANGUAGE OF THE TEXTS is read off them (`languageOf`): no button asks for it
    const { languageOf, buildMetaJson: build } = await import('../lib/metadata.ts')
    t('a description with a Han character is Chinese, one without is English — wherever the character stands, whatever else is in it',
        languageOf('一只猫', 'Cat') === 'zh' && languageOf('A cat. 猫', 'Cat') === 'zh' && languageOf('A cat on Solana 🚀 — émoji, Ελληνικά, 한글, かな', '猫') === 'en' && languageOf('A cat', '猫') === 'en')
    t('an empty description (or one of blanks) leaves the name to decide, by the same rule; nothing at all is English',
        languageOf('', '猫币') === 'zh' && languageOf('   ', '猫币') === 'zh' && languageOf('', 'Cat') === 'en' && languageOf('', '') === 'en')
    const doc = build({ name: '猫币', symbol: 'MAO', description: '', imageUrl: 'https://arweave.net/' + 'a'.repeat(43), imageType: 'image/webp', category: 'animals', tags: [], language: languageOf('', '猫币'), links: [] })
    t('what the form writes is one of the app\'s two, and it stands in the document', doc.ok && JSON.parse(doc.json).nippin.language === 'zh')
    const { readFileSync } = await import('node:fs')
    const form = readFileSync(new URL('../components/LaunchForm.tsx', import.meta.url), 'utf8'), dict = readFileSync(new URL('../lib/i18n.tsx', import.meta.url), 'utf8')
    t('the build form asks for no language: it has no such button and no such label, the dictionary no such text, and the fields carry what the texts say',
        !/labelLanguage/.test(form) && !/labelLanguage/.test(dict) && !/setLanguage|languageChosen|LANGUAGES/.test(form)
        && /language: languageOf\(descOk\.ok \? descOk\.value : '', nameOk\.ok \? nameOk\.value : ''\),/.test(form) && /\{f\.language\.toUpperCase\(\)\}/.test(form))
}

console.log('\n' + line('='))
console.log(failures === 0 ? 'THE FIELDS HOLD. Nothing unsafe is stored, the document is what the preview shows, and the reader drops what does not fit.' : `${failures} PROBLEM(S).`)
console.log(line('='))
process.exit(failures === 0 ? 0 : 1)
