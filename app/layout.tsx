import type { Metadata } from 'next'
import { SITE_URL } from '@/lib/metadata'
import Providers from '@/components/Providers'
import Shell from '@/components/Shell'
import './globals.css'
import { LOST_PATH_SCRIPT } from '@/lib/lostPath'
import { TOO_OLD_ID, TOO_OLD_EN, TOO_OLD_ZH, CAN_READ_SCRIPT, TOO_OLD_SCRIPT } from '@/lib/tooOld'

/**
 * The two self-hosted faces (OFL; files and licences in `public/fonts/`).
 * Declared here with page-relative URLs rather than in `globals.css`,
 * whose urls the bundler would rewrite to `/_next/…` — an absolute path
 * that breaks under a gateway's `/<txid>/`. Every page sits at the root
 * of the export, so `./fonts/` holds from every page.
 */
const FONT_FACES = [
    ['Lilita One', 400, 'lilita-one-latin-400-normal'],
    ['Fredoka', 400, 'fredoka-latin-400-normal'],
    ['Fredoka', 500, 'fredoka-latin-500-normal'],
    ['Fredoka', 600, 'fredoka-latin-600-normal'],
    ['Fredoka', 700, 'fredoka-latin-700-normal'],
].map(([family, weight, file]) =>
    `@font-face{font-family:'${family}';src:url('./fonts/${file}.woff2') format('woff2');font-weight:${weight};font-display:swap}`,
).join('')

/**
 * The page metadata: the title and the one sentence — no figure, no
 * promise; the fine print is the place for those. The link preview
 * (Open Graph / Twitter card) carries the logo on black
 * (`public/brand/og.png`, 1200×630); the icon is the logo on a black
 * square (`icon.png`, 512). A preview image must be an absolute URL, so
 * it is set only when NEXT_PUBLIC_SITE_URL (the ArNS name) is known at
 * build time — without it the card has title and text and no picture.
 * Relative paths everywhere else (`./brand/…`).
 */
const TITLE = 'nippin-token-builder'
const DESCRIPTION = 'Build, upgrade, trade tokens on Solana.'
export const metadata: Metadata = {
    title: TITLE,
    description: DESCRIPTION,
    icons: { icon: './brand/icon.png', apple: './brand/icon.png' },
    ...(SITE_URL ? {
        metadataBase: new URL(SITE_URL),
        openGraph: { title: TITLE, description: DESCRIPTION, type: 'website', images: [{ url: '/brand/og.png', width: 1200, height: 630 }] },
        twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: ['/brand/og.png'] },
    } : {}),
}

/**
 * The Content-Security-Policy of the export, as a <meta> (an exported
 * app has no server to send a header):
 *   - `script-src 'self' 'unsafe-inline'`: Next's bootstrap scripts are
 *     inline and an export has no nonce; no other host may run script.
 *     The app's own inline scripts are three: the guard of a lost path in
 *     the head, and the two that show the line for a browser too old.
 *   - `connect-src https: wss:` plus localhost in both schemes: any RPC
 *     the reader pastes, the Arweave gateways, Jito, the upload service
 *     (https). The WebSocket schemes are the wallets': the Mobile Wallet
 *     Adapter reaches the wallet on the same phone at `ws://localhost`
 *     and a remote one through a `wss:` relay. The app opens none.
 *   - `img-src`: what an image is drawn from is `blob:` (a token's
 *     picture is read with `fetch` under `connect-src` and drawn from a
 *     blob, `components/TokenImage.tsx`; the preview of a chosen image),
 *     the app's own files and the wallets' own icons (data URIs). No
 *     other host.
 *   - `frame-src https://connect.solflare.com`: the one wallet that opens
 *     an iframe. No Google Fonts: nothing is fetched from googleapis.
 *   - `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`.
 * `frame-ancestors` cannot be set in a <meta> and is left out; the app
 * itself draws nothing inside another page's frame
 * (`components/Providers.tsx`).
 */
export const CSP = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    "connect-src 'self' https: wss: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*",
    'frame-src https://connect.solflare.com',
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
].join('; ')

export default function RootLayout({ children }: { children: React.ReactNode }) {
    // `lang` starts at "en" because the server cannot know the reader's choice; the language layer rewrites it on the
    // client as soon as the stored or browser language is known. Another value here would be a hydration mismatch.
    return (
        <html lang="en">
            <head>
                <meta httpEquiv="Content-Security-Policy" content={CSP} />
                {/* no referrer anywhere: the image gateways and every outbound link learn nothing of which page the reader was on */}
                <meta name="referrer" content="no-referrer" />
                <style dangerouslySetInnerHTML={{ __html: FONT_FACES }} />
                {/* a page served for a path it cannot be at — `/catalog/`, `/token/<mint>` — finds its way (lib/lostPath.ts) */}
                <script dangerouslySetInnerHTML={{ __html: LOST_PATH_SCRIPT }} />
            </head>
            <body>
                {/* a browser too old for the app's scripts would show an empty page: one line, hidden, and the two inline
                    scripts that show it there and nowhere else (lib/tooOld.ts) */}
                <p id={TOO_OLD_ID} className="too-old" hidden><span lang="en">{TOO_OLD_EN}</span><br /><span lang="zh">{TOO_OLD_ZH}</span></p>
                <script dangerouslySetInnerHTML={{ __html: CAN_READ_SCRIPT }} />
                <script dangerouslySetInnerHTML={{ __html: TOO_OLD_SCRIPT }} />
                <Providers>
                    <Shell>{children}</Shell>
                </Providers>
            </body>
        </html>
    )
}
