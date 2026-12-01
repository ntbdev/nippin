/**
 * Shrink the image in the browser before it goes to Arweave.
 *
 * Why shrink instead of simply rejecting: Turbo's free tier sits just
 * above 100 KiB. A typical memecoin image someone uploads from a phone
 * is 300 KB to 4 MB. If the app rejected everything above the limit,
 * nearly every upload would be rejected — and "upload an image" would be
 * just as unusable as "host the image yourself".
 *
 * So: scale to 512x512 and encode as WebP with decreasing quality until
 * it fits under the limit. 512 pixels is enough for any token display in
 * any wallet. Only when that is not enough does it reject — and then the
 * problem is the image, not the file size.
 *
 * Browser only (canvas).
 */

/**
 * Target size in bytes.
 *
 * Measured against the real service: 100 KiB of payload passes for
 * free, 110 KiB is rejected. On top of the payload comes the overhead
 * of the signed data item (ANS-104 header and tags), about 1.5 KiB. 80
 * KiB leaves clear headroom for that — see MAX_UPLOAD_BYTES in
 * lib/gateways.ts.
 *
 * Measured in Chromium (stress4-image.mjs): a 3 MB JPEG full of noise,
 * i.e. the worst case, ends up at 46.9 KB. To get there the ladder below
 * drops one step and scales to 384x384 instead of 512x512 — at 512 it
 * stayed above target. A smooth image stays at 512x512 and needs only 4
 * KB.
 */
export const TARGET_BYTES = 80 * 1024

/** What the app accepts at all. */
export const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

/** Upper bound for the file BEFORE shrinking — against 50 MB raw images. */
const MAX_INPUT_BYTES = 12 * 1024 * 1024

export type ImageResult =
    | {
        ok: true
        bytes: Uint8Array
        mime: string
        width: number
        height: number
        /** Size of the original file, for display only. */
        before: number
    }
    | { ok: false; error: string; params?: Record<string, string | number> }

/**
 * Quality levels and edge lengths tried in order. Lower the quality
 * first, then the edge — a smaller image is more noticeable than a
 * slightly softer one.
 */
const STEPS: { edge: number; quality: number }[] = [
    { edge: 512, quality: 0.92 },
    { edge: 512, quality: 0.80 },
    { edge: 512, quality: 0.65 },
    { edge: 512, quality: 0.50 },
    { edge: 384, quality: 0.70 },
    { edge: 384, quality: 0.50 },
    { edge: 256, quality: 0.70 },
    { edge: 256, quality: 0.45 },
    { edge: 192, quality: 0.50 },
    { edge: 128, quality: 0.50 },
]

function draw(
    image: ImageBitmap | HTMLImageElement,
    edge: number,
    opaque: boolean,
): { canvas: HTMLCanvasElement; width: number; height: number } {
    const iw = 'width' in image ? image.width : 0
    const ih = 'height' in image ? image.height : 0
    // Only ever scale down, never up.
    const factor = Math.min(1, edge / Math.max(iw, ih))
    const width = Math.max(1, Math.round(iw * factor))
    const height = Math.max(1, Math.round(ih * factor))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas not available.')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    // a format without transparency (the JPEG fallback) encodes what shows through as black: white goes under it
    if (opaque) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height) }
    ctx.drawImage(image as CanvasImageSource, 0, 0, width, height)
    return { canvas, width, height }
}

function encode(
    canvas: HTMLCanvasElement,
    mime: string,
    quality: number,
): Promise<Blob | null> {
    return new Promise((res) => canvas.toBlob(res, mime, quality))
}

/** Does this browser support WebP encoding? Otherwise JPEG. */
async function webpPossible(): Promise<boolean> {
    const c = document.createElement('canvas')
    c.width = 1; c.height = 1
    const b = await encode(c, 'image/webp', 0.8)
    return Boolean(b && b.type === 'image/webp')
}

/**
 * The banner: the same ladder with wider edges. 1200 pixels across is
 * what a token page header needs; the quality steps are the image's.
 * Measured in Chromium (stress4-image.mjs): a 10 MB noisy 3000x1000
 * PNG lands at 800x267 and 46.6 KB, a 2 MB noisy JPEG at 800x267 and
 * 69.1 KB, a smooth one stays at 1200 across and 5.9 KB.
 */
export const BANNER_MAX_EDGE = 1200
const BANNER_STEPS: { edge: number; quality: number }[] = [
    { edge: 1200, quality: 0.85 },
    { edge: 1200, quality: 0.70 },
    { edge: 1200, quality: 0.55 },
    { edge: 1000, quality: 0.60 },
    { edge: 800, quality: 0.60 },
    { edge: 800, quality: 0.45 },
    { edge: 600, quality: 0.50 },
    { edge: 480, quality: 0.50 },
]

export function shrinkBanner(file: File): Promise<ImageResult> {
    return shrink(file, BANNER_STEPS)
}

export function shrinkImage(file: File): Promise<ImageResult> {
    return shrink(file, STEPS)
}

async function shrink(file: File, steps: { edge: number; quality: number }[]): Promise<ImageResult> {
    if (!ALLOWED_TYPES.includes(file.type)) {
        return { ok: false, error: 'imageTypeUnsupported', params: { type: file.type || 'unknown' } }
    }
    if (file.size > MAX_INPUT_BYTES) {
        return {
            ok: false,
            error: 'imageTooLarge',
            params: {
                size: (file.size / 1024 / 1024).toFixed(1),
                max: MAX_INPUT_BYTES / 1024 / 1024,
            },
        }
    }

    // Decode. createImageBitmap is the fast path, <img> the fallback for
    // browsers without it.
    let image: ImageBitmap | HTMLImageElement
    try {
        if (typeof createImageBitmap === 'function') {
            image = await createImageBitmap(file)
        } else {
            image = await new Promise<HTMLImageElement>((res, rej) => {
                const el = new Image()
                const url = URL.createObjectURL(file)
                el.onload = () => { URL.revokeObjectURL(url); res(el) }
                el.onerror = () => { URL.revokeObjectURL(url); rej(new Error('unreadable')) }
                el.src = url
            })
        }
    } catch {
        return { ok: false, error: 'imageUnreadable' }
    }

    const mime = (await webpPossible()) ? 'image/webp' : 'image/jpeg'

    let last = 0
    for (const { edge, quality } of steps) {
        const { canvas, width, height } = draw(image, edge, mime === 'image/jpeg')
        const blob = await encode(canvas, mime, quality)
        if (!blob) continue
        last = blob.size
        if (blob.size <= TARGET_BYTES) {
            return {
                ok: true,
                bytes: new Uint8Array(await blob.arrayBuffer()),
                mime,
                width,
                height,
                before: file.size,
            }
        }
    }

    return {
        ok: false,
        error: 'imageCannotShrink',
        params: {
            target: Math.round(TARGET_BYTES / 1024),
            smallest: Math.round(last / 1024),
        },
    }
}
