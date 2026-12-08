/**
 * THE ONE PLACE PROGRAM CODES BECOME TEXT — `describeTxError` (lib/useTx.ts)
 *
 * Every panel shows what `describeTxError` returns. The codes of six
 * programs — the money program, the registry, Meteora's curve and pool,
 * pump, Raydium — and the raw messages of wallets and libraries are mapped
 * here, and a key it returns that no dictionary carries is shown to the
 * reader as the raw key name.
 *
 *   node tests/run.mjs tx-errors.test
 */
import { readFileSync } from 'fs'
process.env.NEXT_PUBLIC_BURN_PROGRAM ??= '8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z'
process.env.NEXT_PUBLIC_REGISTRY_PROGRAM ??= 'AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg'
const { describeTxError, describeBuildError, walletErrorKey, walletNotice } = await import('../lib/useTx.ts')
const { TxError } = await import('../lib/tx.ts')
const { BURN_ERROR_CODES, PUMP_AMM_PROGRAM, DBC_PROGRAM, DAMM_V2_PROGRAM } = await import('../lib/burn.ts')
const { REGISTRY_ERROR_CODES, REGISTRY_PROGRAM } = await import('../lib/registry.ts')
const { RAYDIUM_AMM_V4 } = await import('../lib/raydium.ts')

let failures = 0
const t = (name: string, ok: boolean, note = '') => { if (!ok) failures++; console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${name.padEnd(76)}${note}`) }

// the two dictionaries, read as the data they are
const i18n = readFileSync(new URL('../lib/i18n.tsx', import.meta.url), 'utf8').split('\n')
const at = (re: RegExp) => i18n.findIndex(l => re.test(l))
const keysIn = (from: number, to: number) => new Set(i18n.slice(from, to).map(l => (l.match(/^    (\w+):/) ?? [])[1]).filter(Boolean))
const en = keysIn(at(/^const en: /), at(/^const zh: /)), zh = keysIn(at(/^const zh: /), at(/^const dict: /))
const known = (key: string) => en.has(key) && zh.has(key)

const failed = (code: number, program: string) => new TxError('simulationFailed', `custom program error: 0x${code.toString(16)}`, { code, program, instruction: 0 })

console.log('\n1. THE MONEY PROGRAM\'S CODES')
for (const [key, code] of Object.entries(BURN_ERROR_CODES)) {
    const r = describeTxError(failed(code, process.env.NEXT_PUBLIC_BURN_PROGRAM!))
    t(`${code} → ${key}, a text in both languages`, r.key === key && known(key), known(key) ? '' : 'no text!')
}
const burnKeys = Object.values(BURN_ERROR_CODES)
t('every code 7000–7022 of the program the app does not name falls back to a generic text (NoFeeTransfer … NoTrade)', [7001, 7002, 7004, 7005, 7006, 7007, 7009, 7014, 7017, 7018, 7019, 7020, 7021, 7022]
    .every(c => !burnKeys.includes(c) && known(describeTxError(failed(c, process.env.NEXT_PUBLIC_BURN_PROGRAM!)).key)))

console.log('\n2. THE REGISTRY\'S CODES')
for (const [name, code] of Object.entries(REGISTRY_ERROR_CODES)) {
    const r = describeTxError(failed(code, REGISTRY_PROGRAM))
    t(`${code} → txRegistryRefused(${name})`, r.key === 'txRegistryRefused' && r.params?.name === name && known('txRegistryRefused'))
}

console.log('\n3. CODES ARE PER PROGRAM')
{
    const dbc = describeTxError(failed(6004, DBC_PROGRAM.toBase58()))
    const pump = describeTxError(failed(6004, PUMP_AMM_PROGRAM.toBase58()))
    const ray = describeTxError(failed(30, RAYDIUM_AMM_V4.toBase58()))
    t('DBC 6004 and pump 6004 are two different texts', dbc.key !== pump.key && known(dbc.key) && known(pump.key), `${dbc.key} / ${pump.key}`)
    t('Raydium 30 is the slippage text', ray.key === 'swapSlippage' && known('swapSlippage'))
    for (const [code, key] of [[6002, 'swapSlippage'], [6012, 'swapTooLargeBuy'], [6013, 'swapCurveGraduating'], [6014, 'swapPoolIncomplete']] as const) {
        const r = describeTxError(failed(code, DBC_PROGRAM.toBase58()))
        t(`Meteora ${code} → ${key}, a text in both languages`, r.key === key && known(key), r.key === key ? (known(key) ? '' : 'no text!') : `got ${r.key}`)
    }
    for (const [code, key] of [[6004, 'swapSlippage'], [6020, 'pumpBuyDisabled'], [6021, 'pumpSellDisabled'], [6063, 'swapTooLargeBuy']] as const) {
        const r = describeTxError(failed(code, PUMP_AMM_PROGRAM.toBase58()))
        t(`pump ${code} → ${key}, a text in both languages`, r.key === key && known(key), r.key === key ? (known(key) ? '' : 'no text!') : `got ${r.key}`)
    }
    t('a trade that landed on a complete curve is told what the quote says of that state: the token is moving to its pool, reload in a few minutes — and no sentence says "now trades in its pool" of a pool that may not be there',
        describeTxError(failed(6013, DBC_PROGRAM.toBase58())).key === 'swapCurveGraduating'
        && i18n.filter(l => /^    swapCurveGraduating: /.test(l)).length === 2 && /moving to its pool\..*reload in a few minutes\.',$/.test(i18n.find(l => /^    swapCurveGraduating: /.test(l)) ?? '')
        && /正在迁往它的池子.*请几分钟后刷新。',$/.test(i18n.filter(l => /^    swapCurveGraduating: /.test(l))[1] ?? '') && !i18n.some(l => /now trades in its pool/i.test(l)))
    const unknownPump = describeTxError(failed(6999, PUMP_AMM_PROGRAM.toBase58()))
    t('an unknown pump code names the program', unknownPump.key === 'txProgramRefusedNamed' && unknownPump.params?.program === 'pump' && known(unknownPump.key))
    const unknownDbc = describeTxError(failed(6999, DBC_PROGRAM.toBase58()))
    t('an unknown Meteora code is "the program refused" with its number', unknownDbc.key === 'txProgramRefused' && unknownDbc.params?.code === 6999 && known(unknownDbc.key))
    // the migrated pool's program gives the curve's numbers other meanings (6012 InvalidQuoteMint, 6013 InvalidFeeCurve, 6014 InvalidPriceRange, 6033 IdenticalRewardDuration)
    const damm = (code: number) => describeTxError(failed(code, DAMM_V2_PROGRAM.toBase58()))
    t('in the migrated pool only the slippage refusal keeps the curve\'s sentence; its other codes are "the program refused" with the number, not "buy too large" or "curve graduating"',
        damm(6002).key === 'swapSlippage' && [6012, 6013, 6014, 6033].every(c => damm(c).key === 'txProgramRefused' && damm(c).params?.code === c), [6012, 6013, 6014, 6033].map(c => damm(c).key).join(' '))
}

console.log('\n4. RAW WALLET MESSAGES AND LIBRARY KEYS')
{
    t('a wallet\'s hex message is read as the burn code', describeTxError(new Error('Transaction simulation failed: custom program error: 0x1b67')).key === 'burnAllowanceExhausted')
    t('… and as the registry code', describeTxError(new Error('custom program error: 0x1d4f')).params?.name === 'ChunkFull')
    for (const k of ['poolNotFound', 'swapTooLargeBuy', 'quoteFailed']) t(`the library key "${k}" is a text in both languages`, describeTxError(new Error(k)).key === k && known(k), known(k) ? '' : 'no text!')
    const generic = describeTxError(new Error('something the libraries never say'))
    t('anything else becomes a generic text, never the raw string', generic.key !== 'something the libraries never say' && known(generic.key), generic.key)
    const sig = new TxError('failed', 'landed and failed', { signature: 'x'.repeat(88), code: 7011, program: process.env.NEXT_PUBLIC_BURN_PROGRAM! })
    t('a landed failure keeps its signature for the explorer link', describeTxError(sig).signature === 'x'.repeat(88) && describeTxError(sig).key === 'burnPriceMoved')
}

console.log('\n5. A FAILURE BEFORE ANYTHING WAS SIGNED')
{
    // the builders read the chain
    for (const m of ['No RPC endpoint is available', 'failed to get info about account 7xKX…', 'Loading chunk 412 failed.']) {
        const d = describeBuildError(new Error(m))
        t(`"${m}" while building → "nothing was sent", in both languages`, d.key === 'txBuildFailed' && d.signature === null && known('txBuildFailed'), d.key)
    }
    t('the sentence says nothing was sent, and does not say "was sent"', /Nothing was sent/.test(i18n[at(/^    txBuildFailed: /)]) && !/was sent but/.test(i18n[at(/^    txBuildFailed: /)]))
    t('a key a library names keeps its own text while building', describeBuildError(new Error('poolNotFound')).key === 'poolNotFound' && describeBuildError(new Error('swapTooLargeBuy')).key === 'swapTooLargeBuy')
    t('no endpoint, as the send path names it, stays "no endpoint"', describeBuildError(new TxError('noEndpoint', 'nothing answers')).key === 'txNoEndpoint')
    t('after the send the generic text is unchanged ("sent but not confirmed")', describeTxError(new Error('something the libraries never say')).key === 'txUnknown')
}

console.log('\n6. THE WALLET NOTICE AT THE TOP OF THE PAGE')
{
    // every legacy adapter wraps whatever its sign step threw in WalletSignTransactionError — the name alone is not a decline
    const wrapped = (inner: unknown, message = 'sign failed') => Object.assign(new Error(message), { name: 'WalletSignTransactionError', error: inner })
    const caused = (inner: unknown, message = 'sign failed') => Object.assign(new Error(message, { cause: inner }), { name: 'WalletSignTransactionError' })
    t('a dropped session wrapped in WalletSignTransactionError is NOT "You rejected the transaction"', walletErrorKey(wrapped(new Error('Session dropped'))).key === 'txWalletFailed' && known('txWalletFailed'))
    t('"no wallet found" under the same wrapper neither', walletErrorKey(caused(new Error('Found no installed wallet that supports the mobile wallet protocol.'))).key === 'txWalletFailed')
    t('the protocol\'s decline code (-3) at .cause is a decline', walletErrorKey(caused(Object.assign(new Error('not signed'), { code: -3 }))).key === 'walletRejected')
    t('a provider\'s 4001 at .error is a decline', walletErrorKey(wrapped(Object.assign(new Error('x'), { code: 4001 }))).key === 'walletRejected')
    t('"User rejected the request." is a decline by its words', walletErrorKey(Object.assign(new Error('User rejected the request.'), { name: 'WalletSignTransactionError' })).key === 'walletRejected')
    t('the other names keep their texts', walletErrorKey({ name: 'WalletNotReadyError' }).key === 'walletNotReady' && walletErrorKey({ name: 'WalletConnectionError' }).key === 'walletConnection'
        && walletErrorKey({ name: 'WalletDisconnectedError' }).key === 'walletDisconnected' && walletErrorKey({ name: 'WalletTimeoutError' }).key === 'walletTimeout' && walletErrorKey({ name: 'WalletNotSelectedError' }).key === 'walletNotSelected')
    t('anything else shows its message, and nothing at all the generic text', walletErrorKey(new Error('boom')).key === 'walletErrorPrefix' && walletErrorKey({}).key === 'walletErrorUnknown' && walletErrorKey(null).key === 'walletErrorUnknown')
    t('the notice at the top of the page says nothing of a transaction the wallet did not sign or send — the panel that asked says so in its own sentence — and keeps every other word: a decline under the same wrapper, a wallet that is not there, a connection that failed, a wallet that disconnected, one that did not answer in time, one that was not selected, an error with a message of its own, an error with none',
        walletNotice(wrapped(new Error('the device is locked'))) === null && walletNotice({ name: 'WalletSendTransactionError', message: 'boom' }) === null
        && walletNotice(wrapped(Object.assign(new Error('x'), { code: 4001 })))?.key === 'walletRejected' && walletNotice({ name: 'WalletNotReadyError' })?.key === 'walletNotReady'
        && walletNotice({ name: 'WalletConnectionError' })?.key === 'walletConnection' && walletNotice({ name: 'WalletDisconnectedError' })?.key === 'walletDisconnected'
        && walletNotice({ name: 'WalletTimeoutError' })?.key === 'walletTimeout' && walletNotice({ name: 'WalletNotSelectedError' })?.key === 'walletNotSelected'
        && walletNotice(new Error('boom'))?.key === 'walletErrorPrefix' && walletNotice(null)?.key === 'walletErrorUnknown')
    for (const k of ['walletRejected', 'txWalletFailed', 'walletNotReady', 'walletConnection', 'walletDisconnected', 'walletTimeout', 'walletNotSelected', 'walletErrorPrefix', 'walletErrorUnknown']) if (!known(k)) t(`"${k}" has a text in both languages`, false)
}

console.log(failures === 0 ? '\nEVERY CODE HAS ITS TEXT.' : `\n${failures} PROBLEM(S).`)
process.exit(failures === 0 ? 0 : 1)
