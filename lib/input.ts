/**
 * Validation of the text fields on launch — name and symbol.
 *
 * The picture is no URL field: the creator uploads a file and it goes to
 * Arweave (no internal IP addresses as tracking pixels, no credentials
 * inside a URL, no http instead of https). The links a launch may carry
 * — the website, the three extra links — are checked in lib/metadata.ts
 * (`checkLink`).
 *
 * Invisible characters are stripped: a null byte would end up in the
 * JSON as \u0000, an RTL override would pass through untouched — to
 * Arweave and from there, immutably, into the token.
 *
 * The length limits are BYTE limits. Metaplex allows 32 bytes of name,
 * 10 bytes of symbol, 200 bytes of URI; `.slice(0, 32)` counts UTF-16
 * units: a name with accented or non-ASCII characters would pass
 * validation and be rejected on chain, and a truncated emoji would be
 * left behind as a replacement character. See truncateToBytes and
 * MAX_NAME below.
 */
/**
 * Control characters, direction overrides and invisible characters —
 * with the Hangul fillers (U+115F, U+1160, U+3164, U+FFA0: blank
 * glyphs that pass as letters), the braille blank (U+2800), the
 * Mongolian vowel separator (U+180E), the block of the tag characters
 * (U+E0000–U+E0FFF, drawn as nothing in all its places: an invisible
 * second text), the interlinear annotation marks (U+FFF9–U+FFFB) and
 * U+2028/U+2029.
 *
 * Stripped as well: U+061C (a name that ends in it draws the ticker
 * beside it reversed), the combining grapheme joiner (U+034F), two
 * Khmer and four Mongolian marks that draw nothing (U+17B4/5, U+180B–D,
 * U+180F), the rest of U+2060–U+206F, the variation selectors
 * U+FE00–U+FE0E (those of U+E0100–U+E01EF lie in the block above),
 * U+FFF0–U+FFFC, and the format characters of three scripts that have
 * no text here (U+1D173–A, U+13430–F, U+1BCA0–3), and two characters
 * whose glyph is blank: the null notehead of musical notation (U+1D159)
 * and the Khitan filler (U+16FE4). Two names that read the same do not
 * differ by one of them. The emoji selector U+FE0F is not in the list:
 * ONE stays behind a pictograph and before a keycap (a red heart stays
 * red), and it goes anywhere else — a run of them too. And a letter
 * keeps four accents at most — fifteen on one letter draw over the row
 * above; no writing system stacks five.
 */
const INVISIBLE =
    /[\u0000-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0E\uFEFF\uFFA0\uFFF0-\uFFFC]|[\uDB40-\uDB43][\uDC00-\uDFFF]|\uD834[\uDD59\uDD73-\uDD7A]|\uD80D[\uDC30-\uDC3F]|\uD82F[\uDCA0-\uDCA3]|\uD81B\uDFE4/g

/**
 * Strips everything invisible. Does NOT truncate — that is
 * truncateToBytes, and it runs only after every other transformation.
 *
 * No HTML escaping: the text goes into a JSON document and onto the page
 * as a text node, and in neither is a pair of angle brackets more than
 * two characters. The dangerous characters are the ones you cannot see.
 */
export function sanitizeText(input: unknown): string {
    return String(input ?? '')
        .replace(INVISIBLE, '')
        .replace(SELECTOR, (_all: string, before: string | undefined, keycap: string | undefined) => (before ?? '') + ((before && PICTOGRAPH.test(before)) || keycap ? '\uFE0F' : '') + (keycap ?? ''))
        .normalize('NFD').replace(PILE, '$1')
        .normalize('NFC')
        .trim()
}
/** A run of U+FE0F with the character before it and a keycap after it, when there is one: of a run ONE is kept, where one may stand. */
const SELECTOR = /([^\uFE0F])?\uFE0F+(\u20E3)?/gsu
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u
/** Five or more combining marks in a row: the first four are kept. */
const PILE = /(\p{M}{4})\p{M}+/gu

const enc = new TextEncoder()

/** Length in UTF-8 bytes. That is what the program counts. */
export const byteLength = (s: string): number => enc.encode(s).length

/**
 * Truncates to at most maxBytes UTF-8 bytes without cutting a character
 * in half.
 *
 * `for (const ch of s)` iterates over code points, not over UTF-16
 * units. That is the whole point: `.slice(0, 32)` cuts an emoji at
 * position 32 straight down the middle and leaves a lone surrogate half
 * behind. Encoded to UTF-8 that becomes ef bf bd, the replacement
 * character — permanently, because the token authority is immutable.
 */
export function truncateToBytes(s: string, maxBytes: number): string {
    if (byteLength(s) <= maxBytes) return s
    let out = '', bytes = 0
    for (const ch of s) {
        const n = enc.encode(ch).length
        if (bytes + n > maxBytes) break
        out += ch
        bytes += n
    }
    // Truncating may have left a trailing space.
    return out.trim()
}

/**
 * Limits of the Metaplex token metadata program. BYTES, not characters:
 *
 *   a 31-character name with five accented letters (é, ñ, ø …)
 *        31 characters (passed)  ->  36 bytes (program rejects)
 *   a 10-letter symbol of accented letters only ("ÉÈÀÇÑØÅÆŒÎ")
 *        10 characters (passed)  ->  20 bytes (program rejects)
 *
 * The program rejects such a name only AFTER the image and the JSON are
 * on Arweave for good. So this truncates instead of letting it through —
 * and reports that it truncated.
 */
export const MAX_NAME = 32
export const MAX_SYMBOL = 10

type NameResult =
    | { ok: true; value: string; truncated: boolean }
    | { ok: false; error: string }

export function checkName(input: unknown): NameResult {
    const raw = sanitizeText(input)
    const n = truncateToBytes(raw, MAX_NAME)
    if (n === '') return { ok: false, error: 'nameEmpty' }
    return { ok: true, value: n, truncated: n !== raw }
}

export function checkSymbol(input: unknown): NameResult {
    // Upper-case first, then truncate. Upper-casing can change the byte
    // length — 'ŉ' becomes 'ʼN' and grows from two bytes to three.
    // Truncating first and upper-casing afterwards blows the limit again.
    const raw = sanitizeText(input).toUpperCase()
    const s = truncateToBytes(raw, MAX_SYMBOL)
    if (s === '') return { ok: false, error: 'symbolEmpty' }
    return { ok: true, value: s, truncated: s !== raw }
}
