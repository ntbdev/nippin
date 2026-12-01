// The unit tests of `nippin-burn`: a child module of the crate root, so `super::*` sees everything
// lib.rs sees, private items included. The SBF build (`cargo-build-sbf`) never compiles this file.

use super::*;

/// The pump AMM pool as read from mainnet (slot 465,337,601): the pool's WSOL vault, its NIPPIN
/// vault, and the whole 301-byte pool account.
const RQ_VAULT: u64 = 59_271_158_948;
const RB: u64 = 300_045_204_605_345;
const VIRTUAL: i128 = -594_598;
/// The effective quote reserve, as the program prices it.
const RQ: u64 = (RQ_VAULT as i128 + VIRTUAL) as u64;
const POOL_BYTES: [u8; 301] = [
    0xf1, 0x9a, 0x6d, 0x04, 0x11, 0xb1, 0x6d, 0xbc, 0xff, 0x00, 0x00, 0x02, 0xe8, 0x17, 0x43, 0xbf,
    0x1f, 0x48, 0x23, 0xe0, 0x57, 0x5c, 0x9b, 0xfc, 0x70, 0x61, 0xb1, 0xb4, 0x50, 0xc1, 0x51, 0x75,
    0x3d, 0x5c, 0x0f, 0x2d, 0xf4, 0x30, 0x21, 0x0a, 0xbf, 0xdf, 0x29, 0x72, 0x9d, 0x4c, 0xa1, 0x5c,
    0x06, 0x31, 0x72, 0x56, 0x11, 0x97, 0xf5, 0x12, 0xbc, 0xa4, 0xb9, 0x1a, 0x67, 0xf9, 0x81, 0xfe,
    0xbf, 0xb8, 0x6b, 0x5c, 0xc2, 0xc4, 0xe4, 0x36, 0x5d, 0xc0, 0xbf, 0x06, 0x9b, 0x88, 0x57, 0xfe,
    0xab, 0x81, 0x84, 0xfb, 0x68, 0x7f, 0x63, 0x46, 0x18, 0xc0, 0x35, 0xda, 0xc4, 0x39, 0xdc, 0x1a,
    0xeb, 0x3b, 0x55, 0x98, 0xa0, 0xf0, 0x00, 0x00, 0x00, 0x00, 0x01, 0xfc, 0x3b, 0xa9, 0x06, 0x9a,
    0xc6, 0xe1, 0xab, 0xc4, 0xd9, 0x6a, 0xa4, 0x75, 0x7f, 0x40, 0x8d, 0x0e, 0x92, 0x11, 0x9a, 0x20,
    0x61, 0xe3, 0x46, 0x4f, 0x5d, 0x4c, 0x22, 0x17, 0x10, 0xf6, 0x9f, 0x89, 0xbb, 0x32, 0x7e, 0xdf,
    0x1c, 0xad, 0x15, 0x0b, 0x06, 0xf7, 0xea, 0x23, 0xfa, 0x7c, 0x70, 0xc1, 0xd0, 0xb1, 0xa9, 0x70,
    0x2b, 0x0d, 0xd4, 0x5b, 0x39, 0x44, 0x0d, 0xc5, 0x1f, 0x2d, 0xe8, 0x77, 0xeb, 0x9c, 0x21, 0x89,
    0xac, 0xd5, 0x8c, 0x44, 0xaf, 0xc0, 0x78, 0x79, 0xce, 0xee, 0x95, 0xec, 0x89, 0x68, 0x1a, 0x2c,
    0xe8, 0x65, 0x6d, 0x92, 0xaa, 0x9a, 0xd4, 0xc0, 0x06, 0x49, 0x53, 0x4c, 0x67, 0x6c, 0x59, 0xd0,
    0x03, 0x00, 0x00, 0x1f, 0x27, 0x0a, 0x35, 0x45, 0xc6, 0xa0, 0xff, 0x4c, 0xa5, 0x6f, 0x37, 0x03,
    0x45, 0x04, 0xea, 0x25, 0x29, 0xad, 0x7b, 0x66, 0x7f, 0xee, 0x82, 0xc4, 0x07, 0x9d, 0x2b, 0x21,
    0xef, 0xe8, 0x67, 0x00, 0x00, 0x5a, 0xed, 0xf6, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    0xff, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xa6, 0x12, 0x09, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
];
const POOL_QUOTE_VAULT: Pubkey = pubkey!("957tf248a8FvRhMxgC4dpbugQ3SufCFXyXaUHzbuuKz2");

fn floor(spend: u64, bps: u64) -> u64 {
    floor_from_reserves(spend, RQ, RB, bps).unwrap()
}

// --- The pump reading ---------------------------------------------------

#[test]
fn the_live_pool_bytes_are_read_as_pump_reads_them() {
    let v = pump_virtual_quote(&PUMP_AMM_PROGRAM, &POOL_BYTES, &POOL_QUOTE_VAULT).unwrap();
    assert_eq!(v, VIRTUAL, "virtual_quote_reserves at offset 245");
    assert_eq!(effective_quote_reserve(RQ_VAULT, v).unwrap(), RQ);
    // and the derived quote vault is the one the pool names
    assert_eq!(
        associated_token_address(&PUMP_POOL, &WSOL_MINT, &WSOL_TOKEN_PROGRAM),
        POOL_QUOTE_VAULT
    );
    assert_eq!(
        associated_token_address(&PUMP_POOL, &NIPPIN_MINT, &NIPPIN_TOKEN_PROGRAM),
        pubkey!("AGeQwd3JDaRs6yr7L8DQc4eNt8ixpBYYE7uMkizJtYAT")
    );
}

#[test]
fn anything_that_is_not_the_pump_pool_is_refused() {
    // wrong owner
    assert!(pump_virtual_quote(&DBC_PROGRAM, &POOL_BYTES, &POOL_QUOTE_VAULT).is_err());
    // too short for the field
    assert!(pump_virtual_quote(&PUMP_AMM_PROGRAM, &POOL_BYTES[..260], &POOL_QUOTE_VAULT).is_err());
    assert!(pump_virtual_quote(&PUMP_AMM_PROGRAM, &POOL_BYTES[..261], &POOL_QUOTE_VAULT).is_ok(),
        "exactly long enough is long enough — pump may append fields later");
    // wrong discriminator
    let mut d = POOL_BYTES;
    d[0] ^= 1;
    assert!(pump_virtual_quote(&PUMP_AMM_PROGRAM, &d, &POOL_QUOTE_VAULT).is_err());
    // the pool names another quote vault than the one we derived
    assert!(pump_virtual_quote(&PUMP_AMM_PROGRAM, &POOL_BYTES, &PUMP_POOL).is_err());
}

#[test]
fn a_virtual_correction_above_two_percent_pauses_pricing() {
    let two_percent = (RQ_VAULT / 50) as i128;
    assert!(effective_quote_reserve(RQ_VAULT, two_percent).is_ok());
    assert!(effective_quote_reserve(RQ_VAULT, -two_percent).is_ok());
    assert!(effective_quote_reserve(RQ_VAULT, two_percent + 1).is_err());
    assert!(effective_quote_reserve(RQ_VAULT, -two_percent - 1).is_err());
    assert!(effective_quote_reserve(RQ_VAULT, i128::MIN).is_err());
    assert!(effective_quote_reserve(RQ_VAULT, i128::MAX).is_err());
    assert_eq!(effective_quote_reserve(RQ_VAULT, 0).unwrap(), RQ_VAULT);
    // the measured correction is about 0.001% of the vault — far inside
    assert!(VIRTUAL.unsigned_abs() * 10_000 < RQ_VAULT as u128);
}

// --- The floor -----------------------------------------------------------

#[test]
fn matches_constant_product() {
    let num = (RB as u128) * 1_000_000_000u128;
    let den = RQ as u128 + 1_000_000_000u128;
    let expected = (num + den - 1) / den;
    assert_eq!(floor(1_000_000_000, 0) as u128, expected);
    assert!(expected > num / den, "the reserves chosen must not divide evenly");
}

#[test]
fn the_discount_ramps_one_percent_a_minute_to_five_then_slowly_to_fifty() {
    assert_eq!(ramp_discount_bps(0), 0, "right after a burn there is no discount");
    assert_eq!(ramp_discount_bps(-5), 0);
    assert_eq!(ramp_discount_bps(60), 100, "one minute, one per cent");
    assert_eq!(ramp_discount_bps(120), 200, "two minutes: two per cent");
    assert_eq!(ramp_discount_bps(300), 500, "five minutes, five per cent");
    assert_eq!(ramp_discount_bps(360), 515, "then 0.15% a minute");
    assert_eq!(ramp_discount_bps(300 + 3_600), 500 + 900, "an hour later: 14%");
    assert_eq!(ramp_discount_bps(RAMP_FULL_SECONDS), RAMP_MAX_BPS, "full after five hours and five minutes");
    assert_eq!(ramp_discount_bps(RAMP_FULL_SECONDS + 86_400), RAMP_MAX_BPS, "and never more");
    assert_eq!(RAMP_FULL_SECONDS, RAMP_FAST_SECONDS + ((RAMP_MAX_BPS - RAMP_FAST_TOP_BPS) * 60 / RAMP_SLOW_BPS_PER_MINUTE) as i64);
    // monotone, and never above half: floor_from_reserves refuses only a FULL discount
    let mut last = 0;
    for e in (0..RAMP_FULL_SECONDS + 600).step_by(7) {
        let d = ramp_discount_bps(e);
        assert!(d >= last && d <= RAMP_MAX_BPS);
        last = d;
    }
    assert!(floor_from_reserves(MIN_BURN_LAMPORTS, RQ, RB, RAMP_MAX_BPS).is_ok());
}

/// Why the ramp: whoever has to BUY the NIPPIN first pays pump's 1.25%, the app's 0.45% and the
/// thin pool's impact. On the whole allowance he loses at 1% and earns from 2% on; a holder
/// earns from the first minute.
#[test]
fn after_two_minutes_a_buyer_earns_and_a_holder_earns_from_the_first_minute() {
    let spend = allowance_of(RQ); // the most one hour pays
    let cost_of_buying = |owed: u64| -> u128 {
        // buying `owed` NIPPIN on the pool at 1.25% quote-side fee: x_in such that k/(Q +
        // x(1-f)) = B - owed  ->  x = (k/(B-owed) - Q)/(1-f)
        let k = RQ as u128 * RB as u128;
        let q_after = k.div_ceil((RB - owed) as u128);
        let x_eff = q_after - RQ as u128;
        x_eff * 10_000 / (10_000 - 125)
    };
    let app_fee = |bps: u128| spend as u128 * bps / 10_000;
    let worth = floor(spend, 0);
    let at_one = floor(spend, ramp_discount_bps(60));
    assert!(cost_of_buying(at_one) + app_fee(45) > spend as u128, "at 1% a buyer loses (with the app fee of 0.45%)");
    let at_two = floor(spend, ramp_discount_bps(120));
    assert!(cost_of_buying(at_two) + app_fee(45) < spend as u128, "at 2% a buyer earns");
    let at_five = floor(spend, ramp_discount_bps(300));
    assert!(cost_of_buying(at_five) + app_fee(45) < spend as u128, "at 5% a buyer earns");
    assert!(at_one < worth, "a holder earns from the first minute");
    assert_eq!(floor(spend, ramp_discount_bps(0)), worth, "right after a burn nobody earns");
}

/// A Stats whose vault holds one minimum burn in SOL (the flag a claim writes).
fn funded_stats() -> Stats {
    let mut st = Stats::default();
    set_vault_funded(&mut st, &WSOL_MINT, MIN_BURN_LAMPORTS);
    st
}

/// What the app does on every trade: record, then touch the clock.
fn trade(h: &mut PriceHistory, st: &mut Stats, t: i64) {
    record_sample(h, t, RQ, RB).unwrap();
    ramp_touch(st, h, t);
}

/// What the burn handler does around `price_burn_ramped`: the flag of the paying currency
/// before (the balance was verified), the flag after the payout and the touch that may start
/// the clock again.
fn burn(h: &mut PriceHistory, st: &mut Stats, t: i64, spend: u64, left_after: u64) -> Result<RampedQuote> {
    set_vault_funded(st, &WSOL_MINT, spend.max(MIN_BURN_LAMPORTS));
    let q = price_burn_ramped(h, st, t, RQ, RB, spend)?;
    set_vault_funded(st, &WSOL_MINT, left_after);
    ramp_touch(st, h, t);
    Ok(q)
}

#[test]
fn the_clock_opens_at_the_first_touch_that_finds_a_burn_possible_and_shows_only_while_one_is() {
    let h = honest_hour(NOW);
    // covered hour, allowance open (no base yet), vault EMPTY: closed
    let mut st = Stats::default();
    assert_eq!(ramp_touch(&mut st, &h, NOW), 0);
    assert_eq!(st.ramp_open_since, 0, "an empty vault: the clock is closed");
    // the vault filled: the first touch starts the clock without showing anything
    set_vault_funded(&mut st, &WSOL_MINT, MIN_BURN_LAMPORTS);
    assert_eq!(ramp_touch(&mut st, &h, NOW), 0, "the first touch starts the clock");
    assert_eq!(st.ramp_open_since, NOW);
    // half an hour on, still covered: the clock shows the time since it started
    assert_eq!(ramp_touch(&mut st, &h, NOW + 1_800), 1_800);
    assert_eq!(ramp_discount_bps(1_800), 500 + 15 * 25, "half an hour: 8.75%");
    // the hour lapses: 30 minutes after the newest sample only 30 remain, a minute later 29.
    // The two-state clock finds the burn closed at the next touch and drops it.
    let lapse = (bucket_of(NOW).0 + 31) * BUCKET_SECONDS;   // the first second with 29 samples
    assert_eq!(ramp_touch(&mut st, &h, lapse + 600), 0);
    assert_eq!(st.ramp_open_since, 0, "the clock closed when coverage fell under thirty");
    // nothing shows while the hour stays thin, however long
    assert_eq!(ramp_touch(&mut st, &h, lapse + 7_200), 0);
    assert_eq!(st.ramp_open_since, 0);
    // capped at the full ramp (with an hour that is covered at that later moment)
    let later = NOW + RAMP_FULL_SECONDS + 10;
    let h_later = honest_hour(later);
    st.ramp_open_since = NOW;
    assert_eq!(ramp_touch(&mut st, &h_later, later), RAMP_FULL_SECONDS);
    // a clock from the future (a clock skew) restarts rather than counting backwards
    st.ramp_open_since = NOW + 100;
    assert_eq!(ramp_touch(&mut st, &h, NOW), 0);
    assert_eq!(st.ramp_open_since, NOW);
}

#[test]
fn an_exhausted_allowance_closes_the_clock_until_a_touch_finds_the_ring_cleared() {
    let mut h = empty_history();
    let mut st = funded_stats();
    let t0 = NOW;
    for m in 0..60 { trade(&mut h, &mut st, t0 + m * 60); }            // an hour of trades: covered from minute 29
    assert_eq!(st.ramp_open_since, t0 + 29 * 60, "the trade that completed the thirty minutes opened the clock");
    let t1 = t0 + 60 * 60;
    // the whole allowance in two burns: the first prices at the ramp, the second takes the rest
    let q = burn(&mut h, &mut st, t1, MIN_BURN_LAMPORTS, MIN_BURN_LAMPORTS).unwrap();
    assert_eq!(q.elapsed, (60 - 29) * 60, "burnable since minute 29");
    assert_eq!(st.ramp_open_since, t1, "a burn resets the clock, and it starts again at once: a burn is still possible");
    let rest = q.allowance - MIN_BURN_LAMPORTS;
    let q2 = burn(&mut h, &mut st, t1 + 1, rest, MIN_BURN_LAMPORTS).unwrap();
    assert_eq!((q2.elapsed, q2.discount_bps), (1, 1), "a second later: the clock had just been reset (one second, one basis point)");
    assert!(!burnable_at(&st, &h, t1 + 2), "nothing fits any more");
    assert_eq!(st.ramp_open_since, 0, "the clock closed with the allowance");
    for m in 1..30 { trade(&mut h, &mut st, t1 + m * 60); }            // the hour stays covered
    assert_eq!(st.ramp_open_since, 0, "half an hour with the allowance exhausted: still closed");
    // the ring clears the booked bucket once thirteen buckets have passed: the first touch after
    // that opens the clock — AT the touch, not at the clearing moment
    let (head, _) = allowance_bucket_of(t1 + 1);
    let clears = (head + ALLOWANCE_BUCKETS as i64) * ALLOWANCE_BUCKET_SECONDS;
    let mut t = t1 + 30 * 60;
    while t < clears { trade(&mut h, &mut st, t); t += 60; }
    assert_eq!(st.ramp_open_since, 0, "closed up to the clearing");
    trade(&mut h, &mut st, clears + 300);
    assert_eq!(st.ramp_open_since, clears + 300, "opened at the first touch after the ring cleared");
    assert_eq!(ramp_touch(&mut st, &h, clears + 360), 60);
}

/// The ring filled to within one minimum of the allowance, then a dumped reading recorded — the
/// base the next burn would set is lower, every minimum burn is refused on it, and the clock
/// must say so at the next touch instead of running through a stretch nobody can use.
#[test]
fn a_dumped_reading_that_leaves_less_than_a_minimum_closes_the_clock() {
    let mut h = empty_history();
    let mut st = funded_stats();
    for m in 0..=60 { trade(&mut h, &mut st, NOW - 3_600 + m * 60); }
    let allowance = allowance_of(RQ);
    // one burn fills the ring to within 0.021 SOL: a minimum still fits, the clock runs again from the burn
    let fill = allowance - MIN_BURN_LAMPORTS - 1_000_000;
    burn(&mut h, &mut st, NOW, fill, MIN_BURN_LAMPORTS * 10).unwrap();
    assert_eq!(st.ramp_open_since, NOW, "a minimum still fits: open");
    assert!(burnable_at(&st, &h, NOW + 60));
    // a 1% dump, recorded a minute later: the hour's smallest reserve is now 1% under the stored base
    let (gq, gb) = dumped(RB / 100);
    record_sample(&mut h, NOW + 60, gq, gb).unwrap();
    assert!(gq * 100 < RQ * 99 + RQ / 2, "about one per cent lower: {gq} vs {RQ}");
    // what the next burn would set as its base, and the allowance left on it: under a minimum
    let would_be = allowance_of(gq.min(allowance_base_cap(&st, NOW + 60)));
    assert!(allowance_paid_at(&st, NOW + 60) + MIN_BURN_LAMPORTS > would_be, "the dump must leave less than a minimum");
    // the minimum burn IS refused on that base …
    let saved = st.clone();
    assert!(price_burn_ramped(&mut h, &mut st, NOW + 60, gq, gb, MIN_BURN_LAMPORTS).is_err());
    st = saved;
    // … and the next touch finds the burn impossible and CLOSES the clock
    assert_eq!(ramp_touch(&mut st, &h, NOW + 60), 0);
    assert_eq!(st.ramp_open_since, 0, "closed: nothing can be burned until the ring clears or the sample leaves the hour");
    // an hour on, the dumped sample still in the hour but the ring cleared: open again at the touch, from zero
    let t = NOW + 66 * 60;
    for m in 2..=66 { record_sample(&mut h, NOW + m * 60, RQ, RB).unwrap(); }
    assert_eq!(ramp_touch(&mut st, &h, t), 0);
    assert_eq!(st.ramp_open_since, t, "opened at the touch after the ring cleared, not credited with the refused stretch");
}

#[test]
fn a_burn_resets_the_clock_and_a_refused_one_does_not() {
    let mut h = empty_history();
    let mut st = funded_stats();
    for m in 0..=60 { trade(&mut h, &mut st, NOW - 3_600 + m * 60); }
    let q = burn(&mut h, &mut st, NOW, MIN_BURN_LAMPORTS, MIN_BURN_LAMPORTS).unwrap();
    assert_eq!(q.elapsed, 3_600 - 29 * 60, "burnable from the 29th minute of recordings");
    assert_eq!(q.discount_bps, ramp_discount_bps(3_600 - 29 * 60));
    assert_eq!(q.floor, floor(MIN_BURN_LAMPORTS, q.discount_bps));
    assert_eq!(st.ramp_open_since, NOW, "the burn reset the clock; it runs again from the burn");
    // ten minutes on, a burn above the allowance is refused: the transaction reverts, the clock is not reset
    for m in 1..=10 { trade(&mut h, &mut st, NOW + m * 60); }
    let saved = st.clone();
    let r = price_burn_ramped(&mut h, &mut st, NOW + 600, RQ, RB, allowance_of(RQ) * 2);
    assert!(r.is_err());
    st = saved;
    assert_eq!(ramp_touch(&mut st, &h, NOW + 600), 600, "ten burnable minutes stand");
    // a burn that empties the vault leaves the clock closed
    let q = burn(&mut h, &mut st, NOW + 600, MIN_BURN_LAMPORTS, MIN_BURN_LAMPORTS - 1).unwrap();
    assert_eq!(q.elapsed, 600);
    assert_eq!(st.ramp_open_since, 0, "nothing left to burn: closed");
}

#[test]
fn an_empty_vault_closes_the_clock_and_a_filled_one_opens_it_at_the_next_touch() {
    let mut h = empty_history();
    let mut st = Stats::default();
    // a fresh deployment, an hour of trades, nothing in the vault: covered from minute 29,
    // the allowance open — and still closed, no burn was possible
    for m in 0..=60 { trade(&mut h, &mut st, NOW + m * 60); }
    assert_eq!((st.ramp_open_since, stats_vault_funded(&st)), (0, false), "an empty vault: closed");
    // the claim that fills the vault rides in front of the crank at minute 61: that crank
    // finds a burn possible and starts the clock there — the hour before does not count
    set_vault_funded(&mut st, &WSOL_MINT, MIN_BURN_LAMPORTS);
    trade(&mut h, &mut st, NOW + 61 * 60);
    assert_eq!(st.ramp_open_since, NOW + 61 * 60, "opened at the crank behind the claim");
    for m in 62..=66 { trade(&mut h, &mut st, NOW + m * 60); }
    assert_eq!(ramp_touch(&mut st, &h, NOW + 66 * 60), 300, "from the fill on, the clock runs");
    // a burn drained the vault: the handler stores the flag after the payout and touches
    set_vault_funded(&mut st, &WSOL_MINT, MIN_BURN_LAMPORTS - 1);
    for m in 67..=71 { trade(&mut h, &mut st, NOW + m * 60); }
    assert_eq!(st.ramp_open_since, 0, "closed while the vault is empty");
    // the refill: the crank behind the claim opens it
    set_vault_funded(&mut st, &USDC_MINT, MIN_BURN_USDC);        // this time in USDC
    for m in 72..=77 { trade(&mut h, &mut st, NOW + m * 60); }
    assert_eq!(ramp_touch(&mut st, &h, NOW + 77 * 60), 300);
    // the other two conditions still apply on top: a thin hour closes it, whatever the vault holds
    let thin = empty_history();
    assert_eq!(ramp_touch(&mut st, &thin, NOW + 78 * 60), 0);
    assert_eq!(st.ramp_open_since, 0);
    // the flags themselves
    let mut f = Stats::default();
    assert!(!stats_vault_funded(&f));
    set_vault_funded(&mut f, &WSOL_MINT, MIN_BURN_LAMPORTS);     assert!(stats_vault_funded(&f));
    set_vault_funded(&mut f, &WSOL_MINT, MIN_BURN_LAMPORTS - 1); assert!(!stats_vault_funded(&f));
    set_vault_funded(&mut f, &USDC_MINT, MIN_BURN_USDC);         assert!(stats_vault_funded(&f));
    set_vault_funded(&mut f, &USDC_MINT, MIN_BURN_USDC - 1);     assert!(!stats_vault_funded(&f));
    // a burn's own touch sees a funded vault (the handler set the flag): an hour of trades
    // with nothing in the vault gives the first burn after the fill no discount
    let mut h2 = empty_history();
    let mut st2 = Stats::default();
    for m in 0..=60 { trade(&mut h2, &mut st2, NOW - 3_600 + m * 60); }
    let q = burn(&mut h2, &mut st2, NOW, MIN_BURN_LAMPORTS, MIN_BURN_LAMPORTS).unwrap();
    assert_eq!((q.elapsed, q.discount_bps), (0, 0), "no discount for the first burn after the fill");
    assert_eq!(st2.ramp_open_since, NOW, "and the clock runs from that burn");
}

#[test]
fn one_clock_for_both_currencies() {
    // the USDC path and the SOL path share Stats, so they share the clock: a USDC burn resets
    // what a SOL burn would read, and vice versa
    let mut h = empty_history();
    let mut st = funded_stats();
    for m in 0..=49 { trade(&mut h, &mut st, NOW - 2_940 + m * 60); }   // covered from the 29th minute: 20 minutes burnable
    let usdc_as_lamports = usdc_to_lamports(MIN_BURN_USDC, REF_SOL, REF_USDC).unwrap();
    let q = burn(&mut h, &mut st, NOW, usdc_as_lamports, MIN_BURN_LAMPORTS).unwrap();
    assert_eq!(q.elapsed, 1_200);
    let q2 = burn(&mut h, &mut st, NOW + 1, MIN_BURN_LAMPORTS, MIN_BURN_LAMPORTS).unwrap();
    assert_eq!(q2.elapsed, 1, "the SOL burn a second later sees the reset clock");
    assert_eq!(q2.discount_bps, 1);
}

#[test]
fn a_star_touches_the_clock_like_every_other_writer() {
    // a star records a sample and touches the clock
    let mut h = empty_history();
    let mut st = funded_stats();
    for m in 0..29 { trade(&mut h, &mut st, NOW + m * 60); }            // 29 minutes: one short of covered
    assert_eq!(st.ramp_open_since, 0);
    let t = NOW + 29 * 60;
    price_floor(&mut h, t, RQ, RB, 1_000_000, 0).unwrap();              // the star's sample completes the thirty
    ramp_touch(&mut st, &h, t);
    assert_eq!(st.ramp_open_since, t, "the star's touch opened the clock");
}

#[test]
fn whatever_the_clock_shows_a_minimum_burn_with_its_own_reading_would_have_passed_throughout() {
    // A writer records its own reading BEFORE it touches, so when the hour has aged to
    // twenty-nine recorded minutes the next writer makes it thirty again and finds the clock
    // open — at seconds where `burn_possible`, asked without that reading, said no. What holds,
    // and what a burner is paid by: at every second asked — one in sixty across the stretch the
    // clock shows — a minimum burn SENT at that second, which records its own reading first as
    // the handler does, would have passed. Dense histories (an app in use, so hours are
    // covered), the pool moving along its curve seen and unseen, claims, transfers nobody
    // claimed, burns of every size, often and hardly ever.
    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 { let mut x = self.0; x ^= x >> 12; x ^= x << 25; x ^= x >> 27; self.0 = x; x.wrapping_mul(0x2545_F491_4F6C_DD1D) }
        fn below(&mut self, n: u64) -> u64 { self.next() % n }
        fn range(&mut self, lo: u64, hi: u64) -> u64 { lo + self.below(hi - lo + 1) }
    }
    // a minimum SOL burn sent at `x`, in the handler's order: the flag from the balance, its own reading, the ramped price
    fn would_pass(h: &PriceHistory, st: &Stats, x: i64, q: u64, b: u64, vault: u64) -> bool {
        if vault < MIN_BURN_LAMPORTS { return false; }
        let (mut h2, mut st2) = (h.clone(), st.clone());
        set_vault_funded(&mut st2, &WSOL_MINT, vault);
        record_sample(&mut h2, x, q, b).is_ok() && price_burn_ramped(&mut h2, &mut st2, x, q, b, MIN_BURN_LAMPORTS).is_ok()
    }
    let (mut touches, mut showing, mut longest, mut asked, mut burns) = (0u64, 0u64, 0i64, 0u64, 0u64);
    for seed in [0x5eed_c10c_4u64, 0x5eed_c10c_0000_0005, 0x0f0f_f0f0_1234_4321] {
        let mut r = Rng(seed);
        for case in 0..60u64 {
            let k = RQ as u128 * RB as u128;
            let (mut q, mut b) = (RQ, RB);
            let mut h = empty_history();
            let mut st = Stats::default();
            let mut t = NOW + (r.below(1_000) as i64) * 61;
            allowance_base_update(&mut st, t, q);                          // what `initialize` does
            record_sample(&mut h, t, q, b).unwrap();
            let mut vault = 0u64;
            let burn_one_in = [3u64, 40, 400][(case % 3) as usize];        // burns often, seldom, hardly ever: long stretches are reached
            // the states since the clock opened — (from, history, stats, q, b, vault); between two events the state is the earlier one's
            let mut stretch: Vec<(i64, PriceHistory, Stats, u64, u64, u64)> = vec![(t, h.clone(), st.clone(), q, b, vault)];
            for _step in 0..700 {
                t += match r.below(80) { 0 => r.range(600, 5_000), 1..=3 => r.range(120, 600), _ => r.range(1, 90) } as i64;   // an app in use, with its pauses
                let mut shown: Option<i64> = None;                         // what this event read off the clock, when it read it
                let mut burned: Option<u64> = None;
                match r.below(100) {
                    0..=59 => { record_sample(&mut h, t, q, b).unwrap(); shown = Some(ramp_touch(&mut st, &h, t)); }          // an app trade
                    60..=69 => {                                           // the pool moves along its curve — seen by a trade in the same second, or by nobody
                        let nq = match r.below(3) { 0 => RQ as u128 * r.range(60, 100) as u128 / 100, 1 => RQ as u128 * r.range(100, 160) as u128 / 100, _ => RQ as u128 };
                        q = nq as u64; b = (k / nq) as u64;
                        if r.below(2) == 0 { record_sample(&mut h, t, q, b).unwrap(); shown = Some(ramp_touch(&mut st, &h, t)); }
                    }
                    70..=81 => { vault += r.range(0, 400_000_000); set_vault_funded(&mut st, &WSOL_MINT, vault); }            // a claim: the flag written from the balance
                    82..=85 => { vault += r.range(1, 100_000_000); }                                                         // a transfer nobody claimed: no flag written
                    _ => if r.below(burn_one_in) == 0 && vault >= MIN_BURN_LAMPORTS {                                         // a burn, in the handler's order
                        let room = allowance_of(st.allowance_base).saturating_sub(allowance_paid_at(&st, t)).max(MIN_BURN_LAMPORTS);
                        let spend = match r.below(3) { 0 => MIN_BURN_LAMPORTS, 1 => room, _ => r.range(MIN_BURN_LAMPORTS, room) }.min(vault);
                        let (hs, ss) = (h.clone(), st.clone());
                        set_vault_funded(&mut st, &WSOL_MINT, vault);
                        record_sample(&mut h, t, q, b).unwrap();
                        match price_burn_ramped(&mut h, &mut st, t, q, b, spend) {
                            Ok(quote) => { shown = Some(quote.elapsed); burned = Some(spend); }
                            Err(_) => { h = hs; st = ss; }                 // a refused burn is a reverted transaction
                        }
                    },
                }
                if let Some(s) = shown {
                    touches += 1;
                    if s > 0 {
                        showing += 1;
                        longest = longest.max(s);
                        for i in 0..stretch.len() {
                            let (start, hh, ss, qq, bb, vv) = &stretch[i];
                            let end = if i + 1 < stretch.len() { stretch[i + 1].0 } else { t };
                            let mut x = (*start).max(t - s);
                            while x < end {
                                asked += 1;
                                assert!(would_pass(hh, ss, x, *qq, *bb, *vv),
                                    "seed {seed:#x}, case {case}: the clock shows {s} s at {t}, and a minimum burn sent at {x} would have been refused");
                                x += 60;
                            }
                        }
                    }
                    if let Some(spend) = burned {
                        burns += 1;
                        vault -= spend;
                        set_vault_funded(&mut st, &WSOL_MINT, vault);
                        ramp_touch(&mut st, &h, t);
                        stretch.clear();
                    } else if st.ramp_open_since == 0 || s == 0 {
                        stretch.clear();                                   // closed, or opened this second: the stretch begins anew
                    }
                }
                stretch.push((t, h.clone(), st.clone(), q, b, vault));
                if stretch.len() > 1_500 { stretch.remove(0); }
            }
        }
    }
    // the test must really run the clock: the counts of its own fixed seeds
    assert!(showing >= 15_000 && longest >= 10_800 && burns >= 300 && asked >= 500_000,
        "{touches} touches, {showing} of them showing time (the longest {longest} s), {burns} burns, {asked} seconds asked");
}

#[test]
fn emit_ramp_table() {
    println!("RAMP_TABLE_BEGIN");
    println!("RAMP {RAMP_FAST_BPS_PER_MINUTE} {RAMP_FAST_SECONDS} {RAMP_FAST_TOP_BPS} {RAMP_SLOW_BPS_PER_MINUTE} {RAMP_MAX_BPS} {RAMP_FULL_SECONDS}");
    for e in [0i64, 1, 59, 60, 61, 120, 299, 300, 301, 360, 900, 3_600, 3_900, 10_000, 18_299, 18_300, 18_301, 100_000] {
        println!("DISCOUNT {e} {}", ramp_discount_bps(e));
    }
    // a day in the life of the clock: samples, touches, flags, burns — the app's mirror replays it
    println!("POOL {RQ} {RB} {NOW}");
    let mut h = empty_history();
    let mut st = Stats::default();
    let trade = |h: &mut PriceHistory, st: &mut Stats, t: i64| {
        record_sample(h, t, RQ, RB).unwrap(); println!("SAMPLE {t}");
        println!("TOUCH {t} {}", ramp_touch(st, h, t));
    };
    let fund = |st: &mut Stats, mint: &Pubkey, amount: u64| {
        set_vault_funded(st, mint, amount);
        println!("FUND {} {amount}", if *mint == WSOL_MINT { "sol" } else { "usdc" });
    };
    for m in 0..40 { trade(&mut h, &mut st, NOW + m * 60); }             // 40 minutes recorded, the vault empty: closed
    fund(&mut st, &WSOL_MINT, 100_000_000);                              // the claim riding in front of the next crank
    for m in 40..70 { trade(&mut h, &mut st, NOW + m * 60); }
    let t = NOW + 70 * 60 + 30;
    match price_burn_ramped(&mut h, &mut st, t, RQ, RB, 50_000_000) {
        Ok(q) => println!("BURN {t} 50000000 OK {} {} {} {} {}", q.floor, q.discount_bps, q.elapsed, q.allowance, q.paid_before),
        Err(_) => println!("BURN {t} 50000000 REFUSED"),
    }
    fund(&mut st, &WSOL_MINT, 50_000_000);                               // what the payout left
    println!("TOUCH {t} {}", ramp_touch(&mut st, &h, t));
    for m in 71..100 { trade(&mut h, &mut st, NOW + m * 60); }           // the hour stays covered
    // a thin stretch: nothing recorded for two hours, then a touch
    let t3 = NOW + 100 * 60 + 7_200;
    println!("TOUCH {t3} {}", ramp_touch(&mut st, &h, t3));
    for m in 0..35 { trade(&mut h, &mut st, t3 + m * 60); }
    let t4 = t3 + 35 * 60;
    match price_burn_ramped(&mut h, &mut st, t4, RQ, RB, 30_000_000) {
        Ok(q) => println!("BURN {t4} 30000000 OK {} {} {} {} {}", q.floor, q.discount_bps, q.elapsed, q.allowance, q.paid_before),
        Err(_) => println!("BURN {t4} 30000000 REFUSED"),
    }
    fund(&mut st, &WSOL_MINT, 20_000_000);
    println!("TOUCH {t4} {}", ramp_touch(&mut st, &h, t4));
    println!("RAMP_TABLE_END");
}

#[test]
fn higher_discount_always_lowers_the_floor() {
    let mut last = u64::MAX;
    for bps in [0u64, 10, 25, 50, 100, 200, 300, 1_000, 5_000, 9_999] {
        let f = floor(1_000_000_000, bps);
        assert!(f < last, "floor must fall as the discount rises");
        last = f;
    }
}

#[test]
fn a_full_discount_is_refused() {
    assert!(floor_from_reserves(1_000_000_000, RQ, RB, 10_000).is_err());
    assert!(floor_from_reserves(1_000_000_000, RQ, RB, 20_000).is_err());
}

#[test]
fn empty_reserves_are_refused() {
    assert!(floor_from_reserves(1_000_000_000, 0, RB, 200).is_err());
    assert!(floor_from_reserves(1_000_000_000, RQ, 0, 200).is_err());
}

#[test]
fn extreme_values_do_not_overflow() {
    assert!(floor_from_reserves(u64::MAX, u64::MAX, u64::MAX, 200).is_ok());
    assert!(floor_from_reserves(1, u64::MAX, u64::MAX, 0).is_ok());
    // The largest result that fits: ceil(u64::MAX² / 2^64) = u64::MAX exactly; a result past
    // u64 is reported, not wrapped.
    assert_eq!(floor_from_reserves(u64::MAX, 1, u64::MAX, 0).unwrap(), u64::MAX);
    assert!(floor_from_reserves(u64::MAX, u64::MAX, u64::MAX, 0).unwrap() < u64::MAX);
    assert!(floor_from_reserves(u64::MAX, 0, u64::MAX, 0).is_err(), "an empty quote side is refused, not divided by");
}

#[test]
fn a_drained_pool_prices_at_almost_nothing_and_is_refused_by_the_minimums() {
    let drained_base = 8u64;
    let f = floor_from_reserves(1_000_000_000, RQ, drained_base, 200).unwrap();
    assert!(f <= 1, "a drained pool must price at almost nothing, got {f}");
    assert!(drained_base < MIN_POOL_BASE_RESERVE);
    let mut h = empty_history();
    assert!(record_sample(&mut h, NOW, RQ, drained_base).is_err(), "never recorded, never priced");
    // the thinnest pool the minimums allow still prices sanely at its own hourly allowance
    let thinnest = floor_from_reserves(
        allowance_of(MIN_POOL_QUOTE_RESERVE), MIN_POOL_QUOTE_RESERVE,
        MIN_POOL_BASE_RESERVE, 0).unwrap();
    assert!(thinnest > 19_000_000_000, "at the minimums the floor is {thinnest}");
    let at_full_ramp = floor_from_reserves(
        allowance_of(MIN_POOL_QUOTE_RESERVE), MIN_POOL_QUOTE_RESERVE,
        MIN_POOL_BASE_RESERVE, RAMP_MAX_BPS).unwrap();
    assert!(at_full_ramp * 2 >= thinnest && at_full_ramp * 2 <= thinnest + 1, "half of it at the full ramp");
}

#[test]
fn the_measured_pool_clears_the_minimums() {
    assert!(RQ >= MIN_POOL_QUOTE_RESERVE);
    assert!(RB >= MIN_POOL_BASE_RESERVE);
}

/// Emits the table stress6-burn.mts compares lib/burn.ts against.
#[test]
fn emit_floor_table() {
    println!("FLOOR_TABLE_BEGIN");
    for (spend, rq, rb, bps) in [
        (1_000_000_000u64, RQ, RB, 200u64),
        (1_000_000_000, RQ, RB, 25),
        (20_000_000, RQ, RB, 200),
        (500_000_000, RQ, RB, 0),
        (1_000_000_000, RQ, RB, 9_999),
        (1, RQ, RB, 200),
        (1_000_000_000, 1_000_000_000, 1_000_000_000_000, 200),
        (u64::MAX / 2, RQ, RB, 200),
    ] {
        let f = floor_from_reserves(spend, rq, rb, bps)
            .map(|v| v.to_string())
            .unwrap_or_else(|_| "ERR".to_string());
        println!("FLOOR {spend} {rq} {rb} {bps} {f}");
    }
    println!("FLOOR_TABLE_END");
    println!("RAMP_MAX_BPS {RAMP_MAX_BPS}");
    println!("MIN_BURN {MIN_BURN_LAMPORTS} {MIN_BURN_USDC}");
}

// --- USDC ------------------------------------------------------------------

/// The reference pool as measured on mainnet.
const REF_SOL: u64 = 105_573_754_895_525;
const REF_USDC: u64 = 10_128_744_821_945;

#[test]
fn usdc_converts_near_the_measured_price() {
    let l = usdc_to_lamports(10_000_000, REF_SOL, REF_USDC).unwrap();
    assert!(l > 100_000_000 && l < 110_000_000, "got {l} lamports");
}

#[test]
fn a_large_usdc_amount_converts_and_a_result_above_u64_is_an_error() {
    let l = usdc_to_lamports(500_000_000, REF_SOL, REF_USDC).unwrap();
    assert!(l > 5_000_000_000 && l < 5_500_000_000, "got {l} lamports");
    assert!(usdc_to_lamports(u64::MAX, u64::MAX, 1).is_err(), "above u64: an error, never a wrap");
    assert_eq!(usdc_to_lamports(u64::MAX, 1, u64::MAX).unwrap(), 1);
    assert_eq!(usdc_to_lamports(0, REF_SOL, REF_USDC).unwrap(), 0);
}

#[test]
fn more_usdc_converts_to_more_sol() {
    let mut last = 0u64;
    for n in 1..=20u64 {
        let l = usdc_to_lamports(n * MIN_BURN_USDC, REF_SOL, REF_USDC).unwrap();
        assert!(l > last, "not monotonic at {n}");
        last = l;
    }
}

#[test]
fn an_empty_reference_is_refused() {
    assert!(usdc_to_lamports(10_000_000, 0, REF_USDC).is_err());
    assert!(usdc_to_lamports(10_000_000, REF_SOL, 0).is_err());
}

#[test]
fn the_reference_pool_clears_its_minimums_and_the_usdc_minimum_is_a_million() {
    assert!(REF_SOL >= MIN_REF_SOL_RESERVE);
    assert!(REF_USDC >= MIN_REF_USDC_RESERVE);
    assert_eq!(MIN_REF_USDC_RESERVE, 1_000_000_000_000, "1,000,000 USDC");
    // a pool a twelfth of the measured one is refused on the USDC side
    assert!(REF_USDC / 12 < MIN_REF_USDC_RESERVE);
}

#[test]
fn emit_usdc_table() {
    println!("USDC_TABLE_BEGIN");
    for (spend, rs, ru) in [
        (10_000_000u64, REF_SOL, REF_USDC),
        (1_000_000_000, REF_SOL, REF_USDC),
        (100_000_000, REF_SOL, REF_USDC),
        (10_000_000, 1_000_000_000_000, 1_000_000_000_000),
        (1, REF_SOL, REF_USDC),
        (u64::MAX, REF_SOL, REF_USDC),
    ] {
        let l = usdc_to_lamports(spend, rs, ru)
            .map(|v| v.to_string())
            .unwrap_or_else(|_| "ERR".to_string());
        println!("USDC {spend} {rs} {ru} {l}");
    }
    println!("USDC_TABLE_END");
}

// --- The high-water mark -----------------------------------------------

/// A pool state along the measured pool's constant-product curve after `x_in` lamports are
/// bought in (fee ignored here; the economics test below charges it).
fn pumped(x_in: u64) -> (u64, u64) {
    let k = RQ as u128 * RB as u128;
    let q = RQ + x_in;
    (q, (k / q as u128) as u64)
}
/// ...and after `n_in` NIPPIN are sold in (the griefer's direction).
fn dumped(n_in: u64) -> (u64, u64) {
    let k = RQ as u128 * RB as u128;
    let b = RB + n_in;
    ((k / b as u128) as u64, b)
}
/// xorshift64, for the tests that draw their own cases from a fixed seed.
fn xorshift(seed: &mut u64) -> u64 { *seed ^= *seed << 13; *seed ^= *seed >> 7; *seed ^= *seed << 17; *seed }
fn empty_history() -> PriceHistory {
    PriceHistory { bump: 0, buckets: [PriceSample::default(); HISTORY_BUCKETS] }
}
/// An hour of honest readings ending at `now`, one per minute.
fn honest_hour(now: i64) -> PriceHistory {
    let mut h = empty_history();
    for m in 0..HISTORY_BUCKETS as i64 {
        record_sample(&mut h, now - m * BUCKET_SECONDS, RQ, RB).unwrap();
    }
    h
}
/// On a minute boundary AND a five-minute boundary.
const NOW: i64 = 1_793_500_200;
/// The discount the hour tables are printed at — the ramp's two-minute reading.
const D: u64 = 200;

#[test]
fn the_hour_is_sixty_slots_of_a_minute() {
    let (m0, i0) = bucket_of(NOW);
    let (m1, i1) = bucket_of(NOW + BUCKET_SECONDS);
    let (m60, i60) = bucket_of(NOW + 60 * BUCKET_SECONDS);
    assert_eq!(m1, m0 + 1);
    assert_eq!(i1, (i0 + 1) % HISTORY_BUCKETS);
    assert_eq!(m60, m0 + 60);
    assert_eq!(i60, i0, "an hour later the same slot is reused");
    let (_, i) = bucket_of(-1);
    assert!(i < HISTORY_BUCKETS);
}

#[test]
fn a_pumped_reading_cannot_lower_the_mark() {
    let mut h = honest_hour(NOW - BUCKET_SECONDS);
    let spend = allowance_of(RQ);
    let honest = floor(spend, D);
    let (pq, pb) = pumped(400_000_000_000);
    let pumped_floor = floor_from_reserves(spend, pq, pb, D).unwrap();
    assert!(pumped_floor * 50 < honest, "the pump must be the real attack");
    let (f, min_q) = price_floor(&mut h, NOW, pq, pb, spend, D).unwrap();
    assert_eq!(f, honest, "the hour's maximum is still the honest floor");
    assert_eq!(min_q, RQ, "and the pumped reading does not raise the hour's minimum reserve");
}

#[test]
fn within_one_minute_the_higher_rate_stays() {
    assert_eq!(NOW % BUCKET_SECONDS, 0);
    let mut h = empty_history();
    let (pq, pb) = pumped(50_000_000_000);
    record_sample(&mut h, NOW, RQ, RB).unwrap();
    record_sample(&mut h, NOW + 30, pq, pb).unwrap();
    let (_, idx) = bucket_of(NOW);
    assert_eq!((h.buckets[idx].reserve_quote, h.buckets[idx].reserve_base), (RQ, RB));
    let mut h2 = empty_history();
    record_sample(&mut h2, NOW, pq, pb).unwrap();
    record_sample(&mut h2, NOW + 30, RQ, RB).unwrap();
    assert_eq!((h2.buckets[idx].reserve_quote, h2.buckets[idx].reserve_base), (RQ, RB));
    let mut h3 = honest_hour(NOW);
    record_sample(&mut h3, NOW + 60 * BUCKET_SECONDS, pq, pb).unwrap();
    assert_eq!((h3.buckets[idx].reserve_quote, h3.buckets[idx].reserve_base), (pq, pb));
}

#[test]
fn rate_order_is_floor_order_on_one_curve() {
    let mut states: Vec<(u64, u64)> = (1..=50).map(|i| pumped(i * 10_000_000_000)).collect();
    states.push((RQ, RB));
    states.extend((1..=50).map(|i| dumped(i * 1_000_000_000_000)));
    for a in &states {
        for b in &states {
            if !rate_is_higher(a.0, a.1, b.0, b.1) { continue; }
            for i in 0..=10u64 {
                let spend = MIN_BURN_LAMPORTS + (5_000_000_000 - MIN_BURN_LAMPORTS) * i / 10;
                let fa = floor_from_reserves(spend, a.0, a.1, D).unwrap();
                let fb = floor_from_reserves(spend, b.0, b.1, D).unwrap();
                assert!(fa >= fb, "higher rate but lower floor at {spend}: {fa} < {fb}");
            }
        }
    }
}

#[test]
fn coverage_counts_only_the_last_hour() {
    let h = honest_hour(NOW);
    let s = history_scan(&h, NOW, MIN_BURN_LAMPORTS, D).unwrap();
    assert_eq!(s.coverage, 60);
    assert_eq!(s.min_quote, RQ);
    let s = history_scan(&h, NOW + 30 * BUCKET_SECONDS, MIN_BURN_LAMPORTS, D).unwrap();
    assert_eq!(s.coverage, 30);
    let s = history_scan(&h, NOW + 60 * BUCKET_SECONDS, MIN_BURN_LAMPORTS, D).unwrap();
    assert_eq!((s.coverage, s.best_floor, s.min_quote), (0, 0, 0));
    let mut h2 = empty_history();
    record_sample(&mut h2, NOW + 5 * BUCKET_SECONDS, RQ, RB).unwrap();
    let s = history_scan(&h2, NOW, MIN_BURN_LAMPORTS, D).unwrap();
    assert_eq!((s.coverage, s.best_floor, s.min_quote), (0, 0, 0), "a sample from the future does not count");
}

#[test]
fn below_thirty_slots_nobody_can_burn_or_star() {
    assert_eq!(MIN_HISTORY_COVERAGE, 30, "coverage 30 of 60");
    let mut h = empty_history();
    for m in 0..(MIN_HISTORY_COVERAGE as i64 - 1) {
        record_sample(&mut h, NOW - m * BUCKET_SECONDS, RQ, RB).unwrap();
    }
    let mut st = Stats::default();
    // the burn records the minute NOW again, which is there already: the coverage stays 29
    let r = price_burn(&mut h, &mut st, NOW, RQ, RB, MIN_BURN_LAMPORTS, D);
    assert!(r.is_err(), "29 slots must refuse");
    assert_eq!(allowance_paid(&st), 0, "a refusal books nothing");
    assert!(price_floor(&mut h, NOW, RQ, RB, MIN_BURN_LAMPORTS, 0).is_err(), "and no star either");
    // the thirtieth minute makes it pressable
    record_sample(&mut h, NOW - (MIN_HISTORY_COVERAGE as i64 - 1) * BUCKET_SECONDS, RQ, RB).unwrap();
    let q = price_burn(&mut h, &mut st, NOW, RQ, RB, MIN_BURN_LAMPORTS, D).unwrap();
    assert_eq!(q.floor, floor(MIN_BURN_LAMPORTS, D));
    assert_eq!(allowance_paid(&st), MIN_BURN_LAMPORTS, "an accepted burn is booked");
}

#[test]
fn a_griefer_raises_the_floor_for_an_hour() {
    let mut h = honest_hour(NOW - BUCKET_SECONDS);
    let (gq, gb) = dumped(RB / 100);
    record_sample(&mut h, NOW, gq, gb).unwrap();
    let honest = floor(MIN_BURN_LAMPORTS, D);
    let s = history_scan(&h, NOW, MIN_BURN_LAMPORTS, D).unwrap();
    assert!(s.best_floor > honest, "the dumped reading must raise the mark");
    let ratio = s.best_floor as f64 / honest as f64;
    assert!(ratio > 1.015 && ratio < 1.025, "ratio {ratio}");
    // and it LOWERS the hour's allowance: the griefer pays for that too
    assert_eq!(s.min_quote, gq);
    assert!(allowance_of(gq) < allowance_of(RQ));
    let later = NOW + 60 * BUCKET_SECONDS;
    let mut h2 = h;
    for m in 1..=HISTORY_BUCKETS as i64 {
        record_sample(&mut h2, NOW + m * BUCKET_SECONDS, RQ, RB).unwrap();
    }
    let s2 = history_scan(&h2, later, MIN_BURN_LAMPORTS, D).unwrap();
    assert_eq!((s2.coverage, s2.best_floor, s2.min_quote), (60, honest, RQ));
}

#[test]
fn the_history_account_is_sized_for_its_fields() {
    let h = honest_hour(NOW);
    let mut buf = Vec::new();
    h.try_serialize(&mut buf).unwrap();
    assert_eq!(buf.len(), PriceHistory::FIELDS);
    assert!(PriceHistory::LEN > PriceHistory::FIELDS);
    assert_eq!(PriceHistory::LEN, 2_473);
}

#[test]
fn the_delivery_cap_binds_above_and_not_at_or_below() {
    let f = floor(1_000_000_000, D);
    assert!(within_delivery_cap(f, 0), "zero must mean no cap");
    assert!(within_delivery_cap(f, f));
    assert!(within_delivery_cap(f, f + 1));
    assert!(!within_delivery_cap(f, f - 1));
    assert!(!within_delivery_cap(f, 1));
}

/// Read by stress6: the maximum floor over a synthetic hour.
#[test]
fn emit_history_table() {
    println!("HISTORY_TABLE_BEGIN");
    let mut h = empty_history();
    for m in 0..HISTORY_BUCKETS as i64 {
        let (q, b) = pumped(((m % 7) as u64) * 3_000_000_000);
        record_sample(&mut h, NOW - m * BUCKET_SECONDS, q, b).unwrap();
        println!("SAMPLE {} {q} {b}", NOW - m * BUCKET_SECONDS);
    }
    for i in 0..=10u64 {
        let spend = MIN_BURN_LAMPORTS + (allowance_of(RQ) - MIN_BURN_LAMPORTS) * i / 10;
        let s = history_scan(&h, NOW, spend, D).unwrap();
        println!("HWM {NOW} {spend} {D} {} {} {}", s.coverage, s.best_floor, s.min_quote);
    }
    let later = NOW + 30 * BUCKET_SECONDS;
    let s = history_scan(&h, later, MIN_BURN_LAMPORTS, D).unwrap();
    println!("HWM {later} {MIN_BURN_LAMPORTS} {D} {} {} {}", s.coverage, s.best_floor, s.min_quote);
    println!("HISTORY_TABLE_END");
}

// --- The hourly allowance -----------------------------------------------

#[test]
fn the_allowance_is_two_percent_of_the_hours_smallest_reserve() {
    assert_eq!(ALLOWANCE_BPS, 200);
    assert_eq!(allowance_of(RQ), RQ / 50);
    // at the measured reserve: about 1.19 SOL per hour
    let a = allowance_of(RQ);
    assert!(a > 1_150_000_000 && a < 1_200_000_000, "{a} lamports");
    // at a thousand times the depth it is about 1,185 SOL — no limit anyone meets, and no
    // upgrade needed on the way there
    assert!(allowance_of(RQ * 1_000) > 1_000_000_000_000);
    assert_eq!(allowance_of(0), 0);
    assert_eq!(allowance_of(u64::MAX), u64::MAX / 50);
}

/// The damped base: down at once, up at most 5% per hour, no more than 5% between two updates
/// however long the gap.
#[test]
fn the_base_follows_down_at_once_and_rises_at_most_five_percent_an_hour() {
    assert_eq!(ALLOWANCE_BASE_RISE_BPS_PER_HOUR, 500);
    let mut st = Stats::default();
    // a base that was never set caps nothing: the first update takes the hour's minimum as it is
    assert_eq!(allowance_base_cap(&st, NOW), u64::MAX);
    assert_eq!(allowance_base_update(&mut st, NOW, RQ), RQ);
    assert_eq!((st.allowance_base, st.allowance_base_unix), (RQ, NOW));
    // the same minute: no rise at all
    assert_eq!(allowance_base_cap(&st, NOW), RQ);
    assert_eq!(allowance_base_update(&mut st, NOW, RQ * 2), RQ);
    // half an hour later: 2.5%
    assert_eq!(allowance_base_cap(&st, NOW + 1_800), RQ + RQ / 40);
    // an hour later: 5%; a week later: still 5%
    assert_eq!(allowance_base_cap(&st, NOW + 3_600), RQ + RQ / 20);
    assert_eq!(allowance_base_cap(&st, NOW + 7 * 86_400), RQ + RQ / 20);
    // a pumped hour a week later lifts the base by 5%, not to the pump
    let (pq, _) = pumped(RQ); // doubled
    assert_eq!(allowance_base_update(&mut st, NOW + 7 * 86_400, pq), RQ + RQ / 20);
    // a dumped hour pulls it down at once
    let (gq, _) = dumped(RB / 2);
    assert!(gq < RQ);
    assert_eq!(allowance_base_update(&mut st, NOW + 7 * 86_400 + 60, gq), gq);
    // the clock standing still or running backwards: no rise
    assert_eq!(allowance_base_cap(&st, NOW), gq);
}

#[test]
fn many_burns_inside_an_hour_cannot_lift_the_base_past_five_percent() {
    let mut st = Stats::default();
    allowance_base_update(&mut st, NOW, RQ);
    // sixty updates, one a minute, each offering a doubled reserve
    let (pq, _) = pumped(RQ);
    for m in 1..=60 {
        allowance_base_update(&mut st, NOW + m * 60, pq);
    }
    // compounding 1/60 of 5% sixty times: 1.0512..., never 1.05 + ε beyond that
    let one_hour = (RQ as f64) * (1.0f64 + 0.05 / 60.0).powi(60);
    assert!((st.allowance_base as f64) <= one_hour + 1.0, "{} vs {one_hour}", st.allowance_base);
    assert!(st.allowance_base >= RQ + RQ / 20, "at least the plain 5%");
    // and honest growth is followed: a day of hourly burns on a pool growing 3% an hour
    let mut st2 = Stats::default();
    let mut q = RQ;
    allowance_base_update(&mut st2, NOW, q);
    for h in 1..=24 {
        q = q + q * 3 / 100;
        let base = allowance_base_update(&mut st2, NOW + h * 3_600, q);
        assert_eq!(base, q, "hour {h}: an honest 3% per hour is followed exactly");
    }
}

#[test]
fn price_burn_uses_the_base_not_the_hours_minimum() {
    // honest base set an hour ago
    let mut h = honest_hour(NOW - 3_600);
    let mut st = Stats::default();
    price_burn(&mut h, &mut st, NOW - 3_600, RQ, RB, MIN_BURN_LAMPORTS, D).unwrap();
    // the attacker's hour: thirty readings of a doubled reserve, nobody else's
    let (pq, pb) = pumped(RQ);
    let mut h2 = empty_history();
    for m in 0..MIN_HISTORY_COVERAGE as i64 {
        record_sample(&mut h2, NOW - m * 60, pq, pb).unwrap();
    }
    let q = price_burn(&mut h2, &mut st, NOW, pq, pb, MIN_BURN_LAMPORTS, D).unwrap();
    assert_eq!(q.allowance, allowance_of(RQ + RQ / 20), "2% of the honest base plus 5%, not of his reserve");
    assert!(q.allowance * 100 < allowance_of(pq) * 53, "far below 2% of his doubled reserve");
}

#[test]
fn the_ring_has_thirteen_five_minute_buckets_covering_at_least_an_hour() {
    assert_eq!(ALLOWANCE_BUCKETS, 13);
    assert_eq!(ALLOWANCE_BUCKET_SECONDS, 300);
    assert!(ALLOWANCE_BUCKETS as i64 * ALLOWANCE_BUCKET_SECONDS >= 3_600 + ALLOWANCE_BUCKET_SECONDS,
        "thirteen buckets: a booking at the END of a bucket is still inside the ring 59:59 later");
    let (b0, i0) = allowance_bucket_of(NOW);
    let (b1, i1) = allowance_bucket_of(NOW + 300);
    assert_eq!(b1, b0 + 1);
    assert_eq!(i1, (i0 + 1) % ALLOWANCE_BUCKETS);
    assert_eq!(allowance_bucket_of(NOW + 299).0, b0);
    let (_, i) = allowance_bucket_of(-1);
    assert!(i < ALLOWANCE_BUCKETS);
}

#[test]
fn a_booking_counts_for_at_least_sixty_minutes_and_at_most_sixty_five() {
    for offset in [0i64, 1, 150, 299] {
        let t0 = NOW + offset; // somewhere inside the first bucket
        let mut st = Stats::default();
        allowance_advance(&mut st, t0);
        allowance_book(&mut st, t0, 7);
        // 59:59 later it is still counted, wherever in the bucket it was booked
        allowance_advance(&mut st, t0 + 3_599);
        assert_eq!(allowance_paid(&st), 7, "offset {offset}: gone before the hour was over");
        // 65 minutes after the START of its bucket it is gone
        let mut st2 = st.clone();
        allowance_advance(&mut st2, NOW + 65 * 60);
        assert_eq!(allowance_paid(&st2), 0, "offset {offset}: still counted after 65 minutes");
        // and between 60 and 65 minutes it may or may not be — never less than 60
        allowance_advance(&mut st, NOW + 64 * 60 + 59);
        assert_eq!(allowance_paid(&st), 7);
    }
}

#[test]
fn the_ring_clears_only_the_buckets_it_passes() {
    let mut st = Stats::default();
    allowance_advance(&mut st, NOW);
    allowance_book(&mut st, NOW, 1);
    allowance_advance(&mut st, NOW + 20 * 60);
    allowance_book(&mut st, NOW + 20 * 60, 10);
    allowance_advance(&mut st, NOW + 40 * 60);
    allowance_book(&mut st, NOW + 40 * 60, 100);
    assert_eq!(allowance_paid(&st), 111);
    allowance_advance(&mut st, NOW + 66 * 60);
    assert_eq!(allowance_paid(&st), 110, "the first booking aged out, the two others stayed");
    allowance_advance(&mut st, NOW + 86 * 60);
    assert_eq!(allowance_paid(&st), 100);
    allowance_advance(&mut st, NOW + 10 * 3_600);
    assert_eq!(allowance_paid(&st), 0, "a long jump clears everything (at most 13 steps)");
    // the clock standing still or going backwards changes nothing
    allowance_book(&mut st, NOW + 10 * 3_600, 5);
    allowance_advance(&mut st, NOW + 10 * 3_600 - 1_000);
    assert_eq!(allowance_paid(&st), 5);
}

#[test]
fn the_allowance_refuses_the_burn_that_crosses_it_and_books_the_ones_before() {
    let mut h = honest_hour(NOW);
    let mut st = Stats::default();
    let allowance = allowance_of(RQ);
    let half = allowance / 2;
    let q1 = price_burn(&mut h, &mut st, NOW, RQ, RB, half, D).unwrap();
    assert_eq!((q1.allowance, q1.paid_before), (allowance, 0));
    let q2 = price_burn(&mut h, &mut st, NOW + 60, RQ, RB, half, D).unwrap();
    assert_eq!(q2.paid_before, half);
    // one lamport more than what is left: refused, nothing booked
    let left = allowance - 2 * half;
    let r = price_burn(&mut h, &mut st, NOW + 120, RQ, RB, left + 1, D);
    assert!(r.is_err());
    assert_eq!(allowance_paid(&st), 2 * half);
    // exactly what is left: accepted
    if left >= 1 {
        assert!(price_burn(&mut h, &mut st, NOW + 180, RQ, RB, left, D).is_ok());
    }
    assert_eq!(allowance_paid(&st), 2 * half + left);
    // anything at all now: refused
    assert!(price_burn(&mut h, &mut st, NOW + 240, RQ, RB, 1, D).is_err());
    // an hour later the window has rolled and the whole allowance is back
    let later = NOW + 66 * 60;
    for m in 0..=66 { record_sample(&mut h, NOW + m * 60, RQ, RB).unwrap(); }
    let q = price_burn(&mut h, &mut st, later, RQ, RB, allowance, D).unwrap();
    assert_eq!(q.paid_before, 0);
}

#[test]
fn a_usdc_burn_shares_the_same_allowance_in_lamports() {
    let mut h = honest_hour(NOW);
    let mut st = Stats::default();
    let allowance = allowance_of(RQ);
    // 100 USDC at the reference is about 1.04 SOL — most of the hour
    let usdc = 100_000_000u64;
    let lamports = usdc_to_lamports(usdc, REF_SOL, REF_USDC).unwrap();
    assert!(lamports < allowance && lamports > allowance / 2);
    price_burn(&mut h, &mut st, NOW, RQ, RB, lamports, D).unwrap();
    // the SOL side now only has what is left
    let left = allowance - lamports;
    assert!(price_burn(&mut h, &mut st, NOW + 60, RQ, RB, left + 1, D).is_err());
    assert!(price_burn(&mut h, &mut st, NOW + 60, RQ, RB, left, D).is_ok() || left < 1);
}

#[test]
fn a_dumped_hour_lowers_the_allowance_a_pumped_one_does_not_raise_it() {
    // somebody sells 10% of the pool's NIPPIN in and records it
    let mut h = honest_hour(NOW - 60);
    let (gq, gb) = dumped(RB / 10);
    let mut st = Stats::default();
    let q = price_burn(&mut h, &mut st, NOW, gq, gb, MIN_BURN_LAMPORTS, D).unwrap();
    assert_eq!(q.allowance, allowance_of(gq));
    assert!(q.allowance < allowance_of(RQ));
    // somebody pumps 100 SOL in and records it: the minimum stands
    let mut h2 = honest_hour(NOW - 60);
    let (pq, pb) = pumped(100_000_000_000);
    let mut st2 = Stats::default();
    let q2 = price_burn(&mut h2, &mut st2, NOW, pq, pb, MIN_BURN_LAMPORTS, D).unwrap();
    assert_eq!(q2.allowance, allowance_of(RQ));
    // and the base was set from the honest hour, not from his reading
    assert_eq!(st2.allowance_base, RQ);
}

/// The held pump, on the real functions: the attacker pumps the pool, is the ONLY recorder for
/// the whole hour (thirty of his own readings — so the hour's smallest reserve is his pumped
/// one, and the allowance is 2% of THAT), burns the hour's whole allowance at his pumped price,
/// sells back what he bought and did not burn. Pump's 1.25% per leg is charged on the quote
/// side of both legs. NIPPIN he burns beyond what the pump bought him comes from his own
/// holdings and is valued at what an honest burn would have paid him for it — the most generous
/// accounting for the attacker, and no arbitrage against him.
///
/// This test measures the attack against the DAMPED BASE (5% per hour at most), with the base
/// set from an honest hour one hour before: the vault's worst hour is 2% of the base plus 5% —
/// about 2.1% of the honest reserve, whatever the pump — and the attacker's best is a small
/// pump netting ≈ 0.2% of the reserve; pumps of half the reserve and more lose for him. What
/// closes the attack entirely is one honest reading in the hour; the attack needs a full hour
/// without a single app transaction.
///
/// The figures above are for pump's 1.25% fee and a 2% discount. pump's fee is tiered by market
/// cap (down to 0.30%, the NIPPIN creator pays less still) and the ramp reaches 50%, so the test
/// runs the fees 1.25%, 0.50%, 0.30% and 0.25% against the discounts 2%, 9.5% and 50% and prints
/// the table. The strict "attacker nets under 0.25%" claim is asserted only where it was measured
/// (1.25%, 2%); the VAULT'S bound — never more than 2% of the base plus 5% per hour, ≈ 2.1% of
/// the honest reserve — is asserted everywhere, because that is the guarantee the design gives.
/// The attacker's take at a low fee and a high discount is what the hour's allowance lets him
/// have in any case; the ramp's top needs five hours of a clock he can only keep running by
/// recording alone, which is the sole-recorder condition.
#[test]
fn the_held_pump_is_bounded_by_the_damped_base() {
    println!("HELD_PUMP_TABLE_BEGIN");
    for fee_bps in [125u128, 50, 30, 25] {
        for d in [D, 950, RAMP_MAX_BPS] {
            held_pump_at(fee_bps, d);
        }
    }
    println!("HELD_PUMP_TABLE_END");
}

fn held_pump_at(fee_bps: u128, d: u64) {
    let strict = fee_bps == 125 && d == D;   // the figures as measured
    // the lamports `n` NIPPIN fetch in an honest burn on the pool (q0, b0): the inverse of the
    // floor, by bisection on the spend
    let honest_value = |n: u128, q0: u64, b0: u64| -> u128 {
        let (mut lo, mut hi) = (0u64, q0);
        while hi - lo > 1 {
            let mid = lo + (hi - lo) / 2;
            let f = floor_from_reserves(mid, q0, b0, d).unwrap() as u128;
            if f <= n { lo = mid } else { hi = mid }
        }
        lo as u128
    };
    for depth_x in [1u64, 2, 5, 10, 100, 1_000] {
        let q0 = RQ * depth_x;
        let b0 = RB;
        let k = q0 as u128 * b0 as u128;
        let mut best: i128 = i128::MIN;
        let mut best_pump = 0u64;
        let mut worst_vault_loss = 0i128;
        // pumps from 1% to 400% of the reserve
        for pct in [1u64, 2, 5, 10, 20, 30, 50, 75, 100, 150, 200, 300, 400] {
            let x_in = q0 / 100 * pct;
            let x_eff = x_in as u128 * (10_000 - fee_bps) / 10_000;
            let q1 = q0 as u128 + x_eff;
            let b1 = k / q1;                       // NIPPIN left in the pool
            let bought = b0 as u128 - b1;          // NIPPIN the pump bought him
            let mut h = empty_history();
            // the base was set from an honest hour, one hour ago
            let mut st = Stats::default();
            allowance_base_update(&mut st, NOW - 3_600, q0);
            for m in 0..MIN_HISTORY_COVERAGE as i64 {
                record_sample(&mut h, NOW - m * 60, q1 as u64, b1 as u64).unwrap();
            }
            let spend = allowance_of(allowance_base_cap(&st, NOW).min(q1 as u64));
            // the bound is the program's own: one lamport above the hour's allowance is refused
            let (mut h_over, mut st_over) = (h.clone(), st.clone());
            assert!(price_burn(&mut h_over, &mut st_over, NOW, q1 as u64, b1 as u64, spend + 1, d).is_err(),
                "fee {fee_bps} d {d} depth x{depth_x}, pump {pct}%: {} lamports were priced above the allowance", spend + 1);
            let quote = price_burn(&mut h, &mut st, NOW, q1 as u64, b1 as u64, spend, d).unwrap();
            let owed = quote.floor as u128;
            let (sell_out, own_nippin_value) = if bought >= owed {
                let n = bought - owed;
                let b2 = b1 + n;
                let q2 = k / b2;
                ((q1 - q2) * (10_000 - fee_bps) / 10_000, 0u128)
            } else {
                (0u128, honest_value(owed - bought, q0, b0))
            };
            let net = spend as i128 + sell_out as i128 - x_in as i128 - own_nippin_value as i128;
            // what the vault lost against an honest burn of the same NIPPIN
            let vault_loss = spend as i128 - honest_value(owed, q0, b0) as i128;
            println!("HELD fee{fee_bps} d{d} x{depth_x} {pct} {net} {vault_loss} {spend}");
            // THE BOUND: the vault never loses more than 2% of the base plus 5%, whatever the
            // pump, the fee or the discount
            assert!(vault_loss <= allowance_of(q0 + q0 / 20) as i128);
            // and at pump's 1.25% and a 2% discount a pump of half the reserve or more loses outright
            if strict && pct >= 50 { assert!(net < 0, "depth x{depth_x}, pump {pct}%: nets {net}"); }
            if net > best { best = net; best_pump = pct; }
            if vault_loss > worst_vault_loss { worst_vault_loss = vault_loss; }
        }
        // at pump's 1.25% and a 2% discount: the attacker's best hour is a small pump netting
        // under 0.25% of the honest reserve (a residual only an honest reading in the hour
        // removes). At every fee and discount: the vault's worst hour stays under 2.1% of the
        // honest reserve at every pump. Both proportional to depth.
        if strict {
            assert!(best > 0, "depth x{depth_x}: a small pump nets nothing");
            assert!((best as u128) * 10_000 < (q0 as u128) * 25, "depth x{depth_x}: best net {best} is above 0.25% of the reserve");
        }
        assert!((worst_vault_loss as u128) * 10_000 <= (q0 as u128) * 210 + 10_000, "fee {fee_bps} d {d} depth x{depth_x}: {worst_vault_loss} is above 2.1% of the reserve");
        println!("HELD_BEST fee{fee_bps} d{d} x{depth_x} {best} {best_pump} {worst_vault_loss}");
    }
}

/// Read by stress6: a sequence of burns and the ring's answers, so the app's "max now" mirrors
/// the program's allowance to the lamport.
#[test]
fn emit_allowance_table() {
    println!("ALLOWANCE_TABLE_BEGIN");
    println!("ALLOWANCE_BPS {ALLOWANCE_BPS} BUCKETS {ALLOWANCE_BUCKETS} SECONDS {ALLOWANCE_BUCKET_SECONDS}");
    println!("BASE_RISE {ALLOWANCE_BASE_RISE_BPS_PER_HOUR} WINDOW {ALLOWANCE_BASE_RISE_WINDOW}");
    // the pool the hour is made of, and the hour's first minute, so the app's mirror can
    // rebuild the same history
    println!("POOL {RQ} {RB} {NOW}");
    let mut h = honest_hour(NOW);
    let mut st = Stats::default();
    for (dt, spend) in [(0i64, 300_000_000u64), (120, 300_000_000), (310, 300_000_000),
        (900, 300_000_000), (1_800, 300_000_000), (3_500, 100_000_000), (3_700, 300_000_000),
        (3_900, 1_000_000_000), (4_200, 100_000_000)] {
        let now = NOW + dt;
        for m in 0..=dt / 60 { record_sample(&mut h, NOW + m * 60, RQ, RB).unwrap(); }
        // a refused burn is a reverted transaction: the state stays
        let saved = st.clone();
        let r = price_burn(&mut h, &mut st, now, RQ, RB, spend, D);
        match r {
            Ok(q) => println!("BURN {now} {spend} OK {} {} {} {}", q.floor, q.allowance, q.paid_before, st.allowance_base),
            Err(_) => { st = saved; println!("BURN {now} {spend} REFUSED {}", allowance_paid(&st)) }
        }
    }
    println!("ALLOWANCE_TABLE_END");
}

// --- Stars ---------------------------------------------------------------

fn star_cost(h: &mut PriceHistory, now: i64, n: u64) -> u64 {
    let lamports = usdc_to_lamports(STAR_PRICE_USDC, REF_SOL, REF_USDC).unwrap();
    let (q, b) = (h.buckets[bucket_of(now).1].reserve_quote, h.buckets[bucket_of(now).1].reserve_base);
    price_floor(h, now, q, b, lamports, 0).unwrap().0 * n
}

#[test]
fn a_star_costs_ten_dollars_of_nippin_and_ten_cost_exactly_ten_times() {
    let mut h = honest_hour(NOW);
    let one = star_cost(&mut h, NOW, 1);
    // ten dollars at 95.94 USDC/SOL is 0.104 SOL; at the measured pool that is about 528,000
    // NIPPIN
    assert!(one > 400_000_000_000 && one < 700_000_000_000, "one star = {one} raw");
    assert_eq!(star_cost(&mut h, NOW, MAX_STARS_PER_INSTRUCTION), one * 10);
    // priced as one buy, a hundred stars would have carried the curve's slippage as a bulk
    // discount — the reason the count multiplies
    let lamports100 = usdc_to_lamports(STAR_PRICE_USDC * 100, REF_SOL, REF_USDC).unwrap();
    let as_one_buy = floor_from_reserves(lamports100, RQ, RB, 0).unwrap();
    assert!(as_one_buy < one * 90, "as one buy: {as_one_buy} vs linear {}", one * 100);
}

#[test]
fn a_pumped_pool_does_not_make_a_star_cheaper() {
    let mut h = honest_hour(NOW);
    let honest = star_cost(&mut h, NOW, 1);
    let (q, b) = pumped(400_000_000_000);
    let lamports = usdc_to_lamports(STAR_PRICE_USDC, REF_SOL, REF_USDC).unwrap();
    let bare = floor_from_reserves(lamports, q, b, 0).unwrap();
    let (priced, _) = price_floor(&mut h, NOW, q, b, lamports, 0).unwrap();
    assert!(bare < honest / 2, "the pump halves the bare reading");
    assert_eq!(priced, honest, "the star still costs the honest amount");
}

#[test]
fn ten_stars_at_most_and_ten_usdc_each() {
    assert_eq!(MAX_STARS_PER_INSTRUCTION, 10);
    assert_eq!(STAR_PRICE_USDC, 10_000_000);
    assert!(STAR_PRICE_USDC.checked_mul(MAX_STARS_PER_INSTRUCTION).is_some());
}

#[test]
fn only_a_mint_looks_like_a_mint() {
    let t22 = NIPPIN_TOKEN_PROGRAM;
    let legacy = WSOL_TOKEN_PROGRAM;
    let other = DBC_PROGRAM;
    assert!(looks_like_a_mint(&t22, &[0u8; 82]));
    assert!(looks_like_a_mint(&legacy, &[0u8; 82]));
    assert!(!looks_like_a_mint(&t22, &[0u8; 165]));
    assert!(!looks_like_a_mint(&legacy, &[0u8; 165]));
    let mut ext_mint = vec![0u8; 234];
    ext_mint[165] = 1;
    assert!(looks_like_a_mint(&t22, &ext_mint));
    let mut ext_account = vec![0u8; 170];
    ext_account[165] = 2;
    assert!(!looks_like_a_mint(&t22, &ext_account));
    assert!(!looks_like_a_mint(&legacy, &ext_mint));
    let mut multisig = vec![0u8; 355];
    multisig[165] = 1;
    assert!(!looks_like_a_mint(&t22, &multisig));
    assert!(!looks_like_a_mint(&legacy, &multisig));
    assert!(!looks_like_a_mint(&other, &[0u8; 82]));
    assert!(!looks_like_a_mint(&t22, &[0u8; 81]));
    assert!(!looks_like_a_mint(&t22, &[]));
}

/// Read by stress6: what a star costs on the synthetic hour.
#[test]
fn emit_star_table() {
    println!("STAR_TABLE_BEGIN");
    let mut h = honest_hour(NOW);
    println!("REF {REF_SOL} {REF_USDC}");
    let (q, b) = (h.buckets[bucket_of(NOW).1].reserve_quote, h.buckets[bucket_of(NOW).1].reserve_base);
    println!("POOL {q} {b}");
    for s in h.buckets.iter() {
        println!("SAMPLE {} {} {}", s.minute, s.reserve_quote, s.reserve_base);
    }
    for n in [1u64, 2, 3, 4, 5, 7, 9, 10] {
        println!("STAR {NOW} {n} {}", star_cost(&mut h, NOW, n));
    }
    println!("STAR_TABLE_END");
}

/// The two tables `tests/stress6-burn.mts` replays for the app's mirror
/// (`hourMinQuote`/`burnableAt`,
/// `recordReference`/`referenceMark`/`usdcToLamportsAgainstHour`). Printed with `--nocapture`;
/// the shape of every row is in the TS file beside its parser.
#[test]
fn tables_for_the_mirror() {
    // --- A. the clock on the would-be base -------------------------------------------------
    // an honest hour, the base from it, the ring filled to within one minimum plus 0.001 SOL
    let h0 = honest_hour(NOW - 60);
    let mut st0 = funded_stats();
    allowance_base_update(&mut st0, NOW - 3_600, RQ);
    allowance_advance(&mut st0, NOW);
    allowance_book(&mut st0, NOW, allowance_of(RQ) - MIN_BURN_LAMPORTS - 1_000_000);
    println!("BASE_POOL {RQ} {RB} {NOW}");
    let ring: Vec<String> = st0.allowance_buckets.iter().map(|x| x.to_string()).collect();
    println!("BASE_RING {} {} {} {}", st0.allowance_head, st0.allowance_base, st0.allowance_base_unix, ring.join(" "));
    // dumps of several depths, each recorded a minute later on a fresh copy; the question at the touch
    for (i, frac) in [0u64, 200, 500, 1_000, 2_000, 5_000, 10_000].iter().enumerate() {
        let mut h = h0.clone();
        let t = NOW + 60 + i as i64;
        let (gq, gb) = if *frac == 0 { (RQ, RB) } else { dumped(RB / 10_000 * frac) };
        record_sample(&mut h, t, gq, gb).unwrap();
        let hm = hour_min_quote(&h, bucket_of(t).0);
        let cap = allowance_base_cap(&st0, t);
        let yes = burnable_at(&st0, &h, t);
        // and what the burn itself would do with the minimum
        let mut hh = h.clone(); let mut ss = st0.clone();
        let burn_ok = price_burn_ramped(&mut hh, &mut ss, t, gq, gb, MIN_BURN_LAMPORTS).is_ok();
        println!("BASE_CLOCK {t} {gq} {gb} {} {hm} {cap} {}", yes as u8, burn_ok as u8);
        assert_eq!(yes, burn_ok, "the clock and the burn must agree at a dump of {frac} bps");
    }
    // --- B. the reference mark ---------------------------------------------------------------
    let mut h = empty_history();
    let mut seed = 0x9e37_79b9_7f4a_7c15u64;
    let mut rnd = || xorshift(&mut seed);
    let (s0, u0) = (SNAP_SOL, SNAP_USDC);
    // ninety minutes of writes: the pump reading every minute, the reference on most minutes (a
    // reference under its minimums leaves (0, 0)), two writers on some minutes
    for m in 0..90i64 {
        let t = NOW - 90 * 60 + m * 60 + (rnd() % 50) as i64;
        record_sample(&mut h, t, RQ, RB).unwrap();
        let writes = match rnd() % 5 { 0 => 0, 1 | 2 => 1, _ => 2 };
        for _ in 0..writes {
            // the pair moves by up to ±8% either way; one in nine writes is a dried-up reference (0, 0)
            let (rs, ru) = if rnd() % 9 == 0 { (0, 0) } else {
                (s0 / 100 * (92 + rnd() % 17), u0 / 100 * (92 + rnd() % 17))
            };
            record_reference(&mut h, t, rs, ru);
            println!("REF_WRITE {t} {rs} {ru}");
        }
    }
    for b in h.buckets.iter() {
        println!("REF_SLOT {} {} {} {} {}", b.minute, b.reserve_quote, b.reserve_base, b.ref_sol, b.ref_usdc);
    }
    // queries: live pairs above, below and inside the hour's range; a dried-up live pair; a time past the hour
    for (i, (ls, lu)) in [(s0, u0), (s0 / 100 * 80, u0), (s0, u0 / 100 * 80), (s0 / 100 * 120, u0), (0u64, 0u64), (s0, u0)].iter().enumerate() {
        let now = if i == 5 { NOW + 61 * 60 } else { NOW + i as i64 };
        let (ms, mu) = reference_mark(&h, now, *ls, *lu);
        let lam = if mu == 0 { 0 } else { usdc_to_lamports_against_hour(&h, now, 10_000_000, *ls, *lu).unwrap() };
        // the mark the other way and the conversion the rebate uses, for the app's mirror of them
        let (ws, wu) = reference_mark_low(&h, now, *ls, *lu);
        let wlam = if wu == 0 || ws == 0 { 0 } else { usdc_to_lamports_against_hour_low(&h, now, 10_000_000, *ls, *lu).unwrap() };
        println!("REF_QUERY {now} {ls} {lu} {ms} {mu} {lam} {ws} {wu} {wlam}");
        if *lu != 0 {
            assert!(lam >= usdc_to_lamports(10_000_000, *ls, *lu).unwrap(), "the mark never lowers what a USDC spend is worth");
            assert!(wlam <= usdc_to_lamports(10_000_000, *ls, *lu).unwrap(), "the low mark never raises what a USDC fee is worth");
            assert!(wlam <= lam, "the rebate's conversion is never above the burn's");
        }
    }
}

/// With only USDC in the vault the smallest burn that can be sent is the USDC minimum, and what
/// it books against the allowance is its lamports at the hour's reference mark. Room for the SOL
/// minimum alone is no room for it: the clock is closed.
#[test]
fn with_only_usdc_in_the_vault_the_clock_asks_with_the_usdc_minimum() {
    // 50 USDC per SOL in every minute of the hour: 2 USDC book 0.04 SOL, twice the SOL minimum
    let (ref_sol, ref_usdc) = (1_000_000_000_000_000u64, 50_000_000_000_000u64);
    let usdc_minimum = usdc_to_lamports(MIN_BURN_USDC, ref_sol, ref_usdc).unwrap();
    assert_eq!(usdc_minimum, 2 * MIN_BURN_LAMPORTS);
    let mut h = empty_history();
    let mut st = funded_stats();
    for m in 0..=60 {
        trade(&mut h, &mut st, NOW - 3_600 + m * 60);
        record_reference(&mut h, NOW - 3_600 + m * 60, ref_sol, ref_usdc);
    }
    // one burn leaves 0.03 SOL of the hour's allowance: the SOL minimum fits, the USDC minimum does not
    let fill = allowance_of(RQ) - 30_000_000;
    burn(&mut h, &mut st, NOW, fill, MIN_BURN_LAMPORTS * 10).unwrap();
    assert_eq!(min_burn_booking(&st, &h, NOW + 60), Some(MIN_BURN_LAMPORTS));
    assert!(burnable_at(&st, &h, NOW + 60), "SOL in the vault: its minimum fits");
    // the WSOL account under its minimum, the USDC account funded
    let mut usdc_only = st.clone();
    set_vault_funded(&mut usdc_only, &WSOL_MINT, 0);
    set_vault_funded(&mut usdc_only, &USDC_MINT, MIN_BURN_USDC);
    assert_eq!(min_burn_booking(&usdc_only, &h, NOW + 60), Some(usdc_minimum));
    assert!(!burnable_at(&usdc_only, &h, NOW + 60), "0.03 SOL of allowance is no room for a burn that books 0.04");
    assert!(price_burn_ramped(&mut h.clone(), &mut usdc_only.clone(), NOW + 60, RQ, RB, usdc_minimum).is_err(), "and that burn IS refused");
    assert_eq!(ramp_touch(&mut usdc_only, &h, NOW + 60), 0);
    assert_eq!(usdc_only.ramp_open_since, 0, "closed");
    // both funded: the SOL minimum decides again
    let mut both = usdc_only.clone();
    set_vault_funded(&mut both, &WSOL_MINT, MIN_BURN_LAMPORTS);
    assert!(burnable_at(&both, &h, NOW + 60));
    // room for the USDC minimum: open with USDC alone
    let mut h2 = empty_history();
    let mut st2 = funded_stats();
    for m in 0..=60 {
        trade(&mut h2, &mut st2, NOW - 3_600 + m * 60);
        record_reference(&mut h2, NOW - 3_600 + m * 60, ref_sol, ref_usdc);
    }
    burn(&mut h2, &mut st2, NOW, allowance_of(RQ) - 50_000_000, 0).unwrap();
    set_vault_funded(&mut st2, &USDC_MINT, MIN_BURN_USDC);
    assert!(burnable_at(&st2, &h2, NOW + 60), "0.05 SOL of allowance takes a burn that books 0.04");
    // no reference pair in the hour: no USDC burn can be priced, so none is possible
    let bare = honest_hour(NOW + 60);
    assert_eq!(min_burn_booking(&st2, &bare, NOW + 60), None);
    assert!(!burnable_at(&st2, &bare, NOW + 60));
}

// --- Accounts and pins --------------------------------------------------

#[test]
fn the_stats_account_is_a_kilobyte_with_the_fields_where_the_app_expects_them() {
    let mut st = Stats::default();
    st.bump = 0xa1; st.version = PROGRAM_VERSION; st.schema = STATS_SCHEMA;
    st.vault_bump = 0xb2; st.claimer_bump = 0xc3; st.vault_sol_funded = 1; st.vault_usdc_funded = 1;
    st.total_sol_claimed = 1; st.total_usdc_claimed = 2; st.total_nippin_burned = 3;
    st.burn_count = 4; st.last_burn_unix = 5; st.burn_count_sol = 6; st.burn_count_usdc = 7;
    st.burn_nippin_sol = 8; st.burn_nippin_usdc = 9; st.burn_paid_sol = 10; st.burn_paid_usdc = 11;
    st.star_count = 12; st.star_nippin_paid = 13; st.last_star_unix = 14;
    st.claimed_curve_sol = 15; st.claimed_curve_usdc = 16; st.claimed_lp_sol = 17;
    st.claimed_lp_usdc = 18; st.claimed_creation_sol = 19; st.claim_count = 20;
    st.last_claim_unix = 21; st.allowance_head = 22;
    st.allowance_buckets[0] = 23; st.allowance_buckets[12] = 35;
    st.allowance_base = 36; st.allowance_base_unix = 37;
    st.ramp_open_since = 38;
    st.pot_bump = 0xd4;
    st.pot_rebate_nippin = 39; st.reward_count = 40; st.last_reward_unix = 41;
    let mut buf = Vec::new();
    st.try_serialize(&mut buf).unwrap();
    assert_eq!(buf.len(), Stats::FIELDS);
    assert_eq!(Stats::FIELDS, 344, "three words after the clock");
    assert_eq!(Stats::LEN, 1_024, "a kilobyte");
    assert_eq!(PROGRAM_VERSION, 1, "the version this build writes");
    assert_eq!(STATS_SCHEMA, 1);
    let u64_at = |o: usize| u64::from_le_bytes(buf[o..o + 8].try_into().unwrap());
    assert_eq!((buf[8], buf[9], buf[10], buf[11], buf[12], buf[13], buf[14], buf[15]), (0xa1, 1, 1, 0xb2, 0xc3, 1, 1, 0xd4), "version 1, schema 1; the two vault flags at 13 and 14, the pot bump at 15");
    assert_eq!(u64_at(312), 38, "the clock at 312");
    assert_eq!((u64_at(320), u64_at(328), u64_at(336)), (39, 40, 41), "the rebate counters at 320..344");
    for (i, off) in (16..=184).step_by(8).enumerate() {
        assert_eq!(u64_at(off), (i + 1) as u64, "field {i} at offset {off}");
    }
    assert_eq!(u64_at(192), 23);
    assert_eq!(u64_at(192 + 12 * 8), 35);
    assert_eq!(192 + ALLOWANCE_BUCKETS * 8, 296);
    assert_eq!(u64_at(296), 36);
    assert_eq!(u64_at(304), 37);
    // Read by stress6: the bytes as the program writes them, so the app's decoder is checked
    // against the serialization, not against a buffer the app built itself.
    println!("STATS_BYTES {}", buf.iter().map(|b| format!("{b:02x}")).collect::<String>());
}

#[test]
fn the_star_account_is_sized_for_its_fields() {
    let t = TokenStars { bump: 1, mint: NIPPIN_MINT, stars: 7, last_star_unix: NOW, score: 5, score_unix: NOW };
    let mut buf = Vec::new();
    t.try_serialize(&mut buf).unwrap();
    assert_eq!(buf.len(), TokenStars::FIELDS);
    assert_eq!(TokenStars::FIELDS, 73);
    // Read by stress6: the bytes as the program writes them, so the app's `decodeTokenStars` is
    // checked against the serialization — score at 57, its time at 65.
    println!("STAR_BYTES {}", buf.iter().map(|b| format!("{b:02x}")).collect::<String>());
    assert_eq!(TokenStars::LEN, 89);
    assert!(TokenStars::LEN > TokenStars::FIELDS);
}

#[test]
fn only_the_two_configs_are_ours_and_each_has_its_currency() {
    assert_eq!(quote_mint_of_config(&CONFIG_SOL).unwrap(), WSOL_MINT);
    assert_eq!(quote_mint_of_config(&CONFIG_USDC).unwrap(), USDC_MINT);
    assert!(quote_mint_of_config(&PUMP_POOL).is_err());
    assert!(quote_mint_of_config(&Pubkey::default()).is_err());
    assert_ne!(CONFIG_SOL, CONFIG_USDC);
}

#[test]
fn the_two_pdas_are_distinct_and_derivable() {
    let (vault, vb) = Pubkey::find_program_address(&[VAULT_SEED], &crate::ID);
    let (claimer, cb) = Pubkey::find_program_address(&[CLAIMER_SEED], &crate::ID);
    assert_ne!(vault, claimer);
    assert_eq!(vault_address(vb).unwrap(), vault);
    assert_eq!(Pubkey::create_program_address(&[CLAIMER_SEED, &[cb]], &crate::ID).unwrap(), claimer);
    // a wrong bump never yields the vault: either no address at all (off the curve) or a
    // different one, which every caller then compares against the derived ATA and refuses
    match vault_address(vb.wrapping_sub(1)) {
        Ok(other) => assert_ne!(other, vault),
        Err(_) => {}
    }
    let mut hits = 0;
    for b in 0..=255u8 {
        if let Ok(k) = vault_address(b) { if k == vault { hits += 1; assert_eq!(b, vb); } }
    }
    assert_eq!(hits, 1, "exactly one bump reproduces the vault");
}

/// `require_vault_owned`, on constructed accounts: only a token account (of either program)
/// whose owner field is the vault passes.
#[test]
fn only_a_vault_owned_token_account_may_receive_a_claim() {
    let vault = Pubkey::find_program_address(&[VAULT_SEED], &crate::ID).0;
    let key = Pubkey::new_unique();
    let token_account = |owner: &Pubkey| {
        let mut d = vec![0u8; 165];
        d[..32].copy_from_slice(NIPPIN_MINT.as_ref());
        d[32..64].copy_from_slice(owner.as_ref());
        d
    };
    let check = |program: Pubkey, bytes: &[u8]| -> bool {
        let mut lamports = 1_000_000u64;
        let mut data = bytes.to_vec();
        let info = AccountInfo::new(&key, false, true, &mut lamports, &mut data, &program, false);
        let acc = UncheckedAccount::try_from(&info);
        require_vault_owned(&acc, &vault).is_ok()
    };
    assert!(check(WSOL_TOKEN_PROGRAM, &token_account(&vault)));
    assert!(check(NIPPIN_TOKEN_PROGRAM, &token_account(&vault)));
    assert!(!check(WSOL_TOKEN_PROGRAM, &token_account(&Pubkey::new_unique())), "somebody else's account");
    assert!(!check(WSOL_TOKEN_PROGRAM, &token_account(&crate::ID)), "the program id is not the vault");
    assert!(!check(DBC_PROGRAM, &token_account(&vault)), "not a token program");
    assert!(!check(WSOL_TOKEN_PROGRAM, &token_account(&vault)[..164]), "too short");
    assert!(!check(WSOL_TOKEN_PROGRAM, &[]), "empty");
}

#[test]
fn the_error_codes_start_at_seven_thousand() {
    assert_eq!(u32::from(BurnError::BelowMinimum), 7_000);
    assert_eq!(u32::from(BurnError::AllowanceExhausted), 7_015);
    assert_eq!(u32::from(BurnError::NotVaultOwned), 7_017);
    assert_eq!((u32::from(BurnError::NoFeeTransfer), u32::from(BurnError::RewardTwice), u32::from(BurnError::WrongPot)), (7_018, 7_019, 7_020));
    assert_eq!((u32::from(BurnError::RewardNotTopLevel), u32::from(BurnError::NoTrade)), (7_021, 7_022));
}

// =====================================================================
// The pot, the rebate, the stars' weight
// =====================================================================

#[test]
fn the_decay_table_is_the_registrys() {
    // the registry's `DECAY_Q32` pinned by its ends and its middle; the app's stress6 compares
    // the whole table of both programs
    assert_eq!(DECAY_Q32[0], 1u64 << 32);
    assert_eq!(DECAY_Q32[64], 1u64 << 31);
    assert_eq!(DECAY_Q32[32], 3037000500);
    assert_eq!(HALF_LIFE_SECONDS, 86_400);
    assert_eq!(decay(1_000_000, 0), 1_000_000);
    assert_eq!(decay(1_000_000, 86_400), 500_000);
    assert_eq!(decay(1_000_000, 2 * 86_400), 250_000);
    let half_hour = decay(1_000_000, 1_800);
    assert!(half_hour > 985_000 && half_hour < 986_000, "{half_hour}");
    assert_eq!(decay(7, 65 * 86_400), 0);
}

/// The stars' weight as it stands at `now`: what a reader of the account computes.
fn star_score_at(t: &TokenStars, now: i64) -> u64 {
    decay(t.score, now.saturating_sub(t.score_unix))
}

#[test]
fn a_star_adds_its_lamports_to_the_score_and_the_score_fades_but_the_count_never() {
    let mut t = TokenStars { bump: 1, mint: NIPPIN_MINT, stars: 0, last_star_unix: 0, score: 0, score_unix: 0 };
    let lamports = usdc_to_lamports(STAR_PRICE_USDC, REF_SOL, REF_USDC).unwrap();
    star_score_touch(&mut t, NOW, lamports * 3);
    t.stars += 3;
    assert_eq!(t.score, lamports * 3);
    assert_eq!(star_score_at(&t, NOW), lamports * 3);
    assert_eq!(star_score_at(&t, NOW + 86_400), lamports * 3 / 2, "half after a day");
    star_score_touch(&mut t, NOW + 86_400, lamports);
    t.stars += 1;
    assert_eq!(t.score, lamports * 3 / 2 + lamports, "the decayed score plus the new star");
    assert_eq!(t.stars, 4, "the count only grows");
    assert_eq!(star_score_at(&t, NOW + 100 * 86_400), 0, "faded away after a hundred days");
    // a clock standing still or running backwards leaves the score
    assert_eq!(star_score_at(&t, NOW), t.score);
}

#[test]
fn a_payout_rounds_down_where_the_floor_rounds_up() {
    for spend in [1u64, 1_000, 20_000_000, 104_000_000, 5_000_000_000] {
        let pay = payout_from_reserves(spend, RQ, RB).unwrap();
        let floor = floor_from_reserves(spend, RQ, RB, 0).unwrap();
        assert!(pay <= floor && floor - pay <= 1, "spend {spend}: payout {pay}, floor {floor}");
    }
    // one spend whose division leaves a remainder holds the direction itself
    assert_eq!(payout_from_reserves(1, RQ, RB).unwrap() + 1, floor_from_reserves(1, RQ, RB, 0).unwrap(), "a payout rounds DOWN where the floor rounds UP");
    assert!(payout_from_reserves(1, 0, RB).is_err());
    assert!(payout_from_reserves(u64::MAX, RQ, RB).is_ok(), "u128 inside");
}

#[test]
fn the_rebate_is_the_fewest_nippin_of_the_hour_and_the_live_reading() {
    let h = honest_hour(NOW);
    let fee = 4_500_000u64;   // 0.45% of a one-SOL trade
    let honest = payout_from_reserves(fee, RQ, RB).unwrap();
    // every slot of the honest hour holds the live reading: the rebate is the plain payout
    let r = rebate_nippin(&h, NOW, RQ, RB, fee).unwrap();
    assert_eq!(r, honest);
    // one recorded minute in which NIPPIN was expensive throughout lowers it, whatever the live reading says
    let (mq, mb) = pumped(400_000_000_000);
    let mut h_minute = empty_history();
    for m in 0..HISTORY_BUCKETS as i64 {
        let (q, b) = if m == 30 { (mq, mb) } else { (RQ, RB) };
        record_sample(&mut h_minute, NOW - m * BUCKET_SECONDS, q, b).unwrap();
    }
    let r_minute = rebate_nippin(&h_minute, NOW, RQ, RB, fee).unwrap();
    assert_eq!(r_minute, payout_from_reserves(fee, mq, mb).unwrap(), "the fewest of the hour");
    assert!(r_minute < r / 2);
    // a pumped live reading (NIPPIN expensive) lowers the rebate
    let (pq, pb) = pumped(400_000_000_000);
    let r_pumped = rebate_nippin(&h, NOW, pq, pb, fee).unwrap();
    assert!(r_pumped < r / 2, "the pump halves what the fee buys: {r_pumped} vs {r}");
    // a dumped live reading (NIPPIN cheap) does NOT raise it above the hour's fewest
    let (dq, db) = dumped(RB / 2);
    let r_dumped = rebate_nippin(&h, NOW, dq, db, fee).unwrap();
    assert_eq!(r_dumped, r, "the hour's worst rate for the receiver bounds it");
    // the whole-transfer rule: the rebate is the transfer's worth, one to one
    assert_eq!(REBATE_BPS_OF_FEE_TRANSFER, 10_000);
    // a zero fee is a zero rebate
    assert_eq!(rebate_nippin(&h, NOW, RQ, RB, 0).unwrap(), 0);
}

#[test]
fn below_thirty_slots_nobody_is_rewarded() {
    // Zero instead of a refusal — the trade must land
    let mut h = empty_history();
    for m in 0..29i64 {
        record_sample(&mut h, NOW - m * 60, RQ, RB).unwrap();
    }
    assert_eq!(rebate_nippin(&h, NOW, RQ, RB, 4_500_000).unwrap(), 0, "twenty-nine slots: nothing, and no error");
    record_sample(&mut h, NOW - 29 * 60, RQ, RB).unwrap();
    let r = rebate_nippin(&h, NOW, RQ, RB, 4_500_000).unwrap();
    assert!(r > 0, "thirty slots: rewarded");
    assert_eq!(r, payout_from_reserves(4_500_000, RQ, RB).unwrap(), "the hour's samples are all alike: the plain payout");
}

#[test]
fn the_rebate_is_worth_at_most_the_app_fee() {
    // for the app fee of a trade (0.45% of it) a trader gets at most that fee's worth back in
    // NIPPIN
    let h = honest_hour(NOW);
    let trade = 10_000_000_000u64;   // 10 SOL
    let app_fee = trade * 45 / 10_000;
    let r = rebate_nippin(&h, NOW, RQ, RB, app_fee).unwrap();
    let worth_back = (r as u128) * (RQ as u128) / (RB as u128);   // lamports the NIPPIN is worth at the live rate, roughly
    assert!(worth_back <= app_fee as u128, "the rebate is worth at most the app fee: {worth_back} vs {app_fee}");
}

#[test]
fn emit_star_score_table() {
    // read by the app's stress6: the score's decay at a few ages, the same arithmetic the
    // mirror runs
    println!("STAR_SCORE_TABLE_BEGIN");
    let x = 1_000_000_000_000u64;
    for dt in [0i64, 60, 1_800, 3_600, 43_200, 86_400, 100_000, 172_800, 604_800, 2_592_000] {
        println!("{dt} {}", decay(x, dt));
    }
    println!("STAR_SCORE_TABLE_END");
}

// =====================================================================
// The clock, the ring and the reference against each other
// =====================================================================

/// A ring in a random state: a random sequence of advances and bookings.
fn random_ring(seed: &mut u64, t0: i64) -> (Stats, i64) {
    let mut rnd = || xorshift(seed);
    let mut st = Stats::default();
    let mut t = t0;
    allowance_advance(&mut st, t);
    for _ in 0..(1 + rnd() % 30) {
        t += (rnd() % 1_200) as i64;             // up to twenty minutes on
        allowance_advance(&mut st, t);
        // bookings sized against the allowance, so the ring reaches the edge: a random slice
        // of it, or exactly what is left minus one minimum (the clock's boundary), or all of it
        let a = allowance_of(RQ);
        let left = a.saturating_sub(allowance_paid(&st));
        match rnd() % 4 {
            0 => {}
            1 => allowance_book(&mut st, t, left.saturating_sub(MIN_BURN_LAMPORTS)),
            2 => allowance_book(&mut st, t, left),
            _ => allowance_book(&mut st, t, rnd() % (a / 2)),
        }
    }
    (st, t)
}

/// `burnable_at` reads the ring through `allowance_paid_at(stats, t)` WITHOUT advancing it; the
/// burn advances it and sums (`allowance_advance` + `allowance_paid`). The two must agree at
/// every later time, or the clock and the burn would disagree about the allowance.
#[test]
fn allowance_paid_at_is_what_advancing_the_ring_would_count() {
    let mut seed = 0x1234_5678_9abc_def0u64;
    let mut cases = 0;
    for _ in 0..3_000 {
        let (st, head_t) = random_ring(&mut seed, NOW);
        for dt in [0i64, 1, 59, 299, 300, 301, 1_799, 1_800, 3_599, 3_600, 3_601, 3_899, 3_900, 3_901, 7_200, 86_400] {
            let t = head_t + dt;
            let lazy = allowance_paid_at(&st, t);
            let mut adv = st.clone();
            allowance_advance(&mut adv, t);
            let eager = allowance_paid(&adv);
            assert_eq!(lazy, eager, "ring head {} at t = head + {dt}: lazy {lazy} vs advanced {eager}", st.allowance_head);
            cases += 1;
        }
    }
    assert!(cases > 40_000);
}

/// The clock's question ("is a burn of the minimum possible?") against the pricing's answer
/// (`price_burn` of the minimum at discount 0): where do they disagree, and in which direction?
/// EXACT agreement is asserted only when the burn's own sample cannot change the coverage and
/// the base cannot move. The clock never says yes where the burn is refused; it says no where
/// the burn passes only when the burn's own sample completes the coverage.
#[test]
fn the_clock_and_the_pricing_agree_on_whether_a_minimum_burn_is_possible() {
    let mut seed = 0x0bad_cafe_f00d_0001u64;
    let (mut exact, mut clock_yes_burn_no, mut clock_no_burn_yes) = (0u32, 0u32, 0u32);
    for _ in 0..4_000 {
        let t0 = NOW + (xorshift(&mut seed) % 100_000) as i64 * 60;
        let mut h = empty_history();
        // some of the last 20..65 minutes recorded (oldest first, as on chain), so slots at and
        // beyond the sixty-minute edge exist; the current minute only when chosen
        let n = 20 + xorshift(&mut seed) % 46;
        for m in (1..=n as i64).rev() { if xorshift(&mut seed) % 5 != 0 { record_sample(&mut h, t0 - m * 60, RQ, RB).unwrap(); } }
        let now = t0 + (xorshift(&mut seed) % 60) as i64;
        let current_minute_recorded = xorshift(&mut seed) % 2 == 0;
        if current_minute_recorded { record_sample(&mut h, now, RQ, RB).unwrap(); }
        let (mut st, _) = random_ring(&mut seed, now - 7_200);
        allowance_base_update(&mut st, now - 3_600, RQ);   // the base an hour old: the hour's min RQ keeps it within the cap
        set_vault_funded(&mut st, &WSOL_MINT, MIN_BURN_LAMPORTS);
        let clock = burn_possible(&st, &h, now);
        let mut h2 = h.clone(); let mut st2 = st.clone();
        let burn = price_burn(&mut h2, &mut st2, now, RQ, RB, MIN_BURN_LAMPORTS, 0).is_ok();
        match (clock, burn) {
            (true, false) => clock_yes_burn_no += 1,
            (false, true) => { clock_no_burn_yes += 1; assert!(!current_minute_recorded, "the clock said no, the burn passed, and the burn's own sample was not the difference"); }
            _ => { exact += 1; }
        }
        if current_minute_recorded { assert_eq!(clock, burn, "with the current minute recorded and a stable base the two must agree"); }
    }
    assert_eq!(clock_yes_burn_no, 0, "the clock must never run while the minimum burn would be refused (with a stable base)");
    assert!(exact > 3_000 && clock_no_burn_yes > 0, "the cases must reach both: {exact} agree, {clock_no_burn_yes} where the burn's own sample completes the coverage");
}

/// A dumped sample inside the hour lowers the base at the next burn. The clock is computed on
/// the base the next burn WOULD set, so it closes at the touch and stays closed for as long as
/// the sample is in the hour.
#[test]
fn a_dumped_sample_keeps_the_clock_closed_while_it_is_in_the_hour() {
    let mut h = honest_hour(NOW - 60);
    let mut st = funded_stats();
    // the base from an honest hour; the ring already holds all but one minimum of the allowance
    allowance_base_update(&mut st, NOW - 3_600, RQ);
    allowance_advance(&mut st, NOW);
    allowance_book(&mut st, NOW, allowance_of(RQ) - MIN_BURN_LAMPORTS);
    assert!(burn_possible(&st, &h, NOW), "one minimum still fits on the honest base");
    // a whale sells 10% of the pool's NIPPIN in and records it (one transaction, bought back after)
    let (gq, gb) = dumped(RB / 10);
    record_sample(&mut h, NOW, gq, gb).unwrap();
    assert!(!burn_possible(&st, &h, NOW), "the clock says no: the base the next burn would set has no minimum left");
    let r = price_burn(&mut h.clone(), &mut st.clone(), NOW, RQ, RB, MIN_BURN_LAMPORTS, 0);
    assert!(r.is_err(), "and the burn is refused: the base dropped to the dumped reading, the allowance with it");
    assert_eq!(ramp_touch(&mut st, &h, NOW), 0);
    assert_eq!(st.ramp_open_since, 0, "closed at the touch");
    for m in 1..=59 { trade(&mut h, &mut st, NOW + m * 60); }   // the hour stays recorded, honestly
    assert!(price_burn(&mut h.clone(), &mut st.clone(), NOW + 3_540, RQ, RB, MIN_BURN_LAMPORTS, 0).is_err(), "still refused: the dumped sample is in the hour");
    assert_eq!(ramp_touch(&mut st, &h, NOW + 3_540), 0, "59 minutes later the clock has not run: nothing could be burned");
    assert_eq!(st.ramp_open_since, 0);
}

/// The reference mark. The attacker buys SOL on Raydium inside the transaction (the pool as read
/// at slot 466,000,346: 99,121.80 SOL against 8,844,108 USDC), which lowers the lamports a USDC
/// spend converts to; against the hour's recorded references it cannot.
const SNAP_SOL: u64 = 99_121_803_671_745;
const SNAP_USDC: u64 = 8_844_108_152_459;
/// The reference after `x_in` USDC are swapped in (fee 0.25% on the input stays in the pool).
fn moved_reference(x_in: u64) -> (u64, u64) {
    let k = SNAP_SOL as u128 * SNAP_USDC as u128;
    let x_eff = x_in as u128 * 9_975 / 10_000;
    let s1 = k / (SNAP_USDC as u128 + x_eff);
    (s1 as u64, SNAP_USDC + x_in)
}

#[test]
fn a_reference_moved_inside_the_transaction_lowers_the_live_conversion_but_not_the_hours() {
    let honest = usdc_to_lamports(MIN_BURN_USDC, SNAP_SOL, SNAP_USDC).unwrap();
    let (s1, u1) = moved_reference(10_000_000_000_000);                // 10M USDC in
    assert!(s1 >= MIN_REF_SOL_RESERVE && u1 >= MIN_REF_USDC_RESERVE, "the minimums do not notice");
    let live = usdc_to_lamports(MIN_BURN_USDC, s1, u1).unwrap();
    assert!(live * 100 < honest * 25, "the live conversion fell by more than three quarters: {live} vs {honest}");
    // an hour recorded with the honest reference, then the attacker's minute
    let mut h = empty_history();
    for m in (1..=59i64).rev() { record_sample(&mut h, NOW - m * 60, RQ, RB).unwrap(); record_reference(&mut h, NOW - m * 60, SNAP_SOL, SNAP_USDC); }
    record_sample(&mut h, NOW, RQ, RB).unwrap();
    record_reference(&mut h, NOW, s1, u1);
    let against_hour = usdc_to_lamports_against_hour(&h, NOW, MIN_BURN_USDC, s1, u1).unwrap();
    assert_eq!(against_hour, honest, "the hour's mark holds the honest conversion");
    // the other direction is allowed: a reference that genuinely moved to MORE lamports per USDC is taken live
    let (s2, u2) = (SNAP_SOL + SNAP_SOL / 10, SNAP_USDC);
    let more = usdc_to_lamports(MIN_BURN_USDC, s2, u2).unwrap();
    assert!(more > honest);
    assert_eq!(usdc_to_lamports_against_hour(&h, NOW, MIN_BURN_USDC, s2, u2).unwrap(), more);
    // a slot without a reference neither helps nor hurts
    let mut h2 = empty_history();
    for m in (0..=59i64).rev() { record_sample(&mut h2, NOW - m * 60, RQ, RB).unwrap(); }
    assert_eq!(usdc_to_lamports_against_hour(&h2, NOW, MIN_BURN_USDC, s1, u1).unwrap(), live, "no mark in the hour: the live pair");
    // and the mark ages out with the hour, like the price
    assert_eq!(usdc_to_lamports_against_hour(&h, NOW + 60 * 60, MIN_BURN_USDC, s1, u1).unwrap(), live);
}

#[test]
fn within_a_minute_only_a_higher_reference_replaces_and_a_new_minute_starts_empty() {
    let mut h = empty_history();
    record_sample(&mut h, NOW, RQ, RB).unwrap();
    let idx = bucket_of(NOW).1;
    assert_eq!((h.buckets[idx].ref_sol, h.buckets[idx].ref_usdc), (0, 0), "a fresh slot carries no reference");
    record_reference(&mut h, NOW + 1, SNAP_SOL, SNAP_USDC);
    let (s1, u1) = moved_reference(1_000_000_000_000);
    record_reference(&mut h, NOW + 2, s1, u1);                          // lower: ignored
    assert_eq!((h.buckets[idx].ref_sol, h.buckets[idx].ref_usdc), (SNAP_SOL, SNAP_USDC));
    record_reference(&mut h, NOW + 3, SNAP_SOL + 1, SNAP_USDC);          // higher: taken
    assert_eq!(h.buckets[idx].ref_sol, SNAP_SOL + 1);
    record_reference(&mut h, NOW + 4, 0, 0);                             // nothing: ignored
    assert_eq!(h.buckets[idx].ref_sol, SNAP_SOL + 1);
    record_reference(&mut h, NOW + 60, SNAP_SOL * 2, SNAP_USDC);         // another minute, no slot yet: ignored
    assert_eq!(h.buckets[bucket_of(NOW + 60).1].ref_usdc, 0);
    record_sample(&mut h, NOW + 60 * 60, RQ, RB).unwrap();               // the slot reused an hour later starts empty
    assert_eq!((h.buckets[idx].ref_sol, h.buckets[idx].ref_usdc), (0, 0));
}

// =====================================================================
// The rebate bound to the trade, the top-level rule, the thin hour paying nothing, the low mark
// =====================================================================

fn sys_transfer(from: &Pubkey, to: &Pubkey, lamports: u64) -> TopIx {
    let mut data = vec![2u8, 0, 0, 0];
    data.extend_from_slice(&lamports.to_le_bytes());
    TopIx { program_id: anchor_lang::solana_program::system_program::ID, accounts: vec![(*from, true), (*to, false)], data }
}
fn usdc_transfer(from_account: &Pubkey, to_account: &Pubkey, authority: &Pubkey, amount: u64, checked: bool) -> TopIx {
    let mut data = vec![if checked { 12u8 } else { 3u8 }];
    data.extend_from_slice(&amount.to_le_bytes());
    if checked { data.push(6); }
    let accounts = if checked {
        vec![(*from_account, false), (USDC_MINT, false), (*to_account, false), (*authority, true)]
    } else {
        vec![(*from_account, false), (*to_account, false), (*authority, true)]
    };
    TopIx { program_id: USDC_TOKEN_PROGRAM, accounts, data }
}
fn reward_ix() -> TopIx {
    let disc = <crate::instruction::RewardTrade as anchor_lang::Discriminator>::DISCRIMINATOR;
    TopIx { program_id: crate::ID, accounts: vec![], data: disc.to_vec() }
}
fn swap_data(amount_in: u64, minimum_out: u64) -> Vec<u8> {
    let mut d = METEORA_SWAP_DISCRIMINATOR.to_vec();
    d.extend_from_slice(&amount_in.to_le_bytes());
    d.extend_from_slice(&minimum_out.to_le_bytes());
    d
}
/// A DBC `swap` as the SDK builds it: the 15 accounts in the IDL's order.
fn dbc_swap(config: Pubkey, pool: Pubkey, input: Pubkey, output: Pubkey, base: Pubkey, quote: Pubkey, payer: Pubkey, signs: bool, quote_program: Pubkey, amount_in: u64, min_out: u64) -> TopIx {
    let k = Pubkey::new_unique;
    TopIx {
        program_id: DBC_PROGRAM,
        accounts: vec![(k(), false), (config, false), (pool, false), (input, false), (output, false), (k(), false), (k(), false),
            (base, false), (quote, false), (payer, signs), (NIPPIN_TOKEN_PROGRAM, false), (quote_program, false), (DBC_PROGRAM, false), (k(), false), (DBC_PROGRAM, false)],
        data: swap_data(amount_in, min_out),
    }
}
/// A DAMM v2 `swap` as the SDK builds it: 14 accounts.
fn damm_swap(pool: Pubkey, input: Pubkey, output: Pubkey, mint_a: Pubkey, mint_b: Pubkey, payer: Pubkey, signs: bool, program_a: Pubkey, program_b: Pubkey, amount_in: u64, min_out: u64) -> TopIx {
    let k = Pubkey::new_unique;
    TopIx {
        program_id: DAMM_V2_PROGRAM,
        accounts: vec![(k(), false), (pool, false), (input, false), (output, false), (k(), false), (k(), false),
            (mint_a, false), (mint_b, false), (payer, signs), (program_a, false), (program_b, false), (DAMM_V2_PROGRAM, false), (k(), false), (DAMM_V2_PROGRAM, false)],
        data: swap_data(amount_in, min_out),
    }
}
fn launch_pool_bytes(config: &Pubkey, base_mint: &Pubkey, migrated: bool) -> Vec<u8> {
    let mut d = vec![0u8; 424];
    d[..8].copy_from_slice(&DBC_VIRTUAL_POOL_DISCRIMINATOR);
    d[72..104].copy_from_slice(config.as_ref());
    d[136..168].copy_from_slice(base_mint.as_ref());
    d[305] = migrated as u8;
    d
}

#[test]
fn fee_transfers_counted_per_currency_and_only_the_signers_to_the_wallet() {
    let trader = Pubkey::new_unique();
    let other = Pubkey::new_unique();
    let fee_usdc = associated_token_address(&APP_FEE_WALLET, &USDC_MINT, &USDC_TOKEN_PROGRAM);
    let traders_usdc = Pubkey::new_unique();
    let ixs = vec![
        sys_transfer(&trader, &APP_FEE_WALLET, 4_500_000),
        sys_transfer(&trader, &APP_FEE_WALLET, 500_000),                      // two transfers add up
        sys_transfer(&other, &APP_FEE_WALLET, 9_000_000),                     // another signer: not ours
        sys_transfer(&trader, &Pubkey::new_unique(), 9_000_000),              // a lookalike wallet: not the fee
        usdc_transfer(&traders_usdc, &fee_usdc, &trader, 1_000_000, false),   // Transfer
        usdc_transfer(&traders_usdc, &fee_usdc, &trader, 2_000_000, true),    // TransferChecked
        usdc_transfer(&traders_usdc, &fee_usdc, &other, 7_000_000, false),    // another authority
        usdc_transfer(&traders_usdc, &Pubkey::new_unique(), &trader, 7_000_000, false), // another destination
        reward_ix(),
    ];
    let f = fee_transfers_in(&ixs, &trader).unwrap();
    assert_eq!((f.lamports, f.usdc), (5_000_000, 3_000_000));
    // a transfer whose signer flag is off is not a transfer by the trader
    let mut unsigned = sys_transfer(&trader, &APP_FEE_WALLET, 1);
    unsigned.accounts[0].1 = false;
    assert_eq!(fee_transfers_in(&[unsigned], &trader).unwrap().lamports, 0);
    // wrong data shapes: a different system instruction, a short one
    let mut not_transfer = sys_transfer(&trader, &APP_FEE_WALLET, 1);
    not_transfer.data[0] = 3;
    assert_eq!(fee_transfers_in(&[not_transfer], &trader).unwrap().lamports, 0);
    let mut short = sys_transfer(&trader, &APP_FEE_WALLET, 1);
    short.data.pop();
    assert_eq!(fee_transfers_in(&[short], &trader).unwrap().lamports, 0);
    // two rewards in the list: refused
    let two = vec![reward_ix(), sys_transfer(&trader, &APP_FEE_WALLET, 1), reward_ix()];
    assert!(matches!(fee_transfers_in(&two, &trader), Err(e) if e == BurnError::RewardTwice.into()));
    // the fee wallet paying itself is no fee at all
    let selfie = vec![sys_transfer(&APP_FEE_WALLET, &APP_FEE_WALLET, 1_000_000_000), reward_ix()];
    let f = fee_transfers_in(&selfie, &APP_FEE_WALLET).unwrap();
    assert_eq!((f.lamports, f.usdc), (0, 0));
}

#[test]
fn the_reward_must_be_the_current_top_level_instruction() {
    let trader = Pubkey::new_unique();
    let ixs = vec![sys_transfer(&trader, &APP_FEE_WALLET, 1), reward_ix(), TopIx { program_id: Pubkey::new_unique(), accounts: vec![], data: vec![1, 2, 3] }];
    assert!(is_top_level_reward(&ixs, 1), "the reward's own index");
    assert!(!is_top_level_reward(&ixs, 0), "the transfer");
    assert!(!is_top_level_reward(&ixs, 2), "a wrapper program that would CPI into us — the pot-draining case");
    assert!(!is_top_level_reward(&ixs, 3), "beyond the list");
    // our program id with another instruction's data is not a reward either
    let mut other = reward_ix();
    other.data[0] ^= 0xff;
    assert!(!is_top_level_reward(&[other], 0));
}

#[test]
fn a_launch_pool_is_a_dbc_pool_of_one_of_the_two_configs() {
    let base = Pubkey::new_unique();
    let ok = launch_pool_bytes(&CONFIG_SOL, &base, false);
    let p = parse_launch_pool(&DBC_PROGRAM, &ok).expect("a pool of the SOL config");
    assert_eq!((p.config, p.base_mint, p.migrated), (CONFIG_SOL, base, false));
    let m = parse_launch_pool(&DBC_PROGRAM, &launch_pool_bytes(&CONFIG_USDC, &base, true)).unwrap();
    assert!(m.migrated && m.config == CONFIG_USDC);
    assert!(parse_launch_pool(&DAMM_V2_PROGRAM, &ok).is_none(), "not owned by the DBC program");
    assert!(parse_launch_pool(&DBC_PROGRAM, &ok[..423]).is_none(), "wrong length");
    let mut wrong_disc = ok.clone();
    wrong_disc[0] ^= 1;
    assert!(parse_launch_pool(&DBC_PROGRAM, &wrong_disc).is_none(), "not a virtual pool");
    assert!(parse_launch_pool(&DBC_PROGRAM, &launch_pool_bytes(&Pubkey::new_unique(), &base, true)).is_none(), "somebody else's config");
}

#[test]
fn trades_in_the_curve_buy_and_sell_by_the_quote_account() {
    let trader = Pubkey::new_unique();
    let other = Pubkey::new_unique();
    let base = Pubkey::new_unique();
    let pool = Pubkey::new_unique();
    let lp = LaunchPool { config: CONFIG_SOL, base_mint: base, migrated: false };
    let wsol = associated_token_address(&trader, &WSOL_MINT, &WSOL_TOKEN_PROGRAM);
    let token = associated_token_address(&trader, &base, &NIPPIN_TOKEN_PROGRAM);
    // a buy: WSOL in, the token out — the quote amount is amount_in
    let buy = dbc_swap(CONFIG_SOL, pool, wsol, token, base, WSOL_MINT, trader, true, WSOL_TOKEN_PROGRAM, 1_000_000_000, 29_000_000_000_000);
    let t = trades_in(&[buy.clone()], &trader, &pool, &lp).unwrap();
    assert_eq!((t.lamports, t.usdc), (1_000_000_000, 0));
    // a sell: the token in, WSOL out — the quote amount is minimum_amount_out (the app's fee base)
    let sell = dbc_swap(CONFIG_SOL, pool, token, wsol, base, WSOL_MINT, trader, true, WSOL_TOKEN_PROGRAM, 29_000_000_000_000, 123_456_789);
    assert_eq!(trades_in(&[sell.clone()], &trader, &pool, &lp).unwrap().lamports, 123_456_789);
    // two swaps add up
    assert_eq!(trades_in(&[buy.clone(), sell], &trader, &pool, &lp).unwrap().lamports, 1_123_456_789);
    // not counted: another payer, the payer not signing, another pool, another config, another
    // base mint, the wrong quote mint, a token account that is neither of the trader's quote
    // accounts, wrong data
    assert_eq!(trades_in(&[dbc_swap(CONFIG_SOL, pool, wsol, token, base, WSOL_MINT, other, true, WSOL_TOKEN_PROGRAM, 1, 1)], &trader, &pool, &lp).unwrap().lamports, 0, "another payer");
    assert_eq!(trades_in(&[dbc_swap(CONFIG_SOL, pool, wsol, token, base, WSOL_MINT, trader, false, WSOL_TOKEN_PROGRAM, 1, 1)], &trader, &pool, &lp).unwrap().lamports, 0, "not signing");
    assert_eq!(trades_in(&[dbc_swap(CONFIG_SOL, Pubkey::new_unique(), wsol, token, base, WSOL_MINT, trader, true, WSOL_TOKEN_PROGRAM, 1, 1)], &trader, &pool, &lp).unwrap().lamports, 0, "another pool than the launch pool");
    assert_eq!(trades_in(&[dbc_swap(CONFIG_USDC, pool, wsol, token, base, WSOL_MINT, trader, true, WSOL_TOKEN_PROGRAM, 1, 1)], &trader, &pool, &lp).unwrap().lamports, 0, "the other config");
    assert_eq!(trades_in(&[dbc_swap(CONFIG_SOL, pool, wsol, token, Pubkey::new_unique(), WSOL_MINT, trader, true, WSOL_TOKEN_PROGRAM, 1, 1)], &trader, &pool, &lp).unwrap().lamports, 0, "another base mint");
    assert_eq!(trades_in(&[dbc_swap(CONFIG_SOL, pool, wsol, token, base, USDC_MINT, trader, true, WSOL_TOKEN_PROGRAM, 1, 1)], &trader, &pool, &lp).unwrap().lamports, 0, "the wrong quote mint");
    assert_eq!(trades_in(&[dbc_swap(CONFIG_SOL, pool, Pubkey::new_unique(), Pubkey::new_unique(), base, WSOL_MINT, trader, true, WSOL_TOKEN_PROGRAM, 1, 1)], &trader, &pool, &lp).unwrap().lamports, 0, "neither leg is the trader's quote account");
    let mut swap2 = buy.clone();
    swap2.data[0] ^= 1;
    assert_eq!(trades_in(&[swap2], &trader, &pool, &lp).unwrap().lamports, 0, "not `swap`");
    let mut short = buy.clone();
    short.data.pop();
    assert_eq!(trades_in(&[short], &trader, &pool, &lp).unwrap().lamports, 0, "not 24 bytes");
    let mut few = buy;
    few.accounts.truncate(11);
    assert_eq!(trades_in(&[few], &trader, &pool, &lp).unwrap().lamports, 0, "too few accounts");
    // the USDC config counts in USDC
    let lpu = LaunchPool { config: CONFIG_USDC, base_mint: base, migrated: false };
    let usdc_acc = associated_token_address(&trader, &USDC_MINT, &USDC_TOKEN_PROGRAM);
    let t = trades_in(&[dbc_swap(CONFIG_USDC, pool, usdc_acc, token, base, USDC_MINT, trader, true, USDC_TOKEN_PROGRAM, 50_000_000, 1)], &trader, &pool, &lpu).unwrap();
    assert_eq!((t.lamports, t.usdc), (0, 50_000_000));
}

#[test]
fn trades_in_the_pool_need_the_migrated_launch_pool_and_the_derived_damm_pool() {
    let trader = Pubkey::new_unique();
    let base = Pubkey::new_unique();
    let launch_pool = Pubkey::new_unique();
    let migrated = LaunchPool { config: CONFIG_SOL, base_mint: base, migrated: true };
    let on_curve = LaunchPool { config: CONFIG_SOL, base_mint: base, migrated: false };
    let damm = damm_pool_address(&base, &WSOL_MINT);
    assert_eq!(damm, damm_pool_address(&WSOL_MINT, &base), "the pair either way round");
    let wsol = associated_token_address(&trader, &WSOL_MINT, &WSOL_TOKEN_PROGRAM);
    let token = associated_token_address(&trader, &base, &NIPPIN_TOKEN_PROGRAM);
    // base as token A, quote as token B (the migration's order) — a buy
    let buy = damm_swap(damm, wsol, token, base, WSOL_MINT, trader, true, NIPPIN_TOKEN_PROGRAM, WSOL_TOKEN_PROGRAM, 2_000_000_000, 1);
    assert_eq!(trades_in(&[buy.clone()], &trader, &launch_pool, &migrated).unwrap().lamports, 2_000_000_000);
    // the pair the other way round — a sell
    let sell = damm_swap(damm, token, wsol, WSOL_MINT, base, trader, true, WSOL_TOKEN_PROGRAM, NIPPIN_TOKEN_PROGRAM, 1, 777);
    assert_eq!(trades_in(&[sell], &trader, &launch_pool, &migrated).unwrap().lamports, 777);
    // not counted: the launch pool not migrated, another DAMM pool (a foreign pool of the same mints), another payer
    assert_eq!(trades_in(&[buy.clone()], &trader, &launch_pool, &on_curve).unwrap().lamports, 0, "still on the curve: no pool trade");
    assert_eq!(trades_in(&[damm_swap(Pubkey::new_unique(), wsol, token, base, WSOL_MINT, trader, true, NIPPIN_TOKEN_PROGRAM, WSOL_TOKEN_PROGRAM, 1, 1)], &trader, &launch_pool, &migrated).unwrap().lamports, 0, "not the migration's pool");
    assert_eq!(trades_in(&[damm_swap(damm, wsol, token, base, WSOL_MINT, Pubkey::new_unique(), true, NIPPIN_TOKEN_PROGRAM, WSOL_TOKEN_PROGRAM, 1, 1)], &trader, &launch_pool, &migrated).unwrap().lamports, 0, "another payer");
    assert_eq!(trades_in(&[damm_swap(damm, wsol, token, Pubkey::new_unique(), WSOL_MINT, trader, true, NIPPIN_TOKEN_PROGRAM, WSOL_TOKEN_PROGRAM, 1, 1)], &trader, &launch_pool, &migrated).unwrap().lamports, 0, "another token");
}

#[test]
fn the_cap_is_the_app_fee_of_the_trade_rounded_down() {
    assert_eq!(APP_FEE_BPS, 45);
    assert_eq!(app_fee_cap(1_000_000_000), 4_500_000, "0.45% of a SOL");
    assert_eq!(app_fee_cap(123_456_789), 555_555, "rounded down, as the app's appFeeOn");
    assert_eq!(app_fee_cap(0), 0);
    assert_eq!(app_fee_cap(u64::MAX), ((u64::MAX as u128) * 45 / 10_000) as u64, "no overflow at the top");
}

#[test]
fn the_low_mark_takes_the_fewest_lamports_per_usdc_of_the_hour() {
    let mut h = empty_history();
    for m in (0..=40i64).rev() { record_sample(&mut h, NOW - m * 60, RQ, RB).unwrap(); }
    record_reference(&mut h, NOW - 30 * 60 + 1, SNAP_SOL, SNAP_USDC);
    let (s_low, u_low) = moved_reference(10_000_000_000_000);           // 10M USDC in: fewer lamports per USDC
    record_reference(&mut h, NOW - 20 * 60 + 1, s_low, u_low);
    let (s_high, u_high) = (SNAP_SOL + SNAP_SOL / 10, SNAP_USDC);        // 10% more lamports per USDC
    // the burn's mark: the highest; the rebate's: the lowest
    assert_eq!(reference_mark(&h, NOW, s_high, u_high), (s_high, u_high));
    assert_eq!(reference_mark_low(&h, NOW, s_high, u_high), (s_low, u_low));
    let fee_usdc = 10_000_000u64;                                        // a 10 USDC fee
    let low = usdc_to_lamports_against_hour_low(&h, NOW, fee_usdc, s_high, u_high).unwrap();
    let high = usdc_to_lamports_against_hour(&h, NOW, fee_usdc, s_high, u_high).unwrap();
    assert!(low < high, "the receiver gets the fewer lamports: {low} < {high}");
    assert_eq!(low, usdc_to_lamports_floor(fee_usdc, s_low, u_low).unwrap());
    // the rebate's conversion rounds down where the burn's rounds up: 1 USDC unit at 3 lamports per 2 units
    assert_eq!((usdc_to_lamports_floor(1, 3, 2).unwrap(), usdc_to_lamports(1, 3, 2).unwrap()), (1, 2));
    // a live pair below every recorded one is the mark; with no recorded pair at all it is the only one
    let (s_floor, u_floor) = moved_reference(50_000_000_000_000);
    assert_eq!(reference_mark_low(&h, NOW, s_floor, u_floor), (s_floor, u_floor));
    let h2 = empty_history();
    assert_eq!(reference_mark_low(&h2, NOW, SNAP_SOL, SNAP_USDC), (SNAP_SOL, SNAP_USDC));
    // and it ages out with the hour, like the high mark
    assert_eq!(reference_mark_low(&h, NOW + 60 * 60, s_high, u_high), (s_high, u_high));
}

#[test]
fn create_pot_carries_the_path_for_a_pre_funded_address() {
    // `create_pot` needs the system program, so a unit test holds the shape of its source: the
    // three-step path exists beside create_account. The rehearsal runs it on a validator.
    let src = include_str!("lib.rs");
    let create_pot = &src[src.find("fn create_pot").unwrap()..];
    let create_pot = &create_pot[..create_pot.find("\n}\n").unwrap()];
    assert!(create_pot.contains("system_instruction::create_account("), "the plain path for an untouched address");
    assert!(create_pot.contains("system_instruction::allocate(") && create_pot.contains("system_instruction::assign("), "allocate + assign for a pre-funded one");
    assert!(create_pot.contains("if current == 0 {"), "chosen by the address's lamports");
}

#[test]
fn a_bare_fee_transfer_earns_nothing_and_a_trade_counts_at_most_its_app_fee() {
    // a bare fee transfer is no trade — `trades_in` counts nothing, so the handler refuses with
    // NoTrade before any pricing.
    let trader = Pubkey::new_unique();
    let pool = Pubkey::new_unique();
    let lp = LaunchPool { config: CONFIG_SOL, base_mint: Pubkey::new_unique(), migrated: false };
    let bare = vec![sys_transfer(&trader, &APP_FEE_WALLET, 1_000_000_000), reward_ix()];
    assert_eq!(fee_transfers_in(&bare, &trader).unwrap().lamports, 1_000_000_000, "the transfer is seen");
    let t = trades_in(&bare, &trader, &pool, &lp).unwrap();
    assert_eq!((t.lamports, t.usdc), (0, 0), "but there is no trade to count it against");
    // with a trade the transfer counts up to 0.45% of it, whatever was sent
    assert_eq!(app_fee_cap(10_000_000_000), 45_000_000, "on a 10 SOL trade at most 0.045 SOL of fee counts");
}

#[test]
fn emit_rebate_table() {
    // Read by the app's stress6. A MIXED hour — honest slots, a pumped stretch (NIPPIN
    // expensive) and a dumped stretch (NIPPIN cheap) — so the fewest NIPPIN of the hour differs
    // from the most; the rebate at several fees and live readings; the payout's rounding at odd
    // spends; the thirty-slot rule (29 slots pay nothing, no error). Every row is the program's
    // own answer.
    let mut h = empty_history();
    for m in 0..HISTORY_BUCKETS as i64 {
        let (q, b) = if (10..20).contains(&m) { pumped(400_000_000_000) } else if (30..35).contains(&m) { dumped(RB / 2) } else { (RQ, RB) };
        record_sample(&mut h, NOW - m * BUCKET_SECONDS, q, b).unwrap();
    }
    println!("REBATE_TABLE_BEGIN");
    for s in h.buckets.iter() {
        println!("RSAMPLE {} {} {}", s.minute, s.reserve_quote, s.reserve_base);
    }
    for spend in [1u64, 7, 1_000, 4_500_001, 20_000_000, 104_000_000, 5_000_000_000] {
        println!("PAYOUT {spend} {RQ} {RB} {}", payout_from_reserves(spend, RQ, RB).unwrap());
    }
    let (pq, pb) = pumped(400_000_000_000);
    let (dq, db) = dumped(RB / 2);
    for (lq, lb) in [(RQ, RB), (pq, pb), (dq, db)] {
        for fee in [0u64, 1, 4_500_000, 4_500_001, 45_000_000, 225_000_000, 1_000_000_000_000] {
            println!("REBATE {NOW} {lq} {lb} {fee} {}", rebate_nippin(&h, NOW, lq, lb, fee).unwrap());
        }
    }
    // the thirty-slot rule: 29 slots pay nothing, 30 pay
    let mut thin = empty_history();
    for m in 0..29i64 { record_sample(&mut thin, NOW - m * 60, RQ, RB).unwrap(); }
    println!("THIN {NOW} 4500000 29 {}", rebate_nippin(&thin, NOW, RQ, RB, 4_500_000).unwrap());
    record_sample(&mut thin, NOW - 29 * 60, RQ, RB).unwrap();
    println!("THIN {NOW} 4500000 30 {}", rebate_nippin(&thin, NOW, RQ, RB, 4_500_000).unwrap());
    println!("REBATE_TABLE_END");
    // the cap: the app fee's share of a trade, rounded down
    println!("CAP_TABLE_BEGIN");
    for volume in [1u64, 999, 1_000_000_000, 123_456_789, 50_000_000_000, 1_000_000_000_000_000] {
        println!("{volume} {}", app_fee_cap(volume));
    }
    println!("CAP_TABLE_END");
}

// =====================================================================
// Four pins: the program-id half of the top-level rule, the sysvar reduction, the DAMM pool
// derivation, and a pump pool under its minimums, pinned as it IS.
// =====================================================================

/// A wrapper that puts OUR reward discriminator into its own instruction data is the
/// pot-draining shape; only the program id refuses it.
#[test]
fn a_wrapper_carrying_the_reward_discriminator_is_still_not_a_top_level_reward() {
    let disc = <crate::instruction::RewardTrade as anchor_lang::Discriminator>::DISCRIMINATOR;
    let disguised = TopIx { program_id: Pubkey::new_unique(), accounts: vec![], data: disc.to_vec() };
    assert!(!is_top_level_reward(&[disguised.clone()], 0), "another program's instruction with our discriminator as data");
    let mut longer = disguised;
    longer.data.push(5);
    assert!(!is_top_level_reward(&[longer], 0), "with a trailing byte, as the hostile wrapper sends it");
    // and the real thing, for contrast
    assert!(is_top_level_reward(&[reward_ix()], 0));
}

/// `top_level_instructions` reads the sysvar, which is the runtime's.
/// `construct_instructions_data` IS the runtime's serializer, so the reduction to `TopIx` —
/// program, (key, signer) per account, data — and the current index are pinned against the real
/// byte layout.
#[test]
fn top_level_instructions_reads_the_sysvar_as_the_runtime_writes_it() {
    use anchor_lang::solana_program::instruction::{BorrowedAccountMeta, BorrowedInstruction};
    use solana_instructions_sysvar::{construct_instructions_data, store_current_index_checked};
    let trader = Pubkey::new_unique();
    let other = Pubkey::new_unique();
    let pool = Pubkey::new_unique();
    let mut fee_data = vec![2u8, 0, 0, 0];
    fee_data.extend_from_slice(&4_500_000u64.to_le_bytes());
    let reward_disc = <crate::instruction::RewardTrade as anchor_lang::Discriminator>::DISCRIMINATOR.to_vec();
    // (program, [(key, signer, writable)], data) — the transaction as the runtime serialises it
    let ixs: Vec<(Pubkey, Vec<(Pubkey, bool, bool)>, Vec<u8>)> = vec![
        (anchor_lang::solana_program::system_program::ID, vec![(trader, true, true), (APP_FEE_WALLET, false, true)], fee_data),
        (DBC_PROGRAM, vec![(other, false, false), (pool, false, true), (trader, true, false)], swap_data(7, 9)),
        (crate::ID, vec![(trader, true, true)], reward_disc),
    ];
    let borrowed: Vec<BorrowedInstruction> = ixs.iter().map(|(program, accounts, data)| BorrowedInstruction {
        program_id: program,
        accounts: accounts.iter().map(|(k, s, w)| BorrowedAccountMeta { pubkey: k, is_signer: *s, is_writable: *w }).collect(),
        data,
    }).collect();
    let mut data = construct_instructions_data(&borrowed);
    store_current_index_checked(&mut data, 2).unwrap();
    let sysvar_key = solana_instructions_sysvar::ID;
    let owner = Pubkey::default();
    let mut lamports = 0u64;
    {
        let info = AccountInfo::new(&sysvar_key, false, false, &mut lamports, &mut data, &owner, false);
        let acc = UncheckedAccount::try_from(&info);
        let (top, current) = top_level_instructions(&acc).unwrap();
        assert_eq!(current, 2, "the index the runtime stored");
        assert_eq!(top.len(), 3);
        for (t, (program, accounts, d)) in top.iter().zip(ixs.iter()) {
            assert_eq!(t.program_id, *program);
            assert_eq!(&t.data, d);
            assert_eq!(t.accounts, accounts.iter().map(|(k, s, _)| (*k, *s)).collect::<Vec<_>>(), "the key and the SIGNER flag, nothing else");
        }
        assert_eq!(top[1].accounts[0], (other, false), "a non-signer stays a non-signer");
        assert_eq!(top[1].accounts[2], (trader, true));
        // the walks read the reduction
        assert!(is_top_level_reward(&top, current));
        assert!(!is_top_level_reward(&top, 1));
        assert_eq!(fee_transfers_in(&top, &trader).unwrap().lamports, 4_500_000);
    }
    // not the sysvar: refused before anything is read
    let wrong = Pubkey::new_unique();
    let mut lamports2 = 0u64;
    let mut data2 = data.clone();
    let info2 = AccountInfo::new(&wrong, false, false, &mut lamports2, &mut data2, &owner, false);
    assert!(top_level_instructions(&UncheckedAccount::try_from(&info2)).is_err());
}

/// The order of max/min in `damm_pool_address` (symmetry alone does not tell the two orders
/// apart): pinned against the cp-amm SDK's `derivePoolAddress` (1.5.1, IDL 0.2.5), computed for
/// the mainnet migration config `A8gM…`.
#[test]
fn the_damm_pool_address_is_the_sdks() {
    assert_eq!(DAMM_MIGRATION_CONFIG, pubkey!("A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck"), "the host pin is the mainnet config the SDK derivation below was run with");
    assert_eq!(damm_pool_address(&NIPPIN_MINT, &WSOL_MINT), pubkey!("DeqMXNVMdDigycWZyqz1xTFhhHEkHsmVhDTBVYXvFqZ1"));
    assert_eq!(damm_pool_address(&WSOL_MINT, &NIPPIN_MINT), pubkey!("DeqMXNVMdDigycWZyqz1xTFhhHEkHsmVhDTBVYXvFqZ1"));
    assert_eq!(damm_pool_address(&NIPPIN_MINT, &USDC_MINT), pubkey!("JAmCu9b5T9A1KT8QPSKK79U7PaK16UFUdNjU96cpFHve"));
}

/// A pinned pump pool under its minimum reserves still READS (the virtual-reserve guard is the
/// only soft one), and `record_sample` then refuses with `PoolTooThin` — the rider fails
/// instead of paying 0. In the app the `record_price` rider before it fails first on the same
/// reading, both are stripped, the trade lands; a hand-built transaction fails.
#[test]
fn a_pump_pool_under_its_minimums_reads_and_is_refused_by_record_sample() {
    let pool_key = PUMP_POOL;
    let quote_key = associated_token_address(&PUMP_POOL, &WSOL_MINT, &WSOL_TOKEN_PROGRAM);
    let base_key = associated_token_address(&PUMP_POOL, &NIPPIN_MINT, &NIPPIN_TOKEN_PROGRAM);
    let token_account = |amount: u64| { let mut d = vec![0u8; 165]; d[64..72].copy_from_slice(&amount.to_le_bytes()); d };
    let read = |quote_amount: u64, base_amount: u64| -> Result<Option<(u64, u64)>> {
        let mut pool_data = POOL_BYTES.to_vec();
        let mut quote_data = token_account(quote_amount);
        let mut base_data = token_account(base_amount);
        let (mut l0, mut l1, mut l2) = (1u64, 1u64, 1u64);
        let pool = AccountInfo::new(&pool_key, false, false, &mut l0, &mut pool_data, &PUMP_AMM_PROGRAM, false);
        let quote = AccountInfo::new(&quote_key, false, false, &mut l1, &mut quote_data, &WSOL_TOKEN_PROGRAM, false);
        let base = AccountInfo::new(&base_key, false, false, &mut l2, &mut base_data, &NIPPIN_TOKEN_PROGRAM, false);
        read_pump_reserves_or_paused(&UncheckedAccount::try_from(&pool), &UncheckedAccount::try_from(&quote), &UncheckedAccount::try_from(&base))
    };
    assert_eq!(read(RQ_VAULT, RB).unwrap(), Some((RQ, RB)), "the measured pool reads as the burn prices it");
    let correction = VIRTUAL.unsigned_abs() as u64;   // the 594,598 lamports pump subtracts from the vault
    let thin = read(MIN_POOL_QUOTE_RESERVE + correction - 1, RB).unwrap();
    assert_eq!(thin, Some((MIN_POOL_QUOTE_RESERVE - 1, RB)), "one lamport under a SOL of effective quote still READS (not paused)");
    let (q, b) = thin.unwrap();
    let mut history = empty_history();
    let code = match record_sample(&mut history, NOW, q, b).unwrap_err() {
        anchor_lang::error::Error::AnchorError(e) => e.error_code_number,
        other => panic!("not an Anchor error: {other:?}"),
    };
    assert_eq!(code, 7003, "and record_sample refuses it: PoolTooThin — the rider fails");
    assert!(read(1_000, RB).unwrap().is_none(), "a drained pool IS paused: the virtual correction exceeds 2% of it");
}
