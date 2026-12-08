/**
 * The launch scripts against a lying endpoint, INSIDE the gate.
 *
 * This file starts the fake RPC (`tests/fixtures/fake-rpc.mjs`) on a port drawn from 19812–19911, writes the environment the scripts read
 * into a TEMPORARY folder (`NIPPIN_ENV_DIR`, so the project's own `.env.local` is never touched), runs each script as a child
 * process the way the owner runs it, and asserts the exit code AND the sentence. The four five-minute caps run with `NIPPIN_VERDICT_CAP_MS=4000`.
 *
 * It also drives the checks AROUND those rules (section 9: the table made to its end and its freeze read back, another chain's
 * endpoint, an unfunded payer, a seed read back by the run that sent it, record-hour's target and last read-back, record-position
 * with its position named), reads every script of the tree with its interpreter once (section 10) and runs the zip script on a toy
 * tree (section 10a).
 *
 * Section 15 reads the rehearsal snapshot against the checksums its manifest pins, starts `rehearsal/validator.sh` with a stub
 * in the validator's place, and asks a chain whether the programs are still the snapshot's. Section 16 holds the launch scripts
 * to: lamports at an account's address, a config created and not read back, a freeze a lagging node has not seen, a table read
 * that lags, values from the shell, `npm run validate` on a copy with one address changed, and the sentences in place of traces.
 * Section 17 does the same for the multisig's tools: the name check against an ANT as mainnet shows it, the program's bytes
 * where the deploy slot stood, a question an endpoint did not answer, an account that is no multisig, vault 0 without SOL at a
 * repoint, a buffer's close — and the documents' command lines and sentences about them.
 *
 * The rules of a script's source are run (section 20: record-hour's three unseen recordings and its priority fee as sent,
 * record-position's comparison with the registry's row, the freeze's typed word, the upload's plan against a recorder),
 * `install-check` is held to twenty-one planted defects and the launcher to a file with one check taken out (section 13), and
 * the name tools to a wrong owner, a wrong id, a plugin and the repoint's bytes (section 17).
 *
 *   node tests/run.mjs scripts-fake-rpc.test      (about twelve minutes: some 450 child processes; one fake on a port drawn from 19812–19911, a second one for a moment)
 */
import { spawn, spawnSync } from 'node:child_process'
import { writeFileSync, rmSync, existsSync, mkdtempSync, readFileSync, readdirSync, mkdirSync, copyFileSync, symlinkSync, cpSync, renameSync } from 'node:fs'
import { connect } from 'node:net'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir, networkInterfaces } from 'node:os'
import { createHash } from 'node:crypto'

const root = fileURLToPath(new URL('..', import.meta.url))
const FAKE = join(root, 'tests', 'fixtures', 'fake-rpc.mjs')
// 19812–19911, and the second instance 150 above: clear of a local validator's ports (8899, 8900 and its faucet's 9900)
const PORT_BASE = 19812, PORT_SPAN = 100, PORT2_OFFSET = 150
if ([8899, 8900, 9900].some(v => v >= PORT_BASE && v < PORT_BASE + PORT_SPAN + PORT2_OFFSET)) throw new Error('the range of this test\'s ports holds a port of a local validator')
const PORT = PORT_BASE + Math.floor(Math.random() * PORT_SPAN)
const RPC = `http://127.0.0.1:${PORT}`
const line = (c = '-', n = 92) => c.repeat(n)
{
    const need = ['@sqds/multisig', '@metaplex-foundation/mpl-core', '@metaplex-foundation/umi', '@solana/web3.js'].filter(p => !existsSync(join(root, 'ops', 'node_modules', ...p.split('/'), 'package.json')))
    if (need.length) {
        console.log(`FAIL  the packages of ops/ are not installed (missing under ops/node_modules: ${need.join(', ')}).`)
        console.log('      This file runs ops/arns-check.mjs and ops/squad-check.mjs, which have their own packages. Run:')
        console.log('          (cd ops && npm ci --ignore-scripts)')
        console.log('      and then `npm test` again.')
        process.exit(1)
    }
}
let failures = 0, checks = 0
const t = (name: string, ok: boolean, note = '') => { checks++; if (!ok) failures++; console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name.padEnd(84)}${note}`) }

console.log(line('=')); console.log('THE LAUNCH SCRIPTS AGAINST A LYING ENDPOINT (inside the gate)'); console.log(line('='))
const t0 = Date.now()
const FAKE_BASE_TIME = String(Math.floor(Date.now() / 1000) - 86_400 * 3)
// the fake imports the app's TypeScript: it is started with the flag this file itself was started with, where the Node needs one
const TYPES = process.execArgv.filter(a => a === '--experimental-strip-types')
const fake = spawn(process.execPath, [...TYPES, FAKE, String(PORT), `fake:${PORT}`], { stdio: 'ignore', env: { ...process.env, FAKE_BASE_TIME } })
const up = async () => { for (let i = 0; i < 60; i++) { try { const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' }); if (r.ok) return true } catch { /* not yet */ } await new Promise(r => setTimeout(r, 500)) } return false }
if (!await up()) { console.log('FAIL  the fake did not start'); fake.kill(); process.exit(1) }
const RESET = { reset: true, altReset: true, sim: null, confirm: 'ok', pollsBeforeConfirmed: 1, delayFor: {}, hide: [], materializeOnConfirm: false, alt: false, altDropFreeze: false, altDropExtend: 0, altAuthorityLie: null, altStaleReads: 0, altApplyOnSend: false, coverageAdvance: false, sendError: null, configOwner: null, squads: null, arns: null, potBalance: null, historyCoverage: null, gpa: 'refuse', statsFresh: false, freshBlockhash: false, tableLie: null, heightBase: null, heightStepMs: 0, lastValid: null, stallAddr: {}, tableAuthority: null, feeWalletAccount: null, genesis: null, materializeConfigs: null, seedPct: 0, balance: null, historyCoverageSeq: null, positionNftOwner: null, extra: null, program: null, presetConfigs: null, altStaleAfterFreeze: 0, http429For: {}, http500For: {}, heightIsSlot: false, historyMinutes: null, http500AfterConfirm: null, confirmErr: null }
const mode = async (m: Record<string, unknown>) => { await fetch(RPC + '/__mode', { method: 'POST', headers: { connection: 'close' }, body: JSON.stringify(RESET) }); await fetch(RPC + '/__mode', { method: 'POST', headers: { connection: 'close' }, body: JSON.stringify(m) }) }
const BASE = `NEXT_PUBLIC_CLUSTER=mainnet-beta\nNEXT_PUBLIC_RPC_URL=${RPC}\nNEXT_PUBLIC_BURN_PROGRAM=8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z\nNEXT_PUBLIC_REGISTRY_PROGRAM=AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg\nNEXT_PUBLIC_CONFIG_SOL=4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo\nNEXT_PUBLIC_CONFIG_USDC=371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7\nNEXT_PUBLIC_APP_FEE_WALLET=ETBJtqgQhryPyEttzJ7cybYXGGWQ2Rk3tbuC5GvQgz5s\nNEXT_PUBLIC_LOOKUP_TABLE=BB2fd5DT4KkihiHBwdFCVwRv9cbnzyiMtRCdTZzknb4q\nNEXT_PUBLIC_SITE_URL=\n`
// the environment lives in a temporary folder the scripts read through NIPPIN_ENV_DIR — the project's own .env.local is never touched
const ENVDIR = mkdtempSync(join(tmpdir(), 'nippin-scripts-test-'))
const ENV = join(ENVDIR, '.env.local'), ENV_PLAIN = join(ENVDIR, '.env')
const env = (extra = '', base = BASE) => { rmSync(ENV_PLAIN, { force: true }); writeFileSync(ENV, base + extra) }
const run = (args: string[], extraEnv: Record<string, string> = {}, timeoutMs = 60_000, cwd = root, input?: string) => {
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NEXT_PUBLIC_|NIPPIN_)/.test(k)))
    const r = spawnSync(process.execPath, args.map(a => a.startsWith('scripts/') || a.startsWith('ops/') ? join(root, a) : a), { cwd, encoding: 'utf8', timeout: timeoutMs, ...(input === undefined ? {} : { input }), env: { ...clean, NIPPIN_ENV_DIR: ENVDIR, ...extraEnv, NODE_NO_WARNINGS: '1' } })
    return { status: r.status, out: (r.stdout ?? '') + (r.stderr ?? ''), stdout: r.stdout ?? '' }
}
const table = (await (await fetch(RPC + '/__table', { headers: { connection: 'close' } })).json()) as string[]
const { PublicKey, Keypair } = await import('@solana/web3.js')
const HASH = createHash('sha256').update(Buffer.concat(table.map(a => new PublicKey(a).toBuffer()))).digest('hex')
const CHK = ['scripts/upload-site.mjs', '--check-env', '--allow-local-rpc']
const LT = ['scripts/create-lookup-table.mjs', '--dry-run']
const FW = 'ETBJtqgQhryPyEttzJ7cybYXGGWQ2Rk3tbuC5GvQgz5s'
const LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111', TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN'
// throwaway keys for the scripts that sign (nothing leaves the fake)
const keyFile = (name: string) => { const k = Keypair.generate(); const p = join(ENVDIR, name); writeFileSync(p, JSON.stringify(Array.from(k.secretKey))); return { path: p, pubkey: k.publicKey.toBase58() } }
const PAYER = keyFile('payer.json').path
const require_json = (p: string) => JSON.stringify(JSON.parse(String(readFileSync(p, 'utf8'))), null, 1)
try {
    console.log(`\n1. THE PIN IN --check-env\n${line()}`)
    await mode({}); env(); let r = run(CHK)
    t('no pin: passes, with the note that the table is not pinned', r.status === 0 && /NEXT_PUBLIC_LOOKUP_TABLE_HASH unset: the table is not pinned/.test(r.out))
    t('…and what pump takes on the NIPPIN pool right now, beside the range the terms name: inside it, so nothing more is said', /pump’s fees on the NIPPIN pool, read now: \d+\.\d\d% of the SOL side — the terms say “\d+\.\d+% to \d+\.\d+%”/.test(r.out) && /read now: 1\.23% of the SOL side/.test(r.out) && !/could not be read/.test(r.out) && !/OUTSIDE/.test(r.out), (r.out.match(/pump’s fees[^\n]*/) ?? ['(no such line)'])[0].slice(0, 140))
    env(`NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}\n`); r = run(CHK)
    t('the right pin: passes, "equals the hash of the table read back"', r.status === 0 && /equals the hash of the table read back/.test(r.out))
    env(`NEXT_PUBLIC_LOOKUP_TABLE_HASH=${'1' + HASH.slice(1)}\n`); r = run(CHK)
    t('one digit wrong: FAIL "is not the hash of the 125 addresses", exit 1', r.status === 1 && /is not the hash of the 125 addresses/.test(r.out))
    env('NEXT_PUBLIC_LOOKUP_TABLE_HASH=not-a-hash\n'); r = run(CHK)
    t('not-a-hash: FAIL "not 64 hex characters", exit 1', r.status === 1 && /not 64 hex characters/.test(r.out))
    env(`NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}   ← into .env.local before step 11\n`); r = run(CHK)
    t('the --check line pasted whole with its hint: FAIL "not 64 hex characters"', r.status === 1 && /not 64 hex characters/.test(r.out))
    env(`NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH.toUpperCase()}\n`); r = run(CHK)
    t('upper case: passes (trimmed, lower-cased)', r.status === 0 && /equals the hash/.test(r.out))
    await mode({ tableLie: 'shift' }); env(`NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}\n`); r = run(CHK)
    t('the right pin with the table served PERMUTED: FAIL (the served order\'s hash differs)', r.status === 1 && /is not the hash of the 125 addresses/.test(r.out))
    await mode({}); env(`NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}\n`, BASE.replace(/^NEXT_PUBLIC_LOOKUP_TABLE=.*$/m, 'NEXT_PUBLIC_LOOKUP_TABLE=')); r = run(CHK)
    t('a pin without a table: FAIL "pins nothing"', r.status === 1 && /a pin without a table pins nothing/.test(r.out))
    env(); r = run(['scripts/create-lookup-table.mjs', '--check', 'BB2fd5DT4KkihiHBwdFCVwRv9cbnzyiMtRCdTZzknb4q'])
    const last = r.stdout.trim().split('\n').pop() ?? ''   // stdout alone: the bigint binding warning goes to stderr
    t('--check on the frozen table: exit 0 and the LAST line is the bare NEXT_PUBLIC_LOOKUP_TABLE_HASH=<64 hex>', r.status === 0 && last === `NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}`, last.slice(0, 60))

    console.log(`\n2. THE FEE WALLET'S SHAPE (both read-backs)\n${line()}`)
    const shapes: [string, Record<string, unknown>, RegExp][] = [
        ['a program', { owner: LOADER, executable: true, space: 36, lamports: 1_141_440 }, /not a plain wallet.*EXECUTABLE/],
        ['a token account', { owner: TOKEN, space: 165, lamports: 1_488_440 }, /not a plain wallet.*165 bytes/],
        ['a 0-byte PDA of another program', { owner: DBC, space: 0, lamports: 2_000_000 }, /not a plain wallet.*owner dbcij3LW/],
        ['a system-owned 80-byte account (a nonce account)', { owner: '11111111111111111111111111111111', space: 80, lamports: 2_000_000 }, /not a plain wallet.*80 bytes/],
        ['1 lamport', { lamports: 1 }, /UNDER mainnet's rent-exempt minimum/],
        ['650,239 lamports', { lamports: 650_239 }, /UNDER mainnet's rent-exempt minimum/],
    ]
    env()
    for (const [what, acc, re] of shapes) {
        await mode({ feeWalletAccount: acc })
        const a = run(CHK), b = run(LT)
        t(`the fee wallet ${what}: --check-env FAILs and the table's dry run ABORTs, both naming the shape`, a.status === 1 && re.test(a.out) && b.status === 1 && re.test(b.out), `${a.status}/${b.status}`)
    }
    await mode({ feeWalletAccount: { lamports: 650_240 } }); r = run(LT)
    t('650,240 lamports (the minimum): the dry run goes on, "a plain system account"', r.status === 0 && /a plain system account/.test(r.out))
    await mode({ feeWalletAccount: 'absent' }); r = run(CHK)
    t('no account at the fee wallet: FAIL "no account on chain — step 0 funds the fee wallet"', r.status === 1 && /no account on chain — step 0 funds the fee wallet/.test(r.out))
    await mode({}); r = run(CHK)
    t('the honest funded wallet: passes, "a plain system account, 0.001000 SOL"', r.status === 0 && /a plain system account, 0.001000 SOL/.test(r.out))

    console.log(`\n3. --rpc, THE NOTE, THE COLON FORM, verify-binary, arns-check, squad-check, THE LAMP\n${line()}`)
    r = run([...CHK, '--rpc']); t('a bare --rpc is refused: "--rpc needs a URL … got "(nothing)""', r.status === 1 && /--rpc needs a URL.*\(nothing\)/.test(r.out))
    r = run(['scripts/upload-site.mjs', '--allow-local-rpc', '--rpc', '--check-env']); t('--rpc swallowing the next flag is refused: got "--check-env"', r.status === 1 && /got "--check-env"/.test(r.out))
    r = run([...CHK, '--rpc', RPC]); t('--rpc <url>: the read-back goes through it and passes', r.status === 0 && /read back through --rpc/.test(r.out))
    await mode({ tableAuthority: FW }); r = run(CHK)
    t('an unfrozen table: FAIL "not frozen" and the note says "NOT frozen" (not "frozen")', r.status === 1 && /the table still has an authority/.test(r.out) && /on chain, NOT frozen, 125/.test(r.out) && !/on chain, frozen/.test(r.out))
    await mode({})
    const colon = 'NEXT_PUBLIC_CONFIG_USDC: 371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7\n'
    env(colon); r = run(CHK); t('the colon form sets a key twice: --check-env ABORTS "sets … twice"', r.status === 1 && /sets NEXT_PUBLIC_CONFIG_USDC twice/.test(r.out))
    r = run(['scripts/initialize.mjs', '--cluster', 'mainnet', '--payer', PAYER]); t('… initialize too', r.status === 1 && /sets NEXT_PUBLIC_CONFIG_USDC twice/.test(r.out))
    r = run(['scripts/record-hour.mjs', '--cluster', 'mainnet', '--payer', PAYER]); t('… record-hour too', r.status === 1 && /sets NEXT_PUBLIC_CONFIG_USDC twice/.test(r.out))
    r = run(['scripts/record-position.mjs', '--cluster', 'mainnet', FW]); t('… record-position too', r.status === 1 && /sets NEXT_PUBLIC_CONFIG_USDC twice/.test(r.out))
    r = run(LT); t('… and the table script', r.status === 1 && /sets NEXT_PUBLIC_CONFIG_USDC twice/.test(r.out))
    const SO = `${root}burn-program/target/deploy/nippin_burn.so`
    if (existsSync(SO)) {
        const VENV = { NIPPIN_CONFIG_SOL: '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo', NIPPIN_CONFIG_USDC: '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7', NIPPIN_APP_FEE_WALLET: FW, NIPPIN_DAMM_MIGRATION_CONFIG: 'A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck', NIPPIN_BURN_PROGRAM: '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z' }
        env('', BASE.replace(/^NEXT_PUBLIC_CONFIG_SOL=/m, 'export NEXT_PUBLIC_CONFIG_SOL=')); r = run(['scripts/verify-binary.mjs', SO], VENV)
        t('verify-binary on the test-id binary with its own environment: every pinned address found, exit 0', r.status === 0 && /APP_FEE_WALLET.*ETBJtqgQ/.test(r.out), String(r.status))
        t('verify-binary reads an `export KEY=` line through Next\'s parser: the pair is "ok"', /ok\s+NEXT_PUBLIC_CONFIG_SOL == NIPPIN_CONFIG_SOL/.test(r.out))
        env('NEXT_PUBLIC_CONFIG_SOL=11111111111111111111111111111111\n'); r = run(['scripts/verify-binary.mjs', SO], VENV)
        t('a key set twice: REFUSED, and the LAST line compared (MISMATCH)', r.status === 1 && /REFUSED .*sets NEXT_PUBLIC_CONFIG_SOL twice/.test(r.out) && /MISMATCH NIPPIN_CONFIG_SOL/.test(r.out))
        // the source of each value is printed, and a shell value that differs from the file's is a MISMATCH of its own
        env('', BASE.replace(/^NEXT_PUBLIC_CONFIG_SOL=.*$/m, 'NEXT_PUBLIC_CONFIG_SOL=11111111111111111111111111111111')); r = run(['scripts/verify-binary.mjs', SO], { ...VENV, NEXT_PUBLIC_CONFIG_SOL: '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo' })
        t('the shell\'s right value over the file\'s wrong one: "ok … FROM THE SHELL" AND a MISMATCH naming both, exit 1', r.status === 1 && /ok\s+NEXT_PUBLIC_CONFIG_SOL == NIPPIN_CONFIG_SOL .*FROM THE SHELL/.test(r.out) && /MISMATCH NEXT_PUBLIC_CONFIG_SOL is 4adqWhF3.* in the shell and 1111.* in \.env\.local/.test(r.out))
        t('…and the verdict blames the ENVIRONMENT, not the binary', /difference\(s\) in the ENVIRONMENT/.test(r.out) && /The binary itself carries/.test(r.out) && !/are NOT in the binary|NOT in it/.test(r.out))
        env(); r = run(['scripts/verify-binary.mjs', SO], VENV)
        t('the file alone: every value "from the env file", exit 0', r.status === 0 && /from the env file/.test(r.out) && !/FROM THE SHELL/.test(r.out))
        env(); r = run(['scripts/verify-binary.mjs', SO], { ...VENV, NIPPIN_CONFIG_SOL: 'So11111111111111111111111111111111111111112' })
        t('one address under two names (NIPPIN_CONFIG_SOL = the WSOL mint): "carry ONE address", exit 1', r.status === 1 && /SAME\s+CONFIG_SOL \(\$NIPPIN_CONFIG_SOL\) and WSOL_MINT carry ONE address/.test(r.out), String(r.status))
        const SOLC = '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo', USDCC = '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7'
        env('', BASE.replace(/^NEXT_PUBLIC_CONFIG_SOL=.*$/m, `NEXT_PUBLIC_CONFIG_SOL=${USDCC}`).replace(/^NEXT_PUBLIC_CONFIG_USDC=.*$/m, `NEXT_PUBLIC_CONFIG_USDC=${SOLC}`))
        r = run(['scripts/verify-binary.mjs', SO], { ...VENV, NIPPIN_CONFIG_SOL: USDCC, NIPPIN_CONFIG_USDC: SOLC })
        t('the two configs SWAPPED still pass (the script cannot tell which constant holds which) — the closing text names the limit and the readback that catches it',
            r.status === 0 && /two pinned addresses SWAPPED/.test(r.out) && /--readback \$NIPPIN_CONFIG_SOL \$NIPPIN_CONFIG_USDC/.test(r.out), String(r.status))
        // the default binary, the program's source and lib/registry.ts under a path with a space in it
        {
            const spaced = join(ENVDIR, 'a project'); symlinkSync(root.replace(/\/$/, ''), spaced, 'dir')
            env()
            const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NEXT_PUBLIC_|NIPPIN_)/.test(k)))
            const sp = spawnSync(process.execPath, ['--preserve-symlinks', '--preserve-symlinks-main', join(spaced, 'scripts', 'verify-binary.mjs')], { cwd: spaced, encoding: 'utf8', timeout: 60_000, env: { ...clean, NIPPIN_ENV_DIR: ENVDIR, ...VENV, NODE_NO_WARNINGS: '1' } })
            t('verify-binary started from a project path with a space in it, no file named: it finds the binary, the source and lib/registry.ts — exit 0', sp.status === 0 && /APP_FEE_WALLET.*ETBJtqgQ/.test((sp.stdout ?? '') + (sp.stderr ?? '')), `exit ${sp.status}: ${((sp.stderr ?? '') + (sp.stdout ?? '')).split('\n').find(l => /ENOENT|no such file|not found/i.test(l))?.slice(0, 120) ?? ''}`)
            rmSync(spaced)
        }
    } else console.log('  —     no test-id binary in burn-program/target/deploy: verify-binary not driven')
    env()
    const OWNER = '3r1NFKZHetwdeR2Ti6suYnckAEcFPdp2tcvjPpDdRSbC', ANT = 'HZJq6twDNQNfUmgeuHzf8Dy3Yzu5SfpoVuZF1GGud51w'
    const AC = ['ops/arns-check.mjs', 'nippin', '--owner', OWNER, '--txid', 'honestDoc10000000000000000000000000000000000', '--rpc', RPC]
    await mode({}); r = run(AC); t('arns-check: an absent record with --owner/--txid exits 1 "the name you expect to own has no record"', r.status === 1 && /has no record — exit 1/.test(r.out))
    r = run(['ops/arns-check.mjs', 'nippin', '--rpc', RPC]); t('… without expectations exit 0, "free to buy"', r.status === 0 && /free to buy/.test(r.out))
    await mode({ arns: { name: 'nippin', ant: ANT, owner: OWNER, lastKnownOwner: OWNER, target: 'honestDoc10000000000000000000000000000000000', controllers: [] } }); r = run(AC)
    t('… all right: exit 0', r.status === 0, r.out.split('\n').slice(-3).join(' | ').slice(0, 100))
    r = run(['ops/squad-check.mjs', ANT, '--rpc']); t('squad-check: a bare --rpc exits 2 "--rpc needs a URL"', r.status === 2 && /--rpc needs a URL/.test(r.out))
    await mode({ historyCoverage: 45, potBalance: 0 }); r = run(['scripts/record-hour.mjs', '--cluster', 'mainnet', '--payer', PAYER])
    t('record-hour\'s DRY RUN prints the light: "no rebate yet — the pot is empty (step 8b)"', r.status === 0 && /the light the app would show: no rebate yet — the pot is empty \(step 8b\)/.test(r.out))
    await mode({ historyCoverage: 45, potBalance: 5_000_000_000 }); r = run(['scripts/record-hour.mjs', '--cluster', 'mainnet', '--payer', PAYER])
    t('… and "REBATE ON" with the pot funded', r.status === 0 && /the light the app would show: REBATE ON/.test(r.out))

    console.log(`\n4. THE TWO SILENT PASTES, THE PIN SENTENCE, THE BARE --rpc IN arns-check AND create-configs, THE @ RECORD\n${line()}`)
    await mode({})
    env('NEXT_PUBLIC_LOOKUP_TABLE_HASH=\n'); writeFileSync(ENV_PLAIN, `NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}\n`); r = run(CHK)
    t('the pin in .env while .env.local keeps the example\'s EMPTY line: FAIL "is EMPTY in .env.local and set in .env"', r.status === 1 && /is EMPTY in \.env\.local and set in \.env/.test(r.out))
    env(`$ NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}\n`); r = run(CHK)
    t('the line pasted with the terminal\'s prompt in front: FAIL "names NEXT_PUBLIC_LOOKUP_TABLE_HASH but is not read as an assignment"', r.status === 1 && /names NEXT_PUBLIC_LOOKUP_TABLE_HASH but is not read as an assignment/.test(r.out))
    env(`NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}\n# NEXT_PUBLIC_LOOKUP_TABLE_HASH=old\n`); r = run(CHK)
    t('a commented-out copy beside the pin: passes', r.status === 0 && /equals the hash/.test(r.out))
    env(`NEXT_PUBLIC_LOOKUP_TABLE_HASH=${'1' + HASH.slice(1)}\n`); r = run(CHK)
    t('the pin-mismatch sentence names the second cause (the endpoint\'s order) and sends to a second endpoint (2a)', r.status === 1 && /serves the table's addresses in another order/.test(r.out) && /second endpoint/.test(r.out))
    env()
    r = run(['ops/arns-check.mjs', 'nippin', '--rpc']); t('arns-check: a bare --rpc exits 2 "--rpc needs a URL … got "(nothing)"" before any network', r.status === 2 && /--rpc needs a URL.*\(nothing\)/.test(r.out))
    r = run(['ops/arns-check.mjs', 'nippin', '--rpc', '--owner', OWNER]); t('… and --rpc followed by a flag: got "--owner", exit 2', r.status === 2 && /got "--owner"/.test(r.out))
    const CFGRB = ['scripts/create-configs.mjs', '--cluster', 'mainnet', '--readback', '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo', '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7']
    const CENV = { NIPPIN_BURN_PROGRAM: '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z' }
    r = run([...CFGRB, '--rpc'], CENV); t('create-configs: a bare --rpc → STOP "--rpc needs a URL", exit 2', r.status === 2 && /--rpc needs a URL.*\(nothing\)/.test(r.out))
    r = run(['scripts/create-configs.mjs', '--cluster', 'mainnet', '--rpc', '--readback', '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo', '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7'], CENV); t('… and --rpc swallowing --readback: got "--readback", exit 2', r.status === 2 && /got "--readback"/.test(r.out))
    r = run([...CFGRB, '--rpc', RPC], CENV); t('… --rpc <url>: the read-back runs through it ("READBACK on mainnet (<url>)")', r.status === 0 && new RegExp(`READBACK on mainnet \\(${RPC.replace(/[.]/g, '\\.')}\\)`).test(r.out))
    // the @ record's PDA is derived from the ANT's address — the pair below is measured against this same fake
    const ANT2 = '8jzQTYvPffcBSLPiffNggdS5SLDFd5xUf4jw7V8ySXNF', OWNER2 = '9mXCKef5PzieGTUthKqqZSExxh32SnNnEAaZzMoxHXQu'
    await mode({ arns: { name: 'nippin', ant: ANT2, owner: OWNER2, lastKnownOwner: OWNER2, target: 'honestDoc10000000000000000000000000000000000', controllers: [] }, hide: ['62VsWVdMQV9cdLG4qDgbbJQuRVdzM8Xjed3HDiJwhrSR'] })
    r = run(['ops/arns-check.mjs', 'nippin', '--owner', OWNER2, '--txid', 'honestDoc10000000000000000000000000000000000', '--rpc', RPC])
    t('arns-check: the @ record MISSING while --txid names it: "the @ record is gone — the name points nowhere", exit 1', r.status === 1 && /the @ record is gone/.test(r.out))

    console.log(`\n4b. INITIALIZE READS THE SEED BACK AGAINST THE LIVE RESERVE: a stranger may send initialize first, at a moment of his choosing\n${line()}`)
    {
        const INIT = ['scripts/initialize.mjs', '--cluster', 'mainnet', '--payer', PAYER]
        env(); await mode({ seedPct: 100 }); r = run(INIT)
        t('an honest seed (no burn yet): "100.0% of the live reserve", exit 0', r.status === 0 && /OK\s+the seeded base is not more than 5% above the pump pool's live reserve\s+the seed [\d.]+ SOL is 100\.0% of the live reserve/.test(r.out), String(r.status))
        await mode({ seedPct: 500 }); r = run(INIT)
        t('a fivefold seed: FAIL "a PUMPED seed … Make the first minimum burn YOURSELF", exit 1', r.status === 1 && /FAIL\s+the seeded base is not more than 5% above/.test(r.out) && /500\.0% of the live reserve/.test(r.out) && /a PUMPED seed/.test(r.out) && /Make the first minimum burn YOURSELF/.test(r.out), String(r.status))
        await mode({ seedPct: 106 }); r = run(INIT)
        t('six per cent above is already refused; five is not', r.status === 1 && /a PUMPED seed/.test(r.out))
        await mode({ seedPct: 105 }); r = run(INIT); t('…five per cent above passes', r.status === 0 && /105\.0% of the live reserve/.test(r.out), String(r.status))
        await mode({ seedPct: 50 }); r = run(INIT)
        t('a halved seed found on a later run: a note ("a delay, never a loss"), exit 0', r.status === 0 && /\(info\) the seed [\d.]+ SOL is 50\.0% of the live reserve .*a delay, never a loss/.test(r.out), String(r.status))
        await mode({ seedPct: 0 }); r = run(INIT)
        t('after the first burn the seed is no longer compared (the base follows the recorded hours)', r.status === 0 && /a burn has been made since `initialize`/.test(r.out) && !/of the live reserve/.test(r.out), String(r.status))
    }

    console.log(`\n5. THE FIVE-MINUTE CAP IN SECONDS (NIPPIN_VERDICT_CAP_MS=4000): the careful liar — never a verdict, the expiry far away, the height creeping\n${line()}`)
    const CAP = { NIPPIN_VERDICT_CAP_MS: '4000' }
    const LV = 426_000_000
    const liar = { lastValid: LV + 100_000, heightBase: LV, heightStepMs: 5000, confirm: 'processed', pollsBeforeConfirmed: 100000 }
    const HIDE = ['AZq2uBaj7kZing2gQRuoyszTaN3meMvouKinX7UzEkRX', 'AYVQAPi4WgpSGTwEbmbVp4JfwVsiSk9D4KvspSYGdG3p', 'Bbf3SnPgTnrSorjxvuzRr4hB1g4UjaSgzbubBfmbAkBP', 'AnzpbXjefQ7Wyj8Po1VbyZq9dm1TuP4SMJCm5b2UPJrW', 'PNJQ2TXNdMhRwQHpfBrQEW9YVso3PDGrPyp1YkkdZs3', 'ziunq73M94nMGWYdmCm93Mo3BwK3As761RNsn6YPVZ8']
    env()
    await mode({ ...liar, hide: HIDE }); r = run(['scripts/initialize.mjs', '--cluster', 'mainnet', '--payer', PAYER, '--send'], CAP, 90_000)
    t('initialize --send against the careful liar: "no verdict 4 s after the send", exit 1', r.status === 1 && /no verdict 4 s after the send/.test(r.out), String(r.status))
    await mode({ ...liar, historyCoverage: 0 }); r = run(['scripts/record-hour.mjs', '--cluster', 'mainnet', '--payer', PAYER, '--send', '--target', '1'], CAP, 90_000)
    t('record-hour --send: the same cap, exit 1', r.status === 1 && /no verdict 4 s after the send/.test(r.out), String(r.status))
    await mode({ ...liar, alt: true, altApplyOnSend: true }); r = run(['scripts/create-lookup-table.mjs', '--send', '--keypair', PAYER, '--freeze', '--yes'], CAP, 90_000)
    t('create-lookup-table --freeze: the same cap, exit 1', r.status === 1 && /no verdict 4 s after the send/.test(r.out), String(r.status))
    await mode({ ...liar, alt: true }); r = run(['scripts/create-lookup-table.mjs', '--send', '--keypair', PAYER, '--freeze', '--yes'], CAP, 90_000)
    const unmade = (r.out.match(/^ABORTED: create: no verdict[^\n]*then --check ([1-9A-HJ-NP-Za-km-z]{32,44}) FIRST/m) ?? [])[1] ?? ''
    r = run(['scripts/create-lookup-table.mjs', '--check', unmade || 'no address in the stop'])
    t('…and a creation that stopped so and did NOT land: `--check` on the address its stop named says "the table does not exist" and the way on — look the signature up; not found two minutes after the stop, the same command again; found and successful, `--check` again in a minute — exit 1, no stack trace',
        unmade !== '' && r.status === 1 && !/\n\s+at /.test(r.out)
        && r.out.includes('ABORTED: the table does not exist. If this follows a run that stopped at "create" without a verdict: look up the signature that run printed. Not found two minutes after the stop: nothing was created — run the same command again. Found and successful: this endpoint is behind — run --check again in a minute (checklist step 9).'),
        `the stop named ${unmade || 'no address'}; exit ${r.status}; ${(r.out.match(/^ABORTED:[^\n]*/m) ?? [''])[0].slice(0, 120)}`)
    const prog = keyFile('prog.json'), cfgSol = keyFile('cfg-sol.json'), cfgUsdc = keyFile('cfg-usdc.json')
    await mode(liar); r = run(['scripts/create-configs.mjs', '--cluster', 'mainnet', '--rpc', RPC, '--send', '--yes', '--payer', PAYER, '--config-sol', cfgSol.path, '--config-usdc', cfgUsdc.path, '--program-keypair', prog.path], { NIPPIN_BURN_PROGRAM: prog.pubkey, ...CAP }, 90_000, ENVDIR)
    t('create-configs --send: the same cap, exit 1, and the record file says unconfirmed', r.status === 1 && /no verdict 4 s after the send/.test(r.out) && existsSync(join(ENVDIR, 'configs-created.mainnet.json')) && /"unconfirmed": true/.test(String(require_json(join(ENVDIR, 'configs-created.mainnet.json')))), String(r.status))
    {
        const sentThen = (await (await fetch(RPC + '/__sent', { headers: { connection: 'close' } })).json()) as { options: Record<string, unknown> | null }[]
        t('… and it was sent with the endpoint\'s preflight simulation ON (the request does not carry skipPreflight: true)', sentThen.length >= 1 && sentThen.every(e => e.options !== null && e.options.skipPreflight !== true), JSON.stringify(sentThen.at(-1)?.options ?? null).slice(0, 100))
    }
    // the next run with --resume finds the send landed and FAILED — the record says `failed` and carries the previous run under `previousRun`
    await mode({ confirm: 'fail', confirmErr: { Custom: 0 } }); r = run(['scripts/create-configs.mjs', '--cluster', 'mainnet', '--rpc', RPC, '--send', '--yes', '--payer', PAYER, '--config-sol', cfgSol.path, '--config-usdc', cfgUsdc.path, '--program-keypair', prog.path, '--resume'], { NIPPIN_BURN_PROGRAM: prog.pubkey }, 90_000, ENVDIR)
    const rec = JSON.parse(String(readFileSync(join(ENVDIR, 'configs-created.mainnet.json'), 'utf8')))
    t('create-configs --resume after a send that landed and FAILED: the record says `failed` (not `unconfirmed`) and keeps the previous run under `previousRun`', r.status !== 0 && JSON.stringify(rec).includes('"failed"') && 'previousRun' in rec && rec.configs?.SOL?.failed !== undefined && rec.configs?.SOL?.unconfirmed !== true, `exit ${r.status}; keys ${Object.keys(rec).join(',')}`)

    console.log(`\n6. THE CORE ASSET READ'S TIMEOUT (arns-check gives up after 20 s instead of hanging)\n${line()}`)
    await mode({ arns: { name: 'nippin', ant: ANT, owner: OWNER, lastKnownOwner: OWNER, target: 'honestDoc10000000000000000000000000000000000', controllers: [] }, stallAddr: { [ANT]: 60_000 } })
    const tA = Date.now(); r = run(AC, {}, 90_000); const secs = Math.round((Date.now() - tA) / 1000)
    t('the Core asset read stalls: arns-check gives up in about 20 s (not the 60-s stall) — "the RPC does not answer", exit 3 (nothing was judged; 1 is the code of a line that differs)', r.status === 3 && /the RPC does not answer/.test(r.out) && secs >= 15 && secs <= 35, `${secs} s, exit ${r.status}`)

    console.log(`\n7. THE SOURCE HASH REFUSES A HIDDEN FILE\n${line()}`)
    const MINI = mkdtempSync(join(tmpdir(), 'nippin-hash-test-'))
    try {
        for (const d of ['scripts', 'app', 'components', 'public', 'lib/sub']) mkdirSync(join(MINI, d), { recursive: true })
        for (const f of ['upload-site.mjs', 'upload-plan.mjs', 'args.mjs']) copyFileSync(join(root, 'scripts', f), join(MINI, 'scripts', f))
        symlinkSync(join(root, 'node_modules'), join(MINI, 'node_modules'), 'dir')
        writeFileSync(join(MINI, 'app', 'page.tsx'), 'export default function Page() { return null }\n'); writeFileSync(join(MINI, 'public', 'logo.txt'), 'logo\n'); writeFileSync(join(MINI, 'lib', 'sub', 'a.ts'), 'export const a = 1\n'); writeFileSync(join(MINI, 'package.json'), '{}\n'); writeFileSync(join(MINI, 'components', 'Box.tsx'), 'export default function Box() { return null }\n')
        const hash = () => { const h = spawnSync(process.execPath, [join(MINI, 'scripts', 'upload-site.mjs'), '--hash'], { cwd: MINI, encoding: 'utf8', timeout: 60_000, env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NEXT_PUBLIC_|NIPPIN_)/.test(k))), NODE_NO_WARNINGS: '1' } }); return { status: h.status, stdout: (h.stdout ?? '').trim(), err: h.stderr ?? '' } }
        const clean = hash()
        t('--hash on a clean tree prints one SHA-256 and exits 0', clean.status === 0 && /^[0-9a-f]{64}$/.test(clean.stdout), `exit ${clean.status}`)
        const deaf = ['app/page.tsx', 'components/Box.tsx', 'lib/sub/a.ts', 'public/logo.txt'].filter(file => {
            const p = join(MINI, file), was = readFileSync(p); writeFileSync(p, Buffer.concat([was, Buffer.from('\n')]))
            const changed = hash().stdout; writeFileSync(p, was)
            return changed === clean.stdout || !/^[0-9a-f]{64}$/.test(changed)
        })
        t('the source hash covers app/, components/, lib/ and public/: one byte more in a file of each gives another hash, and taken back the first one again', deaf.length === 0 && hash().stdout === clean.stdout, deaf.map(x => `${x}: not in the hash`).join('; '))
        writeFileSync(join(MINI, 'public', '.DS_Store'), 'x'); let h = hash()
        t('a .DS_Store under public/: refused by name, exit 1, NO hash printed', h.status === 1 && h.stdout === '' && /hidden file\(s\) in the hashed source: public\/\.DS_Store/.test(h.err), `exit ${h.status}`)
        rmSync(join(MINI, 'public', '.DS_Store')); mkdirSync(join(MINI, 'lib', 'sub', '.idea')); writeFileSync(join(MINI, 'lib', 'sub', '.idea', 'workspace.xml'), 'x'); h = hash()
        t('a file inside a hidden folder under lib/: refused by name, exit 1', h.status === 1 && h.stdout === '' && /lib\/sub\/\.idea\/workspace\.xml/.test(h.err), `exit ${h.status}`)
        rmSync(join(MINI, 'lib', 'sub', '.idea'), { recursive: true }); writeFileSync(join(MINI, '.DS_Store'), 'x'); h = hash()
        t('removed again — and a hidden file OUTSIDE the hashed folders changes nothing: the first hash, exit 0', h.status === 0 && h.stdout === clean.stdout, `exit ${h.status}`)
    } finally { rmSync(MINI, { recursive: true, force: true }) }

    // The launch scripts. Where a case cannot be driven through the fake — a closing line that only a completed send prints, an endpoint that
    // differs from the app's list — the script's own code is read instead, comments left out.
    console.log(`\n8. THE CLUSTER LINE, THE TABLE'S CONTENT, THE LINES OF THE UPLOAD, THE KEYPAIRS\n${line()}`)
    const code = (rel: string) => String(readFileSync(join(root, rel), 'utf8')).split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
    await mode({}); env('', BASE.replace('NEXT_PUBLIC_CLUSTER=mainnet-beta', 'NEXT_PUBLIC_CLUSTER=localnet')); r = run(['scripts/initialize.mjs', '--cluster', 'mainnet', '--payer', PAYER])
    t('initialize --cluster mainnet with NEXT_PUBLIC_CLUSTER=localnet: FAIL that names the line, exit 1, before any account is read', r.status === 1 && /NEXT_PUBLIC_CLUSTER is "localnet"/.test(r.out) && !/WHAT EXISTS/.test(r.out), String(r.status))
    t('initialize reads both config indexes through its OWN connection', (code('scripts/initialize.mjs').match(/reg\.poolRegistration\(PublicKey\.default, configs\[key\], conn\)/g) ?? []).length === 2 && !/reg\.poolRegistration\(PublicKey\.default, configs\[key\]\)/.test(code('scripts/initialize.mjs')))
    t('initialize\'s DONE line sends the owner to step 7 (the IDL) next', /Next: step 7, the IDL/.test(code('scripts/initialize.mjs')))
    t('the table script\'s closing lines name `--check <table>` and the pin', /--check \$\{table\.toBase58\(\)\}/.test(code('scripts/create-lookup-table.mjs')) && /NEXT_PUBLIC_LOOKUP_TABLE_HASH/.test(code('scripts/create-lookup-table.mjs').split('DONE. The table')[1] ?? ''))
    await mode({}); env('', BASE.replace(/^NEXT_PUBLIC_LOOKUP_TABLE=.*$/m, 'NEXT_PUBLIC_LOOKUP_TABLE=')); r = run(CHK)
    t('--check-env without a table: FAIL "NEXT_PUBLIC_LOOKUP_TABLE is unset" with the whole consequence, exit 1', r.status === 1 && /NEXT_PUBLIC_LOOKUP_TABLE is unset/.test(r.out) && /never reaches the lists/.test(r.out), String(r.status))
    r = run([...CHK, '--allow-no-table'])
    t('…and with --allow-no-table: passes, the consequence in the note', r.status === 0 && /NEXT_PUBLIC_LOOKUP_TABLE unset \(--allow-no-table\)/.test(r.out) && /never reaches the lists/.test(r.out), String(r.status))
    const dropped = table.find(a => a !== FW)!
    await mode({ tableLie: 'drop:' + dropped }); env(); r = run(CHK)
    t('--check-env against a frozen table that lacks one wanted address: FAIL "holds 124 of the 125", the address named, exit 1', r.status === 1 && /holds 124 of the 125 addresses this environment wants/.test(r.out) && r.out.includes(dropped), String(r.status))
    await mode({}); env(); r = run(CHK)
    t('…and the complete table: "holds all 125 addresses this environment wants", exit 0', r.status === 0 && /holds all 125 addresses this environment wants/.test(r.out), String(r.status))
    t('the 125 addresses of the test ids, in their order, hash to the figure written here (83fd88fb…e03617)', table.length === 125 && HASH === '83fd88fb57f91aa4f4c67335ab8de6a6ee91075c3654cf650c7f627f92e03617', `${table.length} addresses, ${HASH.slice(0, 16)}…`)
    {
        const { PUMP_AMM_SDK } = await import('@pump-fun/pump-swap-sdk'); const { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } = await import('@solana/spl-token')
        const gcFile = JSON.parse(readFileSync(new URL('../rehearsal/mainnet/pump_global_config.json', import.meta.url), 'utf8')) as { account: { data: [string, string] } }
        const gc = PUMP_AMM_SDK.decodeGlobalConfig({ data: Buffer.from(gcFile.account.data[0], 'base64') } as never) as unknown as { buybackFeeRecipients: InstanceType<typeof PublicKey>[]; protocolFeeRecipients: InstanceType<typeof PublicKey>[] }
        const WSOL_MINT = new PublicKey('So11111111111111111111111111111111111111112')
        const need = (l: InstanceType<typeof PublicKey>[]) => l.filter(k => !k.equals(PublicKey.default)).flatMap(k => [k.toBase58(), getAssociatedTokenAddressSync(WSOL_MINT, k, true, TOKEN_PROGRAM_ID).toBase58()])
        const buyback = need(gc.buybackFeeRecipients ?? []), protocol = need(gc.protocolFeeRecipients)
        t('the table\'s list holds pump\'s eight BUYBACK fee recipients with their WSOL accounts beside the eight protocol fee recipients (every pump trade names one of each)',
            buyback.length === 16 && protocol.length === 16 && buyback.every(a => table.includes(a)) && protocol.every(a => table.includes(a)), `${buyback.filter(a => table.includes(a)).length} of ${buyback.length} buyback, ${protocol.filter(a => table.includes(a)).length} of ${protocol.length} protocol`)
    }
    // the upload itself (--send with a --keypair): the pin and the site URL are no notes there. Without --allow-local-rpc the fake's
    // localhost endpoint stops both runs in any case, so nothing is ever built or sent by these two checks.
    r = run(['scripts/upload-site.mjs', '--send', '--keypair', PAYER])
    t('the upload without pin and site URL: FAIL that names the two', r.status === 1 && /this is the upload, and \.env\.local lacks/.test(r.out) && /NEXT_PUBLIC_LOOKUP_TABLE_HASH \(/.test(r.out) && /NEXT_PUBLIC_SITE_URL \(/.test(r.out), String(r.status))
    r = run(['scripts/upload-site.mjs', '--send', '--keypair', PAYER, '--allow-incomplete'])
    t('…with --allow-incomplete the two are notes again (the run stops at the localhost endpoint alone)', r.status === 1 && !/this is the upload, and \.env\.local lacks/.test(r.out) && /names localhost in a mainnet build/.test(r.out)
        && /^ {2}note {2}NEXT_PUBLIC_LOOKUP_TABLE_HASH unset: /m.test(r.out) && /^ {2}note {2}NEXT_PUBLIC_SITE_URL unset: /m.test(r.out) && (r.out.match(/^ {2}FAIL {2}/gm) ?? []).length === 1, String(r.status))
    // the read-back of record-hour: the light decides the last word and the exit code
    await mode({ historyCoverage: 45, potBalance: 0 }); env(); r = run(['scripts/record-hour.mjs', '--cluster', 'mainnet', '--payer', PAYER, '--send'], {}, 90_000)
    t('record-hour --send, the hour covered and the pot EMPTY: "NOT YET … Do not announce", exit 2', r.status === 2 && /^NOT YET: the hour is covered — but the light is NOT on \(the pot is empty/m.test(r.out) && !/^DONE/m.test(r.out), String(r.status))
    await mode({ historyCoverage: 45, potBalance: 5_000_000_000 }); r = run(['scripts/record-hour.mjs', '--cluster', 'mainnet', '--payer', PAYER, '--send'], {}, 90_000)
    t('…and with the pot funded: "DONE: the hour is covered and the light is on", exit 0', r.status === 0 && /^DONE: the hour is covered and the light is on/m.test(r.out), String(r.status))
    // (record-hour's stop after three confirmed recordings the history does not show: RUN in section 20)
    // a file that is no keypair: a sentence, not a stack trace
    const NOKEY = join(ENVDIR, 'not-a-key.json'); writeFileSync(NOKEY, '[1,2,3]')
    await mode({}); r = run(['scripts/record-hour.mjs', '--cluster', 'mainnet', '--payer', NOKEY])
    t('record-hour with a file that is no keypair: "--payer: not a keypair file", no stack trace', r.status !== 0 && /--payer: not a keypair file/.test(r.out) && !/\n\s+at /.test(r.out), String(r.status))
    r = run(['scripts/create-lookup-table.mjs', '--send', '--keypair', NOKEY])   // with --send: the dry run never opens the file
    t('create-lookup-table likewise: "--keypair: not a keypair file"', r.status !== 0 && /--keypair: not a keypair file/.test(r.out) && !/\n\s+at /.test(r.out), String(r.status))
    t('upload-site reads its keypair the same way, and knows --submit-fund', /readKeypair\(Keypair, keyPath\)/.test(code('scripts/upload-site.mjs')) && /flag\('--submit-fund'\)/.test(code('scripts/upload-site.mjs')) && /do NOT add --top-up again/.test(code('scripts/upload-site.mjs')))
    // record-position: the environment is named when it is the environment that is missing
    env('', `NEXT_PUBLIC_CLUSTER=mainnet-beta\nNEXT_PUBLIC_RPC_URL=${RPC}\n`); r = run(['scripts/record-position.mjs', '--cluster', 'mainnet', FW])
    t('record-position without the app\'s addresses: "the app\'s addresses are missing or malformed", not "not a token of this launchpad"', r.status !== 0 && /the app's addresses are missing or malformed: NEXT_PUBLIC_BURN_PROGRAM/.test(r.out) && !/not a token of this launchpad/.test(r.out), String(r.status))
    // (record-position's comparison of the row's position with ours: RUN in section 20)
    env()
    // the ANT's two side accounts absent while --owner expects them
    await mode({ arns: { name: 'nippin', ant: ANT, owner: OWNER, lastKnownOwner: OWNER, target: 'honestDoc10000000000000000000000000000000000', controllers: [], noControllers: true, noConfig: true } }); r = run(AC)
    t('arns-check with --owner and NO controllers and NO config account: both marked, exit 1', r.status === 1 && /controllers\s+: \(no AntControllers account.*<<<<</.test(r.out) && /last_known_owner : \(no ant_config account\).*<<<<</.test(r.out), String(r.status))
    r = run(['ops/arns-check.mjs', 'nippin', '--rpc', RPC])
    t('…and without --owner the same absences are shown and not counted', r.status === 0 && /no AntControllers account/.test(r.out) && /no ant_config account/.test(r.out) && !/<<<<</.test(r.out), String(r.status))
    t('squad-check checks EVERY program id given, build.mjs exits 1 on its own ERROR, the paid probe stops outside its cap',
        /for \(const programArg of programArgs\)/.test(code('ops/squad-check.mjs')) && /if \(!allOk\) process\.exitCode = 1/.test(code('scripts/build.mjs')) && /NOTHING was sent\.`\); process\.exit\(2\)/.test(code('scripts/arweave-paid-probe.mjs')))
    await mode({ configOwner: '11111111111111111111111111111111' }); r = run([...CFGRB, '--rpc', RPC], CENV)
    t('--readback of a config whose bytes sit under ANOTHER owner: "NOT a DBC config", no "READ BACK RIGHT", exit 1', r.status === 1 && /NOT a DBC config: owner 1111/.test(r.out) && !/BOTH CONFIGS READ BACK RIGHT/.test(r.out), String(r.status))
    await mode({}); r = run([...CFGRB, '--rpc', RPC], CENV)
    t('…and the honest config: eighteen checks of the curve, the supply, the stored "none" fields and what the program derives, all OK', r.status === 0 && /BOTH CONFIGS READ BACK RIGHT/.test(r.out) && /the migration price is the one the threshold gives on the curve sent/.test(r.out) && ['swap_base_amount', 'migration_base_threshold', 'nothing left over', 'the version the rehearsal', 'quote_token_flag 0', 'fixed_token_supply_flag 1'].every(w => r.out.split('\n').filter(l => /^\s+OK\s/.test(l) && l.includes(w)).length === 2) && !/FAIL/.test(r.out.split('5. READBACK')[1] ?? 'FAIL'), String(r.status))
    r = run(['scripts/create-configs.mjs', '--cluster', 'mainnet', '--rpc', RPC, '--dry-run', '--send', '--payer', PAYER, '--config-sol', cfgSol.path, '--config-usdc', cfgUsdc.path, '--program-keypair', prog.path], { NIPPIN_BURN_PROGRAM: prog.pubkey }, 90_000, ENVDIR)
    t('create-configs with --dry-run AND --send: refused as a contradiction, nothing sent', r.status !== 0 && /--send and --dry-run contradict each other/.test(r.out), String(r.status))
    await mode({}); r = run(['scripts/create-configs.mjs', '--cluster', 'mainnet', '--rpc', RPC, '--dry-run', '--payer', PAYER, '--config-sol', prog.path, '--config-usdc', cfgUsdc.path, '--program-keypair', prog.path], { NIPPIN_BURN_PROGRAM: prog.pubkey }, 90_000, ENVDIR)
    t('create-configs with the money program\'s keypair as a config keypair: refused, no "DRY RUN CLEAN"', r.status !== 0 && /is the money program's keypair/.test(r.out) && !/DRY RUN CLEAN/.test(r.out), String(r.status))
    // a run that sends says --send: without it the table script and the upload send nothing, and the probe spends nothing
    {
        const sentCount = async () => ((await (await fetch(RPC + '/__sent', { headers: { connection: 'close' } })).json()) as unknown[]).length
        env(); await mode({ alt: true }); r = run(['scripts/create-lookup-table.mjs', '--keypair', PAYER, '--freeze', '--yes'], {}, 90_000)
        t('create-lookup-table with a --keypair, --freeze and --yes and NO --send: "no --send: nothing sent", exit 0 — no table, nothing sent', r.status === 0 && /^no --send: nothing sent\./m.test(r.out) && !/^creating/m.test(r.out) && await sentCount() === 0, String(r.status))
        r = run(['scripts/create-lookup-table.mjs', '--send', '--dry-run', '--keypair', PAYER])
        t('…with --send AND --dry-run: refused as a contradiction', r.status === 1 && /--send and --dry-run contradict each other/.test(r.out) && await sentCount() === 0, String(r.status))
        r = run(['scripts/create-lookup-table.mjs', '--send', '--freeze', '--yes'], {}, 90_000)
        t('…with --send and no --keypair: "--send needs --keypair", exit 1, nothing sent', r.status === 1 && /--send needs --keypair/.test(r.out) && await sentCount() === 0, String(r.status))
        r = run(['scripts/upload-site.mjs', '--keypair', PAYER])
        t('upload-site with a --keypair and NO --send is not the upload: no "this is the upload" (the run stops at the localhost endpoint, before any build)', r.status === 1 && !/this is the upload/.test(r.out) && /names localhost in a mainnet build/.test(r.out), String(r.status))
        r = run(['scripts/upload-site.mjs', '--send'])
        t('…with --send and no --keypair: "--send needs --keypair", exit 1 — nothing built', r.status === 1 && /--send needs --keypair/.test(r.out) && !/^build$/m.test(r.out), String(r.status))
        await mode({ balance: 1_000_000_000 }); r = run(['scripts/arweave-paid-probe.mjs', PAYER], { SOLANA_RPC: RPC }, 60_000)
        const contradiction = run(['scripts/arweave-paid-probe.mjs', PAYER, '--send', '--dry-run'], { SOLANA_RPC: RPC }, 60_000)
        t('the paid probe without --send: the payer and its balance, "no --send: nothing sent, nothing spent", exit 0 — and --send with --dry-run is refused', r.status === 0 && /^\s+payer\s+\S{32,44}\s+1\.000000 SOL$/m.test(r.out) && /^no --send: nothing sent, nothing spent\./m.test(r.out) && !/THE QUOTE/.test(r.out) && contradiction.status === 2 && /contradict each other/.test(contradiction.out), `${r.status} / ${contradiction.status}`)
        await mode({})
    }

    console.log(`\n9. THE CHECKS AROUND THE TESTED ONES\n${line()}`)
    {
        const TABLE = 'BB2fd5DT4KkihiHBwdFCVwRv9cbnzyiMtRCdTZzknb4q', OTHER_CHAIN = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
        const INIT = ['scripts/initialize.mjs', '--cluster', 'mainnet', '--payer', PAYER], HOUR = ['scripts/record-hour.mjs', '--cluster', 'mainnet', '--payer', PAYER]
        const MAKE = ['scripts/create-lookup-table.mjs', '--send', '--keypair', PAYER, '--freeze', '--yes']
        const sentNow = async () => (await (await fetch(RPC + '/__sent', { headers: { connection: 'close' } })).json()) as { names: string[]; options: Record<string, unknown> | null }[]
        // --- the table
        await mode({ tableAuthority: FW }); env(); r = run(['scripts/create-lookup-table.mjs', '--check', TABLE])
        t('--check on a complete table that is NOT frozen: "NOT YET … NOT frozen" and the command that freezes it, with this table\'s address and the key of the authority the report names; exit 2 (the checklist reads the exit code), no pin printed',
            r.status === 2 && /NOT YET: complete — NOT frozen/.test(r.out) && r.out.includes(`authority  ${FW}`) && r.out.includes(`To freeze it: --send --keypair <the key of that authority> --extend ${TABLE} --freeze.`) && !/Run again|<table>/.test(r.out) && !/NEXT_PUBLIC_LOOKUP_TABLE_HASH=/.test(r.stdout), String(r.status))
        await mode({ alt: true, altDropFreeze: true }); r = run(MAKE, {}, 180_000)
        t('the table made and filled, its freeze CONFIRMED and not applied: "the freeze did not take", exit 1 — no "frozen", no DONE', r.status === 1 && /freeze: confirmed/.test(r.out) && /the freeze did not take: the table still has an authority/.test(r.out) && !/frozen: no authority remains/.test(r.out) && !/^DONE/m.test(r.out), String(r.status))
        await mode({ alt: true }); r = run(MAKE, {}, 180_000)
        const made = (r.out.match(/^DONE\. The table ([1-9A-HJ-NP-Za-km-z]{32,44}) holds 125 addresses and is frozen\./m) ?? [])[1] ?? ''
        t('the same run on an honest chain, to its end: 125 addresses, "frozen: no authority remains", DONE naming the table, `--check <table>` and the pin, exit 0',
            r.status === 0 && made !== '' && /frozen: no authority remains/.test(r.out) && r.out.includes(`--check ${made}`) && /NEXT_PUBLIC_LOOKUP_TABLE_HASH=/.test(r.out.split('DONE. The table')[1] ?? ''), String(r.status))
        t('… every one of its transactions sent WITH the endpoint\'s preflight simulation', (await sentNow()).length >= 3 && (await sentNow()).every(e => e.options !== null && e.options.skipPreflight !== true), `${(await sentNow()).length} sent`)
        r = run(['scripts/create-lookup-table.mjs', '--check', made || TABLE])
        t('… and --check on the table it made: exit 0, the last line the pin of the very 125 addresses the environment wants', r.status === 0 && made !== '' && (r.stdout.trim().split('\n').pop() ?? '') === `NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}`, (r.stdout.trim().split('\n').pop() ?? '').slice(0, 60))
        // --- the chain: an endpoint that answers with another chain's genesis hash is not mainnet for ANY script that sends
        await mode({ genesis: OTHER_CHAIN }); env(); r = run(CHK)
        t('--check-env against an endpoint of another chain: FAIL "is not a mainnet endpoint (genesis …)", exit 1', r.status === 1 && r.out.includes(`is not a mainnet endpoint (genesis ${OTHER_CHAIN})`), String(r.status))
        r = run(['scripts/create-configs.mjs', '--cluster', 'mainnet', '--rpc', RPC, '--dry-run', '--payer', PAYER, '--config-sol', cfgSol.path, '--config-usdc', cfgUsdc.path, '--program-keypair', prog.path], { NIPPIN_BURN_PROGRAM: prog.pubkey }, 90_000, ENVDIR)
        t('create-configs (the step nothing undoes) against another chain: FAIL on the genesis hash, "STOP: wrong cluster — nothing sent", exit 2', r.status === 2 && /FAIL\s+the endpoint is on the cluster named \(genesis hash\)/.test(r.out) && /wrong cluster — nothing sent/.test(r.out) && !/DRY RUN CLEAN/.test(r.out), String(r.status))
        const refusals = [INIT, HOUR, ['scripts/record-position.mjs', '--cluster', 'mainnet', FW], LT].map(a => run(a))
        t('initialize, record-hour, record-position and the table script refuse that endpoint too, each before it reads an account', refusals.every(x => x.status !== 0 && /genesis/.test(x.out) && !/DRY RUN OK|WHAT EXISTS/.test(x.out)), refusals.map(x => x.status).join('/'))
        // --- initialize: the payer, and the seed read back on the run that SENT it
        await mode({ hide: HIDE, balance: 1_000_000 }); r = run(INIT)
        t('initialize, dry run, a payer holding 0.001 SOL: FAIL "is funded", ABORTED, exit 1', r.status === 1 && /FAIL\s+the payer \S+ is funded\s+0\.0010 SOL/.test(r.out) && /ABORTED: nothing sent/.test(r.out), String(r.status))
        await mode({ hide: HIDE, balance: 30_000_001 }); r = run(INIT)
        t('… one lamport over 0.03 SOL goes on: DRY RUN OK', r.status === 0 && /OK\s+the payer \S+ is funded/.test(r.out) && /DRY RUN OK/.test(r.out), String(r.status))
        await mode({ hide: HIDE, materializeOnConfirm: true, statsFresh: true, seedPct: 94 }); r = run([...INIT, '--send'], {}, 90_000)
        t('initialize --send that reads its own seed back at 94% of the reserve: FAIL "nor more than 5% below it, on the run that sent `initialize`", exit 1', r.status === 1 && /FAIL\s+…nor more than 5% below it, on the run that sent `initialize`\s+the seed [\d.]+ SOL is 94\.0% of the live reserve/.test(r.out) && !/^DONE/m.test(r.out), String(r.status))
        await mode({ hide: HIDE, materializeOnConfirm: true, statsFresh: true, seedPct: 96 }); r = run([...INIT, '--send'], {}, 90_000)
        t('… and at 96%: OK, DONE, exit 0 — sent with the preflight simulation', r.status === 0 && /OK\s+…nor more than 5% below it/.test(r.out) && /^DONE: both programs initialised/m.test(r.out) && (await sentNow()).length === 1 && (await sentNow())[0].options !== null && (await sentNow())[0].options!.skipPreflight !== true, String(r.status))
        // --- record-hour: what it aims at without --target, and what its last read-back decides
        await mode({ historyCoverage: 10 }); r = run(HOUR)
        const have = Number((r.out.match(/(\d+) of the last 60 minutes carry a recorded price/) ?? [])[1])
        t('record-hour without --target aims at the program\'s 30 minutes: with N recorded, "until 30 are covered (≈ 30 − N minutes from now)"',
            r.status === 0 && /target: 30 of the last 60 minutes/.test(r.out) && have >= 8 && have <= 11 && r.out.includes(`until 30 are covered (≈ ${30 - have} minutes from now)`) && !/covered already/.test(r.out), `${have} recorded`)
        await mode({ historyCoverageSeq: [45, 45, 10], potBalance: 5_000_000_000 }); r = run([...HOUR, '--send'], {}, 90_000)
        t('record-hour --send whose LAST read-back shows 10 minutes where 30 were asked: FAIL "30 of the last 60 minutes are covered", exit 1 — no DONE', r.status === 1 && /FAIL\s+30 of the last 60 minutes are covered\s+10 covered/.test(r.out) && !/^DONE/m.test(r.out), String(r.status))
        // --- record-position, further than its environment: the graduated token of the fake, its position named
        const grad = ((await (await fetch(RPC + '/__tokens', { headers: { connection: 'close' } })).json()) as { mint: string; position: string | null; migrated: boolean }[]).find(x => x.migrated && x.position)!
        const POS = ['scripts/record-position.mjs', '--cluster', 'mainnet', grad.mint, '--position', grad.position!]
        await mode({}); r = run(POS)
        t('record-position, dry run, the position named: a DAMM position of this pool with locked liquidity, its NFT held by the claimer PDA — simulated, DRY RUN OK',
            r.status === 0 && /OK\s+… of this DAMM pool/.test(r.out) && /OK\s+… with permanently locked liquidity\s+1000000000000/.test(r.out) && /OK\s+… whose NFT the claimer PDA holds/.test(r.out) && /record_position simulates clean/.test(r.out) && /DRY RUN OK: nothing sent/.test(r.out), String(r.status))
        await mode({ positionNftOwner: FW }); r = run(POS)
        t('… the same position with its NFT held by a STRANGER: FAIL, "the named position is not ours", exit 1, nothing simulated', r.status === 1 && /FAIL\s+… whose NFT the claimer PDA holds\s+ETBJtqgQ/.test(r.out) && /the named position is not ours/.test(r.out) && !/simulates clean/.test(r.out), String(r.status))
        await mode({}); r = run(['scripts/record-position.mjs', '--cluster', 'mainnet', grad.mint, '--position', FW])
        t('… and an address that is no position at all: "not a position", exit 1', r.status === 1 && /FAIL\s+--position is a DAMM v2 position account/.test(r.out) && /not a position/.test(r.out), String(r.status))
        // record-position's own send — a refused send is a sentence, not a stack trace; an endpoint that gives no verdict is left after the cap
        await mode({ sendError: { code: -32002, message: 'Transaction simulation failed: Blockhash not found' } }); r = run([...POS, '--send', '--keypair', PAYER], {}, 60_000)
        t('record-position --send whose send is refused: "the send did not come back", exit 1, no stack trace', r.status === 1 && /the send did not come back/.test(r.out) && !/\n\s+at .*\(file:|node:internal/.test(r.out), String(r.status))
        await mode({ ...liar }); r = run([...POS, '--send', '--keypair', PAYER], CAP, 90_000)
        t('record-position --send against the careful liar: "no verdict 4 s after the send", exit 1', r.status === 1 && /no verdict 4 s after the send/.test(r.out), String(r.status))
    }

    console.log(`\n10. EVERY SCRIPT IS READ BY ITS INTERPRETER ONCE\n${line()}`)
    {
        const list = (dir: string, ext: string) => readdirSync(join(root, dir)).filter(f => f.endsWith(ext)).map(f => `${dir}/${f}`)
        const mjs = [...list('scripts', '.mjs'), ...list('ops', '.mjs'), ...list('rehearsal', '.mjs'), ...list('tests/fixtures', '.mjs'), 'tests/run.mjs', 'install-check.mjs', 'next.config.mjs']
        const sh = [...list('scripts', '.sh'), ...list('rehearsal', '.sh')]
        const plain = { encoding: 'utf8' as const, timeout: 30_000 }
        const broken = mjs.filter(f => spawnSync(process.execPath, ['--check', join(root, f)], plain).status !== 0).concat(sh.filter(f => spawnSync('bash', ['-n', join(root, f)], plain).status !== 0))
        t(`every script parses: ${mjs.length} .mjs files and ${sh.length} .sh files, the ones no other stage loads among them`,
            broken.length === 0 && ['scripts/verify.mjs', 'scripts/compare.mjs', 'scripts/arweave-paid-probe.mjs', 'ops/repoint-ant.mjs', 'rehearsal/fetch-mainnet.mjs'].every(f => mjs.includes(f)) && ['scripts/make-zip.sh', 'rehearsal/validator.sh', 'rehearsal/idl.sh', 'rehearsal/throwaway.sh'].every(f => sh.includes(f)), broken.join(', '))
        const shell = { ...process.env, NEXT_PUBLIC_CLUSTER: 'localnet', NEXT_PUBLIC_RPC_URL: 'http://127.0.0.1:8899', NEXT_PUBLIC_LOOKUP_TABLE: 'BB2fd5DT4KkihiHBwdFCVwRv9cbnzyiMtRCdTZzknb4q', NEXT_PUBLIC_LOOKUP_TABLE_HASH: 'ab'.repeat(32),
            NEXT_PUBLIC_CONFIG_SOL: FW, NEXT_PUBLIC_CONFIG_USDC: FW, NEXT_PUBLIC_BURN_PROGRAM: FW, NEXT_PUBLIC_REGISTRY_PROGRAM: FW, NEXT_PUBLIC_APP_FEE_WALLET: FW, NIPPIN_BURN_PROGRAM: FW }
        const inShell = spawnSync(process.execPath, [join(root, 'tests', 'run.mjs'), 'swap.test'], { cwd: root, encoding: 'utf8', timeout: 120_000, env: shell })
        t('a test started from a shell that exports the app\'s variables (the rehearsal\'s shell) runs as in a clean one: swap.test passes there', inShell.status === 0 && /THE SWAP HOLDS/.test(inShell.stdout ?? ''), `exit ${inShell.status}`)
        const PORT2 = PORT + PORT2_OFFSET, RPC2 = `http://127.0.0.1:${PORT2}`
        const fake2 = spawn(process.execPath, [...TYPES, FAKE, String(PORT2), `fake:${PORT2}`], { stdio: 'ignore', env: { ...process.env, FAKE_BASE_TIME } })
        try {
            let started = false
            for (let i = 0; i < 60 && !started; i++) { try { started = (await fetch(RPC2, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' })).ok } catch { await new Promise(r => setTimeout(r, 500)) } }
            const poolOf = async (url: string) => { const tk = ((await (await fetch(url + '/__tokens', { headers: { connection: 'close' } })).json()) as { pool: string }[])[0]; const a = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [tk.pool, { encoding: 'base64' }] }) })).json() as { result: { value: { data: [string, string] } | null } }; return a.result.value?.data[0] ?? '' }
            await mode({})
            const one = await poolOf(RPC), two = started ? await poolOf(RPC2) : ''
            t('a second instance of the fake chain given the same FAKE_BASE_TIME serves the same pool, byte for byte (two endpoints of one chain)', started && one.length > 100 && one === two, started ? `${one.length} characters of base64` : 'the second instance did not start')
        } finally { fake2.kill() }
    }

    console.log(`\n10a. THE ZIP SCRIPT ON A TOY TREE: WHAT STAYS OUT BY NAME, AND WHAT STOPS IT\n${line()}`)
    if (spawnSync('zip', ['-v'], { encoding: 'utf8' }).status !== 0) console.log('  —     no `zip` on this machine: the zip script is parsed above and not run')
    else {
        const TOY = mkdtempSync(join(tmpdir(), 'nippin-zip-test-')), P = join(TOY, 'proj'), W = join(TOY, 'work')
        try {
            const put = (rel: string, text: string) => { mkdirSync(join(P, rel, '..'), { recursive: true }); writeFileSync(join(P, rel), text) }
            mkdirSync(join(P, 'scripts'), { recursive: true }); copyFileSync(join(root, 'scripts', 'make-zip.sh'), join(P, 'scripts', 'make-zip.sh'))
            const key64 = JSON.stringify(Array.from({ length: 64 }, (_, i) => (i * 37 + 11) % 256))
            put('README.md', 'toy\n'); put('docs/a.md', 'a\n'); put('lib/x.ts', 'export const x = 1\n'); put('.gitignore', 'out\n'); put('.env.local.example', 'A=\n'); put('scripts/out/note.txt', 'a text in a folder NAMED out\n')
            put('docs/numbers.json', JSON.stringify(Array.from({ length: 63 }, (_, i) => i)))                       // 63 numbers: no keypair
            put('burn-program/configs-created.mainnet.json', '{"rpc":"https://rpc.example.invalid/path"}\n'); put('configs-created.localnet.json', '{}\n'); put('rehearsal/state.json', '{}\n')
            put('ops/throwaway/Cargo.toml', '[package]\n'); put('ops/throwaway/target/deploy/throwaway.so', 'x'); put('ops/throwaway/target/release/deps/x.d', 'x'); put('ops/throwaway/target/deploy/throwaway-keypair.json', key64)
            put('.env.local', 'A=1\n'); put('ops/deploy-keypair.json', key64); put('out/index.html', 'x'); put('node_modules/p/i.js', 'x'); put('test-ledger/genesis.bin', 'x'); put('sub/test-ledger/rocksdb/x', 'x'); put('tsconfig.tsbuildinfo', '{}')
            const LITTER = ['lib/run.log', 'old.zip', 'docs/pack.tgz', 'lib/x.ts.orig', 'lib/x.swp', 'docs/Thumbs.db', '__MACOSX/lib/x.ts', 'SHA256SUMS']
            const BUILT = ['rehearsal/keys/trader.json', 'rehearsal/ledger/rocksdb/000001.sst', '.next/cache/x', 'burn-program/target/deploy/a.so', 'rehearsal/attack-wrapper/target/x.d', 'ops/node_modules/p/i.js', '.git/HEAD']
            for (const rel of LITTER) put(rel, 'x\n')
            for (const rel of BUILT) put(rel, rel.endsWith('trader.json') ? key64 : 'x\n')
            const zip = () => { const z = spawnSync('bash', [join(P, 'scripts', 'make-zip.sh'), W, 'toy.zip'], { encoding: 'utf8', timeout: 60_000 }); return { status: z.status, out: (z.stdout ?? '') + (z.stderr ?? '') } }
            const packed = () => String(readFileSync(join(W, 'SHA256SUMS'), 'utf8')).trim().split('\n').map(l => l.split('  ')[1]).sort()
            const sumOf = () => createHash('sha256').update(readFileSync(join(W, 'toy.zip'))).digest('hex')
            let z = zip(); const z0 = z
            const WANT = ['./.env.local.example', './.gitignore', './README.md', './docs/a.md', './docs/numbers.json', './lib/x.ts', './ops/throwaway/Cargo.toml', './scripts/make-zip.sh', './scripts/out/note.txt']
            t('a build of the throwaway program left in its own folder (ops/throwaway/target: the binary, the dependency files) stays out of the zip; its source goes in', z0.status === 0 && !packed().some(f => f.includes('throwaway/target')) && packed().includes('./ops/throwaway/Cargo.toml'), z0.status === 0 ? packed().filter(f => f.includes('throwaway')).join(' ') : `exit ${z0.status}`)
            t('the toy tree is packed: exactly the nine source files — a folder NAMED out below the root is source like any other', z.status === 0 && existsSync(join(W, 'toy.zip')) && packed().join(' ') === WANT.join(' '), z.status === 0 ? packed().filter(f => !WANT.includes(f)).join(' ') || `${packed().length} files` : z.out.slice(-200))
            t(`… with ${LITTER.length} pieces of litter (a log, an old zip, a .tgz, an .orig, a .swp, Thumbs.db, __MACOSX, an old SHA256SUMS) and ${BUILT.length} folders of a build, a rehearsal or git lying in the tree: none of them packed`,
                z.status === 0 && LITTER.length === 8 && BUILT.length === 7 && [...LITTER, ...BUILT].every(rel => existsSync(join(P, rel))) && ![...LITTER, ...BUILT].some(rel => packed().includes(`./${rel}`)) && packed().length === 9, packed().filter(x => !WANT.includes(x)).join(' '))
            t('… left out by name, wherever they lie: both configs-created.*.json, rehearsal/state.json, .env.local, the *-keypair.json, out/, node_modules/, both test-ledger folders, tsconfig.tsbuildinfo',
                z.status === 0 && !packed().some(f => /configs-created|state\.json|\.env\.local$|keypair|^\.\/out\/|node_modules|test-ledger|tsbuildinfo/.test(f)) && /left out by name:.*burn-program\/configs-created\.mainnet\.json/.test(z.out), (z.out.match(/note: present in the tree[^\n]*/) ?? [''])[0].slice(0, 150))
            const first = z.status === 0 ? sumOf() : ''; z = zip()
            t('the same tree gives the same zip: two runs, one sha256', z.status === 0 && first !== '' && sumOf() === first, first.slice(0, 16))
            rmSync(W, { recursive: true, force: true })
            put('docs/launch.json', key64); z = zip()
            t('a .json that is an array of 64 numbers, under any name (docs/launch.json): STOP naming it, "nothing written", exit 1, no zip', z.status === 1 && /STOP: a \.json file that is an array of 64 numbers[^\n]*\.\/docs\/launch\.json/.test(z.out) && /nothing written/.test(z.out) && !existsSync(join(W, 'toy.zip')), String(z.status))
            rmSync(join(P, 'docs', 'launch.json')); put('lib/.DS_Store', 'x'); z = zip()
            t('a .DS_Store is litter: left out silently, the zip is written', z.status === 0 && packed().join(' ') === WANT.join(' '), String(z.status))
            rmSync(W, { recursive: true, force: true }); rmSync(join(P, 'lib', '.DS_Store')); put('lib/.notes', 'x'); z = zip()
            t('any other hidden file: STOP naming it, nothing written', z.status === 1 && /STOP: hidden file\(s\): \.\/lib\/\.notes/.test(z.out) && !existsSync(join(W, 'toy.zip')), String(z.status))
            rmSync(W, { recursive: true, force: true }); rmSync(join(P, 'lib', '.notes')); symlinkSync(join(P, 'README.md'), join(P, 'docs', 'link.md')); z = zip()
            t('a symbolic link: STOP, nothing written', z.status === 1 && /STOP: symbolic link\(s\): \.\/docs\/link\.md/.test(z.out) && !existsSync(join(W, 'toy.zip')), String(z.status))
            rmSync(join(P, 'docs', 'link.md')); const ACCENT = `docs/caf${String.fromCharCode(233)}.md`; put(ACCENT, 'x\n'); z = zip()
            t('a name with a byte outside printable ASCII (docs/café.md): STOP with the count, nothing written', z.status === 1 && /STOP: 1 name\(s\) with a byte outside printable ASCII/.test(z.out) && /nothing written/.test(z.out) && !existsSync(join(W, 'toy.zip')), String(z.status))
            rmSync(join(P, ACCENT)); put('docs/Notes.md', 'x\n'); put('docs/notes.md', 'y\n')
            const folds = readdirSync(join(P, 'docs')).filter(n => n.toLowerCase() === 'notes.md').length < 2   // a file system that folds case holds one of the two: nothing to stop
            z = zip()
            t('two names that differ only in case (docs/Notes.md, docs/notes.md — one of them is lost on a Mac or on Windows): STOP naming the pair, nothing written',
                folds ? z.status === 0 : z.status === 1 && /STOP: names that differ only in case: \.\/docs\/notes\.md/.test(z.out) && !existsSync(join(W, 'toy.zip')), folds ? 'this file system folds case: the pair cannot exist here' : String(z.status))
            rmSync(W, { recursive: true, force: true }); for (const n of readdirSync(join(P, 'docs')).filter(n => n.toLowerCase() === 'notes.md')) rmSync(join(P, 'docs', n))
            const inside = spawnSync('bash', [join(P, 'scripts', 'make-zip.sh'), join(P, 'inside'), 'toy.zip'], { encoding: 'utf8', timeout: 60_000 })
            t('a work folder inside the project is refused before anything is created', inside.status === 2 && !existsSync(join(P, 'inside')))
        } finally { rmSync(TOY, { recursive: true, force: true }) }
    }
    console.log(`\n10b. THE EXPORT SERVED BY THE TREE'S OWN SCRIPT; THE CHECKSUM LIST UPLOADED WITH THE SITE\n${line()}`)
    {
        const text = (rel: string) => String(readFileSync(join(root, rel), 'utf8'))
        const BASE = mkdtempSync(join(tmpdir(), 'nippin-serve-test-')), OUT = join(BASE, 'out')
        try {
            mkdirSync(join(OUT, '_next', 'static'), { recursive: true })
            writeFileSync(join(OUT, 'index.html'), '<title>lobby</title>'); writeFileSync(join(OUT, 'catalog.html'), '<title>catalog</title>'); writeFileSync(join(OUT, '404.html'), '<title>not here</title>')
            writeFileSync(join(OUT, '_next', 'static', 'a.js'), 'console.log(1)'); writeFileSync(join(OUT, 'SHA256SUMS'), 'abc  index.html\n'); writeFileSync(join(OUT, '..', 'outside.txt'), 'not the export')
            const mod = await import(join(root, 'scripts', 'serve-out.mjs')) as { serveOut: (o: { dir: string; port: number }) => Promise<{ port: number; host: string; close: () => Promise<void> }> }
            const s = await mod.serveOut({ dir: OUT, port: 0 })
            const get = async (path: string) => { const res = await fetch(`http://127.0.0.1:${s.port}${path}`, { headers: { connection: 'close' } }); return { status: res.status, type: res.headers.get('content-type') ?? '', body: await res.text() } }
            const [home, page, slash, js, sums, none, deep] = [await get('/'), await get('/catalog'), await get('/catalog/'), await get('/_next/static/a.js'), await get('/SHA256SUMS'), await get('/nothing'), await get('/a/b/c')]
            t('serve-out: "/" is the index, "/catalog" the page of that name (as the manifest\'s keys make it on a gateway), a script its file with its type',
                home.status === 200 && /lobby/.test(home.body) && /text\/html/.test(home.type) && page.status === 200 && /catalog/.test(page.body) && js.status === 200 && js.body === 'console.log(1)' && /javascript/.test(js.type), `${home.status} ${page.status} ${js.status} ${js.type}`)
            t('…the checksum list is served as text, and a path the export has no file at is the fallback page with status 404', sums.status === 200 && /text\/plain/.test(sums.type) && sums.body.startsWith('abc') && [none, deep, slash].every(x => x.status === 404 && /not here/.test(x.body)), `${sums.status} ${none.status} ${deep.status} ${slash.status}`)
            // a raw request line: `fetch` would tidy the dots away before sending
            const raw = (path: string) => new Promise<string>((resolve) => { const c = connect(s.port, '127.0.0.1', () => c.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)); let got = ''; c.on('data', d => { got += d }); c.on('close', () => resolve(got)); c.on('error', () => resolve(got)) })
            const escapes = [await raw('/../outside.txt'), await raw('/%2e%2e/outside.txt'), await raw('/..%2foutside.txt'), await raw('/_next/../../outside.txt')]
            t('…nothing outside the folder is served, however the dots are written (four spellings)', escapes.every(x => !x.includes('not the export') && / (400|404) /.test(x.split('\r\n')[0])), escapes.map(x => x.split('\r\n')[0]).join(' | '))
            const others = Object.values(networkInterfaces()).flat().filter(i => i && !i.internal && i.family === 'IPv4').map(i => i!.address)
            const reach = (host: string) => new Promise<boolean>((done) => { const c = connect({ port: s.port, host }); const end = (ok: boolean) => { c.destroy(); done(ok) }; c.setTimeout(1500, () => end(false)); c.on('connect', () => end(true)); c.on('error', () => end(false)) })
            const reached: string[] = []; for (const a of others) if (await reach(a)) reached.push(a)
            t(`…it listens on this machine only: the socket is BOUND to 127.0.0.1 (the address the system reports), a connection through another address of this machine fails (${others.length} tried) — and its source loads no package: node's own modules and the tree's args.mjs`,
                s.host === '127.0.0.1' && reached.length === 0 && [...text('scripts/serve-out.mjs').matchAll(/^import .* from '([^']+)'/gm)].every(m => m[1].startsWith('node:') || m[1] === './args.mjs') && !/\brequire\(|await import\(/.test(text('scripts/serve-out.mjs')))
            await s.close()
            const r2 = run(['scripts/serve-out.mjs', '--dir', join(OUT, 'no-such-folder')], {}, 20_000)
            t('…started on a folder that is not there (no build yet): one sentence that says so, exit 1', r2.status === 1 && /no export at .*no-such-folder/.test(r2.out) && !/\n\s+at /.test(r2.out), String(r2.status))
        } finally { rmSync(BASE, { recursive: true, force: true }) }
        const guide = text('docs/mainnet-guide.md')   // the checksum list's upload — under which name, as what, after which files — is RUN in section 20
        t('the guide serves the export with the tree\'s own script', /node scripts\/serve-out\.mjs/.test(guide))
    }
    console.log(`\n11. THE COMMAND LINE: WHAT A SCRIPT DOES NOT KNOW IT REFUSES\n${line()}`)
    {
        // the script, a plausible rest of its line, one of its own flags that takes a value
        const CLI: [string, string[], string][] = [
            ['scripts/upload-site.mjs', [], '--keypair'], ['scripts/initialize.mjs', ['--cluster', 'localnet'], '--payer'], ['scripts/record-hour.mjs', ['--cluster', 'localnet'], '--target'],
            ['scripts/create-lookup-table.mjs', [], '--extend'], ['scripts/create-configs.mjs', ['--cluster', 'localnet'], '--payer'], ['scripts/record-position.mjs', ['--cluster', 'localnet'], '--position'],
            ['scripts/verify-binary.mjs', [], '--program-keypair'], ['ops/arns-check.mjs', ['nippin'], '--txid'], ['ops/repoint-ant.mjs', [], '--txid'], ['ops/squad-check.mjs', [FW], '--rpc'],
            ['rehearsal/fetch-mainnet.mjs', [], '--holder'], ['ops/memo-proposal.mjs', [FW], '--memo'], ['ops/throwaway.mjs', [FW], '--to'],
            ['rehearsal/squads.mjs', ['create'], '--keys'], ['scripts/serve-out.mjs', [], '--port'],
        ]
        const runAbs = (script: string, rest: string[]) => run([script.startsWith('rehearsal/') ? join(root, script) : script, ...rest], {}, 30_000)
        const code = (script: string) => script.startsWith('ops/') || script === 'scripts/create-configs.mjs' || script === 'rehearsal/squads.mjs' ? 2 : 1   // each script's own code for a refusal
        const named = (xs: { s: string; r: { status: number | null } }[]) => xs.map(x => `${x.s}: ${x.r.status}`).join(', ')
        const unknown = CLI.map(([s, rest]) => ({ s, r: runAbs(s, [...rest, '--no-such-flag']) }))
        t(`an unknown flag: each of the ${CLI.length} scripts with flags stops (with the exit code of its other refusals: 1, or 2 under ops/, in create-configs and in the rehearsal's multisig tool), names the flag and prints its usage`, unknown.every(x => x.r.status === code(x.s) && /unknown flag --no-such-flag/.test(x.r.out) && /usage:/.test(x.r.out)), named(unknown.filter(x => x.r.status !== code(x.s))))
        const bare = CLI.map(([s, rest, v]) => ({ s, r: runAbs(s, [...rest, v]) }))
        t('a flag without its value (the last word): stopped, "needs a value"', bare.every(x => x.r.status === code(x.s) && / needs a (value|URL)/.test(x.r.out)), named(bare.filter(x => x.r.status !== code(x.s))))
        const swallowed = CLI.map(([s, rest, v]) => ({ s, r: runAbs(s, [...rest, v, '--dry-run']) }))
        t('a flag followed by another flag: stopped — the second is not taken for the value', swallowed.every(x => x.r.status === code(x.s) && / needs a (value|URL)/.test(x.r.out)), named(swallowed.filter(x => x.r.status !== code(x.s))))
        const help = CLI.map(([s]) => ({ s, r: runAbs(s, ['--help']) }))
        t('--help: each prints its usage and exits 0', help.every(x => x.r.status === 0 && /usage:/.test(x.r.out)), named(help.filter(x => x.r.status !== 0)))
        let r = runAbs('scripts/upload-site.mjs', ['--dry-runn'])
        t('upload-site.mjs --dry-runn (a flag mistyped): stopped before its first line', r.status === 1 && /unknown flag --dry-runn/.test(r.out) && !/THE APP TO ARWEAVE/.test(r.out), String(r.status))
        r = runAbs('scripts/upload-site.mjs', ['--chek-env'])
        t('upload-site.mjs --chek-env: the same', r.status === 1 && !/THE APP TO ARWEAVE/.test(r.out), String(r.status))
        r = runAbs('scripts/initialize.mjs', ['--cluster', 'localnet', '--rpc', RPC])
        t('initialize.mjs --rpc <url>: refused, and told where this script takes its endpoint from', r.status === 1 && /unknown flag --rpc/.test(r.out) && /NEXT_PUBLIC_RPC_URL/.test(r.out), String(r.status))
        r = runAbs('scripts/create-configs.mjs', ['--cluster', 'localnet', '--readback', FW])
        t('create-configs.mjs --readback with one address of its two: stopped', r.status === 2 && r.out.includes('--readback needs a value (2 of them)'), String(r.status))
        r = runAbs('ops/arns-check.mjs', ['nippin', 'another-name'])
        t('a word too many (arns-check with two names): exit 2', r.status === 2 && /unexpected argument "another-name"/.test(r.out), String(r.status))
        const none = ['scripts/verify.mjs', 'scripts/compare.mjs', 'scripts/build.mjs'].map(s => ({ s, r: runAbs(s, ['--no-such-flag']) }))
        t('the three scripts that take no argument refuse one', none.every(x => x.r.status === 1 && /unknown flag --no-such-flag/.test(x.r.out)), named(none.filter(x => x.r.status !== 1)))
        r = runAbs('scripts/arweave-paid-probe.mjs', ['--no-such-flag'])
        t('arweave-paid-probe.mjs takes a key file, --dry-run or --send and nothing else: an unknown flag stops it', r.status === 1 && /unknown flag/.test(r.out), String(r.status))
    }
    console.log(`\n12. THE CHAIN UNDER localnet, SWAPPED CONFIGS, squad-check's EXIT CODE, THE ENDPOINT IN THE RECORD\n${line()}`)
    {
        const p2 = keyFile('k2-prog.json'), s2 = keyFile('k2-sol.json'), u2 = keyFile('k2-usdc.json')
        const CC = (cluster: string, rpc: string, ...more: string[]) => ['scripts/create-configs.mjs', '--cluster', cluster, '--rpc', rpc, '--payer', PAYER, '--config-sol', s2.path, '--config-usdc', u2.path, '--program-keypair', p2.path, ...more]
        env(); await mode({}); let r = run(CC('localnet', RPC, '--dry-run'), { NIPPIN_BURN_PROGRAM: p2.pubkey }, 90_000, ENVDIR)
        t('create-configs --cluster localnet against an endpoint that answers MAINNET\'s genesis hash: stopped as the wrong cluster', r.status !== 0 && /NOT mainnet/.test(r.out) && /wrong cluster/.test(r.out), String(r.status))
        await mode({ genesis: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' }); r = run(CC('localnet', RPC, '--dry-run'), { NIPPIN_BURN_PROGRAM: p2.pubkey }, 90_000, ENVDIR)
        t('… against any other chain (a local validator) it goes on', /OK\s+the endpoint is NOT mainnet/.test(r.out) && !/wrong cluster/.test(r.out), String(r.status))
        // a keyed --rpc URL and the record configs-created.<cluster>.json
        rmSync(join(ENVDIR, 'configs-created.mainnet.json'), { force: true })
        await mode({ confirm: 'fail', confirmErr: { Custom: 0 } }); r = run(CC('mainnet', `${RPC}/v2/SECRETKEY123?key=SECRETKEY456`, '--send', '--yes'), { NIPPIN_BURN_PROGRAM: p2.pubkey }, 90_000, ENVDIR)
        const rec = existsSync(join(ENVDIR, 'configs-created.mainnet.json')) ? String(readFileSync(join(ENVDIR, 'configs-created.mainnet.json'), 'utf8')) : ''
        t('create-configs --send with a keyed --rpc URL: the record names the endpoint\'s host and nothing of its path or query', rec.includes(`"rpc": "127.0.0.1:${PORT}"`) && !/SECRETKEY/.test(rec) && !/SECRETKEY/.test(r.out.split('record written')[1] ?? ''), rec ? (rec.match(/"rpc": "[^"]*"/)?.[0] ?? 'no rpc field') : 'no record file')
        // the two config addresses swapped in .env.local: --check-env, the table's dry run and initialize's dry run
        const SOLC = '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo', USDCC = '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7'
        env('', BASE.replace(SOLC, '@@').replace(USDCC, SOLC).replace('@@', USDCC) + `NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}\n`); await mode({})
        r = run(CHK)
        t('--check-env with the two config addresses swapped: FAIL, each config told which quote mint it holds', r.status === 1 && /NEXT_PUBLIC_CONFIG_SOL[^\n]*quote mint is EPjFWdd5/.test(r.out) && /NEXT_PUBLIC_CONFIG_USDC[^\n]*quote mint is So111111/.test(r.out), String(r.status))
        r = run(LT)
        t('… create-lookup-table --dry-run stops on them too', r.status === 1 && /config_sol[^\n]*quote mint/.test(r.out) && /config_usdc[^\n]*quote mint/.test(r.out), String(r.status))
        r = run(['scripts/initialize.mjs', '--cluster', 'mainnet', '--payer', PAYER])
        t('… and initialize\'s dry run', r.status === 1 && /FAIL\s+the SOL config\'s quote mint is wrapped SOL/.test(r.out) && /FAIL\s+the USDC config\'s quote mint is USDC/.test(r.out), String(r.status))
        // a registry id (or a money-program id) with no program behind it, and --check-env
        env('', BASE.replace('AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg', FW) + `NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}\n`); r = run(CHK)
        t('--check-env with a registry id that is a wallet, not a program: FAIL "not a deployed program"', r.status === 1 && /NEXT_PUBLIC_REGISTRY_PROGRAM[^\n]*not a deployed program/.test(r.out), String(r.status))
        env('', BASE + `NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}\n`); r = run(CHK)
        t('the control: the right environment passes --check-env, both programs read as deployed', r.status === 0 && /NEXT_PUBLIC_BURN_PROGRAM: on chain, a deployed program/.test(r.out) && /NEXT_PUBLIC_REGISTRY_PROGRAM: on chain, a deployed program/.test(r.out) && /NEXT_PUBLIC_CONFIG_SOL: [^\n]*quote mint wrapped SOL/.test(r.out), String(r.status))
        // squad-check: every "check" line counts
        const MS = Keypair.generate().publicKey.toBase58(), members = [0, 1, 2].map(() => Keypair.generate().publicKey.toBase58())
        const SQ = (over: Record<string, unknown>) => mode({ squads: { multisig: MS, members, threshold: 2, timeLock: 0, ...over }, gpa: 'none' })
        await SQ({}); r = run(['ops/squad-check.mjs', MS, '--rpc', RPC])
        t('squad-check on a multisig as the checklist wants it (2 of 3, every member with all three rights, no time lock, autonomous, rent to vault 0, no spending limit): exit 0', r.status === 0 && !/<<<<< CHECK/.test(r.out), `exit ${r.status}`)
        const cases: [string, Record<string, unknown>, RegExp][] = [
            ['a threshold of 1', { threshold: 1 }, /threshold\s+: 1 of 3 voters\s+<<<<< CHECK/],
            ['a config authority that is somebody\'s key', { configAuthority: FW }, /configAuthority[^\n]*<<<<< CHECK/],
            ['no rent collector', { rentCollector: 'none' }, /rentCollector[^\n]*<<<<< CHECK/],
            ['a member who may vote but not propose or execute', { masks: [7, 7, 2] }, /member[^\n]*vote\s+<<<<< CHECK/],
        ]
        for (const [what, over, line1] of cases) {
            await SQ(over); r = run(['ops/squad-check.mjs', MS, '--rpc', RPC])
            t(`squad-check, ${what}: the line is marked and the exit code is 1`, r.status === 1 && line1.test(r.out), `exit ${r.status}`)
        }
        await mode({ squads: { multisig: MS, members, threshold: 2, timeLock: 0 }, gpa: 'one' }); r = run(['ops/squad-check.mjs', MS, '--rpc', RPC])
        t('squad-check, a spending limit found: marked, exit 1', r.status === 1 && /spending limits[^\n]*<<<<< CHECK/.test(r.out), `exit ${r.status}`)
        await SQ({ timeLock: 172_800 }); r = run(['ops/squad-check.mjs', MS, '--rpc', RPC])
        t('squad-check, a time lock (0 at the launch, 48 hours later): printed, not marked, exit 0', r.status === 0 && /timeLock \(s\)\s+: 172800/.test(r.out) && !/<<<<< CHECK/.test(r.out), `exit ${r.status}`)
        await mode({}); env()
    }
    console.log(`\n13. install-check ON A TREE THAT IS NOT WHOLE\n${line()}`)
    {
        const COPY = join(ENVDIR, 'tree-copy')
        const SKIP = ['node_modules', 'ops/node_modules', '.next', 'out', 'burn-program/target', 'rehearsal/attack-wrapper/target', 'ops/throwaway/target', 'tsconfig.tsbuildinfo', '.env.local',
            'rehearsal/ledger', 'rehearsal/keys', '.git']
        cpSync(root, COPY, { recursive: true, filter: (src) => !SKIP.some(x => src === join(root, x)) })
        const ic = () => { const c = spawnSync(process.execPath, [join(COPY, 'install-check.mjs')], { cwd: COPY, encoding: 'utf8', timeout: 120_000 }); return { status: c.status, out: (c.stdout ?? '') + (c.stderr ?? '') } }
        const trace = (o: string) => /\n\s+at .*\((file|node):|node:internal|Node\.js v\d/.test(o)
        let c = ic()
        t('the control: the copy as it is passes (no test-id binary in it: one line says so)', c.status === 0 && /FULLY INSTALLED/.test(c.out), `exit ${c.status}`)
        renameSync(join(COPY, 'components'), join(COPY, 'components.away')); c = ic()
        t('a folder gone (components/): FAIL lines that name it, the closing line, exit 1 — no stack trace', c.status === 1 && /FAIL[^\n]*\n?[^\n]*components/.test(c.out) && /CHECK\(S\) FAILED/.test(c.out) && !trace(c.out), `exit ${c.status}${trace(c.out) ? ', a stack trace' : ''}`)
        renameSync(join(COPY, 'components.away'), join(COPY, 'components'))
        renameSync(join(COPY, 'burn-program', 'idl'), join(COPY, 'burn-program', 'idl.away')); c = ic()
        t('burn-program/idl/ gone: the same', c.status === 1 && /burn-program\/idl/.test(c.out) && /CHECK\(S\) FAILED/.test(c.out) && !trace(c.out), `exit ${c.status}${trace(c.out) ? ', a stack trace' : ''}`)
        renameSync(join(COPY, 'burn-program', 'idl.away'), join(COPY, 'burn-program', 'idl'))
        renameSync(join(COPY, 'tests'), join(COPY, 'tests.away')); c = ic()
        t('tests/ gone: the same', c.status === 1 && /CHECK\(S\) FAILED/.test(c.out) && !trace(c.out), `exit ${c.status}${trace(c.out) ? ', a stack trace' : ''}`)
        renameSync(join(COPY, 'tests.away'), join(COPY, 'tests'))
        rmSync(join(COPY, 'ops', 'arns-check.mjs')); c = ic()
        t('a file the README\'s map names is gone (ops/arns-check.mjs): FAIL, the file named', c.status === 1 && /FAIL\s+every file the README's map names exists[^\n]*\n[^\n]*ops\/arns-check\.mjs/.test(c.out), `exit ${c.status}`)
        copyFileSync(join(root, 'ops', 'arns-check.mjs'), join(COPY, 'ops', 'arns-check.mjs'))
        writeFileSync(join(COPY, 'scripts', 'extra-tool.mjs'), 'console.log(1)\n'); c = ic()
        t('a script nobody named lies in scripts/: FAIL, the file named', c.status === 1 && /FAIL\s+no file in scripts\/, ops\/, rehearsal\/ or docs\/ — or in a subfolder of them — that the README's map does not name[^\n]*\n[^\n]*scripts\/extra-tool\.mjs/.test(c.out), `exit ${c.status}`)
        rmSync(join(COPY, 'scripts', 'extra-tool.mjs')); mkdirSync(join(COPY, 'docs', 'archive')); writeFileSync(join(COPY, 'docs', 'archive', 'plan.md'), 'an old plan\n'); mkdirSync(join(COPY, 'scripts', 'old')); copyFileSync(join(root, 'scripts', 'create-configs.mjs'), join(COPY, 'scripts', 'old', 'create-configs.mjs')); c = ic()
        t('…and in a NEW SUBFOLDER of them (docs/archive/plan.md; scripts/old/create-configs.mjs, a copy of a script the map names): FAIL, both named',
            c.status === 1 && /FAIL\s+no file in scripts\/, ops\/, rehearsal\/ or docs\/ — or in a subfolder of them — that the README's map does not name[^\n]*\n[^\n]*docs\/archive\/plan\.md[^\n]*scripts\/old\/create-configs\.mjs/.test(c.out), `exit ${c.status}`)
        rmSync(join(COPY, 'docs', 'archive'), { recursive: true }); rmSync(join(COPY, 'scripts', 'old'), { recursive: true })
        writeFileSync(join(COPY, 'notes.txt'), 'x\n'); c = ic()
        t('a file at the top of the tree that belongs to nothing: FAIL, the file named', c.status === 1 && /FAIL\s+nothing at the top of the tree but what belongs there[^\n]*\n[^\n]*notes\.txt/.test(c.out), `exit ${c.status}`)
        rmSync(join(COPY, 'notes.txt'))
        { const f = join(COPY, 'rehearsal', 'mainnet', 'pump_pool_quote.json'), was = readFileSync(f, 'utf8'); writeFileSync(f, was.replace(/"lamports":(\d+)/, (_, n: string) => `"lamports":${BigInt(n) + 1n}`)); c = ic()
            t('one lamport more in the snapshot\'s pool vault (rehearsal/mainnet/pump_pool_quote.json): FAIL, the file named', c.status === 1 && /FAIL\s+the rehearsal snapshot is the bytes its manifest pins[^\n]*\n[^\n]*pump_pool_quote\.json/.test(c.out), `exit ${c.status}`)
            writeFileSync(f, was) }
        {
            const bs58 = (await import('bs58')).default
            const kp = Keypair.generate(), key = Buffer.from(kp.secretKey), seed = key.subarray(0, 32), nums = [...key]
            const undo: (() => void)[] = []
            const edit = (file: string, f: (s: string) => string) => { const p = join(COPY, file), was = String(readFileSync(p, 'utf8')), now = f(was); writeFileSync(p, now); undo.push(() => writeFileSync(p, was)); return now !== was }
            const SIGNATURE = bs58.encode(Buffer.from(Array.from({ length: 64 }, (_, i) => (i * 73 + 5) % 256)))   // 64 bytes that are no keypair: a transaction's signature
            const planted = [
                edit('docs/app.md', s => s + `\nkey: ${bs58.encode(key)}\n`),                                                     // base58, as a wallet exports it
                edit('docs/config.md', s => s + `\n${key.toString('hex')}\n`),                                                    // hex
                edit('lib/prices.ts', s => s + `\n// ${key.toString('base64')}\n`),                                               // base64
                edit('tests/run.mjs', s => s + `\n// [${[...seed].join(', ')}]\n`),                                               // the 32-byte seed alone
                edit('scripts/args.mjs', s => s + '\n/* [\n' + nums.map((n, i) => `    ${n}, // ${i}`).join('\n') + '\n] */\n'),   // one number a line, a comment after each
                edit('install-check.mjs', s => s + `\n// Uint8Array.of(${nums.join(', ')})\n`),                                   // in the check's own file, in round brackets
                edit('docs/program.md', s => s + `\nsignature ${SIGNATURE}\n`),                                                // the control: no key
                edit('lib/i18n.tsx', s => { let seen = 0; return s.replace(/^    swapMarkBelow: .*\n/gm, '').split('\n').map(l => l.startsWith('    burnAllowanceExhausted:') && ++seen === 2 ? l.replace('2%', '20%') : l).join('\n') }),
                edit('lib/amount.ts', s => s.replace('params: { maximum }', 'params: { max: maximum }')),
                edit('tsconfig.tests.json', s => s.replace('"node_modules",\n    "ops"', '"node_modules",\n    "ops",\n    "tests",\n    "rehearsal"')),
                edit('burn-program/programs/nippin-registry/src/tests.rs', s => s.replace('#[test]', '#[test]\n#[ignore]')),
                edit('lib/dbc.ts', s => s + '\nexport const withFirstBuy = (c: { creator: { createConfigAndPoolWithFirstBuy(p: object): unknown } }) => c.creator.createConfigAndPoolWithFirstBuy({})\n'),
                edit('burn-program/programs/nippin-registry/src/lib.rs', s => s.replace('Pubkey::from_str_const(env!("NIPPIN_DAMM_MIGRATION_CONFIG"))', 'Pubkey::from_str_const("11111111111111111111111111111111")')),
                edit('app/layout.tsx', s => s.replace(`"img-src 'self' blob: data:",`, `"img-src 'self' blob: data: https://arweave.net",`)),
                edit('.env.local.example', s => s + '\nNEXT_PUBLIC_NOBODY_READS_THIS=\n'),
                edit('rehearsal/mainnet/manifest.json', s => { const m = JSON.parse(s) as { accounts: Record<string, unknown> }; delete m.accounts.usdc_mint; return JSON.stringify(m, null, 1) }),
            ]
            writeFileSync(join(COPY, 'public', 'admin.html'), '<html></html>\n'); undo.push(() => rmSync(join(COPY, 'public', 'admin.html')))
            const AWAY = join(ENVDIR, 'usdc_mint.away.json'); renameSync(join(COPY, 'rehearsal', 'mainnet', 'usdc_mint.json'), AWAY); undo.push(() => renameSync(AWAY, join(COPY, 'rehearsal', 'mainnet', 'usdc_mint.json')))
            c = ic()
            const fail = (name: RegExp) => { const m = c.out.match(new RegExp(`FAIL\\s+${name.source}[^\\n]*\\n([^\\n]*)`)); return m ? m[1] || ' ' : '' }
            const secret = fail(/no file carries a secret key/)
            t('a secret key in SIX spellings, one a file (base58, hex, base64, the 32-byte seed as an array, one number a line with comments, Uint8Array.of(…) in install-check.mjs itself): FAIL, all six files named',
                planted.every(Boolean) && c.status === 1 && ['docs/app.md', 'docs/config.md', 'lib/prices.ts', 'tests/run.mjs', 'scripts/args.mjs', 'install-check.mjs'].every(f => secret.includes(f)), secret.trim().slice(0, 110) || 'the line did not fail')
            t('…and a transaction\'s signature in base58 — 64 bytes that are no keypair — is not taken for one (docs/program.md is not named)', secret !== '' && !secret.includes('docs/program.md'))
            t('a sentence the code asks for and neither language has (swapMarkBelow): FAIL, the key named', fail(/every key the code asks for exists in both languages/).includes('swapMarkBelow'), fail(/every key the code asks for exists in both languages/).trim().slice(0, 100))
            t('a sentence handed another name than its {placeholder} (lib/amount.ts: { max } for {maximum}): FAIL, the file named', fail(/every sentence is handed the figures it wants/).includes('lib/amount.ts'), fail(/every sentence is handed the figures it wants/).trim().slice(0, 100))
            t('a sentence that says 2% in English and 20% in Chinese (burnAllowanceExhausted): FAIL, the key named', fail(/every sentence carries the same digits in both languages/).includes('burnAllowanceExhausted'), fail(/every sentence carries the same digits in both languages/).trim().slice(0, 100))
            t('a file added to public/ (admin.html — everything there is published with the site): FAIL', fail(/public\/ holds its \d+ files and no other/).includes('admin.html'), fail(/public\/ holds its \d+ files and no other/).trim().slice(0, 100))
            t('tests/ and rehearsal/ taken out of the type check (tsconfig.tests.json): FAIL', fail(/the tests, the rehearsal and the adversarial run are type-checked/) !== '')
            t('a Rust test of the registry marked #[ignore] (the gate would run 24 and say nothing): FAIL', fail(/the Rust tests are the number the gate runs/) !== '', fail(/the Rust tests are the number the gate runs/).trim().slice(0, 100))
            t('a snapshot account taken out TOGETHER with its manifest entry (usdc_mint — the manifest then pins what is there): FAIL, 37 of 38', fail(/the rehearsal snapshot is complete/) !== '' && /\(9 and 37\)/.test(c.out))
            const sdk = await import('@meteora-ag/dynamic-bonding-curve-sdk')
            const builders = [sdk.PartnerService, sdk.CreatorService, sdk.PoolService, sdk.MigrationService, sdk.StateService].flatMap(service => Object.getOwnPropertyNames(service.prototype)).filter(n => /^create\w*FirstBuy/.test(n))
            t('a first-buy builder in the app BESIDE its own `createPool` (lib/dbc.ts: `createConfigAndPoolWithFirstBuy`, one of the SDK\'s six): FAIL', builders.length === 6 && builders.includes('createConfigAndPoolWithFirstBuy')
                && fail(/no dev buy: the build script says so/) !== '' && /\.createPool\(/.test(readFileSync(join(COPY, 'lib', 'dbc.ts'), 'utf8')), builders.join(', '))
            t('the registry program without its pin of the DAMM migration config: FAIL, what each program pins named', /registry: NIPPIN_CONFIG_SOL NIPPIN_CONFIG_USDC NIPPIN_BURN_PROGRAM$/.test(fail(/both programs pin the two configs and the DAMM migration config/).trim()), fail(/both programs pin the two configs and the DAMM migration config/).trim().slice(0, 160))
            t('a gateway added to the CSP\'s img-src (app/layout.tsx): FAIL, the directive as it stands named', fail(/an image is drawn from the app's own files/).includes('https://arweave.net'), fail(/an image is drawn from the app's own files/).trim().slice(0, 100))
            t('a variable in .env.local.example that no file of the app reads: FAIL, the variable named', /unread: NEXT_PUBLIC_NOBODY_READS_THIS/.test(fail(/every NEXT_PUBLIC_ variable the app or a launch script reads is in \.env\.local\.example/)), fail(/every NEXT_PUBLIC_ variable the app or a launch script reads is in \.env\.local\.example/).trim().slice(0, 100))
            for (const u of undo.reverse()) u()
            const gone = edit('install-check.mjs', s => s.split('\n').filter(l => !/^\s+check\('no file carries a secret key/.test(l)).join('\n')); c = ic()
            t('one of the check\'s OWN lines deleted (the secret scan): FAIL — the line "this check ran its own … lines" names how many ran', gone && c.status === 1 && /FAIL\s+this check ran its own \d+ lines[^\n]*\n\s+\d+ ran/.test(c.out), (c.out.match(/FAIL\s+this check ran[^\n]*\n[^\n]*/) ?? ['(no such line)'])[0].replace(/\s+/g, ' ').slice(0, 110))
            undo.at(-1)!()
        }
        c = ic()
        t('put right again, the copy passes', c.status === 0 && /FULLY INSTALLED/.test(c.out), `exit ${c.status}`)
        // a build of the throwaway program left in ITS folder: cargo-build-sbf writes a program keypair beside the binary — the third build
        // folder is read no more than the other two (git ignores it, the zip leaves it out: section 10a)
        mkdirSync(join(COPY, 'ops', 'throwaway', 'target', 'deploy'), { recursive: true }); writeFileSync(join(COPY, 'ops', 'throwaway', 'target', 'deploy', 'throwaway-keypair.json'), JSON.stringify(Array.from({ length: 64 }, (_, i) => (i * 37 + 11) % 256))); c = ic()
        t('a build of the throwaway left in ops/throwaway/target (its program keypair beside the binary): the gate\'s scan skips the folder as it skips the other two build folders', c.status === 0 && /FULLY INSTALLED/.test(c.out), `exit ${c.status}: ${(c.out.match(/FAIL[^\n]*\n[^\n]*/) ?? [''])[0].replace(/\s+/g, ' ').slice(0, 110)}`)
        writeFileSync(join(COPY, 'ops', 'throwaway', 'deploy-keypair.json'), JSON.stringify(Array.from({ length: 64 }, (_, i) => (i * 37 + 11) % 256))); c = ic()
        t('…and a keypair anywhere ELSE in that folder (ops/throwaway/deploy-keypair.json) is still found: exit 1', c.status === 1 && /ops\/throwaway\/deploy-keypair\.json/.test(c.out), `exit ${c.status}`)
        {
            symlinkSync(join(root, 'node_modules'), join(COPY, 'node_modules'), 'dir')
            const launch = () => { const l = spawnSync(process.execPath, [join(COPY, 'tests', 'run.mjs'), 'tx-errors.test'], { cwd: COPY, encoding: 'utf8', timeout: 120_000, env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NEXT_PUBLIC_|NIPPIN_)/.test(k))), NODE_NO_WARNINGS: '1' } }); return { status: l.status, out: (l.stdout ?? '') + (l.stderr ?? '') } }
            let l = launch()
            t('the launcher on the copy, one small file (tx-errors.test): passed, and its last line says what was left out of the run — here nothing', l.status === 0 && /1 test file\(s\) passed\./.test(l.out) && /nothing was left out: every check of every file named ran/.test(l.out), `exit ${l.status}`)
            const f = join(COPY, 'tests', 'tx-errors.test.mts'), was = String(readFileSync(f, 'utf8')), cut = was.replace(/^t\('every code 7000/m, 'void (\'every code 7000')
            writeFileSync(f, cut); l = launch()
            t('…the same file with ONE check taken out (it still exits 0 by itself): the launcher FAILS — "printed 59 checks, 60 are expected", exit 1', cut !== was && l.status === 1 && /tx-errors\.test FAILED: tx-errors\.test printed 59 checks, 60 are expected/.test(l.out) && !/test file\(s\) passed/.test(l.out), `exit ${l.status}`)
            writeFileSync(f, was)
            // the environment check on the copy, with other figures in its terms: the two outcomes of the fee note
            const dictAt = join(COPY, 'lib', 'i18n.tsx'), dictWas = String(readFileSync(dictAt, 'utf8'))
            const checkOnCopy = [join(COPY, 'scripts', 'upload-site.mjs'), '--check-env', '--allow-local-rpc']
            await mode({}); env('', BASE + `NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}\n`)
            const zhOther = dictWas.replace('SOL 一侧的 0.30% 至 1.25%', 'SOL 一侧的 0.30% 至 1.5%')
            writeFileSync(dictAt, zhOther); let u = run(checkOnCopy)
            t('--check-env on a tree whose Chinese line names another range than the English one: the note says both ranges and that the two languages differ; the environment passes',
                zhOther !== dictWas && u.status === 0 && u.out.includes('read now: 1.23% of the SOL side — the terms say “0.30% to 1.25%” — and the Chinese line says “0.30% to 1.5%”: the two languages differ') && !/OUTSIDE/.test(u.out), `exit ${u.status}`)
            const narrow = dictWas.replace('0.30% to 1.25% of the SOL side', '0.30% to 1% of the SOL side').replace('SOL 一侧的 0.30% 至 1.25%', 'SOL 一侧的 0.30% 至 1%')
            writeFileSync(dictAt, narrow); u = run(checkOnCopy)
            t('…and on a tree whose terms say "0.30% to 1%" while pump takes 1.23%: the note ends "OUTSIDE: set the figures in feesNippin1, English and Chinese (checklist step 11)"',
                narrow !== dictWas && u.status === 0 && u.out.includes('read now: 1.23% of the SOL side — the terms say “0.30% to 1%” — OUTSIDE: set the figures in feesNippin1, English and Chinese (checklist step 11)') && !/the Chinese line says/.test(u.out), `exit ${u.status}`)
            writeFileSync(dictAt, dictWas)
        }
        rmSync(COPY, { recursive: true, force: true })
    }

    // 14. Two tools — a Memo executed by vault 0, and section A.5 (the throwaway program that proves the devices, closed again
    // afterwards).
    console.log(`\n14. TWO TOOLS: A MEMO BY VAULT 0, THE THROWAWAY PROGRAM OF A.5\n${line()}`)
    {
        const { createRequire } = await import('node:module')
        const opsRequire = createRequire(join(root, 'ops', 'package.json'))
        const { Transaction } = opsRequire('@solana/web3.js'), bs58 = opsRequire('bs58').default ?? opsRequire('bs58'), multisig = opsRequire('@sqds/multisig')
        const imported = (out: string) => { const l = out.split('\n').find(x => /^[1-9A-HJ-NP-Za-km-z]{120,}$/.test(x.trim())); return l ? Transaction.from(bs58.decode(l.trim())) : null }
        const state = async () => (await (await fetch(RPC + '/__state', { headers: { connection: 'close' } })).json()) as { lastSimPayer: string | null; sent: unknown[] }
        const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

        {
            // started through a path with a symbolic link in it (a project folder reached through one): the script must still BE the script
            const linked = join(ENVDIR, 'a linked project'); symlinkSync(root.replace(/\/$/, ''), linked, 'dir')
            r = run([join(linked, 'scripts', 'build.mjs'), '--no-such-flag']); t('a script that takes no argument, started through a symbolic link, refuses an unknown flag there too', r.status === 1 && /unknown flag --no-such-flag/.test(r.out), `exit ${r.status}`)
            rmSync(linked)
        }

        // --- ops/memo-proposal.mjs (the monthly exercise's tool) ---
        const MP = 'ops/memo-proposal.mjs'
        const MS = Keypair.generate().publicKey.toBase58(), members = [0, 1, 2].map(() => Keypair.generate().publicKey.toBase58())
        const [vault0pk] = multisig.getVaultPda({ multisigPda: new PublicKey(MS), index: 0 }); const VAULT0 = vault0pk.toBase58()
        const MEMO_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'
        const SQ = (over: Record<string, unknown> = {}) => mode({ squads: { multisig: MS, members, threshold: 2, timeLock: 0 }, gpa: 'none', ...over })
        await SQ(); r = run([MP, MS, '--memo', 'monthly check', '--rpc', RPC])
        let tx = imported(r.out)
        t('memo-proposal: ONE Memo instruction with the text given, signed by vault 0 of THIS multisig, fee payer vault 0, base58 for the builder', r.status === 0 && !!tx && tx.instructions.length === 1 && tx.instructions[0].programId.toBase58() === MEMO_ID && tx.instructions[0].data.toString('utf8') === 'monthly check' && tx.instructions[0].keys.length === 1 && tx.instructions[0].keys[0].pubkey.toBase58() === VAULT0 && tx.instructions[0].keys[0].isSigner && tx.feePayer?.toBase58() === VAULT0, `exit ${r.status}`)
        let st = await state()
        t('…simulated with vault 0 as the fee payer, and nothing sent', st.lastSimPayer === VAULT0 && st.sent.length === 0 && /simulation\s+: clean/.test(r.out) && /Nothing was sent/.test(r.out), `payer ${st.lastSimPayer}, sent ${st.sent.length}`)
        await SQ({ extra: { [VAULT0]: { lamports: 5_000_000_000 } } }); r = run([MP, VAULT0, '--memo', 'x', '--rpc', RPC]); t('vault 0 given instead of the multisig account: "NOT a Squads v4 multisig account", exit 1', r.status === 1 && !imported(r.out) && /NOT a Squads v4 multisig account/.test(r.out), `exit ${r.status}`)
        await SQ({ extra: { [MS]: null } }); r = run([MP, MS, '--memo', 'x', '--rpc', RPC]); t('no account at the address: exit 1', r.status === 1 && !imported(r.out) && /no account at/.test(r.out), `exit ${r.status}`)
        await SQ({ extra: { [VAULT0]: null } }); r = run([MP, MS, '--memo', 'x', '--rpc', RPC]); tx = imported(r.out); st = await state()
        t('vault 0 holds no SOL: simulated with a member as the fee payer and said so; the import still has vault 0', r.status === 0 && !!tx && tx.feePayer?.toBase58() === VAULT0 && members.includes(st.lastSimPayer ?? '') && /vault 0 holds no SOL/.test(r.out), `exit ${r.status}, payer ${st.lastSimPayer}`)
        await SQ({ sim: { at: 'MemoSq', err: 'InvalidInstructionData' } }); r = run([MP, MS, '--memo', 'x', '--rpc', RPC])
        t('a simulation that fails: ABORTED, no import printed', r.status === 1 && !imported(r.out) && /does not simulate clean/.test(r.out), `exit ${r.status}`)
        r = run([MP, MS, '--rpc', RPC]); t('without --memo: the usage, nothing built', r.status !== 0 && !imported(r.out) && /give --memo <text>/.test(r.out), `exit ${r.status}`)
        await SQ(); r = run([MP, MS, '--memo', 'x'.repeat(600), '--rpc', RPC]); t('a memo of 600 bytes: refused (it must fit a multisig transaction)', r.status !== 0 && !imported(r.out) && /too long/.test(r.out), `exit ${r.status}`)
        await SQ({ genesis: '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY' }); r = run([MP, MS, '--memo', 'x', '--rpc', RPC]); t('an endpoint that is not mainnet: the line says so', r.status === 0 && /NOT mainnet/.test(r.out), `exit ${r.status}`)

        // --- section A.5: ops/throwaway.mjs (in a toy tree whose record names two binaries of this test's own) ---
        const TOY = mkdtempSync(join(tmpdir(), 'nippin-throwaway-test-'))
        try {
            for (const d of ['ops', 'scripts', 'docs']) mkdirSync(join(TOY, d))
            copyFileSync(join(root, 'ops', 'throwaway.mjs'), join(TOY, 'ops', 'throwaway.mjs')); copyFileSync(join(root, 'scripts', 'args.mjs'), join(TOY, 'scripts', 'args.mjs')); copyFileSync(join(root, 'ops', 'package.json'), join(TOY, 'ops', 'package.json'))
            symlinkSync(join(root, 'ops', 'node_modules'), join(TOY, 'ops', 'node_modules'), 'dir')
            const V1 = Buffer.concat([Buffer.from('\x7fELF the first build'), Buffer.alloc(15)]), V2 = Buffer.concat([Buffer.from('\x7fELF the second build'), Buffer.alloc(15)])   // both END in zero bytes, as the real ones do
            const record = (lines: string) => writeFileSync(join(TOY, 'docs', 'binaries.sha'), `# a record\n${'c'.repeat(64)}  burn-program/target/deploy/nippin_burn.so   # the money program\n${lines}`)
            const REC = `${sha(V1)}  ~/throwaway-v1/deploy/throwaway.so   # ${V1.length} bytes\n${sha(V2)}  ~/throwaway-v2/deploy/throwaway.so   # ${V2.length} bytes, --features v2\n`
            record(REC)
            const TW = join(TOY, 'ops', 'throwaway.mjs'), PROG = Keypair.generate().publicKey.toBase58(), AUTH = Keypair.generate().publicKey.toBase58(), TO = Keypair.generate().publicKey.toBase58()
            const PD = PublicKey.findProgramAddressSync([new PublicKey(PROG).toBuffer()], new PublicKey(LOADER))[0].toBase58()
            const P = (so: Buffer, over: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => mode({ program: { id: PROG, authority: AUTH, so: so.toString('base64'), ...over }, ...more, extra: { [TO]: { lamports: 1_000_000_000 }, ...((more.extra as Record<string, unknown> | undefined) ?? {}) } })
            await P(V1); r = run([TW, PROG, '--rpc', RPC])
            t('throwaway: the deployed bytes are the record\'s first binary — "version 1", the authority, the ProgramData and what a close returns; exit 0', r.status === 0 && /the throwaway, version 1/.test(r.out) && r.out.includes(AUTH) && r.out.includes(PD) && !imported(r.out), `exit ${r.status}`)
            await P(V2, { pad: 2000 }); r = run([TW, PROG, '--rpc', RPC])
            t('…the second binary, in a ProgramData with 2,000 spare bytes behind it: "version 2"', r.status === 0 && /the throwaway, version 2/.test(r.out), `exit ${r.status}`)
            r = run([TW, PROG, '--close', '--to', TO, '--rpc', RPC]); tx = imported(r.out); st = await state()
            t('--close --to <address>: ONE instruction of the upgradeable loader, Close (5), accounts ProgramData (w), the recipient (w), the authority (signer), the program (w)', r.status === 0 && !!tx && tx.instructions.length === 1 && tx.instructions[0].programId.toBase58() === LOADER && tx.instructions[0].data.equals(Buffer.from([5, 0, 0, 0]))
                && JSON.stringify(tx.instructions[0].keys.map((k: { pubkey: { toBase58(): string }; isSigner: boolean; isWritable: boolean }) => [k.pubkey.toBase58(), k.isSigner, k.isWritable])) === JSON.stringify([[PD, false, true], [TO, false, true], [AUTH, true, true], [PROG, false, true]]) && tx.feePayer?.toBase58() === AUTH, `exit ${r.status}`)   // the authority reads as writable here because it is the fee payer of the import
            t('…simulated, nothing sent, and the sentence says what stays behind (the program\'s own account)', st.sent.length === 0 && /simulation\s+: clean/.test(r.out) && /Nothing was sent/.test(r.out) && /stays/.test(r.out), `sent ${st.sent.length}`)
            const OTHER = Buffer.concat([Buffer.from('\x7fELF the money program'), Buffer.alloc(400_000, 1)])
            await P(OTHER); r = run([TW, PROG, '--rpc', RPC]); t('any other program: "NOT the throwaway", exit 1', r.status === 1 && /NOT the throwaway/.test(r.out), `exit ${r.status}`)
            r = run([TW, PROG, '--close', '--to', TO, '--rpc', RPC]); t('…and --close builds NOTHING for it — this tool closes the two recorded binaries and no other program', r.status === 1 && !imported(r.out) && /NOT the throwaway/.test(r.out), `exit ${r.status}`)
            await P(V1.subarray(0, V1.length - 1)); r = run([TW, PROG, '--close', '--to', TO, '--rpc', RPC]); t('a binary one byte short of the record\'s: not the throwaway either', r.status === 1 && !imported(r.out), `exit ${r.status}`)
            await P(V2, { authority: null }); r = run([TW, PROG, '--close', '--to', TO, '--rpc', RPC]); t('no upgrade authority (immutable): nothing can close it — exit 1, nothing built', r.status === 1 && !imported(r.out) && /immutable/.test(r.out), `exit ${r.status}`)
            await P(V2); r = run([TW, PROG, '--close', '--rpc', RPC]); t('--close without --to: refused', r.status !== 0 && !imported(r.out) && /--to/.test(r.out), `exit ${r.status}`)
            r = run([TW, PROG, '--close', '--to', PD, '--rpc', RPC]); t('--to the ProgramData itself (or the program): refused', r.status !== 0 && !imported(r.out) && /--to must be another account/.test(r.out), `exit ${r.status}`)
            r = run([TW, PROG, '--to', TO, '--rpc', RPC]); t('--to without --close: refused (a typo must not become a read)', r.status !== 0 && !imported(r.out), `exit ${r.status}`)
            await P(V2, {}, { extra: { [TO]: { lamports: 2_498_640, owner: 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf', data: Buffer.alloc(200, 1).toString('base64') } } }); r = run([TW, PROG, '--close', '--to', TO, '--rpc', RPC])
            t('--close --to an account that is NOT a plain wallet account (the multisig account itself): "not a plain wallet account", its owner named, nothing built, exit 1',
                r.status === 1 && !imported(r.out) && /not a plain wallet account/.test(r.out) && r.out.includes('SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf'), `exit ${r.status}`)
            await P(V2, {}, { extra: { [TO]: { lamports: 1_000_000_000 } } }); r = run([TW, TO, '--rpc', RPC]); t('an address that is no upgradeable program: exit 1', r.status === 1 && /not an upgradeable program/.test(r.out), `exit ${r.status}`)
            await P(V2, {}, { extra: { [AUTH]: null } }); r = run([TW, PROG, '--close', '--to', TO, '--rpc', RPC]); tx = imported(r.out); st = await state()
            t('an authority that holds no SOL (vault 0 may): simulated with the recipient as the fee payer and said so; the import still has the authority', r.status === 0 && !!tx && tx.feePayer?.toBase58() === AUTH && st.lastSimPayer === TO && /holds no SOL/.test(r.out), `exit ${r.status}, payer ${st.lastSimPayer}`)
            await P(V2, {}, { sim: { at: 'BPFLoa', err: 'IncorrectAuthority' } }); r = run([TW, PROG, '--close', '--to', TO, '--rpc', RPC]); t('a simulation that fails: ABORTED, no import', r.status === 1 && !imported(r.out) && /does not simulate clean/.test(r.out), `exit ${r.status}`)
            record(''); await P(V1); r = run([TW, PROG, '--rpc', RPC]); t('a record without the throwaway\'s two lines: the tool knows no binary and says so, exit 1', r.status === 1 && /docs\/binaries\.sha[^\n]*throwaway/.test(r.out), `exit ${r.status}`)
            record(REC)
        } finally { rmSync(TOY, { recursive: true, force: true }) }
        const recorded = (readFileSync(join(root, 'docs', 'binaries.sha'), 'utf8').match(/^[0-9a-f]{64}  ~\/throwaway-v[12]\/deploy\/throwaway\.so/gm) ?? []).length
        t('the tree\'s own record names the throwaway\'s two builds, and its source is there', recorded === 2 && existsSync(join(root, 'ops', 'throwaway', 'Cargo.toml')) && existsSync(join(root, 'ops', 'throwaway', 'Cargo.lock')) && existsSync(join(root, 'ops', 'throwaway', 'src', 'lib.rs')), `${recorded} lines`)
    }

    // 15. The snapshot's bytes are pinned, and mainnet is asked whether the foreign programs are still the ones the rehearsal ran
    // against.
    console.log(`\n15. THE REHEARSAL SNAPSHOT: ITS CHECKSUMS (--verify, validator.sh) AND THE DAY'S QUESTION (--compare)\n${line()}`)
    {
        const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
        const FM = join(root, 'rehearsal', 'fetch-mainnet.mjs'), DAMM = 'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG'
        const fm = (args: string[]) => run([FM, ...args], { HTTPS_PROXY: '' }, 60_000)
        const TOY = mkdtempSync(join(tmpdir(), 'nippin-snapshot-test-'))
        try {
            const key = () => Keypair.generate().publicKey.toBase58()
            const pdOf = (id: string) => PublicKey.findProgramAddressSync([new PublicKey(id).toBuffer()], new PublicKey(LOADER))[0].toBase58()
            const A = { id: key(), authority: key(), so: Buffer.concat([Buffer.from('\x7fELF alpha'), Buffer.alloc(290, 7)]), slot: 400_000_001 }
            const B = { id: key(), so: Buffer.concat([Buffer.from('\x7fELF beta'), Buffer.alloc(120, 9)]), slot: 380_000_002 }   // final: no upgrade authority
            const CFG = { address: key(), data: Buffer.alloc(328, 3), lamports: 2_887_848 }     // a DAMM v2 config: compared with the chain
            const VAULT = { address: key(), data: Buffer.alloc(165, 5), lamports: 59_306_936_718 }   // a pool's vault: moves with every trade, pinned but never compared with the chain
            const accountFile = (address: string, owner: string, data: Buffer, lamports: number) => Buffer.from(JSON.stringify({ pubkey: address, account: { lamports, data: [data.toString('base64'), 'base64'], owner, executable: false, rentEpoch: 0, space: data.length } }))
            const FILES: Record<string, Buffer> = { 'alpha.so': A.so, 'beta.so': B.so, 'cfg.json': accountFile(CFG.address, DAMM, CFG.data, CFG.lamports), 'vault.json': accountFile(VAULT.address, TOKEN, VAULT.data, VAULT.lamports) }
            type M = { programs: Record<string, Record<string, unknown>>; accounts: Record<string, Record<string, unknown>>; [k: string]: unknown }
            const manifest = (): M => ({ slot: 466_000_346, rpc: 'https://example.invalid', at: '2026-11-06',
                programs: { alpha: { id: A.id, programData: pdOf(A.id), authority: A.authority, lastDeploySlot: A.slot, bytes: A.so.length, file: 'alpha.so', sha256: sha(A.so) },
                    beta: { id: B.id, programData: pdOf(B.id), authority: null, lastDeploySlot: B.slot, bytes: B.so.length, file: 'beta.so', sha256: sha(B.so) } },
                accounts: { cfg: { address: CFG.address, owner: DAMM, bytes: 328, lamports: CFG.lamports, file: 'cfg.json', sha256: sha(FILES['cfg.json']) },
                    vault: { address: VAULT.address, owner: TOKEN, bytes: 165, lamports: VAULT.lamports, file: 'vault.json', sha256: sha(FILES['vault.json']) } }, synthetic: {} })
            const lay = (change: (m: M) => void = () => {}) => { for (const f of readdirSync(TOY)) rmSync(join(TOY, f), { recursive: true }); for (const [f, b] of Object.entries(FILES)) writeFileSync(join(TOY, f), b); const m = manifest(); change(m); writeFileSync(join(TOY, 'manifest.json'), JSON.stringify(m, null, 2) + '\n') }
            const folder = () => sha(Buffer.concat(readdirSync(TOY).sort().map(f => Buffer.concat([Buffer.from(f), readFileSync(join(TOY, f))]))))

            // --- --verify: the folder against the manifest, no network ---
            lay(); let r = fm(['--verify', '--dir', TOY, '--rpc', 'http://127.0.0.1:1'])
            t('--verify on a whole snapshot: exit 0, the count, and the manifest\'s own sha256 as the fingerprint — with an endpoint that is dead (no network)', r.status === 0 && /4 files, every one the bytes its manifest pins/.test(r.out) && r.out.includes(`fingerprint ${sha(readFileSync(join(TOY, 'manifest.json')))}`), `exit ${r.status}`)
            lay(); writeFileSync(join(TOY, 'vault.json'), accountFile(VAULT.address, TOKEN, VAULT.data, VAULT.lamports + 1)); r = fm(['--verify', '--dir', TOY])
            t('ONE lamport more in a pool\'s vault (another price): exit 1, the file named, "nothing of it should be loaded"', r.status === 1 && /DIFF\s+vault\.json: sha256/.test(r.out) && /nothing of it should be loaded/.test(r.out) && !/alpha\.so|cfg\.json/.test(r.out), `exit ${r.status}`)
            lay(); { const b = Buffer.from(A.so); b[100] ^= 1; writeFileSync(join(TOY, 'alpha.so'), b) } r = fm(['--verify', '--dir', TOY])
            t('one bit in a program: exit 1, the file named', r.status === 1 && /DIFF\s+alpha\.so: sha256/.test(r.out), `exit ${r.status}`)
            lay(); rmSync(join(TOY, 'cfg.json')); r = fm(['--verify', '--dir', TOY])
            t('a file the manifest names is gone: exit 1', r.status === 1 && /DIFF\s+cfg\.json: missing/.test(r.out), `exit ${r.status}`)
            lay(m => { delete m.accounts.vault.sha256 }); r = fm(['--verify', '--dir', TOY])
            t('an entry without a checksum: exit 1 — not loaded on trust', r.status === 1 && /DIFF\s+vault\.json: the manifest pins no checksum/.test(r.out), `exit ${r.status}`)
            lay(); writeFileSync(join(TOY, 'extra.json'), '{}'); r = fm(['--verify', '--dir', TOY])
            t('a file in the folder the manifest does not name: exit 1', r.status === 1 && /DIFF\s+extra\.json: in the folder/.test(r.out), `exit ${r.status}`)
            lay(m => { m.accounts.cfg.address = VAULT.address }); r = fm(['--verify', '--dir', TOY])
            t('a manifest that would load a file at ANOTHER address than the account it holds: exit 1', r.status === 1 && /DIFF\s+cfg\.json: holds the account/.test(r.out), `exit ${r.status}`)
            r = fm(['--verify'])
            t('the snapshot that ships with the tree is what its manifest pins', r.status === 0 && /every one the bytes its manifest pins/.test(r.out), `exit ${r.status}: ${r.out.split('\n').filter(l => /DIFF/.test(l)).slice(0, 2).join(' | ')}`)

            // --- rehearsal/validator.sh: a stub in place of solana-test-validator records what it would be started with ---
            const STUB = mkdtempSync(join(tmpdir(), 'nippin-validator-stub-')), SEEN = join(STUB, 'seen.txt')
            writeFileSync(join(STUB, 'solana-test-validator'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${SEEN}"\n`, { mode: 0o755 })
            const validator = () => { rmSync(SEEN, { force: true }); const c = spawnSync('bash', [join(root, 'rehearsal', 'validator.sh')], { encoding: 'utf8', timeout: 60_000, env: { PATH: `${STUB}:${join(process.execPath, '..')}:/usr/bin:/bin`, HOME: STUB, SNAPSHOT: TOY, LEDGER: join(STUB, 'ledger'), HTTPS_PROXY: '' } }); return { status: c.status, out: (c.stdout ?? '') + (c.stderr ?? ''), seen: existsSync(SEEN) ? readFileSync(SEEN, 'utf8').split('\n') : null } }
            lay(); let v = validator()
            const after = (flag: string, first: string) => { const i = v.seen?.findIndex((x, k) => x === flag && v.seen![k + 1] === first) ?? -1; return i < 0 ? [] : v.seen!.slice(i + 1, i + 4) }
            t('validator.sh on a whole snapshot: verified first (the fingerprint printed), then started — the upgradeable program with its authority, the final one as a plain BPF program, each account at the manifest\'s address',
                v.status === 0 && /fingerprint [0-9a-f]{64}/.test(v.out) && !!v.seen && JSON.stringify(after('--upgradeable-program', A.id)) === JSON.stringify([A.id, join(TOY, 'alpha.so'), A.authority]) && JSON.stringify(after('--bpf-program', B.id).slice(0, 2)) === JSON.stringify([B.id, join(TOY, 'beta.so')])
                && JSON.stringify(after('--account', CFG.address).slice(0, 2)) === JSON.stringify([CFG.address, join(TOY, 'cfg.json')]) && JSON.stringify(after('--account', VAULT.address).slice(0, 2)) === JSON.stringify([VAULT.address, join(TOY, 'vault.json')]), `exit ${v.status}`)
            lay(); writeFileSync(join(TOY, 'vault.json'), accountFile(VAULT.address, TOKEN, VAULT.data, VAULT.lamports + 1)); v = validator()
            t('…and with one changed byte in the snapshot: NOT started, the file named, exit 1', v.status === 1 && v.seen === null && /vault\.json/.test(v.out) && /NOT started/.test(v.out), `exit ${v.status}, started ${v.seen !== null}`)
            rmSync(STUB, { recursive: true, force: true })

            // --- --compare: the chain as it is now against the snapshot; reads only ---
            const programAccount = (id: string) => { const d = Buffer.alloc(36); d.writeUInt32LE(2, 0); new PublicKey(pdOf(id)).toBuffer().copy(d, 4); return { lamports: 1_141_440, owner: LOADER, data: d.toString('base64'), executable: true } }
            const programData = (so: Buffer, slot: number, authority: string | null) => { const d = Buffer.alloc(45 + so.length); d.writeUInt32LE(3, 0); d.writeBigUInt64LE(BigInt(slot), 4); if (authority) { d[12] = 1; new PublicKey(authority).toBuffer().copy(d, 13) } so.copy(d, 45); return { lamports: 5_000_000, owner: LOADER, data: d.toString('base64') } }
            const WATCHED = [['ant', '2MWexMHfMhGJwMHv9Qm9YAVCqjUFUJwDJAysW4oCUGk5', '45ZuEb1Jk7pbjshD1BVasBekAXhimdWuJjyswQzMyTB1', 438_460_707], ['arns_registry', '2yCUx5edFvUrkibYaUa2ZXWyx9kuJkS8CwyzsgHPWdZZ', '45ZuEb1Jk7pbjshD1BVasBekAXhimdWuJjyswQzMyTB1', 450_471_477],
                ['mpl_core', 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d', 'bfQVv6niKVgEURYqQ1beJmiEQQN7MrvLRvk3mZGFubb', 455_005_931]] as [string, string, string, number][]
            const watched = (over: Record<string, number> = {}) => Object.fromEntries(WATCHED.flatMap(([name, id, authority, slot]) => [[id, programAccount(id)], [pdOf(id), programData(Buffer.from('x'), over[name] ?? slot, authority)]]))
            const chain = (over: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => mode({ extra: { [A.id]: programAccount(A.id), [pdOf(A.id)]: programData(A.so, A.slot, A.authority), [B.id]: programAccount(B.id), [pdOf(B.id)]: programData(B.so, B.slot, null),
                [CFG.address]: { lamports: CFG.lamports, owner: DAMM, data: CFG.data.toString('base64') }, ...watched(), ...over }, ...more })
            const state = async () => (await (await fetch(RPC + '/__state', { headers: { connection: 'close' } })).json()) as { sent: unknown[] }
            lay(); const before = folder()
            await chain(); r = fm(['--compare', '--dir', TOY, '--rpc', RPC])
            t('--compare, the chain as the snapshot: exit 0 — both programs by their deploy slot and authority, the DAMM v2 config by its bytes; the pool\'s vault is not asked', r.status === 0 && /same\s+alpha\s+last deployed at slot 400000001/.test(r.out) && /same\s+beta\s+last deployed at slot 380000002, authority none/.test(r.out) && /same\s+cfg\s+328 bytes as in the snapshot/.test(r.out) && !/vault/.test(r.out) && /all as in the snapshot/.test(r.out), `exit ${r.status}`)
            await chain({ [pdOf(A.id)]: programData(A.so, 400_000_999, A.authority) }); r = fm(['--compare', '--dir', TOY, '--rpc', RPC])
            t('a program REDEPLOYED since: exit 1, the program and both slots named, "take a fresh snapshot"; the other one still "same"', r.status === 1 && /CHANGED\s+alpha\s+REDEPLOYED at slot 400000999 \(the snapshot's bytes are of slot 400000001\)/.test(r.out) && /same\s+beta/.test(r.out) && /1 CHANGED/.test(r.out) && /fresh snapshot/.test(r.out), `exit ${r.status}`)
            const THIEF = key()
            await chain({ [pdOf(A.id)]: programData(A.so, A.slot, THIEF) }); r = fm(['--compare', '--dir', TOY, '--rpc', RPC])
            t('another upgrade authority: exit 1, both named', r.status === 1 && r.out.includes(`upgrade authority ${THIEF} — the snapshot's: ${A.authority}`), `exit ${r.status}`)
            await chain({ [pdOf(B.id)]: programData(B.so, B.slot, THIEF) }); r = fm(['--compare', '--dir', TOY, '--rpc', RPC])
            t('a final program that has an authority now: exit 1', r.status === 1 && /CHANGED\s+beta/.test(r.out) && /the snapshot's: none \(final\)/.test(r.out), `exit ${r.status}`)
            await chain({ [CFG.address]: { lamports: CFG.lamports, owner: DAMM, data: Buffer.alloc(328, 4).toString('base64') } }); r = fm(['--compare', '--dir', TOY, '--rpc', RPC])
            t('a DAMM v2 config with other bytes: exit 1', r.status === 1 && /CHANGED\s+cfg\s+its bytes differ/.test(r.out) && /same\s+alpha/.test(r.out), `exit ${r.status}`)
            await chain({ [A.id]: null }); r = fm(['--compare', '--dir', TOY, '--rpc', RPC])
            t('a program that is not on the chain: exit 1', r.status === 1 && /CHANGED\s+alpha\s+no account at/.test(r.out), `exit ${r.status}`)
            await chain(); r = fm(['--compare', '--bytes', '--dir', TOY, '--rpc', RPC])
            t('--bytes: every program downloaded, its sha256 the pinned one — exit 0', r.status === 0 && /same\s+alpha[^\n]*with the pinned sha256/.test(r.out) && /bytes compared/.test(r.out), `exit ${r.status}`)
            { const other = Buffer.from(A.so); other[200] ^= 1; await chain({ [pdOf(A.id)]: programData(other, A.slot, A.authority) }) } r = fm(['--compare', '--bytes', '--dir', TOY, '--rpc', RPC])
            t('--bytes against an endpoint that serves other bytes under the same deploy slot: exit 1', r.status === 1 && /CHANGED\s+alpha\s+its bytes are sha256 [0-9a-f]{64} — the manifest pins/.test(r.out), `exit ${r.status}`)
            await chain({}, { genesis: '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY' }); r = fm(['--compare', '--dir', TOY, '--rpc', RPC])
            t('an endpoint that is not mainnet: the first line says so', /NOT mainnet/.test(r.out.split('\n')[0] ?? ''), `exit ${r.status}`)
            r = fm(['--compare', '--dir', TOY, '--rpc', 'http://127.0.0.1:1'])
            t('an endpoint that does not answer: exit 2, "nothing was compared" — neither "same" nor "changed"', r.status === 2 && /nothing was compared/.test(r.out) && !/same |CHANGED/.test(r.out), `exit ${r.status}`)
            t('--compare wrote nothing (the folder byte for byte as before) and sent nothing', folder() === before && (await state()).sent.length === 0)
            await chain(); r = fm(['--compare', '--dir', TOY, '--rpc', RPC])
            t('--compare also asks for the three programs a name stands on — the ANT program, the ArNS registry, Metaplex Core — by deploy slot and authority: "same", each marked as watched; exit 0',
                r.status === 0 && WATCHED.every(([name, , authority, slot]) => new RegExp(`same\\s+${name}\\s+last deployed at slot ${slot}, authority ${authority}[^\\n]*watched`).test(r.out)), `exit ${r.status}`)
            await chain(watched({ ant: 469_000_000 })); r = fm(['--compare', '--bytes', '--dir', TOY, '--rpc', RPC])
            t('…the ANT program redeployed since: exit 1, both slots named, and what to do — the name\'s tools read its accounts by fixed offsets (with --bytes too: no bytes are kept of the three)',
                r.status === 1 && /CHANGED\s+ant\s+REDEPLOYED at slot 469000000 \(recorded: slot 438460707\)/.test(r.out) && /arns-check/.test(r.out) && /same\s+mpl_core/.test(r.out), `exit ${r.status}`)
            t('…and the closing line says so: only watched programs changed — no new snapshot and no new rehearsal can clear that; the CHANGED lines say what does', /only among the watched programs/.test(r.out) && !/Take a fresh snapshot/.test(r.out), (r.out.match(/\n\d+ CHANGED of[^\n]*/) ?? ['(no closing line)'])[0].trim().slice(0, 150))
            await chain({ ...watched(), [pdOf('2MWexMHfMhGJwMHv9Qm9YAVCqjUFUJwDJAysW4oCUGk5')]: programData(Buffer.from('x'), 438_460_707, FW) }); r = fm(['--compare', '--dir', TOY, '--rpc', RPC])
            t('…a watched program under ANOTHER upgrade authority at the same slot: exit 1; its line says what that means and what to do, and the closing line names the new key in WATCHED, not a slot alone',
                r.status === 1 && new RegExp(`CHANGED\\s+ant\\s+upgrade authority ${FW} — recorded: 45ZuEb1Jk7pbjshD1BVasBekAXhimdWuJjyswQzMyTB1: another key can now replace this program`).test(r.out)
                && /then set the new authority in WATCHED \(rehearsal\/fetch-mainnet\.mjs\)/.test(r.out) && /only among the watched programs/.test(r.out) && /a new upgrade authority: the new key in WATCHED once you know whose it is/.test(r.out) && !/Take a fresh snapshot/.test(r.out),
                (r.out.match(/CHANGED\s+ant[^\n]*/) ?? ['(no line)'])[0].slice(0, 220))
            await chain({ ...watched({ ant: 469_000_000 }), [pdOf(A.id)]: programData(A.so, 400_000_999, A.authority) }); r = fm(['--compare', '--dir', TOY, '--rpc', RPC])
            t('…a program of the snapshot and a watched one both changed: exit 1, 2 CHANGED — the fresh snapshot for the one, and for the other "a new snapshot does not clear them"',
                r.status === 1 && /\n2 CHANGED of/.test(r.out) && /Take a fresh snapshot/.test(r.out) && /The CHANGED lines of the watched programs are about the name's tools: do what those lines say — a new snapshot does not clear them\./.test(r.out) && !/only among the watched programs/.test(r.out),
                (r.out.match(/\n\d+ CHANGED of[^\n]*/) ?? ['(no closing line)'])[0].trim().slice(0, 200))

            // --- --add: a program the manifest lacks (the list's newest: Squads v4, its ProgramConfig and the treasury the config names) ---
            const SHIPPED = join(root, 'rehearsal', 'mainnet'), shipped = JSON.parse(readFileSync(join(SHIPPED, 'manifest.json'), 'utf8')) as M
            const real = (name: string) => { const j = JSON.parse(readFileSync(join(SHIPPED, `${name}.json`), 'utf8')); return [j.pubkey as string, { lamports: j.account.lamports, owner: j.account.owner, data: j.account.data[0] }] as const }
            const SQUADS = 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf', SQ_CONFIG = PublicKey.findProgramAddressSync([Buffer.from('multisig'), Buffer.from('program_config')], new PublicKey(SQUADS))[0].toBase58()
            const TREASURY = key(), SQ_SO = Buffer.concat([Buffer.from('\x7fELF a multisig program'), Buffer.alloc(180, 6)])
            const config = Buffer.alloc(144); new PublicKey(key()).toBuffer().copy(config, 8); config.writeBigUInt64LE(100_000_000n, 40); new PublicKey(TREASURY).toBuffer().copy(config, 48)
            const squadsChain = () => mode({ extra: { [real('pump_global_config')[0]]: real('pump_global_config')[1], [real('pump_pool')[0]]: real('pump_pool')[1], [SQUADS]: programAccount(SQUADS), [pdOf(SQUADS)]: programData(SQ_SO, 300_000_003, null),
                [SQ_CONFIG]: { lamports: 1_893_120, owner: SQUADS, data: config.toString('base64') }, [TREASURY]: { lamports: 123_000_000_000 } } })
            const without = (): M => { const m = JSON.parse(JSON.stringify(shipped)) as M; delete m.programs.squads_v4; delete m.accounts.squads_program_config; delete m.accounts.squads_protocol_treasury; return m }
            const layShipped = (change: (m: M) => void = () => {}) => { for (const f of readdirSync(TOY)) rmSync(join(TOY, f), { recursive: true }); const m = without(); change(m); writeFileSync(join(TOY, 'manifest.json'), JSON.stringify(m, null, 2) + '\n'); return m }
            const was = layShipped(); await squadsChain(); r = fm(['--add', '--dir', TOY, '--rpc', RPC])
            const got = existsSync(join(TOY, 'manifest.json')) ? JSON.parse(readFileSync(join(TOY, 'manifest.json'), 'utf8')) as M : without()
            t('--add copies a PROGRAM the manifest lacks: its bytes out of the ProgramData, pinned, with the slot it was read at', r.status === 0 && existsSync(join(TOY, 'squads_v4.so')) && readFileSync(join(TOY, 'squads_v4.so')).equals(SQ_SO) && got.programs.squads_v4?.sha256 === sha(SQ_SO) && got.programs.squads_v4?.lastDeploySlot === 300_000_003 && got.programs.squads_v4?.authority === null && typeof got.programs.squads_v4?.addedAtSlot === 'number', `exit ${r.status}: ${r.out.trim().split('\n').pop()?.slice(0, 140)}`)
            t('…and the two accounts beside it, the treasury read out of the config (not a constant of the script), each pinned', got.accounts.squads_program_config?.address === SQ_CONFIG && got.accounts.squads_protocol_treasury?.address === TREASURY && existsSync(join(TOY, 'squads_protocol_treasury.json')) && got.accounts.squads_protocol_treasury?.sha256 === sha(readFileSync(join(TOY, 'squads_protocol_treasury.json'))) && got.accounts.squads_program_config?.sha256 === sha(readFileSync(join(TOY, 'squads_program_config.json'))))
            t('…every other entry of the manifest as it was, and no other file written', Object.keys(was.programs).every(k => JSON.stringify(got.programs[k]) === JSON.stringify(was.programs[k])) && Object.keys(was.accounts).every(k => JSON.stringify(got.accounts[k]) === JSON.stringify(was.accounts[k])) && readdirSync(TOY).sort().join(',') === 'manifest.json,squads_program_config.json,squads_protocol_treasury.json,squads_v4.so')
            layShipped(m => { delete m.accounts.usdc_mint.sha256 }); copyFileSync(join(SHIPPED, 'usdc_mint.json'), join(TOY, 'usdc_mint.json')); await squadsChain(); r = fm(['--add', '--dir', TOY, '--rpc', RPC])
            t('--add on a manifest with an entry that has no checksum: pinned from the bytes on the disk, and said', r.status === 0 && /pinned\s+usdc_mint\.json/.test(r.out) && (JSON.parse(readFileSync(join(TOY, 'manifest.json'), 'utf8')) as M).accounts.usdc_mint.sha256 === sha(readFileSync(join(SHIPPED, 'usdc_mint.json'))), `exit ${r.status}`)

            // --- rehearsal/squads.mjs: the one tool of the tree that SENDS with keys of its own — never on mainnet ---
            const SQ = join(root, 'rehearsal', 'squads.mjs'), SQK = join(TOY, 'multisig-keys')
            await mode({}); r = run([SQ, 'create', '--keys', SQK, '--payer', PAYER, '--rpc', RPC])
            t('rehearsal/squads.mjs on an endpoint whose genesis is mainnet\'s: ABORTED before a key is written or anything is sent', r.status === 1 && /this endpoint is MAINNET/.test(r.out) && !existsSync(SQK) && (await state()).sent.length === 0, `exit ${r.status}`)
            for (const cmd of [['execute', '--printed', join(TOY, 'manifest.json')], ['upgrade', '--program', A.id, '--buffer', B.id, '--spill', CFG.address], ['again'], ['handover', '--program', A.id, '--to', B.id]]) {
                r = run([SQ, ...cmd, '--keys', SQK, '--rpc', RPC])
                t(`…and so is ${cmd[0]}`, r.status === 1 && /this endpoint is MAINNET/.test(r.out) && (await state()).sent.length === 0, `exit ${r.status}`)
            }
            await mode({ genesis: '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY' }); r = run([SQ, 'create', '--keys', SQK, '--payer', PAYER, '--rpc', RPC])
            t('on a chain without the Squads ProgramConfig: ABORTED, the command that adds it named, no key written', r.status === 1 && /fetch-mainnet\.mjs --add/.test(r.out) && !existsSync(SQK) && (await state()).sent.length === 0, `exit ${r.status}`)
            r = run([SQ, 'create', '--keys', SQK, '--payer', PAYER, '--printed', 'x', '--rpc', RPC]); t('a flag of another command: refused', r.status === 2 && /does not belong to create/.test(r.out), `exit ${r.status}`)

            // --- the command line ---
            r = fm(['--verify', '--compare', '--dir', TOY]); t('--verify and --compare together: refused', r.status === 2 && /at a time/.test(r.out), `exit ${r.status}`)
            r = fm(['--bytes', '--verify', '--dir', TOY]); t('--bytes without --compare: refused', r.status === 2 && /--bytes belongs to --compare/.test(r.out), `exit ${r.status}`)
        } finally { rmSync(TOY, { recursive: true, force: true }) }
    }

    // =====================================================================================================================
    console.log(`\n16. THE LAUNCH SCRIPTS: WHAT THE OWNER IS TOLD, AND WHAT IS SENT\n${line()}`)
    {
        const INIT = ['scripts/initialize.mjs', '--cluster', 'mainnet', '--payer', PAYER], HOUR = ['scripts/record-hour.mjs', '--cluster', 'mainnet', '--payer', PAYER]
        const get = async (path: string) => (await (await fetch(RPC + path, { headers: { connection: 'close' } })).json()) as unknown
        const sentNow = async () => (await get('/__sent')) as { names: string[] }[]
        const altNow = async () => (await get('/__alt')) as { applied: string[]; tables: Record<string, { authority: string | null; n: number }> }
        // a mode laid OVER the one that is set: the tables the emulator holds stay (mode() clears them)
        const tweak = async (m: Record<string, unknown>) => { await fetch(RPC + '/__mode', { method: 'POST', headers: { connection: 'close' }, body: JSON.stringify(m) }) }
        const trace = (out: string) => /\n\s+at .*(file:|node:)/.test(out)
        const [STATS, HISTORY, POT, ROOT] = HIDE
        const text = (rel: string) => String(readFileSync(join(root, rel), 'utf8'))

        // --- an address that holds lamports and nothing else is not the account -------------------------------
        env(); await mode({ hide: HIDE.filter(x => x !== ROOT), extra: { [ROOT]: { lamports: 1_000_000 } } }); r = run(INIT)
        t('initialize, a stranger\'s lamports at the ROOT\'s address: "holds a stranger\'s lamports, no account yet — will be created over them", and initialize_registry is IN the transaction',
            r.status === 0 && new RegExp(`root\\s+${ROOT}\\s+holds a stranger's lamports, no account yet — will be created over them`).test(r.out) && /4 INSTRUCTION\(S\) IN ONE TRANSACTION/.test(r.out) && /- initialize_registry \(the root\)/.test(r.out) && !/the root exists — skipped/.test(r.out), String(r.status))
        await mode({ hide: HIDE.filter(x => x !== STATS), extra: { [STATS]: { lamports: 890_880 } } }); r = run(INIT)
        t('…and at STATS\' address: the same sentence, `initialize` IN the transaction (4 instructions)',
            r.status === 0 && new RegExp(`stats\\s+${STATS}\\s+holds a stranger's lamports, no account yet — will be created over them`).test(r.out) && /4 INSTRUCTION\(S\) IN ONE TRANSACTION/.test(r.out) && /- initialize \(money program/.test(r.out) && !/Stats exists — skipped/.test(r.out), String(r.status))
        await mode({ hide: [HISTORY, POT], extra: { [STATS]: { lamports: 890_880 } } }); r = run(INIT)
        t('…at Stats alone, the registry\'s part already there: ONE instruction, `initialize` — not "NOTHING TO SEND" above a read-back that fails',
            r.status === 0 && /1 INSTRUCTION\(S\) IN ONE TRANSACTION/.test(r.out) && /- initialize \(money program/.test(r.out) && !/NOTHING TO SEND/.test(r.out), String(r.status))

        // --- words that differ from what the scripts do -------------------------------------------------------
        await mode({}); r = run(INIT)
        t('initialize, dry run, everything there: the last line says there is nothing to send',
            r.status === 0 && /NOTHING TO SEND/.test(r.out) && /^DRY RUN OK: nothing sent, and nothing to send/m.test(r.out) && !/Run again with --send/.test(r.out), String(r.status))
        await mode({ hide: HIDE }); r = run(INIT)
        t('…and with the accounts missing it names the next command: "Run again with --send."', r.status === 0 && /^DRY RUN OK: nothing sent\. Run again with --send\./m.test(r.out), String(r.status))
        for (const s of ['scripts/initialize.mjs', 'scripts/record-hour.mjs']) {
            r = run([s, '--help'])
            t(`${s} --help: --payer stands outside the brackets (the script stops without it)`, r.status === 0 && /--payer <keypair file>/.test(r.out) && !/\[--payer/.test(r.out), String(r.status))
        }
        t('initialize.mjs\'s header and checklist step 8 say what the read-back checks — each index at chunk 0, open and NOT FULL',
            /open and not full/.test(text('scripts/initialize.mjs').split('*/')[0]) && /open and not full/.test(text('docs/launch-checklist.md').replace(/\s+/g, ' ')))

        // --- stack traces where the other paths print a sentence ------------------------------------------------
        await mode({ hide: HIDE, materializeOnConfirm: true, statsFresh: true, seedPct: 100, http500For: { getAccountInfo: 1 } }); r = run([...INIT, '--send'], {}, 90_000)
        t('initialize --send whose read-back does not get its first answer: a sentence — the transaction IS confirmed, run again and it reads back — exit 1, no stack trace',
            r.status === 1 && /^\s+confirmed$/m.test(r.out) && /STOPPED:/.test(r.out) && /IS confirmed/.test(r.out) && /[Rr]un the script again/.test(r.out) && !trace(r.out), String(r.status))
        await mode({ historyCoverage: 10, http500For: { getBalance: 1 } }); r = run(HOUR)
        t('record-hour whose balance read fails: a sentence, nothing sent, exit 1, no stack trace', r.status === 1 && /STOPPED:/.test(r.out) && /Nothing was sent/.test(r.out) && !trace(r.out) && (await sentNow()).length === 0, String(r.status))
        await mode({ historyCoverage: 10, http500For: { getLatestBlockhash: 1 } }); r = run(HOUR)
        t('…and its blockhash read: the same', r.status === 1 && /STOPPED:/.test(r.out) && /Nothing was sent/.test(r.out) && !trace(r.out) && (await sentNow()).length === 0, String(r.status))
        env(); await mode({ http500For: { getBalance: 1 } }); r = run(['scripts/create-configs.mjs', '--cluster', 'mainnet', '--rpc', RPC, '--dry-run', '--payer', PAYER, '--config-sol', cfgSol.path, '--config-usdc', cfgUsdc.path, '--program-keypair', prog.path], { NIPPIN_BURN_PROGRAM: prog.pubkey }, 90_000)
        t('create-configs whose balance read fails before anything is sent: "STOP: …", "Nothing was sent. Run the same command again.", exit 2 — not the sentence of a run that had begun to send, no stack trace',
            r.status === 2 && /STOP:/.test(r.out) && /Nothing was sent\. Run the same command again\./.test(r.out) && !/The sending had begun/.test(r.out) && !trace(r.out) && (await sentNow()).length === 0, String(r.status))
        r = run(['scripts/verify-binary.mjs', join(ENVDIR, 'no-such-program.so')])
        t('verify-binary on a path that is not there: one sentence naming the path, exit 1, no stack trace', r.status === 1 && /no file at \S*no-such-program\.so/.test(r.out) && !trace(r.out), String(r.status))
        await mode({ balance: 1_000, http500For: { getBalance: 1 } }); r = run(['scripts/arweave-paid-probe.mjs', PAYER], { SOLANA_RPC: RPC }, 60_000)
        t('the paid probe whose first read fails: a sentence, exit 1, no stack trace', r.status === 1 && /STOPPED:/.test(r.out) && !trace(r.out), String(r.status))

        // --- a keypair file that is no JSON: nothing of it on the screen -----------------------------------------
        // the form a wallet app exports: the secret key in base58, one line (here: 88 characters of two throwaway PUBLIC keys)
        const B58 = join(ENVDIR, 'key-base58.json'), b58 = Keypair.generate().publicKey.toBase58() + Keypair.generate().publicKey.toBase58()
        writeFileSync(B58, b58)
        const leaks = (out: string) => out.includes(b58.slice(0, 6))
        const grad = ((await get('/__tokens')) as { mint: string; position: string | null; migrated: boolean }[]).find(x => x.migrated && x.position)!
        const POS = ['scripts/record-position.mjs', '--cluster', 'mainnet', grad.mint, '--position', grad.position!]
        await mode({ balance: 1_000 })
        const keyed: [string, string[], Record<string, string>][] = [
            ['initialize', ['scripts/initialize.mjs', '--cluster', 'mainnet', '--payer', B58], {}], ['record-hour', ['scripts/record-hour.mjs', '--cluster', 'mainnet', '--payer', B58], {}],
            ['record-position', [...POS, '--keypair', B58], {}], ['create-lookup-table', ['scripts/create-lookup-table.mjs', '--send', '--keypair', B58], {}],
            ['arweave-paid-probe', ['scripts/arweave-paid-probe.mjs', B58], { SOLANA_RPC: RPC }],
            ['create-configs', ['scripts/create-configs.mjs', '--cluster', 'mainnet', '--rpc', RPC, '--dry-run', '--payer', B58, '--config-sol', cfgSol.path, '--config-usdc', cfgUsdc.path], { NIPPIN_BURN_PROGRAM: prog.pubkey }],
        ]
        for (const [name, args, more] of keyed) {
            r = run(args, more, 90_000)
            t(`${name} with a key file in base58: "not a keypair file" — and NOT the file's first characters`, r.status !== 0 && /not a keypair file/.test(r.out) && !leaks(r.out) && !trace(r.out), `exit ${r.status}${leaks(r.out) ? ', the first characters are in the output' : ''}`)
        }
        t('every script that reads a key file reads it through the one reader that prints nothing of it (upload-site among them, whose key is read at the upload); none parses the file itself and prints the parser\'s message',
            ['scripts/initialize.mjs', 'scripts/record-hour.mjs', 'scripts/record-position.mjs', 'scripts/create-lookup-table.mjs', 'scripts/upload-site.mjs', 'scripts/verify-binary.mjs', 'scripts/arweave-paid-probe.mjs', 'rehearsal/squads.mjs']
                .every(s => /readKeypair\(Keypair, /.test(text(s)) && !/fromSecretKey\([^\n]*JSON\.parse/.test(text(s)) && !/not a keypair file \(\$\{/.test(text(s)))
            && /catch \{ die\(`\$\{what\}: \$\{path\} is not a keypair file`\) \}/.test(text('scripts/create-configs.mjs')) && /catch \{ throw new Error\('not a keypair file/.test(text('scripts/args.mjs')))

        // --- the config created and not read back is not a wrong config; the rent of the one still to create ---
        const CC = (sol: string, usdc: string, more: string[]) => ['scripts/create-configs.mjs', '--cluster', 'mainnet', '--rpc', RPC, '--payer', PAYER, '--config-sol', sol, '--config-usdc', usdc, '--program-keypair', prog.path, ...more]
        const CENV = { NIPPIN_BURN_PROGRAM: prog.pubkey }
        const CLAIMER = PublicKey.findProgramAddressSync([Buffer.from('claimer')], new PublicKey(prog.pubkey))[0].toBase58()
        const record = () => JSON.parse(String(readFileSync(join(ENVDIR, 'configs-created.mainnet.json'), 'utf8'))) as { configs: Record<string, Record<string, unknown> | undefined> }
        const a1 = keyFile('c16-a-sol.json'), a2 = keyFile('c16-a-usdc.json')
        await mode({ materializeConfigs: { SOL: a1.pubkey, USDC: a2.pubkey, claimer: CLAIMER, honest: true, hiddenMs: 2_500 } }); r = run(CC(a1.path, a2.path, ['--send', '--yes']), CENV, 120_000, ENVDIR)
        t('create-configs --send, the new account not yet served at the first read: it reads once more and goes on — BOTH CONFIGS READ BACK RIGHT, the lines for the build printed, exit 0',
            r.status === 0 && /could not be read back yet[^\n]*reading once more/.test(r.out) && /BOTH CONFIGS READ BACK RIGHT/.test(r.out) && r.out.includes(`export NIPPIN_CONFIG_SOL=${a1.pubkey}`) && r.out.includes(`NEXT_PUBLIC_CONFIG_USDC=${a2.pubkey}`) && !/read back wrong/.test(r.out), String(r.status))
        const b1 = keyFile('c16-b-sol.json'), b2 = keyFile('c16-b-usdc.json')
        await mode({}); r = run(CC(b1.path, b2.path, ['--send', '--yes']), CENV, 120_000, ENVDIR)
        {
            const rec = record().configs
            t('…and never served: "CREATED (signature above), NOT READ BACK — nothing is known to be wrong", --resume named; the record says `unread`, not `identical: false`; the other config NOT sent; exit 1 — no "read back wrong"',
                r.status === 1 && /the SOL config is CREATED \(signature above\), NOT READ BACK — nothing is known to be wrong/.test(r.out) && /--resume/.test(r.out) && !/read back wrong/.test(r.out) && !/FAIL\s+SOL: read back identical/.test(r.out)
                && rec.SOL?.unread === true && !('identical' in (rec.SOL ?? {})) && typeof rec.SOL?.signature === 'string' && !('USDC' in rec) && (await sentNow()).length === 1, `exit ${r.status}; record ${JSON.stringify(rec).slice(0, 90)}`)
        }
        const c1 = keyFile('c16-c-sol.json'), c2 = keyFile('c16-c-usdc.json')
        await mode({ materializeConfigs: { SOL: c1.pubkey, USDC: c2.pubkey, claimer: FW } }); r = run(CC(c1.path, c2.path, ['--send', '--yes']), CENV, 120_000, ENVDIR)
        t('…while a config that IS read back and is another one (a stranger\'s claimer) is still "read back wrong — do not build on this address": `identical: false` in the record, the USDC config NOT sent (one transaction), exit 1',
            r.status === 1 && /STOP: the SOL config read back wrong/.test(r.out) && (await sentNow()).length === 1 && !('USDC' in record().configs) && record().configs.SOL?.identical === false && !('unread' in (record().configs.SOL ?? {})), String(r.status))
        const d1 = keyFile('c16-d-sol.json'), d2 = keyFile('c16-d-usdc.json'), ONE = 5_974_080 + 20_000 + 10_000
        await mode({ presetConfigs: { SOL: d1.pubkey, claimer: CLAIMER }, balance: ONE }); r = run(CC(d1.path, d2.path, ['--dry-run', '--resume']), CENV, 90_000, ENVDIR)
        t('create-configs --resume with ONE config there and the SOL for one more: the payer needs the rent of the one still to create',
            r.status === 0 && /OK\s+the payer holds the rent of the one config still to create plus fees/.test(r.out) && /SOL: a config exists at the address and reads back identical/.test(r.out) && /DRY RUN CLEAN/.test(r.out), String(r.status))
        await mode({ balance: ONE }); r = run(CC(d2.path, keyFile('c16-d-other.json').path, ['--dry-run']), CENV, 90_000, ENVDIR)
        t('…and with none there it still asks for two: FAIL, exit 2', r.status === 2 && /FAIL\s+the payer holds the rent of two configs plus fees/.test(r.out), String(r.status))

        // --- the refusals of create-configs — the step nothing undoes — and its typed word ---
        {
            const e1 = keyFile('c16-e-sol.json'), e2 = keyFile('c16-e-usdc.json'), stranger = keyFile('c16-e-another-program.json')
            const BARE = ['scripts/create-configs.mjs', '--cluster', 'mainnet', '--rpc', RPC, '--payer', PAYER, '--config-sol', e1.path, '--config-usdc', e2.path]
            await mode({}); r = run([...BARE, '--program-keypair', stranger.path, '--send', '--yes'], CENV, 90_000, ENVDIR)
            t('create-configs with the keypair of ANOTHER program: "the money program id and the program keypair disagree", exit 2, nothing sent',
                r.status === 2 && /the money program id and the program keypair disagree/.test(r.out) && (await sentNow()).length === 0, String(r.status))
            r = run([...BARE, '--send', '--yes'], CENV, 90_000, ENVDIR)
            t('create-configs --send on mainnet without --program-keypair: refused, exit 2, nothing sent', r.status === 2 && /--program-keypair <the money program's keypair\.json> is required for --send on mainnet/.test(r.out) && (await sentNow()).length === 0, String(r.status))
            r = run(CC(e1.path, e1.path, ['--dry-run']), CENV, 90_000, ENVDIR)
            t('one keypair for both configs: FAIL "the two config keypairs differ", exit 2', r.status === 2 && /FAIL\s+the two config keypairs differ/.test(r.out), String(r.status))
            await mode({ materializeConfigs: { SOL: e1.pubkey, USDC: e2.pubkey, claimer: CLAIMER, honest: true } }); r = run(CC(e1.path, e2.path, ['--send']), CENV, 120_000, ENVDIR, 'nope\n')
            t('--send without --yes, the prompt answered "nope": "not confirmed — nothing sent.", exit 2, nothing sent',
                r.status === 2 && /Type "create" to send both/.test(r.out) && /not confirmed — nothing sent\./.test(r.out) && (await sentNow()).length === 0, String(r.status))
            r = run(CC(e1.path, e2.path, ['--send']), CENV, 120_000, ENVDIR, 'create\n')
            t('…answered "create": both configs are sent and read back right, two transactions, exit 0', r.status === 0 && /BOTH CONFIGS READ BACK RIGHT/.test(r.out) && (await sentNow()).length === 2 && record().configs.SOL?.identical === true && record().configs.USDC?.identical === true, String(r.status))
        }

        // --- npm run validate holds all three addresses of a config, and its lines can fail; build.mjs through a link ---
        {
            const V = join(ENVDIR, 'validate-copy'); mkdirSync(join(V, 'scripts'), { recursive: true }); symlinkSync(join(root, 'node_modules'), join(V, 'node_modules'), 'dir')
            cpSync(join(root, 'lib'), join(V, 'lib'), { recursive: true }); copyFileSync(join(root, 'package.json'), join(V, 'package.json'))
            // the scripts (and the app's constants) copied, ONE thing changed — false when the text to change is not there (then the case fails)
            const lay = (file = '', from = '', to = '') => { let found = file === ''; for (const f of ['args.mjs', 'build.mjs', 'verify.mjs', 'compare.mjs', 'lib/constants.ts']) { let s = text(f.startsWith('lib/') ? f : `scripts/${f}`); if (f === file && s.includes(from)) { s = s.replace(from, to); found = true } writeFileSync(f.startsWith('lib/') ? join(V, f) : join(V, 'scripts', f), s) } return found }
            const validate = () => run([join(V, 'scripts', 'verify.mjs')])
            lay(); r = validate()
            t('the copy of scripts/verify.mjs, nothing changed: ALL CHECKS PASSED, exit 0', r.status === 0 && /ALL CHECKS PASSED/.test(r.out), String(r.status))
            const SOLM = 'So11111111111111111111111111111111111111112', USDCM = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
            const cases: [string, string, string, string, RegExp][] = [
                ['the SOL config\'s quote mint replaced by USDC\'s', 'build.mjs', `key: 'SOL', mint: '${SOLM}'`, `key: 'SOL', mint: '${USDCM}'`, /FAIL\s+quote mint and its decimals/],
                ['the USDC config\'s quote mint replaced by another mint', 'build.mjs', `key: 'USDC', mint: '${USDCM}'`, `key: 'USDC', mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'`, /FAIL\s+quote mint and its decimals/],
                ['the claimer\'s seed misspelt', 'build.mjs', `Buffer.from('claimer')`, `Buffer.from('claimr')`, /FAIL\s+a known program id gives its claimer PDA/],
                ['the fee claimer made the vault', 'build.mjs', 'return claimerOf(program)', 'return vaultOf(program)', /FAIL\s+fee claimer = the claimer PDA/],
                ['Meteora\'s share written as 25% in verify.mjs', 'verify.mjs', 'const PROT = 0.20', 'const PROT = 0.25', /FAIL\s+Meteora LP =/],
                ['the supply doubled in build.mjs', 'build.mjs', 'export const TOTAL_SUPPLY = 1_000_000_000', 'export const TOTAL_SUPPLY = 2_000_000_000', /FAIL\s+supply 1000 million/],
                ['half of the pool fee compounding in the BUILT config while the constant says none', 'build.mjs', 'compoundingFeeBps: COMPOUNDING_FEE_BPS,', 'compoundingFeeBps: 5000,', /FAIL\s+of that compounding/],
                ['one of its own checks switched off', 'verify.mjs', "check('…and its vault PDA is another address',", "void ('…and its vault PDA is another address',", /FAIL\s+100 checks ran, 101 are this script's/],
            ]
            for (const [what, file, from, to, line] of cases) {
                const laid = lay(file, from, to); r = validate()
                t(`npm run validate with ${what}: FAIL, exit 1`, laid && r.status === 1 && line.test(r.out), laid ? `exit ${r.status}` : 'the text to change is not in the script')
            }
            const compare = () => run([join(V, 'scripts', 'compare.mjs')], {}, 90_000)
            lay(); r = compare()
            t('the copy of scripts/compare.mjs, nothing changed: "COMPARE OK — 20 values agree.", exit 0', r.status === 0 && /COMPARE OK — 20 values agree\./.test(r.out), String(r.status))
            const compared: [string, string, string, string, RegExp][] = [
                ['the app\'s creator share written as `70 - 5` (its first literal is still 70)', 'lib/constants.ts', 'export const CREATOR_TRADING_FEE_PCT = 70 ', 'export const CREATOR_TRADING_FEE_PCT = 70 - 5 ', /!\s+CREATOR_TRADING_FEE_PCT\s+65\s+70/],
                ['a rate the app PRINTS computed otherwise (CREATOR_LP_RATE doubled) while every constant agrees', 'lib/constants.ts', 'export const CREATOR_LP_RATE = CREATOR_LP_GROSS - LP_COMPOUND_RATE', 'export const CREATOR_LP_RATE = CREATOR_LP_GROSS * 2 - LP_COMPOUND_RATE', /!\s+CREATOR_LP_RATE\s/],
                ['one of its own rows taken out', 'compare.mjs', "    ['PLATFORM_LP_RATE', lpDist - lpGross, 'platform in the pool'],\n", '', /!\s+19 values were compared, 20 are this script's/],
            ]
            for (const [what, file, from, to, line] of compared) {
                const laid = lay(file, from, to); r = compare()
                t(`npm run validate (compare.mjs) with ${what}: a mismatch, exit 1`, laid && r.status === 1 && line.test(r.out) && !/COMPARE OK/.test(r.out), laid ? `exit ${r.status}` : 'the text to change is not there')
            }
            lay()
            const linked = join(ENVDIR, 'a linked project 16'); symlinkSync(root.replace(/\/$/, ''), linked, 'dir')
            r = run([join(linked, 'scripts', 'build.mjs')])
            t('build.mjs started through a symbolic link: it prints and validates', r.status === 0 && /NIPPIN LAUNCHPAD — THE CONFIG/.test(r.out) && /1\. VALIDATION/.test(r.out), `exit ${r.status}, ${r.out.length} characters`)
            rmSync(linked)
        }

        // --- record-position reads through the endpoint it names -------------------------------------------------
        env(); await mode({ http429For: { getMultipleAccounts: 1 } }); r = run(POS, {}, 120_000)
        t('record-position whose first account read is throttled (one 429): it asks the SAME endpoint again and ends DRY RUN OK', r.status === 0 && /DRY RUN OK: nothing sent/.test(r.out), `exit ${r.status}`)
        t('…every one of its five readers is given the script\'s own connection', ['dbc.poolByMint(mint, conn)', 'damm.dammPoolOf(found, conn)', 'reg.poolRegistration(found.address, found.configAddress, conn)', 'damm.ourPositionFromRegistry(found, conn)'].every(c => code('scripts/record-position.mjs').includes(c))
            && /damm\.positionsFromMigration\(dammPool, a\.claimer, [^)]*conn\)/.test(code('scripts/record-position.mjs')) && !/damm\.ourPositionFromRegistry\(found\)/.test(code('scripts/record-position.mjs')))

        // --- verify-binary: the wrong keypair is not a wrong binary ----------------------------------------------
        {
            const SO = `${root}burn-program/target/deploy/nippin_burn.so`
            if (existsSync(SO)) {
                const VENV = { NIPPIN_CONFIG_SOL: '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo', NIPPIN_CONFIG_USDC: '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7', NIPPIN_APP_FEE_WALLET: FW, NIPPIN_DAMM_MIGRATION_CONFIG: 'A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck', NIPPIN_BURN_PROGRAM: '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z' }
                const closing = (out: string) => out.split(/^={20,}$/m).slice(-2)[0] ?? ''   // the block between the last two rules
                env(); r = run(['scripts/verify-binary.mjs', SO, '--program-keypair', PAYER], VENV)
                t('verify-binary with ANOTHER key\'s file as --program-keypair: MISMATCH, exit 1 — and the closing sentence is about the keypair: the binary carries every pinned address',
                    r.status === 1 && /MISMATCH declare_id!/.test(r.out) && /--program-keypair/.test(closing(r.out)) && /carries every pinned address/.test(closing(r.out)) && !/NOT in it/.test(r.out) && !/Do not deploy this/.test(r.out), String(r.status))
                r = run(['scripts/verify-binary.mjs', SO, '--program-keypair', B58], VENV)
                t('…with a file that is no keypair: BAD, the same closing — and nothing of the file on the screen', r.status === 1 && /BAD\s+--program-keypair/.test(r.out) && /carries every pinned address/.test(closing(r.out)) && !/NOT in it/.test(r.out) && !leaks(r.out), String(r.status))
                env()
            } else console.log('  —     no test-id binary in burn-program/target/deploy: verify-binary\'s keypair sentences not driven')
        }

        // --- the table: a freeze that landed, the resume advice, a lagging read, a value from the shell ---
        {
            const LTS = 'scripts/create-lookup-table.mjs', MAKE = [LTS, '--send', '--keypair', PAYER, '--freeze', '--yes']
            const tables = async () => (await altNow()).tables
            env(); await mode({ alt: true, altStaleAfterFreeze: 1 }); r = run(MAKE, { NEXT_PUBLIC_RPC_URL: RPC }, 180_000)
            const t1 = (r.out.match(/^DONE\. The table ([1-9A-HJ-NP-Za-km-z]{32,44}) holds 125 addresses and is frozen\./m) ?? [])[1] ?? ''
            t('the table made, its freeze LANDED, the first read after it still showing the authority (a node one slot behind): the script reads again — "frozen: no authority remains", DONE, exit 0',
                r.status === 0 && t1 !== '' && /freeze: confirmed/.test(r.out) && /frozen: no authority remains/.test(r.out) && !/the freeze did not take/.test(r.out) && (await tables())[t1]?.authority === null, String(r.status))
            t('…the endpoint came from the shell: said beside the value, and no stop — the endpoint is not what the table is built from', /^RPC\s+\S+\s+FROM THE SHELL/m.test(r.out), (r.out.match(/^RPC[^\n]*/m) ?? [''])[0].slice(0, 80))
            const sentBefore = (await sentNow()).length
            r = run([LTS, '--send', '--keypair', PAYER, '--extend', t1 || FW, '--freeze', '--yes'], {}, 60_000)
            t('the resume command on that table: "FROZEN AND COMPLETE — this is the table", `--check <table>` named, exit 0, nothing sent',
                r.status === 0 && /FROZEN AND COMPLETE — this is the table/.test(r.out) && r.out.includes(`--check ${t1}`) && !/A new table, then/.test(r.out) && (await sentNow()).length === sentBefore, String(r.status))

            // (freshBlockhash from here on: the fake hands out ONE blockhash otherwise, and an extension sent by a second run would carry
            // the signature of the first run's — "confirmed" at once, and never applied)
            await mode({ alt: true, freshBlockhash: true })
            r = run([LTS, '--send', '--keypair', PAYER], { NEXT_PUBLIC_APP_FEE_WALLET: FW }, 60_000)
            t('the table script with an ADDRESS from the shell: stopped before anything is sent, the variable and --allow-shell-env named',
                r.status === 1 && /NEXT_PUBLIC_APP_FEE_WALLET: set in the shell, not in \.env\.local/.test(r.out) && /--allow-shell-env/.test(r.out) && (await sentNow()).length === 0 && Object.keys(await tables()).length === 0, String(r.status))
            r = run(LT, { NEXT_PUBLIC_APP_FEE_WALLET: FW })
            t('…its dry run goes on and says where each value comes from: "FROM THE SHELL" beside that one, "from the env file" beside the others, and a note',
                r.status === 0 && /^app_fee_wallet\s+\S+\s+FROM THE SHELL/m.test(r.out) && /^config_sol\s+\S+\s+from the env file/m.test(r.out) && /NOTE[^\n]*NEXT_PUBLIC_APP_FEE_WALLET[^\n]*set in the shell/.test(r.out), String(r.status))
            r = run([LTS, '--send', '--keypair', PAYER, '--allow-shell-env'], { NEXT_PUBLIC_APP_FEE_WALLET: FW }, 180_000)
            const t2 = Object.keys(await tables())[0] ?? ''
            t('…and with --allow-shell-env the table is made: 125 addresses, not frozen', r.status === 0 && /holds 125 addresses — NOT frozen/.test(r.out) && (await tables())[t2]?.n === 125, String(r.status))
            await tweak({ altStaleReads: 1 }); r = run([LTS, '--send', '--keypair', PAYER, '--extend', t2 || FW, '--freeze', '--yes'], {}, 120_000)
            t('--extend whose FIRST read of the table lags: it reads until two readings agree and adds nothing twice — "adding 0 addresses", 125 in the table, frozen',
                r.status === 0 && /two readings of the table differ/.test(r.out) && /adding\s+0 addresses/.test(r.out) && (await tables())[t2]?.n === 125 && (await tables())[t2]?.authority === null && /holds 125 addresses and is frozen/.test(r.out), `exit ${r.status}, ${(await tables())[t2]?.n} in the table`)

            await mode({ alt: true, altDropExtend: 6, freshBlockhash: true }); r = run([LTS, '--send', '--keypair', PAYER], {}, 180_000)
            const t3 = Object.keys(await tables())[0] ?? ''
            t('a table that does not hold everything (one extension confirmed and not applied): "NOT frozen. 20 missing" — and the next command whole, with the table\'s address: --send --keypair <the same key> --extend <address> --freeze',
                r.status === 1 && /does not hold everything it should — NOT frozen\. 20 missing/.test(r.out) && t3 !== '' && r.out.includes(`Run again with --send --keypair <the same key> --extend ${t3} --freeze`), `${r.status} ${(r.out.match(/NOT frozen\. \d+ missing/) ?? [''])[0]}`)
            await tweak({ altAuthorityLie: 'none' }); r = run([LTS, '--send', '--keypair', PAYER, '--extend', t3 || FW, '--freeze', '--yes'], {}, 60_000)
            t('a FROZEN table with addresses missing: "frozen and 20 of the wanted addresses are missing … A new table, then", exit 1', r.status === 1 && /frozen and 20 of the wanted addresses are missing/.test(r.out) && /A new table, then/.test(r.out), `${r.status} ${(r.out.match(/frozen and \d+ of the wanted/) ?? [''])[0]}`)
            await tweak({ altAuthorityLie: null, altStaleReads: 2 }); r = run([LTS, '--send', '--keypair', PAYER, '--extend', t3 || FW, '--freeze', '--yes'], {}, 120_000)
            t('--extend whose reads lag twice in a row: the addresses it then adds twice are COUNTED — "5 address(es) are in the table twice" — and the table is NOT frozen without --accept-duplicates, exit 1',
                r.status === 1 && /\b5 address\(es\) are in the table twice/.test(r.out) && /NOT frozen/.test(r.out) && /--accept-duplicates/.test(r.out) && (await tables())[t3]?.n === 130 && (await tables())[t3]?.authority !== null, `exit ${r.status}, ${(await tables())[t3]?.n} in the table, ${(r.out.match(/\d+ address\(es\) are in the table twice/) ?? [''])[0]}`)
            r = run([LTS, '--send', '--keypair', PAYER, '--extend', t3 || FW, '--freeze', '--yes', '--accept-duplicates'], {}, 120_000)
            t('…with --accept-duplicates it is frozen as it is, and DONE says so', r.status === 0 && /holds 130 addresses \(5 of them twice\) and is frozen/.test(r.out) && (await tables())[t3]?.authority === null, `${r.status} ${(r.out.match(/holds \d+ addresses \(\d+ of them twice\)/) ?? [''])[0]}`)
            r = run([LTS, '--check', t3 || FW])
            t('…and --check on it: OK, complete and frozen, with the note that 5 addresses are in it twice — the last line still the bare pin', r.status === 0 && /NOTE[^\n]*\b5 address\(es\) are in the table twice/.test(r.out) && /^NEXT_PUBLIC_LOOKUP_TABLE_HASH=[0-9a-f]{64}$/.test(r.stdout.trim().split('\n').pop() ?? ''), String(r.status))
            const lt = code(LTS)
            t('the table script\'s advice: no message names `--rpc` (the script refuses it) — the second endpoint is "NEXT_PUBLIC_RPC_URL=<another free endpoint> node scripts/create-lookup-table.mjs --check <table>"',
                !/--rpc <url>/.test(lt) && /NEXT_PUBLIC_RPC_URL=<another free endpoint> node scripts\/create-lookup-table\.mjs --check/.test(lt))
            // the stops after a send whose fate is not known are the ones that tell the reader to look the transaction up
            const stops = lt.split('\n').filter(l => /die\(/.test(l)), unknownFate = stops.filter(l => /(look up|check) \$\{(own|sig)\}/.test(l))
            t('…and each of the six stops after a send whose fate is not known — the ones that say "look the transaction up" — says `--check <the table\'s address>` FIRST and then the command whole — --send --keypair <the same key> --extend <the address> --freeze — and names the checklist\'s step; no stop names a placeholder where the script has the address',
                unknownFate.length === 6 && unknownFate.every(l => /then --check \$\{table\.toBase58\(\)\} FIRST — [^`]*only if an authority remains: --send --keypair <the same key> --extend \$\{table\.toBase58\(\)\} --freeze \(checklist step 9\)/.test(l)) && !stops.some(l => /<table>/.test(l)), `${unknownFate.length} stops`)
            t('…and the stop of a step that landed and FAILED names the way on too: no table yet for the creation — the same command again; for a later step the table\'s address with --check, then the command whole (source)',
                /landed and FAILED: \$\{JSON\.stringify\(st\.err\)\} — \$\{sig\}\. \$\{label === 'create' \? 'No table exists: run the same command again\.' : `The table \$\{table\.toBase58\(\)\} is as it was before this step: --check \$\{table\.toBase58\(\)\} shows what it holds; then go on with --send --keypair <the same key> --extend \$\{table\.toBase58\(\)\} --freeze \(checklist step 9\)\.`\}/.test(lt))
        }
    }

    // =====================================================================================================================
    // The multisig's tools: what the name check calls normal, the program's bytes instead of its deploy slot, a question
    // that was not read, an account that is no multisig, a buffer nobody could close — and the documents' sentences about
    // all of it.
    console.log(`\n17. THE MULTISIG'S TOOLS: THE NAME CHECK, THE PROGRAM'S BYTES, WHAT WAS NOT READ, A BUFFER'S CLOSE\n${line()}`)
    {
        const { createRequire } = await import('node:module')
        const opsRequire = createRequire(join(root, 'ops', 'package.json'))
        const { Transaction } = opsRequire('@solana/web3.js'), bs58 = opsRequire('bs58').default ?? opsRequire('bs58'), multisig = opsRequire('@sqds/multisig')
        const imported = (out: string) => { const l = out.split('\n').find(x => /^[1-9A-HJ-NP-Za-km-z]{120,}$/.test(x.trim())); return l ? Transaction.from(bs58.decode(l.trim())) : null }
        const state = async () => (await (await fetch(RPC + '/__state', { headers: { connection: 'close' } })).json()) as { lastSimPayer: string | null; sent: unknown[] }
        const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
        const trace = (out: string) => /\n\s+at .*(file:|node:)/.test(out)
        const key = () => Keypair.generate().publicKey.toBase58()
        const text = (rel: string) => String(readFileSync(join(root, rel), 'utf8'))
        const OTHER_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG', SQUADS = 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf', DEAD = 'http://127.0.0.1:1'
        const MS = key(), members = [key(), key(), key()]
        const VAULT0 = (multisig.getVaultPda({ multisigPda: new PublicKey(MS), index: 0 })[0] as { toBase58: () => string }).toBase58()
        const SQ = (over: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => mode({ squads: { multisig: MS, members, threshold: 2, timeLock: 0, ...over }, gpa: 'none', ...more })
        env()

        // --- the name check: what mainnet shows is what it calls normal ---------------------------------------------------
        const OWNER = key(), ANT = key(), TXID = 'honestDoc10000000000000000000000000000000000'
        const AR = (over: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => mode({ arns: { name: 'nippin', ant: ANT, owner: OWNER, lastKnownOwner: OWNER, target: TXID, controllers: [], ...over }, ...more })
        const AC = ['ops/arns-check.mjs', 'nippin', '--owner', OWNER, '--txid', TXID, '--rpc', RPC]
        await AR(); r = run(AC)
        t('arns-check on an ANT as mainnet shows it — Core\'s update authority is the asset\'s OWNER: "== the asset\'s owner  OK", nothing marked, exit 0',
            r.status === 0 && /update authority :[^\n]*== the asset's owner\s+OK/.test(r.out) && !/<<<<</.test(r.out), `exit ${r.status}`)
        t('…and it names the chain it reads: "(mainnet)"', /^rpc\s+: \S+\s+\(mainnet\)/m.test(r.out), (r.out.match(/^rpc[^\n]*/m) ?? ['(no such line)'])[0].slice(0, 80))
        await AR({ updateAuthority: 'pda' }); r = run(AC)
        t('…the ANT program\'s own PDA there: unmarked as well (a program, never a key)', r.status === 0 && /update authority :[^\n]*the ANT program's own PDA\s+OK/.test(r.out) && !/<<<<</.test(r.out), `exit ${r.status}`)
        const HOT = key(); await AR({ updateAuthority: HOT }); r = run(AC)
        t('…ANOTHER key there (the purchase wallet, had the authority not followed the owner to vault 0): marked, with the owner it is held against; exit 1',
            r.status === 1 && r.out.split('\n').some(l => /^update authority :/.test(l) && l.includes(HOT) && l.includes(`!= the asset's owner (${OWNER})`) && /<<<<</.test(l)), `exit ${r.status}`)

        // --- the two daily comparisons, the asset's history line and its plugins: a wrong --owner, a wrong --txid, a last_known_owner that
        // is not the owner and a plugin
        const STRANGER = key(), OTHERID = 'anotherDoc'.padEnd(43, '0')
        await AR(); r = run(['ops/arns-check.mjs', 'nippin', '--owner', STRANGER, '--txid', TXID, '--rpc', RPC])
        t('arns-check with an --owner that is NOT the asset\'s owner: the owner line is marked "!= expected", exit 1', r.status === 1 && r.out.split('\n').some(l => /^asset owner\s+:/.test(l) && l.includes(OWNER) && /!= expected\s+<<<<< CHECK/.test(l)), `exit ${r.status}`)
        r = run(['ops/arns-check.mjs', 'nippin', '--owner', OWNER, '--txid', OTHERID, '--rpc', RPC])
        t('…with a --txid that is NOT the "@" record\'s target: that line is marked "!= recorded", the owner line is not; exit 1', r.status === 1 && r.out.split('\n').some(l => l.includes(TXID) && /!= recorded\s+<<<<< CHECK/.test(l)) && !/!= expected/.test(r.out), `exit ${r.status}`)
        await AR({ lastKnownOwner: STRANGER }); r = run(AC)
        t('…an ant_config whose last_known_owner is another key (the asset moved outside the ANT program): marked "!= asset owner", exit 1', r.status === 1 && r.out.split('\n').some(l => /^last_known_owner :/.test(l) && l.includes(STRANGER) && /!= asset owner\s+<<<<</.test(l)), `exit ${r.status}`)
        {
            // the same asset with ONE plugin behind it — a freeze delegate, frozen: the plugin and its header by the package's own serializers,
            // the registry (one record: the plugin's type, the owner as its authority, its offset) by hand; served in the asset's place
            await AR()
            const got = ((await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [ANT, { encoding: 'base64' }] }) })).json()) as { result: { value: { data: [string, string]; lamports: number; owner: string } } }).result.value
            const asset = Buffer.from(got.data[0], 'base64'), G = '@metaplex-foundation/mpl-core/dist/src/generated/', ops = opsRequire
            const plugin = Buffer.from(ops(G + 'types/plugin').getPluginSerializer().serialize({ __kind: 'FreezeDelegate', fields: [{ frozen: true }] }))
            const header = Buffer.from(ops(G + 'accounts/pluginHeaderV1').getPluginHeaderV1AccountDataSerializer().serialize({ key: 3, pluginRegistryOffset: BigInt(asset.length + 9 + plugin.length) }))
            const at = Buffer.alloc(8); at.writeBigUInt64LE(BigInt(asset.length + header.length))
            const registry = Buffer.concat([Buffer.from([4, 1, 0, 0, 0, ops(G + 'types/pluginType').PluginType.FreezeDelegate, 1]), at, Buffer.from([0, 0, 0, 0])])
            await AR({}, { extra: { [ANT]: { lamports: got.lamports, owner: got.owner, data: Buffer.concat([asset, header, plugin, registry]).toString('base64') } } }); r = run(AC)
            t('…an asset that carries a PLUGIN (a freeze delegate, frozen — it blocks the transfer to the multisig): "plugins : freezeDelegate", the line marked, exit 1 (the same asset without it: exit 0, above)',
                header.length === 9 && r.status === 1 && /^plugins\s+: freezeDelegate/m.test(r.out) && /!! plugin freezeDelegate:[^\n]*"frozen":true[^\n]*<<<<</.test(r.out), `exit ${r.status}`)
        }
        // --- the two read-only checks name the chain, and an endpoint that is down is not a deviation -------------------------
        await AR({}, { genesis: OTHER_GENESIS }); r = run(AC)
        t('arns-check on another chain: "(NOT mainnet: genesis …)" stands on its first line', new RegExp(`^rpc\\s+: \\S+\\s+\\(NOT mainnet: genesis ${OTHER_GENESIS}\\)`, 'm').test(r.out), `exit ${r.status}`)
        r = run(['ops/arns-check.mjs', 'nippin', '--owner', OWNER, '--txid', TXID, '--rpc', DEAD])
        t('arns-check against an endpoint that is DOWN: one sentence — "the RPC does not answer … NOTHING was judged" — exit 3, no stack trace',
            r.status === 3 && /the RPC does not answer/.test(r.out) && /NOTHING was judged/.test(r.out) && !trace(r.out), `exit ${r.status}`)
        await AR({}, { http500For: { getAccountInfo: 1 } }); r = run(AC)
        t('…an endpoint that answers the first question and fails the next: the same sentence, exit 3', r.status === 3 && /the RPC does not answer/.test(r.out) && /NOTHING was judged/.test(r.out) && !trace(r.out), `exit ${r.status}`)
        await SQ({}, { genesis: OTHER_GENESIS }); r = run(['ops/squad-check.mjs', MS, '--rpc', RPC])
        t('squad-check names the chain too', r.status === 0 && new RegExp(`^rpc\\s+: \\S+\\s+\\(NOT mainnet: genesis ${OTHER_GENESIS}\\)`, 'm').test(r.out), `exit ${r.status}`)
        r = run(['ops/squad-check.mjs', MS, '--rpc', DEAD])
        t('squad-check against an endpoint that is down: the sentence, exit 3, no stack trace', r.status === 3 && /the RPC does not answer/.test(r.out) && /NOTHING was judged/.test(r.out) && !trace(r.out), `exit ${r.status}`)

        // --- an account of the Squads program that is no multisig --------------------------------------------------------
        const other = (disc: number[]) => ({ lamports: 3_000_000, owner: SQUADS, data: Buffer.concat([Buffer.from(disc), Buffer.alloc(300)]).toString('base64') })
        for (const [what, disc] of [['a Proposal', multisig.accounts.proposalDiscriminator], ['a SpendingLimit', multisig.accounts.spendingLimitDiscriminator], ['a VaultTransaction', multisig.accounts.vaultTransactionDiscriminator]] as [string, number[]][]) {
            await mode({ extra: { [MS]: other(disc) }, gpa: 'none' })
            r = run(['ops/squad-check.mjs', MS, '--rpc', RPC])
            t(`squad-check given ${what} account of the Squads program: "NOT a multisig account", exit 1 — no member list, no vault, no stack trace`, r.status === 1 && /NOT a multisig account/.test(r.out) && !/^vault 0\s+:/m.test(r.out) && !trace(r.out), `exit ${r.status}`)
            r = run(['ops/memo-proposal.mjs', MS, '--memo', 'x', '--rpc', RPC])
            t(`memo-proposal given ${what} account: refused the same way, nothing built`, r.status === 1 && /NOT a multisig account/.test(r.out) && !imported(r.out) && !trace(r.out), `exit ${r.status}`)
        }

        // --- a question that was not read is not "as expected" -----------------------------------------------------------
        const SC0 = ['ops/squad-check.mjs', MS, '--rpc', RPC]
        const limits = (out: string) => (out.match(/^spending limits\s+:[^\n]*/m) ?? ['(no such line)'])[0]
        await SQ({}, { gpa: 'refuse' }); r = run(SC0)
        t('squad-check through an endpoint that REFUSES getProgramAccounts: the spending-limit line says NOT READ and why, the last lines say so, exit 3',
            r.status === 3 && /NOT READ/.test(limits(r.out)) && /refuses getProgramAccounts/.test(limits(r.out)) && /<<<<< NOT READ/.test(limits(r.out)) && /1 line\(s\) NOT READ/.test(r.out) && !/<<<<< CHECK/.test(r.out), `exit ${r.status}: ${limits(r.out).slice(0, 90)}`)
        await SQ({}, { delayFor: { getProgramAccounts: 25_000 } }); r = run(SC0, {}, 90_000)
        t('…one that does not answer that question within 20 s: "did not answer within 20 s" — a timeout is not called a refusal; exit 3', r.status === 3 && /NOT READ/.test(limits(r.out)) && /did not answer within 20 s/.test(limits(r.out)) && !/refuses/.test(limits(r.out)), `exit ${r.status}: ${limits(r.out).slice(0, 90)}`)
        await SQ({ threshold: 1 }, { gpa: 'refuse' }); r = run(SC0)
        t('…a line that differs AND a line not read: exit 1 — a deviation outranks an open question', r.status === 1 && /<<<<< CHECK/.test(r.out) && /<<<<< NOT READ/.test(r.out), `exit ${r.status}`)
        await SQ(); r = run(SC0)
        t('…and with the question answered ("none"): nothing marked, exit 0 (the control)', r.status === 0 && /none \(good\)/.test(limits(r.out)) && !/<<<<</.test(r.out), `exit ${r.status}`)

        // --- the program's bytes, not its deploy slot --------------------------------------------------------------------
        // a binary that ends in fifteen zero bytes, as both programs of the tree do: "the dump with its zeros trimmed" is not its hash
        const SO = Buffer.concat([Buffer.from('\x7fELF a program built for this test'), Buffer.alloc(200, 7), Buffer.alloc(15)])
        const PROG = key()
        const P = (over: Record<string, unknown> = {}) => SQ({}, { program: { id: PROG, authority: VAULT0, so: SO.toString('base64'), slot: 400_000_000, ...over } })
        const SC = (more: string[] = []) => ['ops/squad-check.mjs', MS, PROG, ...more, '--rpc', RPC]
        const bytesLine = (out: string) => (out.match(/^program bytes\s+:[^\n]*/m) ?? ['(no such line)'])[0]
        await P(); r = run(SC(['--sha256', sha(SO)]))
        t('squad-check <MULTISIG> <PROGRAM> --sha256 <the recorded hash of the .so>: "sha256 … over the first N bytes == recorded  OK", exit 0',
            r.status === 0 && bytesLine(r.out).includes(`sha256 ${sha(SO)} over the first ${SO.length} bytes == recorded`) && /OK/.test(bytesLine(r.out)) && !/<<<<</.test(r.out), `exit ${r.status}: ${bytesLine(r.out).slice(0, 110)}`)
        await P({ slot: 400_000_999, pad: 10_240 }); r = run(SC(['--sha256', sha(SO)]))
        t('…after a stranger\'s `extend` — another deploy slot, 10,240 zero bytes behind the binary: STILL "== recorded  OK", exit 0; the slot is printed as a hint',
            r.status === 0 && /== recorded\s+OK/.test(bytesLine(r.out)) && /10,240 zero bytes behind/.test(bytesLine(r.out)) && /last deploy slot 400000999[^\n]*a hint/.test(r.out) && !/<<<<</.test(r.out), `exit ${r.status}: ${bytesLine(r.out).slice(0, 130)}`)
        { const changed = Buffer.from(SO); changed[60] ^= 1; await P({ so: changed.toString('base64'), slot: 400_000_999 }) } r = run(SC(['--sha256', sha(SO)]))
        t('…and OTHER bytes under the same authority: the bytes line is marked, exit 1 — that is playbook C', r.status === 1 && /<<<<< CHECK/.test(bytesLine(r.out)) && /upgrade authority:[^\n]*== vault 0\s+OK/.test(r.out), `exit ${r.status}: ${bytesLine(r.out).slice(0, 110)}`)
        await P(); r = run(SC(['--sha256', `${'0'.repeat(64)},${sha(SO)}`]))
        t('--sha256 takes the recorded hashes of several programs (a,b): each program must be one of them', r.status === 0 && /== recorded\s+OK/.test(bytesLine(r.out)), `exit ${r.status}`)
        r = run(SC())
        t('without --sha256 the line is printed and not judged: the bytes in the account, the last non-zero one, the sha256 of all of them (what `solana program dump` hashes to)',
            r.status === 0 && bytesLine(r.out).includes(`${SO.length} bytes`) && bytesLine(r.out).includes(sha(SO)) && /sha256 of all/.test(bytesLine(r.out)) && !/<<<<</.test(r.out), `exit ${r.status}: ${bytesLine(r.out).slice(0, 110)}`)
        r = run(SC(['--sha256', 'not-a-hash'])); t('--sha256 that is not 64 lower-case hex characters: refused before anything is read, exit 2', r.status === 2 && /--sha256/.test(r.out), `exit ${r.status}`)

        // --- repoint-ant: vault 0 without SOL is said as that, and a member can stand in -----------------------------------
        const NEWID = 'newSiteDoc200000000000000000000000000000000'
        const RA = (more: string[] = []) => ['ops/repoint-ant.mjs', '--name', 'nippin', '--txid', NEWID, ...more, '--rpc', RPC]
        const BOTH = (extra: Record<string, unknown> = {}, more: Record<string, unknown> = {}, owner = VAULT0) => mode({ arns: { name: 'nippin', ant: ANT, owner, lastKnownOwner: owner, target: TXID, controllers: [] }, squads: { multisig: MS, members, threshold: 2, timeLock: 0 }, gpa: 'none', extra, ...more })
        const usual = /neither the asset's owner nor a controller/
        await BOTH({ [VAULT0]: { lamports: 5_000_000_000 } }); r = run(RA()); let tx = imported(r.out); let st = await state()
        t('repoint-ant, vault 0 funded: simulated with vault 0 as the fee payer, the import has vault 0 (the control)', r.status === 0 && !!tx && tx.feePayer?.toBase58() === VAULT0 && st.lastSimPayer === VAULT0, `exit ${r.status}, payer ${st.lastSimPayer}`)
        {
            const ANTP = new PublicKey('2MWexMHfMhGJwMHv9Qm9YAVCqjUFUJwDJAysW4oCUGk5'), asset = new PublicKey(ANT)
            type Ix = { programId: { toBase58: () => string }; keys: { pubkey: { toBase58: () => string }; isSigner: boolean; isWritable: boolean }[]; data: Uint8Array }
            const mine = ((tx?.instructions ?? []) as Ix[]).filter(i => i.programId.toBase58() === ANTP.toBase58()), ix: Ix | undefined = mine[0]
            const pdaOf = (s: string, ...more: Buffer[]) => PublicKey.findProgramAddressSync([Buffer.from(s), asset.toBuffer(), ...more], ANTP)[0].toBase58()
            const str = (s: string) => { const b = Buffer.from(s, 'utf8'), n = Buffer.alloc(4); n.writeUInt32LE(b.length); return Buffer.concat([n, b]) }
            const ttl = Buffer.alloc(4); ttl.writeUInt32LE(600)
            const want = Buffer.concat([createHash('sha256').update('global:set_record').digest().subarray(0, 8), str('@'), str(NEWID), Buffer.from([0]), ttl, Buffer.from([0]), Buffer.from([0])])
            const keys = ix?.keys.map(k => `${k.pubkey.toBase58()}${k.isSigner ? ' signer' : ''}${k.isWritable ? ' mut' : ''}`) ?? []
            const wantKeys = [ANT, pdaOf('ant_config') + ' mut', pdaOf('ant_controllers') + ' mut', pdaOf('ant_record', createHash('sha256').update('@').digest()) + ' mut', VAULT0 + ' signer mut', '11111111111111111111111111111111']
            t('…and the import DECODED: one instruction of the ANT program; its six accounts in the program\'s order (the asset read-only; config, controllers and the "@" record writable; vault 0 the one signer; the System Program); its data byte for byte — set_record, "@", the new id, protocol 0 = Arweave, TTL 600, no priority, no record owner',
                mine.length === 1 && !!ix && keys.join(' | ') === wantKeys.join(' | ') && Buffer.from(ix.data).equals(want), ix ? `${keys.length} accounts, ${ix.data.length} of ${want.length} bytes, protocol byte ${ix.data[8 + 4 + 1 + 4 + NEWID.length]}` : 'no such instruction')
        }
        await BOTH({ [VAULT0]: null }); r = run(RA())
        t('repoint-ant, vault 0 WITHOUT SOL: "holds no SOL", --multisig named — not "the authority is neither the asset\'s owner nor a controller"; nothing built, exit 1', r.status === 1 && !imported(r.out) && /holds no SOL/.test(r.out) && /--multisig/.test(r.out) && !usual.test(r.out), `exit ${r.status}`)
        r = run(RA(['--multisig', MS])); tx = imported(r.out); st = await state()
        t('…with --multisig <MULTISIG>: the asset\'s owner IS vault 0 of it (said), a member stands in as the fee payer FOR THE SIMULATION ONLY, the import still has vault 0; nothing sent',
            r.status === 0 && !!tx && tx.feePayer?.toBase58() === VAULT0 && members.includes(st.lastSimPayer ?? '') && /== vault 0 of this multisig/.test(r.out) && /FOR THE SIMULATION ONLY/.test(r.out) && st.sent.length === 0, `exit ${r.status}, payer ${st.lastSimPayer}`)
        r = run(RA(['--multisig', MS, '--undername', 'docs']))
        t('…a NEW record while vault 0 holds no SOL: its rent comes from the caller — said, nothing built', r.status === 1 && !imported(r.out) && /NEW/.test(r.out) && /rent/.test(r.out) && /holds no SOL/.test(r.out), `exit ${r.status}`)
        await BOTH({ [OWNER]: { lamports: 5_000_000_000 } }, {}, OWNER); r = run(RA(['--multisig', MS]))
        t('--multisig of a multisig whose vault 0 is NOT the asset\'s owner: refused, nothing built', r.status === 1 && !imported(r.out) && /NOT vault 0 of/.test(r.out), `exit ${r.status}`)
        await BOTH({ [VAULT0]: { lamports: 5_000_000_000 } }, { sim: { at: '2MWexM', err: { Custom: 6001 } } }); r = run(RA())
        t('the ANT program refusing the simulation keeps its sentence: "the usual cause … neither the asset\'s owner nor a controller"', r.status === 1 && !imported(r.out) && usual.test(r.out), `exit ${r.status}`)

        // --- a buffer whose authority is vault 0: the Close for the builder ----------------------------------------------
        const BUF = key(), TO = key(), BODY = Buffer.concat([Buffer.from('\x7fELF a staged binary'), Buffer.alloc(120, 9)])
        const buffer = (authority: string | null, body = BODY) => { const d = Buffer.alloc(37 + body.length); d.writeUInt32LE(1, 0); if (authority) { d[4] = 1; new PublicKey(authority).toBuffer().copy(d, 5) } body.copy(d, 37); return { lamports: (d.length + 128) * 5080, owner: LOADER, data: d.toString('base64') } }
        const TW = (more: string[] = ['--to', TO]) => ['ops/throwaway.mjs', '--close-buffer', BUF, ...more, '--rpc', RPC]
        await mode({ extra: { [BUF]: buffer(VAULT0), [VAULT0]: null, [TO]: { lamports: 1_000_000_000 } } }); r = run(TW()); tx = imported(r.out); st = await state()
        t('throwaway --close-buffer <B> --to <address>, the buffer\'s authority vault 0: ONE loader instruction — Close, with the buffer, the recipient and vault 0 as the signer — fee payer vault 0, base58 for the builder; nothing sent',
            r.status === 0 && !!tx && tx.instructions.length === 1 && tx.instructions[0].programId.toBase58() === LOADER && tx.instructions[0].data.toString('hex') === '05000000' && tx.instructions[0].keys.length === 3
            && tx.instructions[0].keys[0].pubkey.toBase58() === BUF && tx.instructions[0].keys[0].isWritable && tx.instructions[0].keys[1].pubkey.toBase58() === TO && tx.instructions[0].keys[1].isWritable
            && tx.instructions[0].keys[2].pubkey.toBase58() === VAULT0 && tx.instructions[0].keys[2].isSigner && tx.feePayer?.toBase58() === VAULT0 && st.sent.length === 0, `exit ${r.status}`)
        t('…it says what the buffer holds — the length, the sha256 of its bytes, its SOL — and simulates with the recipient as the fee payer when vault 0 holds none',
            r.out.includes(sha(BODY)) && r.out.includes(`${BODY.length} bytes`) && st.lastSimPayer === TO && /FOR THE SIMULATION ONLY/.test(r.out) && /Nothing was sent/.test(r.out), `payer ${st.lastSimPayer}`)
        { const d = Buffer.alloc(36); d.writeUInt32LE(2, 0); await mode({ extra: { [BUF]: { lamports: 1_141_440, owner: LOADER, executable: true, data: d.toString('base64') } } }) } r = run(TW())
        t('--close-buffer pointed at a PROGRAM: "not a buffer", nothing built, exit 1', r.status === 1 && !imported(r.out) && /not a buffer/.test(r.out), `exit ${r.status}`)
        await mode({ extra: { [BUF]: buffer(null) } }); r = run(TW()); t('…at a buffer without an authority: nothing can close it, exit 1', r.status === 1 && !imported(r.out) && /no authority/.test(r.out), `exit ${r.status}`)
        await mode({ extra: { [BUF]: null } }); r = run(TW()); t('…at an address with no account: "no account at … — closed already, or never written", exit 1', r.status === 1 && !imported(r.out) && /no account at/.test(r.out), `exit ${r.status}`)
        await mode({ extra: { [BUF]: buffer(VAULT0) } }); r = run(TW([])); t('--close-buffer without --to: refused, exit 2', r.status === 2 && /--to/.test(r.out) && !imported(r.out), `exit ${r.status}`)
        r = run(TW(['--to', BUF])); t('--to the buffer itself: refused', r.status === 2 && !imported(r.out), `exit ${r.status}`)
        r = run(['ops/throwaway.mjs', PROG, '--close-buffer', BUF, '--to', TO, '--rpc', RPC]); t('a program id AND --close-buffer: refused (one or the other)', r.status === 2 && !imported(r.out), `exit ${r.status}`)

        // --- The multisig's and the name's tools -------------------------------------------------------------------
        {
            // the recipient of a buffer's Close
            const NEW = key(), locked = (owner: string, more: Record<string, unknown> = {}) => ({ lamports: 2_498_640, owner, data: Buffer.alloc(120, 3).toString('base64'), ...more })
            await mode({ extra: { [BUF]: buffer(VAULT0), [VAULT0]: null, [TO]: { lamports: 1_000_000_000 } } }); r = run(TW())
            t('throwaway --close-buffer names what the recipient is: "a plain wallet account", and what it holds', r.status === 0 && r.out.split('\n').some(l => /^recipient\s+:/.test(l) && l.includes(TO) && /a plain wallet account/.test(l) && /1 SOL/.test(l)), (r.out.match(/^recipient[^\n]*/m) ?? ['(no such line)'])[0].slice(0, 110))
            await mode({ extra: { [BUF]: buffer(VAULT0), [VAULT0]: null, [TO]: locked(SQUADS) } }); r = run(TW())
            t('…--to the multisig ACCOUNT (owned by the Squads program): refused — "not a plain wallet account … the SOL would be locked" — nothing built, exit 1',
                r.status === 1 && !imported(r.out) && /not a plain wallet account/.test(r.out) && /locked/.test(r.out) && r.out.includes(SQUADS), `exit ${r.status}`)
            await mode({ extra: { [BUF]: buffer(VAULT0), [VAULT0]: null, [TO]: { lamports: 1_141_440, owner: LOADER, executable: true, data: Buffer.alloc(36, 2).toString('base64') } } }); r = run(TW())
            t('…--to a program\'s account: refused the same way', r.status === 1 && !imported(r.out) && /not a plain wallet account/.test(r.out), `exit ${r.status}`)
            await mode({ extra: { [BUF]: buffer(VAULT0), [VAULT0]: { lamports: 1_000_000_000 }, [NEW]: null } }); r = run(TW(['--to', NEW]))
            t('…--to an address that is no account yet (a mistyped address is exactly that): refused, "--allow-new-recipient" named, exit 1', r.status === 1 && !imported(r.out) && /no account/.test(r.out) && /--allow-new-recipient/.test(r.out), `exit ${r.status}`)
            r = run(TW(['--to', NEW, '--allow-new-recipient'])); tx = imported(r.out)
            t('…with --allow-new-recipient it is built, and the line says that no account is there yet', r.status === 0 && !!tx && /no account yet/.test((r.out.match(/^recipient[^\n]*/m) ?? [''])[0]), `exit ${r.status}`)

            const SCX = (more: string[]) => ['ops/squad-check.mjs', MS, ...more, '--rpc', RPC]
            await SQ({ transactionIndex: 3 }); r = run(SCX(['--proposals', '3', '--members', [members[2], members[0], members[1]].join(','), '--time-lock', '0']))
            t('squad-check with the expected proposal count, members (in any order) and time lock, all as they are: each line "== expected", exit 0',
                r.status === 0 && !/<<<<</.test(r.out) && (r.out.match(/== expected/g) ?? []).length >= 3, `exit ${r.status}`)
            await SQ({ transactionIndex: 41 }); r = run(SCX(['--proposals', '3']))
            t('…41 proposals where 3 are expected — "a proposal we did not create" is the first sign of a stolen member key: marked, exit 1',
                r.status === 1 && r.out.split('\n').some(l => /^transactionIndex\s+:/.test(l) && /<<<<< CHECK/.test(l) && /expected 3/.test(l)), `exit ${r.status}`)
            const STRANGER = key(); await SQ({ members: [members[0], members[1], STRANGER] }); r = run(SCX(['--members', members.join(',')]))
            t('…a member replaced by another key (2 of 3, all rights): that member\'s line is marked and the missing key named, exit 1', r.status === 1 && r.out.split('\n').some(l => /^member\s+:/.test(l) && l.includes(STRANGER) && /<<<<< CHECK/.test(l)) && r.out.includes(members[2]), `exit ${r.status}`)
            await SQ({ timeLock: 5 }); r = run(SCX(['--time-lock', '172800']))
            t('…a time lock of 5 s where 48 hours are expected: marked, exit 1', r.status === 1 && r.out.split('\n').some(l => /^timeLock/.test(l) && /<<<<< CHECK/.test(l)), `exit ${r.status}`)
            await SQ({ transactionIndex: 41, timeLock: 5 }); r = run(SCX([]))
            t('…without the three flags the lines are read and not judged, and the tool says so', r.status === 0 && /not judged/.test(r.out) && /--proposals/.test(r.out), `exit ${r.status}`)
            r = run(SCX(['--proposals', 'three'])); t('--proposals that is no whole number: refused before anything is read, exit 2', r.status === 2, `exit ${r.status}`)
            r = run(['ops/squad-check.mjs', MS.slice(0, -1) + '0', '--rpc', RPC])
            t('squad-check <an address with a wrong character>: "not an address", exit 2 — the operator\'s typing, not "the RPC does not answer … another endpoint", exit 3', r.status === 2 && /not an address/.test(r.out) && !/RPC does not answer/.test(r.out), `exit ${r.status}`)
            const PD_OF = (id: string) => PublicKey.findProgramAddressSync([new PublicKey(id).toBuffer()], new PublicKey(LOADER))[0].toBase58()
            await SQ({}, { program: { id: PROG, authority: VAULT0, so: SO.toString('base64'), slot: 400_000_000 }, hide: [PD_OF(PROG)] }); r = run(SC())
            t('squad-check on a program whose ProgramData is GONE: "CLOSED" (or this endpoint does not have it) — never "NONE (immutable)", the best case named for the worst; no slot, no length; exit 1',
                r.status === 1 && /CLOSED/.test(r.out) && !/immutable/.test(r.out) && !/undefined/.test(r.out) && /<<<<< CHECK/.test(r.out), `exit ${r.status}`)

            // arns-check: the owner as its own controller, a record owner, an asset that is not there
            await AR({ controllers: [OWNER], updateAuthority: 'pda' }); r = run(AC)
            t('arns-check on a name as mainnet mints it today — the owner listed as its own controller, the ANT program\'s PDA as update authority: nothing marked, exit 0, and the controller line says it is the owner',
                r.status === 0 && !/<<<<</.test(r.out) && r.out.split('\n').some(l => /^controllers\s+:/.test(l) && /the asset's owner itself/.test(l)), `exit ${r.status}: ${(r.out.match(/^controllers[^\n]*/m) ?? [''])[0].slice(0, 100)}`)
            await AR({ controllers: [OWNER, HOT] }); r = run(AC)
            t('…another key beside it: that one is marked, exit 1', r.status === 1 && r.out.split('\n').some(l => /^controllers\s+:/.test(l) && l.includes(HOT) && /<<<<</.test(l)), `exit ${r.status}`)
            await AR({ recordOwner: HOT }); r = run(AC)
            t('arns-check reads the record\'s OWN owner: a key that may set "@" alone, neither owner nor controller — marked on the record\'s line, exit 1',
                r.status === 1 && r.out.split('\n').some(l => /record owner/.test(l) && l.includes(HOT) && /<<<<</.test(l)) && !/only the owner can repoint/.test(r.out), `exit ${r.status}`)
            await AR(); r = run(AC)
            t('…none there: no such mark, exit 0', r.status === 0 && !/<<<<</.test(r.out) && !/only the owner can repoint/.test(r.out), `exit ${r.status}`)
            await AR({}, { hide: [ANT] }); r = run(AC)
            t('arns-check when the asset the record names is NOT THERE: its own sentence and exit 1 — a deviation if a second endpoint says the same; not "the RPC does not answer … this is not a deviation", exit 3',
                r.status === 1 && /names an asset this endpoint does not have/.test(r.out) && !/RPC does not answer/.test(r.out) && !trace(r.out), `exit ${r.status}`)

            const OTHER_ANT = key()
            await BOTH({ [VAULT0]: { lamports: 5_000_000_000 } })
            r = run(RA(['--asset', OTHER_ANT])); t('repoint-ant --name <a name> --asset <ANOTHER asset>: refused — the name\'s record names another asset', r.status === 1 && !imported(r.out) && /--name/.test(r.out) && /--asset/.test(r.out), `exit ${r.status}`)
            r = run(RA(['--asset', ANT])); t('…--name with the asset its record names: built', r.status === 0 && !!imported(r.out), `exit ${r.status}`)
            r = run(RA(['--ttl', '600.5'])); t('--ttl 600.5: refused', r.status === 1 && !imported(r.out) && /--ttl/.test(r.out), `exit ${r.status}`)
            r = run(['ops/repoint-ant.mjs', '--asset', 'abc0', '--txid', NEWID, '--rpc', RPC]); t('--asset that is not an address: a sentence, exit 1, no stack trace', r.status === 1 && /--asset is not an address/.test(r.out) && !trace(r.out), `exit ${r.status}`)
            r = run(RA(['--authority', 'abc0'])); t('--authority that is not an address: the same', r.status === 1 && /--authority is not an address/.test(r.out) && !trace(r.out), `exit ${r.status}`)
            for (const [tool, argv] of [['repoint-ant', RA()], ['memo-proposal', ['ops/memo-proposal.mjs', MS, '--memo', 'x', '--rpc', RPC]], ['throwaway', TW()]] as [string, string[]][]) {
                await mode({ arns: { name: 'nippin', ant: ANT, owner: VAULT0, lastKnownOwner: VAULT0, target: TXID, controllers: [] }, squads: { multisig: MS, members, threshold: 2, timeLock: 0 }, gpa: 'none', extra: { [BUF]: buffer(VAULT0), [TO]: { lamports: 1_000_000_000 }, [VAULT0]: { lamports: 5_000_000_000 } }, http500For: { getAccountInfo: 1 } })
                r = run(argv)
                t(`${tool}: a read that fails after the first one: one sentence — "nothing was built" — exit 1, no stack trace`, r.status === 1 && !imported(r.out) && /nothing was built/i.test(r.out) && !trace(r.out), `exit ${r.status}: ${r.out.trim().split('\n').pop()?.slice(0, 80)}`)
            }
        }

        // --- the documents' sentences about these tools ---------------------------------------------
        const checklist = text('docs/launch-checklist.md'), playbook = text('docs/incident-playbook.md'), guide = text('docs/mainnet-guide.md')
        const part = (doc: string, from: string, to: string) => { const a = doc.indexOf(from); const b = doc.indexOf(to, a + 1); return a < 0 ? '' : doc.slice(a, b < 0 ? undefined : b) }
        const flat = (s: string) => s.replace(/\s+/g, ' ')
        // every `solana program show <…>` — a read the CLI refuses without a keypair — carries one, wherever it stands
        const shows = [checklist, playbook, guide].flatMap(d => [...flat(d).matchAll(/solana program show <[^>]+>[^`#]{0,80}/g)].map(m => m[0]))
        t('every `solana program show <address>` in the checklist, the playbook and the guide carries a keypair (solana-cli 4.4.0 refuses that read without one: "No default signer found")', shows.length >= 3 && shows.every(l => /(^| )(-k|--keypair) /.test(l)), shows.filter(l => !/(^| )(-k|--keypair) /.test(l)).map(l => l.slice(0, 50)).join(' | ') || `${shows.length} lines`)
        const a5 = part(checklist, '**A.5 The rehearsal that proves the devices', '## B. Repointing'), a5lines = a5.split('\n').filter(l => /^solana /.test(l) || /^ {4}--upgrade-authority/.test(l)).join('\n').replace(/\\\n\s+/g, ' ').split('\n')
        t('section A.5: each of its `solana` lines names the cluster, and the four that sign name the key',
            a5lines.length >= 5 && a5lines.every(l => / -u mainnet-beta\b/.test(l)) && a5lines.filter(l => /program (deploy|set-upgrade-authority|write-buffer|set-buffer-authority)/.test(l)).length === 4 && a5lines.filter(l => /program (deploy|set-upgrade-authority|write-buffer|set-buffer-authority)/.test(l)).every(l => /( -k | --keypair )<deploy key>/.test(l)), a5lines.filter(l => !/ -u mainnet-beta\b/.test(l)).map(l => l.slice(0, 44)).join(' | '))
        const secC = flat(part(checklist, '## C. The time lock, later', '\n## ')), head = flat(playbook.slice(0, playbook.indexOf('## A. A proposal')))
        t('the time lock holds back EVERY proposal — section C and the playbook\'s head say so and name the repoint, a member\'s removal and the lock\'s own removal',
            /From then on \*\*every proposal\*\* waits 48 hours between its approval and its execution/.test(secC) && /a repoint of the name \(section B\)/.test(secC) && /`RemoveMember \+ AddMember` after a device is stolen/.test(secC)
            && /and the lock's own removal — the lock cannot be taken off faster than it holds/.test(secC)
            && /\*\*every proposal\*\* waits 48 hours between approval and execution — an upgrade, and just as much a repoint, a member's removal and the removal of the lock itself/.test(head), '')
        const secCplay = flat(part(playbook, '## C. The program was redeployed', '## D. ')), ritual = flat(part(playbook, '## The ritual', '## Recorded values (private)')), published = flat(part(playbook, '## Recorded values (private)', '## One rule on keys'))
        t('playbook C tells a stranger\'s `extend` (a new slot, zeros behind the same bytes) from a redeploy (other bytes), by the check that reads the bytes; the daily ritual runs that check; the slot is recorded as a hint only',
            /extend/.test(secCplay) && /--sha256/.test(secCplay) && /squad-check[^.]*--sha256/.test(ritual) && /hint/.test(published), '')
        const secB = flat(part(checklist, '## B. Repointing the name later', '## C. The time lock'))
        t('no value is published: step 14 writes no release note and step 15 sends no Memo for the app, section B\'s repoint ends with the check after the execution, and the playbook\'s values are recorded in a private log',
            /^## 14\. Release note\n\nNothing is published: no release note/m.test(checklist) && /^## 15\. One Squads proposal\n\nNo Memo names the app/m.test(checklist)
            && /arns-check\.mjs nippin --owner <VAULT_0> --txid/.test(secB) && /^## Recorded values \(private\)$/m.test(playbook) && /private log/.test(published), '')
        {
            const spoken = [['the checklist', checklist], ['the playbook', playbook], ['the guide', guide], ['README.md', text('README.md')], ['next.config.mjs', text('next.config.mjs')], ['docs/app.md', text('docs/app.md')]] as const
            // the sentences that say nothing is published; the IDL's write of step 7; another project's source; an address checked over a second channel
            const ALLOWED = /nothing is published|not published|the publishing command above|program's published source|IDL is \*published\* with|build it, compare it, publish it|\*\*Publish — checklist step 7|received on a second channel|no release note/i
            const loose = spoken.flatMap(([name, doc]) => { const f = flat(doc); return [...f.matchAll(/publish\w*|pinned (?:social )?post|second channel|release note/gi)].filter(m => !ALLOWED.test(f.slice(Math.max(0, m.index! - 45), m.index! + m[0].length + 25))).map(m => `${name}: …${f.slice(Math.max(0, m.index! - 40), m.index! + m[0].length + 30)}…`) })
            t('no value is published, as a rule: every sentence of the documents that speaks of publishing, a pinned post, a second channel or a release note is of an allowed kind; the checklist names no Memo command, the one Memo is the monthly check and stands in the playbook\'s ritual',
                loose.length === 0 && !/memo-proposal\.mjs </.test(checklist) && !/memo-proposal\.mjs <MULTISIG>(?! --memo "monthly check")/.test(flat(playbook)) && /memo-proposal\.mjs <MULTISIG> --memo "monthly check"/.test(playbook)
                && /the playbook's list says which/.test(flat(checklist)),
                loose.join(' | ').slice(0, 600))
            // the upload waits for two lines, not for a multisig's; nothing points into steps 14 and 15 for an action; the
            // playbook's first paragraph describes the Verify line as it is
            t('the documents: step 11 names the pin and the site URL as what the upload waits for, no sentence sends the owner on to step 14 or 15, and the playbook\'s head describes the Verify line without program addresses or an upgrade authority',
                /stops while the pin or the site URL is missing/.test(flat(checklist)) && !/steps 11 and 14|go on to step 1[45]\b|before step 1[45]\b/.test(flat(checklist))
                && /"Verify" footer line \(build hash, vault balances, "Burn: open\/closed"\)/.test(flat(playbook)), '')
        }
        // the upload wallet is a key of its own; what any wallet may pay — the fee wallet's two token accounts, the hot-wallet hop,
        // the recordings before the announcement — the deploy wallet does not pay; and the documents say what a wallet's first SOL
        // ties
        {
            t('the wallets\' roles: the upload wallet is never the deploy wallet; the fee wallet\'s token accounts, the hot-wallet hop and the recordings are paid by the helper wallet, which STEP 0 makes and funds before anything uses it; and step 2 says what the first SOL of a wallet ties',
                /upload wallet[^.]{0,200}never the deploy wallet/i.test(flat(checklist)) && /never the deploy wallet/.test(flat(guide))
                && !/--fee-payer ~\/nippin-deploy\.json/.test(checklist) && (checklist.match(/--fee-payer ~\/nippin-helper\.json/g) ?? []).length === 3
                && !/record-hour\.mjs --cluster mainnet --payer ~\/nippin-deploy\.json/.test(checklist + guide) && (checklist.match(/record-hour\.mjs --cluster mainnet --payer ~\/nippin-helper\.json/g) ?? []).length === 3 && (guide.match(/record-hour\.mjs --cluster mainnet --payer ~\/nippin-helper\.json/g) ?? []).length === 2
                && /\*\*The helper wallet\*\*/.test(checklist) && /\*\*Helper wallet\*\*/.test(guide)
                && /solana-keygen new --no-bip39-passphrase -o ~\/nippin-helper\.json/.test(checklist) && checklist.indexOf('solana-keygen new --no-bip39-passphrase -o ~/nippin-helper.json') < checklist.indexOf('\n## 1. ')
                && checklist.indexOf('~/nippin-helper.json') < checklist.indexOf('**And its USDC and WSOL token accounts created**')
                && /\*\*The helper wallet\*\* \(step 0 made and funded it\)/.test(flat(checklist)) && /the helper wallet made and funded/.test(flat(guide))
                && /sends another its first SOL is tied to it for good/.test(flat(checklist)), '')
        }
        const a1 = flat(part(checklist, '**A.1 Create a NEW multisig', '**A.2 What "device" means'))
        t('section A.1 funds the three member keys and vault 0', /\*\*Then send about 0\.05 SOL to each of the three member keys and to vault 0\*\*/.test(a1), '')
        t('steps 12 and 13 say what the name check shows on a name bought NOW (read on mainnet): the purchase wallet as its own controller until the transfer, unmarked; the update authority = the ANT program\'s own PDA, before and after the transfer — and what to do before step 13 when that line names the purchase wallet',
            /the asset's owner itself/.test(flat(part(checklist, '## 12. ', '## 13. '))) && /BEFORE step 13/.test(flat(part(checklist, '## 12. ', '## 13. '))) && /update authority = the ANT program's own PDA/.test(flat(part(checklist, '## 13. ', '## 14. '))), '')
        t('the daily look hands squad-check the three values it only read (the proposal count, the members, the time lock), and D(ii) names a record owner as a cause of a changed record',
            /--proposals <the last count of the ritual log> --members <key>,<key>,<key> --time-lock/.test(flat(playbook)) && /--sha256 <hash>,<hash>`/.test(flat(playbook)) && /RECORD OWNER was named/.test(flat(playbook)), '')
        const secE = flat(part(playbook, '## E. Vault or fee accounts drained', '## F. '))
        t('playbook E: the fee stops reaching a stolen fee wallet when the NEW APP is served under the name — the destination is compiled into the app — and the list has the app before the program\'s upgrade',
            /compiled into the app/.test(secE) && secE.indexOf('A new app version') > 0 && secE.indexOf('A new app version') < secE.indexOf('The money program rebuilt'), '')
        t('what cannot be taken back is marked before its command: the pot (8b)',
            /^## 8b\. ★ /m.test(checklist) && /never comes out/.test(flat(part(checklist, '## 8b. ', '## 8c. '))), '')
        t('step 2 gives the two lines that make the config keypairs',
            ['sol', 'usdc'].every(q => part(checklist, '## 2. Keys', '## 2a. ').includes(`solana-keygen new --no-bip39-passphrase -o ~/nippin-config-${q}.json`)), '')
        const deploys = flat(part(guide, '### 5.3 Deploying', '### 5.4 ')).match(/solana program deploy target\/deploy\/nippin_\w+\.so .*?-k ~\/nippin-deploy\.json/g) ?? []
        t('the guide\'s two deploy lines are the checklist\'s: the default path with its two flags, no --use-rpc',
            deploys.length === 2 && deploys.every(l => / --max-sign-attempts 150 --with-compute-unit-price 20000 /.test(l) && !/--use-rpc/.test(l))
            && (part(checklist, '## 6. ', '## 7. ').match(/^solana program deploy target\/deploy\/nippin_\w+\.so .* --max-sign-attempts 150 --with-compute-unit-price 20000 -u mainnet-beta -k ~\/nippin-deploy\.json$/gm) ?? []).length === 2, `${deploys.length} lines`)
        t('the list of what .env.local holds names the two build variables that switch two comparisons on — in step 11 and in the guide',
            ['NIPPIN_APP_FEE_WALLET', 'NIPPIN_BURN_PROGRAM'].every(v => flat(part(checklist, '**What `.env.local` holds at this step**', 'The script holds the day to it')).includes('`' + v + '`') && new RegExp(`^${v}=`, 'm').test(part(guide, 'The minimum set:', '(`NEXT_PUBLIC_RPC_URL` stays'))), '')
    }

    // Measured: one free endpoint takes ten accounts in a `getMultipleAccounts` (the burn state is twelve) and answers `getBlockHeight`
    // at `confirmed` with the SLOT. The fake takes ten accounts in every section of this file; here it answers the slot too.
    console.log(`\n18. AN ENDPOINT THAT TAKES TEN ACCOUNTS A REQUEST AND ANSWERS THE SLOT FOR THE BLOCK HEIGHT\n${line()}`)
    {
        const SLOTTY = { heightIsSlot: true, pollsBeforeConfirmed: 3 }   // two polls without a status: the height is compared before the verdict
        const state = async () => (await (await fetch(RPC + '/__state', { headers: { connection: 'close' } })).json()) as { refusedMany: number; sent: unknown[] }
        const logNow = async () => (await (await fetch(RPC + '/__log', { headers: { connection: 'close' } })).json()) as string[]
        const never = (out: string) => !/blockhash expired/.test(out)
        let refused = 0, slotAnswers = 0
        const seen = async () => { refused += (await state()).refusedMany; slotAnswers += (await logNow()).filter(l => l === 'HEIGHT-IS-SLOT').length }
        env()
        await mode({ hide: HIDE, materializeOnConfirm: true, statsFresh: true, seedPct: 96, ...SLOTTY }); r = run(['scripts/initialize.mjs', '--cluster', 'mainnet', '--payer', PAYER, '--send'], {}, 90_000); await seen()
        t('initialize --send through that endpoint: DONE, exit 0', r.status === 0 && /^DONE: both programs initialised/m.test(r.out) && never(r.out), String(r.status))
        await mode({ historyCoverage: 45, potBalance: 5_000_000_000, ...SLOTTY }); r = run(['scripts/record-hour.mjs', '--cluster', 'mainnet', '--payer', PAYER, '--send'], {}, 120_000); await seen()
        t('record-hour --send: DONE, exit 0', r.status === 0 && /^DONE: the hour is covered and the light is on/m.test(r.out) && never(r.out), String(r.status))
        const s1 = keyFile('cfg-sol.json'), s2 = keyFile('cfg-usdc.json')
        const claimer = PublicKey.findProgramAddressSync([Buffer.from('claimer')], new PublicKey(prog.pubkey))[0].toBase58()
        await mode({ materializeConfigs: { SOL: s1.pubkey, USDC: s2.pubkey, claimer, honest: true }, ...SLOTTY })
        r = run(['scripts/create-configs.mjs', '--cluster', 'mainnet', '--rpc', RPC, '--payer', PAYER, '--config-sol', s1.path, '--config-usdc', s2.path, '--program-keypair', prog.path, '--send', '--yes'], { NIPPIN_BURN_PROGRAM: prog.pubkey }, 120_000, ENVDIR); await seen()
        t('create-configs --send: BOTH CONFIGS READ BACK RIGHT, exit 0', r.status === 0 && /BOTH CONFIGS READ BACK RIGHT/.test(r.out) && never(r.out), String(r.status))
        env(); await mode({ alt: true, ...SLOTTY }); r = run(['scripts/create-lookup-table.mjs', '--send', '--keypair', PAYER, '--freeze', '--yes'], { NEXT_PUBLIC_RPC_URL: RPC }, 240_000); await seen()
        t('create-lookup-table --freeze: the table made and frozen, DONE, exit 0', r.status === 0 && /^DONE\. The table [1-9A-HJ-NP-Za-km-z]{32,44} holds 125 addresses and is frozen\./m.test(r.out) && never(r.out), String(r.status))
        const grad = ((await (await fetch(RPC + '/__tokens', { headers: { connection: 'close' } })).json()) as { mint: string; position: string | null; migrated: boolean }[]).find(x => x.migrated && x.position)!
        env(); await mode({ ...SLOTTY }); r = run(['scripts/record-position.mjs', '--cluster', 'mainnet', grad.mint, '--position', grad.position!, '--send', '--keypair', PAYER], {}, 90_000); await seen()
        t('record-position --send: its transaction is "confirmed"', /^\s+confirmed$/m.test(r.out) && never(r.out), String(r.status))
        t('…the endpoint DID answer the slot wherever it was asked `getBlockHeight` — and no script asked it', slotAnswers === 0 && ['create-configs', 'initialize', 'create-lookup-table', 'record-hour', 'record-position'].every(s => !/getBlockHeight/.test(code(`scripts/${s}.mjs`)) && /\(await conn\.getEpochInfo\('confirmed'\)\)\.blockHeight/.test(code(`scripts/${s}.mjs`))), `${slotAnswers} answers`)
        t('…and through all five no read of more than ten accounts left a script (the burn state is twelve: read in two requests)', refused === 0, `${refused} refused`)
    }
    console.log(`\n19. THE LAUNCH SCRIPTS: THE AGE OF THE HOUR, A LINK OUT OF THE EXPORT, THE STOPS WITHOUT A SENTENCE\n${line()}`)
    {
        const get = async (p: string) => (await (await fetch(RPC + p, { headers: { connection: 'close' } })).json()) as unknown
        const sentNow = async () => (await get('/__sent')) as { names: string[] }[]
        const trace = (out: string) => /\n\s+at .*(file:|node:)/.test(out)
        const text = (rel: string) => String(readFileSync(join(root, rel), 'utf8'))
        const HOUR = ['scripts/record-hour.mjs', '--cluster', 'mainnet', '--payer', PAYER]
        const minute = () => Math.floor(Date.now() / 60_000)
        const span = (n: number, endedAgo: number) => Array.from({ length: n }, (_, i) => minute() - endedAgo - i)
        // --- the hour: thirty minutes are thirty minutes of cover only while they are young ---
        env(); await mode({ historyMinutes: span(30, 25), potBalance: 5_000_000_000 }); r = run(HOUR)
        t('record-hour, dry run, thirty recorded minutes the last of which is 25 minutes old: NOT "nothing to do" — "the cover lasts about 6 minutes", and --send is named',
            r.status === 0 && !/nothing to do/.test(r.out) && /the cover lasts about [567] minutes/.test(r.out) && /Run again with --send/.test(r.out), (r.out.match(/^DRY RUN OK[^\n]*/m) ?? [''])[0].slice(0, 110))
        await mode({ historyMinutes: span(30, 0), potBalance: 5_000_000_000 }); r = run(HOUR)
        t('…thirty minutes that end now: "nothing to do", and the line says how long the cover lasts (about 31 minutes)', r.status === 0 && /nothing to do/.test(r.out) && /the cover lasts about 3[01] minutes/.test(r.out), (r.out.match(/^DRY RUN OK[^\n]*/m) ?? [''])[0].slice(0, 110))
        await mode({ historyCoverage: 45, potBalance: 5_000_000_000 }); r = run([...HOUR, '--send'], {}, 90_000)
        t('record-hour --send on a covered, young hour: DONE, nothing sent, and the last line says how long the cover lasts',
            r.status === 0 && /^DONE: the hour is covered and the light is on\. Announce now — the cover lasts about \d+ minutes/m.test(r.out) && (await sentNow()).length === 0, String(r.status))
        // three recorded minutes, two of them about to leave the hour, with --target 3
        if (new Date().getSeconds() > 40) await new Promise(res => setTimeout(res, (62 - new Date().getSeconds()) * 1000))
        await mode({ historyMinutes: [minute() - 29, minute() - 58, minute() - 59], coverageAdvance: true }); r = run([...HOUR, '--send', '--target', '3'], {}, 240_000)
        {
            const n = (await sentNow()).length
            t('record-hour --send --target 3 with three recorded minutes of which two leave the hour within two minutes: it RECORDS before it stops',
                n >= 1 && n <= 2 && /recorded \(/.test(r.out) && /OK\s+3 of the last 60 minutes are covered/.test(r.out) && r.status === 2, `${n} sent, exit ${r.status}`)
        }
        t('the checklist (step 8c) names the cover\'s length: the script counts the young minutes', /the cover lasts/.test(text('docs/launch-checklist.md')))

        // --- a NEXT_PUBLIC_ line no file of the app reads is no line of a build ---
        await mode({}); env('', BASE + `NEXT_PUBLIC_NOBODY_READS_THIS=${FW}\nNEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}\n`); r = run(CHK)
        t('--check-env with a NEXT_PUBLIC_ line in .env.local that no file of the app reads: the environment passes; the line is listed with "NOT compiled in" and no other line carries that mark', r.status === 0
            && /NEXT_PUBLIC_NOBODY_READS_THIS\s+\S+\s+from the env file — no file of the app reads it: NOT compiled in/.test(r.out) && (r.out.match(/NOT compiled in/g) ?? []).length === 1 && /NEXT_PUBLIC_APP_FEE_WALLET\s+\S+\s+from the env file\n/.test(r.out), `exit ${r.status}, ${(r.out.match(/NOT compiled in/g) ?? []).length} mark(s)`)

        // --- the environment check reads the fee figure of BOTH languages ---
        {
            const enM = text('lib/i18n.tsx').match(/^\s+feesNippin1: '.*?(\d+(?:\.\d+)?)% to (\d+(?:\.\d+)?)% of the SOL side/m), zhM = text('lib/i18n.tsx').match(/^\s+feesNippin1: '.*?SOL 一侧的 (\d+(?:\.\d+)?)% 至 (\d+(?:\.\d+)?)%/m)
            const en = enM ? `${enM[1]}% to ${enM[2]}%` : undefined, zh = zhM ? `${zhM[1]}% to ${zhM[2]}%` : undefined
            await mode({}); env('', BASE + `NEXT_PUBLIC_LOOKUP_TABLE_HASH=${HASH}\n`); r = run(CHK)
            t('--check-env names the fee range the terms say in English AND in Chinese, and says nothing more while the two agree', en !== undefined && en === zh && r.status === 0 && r.out.includes(`“${en}”`) && !/the Chinese line says/.test(r.out), `${en} / ${zh}`)
        }

        // --- the local server follows no link out of the folder ---
        {
            const DIR = mkdtempSync(join(tmpdir(), 'nippin-serve-link-')), OUT = join(DIR, 'out')
            try {
                mkdirSync(OUT); mkdirSync(join(DIR, 'secret')); writeFileSync(join(DIR, 'secret', 'key.txt'), 'not the export'); writeFileSync(join(OUT, 'index.html'), '<title>lobby</title>'); writeFileSync(join(OUT, '404.html'), '<title>not here</title>')
                symlinkSync(join('..', 'secret', 'key.txt'), join(OUT, 'link.txt')); symlinkSync(join('..', 'secret'), join(OUT, 'linkdir')); symlinkSync('index.html', join(OUT, 'alias.html'))
                const mod = await import(join(root, 'scripts', 'serve-out.mjs')) as { fileFor: (dir: string, url: string) => string | null; serveOut: (o: { dir: string; port: number }) => Promise<{ port: number; close: () => Promise<void> }> }
                const s = await mod.serveOut({ dir: OUT, port: 0 })
                const got = async (path: string) => { const res = await fetch(`http://127.0.0.1:${s.port}${path}`, { headers: { connection: 'close' } }); return { status: res.status, body: await res.text() } }
                const [a, b, c] = [await got('/link.txt'), await got('/linkdir/key.txt'), await got('/alias.html')]
                await s.close()
                t('serve-out: a link in the export that points OUT of it — to a file, to a folder — is not served; a link to a file inside it is',
                    a.status === 404 && b.status === 404 && !a.body.includes('not the export') && !b.body.includes('not the export') && mod.fileFor(OUT, '/link.txt') === null && mod.fileFor(OUT, '/linkdir/key.txt') === null && c.status === 200 && /lobby/.test(c.body), `${a.status} ${b.status} ${c.status}`)
            } finally { rmSync(DIR, { recursive: true, force: true }) }
        }

        // (the upload's stop sentence — at which file, how many are paid for, that no manifest exists — is RUN in section 20, against a recorder)

        // --- the table script: its three stops ---
        {
            const LTS = 'scripts/create-lookup-table.mjs'
            env(); await mode({}); r = run([LTS, '--check', FW])
            t('create-lookup-table --check on an address that is no table (the fee wallet): "not a lookup table (owner …, 0 bytes)", exit 1 — no library error, no advice about a table "created above"',
                r.status === 1 && /not a lookup table \(owner 11111111…, 0 bytes\)/.test(r.out) && !/ERR_BUFFER_OUT_OF_BOUNDS|If a table was created above/.test(r.out) && !trace(r.out), String(r.status))
            r = run([LTS, '--check', '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo'])
            t('…and on a config: the same sentence with its owner and size', r.status === 1 && /not a lookup table \(owner dbcij3LW…, 1048 bytes\)/.test(r.out) && !/account type mismatch|If a table was created above/.test(r.out), String(r.status))
            r = run([LTS, '--send', '--keypair', PAYER, '--extend', FW, '--freeze', '--yes'], {}, 60_000)
            t('…--extend with such an address: the same, nothing sent', r.status === 1 && /not a lookup table \(owner 11111111…, 0 bytes\)/.test(r.out) && (await sentNow()).length === 0, String(r.status))
            await mode({ alt: true }); r = run([LTS, '--send', '--keypair', PAYER, '--freeze'], { NEXT_PUBLIC_RPC_URL: RPC }, 240_000, root, '')
            const made = (r.out.match(/^creating\s+([1-9A-HJ-NP-Za-km-z]{32,44})/m) ?? [])[1] ?? ''
            t('the table made and filled, the input at its end at the freeze prompt (a closed pipe): "not confirmed — the table stays open", the resume command whole with the table\'s address, exit 1',
                r.status === 1 && made !== '' && /not confirmed/.test(r.out) && r.out.includes(`run again with --send --keypair <the same key> --extend ${made} --freeze`), `exit ${r.status}`)
            t('…a step that fails in simulation names the way on: the table\'s address with --check, then --send --keypair <the same key> --extend <address> --freeze — or "no table exists yet" for the creation (source)',
                /fails in simulation[^\n]*\$\{onward\}/.test(code(LTS)) && /No table exists yet/.test(code(LTS))
                && /--check \$\{table\.toBase58\(\)\} shows what it holds; then go on with --send --keypair <the same key> --extend \$\{table\.toBase58\(\)\} --freeze/.test(code(LTS)))
        }

        // --- record-position: a read that fails is a sentence ---
        {
            const grad = ((await get('/__tokens')) as { mint: string; position: string | null; migrated: boolean }[]).find(x => x.migrated && x.position)!
            const POS = ['scripts/record-position.mjs', '--cluster', 'mainnet', grad.mint, '--position', grad.position!]
            const outs: { status: number | null; out: string }[] = []
            for (const method of ['getLatestBlockhash', 'getAccountInfo', 'getMultipleAccounts']) { env(); await mode({ http500For: { [method]: 1 } }); outs.push(run(POS, {}, 90_000)) }
            t('record-position with one failed read (the blockhash, an account, several accounts): each time "STOPPED: …", "Nothing was sent", exit 1 — no stack trace',
                outs.every(x => x.status === 1 && /STOPPED:/.test(x.out) && /Nothing was sent/.test(x.out) && !trace(x.out)) && (await sentNow()).length === 0, outs.map(x => `${x.status}${trace(x.out) ? ' trace' : ''}`).join(' | '))
        }

        // --- create-configs: the read between the two sends, the flags that contradict, the registry's keypair, what the transaction carries ---
        {
            const CENV = { NIPPIN_BURN_PROGRAM: prog.pubkey }
            const CLAIMER = PublicKey.findProgramAddressSync([Buffer.from('claimer')], new PublicKey(prog.pubkey))[0].toBase58()
            const CC = (sol: string, usdc: string, more: string[]) => ['scripts/create-configs.mjs', '--cluster', 'mainnet', '--rpc', RPC, '--payer', PAYER, '--config-sol', sol, '--config-usdc', usdc, '--program-keypair', prog.path, ...more]
            const record = () => JSON.parse(String(readFileSync(join(ENVDIR, 'configs-created.mainnet.json'), 'utf8'))) as { configs: Record<string, Record<string, unknown> | undefined> }
            const g1 = keyFile('c19-g-sol.json'), g2 = keyFile('c19-g-usdc.json')
            rmSync(join(ENVDIR, 'configs-created.mainnet.json'), { force: true })
            // the first reading of the blockhash after the SOL config is confirmed — the one between the two sends — fails
            await mode({ materializeConfigs: { SOL: g1.pubkey, USDC: g2.pubkey, claimer: CLAIMER, honest: true }, http500AfterConfirm: 'getLatestBlockhash' }); r = run(CC(g1.path, g2.path, ['--send', '--yes']), CENV, 120_000, ENVDIR)
            {
                const rec = existsSync(join(ENVDIR, 'configs-created.mainnet.json')) ? record().configs : {}
                t('create-configs --send, the blockhash read BETWEEN the two sends failing: "NOT FINISHED … --resume", the record written with the SOL config in it, one transaction sent, exit 1 — no stack trace',
                    r.status === 1 && !trace(r.out) && /NOT FINISHED/.test(r.out) && /--resume/.test(r.out) && /the USDC config was NOT sent/.test(r.out) && rec.SOL?.identical === true && !('USDC' in rec) && (await sentNow()).length === 1, `exit ${r.status}; record ${JSON.stringify(rec).slice(0, 80)}`)
            }
            await mode({}); r = run(CC(cfgSol.path, cfgUsdc.path, ['--send', '--readback', '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo', '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7']), CENV, 90_000, ENVDIR)
            t('create-configs --send with --readback: refused, exit 2, nothing sent', r.status === 2 && /--send and --readback contradict each other/.test(r.out) && (await sentNow()).length === 0, String(r.status))
            r = run(['scripts/create-configs.mjs', '--cluster', 'mainnet', '--rpc', RPC, '--resume', '--readback', '4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo', '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7'], CENV, 90_000, ENVDIR)
            t('…--resume with --readback: refused too', r.status === 2 && /--resume and --readback contradict each other/.test(r.out), String(r.status))
            const regKey = keyFile('c19-registry.json'), h1 = keyFile('c19-h-sol.json'), h2 = keyFile('c19-h-usdc.json')
            r = run(CC(regKey.path, h2.path, ['--dry-run', '--registry-keypair', regKey.path]), CENV, 90_000, ENVDIR)
            t('create-configs with the registry\'s keypair given as a config keypair and named by --registry-keypair: stopped, exit 2 — "would occupy the registry program\'s address"',
                r.status === 2 && /the --config-sol file is the registry program's keypair/.test(r.out) && !/DRY RUN CLEAN/.test(r.out), String(r.status))
            r = run(CC(h1.path, h2.path, ['--dry-run', '--registry-keypair', prog.path]), CENV, 90_000, ENVDIR)
            t('…--registry-keypair that is the money program\'s keypair: stopped (two programs cannot share one address)', r.status === 2 && /--registry-keypair is the money program's keypair/.test(r.out), String(r.status))
            r = run(CC(h1.path, h2.path, ['--dry-run', '--registry-keypair', regKey.path]), CENV, 90_000, ENVDIR)
            t('…and a dry run with all four files distinct: clean — and section 4 prints what each BUILT transaction carries and compares it with what is wanted (27 fields, the threshold, the curve), before the simulation',
                r.status === 0 && /DRY RUN CLEAN/.test(r.out) && /OK\s+SOL: the built instruction carries the 27 fields wanted/.test(r.out) && /OK\s+USDC: the built instruction carries the 27 fields wanted/.test(r.out) && /OK\s+SOL: …its threshold is the one wanted/.test(r.out)
                && /migrationQuoteThreshold\s+85000000000/.test(r.out) && /sqrtStartPrice\s+\d{10,}/.test(r.out), String(r.status))
        }
    }

    // =====================================================================================================================
    // 20. The rules of a script's source, run: record-hour's three unseen recordings, its priority fee as SENT, record-position's
    // comparison with the registry's row, the freeze's typed word, the table script's balance, and the upload's plan — the
    // manifest, the fallback, the stops, the top-up — against a recorder.
    console.log(`\n20. THE RULES OF A SCRIPT'S SOURCE, RUN\n${line()}`)
    {
        const get = async (p: string) => (await (await fetch(RPC + p, { headers: { connection: 'close' } })).json()) as unknown
        const sentNow = async () => (await get('/__sent')) as { names: string[]; b64: string; alt?: { kind: string }[] }[]
        const account = async (address: string) => ((await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [address, { encoding: 'base64' }] }) })).json()) as { result: { value: { data: [string, string]; lamports: number; owner: string } | null } }).result.value
        const { Transaction } = await import('@solana/web3.js')
        const HOUR = ['scripts/record-hour.mjs', '--cluster', 'mainnet', '--payer', PAYER]
        const minute = () => Math.floor(Date.now() / 60_000)
        const FAST = { NIPPIN_RECORD_PERIOD_MS: '1000' }   // the wait between two recordings: a second instead of a minute and a second

        // --- record-hour: three confirmed recordings the history does not show ---
        // (freshBlockhash: the fake hands out ONE blockhash otherwise — two recordings a second apart would be the same bytes, the same signature)
        env(); await mode({ historyMinutes: [minute() - 10, minute() - 11], potBalance: 5_000_000_000, freshBlockhash: true }); r = run([...HOUR, '--send'], FAST, 180_000)
        {
            const n = (await sentNow()).length
            t('record-hour --send through an endpoint that confirms every recording while its history shows none of them: it stops after the THIRD — "three recordings in a row were confirmed, and the price history read back shows none of them", exit 1',
                r.status === 1 && n === 3 && /three recordings in a row were confirmed, and the price history read back shows none of them/.test(r.out), `${n} sent, exit ${r.status}`)
            t('…and the shortened wait is named in the output (a seam only this test sets — a recording belongs to its minute)', /\[NIPPIN_RECORD_PERIOD_MS=1000 is set in this shell — unset it/.test(r.out))
        }
        r = run([...HOUR, '--send'], { NIPPIN_RECORD_PERIOD_MS: '500' }, 60_000)
        t('…a wait under a second, or an empty export of the variable, is refused with a sentence before anything is read', r.status === 1 && /NIPPIN_RECORD_PERIOD_MS is "500" in this shell/.test(r.out) && (await sentNow()).length === 3 && run([...HOUR, '--send'], { NIPPIN_RECORD_PERIOD_MS: '' }, 60_000).status === 1, String(r.status))
        // --- …an honest history: recordings into ONE minute are each shown (the newest slot is theirs) and never counted as unseen; the
        // priority fee is read out of what was SENT ---
        if (new Date().getSeconds() > 35) await new Promise(res => setTimeout(res, (61 - new Date().getSeconds()) * 1000))
        await mode({ historyMinutes: [minute()], coverageAdvance: true, potBalance: 5_000_000_000, freshBlockhash: true }); r = run([...HOUR, '--send', '--target', '2', '--priority', '12345'], FAST, 180_000)
        {
            const sent = await sentNow()
            const txs = sent.map(s => Transaction.from(Buffer.from(s.b64, 'base64')))
            const budget = (tx: InstanceType<typeof Transaction>) => tx.instructions.filter(i => i.programId.toBase58() === 'ComputeBudget111111111111111111111111111111').map(i => Buffer.from(i.data))
            const price = (tx: InstanceType<typeof Transaction>) => { const d = budget(tx).find(b => b[0] === 3); return d ? d.readBigUInt64LE(1) : null }
            const limit = (tx: InstanceType<typeof Transaction>) => { const d = budget(tx).find(b => b[0] === 2); return d ? d.readUInt32LE(1) : null }
            t('record-hour --send --target 2 from a minute that is already recorded, on an honest history: it records into that minute until the next one comes (three times or more) and is NOT stopped as "confirmed and not shown"; then 2 are covered',
                sent.length >= 3 && !/three recordings in a row/.test(r.out) && !/ABORTED/.test(r.out) && /OK\s+2 of the last 60 minutes are covered/.test(r.out), `${sent.length} sent, exit ${r.status}`)
            t('--priority 12345: every transaction SENT carries exactly that price (micro-lamports per compute unit) and the limit of 60,000 units, before the recording',
                txs.length > 0 && new Set(sent.map(s => s.b64)).size === sent.length && txs.every(tx => price(tx) === 12345n && limit(tx) === 60_000 && tx.instructions.length === 3 && tx.instructions[2].programId.toBase58() === '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z'), txs.length ? `price ${price(txs[0])}, limit ${limit(txs[0])}` : 'nothing sent')
        }

        // --- record-position: the row's position against ours, by its run ---
        {
            const grad = ((await get('/__tokens')) as { mint: string; pool: string; position: string | null; migrated: boolean }[]).find(x => x.migrated && x.position)!
            const REG = new PublicKey('AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg'), pool = new PublicKey(grad.pool), OURS = 1_000_000_000_000n
            await mode({})
            const marker = await account(PublicKey.findProgramAddressSync([Buffer.from('entry'), pool.toBuffer()], REG)[0].toBase58())
            const index = marker ? Buffer.from(marker.data[0], 'base64').readUInt32LE(8) : -1, o = 80 + 88 * index
            // the page of the config whose row at the marker's index names this pool
            let PAGE = '', page = Buffer.alloc(0), pageLamports = 0
            for (const cfg of ['4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo', '371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7']) {
                const a = PublicKey.findProgramAddressSync([Buffer.from('registry'), new PublicKey(cfg).toBuffer(), Buffer.from([0, 0])], REG)[0].toBase58(), got = index < 0 ? null : await account(a)
                const d = got ? Buffer.from(got.data[0], 'base64') : Buffer.alloc(0)
                if (d.length >= o + 88 && d.subarray(o, o + 32).equals(pool.toBuffer())) { PAGE = a; page = d; pageLamports = got!.lamports }
            }
            const ours = await account(grad.position!), oursData = Buffer.from(ours?.data[0] ?? '', 'base64')
            const u128 = (n: bigint) => { const b = Buffer.alloc(16); b.writeBigUInt64LE(n & 0xffffffffffffffffn, 0); b.writeBigUInt64LE(n >> 64n, 8); return b }
            const STRANGER = Keypair.generate().publicKey
            // the page with its row naming `position`; when that is not ours, a second position of the same pool that holds `locked`
            const rowNames = (position: InstanceType<typeof PublicKey>, locked: bigint) => {
                const d = Buffer.from(page); position.toBuffer().copy(d, o + 40); u128(locked).copy(d, o + 72)
                const other = Buffer.from(oursData); u128(locked).copy(other, 184)
                return { extra: { [PAGE]: { lamports: pageLamports, owner: REG.toBase58(), data: d.toString('base64') }, ...(position.toBase58() === grad.position ? {} : { [position.toBase58()]: { lamports: ours!.lamports, owner: ours!.owner, data: other.toString('base64') } }) } }
            }
            const POS = ['scripts/record-position.mjs', '--cluster', 'mainnet', grad.mint, '--position', grad.position!]
            const found = PAGE !== '' && oursData.length >= 200 && oursData.readBigUInt64LE(184) === OURS
            await mode(rowNames(STRANGER, OURS * 2n)); r = run(POS)
            t('record-position, the registry\'s row names ANOTHER position that holds MORE locked liquidity than ours: FAIL, "the program would refuse ours (PositionNotBetter). Nothing sent.", exit 1 — nothing simulated',
                found && r.status === 1 && /the registry's row names ANOTHER position/.test(r.out) && r.out.includes(STRANGER.toBase58()) && /FAIL\s+ours holds more permanently locked liquidity/.test(r.out) && /\(PositionNotBetter\)\. Nothing sent\./.test(r.out) && !/simulates clean/.test(r.out), `exit ${r.status}`)
            await mode(rowNames(STRANGER, OURS)); r = run(POS)
            t('…that holds EXACTLY as much: the same stop (the program takes ours only when it holds more)', found && r.status === 1 && /\(PositionNotBetter\)\. Nothing sent\./.test(r.out) && !/simulates clean/.test(r.out), `exit ${r.status}`)
            await mode(rowNames(STRANGER, 1n)); r = run(POS)
            t('…a stranger\'s position with one unit of locked dust, recorded before ours: ours holds more — the script goes on, the transaction simulates, DRY RUN OK',
                found && r.status === 0 && /the registry's row names ANOTHER position/.test(r.out) && /OK\s+ours holds more permanently locked liquidity/.test(r.out) && /record_position simulates clean/.test(r.out) && /DRY RUN OK: nothing sent/.test(r.out), `exit ${r.status}`)
            await mode(rowNames(new PublicKey(grad.position!), OURS)); r = run(POS)
            t('…the row names OUR position: "the registry already holds this position for the pool — nothing to do", exit 0, nothing simulated', found && r.status === 0 && /the registry already holds this position for the pool — nothing to do/.test(r.out) && !/simulates clean/.test(r.out), `exit ${r.status}`)
        }

        // --- the table script: the freeze's typed word, and the payer's balance ---
        {
            const LTS = 'scripts/create-lookup-table.mjs', payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(String(readFileSync(PAYER, 'utf8'))) as number[])).publicKey.toBase58()
            const alt = async () => (await get('/__alt')) as { applied: string[]; tables: Record<string, { authority: string | null; n: number }> }
            env(); await mode({ alt: true }); r = run([LTS, '--send', '--keypair', PAYER, '--freeze'], {}, 240_000, root, 'nope\n')
            const made = (r.out.match(/^creating\s+([1-9A-HJ-NP-Za-km-z]{32,44})/m) ?? [])[1] ?? ''
            let a = await alt()
            t('the table made and filled, "nope" typed at the freeze prompt: "not confirmed — the table stays open", NO freeze is sent — the table keeps the payer as its authority; exit 1',
                r.status === 1 && made !== '' && /not confirmed —/.test(r.out) && !/the input ended/.test(r.out) && a.tables[made]?.authority === payer && !a.applied.some(x => /freeze/.test(x)) && (await sentNow()).length > 0 && !(await sentNow()).some(s => (s.alt ?? []).some(x => x.kind === 'freeze'))
                && r.out.includes(`to freeze it, run again with --send --keypair <the same key> --extend ${made} --freeze.`), `exit ${r.status}`)
            r = run([LTS, '--send', '--keypair', PAYER, '--extend', made || FW, '--freeze'], {}, 240_000, root, 'freeze\n'); a = await alt()
            t('…run again with --send --keypair <the same key> --extend <that table> --freeze, as the sentence says, and "freeze" typed: frozen — no authority remains, exit 0', r.status === 0 && made !== '' && a.tables[made]?.authority === null && a.applied.some(x => /freeze applied/.test(x)) && /frozen: no authority remains/.test(r.out)
                && (await sentNow()).some(s => (s.alt ?? []).some(x => x.kind === 'freeze')), `exit ${r.status}`)
            await mode({ alt: true, balance: 29_999_999 }); r = run([LTS, '--send', '--keypair', PAYER, '--freeze', '--yes'], {}, 60_000)
            t('a payer one lamport short of 0.03 SOL: "fewer than 0.03 SOL", exit 1, nothing sent, no table created', r.status === 1 && /fewer than 0\.03 SOL/.test(r.out) && !/^creating/m.test(r.out) && (await sentNow()).length === 0, `exit ${r.status}`)
        }

        // --- the upload's plan against a recorder (scripts/upload-plan.mjs — what upload-site.mjs decides behind its build) ---
        {
            type Item = { id: string; data: Buffer; tags: Record<string, string> }
            type Manifest = { manifest: string; version: string; index: { path: string }; fallback: { id: string }; paths: Record<string, { id: string }> }
            const plan = await import(join(root, 'scripts', 'upload-plan.mjs')) as {
                keysOf: (files: string[]) => Record<string, string>; manifestOf: (keys: Record<string, string>, ids: Record<string, string | undefined>) => Manifest
                policyStop: (html: string) => string | null; contentStop: (o: { files: string[]; read: (f: string) => string; hash: string }) => string | null; topUpLamports: (need: bigint, have: bigint, wincPerSol: string) => number
                uploadAll: (o: { turbo: unknown; files: string[]; keys: Record<string, string>; read: (f: string) => Buffer; log: (s: string) => void }) => Promise<{ ids: Record<string, string>; manifest: Manifest; id: string }>
            }
            const files = ['404.html', '_next/static/a.js', 'catalog.html', 'index.html', 'sub/page.html', 'terms.html']
            const keys = plan.keysOf(files)
            t('the manifest\'s keys: every file under its own name, a page of the first level also without ".html" (catalog, terms — not index, not 404, not a page in a subfolder), and the checksum list under its own name',
                Object.keys(keys).sort().join(' ') === [...files, 'SHA256SUMS', 'catalog', 'terms'].sort().join(' ') && keys.catalog === 'catalog.html' && keys.terms === 'terms.html' && keys.SHA256SUMS === 'SHA256SUMS' && files.every(f => keys[f] === f), Object.keys(keys).length + ' keys')
            // the recorder: every item kept with its tags, an id of its own for each; `failAt` makes the n-th upload fail
            const recorder = (failAt = 0) => { const items: Item[] = []; let calls = 0; return { items, turbo: { upload: async ({ data, dataItemOpts }: { data: Buffer; dataItemOpts: { tags: { name: string; value: string }[] } }) => { if (++calls === failAt) throw new Error('socket hang up'); const id = `item-${String(calls).padStart(2, '0')}`; items.push({ id, data: Buffer.from(data), tags: Object.fromEntries(dataItemOpts.tags.map(x => [x.name, x.value])) }); return { id } } } } }
            const read = (f: string) => Buffer.from(`the bytes of ${f}`)
            let rec = recorder(); const said: string[] = []
            const done = await plan.uploadAll({ turbo: rec.turbo, files, keys, read, log: (s) => said.push(s) })
            const idOf = (f: string) => rec.items.find(i => i.data.equals(read(f)))?.id ?? `(no item for ${f})`
            const m = JSON.parse(String(rec.items.at(-1)?.data ?? '{}')) as Manifest
            t('uploadAll: every file once and in order, the checksum list after them, the manifest LAST — eight items for six files; each tagged with its type (the list as text) and with nothing else; one line said per file',
                rec.items.length === 8 && files.every((f, i) => rec.items[i].data.equals(read(f))) && rec.items[6].data.equals(read('SHA256SUMS')) && rec.items[6].tags['Content-Type'] === 'text/plain; charset=utf-8' && rec.items[1].tags['Content-Type'] === 'text/javascript; charset=utf-8' && rec.items[0].tags['Content-Type'] === 'text/html; charset=utf-8'
                && rec.items[7].tags['Content-Type'] === 'application/x.arweave-manifest+json' && rec.items.every(i => Object.keys(i.tags).join(',') === 'Content-Type') && done.id === rec.items[7].id && said.length === 7, `${rec.items.length} items`)
            {
                // the upload itself: what `--send` decides, and the tags of the probe's own two items
                const site = String(readFileSync(join(root, 'scripts', 'upload-site.mjs'), 'utf8')), probe = String(readFileSync(join(root, 'scripts', 'arweave-paid-probe.mjs'), 'utf8'))
                const leaves = site.indexOf('if (!sending) { console.log(')
                const behind = ["import('@ardrive/turbo-sdk/node')", 'readKeypair(Keypair, keyPath)', 'TurboFactory.authenticated(', 'turbo.topUpWithTokens(', 'turbo.submitFundTransaction(', 'await uploadAll('].map(w => site.indexOf(w))
                t('upload-site.mjs: `sending` is `--send` and nothing else, and the script leaves at `if (!sending)` BEFORE the uploader is loaded, the key read, credits bought or a file uploaded',
                    /^const sending = has\('--send'\)$/m.test(site) && leaves > 0 && /^if \(!sending\) \{ console\.log\([^\n]*\); process\.exit\(0\) \}$/m.test(site) && behind.every(i => i > leaves), behind.map(i => i > leaves ? 'behind' : i < 0 ? 'absent' : 'BEFORE').join(' '))
                const tagNames = [...probe.matchAll(/\{ name: '([^']+)', value:/g)].map(m => m[1])
                t('the paid probe tags its items as the upload does: with their type and with nothing else', tagNames.join() === 'Content-Type' && /thr\.upload\(\{ data, dataItemOpts: \{ tags: \[\{ name: 'Content-Type', value: 'application\/octet-stream' \}\] \} \}\)/.test(probe), tagNames.join())
            }
            t('…the manifest: every key carries the id of THE FILE IT NAMES — "catalog" the id of catalog.html',
                Object.keys(m.paths ?? {}).length === 9 && Object.entries(keys).every(([k, f]) => typeof m.paths[k]?.id === 'string' && m.paths[k].id === idOf(f)) && m.paths.catalog?.id === m.paths['catalog.html']?.id && m.paths.catalog?.id !== m.paths.terms?.id, `catalog → ${m.paths?.catalog?.id}`)
            t('…its index is index.html by path, its fallback the id of 404.html and not the start page\'s',
                m.manifest === 'arweave/paths' && m.version === '0.2.0' && m.index?.path === 'index.html' && m.fallback?.id === idOf('404.html') && m.fallback?.id !== idOf('index.html') && JSON.stringify(done.manifest) === JSON.stringify(m), `fallback ${m.fallback?.id}`)
            const stopAt = async (n: number) => { rec = recorder(n); try { await plan.uploadAll({ turbo: rec.turbo, files, keys, read, log: () => {} }); return '' } catch (e) { return String((e as Error).message) } }
            let stop = await stopAt(4)
            t('the service fails at the fourth item: ONE sentence — "the upload stopped at file 4 of 7 (socket hang up) — 3 of 7 files are uploaded and paid for, and NO manifest exists … Run the same command again"; three items went out, no manifest among them',
                /^the upload stopped at file 4 of 7 \(socket hang up\) — 3 of 7 files are uploaded and paid for, and NO manifest exists: the site has no address yet\. Run the same command again/.test(stop) && rec.items.length === 3 && !rec.items.some(i => /manifest/.test(i.tags['Content-Type'])), stop.slice(0, 60))
            stop = await stopAt(8)
            t('…at the manifest itself: "the upload stopped at the manifest, the last item … 7 of 7 files are uploaded and paid for, and NO manifest exists"', /^the upload stopped at the manifest, the last item \(socket hang up\) — 7 of 7 files are uploaded and paid for, and NO manifest exists/.test(stop) && rec.items.length === 7, stop.slice(0, 60))
            let refused = ''; try { plan.manifestOf(keys, { ...Object.fromEntries([...files, 'SHA256SUMS'].map(f => [f, `id of ${f}`])), 'catalog.html': undefined }) } catch (e) { refused = String((e as Error).message) }
            t('a manifest is never written with a key whose file has no id: refused, the file named', /^no id for catalog\.html$/.test(refused), refused)
            t('an export whose start page carries no Content-Security-Policy is stopped — "the export carries no CSP meta"; with the policy: no stop',
                plan.policyStop('<html><head><title>x</title></head></html>') === 'the export carries no CSP meta' && plan.policyStop('<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">') === null)
            // a toy export: its files by name, and a reader that keeps which of them it was asked for
            const stopOf = (toy: Record<string, string>) => { const read: string[] = []; return { stop: plan.contentStop({ files: Object.keys(toy), read: (f: string) => { read.push(f); return toy[f] }, hash: 'HASH' }), read } }
            t('…an export that carries the source hash nowhere, names Google Fonts, or whose style sheet holds a height in dvh without its vh fallback: stopped, each with its sentence; one that has the hash, no such link and its dvh inside @supports only: no stop',
                stopOf({ 'a.js': 'a', 'b.html': 'b' }).stop === 'the export does not carry the source hash (NEXT_PUBLIC_BUILD_HASH)' && stopOf({ 'a.js': 'a HASH', 'b.css': '@import url(https://fonts.googleapis.com/css2)' }).stop === 'the export references Google Fonts' && stopOf({ 'x.html': 'x', 'a.js': 'a HASH' }).stop === null
                && stopOf({ 'a.js': 'a HASH', '_next/static/chunks/s.css': '.gate-window{height:max(46dvh,300px)}' }).stop === 'the built style sheet has a height in dvh without its vh fallback: .gate-window{height:max(46dvh,300px)} — a browser without dvh would have no height there'
                && stopOf({ 'a.js': 'a HASH', '_next/static/chunks/s.css': '.gate-window{height:max(46vh,300px)}@supports (height:100dvh){.gate-window{height:max(46dvh,300px)}}' }).stop === null)
            const mixed = stopOf({ 'a.js': 'a HASH', 's.css': '.ok{height:1vh}', 'p.html': 'p', 'logo.png': '.x{height:1dvh}', 'f.woff2': 'HASH', 's.css.map': '.y{height:1dvh}', 'SHA256SUMS': 'HASH' })
            t('…the style sheets alone are read for that: a script or a page that holds the same letters — a library writing "height:100dvh" into a string — stops no build; and of an export\'s files only its scripts, style sheets and pages are read at all',
                stopOf({ 'a.js': 'a HASH', 'lib.js': 'x.style.cssText=".m{height:100dvh}"', 'p.html': '<style>.p{height:50dvh}</style>' }).stop === null
                && stopOf({ 'a.js': 'a HASH x.style.cssText=".m{height:100dvh}"', 's.css': '.ok{height:1vh}' }).stop === null
                && mixed.stop === null && mixed.read.join(' ') === 'a.js s.css p.html' && stopOf({ 'logo.png': 'HASH', 'SHA256SUMS': 'HASH' }).stop === 'the export does not carry the source hash (NEXT_PUBLIC_BUILD_HASH)', mixed.read.join(' '))
            const tops = [plan.topUpLamports(3_000n, 1_000n, '2000'), plan.topUpLamports(1_000_000n, 0n, '1000000'), plan.topUpLamports(1n, 0n, '1000000000'), plan.topUpLamports(10n, 9n, '3')]
            t('a top-up sends the missing credits at the service\'s price and a quarter on top, rounded up: what one SOL buys is missing → 1.25 SOL; one credit at a billion a SOL → 2 lamports',
                tops.join(' ') === '1250000000 1250000000 2 416666667', tops.join(' '))
            const up = code('scripts/upload-site.mjs')
            t('upload-site.mjs takes all of it from that module and holds no second copy (source): the two stops, the keys, the top-up figure, the upload; the checksum list does not list itself and its price is asked with the files\'',
                /import \{ SUMS, policyStop, contentStop, keysOf, topUpLamports, uploadAll \} from '\.\/upload-plan\.mjs'/.test(up) && /const stop = policyStop\(built\); if \(stop\) fail\(stop\)/.test(up) && /const stop = contentStop\(\{ files, read: \(f\) => readFileSync\(join\(outDir, f\), 'utf8'\), hash: src\.hash \}\); if \(stop\) fail\(stop\)/.test(up) && !/\(js\|css\|html\)/.test(up) && /const keys = keysOf\(files\)/.test(up)
                && /const lamports = topUpLamports\(need, have, perSol\.winc\)/.test(up) && /await uploadAll\(\{ turbo, files, keys, read: \(f\) => readFileSync\(join\(outDir, f\)\) \}\)\.catch\(e => fail\(e\.message\)\)/.test(up)
                && !/fallback: \{|turbo\.upload\(|keys\[\w+\] = /.test(up) && /filter\(f => f !== SUMS && f !== 'manifest\.json'\)/.test(up) && /const sizes = \[\.\.\.files, SUMS\]\.map\(/.test(up))
        }
    }
} finally {
    rmSync(ENVDIR, { recursive: true, force: true }); fake.kill()
}
console.log('\n' + line('='))
console.log(failures === 0 ? `${checks} CHECKS, ALL PASS (${Math.round((Date.now() - t0) / 1000)} s).` : `${failures} OF ${checks} CHECKS FAILED (${Math.round((Date.now() - t0) / 1000)} s).`)
console.log(line('='))
process.exit(failures === 0 ? 0 : 1)
