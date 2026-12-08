/**
 * STRESS TEST 4 — image shrinking in real Chromium
 *
 * Loads lib/image.ts into a real browser and throws sixteen images at it:
 * smooth and noisy PNGs from 128 to 4096 pixels, JPEG, WebP, plus a PDF
 * in disguise, an empty file, a broken PNG and a 13 MB dummy.
 *
 * Every image has to land under the target size or be rejected with a
 * sentence a human understands — and WHICH of the two is written down
 * per image. Nothing may crash.
 *
 * Needs playwright. If it is not installed:
 *   npx -y npm@10.9.9 install --no-save playwright && npx playwright install chromium
 * (`--no-save`: `-D` would rewrite package.json and package-lock.json,
 * and both are part of the source hash the footer shows. npm 10, as for
 * `npm ci`: npm 11.2 and later would put another React into node_modules.)
 *
 *   node tests/run.mjs stress4-image
 */
import { readFileSync } from 'fs'

// playwright is deliberately NOT a dependency of the project — it pulls a
// whole browser along (about 300 MB). Anyone who wants to run this test
// installs it once themselves.
let chromium
try {
    ({ chromium } = await import('playwright'))
} catch {
    // A global install is not on the ESM resolution path, but it is on
    // require's. Try that before giving up — otherwise this test skips on
    // machines where playwright is in fact available.
    try {
        const { createRequire } = await import('module')
        ;({ chromium } = createRequire(import.meta.url)('playwright'))
    } catch { /* really not there */ }
}
if (!chromium) {
    console.log('='.repeat(74))
    console.log('STRESS TEST 4 — IMAGE SHRINKING: SKIPPED')
    console.log('='.repeat(74))
    console.log('\n  playwright is not installed. This test needs a real browser,')
    console.log('  because lib/image.ts works with canvas.\n')
    console.log('  Install once (about 300 MB):')
    console.log('    npx -y npm@10.9.9 install --no-save playwright     (--no-save: package.json and package-lock.json are part of the source hash and must not change; npm 10: npm 11.2 and later would put another React into node_modules)')
    console.log('    npx playwright install chromium')
    console.log('='.repeat(74))
    process.exit(0)
}

// The source as plain JS so it runs in the browser (types removed).
let src = readFileSync(new URL('../lib/image.ts', import.meta.url), 'utf8')
src = src
    .replace(/^export (const|async function|function|type)/gm, '$1')
    .replace(/type ImageResult[\s\S]*?\| \{ ok: false; error: string; params\?: Record<string, string \| number> \}/m, '')
    .replace(/:\s*(ImageBitmap \| HTMLImageElement|HTMLCanvasElement|Promise<[^=]*?>|Blob \| null|ImageResult|Uint8Array|string|number|boolean|File|\{[^}]*\}\[\]|\{ canvas: HTMLCanvasElement; width: number; height: number \})(?=[\s,){=])/g, '')
    .replace(/as CanvasImageSource|as unknown/g, '')
    .replace(/<HTMLImageElement>|<boolean>|<Blob \| null>/g, '')
    .replace(/^type [\s\S]*?^$/gm, '')

const browser = await chromium.launch()
const page = await browser.newPage()
const pageErrors = []
page.on('pageerror', e => pageErrors.push('pageerror: ' + e.message))
page.on('console', m => { if (m.type() === 'error') pageErrors.push('console: ' + m.text()) })
await page.goto('about:blank')

// Build test images inside the browser: varying size and complexity.
const result = await page.evaluate(async ({ src }) => {
    const mod = new Function(src + '; return { shrinkImage, shrinkBanner, TARGET_BYTES, BANNER_MAX_EDGE, ALLOWED_TYPES, MAX_INPUT_BYTES };')()
    const { shrinkImage, shrinkBanner, TARGET_BYTES, BANNER_MAX_EDGE } = mod

    // Produces an NxN (or WxH) PNG, optionally full of noise (badly compressible).
    const makeImage = async (n, noise, type = 'image/png', h = n) => {
        const c = document.createElement('canvas'); c.width = n; c.height = h
        const g = c.getContext('2d')
        const d = g.createImageData(n, h)
        for (let i = 0; i < d.data.length; i += 4) {
            if (noise) {
                d.data[i] = Math.random() * 255; d.data[i + 1] = Math.random() * 255
                d.data[i + 2] = Math.random() * 255; d.data[i + 3] = 255
            } else {
                const x = (i / 4) % n, y = Math.floor((i / 4) / n)
                d.data[i] = (x * 255 / n) | 0; d.data[i + 1] = (y * 255 / h) | 0
                d.data[i + 2] = 128; d.data[i + 3] = 255
            }
        }
        g.putImageData(d, 0, 0)
        const blob = await new Promise(r => c.toBlob(r, type, 1))
        return new File([blob], 'test.' + type.split('/')[1], { type })
    }

    const cases = []
    const probe = async (name, file, fn = shrinkImage, maxEdge = 512) => {
        const t0 = performance.now()
        let r
        try { r = await fn(file) }
        catch (e) { cases.push({ name, crash: String(e.message) }); return }
        cases.push({
            name,
            before: file.size,
            ok: r.ok,
            after: r.ok ? r.bytes.length : null,
            mime: r.ok ? r.mime : null,
            size: r.ok ? `${r.width}x${r.height}` : null,
            underLimit: r.ok ? r.bytes.length <= TARGET_BYTES && r.width <= maxEdge && r.height <= maxEdge : null,
            error: r.ok ? null : r.error,
            ms: Math.round(performance.now() - t0),
        })
    }

    await probe('512 smooth PNG', await makeImage(512, false))
    await probe('1024 smooth PNG', await makeImage(1024, false))
    await probe('2048 noise PNG', await makeImage(2048, true))
    await probe('4096 noise PNG', await makeImage(4096, true))
    await probe('128 small PNG', await makeImage(128, false))
    await probe('1024 JPEG', await makeImage(1024, true, 'image/jpeg'))
    await probe('1024 WebP', await makeImage(1024, true, 'image/webp'))
    // Wrong types and junk
    await probe('PDF in disguise', new File([new Uint8Array([37, 80, 68, 70])], 'x.pdf', { type: 'application/pdf' }))
    await probe('empty file', new File([new Uint8Array(0)], 'x.png', { type: 'image/png' }))
    await probe('broken PNG', new File([new Uint8Array([137, 80, 78, 71, 0, 0, 0, 0])], 'x.png', { type: 'image/png' }))
    await probe('13 MB dummy', new File([new Uint8Array(13 * 1024 * 1024)], 'x.png', { type: 'image/png' }))
    // The banner ladder: wide images, 1200 across at most, the same
    // byte target. The two noisy ones are the worst case.
    await probe('banner 3000x1000 smooth', await makeImage(3000, false, 'image/png', 1000), shrinkBanner, BANNER_MAX_EDGE)
    await probe('banner 3000x1000 noise', await makeImage(3000, true, 'image/png', 1000), shrinkBanner, BANNER_MAX_EDGE)
    await probe('banner 1500x500 JPEG noise', await makeImage(1500, true, 'image/jpeg', 500), shrinkBanner, BANNER_MAX_EDGE)
    await probe('banner 800x200 small', await makeImage(800, false, 'image/png', 200), shrinkBanner, BANNER_MAX_EDGE)
    await probe('banner PDF in disguise', new File([new Uint8Array([37, 80, 68, 70])], 'x.pdf', { type: 'application/pdf' }), shrinkBanner, BANNER_MAX_EDGE)
    return { cases, TARGET_BYTES }
}, { src })

const line = (c = '-', n = 100) => c.repeat(n)
console.log(line('='))
console.log('IMAGE SHRINKING IN REAL CHROMIUM')
console.log(line('='))
console.log(`\n  Target size: ${Math.round(result.TARGET_BYTES / 1024)} KB\n`)
console.log('  ' + 'case'.padEnd(28) + 'before'.padStart(12) + 'after'.padStart(12)
    + 'size'.padStart(12) + 'mime'.padStart(12) + '  result')
console.log('  ' + line('-', 96))
const EXPECT = {
    '512 smooth PNG': 'ok', '1024 smooth PNG': 'ok', '128 small PNG': 'ok', '1024 JPEG': 'ok', '1024 WebP': 'ok',
    '2048 noise PNG': 'imageTooLarge', '4096 noise PNG': 'imageTooLarge', '13 MB dummy': 'imageTooLarge',   // over the input limit before the shrinker sees them
    'PDF in disguise': 'imageTypeUnsupported', 'empty file': 'imageUnreadable', 'broken PNG': 'imageUnreadable',
    'banner 3000x1000 smooth': 'ok', 'banner 3000x1000 noise': 'ok', 'banner 1500x500 JPEG noise': 'ok', 'banner 800x200 small': 'ok', 'banner PDF in disguise': 'imageTypeUnsupported',
}
let problems = 0
if (result.cases.length !== Object.keys(EXPECT).length) { problems++; console.log(`  ! ${result.cases.length} cases ran, ${Object.keys(EXPECT).length} are expected`) }
for (const f of result.cases) {
    if (f.crash) { problems++; console.log(`  ! ${f.name.padEnd(20)}CRASH ${f.crash}`); continue }
    const kb = (n) => n === null ? '-' : (n / 1024).toFixed(1) + ' KB'
    if (f.ok && !f.underLimit) problems++
    const got = f.ok ? 'ok' : String(f.error)
    if (got !== EXPECT[f.name]) { problems++; console.log(`  ! ${f.name.padEnd(26)}${got} — expected ${EXPECT[f.name] ?? '(no expectation written for this case)'}`) }
    console.log('  ' + f.name.padEnd(28) + kb(f.before).padStart(12) + kb(f.after).padStart(12)
        + String(f.size ?? '-').padStart(12) + String(f.mime ?? '-').padStart(12)
        + '  ' + (f.ok ? (f.underLimit ? `ok (${f.ms} ms)` : 'OVER THE LIMIT (bytes or edge)') : 'rejected: ' + String(f.error).slice(0, 46)))
}
console.log(`\n  Page errors: ${pageErrors.length}`)
for (const e of pageErrors.slice(0, 5)) console.log('    ' + e.slice(0, 110))
problems += pageErrors.length
console.log('\n' + line('='))
const landed = result.cases.filter(f => f.ok && f.underLimit).length, rejected = result.cases.filter(f => !f.ok && !f.crash).length
console.log(problems === 0 ? `Every image does what is written for it: ${landed} land under the limit, ${rejected} are rejected by name.` : `${problems} PROBLEM(S).`)
console.log(line('='))
await browser.close()
process.exit(problems === 0 ? 0 : 1)
