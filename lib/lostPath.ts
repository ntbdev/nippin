/**
 * A page served for a path it cannot be at.
 *
 * Every page of the export sits at the app's root — `catalog`, `token`,
 * never `catalog/` or `token/<mint>` — and asks for its scripts next to
 * itself (`./_next/…`, next.config.mjs). A gateway answers any path it
 * does not know with the manifest's fallback, `404.html`; for a path
 * with a slash in it — `/catalog/` as a hand or a chat application makes
 * of a link, `/token/<mint>` as other sites write it, `/a/b` — that
 * page then asks for `/catalog/_next/…`: every script is a 404, and since
 * nothing is drawn before the scripts run the reader gets an empty page,
 * no header, no way home.
 *
 * `lostPathTarget` names where such a page belongs: one level up,
 * except that `/catalog/` is `/catalog` and `/token/<mint>` is
 * `/token?mint=<mint>`. The app's root is `/`, or `/<txid>/` under a
 * gateway path. The guard — a few inline lines in every page's head, the
 * Content-Security-Policy allows them — goes there only when EVERY
 * script of the page failed to load (the `nomodule` one aside, which a
 * current browser never asks for), which is the mark of a wrong base
 * and not of a dropped connection; a copy hosted under a folder of its
 * own is therefore left alone. Each step goes up, so it ends.
 *
 * What lies below the root is read without its leading slashes and
 * backslashes. For a path `//other.example/a/b` the target would be
 * `//other.example/a`, and `location.replace` reads that as another
 * site: a link under the app's own name that opens a stranger's page. A
 * target always begins with the root and one segment of the path.
 *
 * A script is marked as failed in two ways. A file that did not load —
 * an error status — is an `error` at its element. A file that came back
 * as a PAGE with status 200 loads, is run, and fails on its first
 * character: nothing at the element, an `error` at the window that names
 * the file. Two of the three gateways the app names answer a missing
 * file that way (`ar-io.dev` and `turbo-gateway.com`; docs/app.md). It
 * goes when EVERY script element of the page is marked, one way or the
 * other. An error named after any other file counts for nothing, and a
 * file that throws many times is one file.
 *
 * Both functions are written without anything from outside themselves
 * and in plain ES5: the guard is put into the page as its own source
 * text.
 */
export function lostPathTarget(pathname: string, search?: string, hash?: string): string | null {
    var m = /^\/[A-Za-z0-9_-]{43}(?=\/|$)/.exec(pathname)
    var root = (m ? m[0] : '') + '/'
    var below = pathname.slice(root.length).replace(/^[\/\\]+/, '')         // a target never begins with two slashes: that is another site
    if (below.indexOf('/') < 0) return null                      // a page where a page can be
    var segs = below.replace(/\/+$/, '').split('/')
    var to = segs.length === 1 ? root + segs[0]                  // catalog/ → catalog
        : segs.length === 2 && segs[0] === 'token' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(segs[1]) ? root + 'token?mint=' + segs[1]
        : root + segs.slice(0, -1).join('/')
    // the query and the fragment go along; a target that brings its own query keeps that one
    return to + (to.indexOf('?') < 0 ? (search || '') : '') + (hash || '')
}

/** The inline script of the page head: `lostPathTarget`, and the two listeners that use it. */
export const LOST_PATH_SCRIPT = `(function(){var target=${lostPathTarget.toString()};var bad={};`
    + `function mark(u){if(u&&/_next\\//.test(u))bad[u]=1}`
    + `addEventListener('error',function(e){var t=e.target;if(t&&t.tagName==='SCRIPT')mark(t.src);else mark(e.filename)},true);`
    + `addEventListener('load',function(){var s=document.querySelectorAll('script[src*="_next/"]:not([nomodule])'),k=0,i;`
    + `for(i=0;i<s.length;i++)if(bad[s[i].src]===1)k++;`
    + `if(s.length>0&&k>=s.length){var to=target(location.pathname,location.search,location.hash);if(to)location.replace(to)}})})()`
