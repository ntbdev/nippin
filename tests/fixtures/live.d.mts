/** The types of `live.mjs` (a plain module, so that the one `.mjs` test can import it too). */
export const LIVE_NODE: string
export const liveOptions: { commitment: 'confirmed'; disableRetryOnRateLimit: boolean; fetch: typeof fetch }
export function nodeDidNotAnswer(e: unknown): boolean
export function liveSection(t: (name: string, ok: boolean, note?: string) => void, what: string, body: (check: (name: string, ok: boolean, note?: string) => void) => Promise<void>, alsoSkip?: string[]): Promise<boolean>
