'use client'

/**
 * The one hook every panel sends through: the connected wallet's
 * adapter and public key go into lib/tx.ts's `runTx`, the progress
 * comes back as a status the panel can show, and a failure comes back
 * as a text key plus the signature when there is one — so no panel ever
 * prints "Done" before the chain has confirmed and none renders a raw
 * RPC string.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import type { Keypair, PublicKey, TransactionInstruction } from '@solana/web3.js'
import BN from 'bn.js'
import {
    runTx, TxError, txErrorKey, isRejection, mayStillLand, LIGHTHOUSE_PROGRAM, MAX_WALLET_PRIORITY_FEE_LAMPORTS,
    type AdapterLike, type BuiltTx, type Optional, type SendRoute, type WalletRefusal,
} from './tx.ts'
import { rawToText } from './amount.ts'
import { burnErrorKey, BURN_ERROR_CODES, DAMM_V2_PROGRAM, PUMP_AMM_PROGRAM } from './burn.ts'
import { registryErrorName, REGISTRY_ERROR_CODES } from './registry.ts'
import { RAYDIUM_AMM_V4, RAYDIUM_ERRORS } from './raydium.ts'
import { pumpAmmJson } from '@pump-fun/pump-swap-sdk'

type Params = Record<string, string | number>
/** A second sentence a failure carries behind its own: a text key and its figures, made into words where it is drawn. */
export type TxDetail = { key: string; params?: Params }
/** A failure as the panels hold it: the text key, its figures, the signature when there is one, and the detail behind it. */
export type TxFailure = { key: string; params?: Params; signature: string | null; detail?: TxDetail }

export type TxStatus =
    | { state: 'idle' }
    | { state: 'building' }
    | { state: 'signing'; stripped: Optional[]; answered?: boolean }   // `answered`: the wallet has handed its answer back and the app is sending it
    | { state: 'sent'; signature: string; route: SendRoute; seconds: number }
    | { state: 'done'; signature: string; slot: number; stripped: Optional[]; route: SendRoute }
    | ({ state: 'error' } & TxFailure)

/** How long the wallet is waited on in silence before the panels say so under "Confirm in your wallet…": 60 s — a phone's wallet app has to be opened and unlocked first. */
export const WALLET_SILENT_AFTER_MS = 60_000

/**
 * Has the wallet been asked and not answered for `WALLET_SILENT_AFTER_MS`? True from then until the wait ends — with the
 * wallet's answer (`answered`, where the wallet only signs and the app sends), or with the panel's next state. A wallet that takes the transaction and neither sends it nor answers
 * leaves the app waiting for good (seen: one wallet's Android app on a trade it was to send itself); the line the panels
 * draw then says what to look at and how to try again.
 */
export function useWalletSilent(waiting: boolean): boolean {
    const [silent, setSilent] = useState(false)
    useEffect(() => afterSilence(waiting, setSilent), [waiting])
    return silent
}
/**
 * The count behind `useWalletSilent`, without React (the tests run it): says `false` at once and — while the wallet is
 * waited on — `true` when `ms` have passed. Returns what ends the count: the wait is over, or the panel is gone.
 */
export function afterSilence(waiting: boolean, say: (silent: boolean) => void, ms: number = WALLET_SILENT_AFTER_MS): (() => void) | undefined {
    say(false)
    if (!waiting) return undefined
    const id = setTimeout(() => say(true), ms)
    return () => clearTimeout(id)
}

/**
 * What a wallet's answer differed in, as the sentence that follows "The wallet returned a different transaction …"
 * (`walletEdits`, lib/tx.ts): one of seven, with its figures — the fee and the cap in SOL, the added program by its
 * address.
 */
export function walletEditDetail(edit: WalletRefusal): TxDetail {
    const sol = (lamports: number) => rawToText(new BN(String(Math.round(lamports))), 9)
    switch (edit.what) {
        case 'priorityFee': return { key: 'txDiffPriorityFee', params: { fee: sol(edit.lamports), cap: sol(MAX_WALLET_PRIORITY_FEE_LAMPORTS) } }
        case 'computeBudget': return { key: 'txDiffComputeBudget' }
        case 'program': return { key: 'txDiffProgram', params: { program: edit.program } }
        case 'ownChanged': return { key: 'txDiffOwnChanged' }
        case 'signers': return { key: 'txDiffSigners' }
        case 'tooLarge': return { key: 'txDiffTooLarge' }
        case 'unreadable': return { key: 'txDiffUnreadable' }
    }
}

/** A failure as ONE text: its sentence and, where it carries a detail, the frame "What differed: …" around the detail's own. */
export function failureText(t: (key: string, params?: Params) => string, f: { key: string; params?: Params; detail?: TxDetail }): string {
    return f.detail ? `${t(f.key, f.params)} ${t('txWalletDiffered', { detail: t(f.detail.key, f.detail.params) })}` : t(f.key, f.params)
}

/** The known program-error ranges, so a code says who refused. */
const DBC_MESSAGES: Record<number, string> = {
    6002: 'swapSlippage',          // ExceededSlippage
    6012: 'swapTooLargeBuy',       // NotEnoughLiquidity
    6033: 'swapTooLargeBuy',       // InsufficientLiquidity — what the exact-in swap really fails with past the curve's end: a buy that was quoted, and whose room another buy took first
    6013: 'swapCurveGraduating',   // PoolIsCompleted — the curve is full; until the migration has run the token trades nowhere
    6014: 'swapPoolIncomplete',    // PoolIsIncompleted
}

/** DAMM v2 gives the same numbers other meanings (6012 is its `InvalidQuoteMint`): of the curve's five only the slippage refusal is the same there. */
const DAMM_MESSAGES: Record<number, string> = { 6002: 'swapSlippage' }

/** pump AMM's codes (6000…, from its IDL) — a few a trader can hit have their own text, the rest their name. */
const PUMP_MESSAGES: Record<number, string> = { 6004: 'swapSlippage', 6020: 'pumpBuyDisabled', 6021: 'pumpSellDisabled', 6063: 'swapTooLargeBuy' }
const pumpErrorName = (code: number) => (pumpAmmJson as { errors?: { code: number; name: string }[] }).errors?.find(x => x.code === code)?.name ?? null

const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111'
const TOKEN_PROGRAM_IDS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']

/**
 * A simulation that failed because the signer's wallet does not hold what the transaction moves, however the chain
 * says it: the fee payer has no account at all (`AccountNotFound`), not the fee, not the rent of an account the
 * transaction creates — three errors of the transaction as a whole — or a transfer of more lamports (System Program,
 * custom 1) or more tokens (either token program, custom 1) than there are, at the top level or inside a swap, where the
 * token program's own log line says it.
 */
function insufficientFunds(e: TxError): boolean {
    if (/"(AccountNotFound|InsufficientFundsForFee|InsufficientFundsForRent)"/.test(e.message)) return true
    if (e.code !== 1) return false
    if (e.program === SYSTEM_PROGRAM_ID || (e.program !== null && TOKEN_PROGRAM_IDS.includes(e.program))) return true
    return (e.logs ?? []).some(l => /insufficient lamports|Error: insufficient funds/.test(l))
}

/**
 * A failure into a text key. Our program's codes (7000…) by name; the
 * registry's (7500…) by name; Meteora's (6000…) by the few a trader can
 * hit — the curve's, and of the migrated pool's the one that means the
 * same there — else by number; pump's and Raydium's by name when the
 * failing instruction is known to be theirs (their codes overlap
 * Meteora's); everything else by the kind of failure.
 */
export function describeTxError(e: unknown): TxFailure {
    if (e instanceof TxError) {
        const sig = e.signature
        // the wallet's answer was not the transaction it was handed: the sentence, and what differed behind it
        if (e.kind === 'walletTampered' && e.edit) return { key: txErrorKey(e), signature: null, detail: walletEditDetail(e.edit) }
        // the wallet's own guard (a Lighthouse assertion Phantom appended) failed the transaction — its codes (6000…)
        // overlap Meteora's, so the program decides before the number does
        if (e.kind === 'failed' && e.program === LIGHTHOUSE_PROGRAM.toBase58()) return { key: 'txWalletGuardFailed', signature: sig }
        if (e.kind === 'simulationFailed' && insufficientFunds(e)) return { key: 'txInsufficientFunds', signature: null }
        if (e.code !== null && e.program === RAYDIUM_AMM_V4.toBase58()) {
            if (e.code === 30) return { key: 'swapSlippage', signature: sig }
            return { key: 'txProgramRefusedNamed', params: { program: 'Raydium', name: RAYDIUM_ERRORS[e.code] ?? String(e.code) }, signature: sig }
        }
        if (e.code !== null && e.program === PUMP_AMM_PROGRAM.toBase58()) {
            if (PUMP_MESSAGES[e.code]) return { key: PUMP_MESSAGES[e.code], signature: sig }
            return { key: 'txProgramRefusedNamed', params: { program: 'pump', name: pumpErrorName(e.code) ?? String(e.code) }, signature: sig }
        }
        if (e.code !== null) {
            const burn = (Object.entries(BURN_ERROR_CODES).find(([, v]) => v === e.code) ?? [null])[0]
            if (burn) return { key: burn, signature: sig }
            if (e.code >= 7500 && e.code < 7600) {
                const name = (Object.entries(REGISTRY_ERROR_CODES).find(([, v]) => v === e.code) ?? ['?'])[0]
                // a refusal that LANDED paid the network fee — its sentence says so; one the simulation met was never sent
                return { key: e.kind === 'failed' ? 'txRegistryRefusedLanded' : 'txRegistryRefused', params: { name }, signature: sig }
            }
            const meteora = e.program === DAMM_V2_PROGRAM.toBase58() ? DAMM_MESSAGES : DBC_MESSAGES
            if (meteora[e.code]) return { key: meteora[e.code], signature: sig }
            if (e.code >= 6000 && e.code < 7000) return { key: e.kind === 'failed' ? 'txProgramRefusedLanded' : 'txProgramRefused', params: { code: e.code }, signature: sig }
        }
        if (e.kind === 'sendRefused') return { key: 'txSendRefused', params: { msg: e.message.replace(/^The endpoints refused the transaction: /, '').slice(0, 160) }, signature: null }
        return { key: txErrorKey(e), signature: sig }
    }
    const raw = String((e as Error)?.message ?? e)
    const burn = burnErrorKey(raw)
    if (burn) return { key: burn, signature: null }
    const reg = registryErrorName(raw)
    if (reg) return { key: 'txRegistryRefused', params: { name: reg }, signature: null }
    // keys the libraries throw as messages (`poolNotFound`, `swapTooLargeBuy`, …)
    if (/^[a-z][A-Za-z0-9]*$/.test(raw)) return { key: raw, signature: null }
    return { key: txErrorKey(e), signature: null }
}

/**
 * A failure BEFORE anything was signed — while the instructions were being built (a read that failed, a chunk that did
 * not load). A key a library names keeps its own text.
 */
export function describeBuildError(e: unknown): TxFailure {
    const d = describeTxError(e)
    return d.key === 'txUnknown' ? { key: 'txBuildFailed', signature: null } : d
}

/**
 * A wallet adapter's `error` event into a text key for the notice at the top of the page. The adapters emit
 * `WalletSignTransactionError` for EVERY failure of the sign step — a dropped session and "no wallet found" as much as
 * the user's decline — so the name alone is not a decline. The decline is read the way `runTx` reads it.
 */
export function walletErrorKey(e: unknown): { key: string; params?: Record<string, string> } {
    const n = (e as { name?: string } | null)?.name ?? ''
    const m = (e as { message?: string } | null)?.message ?? ''
    if (n === 'WalletNotReadyError' || /not (installed|detected|ready)/i.test(m)) return { key: 'walletNotReady' }
    if (n === 'WalletNotSelectedError') return { key: 'walletNotSelected' }
    if (n === 'WalletConnectionError') return { key: 'walletConnection' }
    if (n === 'WalletDisconnectedError') return { key: 'walletDisconnected' }
    if (isRejection(e)) return { key: 'walletRejected' }
    if (n === 'WalletSignTransactionError' || n === 'WalletSendTransactionError') return { key: 'txWalletFailed' }
    if (n === 'WalletTimeoutError') return { key: 'walletTimeout' }
    // Fallback. The last branch catches the case where neither name nor
    // message is set.
    if (m) return { key: 'walletErrorPrefix', params: { msg: m.slice(0, 160) } }
    if (n) return { key: 'walletErrorPrefix', params: { msg: n } }
    return { key: 'walletErrorUnknown' }
}

/**
 * What the notice at the top of the page says of a wallet adapter's `error` event — or null where it says nothing: a
 * transaction the wallet did not sign or send (`txWalletFailed`) is reported by the panel that asked for it, in that
 * panel's own sentence. The launch form's says "Do not reload this page", where the ordinary sentence says "Reload" —
 * and an adapter that sends by itself may have sent, which that sentence denies. Every other word stands as
 * `walletErrorKey` reads it.
 */
export function walletNotice(e: unknown): { key: string; params?: Record<string, string> } | null {
    const said = walletErrorKey(e)
    return said.key === 'txWalletFailed' ? null : said
}

/**
 * True for a wallet PICKED from the wallet window that cannot answer in this browser: the window is open — a wallet
 * remembered from an earlier visit is no pick — and the library calls the wallet neither installed nor loadable (its
 * extension is not there; on a phone, one of the fixed entries outside that wallet's own browser). `readyState` is the
 * library's word for it, null while no wallet is selected.
 */
export function pickedCannotAnswer(windowOpen: boolean, readyState: string | null): boolean {
    return windowOpen && readyState !== null && readyState !== 'Installed' && readyState !== 'Loadable'
}

/** What a panel's builder hands to `run`: the instructions, and what rides with them. */
type BuiltInstructions = { instructions: TransactionInstruction[]; optional?: Optional[]; extraSigners?: Keypair[] }

export function useTx() {
    const { wallet, publicKey } = useWallet()
    const [status, setStatus] = useState<TxStatus>({ state: 'idle' })
    const busy = status.state === 'building' || status.state === 'signing' || status.state === 'sent'
    /** The last failure, readable right after `run` returned null (state updates are not). */
    const lastError = useRef<TxFailure | null>(null)
    /** One run at a time. A ref, not state: the second click of a double click arrives before any re-render (two wallet requests, two trades). */
    const running = useRef(false)
    /**
     * Set when the last run failed and its transaction MAY STILL LAND (`mayStillLand`, lib/tx.ts): the blockhash it was
     * built on and the last block that can take it. Null after any other run. The launch form reads it
     * (lib/launchMemo.ts).
     */
    const mayLand = useRef<{ blockhash: string; lastValidBlockHeight: number } | null>(null)

    const run = useCallback(async (opts: {
        /** The instructions, ready — or `build`, which makes them inside the run (its reads then happen behind the guard and the "building" status). */
        instructions?: TransactionInstruction[]
        build?: () => Promise<BuiltInstructions | null>
        optional?: Optional[]
        extraSigners?: Keypair[]
        jito?: boolean
    }): Promise<{ signature: string; slot: number; built: BuiltTx } | null> => {
        if (running.current) return null
        const adapter = wallet?.adapter as unknown as AdapterLike | undefined
        if (!adapter || !publicKey) {
            mayLand.current = null
            lastError.current = { key: 'btnConnectFirst', signature: null }
            setStatus({ state: 'error', key: 'btnConnectFirst', signature: null })
            return null
        }
        running.current = true
        lastError.current = null
        mayLand.current = null
        let stripped: Optional[] = []
        let signature: string | null = null
        let route: SendRoute = 'wallet'
        // what the wallet was handed, once it has been: `built` comes before `signing`
        let handed: { blockhash: string; lastValidBlockHeight: number } | null = null, asked = false
        try {
            setStatus({ state: 'building' })
            let made: BuiltInstructions | null
            try {
                made = opts.build ? await opts.build() : { instructions: opts.instructions ?? [] }
            } catch (e) {
                // nothing has been signed yet: say so
                const d = describeBuildError(e)
                lastError.current = d
                setStatus({ state: 'error', key: d.key, params: d.params, signature: null })
                return null
            }
            if (!made) { setStatus({ state: 'idle' }); return null }   // the builder had nothing to send (the panel's own state says why)
            const r = await runTx({
                adapter, payer: publicKey as PublicKey, instructions: made.instructions, optional: made.optional ?? opts.optional,
                extraSigners: made.extraSigners ?? opts.extraSigners, jito: opts.jito,
                onStatus: s => {
                    if (s.state === 'built') { stripped = s.built.stripped; handed = { blockhash: s.built.blockhash, lastValidBlockHeight: s.built.lastValidBlockHeight }; return }
                    if (s.state === 'signing') { asked = true; setStatus({ state: 'signing', stripped }) }
                    if (s.state === 'signed') setStatus({ state: 'signing', stripped, answered: true })
                    if (s.state === 'sent') { signature = s.signature; route = s.route; setStatus({ state: 'sent', signature: s.signature, route: s.route, seconds: 0 }) }
                    if (s.state === 'pending') setStatus({ state: 'sent', signature: s.signature, route, seconds: s.seconds })
                },
            })
            setStatus({ state: 'done', signature: r.signature, slot: r.slot, stripped: r.built.stripped, route: r.route })
            return r
        } catch (e) {
            const d = describeTxError(e)
            // (a blockhash the app does not hold cannot be asked about: no block is past it)
            if (mayStillLand(e, asked)) mayLand.current = handed ?? { blockhash: '', lastValidBlockHeight: Number.POSITIVE_INFINITY }
            lastError.current = { key: d.key, params: d.params, signature: d.signature ?? signature, detail: d.detail }
            setStatus({ state: 'error', key: d.key, params: d.params, signature: d.signature ?? signature, detail: d.detail })
            return null
        } finally {
            running.current = false
        }
    }, [wallet, publicKey])

    const reset = useCallback(() => setStatus({ state: 'idle' }), [])
    return { run, status, busy, reset, lastError, mayLand }
}
