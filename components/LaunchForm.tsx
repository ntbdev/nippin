'use client'

import { useEffect, useRef, useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import type { Connection } from '@solana/web3.js'
import { launchIxs, poolCreationFeeSol, launchTotalSol, launchBurnSol, launchReads } from '@/lib/dbc'
import { LaunchMemo, earlierLaunches, heldKey, knownLaunch, launchFailureKey, launchIdOf, type Earlier, type Attempted } from '@/lib/launchMemo'
import { useTx, useWalletSilent, describeBuildError, failureText, type TxDetail } from '@/lib/useTx'
import {
    MAX_URI_LENGTH, explorerUrl, CLUSTER, RPC_URL, connection, POOL_CREATION_FEE_SOL, LAUNCH_RENT_SOL_APPROX,
    availableQuotes, DEFAULT_QUOTE, type QuoteKey,
} from '@/lib/constants'
import {
    checkName, checkSymbol, byteLength, MAX_NAME, MAX_SYMBOL,
} from '@/lib/input'
import {
    shrinkImage, shrinkBanner, ALLOWED_TYPES, type ImageResult,
} from '@/lib/image'
import { MAX_UPLOAD_BYTES } from '@/lib/gateways'
import type { Payer } from '@/lib/arweave'
import {
    CATEGORIES, MAX_DESCRIPTION_CHARS, MAX_TAGS, MAX_EXTRA_LINKS,
    checkDescription, checkLink, checkTwitter, checkTelegram, checkDiscord,
    checkTags, checkCategory, checkExtraLinks, charLength, buildMetaJson, languageOf,
    type Category, type MetaFields,
} from '@/lib/metadata'
import { useT } from '@/lib/i18n'

type Params = Record<string, string | number>
/** What a launch takes — the creation fee and the rent, the figure the form names (`launchTotalSol`, lib/dbc.ts): a wallet that holds less is told so before it uploads anything. */
const LAUNCH_NEEDS_AT_LEAST_LAMPORTS = Math.round((POOL_CREATION_FEE_SOL + LAUNCH_RENT_SOL_APPROX) * 1e9)
/**
 * What the form holds of a step, a failure and a left-out part is the text KEY (and its figures), never a made sentence:
 * the sentence is made when it is drawn, in the language of that moment. `stripped` holds the kinds of what the launch
 * transaction left out; an error carries what the wallet had paid for the files by then.
 */
type State =
    | { k: 'idle' }
    | { k: 'busy'; step: string }
    | { k: 'done'; mint: string; sig: string; uri: string; instantUrl: string; paidLamports: number; stripped: string[]; earlier?: boolean; unregistered?: boolean }
    | { k: 'error'; key: string; params?: Params; sig?: string | null; paidLamports: number; detail?: TxDetail }

/** How many CJK characters fit into a byte budget. Three bytes each. */
const cjkFor = (bytes: number) => Math.floor(bytes / 3)

/** A 43-character Arweave id, as a stand-in of the exact length for the preview's byte count. */
const PLACEHOLDER_URL = 'https://arweave.net/' + '_'.repeat(43)

/** The upload code, loaded on first use: it carries Turbo/ethers/viem (1.57 MB), which no page needs to read. */
const uploader = () => import('@/lib/arweave')

/**
 * The launch form.
 *
 * Two steps: the fields, then a preview of exactly what will be written
 * — the texts as the page will show them and the JSON byte for byte —
 * because the token's authority is immutable and there is no second
 * chance. Every field is validated by lib/metadata.ts, the same
 * functions the preview and the upload use.
 *
 * Uploads go the free route; if the network's free allowance is used up
 * (a 402), the creator's wallet pays for the files, once, on mainnet —
 * see THE PAID ROUTE in lib/arweave.ts. The status line says what was
 * paid (`paidDone`); a quote above the cap is refused before any wallet
 * is involved (`arweavePaidTooExpensive`).
 */
export default function LaunchForm() {
    const { publicKey, signTransaction, signMessage } = useWallet()
    const tx = useTx()
    // the wallet asked for the launch's signature and silent for a minute: one line under the buttons (the form has no Jito box)
    const walletSilent = useWalletSilent(tx.status.state === 'signing' && !tx.status.answered)
    const { t } = useT()

    const quotes = availableQuotes()
    const [quoteKey, setQuoteKey] = useState<QuoteKey>(quotes[0]?.key ?? DEFAULT_QUOTE)

    const [name, setName] = useState('')
    const [symbol, setSymbol] = useState('')
    const [image, setImage] = useState<ImageResult | null>(null)
    const [fileName, setFileName] = useState('')
    const [preview, setPreview] = useState('')
    const [imageBusy, setImageBusy] = useState(false)
    const [banner, setBanner] = useState<ImageResult | null>(null)
    const [bannerPreview, setBannerPreview] = useState('')
    const [bannerBusy, setBannerBusy] = useState(false)
    const [description, setDescription] = useState('')
    const [website, setWebsite] = useState('')
    const [twitter, setTwitter] = useState('')
    const [telegram, setTelegram] = useState('')
    const [discord, setDiscord] = useState('')
    const [category, setCategory] = useState<Category | ''>('')
    const [tags, setTags] = useState('')
    const [links, setLinks] = useState<{ label: string; url: string }[]>([{ label: '', url: '' }])
    const [step, setStep] = useState<'form' | 'preview'>('form')
    const [showJson, setShowJson] = useState(false)
    const [st, setSt] = useState<State>({ k: 'idle' })
    const launching = useRef(false)   // a ref, not state: the second click of a double click runs before any re-render
    // the picks of each file field, counted, and the preview address each field holds (given back when the form goes)
    const picks = useRef({ image: 0, banner: 0 })
    const previewUrls = useRef({ image: '', banner: '' })
    useEffect(() => { const urls = previewUrls.current; return () => { for (const u of [urls.image, urls.banner]) if (u) URL.revokeObjectURL(u) } }, [])
    // what this form has uploaded and the mint keys it has made — a click on an unchanged form uploads nothing and signs
    // with the same key, so a launch tried again is the same token or nothing; a changed form is another key, and no
    // click builds before the form's earlier launches have been asked about (lib/launchMemo.ts)
    const memo = useRef(new LaunchMemo())

    const nameOk = checkName(name)
    const symbolOk = checkSymbol(symbol)
    const descOk = checkDescription(description)
    const websiteOk = checkLink(website)
    const twitterOk = checkTwitter(twitter)
    const telegramOk = checkTelegram(telegram)
    const discordOk = checkDiscord(discord)
    const categoryOk = checkCategory(category)
    const tagsOk = checkTags(tags)
    const linksOk = checkExtraLinks(links)

    // An image is mandatory — a memecoin without one is not a memecoin.
    const imageReady = image?.ok === true
    const configured = quotes.length > 0
    const fieldsOk = nameOk.ok && symbolOk.ok && descOk.ok && websiteOk.ok && twitterOk.ok
        && telegramOk.ok && discordOk.ok && categoryOk.ok && tagsOk.ok && linksOk.ok
        && imageReady && (banner === null || banner.ok)

    /** The document as it will be stored, with stand-ins where the Arweave ids go. */
    function fields(imageUrl = PLACEHOLDER_URL, bannerUrl = banner?.ok ? PLACEHOLDER_URL : undefined): MetaFields | null {
        if (!fieldsOk || !image?.ok || !categoryOk.ok) return null
        return {
            name: nameOk.ok ? nameOk.value : '', symbol: symbolOk.ok ? symbolOk.value : '',
            description: descOk.ok ? descOk.value : '',
            imageUrl, imageType: image.mime,
            bannerUrl, bannerType: banner?.ok ? banner.mime : undefined,
            website: websiteOk.ok ? websiteOk.value || undefined : undefined,
            twitter: twitterOk.ok ? twitterOk.value || undefined : undefined,
            telegram: telegramOk.ok ? telegramOk.value || undefined : undefined,
            discord: discordOk.ok ? discordOk.value || undefined : undefined,
            category: categoryOk.value,
            tags: tagsOk.ok ? tagsOk.value : [],
            language: languageOf(descOk.ok ? descOk.value : '', nameOk.ok ? nameOk.value : ''),   // read off the texts; the preview shows it
            links: linksOk.ok ? linksOk.value : [],
        }
    }
    const previewFields = fields()
    const previewDoc = previewFields ? buildMetaJson(previewFields) : null

    const ready = Boolean(publicKey) && configured && fieldsOk && previewDoc?.ok === true
        && !imageBusy && !bannerBusy && st.k !== 'busy' && !tx.busy

    /** The paid route exists on mainnet, with a wallet that can sign a transfer. */
    const paidPossible = CLUSTER === 'mainnet-beta' && Boolean(publicKey && signTransaction)
    const plannedBytes = () => {
        // what this click will really upload: a file the form has uploaded before is not paid for again
        const out: number[] = []
        if (image?.ok && !memo.current.has('image', image.bytes, image.mime)) out.push(image.bytes.length)
        if (banner?.ok && !memo.current.has('banner', banner.bytes, banner.mime)) out.push(banner.bytes.length)
        out.push(previewDoc?.bytes ?? 0)
        return out
    }

    async function choose(file: File | undefined, which: 'image' | 'banner') {
        const set = which === 'image' ? setImage : setBanner
        const setBusy = which === 'image' ? setImageBusy : setBannerBusy
        // the field's preview address: the one before it is given back to the browser
        const setPrev = (url: string) => {
            if (previewUrls.current[which]) URL.revokeObjectURL(previewUrls.current[which])
            previewUrls.current[which] = url
            ;(which === 'image' ? setPreview : setBannerPreview)(url)
        }
        // the latest pick owns the field: a slower earlier one that lands afterwards is dropped
        const mine = ++picks.current[which]
        set(null); setPrev('')
        if (which === 'image') setFileName('')
        if (!file) { setBusy(false); return }
        if (which === 'image') setFileName(file.name)
        setBusy(true)
        try {
            // Shrinking happens the moment a file is picked, not at launch
            // — so the user sees the result before anything immutable is
            // written.
            const r = which === 'image' ? await shrinkImage(file) : await shrinkBanner(file)
            if (picks.current[which] !== mine) return
            set(r)
            if (r.ok) {
                const blob = new Blob([r.bytes as unknown as BlobPart], { type: r.mime })
                setPrev(URL.createObjectURL(blob))
            }
        } catch {
            if (picks.current[which] === mine) set({ ok: false, error: 'imageUnreadable' })
        } finally {
            if (picks.current[which] === mine) setBusy(false)
        }
    }

    async function launch() {
        if (!publicKey || !image?.ok || !previewDoc?.ok) return
        if (launching.current) return   // one launch at a time: a second click finds this one under way
        launching.current = true
        setSt({ k: 'busy', step: memo.current.attempted().length > 0 ? 'stepEarlier' : 'stepImage' })
        // what this click's uploader paid goes into the form's memory before any figure is shown
        let notePayments = () => undefined as void
        const paidSoFar = () => { notePayments(); return memo.current.paid() }
        // every failure of a launch goes through here: its key, its figures, and what the wallet has paid for the files so far
        const fail = (key: string, params?: Params, sig: string | null = null, detail?: TxDetail) => setSt({ k: 'error', key, params, sig, paidLamports: paidSoFar(), detail })
        try {
            const who = publicKey.toBase58()
            // the uploads, and what was paid for them, are this wallet's; the keys are the page's, whichever wallet began them
            memo.current.forWallet(who)
            const reads = launchReads()
            // an earlier launch of this form that has landed after all: the token is shown, and the click ends there. The
            // card links the transaction the token was created by where that can be told (`landedBy`, lib/launchMemo.ts),
            // and no transaction where it cannot: the key's last signature may be one that landed and failed
            const showLanded = (key: Attempted) => setSt({
                k: 'done', mint: key.mint.toBase58(), sig: key.landedBy ?? '', uri: key.shows.uri, instantUrl: key.shows.instantUrl,
                paidLamports: paidSoFar(), stripped: [], earlier: true,
            })
            // 0. The form's earlier launches, asked about before anything is uploaded (`earlierLaunches`,
            //    lib/launchMemo.ts). One of them has landed after all ("sent but not confirmed", an "expired" that was
            //    wrong) — this click's own launch, or another the form made before it was changed or with another
            //    wallet: the token is shown and nothing is sent. A transaction of ANOTHER key may still land: nothing
            //    is uploaded and nothing is sent — two keys on their way are two tokens. A look that fails is no
            //    answer: the click ends. The click's own launch is known here only when the click uploads nothing
            //    (`knownLaunch`); one that will upload makes a new launch, and every earlier key is another key.
            const known = knownLaunch(memo.current, who, quoteKey, {
                image, banner: banner?.ok ? banner : null,
                document: (imageUrl, bannerUrl) => { const f = fields(imageUrl, bannerUrl); const doc = f ? buildMetaJson(f) : null; return f && doc?.ok ? { name: f.name, symbol: f.symbol, json: doc.json } : null },
            })
            let earlier: Earlier
            try { earlier = await earlierLaunches(memo.current, known, reads) } catch { fail('txBuildFailed'); return }
            if (earlier.state === 'landed') { showLanded(earlier.key); return }
            if (earlier.state === 'pending') { fail(heldKey(earlier), undefined, earlier.key.signature); return }
            // 0b. Before anything permanent: a wallet that does not hold what a launch takes — the creation fee and the
            //    rent — cannot launch, and would upload the files for good — or pay for them — first. A balance that
            //    cannot be read decides nothing: the transaction's own simulation still stands before the wallet is
            //    asked. Not asked once a click with this wallet has reached its transaction: that launch may have
            //    landed and taken the SOL.
            if (!memo.current.reachedTransaction()) {
                const balance = await (connection as Connection).getBalance(publicKey).catch(() => null)
                if (balance !== null && balance < LAUNCH_NEEDS_AT_LEAST_LAMPORTS) { fail('txInsufficientFunds'); return }
            }
            const payer: Payer | null = paidPossible && signTransaction
                ? { wallet: { publicKey, signTransaction, signMessage }, rpcUrl: RPC_URL, plannedBytes: plannedBytes() }
                : null
            const { Uploader, uploadImage, uploadMetadata } = await uploader()
            // "paying" is said when the paying begins — before the wallet shows the transfer — and stays for the files after
            const up = new Uploader(payer, { onPaying: () => setSt({ k: 'busy', step: 'stepPaying' }) })
            notePayments = () => memo.current.payments(up.signedTopUps, up.creditedTopUp)
            const stepOf = (base: string) => up.paid ? 'stepPaying' : base

            // 1. The image to Arweave. It has to go first, because its
            //    address belongs inside the JSON.
            setSt({ k: 'busy', step: stepOf('stepImage') })
            const b = await memo.current.file('image', image.bytes, image.mime, () => uploadImage(up, image.bytes, image.mime))
            if (!b.ok) { fail(b.error, b.params); return }

            // 1b. The banner, if there is one.
            let bannerUrl: string | undefined
            if (banner?.ok) {
                setSt({ k: 'busy', step: stepOf('stepBanner') })
                const bb = await memo.current.file('banner', banner.bytes, banner.mime, () => uploadImage(up, banner.bytes, banner.mime))
                if (!bb.ok) { fail(bb.error, bb.params); return }
                bannerUrl = bb.url
            }

            // 2. The JSON to Arweave — the same document the preview
            //    showed, with the real addresses in the stand-ins' place.
            //    Its address becomes the token URI.
            const f = fields(b.url, bannerUrl)
            if (!f) { fail('failed'); return }
            const doc = buildMetaJson(f)
            if (!doc.ok) { fail('metaTooBig', { bytes: doc.bytes, max: MAX_UPLOAD_BYTES }); return }
            setSt({ k: 'busy', step: stepOf('stepMetadata') })
            const m = await memo.current.file('meta', doc.json, 'application/json', () => uploadMetadata(up, doc.json))
            if (!m.ok) { fail(m.error, m.params); return }

            // Metaplex counts bytes, not characters. An Arweave URL is pure
            // ASCII, where the two are the same — but the check should
            // measure what the program measures, not happen to agree.
            if (byteLength(m.url) > MAX_URI_LENGTH) {
                fail('uriTooLong', { len: byteLength(m.url), max: MAX_URI_LENGTH })
                return
            }

            // 3. Only now the transaction. Nothing immutable has happened up to this point. The mint keypair
            //    signs IN THE APP, after the wallet (`lib/tx.ts`: the wallet signs first); the pool's creation-fee
            //    claim into the burn vault, the registration and the NIPPIN recording ride along, optional; the app
            //    sends what a wallet that only signs returns (a wallet that cannot sign without sending broadcasts
            //    itself); "launched" appears only once the chain confirmed. The mint key is the form's for THIS launch: the same creator, name, symbol, document and
            //    quote get the same key on every click, so a second click cannot make a second token.
            const launchId = launchIdOf({ creator: who, name: f.name, symbol: f.symbol, document: m.url, quote: quoteKey })
            const baseMint = memo.current.mintFor(launchId, { uri: m.url, instantUrl: m.instantUrl })
            setSt({ k: 'busy', step: 'stepBuildTx' })
            const built = await launchIxs({
                name: f.name, symbol: f.symbol, uri: m.url,
                creator: publicKey, baseMint: baseMint.publicKey, quote: quoteKey,
            })
            setSt({ k: 'busy', step: 'stepConfirmWallet' })
            const r = await tx.run({ instructions: built.instructions, optional: built.optional, extraSigners: [baseMint] })
            if (!r) {
                // useTx holds the reason; shown through the form's own state — in the form's own sentence where the
                // ordinary one says "Reload" (`launchFailureKey`). What the run left behind goes into the form's memory:
                // its signature, and its transaction when that may still land.
                const d = tx.lastError.current
                memo.current.sent(launchId, d?.signature ?? null, tx.mayLand.current)
                fail(d ? launchFailureKey(d.key) : 'failed', d?.params, d?.signature ?? null, d?.detail)
                return
            }
            setSt({
                k: 'done', mint: baseMint.publicKey.toBase58(), sig: r.signature,
                uri: m.url, instantUrl: m.instantUrl, paidLamports: paidSoFar(),
                stripped: r.built.stripped.map(s => s.kind),
                unregistered: built.registration === 'unread',   // the registry could not be read, so no registration was built
            })
        } catch (e: unknown) {
            // `tx.run` never throws, so what arrives here failed BEFORE anything was signed (the upload, the pool's build):
            // "nothing was sent", not "sent … may still land"
            const d = describeBuildError(e)
            fail(d.key, d.params, d.signature)
        } finally {
            launching.current = false
        }
    }

    if (st.k === 'done') {
        return (
            <div className="card stack">
                <div className="notice ok"><strong>{t('doneTitle')}</strong></div>
                {st.earlier && <div className="notice">{t('launchAlreadyLanded')}</div>}
                {st.paidLamports > 0 && (
                    <div className="notice">{t('paidDone', { sol: (st.paidLamports / 1e9).toFixed(5) })}</div>
                )}
                {st.stripped.length > 0 && (
                    <div className="hint">{t('txStripped', { what: st.stripped.map(k => t(`optional_${k}`)).join(t('listSep')) })}</div>
                )}
                {/* a launch whose registration was left out is a token the catalog does not list yet */}
                {(st.unregistered || st.stripped.some(k => k === 'register' || k === 'openChunk')) && <div className="notice" data-testid="launch-not-registered">{t('launchNotRegistered')}</div>}
                <div>
                    <div className="hint">{t('mintAddress')}</div>
                    <div className="mono" style={{ wordBreak: 'break-all' }}>{st.mint}</div>
                </div>
                <div>
                    <div className="hint">{t('metadataPermanent')}</div>
                    <a className="mono" style={{ fontSize: 12, wordBreak: 'break-all', color: 'var(--accent)' }}
                        href={st.uri} target="_blank" rel="noreferrer">{st.uri}</a>
                    <div className="hint" style={{ marginTop: 8 }}>
                        {t('gatewayDelay')}
                        <br /><br />
                        {t('instantLink')}{' '}
                        <a className="mono" style={{ fontSize: 11, wordBreak: 'break-all', color: 'var(--accent)' }}
                            href={st.instantUrl} target="_blank" rel="noreferrer">{st.instantUrl}</a>
                    </div>
                </div>
                <div className="row">
                    <a href={`./token?mint=${st.mint}`}><button>{t('toTokenPage')}</button></a>
                    {st.sig && (
                        <a href={explorerUrl('tx', st.sig)} target="_blank" rel="noreferrer">
                            <button className="ghost">{t('viewTx')}</button>
                        </a>
                    )}
                </div>
            </div>
        )
    }

    // ------------------------------------------------------------------ preview
    if (step === 'preview' && previewFields && previewDoc) {
        const f = previewFields
        const social = [
            { label: t('labelWebsite'), url: f.website }, { label: 'X', url: f.twitter },
            { label: 'Telegram', url: f.telegram }, { label: 'Discord', url: f.discord },
            ...(f.links ?? []),
        ].filter(l => l.url)
        return (
            <div className="card stack" data-testid="launch-preview">
                <div className="notice err"><strong>{t('previewTitle')}</strong> {t('previewText')}</div>

                {bannerPreview && (
                    <img src={bannerPreview} alt="" style={{ width: '100%', borderRadius: 10, display: 'block' }} />
                )}
                <div className="row" style={{ alignItems: 'center', gap: 14 }}>
                    {preview && (
                        <img src={preview} alt="" width={72} height={72} style={{ borderRadius: 10, objectFit: 'cover' }} />
                    )}
                    <div>
                        <div style={{ fontSize: 22, fontWeight: 700 }}>{f.name} <span className="muted">{f.symbol}</span></div>
                        <div className="muted" style={{ fontSize: 13 }}>
                            {t(`cat_${f.category}`)}{f.tags.length ? ' · ' + f.tags.map(x => '#' + x).join(' ') : ''} · {f.language.toUpperCase()}
                        </div>
                    </div>
                </div>
                {f.description && <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{f.description}</p>}
                {social.length > 0 && (
                    <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                        {social.map((l, i) => <span key={i} className="mono" style={{ fontSize: 12 }}>{l.label}: {l.url}</span>)}
                    </div>
                )}

                <div>
                    <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                        <span className="muted" style={{ fontSize: 13 }}>{t('previewJsonTitle', { bytes: previewDoc.bytes })}</span>
                        <button className="ghost" style={{ padding: '2px 10px', fontSize: 13, whiteSpace: 'nowrap', flex: 'none' }} onClick={() => setShowJson(v => !v)}>
                            {showJson ? t('previewHideJson') : t('previewShowJson')}
                        </button>
                    </div>
                    {showJson && (
                        <pre className="mono" data-testid="launch-json" style={{ fontSize: 11, whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: 320, overflow: 'auto' }}>
                            {JSON.stringify(JSON.parse(previewDoc.json), null, 2)}
                        </pre>
                    )}
                    {!previewDoc.ok && <div className="hint err">{t('metaTooBig', { bytes: previewDoc.bytes, max: MAX_UPLOAD_BYTES })}</div>}
                </div>

                {st.k === 'error' && (
                    <div className="notice err">
                        <strong>{t('failed')}</strong>
                        <div style={{ fontSize: 13, marginTop: 8 }}>{failureText(t, st)}</div>
                        {st.paidLamports > 0 && <div style={{ fontSize: 13, marginTop: 8 }} data-testid="paid-then-failed">{t('paidThenFailed', { sol: (st.paidLamports / 1e9).toFixed(5) })}</div>}
                        {st.sig && <a className="mono" style={{ fontSize: 12, color: 'var(--accent)' }} href={explorerUrl('tx', st.sig)} target="_blank" rel="noreferrer">{t('viewTx')}</a>}
                    </div>
                )}

                {/* What a launch takes out of the wallet, and what of it reaches the burn ("Launching costs about 0.075 SOL.
                    0.045 SOL of it goes to the NIPPIN burn."); the upload is in the fine print. */}
                {poolCreationFeeSol() > 0 && (
                    <p className="sub" style={{ fontSize: 13, margin: 0 }}>{t('launchFee', { total: launchTotalSol(), burn: launchBurnSol() })}</p>
                )}

                <div className="row">
                    <button className="ghost" onClick={() => setStep('form')} disabled={st.k === 'busy'}>{t('btnBack')}</button>
                    <button onClick={launch} disabled={!ready}>
                        {st.k === 'busy'
                            ? (tx.status.state === 'signing' && tx.status.answered ? t('stepSending')   // the wallet has answered: the app is sending
                                : (tx.status.state === 'sent' ? `${t('stepConfirming')} (${tx.status.seconds}s)` : tx.status.state === 'building' ? t('stepBuildTx') : t(st.step)) + '…')
                            : !publicKey ? t('btnConnectFirst') : t('btnStart')}
                    </button>
                </div>
                {st.k === 'busy' && walletSilent && <p className="hint" role="status" data-testid="tx-wallet-silent">{t('launchWalletSilent')}</p>}
            </div>
        )
    }

    // ------------------------------------------------------------------ form
    const nameBytes = byteLength(name)
    const symbolBytes = byteLength(symbol)
    const field = (label: string, el: React.ReactNode, err?: { ok: boolean; error?: string; params?: Record<string, string | number> }, value?: string) => (
        <>
            <label>{label}</label>
            {el}
            {value !== undefined && value !== '' && err && !err.ok && err.error && <div className="hint err">{t(err.error, err.params)}</div>}
        </>
    )

    return (
        <div className="card">
            <h2>{t('launchTitle')}</h2>

            {!configured && (
                <div className="notice err" style={{ marginBottom: 16 }}>
                    <strong>{t('configMissingTitle')}</strong> {t('configMissingText')}
                </div>
            )}

            {quotes.length > 1 && (
                <>
                    <label>{t('labelQuote')}</label>
                    <div className="row" style={{ gap: 4, marginBottom: 4 }}>
                        {quotes.map((q) => (
                            <button key={q.key} className={quoteKey === q.key ? '' : 'ghost'}
                                onClick={() => setQuoteKey(q.key)} aria-pressed={quoteKey === q.key} style={{ flex: 1 }}>
                                {q.symbol}
                            </button>
                        ))}
                    </div>
                </>
            )}

            <label>{t('labelName')}</label>
            <input aria-label={t('labelName')} value={name} onChange={e => setName(e.target.value)} placeholder={t('placeholderName')} />
            <div className="hint" style={{ marginTop: 4 }}>{t('bytesUsed', { used: nameBytes, max: MAX_NAME })}</div>
            {name !== '' && !nameOk.ok && <div className="hint err">{t(nameOk.error)}</div>}
            {nameOk.ok && nameOk.truncated && (
                <div className="hint warn">{t('nameTruncated', { max: MAX_NAME, value: nameOk.value })}</div>
            )}

            <label>{t('labelSymbol')}</label>
            <input aria-label={t('labelSymbol')} value={symbol} onChange={e => setSymbol((e.nativeEvent as InputEvent).isComposing ? e.target.value : e.target.value.toUpperCase())}
                onCompositionEnd={e => setSymbol(e.currentTarget.value.toUpperCase())} placeholder={t('placeholderSymbol')} />
            <div className="hint" style={{ marginTop: 4 }}>
                {t('bytesUsed', { used: symbolBytes, max: MAX_SYMBOL })}{' · '}{t('bytesHint', { cjk: cjkFor(MAX_SYMBOL) })}
            </div>
            {symbol !== '' && !symbolOk.ok && <div className="hint err">{t(symbolOk.error)}</div>}
            {symbolOk.ok && symbolOk.truncated && (
                <div className="hint warn">{t('symbolTruncated', { max: MAX_SYMBOL, value: symbolOk.value })}</div>
            )}

            <label>{t('labelImage')}</label>
            <input aria-label={t('labelImage')} type="file" accept={ALLOWED_TYPES.join(',')} onChange={e => choose(e.target.files?.[0], 'image')} />
            {imageBusy && <div className="hint">{t('imageShrinking')}</div>}
            {image && !image.ok && <div className="hint err">{t(image.error, image.params)}</div>}
            {image?.ok && (
                <div className="row" style={{ marginTop: 12, alignItems: 'center', gap: 12 }}>
                    {preview && (
                        <img src={preview} alt="" width={64} height={64} style={{ borderRadius: 8, objectFit: 'cover' }} />
                    )}
                    <div className="hint" style={{ margin: 0 }}>
                        {fileName}<br />
                        {(image.before / 1024).toFixed(0)} KB → <strong>{(image.bytes.length / 1024).toFixed(0)} KB</strong>, {image.width}×{image.height}
                        <br />{t('imageWillStore')}
                    </div>
                </div>
            )}
            {!image && !imageBusy && <div className="hint">{t('imageHint')}</div>}

            <label>{t('labelBanner')}</label>
            <input aria-label={t('labelBanner')} type="file" accept={ALLOWED_TYPES.join(',')} onChange={e => choose(e.target.files?.[0], 'banner')} />
            {bannerBusy && <div className="hint">{t('imageShrinking')}</div>}
            {banner && !banner.ok && <div className="hint err">{t(banner.error, banner.params)}</div>}
            {banner?.ok && bannerPreview && (
                <img src={bannerPreview} alt="" style={{ width: '100%', maxWidth: 480, borderRadius: 8, display: 'block', marginTop: 8 }} />
            )}
            {banner?.ok && (
                <div className="hint">{(banner.before / 1024).toFixed(0)} KB → <strong>{(banner.bytes.length / 1024).toFixed(0)} KB</strong>, {banner.width}×{banner.height}</div>
            )}
            {!banner && !bannerBusy && <div className="hint">{t('bannerHint')}</div>}

            <label>{t('labelDescription')}</label>
            <textarea aria-label={t('labelDescription')} value={description} onChange={e => setDescription(e.target.value)} rows={4}
                placeholder={t('placeholderDescription')} />
            <div className="hint" style={{ marginTop: 4 }}>{t('charsUsed', { used: charLength(description), max: MAX_DESCRIPTION_CHARS })}</div>
            {!descOk.ok && <div className="hint err">{t(descOk.error, descOk.params)}</div>}

            <label>{t('labelCategory')}</label>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="category">
                {CATEGORIES.map(c => (
                    <button key={c} className={category === c ? '' : 'ghost'} style={{ padding: '2px 10px', fontSize: 13 }}
                        onClick={() => setCategory(c)} aria-pressed={category === c}>{t(`cat_${c}`)}</button>
                ))}
            </div>

            {field(t('labelTags'),
                <input aria-label={t('labelTags')} value={tags} onChange={e => setTags(e.target.value)} placeholder={t('placeholderTags', { max: MAX_TAGS })} />,
                tagsOk, tags)}

            {field(t('labelWebsite'), <input aria-label={t('labelWebsite')} value={website} onChange={e => setWebsite(e.target.value)} placeholder={t('placeholderWebsite')} inputMode="url" />, websiteOk, website)}
            {field(t('labelTwitter'), <input aria-label={t('labelTwitter')} value={twitter} onChange={e => setTwitter(e.target.value)} placeholder={t('placeholderTwitter')} />, twitterOk, twitter)}
            {field(t('labelTelegram'), <input aria-label={t('labelTelegram')} value={telegram} onChange={e => setTelegram(e.target.value)} placeholder={t('placeholderTelegram')} />, telegramOk, telegram)}
            {field(t('labelDiscord'), <input aria-label={t('labelDiscord')} value={discord} onChange={e => setDiscord(e.target.value)} placeholder={t('placeholderDiscord')} />, discordOk, discord)}

            <label>{t('labelLinks')}</label>
            {links.map((l, i) => (
                <div key={i} className="row" style={{ gap: 6, marginBottom: 6 }}>
                    <input aria-label={`${t('labelLinks')} ${i + 1}: ${t('linkLabel')}`} value={l.label} placeholder={t('linkLabel')} style={{ flex: 1 }}
                        onChange={e => setLinks(ls => ls.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} />
                    <input aria-label={`${t('labelLinks')} ${i + 1}: URL`} value={l.url} placeholder={t('linkUrl')} style={{ flex: 2 }} inputMode="url"
                        onChange={e => setLinks(ls => ls.map((x, j) => j === i ? { ...x, url: e.target.value } : x))} />
                </div>
            ))}
            {links.length < MAX_EXTRA_LINKS && (
                <button className="ghost" style={{ padding: '2px 10px', fontSize: 13 }} aria-label={t('linkAdd')}
                    onClick={() => setLinks(ls => [...ls, { label: '', url: '' }])}>+</button>
            )}
            {!linksOk.ok && <div className="hint err">{t(linksOk.error, linksOk.params)}</div>}

            {st.k === 'error' && (
                <div className="notice err" style={{ marginTop: 16 }}>
                    <strong>{t('failed')}</strong>
                    <div style={{ fontSize: 13, marginTop: 8 }}>{failureText(t, st)}</div>
                </div>
            )}

            <button style={{ marginTop: 16 }} onClick={() => { setSt({ k: 'idle' }); setStep('preview') }}
                disabled={!fieldsOk || imageBusy || bannerBusy || !previewDoc?.ok}>
                {/* with the name or the symbol empty the button says so */}
                {!imageReady ? t('btnChooseImage') : !categoryOk.ok ? t('categoryMissing')
                    : !nameOk.ok && nameOk.error === 'nameEmpty' ? t('nameEmpty') : !symbolOk.ok && symbolOk.error === 'symbolEmpty' ? t('symbolEmpty') : t('btnPreview')}
            </button>
        </div>
    )
}
