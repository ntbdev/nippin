/**
 * How long a quote may stand before its trade is sent.
 *
 * The minimum a trade carries is the one of its quote, so an old quote carries an old minimum. In a token's launch
 * ramp, whose fee falls every nine seconds, a quote taken five seconds after the launch and sent at two hundred
 * carries a minimum 9.8% below what the pool then gives — at a chosen slippage of 1%, and whoever sees the transaction
 * can take the difference. Outside the ramp the same holds for any move in the trader's favour between the preview
 * and the click. After this long the trade boxes drop the quote and go back to "Calculate price" (`quoteClock`).
 */
export const QUOTE_MAX_AGE_MS = 15_000

/** True while a quote taken at `takenAt` may still be sent at `now`. A clock that ran backwards makes it stale. */
export const quoteFresh = (takenAt: number, now: number): boolean => now >= takenAt && now - takenAt <= QUOTE_MAX_AGE_MS

/**
 * The clock of the quote a trade box shows: `drop` is called when the quote taken at `takenAt` is `QUOTE_MAX_AGE_MS` old —
 * at once when it already is. Returns what stops the clock. No clock runs while there is no quote, and none while a
 * transaction of the box is on its way (`held`: the box's run is busy): the wallet is open over the box then, and the
 * quote on the screen is neither dropped nor called old. It is the quote that transaction was built from unless the
 * reader has asked for a price again meanwhile; the transaction keeps its own either way. Once the verdict is in the
 * clock runs again, and a quote that has grown old meanwhile goes at that moment. (An old quote is still never SENT:
 * the click and the build look at its age themselves — `quoteFresh`, `builtWhileFresh`.)
 */
export function quoteClock(shown: boolean, takenAt: number, held: boolean, drop: () => void, now: () => number = Date.now): (() => void) | undefined {
    if (!shown || held) return undefined
    const left = QUOTE_MAX_AGE_MS - (now() - takenAt)
    if (left <= 0) { drop(); return undefined }
    const id = setTimeout(drop, left)
    return () => clearTimeout(id)
}

/**
 * What a builder made — unless the quote it was made for has grown old meanwhile. The build behind the click reads the
 * chain for seconds, and the transaction would carry the old minimum. `fresh` is asked once more when `build` has
 * returned; a quote too old by then ends the run with `quoteStale` before anything is simulated or signed, and the
 * reader asks for a new price.
 */
export async function builtWhileFresh<T>(build: () => Promise<T>, fresh: () => boolean): Promise<T> {
    const made = await build()
    if (!fresh()) throw new Error('quoteStale')
    return made
}
