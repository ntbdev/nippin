/**
 * "Burn: open" / "Burn: closed (12 of 60 minutes)" — the Burn page's
 * light and the Verify footer's line, both with the reason. Computed here
 * once, from the state lib/burn.ts reads, so the two places cannot
 * disagree. The star box's greyed button gets its sentence here too
 * (`starClosedText`).
 */
import { HISTORY_BUCKETS, MIN_BURN_LAMPORTS, MIN_BURN_USDC, MIN_HISTORY_COVERAGE, type BurnState } from './burn.ts'

type BurnStatus =
    | { open: true; key: 'burnOpen' }
    | { open: false; key: 'burnClosedThin'; params: { have: number; of: number; need: number } }
    | { open: false; key: 'burnClosedPaused' }
    | { open: false; key: 'burnClosedPool' }
    | { open: false; key: 'burnClosedEmpty' }
    | { open: false; key: 'burnNotDeployed' }
    | { open: false; key: 'burnUnreadable' }

/**
 * Whether a burn would be priced right now, and if not, the one reason
 * shown first. `unreadable` is the chain not answering: that is "unknown",
 * never "closed, the pool is too thin".
 */
export function burnStatus(s: BurnState | null, unreadable = false): BurnStatus {
    if (unreadable) return { open: false, key: 'burnUnreadable' }
    if (!s) return { open: false, key: 'burnNotDeployed' }
    if (s.pumpPaused) return { open: false, key: 'burnClosedPaused' }
    if (!s.poolOk) return { open: false, key: 'burnClosedPool' }
    if (!s.history || !s.history.canPress) {
        return { open: false, key: 'burnClosedThin', params: { have: s.history?.coverage ?? 0, of: HISTORY_BUCKETS, need: MIN_HISTORY_COVERAGE } }
    }
    if (s.waitingRaw.lt(MIN_BURN_LAMPORTS) && s.waitingUsdcRaw.lt(MIN_BURN_USDC)) return { open: false, key: 'burnClosedEmpty' }
    return { open: true, key: 'burnOpen' }
}

/**
 * The sentence on the star box's greyed button, for the reason the box found (`StarBox`'s `offer`, in the program's
 * order): the hour too thin with its minutes, the pool paused, the pool too thin, the SOL/USDC reference too thin. A chain
 * that could not be read is "unknown", never "closed"; any other reason is the bare "Stars: closed" — a reason is named
 * only where it is known.
 */
export function starClosedText(reason: string, s: BurnState | null): { key: string; params?: Record<string, number> } {
    switch (reason) {
        case 'unreadable': return { key: 'starsUnread' }
        case 'historyThin': return { key: 'starsClosedThin', params: { have: s?.history?.coverage ?? 0, of: HISTORY_BUCKETS, need: MIN_HISTORY_COVERAGE } }
        case 'paused': return { key: 'starsClosedPaused' }
        case 'poolThin': return { key: 'starsClosedPool' }
        case 'refThin': return { key: 'starsClosedRef' }
        default: return { key: 'starsClosed' }
    }
}
