//! Randomised properties of the pricing arithmetic, run against the REAL
//! functions of the program (this is an integration test, so it sees only
//! what the crate exports — exactly what the burn paths call).
//!
//! The unit tests in src/tests.rs pin named points: the measured pool, the
//! two ends of the ramp, one pumped hour. These throw tens of thousands of
//! random inputs at the same functions and check the properties that have
//! to hold for EVERY input, not the values at a few:
//!
//!   - more spend never owes less NIPPIN; more discount never owes more;
//!     a deeper quote side never owes more; more base never owes less
//!   - the two ceilings together overshoot the exact rational by at most
//!     one raw unit, and never undershoot it
//!   - USDC -> lamports rounds up by less than one lamport
//!   - the hourly allowance never pays out more than 2% of the base in
//!     any 60-minute window, whatever the sequence of burns, and a
//!     refused burn books nothing
//!   - the allowance base never exceeds the hour's minimum, never rises
//!     by more than 5% per hour of elapsed time (compounded per update)
//!     and never by more than 5% between two updates
//!   - a recording at a non-decreasing clock never changes a slot of a
//!     past minute, and the hour's coverage never falls below what it was
//!   - a recording never lowers the hour's mark EXCEPT in one case (a
//!     same-minute sample with a higher rate but a smaller k) — which is
//!     pinned here as a counter-example, so that "a writer can only raise
//!     the mark" is stated with its exact exception
//!
//! `emit_random_table` prints a table of random cases that
//! `differential.mts` reads and recomputes with lib/burn.ts, so the app's
//! mirror is checked on random inputs and not only on the hand-picked ones
//! of stress6.

// `::` because the crate also exports a module of the same name (the
// #[program] module), and a bare glob import is ambiguous between them.
use ::nippin_burn::{
    allowance_base_cap, allowance_base_update, allowance_of, allowance_paid, bucket_of, floor_from_reserves, history_scan,
    price_burn, rate_is_higher, record_sample, usdc_to_lamports, PriceHistory, PriceSample, Stats,
    ALLOWANCE_BUCKETS, ALLOWANCE_BUCKET_SECONDS, BUCKET_SECONDS, RAMP_MAX_BPS,
    HISTORY_BUCKETS, MIN_BURN_LAMPORTS, MIN_BURN_USDC, MIN_HISTORY_COVERAGE,
    MIN_POOL_BASE_RESERVE, MIN_POOL_QUOTE_RESERVE, MIN_REF_SOL_RESERVE, MIN_REF_USDC_RESERVE,
};

/// Coverage and the hour's best floor, off `history_scan`.
fn history_floor(history: &PriceHistory, now: i64, spend: u64, discount_bps: u64) -> anchor_lang::Result<(usize, u64)> {
    let s = history_scan(history, now, spend, discount_bps)?;
    Ok((s.coverage, s.best_floor))
}

/// The program has no fixed cap on one burn (the hourly allowance bounds
/// it), so the tests draw spends up to a hundred SOL and ten thousand USDC.
const MAX_SPEND: u64 = 100_000_000_000;
const MAX_SPEND_USDC: u64 = 10_000_000_000;

/// xorshift64*, seeded. Deterministic so a failure can be replayed.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
    fn range(&mut self, lo: u64, hi: u64) -> u64 {
        lo + self.below(hi - lo + 1)
    }
    fn chance(&mut self, one_in: u64) -> bool {
        self.below(one_in) == 0
    }
}

/// Reserves the program would accept, over a wide range, with a sprinkle
/// of the extremes (the minimums themselves, u64::MAX).
fn reserves(r: &mut Rng) -> (u64, u64) {
    if r.chance(50) {
        return match r.below(4) {
            0 => (MIN_POOL_QUOTE_RESERVE, MIN_POOL_BASE_RESERVE),
            1 => (u64::MAX, u64::MAX),
            2 => (MIN_POOL_QUOTE_RESERVE, u64::MAX),
            _ => (u64::MAX, MIN_POOL_BASE_RESERVE),
        };
    }
    // 1 SOL .. 10M SOL and 1M .. 10^13 NIPPIN (raw: six decimals)
    let q = r.range(MIN_POOL_QUOTE_RESERVE, 10_000_000_000_000_000);
    let b = r.range(MIN_POOL_BASE_RESERVE, 10_000_000_000_000_000_000);
    (q, b)
}

fn spend_sol(r: &mut Rng) -> u64 {
    match r.below(10) {
        0 => MIN_BURN_LAMPORTS,
        1 => MAX_SPEND,
        _ => r.range(MIN_BURN_LAMPORTS, MAX_SPEND),
    }
}

/// The discounts the ramp hands out (0 right after a burn, 2%, the full
/// 50%), and the whole range the arithmetic has to be sound for (a star is
/// priced at 0).
fn discount(r: &mut Rng) -> u64 {
    match r.below(10) {
        0 => 0,
        1 => 200,
        2 => RAMP_MAX_BPS,
        3 => 9_999,
        _ => r.range(0, 9_999),
    }
}

/// ceil(b * s * (10000 - m) / ((q + s) * 10000)) in exact u128 — the
/// rational the two-step ceiling in the program approximates.
fn exact_ceiling(spend: u64, q: u64, b: u64, m: u64) -> u128 {
    // b * s < 2^128 and (q + s) * 10000 < 2^79: both fit; the product
    // b * s * (10000 - m) can exceed u128 for the extremes, so split it.
    let num = (b as u128) * (spend as u128); // < 2^128
    let den = ((q as u128) + (spend as u128)) * 10_000u128;
    let c = (10_000 - m) as u128;
    // ceil(num * c / den) without forming num * c: num = a*den + r
    let a = num / den;
    let rem = num % den;
    // rem * c < den * c <= 2^79 * 2^14: fits
    let tail = rem * c;
    a * c + (tail + den - 1) / den
}

const N: usize = 50_000;

#[test]
fn more_spend_never_owes_less_nippin() {
    let mut r = Rng(0x9E37_79B9_7F4A_7C15);
    for _ in 0..N {
        let (q, b) = reserves(&mut r);
        let m = discount(&mut r);
        let s1 = spend_sol(&mut r);
        let s2 = spend_sol(&mut r);
        let (lo, hi) = if s1 <= s2 { (s1, s2) } else { (s2, s1) };
        let f_lo = floor_from_reserves(lo, q, b, m).unwrap();
        let f_hi = floor_from_reserves(hi, q, b, m).unwrap();
        assert!(f_lo <= f_hi, "q={q} b={b} m={m}: floor({lo})={f_lo} > floor({hi})={f_hi}");
    }
}

#[test]
fn more_discount_never_owes_more_nippin() {
    let mut r = Rng(0xD1B5_4A32_D192_ED03);
    for _ in 0..N {
        let (q, b) = reserves(&mut r);
        let s = spend_sol(&mut r);
        let m1 = discount(&mut r);
        let m2 = discount(&mut r);
        let (lo, hi) = if m1 <= m2 { (m1, m2) } else { (m2, m1) };
        let f_lo = floor_from_reserves(s, q, b, lo).unwrap();
        let f_hi = floor_from_reserves(s, q, b, hi).unwrap();
        assert!(f_lo >= f_hi, "q={q} b={b} s={s}: floor(m={lo})={f_lo} < floor(m={hi})={f_hi}");
    }
}

#[test]
fn a_deeper_quote_side_never_owes_more_and_more_base_never_owes_less() {
    let mut r = Rng(0x8CB9_2BA7_2F3D_8DD7);
    for _ in 0..N {
        let (q, b) = reserves(&mut r);
        let s = spend_sol(&mut r);
        let m = discount(&mut r);
        let base = floor_from_reserves(s, q, b, m).unwrap();
        // more quote at the same base: the pool is pricier, fewer NIPPIN per SOL
        let q2 = q.saturating_add(r.range(1, 1_000_000_000_000));
        let f_q = floor_from_reserves(s, q2, b, m).unwrap();
        assert!(f_q <= base, "q {q}->{q2} b={b} s={s} m={m}: {base} -> {f_q}");
        // more base at the same quote: more NIPPIN per SOL
        let b2 = b.saturating_add(r.range(1, 1_000_000_000_000_000));
        let f_b = floor_from_reserves(s, q, b2, m).unwrap();
        assert!(f_b >= base, "b {b}->{b2} q={q} s={s} m={m}: {base} -> {f_b}");
    }
}

#[test]
fn two_ceilings_overshoot_the_exact_rational_by_at_most_one_unit_and_never_undershoot() {
    let mut r = Rng(0x1F83_D9AB_FB41_BD6B);
    let mut overshoots = 0u64;
    for _ in 0..N {
        let (q, b) = reserves(&mut r);
        let s = spend_sol(&mut r);
        let m = discount(&mut r);
        let f = floor_from_reserves(s, q, b, m).unwrap() as u128;
        let e = exact_ceiling(s, q, b, m);
        assert!(f >= e, "undershoot: q={q} b={b} s={s} m={m}: program {f} < exact {e}");
        assert!(f <= e + 1, "overshoot > 1: q={q} b={b} s={s} m={m}: program {f} vs exact {e}");
        if f == e + 1 {
            overshoots += 1;
        }
    }
    // The property is "at most one"; that it is sometimes exactly one is
    // what proves the check can fail — a rounding that never reached the
    // bound would make the assertion above vacuous.
    assert!(overshoots > 0, "the one-unit bound was never reached in {N} cases");
    // And the floor never exceeds the pool's whole base side.
    let mut r = Rng(7);
    for _ in 0..N {
        let (q, b) = reserves(&mut r);
        let s = spend_sol(&mut r);
        let m = discount(&mut r);
        assert!(floor_from_reserves(s, q, b, m).unwrap() <= b);
    }
}

#[test]
fn usdc_to_lamports_rounds_up_by_less_than_one_lamport_and_cannot_overflow_within_the_bounds() {
    let mut r = Rng(0x7137_4491_23EF_65CD);
    for _ in 0..N {
        // The test's bounds: spend up to `MAX_SPEND_USDC`, the reference at
        // least the program's minimums; the SOL side up to the whole u64.
        let spend = r.range(MIN_BURN_USDC, MAX_SPEND_USDC);
        let ref_sol = if r.chance(20) { u64::MAX } else { r.range(MIN_REF_SOL_RESERVE, u64::MAX) };
        let ref_usdc = if r.chance(20) { MIN_REF_USDC_RESERVE } else { r.range(MIN_REF_USDC_RESERVE, 1_000_000_000_000_000) };
        let l = usdc_to_lamports(spend, ref_sol, ref_usdc)
            .unwrap_or_else(|_| panic!("overflow inside the bounds: {spend} usdc at {ref_sol}/{ref_usdc}"));
        let lhs = (l as u128) * (ref_usdc as u128);
        let rhs = (spend as u128) * (ref_sol as u128);
        assert!(lhs >= rhs, "rounded down: {spend} usdc at {ref_sol}/{ref_usdc} -> {l}");
        assert!(lhs - rhs < ref_usdc as u128, "rounded up too far: {spend} at {ref_sol}/{ref_usdc} -> {l}");
    }
    // Inside these bounds the result is at most 1e10 * u64::MAX /
    // MIN_REF_USDC_RESERVE = 1e10 * 1.8e19 / 1e12 = 1.8e17, far under
    // u64::MAX. Outside them the function returns an error, never a wrapped
    // number.
    assert!(usdc_to_lamports(u64::MAX, u64::MAX, 1).is_err(), "the overflow branch does not fire");
    assert!(usdc_to_lamports(1, 1, 0).is_err(), "an empty reference is not refused");
}

// --- the history -----------------------------------------------------------

fn empty_history() -> PriceHistory {
    PriceHistory { bump: 0, buckets: [PriceSample::default(); HISTORY_BUCKETS] }
}

const NOW: i64 = 1_793_500_020;

/// A random history: some minutes of the last two hours written, at
/// non-decreasing times, with random (acceptable) reserves.
fn random_history(r: &mut Rng, now: i64) -> PriceHistory {
    let mut h = empty_history();
    let start = now - 120 * BUCKET_SECONDS;
    let mut t = start;
    while t <= now {
        if r.chance(2) {
            let (q, b) = reserves(r);
            record_sample(&mut h, t, q, b).unwrap();
        }
        t += r.range(1, 3 * BUCKET_SECONDS as u64) as i64;
    }
    h
}

#[test]
fn a_recording_touches_only_the_current_minute_and_never_lowers_coverage() {
    let mut r = Rng(0xA54F_F53A_5F1D_36F1);
    for _ in 0..2_000 {
        let now = NOW + r.range(0, 10_000) as i64;
        let mut h = random_history(&mut r, now);
        let before = h.buckets;
        let (cov_before, _) = history_floor(&h, now, MAX_SPEND, 200).unwrap();
        // the clock does not go backwards on chain
        let t = now + r.range(0, 2 * BUCKET_SECONDS as u64) as i64;
        let (q, b) = reserves(&mut r);
        record_sample(&mut h, t, q, b).unwrap();
        let (minute, idx) = bucket_of(t);
        for (i, (old, new)) in before.iter().zip(h.buckets.iter()).enumerate() {
            if i == idx {
                assert_eq!(new.minute, minute);
            } else {
                assert_eq!(old, new, "slot {i} changed by a write into slot {idx}");
            }
        }
        let (cov_after, _) = history_floor(&h, t, MAX_SPEND, 200).unwrap();
        // Time moved by up to two minutes, so up to two old slots may have
        // aged out — but the written slot is in, so coverage is at least
        // the old one minus two, and at least one.
        assert!(cov_after + 2 >= cov_before, "coverage {cov_before} -> {cov_after}");
        assert!(cov_after >= 1);
    }
}

#[test]
fn a_same_minute_recording_never_lowers_the_rate_kept() {
    let mut r = Rng(0x510E_527F_ADE6_82D1);
    for _ in 0..N {
        let mut h = empty_history();
        let (q1, b1) = reserves(&mut r);
        let (q2, b2) = reserves(&mut r);
        let t1 = NOW + r.range(0, 59) as i64;
        let t2 = NOW + r.range(0, 59) as i64; // same minute: NOW is minute-aligned
        record_sample(&mut h, t1, q1, b1).unwrap();
        record_sample(&mut h, t2, q2, b2).unwrap();
        let (_, idx) = bucket_of(NOW);
        let kept = h.buckets[idx];
        // whatever was kept has a rate at least as high as both offered
        assert!(!rate_is_higher(q1, b1, kept.reserve_quote, kept.reserve_base));
        assert!(!rate_is_higher(q2, b2, kept.reserve_quote, kept.reserve_base));
    }
}

#[test]
fn on_one_curve_a_recording_never_lowers_the_mark() {
    // Within one minute the pool moves along one constant-product curve
    // unless liquidity is added or withdrawn in that minute (pump's
    // `deposit` and `withdraw` are open to anyone; that case is the pinned
    // exception below), so a same-minute write that wins on rate also wins
    // on floor for every spend. Across minutes a write only fills the
    // current slot. Either way the hour's maximum cannot fall.
    let mut r = Rng(0x9B05_688C_2B3E_6C1F);
    for _ in 0..5_000 {
        let now = NOW + (r.range(0, 10_000) as i64) * BUCKET_SECONDS;
        // one curve for the whole history, far enough from the minimums
        // that moving the quote side by half never trips them
        let q0 = r.range(2 * MIN_POOL_QUOTE_RESERVE, 10_000_000_000_000_000);
        let b0 = r.range(2 * MIN_POOL_BASE_RESERVE, 5_000_000_000_000_000_000);
        let k = (q0 as u128) * (b0 as u128);
        let on_curve = |r: &mut Rng| -> (u64, u64) {
            // move the quote side by up to +-50%, keep k
            let q = q0 as u128 * r.range(50, 150) as u128 / 100;
            let b = k / q;
            assert!(q >= MIN_POOL_QUOTE_RESERVE as u128 && b >= MIN_POOL_BASE_RESERVE as u128 && b <= u64::MAX as u128);
            (q as u64, b as u64)
        };
        let mut h = empty_history();
        let mut t = now - 70 * BUCKET_SECONDS;
        while t <= now {
            if r.chance(2) {
                let (q, b) = on_curve(&mut r);
                record_sample(&mut h, t, q, b).unwrap();
            }
            t += r.range(1, 2 * BUCKET_SECONDS as u64) as i64;
        }
        let s = spend_sol(&mut r);
        let m = discount(&mut r);
        let (_, before) = history_floor(&h, now, s, m).unwrap();
        let (q, b) = on_curve(&mut r);
        record_sample(&mut h, now, q, b).unwrap();
        let (_, after) = history_floor(&h, now, s, m).unwrap();
        assert!(after >= before, "the mark fell {before} -> {after} on one curve: q0={q0} b0={b0} write q={q} b={b} s={s} m={m}");
    }
}

#[test]
fn the_one_exception_a_smaller_k_in_the_same_minute_can_lower_the_mark_by_the_current_slot_only() {
    // "A writer can only raise the mark" holds on one constant-product
    // curve; this is the counter-example off it. Two samples in the SAME
    // minute from DIFFERENT curves: the second has a higher rate (more
    // NIPPIN per SOL) but a much smaller pool, so for a 5 SOL spend its
    // floor is lower. record_sample keeps it (rate wins), and if that slot
    // was the hour's unique maximum, the mark falls — to the next-best
    // slot, and no further, because no past slot can be written.
    let honest = (300_000_000_000u64, 1_500_000_000_000_000u64); // 300 SOL, 1.5e9 NIPPIN
    let shrunk = (3_000_000_000u64, 15_100_000_000_000u64);      // 3 SOL, 1.51e7 NIPPIN: k 100x smaller, rate 0.67% higher
    assert!(rate_is_higher(shrunk.0, shrunk.1, honest.0, honest.1));
    let s = 5_000_000_000;
    let m = 200;
    let f_honest = floor_from_reserves(s, honest.0, honest.1, m).unwrap();
    let f_shrunk = floor_from_reserves(s, shrunk.0, shrunk.1, m).unwrap();
    assert!(f_shrunk < f_honest, "the counter-example must have a lower floor: {f_shrunk} vs {f_honest}");

    // An hour whose other 59 slots sit a little below the honest reading.
    let mut h = empty_history();
    for i in 1..HISTORY_BUCKETS as i64 {
        record_sample(&mut h, NOW - i * BUCKET_SECONDS, honest.0 + 1_000_000_000, honest.1 - 5_000_000_000_000).unwrap();
    }
    record_sample(&mut h, NOW, honest.0, honest.1).unwrap();
    let (_, before) = history_floor(&h, NOW, s, m).unwrap();
    assert_eq!(before, f_honest, "the current slot is the hour's maximum");

    // The same-minute write with the smaller k replaces it...
    record_sample(&mut h, NOW + 30, shrunk.0, shrunk.1).unwrap();
    let (_, after) = history_floor(&h, NOW, s, m).unwrap();
    assert!(after < before, "the same-minute write did not lower the mark");
    // ...and the damage stops at the next-best slot: the 59 others.
    let second_best = floor_from_reserves(s, honest.0 + 1_000_000_000, honest.1 - 5_000_000_000_000, m).unwrap();
    assert_eq!(after, second_best, "the mark fell further than the next-best slot");
    // Which on this pool is a fraction of a per cent of the honest mark:
    let drop_bps = (before - after) as u128 * 10_000 / before as u128;
    assert!(drop_bps < 100, "the drop was {drop_bps} bps; the exception is supposed to be bounded by one slot's lead");
    // Requires shrinking k inside one minute, i.e. withdrawing liquidity.
    // Anyone may deposit into the pinned pool and withdraw his share again
    // (pump's `deposit` and `withdraw`), never the share locked at the
    // migration; so the drop is bounded by the lead the depositor himself
    // gave the slot (no money follows from it).
}

// --- the table for lib/burn.ts ------------------------------------------

#[test]
fn emit_random_table() {
    // The seed: the fixed one, or NIPPIN_DIFF_SEED —
    // tests/differential.mts asks for a second table from a seed nobody
    // chose (a table that never changes compares the same cases for ever)
    // and prints it, so that a red line can be repeated.
    let seed = std::env::var("NIPPIN_DIFF_SEED").ok().and_then(|s| s.trim().parse::<u64>().ok()).filter(|s| *s != 0).unwrap_or(0xC0FF_EE00_0000_0001);
    println!("RANDOM_TABLE_BEGIN");
    println!("SEED {seed}");
    let mut r = Rng(seed);
    for i in 0..400 {
        let (q, b) = reserves(&mut r);
        let s = spend_sol(&mut r);
        let m = discount(&mut r);
        let f = floor_from_reserves(s, q, b, m).unwrap();
        println!("FLOOR {i} {s} {q} {b} {m} {f}");
    }
    println!("RAMP_MAX_BPS {RAMP_MAX_BPS}");
    for i in 0..200 {
        let spend = r.range(MIN_BURN_USDC, MAX_SPEND_USDC);
        let ref_sol = r.range(MIN_REF_SOL_RESERVE, 1_000_000_000_000_000);
        let ref_usdc = r.range(MIN_REF_USDC_RESERVE, 100_000_000_000_000);
        let l = usdc_to_lamports(spend, ref_sol, ref_usdc).unwrap();
        println!("USDC {i} {spend} {ref_sol} {ref_usdc} {l}");
    }
    // Twenty random histories, each printed slot by slot, then queried at
    // a few spends. The app decodes an account into the same slots, so
    // this is the same input it would see.
    for i in 0..20 {
        let now = NOW + (r.range(0, 100_000) as i64) * 7;
        let h = random_history(&mut r, now);
        println!("HISTORY {i} {now}");
        for s in h.buckets.iter() {
            println!("SLOT {i} {} {} {}", s.minute, s.reserve_quote, s.reserve_base);
        }
        for _ in 0..5 {
            let s = spend_sol(&mut r);
            let m = discount(&mut r);
            let sc = history_scan(&h, now, s, m).unwrap();
            println!("HWM {i} {s} {m} {} {} {}", sc.coverage, sc.best_floor, sc.min_quote);
        }
    }
    // Twenty random burn SEQUENCES through the whole decision (`price_burn`):
    // a pool wandering along one curve, the hour recorded minute by minute
    // as app trades would, random amounts and gaps. Each step prints what
    // the program did; the app's `priceBurn` must do the same, step for
    // step, on the same state. A refused burn leaves the state as it was,
    // as a reverted transaction does on chain.
    for i in 0..20 {
        let t0 = NOW + (r.range(0, 1_000_000) as i64) * 60;
        let q0 = r.range(10 * MIN_POOL_QUOTE_RESERVE, 100_000_000_000_000);
        let b0 = r.range(10 * MIN_POOL_BASE_RESERVE, 1_000_000_000_000_000_000);
        let k = (q0 as u128) * (b0 as u128);
        let mut h = empty_history();
        for m in 0..HISTORY_BUCKETS as i64 {
            record_sample(&mut h, t0 - m * BUCKET_SECONDS, q0, b0).unwrap();
        }
        println!("SEQ {i} {t0}");
        for s in h.buckets.iter() {
            println!("SEQ_SLOT {i} {} {} {}", s.minute, s.reserve_quote, s.reserve_base);
        }
        let mut st = Stats::default();
        let mut t = t0;
        let (mut q, mut b): (u64, u64);   // set from the curve at every step before use
        for step in 0..40 {
            let gap = match r.below(4) { 0 => r.range(1, 60), 1 => r.range(60, 600), 2 => r.range(600, 3_600), _ => r.range(3_600, 10_000) } as i64;
            let prev = t;
            t += gap;
            // the pool moves along its curve, by up to +-30%
            let qq = (q0 as u128) * r.range(70, 130) as u128 / 100;
            q = qq as u64;
            b = (k / qq) as u64;
            // app trades recorded the pool every minute since the last step
            let mut m = prev + BUCKET_SECONDS;
            while m <= t {
                record_sample(&mut h, m, q, b).unwrap();
                m += BUCKET_SECONDS;
            }
            let spend = match r.below(4) {
                0 => r.range(MIN_BURN_LAMPORTS, allowance_of(q).max(MIN_BURN_LAMPORTS + 1)),
                1 => allowance_of(q),
                2 => r.range(allowance_of(q) / 2 + 1, allowance_of(q) * 2 + 1),
                _ => r.range(1, 10 * allowance_of(q).max(1)),
            };
            let saved = st.clone();
            let h_saved = h.clone();
            match price_burn(&mut h, &mut st, t, q, b, spend, 200) {
                Ok(quote) => println!("STEP {i} {step} {t} {q} {b} {spend} OK {} {} {} {} {}",
                    quote.floor, quote.allowance, quote.paid_before, st.allowance_base, allowance_paid(&st)),
                Err(e) => {
                    // a refused burn is a reverted transaction: nothing of it stays
                    h = h_saved;
                    st = saved;
                    let code: u32 = match e { anchor_lang::error::Error::AnchorError(a) => a.error_code_number, _ => 0 };
                    println!("STEP {i} {step} {t} {q} {b} {spend} REFUSED {code} {} {}", st.allowance_base, allowance_paid(&st));
                }
            }
        }
    }
    println!("RANDOM_TABLE_END");
}

// --- the allowance ----------------------------------------------------------

/// Random sequences of burns against a thick hour: whatever the amounts
/// and the timing, the lamports paid out in any 60-minute window never
/// exceed 2% of the window's smallest reserve, a refusal books nothing,
/// and an accepted burn books exactly its amount.
#[test]
fn no_sixty_minute_window_ever_pays_more_than_the_allowance() {
    let mut r = Rng(0x5EED_A110_0000_0001);
    for case in 0..300 {
        // a pool, steady for the whole run
        let q = r.range(10 * MIN_POOL_QUOTE_RESERVE, 100_000_000_000_000);
        let b = r.range(10 * MIN_POOL_BASE_RESERVE, 1_000_000_000_000_000_000);
        let allowance = allowance_of(q);
        let mut h = empty_history();
        let mut st = Stats::default();
        let t0 = NOW + (r.range(0, 1_000_000) as i64) * 60;
        // a thick hour to start with
        for m in 0..HISTORY_BUCKETS as i64 {
            record_sample(&mut h, t0 - m * BUCKET_SECONDS, q, b).unwrap();
        }
        let mut paid: Vec<(i64, u64)> = Vec::new();
        let mut t = t0;
        for _ in 0..120 {
            t += r.range(1, 20 * 60) as i64;
            // keep the hour recorded, as app trades would
            for m in 0..=(t - t0) / 60 { if m >= (t - t0) / 60 - 60 { record_sample(&mut h, t0 + m * 60, q, b).unwrap(); } }
            let spend = match r.below(4) {
                0 => r.range(1, allowance.max(2)),
                1 => allowance,
                2 => r.range(allowance / 2, allowance * 2 + 1),
                _ => r.range(1, 10 * allowance.max(1)),
            };
            // what the ring holds after advancing to `t`: every booking
            // from the start of the bucket twelve buckets back
            let ring_start = t.div_euclid(ALLOWANCE_BUCKET_SECONDS) * ALLOWANCE_BUCKET_SECONDS
                - (ALLOWANCE_BUCKETS as i64 - 1) * ALLOWANCE_BUCKET_SECONDS;
            let in_ring: u64 = paid.iter().filter(|(pt, _)| *pt >= ring_start).map(|(_, s)| *s).sum();
            match price_burn(&mut h, &mut st, t, q, b, spend, 200) {
                Ok(quote) => {
                    assert_eq!(quote.allowance, allowance);
                    assert_eq!(quote.paid_before, in_ring, "case {case}: the ring does not hold what was paid in its window");
                    paid.push((t, spend));
                    assert_eq!(allowance_paid(&st), in_ring + spend, "case {case}: booked more or less than the burn");
                }
                Err(_) => {
                    assert_eq!(allowance_paid(&st), in_ring, "case {case}: a refusal booked something");
                    assert!(in_ring + spend > allowance, "case {case}: refused although {in_ring} + {spend} <= {allowance}");
                }
            }
            // THE PROPERTY: every trailing 60-minute window stays within the allowance
            let last_hour: u64 = paid.iter().filter(|(pt, _)| t - *pt < 3_600).map(|(_, s)| *s).sum();
            assert!(last_hour <= allowance, "case {case}: {last_hour} paid in the last hour, allowance {allowance}");
        }
    }
}

/// The allowance follows the hour's SMALLEST reserve: over a random hour
/// of readings the allowance equals 2% of the minimum quote among the
/// readings that are inside the hour.
#[test]
fn the_allowance_is_two_percent_of_the_smallest_reading_in_the_window() {
    let mut r = Rng(0x5EED_A110_0000_0002);
    let (mut priced, mut refused) = (0u32, 0u32);
    for case in 0..2_000 {
        let now = NOW + (r.range(0, 100_000) as i64) * 60;
        // every other hour is written minute by minute, so that half the cases reach a priced burn
        let h = if case % 2 == 0 { random_history(&mut r, now) } else {
            let mut h = empty_history();
            for m in (0..HISTORY_BUCKETS as i64).rev() {
                let (q, b) = reserves(&mut r);
                record_sample(&mut h, now - m * BUCKET_SECONDS, q, b).unwrap();
            }
            h
        };
        let sc = history_scan(&h, now, MIN_BURN_LAMPORTS, 200).unwrap();
        let (now_minute, _) = bucket_of(now);
        let inside: Vec<u64> = h.buckets.iter()
            .filter(|s| s.minute != 0 && s.minute <= now_minute && now_minute - s.minute < HISTORY_BUCKETS as i64)
            .map(|s| s.reserve_quote).collect();
        assert_eq!(sc.coverage, inside.len());
        assert_eq!(sc.min_quote, inside.iter().copied().min().unwrap_or(0));
        assert_eq!(allowance_of(sc.min_quote), (sc.min_quote as u128 * 200 / 10_000) as u64);
        // a burn is priced only with coverage, and then books against exactly that minimum
        let mut h2 = h;
        let mut st = Stats::default();
        let (q, b) = (inside.first().copied().unwrap_or(MIN_POOL_QUOTE_RESERVE), MIN_POOL_BASE_RESERVE);
        let res = price_burn(&mut h2, &mut st, now, q, b, 1, 200);
        let sc2 = history_scan(&h2, now, 1, 200).unwrap();
        if sc2.coverage >= MIN_HISTORY_COVERAGE && allowance_of(sc2.min_quote) >= 1 {
            assert_eq!(res.unwrap().allowance, allowance_of(sc2.min_quote));
            priced += 1;
        } else {
            assert!(res.is_err());
            refused += 1;
        }
    }
    assert!(priced >= 900 && refused >= 900, "{priced} priced, {refused} refused");
}

/// The damped base, on random walks of the hour's minimum and random
/// update times: it never exceeds the hour's minimum it was given, it
/// equals it whenever that is within the cap, it never rises more than
/// 5% between two updates, and over any stretch of time it rises at most
/// 5% per hour compounded per update.
#[test]
fn the_base_never_rises_faster_than_five_percent_an_hour() {
    let mut r = Rng(0x5EED_A110_0000_0003);
    for case in 0..500 {
        let mut st = Stats::default();
        let mut t = NOW + (r.range(0, 1_000_000) as i64) * 60;
        let mut q = r.range(MIN_POOL_QUOTE_RESERVE, 1_000_000_000_000_000);
        let first = allowance_base_update(&mut st, t, q);
        assert_eq!(first, q, "case {case}: the first update takes the minimum as it is");
        let mut prev_base = first;
        let mut prev_t = t;
        for _ in 0..200 {
            let gap = match r.below(5) { 0 => 0, 1 => r.range(1, 60), 2 => r.range(60, 3_600), 3 => r.range(3_600, 86_400), _ => r.range(1, 30 * 86_400) } as i64;
            t += gap;
            // the hour's minimum wanders: sometimes a pump (up to 10x),
            // sometimes a dump (down to a tenth), mostly a nudge
            q = match r.below(6) {
                0 => (q as u128 * r.range(1_000, 10_000) as u128 / 1_000) as u64,
                1 => (q as u128 * r.range(100, 1_000) as u128 / 1_000) as u64,
                _ => (q as u128 * r.range(990, 1_011) as u128 / 1_000) as u64,
            }.max(MIN_POOL_QUOTE_RESERVE);
            let cap = allowance_base_cap(&st, t);
            let base = allowance_base_update(&mut st, t, q);
            assert!(base <= q, "case {case}: base above the hour's minimum");
            assert_eq!(base, q.min(cap));
            // never more than 5% above the previous base, whatever the gap
            assert!((base as u128) * 10_000 <= (prev_base as u128) * 10_500 + 10_000,
                "case {case}: rose {prev_base} -> {base} over {} s", t - prev_t);
            // and a short gap allows proportionally less
            if base > prev_base && t - prev_t < 3_600 {
                let allowed = prev_base as u128 + prev_base as u128 * 500 * (t - prev_t) as u128 / (10_000 * 3_600);
                assert!(base as u128 <= allowed + 1, "case {case}: rose {prev_base} -> {base} in {} s", t - prev_t);
            }
            if q <= cap { assert_eq!(base, q, "case {case}: a minimum within the cap is taken as it is"); }
            prev_base = base;
            prev_t = t;
        }
    }
}
