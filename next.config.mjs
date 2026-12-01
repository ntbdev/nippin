/** @type {import('next').NextConfig} */
const nextConfig = {
    // A STATIC EXPORT: the app is a folder of files that lives on Arweave
    // under `https://<gateway>/<txid>/` or an ArNS name — no server
    // anywhere. Every link in the app is relative (`./catalog`), the token
    // page is `/token?mint=…` (an exported app cannot resolve
    // `/token/<mint>`), and the assets are addressed relative to the page
    // (`./_next/…`): every page sits at the root of the export
    // (`trailingSlash: false` → `catalog.html`, not `catalog/index.html`),
    // so `./_next/` is the same folder from every page. The uploader
    // (`upload-site.mjs`) writes the manifest with keys without `.html` so
    // that `/<txid>/catalog` serves `catalog.html`.
    output: 'export',
    // A FIXED build id makes the export reproducible byte for byte. Next otherwise
    // draws a random 21-character id per build and writes it into every page, every
    // RSC payload and the `_next/static/<id>/` manifest folder. The id is the first
    // 21 characters of the source hash `upload-site.mjs` passes in, so the owner,
    // with the source, the lock and the build's `NEXT_PUBLIC_*` values, rebuilds
    // `out/SHA256SUMS` exactly (checklist step 11).
    generateBuildId: async () => process.env.NEXT_PUBLIC_BUILD_HASH?.slice(0, 21) || 'nippin',
    assetPrefix: './',
    trailingSlash: false,
    images: { unoptimized: true },   // no image server in an export; the app uses plain <img> anyway

    // Next 16 writes a file of its own into the project folder when
    // `next dev` starts. It is not part of this project, and
    // `npm run install-check` holds the list of the project's top-level
    // files. Next names this switch in its own startup message.
    agentRules: false,

    // Next 16 uses Turbopack. It copes with @solana/web3.js without any
    // polyfill configuration; the one alias below is all it needs.
    turbopack: {
        // The project's own folder is the build's root, said here. Left to Next it is the folder of the topmost lock
        // file it finds ABOVE the project: with a stray `package-lock.json` one folder up, the same source builds other
        // files — the folder names between that file and the project stand in the scripts then, and no checksum can
        // be rebuilt on another machine. Next only prints a warning.
        root: import.meta.dirname,
        resolveAlias: {
            // The Turbo SDK imports `x402-fetch` dynamically, but only in
            // its x402 branch — payment in USDC on Base, which the SDK
            // enters only for `base-usdc` (`x402EnabledTokens`). Our
            // uploads never go there: free with a signer, or paid through
            // a SOL top-up to a throwaway key (lib/arweave.ts). The package
            // is therefore not needed in the bundle; without this redirect
            // the build fails on an import that is never executed at runtime.
            'x402-fetch': './lib/x402-stub.js',
        },
    },
}

export default nextConfig
