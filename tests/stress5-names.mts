/**
 * STRESS TEST 5 — name and symbol at the byte limit
 *
 * Metaplex counts BYTES, not characters: 32 for the name, 10 for the
 * symbol. `.slice(0, 32)` counts UTF-16 units.
 * Two consequences, both reproduced here:
 *
 *   accents    31 characters come through but are 36 bytes. The program
 *              refuses — and it does so AFTER the image and the JSON
 *              are already on Arweave for good.
 *   emoji      A cut through the middle of an emoji leaves a lone
 *              surrogate half behind. As UTF-8 that becomes ef bf bd,
 *              the replacement character. The token authority is
 *              Immutable, so it stands there for ever.
 *
 * Three things are therefore checked:
 *   1. nothing goes over the byte limit
 *   2. nothing contains a lone surrogate half
 *   3. whatever was shortened also reports itself as shortened
 *
 *   npm run stress:names
 */
import {
    checkName, checkSymbol, byteLength, truncateToBytes,
    MAX_NAME, MAX_SYMBOL,
} from '../lib/input.ts'

const line = (c = '-', n = 104) => c.repeat(n)

/** Is there a surrogate half anywhere without its partner? */
function loneSurrogate(s: string): boolean {
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i)
        if (c >= 0xD800 && c <= 0xDBFF) {
            const n = s.charCodeAt(i + 1)
            if (!(n >= 0xDC00 && n <= 0xDFFF)) return true
            i++
        } else if (c >= 0xDC00 && c <= 0xDFFF) {
            return true
        }
    }
    return false
}

let failures = 0
const t = (name: string, ok: boolean, note = '') => {
    if (!ok) failures++
    console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name.padEnd(54)}${note}`)
}

type Case = [string, string]

// Two bytes per character, so 18 of them are 36 bytes while being only
// 18 UTF-16 units — the case a plain .slice(0, 32) waves through.
const ACCENTS_36_BYTES = 'é'.repeat(18)

const names: Case[] = [
    ['My Token', 'normal'],
    ['', 'empty'],
    ['   ', 'only spaces'],
    ['A'.repeat(32), '32 ASCII — exactly the limit'],
    ['A'.repeat(33), '33 ASCII — one over'],
    ['A'.repeat(200), 'far over'],
    [ACCENTS_36_BYTES, '18 characters, 36 bytes'],
    ['é'.repeat(32), '32 accented characters = 64 bytes'],
    ['A'.repeat(31) + '🚀', 'emoji exactly on the cutting edge'],
    ['A'.repeat(30) + '🚀', 'emoji two bytes over: left out whole'],
    ['A'.repeat(28) + '🚀', 'emoji that just fits: 32 bytes'],
    ['🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀', 'emoji only, 40 bytes'],
    ['日本語のトークン名です', 'Japanese, 3 bytes per character'],
    ['A\u0000B', 'null byte in the middle'],
    ['A\u202eB', 'RTL override'],
    ['\u0000\u202e\u200b', 'nothing but invisible characters'],
    ['  with spaces outside  ', 'gets trimmed'],
    ['éclair', 'NFC: e + accent becomes é'],
    ['A'.repeat(31) + 'é', 'accented character on the cutting edge'],
]

console.log(line('='))
console.log(`STRESS TEST 5 — NAME (max ${MAX_NAME} bytes) AND SYMBOL (max ${MAX_SYMBOL} bytes)`)
console.log(line('='))
console.log(`\n  ${'input'.padEnd(36)}${'bytes'.padStart(6)}${'->'.padStart(4)}`
    + `${'bytes'.padStart(6)}  ${'shortened'.padEnd(10)}result`)
console.log('  ' + line('-', 102))

for (const [input, what] of names) {
    const before = byteLength(input)
    const r = checkName(input)
    const shown = JSON.stringify(input)
    const short = shown.length > 36 ? shown.slice(0, 33) + '…"' : shown

    if (!r.ok) {
        console.log(`  ${short.padEnd(36)}${String(before).padStart(6)}`
            + `${'->'.padStart(4)}${'-'.padStart(6)}  ${''.padEnd(10)}`
            + `refused: ${r.error}`)
        continue
    }

    const after = byteLength(r.value)
    console.log(`  ${short.padEnd(36)}${String(before).padStart(6)}`
        + `${'->'.padStart(4)}${String(after).padStart(6)}  `
        + `${(r.truncated ? 'yes' : 'no').padEnd(10)}${what}`)

    if (after > MAX_NAME) {
        failures++
        console.log(`  !     OVER THE LIMIT: ${after} bytes`)
    }
    if (loneSurrogate(r.value)) {
        failures++
        console.log(`  !     LONE SURROGATE HALF — would become "�" on the chain`)
    }
    if (r.truncated !== (before > MAX_NAME)) {
        // Only differs when the cleaning itself already shortened things
        // (invisible characters, trimming, NFC). That is not a fault, but
        // it should be visible.
        console.log(`        (note: the length already changed during cleaning)`)
    }
}
{
    const mustRefuse = new Set(['', '   ', '\u0000\u202e\u200b'])
    const wrong = names.filter(([input]) => checkName(input).ok === mustRefuse.has(input)).map(([, what]) => what)
    t('empty, blank and invisible-only names are refused; every other name in the table is accepted', wrong.length === 0, wrong.join(', '))
    t('the limits are Metaplex’s: 32 bytes for the name, 10 for the symbol', MAX_NAME === 32 && MAX_SYMBOL === 10)
    const cut = new Set(['A'.repeat(33), 'A'.repeat(200), ACCENTS_36_BYTES, 'é'.repeat(32), 'A'.repeat(31) + '🚀', 'A'.repeat(30) + '🚀', '🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀', '日本語のトークン名です', 'A'.repeat(31) + 'é'])
    const silent = names.filter(([input]) => { const r = checkName(input); return r.ok && r.truncated !== cut.has(input) }).map(([, what]) => what)
    t('a name cut at the byte limit says it was cut (nine of the table), and no other name does', cut.size === 9 && [...cut].every(c => names.some(([input]) => input === c)) && silent.length === 0, silent.join(', '))
    const fits = checkName('A'.repeat(28) + '🚀')
    t('28 letters and an emoji are exactly 32 bytes: kept whole, not reported as cut', fits.ok && fits.value === 'A'.repeat(28) + '🚀' && !fits.truncated && byteLength(fits.value) === 32)
    // a name typed with a combining accent is stored composed (NFC): one character less, one byte less — and the same name however it was typed
    const typed = checkName('e\u0301clair'), composed = checkName('\u00e9clair')
    t('“e” + combining accent is stored as the one composed letter (NFC): 7 bytes, the same as when typed composed', typed.ok && composed.ok && typed.value === '\u00e9clair' && typed.value === composed.value && byteLength(typed.value) === 7 && !typed.truncated)
}

console.log(`\n\n  SYMBOLS\n  ${line('-', 102)}`)
const symbols: Case[] = [
    ['btc', 'lower case'],
    ['A'.repeat(10), '10 ASCII — exactly the limit'],
    ['A'.repeat(11), 'one over'],
    ['é'.repeat(10), '10 accented characters = 20 bytes'],
    ['🚀TOKEN', 'emoji in front'],
    ['TOKEN🚀🚀', 'emoji at the back, cuts'],
    ['ŉŉŉŉŉ', 'grows when upper-cased'],
    ['', 'empty'],
]
for (const [input, what] of symbols) {
    const before = byteLength(input)
    const r = checkSymbol(input)
    const shown = JSON.stringify(input)
    const short = shown.length > 36 ? shown.slice(0, 33) + '…"' : shown
    if (!r.ok) {
        console.log(`  ${short.padEnd(36)}${String(before).padStart(6)}`
            + `${'->'.padStart(4)}${'-'.padStart(6)}  ${''.padEnd(10)}`
            + `refused: ${r.error}`)
        continue
    }
    const after = byteLength(r.value)
    console.log(`  ${short.padEnd(36)}${String(before).padStart(6)}`
        + `${'->'.padStart(4)}${String(after).padStart(6)}  `
        + `${(r.truncated ? 'yes' : 'no').padEnd(10)}${what} -> ${JSON.stringify(r.value)}`)
    if (after > MAX_SYMBOL) {
        failures++
        console.log(`  !     OVER THE LIMIT: ${after} bytes`)
    }
    if (loneSurrogate(r.value)) {
        failures++
        console.log(`  !     LONE SURROGATE HALF`)
    }
}

t('the empty symbol is refused; every other symbol in the table is accepted', !checkSymbol('').ok && symbols.filter(([input]) => input !== '').every(([input]) => checkSymbol(input).ok))
{
    const becomes: [string, string, boolean][] = [
        ['btc', 'BTC', false], ['A'.repeat(10), 'A'.repeat(10), false], ['A'.repeat(11), 'A'.repeat(10), true], ['é'.repeat(10), 'É'.repeat(5), true],
        ['🚀TOKEN', '🚀TOKEN', false], ['TOKEN🚀🚀', 'TOKEN🚀', true], ['ŉŉŉŉŉ', 'ʼNʼNʼN', true], ['  doge  ', 'DOGE', false],
    ]
    const off = becomes.filter(([input, value, cutOff]) => { const r = checkSymbol(input); return !(r.ok && r.value === value && r.truncated === cutOff) }).map(([input]) => JSON.stringify(input))
    t('every symbol is stored in upper case, cut whole at 10 bytes, and says so when it was cut', off.length === 0, off.join(', '))
}

// --- The counter-test: does the check fail when it is supposed to?
console.log(`\n\n  COUNTER-TEST — a plain slice has to stand out\n  ${line('-', 102)}`)
{
    const plain = (s: string, max: number) => s.slice(0, max)
    const emoji = 'A'.repeat(31) + '🚀'
    const accented = ACCENTS_36_BYTES

    t('a plain slice cuts the emoji apart', loneSurrogate(plain(emoji, MAX_NAME)),
        'detected')
    t('truncateToBytes does not', !loneSurrogate(truncateToBytes(emoji, MAX_NAME)),
        `-> ${JSON.stringify(truncateToBytes(emoji, MAX_NAME))}`)
    t('a plain slice lets 36 bytes through', byteLength(plain(accented, MAX_NAME)) > MAX_NAME,
        `${byteLength(plain(accented, MAX_NAME))} bytes`)
    t('truncateToBytes stays under the limit',
        byteLength(truncateToBytes(accented, MAX_NAME)) <= MAX_NAME,
        `${byteLength(truncateToBytes(accented, MAX_NAME))} bytes`)
    t('truncateToBytes leaves short input unchanged',
        truncateToBytes('My Token', MAX_NAME) === 'My Token')
    t('truncateToBytes at 0 bytes returns empty', truncateToBytes('abc', 0) === '')
}

console.log('\n' + line('='))
console.log(failures === 0
    ? `No name and no symbol goes over the byte limit, `
        + `nothing is cut through the middle of a character.`
    : `${failures} PROBLEM(S).`)
console.log(line('='))
process.exit(failures === 0 ? 0 : 1)
