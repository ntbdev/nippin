'use client'

import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react'
import { fetchImage, imageFits, drawnSize, inTurn } from '@/lib/metadata'

/**
 * A token's image, bounded (`lib/metadata.ts`, `fetchImage`).
 *
 * The app reads the image itself, up to a limit in bytes, and measures the picture BEFORE it is drawn: one past the
 * ceiling in pixels never reaches the page, and one larger than the page draws as it is (`MAX_DRAWN_SIDE`) reaches it
 * as a smaller copy — a still picture, made here once. To make the copy the large picture is decoded whole, so the
 * copies of a page are made ONE AFTER ANOTHER, and where the browser can it decodes and scales away from the page's
 * own thread and from its picture cache (`createImageBitmap`): the large picture is then held only while it is
 * scaled. Until a picture is there — and when it is not to be had — the place holds an empty element of the class
 * given (`placeholder`), so a row keeps its shape.
 *
 * `lazy`: read only once the place is near the screen (the lists hold fifty rows a page).
 */
export default function TokenImage({ src, lazy = false, placeholder, ...img }: { src: string; lazy?: boolean; placeholder?: string } & Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'>) {
    const [url, setUrl] = useState<string | null>(null)
    const [near, setNear] = useState(!lazy)
    const holder = useRef<HTMLSpanElement | null>(null)

    useEffect(() => {
        if (near) return
        if (!holder.current || typeof IntersectionObserver === 'undefined') { setNear(true); return }
        const seen = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { setNear(true); seen.disconnect() } }, { rootMargin: '300px' })
        seen.observe(holder.current)
        return () => seen.disconnect()
    }, [near])

    useEffect(() => {
        if (!near) return
        let alive = true, made: string | null = null
        void (async () => {
            const blob = await fetchImage(src)
            if (!blob || !alive) return
            const address = URL.createObjectURL(blob)
            // the picture's size is read off an element that is not in the page; only one that fits is handed to the page
            const probe = new Image()
            const fits = await new Promise<boolean>(done => {
                probe.onload = () => done(imageFits(probe.naturalWidth, probe.naturalHeight))
                probe.onerror = () => done(false)
                probe.src = address
            })
            if (!fits || !alive) { URL.revokeObjectURL(address); return }
            const size = drawnSize(probe.naturalWidth, probe.naturalHeight)
            if (!size.scaled) { made = address; setUrl(address); return }
            // larger than the page draws as it is: the copy takes its place and the large picture is let go
            const copy = await inTurn(async () => alive ? smallerCopy(blob, probe, size.width, size.height) : null)
            probe.onload = probe.onerror = null
            probe.removeAttribute('src')
            URL.revokeObjectURL(address)
            if (!copy || !alive) return
            made = URL.createObjectURL(copy)
            setUrl(made)
        })()
        return () => { alive = false; if (made) URL.revokeObjectURL(made); setUrl(null) }
    }, [src, near])

    if (!url) return <span ref={holder} className={placeholder} aria-hidden="true" />
    return <img {...img} src={url} alt={img.alt ?? ''} />
}

/**
 * A still copy of a picture at a smaller size; null where the browser gives none. `bytes`: the picture as it was read —
 * scaled from them where the browser can; `picture`: the same picture as an element, drawn smaller where it cannot.
 */
async function smallerCopy(bytes: Blob, picture: HTMLImageElement, width: number, height: number): Promise<Blob | null> {
    let scaled: ImageBitmap | null = null
    try { if (typeof createImageBitmap === 'function') scaled = await createImageBitmap(bytes, { resizeWidth: width, resizeHeight: height, resizeQuality: 'medium' }) } catch { scaled = null }
    return new Promise(done => {
        try {
            const canvas = document.createElement('canvas')
            canvas.width = width
            canvas.height = height
            const pen = canvas.getContext('2d')
            if (!pen) { scaled?.close(); done(null); return }
            pen.drawImage(scaled ?? picture, 0, 0, width, height)
            scaled?.close()
            // a browser that writes no WebP writes a PNG; the canvas gives its memory back once the copy is written
            canvas.toBlob(copy => { canvas.width = canvas.height = 0; done(copy) }, 'image/webp', 0.9)
        } catch { scaled?.close(); done(null) }
    })
}
