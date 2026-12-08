# The app — the plumbing behind the pages

A static export (Next.js, `output: 'export'`): a folder of files that
lives on Arweave under `https://<gateway>/<txid>/` or an ArNS name — no
server anywhere, no indexer, no account of ours. The pages: the lobby
(`/` — a field, a blocky meadow with fence, lanterns, lake and bridge
under cherry blossom and the logo in the sky (its only text is the
logo's own lettering), `public/brand/field-landscape(-2x).webp` and
`field-portrait.webp` for the phone, an <img> with page-relative
sources; with five doors on it, each an object —
`public/brand/object-*.webp`, transparent, no text; the object is the
link, the name HTML under it, the sign at its corner — all five are in
(the furnace's SOL coins carry Solana's mark, a reference to the chain
the app runs on; the New token scroll bears a "NEW" stamp, the only word
on an object): *Build your token* and *Burn & Earn* with their two signs
(the build sign reads "0.5% creator fee" — after graduation the
creator's part is a share of the locked liquidity's fees, not of the
volume, as the terms say), *Token Catalog*, *Trending*, *New token* (set
out for a window of 1,180 px and more; between that and the phone's
layout the five are scaled down as one piece, in steps of 50 px); no
headline and no list on it, and the page metadata carries no headline
either), the build page (`/build`, the launch form at the page's full
width), Burn & Earn (`/burn`, the burn panel and the NIPPIN swap), the
catalog (`/catalog`, every token the registry knows, searchable and
sortable), Trending (`/trending`) and New token (`/new`) (the catalog's
table cut to the hundred by the registry's meter plus the stars' weight,
and to the hundred newest), the token page (`/token?mint=…`), the terms
(`/terms`).

## The catalog — `lib/catalog.ts`, `components/Catalog.tsx`

A refresh that fails leaves the list as it was read last, under a
notice; the notice alone stands only while nothing has been read. Every
token the registry knows (launched here, or launched on our configs
elsewhere and traded here once — the registry is the only list there is
without an indexer), one row each: the image from the token's document
(up to six readers, each taking the next mint when its own document is
done; a list gives one document eight seconds, the time of one address —
one that no gateway serves holds up one reader that long and its row
stays without a picture, while the token's own page still asks every
address; each mint once per page load, and only for the rows that have
been put on the screen), name and ticker from the chain's metadata
account, stars from the burn program, price and market cap from the DBC
pool while on the curve and from the DAMM v2 pool once graduated (the
DBC price freezes at migration, so a graduated token whose pool was not
read shows no price; `lib/prices.ts` — the lists and the token page take
the same live price), the 24-hour volume as the lists show it — the
meter's estimate from the fees paid, "≈ $ per 24h", not a sum of trades
— and the launch date as an age (minutes, hours, days, weeks, months).
**Only what is on the screen is read and refreshed** (`ListReader`,
`lib/catalog.ts`): the table stands with the registry's own columns —
launch date and volume — as soon as the scores are read (the meter pages
and the SOL/USDC reference in one request; the cold rows once per page
load); it puts fifty rows on the screen and the next fifty when the
reader scrolls to the end (the "Show more" button is the same by hand);
a row's pool, name, stars and price are read when the row is put up, and
every 60 seconds for the rows inside the window at that moment. For its
own order the catalog (24-hour volume) and Trending read 300 candidates
exactly; a pool read within twenty seconds is not read again, so a
refresh reads each pool once. EVERY pool, name and star is loaded only
for a search or for a sort by a column the registry does not carry
(name, ticker, stars, market cap, price) — once, and again after five
minutes at the earliest; "loading every token…" stands beside the count
meanwhile, and rows not read yet stand after the known ones. The order
of the rows is fixed when the list is read, the search or the sort
changes, or the full load moves on — not when a row on the screen is
filled in. What the registry is asked for, and the measured cost:
`docs/registry.md`, "What the app reads". Search matches name, ticker or
mint; on the catalog every column sorts, the default 24-hour volume,
highest first. Trending and New token
(`Catalog kind="trending" | "new"`, the same component cut to its
hundred rows) carry neither the search row nor the sort (the order is
the list) — their column heads are plain text, the table is the page.
Market cap and price are shown in dollars (as on the token page): a USDC
pool's figure as it is, a SOL pool's at the Raydium SOL/USDC reference
the burn is priced on (read with the scores, once per refresh), the
price in the zero-count form (`smallPrice`, `lib/prices.ts`, shared with
the token page); the pool's own unit only while the reference cannot be
read. The 24-hour volume too — "≈ $ …": a USDC pool's figure as it
stands, a SOL pool's at the same reference. Money under 100 keeps two
decimals ("$10.40"). Sorting across the two quotes uses the same
reference; without it the USDC pools stand after the SOL pools. No page
carries an emblem beside its title — the lobby's objects stay the
lobby's. On a phone the name column — the one that stays put while the
list scrolls sideways — is narrow: 132 px for the picture and the name;
a second column is in view beside it at 320 px, a third from 360 px. The
mark of a token named NIPPIN goes under the name there, and so does
"graduated" — and so they do between a phone and a wide window (641 to
1,179 px), where the cell does not hold a name and three marks on one
line. From 1,180 px on the picture, the name and the marks stand on one
line, and the NAME is the part that gives way: it ends in "…" where the
cell ends (260 px), while "graduated", "Not this app's NIPPIN" and "Not
SOL" keep their width — no name, however long, pushes a mark out of its
row. Under the name stands a piece of the token's address — its first
six and its last six characters, the whole address as the title: a name,
a ticker and a picture are anyone's to copy, and two rows that carry the
same ones differ there. The ticker's cell has room for twelve characters
beside its padding — a ticker of ten letters, the form's longest, stands
whole — and what is wider ends in "…": ten bytes can be three glyphs
each several letters wide, and one row's ticker does not widen the
column of every row.

## The token page — `components/TokenDetail.tsx`, `components/StarBox.tsx`

The market cap and the price are in dollars at the on-chain SOL/USD
reference the burn is priced on (the pool's own unit only while the
reference cannot be read), the price in the screeners' zero-count form
below a cent ("0.0₇321" = 0.0000000321, the subscript being the number
of zeros after the point); the star box offers 1, 5 or 10 stars and no
free count, 10 at most per transaction on every route (`MAX_STARS_APP`,
the program's `MAX_STARS_PER_INSTRUCTION`); the fine print says so. When
the program cannot price a star the button is greyed out and says why
(`starClosedText`, `lib/burnStatus.ts`): "Stars: closed (12 of 60
minutes recorded; 30 needed — it opens while tokens trade through this
app)", "… (the NIPPIN pool is too thin to price against)", "… (the
NIPPIN pool is paused on pump's side; the program refuses to price)" —
the burn's three sentences with "Stars" in front — and "… (the SOL/USDC
reference pool is too thin to convert ten dollars)". A cost that cannot
be worked out although none of these holds is the bare "Stars: closed":
no reason is named that is not known. Stars paid in SOL or USDC while
the stars themselves are open and only the swap to NIPPIN is not to be
had: "Stars: closed for SOL (the swap to NIPPIN is not available right
now — paying with NIPPIN still works)"; until the pools have been read
for a wallet that has just connected, nothing stands in that place. The
reason stays on the button as `data-closed` for the tests and the
console. While the chain cannot be read the button says "Stars: unknown
— the chain could not be read right now." (`starsUnread`).

The page's head is the token's document: the banner across the top
(three to one, cut to fit, whatever picture the document names), the
image beside the name, then one card with category · tags · language,
the description and the links — website, X, Telegram, Discord and the
extra links, each with its host in small print. Nothing a document holds
takes the page away: every field the page is handed has the type the
page draws (`parseMeta` — a list where a text belongs reads as nothing),
and a page that fails while it is drawn all the same is drawn once more
WITHOUT the document — the chain's name, the pool, the trade box — and
says "The token's document could not be read." (the guard at the top of
`components/TokenDetail.tsx`; each mint has a page of its own). A page
that fails without the document as well is not the document's doing, and
the guard hands that failure on to the framework. The chain's name and
ticker do not wait for the document: they are read on their own
(`onChainMeta`, one read, shared with the document's) and stand in the
headline — with the marks that hang on the name — while the walk to the
document, which can last most of a minute where a gateway holds a
request open, is still on its way. The "Status" tile says "On the
curve", "graduated" or — for a curve that is complete and has not been
moved to its pool yet, the time between the curve's last buy and the
migration — "Graduating" (a quote on such a curve is answered "The curve
is complete and the token is moving to its pool. Trading opens again
there once it has arrived — reload in a few minutes.",
`swapCurveGraduating`) (the percentage is the bar's below it, not shown
twice); the Jito checkbox says "Send through Jito" and nothing more (the
fine print explains the tip). The Top 20 holders list shows owner
wallets, not token accounts — one more read per load (`largestHolders`:
the accounts' owners from bytes 32–64) — and marks the pool's own
account "Pool": the curve's base vault, the DAMM v2 vault after
graduation (`dammBaseVault`). When the owners cannot be read the rows
fall back to the token accounts. On a phone the trade list keeps its
width and its lines whole and scrolls sideways in its box, as the
catalog does, and the chart's highest and lowest price stand beside the
drawing as text of the page. A trade of under a thousand raw units — a
thousand lamports, a thousandth of a USDC — is a row of the list and no
part of a candle: by rounding alone a buy of two lamports stands at
almost twice the price (`MIN_CANDLE_QUOTE_RAW`). Dollar and USDC amounts
keep two decimals ("$1.40"). The launching wallet's share reads "0.00%
of supply" and, in Chinese, "占总量 0.00%".

**The "Creator" card** names the wallet that PAID for the launch and
says what that wallet holds now (`lib/launcher.ts`). It is not the
pool's `creator` field: that field names who is paid the creator's fee,
and whoever holds it can hand it to any address — the new creator is no
signer of the DBC program's `transfer_pool_creator` — so the claim panel
goes by the field (that is the wallet Meteora pays) and the card does
not. The card reads the launch transaction. It is found through the
signature list of the token's metadata account — a launch creates that
account and no trade names it — by the pool's activation time, and it
counts only when it holds the program's initialize instruction for this
pool and this mint; the wallet is that instruction's `payer`, a signer.
Other people's transactions name a token's metadata account too, and
anyone can plant a row in a list: rows of another time are never read,
and of the rows within two minutes of the activation five are read in
each list. The list is asked of the app's connection and then of the
endpoint that keeps history (measured there, read-only: a metadata
account's rows up to 692 days back, the oldest transaction served
whole). While the launch has not been read the card shows "…"; an
endpoint that gave no answer — or the one that keeps history, resting at
that moment — is asked again with the next refresh; a launch that is in
no list that can be had — out of every endpoint's reach, or behind more
planted rows than a search reads — leaves the card naming nobody: "The
launch transaction was not found in the history the endpoints keep; the
wallet that launched this token cannot be shown." (`creatorNotFound`,
with the advice to set an own RPC where one can be set; the answer
stands for five minutes).

**What the page says of its own state**. On a phone the trade box stands
before the stars, the creator and the holders. Under its amount field
the trade box says what the connected wallet holds of what the amount is
typed in — the pool's quote on a buy, the token on a sell — with the
swap box's sentence ("You hold 0.227209 SOL"), one line that turns with
the two buttons; both balances come from one request (`tradeBalances`,
`lib/dbc.ts`), read on connecting, every twenty seconds and after a
trade, and a balance that could not be read prints no line. "max" beside
it writes the whole of it into the field where it is a token: all of the
token on a sell, and on a USDC pool the largest buy whose app share on
top still fits (`largestBuyWithin`, `lib/handover.ts`). A buy paid in
SOL has no "max" — the network's fee and the rent of a new account leave
the same wallet — as in the swap box. A buy on the curve names
what leaves the wallet in all — the typed amount and the app's share,
which is a transfer of its own on top — in one line under the minimum
("In all 1.0045 SOL leave your wallet, plus the network's own fee and
rent."); it is the sum, not a fee line. A sell says the same of what it
keeps: "Less the network's own fee and rent." under its minimum. With
"Send through Jito" ticked the tip is a transfer in the same
transaction: on a SOL pool it is in the sum (1.0046), on a USDC pool the
sentence ends "… and Jito's tip of 0.0001 SOL" (`buyLeaves` in
`lib/handover.ts`). A sell through Jito pays the tip beside what it
receives: where it pays out SOL — a SOL pool, the NIPPIN swap towards
SOL — the two figures of the box are less by it (`lessJitoTip`). The
NIPPIN swap's "at most … leaves your wallet" counts Jito's tip where SOL
is paid in. A guaranteed minimum is rounded down on the screen, never
up. The star box says "A star costs about $10 in NIPPIN, priced at the
lowest rate of the last hour." (the terms and the fees text say the same
of the price — "costs $10" is true at the hour's lowest rate only).
Trades whose transaction could not be read are counted and said — "n
trades could not be read just now and are missing from this list." An
amount too small for the digits shown is written "< 0.0001" or "< $0.01"
in the trade list and "< 0.000001" in the trade box, never as "0"
(`belowShown`, `lib/prices.ts`). The creator's panel says "Loading…"
until its first read has answered. A config that could not be READ is a
failed load ("The token could not be loaded…"), not "No pool found for
this mint." (`poolConfigOf` throws what the endpoint threw; only an
account that is not there is "no config"). And a sentence follows the
language: the page, the build form and the RPC field keep the key of
what they have to say — with its figures — and make the sentence when it
is drawn, so an error that arose in English is Chinese after the switch.

**A token that carries the name NIPPIN** (`lib/nameAlike.ts`). Anyone
can launch a token called NIPPIN, and NIPPIN is the unit the app counts
in — stars, the burn, the rebate; the app's own NIPPIN is a pump.fun
token and is never in the catalog. Where the chain's name or its ticker
reads NIPPIN and the mint is not `NIPPIN_MINT`, the catalog's row, the
token page's headline and its trade box say "Not this app's NIPPIN".
"Reads NIPPIN" is wide on purpose: another case, spaces or dots between
the letters, wide and look-alike letters, hidden characters, an addition
before or after ("NIPPIN 2.0", "Official Nippin"). Nothing is hidden and
nothing is refused — the token is its launcher's, as the terms say. A
character that draws as a Latin letter is read as that letter. The table
of look-alikes holds, for thirteen letters — those of NIPPIN and of the
units' names — what Unicode's own list of look-alikes gives (the
"confusables" of its security mechanisms, Unicode 17.0: Greek, Cyrillic,
Armenian, Coptic, Cherokee and Lisu letters and many more), what the
standard names as a form of the letter (a P with a stroke, a small
capital L, a Cyrillic er with a tick), and, by hand, the digits and
signs of a spelling in digits and the upright lines of box drawing. A
character the table does not hold is taken apart from its accents before
it is read ("NÍPPÍN"). (The white-on-black capitals are not read as
letters: four of them are emoji, and a ticker with one beside "USDC"
must still read "usdc".) The table is as wide as those sources: a
character none of them reads as a letter is read as itself.

**A token named after a unit the app pays in** (`namedLikeUnit`). The
trade box names what a reader receives by the token's ticker. A token
whose ticker or name, as a WHOLE, reads SOL, WSOL, Solana, USDC or USD
Coin in any spelling ("S0L", wide or Cyrillic letters, an accent) is
marked "Not SOL" / "Not USDC" in the catalog's row, beside the token
page's headline and in its trade box, and the box writes its amount as
"tokens" — never the ticker. "Solid" and "USDCat" are other words and
are not marked. No token the app lists IS either unit: every one is a
launch of this launchpad.

## The pot, the rebate, the stars' weight

The money program's pot and rebate (`docs/program.md`) reach the app in
five places. **The rebate rider** (`rewardRide`, `lib/burn.ts`): a buy
or sell of a launched token — on the curve (`rideAlong`, `lib/dbc.ts`)
and in the DAMM pool (`dammSwapIxs`, `lib/damm.ts`) — carries
`reward_trade` after the recording while the box's light is green,
optional under the simulation guard like the claims; it names the traded
token's DBC pool (`launch_pool`, the program's proof that the swap is
one of ours). The IDEMPOTENT creation of the trader's NIPPIN associated
account rides first with every reward — a no-op when the account exists,
the trader's own rent (≈ 0.0015 SOL once on mainnet, their account to
keep) when it does not — the reward depends on it, and the creation is
there for the reward alone (`Optional.onlyFor`, `lib/tx.ts`): stripped
reward, stripped creation, no rent for nothing. A trade built while the
box's light is red carries neither the reward nor the creation
(`tradeIxsFor`, `rebate: true` only — the light known to be green; red,
or not read yet, neither rides: a trader is not charged the account's
rent for a rebate the program would pay as nothing). The program pays
nothing instead of failing in a thin hour, so the rider is stripped only
by size, by a real refusal (a USDC trade without the fee wallet's USDC
account: no fee, no rebate — `optional_reward` in the note) or with
every other rider when the guard sends the trade bare. The NIPPIN swap
and the stars carry no reward. The guard takes one endpoint's word
(`lib/tx.ts`): "Riders under the simulation guard", below. **The light**
beside Buy and Sell (`BuySell.tsx`): green "Rebate on · pot n NIPPIN"
when the pot exists and holds NIPPIN, the pool prices and the hour
carries thirty recorded minutes (`rebateOpen`); red "No rebate · pot
closed" otherwise, whatever the reason; read with the burn state every
20 s. The green light adds "· paid at N% of the current price" whenever
N is below 100 (`rebateShareOf`): the rebate is the fewest NIPPIN that
any of the hour's recorded readings or the live one gives, so one minute
recorded at a pumped price lowers every rebate of the following hour.
**The tile** on Burn & Earn and **the Verify line** show the pot's
balance (above). **Trending** sorts by the registry's meter plus the
stars' weight — the lamports the stars cost, decayed with the meter's
24-hour half-life, read off the star account and brought to now with the
registry's `decayBig` (`lib/catalog.ts`, `trendScore`); the catalog's
volume column stays the meter alone and "Stars" the count. **The
wording**: the star box says "The NIPPIN goes into the vault", the
"Trader rewards" paragraphs appear (the pot "a NIPPIN account of its
own", the star's weight "about $1,400 of trading" computed from the
meter's 0.72%); the star button reads "Give … NIPPIN for n ★". The
mirror (`lib/burn.ts`) decodes `Stats` at 344 bytes (the pot bump at 15,
the rebate counters at 320..344) and `TokenStars` at 73 (score,
score_unix), builds `initialize` with the pot, `star_token` with the
pot, `reward_trade` with the launch pool, and mirrors the rebate
(`payoutFromReserves`, `rebateNippin` (zero below thirty minutes),
`rebateCap`) for the preview and the tests.

## The Burn & Earn page — `components/BurnPanel.tsx`

The burn panel has no heading and no explanation above the tiles — one
line with a light, green "Burn: open" or red "Burn: closed (…)" with
the reason, the sentence Verify has too (`burnStatus`: thin hour with
its minutes, pool paused, pool too thin, nothing waiting); the current
discount is the first tile ("Discount now"); the
ramp is explained in the fine print. The tile's figure is the discount
against the POOL'S PRICE NOW, with its sign (`discountNow`,
`lib/burn.ts`: a burn of the minimum size, priced at the hour's mark,
against what the pool gives for the same NIPPIN — below the ramp's
figure whenever NIPPIN has risen within the hour, and a minus when the
mark costs more than the ramp gives), and under it, small, the ramp's
own figure with its name: "ramp 5% · priced at the lowest rate of the
last hour". The tiles: Discount now, NIPPIN burned, Burns so far, SOL
Vault Balance and USDC Vault Balance (what is in the vault now — the
cumulative claims stand in the Stats account and under Verify), NIPPIN
Vault Balance (the pot account's balance with its two counters in small
type, "stars in n · rebates out n"; "—" while the account does not
exist), the vault's address — the address is the link to Solscan, the
word "Solscan" beside it, in a note's grey, says where it leads and is
no second link.
Under each of the two headings the amount field, "max now", the slippage
buttons and the button stand whatever the state. While the burn is
closed, or the side cannot be burned, the button and "max now" are
greyed out and the button says "Burn: closed"; the side's own sentence —
its reference too thin, too little waiting ("Only … is waiting; …"), the
pool unpriceable, the hour's allowance used up — stands under the field,
and none where the burn as a whole is closed (the light has that
reason). The open burn box is
the amount field with "max now", the slippage buttons and the button
whose label is the deal ("Burn up to 675,744 NIPPIN, receive 0.134771
SOL"; grey without a wallet — the figure is the most the transaction may
take at the chosen slippage, the cap it carries). The input's feedback:
too small, too big, not enough NIPPIN, balance unreadable, allowance
used up — and an emptied field says nothing, a number above a thousand
million gets the sentence for too much, and anything the amount parser
refuses its own sentence. The vault's balances show in the two burn
boxes (the amount a burn can take now) and under Verify.

The token page's Holders box links to Solscan and to Bubblemaps (a
link, not the embedded map — nothing of theirs is loaded and the CSP
names no host of theirs); the Bubblemaps URL is
`v2.bubblemaps.io/map?address=<mint>&chain=solana`, the form their
iframe documents.

## The terms and the gate — `components/FinePrint.tsx`, `components/Gate.tsx`

The terms (the page is `/terms`, the footer's link "Terms", the window's
title "Terms") are one body in `FinePrint.tsx`, shown on the page and in
the gate. The wording: no first person, no date, no section on the app
fee; the one who launches a token is "the creator" throughout, and the
pot is filled "by the stars and a base amount" (no wallet is named). An
intro; **How it works** (launching, no dev buy, the curve and
graduation, stars, Burn & Earn, trader rewards, NIPPIN swaps, the app
itself — the figures from the constants); the fees of the pools (curve
and pool, launching, NIPPIN swaps, stars, trader rewards, the burn — the
app fee is named where the trader rewards give it back, and nowhere
else); **Risks and disclaimer** (no advice; nobody reviews what is
uploaded; prices can go to zero, transactions are final; the app is
decentralised — its files on Arweave, no server, nobody runs it; an
uploaded version cannot be changed or deleted, nor can the files of a
launch; the software as it is, dependencies the app does not control,
nobody accepts liability; own risk, own laws and taxes);
**Restricted countries** (not offered in: the United States and its
territories, Canada, the United Kingdom, the EU and the EEA, mainland
China, Hong Kong, Japan, Singapore, South Korea, Australia, Turkey,
Thailand, India; nor under US/EU/UK/UN sanctions — Iran, North Korea,
Syria, Cuba, Russia, Belarus, Myanmar, Crimea, Donetsk, Luhansk — nor on
a sanctions list; nor in any other country or region where using the app
is against the law; the app cannot tell where a reader is, the tick at
the gate is the reader's word); then **The network** (Solana; the Jito
tip; no priority fee).
There is no section on who holds the keys. The app fee wallet's address
appears nowhere in the app, only in the transactions themselves. The
wording is not a lawyer's. The terms' star paragraphs say what the star
box's sentence says (stars into the vault's rewards pot and counted in
Trending, the three vault balances, a "Trader rewards" paragraph and
fees section: the app fee back — 0.45% of the trade amount, half the
pool's trading fee — in NIPPIN from the pot, no cap, "pot closed" when
it is empty; the page takes the 0.45 from `APP_FEE_PCT`, the program's
anchor, and `stress6` pins app fee × 2 = pool fee so the word "half"
cannot go stale on its own).

Before any page: the logo is shown large in the background, and a window
with the terms opens over it — the same body `/terms` shows, from one
component. Two things sit at its foot: a box to tick, "I confirm that I
am not in a restricted country and not on a sanctions list", and the
button "I agree", disabled until the text has been scrolled to its end
(an IntersectionObserver on a sentinel after the last paragraph, rooted
in the window's scroll box; it fires at once when the whole text fits)
and the box is ticked. On the click the window and the logo disappear
and the app renders. `Shell.tsx` renders the gate *instead of* the
header, the page and the footer until then, so no page renders or reads
behind the window. Two things do run before the click, both in
`Providers.tsx`, which wraps the gate: the endpoint probe (five small
calls to each HTTP endpoint — the built-in ones and the reader's own,
when one is set — the result kept in sessionStorage) and the wallet
adapter's auto-connect. The window is small on purpose — the logo stays
in view — but never so low that the terms have no room: the text box
keeps six lines (`min-height`), a low window is wider so that the foot's
sentence takes two lines, and on an upright phone the logo gives way
before the terms do: there the window is 86% of the screen's width (340
px at most) and 46% of its height, 300 px at least. The heights that
follow the window — the gate's, the lobby picture's, the opened Verify
card's — are written in `vh`, and in `dvh` inside `@supports`: a browser
without `dvh` (Chrome and Android's WebView before 108, Safari before
15.4) keeps the `vh` rule. The build stops when a built style sheet
holds a length in `dvh` outside `@supports (height: 100dvh)`
(`scripts/upload-site.mjs`). A browser that cannot read the app's
scripts at all (Safari before 16.4, Chrome before 94) shows one line in
both languages instead of an empty page: "This browser is too old for
this app. Please update it, or open this page in a current browser."
The text box is a stop for the keyboard and has a name (`tabIndex`, a
region called by the terms' title, an outline when the keyboard is on
it): Page Down and End move it to its end, which is what opens the box
and the button — the gate can be passed without a pointer. The window is
deliberately plain (the system font, one-pixel borders, one button); the
app behind it has the game look.

Remembered per browser: the click stores the fine print's fingerprint
(`FINE_PRINT_MARK` — every key with its figures, the sentence the reader
ticks, and their text in both languages, FNV-1a) in localStorage under
`nippinFinePrintRead`, beside the language and the RPC choice. No
server, no cookie; nothing leaves the browser. A changed sentence or
figure in either language changes the mark and the window returns
automatically. Under a shared gateway path nothing is stored (the
`isSharedOrigin` rule: a path that begins with an Arweave id AND a page
whose own scripts lie under that id). There — and in a browser that
refuses site data — the TAB remembers the agreement and the language
(`lib/tabMemory.ts`: `window.name`, which is gone with the tab and holds
nothing but the terms' fingerprint and "en" or "zh"). Every link of the
export is a full page load; with it the gate opens once per tab there.
The tab's word counts ONLY in those two places. A tab's name is also
what the page before it wrote, or the link that opened it (the
fingerprint is public — it is in the app's script and in the name of
every tab that agreed). On the app's own address, in a browser that
keeps what is stored, the stored mark alone decides. Whether the browser
keeps anything is found out by one key written, read and taken away
again (`nippinStorageCheck`), and only when the tab's name says
something — a first visit touches no storage. Inside a frame the tab is
never read. What stays possible: under a gateway path, and in a browser
that refuses site data, the tab is the only memory, so a link with a
forged name still opens the app there past the gate (seen in Chromium,
both ways). The language is not read from the shared storage under such
a path either. The wallet does not connect on its own there. `opened`
starts unknown and nothing is drawn until the stored mark is read right
after mounting — one frame of the background, no flash of the window for
a returning reader. Proof in the browser: first open → window; agree →
app, mark stored; next page and reload → app at once; an unknown mark or
none → window again; zero cookies.

## The header and the footer — `components/Shell.tsx`

The header holds the logo very small in the corner as the way home
(`logo-cut.webp`, the logo cut out of its black ground — the gate keeps
the full picture on black; hidden on the lobby, where the logo is in the
sky), the five links Build · Burn & Earn · Catalog · Trending · New
Token (the last two under the names the lobby's doors give them:
`trending`, `newlyLaunched`), and on the right the language switch and
the wallet button ("Connect Wallet"); no network mark. Nothing breaks
inside a button at any width: from 641 to 1,100 px the bar grows and
what does not fit takes a second row, the tools at the right (measured:
one row from 1,000 px, 115 px high below it). On a phone the links come
first — one row in Chinese, two in English, where "New Token" stands
alone on the second — then a row with the language switch left and the
wallet right (measured at 390 px: 145 px in English, 100 px in
Chinese). On the lobby the
header floats over the picture's sky (while a notice stands at the top
of the page — no endpoint answers, a gateway path — it is the bar it is
on every other page, and the notice comes under it; the notice of no
endpoint says that none answers and where to set one — "Nothing was
sent." belongs to a transaction and is not said on a page) and the
picture fills the window — 16:9 of the width or the window's height,
whichever is more, so there is no edge below it — the lobby page sets
`html.lobby` while it is shown, so no page name is matched (the export's
paths differ by host) and no `:has()` is needed (older browsers do not
know it). The footer — two lines, the fine print's link and "Verify this
app" (a text line that opens the Verify facts and the RPC field; opened,
the card scrolls inside the window's height) — appears on the lobby
only, on the grass at the bottom of the picture: 14 px, white, with the
ink's outline as the lobby's labels have it (nothing lies behind the
words). On a phone the doors stand in three rows — the machine and the
furnace, the book, the two scrolls — and each is as wide as its row's
share of the room allows: the field's lower 56%, from the shore down,
less the footer's two lines. On a tall screen (390 × 844) the machine is
170 px wide; in a 390 × 660 window the machine is 132 px wide, on 320 ×
568 it is 101. The footer's box takes no tap — its two controls do. With
the Verify card open on a phone the footer leaves the picture and flows
under it as plain text (`html.verify-open`); the sub-pages hide it, and
the messages that send a reader to their own RPC say "on the home page".
The small logo is the way back to the lobby.

## The look — `app/globals.css`, `public/`

A blocky game on a quiet ground: the page is the very light pink
`#faf6fb`, on it the candy panels — white, a 3-pixel ink outline, a hard
offset shadow — the yellow buttons and the outlined headings; the
colours are the variables on `:root`. Lilita One for headings and
buttons (Chinese takes the system's CJK sans in bold, the face has no
CJK glyphs), Fredoka for the body. Style only — no figures, no
landscape, nothing of anyone's IP. The faces are self-hosted
(`public/fonts/`, OFL, licences beside them) and declared in
`app/layout.tsx` with page-relative URLs (`./fonts/…`; a `url()` in the
stylesheet would be rewritten to `/_next/…` and break under a gateway
path). The logo is `public/brand/logo.webp` — the image on its black
ground, as drawn (the black stays — the whole screen at the gate; the
header's small way-home logo is the cut-out `logo-cut.webp`, hidden on
the lobby where the sky holds the picture's own); `icon.png` (the logo
on a black square) is the tab and home-screen icon, `og.png` (1200×630,
the logo on black) the link preview's picture. The page metadata: title
`nippin-token-builder`, description "Build, upgrade, trade tokens on
Solana." — the Open Graph and Twitter tags carry the same and the
picture, but only in a build with `NEXT_PUBLIC_SITE_URL` set (a preview
image must be absolute). The CSP's `font-src` is `'self' data:`;
nothing is fetched from a third party. No image carries text but two —
the logo's own lettering in the lobby picture and the "NEW" stamp on the
scroll (named at the top of this page); every other text is HTML in both
languages.

For a keyboard and a screen reader: every field of the build form, the
burn boxes, the swap, the trade box and the RPC settings has a name
(`aria-label`, in the language of the page); the two-way switches say
which side is chosen (`aria-pressed`: the quote of a launch, Buy/Sell,
the swap's direction, the slippage steps), the "+" of the links has a
name; the wallet button shows where the keyboard is (an accent-coloured
ring). The small warning texts are `--warn: #8f5600`, 6.0 to 1 on white.
An amount field takes what a Chinese keyboard types in full-width mode —
full-width digits, the ideographic and the full-width full stop, the
full-width comma (`asTyped`, `lib/amount.ts`); other digits
(Arabic-Indic, superscripts) stay refused. What a transaction is doing
is announced: the status line of every panel is a live region
(`role="status"`; the reason of a failure `role="alert"`; the seconds
that count up are kept from the reader), and so are the trade box's and
the swap's quote and refusal. The wallet window is the adapter's own:
its close button gets a name when the window opens ("Close" / "关闭"); its
words — the title, "Detected", "More options", "Less options" — are the
adapter's English in both languages. The language switch and the price
chart are named in the page's language.

## Transactions — `lib/tx.ts`, `lib/useTx.ts`

One way to build, send and confirm, used by every panel (trade, launch,
claim, burn, star, swap):

- **Build** — a version-0 `VersionedTransaction` with the app's own
  blockhash, extra signers (the launch's mint keypair) signed in the app
  — after the wallet wherever the wallet can sign without sending —
  `SetComputeUnitLimit` from a simulation (without it the runtime
  reserves 200,000 CU per instruction and the per-account ceiling
  collapses), the frozen lookup table when it can be read. The finished
  message — that limit in it — is simulated once more before the wallet
  is asked; an error there stops the transaction, and nothing is signed.
- **Riders under the simulation guard.** The recording of the NIPPIN
  pool's price, the registry's `register`/`touch`, the fee claims, the
  LP claims and the rebate out of the pot (the trader's NIPPIN account
  where it is missing, then `reward_trade`) ride inside the user's
  transaction as *optional* instructions: none of them may ever block a
  trade in an app nobody updates. The transaction is simulated first;
  when the simulation fails at one of those instructions with a program
  error, that instruction (with what depends on it) is stripped and the
  transaction rebuilt — per transaction, never remembered. One
  endpoint's simulation decides this. What an endpoint's word can take
  off is a rider (a claim into the vault, the recording, the rebate, the
  registry's touch), never the trade or its fee, which are not optional:
  those it can only refuse (`tests/app-transactions.test.mts`, section
  9). Every other failure is one of two kinds. A program error at an
  instruction that is not optional is the transaction's own. Anything
  else — a failure no instruction is named for, or one that is no
  program error, at a rider or not — may be a rider's (its program not
  there, its rent, its compute): the transaction is simulated once more
  without any rider and goes out bare when that is clean
  (`tests/tx-plumbing.test.mts`, section 4). The transaction's own
  error, and a failure that stays without the riders, is reported and
  nothing is sent ("…refused the trade (code n). Nothing was sent." — a
  refusal of a transaction that LANDED and failed has a sentence of its
  own, "The transaction landed and failed: … nothing but the network fee
  was paid.", `txProgramRefusedLanded` / `txRegistryRefusedLanded`) —
  with a sentence of its own when the wallet does not hold what the
  transaction moves (no SOL at all, not the fee, not the rent of a new
  account, a transfer of more than there is: `insufficientFunds`,
  `lib/useTx.ts`). What was stripped is said where the trader is: the
  `txStripped` note under the status line names the riders and ends "The
  rest went through unchanged." (a launch whose registration was left
  out says what that means, `launchNotRegistered`: the token is missing
  from the catalog until someone trades it through the app — and so does
  a launch whose registry read FAILED, for which no registration was
  built at all (`launchIxs` says `registration: 'unread'`); the table's
  drop reaches no page the trader is on). The size guard drops the last
  rider first when the transaction would not fit; with the lookup table
  everything fits (with the 125-address table: a curve buy with every
  rider — claim, record, the trader's NIPPIN account creation, reward,
  touch — 902 bytes and 12 instructions (about 212,000 CU), 912 for the
  platform's very first trade, which also creates the vault's base
  account (13 instructions, about 254,000 CU); a curve sell 880; a DAMM
  buy with the LP claim 1,014 (12 instructions, about 197,000 CU); the
  account creation always rides, +11 bytes on a holder's trade;
  `lib/lookup.ts`).
- **Send** — through the wallet, not through our endpoint: the Wallet
  Standard `solana:signAndSendTransaction` feature with the chain named
  explicitly (never inferred from the URL), so the wallet broadcasts
  through its own node. Signer-only wallets sign and the app sends the
  raw bytes through the endpoint list. Jito as an option: the bundle
  only (`bundleOnly=true`), and when the block engine does not answer
  within ten seconds (`JITO_TIMEOUT_MS`), cannot be reached or refuses
  the request the same signed bytes go through our endpoint and the
  status line says so — while the transaction confirms and, beside
  "Bought." on the line that stays; not beside a failure, where no tip
  was paid (`routeNote`, `lib/handover.ts`; a bundle that is accepted
  and never lands simply expires). A refusal the block engine has
  answered is not "the bytes may be out": when every endpoint refuses as
  well, nothing was sent. A send through our endpoints that fails is
  read as one of two things: the endpoint *answered* with a refusal of
  its own — the next endpoint is asked, and when every one refuses,
  nothing was sent anywhere and the reader sees the endpoint's words
  (`sendRefused` → "The RPC endpoints refused the transaction: … Nothing
  was sent."); or there was no such answer (a timeout, a network error,
  a 5xx, an error that is no refusal, a block engine that did not answer
  or whose answer could not be read) — the bytes may be out, so the
  transaction goes on to the confirmation with its signature (route
  `unacknowledged`, the status line: "no endpoint acknowledged it —
  waiting to see whether it lands") and ends in whatever verdict the
  confirmation reaches — confirmed, landed and failed, expired, or "sent
  but not confirmed". Proof: `tests/app-money.test.mts`, and every
  combination of the block engine and three endpoints in
  `tests/endpoints.test.mts`.
- **Confirm** — the app's own polling of `getSignatureStatuses`: success
  only on `confirmed`/`finalized` with `err === null`; failure on `err`;
  **both verdicts only when a second endpoint sees the same** (a lying
  "failed" invites a second buy; with one endpoint in the list, or when
  no second one can be reached, the one answer must suffice; three
  disagreements end in the unknown verdict — the reader sees "The
  transaction was sent but was not confirmed in time. Look it up before
  trying again — it may still land." with the signature); "expired" only
  when two endpoints say the blockhash is invalid (`isBlockhashValid`)
  and neither knows the signature; never a second transaction and never
  a second signature asked for (the same bytes do go out again, next
  point); the signature polled is the one IN the signed bytes
  (`signatureOf`), never what an endpoint or the block engine answered;
  it is reported while uncertain, so the user can look it up instead of
  paying twice. Success is reported after the status, not after the
  signature. A status below `confirmed` is no verdict in either
  direction (the fork a `processed` error sits on can be dropped).
- **The app's own send goes out again until the verdict**
  (`RESEND_EVERY_MS`): where the app broadcast the signed bytes itself —
  a wallet that only signs, the Mobile Wallet Adapter on Android always,
  the fallback from Jito — the same bytes are sent again to every
  endpoint that was usable at the first send — one round at a time, the
  next no sooner than 4.5 seconds after the last began — for as long as
  the confirmation has no word of the signature, and never after a
  verdict. The same signed bytes can execute once only, however often
  they are sent. Each send asks the node for no retries of its own
  (`maxRetries: 0`), so nothing goes on being sent after the app has its
  verdict. The app's first send asks for the node's preflight
  (`skipPreflight: false`), endpoint after endpoint until one takes the
  bytes: an endpoint whose preflight fails the transaction refuses it,
  and when every endpoint refuses, nothing was sent. The repeats go to
  every endpoint without the preflight — they are the same bytes, and
  their answers decide nothing — unless an endpoint has refused the
  bytes at its preflight: then the repeats ask for it too, and what a
  node has refused is not pushed past it. A refusal is the node's
  preflight failure, a failed signature check or invalid parameters
  (JSON-RPC −32002, −32003, −32602); any other error a node answers is
  no word about the bytes, and the node stays in use — one that gives no
  answer at all rests like after any failed request. A node that answers
  that the transaction has already been processed has not refused it:
  the bytes are out, and the confirmation decides. Jito's block engine
  takes the bytes without a preflight. Not repeated: what a wallet
  broadcast (the app never held the bytes) and what Jito took (those
  bytes stay out of the public mempool). Proof:
  `tests/app-transactions.test.mts`, section 6, and
  `tests/endpoints.test.mts`, section 7b.
- **A quote is fifteen seconds old at most** (`lib/quoteAge.ts`): the
  trade panel and the swap drop a quote after `QUOTE_MAX_AGE_MS` and
  refuse to send one that is older — its minimum is that of the moment
  it was taken. The reader asks for a new quote. The age is looked at
  once more when the transaction has been built (`builtWhileFresh`): the
  build reads the chain for seconds, and a quote that has turned fifteen
  seconds old by then ends in "The price was more than 15 seconds old by
  the time the transaction was ready. Nothing was sent — calculate the
  price again." before anything is simulated or signed. The fifteen
  seconds end where the wallet opens: how long it stands open is the
  reader's. While a transaction of the box is on its way — from the
  click to its verdict — the quote on the screen is neither dropped nor
  called old.
- **What a box says in the odd case.** A trade that gives nothing — or
  whose guaranteed minimum is nothing — is refused with the swap box's
  sentence ("Too small: nothing would come out after the fees."), on the
  curve and in a graduated pool (`swapTooSmall`, thrown by `quoteSwap`
  and `quoteDammSwap`). A quote that goes because it is fifteen seconds
  old leaves a line ("The price was more than 15 seconds old — calculate
  it again."), in the trade box and in the NIPPIN swap. The token page
  says when a refresh failed after a first good read ("These figures
  could not be refreshed just now. …") — the figures stay, as the
  catalog's do — and reads the SOL price behind its dollar figures with
  every refresh. The creator's panel answers unreadable fees with a
  sentence about fees. The build form's button names an empty name or
  symbol as it names a missing image and category. Stars paid in NIPPIN:
  the cost line names the SOL that leaves with them ("… plus 0.000504
  SOL app fee." for one star at the fixture's prices).
- **Single rules of the money paths.** A counter of the chain that only
  grows is drawn through `rawToFloat` (`lib/amount.ts`). Stars paid in
  SOL need the address table as stars paid in USDC do, and the box says
  so for both. The app fee of a star paid in NIPPIN — its figure and its
  transfer — is built in `lib/handover.ts` (`starCarried`,
  `starIxsFor`). A graduated token's trade box stays over a refresh of
  its pool that fails, and "could not be read right now" is said only
  after a read that failed. A refusal carries the endpoint's own words,
  not the library's note to developers. A trade that LANDED on a
  complete curve is told what the quote says of that state — the token
  is moving to its pool.
- **The bytes a wallet hands back are the transaction the app built**
  (`walletEdits`): a wallet or extension that returns another message —
  the same instructions with a tenfold fee, say — is refused before
  anything is sent. The answer is held against a copy made before the
  wallet is asked, and the wallet is handed a copy of its own
  (`walletTampered` → "The wallet returned a different transaction from
  the one it was given, so nothing was sent. Reload and try again; if
  "Send through Jito" is ticked, untick it; if it happens again, check
  your wallet (on desktop, its extension)." — unticking Jito is the one
  thing a desktop user can do). The sentence is followed by WHAT
  differed — "What differed: …." (`txWalletDiffered`) around one of
  seven: a priority fee above the cap, with the fee and the cap in SOL
  (`txDiffPriorityFee`); the compute budget changed
  (`txDiffComputeBudget`); an instruction of another program added,
  named by its address (`txDiffProgram`); an instruction of the app
  changed or removed (`txDiffOwnChanged`); the payer, a signer or the
  blockhash changed (`txDiffSigners`); the transaction past the packet
  limit (`txDiffTooLarge`); an answer that cannot be read
  (`txDiffUnreadable`). The status line and the build form draw it
  through one function (`failureText`, `lib/useTx.ts`). Three more
  things happen there: a wallet
  that neither signs nor declines (throws something that is not a
  decline, returns nothing the app can send, returns the bytes unsigned)
  is reported as `walletFailed` — a decline is read off the CAUSE of the
  adapter's error, not off its class name: the Mobile Wallet Adapter
  wraps "no wallet found", "session dropped" and the user's decline
  alike in `WalletSignTransactionError`. The app reads the decline by
  its CODE — the protocol's ERROR_NOT_SIGNED (−3) or a provider's 4001 —
  walking both the `.error` chain (the wallet-adapter convention) and
  the `.cause` chain (where the real Mobile Wallet Adapter 2.3.0 puts
  it), and does not count the word "closed": a dropped or closed session
  is a transport failure, not a decline, and reads "The wallet did not
  sign the transaction, so nothing was sent."; **the wallet signs
  first**: a transaction with signers of the app's own (the launch's
  mint) is asked to be SIGNED only wherever the wallet can do that — the
  Wallet Standard `signTransaction` path, a legacy adapter's
  `signTransaction`, the Mobile Wallet Adapter — and is handed to the
  wallet with every signature slot empty; the app's keys sign after the
  wallet, over the message it returned (its priority fee and its guards
  in it where it added them), and the app sends. Always: ed25519 is
  deterministic, so a slot a wallet filled or garbled is rewritten with
  the right bytes. Phantom's developer documentation asks for this order
  ("for multiple signers, have Phantom sign first"). A launch handed
  over without a signature is one Phantom adds its priority fee to
  (measured with a real Phantom on mainnet: handed over that way, the
  launch came back changed), which is why the check below accepts one.
  Only a
  wallet that cannot sign without sending (`signAndSendTransaction`
  alone, an adapter with `sendTransaction` alone) is still handed the
  launch with the mint's signature in it: it broadcasts the bytes
  itself, the app never holds them, and there the launch is protected
  only by the wallet not appending to an already-signed transaction
  (Phantom's documented rule skips transactions with existing
  signatures; undocumented for Lighthouse). The wallet's answer is also
  refused when the signed transaction is over the 1,232-byte packet; and
  a landed failure is attributed by the SIGNED message's numbering
  (`signedPrograms`; on the broadcast route by the landed transaction,
  `programOfLandedInstruction` — believed only when the answer carries
  the signature asked for), so a Lighthouse assertion that fails on
  chain reads as the wallet's own guard (`txWalletGuardFailed`: "Your
  wallet's own safety check stopped this transaction after it was sent
  …"), not as Meteora's "code 6001". The check runs where the app
  receives signed bytes — the Wallet Standard `solana:signTransaction`
  path (taken with Jito on) and a legacy adapter's `signTransaction`
  (the Mobile Wallet Adapter on Android, always); on the preferred
  `solana:signAndSendTransaction` path the wallet broadcasts itself and
  hands back only a signature, which nothing can compare before the
  send. The check accepts two additions and one replacement, and nothing
  else. One is
  Phantom's documented guard — Lighthouse assertion instructions
  (program `L2TExMF…`, variant index 2 and above; its memory writes, 0
  and 1, are refused) appended at signing, "the transaction onchain will
  be different from what you originally submitted" (docs.phantom.com);
  no Lighthouse call may be signed by anyone but the payer; a guard can
  only make the transaction fail, never move or sign anything. The other
  is ONE priority fee of the wallet's own — a single
  `SetComputeUnitPrice`, where the app set none (it never does): Phantom
  adds one to a transaction it is handed without a signature
  (docs.phantom.com, "Solana priority fees"; on the trades it was seen
  on, sent by Phantom for this app on mainnet, it stood behind the app's
  compute-unit limit, at 2,500,000 micro-lamports a unit, the limit
  untouched). It is accepted up to 0.01 SOL for the whole transaction
  (`MAX_WALLET_PRIORITY_FEE_LAMPORTS`: the price times the limit the
  transaction carries, rounded up as the chain does); above that, a
  second price, a second limit, a limit below the app's measured
  consumption, or any other change to the compute budget — a heap frame,
  a loaded-data limit — is refused. The replacement is the compute-unit
  limit: a wallet may put its own in the place of the app's, when it is
  not below what the app's simulation consumed and not above the
  network's 1,400,000. Solflare does (1.5 times what its own simulation
  used) and the OKX extension (4 times) — seen on mainnet, on trades of
  this app. With the additions taken out, every instruction of ours —
  the limit as the app set it or as the wallet replaced it — must be in
  place and unchanged, in its order, under the same payer and blockhash,
  with no signer added. A wallet holds the key and
  needs no such trick, so this is a guard against a bug or an extension
  in the wallet's place, not against the wallet.
- **A wallet that stays silent**: when the wallet has been asked and has
  not answered for 60 seconds (`WALLET_SILENT_AFTER_MS`), a line appears
  under "Confirm in your wallet…" — the sentence that names "Send through
  Jito" where the panel has that box and it is not ticked (the trade
  box, the swap), the one without it where that box is ticked and on
  the claim, the stars and the burn (`txWalletSilentJito`,
  `txWalletSilent`), and on the launch form its own, which names the
  reload as the last way and what it costs: the files are uploaded
  again (`launchWalletSilent`). The app goes on waiting; the line
  changes nothing in the transaction. Once a wallet that only signs has
  answered, the line reads "Sending…" until the app's own send is out.
  Seen: one wallet's Android app that took a trade it was to send itself
  and neither sent it nor answered.
- **One run at a time, and the build inside it**: a panel hands its
  builder to the run (`useTx`, `build`), so the reads a builder makes —
  a second or more on a slow endpoint — happen behind a guard and the
  "Building the transaction" status. A second click sends nothing, and a
  read that fails while building is reported as "could not be prepared …
  Nothing was sent" (`txBuildFailed`). While a transaction of a box is
  on its way, the buttons that would clear its status line — Buy and
  Sell, the swap's pairs and directions, the currency a star is paid in
  — are disabled. The notice at the top of the page reads a decline the
  way the send path does (`walletErrorKey`) and says nothing of a
  transaction the wallet did not sign or send: the panel that asked for
  it says so in its own sentence, and a notice still standing up there
  from an earlier answer is taken down (`walletNotice`).
- **The quote carries its inputs**: the button sends only when the pair,
  the side, the amount, the slippage and the pool on the screen are the
  ones the quote was computed for; the market is re-read right before
  the quote.

Proof: `tests/tx-plumbing.test.mts` (failover, the probe, the guard, the
send, the confirmation — against fakes; a read-only live section).

## Endpoints — `lib/rpc.ts`

No paid and no account-bound access anywhere. The app ships a built-in
list of endpoints that answer a browser without a key (PublicNode,
Pocket Network and Solana Vibe Station, all three over HTTP; the app
opens no WebSocket); the Solana Labs public node is not on it (403 to
any Origin but solana.com's).

What the three give is not the same (measured read-only), and the list
carries it — `maxAccounts`, `deepHistory`, `oneAtATime`:

- **PublicNode** takes ten accounts in one `getMultipleAccounts` and
  answers more with HTTP 403 and a JSON-RPC error; its transactions are
  whole; about a day and a half of history.
- **Pocket Network** takes a hundred, fifty on some of its nodes ("Too
  many inputs provided; max 50"); most of its transactions come without
  `innerInstructions`; hours of history.
- **Solana Vibe Station** takes two accounts in one request and one
  request a second (measured: started every 450 ms, four of ten were
  answered 429; every second, none); its transactions are whole; weeks
  of history. While its own ledger (some fourteen hours) holds anything
  for an address, a page of signatures comes from there alone and is cut
  where that ledger ends; for an address that ledger holds nothing of it
  answers from its long-term store. Asked on from a signature OLDER than
  that ledger it answered from that store and with a JSON-RPC error
  (-32020): that error refuses that one question — it does not rest the
  endpoint, as any other JSON-RPC error does — and its list is therefore
  walked from its own start (below).

What the app does with it (`lib/accounts.ts`, `rpcFetch`): a
`getMultipleAccounts` with more keys than the endpoint takes leaves as
several requests and comes back as ONE answer — every account in its
place, the lowest slot of the parts as its slot, and a part that fails
fails the read. The burn state's twelve accounts are two requests on
PublicNode. A read that would be more than five requests on an endpoint
is passed over there, unmarked (a page of a hundred goes to Pocket in
two); when nobody else answered, the endpoint that was passed over is
asked after all, in up to ten parts — ten requests of ten at once passed
on PublicNode. Vibe Station gets every request in its turn — the startup
probe's five questions, the parts of a split read, a read that only
fails over to it, a send: one after another, one second between two
starts (`oneAtATime`). PublicNode is not asked the token page's two side
reads — the largest holders, a wallet's token accounts (`noSideReads`):
measured, it answers them with a 403 and then the NEXT ordinary request
with a 429. A limit an endpoint SAYS in its refusal is learned for the
page. A 403 whose body is a JSON-RPC error refuses THAT request
(remembered per endpoint and method) and the endpoint stays; any other
403 blocks it for the page. A `getTransaction` that comes back with
`meta` and without `innerInstructions` is asked of the next endpoint
(remembered for five minutes); when none gives it whole, the trade list
counts it as not read. Where the others' history ends, the trade list
and the search for an old migration go on at the endpoint marked
`deepHistory` (`lib/trades.ts`, `lib/damm.ts`). Its list is walked from
ITS OWN start, never from a row another endpoint gave (a start older
than its ledger is an error there — `deepSignatures` has what it
answers): its recent ledger and ONE page of its long-term store, a
thousand rows, can be had. A pool nobody traded for a day shows its last
thousand transactions that way; behind a full page of the store the list
ends with the sentence below. Its transactions come at that endpoint's
pace (a page of twenty old trades takes about twenty seconds; one
refusal would rest the endpoint and leave the rest of the page unread).
A list that still ends before the pool's first minute says so
(`tradesHistoryEnds`, with the advice to set an own RPC where one can be
set), and the list is not read anew with every refresh of the pool. What
is NEW is asked for instead (`tradesSince`): every fifteen seconds the
transactions after the newest one seen — one request when there are none
— and their rows go on top. Where the endpoint does not hold the newest
one seen — a pool nobody traded for a day and a half — the pool is asked
once more without it, and what stands above that transaction in the
answer is new. A look keeps out of the way of a read of the list (the
first read, "Load more"), and a kept walk of the history endpoint's list
(five minutes) is made anew when it does not hold the row the list
stands at — a trade made since. A transaction that FAILED stands in a
pool's list and is never read: a page of nothing but failed ones does
not use up a reading (a reading takes three pages that hold something to
read and turns ten that hold nothing at the most), and for the look —
which asks for ten signatures to each transaction it reads — failed ones
make no gap until they fill the answer. A transaction that LANDED and
holds no trade is another matter: anyone can name a pool's address in a
transaction of his own, and whether such a one is a trade is known only
once it has been read. With no indexer that cannot be prevented, so the
page says what is true: "No recent trades found." stands only under a
list that was read to its end, and a reading that met no trade before
the end says "No trade among the last {n} transactions read. “Load more”
reads further back." (`tradesNoneRead`) above the button. A send
(`lib/tx.ts`) asks every usable endpoint itself, in the list's order,
until one takes the bytes: "nothing was sent" only when every endpoint
that was asked answered with a refusal — one that gave no answer may
hold the transaction, and the confirmation decides.

Every call goes through `rpcFetch`, which walks the list in health order
— a 429 rests an endpoint for ten seconds, a 5xx or a network error for
thirty, a 403 for the session. An endpoint that has answered on this
page and whose rest is over stands at its place in the list again; one
that fails again rests twice as long each time, five minutes at most,
and one good answer starts the count afresh; an endpoint that failed
without ever answering stays behind the ones that work. A request gives
up after twenty seconds through `timeoutSignal` — `AbortSignal.timeout`
where the browser has it, a timer where it has not (Safari 15 and old
WebViews). An endpoint that has answered NOTHING on this page is given
up on sooner — after five seconds, once another endpoint has answered on
it (`overtaken`): it rests as `down`, the request goes on to the next,
and its id is noted in the tab's sessionStorage for a minute, so that
the next page — every link is a full page load — does not wait for it
again (an id and a time, never an address; a note that reaches further
than a minute is not believed; the probe's kept result is dropped with
the note, so the next page probes afresh; nothing is noted under a
shared gateway path). An endpoint that has answered anything is slow,
not silent, and keeps the twenty seconds; and while no other endpoint
has answered, every endpoint keeps them: a slow line is slow for all of
them. The token page's two side reads are the exception
(`getTokenLargestAccounts`, `getTokenAccountsByOwner`): a free endpoint
refuses them while it serves everything else, so a refusal — 429, 403,
5xx or a JSON-RPC error — moves that request on and is remembered per
endpoint and method, and the endpoint stays in the list. A probe at
startup (`getHealth`, `getLatestBlockhash`, one `getMultipleAccounts`,
one `getSignaturesForAddress`, `getGenesisHash`) — an endpoint on
another chain is never used once the probe has said so (`wrongChain` and
`blocked` stand: no request's outcome writes over them — not an answer
that happened to come, not a failure whose rest would end and make the
endpoint usable again — in the failover read, in a question put to one
endpoint (`askEndpoint`) and in the second opinion alike, and another
chain's answer is not handed on. An endpoint not probed yet is asked
until its probe ends); "refuses this app" is read off the STATUS 403 or
a provider's "API key" refusal, not off the three digits anywhere in an
error ("behind by 1403 slots"); `getHealth` counts only as
`{"result":"ok"}` and "answers" means the blockhash call answered; the
throttled/down verdict is drawn from the four load-bearing calls alone,
so a `getHealth` that 429s while the reads answer does not rest a usable
endpoint; and a probe still in flight when the user changes the endpoint
does not store its result, nor does a page that is being left or a probe
in which an endpoint read `down` or `throttled`. The user field in the
footer is the floor: any https URL (plain http for `localhost` only),
stored in localStorage, "reset to the built-in list"; each refusal has
its own sentence (plain http to another host, and a URL with a user name
or a password in it, which a browser cannot call); the footer's table
shows an endpoint's scheme and host and "…" for the rest — never the
path or the query, where a provider's key lives — and names the reader's
and the build's endpoint in the page's language; the field under the
table starts empty and names a stored endpoint the same way (to change
the endpoint, the new address is pasted whole); if every free endpoint
vanishes the app still renders from Arweave and says what is missing.
`NEXT_PUBLIC_RPC_URL`, when set, is placed ahead of the list — and ships
to every visitor in the bundle, so never a keyed provider URL
(`scripts/upload-site.mjs` refuses one — any RPC URL with a path or a
query, the shape of every keyed provider). `getProgramAccounts` is
served by none of the built-in endpoints; no list depends on it (the
registry does that job).

**A price is one endpoint's word**. The price a quote is computed from,
the pool's `activationPoint` (the fee ramp's clock) and the config's
curve are read from the endpoint the app reads through, and so the
slippage floor the chain enforces (`minimum_amount_out`) is computed
from that one reading. A quote takes no second endpoint's reading, for a
measured reason: on mainnet the second built-in endpoint answered 8 of
100 consecutive reads from an earlier slot than its own read before — 9
slots back on average, 25 at most, ten seconds — and on a pool that
trades two honest readings that far apart disagree, so honest quotes
would be refused. What is accepted with it: an endpoint that misreports
a pool shows the trader a worse price, they accept it, and the floor
sits below the honest output by the whole lie (measured with two fake
chains: a 5% lie on the price puts the floor 10% below honest at "1%
slippage", a doubling 75%, an `activationPoint` misreported as "now"
8.9%). The endpoint is the reader's choice — the RPC field takes any
endpoint and gives it the first place. The config is read once per page
load (a read the chain did not answer is not remembered as "no config":
the next read asks again). One bound stays: the chain time is bounded
below by the browser's clock less a minute (`currentPointBounded`: a
time set back can lower the floor by at most a minute of the ramp; a
browser clock more than a minute AHEAD can only raise the floor, and
then only during the pool's first three minutes — the quote then shows a
lower fee than the chain charges, and the swap either fails on chain
with `ExceededSlippage` or, when the gap is inside the slippage chosen,
lands paying up to that much more fee than shown: measured — at 1%
slippage a clock an hour ahead fails, a clock 61 s ahead can show one
ramp step (0.455%) less than is charged and lands; at 10% slippage a
clock an hour ahead lands at the ramp's full 10% where 0.9% was shown;
the browser's clock is the trader's own, the bound is against a chain
time set BACK). The NIPPIN swap's `swapMarket` is one endpoint's word as
well (its 5% mark warning catches a lone lie about the pool, not one
that scales the recorded hour too — and in an hour with no recorded
minute it has nothing to compare the pool with: the box says so). Proof:
`tests/app-transactions.test.mts`, section 9, and the last block of
section 9 in `tests/app-security.test.mts` (hostile second copies are
served, every quote is made, the second endpoint is asked for nothing).

**The second opinion on a read** (`secondOpinionAccount`) has one
reader: the lookup table of a build that pins no hash (`lib/lookup.ts`).
There the message is compiled against the copy the app is served and the
runtime resolves its indices against the chain's frozen table, so a
permuted copy from the primary would redirect every table-resolved
account — the fee wallet among them — to another of the table's
addresses; with no content hash pinned in the build (the pin decides
alone — below), the second endpoint's copy must list the same addresses
in the same order (`AddressLookupTableAccount.deserialize`, then length
and every key — the fields the runtime resolves indices against; the
authority and the slot fields are not compared), or the session builds
without a table (the riders that no longer fit are dropped, and the
trade's status line names them; see "Transactions" above). A second
endpoint that cannot be reached, has no account to give, or answers
something that is not the account, means the one reading must suffice —
the confirmation's rule. The second read waits at most
`SECOND_OPINION_TIMEOUT_MS` (5 s; an honest answer measured 0.5–1.2 s)
and marks a second that did not answer or threw as `down` (a 429 from it
as `throttled`, 10 s; and a second so rested that answers again is `ok`
again).

**The lookup table is PINNED**: `NEXT_PUBLIC_LOOKUP_TABLE_HASH`, the
sha256 over the frozen table's addresses in order (printed by
`create-lookup-table.mjs --check` on the frozen table), decides alone —
a served copy that is not the table is refused whoever served it, and
the second endpoint is not asked for the table at all, so a hostile or
stale SECOND can neither veto the table nor strip the riders that need
it (measured: without the pin a second serving another copy left every
curve trade at 1,032 bytes with `record, reward, rewardAccount, touch`
dropped for size, "Bought." shown); with the pin empty, the two-copy
rule above applies. The hash is computed in JS (`@noble/hashes`):
`crypto.subtle` exists only in a secure context, not on a plain-http
origin that is not localhost (a gateway opened over http, an old
WebView). A wrong pin is the one thing the chain cannot catch for the
owner: `upload-site.mjs --check-env` refuses a pin that is not 64 hex
characters or not the hash of the table it reads back (the `--check`
line pasted whole with its hint, the table's address, a typo).

**A pasted RPC** takes the FIRST place (`allEndpoints`; after a failure
it rests and returns to it) and the built-in list's first becomes the
second: the witness of a result and, in a build without the pin, the
table's second copy. A built-in first that lies about a price is out of
the reader's quotes after a paste; as the witness it stays, and inside
the app nothing removes it but the next version's list.

**A shared origin.** Served as `https://<gateway>/<txid>/` the app
shares localStorage and wallet permissions with every other app on that
gateway: under such a path there is no RPC field at all (a pasted
endpoint is not kept; the Verify footer says why — and the four notices
that elsewhere send the reader to that field say there that none can be
set), and the language choice and the paid upload's pending record (a
throwaway key) are kept in memory only, never written to the shared
storage (`isSharedOrigin`). What IS still written there is what the
wallet's own code keeps (the second and the third read in the installed
packages, not run): the adapter's record of which wallet was picked
(`nippinWallet` — the adapter's own key, not a secret); the Solflare
SDK's record of which of its routes was used
(`solflarePreferredWalletAdapter`); and on Android the Mobile Wallet
Adapter's authorization — the account's address and the wallet's
session token, under
`SolanaMobileWalletAdapterDefaultAuthorizationCache`. The
wallet-adapter library adds that adapter by itself, and it names the
app to the wallet by its origin alone, which under a gateway path is
every app on that gateway. The notice says what is kept. The wallet
does not auto-connect, and the notice names the canonical entry
(`NEXT_PUBLIC_SITE_URL` — the ArNS name or a domain of your own).

**Inside another page's frame**. Any site could load the app in a frame
— trade box, star box and wallet button live — and lay a layer of its
own over it; a `<meta>` cannot carry `frame-ancestors`, and a gateway
sends no header of ours. So the app itself draws nothing in a frame
(`components/Providers.tsx`, `isFramed` in `lib/tabMemory.ts`): one
sentence and a link that opens the page's own address in the whole
window — no gate, no page, no wallet layer, no request to an endpoint
(seen in Chromium: the app in a frame on another site, with and without
a forged name, at the root and under a gateway path; the link clicked,
the whole window is the app and its gate stands). Not tested: a real
wallet's in-app browser — those open a page as the whole window.

## The curve, the pool, the swap — `lib/dbc.ts`, `lib/damm.ts`, `lib/nippinSwap.ts`, `lib/pumpswap.ts`, `lib/raydium.ts`

- **Launch** (`launchIxs`): the DBC pool under one of our two configs,
  no dev buy (the pool starts empty), immutable metadata, 100% of the
  liquidity locked for ever at graduation; the launch transaction claims
  its own creation fee into the vault and registers the token. Cost to
  the creator: the 0.05 SOL creation fee (Meteora keeps 10%, 90% is
  burned) plus about 0.025 SOL of rent. A wallet that holds less than
  that — the creation fee and the rent, 0.075 SOL — is told so before
  any file is uploaded (`txInsufficientFunds`; on the form's first click
  — a later click may follow a launch that landed and took the SOL). A
  launch tried again is the same launch (`lib/launchMemo.ts`): the form
  keeps what it has uploaded and the mint keys it has made for as long
  as it lives, so a second click on an unchanged form uploads nothing
  and signs with the same key — it creates the same token or nothing.
  Before a click uploads or builds anything, the form looks for the
  token of every key whose transaction left the app on this page — after
  an edit of the form too, and after a change of wallet — and shows it
  instead of sending; a look that fails is repeated, never taken for "no
  token". The token found is shown with a link to its transaction only
  where that transaction is certain: one transaction of the key alone
  could still land when its run ended, and its signature is known.
  Otherwise the card links no transaction. A reload would lose the keys,
  so the form's failures have sentences of their own: "Do not reload
  this page: press Launch again here. The same token address is used, so
  no second token can be created." While an earlier transaction of the
  form may still land — it was sent, is neither confirmed nor failed,
  and its blockhash is still valid — a click with another key uploads
  nothing and sends nothing: "Your earlier attempt may still go through,
  so nothing was sent now. Wait a moment, then press Launch again." That
  it can no longer land takes two endpoints, each past the transaction's
  last block and calling its blockhash no longer valid — the form asks
  them itself, also about an attempt that ended "expired", a verdict
  that rests on the blockhash alone — and the look for the token is then
  read at their slot or later (`earlierLaunches`, `lib/launchMemo.ts`;
  `launchReads`, `lib/dbc.ts`). Where fewer than two endpoints answer,
  the form says that this cannot be checked (`launchEarlierUnchecked`).
- **Trade on the curve**: the DBC swap with the app's 0.45% fee (on buys
  on top of the amount, on sells taken out of the proceeds; the fee
  wallet's token account *of the trade's currency* is Meteora's referral
  when it exists — the WSOL account on SOL trades, the USDC account on
  USDC trades; the app never makes a trader pay its rent, so without
  that account the trade carries no referral, and the USDC fee is
  skipped as well — checklist step 8a creates both accounts), the pool's
  partner-fee claim, the recording, the touch and — the first time — the
  registration as riders. Slippage 1, 2, 3, 5 or 10%, 1% the default,
  enforced on chain as `minimumAmountOut`. A pool is found by deriving
  its address from the mint and our two configs; no `getProgramAccounts`
  on the way to a page. **The last buy of a curve** has to be what is
  left, to the raw unit: the exact-in swap refuses anything more, and
  anything less leaves a new remainder. A buy refused as too large
  therefore comes back with that amount — "Too large for the curve — at
  most 0.857719477 SOL can still be bought before graduation." — and a
  button that puts it into the field digit for digit (`largestBuy`: a
  bisection over the SDK's arithmetic on the pool as it was read, some
  thirty steps, no request). When another buy takes the room between the
  quote and the landing, the chain refuses with code 6033, which reads
  the same sentence without the figure.
- **After graduation**: the DAMM v2 pool the migration created (derived
  address), traded through the cp-amm SDK with the pool re-read for the
  quote; our locked position's LP-fee claim rides along — every
  claimer-owned position **the migration transaction created**: the one
  transaction in the DAMM pool's history that carries a successful
  `migration_damm_v2` of the DBC program with this pool as its `pool`
  account, found in the list of the address only the migration's
  instructions name — its metadata account, a PDA over the curve pool
  (`migrationAnchor`: one row or two on mainnet — the migration, and in
  most the `migration_damm_v2_create_metadata` before it or a failed
  transaction after it; the pool's own list is every trade of the pool,
  sixty requests for a busy one and nothing found past 20,000
  signatures) — among forty of its successful signatures, the ones
  NEAREST the pool's own creation read first. ("The oldest signature"
  could be anyone's: the address is derivable before graduation, and
  forty rows planted there while a token is still on its curve would be
  all that an oldest-first lookup reads. The pool itself says when it
  was created — its activation point, a second or a slot; measured on
  mainnet for three migrated pools: within a second of the migration's
  block time — and rows planted before the graduation lie minutes or
  days away and are read last. What is left: whoever lands forty
  transactions that name the address inside the migration's own second
  still stands in front of it — that takes being there when the token
  graduates — and so does whoever lands more rows in that list AFTER the
  migration than a lookup reads back through: twenty pages of a thousand
  at the usual endpoints, and one page of a thousand at the one that
  keeps history, which is all there is for a migration older than a day
  and a half. Playbook G2 records the position by hand.) Read once per
  pool per page load, BESIDE the page, a failed read not kept (the token
  page starts the lookup when it loads). A trade's build takes the
  registry's row — one row of the page, 88 bytes — and what the lookup
  has found by then; for a lookup still running it waits three seconds
  at most, once per pool, and goes on without it. Positions gifted later
  never reach the rider list — not only the registry's row (a position
  with more locked liquidity could displace that row). The same lookup
  records our position in the registry's row (`record_position`, an
  optional rider) whenever the row holds less permanently locked
  liquidity than ours — an empty row, or a stranger's position with a
  unit of locked dust recorded before ours (`positionBeatsRow`, the
  registry's own rule). A lookup that found nothing among fewer
  transactions than it may read (a young pool, an endpoint that has not
  caught up) is asked again after a minute, by the next trade's build,
  and so is one made while the endpoint that keeps history rested or
  gave no answer; one that read all forty, that endpoint's list among
  what it read, and found no migration is kept for the page load — the
  same forty requests would give the same answer. When the history is
  out of reach, `scripts/record-position.mjs` records the position by
  hand once (playbook G2). The creator claims their own locked
  position's fee from the token page.
- **The NIPPIN swap**: three pairs against the two pinned pools — pump's
  NIPPIN/WSOL (one hop, priced the way pump prices, exact-out buys with
  the maximum SOL named), Raydium's SOL/USDC (built by hand against the
  AMM v4 program), NIPPIN–USDC in two hops through the lookup table; the
  quote computed in the app from one account read, no quote service; the
  app's 0.45% on the SOL/USDC side; a warning when the pool's price is 5%
  off the hour's mark, and a note when the hour holds no recorded minute
  to compare with (`markUnrecorded` — the ordinary state of an hour in
  which nobody traded through the app) or its records could not be read
  (`swapMarkUnread`). Plainly a convenience, not a saving.
- **Stars**: about $10 of the buyer's own NIPPIN per star — priced at
  the lowest NIPPIN rate of the last hour, so more at the rate now when
  NIPPIN has risen within the hour — bought in NIPPIN, SOL (one hop) or
  USDC (two hops) — both swaps need the address table — and paid into
  the rewards pot by `star_token`.

**No fee line, no hint in any box**: every box shows what you get — the
amount, the minimum at your slippage, in the pool and swap boxes a
price-impact warning above 1% (the curve box has none: a bonding curve's
slope is the price) — and nothing about fees; the launch form says what
a launch takes out of the wallet and what of it reaches the burn —
"Launching costs about 0.075 SOL. 0.045 SOL of it goes to the NIPPIN
burn." (`launchTotalSol`, `launchBurnSol`, the figures from the
constants) — and a buy on the curve names the sum that leaves the wallet
(the token page, above). The launch's rent and the paid upload route are
on the terms page (`/terms`). The app fee of a NIPPIN swap is named
nowhere in the app, a star's only in the star box when the stars are
paid in NIPPIN (`starsCostFee`), and the small rents of single accounts
nowhere — they stand in the transaction the wallet shows before the
signature.

Proofs: `tests/swap.test.mts` (130 checks against captured mainnet
accounts, near slot 465,752,591: quotes, fees, minimums, sizes with and
without the table), `tests/raydium.test.mts` (37 with its live section,
32 when the node does not answer and the section is left out: the
hand-built leg against the program's own log), `tests/stress2-curve.mjs`
and `stress3-validation.mjs` (the config's curve against the SDK).

## The burn panel — `lib/burn.ts`, `lib/burnStatus.ts`, `components/BurnPanel.tsx`

The app mirrors the program's arithmetic (the floor against the hour,
the allowance, the two-state clock, the stars) to show the current
discount, "max now" (the USDC side through the hour's reference mark, as
the program converts the spend), the floor for the amount typed and
whether the button is open — and sends `crank_burn_quoted` / `_usdc`
with the caller's `max_delivery` (a slippage of 1–5%). What the panel
shows is a floor at the clock's current discount; the program's amount
is the formula at its own discount (`docs/program.md`) — lower by the
seconds the clock runs on until the send, higher when another burn lands
first (the clock resets), a dumped reading raises the hour's mark or the
hour's best slot ages out; the cap is what bounds that, and the panel
always sets one. Two counters: SOL and USDC are never added. Net figures
only; the terms name the pools' fees. Proofs: `tests/stress6-burn.mts`
(the mirror against the program's emitted tables, the builders' account
lists, the decoders), `tests/differential.mts` (3,002 random cases:
1,501 fixed, 1,501 from a seed drawn at each run).

## Upload — `lib/arweave.ts`, `lib/metadata.ts`, `lib/image.ts`, `lib/gateways.ts`

- **Free with a paid fallback.** Image and JSON go to Arweave through
  Turbo's free route — a fresh throwaway key per upload, signed data
  items under ~100 KiB, nothing charged (measured; the unsigned route
  charges every upload). The free route has a lifetime allowance per
  network (10 MiB per IP): when it answers 402, the creator's wallet
  pays a few cents — the app builds the memo transfer to the service's
  wallet itself, the wallet signs it, the record (the throwaway key, the
  transaction id, the amount, the time) is saved before the broadcast,
  and every retry resumes that payment: one payment per launch however
  often the user clicks; a record the chain has never seen is forgotten
  after ten minutes. A refusal *after* the payment never asks the wallet
  again in the same attempt: the reader sees "The payment was made
  (transaction …), and the service still refuses the upload. Nothing
  more was charged.", the next attempt within ten minutes uses the same
  payment, and only a credit that was already used for an upload, or one
  older than ten minutes, is paid afresh — once. A launch that fails or
  is declined AFTER a paid upload says what the wallet paid for the
  files and that a new attempt from this page does not pay for them
  again (`paidThenFailed`, the sum of the credited transfers this form
  signed); a transfer the preflight refuses because the wallet lacks the
  SOL leaves no record (`txInsufficientFunds`); a paid upload that
  cannot be STARTED — the service does not answer as expected before any
  payment — has a sentence of its own, "…Nothing was paid."
  (`arweavePaidNotStarted`); a transfer the wallet does not sign is the
  wallet's and is said so: a decline, read the way every send reads one
  (`isRejection`), is "The payment was declined in the wallet…"
  (`arweavePaidDeclined`), anything else "The wallet did not sign the
  payment, so nothing was paid…" (`arweavePaidNotSigned`). Proof:
  `tests/arweave-paid.test.mts` (61 checks against a fake service) and
  `tests/app-money.test.mts`; the live proof is
  `scripts/arweave-paid-probe.mjs`.
- **The body goes out whole** (`withWholeBodies`): the upload library
  hands `fetch` the signed data item as a stream and decides by the
  browser's name whether that can be sent — a user agent with "Safari"
  and without "Chrome" gets a Blob. WebKit cannot send a stream as a
  request body, and the browsers built into wallet apps on an iPhone are
  WebKit under the wallet's own name: they were handed the stream and
  the upload failed with "ReadableStream uploading is not supported"
  (measured on a real iPhone in three wallets' browsers; a fourth, whose
  browser names Safari, uploaded). The app does not ask for the name:
  while an upload runs, a request body that is a stream is read to its
  end and sent as a Blob, in every browser; the bytes are the ones the
  library signed. Proof: `tests/app-money.test.mts`, section 8 — the
  real library against a `fetch` that refuses a stream in WebKit's
  words fails alone and passes through the app.
- **The id is the app's own figure** (`watchSigning`): an upload is a
  data item signed in the browser by the throwaway key, and its id is
  the SHA-256 of that signature. The app hashes every signature the key
  makes during one upload and takes the service's answer only when its
  id is one of them; anything else is refused (`arweaveWrongId` → "The
  upload service answered with an address that is not the address of the
  uploaded file. Nothing was launched."). The bytes sent are the
  library's own, untouched. Proof against the library itself, its
  requests answered locally: `tests/app-money.test.mts`, section 8.
- **Gateways.** The URI inside the token points at arweave.net (the
  longest-lived gateway; it catches up within the hour);
  turbo-gateway.com serves immediately and is used for the first
  minutes. Both answer `/<id>` with a redirect to a sandbox host of
  their own, `<the id's 32 bytes in base32>.<gateway>/<id>` (seen in a
  browser; ar.io documents it for its gateways). The app refuses
  redirects when it reads a document or a picture, so it builds that
  address itself (`sandboxUrl`, `lib/gateways.ts`) and asks there first,
  the plain address after it — a document and a picture alike, gateway
  after gateway until one serves the id (`fetchTokenMeta`,
  `fetchImage`). The first address that ANSWERS ends the walk, for both:
  the id names the bytes, so a body that is no picture, a document that
  is no JSON, or one past its limit is the same at every gateway and is
  not read at each — a document that an address answered and that is
  none is kept as "none" for the page load (a gateway's 202, "not here
  yet", is no answer: the next address is asked). A gateway that gave no
  answer in TIME — eight seconds for a document, fifteen for a picture —
  stands at the back of the line for a minute, for documents and
  pictures alike: the next ones ask the other gateways first (kept in
  the page's memory: a page loaded afresh learns it anew). To the back
  only: it is still asked when the others have nothing; and since a
  gateway also holds a request open for an id that nobody serves, such
  an id puts every gateway back and the order among them is what it was.
  `img-src` names no gateway: a token's picture is read with `fetch`
  (under `connect-src`) and drawn from a `blob:` address
  (`components/TokenImage.tsx`).
- **The document** (`buildMetaJson`): three layers of one JSON — the
  Metaplex standard, the pump.fun convention (`website`, `twitter`,
  `telegram`, `createdOn`, `showName`), and ours under `nippin`
  (version, category, tags, language, banner, links). The language is
  not asked for: it is read off the texts (`languageOf`) — Chinese when
  the description carries a Han character, English otherwise, an empty
  description leaving the name to decide — and the preview shows it
  beside the category. Previewed byte for
  byte before the signature, built by the same function the upload
  calls. Names and symbols are counted in bytes (Metaplex: 32 and 10; a
  CJK character is three), text fields in characters; invisible
  characters are stripped (among them the direction mark U+061C, the
  variation selectors but for the emoji selector behind a pictograph,
  two characters whose glyph is blank — the null notehead U+1D159, the
  Khitan filler U+16FE4 — and more than four accents on one letter);
  links must be https, no credentials, no internal hosts. A Telegram
  INVITE link is kept as it is — `t.me/+<code>`, or the older
  `t.me/joinchat/<code>` (without the "+", `t.me/<code>` is a username
  somebody else can register later, written into the token's document
  for good).
- **Reading it back** (`parseMeta`, `documentSources`): the description
  keeps its line breaks (the page shows it `pre-wrap`) — fifty lines of
  them, on writing and on reading alike: a break past the fiftieth reads
  as a space (`MAX_TEXT_LINES`; two thousand characters written as a
  thousand lines of one letter would stand that tall above the trade
  box) — and the page shows it in a box of its own: as high as its text
  up to half the window, then it scrolls inside (two thousand of the
  widest glyphs stand many windows tall). A token's document is fetched
  only from content-addressed stores — an Arweave id through our
  gateways, an IPFS id through public IPFS gateways (ipfs.io by its
  path; dweb.link and w3s.link, which answer a path with a redirect,
  under the id's own host — `ipfsSubdomainUrl`, not measured against
  them, their paths kept last; plain path segments after the CID only:
  `..` walks out of `/ipfs/` to any path of the gateway, and
  `/ipns/<name>` would be a mutable target); any other host is not
  fetched, and the page shows nothing in its place. Reads are capped
  (twice the upload ceiling), with no credentials, no referrer, no
  redirects; site-wide `referrer: no-referrer`. An image is read the
  same way and no address a document names goes into an `<img>` as it is
  (`components/TokenImage.tsx`, `fetchImage`): at most 400 KiB — four of
  the app's own uploads — and at most 4,096 pixels a side, measured
  before the picture is drawn; one that fails either bound is absent. A
  picture is drawn as it is up to 1,200 pixels a side — the app's own
  widest upload, the banner; a larger one is drawn from a still copy
  brought down to that on its longer side (`MAX_DRAWN_SIDE`; decoded,
  4,096 × 4,096 pixels hold 64 MiB for as long as the picture is on the
  page, and a list shows fifty). The copies of a page are made one after
  another, and where the browser can it decodes and scales away from the
  page's own thread and picture cache (`createImageBitmap`), so the
  large picture is held only while it is scaled — measured with ten
  pictures of 4,096 × 4,096 on a list: 373 MiB at the most where the
  list without them takes 215. A picture within the bound is drawn with
  its frames: an animated one runs. The picture's kind is read from its
  first bytes and must be one of the four the app itself takes for an
  upload — PNG, JPEG, WebP, GIF: an SVG is a drawing the browser
  computes, and one of 1,239 bytes took a tab to 4.5 GB; and the header
  is not asked, because the gateway sent the same real picture as
  `image/png` and, a second later, as `application/octet-stream`. Images
  are shrunk in the browser to 512 × 512 WebP under 80 KB (banners 1,200
  px). Proofs: `tests/stress7-metadata.mts`, `tests/stress5-names.mts`,
  `tests/stress4-image.mjs`, `tests/stress1-inputs.mts`.

## The lookup table — `lib/lookup.ts`

One table, created at launch and **frozen**
(`scripts/create-lookup-table.mjs`, `--freeze`): the programs, the
mints, the PDAs, the registry's indexes and the pages of the first ten
chunks of each config, the DBC pool authority, both swap pools'
accounts, the fee wallet with its USDC and WSOL accounts, the rewards
pot and the instructions sysvar (`reward_trade` names both on every
trade), pump's fee recipients of both kinds, protocol and buyback (the
second eight: every pump trade names one of each) — 125 addresses. Part
of the launch, not a convenience: a curve trade with every rider is
1,321 bytes without it, over the limit, and the registration would be
dropped. Its address is `NEXT_PUBLIC_LOOKUP_TABLE`; the app reads it
once per page load — checks it against `NEXT_PUBLIC_LOOKUP_TABLE_HASH`,
the sha256 over its addresses pinned at build time (a copy that is not
the frozen table is refused whoever served it, no second endpoint
asked); with the hash empty, from the second endpoint too: the two
copies must list the same addresses in the same order, or the session
builds without a table (see Endpoints) — and builds without it when it
cannot be read (the two-hop routes and the stars paid in SOL or USDC
then say so, and ask again on every refresh). Nothing per token: a
pool's own accounts cannot be known in advance.

## Wallets — `components/Providers.tsx`

Three adapters, Phantom, Solflare and Coinbase, directly (not the
`-wallets` bundle) — the Coinbase extension offers Solana only through a
provider of its own and registers with no standard; the Wallet Standard
for everything else that registers itself. On a phone or a tablet the
wallet window carries one sentence of the app's own under its list —
"Your wallet is not listed? Open this page in the browser of your wallet
app." (`walletNotListed`, in the page's language): in a phone's browser
only the wallets that answer there have an entry, and every other wallet
is reached in its own app's browser. A wallet picked from the window
that cannot answer in this browser is said at once ("No wallet found in
this browser. …"), and the button goes back to "Connect Wallet": the
window stays in reach without a reload. The notice goes when a wallet
has connected.
No auto-connect on a shared origin. The wallet decides where to
broadcast.

## Verify — `components/Verify.tsx`, `scripts/upload-site.mjs`

The footer's Verify line shows the source hash compiled into the build
(`NEXT_PUBLIC_BUILD_HASH`, the SHA-256 over `app/`, `components/`,
`lib/`, `public/` (the fonts and the logo) and the four project files,
which `node scripts/upload-site.mjs --hash` recomputes), the vault's
SOL and USDC balances, the registry root and the burn's state (open, or
closed and why) — the line the playbook's ritual reads. The export
carries `SHA256SUMS`, and the upload sends it with the files it names:
it is served at `…/<txId>/SHA256SUMS` — and it is **reproducible byte
for byte**: Next's build id is the first 21 characters of the source
hash (`next.config.mjs`, `generateBuildId`) instead of a random string
per build, so whoever has the source, the lock
(`npx -y npm@10.9.9 ci --ignore-scripts`) and the build's
`NEXT_PUBLIC_*` values rebuilds the same files and the same
`out/SHA256SUMS` (two builds give the same files). The footer's source
hash tells which source a build came from; `SHA256SUMS` binds the files
a gateway serves, for anyone who downloads them.

**A path the app has no page at** (`lib/lostPath.ts`): every page sits
at the app's root and asks for its scripts next to itself, so the
fallback page a gateway serves for `/catalog/`, `/token/<mint>` or
`/a/b` can load none of them. A few inline lines in every page's head
(the CSP allows them) send such a page where it belongs — `catalog/` to
`catalog`, `token/<mint>` to `token?mint=<mint>`, anything else one
level up — and only when EVERY script of the page failed to load, which
is the mark of a wrong base and not of a dropped connection; a copy
hosted under a folder of its own is left alone. The query and the
fragment go along. What lies below the root is read without its leading
slashes and backslashes: for `//other.example/a/b` the target would be
`//other.example/a`, which `location.replace` reads as another site
(seen in Chromium: five such paths end on the app's own address, at the
root and under a gateway path, and the other site is asked for nothing).
What a path without a page shows once it has found its way is the app's
own page (`app/not-found.tsx`): one sentence and the way back, in the
reader's language. A script counts as failed in two ways. A file that
did not load — an error status — is an error at its element. A file that
came back as a PAGE with status 200 loads, is run, and fails on its
first character: nothing at the element, an error at the window that
names the file. Two of the three gateways the app names answer that way.
Measured, read-only, with three other sites whose manifests name a
fallback (one of them its own `404.html`, as this app does): `ar-io.dev`
and `turbo-gateway.com` answer EVERY path the manifest does not know — a
page, a script, a style sheet, under the site's name and under its id —
with the fallback page, status 200, type `text/html`, no `nosniff` (one
of the three sites was answered "Not found", status 404, under its name
on `turbo-gateway.com`). `arweave.net` does neither: a path of one
segment (`/catalog/`) gets the site's INDEX page with status 200, and
anything deeper gets the gateway's own page, "404 - Page cannot be
found.", status 404 — there `/catalog/` finds its way (the index page
carries the guard, and its scripts under `/catalog/_next/` are 404s) and
`/token/<mint>` shows the gateway's page, which nothing in the app can
change. None of the three sends a frame header. The guard marks a script
either way, and goes when EVERY script element of the page is marked: an
error named after any other file counts for nothing, a file that throws
many times is one file, and a page where a page can be is never sent
anywhere. Seen in Chromium against the export, with servers that answer
in each of those ways — status 404, status 200, status 200 with
`nosniff`, and as `arweave.net` does: the lost paths arrive, at the root
and under a gateway path (at status 200 twenty times of twenty), and a
copy under a folder of its own stays where it is. Seen at `nippin.ar.io`
as well: `/catalog/` arrives at the catalog. (The guard's lines stand
after the script elements of the page's head — fourteen to seventeen of
them, by the page — where the build puts them; a file that failed before
those lines were read would not be counted. That happened in none of the
runs.)
