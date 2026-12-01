/**
 * STRESS TEST 1 — inputs
 *
 * Sends 50 hostile and absurd inputs through the amount parser
 * (43 on the buy path, 7 on the sell path).
 * None may crash, and none may quietly produce a different number from
 * the one that was entered.
 *
 * The expected raw amounts are in the table. A "!" at the start of a line
 * means: the parser returns something other than expected.
 *
 *   npm run stress
 */
import { parseAmount, MAX_SOL, MAX_TOKEN } from '../lib/amount.ts'

type Case = [string, string, string | null]

const cases: Case[] = [
    ['1', 'normal', '1000000000'],
    ['0.1', 'dot', '100000000'],
    ['0,1', 'comma as the decimal separator', '100000000'],
    ['', 'empty', null],
    [' ', 'only a space', null],
    ['abc', 'letters', null],
    ['0', 'zero', null],
    ['-1', 'negative', null],
    ['-0.5', 'negative with a fraction', null],
    ['0.0000000001', 'below one lamport', null],
    ['0.000000001', 'exactly one lamport', '1'],
    ['0.0000000005', 'half a lamport', null],
    ['1e9', 'exponential notation', null],
    ['1e-9', 'negative exponent', null],
    ['Infinity', 'infinity', null],
    ['-Infinity', 'minus infinity', null],
    ['NaN', 'NaN', null],
    ['1.5.5', 'two dots', null],
    ['1,5,5', 'two commas', null],
    ['  2  ', 'with spaces', '2000000000'],
    ['+3', 'with a plus', '3000000000'],
    ['0x10', 'HEX', null],
    ['0b11', 'binary', null],
    ['0o17', 'octal', null],
    ['1_000', 'underscore', null],
    ['9007199254740993', 'above 2^53', null],
    ['10000000', 'ten million SOL', null],
    ['1000000', 'one million SOL', null],
    ['100000', 'one hundred thousand SOL (upper limit)', '100000000000000'],
    ['100001', 'one SOL above the upper limit', null],
    ['1000000000', 'one billion', null],
    ['1'.repeat(30), 'thirty ones', null],
    ['0.123456789123456789', 'too many decimals', '123456789'],
    ['٣', 'Arabic digit three', null],
    ['³', 'superscript three', null],
    ['1/2', 'fraction slash', null],
    ['00001', 'leading zeros', '1000000000'],
    ['.5', 'no integer part', '500000000'],
    [',5', 'comma without an integer part', '500000000'],
    ['5.', 'dot at the end', '5000000000'],
    ['000.000', 'only zeros', null],
    // Written as an escape on purpose: a literal zero-width space here is
    // invisible in every editor, and an invisible test case is one that
    // gets deleted by accident.
    ['1\u200b', 'invisible character appended', null],
    ['١٢٣', 'Arabic-Indic digits', null],
]

const line = (c = '-', n = 106) => c.repeat(n)
console.log(line('='))
console.log(`STRESS TEST 1 — AMOUNT PARSER, SOL (9 decimals, max ${MAX_SOL.toLocaleString('en-US')})`)
console.log(line('='))
console.log(`\n  ${'input'.padEnd(24)}${'ok'.padEnd(6)}${'raw amount'.padEnd(19)}${'expected'.padEnd(19)}message / note`)
console.log('  ' + line('-', 104))

let crashes = 0, wrong = 0
for (const [input, what, expected] of cases) {
    let r: ReturnType<typeof parseAmount>
    try { r = parseAmount(input, 9, MAX_SOL) }
    catch (err: unknown) {
        crashes++
        const m = err instanceof Error ? err.message : String(err)
        console.log(`  ! ${JSON.stringify(input).slice(0, 21).padEnd(22)}CRASH  ${m.slice(0, 56)}`)
        continue
    }
    const raw = JSON.stringify(input)
    const shown = raw.length > 22 ? raw.slice(0, 21) + '"' : raw
    const actual = r.ok ? r.raw.toString() : null
    const matches = String(actual) === String(expected)
    if (!matches) wrong++
    console.log(`  ${(matches ? '' : '! ') + shown.padEnd(matches ? 24 : 22)}`
        + (r.ok ? 'yes' : 'no').padEnd(6)
        + String(actual ?? '-').padEnd(19)
        + String(expected ?? '-').padEnd(19)
        + (r.ok
            ? (r.truncated ? `truncated -> ${r.text}` : what)
            : r.error.slice(0, 50)))
}

console.log(`\n  Crashes: ${crashes}   wrong results: ${wrong}`)

console.log('\n' + line('='))
console.log(`SELL PATH — TOKEN (6 decimals, max ${MAX_TOKEN.toLocaleString('en-US')})`)
console.log(line('='))
let crashes2 = 0
const tok: [string, string | null][] = [
    ['1', '1000000'],
    ['1000000000', '1000000000000000'],
    ['10000000000', null],
    ['1e15', null],
    ['999999999999', null],
    ['0.0000001', null],
    ['0.000001', '1'],
]
for (const [input, expected] of tok) {
    try {
        const r = parseAmount(input, 6, MAX_TOKEN)
        const actual = r.ok ? r.raw.toString() : null
        const matches = String(actual) === String(expected)
        if (!matches) crashes2++
        console.log(`  ${(matches ? '  ' : '! ') + input.padEnd(18)}`
            + (r.ok ? `ok    ${actual}` : `no    ${r.error.slice(0, 52)}`))
    } catch (err: unknown) {
        crashes2++
        console.log(`  ! ${input.padEnd(18)}CRASH ${err instanceof Error ? err.message : String(err)}`)
    }
}

console.log('\n' + line('='))
console.log('WHAT THE BOX SAYS WILL BE USED (the text and the "cut off" flag)')
console.log(line('='))
let wrong3 = 0
const said: [string, number, string, boolean][] = [
    ['1', 9, '1', false],
    ['0.1', 9, '0.1', false],
    ['00001', 9, '1', false],
    [',5', 9, '0.5', false],
    ['5.', 9, '5', false],
    ['0.123456789', 9, '0.123456789', false],
    ['0.123456789123456789', 9, '0.123456789', true],
    ['0.1234567890', 9, '0.123456789', true],        // a tenth digit that is a zero is still a digit too many
    ['1.2345678', 6, '1.234567', true],
    ['1.2300009', 6, '1.23', true],                  // the digits that remain are zeros: the text is what is used, not what was typed
    ['1.230000', 6, '1.23', false],
]
for (const [input, decimals, text, truncated] of said) {
    const r = parseAmount(input, decimals, decimals === 9 ? MAX_SOL : MAX_TOKEN)
    const matches = r.ok && r.text === text && r.truncated === truncated
    if (!matches) wrong3++
    console.log(`  ${(matches ? '  ' : '! ') + JSON.stringify(input).padEnd(26)}${String(decimals).padEnd(4)}`
        + (r.ok ? `"${r.text}"${r.truncated ? ', cut off' : ''}` : `refused: ${r.error}`).padEnd(30) + `expected "${text}"${truncated ? ', cut off' : ''}`)
}

console.log('\n' + line('='))
const total = crashes + wrong + crashes2 + wrong3
console.log(total === 0
    ? `No crash, no silent wrong result. ${cases.length + tok.length} inputs checked, ${said.length} texts.`
    : `${total} PROBLEM(S).`)
console.log(line('='))
process.exit(total === 0 ? 0 : 1)
