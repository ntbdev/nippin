/**
 * A token that carries the app's own name.
 *
 * Anyone can launch a token called NIPPIN. NIPPIN is the unit this app
 * counts in — stars, the burn, the rebate — and the app's NIPPIN
 * (`NIPPIN_MINT`, a pump.fun token) is never in the catalog, so a row or
 * a token page that reads NIPPIN is always somebody else's token. The
 * pages say so beside the name; nothing is hidden and nothing is refused.
 *
 * "Reads NIPPIN": the chain's name or its ticker, each on its own,
 * contains the six letters once the text is brought to one spelling —
 * compatibility forms folded (wide and styled letters), lower case, the
 * characters that draw as a Latin letter read as that letter, and
 * everything that is not a letter or a digit dropped (spaces, dots,
 * hidden characters). "N.I.P.P.I.N", "NIPPIN 2.0" and "Official Nippin"
 * are marked; "Nippon" is not. The rule errs on the side of the mark: on
 * a token that merely contains the letters the mark still says only what
 * is true of it.
 *
 * A character is looked up in the table as it stands; one the table does
 * not hold is taken apart from its accents (NFKD, the marks removed) and
 * its parts are looked up.
 *
 * The two units the trade box PAYS in are looked at too.
 * `namedLikeUnit` marks a token whose name or ticker, as a WHOLE, reads
 * as one of them — "SOL", "WSOL", "Solana", "USDC", "USD Coin" in any
 * spelling; "Solid" and "USDCat" are other words — and the trade box
 * writes such a token's amount as "tokens".
 */
import { NIPPIN_MINT } from './burn.ts'

/**
 * What draws as one of thirteen Latin letters and is another character — the letters of NIPPIN and of the units' names.
 * Each letter with its look-alikes, in the order of their code points. Three sources:
 *   - Unicode's own list of look-alikes (the "confusables" of its security mechanisms, Unicode 17.0): the Greek, Cyrillic,
 *     Armenian, Coptic, Cherokee, Lisu … letters, the symbols and the digits of other scripts that the list reads as one of
 *     the thirteen;
 *   - Unicode's names: a character the standard names as a form of a letter reads as that letter — "LATIN CAPITAL LETTER P
 *     WITH STROKE", "LATIN LETTER SMALL CAPITAL L", "CYRILLIC CAPITAL LETTER ER WITH TICK" (an ER is in the list as a P);
 *   - by hand: the digits and signs of a spelling in digits (a one, a bar and an exclamation mark for an upright stroke, a
 *     zero for an O, a five for an S), the upright lines of box drawing and of the dingbats, the broken bar, the danda, the
 *     small Coptic ni and the capital Komi de.
 * (The white-on-black capitals, squared and circled, are NOT read as letters: four of them are the emoji A, B, O and P, and
 * a ticker "USDC" with one of those beside it must read "usdc".)
 */
const LOOK_ALIKES: Record<string, string> = {
    a: '\u023a\u0251\u0391\u03b1\u0410\u0430\u13aa\u15c5\u1d00\u1d8f\u1d90\u2376\u237a\u2c65'
        + '\ua4ee\u{102a0}\u{16f40}\u{1ccd6}',
    c: '\u00a2\u0187\u0188\u023b\u023c\u0255\u03f2\u03f9\u0421\u0441\u04aa\u04ab\u1004\u105a'
        + '\u13df\u1d04\u20a1\u2ca4\u2ca5\ua4da\ua792\ua793\ua794\ua7c4\uabaf\u{102a2}\u{10302}\u{10415}'
        + '\u{1043d}\u{1051c}\u{118e9}\u{118f2}\u{1ccd8}\u{1df1d}\u{1f16e}\u{1f74c}',
    d: '\u00d0\u0110\u0111\u0189\u018a\u018b\u018c\u0221\u0256\u0257\u0500\u0501\u13a0\u13e7'
        + '\u146f\u15de\u15ea\u1d05\u1d6d\u1d81\u1d91\u20ab\ua4d2\ua4d3\ua7c7\ua7c8\u{1ccd9}\u{1df25}',
    e: '\u0246\u0247\u0395\u0415\u0435\u04bd\u04bf\u13ac\u1d07\u1d92\u212e\u22ff\u2c78\u2d39'
        + '\ua4f0\uab32\uab34\u{10286}\u{118a6}\u{118ae}\u{1ccda}',
    i: '\u0021\u0131\u01c3\u0268\u0269\u026a\u02db\u037a\u03b9\u0456\u0582\u13a5\u1d7b\u1d7c'
        + '\u1d96\u2373\u2378\u24db\u2c93\u2d51\ua647\ua7ae\uab75\u{118c3}\u{1df0a}\u{1df1a}',
    l: '\u0031\u007c\u00a6\u0141\u0142\u0196\u0197\u019a\u01c0\u0234\u023d\u026b\u026c\u026d'
        + '\u029f\u0399\u0406\u04c0\u04cf\u05c0\u05d5\u05df\u0627\u0661\u0672\u0673\u06f1\u0773'
        + '\u0774\u07ca\u0870\u0871\u0872\u0873\u0874\u0875\u0876\u0877\u0878\u0879\u087a\u087b'
        + '\u087c\u087d\u087e\u087f\u0880\u0881\u0882\u0964\u13de\u14aa\u16c1\u1d0c\u1d85\u2110'
        + '\u2111\u2160\u2223\u23b8\u23b9\u23d0\u23fd\u2502\u254e\u254f\u2575\u2577\u2579\u257b'
        + '\u2758\u2759\u275a\u2c60\u2c61\u2c62\u2c92\u2cd0\u2d4f\ua4e1\ua4f2\ua748\ua749\ua78e'
        + '\ua7ad\uab37\uab38\uab39\uff29\u{1028a}\u{10309}\u{10320}\u{1041b}\u{10526}\u{118a3}\u{118b2}\u{11dda}\u{11de1}'
        + '\u{16eaa}\u{16f16}\u{16f28}\u{1ccde}\u{1cce1}\u{1ccf1}\u{1d22a}\u{1d408}\u{1d43c}\u{1d470}\u{1d4d8}\u{1d540}\u{1d574}\u{1d5a8}'
        + '\u{1d5dc}\u{1d610}\u{1d644}\u{1d678}\u{1df04}\u{1df11}\u{1df13}\u{1df26}\u{1e8c7}',
    n: '\u014b\u019d\u019e\u0220\u0235\u0272\u0273\u0274\u039d\u03b7\u0572\u0578\u057c\u1d70'
        + '\u1d87\u2c9a\u2c9b\ua4e0\ua790\ua791\ua7a4\ua7a5\uab3b\uab3c\u{1018e}\u{10513}\u{1cce3}\u{1df14}'
        + '\u{1df27}',
    o: '\u0030\u00d8\u00f8\u019f\u0275\u0398\u039f\u03b8\u03bf\u03c3\u03ed\u041e\u043e\u0472'
        + '\u0473\u04e8\u04e9\u0555\u0585\u05e1\u0647\u0665\u06be\u06c1\u06d5\u06f5\u06ff\u07c0'
        + '\u0966\u09e6\u0a66\u0ae6\u0b20\u0b66\u0be6\u0c02\u0c66\u0c82\u0ce6\u0d02\u0d20\u0d66'
        + '\u0d82\u0e50\u0ed0\u1010\u101d\u1040\u10d7\u10ff\u12d0\u13be\u13eb\u17e0\u1d0f\u1d11'
        + '\u1d13\u2296\u229d\u236c\u2c7a\u2c90\u2c91\u2c9e\u2c9f\u2d31\u2d41\u2d54\u3007\ua4f3'
        + '\ua74a\ua74b\ua74c\ua74d\uab3d\uab3e\uab74\uab8e\uabbb\u{10292}\u{102ab}\u{10404}\u{1042c}\u{104c2}'
        + '\u{104ea}\u{10516}\u{114d0}\u{118b5}\u{118c8}\u{118d7}\u{118e0}\u{11de0}\u{1cce4}\u{1ccf0}\u{1d21a}\u{1df1b}\u{1f714}',
    p: '\u00fe\u01a4\u01a5\u01bf\u03a1\u03c1\u03f8\u0420\u0440\u048e\u048f\u13e2\u146d\u1d18'
        + '\u1d71\u1d7d\u1d88\u2374\u2c63\u2ca2\u2ca3\u2cce\u2ccf\ua4d1\ua750\ua751\ua752\ua753'
        + '\ua754\ua755\ua765\ua767\u{10295}\u{1cce5}',
    r: '\u01a6\u024c\u024d\u027c\u027d\u027e\u0280\u0433\u0491\u0493\u0495\u04f7\u04fb\u13a1'
        + '\u13d2\u1587\u1d26\u1d72\u1d73\u1d89\u2c64\u2c85\ua4e3\ua7a6\ua7a7\uab46\uab47\uab48'
        + '\uab49\uab4a\uab81\u{104b4}\u{16f35}\u{1cce7}\u{1d216}\u{1df16}\u{1df28}',
    s: '\u0035\u01bc\u01bd\u023f\u0282\u0405\u0455\u054f\u0d1f\u13d5\u13da\u1d74\u1d8a\u2c7e'
        + '\ua4e2\ua731\ua7a8\ua7a9\ua7c5\ua7c9\ua7ca\uabaa\u{10296}\u{10420}\u{10448}\u{118bb}\u{118c1}\u{16f3a}'
        + '\u{1cce8}\u{1ccf5}\u{1df1e}\u{1df29}',
    u: '\u0244\u028b\u03c5\u045f\u054d\u057d\u1200\u13cc\u144c\u1d1c\u1d7e\u1d99\u222a\u22c3'
        + '\ua4f4\ua79f\ua7b8\ua7b9\uab4e\uab52\uab9c\u{104ce}\u{104f6}\u{118b8}\u{118d8}\u{16f42}\u{1ccea}',
    w: '\u026f\u0270\u0448\u0461\u047d\u051c\u051d\u0561\u13b3\u13d4\u1d21\u20a9\u2c72\u2c73'
        + '\u2cbd\ua4ea\ua761\uab83\u{114c5}\u{1170a}\u{1170e}\u{1170f}\u{118e6}\u{118ef}\u{1ccec}',
}
const LOOKS_LIKE = new Map<string, string>()
for (const [letter, alikes] of Object.entries(LOOK_ALIKES)) for (const c of alikes) LOOKS_LIKE.set(c, letter)

/**
 * One spelling: the look-alikes read as what they draw, a letter apart from its accents (NFKD, the marks dropped), lower
 * case, and nothing but letters and digits left. `stroke`: what an upright stroke reads as — an i, a small L, a one and a
 * bar draw alike, so they are ONE letter here: the "i" where NIPPIN is looked for, the "l" where a unit is.
 */
function oneSpelling(s: string, stroke: 'i' | 'l'): string {
    let out = ''
    for (const c of s) {
        const alike = LOOKS_LIKE.get(c)
        for (const part of alike ?? c.normalize('NFKD').replace(/\p{M}/gu, '')) {
            const d = LOOKS_LIKE.get(part) ?? part.toLowerCase()
            if (/^[a-z0-9]$/.test(d)) out += d === 'i' || d === 'l' ? stroke : d
        }
    }
    return out
}

/** True for a token whose name or ticker reads NIPPIN and whose mint is not the app's NIPPIN. */
export function namedLikeNippin(name: string | null | undefined, symbol: string | null | undefined, mint: string): boolean {
    if (mint === NIPPIN_MINT.toBase58()) return false
    return [name, symbol].some(s => typeof s === 'string' && oneSpelling(s, 'i').includes('nippin'))
}

/** What a name or a ticker reads as, whole, when it reads as a unit the app pays in. */
const UNIT_NAMES: Record<string, 'SOL' | 'USDC'> = { sol: 'SOL', wsol: 'SOL', solana: 'SOL', wrappedsol: 'SOL', wrappedsolana: 'SOL', usdc: 'USDC', usdcoln: 'USDC' }   // "usdcoln": USD Coin, its i read as an l like every i here

/**
 * The unit a token's ticker or name reads as — "SOL" or "USDC" — or null. Every token the app lists is a launch of this
 * launch pad, so none of them IS either unit: a token that reads as one is somebody's token that carries the name.
 */
export function namedLikeUnit(name: string | null | undefined, symbol: string | null | undefined): 'SOL' | 'USDC' | null {
    for (const s of [symbol, name]) {
        const unit = typeof s === 'string' ? UNIT_NAMES[oneSpelling(s, 'l')] : undefined
        if (unit) return unit
    }
    return null
}
