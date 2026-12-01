/**
 * A number for the eye, in a locale: at most `max` decimals, at least
 * `min`. Money under 100 is written with `min` = 2 — "$10.40" beside
 * "$30.18", never "$10.4".
 */
export function formatNumber(n: number, locale: string, max = 6, min = 0): string {
    return n.toLocaleString(locale, { minimumFractionDigits: Math.min(min, max), maximumFractionDigits: max })
}
