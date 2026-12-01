/**
 * One rule for every script's command line: a flag the script does not
 * know, a flag without its value, or a word too many stops the script
 * before it reads or sends anything. `--help` (or `-h`) prints the usage
 * and exits 0.
 *
 *   checkArgs(process.argv.slice(2), {
 *       usage: 'usage: node scripts/x.mjs --cluster <name> [--send]',
 *       values: { '--cluster': 1 },        // flags that take that many values
 *       flags: ['--send'],                  // flags that take none
 *       positional: 0,                      // how many other words at most (Infinity: any number)
 *       hints: { '--rpc': 'this script reads its endpoint from NEXT_PUBLIC_RPC_URL' },
 *       code: 1,                            // the exit code of a refusal: 1 as the launch scripts' ABORTED, 2 in ops/ (their usage errors)
 *   })
 *
 * No dependency, so the scripts under ops/ and rehearsal/ can use it too.
 *
 * Beside the rule, two small things more than one script needs and none should spell its own way: whether a file was
 * started or imported (`startedAs`) and a keypair file read without a character of it reaching the screen (`readKeypair`).
 */
import { fileURLToPath } from 'node:url'
import { realpathSync, readFileSync } from 'node:fs'

export function checkArgs(args, { usage, values = {}, flags = [], positional = 0, hints = {}, code = 1 }) {
    if (args.includes('--help') || args.includes('-h')) { console.log(usage); process.exit(0) }
    const stop = (message) => { console.error(`${message}\n\n${usage}`); process.exit(code) }
    let words = 0
    for (let i = 0; i < args.length; i++) {
        const a = args[i]
        if (Object.hasOwn(values, a)) {
            for (let n = 1; n <= values[a]; n++) {
                const v = args[i + n]
                if (v === undefined || v.startsWith('--')) {
                    // for --rpc the wording of the scripts
                    if (a === '--rpc') stop(`--rpc needs a URL (http:// or https://) — got "${v ?? '(nothing)'}"`)
                    stop(`${a} needs a value${values[a] > 1 ? ` (${values[a]} of them)` : ''} — got ${v === undefined ? 'nothing' : `"${v}", which is a flag`}`)
                }
            }
            i += values[a]
            continue
        }
        if (flags.includes(a)) continue
        if (a.startsWith('-')) {
            const name = a.split('=')[0]
            if (a.includes('=') && (Object.hasOwn(values, name) || flags.includes(name))) stop(`write ${name} <${name === '--rpc' ? 'url' : 'value'}> with a space — "${a}" is read as a word, not as ${name === '--rpc' ? 'the endpoint' : 'the value'}`)
            stop(`unknown flag ${a}${hints[name] ? ` — ${hints[name]}` : ''}`)
        }
        if (++words > positional) stop(`unexpected argument "${a}"`)
    }
}

/**
 * True when the file that calls this was started as the script itself, not imported by another. Both names are resolved
 * first: Node gives a module its real path and leaves the command line's as typed, so through a symbolic link (a project
 * folder reached through one) the two spellings differ.
 */
export function startedAs(metaUrl) {
    if (!process.argv[1]) return false
    const real = (p) => { try { return realpathSync(p) } catch { return p } }
    return real(fileURLToPath(metaUrl)) === real(process.argv[1])
}

/**
 * A keypair file, read without putting anything of it on the screen. Returns the keypair, or throws an Error whose message is
 * safe to print. `Keypair` is web3.js's class, handed in — this module has no dependency.
 */
export function readKeypair(Keypair, path) {
    let text
    try { text = readFileSync(path, 'utf8') } catch (e) { throw new Error(e?.code === 'ENOENT' ? `no file at ${path}` : `${path} could not be read (${e?.code ?? 'the read failed'})`) }
    try { return Keypair.fromSecretKey(new Uint8Array(JSON.parse(text))) }
    catch { throw new Error('not a keypair file (a JSON array of 64 numbers is expected, the form solana-keygen writes — nothing of the file is printed)') }
}
