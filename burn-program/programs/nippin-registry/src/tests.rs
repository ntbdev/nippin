// The unit tests of `nippin-registry`: a child module of the crate root, so `super::*` sees
// everything lib.rs sees, private items included. The SBF build (`cargo-build-sbf`) never
// compiles this file.

use super::*;
use std::mem::size_of;

const T0: i64 = 1_800_000_000;
const SOL: u64 = 1_000_000_000;
/// 0.9% pool fee, 80% of it is the "trading fee" the pool counts.
const RATE: f64 = 0.0072;
fn fee_of(volume_sol: f64) -> u64 { (volume_sol * RATE * 1e9).round() as u64 }
/// A row's score as SOL of volume per day at `now`: what `apply_touch` would store at `now` with
/// no new fee, in the list's unit (`score × ln 2 ÷ 0.0072`).
fn shown_sol_per_day(row: &HotEntry, now: i64, activation: i64) -> f64 {
    let mut r = *row;
    apply_touch(&mut r, now, activation, row.fee_seen);
    r.score as f64 * std::f64::consts::LN_2 / RATE / 1e9
}

// --- layouts ----------------------------------------------------------

#[test]
fn the_layouts_are_what_the_app_reads() {
    assert_eq!(size_of::<RegistryRoot>(), 32);
    assert_eq!(size_of::<RegistryIndex>(), 56);
    assert_eq!(size_of::<RegistryPage>(), 72);
    assert_eq!(size_of::<MeterPage>(), 72);
    assert_eq!(size_of::<EntryMarker>(), 8);
    assert_eq!(size_of::<ColdEntry>(), COLD_ENTRY_LEN);
    assert_eq!(size_of::<HotEntry>(), HOT_ENTRY_LEN);
    assert_eq!(PAGE_HEADER_LEN, 80);
    assert_eq!(ROOT_LEN, 8 + size_of::<RegistryRoot>());
    assert_eq!(INDEX_LEN, 8 + size_of::<RegistryIndex>());
    assert_eq!(MARKER_LEN, 8 + size_of::<EntryMarker>());
    // the header's offsets, by writing distinctive values
    let h = RegistryPage { schema: 1, bump: 2, kind: 3, _pad0: 0, chunk: 0x0405, entry_size: 0x0607,
        count: 0x08090a0b, capacity: 0x0c0d0e0f, config: CONFIG_SOL, created_unix: 0x1011121314151617,
        _reserved: [0; 16] };
    let b = bytemuck::bytes_of(&h);
    assert_eq!((b[0], b[1], b[2]), (1, 2, 3));
    assert_eq!(u16::from_le_bytes([b[4], b[5]]), 0x0405);
    assert_eq!(u16::from_le_bytes([b[6], b[7]]), 0x0607);
    assert_eq!(u32::from_le_bytes(b[8..12].try_into().unwrap()), 0x08090a0b);
    assert_eq!(u32::from_le_bytes(b[12..16].try_into().unwrap()), 0x0c0d0e0f);
    assert_eq!(&b[16..48], CONFIG_SOL.as_ref());
    assert_eq!(i64::from_le_bytes(b[48..56].try_into().unwrap()), 0x1011121314151617);
    // the root and the index. The app's offsets are these plus the eight bytes of the
    // discriminator: `decodeRoot` and `decodeIndex` in lib/registry.ts.
    let root = RegistryRoot { schema: 1, bump: 2, _pad: [0; 6], pools_registered: 0x0102030405060708, chunks_opened: 0x1112131415161718,
        created_unix: 0x2122232425262728 };
    let ob = bytemuck::bytes_of(&root);
    assert_eq!((ob[0], ob[1]), (1, 2));
    assert_eq!(u64::from_le_bytes(ob[8..16].try_into().unwrap()), 0x0102030405060708);
    assert_eq!(u64::from_le_bytes(ob[16..24].try_into().unwrap()), 0x1112131415161718);
    assert_eq!(i64::from_le_bytes(ob[24..32].try_into().unwrap()), 0x2122232425262728);
    let idx = RegistryIndex { schema: 1, bump: 2, _pad: [0; 4], current_chunk: 0x0304, total: 0x0506070809101112, config: CONFIG_USDC,
        created_unix: 0x3132333435363738 };
    let ib = bytemuck::bytes_of(&idx);
    assert_eq!((ib[0], ib[1]), (1, 2));
    assert_eq!(u16::from_le_bytes([ib[6], ib[7]]), 0x0304);
    assert_eq!(u64::from_le_bytes(ib[8..16].try_into().unwrap()), 0x0506070809101112);
    assert_eq!(&ib[16..48], CONFIG_USDC.as_ref());
    assert_eq!(i64::from_le_bytes(ib[48..56].try_into().unwrap()), 0x3132333435363738);
    // the rows
    let c = ColdEntry { pool: CONFIG_USDC, activation_point: 7, damm_position: DBC_PROGRAM,
        position_locked_lo: 9, position_locked_hi: 10 };
    let cb = bytemuck::bytes_of(&c);
    assert_eq!(&cb[0..32], CONFIG_USDC.as_ref());
    assert_eq!(u64::from_le_bytes(cb[32..40].try_into().unwrap()), 7);
    assert_eq!(&cb[40..72], DBC_PROGRAM.as_ref());
    assert_eq!(u64::from_le_bytes(cb[72..80].try_into().unwrap()), 9);
    assert_eq!(u64::from_le_bytes(cb[80..88].try_into().unwrap()), 10);
    let r = HotEntry { fee_seen: 1, score: 2, score_unix: 3 };
    let rb = bytemuck::bytes_of(&r);
    assert_eq!(u64::from_le_bytes(rb[0..8].try_into().unwrap()), 1);
    assert_eq!(u64::from_le_bytes(rb[8..16].try_into().unwrap()), 2);
    assert_eq!(i64::from_le_bytes(rb[16..24].try_into().unwrap()), 3);
    let m = EntryMarker { index: 0x01020304, chunk: 0x0506, bump: 7, _pad: 0 };
    let mb = bytemuck::bytes_of(&m);
    assert_eq!(u32::from_le_bytes(mb[0..4].try_into().unwrap()), 0x01020304);
    assert_eq!(u16::from_le_bytes([mb[4], mb[5]]), 0x0506);
    assert_eq!(mb[6], 7);
    // unaligned reads work on any buffer, which is how rows are read
    let mut buf = vec![0u8; 100];
    buf[1..25].copy_from_slice(rb);
    let back: HotEntry = bytemuck::pod_read_unaligned(&buf[1..25]);
    assert_eq!(back, r);
}

#[test]
fn a_full_chunk_stays_under_a_mebibyte_and_a_launch_costs_about_a_thousandth() {
    let cold = PAGE_HEADER_LEN + PAGE_CAPACITY as usize * COLD_ENTRY_LEN;
    let hot = PAGE_HEADER_LEN + PAGE_CAPACITY as usize * HOT_ENTRY_LEN;
    assert_eq!(cold, 880_080);
    assert_eq!(hot, 240_080);
    assert!(cold <= 1 << 20 && hot <= 1 << 20);
    // mainnet rent: 5,080 lamports per byte, 128 bytes of overhead per account
    let per_byte = 5_080u64;
    let rows = (COLD_ENTRY_LEN + HOT_ENTRY_LEN) as u64 * per_byte;
    let marker = (128 + MARKER_LEN as u64) * per_byte;
    let launch = rows + marker;
    assert!(launch > 1_200_000 && launch < 1_400_000, "{launch} lamports per registration");
    // a new chunk: two headers (and, once per config, the index)
    let chunk = 2 * (128 + PAGE_HEADER_LEN as u64) * per_byte;
    assert!(chunk < 2_200_000);
}

// --- the score ------------------------------------------------------------

#[test]
fn the_decay_table_is_two_to_the_minus_i_over_sixty_four() {
    for (i, &v) in DECAY_Q32.iter().enumerate() {
        let exact = 2f64.powf(-(i as f64) / 64.0) * 4_294_967_296f64;
        assert!((v as f64 - exact).abs() <= 0.5 + 1e-6, "entry {i}: {v} vs {exact}");
    }
    assert_eq!(DECAY_Q32[0], 1 << 32);
    assert_eq!(DECAY_Q32[64], 1 << 31);
}

#[test]
fn decay_halves_every_day_and_is_exact_at_the_table_points() {
    assert_eq!(decay(SOL, HALF_LIFE_SECONDS), SOL / 2);
    assert_eq!(decay(SOL, 2 * HALF_LIFE_SECONDS), SOL / 4);
    assert_eq!(decay(SOL, 0), SOL);
    assert_eq!(decay(SOL, -5), SOL);
    assert_eq!(decay(0, 1000), 0);
    assert_eq!(decay(SOL, 64 * HALF_LIFE_SECONDS), 0);
    assert_eq!(decay(u64::MAX, 63 * HALF_LIFE_SECONDS), 1);
    // six hours: 2^-0.25 = 0.8408964
    let six = decay(SOL, 6 * 3_600);
    assert!((six as i64 - 840_896_415).abs() <= 2, "{six}");
    // against f64 at a hundred random-ish points: linear interpolation over 64 steps per
    // half-life is accurate to 1.5e-5 relative (the chord error of 2^-x over a step of
    // 1/64), and the chord lies ABOVE the curve; the shift and the Q32 product each round
    // down, so the integer result is less than 2 raw units below the exact value
    for n in 1..=100i64 {
        let dt = n * 1_234_567 % (5 * HALF_LIFE_SECONDS);
        let got = decay(SOL * 1000, dt) as f64;
        let exact = 1e12 * 2f64.powf(-(dt as f64) / HALF_LIFE_SECONDS as f64);
        assert!((got - exact).abs() / exact < 2e-5, "dt {dt}: {got} vs {exact}");
        assert!(got > exact - 2.0, "dt {dt}: {got} is below the exact {exact}");
    }
    // both round-downs at once: 3 raw units a second past one half-life are 1.49999 exactly
    assert_eq!(decay(3, HALF_LIFE_SECONDS + 1), 0);
}

#[test]
fn decay_is_monotone_in_time_and_in_amount_and_never_overflows() {
    let mut last = u64::MAX;
    for dt in (0..3 * HALF_LIFE_SECONDS).step_by(600) {
        let d = decay(u64::MAX, dt);
        assert!(d <= last, "rose at {dt}");
        last = d;
    }
    let amounts = [0u64, 1, 2, 1000, SOL, u64::MAX / 2, u64::MAX];
    for x in amounts {
        assert!(decay(x, 3600) <= x);
        assert!(decay(x, 3600) >= decay(x, 3601));
    }
    for pair in amounts.windows(2) {
        for dt in [0, 1, 3600, HALF_LIFE_SECONDS - 1, HALF_LIFE_SECONDS, 3 * HALF_LIFE_SECONDS + 77] {
            assert!(decay(pair[0], dt) <= decay(pair[1], dt), "the larger amount fell below the smaller at {dt}");
        }
    }
    // the largest amount: the product is formed in 128 bits, so a second takes about a
    // 125,000th off it and nothing wraps
    assert_eq!(decay(u64::MAX, 0), u64::MAX);
    let one = decay(u64::MAX, 1);
    assert!(one < u64::MAX && one > u64::MAX - u64::MAX / 100_000, "{one}");
}

/// Six trading patterns on the program's integer arithmetic: A steady, B a burst, C the
/// same burst seen late, D never touched since, E sniped inside the ramp, and a steady
/// thousand SOL a day.
#[test]
fn six_trading_patterns_show_the_expected_volume() {
    let act = T0 - 1000;
    // A: 100 SOL/day traded evenly, touched every 2 h for 3 days
    let mut a = HotEntry { fee_seen: 0, score: 0, score_unix: T0 };
    let mut fa = 0u64;
    for h in (2..=72).step_by(2) {
        fa += fee_of(100.0 * 2.0 / 24.0);
        apply_touch(&mut a, T0 + h * 3600, act, fa);
    }
    let shown_a = shown_sol_per_day(&a, T0 + 72 * 3600, act);
    assert!((shown_a - 87.5).abs() < 0.1, "A shows {shown_a}");
    // B: 50 SOL in one burst 6 h ago, touched at the burst and now
    let mut b = HotEntry { fee_seen: 0, score: 0, score_unix: T0 + 66 * 3600 - 1 };
    apply_touch(&mut b, T0 + 66 * 3600, act, fee_of(50.0));
    let shown_b = shown_sol_per_day(&b, T0 + 72 * 3600, act);
    assert!((shown_b - 29.1).abs() < 0.2, "B shows {shown_b}");
    // C: the same burst, touched only now after a 30 h gap
    let mut c = HotEntry { fee_seen: 0, score: 0, score_unix: T0 + 42 * 3600 };
    apply_touch(&mut c, T0 + 72 * 3600, act, fee_of(50.0));
    let shown_c = shown_sol_per_day(&c, T0 + 72 * 3600, act);
    assert!((shown_c - 22.5).abs() < 0.2, "C shows {shown_c}");
    // D: 200 SOL two days ago, never touched since: decayed at display
    let mut d = HotEntry { fee_seen: 0, score: 0, score_unix: T0 + 24 * 3600 - 1 };
    apply_touch(&mut d, T0 + 24 * 3600, act, fee_of(200.0));
    let shown_d = shown_sol_per_day(&d, T0 + 72 * 3600, act);
    assert!((shown_d - 34.7).abs() < 0.2, "D shows {shown_d}");
    // E: 20 SOL sniped in the first minute at ~8% fee, nothing after
    let act_e = T0 + 60 * 3600;
    let mut e = HotEntry { fee_seen: 0, score: 0, score_unix: act_e };
    let snipe = (20.0 * 0.08 * 0.8 * 1e9) as u64;
    apply_touch(&mut e, act_e + 60, act_e, snipe);   // inside the ramp: snapshot only
    assert_eq!((e.fee_seen, e.score, e.score_unix), (snipe, 0, act_e + 60));
    apply_touch(&mut e, act_e + 3600, act_e, snipe);
    assert_eq!(e.score, 0, "E: the ramp's fee never counts");
    assert_eq!(shown_sol_per_day(&e, T0 + 72 * 3600, act_e), 0.0);
    // a thousand SOL a day shows a thousand, in the steady state
    let mut s = HotEntry { fee_seen: 0, score: 0, score_unix: T0 };
    let mut fs = 0u64;
    for h in 1..=24 * 14 {
        fs += fee_of(1000.0 / 24.0);
        apply_touch(&mut s, T0 + h * 3600, act, fs);
    }
    let shown_s = shown_sol_per_day(&s, T0 + 24 * 14 * 3600, act);
    assert!((shown_s - 1000.0).abs() < 15.0, "steady 1000 shows {shown_s}");
}

#[test]
fn a_touch_clamps_and_never_refuses() {
    let act = T0 - 1000;
    // a delta above the cap counts at the cap, and fee_seen follows the counter
    let mut r = HotEntry { fee_seen: 100, score: 0, score_unix: T0 };
    apply_touch(&mut r, T0 + 1, act, 100 + MAX_FEE_DELTA + 5);
    assert_eq!(r.fee_seen, 100 + MAX_FEE_DELTA + 5);
    assert_eq!(r.score, MAX_FEE_DELTA);
    // a falling counter: delta zero, fee_seen follows down (the score only decays — by one
    // second here, which rounds a tiny score down by one raw unit: integer truncation, never
    // a wrap)
    let mut r2 = HotEntry { fee_seen: 500, score: 77, score_unix: T0 };
    apply_touch(&mut r2, T0 + 1, act, 20);
    assert_eq!((r2.fee_seen, r2.score, r2.score_unix), (20, decay(77, 1), T0 + 1));
    assert!(r2.score == 76 || r2.score == 77);
    // the clock standing still: nothing decays, the delta still counts
    let mut r3 = HotEntry { fee_seen: 0, score: 1000, score_unix: T0 };
    apply_touch(&mut r3, T0, act, 10);
    assert_eq!((r3.fee_seen, r3.score), (10, 1010));
    // the clock going backwards (impossible on chain): treated as still
    let mut r4 = HotEntry { fee_seen: 0, score: 1000, score_unix: T0 };
    apply_touch(&mut r4, T0 - 100, act, 10);
    assert_eq!((r4.fee_seen, r4.score, r4.score_unix), (10, 1010, T0 - 100));
    // saturation, not wrap
    let mut r5 = HotEntry { fee_seen: 0, score: u64::MAX - 1, score_unix: T0 };
    apply_touch(&mut r5, T0, act, 10);
    assert_eq!(r5.score, u64::MAX);
    // inside the ramp the score is untouched, whatever the counter says
    let mut r6 = HotEntry { fee_seen: 0, score: 42, score_unix: T0 };
    apply_touch(&mut r6, T0 + RAMP_SECONDS - 1, T0, 999);
    assert_eq!((r6.fee_seen, r6.score), (999, 42));
    apply_touch(&mut r6, T0 + RAMP_SECONDS, T0, 1000);
    assert_eq!(r6.score, decay(42, 1), "the first post-ramp touch closes a gap that began inside the ramp: a snapshot");
    assert_eq!(r6.fee_seen, 1000);
    apply_touch(&mut r6, T0 + RAMP_SECONDS, T0, 1003);
    assert_eq!(r6.score, decay(42, 1) + 3, "the touch after it counts its delta (the same second: nothing decays)");
}

#[test]
fn a_touch_stores_the_decayed_score_and_the_fee_since_aged_from_half_the_gap() {
    let act = T0 - 1000;
    let mut r = HotEntry { fee_seen: 1_000_000, score: 5_000_000, score_unix: T0 };
    // six hours on, 700,000 more in the counter: the score has aged six hours, the new fee three
    apply_touch(&mut r, T0 + 6 * 3600, act, 1_700_000);
    assert_eq!(r.score, decay(5_000_000, 6 * 3600) + decay(700_000, 3 * 3600));
    // 5,000,000 × 2^(-1/4) = 4,204,482 and 700,000 × 2^(-1/8) = 641,902, each rounded down
    assert!((r.score as i64 - 4_846_384).abs() <= 2, "{}", r.score);
    assert_eq!((r.fee_seen, r.score_unix), (1_700_000, T0 + 6 * 3600));
}

/// The ramp as the chain sees it. The launch transaction registers the pool at activation
/// with the counter at 0 (`register` writes `fee_seen = fee, score_unix = now`); the sniper
/// buys THROUGH THE DBC PROGRAM in the launch block at the 10% fee and touches nothing; the
/// first app trade — the only writer of a touch — comes after the 180 seconds. Case E of
/// `six_trading_patterns_show_the_expected_volume` has a touch inside the ramp after the
/// snipe; here there is none, which is the sniper's own choice. The snipe must count for
/// nothing in either case.
#[test]
fn a_snipe_counts_for_nothing_even_when_nobody_touches_inside_the_ramp() {
    let act = T0;
    // the launch's register: the row as `register` writes it at activation
    let mut r = HotEntry { fee_seen: 0, score: 0, score_unix: act };
    // 20 SOL sniped in the launch block at the 10% fee (0.8 of it counted): no touch
    let snipe = (20.0 * 0.10 * 0.8 * 1e9) as u64;
    // the first app trade, 1 SOL at 0.9%, lands 200 seconds after activation
    let honest = fee_of(1.0);
    apply_touch(&mut r, act + 200, act, snipe + honest);
    assert!(r.score <= decay(honest, 100) + 1,
        "the snipe counted: score {} = {:.1} SOL of honest volume for a 20 SOL snipe",
        r.score, r.score as f64 / RATE / 1e9);
}

// --- foreign layouts, the position's verdict, the pool's address ---------

fn dbc_pool(config: Pubkey, activation: u64, fee: u64, migrated: u8) -> Vec<u8> {
    let mut d = vec![0u8; DBC_POOL_LEN];
    d[..8].copy_from_slice(&DBC_POOL_DISCRIMINATOR);
    d[DBC_CONFIG_OFFSET..DBC_CONFIG_OFFSET + 32].copy_from_slice(config.as_ref());
    d[DBC_BASE_MINT_OFFSET..DBC_BASE_MINT_OFFSET + 32].copy_from_slice(TOKEN_PROGRAM.as_ref());
    d[DBC_ACTIVATION_OFFSET..DBC_ACTIVATION_OFFSET + 8].copy_from_slice(&activation.to_le_bytes());
    d[DBC_IS_MIGRATED_OFFSET] = migrated;
    d[DBC_TRADING_FEE_OFFSET..DBC_TRADING_FEE_OFFSET + 8].copy_from_slice(&fee.to_le_bytes());
    d
}

#[test]
fn only_a_dbc_pool_of_our_configs_is_a_pool() {
    let d = dbc_pool(CONFIG_SOL, 1_700_000_000, 12_345, 0);
    assert_eq!(parse_dbc_pool(&DBC_PROGRAM, &d).unwrap(), (CONFIG_SOL, 1_700_000_000, 12_345, false));
    let d2 = dbc_pool(CONFIG_USDC, 5, 6, 1);
    assert_eq!(parse_dbc_pool(&DBC_PROGRAM, &d2).unwrap(), (CONFIG_USDC, 5, 6, true));
    assert!(parse_dbc_pool(&DAMM_V2_PROGRAM, &d).is_err(), "wrong owner");
    assert!(parse_dbc_pool(&DBC_PROGRAM, &d[..423]).is_err(), "wrong length");
    let mut longer = d.clone(); longer.push(0);
    assert!(parse_dbc_pool(&DBC_PROGRAM, &longer).is_err(), "wrong length");
    let mut bad = d.clone(); bad[0] ^= 1;
    assert!(parse_dbc_pool(&DBC_PROGRAM, &bad).is_err(), "wrong discriminator");
    let foreign = dbc_pool(DBC_PROGRAM, 1, 2, 0);
    assert!(parse_dbc_pool(&DBC_PROGRAM, &foreign).is_err(), "a stranger's config");
    assert_eq!(DBC_POOL_DISCRIMINATOR, [0xd5, 0xe0, 0x05, 0xd1, 0x62, 0x45, 0x77, 0x5c]);
}

fn damm_position(pool: Pubkey, nft: Pubkey, locked: u128) -> Vec<u8> {
    let mut d = vec![0u8; 400];
    d[..8].copy_from_slice(&DAMM_POSITION_DISCRIMINATOR);
    d[8..40].copy_from_slice(pool.as_ref());
    d[40..72].copy_from_slice(nft.as_ref());
    d[184..200].copy_from_slice(&locked.to_le_bytes());
    d
}

#[test]
fn only_a_damm_position_is_a_position_and_the_offsets_follow_the_idl() {
    // 8 disc + pool 32 + nft_mint 32 + two 32-byte checkpoints + two u64 pending fees +
    // unlocked u128 + vested u128 = 184
    assert_eq!(8 + 32 + 32 + 32 + 32 + 8 + 8 + 16 + 16, DAMM_POSITION_LOCKED_OFFSET);
    let d = damm_position(CONFIG_SOL, CONFIG_USDC, 123);
    assert_eq!(parse_damm_position(&DAMM_V2_PROGRAM, &d).unwrap(), (CONFIG_SOL, CONFIG_USDC, 123));
    assert!(parse_damm_position(&DBC_PROGRAM, &d).is_err());
    assert!(parse_damm_position(&DAMM_V2_PROGRAM, &d[..199]).is_err());
    assert!(parse_damm_position(&DAMM_V2_PROGRAM, &d[..200]).is_ok());
    let mut bad = d.clone(); bad[3] ^= 1;
    assert!(parse_damm_position(&DAMM_V2_PROGRAM, &bad).is_err());
}

fn damm_pool(token_a: Pubkey, token_b: Pubkey, lp_b_fee: u128) -> Vec<u8> {
    let mut d = vec![0u8; 1_112];
    d[..8].copy_from_slice(&DAMM_POOL_DISCRIMINATOR);
    d[DAMM_POOL_TOKEN_A_OFFSET..DAMM_POOL_TOKEN_A_OFFSET + 32].copy_from_slice(token_a.as_ref());
    d[DAMM_POOL_TOKEN_B_OFFSET..DAMM_POOL_TOKEN_B_OFFSET + 32].copy_from_slice(token_b.as_ref());
    d[DAMM_POOL_LP_B_FEE_OFFSET..DAMM_POOL_LP_B_FEE_OFFSET + 16].copy_from_slice(&lp_b_fee.to_le_bytes());
    d
}

#[test]
fn the_damm_pool_offsets_follow_the_idl_and_only_the_right_pool_passes() {
    // 8 + PoolFeesStruct 160 = 168 token_a_mint; + 32 = 200 token_b_mint; metrics at 568,
    // total_lp_a_fee u128, then total_lp_b_fee at 584
    assert_eq!(8 + 160, DAMM_POOL_TOKEN_A_OFFSET);
    assert_eq!(DAMM_POOL_TOKEN_A_OFFSET + 32, DAMM_POOL_TOKEN_B_OFFSET);
    assert_eq!(568 + 16, DAMM_POOL_LP_B_FEE_OFFSET);
    let base = Pubkey::new_unique();
    let d = damm_pool(base, WSOL_MINT, 12_345);
    assert_eq!(parse_damm_pool(&DAMM_V2_PROGRAM, &d, &base, &WSOL_MINT).unwrap(), 12_345);
    assert!(parse_damm_pool(&DBC_PROGRAM, &d, &base, &WSOL_MINT).is_err(), "wrong owner — the discriminator alone does not decide");
    assert!(parse_damm_pool(&DAMM_V2_PROGRAM, &d, &WSOL_MINT, &base).is_err(), "mints swapped");
    assert!(parse_damm_pool(&DAMM_V2_PROGRAM, &d, &base, &USDC_MINT).is_err(), "other quote");
    assert!(parse_damm_pool(&DAMM_V2_PROGRAM, &d[..599], &base, &WSOL_MINT).is_err(), "too short");
    assert!(parse_damm_pool(&DAMM_V2_PROGRAM, &d[..600], &base, &WSOL_MINT).is_ok(), "exactly the fields it reads");
    let mut bad = d.clone(); bad[7] ^= 1;
    assert!(parse_damm_pool(&DAMM_V2_PROGRAM, &bad, &base, &WSOL_MINT).is_err());
    // a u128 beyond u64 is clamped, not wrapped
    let huge = damm_pool(base, WSOL_MINT, u128::MAX);
    assert_eq!(parse_damm_pool(&DAMM_V2_PROGRAM, &huge, &base, &WSOL_MINT).unwrap(), u64::MAX);
}

/// The migrated counter on constructed accounts: a pool on the curve ignores extras; a
/// migrated pool needs the derived DAMM pool and counts both fees; a wrong or missing DAMM
/// pool is refused.
#[test]
fn a_migrated_pool_counts_its_damm_fee_on_top_and_needs_the_derived_pool() {
    let base = Pubkey::new_unique();
    let mut curve = Acc::new(Pubkey::new_unique(), DBC_PROGRAM, &{
        let mut d = dbc_pool(CONFIG_SOL, 1, 1_000, 0);
        d[DBC_BASE_MINT_OFFSET..DBC_BASE_MINT_OFFSET + 32].copy_from_slice(base.as_ref()); d });
    let mut migrated = Acc::new(Pubkey::new_unique(), DBC_PROGRAM, &{
        let mut d = dbc_pool(CONFIG_SOL, 1, 1_000, 1);
        d[DBC_BASE_MINT_OFFSET..DBC_BASE_MINT_OFFSET + 32].copy_from_slice(base.as_ref()); d });
    let derived = damm_pool_address(&base, &WSOL_MINT);
    let mut damm = Acc::new(derived, DAMM_V2_PROGRAM, &damm_pool(base, WSOL_MINT, 500));
    let mut elsewhere = Acc::new(Pubkey::new_unique(), DAMM_V2_PROGRAM, &damm_pool(base, WSOL_MINT, 500));
    // on the curve: the DBC fee, extras ignored
    assert_eq!(fee_with_damm(&curve.info(), CONFIG_SOL, false, &[], 1_000).unwrap(), 1_000);
    assert_eq!(fee_with_damm(&curve.info(), CONFIG_SOL, false, &[damm.info()], 1_000).unwrap(), 1_000);
    // migrated: both, and only with the derived pool
    assert_eq!(fee_with_damm(&migrated.info(), CONFIG_SOL, true, &[damm.info()], 1_000).unwrap(), 1_500);
    assert!(fee_with_damm(&migrated.info(), CONFIG_SOL, true, &[], 1_000).is_err(), "missing");
    assert!(fee_with_damm(&migrated.info(), CONFIG_SOL, true, &[elsewhere.info()], 1_000).is_err(), "another pool of the same mints");
    // the USDC config derives with USDC as the quote
    let mut damm_usdc = Acc::new(damm_pool_address(&base, &USDC_MINT), DAMM_V2_PROGRAM, &damm_pool(base, USDC_MINT, 7));
    assert_eq!(fee_with_damm(&migrated.info(), CONFIG_USDC, true, &[damm_usdc.info()], 1_000).unwrap(), 1_007);
    assert!(fee_with_damm(&migrated.info(), CONFIG_SOL, true, &[damm_usdc.info()], 1_000).is_err());
    // saturation
    let mut huge = Acc::new(derived, DAMM_V2_PROGRAM, &damm_pool(base, WSOL_MINT, u128::MAX));
    assert_eq!(fee_with_damm(&migrated.info(), CONFIG_SOL, true, &[huge.info()], 1_000).unwrap(), u64::MAX);
}

#[test]
fn the_nft_must_sit_with_the_claimer_and_be_exactly_one() {
    let claimer = Pubkey::find_program_address(&[CLAIMER_SEED], &BURN_PROGRAM).0;
    let mint = CONFIG_USDC;
    let mut acc = vec![0u8; 165];
    acc[..32].copy_from_slice(mint.as_ref());
    acc[32..64].copy_from_slice(claimer.as_ref());
    acc[64..72].copy_from_slice(&1u64.to_le_bytes());
    assert!(parse_nft_holding(&TOKEN_2022_PROGRAM, &acc, &mint, &claimer).is_ok());
    assert!(parse_nft_holding(&TOKEN_PROGRAM, &acc, &mint, &claimer).is_ok());
    assert!(parse_nft_holding(&DBC_PROGRAM, &acc, &mint, &claimer).is_err(), "not a token program");
    assert!(parse_nft_holding(&TOKEN_2022_PROGRAM, &acc, &CONFIG_SOL, &claimer).is_err(), "another mint");
    assert!(parse_nft_holding(&TOKEN_2022_PROGRAM, &acc, &mint, &BURN_PROGRAM).is_err(), "another holder");
    acc[64] = 0;
    assert!(parse_nft_holding(&TOKEN_2022_PROGRAM, &acc, &mint, &claimer).is_err(), "amount 0");
    acc[64] = 2;
    assert!(parse_nft_holding(&TOKEN_2022_PROGRAM, &acc, &mint, &claimer).is_err(), "amount 2");
    assert!(parse_nft_holding(&TOKEN_2022_PROGRAM, &acc[..71], &mint, &claimer).is_err(), "too short");
}

#[test]
fn the_same_position_again_is_a_no_op_and_only_more_locked_liquidity_writes() {
    let (ours, other, empty) = (CONFIG_SOL, CONFIG_USDC, Pubkey::default());
    // an empty row: anything locked is written, nothing locked is refused
    assert!(position_verdict(&empty, 0, &ours, 5).unwrap());
    assert!(position_verdict(&empty, 0, &ours, 0).is_err());
    // the row's own position again: the no-op
    assert!(!position_verdict(&ours, 5, &ours, 5).unwrap());
    assert!(!position_verdict(&ours, 5, &ours, 4).unwrap());
    // the row's own position with more locked: written
    assert!(position_verdict(&ours, 5, &ours, 6).unwrap());
    // another position: only with more
    assert!(position_verdict(&ours, 5, &other, 6).unwrap());
    assert!(position_verdict(&ours, 5, &other, 5).is_err());
    assert!(position_verdict(&ours, 5, &other, 0).is_err());
    // the 128-bit amounts are compared whole
    assert!(position_verdict(&ours, 1u128 << 64, &other, u64::MAX as u128).is_err());
    assert!(position_verdict(&ours, u64::MAX as u128, &other, 1u128 << 64).unwrap());
}

#[test]
fn a_multisig_account_is_not_the_claimers_nft_account() {
    // Both token programs also own multisig accounts — 355 bytes: m, n, is_initialized, then
    // eleven signer keys, which `InitializeMultisig` copies from the instruction's account
    // list with nobody signing. Under an NFT mint whose address begins with (m, n, 1), bytes
    // 0..72 of such an account read as "one of this mint, held by the claimer" — for a
    // position the claimer does not hold.
    let claimer = Pubkey::find_program_address(&[CLAIMER_SEED], &BURN_PROGRAM).0;
    let mut m = [7u8; 32];
    m[0] = 1; // m: one signer is enough
    m[1] = 2; // n: of two
    m[2] = 1; // is_initialized
    let mint = Pubkey::new_from_array(m);
    let mut ms = vec![0u8; 355];
    ms[..32].copy_from_slice(mint.as_ref()); // m, n, 1, then 29 bytes of the first signer key
    ms[32..64].copy_from_slice(claimer.as_ref()); // the signer keys go on: any bytes the sender likes
    ms[64..72].copy_from_slice(&1u64.to_le_bytes());
    assert!(parse_nft_holding(&TOKEN_PROGRAM, &ms, &mint, &claimer).is_err(), "a multisig of the Token program");
    assert!(parse_nft_holding(&TOKEN_2022_PROGRAM, &ms, &mint, &claimer).is_err(), "a multisig of Token-2022");
}

#[test]
fn only_a_token_account_counts_as_the_nft_account() {
    let claimer = Pubkey::find_program_address(&[CLAIMER_SEED], &BURN_PROGRAM).0;
    let mint = CONFIG_USDC;
    let holding = |len: usize| {
        let mut a = vec![0u8; len];
        a[..32].copy_from_slice(mint.as_ref());
        a[32..64].copy_from_slice(claimer.as_ref());
        a[64..72].copy_from_slice(&1u64.to_le_bytes());
        a
    };
    // Token-2022 with extensions: longer than 165, the account-type byte 2 right behind them
    let mut ext = holding(170);
    ext[165] = 2;
    assert!(parse_nft_holding(&TOKEN_2022_PROGRAM, &ext, &mint, &claimer).is_ok(), "Token-2022, extended");
    assert!(parse_nft_holding(&TOKEN_PROGRAM, &ext, &mint, &claimer).is_err(), "the Token program has no extensions");
    ext[165] = 1;
    assert!(parse_nft_holding(&TOKEN_2022_PROGRAM, &ext, &mint, &claimer).is_err(), "a mint's type byte");
    ext[165] = 0;
    assert!(parse_nft_holding(&TOKEN_2022_PROGRAM, &ext, &mint, &claimer).is_err(), "no type byte");
    // lengths no token account has: the 72 bytes the check reads, a mint's 82, one short of an account
    for len in [72usize, 82, 164] {
        assert!(parse_nft_holding(&TOKEN_PROGRAM, &holding(len), &mint, &claimer).is_err(), "{len} bytes, Token");
        assert!(parse_nft_holding(&TOKEN_2022_PROGRAM, &holding(len), &mint, &claimer).is_err(), "{len} bytes, Token-2022");
    }
    // a multisig's length stays refused whatever stands at 165
    let mut m355 = holding(355);
    m355[165] = 2;
    assert!(parse_nft_holding(&TOKEN_2022_PROGRAM, &m355, &mint, &claimer).is_err(), "355 bytes with a type byte");
}

#[test]
fn the_damm_pool_derivation_orders_the_mints_and_is_symmetric() {
    let a = WSOL_MINT;
    let b = USDC_MINT;
    assert_eq!(damm_pool_address(&a, &b), damm_pool_address(&b, &a));
    // the first seed is the larger key, as the cp-amm SDK's getFirstKey does
    let (first, second) = if a.to_bytes() > b.to_bytes() { (a, b) } else { (b, a) };
    let expected = Pubkey::find_program_address(
        &[b"pool", DAMM_MIGRATION_CONFIG.as_ref(), first.as_ref(), second.as_ref()], &DAMM_V2_PROGRAM).0;
    assert_eq!(damm_pool_address(&a, &b), expected);
    assert_ne!(damm_pool_address(&a, &b), damm_pool_address(&a, &CONFIG_SOL));
    // which of the two orders it is, against the cp-amm SDK's `derivePoolAddress` (1.5.1, IDL
    // 0.2.5) for the mainnet migration config `A8gM…` and the NIPPIN mint
    assert_eq!(DAMM_MIGRATION_CONFIG, pubkey!("A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck"));
    let nippin = pubkey!("8iQbSoL1v7KGJRHLqtn8Nj4wnFf6qegjBtQ11oK4pump");
    assert_eq!(damm_pool_address(&nippin, &WSOL_MINT), pubkey!("DeqMXNVMdDigycWZyqz1xTFhhHEkHsmVhDTBVYXvFqZ1"));
    assert_eq!(damm_pool_address(&nippin, &USDC_MINT), pubkey!("JAmCu9b5T9A1KT8QPSKK79U7PaK16UFUdNjU96cpFHve"));
}

// --- PDAs -----------------------------------------------------------------

#[test]
fn the_pdas_are_distinct_per_config_and_chunk() {
    let r0 = Pubkey::find_program_address(&[REGISTRY_SEED, CONFIG_SOL.as_ref(), &0u16.to_le_bytes()], &crate::ID).0;
    let r1 = Pubkey::find_program_address(&[REGISTRY_SEED, CONFIG_SOL.as_ref(), &1u16.to_le_bytes()], &crate::ID).0;
    let ru = Pubkey::find_program_address(&[REGISTRY_SEED, CONFIG_USDC.as_ref(), &0u16.to_le_bytes()], &crate::ID).0;
    let m0 = Pubkey::find_program_address(&[METER_SEED, CONFIG_SOL.as_ref(), &0u16.to_le_bytes()], &crate::ID).0;
    let set = [r0, r1, ru, m0];
    for i in 0..set.len() { for j in 0..set.len() { if i != j { assert_ne!(set[i], set[j]); } } }
    // the money program's PDAs cannot collide with ours: different program ids
    let claimer = Pubkey::find_program_address(&[CLAIMER_SEED], &BURN_PROGRAM).0;
    assert_ne!(Pubkey::find_program_address(&[CLAIMER_SEED], &crate::ID).0, claimer);
    assert_ne!(BURN_PROGRAM, crate::ID);
}

// --- the by-hand account checks, on constructed accounts ------------------
//
// `AccountInfo`s built on the host, with 8-aligned storage (the loader's buffer on chain is
// 8-aligned; a plain Vec<u8> is not, and `bytemuck::from_bytes` would panic on it).

struct Acc { key: Pubkey, owner: Pubkey, lamports: u64, words: Vec<u64> }
impl Acc {
    fn new(key: Pubkey, owner: Pubkey, bytes: &[u8]) -> Self {
        let mut words = vec![0u64; (bytes.len() + 7) / 8];
        bytemuck::cast_slice_mut::<u64, u8>(&mut words)[..bytes.len()].copy_from_slice(bytes);
        Acc { key, owner, lamports: 1_000_000, words }
    }
    fn info(&mut self) -> AccountInfo<'_> {
        let len = self.words.len() * 8;
        let data: &mut [u8] = &mut bytemuck::cast_slice_mut::<u64, u8>(&mut self.words)[..len];
        AccountInfo::new(&self.key, false, true, &mut self.lamports, data, &self.owner, false)
    }
}

/// The header of the SOL config's cold page of chunk 3, empty, under `bump`.
fn page_bytes(bump: u8) -> Vec<u8> {
    let mut d = vec![0u8; PAGE_HEADER_LEN];
    d[..8].copy_from_slice(RegistryPage::DISCRIMINATOR);
    let h = RegistryPage { schema: SCHEMA, bump, kind: KIND_COLD, _pad0: 0, chunk: 3, entry_size: 88,
        count: 0, capacity: PAGE_CAPACITY, config: CONFIG_SOL, created_unix: T0, _reserved: [0; 16] };
    d[8..80].copy_from_slice(bytemuck::bytes_of(&h));
    d
}

#[test]
fn a_page_is_accepted_only_as_the_pda_its_header_claims_to_be() {
    let (key, bump) = Pubkey::find_program_address(
        &[REGISTRY_SEED, CONFIG_SOL.as_ref(), &3u16.to_le_bytes()], &crate::ID);
    let good = page_bytes(bump);
    let mut a = Acc::new(key, crate::ID, &good);
    assert!(expect_page(&a.info(), REGISTRY_SEED, &CONFIG_SOL, 3, RegistryPage::DISCRIMINATOR).is_ok());
    // the same bytes under the meter seed, the other config, another chunk, the other
    // discriminator, a foreign owner, a wrong bump, a wrong key — every one refused
    assert!(expect_page(&a.info(), METER_SEED, &CONFIG_SOL, 3, RegistryPage::DISCRIMINATOR).is_err());
    assert!(expect_page(&a.info(), REGISTRY_SEED, &CONFIG_USDC, 3, RegistryPage::DISCRIMINATOR).is_err());
    assert!(expect_page(&a.info(), REGISTRY_SEED, &CONFIG_SOL, 2, RegistryPage::DISCRIMINATOR).is_err());
    assert!(expect_page(&a.info(), REGISTRY_SEED, &CONFIG_SOL, 3, MeterPage::DISCRIMINATOR).is_err());
    let mut foreign = Acc::new(key, DBC_PROGRAM, &good);
    assert!(expect_page(&foreign.info(), REGISTRY_SEED, &CONFIG_SOL, 3, RegistryPage::DISCRIMINATOR).is_err());
    let bad_bump = page_bytes(bump.wrapping_sub(1));
    let mut b = Acc::new(key, crate::ID, &bad_bump);
    assert!(expect_page(&b.info(), REGISTRY_SEED, &CONFIG_SOL, 3, RegistryPage::DISCRIMINATOR).is_err());
    let mut wrong_key = Acc::new(Pubkey::new_unique(), crate::ID, &good);
    assert!(expect_page(&wrong_key.info(), REGISTRY_SEED, &CONFIG_SOL, 3, RegistryPage::DISCRIMINATOR).is_err());
    let mut short = Acc::new(key, crate::ID, &good[..72]); // the host harness pads to 8, so 72 stays short
    assert!(expect_page(&short.info(), REGISTRY_SEED, &CONFIG_SOL, 3, RegistryPage::DISCRIMINATOR).is_err());
}

#[test]
fn a_marker_belongs_to_one_pool() {
    let pool_a = Pubkey::new_unique();
    let (key, bump) = Pubkey::find_program_address(&[ENTRY_SEED, pool_a.as_ref()], &crate::ID);
    let mut d = vec![0u8; MARKER_LEN];
    d[..8].copy_from_slice(EntryMarker::DISCRIMINATOR);
    d[8..16].copy_from_slice(bytemuck::bytes_of(&EntryMarker { index: 7, chunk: 2, bump, _pad: 0 }));
    let mut a = Acc::new(key, crate::ID, &d);
    assert_eq!(read_marker(&a.info(), &pool_a).unwrap(), (2, 7));
    // Another pool's marker. `read_marker` derives the address the marker must have from the
    // pool it is asked about and the bump the marker stores; for about every second other
    // pool that derivation fails by itself (the address lies on the curve) and the call is
    // refused for THAT. So: other pools are drawn until the derivation succeeds, and then
    // the refusal is the comparison's alone.
    let (mut on_curve, mut compared) = (0u32, 0u32);
    for _ in 0..200 {
        let other = Pubkey::new_unique();
        match Pubkey::create_program_address(&[ENTRY_SEED, other.as_ref(), &[bump]], &crate::ID) {
            Err(_) => { on_curve += 1; assert!(read_marker(&a.info(), &other).is_err()); }
            Ok(derived) => {
                compared += 1;
                assert_ne!(derived, key);
                let e = read_marker(&a.info(), &other).unwrap_err();
                assert_eq!(e, RegistryError::NotRegistered.into(), "another pool's marker: refused by the comparison of the keys");
            }
        }
    }
    assert!(compared >= 50 && on_curve >= 50, "{compared} other pools met the comparison, {on_curve} fell on the curve");
    let mut foreign = Acc::new(key, DBC_PROGRAM, &d);
    assert!(read_marker(&foreign.info(), &pool_a).is_err(), "not ours");
    let mut empty = Acc::new(key, crate::ID, &[]);
    assert!(read_marker(&empty.info(), &pool_a).is_err(), "not registered");
    d[0] ^= 1;
    let mut wrong_disc = Acc::new(key, crate::ID, &d);
    assert!(read_marker(&wrong_disc.info(), &pool_a).is_err());
}

#[test]
fn an_index_belongs_to_one_config() {
    let (key, bump) = Pubkey::find_program_address(&[INDEX_SEED, CONFIG_USDC.as_ref()], &crate::ID);
    let mut d = vec![0u8; INDEX_LEN];
    d[..8].copy_from_slice(RegistryIndex::DISCRIMINATOR);
    let idx = RegistryIndex { schema: SCHEMA, bump, _pad: [0; 4], current_chunk: 1, total: 5, config: CONFIG_USDC, created_unix: T0 };
    d[8..64].copy_from_slice(bytemuck::bytes_of(&idx));
    let mut a = Acc::new(key, crate::ID, &d);
    assert!(expect_index(&a.info(), &CONFIG_USDC).is_ok());
    assert!(expect_index(&a.info(), &CONFIG_SOL).is_err(), "the other config");
    let mut foreign = Acc::new(key, DAMM_V2_PROGRAM, &d);
    assert!(expect_index(&foreign.info(), &CONFIG_USDC).is_err());
    let mut elsewhere = Acc::new(Pubkey::new_unique(), crate::ID, &d);
    assert!(expect_index(&elsewhere.info(), &CONFIG_USDC).is_err());
}

// --- the error codes, the table for the app's mirror, the chunk rule ------

#[test]
fn the_error_codes_start_at_seven_thousand_five_hundred() {
    assert_eq!(u32::from(RegistryError::UnknownConfig), 7_500);
    assert_eq!(u32::from(RegistryError::PositionNotBetter), 7_511);
    assert_eq!(u32::from(RegistryError::WrongDammPool), 7_513);
}

/// Read by `tests/stress6-burn.mts`: the decay table and a few touches.
#[test]
fn emit_meter_table() {
    println!("METER_TABLE_BEGIN");
    println!("HALF_LIFE {HALF_LIFE_SECONDS} RAMP {RAMP_SECONDS} MAX_DELTA {MAX_FEE_DELTA}");
    println!("DECAY_Q32 {}", DECAY_Q32.iter().map(|v| v.to_string()).collect::<Vec<_>>().join(" "));
    for dt in [0i64, 1, 60, 3_600, 21_600, 43_200, 86_400, 100_000, 172_800, 1_000_000] {
        println!("DECAY {dt} {} {}", SOL, decay(SOL, dt));
    }
    let act = T0 - 1000;
    let mut r = HotEntry { fee_seen: 0, score: 0, score_unix: T0 };
    // the row's starting point and the pool's activation, so the app's mirror starts from
    // the same state
    println!("TOUCH_START {T0} {act}");
    for (i, (dt, fee)) in [(3_600i64, 7_200_000u64), (7_200, 10_800_000), (90_000, 10_800_000),
        (90_060, 50_000_000), (200_000, 50_000_000 + MAX_FEE_DELTA * 2)].iter().enumerate() {
        apply_touch(&mut r, T0 + dt, act, *fee);
        println!("TOUCH {i} {} {fee} {} {} {}", T0 + dt, r.fee_seen, r.score, r.score_unix);
    }
    println!("METER_TABLE_END");
}

#[test]
fn a_chunk_that_is_open_is_a_no_op_and_chunks_open_one_after_the_other() {
    // a config without an index: chunk 0 is to be opened, any other is refused
    assert_eq!(chunk_step(None, 0).unwrap(), ChunkStep::Open);
    assert!(chunk_step(None, 1).is_err());
    assert!(chunk_step(None, u16::MAX).is_err());
    // the current chunk and every one before it: open already — the no-op two launches built while a page was full rely on
    assert_eq!(chunk_step(Some(0), 0).unwrap(), ChunkStep::AlreadyOpen);
    assert_eq!(chunk_step(Some(2), 2).unwrap(), ChunkStep::AlreadyOpen);
    assert_eq!(chunk_step(Some(2), 1).unwrap(), ChunkStep::AlreadyOpen);
    assert_eq!(chunk_step(Some(2), 0).unwrap(), ChunkStep::AlreadyOpen);
    // the one after the current: to be opened
    assert_eq!(chunk_step(Some(0), 1).unwrap(), ChunkStep::Open);
    assert_eq!(chunk_step(Some(2), 3).unwrap(), ChunkStep::Open);
    // none is skipped, and the last number does not wrap round
    assert!(chunk_step(Some(0), 2).is_err());
    assert!(chunk_step(Some(2), 4).is_err());
    assert_eq!(chunk_step(Some(u16::MAX - 1), u16::MAX).unwrap(), ChunkStep::Open);
    assert_eq!(chunk_step(Some(u16::MAX), u16::MAX).unwrap(), ChunkStep::AlreadyOpen);
    assert_eq!(chunk_step(Some(u16::MAX), 0).unwrap(), ChunkStep::AlreadyOpen);
    // the refusal is ChunkNotNext
    let code = |e: anchor_lang::error::Error| match e {
        anchor_lang::error::Error::AnchorError(a) => a.error_code_number,
        _ => 0,
    };
    assert_eq!(code(chunk_step(Some(0), 2).unwrap_err()), u32::from(RegistryError::ChunkNotNext));
    assert_eq!(code(chunk_step(None, 1).unwrap_err()), u32::from(RegistryError::ChunkNotNext));
}
