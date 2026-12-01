'use client'

import { useEffect } from 'react'
import { useT } from '@/lib/i18n'
import { CREATOR_CURVE_RATE } from '@/lib/constants'
import { RAMP_MAX_BPS } from '@/lib/burn'

/**
 * The lobby: the first screen after the gate — the field (a blocky meadow with a fence,
 * lanterns, a lake and a bridge under cherry blossom; `public/brand/field-*.webp`; its only
 * text is the logo's own lettering) with the five doors standing on it: Build your token, Burn
 * & Earn, Token Catalog, Trending, New token. Each is a page of its own (`/build`, `/burn`,
 * `/catalog`, `/trending`, `/new`). No headline, no list here (the lists have their pages). The
 * picture is an <img> with page-relative sources (a url in the stylesheet would be rewritten to
 * `/_next/…`): the landscape in two sizes for the screen's density, the portrait on a phone.
 *
 * The doors are objects (`public/brand/object-*.webp`, transparent, no
 * text): the object is the link, the name is HTML under it in both
 * languages, the sign stays at its corner. The five: the build machine,
 * the burn furnace, the catalog's book, the two scrolls.
 *
 * The two signs: the creator's share on the build door and the burn's
 * top discount on the burn door — both from the constants, so the
 * signs can never say something the configs do not.
 */
export default function Home() {
    const { t } = useT()
    const creator = CREATOR_CURVE_RATE.toFixed(1).replace(/\.0$/, '')
    const maxOff = (RAMP_MAX_BPS / 100).toFixed(0)
    // `html.lobby` while this page is shown: the header floats over the sky without its logo, the footer
    // stands on the grass, the column opens to the full width (app/globals.css) — set here, not matched by path
    useEffect(() => {
        document.documentElement.classList.add('lobby')
        return () => document.documentElement.classList.remove('lobby')
    }, [])
    return (
        <div className="field" role="presentation">
            <picture>
                <source media="(max-width: 640px)" srcSet="./brand/field-portrait.webp" />
                <source srcSet="./brand/field-landscape.webp 1200w, ./brand/field-landscape-2x.webp 2400w" sizes="max(100vw, 178vh)" />
                <img className="field-picture" src="./brand/field-landscape.webp" alt="" aria-hidden="true" />
            </picture>
            <nav className="doors" aria-label={t('lobbyNav')}>
                {/* the build machine: the object itself is the door — the picture is the link, the name stands
                    under it in the display face, the sign at its corner */}
                <a href="./build" className="door object door-build">
                    <img className="object-picture" src="./brand/object-build.webp" srcSet="./brand/object-build.webp 500w, ./brand/object-build-2x.webp 1000w" sizes="(max-width: 640px) 52vw, 300px" alt="" />
                    <span className="object-label">{t('tileBuild')}</span>
                    {/* "{pct}% creator fee" and no more: after graduation the creator's share is a share of the pool's liquidity,
                        not of its volume — the fine print says how */}
                    <span className="badge" aria-label={`${t('badgeCreatorBig', { pct: creator })} ${t('badgeCreatorSmall')}`}>
                        <b>{t('badgeCreatorBig', { pct: creator })}</b><small>{t('badgeCreatorSmall')}</small>
                    </span>
                </a>
                <a href="./burn" className="door object door-burn">
                    <img className="object-picture" src="./brand/object-burn.webp" srcSet="./brand/object-burn.webp 500w, ./brand/object-burn-2x.webp 1000w" sizes="(max-width: 640px) 52vw, 300px" alt="" />
                    <span className="object-label">{t('tileBurn')}</span>
                    <span className="badge" aria-label={`${t('badgeBurnSmall')} ${t('badgeBurnBig', { pct: maxOff })} ${t('badgeBurnTail')}`}>
                        <small>{t('badgeBurnSmall')}</small><b>{t('badgeBurnBig', { pct: maxOff })}</b><small>{t('badgeBurnTail')}</small>
                    </span>
                </a>
                <a href="./catalog" className="door object door-catalog">
                    <img className="object-picture" src="./brand/object-catalog.webp" srcSet="./brand/object-catalog.webp 400w, ./brand/object-catalog-2x.webp 800w" sizes="(max-width: 640px) 46vw, 230px" alt="" />
                    <span className="object-label">{t('tileCatalog')}</span>
                </a>
                {/* the two scrolls: a rising chart for Trending, a "NEW" stamp for New token (the one word in a
                    picture, the stamp's own; the names stand under them as HTML in both languages like the rest) */}
                <a href="./trending" className="door object scroll door-trending">
                    <img className="object-picture" src="./brand/object-trending.webp" srcSet="./brand/object-trending.webp 350w, ./brand/object-trending-2x.webp 700w" sizes="(max-width: 640px) 34vw, 160px" alt="" />
                    <span className="object-label">{t('trending')}</span>
                </a>
                <a href="./new" className="door object scroll door-new">
                    <img className="object-picture" src="./brand/object-new.webp" srcSet="./brand/object-new.webp 350w, ./brand/object-new-2x.webp 700w" sizes="(max-width: 640px) 34vw, 160px" alt="" />
                    <span className="object-label">{t('newlyLaunched')}</span>
                </a>
            </nav>
        </div>
    )
}
