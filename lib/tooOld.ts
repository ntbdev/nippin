/**
 * A browser too old to read the app's scripts.
 *
 * The scripts of the export use a class's static block (`static { … }`:
 * Safari from 16.4, Chrome from 94, Firefox from 93). A browser without it
 * stops at the first such script with a syntax error; nothing of the app
 * runs, and since the page draws nothing before its scripts do, the reader
 * has an empty page and no word why.
 *
 * So every page carries one line for that case, hidden, in both languages
 * at once — the language layer is one of the scripts that do not run — and
 * two inline scripts right behind it, at the top of the body (the
 * Content-Security-Policy allows them, as it does the guard of
 * lib/lostPath.ts). The first IS a static block and sets a mark: a
 * browser that cannot read such a block runs none of that script. The
 * second, in the plain ES5 every browser reads, shows the line when the
 * mark is missing. A browser that reads the app's scripts sets the mark,
 * never shows the line and changes nothing on the page — the line cannot
 * flash while the scripts load.
 *
 * The two sentences stand here and not in lib/i18n.tsx: they are written
 * into the page when it is built, and the dictionary is read by the
 * scripts this line is for.
 */
export const TOO_OLD_ID = 'too-old'
export const TOO_OLD_EN = 'This browser is too old for this app. Please update it, or open this page in a current browser.'
export const TOO_OLD_ZH = '此浏览器版本过旧，无法运行本应用。请更新浏览器，或使用新版浏览器打开本页面。'
/** The mark the first script sets on `window`. */
export const READS_MARK = '__nippinReads'

/** The first script: a class with a static block. A browser that reads it sets the mark; one that cannot runs none of it. */
export const CAN_READ_SCRIPT = `(class{static{window.${READS_MARK}=1}})`

/** The second script, plain ES5: without the mark, the line is shown. */
export const TOO_OLD_SCRIPT = `(function(){if(window.${READS_MARK}!==1){var e=document.getElementById('${TOO_OLD_ID}');if(e)e.removeAttribute('hidden')}})()`
