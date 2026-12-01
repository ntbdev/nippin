/**
 * Stub for the optional package `x402-fetch`.
 *
 * The Turbo SDK loads it only in its x402 branch — payment in USDC on
 * Base, entered only for the token `base-usdc` (`x402EnabledTokens` in
 * the SDK). lib/arweave.ts never takes that route: it uploads with a
 * signer on the free allowance, and when that is refused (402) it pays
 * with a SOL top-up to a throwaway key (the paid fallback) and uploads
 * from that key's credit — still never through x402. So this branch is
 * never entered.
 *
 * The redirect still has to stay — the dynamic import is in the bundle,
 * and without it the build fails because Turbopack tries to resolve it.
 *
 * Should the branch be entered after all, it must fail loudly and
 * understandably rather than quietly pay in a currency nobody chose.
 * This is the last safeguard behind two others: the throwaway key holds
 * upload credit only, never USDC, and lib/arweave.ts caps what the
 * wallet is asked to pay (PAID_UPLOAD_MAX_LAMPORTS).
 */
export function wrapFetchWithPayment() {
    throw new Error(
        'x402 payment path reached. That must not happen: uploads run '
        + 'through the signed route — free, or on credit from a SOL top-up. '
        + 'Nothing was paid here — see lib/arweave.ts.')
}

export default { wrapFetchWithPayment }
