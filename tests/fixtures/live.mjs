/**
 * The one rule of the three tests that READ mainnet through the public
 * node (`tx-plumbing.test` section 7, `raydium.test` section 4,
 * `config-readback.test` test 1). Nothing is signed or sent by any of them.
 *
 * A 503, a 403 or a node that takes the connection and never answers is
 * not a defect of the code under test. The rule, for all three:
 *
 *   - a request gets 20 seconds;
 *   - a node that does not answer, or answers "not now" or "not you"
 *     (403, 429, 500 to 504, a network error by its name or code, a
 *     timeout by its name or by the platform's own sentence for it, an
 *     answer cut off in its body — the platform's whole sentence for
 *     that is "terminated" — the app hands an error on as its sentence
 *     alone), SKIPS the section — one `skip` line that says so; a
 *     message that merely holds the word "network", "timeout" or
 *     "terminated" does not;
 *   - any other exception is a failure of the file;
 *   - a section runs whole or not at all: its checks are printed when it
 *     has reached its end, so a skipped section adds no line to the count
 *     (`tests/run.mjs` knows how many checks each section holds) — but a
 *     check that FAILED before the node went quiet is printed and counts.
 */
export const LIVE_NODE = 'https://api.mainnet-beta.solana.com'
const LIVE_TIMEOUT_MS = 20_000

/** `fetch` with the 20-second limit. */
const liveFetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(LIVE_TIMEOUT_MS) })

/** The options of a web3.js `Connection` to the public node: the limit above, and no retries of its own on a 429. */
export const liveOptions = { commitment: 'confirmed', disableRetryOnRateLimit: true, fetch: liveFetch }

/** Whether an exception says "the node did not answer" — and not "the code is wrong". */
export function nodeDidNotAnswer(e) {
    const m = `${e?.name ?? ''} ${e?.message ?? e} ${e?.cause?.code ?? ''} ${e?.cause?.message ?? ''}`
    // A body cut off in the middle is `TypeError: terminated` — what it was stands in its cause alone (a code of the
    // platform's HTTP client, "other side closed"), and the app hands on the sentence alone, behind its own ("The
    // simulation could not run: terminated"): the sentence counts when it is the WHOLE of what the error says.
    const cutOff = /(^|: )terminated$/.test(String(e?.message ?? e).trim())
    return cutOff || /\b(403|429|50[0-4])\b|Forbidden|Too Many Requests|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Time-?out|fetch failed|ECONN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|EAI_AGAIN|ETIMEDOUT|EPIPE|UND_ERR_|other side closed|NetworkError|TimeoutError|AbortError|aborted due to timeout|timed out|socket hang up/i.test(m)
}

/**
 * Runs one live section. `body` gets a `check(name, ok, note)` that holds
 * its lines back; `t` is the file's own printing check. Returns true when
 * the section ran to its end. `alsoSkip`: messages of the test's own that
 * mean "not today" (no funded account among the next leaders).
 */
export async function liveSection(t, what, body, alsoSkip = []) {
    const held = []
    try {
        await body((name, ok, note = '') => { held.push([name, ok, note]) })
    } catch (e) {
        const m = String(e?.message ?? e)
        for (const [name, ok, note] of held) if (!ok) t(name, ok, note)
        if (alsoSkip.includes(m) || nodeDidNotAnswer(e)) { console.log(`  skip  ${what}: ${alsoSkip.includes(m) ? m : `the public node did not answer (${m.replace(/\s+/g, ' ').slice(0, 100)})`}`); return false }
        t(`${what} runs to its end`, false, m.replace(/\s+/g, ' ').slice(0, 120))
        return false
    }
    for (const [name, ok, note] of held) t(name, ok, note)
    return true
}
