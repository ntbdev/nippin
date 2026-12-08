/**
 * Runs the tests in this folder, one after another, and stops at the
 * first that fails.
 *
 *   node tests/run.mjs stress1-inputs stress2-curve …      # by name, .mjs or .mts
 *   node tests/run.mjs --all                                # every test in the folder, in the order below
 *
 * Why a launcher at all: the TypeScript tests import the app's `lib/`
 * directly, and a Node from 22.6 to before 23.6 runs them with
 * `--experimental-strip-types`: this launcher hands the flag to the
 * `.mts` files, the `.mjs` tests are started without it — Node 23.6+
 * runs TypeScript without, and a Node before 22.6 knows no such flag:
 * README.md asks for 22.6 or newer. This file works out which Node is
 * running. `stress6-burn` derives PDAs under program ids and needs the
 * four addresses in its environment: always the localnet test ids (the
 * binaries docs/binaries.sha records are built with them). No test is
 * handed the shell's own NEXT_PUBLIC_* or NIPPIN_* variables — but for
 * one: NIPPIN_DIFF_SEED reaches `differential`, so that the line that
 * test prints to repeat a table does repeat it.
 *
 * The launcher also COUNTS. `CHECKS` holds what each file prints when all
 * of it runs, `TEST_FILES` how many files there are; another number is a
 * failure. Nothing here sends anything; three files READ mainnet through the
 * public node (`raydium.test`, one read-only simulation; the live section of
 * `tx-plumbing.test`; `config-readback.test`, one account), and
 * `stress4-image` needs Playwright, which is not a dependency — without it
 * that file prints SKIPPED and counts as passed. `stress6-burn` and
 * `differential` run `cargo test` on the two programs: they need the Rust
 * toolchain and the crates on the machine, write into
 * `burn-program/target`, and FAIL without them — they do not skip.
 */
import { spawn } from 'child_process'
import { existsSync, readdirSync } from 'fs'
import { fileURLToPath } from 'url'

const here = new URL('.', import.meta.url)
const [major, minor] = process.versions.node.split('.').map(Number)
const flags = major > 23 || (major === 23 && minor >= 6) ? [] : ['--experimental-strip-types']

/** The order of `--all` and of `npm run stress`/`npm test`: the cheap and pure ones first, the chain-shaped ones last. */
const ORDER = [
    'stress1-inputs', 'stress2-curve', 'stress3-validation', 'stress5-names', 'stress7-metadata', 'stress6-burn',
    'differential', 'tx-plumbing.test', 'tx-errors.test', 'swap.test', 'raydium.test', 'arweave-paid.test', 'app-security.test', 'app-stall.test', 'app-money.test', 'app-transactions.test', 'app-pins.test', 'endpoints.test', 'app-surface.test', 'catalog.test', 'config-readback.test', 'stress4-image',
    'scripts-fake-rpc.test',   // the launch scripts against the fake RPC, about twelve minutes, last because it spawns some four hundred and fifty processes
]
/** How many test files the folder holds. `--all` fails when the list above or the folder holds another number. */
const TEST_FILES = 23

/**
 * What each file prints when ALL of it runs.
 *   ok     the number of its "  OK  " lines
 *   says   a closing sentence that carries the file's own count (the files that print rows, not OK lines)
 *   skips  the parts that may be left out for a reason that is not the code, each with the number of OK lines it holds
 *          and the line the file prints when it leaves the part out: no network (the three live sections, which run whole
 *          or not at all — tests/fixtures/live.mjs), no test-id binary, no `zip`, no Playwright
 * A change to a test changes its number here, in the same edit.
 */
const CHECKS = {
    'stress1-inputs': { says: ['No crash, no silent wrong result. 50 inputs checked, 11 texts.'] },
    'stress2-curve': { ok: 15 },
    'stress3-validation': { says: ['Our real values: accepted', 'The SOL config of scripts/build.mjs: accepted', 'The USDC config of scripts/build.mjs: accepted', '39 attacks: 31 refused by a sentence about the value, 7 stopped by a crash of the SDK\'s arithmetic (nothing is built — but no validation said why), 1 through.', '4 rows name the sentence they must be refused with: 0 refused for another reason.'] },
    'stress5-names': { ok: 13 },
    'stress7-metadata': { ok: 133 },
    'stress6-burn': { ok: 348 },
    'differential': { ok: 1, says: ['3002 random cases compared: 1501 of the fixed table (20 histories, 20 burn sequences: 194 accepted, 606 refused)', ', 0 differ'] },
    'tx-plumbing.test': { ok: 222, skips: [[3, 'skip  the live simulation'], [3, 'skipped (TX_LIVE=0)']] },
    'tx-errors.test': { ok: 60 },
    'swap.test': { ok: 130 },
    'raydium.test': { ok: 37, skips: [[5, 'skip  the live pool and its simulation']] },
    'arweave-paid.test': { ok: 61 },
    'app-security.test': { ok: 118 },
    'app-stall.test': { ok: 34 },
    'app-money.test': { ok: 105 },
    'app-transactions.test': { ok: 223 },
    'app-pins.test': { ok: 41 },
    'endpoints.test': { ok: 154 },
    'app-surface.test': { ok: 185 },
    'catalog.test': { ok: 102 },
    'config-readback.test': { ok: 84, skips: [[4, 'skip  the test against a real mainnet config']] },
    'stress4-image': { says: ['Every image does what is written for it: 9 land under the limit, 7 are rejected by name.'], skips: [['all', 'STRESS TEST 4 — IMAGE SHRINKING: SKIPPED']] },
    'scripts-fake-rpc.test': { ok: 468, skips: [[9, 'no test-id binary in burn-program/target/deploy: verify-binary not driven'], [2, 'verify-binary\'s keypair sentences not driven'], [12, 'no `zip` on this machine']] },
}
const ENV = {
    'stress6-burn': {
        NEXT_PUBLIC_BURN_PROGRAM: '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z',
        NEXT_PUBLIC_REGISTRY_PROGRAM: 'AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg',
        NEXT_PUBLIC_CONFIG_SOL: '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo',
        NEXT_PUBLIC_CONFIG_USDC: '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7',
    },
    // the one variable of the shell that is handed on: the seed the differential printed, to repeat its table
    'differential': process.env.NIPPIN_DIFF_SEED ? { NIPPIN_DIFF_SEED: process.env.NIPPIN_DIFF_SEED } : {},
}
/** The shell's environment without the app's and the scripts' own variables: a test sets what it needs itself. */
const SHELL = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NEXT_PUBLIC_|NIPPIN_)/.test(k)))

const args = process.argv.slice(2)
const all = args.includes('--all')
const names = all ? ORDER : args.filter(a => !a.startsWith('--'))
if (!names.length) { console.error('usage: node tests/run.mjs <name…> | --all   (names: ' + ORDER.join(', ') + ')'); process.exit(2) }

const fileOf = (name) => {
    const base = name.replace(/\.m[jt]s$/, '')
    for (const ext of ['.mts', '.mjs']) {
        const u = new URL(`./${base}${ext}`, here)
        if (existsSync(u)) return { base, path: fileURLToPath(u), ts: ext === '.mts' }
    }
    return null
}
const known = readdirSync(here).filter(f => /\.m[jt]s$/.test(f) && f !== 'run.mjs').map(f => f.replace(/\.m[jt]s$/, ''))
if (all) {
    // the list, the folder and the figure are one set of files — or nothing is run
    const unlisted = known.filter(f => !ORDER.includes(f)), gone = ORDER.filter(f => !known.includes(f)), uncounted = ORDER.filter(f => !CHECKS[f])
    if (names.length !== TEST_FILES || known.length !== TEST_FILES || unlisted.length || gone.length || uncounted.length || new Set(ORDER).size !== ORDER.length) {
        console.error(`tests/run.mjs: ${TEST_FILES} test files are expected; the list names ${names.length}, the folder holds ${known.length}.`
            + (unlisted.length ? ` Not in the list: ${unlisted.join(', ')}.` : '') + (gone.length ? ` In the list, not in the folder: ${gone.join(', ')}.` : '') + (uncounted.length ? ` Without a number of checks: ${uncounted.join(', ')}.` : ''))
        process.exit(1)
    }
}

/** Runs one file, its output passed through as it comes, and returns its exit code with what it printed. */
const runFile = (t) => new Promise((resolve) => {
    // every test runs with the project root as its working directory: stress6 and differential spawn `cargo test` with a
    // manifest path relative to it
    const child = spawn(process.execPath, [...(t.ts ? flags : []), t.path], {
        stdio: ['inherit', 'pipe', 'inherit'], cwd: fileURLToPath(new URL('..', here)),
        env: { ...SHELL, NODE_NO_WARNINGS: '1', ...(ENV[t.base] ?? {}) },
    })
    let out = ''
    child.stdout.on('data', (d) => { out += d; process.stdout.write(d) })
    child.on('error', (e) => resolve({ error: e, status: null, out }))
    child.on('close', (status, signal) => resolve({ status: signal ? 1 : status, out }))
})

/** What this run left out for a reason that is not the code, as each file said it — summed up in the run's last lines. */
const leftOut = []
/** The file's output against its entry in CHECKS: null when it is what the entry says, else the sentence of what differs. */
function miscount(base, out) {
    const want = CHECKS[base]
    if (!want) return `no number of checks is written for ${base} (tests/run.mjs, CHECKS)`
    const left = (want.skips ?? []).filter(([, said]) => out.includes(said))
    for (const [n, said] of left) leftOut.push({ base, n, said })
    if (left.some(([n]) => n === 'all')) return null
    for (const sentence of want.says ?? []) if (!out.includes(sentence)) return `${base} did not print "${sentence}" (tests/run.mjs, CHECKS)`
    if (want.ok === undefined) return null
    const printed = (out.match(/^\s+OK\s/gm) ?? []).length, expected = want.ok - left.reduce((sum, [n]) => sum + n, 0)
    if (printed !== expected) return `${base} printed ${printed} checks, ${expected} are expected${left.length ? ` (${want.ok} less the ${left.reduce((sum, [n]) => sum + n, 0)} of ${left.length} part(s) left out)` : ''} — a part of the file did not run, or its number in tests/run.mjs (CHECKS) was not changed with it`
    if (left.length) console.log(`    (${printed} of ${want.ok} checks: ${left.map(([n, said]) => `${n} left out — ${said}`).join('; ')})`)
    return null
}

for (const name of names) {
    const t = fileOf(name)
    if (!t) { console.error(`no test called "${name}" in tests/ — there are: ${known.join(', ')}`); process.exit(2) }
    console.log(`\n>>> ${t.base}`)
    const r = await runFile(t)
    if (r.error) { console.error(`${t.base} could not be started: ${r.error.message}`); process.exit(1) }
    if (r.status !== 0) { console.error(`\n${t.base} FAILED (exit ${r.status}).`); process.exit(r.status ?? 1) }
    const wrong = miscount(t.base, r.out)
    if (wrong) { console.error(`\n${t.base} FAILED: ${wrong}.`); process.exit(1) }
}
console.log(`\n${names.length} test file(s) passed.`)
if (leftOut.length) {
    const n = leftOut.reduce((sum, l) => sum + (l.n === 'all' ? 0 : l.n), 0), whole = leftOut.filter(l => l.n === 'all').length
    console.log(`LEFT OUT of this run for a reason that is not the code — ${n} check(s)${whole ? ` and ${whole} whole file(s)` : ''}:`)
    for (const l of leftOut) console.log(`    ${l.base}: ${l.n === 'all' ? 'the whole file' : `${l.n} check(s)`} — ${l.said}`)
} else console.log('nothing was left out: every check of every file named ran.')
