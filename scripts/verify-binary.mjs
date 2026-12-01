/**
 * Does the compiled program contain the addresses you think it does?
 *
 * Every address this program is pinned to is a 32-byte constant baked
 * into the binary at compile time: the literals of the source, and the
 * ones an SBF build takes from its environment. A stale build, or one
 * made with other variables, carries other addresses, and nothing on
 * chain would look wrong afterwards.
 *
 * So this reads the .so and looks for the raw bytes.
 *
 * WHAT IT CAN AND CANNOT SEE. A constant the code passes BY REFERENCE —
 * to `find_program_address`, say — is laid out in .rodata as thirty-two
 * contiguous bytes, and those can be found. A constant used only in a
 * comparison or built into an `Instruction` is materialised by the
 * compiler as 32-bit immediates inside instructions, with opcode bytes
 * in between, and cannot be found contiguously. Measured on the
 * build: six of the seventeen are of the second kind (PUMP_AMM_PROGRAM,
 * DBC_PROGRAM, the two configs and the two Raydium vaults). All eight of
 * each one's 4-byte words are present, which at a 401 KB binary has a chance
 * of about 1e-32 of being coincidence — they are in there, just not in one
 * piece.
 *
 * WHAT IT CANNOT TELL: WHICH constant holds which address. An address is looked for anywhere in the
 * file, so a build with two pinned addresses SWAPPED — the two configs — passes here (reproduced). Two
 * names carrying ONE address are refused; a swap is caught by reading the configs back under the names
 * the build uses, before the build: node scripts/create-configs.mjs --cluster mainnet --readback
 * $NIPPIN_CONFIG_SOL $NIPPIN_CONFIG_USDC (the readback fails on the quote mint — launch checklist, step
 * 4).
 *
 * So it REFUSES only over the ones that must be contiguous, and reports
 * the rest.
 *
 * Run it on the exact file you are about to deploy:
 *   node scripts/verify-binary.mjs burn-program/target/deploy/nippin_burn.so
 */
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import bs58 from 'bs58'

/**
 * Two programs, and some addresses come from the ENVIRONMENT at compile
 * time (`Pubkey::from_str_const(env!("…"))` under
 * `#[cfg(target_os = "solana")]`: the configs, the DAMM migration
 * config, the fee wallet in the money program, the money program's id
 * in the registry). For those the expected value is the variable's
 * value in THIS shell — the same the build was given — and the script
 * refuses to run without it: a verification that guesses the
 * expectation verifies nothing.
 *
 *   NIPPIN_CONFIG_SOL=… NIPPIN_CONFIG_USDC=… NIPPIN_DAMM_MIGRATION_CONFIG=… NIPPIN_APP_FEE_WALLET=… node scripts/verify-binary.mjs burn-program/target/deploy/nippin_burn.so
 *   NIPPIN_CONFIG_SOL=… NIPPIN_CONFIG_USDC=… NIPPIN_DAMM_MIGRATION_CONFIG=… NIPPIN_BURN_PROGRAM=… node scripts/verify-binary.mjs burn-program/target/deploy/nippin_registry.so
 */
const ROOT = new URL('..', import.meta.url)   // the project root: this file lives in scripts/
import { checkArgs, readKeypair } from './args.mjs'
const argv = process.argv.slice(2)
checkArgs(argv, { usage: 'usage: node scripts/verify-binary.mjs [<file.so>] [--program-keypair <file>]', values: { '--program-keypair': 1 }, positional: 1 })
const optValue = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
const optValues = new Set([optValue('--program-keypair')].filter(Boolean))
const path = argv.find(a => !a.startsWith('--') && !optValues.has(a)) ?? fileURLToPath(new URL('burn-program/target/deploy/nippin_burn.so', ROOT))
// --program-keypair <file>: the deploy goes to the keypair's address; Anchor rejects
// every call when declare_id! names another one. The file is read for its public key
// only, and declare_id! must equal it — a test id, a typo or the other program's
// keypair all fail here instead of after the deploy.
const programKeypairPath = optValue('--program-keypair')
let so
try { so = readFileSync(path) } catch (e) {
    console.log(e?.code === 'ENOENT' ? `STOPPED: no file at ${path} — give the path of the .so to check (without one: burn-program/target/deploy/nippin_burn.so).`
        : `STOPPED: ${path} could not be read (${e?.code ?? 'the read failed'}) — give the path of the .so to check.`)
    process.exit(1)
}
const isRegistry = /registry/.test(path.split('/').pop())
const srcPath = fileURLToPath(new URL(isRegistry ? 'burn-program/programs/nippin-registry/src/lib.rs' : 'burn-program/programs/nippin-burn/src/lib.rs', ROOT))

/**
 * What must be in there. Taken from the source, not from memory: the
 * list is read out of lib.rs so the two cannot drift apart. Each `pub
 * const X: Pubkey = …` line is read WITH the cfg attribute above it:
 *   - `pubkey!("…")` with no cfg → the literal is expected;
 *   - `from_str_const(env!("NAME"))` under `target_os = "solana"` → the
 *     environment's NAME is expected (an SBF build took it from there);
 *   - any `pubkey!` under `not(target_os = "solana")` → the host arm, not
 *     in an SBF binary, skipped.
 */
const src = readFileSync(srcPath, 'utf8')
const pinned = []
const envMissing = []
const lines = src.split('\n')
for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^pub const (\w+): Pubkey = (?:pubkey!\("([1-9A-HJ-NP-Za-km-z]+)"\)|Pubkey::from_str_const\(env!\("(\w+)"\)\))/)
    if (!m) continue
    const [, name, literal, envName] = m
    const cfg = (lines[i - 1] ?? '').trim()
    if (/^#\[cfg\(not\(target_os = "solana"\)\)\]$/.test(cfg)) continue
    if (literal) { pinned.push([name, literal]); continue }
    if (!/^#\[cfg\(target_os = "solana"\)\]$/.test(cfg)) continue   // an env!() outside the SBF arm would be a host build's
    const v = process.env[envName]
    if (!v) { envMissing.push(`${name} ← $${envName}`); continue }
    pinned.push([`${name} ($${envName})`, v])
}
const declaredId = (src.match(/declare_id!\("([1-9A-HJ-NP-Za-km-z]+)"\)/) ?? [])[1]
if (declaredId) pinned.push(['declare_id!', declaredId])
const line = (c = '-', n = 78) => c.repeat(n)
let missing = 0

console.log(line('='))
console.log('WHAT IS ACTUALLY IN THE BINARY')
console.log(line('='))
console.log(`  file   ${path}   (${isRegistry ? 'registry' : 'burn'} program; source ${srcPath})`)
console.log(`  size   ${so.length} bytes`)
console.log(`  pinned addresses declared in the source: ${pinned.length}`)
if (envMissing.length) {
    console.log()
    for (const e of envMissing) console.log(`  NO ENV  ${e}`)
    console.log('\nREFUSED: the addresses above come from the environment at compile time and this')
    console.log('shell does not carry them. Run with the same variables the build was given.')
    process.exit(2)
}
console.log()

/**
 * The ones that MUST be contiguous, because the code passes them by
 * reference: the mint, the pool, the mints and token programs the
 * derivations use, and the program's own id.
 */
const MUST_BE_CONTIGUOUS = new Set(isRegistry
    // the registry passes its burn-program id to a derivation; its mints and token programs are only compared
    ? ['BURN_PROGRAM ($NIPPIN_BURN_PROGRAM)', 'declare_id!']
    : [
        'NIPPIN_MINT', 'PUMP_POOL',
        'WSOL_MINT', 'USDC_MINT', 'ATA_PROGRAM',
        'NIPPIN_TOKEN_PROGRAM', 'WSOL_TOKEN_PROGRAM',
        'declare_id!',
    ])
// The env-pinned addresses are compared (`config.key() == CONFIG_SOL`), so the
// compiler may inline them; 8/8 words is accepted for them as for the others.

let inlined = 0
{
    const seen = new Map()
    for (const [name, addr] of pinned) {
        if (seen.has(addr)) { console.log(`  SAME  ${name} and ${seen.get(addr)} carry ONE address (${addr.slice(0, 12)}…) — two different pins cannot: check the environment`); missing++ }
        else seen.set(addr, name)
    }
}
for (const [name, addr] of pinned) {
    let raw
    try {
        raw = Buffer.from(bs58.decode(addr))
    } catch {
        console.log(`  BAD   ${name.padEnd(26)} ${addr} is not base58`)
        missing++
        continue
    }
    if (raw.length !== 32) {
        console.log(`  BAD   ${name.padEnd(26)} decodes to ${raw.length} bytes, not 32`)
        missing++
        continue
    }
    const at = so.indexOf(raw)
    if (at >= 0) {
        console.log(`  ok    ${name.padEnd(26)} ${addr.slice(0, 12)}…  at 0x${at.toString(16)}`)
        continue
    }
    // Not contiguous. For a constant that must be, that is a failure.
    // For the rest, check the 4-byte words so the report says something
    // rather than shrugging.
    let words = 0
    for (let i = 0; i < 8; i++) {
        if (so.indexOf(raw.subarray(i * 4, i * 4 + 4)) >= 0) words++
    }
    if (MUST_BE_CONTIGUOUS.has(name)) {
        console.log(`  MISSING  ${name.padEnd(23)} ${addr}`)
        console.log(`           not contiguous, and this one has to be.`)
        missing++
    } else {
        console.log(`  inline ${name.padEnd(25)} ${addr.slice(0, 12)}…  `
            + `${words}/8 words present, as immediates`)
        if (words < 8) {
            console.log(`           fewer than 8 words — look at this one by hand.`)
            missing++
        }
        inlined++
    }
}

// And the other way round: an address that must NOT be in a mainnet
// binary. The test program id is the one this repository carries while
// nothing is deployed, and shipping it would mean the program rejects
// every call it ever receives.
console.log()
const TEST_IDS = ['8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z', 'AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg']
if (TEST_IDS.includes(declaredId)) {
    console.log(`  NOTE  this binary carries the TEST program id.`)
    console.log(`        Fine for a validator, never for mainnet.`)
}
const binaryFailed = missing

let keypairFailed = null
if (programKeypairPath) {
    let kpPub = null
    try {
        const { Keypair } = await import('@solana/web3.js')
        kpPub = readKeypair(Keypair, programKeypairPath).publicKey.toBase58()
    } catch (e) {
        console.log(`  BAD   --program-keypair ${programKeypairPath}: ${e.message}`)
        missing++; keypairFailed = 'unreadable'
    }
    if (kpPub) {
        const same = kpPub === declaredId
        console.log(`  ${same ? 'ok      ' : 'MISMATCH'} declare_id! ${declaredId} ${same ? '==' : '!='} the program keypair ${kpPub}`)
        if (!same) { console.log('           deployed under that keypair, the program would reject every call (Anchor checks declare_id!).'); missing++; keypairFailed = 'another' }
    }
}

const envPairs = isRegistry
    ? [['NIPPIN_BURN_PROGRAM', 'NEXT_PUBLIC_BURN_PROGRAM', 'the registry would derive the claimer PDA of a program the app does not call']]
    : [['NIPPIN_CONFIG_SOL', 'NEXT_PUBLIC_CONFIG_SOL', 'every claim of a SOL pool and every rebate would be refused (UnknownConfig / NoTrade), the light green'],
       ['NIPPIN_CONFIG_USDC', 'NEXT_PUBLIC_CONFIG_USDC', 'the same for the USDC config']]
const shellPublic = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^NEXT_PUBLIC_/.test(k)))
const fileValues = {}
{
    const { loadEnvConfig } = (await import('@next/env')).default
    for (const k of Object.keys(shellPublic)) delete process.env[k]
    const { loadedEnvFiles } = loadEnvConfig(process.env.NIPPIN_ENV_DIR ?? fileURLToPath(ROOT), false, { info: () => {}, error: () => {} })
    for (const f of [...loadedEnvFiles].reverse()) for (const [k, v] of Object.entries(f.env ?? {})) fileValues[k] = v   // .env.local last, as Next ranks it
    Object.assign(process.env, shellPublic)
    for (const f of loadedEnvFiles) { const seen = new Map(); for (const l of f.contents.split('\n')) { const m = l.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*(?:=|:\s)/); if (!m) continue; if (seen.has(m[1])) { console.log(`  REFUSED  ${f.path} sets ${m[1]} twice — next build would take the last line and an older reader the first; keep one line`); missing++ } seen.set(m[1], 1) } }
}
const source = (k) => k in shellPublic ? 'FROM THE SHELL' : `from the env file${process.env.NIPPIN_ENV_DIR ? ` in ${process.env.NIPPIN_ENV_DIR} (NIPPIN_ENV_DIR is set in this shell — only the gate's test sets it)` : ''}`
const shellVsFile = (k) => { if (k in shellPublic && (fileValues[k] ?? '') !== process.env[k]) { console.log(`  MISMATCH ${k} is ${process.env[k] || '(empty)'} in the shell and ${fileValues[k] === undefined ? 'ABSENT' : fileValues[k] || 'EMPTY'} in .env.local — the shell wins here and in next build; step 11 runs from a clean shell and would compile the FILE's value, which was NOT compared`); missing++ } }
{
    const appValue = (k) => process.env[k] || null   // the shell, or .env.local as Next's parser loaded it above
    for (const [buildVar, appVar, consequence] of envPairs) {
        const want = process.env[buildVar], have = appValue(appVar)
        if (want && have && want !== have) { console.log(`  MISMATCH ${buildVar} ${want} (the program pins it) != ${appVar} ${have} (the app uses this one, ${source(appVar)})`); console.log(`           built like this, ${consequence}; the repair is a program upgrade.`); missing++ }
        else if (want && have) console.log(`  ok       ${appVar} == ${buildVar} (${have.slice(0, 12)}…, ${source(appVar)})`)
        else console.log(`  note     ${appVar} not in the shell or .env.local — not compared with ${buildVar}`)
        shellVsFile(appVar)
    }
    // the DAMM migration config the app derives every graduated pool from is the default in lib/registry.ts (NEXT_PUBLIC_DAMM_MIGRATION_CONFIG must stay unset on mainnet)
    const dammWant = process.env.NIPPIN_DAMM_MIGRATION_CONFIG
    const dammApp = (readFileSync(fileURLToPath(new URL('lib/registry.ts', ROOT)), 'utf8').match(/NEXT_PUBLIC_DAMM_MIGRATION_CONFIG \|\| '([1-9A-HJ-NP-Za-km-z]{32,44})'/) ?? [])[1] ?? null
    if (dammWant && dammApp && dammWant !== dammApp) { console.log(`  MISMATCH NIPPIN_DAMM_MIGRATION_CONFIG ${dammWant} != the app's default ${dammApp} (lib/registry.ts) — the program and the app would derive different DAMM pools`); missing++ }
    else if (dammWant && dammApp) console.log(`  ok       NIPPIN_DAMM_MIGRATION_CONFIG == the app's default (${dammApp.slice(0, 12)}…)`)
}
if (!isRegistry) {
    const wantFee = process.env.NIPPIN_APP_FEE_WALLET
    const appFee = process.env.NEXT_PUBLIC_APP_FEE_WALLET || null
    if (wantFee && appFee && appFee !== wantFee) {
        console.log(`  MISMATCH NIPPIN_APP_FEE_WALLET ${wantFee} (the program pins it) != NEXT_PUBLIC_APP_FEE_WALLET ${appFee} (the app sends the fee there)`)
        console.log('           built like this, every trade pays the fee and gets NO rebate (NoFeeTransfer on every reward rider); the repair is a program upgrade.')
        missing++
    } else if (wantFee && appFee) console.log(`  ok       NEXT_PUBLIC_APP_FEE_WALLET == NIPPIN_APP_FEE_WALLET (${appFee.slice(0, 12)}…, ${source('NEXT_PUBLIC_APP_FEE_WALLET')}): the app pays the fee where the program looks for it`)
    else console.log('  note     NEXT_PUBLIC_APP_FEE_WALLET not in the shell or .env.local — the app\'s fee wallet could not be compared with the program\'s pin')
    shellVsFile('NEXT_PUBLIC_APP_FEE_WALLET')
}

console.log()
console.log(line('='))
if (missing === 0) {
    console.log(`Every pinned address accounted for: ${pinned.length - inlined} found whole,`)
    console.log(`${inlined} as instruction immediates.`)
    console.log()
    console.log('WHAT THIS DOES NOT PROVE. Not that the binary was built from this')
    console.log('source — only that these constants are in it. A reproducible build')
    console.log('is the stronger claim and this is not one. Nor WHICH constant holds')
    console.log('which address: two pinned addresses SWAPPED (the two configs) pass')
    console.log('here — `create-configs.mjs --readback $NIPPIN_CONFIG_SOL $NIPPIN_CONFIG_USDC`')
    console.log('is the check for that (checklist step 4). What it does prove is')
    if (isRegistry) {
        console.log('the thing it exists for: the configs, the money program\'s id and the')
        console.log('DAMM migration config are the ones the environment named.')
    } else {
        console.log('the thing it exists for: NIPPIN_MINT and PUMP_POOL are the source\'s, and')
        console.log('the configs, the fee wallet and the DAMM migration config are the ones')
        console.log('the environment named.')
    }
} else if (binaryFailed === 0) {
    const envOff = missing - (keypairFailed ? 1 : 0)
    if (keypairFailed) {
        console.log(keypairFailed === 'another'
            ? 'The --program-keypair file is ANOTHER key\'s (the MISMATCH line above): not the keypair this binary\'s declare_id! names.'
            : 'The --program-keypair file could not be read as a keypair (the BAD line above).')
        console.log('The binary itself carries every pinned address — nothing needs rebuilding. Give the keypair of THIS')
        console.log('program (the money program\'s for nippin_burn.so, the registry\'s for nippin_registry.so) and run the')
        console.log('check again; do not deploy before its line reads "ok".')
    }
    if (envOff > 0) {
        console.log(`${envOff} difference(s) in the ENVIRONMENT (the MISMATCH lines above): the shell, .env.local`)
        console.log('and the build variables do not name the same addresses. The binary itself carries')
        console.log('every pinned address. Do not deploy or build the app before the lines agree.')
    }
} else {
    console.log(`${binaryFailed} check(s) on the binary failed: an address from the source is NOT in it${missing > binaryFailed ? ` (and ${missing - binaryFailed} mismatch(es) of the keypair or the environment above)` : ''}.`)
    console.log('Do not deploy this. The build is stale, or it was made from another')
    console.log('source or with other variables.')
}
console.log(line('='))
process.exit(missing === 0 ? 0 : 1)
