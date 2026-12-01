/**
 * How long a quote may stand before its trade is sent.
 *
 * The minimum a trade carries is the one of its quote, so an old quote carries an old minimum. In a token's launch
 * ramp, whose fee falls every nine seconds, a quote taken five seconds after the launch and sent at two hundred
 * carries a minimum 9.8% below what the pool then gives — at a chosen slippage of 1%, and whoever sees the transaction
 * can take the difference. Outside the ramp the same holds for any move in the trader's favour between the preview
 * and the click. After this long the trade boxes drop the quote and go back to "Calculate price".
 */
export const QUOTE_MAX_AGE_MS = 15_000

/** True while a quote taken at `takenAt` may still be sent at `now`. A clock that ran backwards makes it stale. */
export const quoteFresh = (takenAt: number, now: number): boolean => now >= takenAt && now - takenAt <= QUOTE_MAX_AGE_MS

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
