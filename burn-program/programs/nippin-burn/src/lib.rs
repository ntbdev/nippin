//! NIPPIN buy-and-burn — the platform's fee, turned into burned supply.
//!
//! One of two programs, the money program: this one holds the vault,
//! claims the fees and exchanges NIPPIN against them, keeps the REWARDS
//! POT the stars fill and pays every app trade its rebate out of it; the
//! lists live in `nippin-registry`. Neither program has an admin
//! instruction.
//!
//! THE REWARDS POT, THE REBATE BOUND TO THE TRADE
//! ==============================================
//!   - THE POT is a token account of its own under the vault authority,
//!     beside the vault's WSOL, USDC and NIPPIN accounts: NIPPIN, at the
//!     PDA `["pot"]`, created by `initialize`. It is NOT the vault's
//!     NIPPIN associated account — the burn burns that account's whole
//!     balance, so the pot has to stand apart; the money does not mix.
//!     Filled by the stars (`star_token` pays into it) and by plain
//!     transfers from anyone; nothing leaves it but the rebates — no
//!     admin instruction, no way back, surplus stays.
//!   - THE REBATE (`reward_trade`): every buy or sell of a launched token
//!     through the app gets half the pool's trading fee back — 0.45% of
//!     the trade's SOL or USDC side — in NIPPIN out of the pot, in the
//!     same transaction. The trade is proven by INTROSPECTION of the
//!     transaction's own top-level instructions: a Meteora `swap` by the
//!     same signer — on the DBC pool `launch_pool` names (of one of the
//!     two configs) or on the DAMM v2 pool its migration created — gives
//!     the quote amount (`amount_in` on a buy, `minimum_amount_out` on a
//!     sell), and the app-fee transfer to the pinned fee wallet (a system
//!     transfer of lamports, or a token transfer of USDC into the
//!     wallet's USDC account) by the same signer counts up to
//!     `APP_FEE_BPS` of it. The rebate is that counted fee's worth in
//!     NIPPIN: the fewest NIPPIN that any of the hour's recorded readings
//!     or the live one gives (each recorded minute stands with its
//!     reading of the most NIPPIN — `rebate_nippin`), rounded down; a
//!     USDC fee converts at the hour's FEWEST lamports per USDC, rounded
//!     down. `reward_trade` must itself be a top-level instruction
//!     (`RewardNotTopLevel`), one per transaction (`RewardTwice`); a fee
//!     without a swap (`NoTrade`) and a swap without its fee
//!     (`NoFeeTransfer`) are refused. Otherwise, whatever the vault's
//!     state — fewer than thirty recorded minutes, the pump pool paused
//!     by its virtual-reserve guard, no reference, the pot short or empty
//!     — it pays what it can, nothing included, and SUCCEEDS, so the
//!     trade lands; the trader's NIPPIN account has to exist (the app
//!     creates it in the same transaction). The one edge: a pump pool
//!     under its minimum reserves (1 SOL / 1M NIPPIN) is refused by
//!     `record_sample` with `PoolTooThin`, so a hand-built reward fails
//!     with it — in the app the `record_price` rider fails first on the
//!     same reading, both are stripped, the trade lands. The pot's side
//!     has no cap. In a pool's first 180 seconds the pool takes more than
//!     0.9% and the rebate stays 0.45%; a wash trader is left the honest
//!     round trip, 0.90% to the pool each way against 0.45% back. The
//!     NIPPIN swap and the stars earn no rebate.
//!   - STARS COUNT IN TRENDING: the star account carries a decayed SCORE
//!     beside the count — a star adds the lamports it cost (ten dollars
//!     at the hour's reference), decayed with the registry's 24-hour
//!     half-life and table; the count stays for ever, the weight fades.
//!     The app's Trending order adds it to the registry's meter,
//!     lamports to lamports. At most ten stars per instruction
//!     (`MAX_STARS_PER_INSTRUCTION`).
//!
//! WHAT THIS IS FOR
//! ================
//! The launchpad's two configs name a `feeClaimer`, and only that address
//! can take what a config pays the platform: the partner share of the
//! curve fee, the partner share of the migrated pool's fee, and the SOL
//! fee for creating a pool. If that address is a wallet, collecting is a
//! promise. If it is a PDA of THIS program, it is a property: the only
//! reachable code paths are "claim into the vault" and "exchange NIPPIN
//! against the vault, burn the NIPPIN", and no private key for the
//! address exists.
//!
//! THE SHAPE
//! =========
//!   - CLAIMS RIDE ON EVERY TRADE. The app appends to each trade the claim
//!     of the pool that trade touches (the launch transaction claims its
//!     own creation fee; a DAMM v2 trade claims our locked position's
//!     fee). The claim instructions need no particular signer — the
//!     claimer PDA signs — so they cost the trader nothing but a few
//!     thousand compute units. The vault fills on its own.
//!   - THE BURN CLAIMS NOTHING. `crank_burn_quoted` and
//!     `crank_burn_quoted_usdc` only exchange NIPPIN against what the
//!     vault holds, at a DISCOUNT THAT RAMPS WITH THE TIME A BURN HAS
//!     BEEN POSSIBLE: 1% a minute to 5% after five minutes, then 0.15% a
//!     minute to 50% after five hours and five minutes — the caller
//!     hands over the NIPPIN the hour's price says the quote is worth,
//!     less the discount; the program burns it and pays the quote out.
//!     The ramp's clock runs only while a burn is possible (covered
//!     hour, open allowance, funded vault), one clock for both
//!     currencies, reset by every burn; it is a two-state clock, one
//!     field, touched by every writer (`ramp_touch`); it asks on the
//!     base the next burn WOULD set (the hour's smallest reading under
//!     the stored base's cap), so a dumped reading that leaves less than
//!     a minimum closes it at the next touch instead of letting it run
//!     through a stretch nobody can use. Minimum 0.02 SOL / 2 USDC, no
//!     per-burn cap beyond the hour's allowance.
//!   - TWO GUARDS AGAINST A PUMPED PRICE, both invisible to the user:
//!     the HIGH-WATER MARK (the price is the best of the last hour's
//!     recorded readings, 30 of 60 minutes must carry one) and the
//!     HOURLY ALLOWANCE (at most 2% of the pool's quote reserve may be
//!     paid out per rolling 60 minutes — the reserve taken as the hour's
//!     smallest reading, through a base that may rise only 5% per hour).
//!     Why those two numbers: collapsing the floor to ~45% needs a pump
//!     of about half the reserve, which costs ~1.3% of it in pump fees;
//!     at most 2% of the reserve can be burned against it, of which the
//!     vault gets ~0.9% back in NIPPIN, so at most ~1.1% can be taken —
//!     at pump's 1.25% and a 2% discount a pump of half the reserve or
//!     more loses. The held pump does NOT lose at every depth: the
//!     program's own table (`the_held_pump_is_bounded_by_the_damped_base`)
//!     has the attacker's best silent hour netting ≈ 0.2% of the reserve
//!     at pump's 1.25% and a 2% discount, up to ≈ 1.4% at a fee of 0.25%
//!     and the ramp's top, and a pump HELD through several silent hours
//!     adds ≈ 0.6% per further hour while the vault has SOL waiting. What
//!     is bounded is the VAULT's loss: ≈ 2.1% of the damped base per
//!     silent hour.
//!   - THE REFERENCE MARK: the SOL/USDC reference — Raydium's two vault
//!     balances, read by every writer — is recorded into each minute's
//!     slot beside the pump reading (within a minute the pair with more
//!     lamports per USDC wins), and the USDC burn and the stars convert
//!     their dollars through the hour's best pair, live one included. A
//!     reference moved inside one transaction can only raise what a USDC
//!     spend is worth, never lower it; to lower it the mover has to hold
//!     the deepest SOL/USDC pool moved for a whole hour.
//!   - TWO PDAs. `["claimer"]` is the configs' feeClaimer and the DAMM
//!     position owner: it signs into Meteora's programs and owns nothing
//!     but the position NFTs; the fees land directly in the vault's own
//!     token accounts. `["vault"]` owns those accounts and signs only
//!     token-program instructions (burn, payout). A hostile upgrade of a
//!     Meteora program holding the claimer's signature can deposit into
//!     the vault, never withdraw from it.
//!   - PUMP IS PRICED THE WAY PUMP PRICES: quote vault plus the pool's
//!     `virtual_quote_reserves`; if that correction exceeds 2% of the
//!     vault, the program refuses to price (a boosted pool, a changed
//!     layout, anything unexpected) and the burn pauses.
//!   - STATS at 1,024 bytes, one counter per thing that happened,
//!     written only by the instruction that did it. `record_price`
//!     writes the ramp's clock there as well; the claims and the burns
//!     write the two vault flags the clock reads, so the crank itself
//!     carries no vault account. `initialize` seeds the allowance base
//!     from a live reading, so no first burn ever sets it freely.
//!
//! WHAT MAKES "NOBODY CAN DIVERT THIS" TRUE, AND WHAT BREAKS IT
//! =============================================================
//!   1. No other code path: no admin, no withdraw, no authority field, no
//!      pause, no pointer.
//!   2. The upgrade authority. While one exists, whoever holds it can
//!      replace this code. It goes to the 2-of-3 Squads multisig at
//!      launch (`docs/launch-checklist.md`; no time lock at launch, 48
//!      hours once the system runs stably). It stays: the pinned foreign
//!      layouts make an unchangeable program the greater risk.
//!   3. The `feeClaimer` is written once, when a config is created, and
//!      the DBC program has NO instruction to change it. So the claimer
//!      PDA must be derived from the FINAL program id before the first
//!      mainnet config, and the config readback must assert
//!      `fee_claimer == claimer PDA` (not the vault).
//!
//! VERIFIED AGAINST SOURCE AND MAINNET, NOT ASSUMED
//! ================================================
//!   - DBC `claim_trading_fee` (discriminator 08ec5931987db151, 14
//!     accounts): `fee_claimer` is a signer, `token_a_account` and
//!     `token_b_account` are unconstrained token accounts, the base
//!     transfer is skipped when the base amount is 0 — so the first claim
//!     of a token needs no new account (`max_base_amount = 0`, any
//!     vault-owned token account in the base slot). Read in
//!     `ix_claim_partner_trading_fee.rs`.
//!   - DBC `claim_partner_pool_creation_fee` (fa ee 1a 04 8b 0a 65 f8, six
//!     accounts): `fee_receiver` is a plain writable account; the fee
//!     arrives as lamports and `sync_native` credits them. Run against
//!     the real program on a local validator: 90% of the fee the pool
//!     paid arrived in the vault's wrapped-SOL account (Meteora keeps
//!     10%).
//!   - DAMM v2 `claim_position_fee` (b4269a118521a2d3, 15 accounts, owner
//!     at index 10 as the signer): the receivers are unconstrained.
//!   - The pump AMM `Pool` account (owner pAMMBay6…, discriminator
//!     f19a6d0411b16dbc): `virtual_quote_reserves` is an i128 at offset
//!     245 — 8 + 1 + 2 + 6 × 32 + 8 + 32 + 1 + 1 — checked against the
//!     pump-swap SDK's IDL and a live read of the NIPPIN pool.
//!   - NIPPIN is Token-2022 with only MetadataPointer and TokenMetadata:
//!     no transfer fee, no transfer hook, no permanent delegate. Mint and
//!     freeze authority are empty.
//!
//! The program never swaps on pump itself: the vault would sign into an
//! upgradeable program whose layout changes every few weeks, and the fee
//! recipients a swap names are not deterministic (pump's SDK draws each at
//! random from a list in pump's global config), so the program could not
//! pin them.
use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
    program_pack::Pack,
};

// The TEST program id. Mainnet gets its own key and its own id; this line
// is changed and the program rebuilt before that deploy. Anchor compares
// this constant against the account the instruction actually runs in, so
// a stale id here is a program that rejects every call.
declare_id!("8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z");

// --- The addresses this program is pinned to ----------------------------
//
// Hard-coded on purpose. A configurable mint would be another lever
// someone could pull, and the point is that there are none.
pub const NIPPIN_MINT: Pubkey = pubkey!("8iQbSoL1v7KGJRHLqtn8Nj4wnFf6qegjBtQ11oK4pump");

/// The pump AMM pool the price is read from, pinned.
///
/// This is NOT optional. The floor is computed from a pool's reserves, so
/// a caller free to name the pool is a caller free to name the price.
/// The cost of pinning: if this pool is ever drained or retired, the burn
/// stops and only an upgrade can point the program at a new one. That is
/// the trade against a caller-chosen price, and a paused burn is the
/// cheaper failure.
pub const PUMP_POOL: Pubkey = pubkey!("G1yjUPKsytEy3ypAczD2hzsVyLPhGMHV6aECKBkF3N1k");

/// The pump AMM program: the pinned pool must be owned by it, or the
/// account is not a pump pool and nothing in it is a reserve.
pub const PUMP_AMM_PROGRAM: Pubkey = pubkey!("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");
/// sha256("account:Pool")[0..8] of the pump AMM program, read off the live
/// NIPPIN pool.
pub const PUMP_POOL_DISCRIMINATOR: [u8; 8] = [0xf1, 0x9a, 0x6d, 0x04, 0x11, 0xb1, 0x6d, 0xbc];
/// `pool_quote_token_account` sits at offset 171 of the pump `Pool`
/// (8 + 1 + 2 + 5 × 32): the pool's own statement of which account is its
/// quote vault, compared with the address this program derives.
pub const PUMP_QUOTE_VAULT_OFFSET: usize = 171;
/// `virtual_quote_reserves` (i128) at offset 245 (8 + 1 + 2 + 6 × 32 + 8 +
/// 32 + 1 + 1): pump's own pricing subtracts the creator and protocol fees
/// it keeps inside the quote vault through this field, and adds a boost on
/// boosted pools.
pub const PUMP_VIRTUAL_QUOTE_OFFSET: usize = 245;
/// The pool must be at least this long for the field to exist; pump
/// appends fields over time, so the length is bounded below, not pinned.
pub const PUMP_POOL_MIN_LEN: usize = PUMP_VIRTUAL_QUOTE_OFFSET + 16;
/// If the virtual correction exceeds this share of the quote vault, the
/// program does not know what it is looking at and refuses to price —
/// recording, burns and stars pause while it does.
pub const MAX_VIRTUAL_CORRECTION_BPS: u64 = 200;

pub const WSOL_MINT: Pubkey = pubkey!("So11111111111111111111111111111111111111112");
pub const ATA_PROGRAM: Pubkey = pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

/// The two token programs, PINNED.
///
/// `burn_from_vault` and `transfer_from_vault` invoke whatever program id
/// they are handed, with the vault PDA's signature. Signer privileges
/// propagate down a CPI chain, so an unpinned program account would let a
/// caller pass a program of their own, receive our PDA's signature, and
/// pass it on to the real token program to move the whole vault.
pub const NIPPIN_TOKEN_PROGRAM: Pubkey = pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
pub const WSOL_TOKEN_PROGRAM: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const DBC_PROGRAM: Pubkey = pubkey!("dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN");
pub const DAMM_V2_PROGRAM: Pubkey = pubkey!("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");

/// The two DBC configs this program claims from, PINNED: a stranger can
/// create a config naming our claimer as its fee claimer, and without the
/// pin the curve-fee and creation-fee claims would carry junk currencies
/// into the vault's statistics.
///
/// The mainnet configs are created on the launch day, before the build
/// (they are keypair accounts, so only their ADDRESSES are needed at build
/// time). An SBF build therefore takes both from the environment and FAILS
/// without them — a mainnet binary can never be built with the test
/// addresses by mistake. Host builds (`cargo test`) use the local
/// validator's configs. `verify:binary` checks that a mainnet build
/// carries the mainnet addresses.
#[cfg(target_os = "solana")]
pub const CONFIG_SOL: Pubkey = Pubkey::from_str_const(env!("NIPPIN_CONFIG_SOL"));
#[cfg(not(target_os = "solana"))]
pub const CONFIG_SOL: Pubkey = pubkey!("4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo");
#[cfg(target_os = "solana")]
pub const CONFIG_USDC: Pubkey = Pubkey::from_str_const(env!("NIPPIN_CONFIG_USDC"));
#[cfg(not(target_os = "solana"))]
pub const CONFIG_USDC: Pubkey = pubkey!("371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7");

/// sha256("global:claim_trading_fee")[0..8] — matched against an
/// instruction the DBC SDK built.
const IX_CLAIM_TRADING_FEE: [u8; 8] = [0x08, 0xec, 0x59, 0x31, 0x98, 0x7d, 0xb1, 0x51];
/// sha256("global:claim_position_fee")[0..8]. Carried by DAMM v2's
/// on-chain IDL and matched against an instruction the cp-amm SDK built:
/// 15 accounts, no arguments, `owner` at index 10 as the signer.
const IX_CLAIM_POSITION_FEE: [u8; 8] = [0xb4, 0x26, 0x9a, 0x11, 0x85, 0x21, 0xa2, 0xd3];
/// sha256("global:claim_partner_pool_creation_fee")[0..8]: six accounts,
/// no arguments, `fee_claimer` at index 2 as the signer, `fee_receiver`
/// at index 3.
const IX_CLAIM_POOL_CREATION_FEE: [u8; 8] = [250, 238, 26, 4, 139, 10, 101, 248];
/// `SyncNative` is instruction 17 in SPL Token. It takes one writable
/// account and no authority: it only reconciles a wrapped-SOL account's
/// token amount with the lamports actually sitting in it.
const IX_SYNC_NATIVE: u8 = 17;

// --- The USDC side ------------------------------------------------------

/// USDC is a plain SPL Token mint with 6 decimals (verified on mainnet:
/// 82 bytes, owned by TokenkegQfe…, decimals byte 6).
pub const USDC_MINT: Pubkey = pubkey!("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
pub const USDC_TOKEN_PROGRAM: Pubkey = WSOL_TOKEN_PROGRAM;

/// Where the SOL/USDC price comes from: the two token vaults of Raydium
/// AMM v4's SOL/USDC pool, read and never called. Measured: 105,573.75 SOL
/// against 10,128,744.82 USDC = 95.94 USDC/SOL; three independent pools
/// agreed within 0.25%. These are not associated token addresses, so they
/// cannot be derived: they are pinned.
pub const RAYDIUM_SOL_VAULT: Pubkey = pubkey!("DQyrAcCrDXQ7NeoqGgDCZwBvWDcYmFCjSb9JtteuvPpz");
pub const RAYDIUM_USDC_VAULT: Pubkey = pubkey!("HLmqeL62xR1QoZ1HKKbXRrdN1p3phKpxRMb2VVopvBBz");

pub const VAULT_SEED: &[u8] = b"vault";
pub const CLAIMER_SEED: &[u8] = b"claimer";
pub const STATS_SEED: &[u8] = b"stats";
/// The rewards pot — the vault's NIPPIN account for the rebates, a PDA
/// token account owned by the vault authority.
pub const POT_SEED: &[u8] = b"pot";

/// The app's fee wallet, PINNED: `reward_trade` proves a trade by the
/// app-fee transfer to this address in the same transaction. Pinned like
/// the two configs — an SBF build takes it from the environment and fails
/// without it, so a mainnet binary can never carry the test wallet; host
/// builds use the test wallet of the app's tests. Changing the fee wallet
/// is therefore a program upgrade, which is the point: the address the
/// rebate hinges on is not a parameter.
#[cfg(target_os = "solana")]
pub const APP_FEE_WALLET: Pubkey = Pubkey::from_str_const(env!("NIPPIN_APP_FEE_WALLET"));
#[cfg(not(target_os = "solana"))]
pub const APP_FEE_WALLET: Pubkey = pubkey!("ETBJtqgQhryPyEttzJ7cybYXGGWQ2Rk3tbuC5GvQgz5s");
/// The rebate: half the pool's 0.90% trading fee, as a share of the
/// app-fee transfer — the app fee is 0.45% of the trade, the rebate is
/// 0.45% of the trade, so the rebate is the transfer, one to one — a
/// constant, so that the arithmetic says what it does.
pub const REBATE_BPS_OF_FEE_TRANSFER: u64 = 10_000;
/// The rebate is bound to a TRADE. The fee transfer counts only up to
/// `APP_FEE_BPS` of the quote amount of a Meteora swap by the same signer
/// in the same transaction — a DBC `swap` on a pool of one of the two
/// configs, or a DAMM v2 `swap` on the pool the migration created for a
/// token of those configs. A fee transfer without such a swap is no trade
/// and earns nothing (`NoTrade`); a transfer above the cap counts as the
/// cap. The app's rate is mirrored here (`APP_FEE_BPS` in
/// `lib/constants.ts`; `tests/stress6-burn.mts` pins the pair).
pub const APP_FEE_BPS: u64 = 45;
/// sha256("global:swap")[0..8] — the same in both Meteora programs; the
/// instruction carries `SwapParameters { amount_in: u64, minimum_amount_out:
/// u64 }`, 24 bytes of data in all. DBC: 15 accounts, `config` at 1, `pool`
/// at 2, the trader's input and output token accounts at 3 and 4, the
/// base and quote mints at 7 and 8, `payer` (the signer) at 9, the quote
/// token program at 11. DAMM v2: 14 accounts, `pool` at 1, input and
/// output at 2 and 3, the two mints at 6 and 7, `payer` at 8, the two
/// token programs at 9 and 10. Both SDKs build `swap`, not `swap2`
/// (checked against the SDKs' IDLs: DBC 0.2.2, cp-amm 0.2.5).
pub const METEORA_SWAP_DISCRIMINATOR: [u8; 8] = [248, 198, 158, 145, 225, 117, 135, 200];
/// A DBC virtual pool's account discriminator and the seed of its PDA:
/// `["pool", config, max(mint_a, mint_b), min(mint_a, mint_b)]` under the
/// DBC program — the same derivation the registry and the app use.
pub const DBC_VIRTUAL_POOL_DISCRIMINATOR: [u8; 8] = [213, 224, 5, 209, 98, 69, 119, 92];
pub const POOL_SEED: &[u8] = b"pool";
/// The DAMM v2 config the DBC migration creates pools under — pinned at
/// build time like the configs (the registry pins the same one). Its
/// `pool_creator_authority` is the DBC program's pool authority (read on
/// mainnet, `rehearsal/mainnet/damm_v2_migration_config.json`), so a pool
/// at `["pool", this config, max(mints), min(mints)]` under DAMM v2 was
/// created by a DBC migration and by nothing else.
#[cfg(target_os = "solana")]
pub const DAMM_MIGRATION_CONFIG: Pubkey = Pubkey::from_str_const(env!("NIPPIN_DAMM_MIGRATION_CONFIG"));
#[cfg(not(target_os = "solana"))]
pub const DAMM_MIGRATION_CONFIG: Pubkey = pubkey!("A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck");
/// The stars' weight: its half-life and decay table, copied from
/// `nippin-registry` (`HALF_LIFE_SECONDS`, `DECAY_Q32`) so a star's weight
/// fades exactly as the meter's volume does: the two scores are added in
/// the app, lamports to lamports. A test in each program pins the table.
pub const HALF_LIFE_SECONDS: i64 = 86_400;
pub const DECAY_Q32: [u64; 65] = [
    4294967296, 4248701965, 4202935003, 4157661043, 4112874773, 4068570940, 4024744348, 3981389855,
    3938502376, 3896076880, 3854108391, 3812591987, 3771522796, 3730896002, 3690706840, 3650950594,
    3611622603, 3572718252, 3534232978, 3496162267, 3458501653, 3421246719, 3384393094, 3347936457,
    3311872529, 3276197082, 3240905930, 3205994934, 3171459999, 3137297074, 3103502151, 3070071267,
    3037000500, 3004285971, 2971923842, 2939910317, 2908241642, 2876914102, 2845924021, 2815267765,
    2784941738, 2754942382, 2725266179, 2695909648, 2666869345, 2638141863, 2609723834, 2581611923,
    2553802834, 2526293303, 2499080105, 2472160047, 2445529972, 2419186755, 2393127307, 2367348571,
    2341847524, 2316621173, 2291666561, 2266980759, 2242560872, 2218404036, 2194507417, 2170868212,
    2147483648,
];

// --- The high-water mark ---------------------------------------------------
//
// The burn paths price NIPPIN off the pinned pool's reserves, and those
// can be moved in the same transaction. Pump the pool first and the floor
// — the NIPPIN the caller must hand over — collapses; burn; sell back.
//
// THE IDEA. The program keeps the HIGHEST "NIPPIN per SOL" the pool has
// shown in the last hour and prices a burn off the higher of that and the
// current reading. Pumping the pool makes the current reading LOWER, and a
// lower number does not move a maximum. To steal, an attacker has to make
// every RECORDED reading of the hour his own: hold the pool pumped for the
// whole hour, or — while nobody else records — pump, record and sell back
// inside one transaction a minute, paying the pool's fee on both legs each
// time. The hourly allowance below bounds what that can ever yield.
//
// THREE DETAILS THAT ARE NOT OPTIONAL:
//
// 1. MINUTE BUCKETS, not a list. Sixty slots, one per minute of the hour,
//    each holding one sample. A write into a slot whose minute is already
//    there can only RAISE it. A list anyone could append to would let a
//    spammer push an hour of honest samples out with sixty transactions.
//
// 2. RESERVE PAIRS, not a rate. The floor is reserve_base * spend /
//    (reserve_quote + spend), which depends on both reserves. Every slot
//    stores the pair, and the maximum is taken over the FLOORS computed
//    from the pairs for the spend at hand.
//
// 3. COVERAGE OF AT LEAST THIRTY SLOTS, or no burn: the readings come
//    from app transactions alone, and a thinner hour is easier to own.
//    When the hour is thin the program refuses — it never falls back to
//    the current reading, which a burn's own transaction can move before
//    it burns.
//
// WHO WRITES. Anyone, through `record_price`, which the app appends to
// the trades, launches and claims of the launched tokens; every burn,
// every star and every rebate records too, and `initialize` writes the
// first reading. A writer can only raise the floor: a dumped reading makes
// every burn dearer for the sixty minutes it stays in the hour, and
// whoever repeats it keeps the burn dear for as long as he pays for it
// (`docs/program.md`, the threat model), while the ramp's clock may run on
// (the discount ramp, below).
pub const HISTORY_SEED: &[u8] = b"history";
/// Slots in the history: one per minute, a full hour.
pub const HISTORY_BUCKETS: usize = 60;
/// Seconds per slot.
pub const BUCKET_SECONDS: i64 = 60;
/// Slots of the last hour that must carry a sample before a burn or a
/// star is priced. See detail 3 above before changing it.
pub const MIN_HISTORY_COVERAGE: usize = 30;

// --- The hourly allowance ---------------------------------------------------
//
// Per rolling 60 minutes the burn pays out at most 2% of the pump pool's
// quote reserve, the reserve taken as the SMALLEST recorded sample of the
// hour. Pumping the pool raises the reserve and so does not raise the
// limit; lowering it costs the attacker his own money. At the measured
// reserve that is about 1.2 SOL per hour; at a $5M market cap about 20 SOL
// per hour while nobody adds liquidity (the reserve grows with the price's
// root).
//
// Why 2%: to make the program price NIPPIN at ~45% of its value an attacker
// must buy and resell about half the pool's reserve, which costs him ~1.3%
// of the reserve in pump fees; capped at 2% of the reserve per hour, of
// which the vault gets ~0.9% back in NIPPIN at a 2% discount, he can take
// at most ~1.1% — less than the pump costs at pump's 1.25%. The held-pump
// attack nets him a little at small depths — ≈ 0.2% of the reserve at
// pump's 1.25% and a 2% discount, more at lower fees and higher discounts
// (the table the test `the_held_pump_is_bounded_by_the_damped_base` prints)
// — but never costs the vault more than the damped base allows.
//
// ONE limit for both currencies, the USDC side counted in lamports at the
// floor's own reference read: two separate limits would let one poisoned
// hour pay out twice. The window is rolling: thirteen five-minute buckets
// of lamports paid out, which always cover at least the last 60 minutes
// (and at most 65). A limit per clock hour would let one poisoned window
// pay at 10:59 and again at 11:00.
//
// REFUSE, NEVER CLAMP: a burn that would cross the allowance fails whole;
// the app shows "max now" so nobody runs into it unknowingly.
//
// THE DAMPED BASE: the hour's smallest sample is the right base only while
// an honest reading is in the hour. In an hour without one app transaction
// the attacker is the only recorder, and the hour's "smallest" reserve is
// his pumped one — the limit would grow with his pump. So the 2% applies
// to a BASE kept in Stats that follows the hour's minimum DOWN at once but
// may RISE by at most 5% per elapsed hour (and never more than 5% between
// two updates, so a week without a burn does not let the first burn after
// it set the base freely). Honest growth of the pool is followed at ×3.2 a
// day; a pump cannot lift the limit by more than 5% an hour. Measured on
// the real functions (`the_held_pump_is_bounded_by_the_damped_base`): the
// vault's worst hour falls from ≈ 10% of the reserve to ≈ 2.1% of the
// damped base, and THAT bound holds at every pump, at every pump fee and
// at every discount of the ramp — it is the guarantee. What the attacker
// nets depends on pump's fee and on the discount he reaches: ≈ 0.2% of the
// reserve at pump's 1.25% and a 2% discount, several times that at a fee
// of 0.25% or at the ramp's top in a silent hour he made himself (the test
// prints the table). Pumps of half the reserve or more lose for him at
// pump's 1.25% and a 2% discount. The base is seeded at `initialize` from
// the reading of that moment, so the first burn ever has a cap too — 2% of
// the SEED: `initialize` is permissionless, so the bound holds from the
// first burn on only if it was sent in an honest moment (the launch sends
// it right after the deploy and reads the seed back).
pub const ALLOWANCE_BPS: u64 = 200;
pub const ALLOWANCE_BUCKETS: usize = 13;
pub const ALLOWANCE_BUCKET_SECONDS: i64 = 300;
/// How much the allowance base may rise per hour, in basis points.
pub const ALLOWANCE_BASE_RISE_BPS_PER_HOUR: u64 = 500;
/// Elapsed time counts up to one hour per update.
pub const ALLOWANCE_BASE_RISE_WINDOW: i64 = 3_600;

// --- The discount ramp -------------------------------------------------------
//
// Whoever has to BUY the NIPPIN first pays pump's 1.25%, the app's 0.45%
// and the thin pool's price impact (0.2–1.7%) — 1.9–3.4% in all. So the
// discount RAMPS with the time a burn has been possible: 1% per minute up
// to 5% after five minutes, then 0.15% per minute up to 50% after five
// hours and five minutes. Every burn resets it. Bots take it at 3–5%
// whenever the market is active (they burn NIPPIN too); the high end is
// for the quiet hours.
//
// Three rules keep the ramp honest:
//   - THE CLOCK RUNS ONLY WHILE A BURN IS POSSIBLE — thirty of the last
//     sixty minutes recorded, the hour's allowance not exhausted, and the
//     vault holding at least one minimum burn in SOL or USDC. A thin hour
//     (nothing recorded, the burn closed) does not end with the ramp at
//     the top, so waiting for the thin hour is not rewarded.
//   - ONE clock for SOL and USDC: the idle currency does not ramp while
//     the other uses the shared allowance.
//   - EVERY BURN RESETS IT.
//
// The clock is kept as TWO STATES: one field, `ramp_open_since` — zero
// while the burn is closed, the moment the clock last started while it is
// open. Every writer of the history (a `record_price`, a star, a rebate)
// and every burn asks the same question, "is a burn of the minimum possible
// right now?" (`ramp_touch`): no → the clock is closed and shows nothing;
// yes and it was closed → it starts now; yes and it was open → it shows the
// time since it started. A burn resets it and starts it again only if a
// burn is still possible after the payout. What it shows is never more than
// the time during which a burn of the minimum, SENT with its own reading as
// the handler records it, would have passed on the readings the history
// holds (`tests.rs` asks an oracle once a minute across the stretch). The
// question reads the recorded history only: a dip of the pool that no
// transaction of this program records is invisible to it. The vault
// condition is carried by two flags written by the instructions that change
// a vault balance — the claims and the burns — so the trade's crank reads
// two bytes instead of two accounts.
//
// `burnable_at` asks on the base the next burn WOULD set (`hour_min_quote`
// under `allowance_base_cap`), so a dump that leaves no room for a minimum
// burn closes the clock. A dump that leaves room does NOT: the floor stays
// raised for an hour, the clock runs on, and the first burn after it
// carries that hour's discount.
//
// The damage is bounded by the allowance: the first burn after a pause
// moves at most one hour's allowance (2% of the hour's low), of which the
// burner keeps at most half at 50% — at most 1% of the pool's hourly low
// per hour; the rest burns. `floor_from_reserves` refuses a full discount,
// and 5,000 is half of it.
pub const RAMP_FAST_BPS_PER_MINUTE: u64 = 100;
pub const RAMP_FAST_SECONDS: i64 = 300;
pub const RAMP_FAST_TOP_BPS: u64 = 500;
pub const RAMP_SLOW_BPS_PER_MINUTE: u64 = 15;
pub const RAMP_MAX_BPS: u64 = 5_000;
/// Seconds of burnable time until the ramp is full: 300 + (5,000 − 500) ×
/// 60 ÷ 15 = 18,300 (five hours and five minutes).
pub const RAMP_FULL_SECONDS: i64 = 18_300;

/// Below these, the pool is too thin to price against and the program
/// refuses to record or price. Not cosmetic: the floor is reserve_base *
/// spend / (reserve_quote + spend), and a pool drained of NIPPIN prices
/// the vault's quote at almost nothing. A fraction of the pool's measured
/// reserves.
pub const MIN_POOL_QUOTE_RESERVE: u64 = 1_000_000_000;       // 1 SOL
pub const MIN_POOL_BASE_RESERVE: u64 = 1_000_000_000_000;    // 1M NIPPIN

/// The same guard for the SOL/USDC reference. Measured depth 105,573 SOL
/// and 10.1M USDC.
pub const MIN_REF_SOL_RESERVE: u64 = 1_000_000_000_000;          // 1,000 SOL
pub const MIN_REF_USDC_RESERVE: u64 = 1_000_000_000_000;         // 1,000,000 USDC

/// Below this a burn costs more attention than it removes. 0.02 SOL.
pub const MIN_BURN_LAMPORTS: u64 = 20_000_000; // 0.02 SOL
/// The same threshold for the USDC side, in USDC's own smallest unit — a
/// separate constant, so the CHECK never depends on a pool price. 2 USDC
/// against 0.02 SOL is the round equivalent at ~96 USDC/SOL.
pub const MIN_BURN_USDC: u64 = 2_000_000; // 2 USDC, 6 decimals

// --- Stars ---------------------------------------------------------------
//
// On every token's page anyone may pay NIPPIN worth ten dollars into the
// rewards pot and the token gets a star. Stars are a counter in a small
// account per token mint, written only by this program, never decremented,
// never closed. A star costs ten USDC turned into NIPPIN by the same two
// readings the USDC burn uses, with no discount; the NIPPIN moves straight
// out of the buyer's own account into the pot. Nothing enters the vault's
// quote accounts and nothing leaves them; the pot pays out nothing but the
// rebates.
//
// Whether the mint is one of ours is deliberately not checked: a star on a
// foreign mint pays NIPPIN into the pot and harms no one; the app lists
// only our own tokens.
pub const STARS_SEED: &[u8] = b"stars";
/// What one star costs, in USDC's raw units (six decimals): ten dollars.
pub const STAR_PRICE_USDC: u64 = 10_000_000;
/// The most stars one instruction may buy — against the one zero too
/// many, not against anyone's budget. 10.
pub const MAX_STARS_PER_INSTRUCTION: u64 = 10;

/// Written into the statistics account by `initialize` and by every burn,
/// star, rebate and claim that books into it, so an account can say which
/// build last booked.
pub const PROGRAM_VERSION: u8 = 1;
/// The layout of `Stats`. Bumped only when the byte layout changes.
pub const STATS_SCHEMA: u8 = 1;

/// `Claimed.kind` and the counters: where a claim came from.
pub const CLAIM_KIND_CURVE: u8 = 0;
pub const CLAIM_KIND_LP: u8 = 1;
pub const CLAIM_KIND_CREATION: u8 = 2;

#[program]
pub mod nippin_burn {
    use super::*;

    /// Creates the statistics account, the price history and the rewards
    /// pot. Anyone may call it, once; the caller pays the rent and gets no
    /// rights in return. The bumps of the vault, the claimer and the pot
    /// are stored so every later instruction can verify them without a
    /// `find`.
    ///
    /// It also reads the pinned pool once and SEEDS the allowance base
    /// with its quote reserve (and records that reading as the first
    /// sample). Without a seed the first burn ever would set the base from
    /// whatever the hour's smallest sample was — uncapped, since there was
    /// nothing to cap against — so whoever owned the first hour could pump
    /// it once. Anyone may send this, and the seed is the reserve of the
    /// sender's moment: the deployer sends it right after the deploy and
    /// reads the seed back. From then on the base can only follow the
    /// hour's minimum down at once and up by 5% an hour.
    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        let (q, b) = read_pump_reserves(
            &ctx.accounts.pump_pool,
            &ctx.accounts.pool_quote_token_account,
            &ctx.accounts.pool_base_token_account,
        )?;
        let now = Clock::get()?.unix_timestamp;
        // The rewards pot — a NIPPIN token account at ["pot"], owned by
        // the vault authority, created here once and never closed. Rent
        // from the caller, like the two state accounts.
        create_pot(
            &ctx.accounts.payer,
            &ctx.accounts.pot,
            &ctx.accounts.vault_authority,
            &ctx.accounts.nippin_mint,
            &ctx.accounts.base_token_program,
            &ctx.accounts.system_program,
            ctx.bumps.pot,
        )?;
        let s = &mut ctx.accounts.stats;
        ***s = Stats::default();
        s.bump = ctx.bumps.stats;
        s.vault_bump = ctx.bumps.vault_authority;
        s.claimer_bump = ctx.bumps.claimer;
        s.pot_bump = ctx.bumps.pot;
        s.version = PROGRAM_VERSION;
        s.schema = STATS_SCHEMA;
        allowance_base_update(s, now, q);
        let (rs, ru) = read_reference_or_zero(&ctx.accounts.ref_sol_vault, &ctx.accounts.ref_usdc_vault)?;
        let h = &mut ctx.accounts.history;
        h.bump = ctx.bumps.history;
        h.buckets = [PriceSample::default(); HISTORY_BUCKETS];
        record_sample(h, now, q, b)?;
        record_reference(h, now, rs, ru);
        Ok(())
    }

    /// Writes the pinned pool's current reading into the slot for this
    /// minute and touches the discount ramp's clock. Anyone may call it,
    /// as often as they like; the app appends it to every transaction it
    /// builds, after the claim that transaction carries. A writer can only
    /// raise the floor and only move the clock the way the history, the
    /// allowance ring and the vault flags say. Nothing else is read and
    /// nothing is paid. Seven accounts, the two reference vaults among
    /// them, and no vault account: the vault's state comes from the two
    /// flags the claims and the burns write.
    pub fn record_price(ctx: Context<RecordPrice>) -> Result<()> {
        let (q, b) = read_pump_reserves(
            &ctx.accounts.pump_pool,
            &ctx.accounts.pool_quote_token_account,
            &ctx.accounts.pool_base_token_account,
        )?;
        let now = Clock::get()?.unix_timestamp;
        // The sample first, the clock second: a recorder whose sample
        // completes the thirty minutes opens the clock with this crank.
        record_sample(&mut ctx.accounts.history, now, q, b)?;
        let (rs, ru) = read_reference_or_zero(&ctx.accounts.ref_sol_vault, &ctx.accounts.ref_usdc_vault)?;
        record_reference(&mut ctx.accounts.history, now, rs, ru);
        ramp_touch(&mut ctx.accounts.stats, &ctx.accounts.history, now);
        Ok(())
    }

    /// Claims the platform's curve fee of one pool into the vault.
    ///
    /// Rides on every curve trade the app builds (the pool that trade
    /// touches), and anyone may call it for any pool of our two configs.
    /// The claimer PDA signs as the config's feeClaimer; the DBC program
    /// validates everything forwarded (pool ↔ config, vaults, mints) and
    /// `config.fee_claimer == claimer`.
    ///
    /// `max_base` 0 skips the base side entirely (DBC does not touch the
    /// base receiver then), so a token's first claim needs no new account:
    /// the app passes any existing vault-owned token account in that
    /// slot. `max_quote` u64::MAX claims the whole open fee.
    pub fn crank_claim(ctx: Context<CrankClaim>, max_base: u64, max_quote: u64) -> Result<()> {
        let a = &ctx.accounts;
        // Only our two configs, and the quote mint each of them was
        // created with. The DBC program checks pool.config == config, so
        // this one comparison locks the pool to our configs as well.
        let expected_quote = quote_mint_of_config(&a.config.key())?;
        require_keys_eq!(a.quote_mint.key(), expected_quote, BurnError::WrongMint);
        require_known_token_program(&a.base_token_program.key())?;
        // Both quote currencies are classic SPL Token mints.
        require_keys_eq!(
            a.quote_token_program.key(), WSOL_TOKEN_PROGRAM, BurnError::WrongTokenProgram);

        // THE DESTINATIONS ARE DERIVED, NOT FORWARDED. The quote receiver
        // is the vault's own associated account for this currency — the
        // account the burn pays out of. The base receiver must be owned
        // by the vault; which mint it carries does not matter when
        // nothing is transferred into it (max_base = 0), and if something
        // is, the token program refuses a mint mismatch.
        let vault = vault_address(a.stats.vault_bump)?;
        require_keys_eq!(
            a.vault_quote_account.key(),
            associated_token_address(&vault, &expected_quote, &WSOL_TOKEN_PROGRAM),
            BurnError::WrongReserveAccount
        );
        require_vault_owned(&a.vault_base_account, &vault)?;

        let before = token_amount(&a.vault_quote_account)?;

        let mut data = Vec::with_capacity(24);
        data.extend_from_slice(&IX_CLAIM_TRADING_FEE);
        data.extend_from_slice(&max_base.to_le_bytes());
        data.extend_from_slice(&max_quote.to_le_bytes());

        let metas = vec![
            AccountMeta::new_readonly(a.pool_authority.key(), false),
            AccountMeta::new_readonly(a.config.key(), false),
            AccountMeta::new(a.pool.key(), false),
            AccountMeta::new(a.vault_base_account.key(), false),
            AccountMeta::new(a.vault_quote_account.key(), false),
            AccountMeta::new(a.base_vault.key(), false),
            AccountMeta::new(a.quote_vault.key(), false),
            AccountMeta::new_readonly(a.base_mint.key(), false),
            AccountMeta::new_readonly(a.quote_mint.key(), false),
            // The feeClaimer. A PDA signs here, which is the whole trick.
            AccountMeta::new_readonly(a.claimer.key(), true),
            AccountMeta::new_readonly(a.base_token_program.key(), false),
            AccountMeta::new_readonly(a.quote_token_program.key(), false),
            AccountMeta::new_readonly(a.dbc_event_authority.key(), false),
            AccountMeta::new_readonly(a.dbc_program.key(), false),
        ];
        let infos = vec![
            a.pool_authority.to_account_info(),
            a.config.to_account_info(),
            a.pool.to_account_info(),
            a.vault_base_account.to_account_info(),
            a.vault_quote_account.to_account_info(),
            a.base_vault.to_account_info(),
            a.quote_vault.to_account_info(),
            a.base_mint.to_account_info(),
            a.quote_mint.to_account_info(),
            a.claimer.to_account_info(),
            a.base_token_program.to_account_info(),
            a.quote_token_program.to_account_info(),
            a.dbc_event_authority.to_account_info(),
            a.dbc_program.to_account_info(),
        ];
        let bump = a.stats.claimer_bump;
        invoke_signed(
            &Instruction { program_id: DBC_PROGRAM, accounts: metas, data },
            &infos,
            &[&[CLAIMER_SEED, &[bump]]],
        )?;

        // Count what arrived, not what was asked for.
        let after = token_amount(&ctx.accounts.vault_quote_account)?;
        let gained = after.saturating_sub(before);
        let now = Clock::get()?.unix_timestamp;
        credit_claim(&mut ctx.accounts.stats, CLAIM_KIND_CURVE, &expected_quote, gained, now);
        set_vault_funded(&mut ctx.accounts.stats, &expected_quote, after);
        emit_cpi!(Claimed {
            source: ctx.accounts.pool.key(),
            quote_mint: expected_quote,
            gained,
            kind: CLAIM_KIND_CURVE,
            unix: now,
        });
        Ok(())
    }

    /// Claims the platform's share of a MIGRATED pool's fee into the vault.
    ///
    /// After migration the permanently locked DAMM v2 position belongs to
    /// the feeClaimer — so to the claimer PDA, which signs here as the
    /// position's owner. Deploy without this and the platform's share of
    /// every migrated pool accrues for ever with no way out.
    ///
    /// Not locked to our configs in the program (a migrated pool does not
    /// record which config it came from); the app offers only positions
    /// in the pools of our own tokens, and someone else's position can only
    /// bring money in, never take any out.
    pub fn crank_claim_lp(ctx: Context<CrankClaimLp>) -> Result<()> {
        let a = &ctx.accounts;
        require_known_token_program(&a.token_a_program.key())?;
        require_known_token_program(&a.token_b_program.key())?;
        let vault = vault_address(a.stats.vault_bump)?;
        // Both receivers must be the vault's own, and the measured one
        // must be the vault's associated account for a quote currency —
        // otherwise a caller could name the BASE side as the measured
        // account and quietly deflate the statistics.
        require_vault_owned(&a.vault_token_a_account, &vault)?;
        require_vault_owned(&a.vault_token_b_account, &vault)?;
        let q = a.vault_quote_account.key();
        let measured_mint = if q == a.vault_token_a_account.key() {
            a.token_a_mint.key()
        } else if q == a.vault_token_b_account.key() {
            a.token_b_mint.key()
        } else {
            return err!(BurnError::WrongReserveAccount);
        };
        require!(
            measured_mint == WSOL_MINT || measured_mint == USDC_MINT,
            BurnError::WrongReserveAccount
        );
        require_keys_eq!(
            q,
            associated_token_address(&vault, &measured_mint, &WSOL_TOKEN_PROGRAM),
            BurnError::WrongReserveAccount
        );
        let before = token_amount(&a.vault_quote_account)?;

        let data = IX_CLAIM_POSITION_FEE.to_vec();
        let metas = vec![
            AccountMeta::new_readonly(a.pool_authority.key(), false),
            AccountMeta::new_readonly(a.pool.key(), false),
            AccountMeta::new(a.position.key(), false),
            AccountMeta::new(a.vault_token_a_account.key(), false),
            AccountMeta::new(a.vault_token_b_account.key(), false),
            AccountMeta::new(a.token_a_vault.key(), false),
            AccountMeta::new(a.token_b_vault.key(), false),
            AccountMeta::new_readonly(a.token_a_mint.key(), false),
            AccountMeta::new_readonly(a.token_b_mint.key(), false),
            AccountMeta::new_readonly(a.position_nft_account.key(), false),
            // The position owner. The claimer signs, as on the curve.
            AccountMeta::new_readonly(a.claimer.key(), true),
            AccountMeta::new_readonly(a.token_a_program.key(), false),
            AccountMeta::new_readonly(a.token_b_program.key(), false),
            AccountMeta::new_readonly(a.damm_event_authority.key(), false),
            AccountMeta::new_readonly(a.damm_program.key(), false),
        ];
        let infos = vec![
            a.pool_authority.to_account_info(),
            a.pool.to_account_info(),
            a.position.to_account_info(),
            a.vault_token_a_account.to_account_info(),
            a.vault_token_b_account.to_account_info(),
            a.token_a_vault.to_account_info(),
            a.token_b_vault.to_account_info(),
            a.token_a_mint.to_account_info(),
            a.token_b_mint.to_account_info(),
            a.position_nft_account.to_account_info(),
            a.claimer.to_account_info(),
            a.token_a_program.to_account_info(),
            a.token_b_program.to_account_info(),
            a.damm_event_authority.to_account_info(),
            a.damm_program.to_account_info(),
        ];
        let bump = a.stats.claimer_bump;
        invoke_signed(
            &Instruction { program_id: DAMM_V2_PROGRAM, accounts: metas, data },
            &infos,
            &[&[CLAIMER_SEED, &[bump]]],
        )?;

        let after = token_amount(&ctx.accounts.vault_quote_account)?;
        let gained = after.saturating_sub(before);
        let now = Clock::get()?.unix_timestamp;
        credit_claim(&mut ctx.accounts.stats, CLAIM_KIND_LP, &measured_mint, gained, now);
        set_vault_funded(&mut ctx.accounts.stats, &measured_mint, after);
        emit_cpi!(Claimed {
            source: ctx.accounts.position.key(),
            quote_mint: measured_mint,
            gained,
            kind: CLAIM_KIND_LP,
            unix: now,
        });
        Ok(())
    }

    /// Claims the pool CREATION fee of one pool into the vault. Rides on
    /// the launch transaction (once per pool); anyone may call it later
    /// for a pool launched without the app.
    ///
    /// The fee arrives as LAMPORTS into the vault's wrapped-SOL account —
    /// `fee_receiver` is a plain writable account in the DBC layout — and
    /// `sync_native` credits them as a balance.
    pub fn crank_claim_creation_fee(ctx: Context<CrankClaimCreationFee>) -> Result<()> {
        let a = &ctx.accounts;
        // Our configs only: the creation fee is a lamport amount in both,
        // so the destination is the vault's WSOL account either way.
        quote_mint_of_config(&a.config.key())?;
        let vault = vault_address(a.stats.vault_bump)?;
        require_keys_eq!(
            a.vault_quote_account.key(),
            associated_token_address(&vault, &WSOL_MINT, &WSOL_TOKEN_PROGRAM),
            BurnError::WrongReserveAccount
        );
        // Lamports that reached the account by a plain transfer are credited
        // first, so they are not counted as this claim's fee.
        sync_native(&a.quote_token_program, &a.vault_quote_account)?;
        let before = token_amount(&a.vault_quote_account)?;

        let data = IX_CLAIM_POOL_CREATION_FEE.to_vec();
        let metas = vec![
            AccountMeta::new_readonly(a.config.key(), false),
            AccountMeta::new(a.pool.key(), false),
            AccountMeta::new_readonly(a.claimer.key(), true),
            AccountMeta::new(a.vault_quote_account.key(), false),
            AccountMeta::new_readonly(a.dbc_event_authority.key(), false),
            AccountMeta::new_readonly(a.dbc_program.key(), false),
        ];
        let infos = vec![
            a.config.to_account_info(),
            a.pool.to_account_info(),
            a.claimer.to_account_info(),
            a.vault_quote_account.to_account_info(),
            a.dbc_event_authority.to_account_info(),
            a.dbc_program.to_account_info(),
        ];
        let bump = a.stats.claimer_bump;
        invoke_signed(
            &Instruction { program_id: DBC_PROGRAM, accounts: metas, data },
            &infos,
            &[&[CLAIMER_SEED, &[bump]]],
        )?;
        sync_native(&a.quote_token_program, &a.vault_quote_account)?;

        let after = token_amount(&ctx.accounts.vault_quote_account)?;
        let gained = after.saturating_sub(before);
        let now = Clock::get()?.unix_timestamp;
        credit_claim(&mut ctx.accounts.stats, CLAIM_KIND_CREATION, &WSOL_MINT, gained, now);
        set_vault_funded(&mut ctx.accounts.stats, &WSOL_MINT, after);
        emit_cpi!(Claimed {
            source: ctx.accounts.pool.key(),
            quote_mint: WSOL_MINT,
            gained,
            kind: CLAIM_KIND_CREATION,
            unix: now,
        });
        Ok(())
    }

    /// THE BURN, SOL side — the program prices, the caller supplies the
    /// NIPPIN, nothing is claimed.
    ///
    /// Reads the pump pool, works out how much NIPPIN `spend` lamports are
    /// worth at the hour's best price, takes the ramp's discount off that
    /// quantity, **pulls** that much NIPPIN out of the caller's own
    /// account, burns it and pays `spend` out of the vault — all in one
    /// instruction, so delivery and payout are bound to one signer.
    ///
    /// `spend` is explicit, between the minimum and the vault's balance;
    /// the hourly allowance may refuse it (the app shows "max now").
    /// `max_delivery` is the most NIPPIN the caller will hand over for
    /// it, zero for no limit — the caller's own slippage guard.
    pub fn crank_burn_quoted(
        ctx: Context<CrankBurnQuoted>,
        spend: u64,
        max_delivery: u64,
    ) -> Result<()> {
        // The vault's own accounts are derived FIRST, before any balance
        // is read.
        let vault = ctx.accounts.vault_authority.key();
        require_keys_eq!(
            ctx.accounts.vault_quote_account.key(),
            associated_token_address(&vault, &WSOL_MINT, &WSOL_TOKEN_PROGRAM),
            BurnError::WrongReserveAccount
        );
        require_keys_eq!(
            ctx.accounts.vault_base_account.key(),
            associated_token_address(&vault, &NIPPIN_MINT, &NIPPIN_TOKEN_PROGRAM),
            BurnError::WrongReserveAccount
        );
        let balance = token_amount(&ctx.accounts.vault_quote_account)?;
        require!(balance >= MIN_BURN_LAMPORTS, BurnError::BelowMinimum);
        require!(
            spend >= MIN_BURN_LAMPORTS && spend <= balance,
            BurnError::SpendOutOfRange
        );
        // The vault IS funded in this currency (just verified); a direct
        // transfer nobody claimed would otherwise be unknown to the flag.
        set_vault_funded(&mut ctx.accounts.stats, &WSOL_MINT, balance);

        let (q, b) = read_pump_reserves(
            &ctx.accounts.pump_pool,
            &ctx.accounts.pool_quote_token_account,
            &ctx.accounts.pool_base_token_account,
        )?;
        let now = Clock::get()?.unix_timestamp;
        // The sample and the reference first, so this minute's slot
        // carries both before anything is priced.
        record_sample(&mut ctx.accounts.history, now, q, b)?;
        let (rs, ru) = read_reference_or_zero(&ctx.accounts.ref_sol_vault, &ctx.accounts.ref_usdc_vault)?;
        record_reference(&mut ctx.accounts.history, now, rs, ru);
        // Settle the ramp, record, floor against the hour, check coverage,
        // check and book the allowance, reset the ramp — the whole
        // decision, in one pure function the tests call as well.
        let quote = price_burn_ramped(
            &mut ctx.accounts.history,
            &mut ctx.accounts.stats,
            now, q, b, spend,
        )?;
        let floor = quote.floor;
        require!(floor > 0, BurnError::PoolTooThin);
        require!(within_delivery_cap(floor, max_delivery), BurnError::DeliveryAboveMax);

        let bump = ctx.accounts.stats.vault_bump;
        let seeds: &[&[&[u8]]] = &[&[VAULT_SEED, &[bump]]];
        transfer_from_caller(
            &ctx.accounts.base_token_program,
            &ctx.accounts.caller_nippin_account,
            &ctx.accounts.vault_base_account,
            &ctx.accounts.payer,
            floor,
        )?;
        // Burn the vault's whole NIPPIN balance, not just what arrived:
        // NIPPIN sent to the account from outside would otherwise sit there
        // for good.
        let delivered = token_amount(&ctx.accounts.vault_base_account)?;
        require!(delivered >= floor, BurnError::DeliveredTooLittle);
        // Burn first, pay second.
        burn_from_vault(
            &ctx.accounts.base_token_program,
            &ctx.accounts.vault_base_account,
            &ctx.accounts.nippin_mint,
            &ctx.accounts.vault_authority,
            delivered,
            seeds,
        )?;
        transfer_from_vault(
            &ctx.accounts.quote_token_program,
            &ctx.accounts.vault_quote_account,
            &ctx.accounts.caller_quote_account,
            &ctx.accounts.vault_authority,
            spend,
            seeds,
        )?;

        // The clock was reset by the pricing; whether it starts again now
        // depends on what the vault holds AFTER this payout (the other
        // currency's flag as the last claim or burn left it).
        let left = token_amount(&ctx.accounts.vault_quote_account)?;
        set_vault_funded(&mut ctx.accounts.stats, &WSOL_MINT, left);
        ramp_touch(&mut ctx.accounts.stats, &ctx.accounts.history, now);
        record_burn(&mut ctx.accounts.stats, &WSOL_MINT, spend, delivered, now);
        emit_cpi!(Burned {
            caller: ctx.accounts.payer.key(),
            quote_mint: WSOL_MINT,
            spend,
            nippin_burned: delivered,
            unix: now,
            discount_bps: quote.discount_bps,
        });
        Ok(())
    }

    /// THE BURN, USDC side. Everything the SOL path does, with one step
    /// in front: USDC has no pool against NIPPIN, so the amount is
    /// converted through the SOL/USDC reference first — two token balances
    /// of Raydium's SOL/USDC pool, pinned and only ever read. The SOL
    /// equivalent is an intermediate number, never a trade; it is also
    /// what counts against the shared allowance. The caller is paid in USDC.
    pub fn crank_burn_quoted_usdc(
        ctx: Context<CrankBurnQuotedUsdc>,
        spend: u64,
        max_delivery: u64,
    ) -> Result<()> {
        let vault = ctx.accounts.vault_authority.key();
        require_keys_eq!(
            ctx.accounts.vault_quote_account.key(),
            associated_token_address(&vault, &USDC_MINT, &USDC_TOKEN_PROGRAM),
            BurnError::WrongReserveAccount
        );
        require_keys_eq!(
            ctx.accounts.vault_base_account.key(),
            associated_token_address(&vault, &NIPPIN_MINT, &NIPPIN_TOKEN_PROGRAM),
            BurnError::WrongReserveAccount
        );
        let balance = token_amount(&ctx.accounts.vault_quote_account)?;
        require!(balance >= MIN_BURN_USDC, BurnError::BelowMinimum);
        require!(spend >= MIN_BURN_USDC && spend <= balance, BurnError::SpendOutOfRange);
        set_vault_funded(&mut ctx.accounts.stats, &USDC_MINT, balance);

        let ref_sol = token_amount(&ctx.accounts.ref_sol_vault)?;
        let ref_usdc = token_amount(&ctx.accounts.ref_usdc_vault)?;
        require!(
            ref_sol >= MIN_REF_SOL_RESERVE && ref_usdc >= MIN_REF_USDC_RESERVE,
            BurnError::PoolTooThin
        );
        let (q, b) = read_pump_reserves(
            &ctx.accounts.pump_pool,
            &ctx.accounts.pool_quote_token_account,
            &ctx.accounts.pool_base_token_account,
        )?;
        let now = Clock::get()?.unix_timestamp;
        // Record the sample and the live reference, then convert through
        // the HOUR's reference mark — the live pair counts, a pair moved
        // inside this transaction cannot lower the result.
        record_sample(&mut ctx.accounts.history, now, q, b)?;
        record_reference(&mut ctx.accounts.history, now, ref_sol, ref_usdc);
        let spend_lamports =
            usdc_to_lamports_against_hour(&ctx.accounts.history, now, spend, ref_sol, ref_usdc)?;
        let quote = price_burn_ramped(
            &mut ctx.accounts.history,
            &mut ctx.accounts.stats,
            now, q, b, spend_lamports,
        )?;
        let floor = quote.floor;
        require!(floor > 0, BurnError::PoolTooThin);
        require!(within_delivery_cap(floor, max_delivery), BurnError::DeliveryAboveMax);

        let bump = ctx.accounts.stats.vault_bump;
        let seeds: &[&[&[u8]]] = &[&[VAULT_SEED, &[bump]]];
        transfer_from_caller(
            &ctx.accounts.base_token_program,
            &ctx.accounts.caller_nippin_account,
            &ctx.accounts.vault_base_account,
            &ctx.accounts.payer,
            floor,
        )?;
        let delivered = token_amount(&ctx.accounts.vault_base_account)?;
        require!(delivered >= floor, BurnError::DeliveredTooLittle);
        burn_from_vault(
            &ctx.accounts.base_token_program,
            &ctx.accounts.vault_base_account,
            &ctx.accounts.nippin_mint,
            &ctx.accounts.vault_authority,
            delivered,
            seeds,
        )?;
        transfer_from_vault(
            &ctx.accounts.quote_token_program,
            &ctx.accounts.vault_quote_account,
            &ctx.accounts.caller_quote_account,
            &ctx.accounts.vault_authority,
            spend,
            seeds,
        )?;

        let left = token_amount(&ctx.accounts.vault_quote_account)?;
        set_vault_funded(&mut ctx.accounts.stats, &USDC_MINT, left);
        ramp_touch(&mut ctx.accounts.stats, &ctx.accounts.history, now);
        record_burn(&mut ctx.accounts.stats, &USDC_MINT, spend, delivered, now);
        emit_cpi!(Burned {
            caller: ctx.accounts.payer.key(),
            quote_mint: USDC_MINT,
            spend,
            nippin_burned: delivered,
            unix: now,
            discount_bps: quote.discount_bps,
        });
        Ok(())
    }

    /// A STAR — NIPPIN worth ten dollars per star, paid out of the buyer's
    /// wallet INTO THE POT, counted on the token and weighed for Trending.
    /// `stars` is how many (1..=MAX_STARS_PER_INSTRUCTION); `max_nippin` is
    /// the most NIPPIN the buyer will give for them, zero for no cap.
    pub fn star_token(ctx: Context<StarToken>, stars: u64, max_nippin: u64) -> Result<()> {
        require!((1..=MAX_STARS_PER_INSTRUCTION).contains(&stars), BurnError::StarCountOutOfRange);
        {
            let m = ctx.accounts.token_mint.to_account_info();
            let data = m.try_borrow_data()?;
            require!(looks_like_a_mint(m.owner, &data), BurnError::NotAMint);
        }
        let ref_sol = token_amount(&ctx.accounts.ref_sol_vault)?;
        let ref_usdc = token_amount(&ctx.accounts.ref_usdc_vault)?;
        require!(
            ref_sol >= MIN_REF_SOL_RESERVE && ref_usdc >= MIN_REF_USDC_RESERVE,
            BurnError::PoolTooThin
        );
        let (q, b) = read_pump_reserves(
            &ctx.accounts.pump_pool,
            &ctx.accounts.pool_quote_token_account,
            &ctx.accounts.pool_base_token_account,
        )?;
        let now = Clock::get()?.unix_timestamp;
        // A star converts its ten dollars through the hour's reference
        // mark as well.
        record_sample(&mut ctx.accounts.history, now, q, b)?;
        record_reference(&mut ctx.accounts.history, now, ref_sol, ref_usdc);
        let lamports =
            usdc_to_lamports_against_hour(&ctx.accounts.history, now, STAR_PRICE_USDC, ref_sol, ref_usdc)?;
        // ONE star is priced and the count multiplies it: pricing ten
        // stars as one buy on the curve would hand the buyer the
        // curve's slippage as a bulk discount.
        let (one, _) = price_floor(&mut ctx.accounts.history, now, q, b, lamports, 0)?;
        // A star writes a sample too, so it touches the clock like every
        // other writer.
        ramp_touch(&mut ctx.accounts.stats, &ctx.accounts.history, now);
        require!(one > 0, BurnError::PoolTooThin);
        let cost = one.checked_mul(stars).ok_or(BurnError::MathOverflow)?;
        require!(within_delivery_cap(cost, max_nippin), BurnError::DeliveryAboveMax);

        // Into the pot.
        transfer_from_caller(
            &ctx.accounts.base_token_program,
            &ctx.accounts.buyer_nippin_account,
            &ctx.accounts.pot,
            &ctx.accounts.payer,
            cost,
        )?;

        let t = &mut ctx.accounts.token_stars;
        if t.mint == Pubkey::default() {
            // Freshly created by init_if_needed: claim it for this mint.
            t.mint = ctx.accounts.token_mint.key();
            t.bump = ctx.bumps.token_stars;
        }
        require_keys_eq!(t.mint, ctx.accounts.token_mint.key(), BurnError::WrongMint);
        t.stars = t.stars.saturating_add(stars);
        t.last_star_unix = now;
        // The weight for Trending: the lamports these stars cost, added to
        // the score decayed to now (`star_score_touch` is the rule).
        let weight = lamports.checked_mul(stars).ok_or(BurnError::MathOverflow)?;
        star_score_touch(t, now, weight);

        let s = &mut ctx.accounts.stats;
        s.star_count = s.star_count.saturating_add(stars);
        s.star_nippin_paid = s.star_nippin_paid.saturating_add(cost);
        s.last_star_unix = now;
        s.version = PROGRAM_VERSION;

        emit_cpi!(Starred {
            mint: ctx.accounts.token_mint.key(),
            buyer: ctx.accounts.payer.key(),
            stars,
            nippin_paid: cost,
            total_stars: t.stars,
            unix: now,
        });
        Ok(())
    }

    /// THE REBATE (bound to the trade): the app fee back, in NIPPIN out of
    /// the pot, to the signer who traded a token of this launchpad in
    /// this transaction. Read off the transaction's own instruction list:
    /// this instruction must be a top-level one (`RewardNotTopLevel`), at
    /// most one of them (`RewardTwice`); a Meteora `swap` by the signer on
    /// the launch pool or on its migrated DAMM v2 pool gives the trade's
    /// quote amount (`NoTrade` without one); the app-fee transfer to the
    /// pinned fee wallet (lamports by the system program, or USDC into the
    /// wallet's USDC account) counts up to `APP_FEE_BPS` of that amount
    /// (`NoFeeTransfer` without one in the trade's currency). The rebate
    /// is the counted fee's worth in NIPPIN, the fewest that any of the
    /// hour's recorded readings or the live one gives (`rebate_nippin`), a
    /// USDC fee converted at the hour's FEWEST lamports per USDC. Past
    /// those refusals, whatever the state of the vault — fewer than thirty
    /// recorded minutes, the pump pool paused, the reference empty, the pot
    /// empty — the instruction pays what it can, nothing included, and
    /// SUCCEEDS: the trade it rides on lands. Two things do fail it: a pump
    /// pool under its minimum reserves (`PoolTooThin`), and a rebate above
    /// zero for a signer whose NIPPIN account does not exist. Every writer
    /// records the reading and touches the clock; this one too, when the
    /// pool can be read.
    pub fn reward_trade(ctx: Context<RewardTrade>) -> Result<()> {
        let trader = ctx.accounts.payer.key();
        require_keys_eq!(
            ctx.accounts.trader_nippin_account.key(),
            associated_token_address(&trader, &NIPPIN_MINT, &NIPPIN_TOKEN_PROGRAM),
            BurnError::WrongReserveAccount
        );
        // The transaction itself, before anything else: top level, one
        // reward, a trade of this launchpad by this signer, the fee for it.
        let (ixs, current) = top_level_instructions(&ctx.accounts.instructions)?;
        require!(is_top_level_reward(&ixs, current), BurnError::RewardNotTopLevel);
        let fee = fee_transfers_in(&ixs, &trader)?;
        let launch = {
            let info = ctx.accounts.launch_pool.to_account_info();
            let data = info.try_borrow_data()?;
            parse_launch_pool(info.owner, &data).ok_or(BurnError::NoTrade)?
        };
        let trade = trades_in(&ixs, &trader, &ctx.accounts.launch_pool.key(), &launch)?;
        require!(trade.lamports > 0 || trade.usdc > 0, BurnError::NoTrade);
        let counted_lamports = fee.lamports.min(app_fee_cap(trade.lamports));
        let counted_usdc = fee.usdc.min(app_fee_cap(trade.usdc));
        require!(counted_lamports > 0 || counted_usdc > 0, BurnError::NoFeeTransfer);

        let now = Clock::get()?.unix_timestamp;
        // The pool as the burn prices it — or paused, in which case nothing
        // is recorded and nothing is paid, and the trade still lands.
        let reserves = read_pump_reserves_or_paused(
            &ctx.accounts.pump_pool,
            &ctx.accounts.pool_quote_token_account,
            &ctx.accounts.pool_base_token_account,
        )?;
        let mut fee_lamports = counted_lamports;
        let mut paid = 0u64;
        if let Some((q, b)) = reserves {
            record_sample(&mut ctx.accounts.history, now, q, b)?;
            let (rs, ru) = read_reference_or_zero(&ctx.accounts.ref_sol_vault, &ctx.accounts.ref_usdc_vault)?;
            record_reference(&mut ctx.accounts.history, now, rs, ru);
            ramp_touch(&mut ctx.accounts.stats, &ctx.accounts.history, now);
            // The USDC part in lamports, at the hour's fewest lamports per
            // USDC; with no reference at all it counts nothing.
            let mut priced = true;
            if counted_usdc > 0 {
                if rs > 0 && ru > 0 {
                    let l = usdc_to_lamports_against_hour_low(&ctx.accounts.history, now, counted_usdc, rs, ru)?;
                    fee_lamports = fee_lamports.checked_add(l).ok_or(BurnError::MathOverflow)?;
                } else if counted_lamports == 0 {
                    priced = false;
                }
            }
            if priced {
                let rebate = rebate_nippin(&ctx.accounts.history, now, q, b, fee_lamports)?;
                let pot_balance = token_amount(&ctx.accounts.pot)?;
                paid = rebate.min(pot_balance);
            }
        }
        if paid > 0 {
            let bump = ctx.accounts.stats.vault_bump;
            let seeds: &[&[&[u8]]] = &[&[VAULT_SEED, &[bump]]];
            transfer_from_pot(
                &ctx.accounts.base_token_program,
                &ctx.accounts.pot,
                &ctx.accounts.trader_nippin_account,
                &ctx.accounts.vault_authority,
                paid,
                seeds,
            )?;
            let s = &mut ctx.accounts.stats;
            s.pot_rebate_nippin = s.pot_rebate_nippin.saturating_add(paid);
            s.reward_count = s.reward_count.saturating_add(1);
            s.last_reward_unix = now;
        }
        ctx.accounts.stats.version = PROGRAM_VERSION;
        emit_cpi!(Rewarded { trader, fee_lamports, nippin: paid, unix: now });
        Ok(())
    }
}

// --- Shared logic: pricing ------------------------------------------------

/// The hour, scanned once: how many slots carry a sample, the highest
/// floor those samples give for `spend` at `discount_bps`, and the
/// SMALLEST quote reserve among them (the allowance's base).
pub struct HistoryScan {
    pub coverage: usize,
    pub best_floor: u64,
    pub min_quote: u64,
}

/// "The last hour" is the sixty minutes ending with the current one: a
/// sample is in if 0 <= now_minute - sample_minute < 60. A sample from the
/// future is ignored, as is a slot that was never written (minute 0).
pub fn history_scan(
    history: &PriceHistory,
    now: i64,
    spend: u64,
    discount_bps: u64,
) -> Result<HistoryScan> {
    let (now_minute, _) = bucket_of(now);
    let mut coverage = 0usize;
    let mut best = 0u64;
    let mut min_quote = u64::MAX;
    for s in history.buckets.iter() {
        if s.minute == 0 || s.minute > now_minute {
            continue;
        }
        if now_minute - s.minute >= HISTORY_BUCKETS as i64 {
            continue;
        }
        coverage += 1;
        let f = floor_from_reserves(spend, s.reserve_quote, s.reserve_base, discount_bps)?;
        if f > best {
            best = f;
        }
        if s.reserve_quote < min_quote {
            min_quote = s.reserve_quote;
        }
    }
    if coverage == 0 {
        min_quote = 0;
    }
    Ok(HistoryScan { coverage, best_floor: best, min_quote })
}

/// The price for `spend` lamports: records the current reading, then
/// takes the HIGHER of the floor from the current reading and the best
/// floor the last hour's samples give, and refuses unless thirty of the
/// last sixty minutes carry a sample. Returns the floor and the hour's
/// smallest quote reserve.
///
/// Order of operations, and why: the current reading is recorded FIRST.
/// If it is pumped it lands as a low rate and changes no maximum; if it
/// is honest it may become the maximum. A reading below the pool minimums
/// is refused by `record_sample` before anything is computed.
pub fn price_floor(
    history: &mut PriceHistory,
    now: i64,
    reserve_quote: u64,
    reserve_base: u64,
    spend: u64,
    discount_bps: u64,
) -> Result<(u64, u64)> {
    record_sample(history, now, reserve_quote, reserve_base)?;
    let current = floor_from_reserves(spend, reserve_quote, reserve_base, discount_bps)?;
    let scan = history_scan(history, now, spend, discount_bps)?;
    require!(scan.coverage >= MIN_HISTORY_COVERAGE, BurnError::PriceHistoryTooThin);
    Ok((current.max(scan.best_floor), scan.min_quote))
}

/// What a burn was priced at, and the allowance it was measured against.
pub struct BurnQuote {
    /// NIPPIN the caller owes.
    pub floor: u64,
    /// Lamports the hour allows in all.
    pub allowance: u64,
    /// Lamports already paid out in the window before this burn.
    pub paid_before: u64,
}

/// THE WHOLE DECISION OF A BURN, with no accounts in it: price the hour,
/// then check and book the allowance. Both burn paths reach it through
/// `price_burn_ramped`, with the amount in lamports (the USDC path
/// converts first); the tests call it too, so what is tested is what runs.
/// Nothing is booked unless every check passed; a CPI failing afterwards
/// reverts the booking with the rest of the transaction.
pub fn price_burn(
    history: &mut PriceHistory,
    stats: &mut Stats,
    now: i64,
    reserve_quote: u64,
    reserve_base: u64,
    spend_lamports: u64,
    discount_bps: u64,
) -> Result<BurnQuote> {
    let (floor, min_quote) =
        price_floor(history, now, reserve_quote, reserve_base, spend_lamports, discount_bps)?;
    let base = allowance_base_update(stats, now, min_quote);
    let allowance = allowance_of(base);
    allowance_advance(stats, now);
    let paid_before = allowance_paid(stats);
    require!(
        paid_before.saturating_add(spend_lamports) <= allowance,
        BurnError::AllowanceExhausted
    );
    allowance_book(stats, now, spend_lamports);
    Ok(BurnQuote { floor, allowance, paid_before })
}

/// A burn priced through the ramp: what `price_burn` returns plus the
/// discount it was given and the burnable time it came from.
pub struct RampedQuote {
    pub floor: u64,
    pub allowance: u64,
    pub paid_before: u64,
    pub discount_bps: u64,
    pub elapsed: i64,
}

/// THE BURN WITH THE RAMP: touch the clock, read the discount off it,
/// price and book (`price_burn`), and — only when that passed — reset the
/// clock. A refused burn is a reverted transaction and leaves the clock
/// where the touch put it. The handler has set the burning currency's
/// vault flag before this (the balance was verified); after the payout it
/// touches the clock again, which starts it only if a burn is still
/// possible.
pub fn price_burn_ramped(
    history: &mut PriceHistory,
    stats: &mut Stats,
    now: i64,
    reserve_quote: u64,
    reserve_base: u64,
    spend_lamports: u64,
) -> Result<RampedQuote> {
    let elapsed = ramp_touch(stats, history, now);
    let discount_bps = ramp_discount_bps(elapsed);
    let q = price_burn(history, stats, now, reserve_quote, reserve_base, spend_lamports, discount_bps)?;
    stats.ramp_open_since = 0;
    Ok(RampedQuote { floor: q.floor, allowance: q.allowance, paid_before: q.paid_before, discount_bps, elapsed })
}

/// The discount for `elapsed` seconds of burnable time: 1% per minute
/// up to 5% after five minutes, then 0.15% per minute up to 50%.
/// Integer arithmetic, rounded down to the basis point.
pub fn ramp_discount_bps(elapsed: i64) -> u64 {
    let e = elapsed.max(0);
    if e <= RAMP_FAST_SECONDS {
        return (e as u64) * RAMP_FAST_BPS_PER_MINUTE / 60;
    }
    let slow = ((e - RAMP_FAST_SECONDS) as u64) * RAMP_SLOW_BPS_PER_MINUTE / 60;
    (RAMP_FAST_TOP_BPS + slow).min(RAMP_MAX_BPS)
}

/// How many of the sixty minutes ending with `minute` carry a sample —
/// `history_scan`'s rule, for any minute.
pub fn coverage_at(history: &PriceHistory, minute: i64) -> usize {
    history.buckets.iter()
        .filter(|s| s.minute != 0 && s.minute <= minute && minute - s.minute < HISTORY_BUCKETS as i64)
        .count()
}

/// Lamports the ring would count as paid at time `t` (`t` at or after the
/// ring's head): the buckets whose absolute index is still inside the
/// thirteen-bucket window ending with `t`'s bucket.
pub fn allowance_paid_at(stats: &Stats, t: i64) -> u64 {
    if stats.allowance_head == 0 {
        return 0;
    }
    let (cur, _) = allowance_bucket_of(t);
    let mut paid = 0u64;
    for k in 0..ALLOWANCE_BUCKETS as i64 {
        let abs = stats.allowance_head - k;
        if abs + (ALLOWANCE_BUCKETS as i64) > cur {
            let idx = abs.rem_euclid(ALLOWANCE_BUCKETS as i64) as usize;
            paid = paid.saturating_add(stats.allowance_buckets[idx]);
        }
    }
    paid
}

/// The smallest quote reserve among the sixty minutes ending with `minute`
/// — `history_scan`'s `min_quote`, without the floors; zero when no slot
/// is in the hour.
pub fn hour_min_quote(history: &PriceHistory, minute: i64) -> u64 {
    history.buckets.iter()
        .filter(|s| s.minute != 0 && s.minute <= minute && minute - s.minute < HISTORY_BUCKETS as i64)
        .map(|s| s.reserve_quote)
        .min()
        .unwrap_or(0)
}

/// Whether a burn of the minimum would have been possible at `t` with the
/// history and the ring as they stand: thirty of the last sixty minutes
/// recorded, and the allowance not exhausted (no base yet counts as open).
/// The allowance is taken on the base the next burn WOULD set — the hour's
/// smallest reading, capped by the stored base's 5% an hour — not on the
/// stored base alone: a dumped reading that leaves less than a minimum
/// closes the clock at the next touch.
pub fn burnable_at(stats: &Stats, history: &PriceHistory, t: i64) -> bool {
    let (minute, _) = bucket_of(t);
    if coverage_at(history, minute) < MIN_HISTORY_COVERAGE {
        return false;
    }
    if stats.allowance_base == 0 {
        return true;
    }
    let Some(minimum) = min_burn_booking(stats, history, t) else {
        return false;
    };
    let base = hour_min_quote(history, minute).min(allowance_base_cap(stats, t));
    allowance_paid_at(stats, t).saturating_add(minimum) <= allowance_of(base)
}

/// What the smallest burn the vault can pay books against the allowance,
/// in lamports: the SOL minimum while the vault's WSOL account is funded;
/// with only its USDC account funded, the USDC minimum through the hour's
/// reference mark of the recorded pairs — `None` when the hour holds no
/// pair, because no USDC burn can be priced then.
pub fn min_burn_booking(stats: &Stats, history: &PriceHistory, t: i64) -> Option<u64> {
    if stats.vault_sol_funded != 0 || stats.vault_usdc_funded == 0 {
        return Some(MIN_BURN_LAMPORTS);
    }
    let (ref_sol, ref_usdc) = reference_mark(history, t, 0, 0);
    if ref_usdc == 0 {
        return None;
    }
    usdc_to_lamports(MIN_BURN_USDC, ref_sol, ref_usdc).ok()
}

/// Whether the vault holds at least one minimum burn in either currency,
/// as the flags say: the third condition for a burn to be possible, next
/// to the covered hour and the allowance. The flags are written by the
/// instructions that change a vault balance (the three claims, the two
/// burns), each for its own currency; a transfer straight into the vault
/// is seen at the next claim or burn of that currency.
pub fn stats_vault_funded(stats: &Stats) -> bool {
    stats.vault_sol_funded != 0 || stats.vault_usdc_funded != 0
}

/// Records whether `balance` of `quote_mint` in the vault is at least one
/// minimum burn of that currency.
pub fn set_vault_funded(stats: &mut Stats, quote_mint: &Pubkey, balance: u64) {
    if *quote_mint == WSOL_MINT {
        stats.vault_sol_funded = (balance >= MIN_BURN_LAMPORTS) as u8;
    } else {
        stats.vault_usdc_funded = (balance >= MIN_BURN_USDC) as u8;
    }
}

/// Whether a burn of the minimum is possible right now, all three
/// conditions: the covered hour and the open allowance (`burnable_at`) and
/// the funded vault (the flags).
pub fn burn_possible(stats: &Stats, history: &PriceHistory, now: i64) -> bool {
    burnable_at(stats, history, now) && stats_vault_funded(stats)
}

/// THE CLOCK: asks whether a burn is possible right now and moves the one
/// field accordingly. Closed → `ramp_open_since` is zero and nothing
/// shows. Open and it was closed → it starts now. Open and it was open →
/// it shows, and returns, the time since it started, capped at the full
/// ramp. Every writer of the history and every burn calls this; besides
/// it only a burn moves the field, back to zero (`price_burn_ramped`).
pub fn ramp_touch(stats: &mut Stats, history: &PriceHistory, now: i64) -> i64 {
    if !burn_possible(stats, history, now) {
        stats.ramp_open_since = 0;
        return 0;
    }
    if stats.ramp_open_since == 0 || stats.ramp_open_since > now {
        stats.ramp_open_since = now;
        return 0;
    }
    (now - stats.ramp_open_since).min(RAMP_FULL_SECONDS)
}

/// The ceiling the base may reach at `now`: the stored base plus 5% per
/// elapsed hour, the elapsed time counted up to one hour. Zero (no base
/// yet) means no ceiling.
pub fn allowance_base_cap(stats: &Stats, now: i64) -> u64 {
    if stats.allowance_base == 0 {
        return u64::MAX;
    }
    let dt = now
        .saturating_sub(stats.allowance_base_unix)
        .clamp(0, ALLOWANCE_BASE_RISE_WINDOW) as u128;
    let base = stats.allowance_base as u128;
    let rise = base * (ALLOWANCE_BASE_RISE_BPS_PER_HOUR as u128) * dt
        / (10_000u128 * ALLOWANCE_BASE_RISE_WINDOW as u128);
    u64::try_from(base + rise).unwrap_or(u64::MAX)
}

/// Moves the base to `min(hour_min, cap)` and stamps the time; returns the
/// new base. The first update, at `initialize`, takes the minimum as it is.
pub fn allowance_base_update(stats: &mut Stats, now: i64, hour_min: u64) -> u64 {
    let base = hour_min.min(allowance_base_cap(stats, now));
    stats.allowance_base = base;
    stats.allowance_base_unix = now;
    base
}

/// Two per cent of the base.
pub fn allowance_of(min_quote: u64) -> u64 {
    ((min_quote as u128) * (ALLOWANCE_BPS as u128) / 10_000u128) as u64
}

/// The five-minute bucket a timestamp falls in, and its slot.
pub fn allowance_bucket_of(unix: i64) -> (i64, usize) {
    let b = unix.div_euclid(ALLOWANCE_BUCKET_SECONDS);
    (b, b.rem_euclid(ALLOWANCE_BUCKETS as i64) as usize)
}

/// Moves the ring forward to `now`, clearing every bucket between the
/// old head and the new one. A clock that stands still or runs backwards
/// (impossible on chain) leaves the ring as it is.
pub fn allowance_advance(stats: &mut Stats, now: i64) {
    let (cur, _) = allowance_bucket_of(now);
    if stats.allowance_head == 0 {
        stats.allowance_buckets = [0; ALLOWANCE_BUCKETS];
        stats.allowance_head = cur;
        return;
    }
    if cur <= stats.allowance_head {
        return;
    }
    let steps = (cur - stats.allowance_head).min(ALLOWANCE_BUCKETS as i64);
    for i in 1..=steps {
        let idx = (stats.allowance_head + i).rem_euclid(ALLOWANCE_BUCKETS as i64) as usize;
        stats.allowance_buckets[idx] = 0;
    }
    stats.allowance_head = cur;
}

/// Lamports paid out in the window the ring covers (at least the last 60
/// minutes, at most 65).
pub fn allowance_paid(stats: &Stats) -> u64 {
    stats.allowance_buckets.iter().fold(0u64, |a, b| a.saturating_add(*b))
}

/// Books a payout into the current bucket. Call `allowance_advance`
/// first; `price_burn` does.
pub fn allowance_book(stats: &mut Stats, now: i64, lamports: u64) {
    let (_, idx) = allowance_bucket_of(now);
    stats.allowance_buckets[idx] = stats.allowance_buckets[idx].saturating_add(lamports);
}

/// Whether a floor is within the caller's delivery cap. Zero is "no cap".
pub fn within_delivery_cap(floor: u64, max_delivery: u64) -> bool {
    max_delivery == 0 || floor <= max_delivery
}

/// The pump pool's quote reserve the way pump computes it: the quote
/// vault's balance plus `virtual_quote_reserves`. Refuses when the
/// correction exceeds `MAX_VIRTUAL_CORRECTION_BPS` of the vault — then the
/// program does not know what it is looking at and must not price.
pub fn effective_quote_reserve(vault: u64, virtual_quote: i128) -> Result<u64> {
    let limit = (vault as u128) * (MAX_VIRTUAL_CORRECTION_BPS as u128) / 10_000u128;
    require!(virtual_quote.unsigned_abs() <= limit, BurnError::PumpPoolUnexpected);
    let eff = (vault as i128)
        .checked_add(virtual_quote)
        .ok_or(BurnError::MathOverflow)?;
    u64::try_from(eff).map_err(|_| error!(BurnError::PumpPoolUnexpected))
}

/// Reads `virtual_quote_reserves` out of the pinned pump pool's raw bytes,
/// after checking that the bytes ARE a pump pool: owned by the pump AMM
/// program, long enough, the right discriminator, and naming `quote_vault`
/// as its own quote token account.
pub fn pump_virtual_quote(owner: &Pubkey, data: &[u8], quote_vault: &Pubkey) -> Result<i128> {
    require!(*owner == PUMP_AMM_PROGRAM, BurnError::PumpPoolUnexpected);
    require!(data.len() >= PUMP_POOL_MIN_LEN, BurnError::PumpPoolUnexpected);
    require!(data[..8] == PUMP_POOL_DISCRIMINATOR, BurnError::PumpPoolUnexpected);
    require!(
        data[PUMP_QUOTE_VAULT_OFFSET..PUMP_QUOTE_VAULT_OFFSET + 32] == quote_vault.to_bytes(),
        BurnError::PumpPoolUnexpected
    );
    let mut raw = [0u8; 16];
    raw.copy_from_slice(&data[PUMP_VIRTUAL_QUOTE_OFFSET..PUMP_VIRTUAL_QUOTE_OFFSET + 16]);
    Ok(i128::from_le_bytes(raw))
}

/// The pinned pool's two reserves as the burn prices them: the base
/// vault's balance, and the effective quote reserve. The vault accounts
/// are DERIVED here from the pinned pool and the pinned mints, so a
/// caller cannot name the price.
fn read_pump_reserves<'info>(
    pool: &UncheckedAccount<'info>,
    pool_quote_token_account: &UncheckedAccount<'info>,
    pool_base_token_account: &UncheckedAccount<'info>,
) -> Result<(u64, u64)> {
    let (vault_quote, virtual_quote, b) = pump_reserve_parts(pool, pool_quote_token_account, pool_base_token_account)?;
    let q = effective_quote_reserve(vault_quote, virtual_quote)?;
    Ok((q, b))
}

/// The same reading for `reward_trade` — `None` when the virtual
/// correction is beyond the guard (the pool "paused" for this program:
/// nothing recorded, nothing paid, the trade lands), an error for an
/// account that is not the pinned pool or its vaults. One state still
/// fails the rider: a pool under the MIN_POOL_* reserves reads, and
/// `record_sample` refuses it.
fn read_pump_reserves_or_paused<'info>(
    pool: &UncheckedAccount<'info>,
    pool_quote_token_account: &UncheckedAccount<'info>,
    pool_base_token_account: &UncheckedAccount<'info>,
) -> Result<Option<(u64, u64)>> {
    let (vault_quote, virtual_quote, b) = pump_reserve_parts(pool, pool_quote_token_account, pool_base_token_account)?;
    Ok(effective_quote_reserve(vault_quote, virtual_quote).ok().map(|q| (q, b)))
}

/// The account checks and the raw figures behind both readers: the quote
/// vault's balance, `virtual_quote_reserves`, the base vault's balance.
fn pump_reserve_parts<'info>(
    pool: &UncheckedAccount<'info>,
    pool_quote_token_account: &UncheckedAccount<'info>,
    pool_base_token_account: &UncheckedAccount<'info>,
) -> Result<(u64, i128, u64)> {
    require_keys_eq!(pool.key(), PUMP_POOL, BurnError::WrongReserveAccount);
    require_keys_eq!(
        pool_base_token_account.key(),
        associated_token_address(&PUMP_POOL, &NIPPIN_MINT, &NIPPIN_TOKEN_PROGRAM),
        BurnError::WrongReserveAccount
    );
    let quote_vault = associated_token_address(&PUMP_POOL, &WSOL_MINT, &WSOL_TOKEN_PROGRAM);
    require_keys_eq!(pool_quote_token_account.key(), quote_vault, BurnError::WrongReserveAccount);
    let virtual_quote = {
        let info = pool.to_account_info();
        let data = info.try_borrow_data()?;
        pump_virtual_quote(info.owner, &data, &quote_vault)?
    };
    let vault_quote = token_amount(pool_quote_token_account)?;
    let b = token_amount(pool_base_token_account)?;
    Ok((vault_quote, virtual_quote, b))
}

/// The live SOL/USDC reference for the history, or (0, 0) when it is below
/// its minimums — a thin reference must never stop the recording (the
/// SOL side does not need it); the USDC burn and the stars check the
/// minimums themselves.
fn read_reference_or_zero<'info>(
    ref_sol_vault: &UncheckedAccount<'info>,
    ref_usdc_vault: &UncheckedAccount<'info>,
) -> Result<(u64, u64)> {
    let s = token_amount(ref_sol_vault)?;
    let u = token_amount(ref_usdc_vault)?;
    if s >= MIN_REF_SOL_RESERVE && u >= MIN_REF_USDC_RESERVE {
        Ok((s, u))
    } else {
        Ok((0, 0))
    }
}

/// Whether an account, by owner and raw bytes, is a token mint. Both
/// token programs lay their accounts out the same way: a mint is 82
/// bytes, a token account 165, a multisig 355. Token-2022 adds extensions
/// behind a 165-byte base plus one account-type byte at offset 165 — 1
/// for a mint, 2 for a token account — and never makes an extended
/// account exactly 355 bytes long.
pub fn looks_like_a_mint(owner: &Pubkey, data: &[u8]) -> bool {
    let len = data.len();
    if *owner == WSOL_TOKEN_PROGRAM {
        return len == 82;
    }
    if *owner != NIPPIN_TOKEN_PROGRAM {
        return false;
    }
    len == 82 || (len > 165 && len != 355 && data[165] == 1)
}

/// The minute a timestamp falls in, and the slot that minute uses.
pub fn bucket_of(unix: i64) -> (i64, usize) {
    let minute = unix.div_euclid(BUCKET_SECONDS);
    (minute, minute.rem_euclid(HISTORY_BUCKETS as i64) as usize)
}

/// b1/q1 > b2/q2, compared without dividing: more NIPPIN per SOL on the
/// left. u128 so the products cannot wrap.
pub fn rate_is_higher(q1: u64, b1: u64, q2: u64, b2: u64) -> bool {
    (b1 as u128) * (q2 as u128) > (b2 as u128) * (q1 as u128)
}

/// Writes one reading into the history. A slot whose minute is older than
/// this one (or never written) is overwritten. A slot from THIS minute
/// keeps whichever sample has the higher rate — so within a minute nobody
/// can lower what is stored, only raise it. A reading below the pool
/// minimums is refused outright.
pub fn record_sample(history: &mut PriceHistory, now: i64, q: u64, b: u64) -> Result<()> {
    require!(
        q >= MIN_POOL_QUOTE_RESERVE && b >= MIN_POOL_BASE_RESERVE,
        BurnError::PoolTooThin
    );
    let (minute, idx) = bucket_of(now);
    let slot = &mut history.buckets[idx];
    if slot.minute != minute {
        *slot = PriceSample { minute, reserve_quote: q, reserve_base: b, ref_sol: 0, ref_usdc: 0 };
    } else if rate_is_higher(q, b, slot.reserve_quote, slot.reserve_base) {
        slot.reserve_quote = q;
        slot.reserve_base = b;
    }
    Ok(())
}

/// s1/u1 > s2/u2 without dividing: more lamports per USDC on the left.
pub fn reference_is_higher(s1: u64, u1: u64, s2: u64, u2: u64) -> bool {
    (s1 as u128) * (u2 as u128) > (s2 as u128) * (u1 as u128)
}

/// Writes the SOL/USDC reference into THIS minute's slot (call
/// `record_sample` first, so the slot carries this minute). Within the
/// minute only a higher lamports-per-USDC pair replaces; (0, 0) never
/// does.
pub fn record_reference(history: &mut PriceHistory, now: i64, ref_sol: u64, ref_usdc: u64) {
    if ref_sol == 0 || ref_usdc == 0 {
        return;
    }
    let (minute, idx) = bucket_of(now);
    let slot = &mut history.buckets[idx];
    if slot.minute != minute {
        return;
    }
    if slot.ref_usdc == 0 || reference_is_higher(ref_sol, ref_usdc, slot.ref_sol, slot.ref_usdc) {
        slot.ref_sol = ref_sol;
        slot.ref_usdc = ref_usdc;
    }
}

/// The hour's reference mark — the (SOL, USDC) pair with the most lamports
/// per USDC among the last sixty minutes' recorded pairs and the live one.
/// The USDC burn and the stars convert through THIS pair, so a reference
/// moved inside one transaction (SOL bought on Raydium, the ratio lowered)
/// cannot lower what a USDC spend is worth: to do that the attacker has to
/// hold the deepest SOL/USDC pool moved for the whole hour.
pub fn reference_mark(history: &PriceHistory, now: i64, live_sol: u64, live_usdc: u64) -> (u64, u64) {
    let (now_minute, _) = bucket_of(now);
    let (mut best_s, mut best_u) = (live_sol, live_usdc);
    for s in history.buckets.iter() {
        if s.minute == 0 || s.minute > now_minute || now_minute - s.minute >= HISTORY_BUCKETS as i64 {
            continue;
        }
        if s.ref_usdc == 0 {
            continue;
        }
        if best_u == 0 || reference_is_higher(s.ref_sol, s.ref_usdc, best_s, best_u) {
            best_s = s.ref_sol;
            best_u = s.ref_usdc;
        }
    }
    (best_s, best_u)
}

/// The hour's reference mark the other way — the (SOL, USDC) pair with the
/// FEWEST lamports per USDC among the recorded pairs and the live one. The
/// rebate converts a USDC fee through THIS pair: a payout is never valued
/// towards the receiver, so a reference moved inside one transaction (SOL
/// sold on Raydium, the ratio raised) cannot raise what a USDC fee is
/// worth in NIPPIN. The slots keep each minute's higher pair for the
/// burn's sake, so this is the lowest of those and the live pair.
pub fn reference_mark_low(history: &PriceHistory, now: i64, live_sol: u64, live_usdc: u64) -> (u64, u64) {
    let (now_minute, _) = bucket_of(now);
    let (mut best_s, mut best_u) = (live_sol, live_usdc);
    for s in history.buckets.iter() {
        if s.minute == 0 || s.minute > now_minute || now_minute - s.minute >= HISTORY_BUCKETS as i64 {
            continue;
        }
        if s.ref_usdc == 0 {
            continue;
        }
        if best_u == 0 || reference_is_higher(best_s, best_u, s.ref_sol, s.ref_usdc) {
            best_s = s.ref_sol;
            best_u = s.ref_usdc;
        }
    }
    (best_s, best_u)
}

/// USDC into lamports at the hour's fewest lamports per USDC — for the
/// rebate, which pays the receiver.
pub fn usdc_to_lamports_against_hour_low(
    history: &PriceHistory,
    now: i64,
    spend_usdc: u64,
    live_sol: u64,
    live_usdc: u64,
) -> Result<u64> {
    let (s, u) = reference_mark_low(history, now, live_sol, live_usdc);
    usdc_to_lamports_floor(spend_usdc, s, u)
}

/// USDC into lamports through the hour's reference mark.
pub fn usdc_to_lamports_against_hour(
    history: &PriceHistory,
    now: i64,
    spend_usdc: u64,
    live_sol: u64,
    live_usdc: u64,
) -> Result<u64> {
    let (s, u) = reference_mark(history, now, live_sol, live_usdc);
    usdc_to_lamports(spend_usdc, s, u)
}

/// USDC into lamports, through the reference pool's two balances. The
/// decimals cancel: USDC raw units carry 6, lamports 9, the divisor is
/// USDC raw again — (6 + 9) − 6 = 9. Rounded UP, like the floor: an amount
/// the caller must meet is never rounded towards the caller. u128 is
/// necessary: 500 USDC against 105,573 SOL is 5.3e22.
pub fn usdc_to_lamports(spend_usdc: u64, ref_sol: u64, ref_usdc: u64) -> Result<u64> {
    require!(ref_usdc > 0 && ref_sol > 0, BurnError::EmptyPool);
    let num = (spend_usdc as u128)
        .checked_mul(ref_sol as u128)
        .ok_or(BurnError::MathOverflow)?;
    let den = ref_usdc as u128;
    let scaled = num.checked_add(den - 1).ok_or(BurnError::MathOverflow)? / den;
    u64::try_from(scaled).map_err(|_| error!(BurnError::MathOverflow))
}

/// The same conversion rounded DOWN, for the rebate: a payout is never
/// rounded towards the receiver.
pub fn usdc_to_lamports_floor(spend_usdc: u64, ref_sol: u64, ref_usdc: u64) -> Result<u64> {
    require!(ref_usdc > 0 && ref_sol > 0, BurnError::EmptyPool);
    let num = (spend_usdc as u128)
        .checked_mul(ref_sol as u128)
        .ok_or(BurnError::MathOverflow)?;
    u64::try_from(num / ref_usdc as u128).map_err(|_| error!(BurnError::MathOverflow))
}

/// The arithmetic on its own: the least NIPPIN `spend` must produce on a
/// constant-product pool with these reserves, less the discount. BOTH
/// divisions round UP — a minimum the caller must meet is never rounded
/// towards the caller.
pub fn floor_from_reserves(
    spend: u64,
    reserve_quote: u64,
    reserve_base: u64,
    discount_bps: u64,
) -> Result<u64> {
    require!(discount_bps < 10_000, BurnError::MathOverflow);
    require!(reserve_quote > 0 && reserve_base > 0, BurnError::EmptyPool);
    let num = (reserve_base as u128)
        .checked_mul(spend as u128)
        .ok_or(BurnError::MathOverflow)?;
    let den = (reserve_quote as u128)
        .checked_add(spend as u128)
        .ok_or(BurnError::MathOverflow)?;
    let expected = num.checked_add(den - 1).ok_or(BurnError::MathOverflow)? / den;
    let scaled = expected
        .checked_mul((10_000 - discount_bps) as u128)
        .ok_or(BurnError::MathOverflow)?;
    let floor = scaled.checked_add(9_999).ok_or(BurnError::MathOverflow)? / 10_000u128;
    Ok(floor.try_into().map_err(|_| BurnError::MathOverflow)?)
}

// --- Shared logic: accounts and statistics ---------------------------------

/// Which quote currency one of our two configs pays in; anything else is
/// not our config.
pub fn quote_mint_of_config(config: &Pubkey) -> Result<Pubkey> {
    if *config == CONFIG_SOL {
        Ok(WSOL_MINT)
    } else if *config == CONFIG_USDC {
        Ok(USDC_MINT)
    } else {
        err!(BurnError::UnknownConfig)
    }
}

/// The vault PDA's address from its stored bump — a `create`, not a
/// `find`, so every claim pays for one hash, not for a search.
pub fn vault_address(bump: u8) -> Result<Pubkey> {
    Pubkey::create_program_address(&[VAULT_SEED, &[bump]], &crate::ID)
        .map_err(|_| error!(BurnError::WrongReserveAccount))
}

/// Only the two real token programs may be forwarded into a CPI.
fn require_known_token_program(key: &Pubkey) -> Result<()> {
    require!(
        *key == NIPPIN_TOKEN_PROGRAM || *key == WSOL_TOKEN_PROGRAM,
        BurnError::WrongTokenProgram
    );
    Ok(())
}

/// An account of either token program, at least a token account long, with
/// the vault PDA at bytes 32..64 (a token account's `owner`). The KIND of the
/// account is not read: anything else there only fails the callee's transfer.
fn require_vault_owned(acc: &UncheckedAccount, vault: &Pubkey) -> Result<()> {
    let info = acc.to_account_info();
    require!(
        *info.owner == NIPPIN_TOKEN_PROGRAM || *info.owner == WSOL_TOKEN_PROGRAM,
        BurnError::BadTokenAccount
    );
    let data = info.try_borrow_data()?;
    require!(data.len() >= spl_token::state::Account::LEN, BurnError::BadTokenAccount);
    require!(data[32..64] == vault.to_bytes(), BurnError::NotVaultOwned);
    Ok(())
}

/// Books a claim against the counter that matches its kind and currency.
/// A claim that brought nothing (an empty pool, anyone may call) counts
/// as nothing: the claim counter and "last claim" are facts about money
/// that arrived, not about transactions that were sent.
fn credit_claim(stats: &mut Stats, kind: u8, quote_mint: &Pubkey, gained: u64, now: i64) {
    if gained == 0 {
        return;
    }
    let sol = *quote_mint == WSOL_MINT;
    match (kind, sol) {
        (CLAIM_KIND_CURVE, true) =>
            stats.claimed_curve_sol = stats.claimed_curve_sol.saturating_add(gained),
        (CLAIM_KIND_CURVE, false) =>
            stats.claimed_curve_usdc = stats.claimed_curve_usdc.saturating_add(gained),
        (CLAIM_KIND_LP, true) =>
            stats.claimed_lp_sol = stats.claimed_lp_sol.saturating_add(gained),
        (CLAIM_KIND_LP, false) =>
            stats.claimed_lp_usdc = stats.claimed_lp_usdc.saturating_add(gained),
        _ => stats.claimed_creation_sol = stats.claimed_creation_sol.saturating_add(gained),
    }
    if sol {
        stats.total_sol_claimed = stats.total_sol_claimed.saturating_add(gained);
    } else {
        stats.total_usdc_claimed = stats.total_usdc_claimed.saturating_add(gained);
    }
    stats.claim_count = stats.claim_count.saturating_add(1);
    stats.last_claim_unix = now;
    stats.version = PROGRAM_VERSION;
}

fn record_burn(stats: &mut Stats, quote_mint: &Pubkey, spend: u64, burned: u64, now: i64) {
    stats.total_nippin_burned = stats.total_nippin_burned.saturating_add(burned);
    stats.burn_count = stats.burn_count.saturating_add(1);
    stats.last_burn_unix = now;
    if *quote_mint == WSOL_MINT {
        stats.burn_count_sol = stats.burn_count_sol.saturating_add(1);
        stats.burn_nippin_sol = stats.burn_nippin_sol.saturating_add(burned);
        stats.burn_paid_sol = stats.burn_paid_sol.saturating_add(spend);
    } else {
        stats.burn_count_usdc = stats.burn_count_usdc.saturating_add(1);
        stats.burn_nippin_usdc = stats.burn_nippin_usdc.saturating_add(burned);
        stats.burn_paid_usdc = stats.burn_paid_usdc.saturating_add(spend);
    }
    stats.version = PROGRAM_VERSION;
}

/// The associated token address for an owner, mint and token program.
fn associated_token_address(owner: &Pubkey, mint: &Pubkey, token_program: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[owner.as_ref(), token_program.as_ref(), mint.as_ref()],
        &ATA_PROGRAM,
    )
    .0
}

/// Reads a token account's amount whether it is SPL or Token-2022: both
/// keep the amount in the same leading bytes. The account must belong to
/// a token program; `unpack_from_slice` does not check that.
fn token_amount(acc: &UncheckedAccount) -> Result<u64> {
    let owner = acc.to_account_info().owner;
    require!(
        *owner == NIPPIN_TOKEN_PROGRAM || *owner == WSOL_TOKEN_PROGRAM,
        BurnError::BadTokenAccount
    );
    let data = acc.try_borrow_data()?;
    require!(data.len() >= spl_token::state::Account::LEN, BurnError::BadTokenAccount);
    let parsed =
        spl_token::state::Account::unpack_from_slice(&data[..spl_token::state::Account::LEN])
            .map_err(|_| BurnError::BadTokenAccount)?;
    Ok(parsed.amount)
}

// --- Token-program CPIs ------------------------------------------------------

/// `Burn` is instruction 8 in both token programs. Pinned to the NIPPIN
/// token program here as well as in the account struct: the vault's
/// signature passes down the CPI chain.
fn burn_from_vault<'info>(
    token_program: &UncheckedAccount<'info>,
    account: &UncheckedAccount<'info>,
    mint: &UncheckedAccount<'info>,
    authority: &UncheckedAccount<'info>,
    amount: u64,
    seeds: &[&[&[u8]]],
) -> Result<()> {
    require_keys_eq!(token_program.key(), NIPPIN_TOKEN_PROGRAM, BurnError::WrongTokenProgram);
    let mut data = Vec::with_capacity(9);
    data.push(8u8);
    data.extend_from_slice(&amount.to_le_bytes());
    invoke_signed(
        &Instruction {
            program_id: token_program.key(),
            accounts: vec![
                AccountMeta::new(account.key(), false),
                AccountMeta::new(mint.key(), false),
                AccountMeta::new_readonly(authority.key(), true),
            ],
            data,
        },
        &[
            account.to_account_info(),
            mint.to_account_info(),
            authority.to_account_info(),
            token_program.to_account_info(),
        ],
        seeds,
    )
    .map_err(Into::into)
}

/// `Transfer` from an account the CALLER owns, signed by the caller — a
/// plain `invoke`; the vault's PDA has no business signing somebody
/// else's transfer.
fn transfer_from_caller<'info>(
    token_program: &UncheckedAccount<'info>,
    from: &UncheckedAccount<'info>,
    to: &UncheckedAccount<'info>,
    authority: &Signer<'info>,
    amount: u64,
) -> Result<()> {
    let mut data = Vec::with_capacity(9);
    data.push(3u8);
    data.extend_from_slice(&amount.to_le_bytes());
    anchor_lang::solana_program::program::invoke(
        &Instruction {
            program_id: token_program.key(),
            accounts: vec![
                AccountMeta::new(from.key(), false),
                AccountMeta::new(to.key(), false),
                AccountMeta::new_readonly(authority.key(), true),
            ],
            data,
        },
        &[
            from.to_account_info(),
            to.to_account_info(),
            authority.to_account_info(),
            token_program.to_account_info(),
        ],
    )
    .map_err(Into::into)
}

/// `SyncNative`: credits a wrapped-SOL account with whatever lamports have
/// been put into it. No authority at all, so a plain `invoke`.
fn sync_native<'info>(
    token_program: &UncheckedAccount<'info>,
    account: &UncheckedAccount<'info>,
) -> Result<()> {
    anchor_lang::solana_program::program::invoke(
        &Instruction {
            program_id: token_program.key(),
            accounts: vec![AccountMeta::new(account.key(), false)],
            data: vec![IX_SYNC_NATIVE],
        },
        &[account.to_account_info(), token_program.to_account_info()],
    )
    .map_err(Into::into)
}

/// `Transfer` is instruction 3 in both token programs. Only ever the quote
/// payout, so only ever the classic token program.
fn transfer_from_vault<'info>(
    token_program: &UncheckedAccount<'info>,
    from: &UncheckedAccount<'info>,
    to: &UncheckedAccount<'info>,
    authority: &UncheckedAccount<'info>,
    amount: u64,
    seeds: &[&[&[u8]]],
) -> Result<()> {
    require_keys_eq!(token_program.key(), WSOL_TOKEN_PROGRAM, BurnError::WrongTokenProgram);
    let mut data = Vec::with_capacity(9);
    data.push(3u8);
    data.extend_from_slice(&amount.to_le_bytes());
    invoke_signed(
        &Instruction {
            program_id: token_program.key(),
            accounts: vec![
                AccountMeta::new(from.key(), false),
                AccountMeta::new(to.key(), false),
                AccountMeta::new_readonly(authority.key(), true),
            ],
            data,
        },
        &[
            from.to_account_info(),
            to.to_account_info(),
            authority.to_account_info(),
            token_program.to_account_info(),
        ],
        seeds,
    )
    .map_err(Into::into)
}

// --- The pot, the rebate, the stars' weight --------------------

/// The transaction's own instruction list, read off the instructions
/// sysvar — the top-level instructions, which nothing inside the
/// transaction can forge — reduced to what the walks below need: the
/// program, the accounts with their signer flag, the data.
#[derive(Clone, Debug)]
pub struct TopIx {
    pub program_id: Pubkey,
    pub accounts: Vec<(Pubkey, bool)>,
    pub data: Vec<u8>,
}

/// The sysvar read once — every top-level instruction, and the index of
/// the one running now. A `reward_trade` reached by CPI from another
/// program is NOT the current top-level instruction (that is the
/// caller's), and the sysvar would not list it either: the count that
/// keeps one reward per transaction can only hold for top-level rewards,
/// so a reward that is not one is refused (`RewardNotTopLevel`): a wrapper
/// program could otherwise drain the pot by CPI.
fn top_level_instructions(instructions: &UncheckedAccount) -> Result<(Vec<TopIx>, usize)> {
    use solana_instructions_sysvar::{load_current_index_checked, load_instruction_at_checked};
    let info = instructions.to_account_info();
    let current = load_current_index_checked(&info).map_err(|_| error!(BurnError::RewardNotTopLevel))? as usize;
    let mut out: Vec<TopIx> = Vec::new();
    let mut i = 0usize;
    while let Ok(ix) = load_instruction_at_checked(i, &info) {
        i += 1;
        out.push(TopIx {
            program_id: ix.program_id,
            accounts: ix.accounts.iter().map(|a| (a.pubkey, a.is_signer)).collect(),
            data: ix.data,
        });
    }
    Ok((out, current))
}

/// Whether the instruction at `current` is this program's `reward_trade`.
pub fn is_top_level_reward(ixs: &[TopIx], current: usize) -> bool {
    let disc = <crate::instruction::RewardTrade as anchor_lang::Discriminator>::DISCRIMINATOR;
    match ixs.get(current) {
        Some(ix) => ix.program_id == crate::ID && ix.data.len() >= 8 && &ix.data[..8] == disc,
        None => false,
    }
}

/// The app-fee transfers this signer made in the transaction, summed per
/// currency: lamports by the system program to the pinned fee wallet, USDC
/// by the classic token program into the wallet's USDC associated account
/// (`Transfer` or `TransferChecked`). Also counts this program's
/// `reward_trade` instructions and refuses a second one: one reward per
/// transaction. A transfer from the fee wallet to itself is not a fee (the
/// wallet's holder could otherwise reward himself for nothing).
pub struct FeeTransfers {
    pub lamports: u64,
    pub usdc: u64,
}

pub fn fee_transfers_in(ixs: &[TopIx], trader: &Pubkey) -> Result<FeeTransfers> {
    let fee_usdc_account = associated_token_address(&APP_FEE_WALLET, &USDC_MINT, &USDC_TOKEN_PROGRAM);
    let reward_disc = <crate::instruction::RewardTrade as anchor_lang::Discriminator>::DISCRIMINATOR;
    let mut out = FeeTransfers { lamports: 0, usdc: 0 };
    let mut rewards = 0u32;
    for ix in ixs {
        if ix.program_id == crate::ID {
            if ix.data.len() >= 8 && &ix.data[..8] == reward_disc {
                rewards += 1;
            }
            continue;
        }
        if *trader == APP_FEE_WALLET {
            continue;
        }
        if ix.program_id == anchor_lang::solana_program::system_program::ID {
            // Transfer: u32 index 2, then the lamports
            if ix.data.len() == 12 && ix.data[..4] == [2, 0, 0, 0] && ix.accounts.len() >= 2
                && ix.accounts[0].0 == *trader && ix.accounts[0].1 && ix.accounts[1].0 == APP_FEE_WALLET
            {
                let l = u64::from_le_bytes(ix.data[4..12].try_into().unwrap());
                out.lamports = out.lamports.checked_add(l).ok_or(BurnError::MathOverflow)?;
            }
            continue;
        }
        if ix.program_id == USDC_TOKEN_PROGRAM {
            // Transfer (3): [source, destination, authority];
            // TransferChecked (12): [source, mint, destination, authority]
            let hit = match (ix.data.first(), ix.data.len(), ix.accounts.len()) {
                (Some(3), 9, n) if n >= 3 =>
                    (ix.accounts[1].0 == fee_usdc_account && ix.accounts[2].0 == *trader && ix.accounts[2].1)
                        .then(|| u64::from_le_bytes(ix.data[1..9].try_into().unwrap())),
                (Some(12), 10, n) if n >= 4 =>
                    (ix.accounts[1].0 == USDC_MINT && ix.accounts[2].0 == fee_usdc_account && ix.accounts[3].0 == *trader && ix.accounts[3].1)
                        .then(|| u64::from_le_bytes(ix.data[1..9].try_into().unwrap())),
                _ => None,
            };
            if let Some(a) = hit {
                out.usdc = out.usdc.checked_add(a).ok_or(BurnError::MathOverflow)?;
            }
        }
    }
    require!(rewards <= 1, BurnError::RewardTwice);
    Ok(out)
}

/// What the `launch_pool` account says, if it is a DBC virtual pool of one
/// of the two configs: the config, the base mint, whether it has migrated.
/// Owned by the DBC program with the pool discriminator — only the DBC
/// program writes such an account, and only a launch through one of the
/// configs gives it that config. The byte offsets are the registry's
/// (`parse_dbc_pool`: config at 72, base mint at 136, `is_migrated` at
/// 305, 424 bytes).
pub struct LaunchPool {
    pub config: Pubkey,
    pub base_mint: Pubkey,
    pub migrated: bool,
}

pub fn parse_launch_pool(owner: &Pubkey, data: &[u8]) -> Option<LaunchPool> {
    if *owner != DBC_PROGRAM || data.len() != 424 || data[..8] != DBC_VIRTUAL_POOL_DISCRIMINATOR {
        return None;
    }
    let config = Pubkey::new_from_array(data[72..104].try_into().unwrap());
    if config != CONFIG_SOL && config != CONFIG_USDC {
        return None;
    }
    Some(LaunchPool {
        config,
        base_mint: Pubkey::new_from_array(data[136..168].try_into().unwrap()),
        migrated: data[305] == 1,
    })
}

/// The quote amounts of the trades this signer made in the transaction,
/// summed per currency: Meteora `swap`s by the signer, on the curve (the
/// DBC pool named by `launch_pool`, of one of the two configs) or in the
/// pool (the DAMM v2 pool the migration created for that token:
/// `["pool", migration config, max(mints), min(mints)]`, the launch pool
/// migrated). A buy's quote amount is `amount_in`, a sell's is
/// `minimum_amount_out` — the amount the app's fee is computed on — told
/// apart by which of the trader's two token accounts is the quote mint's
/// associated account. Anything else in the transaction is not a trade of
/// this launchpad and does not count.
pub struct TradeAmounts {
    pub lamports: u64,
    pub usdc: u64,
}

pub fn trades_in(ixs: &[TopIx], trader: &Pubkey, launch_pool_key: &Pubkey, launch_pool: &LaunchPool) -> Result<TradeAmounts> {
    let mut out = TradeAmounts { lamports: 0, usdc: 0 };
    let quote_mint = match quote_mint_of_config(&launch_pool.config) {
        Ok(m) => m,
        Err(_) => return Ok(out),
    };
    for ix in ixs {
        if ix.data.len() != 24 || ix.data[..8] != METEORA_SWAP_DISCRIMINATOR {
            continue;
        }
        let amount_in = u64::from_le_bytes(ix.data[8..16].try_into().unwrap());
        let minimum_out = u64::from_le_bytes(ix.data[16..24].try_into().unwrap());
        // (input, output, quote token program) of a qualifying swap, or none
        let legs: Option<(Pubkey, Pubkey, Pubkey)> = if ix.program_id == DBC_PROGRAM && ix.accounts.len() >= 12 {
            let (config, pool, input, output) = (ix.accounts[1].0, ix.accounts[2].0, ix.accounts[3].0, ix.accounts[4].0);
            let (base_mint, swap_quote_mint) = (ix.accounts[7].0, ix.accounts[8].0);
            let (payer, payer_signs) = ix.accounts[9];
            let quote_program = ix.accounts[11].0;
            (config == launch_pool.config && pool == *launch_pool_key && base_mint == launch_pool.base_mint
                && swap_quote_mint == quote_mint && payer == *trader && payer_signs)
                .then_some((input, output, quote_program))
        } else if ix.program_id == DAMM_V2_PROGRAM && ix.accounts.len() >= 11 {
            let (pool, input, output) = (ix.accounts[1].0, ix.accounts[2].0, ix.accounts[3].0);
            let (mint_a, mint_b) = (ix.accounts[6].0, ix.accounts[7].0);
            let (payer, payer_signs) = ix.accounts[8];
            let (program_a, program_b) = (ix.accounts[9].0, ix.accounts[10].0);
            // the token's pair, either way round
            let quote_program = if mint_a == launch_pool.base_mint && mint_b == quote_mint {
                Some(program_b)
            } else if mint_b == launch_pool.base_mint && mint_a == quote_mint {
                Some(program_a)
            } else {
                None
            };
            match quote_program {
                Some(qp) if launch_pool.migrated && payer == *trader && payer_signs
                    && pool == damm_pool_address(&mint_a, &mint_b) =>
                    Some((input, output, qp)),
                _ => None,
            }
        } else {
            None
        };
        let Some((input, output, quote_program)) = legs else { continue };
        let quote_account = associated_token_address(trader, &quote_mint, &quote_program);
        let amount = if input == quote_account {
            amount_in
        } else if output == quote_account {
            minimum_out
        } else {
            continue;
        };
        if quote_mint == WSOL_MINT {
            out.lamports = out.lamports.checked_add(amount).ok_or(BurnError::MathOverflow)?;
        } else {
            out.usdc = out.usdc.checked_add(amount).ok_or(BurnError::MathOverflow)?;
        }
    }
    Ok(out)
}

/// The DAMM v2 pool the migration creates for a pair: PDA("pool", the
/// migration config, max(mints), min(mints)) under DAMM v2 — the
/// registry's `damm_pool_address`, mirrored here for the trade check.
pub fn damm_pool_address(mint_a: &Pubkey, mint_b: &Pubkey) -> Pubkey {
    let (first, second) = if mint_a.to_bytes() > mint_b.to_bytes() { (mint_a, mint_b) } else { (mint_b, mint_a) };
    Pubkey::find_program_address(
        &[POOL_SEED, DAMM_MIGRATION_CONFIG.as_ref(), first.as_ref(), second.as_ref()],
        &DAMM_V2_PROGRAM,
    ).0
}

/// The share of a trade's quote amount the app fee is: `APP_FEE_BPS`,
/// rounded down as the app rounds it (`appFeeOn`).
pub fn app_fee_cap(quote_amount: u64) -> u64 {
    ((quote_amount as u128) * (APP_FEE_BPS as u128) / 10_000u128) as u64
}

/// What a constant-product pool with these reserves would GIVE for
/// `spend` lamports — rounded DOWN: a payout is never rounded towards the
/// receiver. The burn's `floor_from_reserves` is the same formula rounded
/// up, for an amount the caller must meet.
pub fn payout_from_reserves(spend: u64, reserve_quote: u64, reserve_base: u64) -> Result<u64> {
    require!(reserve_quote > 0 && reserve_base > 0, BurnError::EmptyPool);
    let num = (reserve_base as u128).checked_mul(spend as u128).ok_or(BurnError::MathOverflow)?;
    let den = (reserve_quote as u128).checked_add(spend as u128).ok_or(BurnError::MathOverflow)?;
    u64::try_from(num / den).map_err(|_| error!(BurnError::MathOverflow))
}

/// The rebate for `fee_lamports`: the FEWEST NIPPIN the hour's recorded
/// readings and the live one would give for them — the hour's highest
/// NIPPIN price — scaled by `REBATE_BPS_OF_FEE_TRANSFER`. Thirty of the
/// last sixty minutes must carry a sample, as for a burn — with fewer the
/// rebate is zero; the live reading is the slot's companion, not its
/// replacement (a slot keeps the minute's cheapest reading for the burn's
/// sake, so the live one is looked at on its own here).
pub fn rebate_nippin(history: &PriceHistory, now: i64, live_q: u64, live_b: u64, fee_lamports: u64) -> Result<u64> {
    let (now_minute, _) = bucket_of(now);
    let mut coverage = 0usize;
    let mut fewest = payout_from_reserves(fee_lamports, live_q, live_b)?;
    for s in history.buckets.iter() {
        if s.minute == 0 || s.minute > now_minute || now_minute - s.minute >= HISTORY_BUCKETS as i64 {
            continue;
        }
        coverage += 1;
        let p = payout_from_reserves(fee_lamports, s.reserve_quote, s.reserve_base)?;
        if p < fewest {
            fewest = p;
        }
    }
    // A thin hour pays nothing instead of refusing — the trade this rides
    // on must land; the app's light says so beforehand (`rebateOpen`).
    if coverage < MIN_HISTORY_COVERAGE {
        return Ok(0);
    }
    let scaled = (fewest as u128) * (REBATE_BPS_OF_FEE_TRANSFER as u128) / 10_000u128;
    u64::try_from(scaled).map_err(|_| error!(BurnError::MathOverflow))
}

/// x × 2^(−dt / 24 h), the registry's arithmetic (`nippin-registry::decay`,
/// the same code, so the two scores decay alike): whole half-lives are a
/// shift, the fraction a Q32 factor interpolated from the table. `dt <= 0`
/// leaves `x` as it is.
pub fn decay(x: u64, dt: i64) -> u64 {
    if dt <= 0 || x == 0 {
        return x;
    }
    let k = dt / HALF_LIFE_SECONDS;
    if k >= 64 {
        return 0;
    }
    let v = (x >> k) as u128;
    let r = (dt % HALF_LIFE_SECONDS) as u128;
    let pos = r * 64 * (1u128 << 32) / HALF_LIFE_SECONDS as u128;
    let i = (pos >> 32) as usize;
    let f = pos & 0xffff_ffff;
    let a = DECAY_Q32[i] as u128;
    let b = DECAY_Q32[i + 1] as u128;
    let factor = a - ((a - b) * f >> 32);
    ((v * factor) >> 32) as u64
}

/// The stars' weight brought to `now` and raised by `weight` lamports.
/// A reader brings it to its own `now` with the same `decay`: that is what
/// Trending adds to the meter's score.
pub fn star_score_touch(t: &mut TokenStars, now: i64, weight: u64) {
    let decayed = decay(t.score, now.saturating_sub(t.score_unix));
    t.score = decayed.saturating_add(weight);
    t.score_unix = now;
}

/// Creates the pot: a plain 165-byte Token-2022 account at the pot PDA,
/// funded by the caller, initialised for NIPPIN with the vault authority
/// as its owner (`InitializeAccount3`, no rent sysvar). NIPPIN's mint
/// extensions (metadata pointer, metadata) ask nothing of its accounts.
fn create_pot<'info>(
    payer: &Signer<'info>,
    pot: &UncheckedAccount<'info>,
    vault: &UncheckedAccount<'info>,
    mint: &UncheckedAccount<'info>,
    token_program: &UncheckedAccount<'info>,
    system_program: &Program<'info, System>,
    bump: u8,
) -> Result<()> {
    require_keys_eq!(token_program.key(), NIPPIN_TOKEN_PROGRAM, BurnError::WrongTokenProgram);
    let info = pot.to_account_info();
    require!(info.data_is_empty() && *info.owner == anchor_lang::solana_program::system_program::ID, BurnError::WrongPot);
    let space = spl_token::state::Account::LEN;
    let rent = Rent::get()?.minimum_balance(space);
    let seeds: &[&[u8]] = &[POT_SEED, &[bump]];
    let current = info.lamports();
    if current == 0 {
        invoke_signed(
            &anchor_lang::solana_program::system_instruction::create_account(
                &payer.key(), &pot.key(), rent, space as u64, &token_program.key(),
            ),
            &[payer.to_account_info(), info.clone(), system_program.to_account_info()],
            &[seeds],
        )?;
    } else {
        // The pot's address is derivable from the program id, so anyone
        // can send it lamports between the deploy and `initialize`;
        // `create_account` then refuses for ever ("already in use") and
        // the program could never be initialised. So: top the rent up,
        // allocate, assign. (Anchor's `init`, which creates Stats and the
        // history, sends the system program's `CreateAccountAllowPrefund`
        // over a pre-funded address.)
        let missing = rent.saturating_sub(current);
        if missing > 0 {
            anchor_lang::solana_program::program::invoke(
                &anchor_lang::solana_program::system_instruction::transfer(&payer.key(), &pot.key(), missing),
                &[payer.to_account_info(), info.clone(), system_program.to_account_info()],
            )?;
        }
        invoke_signed(
            &anchor_lang::solana_program::system_instruction::allocate(&pot.key(), space as u64),
            &[info.clone(), system_program.to_account_info()],
            &[seeds],
        )?;
        invoke_signed(
            &anchor_lang::solana_program::system_instruction::assign(&pot.key(), &token_program.key()),
            &[info.clone(), system_program.to_account_info()],
            &[seeds],
        )?;
    }
    let mut data = Vec::with_capacity(33);
    data.push(18u8);
    data.extend_from_slice(vault.key().as_ref());
    anchor_lang::solana_program::program::invoke(
        &Instruction {
            program_id: token_program.key(),
            accounts: vec![AccountMeta::new(pot.key(), false), AccountMeta::new_readonly(mint.key(), false)],
            data,
        },
        &[info, mint.to_account_info(), token_program.to_account_info()],
    )
    .map_err(Into::into)
}

/// `Transfer` out of the pot, signed by the vault authority — the NIPPIN
/// token program, pinned.
fn transfer_from_pot<'info>(
    token_program: &UncheckedAccount<'info>,
    from: &UncheckedAccount<'info>,
    to: &UncheckedAccount<'info>,
    authority: &UncheckedAccount<'info>,
    amount: u64,
    seeds: &[&[&[u8]]],
) -> Result<()> {
    require_keys_eq!(token_program.key(), NIPPIN_TOKEN_PROGRAM, BurnError::WrongTokenProgram);
    let mut data = Vec::with_capacity(9);
    data.push(3u8);
    data.extend_from_slice(&amount.to_le_bytes());
    invoke_signed(
        &Instruction {
            program_id: token_program.key(),
            accounts: vec![
                AccountMeta::new(from.key(), false),
                AccountMeta::new(to.key(), false),
                AccountMeta::new_readonly(authority.key(), true),
            ],
            data,
        },
        &[from.to_account_info(), to.to_account_info(), authority.to_account_info(), token_program.to_account_info()],
        seeds,
    )
    .map_err(Into::into)
}

// --- State --------------------------------------------------------------

/// The statistics. Created at 1,024 bytes: a layout with ~680 bytes of
/// room, and the program has no instruction that grows it. Each field
/// is written only by the instruction that did the thing; `record_price`
/// writes the ramp's clock here as well, so every app transaction locks
/// the statistics with the history.
///
/// What never goes in: anything unbounded, config addresses chosen at
/// init, any settable parameter, the app fee, prices, balances (the token
/// accounts are the truth), any authority key, a pause flag.
///
/// Byte offsets (after the 8-byte discriminator), pinned by a test:
///   8 bump, 9 version, 10 schema, 11 vault_bump, 12 claimer_bump, 13
///   vault_sol_funded (0/1), 14 vault_usdc_funded (0/1), 15 pot_bump, 16
///   total_sol_claimed, 24 total_usdc_claimed, 32 total_nippin_burned, 40
///   burn_count, 48 last_burn_unix, 56 burn_count_sol, 64 burn_count_usdc,
///   72 burn_nippin_sol, 80 burn_nippin_usdc, 88 burn_paid_sol, 96
///   burn_paid_usdc, 104 star_count, 112 star_nippin_paid, 120
///   last_star_unix, 128 claimed_curve_sol, 136 claimed_curve_usdc, 144
///   claimed_lp_sol, 152 claimed_lp_usdc, 160 claimed_creation_sol, 168
///   claim_count, 176 last_claim_unix, 184 allowance_head, 192
///   allowance_buckets[13] (to 296), 296 allowance_base, 304
///   allowance_base_unix, 312 ramp_open_since, 320 pot_rebate_nippin, 328
///   reward_count, 336 last_reward_unix (to 344).
#[account]
#[derive(Default)]
pub struct Stats {
    pub bump: u8,
    /// PROGRAM_VERSION of the build that last booked into this account.
    pub version: u8,
    /// STATS_SCHEMA of the layout this account was created with.
    pub schema: u8,
    pub vault_bump: u8,
    pub claimer_bump: u8,
    /// 1 when the vault's WSOL account held at least one minimum burn the
    /// last time a claim or a burn of SOL looked at it; 0 otherwise. With
    /// its USDC twin the clock's third condition (an empty vault stops the
    /// clock — no burn is possible).
    pub vault_sol_funded: u8,
    /// The same for the vault's USDC account.
    pub vault_usdc_funded: u8,
    /// The pot PDA's bump, so every instruction that pays into or out of
    /// the pot verifies it with a `create`, not a `find`.
    pub pot_bump: u8,
    /// Raw lamports ever claimed into the vault, all three kinds. SOL only.
    pub total_sol_claimed: u64,
    /// Raw USDC ever claimed into the vault. Six decimals, never added to
    /// the lamports.
    pub total_usdc_claimed: u64,
    /// Raw NIPPIN ever burned by the burns (the stars pay into the pot,
    /// counted in `star_nippin_paid`).
    pub total_nippin_burned: u64,
    pub burn_count: u64,
    pub last_burn_unix: i64,
    pub burn_count_sol: u64,
    pub burn_count_usdc: u64,
    pub burn_nippin_sol: u64,
    pub burn_nippin_usdc: u64,
    /// Lamports paid out to burners.
    pub burn_paid_sol: u64,
    /// Raw USDC paid out to burners.
    pub burn_paid_usdc: u64,
    pub star_count: u64,
    /// Raw NIPPIN the stars paid into the pot (top-ups by plain transfer are
    /// not seen by the program; the pot's balance is).
    pub star_nippin_paid: u64,
    pub last_star_unix: i64,
    pub claimed_curve_sol: u64,
    pub claimed_curve_usdc: u64,
    pub claimed_lp_sol: u64,
    pub claimed_lp_usdc: u64,
    pub claimed_creation_sol: u64,
    pub claim_count: u64,
    pub last_claim_unix: i64,
    /// The five-minute bucket index of the newest allowance bucket; zero
    /// until the first burn.
    pub allowance_head: i64,
    /// Lamports paid out per five-minute bucket, a ring of thirteen.
    pub allowance_buckets: [u64; ALLOWANCE_BUCKETS],
    /// The reserve the 2% applies to: follows the hour's smallest sample
    /// down at once, rises at most 5% per hour. Seeded by `initialize`.
    pub allowance_base: u64,
    /// When the base was last set.
    pub allowance_base_unix: i64,
    /// The ramp's clock: zero while a burn is not possible, otherwise the
    /// moment the clock last started. The discount is read off
    /// `now - ramp_open_since`, capped at RAMP_FULL_SECONDS. Reset by
    /// every burn; otherwise moved only by `ramp_touch`.
    pub ramp_open_since: i64,
    /// Raw NIPPIN paid out of the pot as rebates.
    pub pot_rebate_nippin: u64,
    /// Rebates that paid something.
    pub reward_count: u64,
    pub last_reward_unix: i64,
}

impl Stats {
    pub const FIELDS: usize = 8 + 8 + 8 * 22 + ALLOWANCE_BUCKETS * 8 + 16 + 8 + 24;
    pub const LEN: usize = 1_024;
}

/// One reading of the pinned pool: its two reserves (the quote side
/// effective, as pump prices it) and the minute it was taken in.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, PartialEq, Eq, Debug)]
pub struct PriceSample {
    /// unix_timestamp / 60. Zero means the slot was never written.
    pub minute: i64,
    pub reserve_quote: u64,
    pub reserve_base: u64,
    /// The SOL/USDC reference as this minute saw it (the two Raydium vault
    /// balances); (0, 0) when the reference was below its minimums. Within
    /// a minute only a HIGHER lamports-per-USDC pair replaces, so a moved
    /// reference can only raise what a USDC spend converts to, never lower
    /// it (`reference_mark`).
    pub ref_sol: u64,
    pub ref_usdc: u64,
}

/// The last hour of the pinned pool, one slot per minute. Written by
/// anyone through `record_price` and by `initialize`, every burn, star
/// and rebate; read by the burn paths, the stars and the rebate.
#[account]
pub struct PriceHistory {
    pub bump: u8,
    pub buckets: [PriceSample; HISTORY_BUCKETS],
}

impl PriceHistory {
    pub const FIELDS: usize = 8 + 1 + HISTORY_BUCKETS * (8 + 8 + 8 + 8 + 8);
    pub const SLACK: usize = 64;
    pub const LEN: usize = Self::FIELDS + Self::SLACK;
}

/// One token's stars. Seeds `["stars", mint]`; created by the first star
/// (its buyer pays the rent, once) and never closed.
#[account]
pub struct TokenStars {
    pub bump: u8,
    /// Zero until the first star — how a freshly created account is told
    /// apart from one that has been written; `init_if_needed` must never
    /// reset a count.
    pub mint: Pubkey,
    pub stars: u64,
    pub last_star_unix: i64,
    /// The stars' weight in Trending — the lamports the stars cost (ten
    /// dollars each at the hour's reference), decayed with the 24-hour
    /// half-life of the registry's meter, so the app adds the two lamports
    /// to lamports. The count above never decays.
    pub score: u64,
    /// When `score` was last brought to the present.
    pub score_unix: i64,
}

impl TokenStars {
    pub const FIELDS: usize = 8 + 1 + 32 + 8 + 8 + 8 + 8;
    pub const SLACK: usize = 16;
    pub const LEN: usize = Self::FIELDS + Self::SLACK;
}

// --- Events ---------------------------------------------------------------
//
// Emitted through `emit_cpi!`: the event is the data of a self-CPI, so it
// survives log truncation and any reader with the IDL can decode it from
// the transaction's inner instructions.

#[event]
pub struct Burned {
    pub caller: Pubkey,
    pub quote_mint: Pubkey,
    /// Quote paid out, raw units of `quote_mint`.
    pub spend: u64,
    /// NIPPIN destroyed, raw (six decimals).
    pub nippin_burned: u64,
    pub unix: i64,
    /// The ramp's discount this burn was priced at, in basis points.
    pub discount_bps: u64,
}

#[event]
pub struct Claimed {
    /// The DBC pool or the DAMM position the fee came from.
    pub source: Pubkey,
    pub quote_mint: Pubkey,
    /// What arrived in the vault, raw units of `quote_mint`.
    pub gained: u64,
    /// 0 = curve fee, 1 = migrated pool fee, 2 = pool creation fee.
    pub kind: u8,
    pub unix: i64,
}

#[event]
pub struct Starred {
    pub mint: Pubkey,
    pub buyer: Pubkey,
    pub stars: u64,
    /// The NIPPIN paid into the pot.
    pub nippin_paid: u64,
    pub total_stars: u64,
    pub unix: i64,
}

/// A rebate paid out of the pot.
#[event]
pub struct Rewarded {
    pub trader: Pubkey,
    /// The app fee the rebate was paid for, in lamports: the signer's
    /// transfer counted up to 0.45% of the swap's quote amount, USDC at
    /// the hour's fewest lamports per USDC.
    pub fee_lamports: u64,
    /// NIPPIN paid — the rebate, or what the pot had left.
    pub nippin: u64,
    pub unix: i64,
}

// --- Accounts ---------------------------------------------------------------
//
// `Stats`, `PriceHistory` and `TokenStars` are boxed in every struct: a
// deserialised `PriceHistory` alone is 2,408 bytes, more than half of the
// 4 KiB stack frame.

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = Stats::LEN, seeds = [STATS_SEED], bump)]
    pub stats: Box<Account<'info, Stats>>,
    #[account(init, payer = payer, space = PriceHistory::LEN, seeds = [HISTORY_SEED], bump)]
    pub history: Box<Account<'info, PriceHistory>>,
    /// CHECK: the vault PDA, derived once here so its bump is stored.
    #[account(seeds = [VAULT_SEED], bump)]
    pub vault_authority: UncheckedAccount<'info>,
    /// CHECK: the claimer PDA, derived once here so its bump is stored.
    #[account(seeds = [CLAIMER_SEED], bump)]
    pub claimer: UncheckedAccount<'info>,
    /// CHECK: the pinned pump pool, read once to seed the allowance base.
    #[account(address = PUMP_POOL)]
    pub pump_pool: UncheckedAccount<'info>,
    /// CHECK: derived against the pinned pool in the handler.
    pub pool_base_token_account: UncheckedAccount<'info>,
    /// CHECK: derived against the pinned pool in the handler.
    pub pool_quote_token_account: UncheckedAccount<'info>,
    /// CHECK: pinned. Raydium's SOL vault — read, never called (for the reference mark).
    #[account(address = RAYDIUM_SOL_VAULT)]
    pub ref_sol_vault: UncheckedAccount<'info>,
    /// CHECK: pinned. Raydium's USDC vault — read, never called.
    #[account(address = RAYDIUM_USDC_VAULT)]
    pub ref_usdc_vault: UncheckedAccount<'info>,
    /// CHECK: created and initialised by the handler, at ["pot"].
    /// The rewards pot: a NIPPIN token account owned by the vault
    /// authority. Its bump is stored in `Stats`.
    #[account(mut, seeds = [POT_SEED], bump)]
    pub pot: UncheckedAccount<'info>,
    /// CHECK: pinned to NIPPIN, the pot's mint.
    #[account(address = NIPPIN_MINT)]
    pub nippin_mint: UncheckedAccount<'info>,
    /// CHECK: pinned; initialises the pot.
    #[account(address = NIPPIN_TOKEN_PROGRAM)]
    pub base_token_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// No signer at all: the transaction's fee payer is whoever sends it. The
/// pool and its two vaults are pinned and derived inside.
#[derive(Accounts)]
pub struct RecordPrice<'info> {
    #[account(mut, seeds = [HISTORY_SEED], bump = history.bump)]
    pub history: Box<Account<'info, PriceHistory>>,
    /// The ramp's clock lives here.
    #[account(mut, seeds = [STATS_SEED], bump = stats.bump)]
    pub stats: Box<Account<'info, Stats>>,
    /// CHECK: the pinned pump pool, read for `virtual_quote_reserves`.
    #[account(address = PUMP_POOL)]
    pub pump_pool: UncheckedAccount<'info>,
    /// CHECK: derived against the pinned pool in the handler.
    pub pool_base_token_account: UncheckedAccount<'info>,
    /// CHECK: derived against the pinned pool in the handler.
    pub pool_quote_token_account: UncheckedAccount<'info>,
    /// CHECK: pinned. Raydium's SOL vault — read, never called (for the reference mark).
    #[account(address = RAYDIUM_SOL_VAULT)]
    pub ref_sol_vault: UncheckedAccount<'info>,
    /// CHECK: pinned. Raydium's USDC vault — read, never called.
    #[account(address = RAYDIUM_USDC_VAULT)]
    pub ref_usdc_vault: UncheckedAccount<'info>,
}

/// No signer: anyone may claim, and the claim rides inside a trade.
#[event_cpi]
#[derive(Accounts)]
pub struct CrankClaim<'info> {
    #[account(mut, seeds = [STATS_SEED], bump = stats.bump)]
    pub stats: Box<Account<'info, Stats>>,
    /// CHECK: the claimer PDA; it signs the CPI as the feeClaimer.
    #[account(seeds = [CLAIMER_SEED], bump = stats.claimer_bump)]
    pub claimer: UncheckedAccount<'info>,
    /// CHECK: forwarded to the DBC program, which validates it.
    pub pool_authority: UncheckedAccount<'info>,
    /// CHECK: one of the two pinned configs (checked in the handler).
    pub config: UncheckedAccount<'info>,
    /// CHECK: forwarded; the DBC program checks it against the config.
    #[account(mut)]
    pub pool: UncheckedAccount<'info>,
    /// CHECK: a vault-owned token account (checked in the handler).
    #[account(mut)]
    pub vault_base_account: UncheckedAccount<'info>,
    /// CHECK: derived in the handler.
    /// The vault's associated account for the quote currency.
    #[account(mut)]
    pub vault_quote_account: UncheckedAccount<'info>,
    /// CHECK: forwarded.
    #[account(mut)]
    pub base_vault: UncheckedAccount<'info>,
    /// CHECK: forwarded.
    #[account(mut)]
    pub quote_vault: UncheckedAccount<'info>,
    /// CHECK: forwarded.
    pub base_mint: UncheckedAccount<'info>,
    /// CHECK: must match the pinned config's currency.
    pub quote_mint: UncheckedAccount<'info>,
    /// CHECK: forwarded, one of the two token programs.
    pub base_token_program: UncheckedAccount<'info>,
    /// CHECK: forwarded, the classic token program.
    pub quote_token_program: UncheckedAccount<'info>,
    /// CHECK: the DBC program's event authority, forwarded.
    pub dbc_event_authority: UncheckedAccount<'info>,
    /// CHECK: pinned to the DBC program.
    #[account(address = DBC_PROGRAM)]
    pub dbc_program: UncheckedAccount<'info>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct CrankClaimLp<'info> {
    #[account(mut, seeds = [STATS_SEED], bump = stats.bump)]
    pub stats: Box<Account<'info, Stats>>,
    /// CHECK: the claimer PDA; it owns the position and signs the CPI.
    #[account(seeds = [CLAIMER_SEED], bump = stats.claimer_bump)]
    pub claimer: UncheckedAccount<'info>,
    /// CHECK: compared in the handler with the two receivers below.
    /// The vault's quote account the gain is measured on: its own
    /// associated account for WSOL or USDC.
    #[account(mut)]
    pub vault_quote_account: UncheckedAccount<'info>,
    /// CHECK: forwarded to DAMM v2, which validates it.
    pub pool_authority: UncheckedAccount<'info>,
    /// CHECK: forwarded.
    pub pool: UncheckedAccount<'info>,
    /// CHECK: forwarded; DAMM v2 checks the owner against it.
    #[account(mut)]
    pub position: UncheckedAccount<'info>,
    /// CHECK: a vault-owned token account for the pool's token A.
    #[account(mut)]
    pub vault_token_a_account: UncheckedAccount<'info>,
    /// CHECK: a vault-owned token account for the pool's token B.
    #[account(mut)]
    pub vault_token_b_account: UncheckedAccount<'info>,
    /// CHECK: forwarded.
    #[account(mut)]
    pub token_a_vault: UncheckedAccount<'info>,
    /// CHECK: forwarded.
    #[account(mut)]
    pub token_b_vault: UncheckedAccount<'info>,
    /// CHECK: forwarded.
    pub token_a_mint: UncheckedAccount<'info>,
    /// CHECK: forwarded.
    pub token_b_mint: UncheckedAccount<'info>,
    /// CHECK: forwarded; the claimer's token account of the position NFT.
    pub position_nft_account: UncheckedAccount<'info>,
    /// CHECK: forwarded, one of the two token programs.
    pub token_a_program: UncheckedAccount<'info>,
    /// CHECK: forwarded, one of the two token programs.
    pub token_b_program: UncheckedAccount<'info>,
    /// CHECK: forwarded.
    pub damm_event_authority: UncheckedAccount<'info>,
    /// CHECK: pinned to DAMM v2.
    #[account(address = DAMM_V2_PROGRAM)]
    pub damm_program: UncheckedAccount<'info>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct CrankClaimCreationFee<'info> {
    #[account(mut, seeds = [STATS_SEED], bump = stats.bump)]
    pub stats: Box<Account<'info, Stats>>,
    /// CHECK: the claimer PDA; it signs the CPI as the feeClaimer.
    #[account(seeds = [CLAIMER_SEED], bump = stats.claimer_bump)]
    pub claimer: UncheckedAccount<'info>,
    /// CHECK: one of the two pinned configs (checked in the handler).
    pub config: UncheckedAccount<'info>,
    /// CHECK: forwarded; the pool whose creation fee is collected.
    #[account(mut)]
    pub pool: UncheckedAccount<'info>,
    /// CHECK: DERIVED in the handler.
    /// The vault's wrapped-SOL account, where the lamports land.
    #[account(mut)]
    pub vault_quote_account: UncheckedAccount<'info>,
    /// CHECK: forwarded.
    pub dbc_event_authority: UncheckedAccount<'info>,
    /// CHECK: pinned to the DBC program.
    #[account(address = DBC_PROGRAM)]
    pub dbc_program: UncheckedAccount<'info>,
    /// CHECK: pinned; invoked for sync_native on the vault's own account.
    #[account(address = WSOL_TOKEN_PROGRAM)]
    pub quote_token_program: UncheckedAccount<'info>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct CrankBurnQuoted<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [STATS_SEED], bump = stats.bump)]
    pub stats: Box<Account<'info, Stats>>,
    #[account(mut, seeds = [HISTORY_SEED], bump = history.bump)]
    pub history: Box<Account<'info, PriceHistory>>,
    /// CHECK: the vault PDA; signs the burn and the payout.
    #[account(seeds = [VAULT_SEED], bump = stats.vault_bump)]
    pub vault_authority: UncheckedAccount<'info>,
    /// CHECK: pinned to NIPPIN; mutable because a burn lowers its supply.
    #[account(mut, address = NIPPIN_MINT)]
    pub nippin_mint: UncheckedAccount<'info>,
    /// CHECK: the delivery leaves it with the caller's signature.
    /// The caller's own NIPPIN account, which the delivery is pulled out of.
    #[account(mut)]
    pub caller_nippin_account: UncheckedAccount<'info>,
    /// CHECK: DERIVED — the vault's NIPPIN account, delivered into, burned.
    #[account(mut)]
    pub vault_base_account: UncheckedAccount<'info>,
    /// CHECK: DERIVED — the vault's WSOL account, paid out of.
    #[account(mut)]
    pub vault_quote_account: UncheckedAccount<'info>,
    /// CHECK: where the caller is paid. Their own account, their choice.
    #[account(mut)]
    pub caller_quote_account: UncheckedAccount<'info>,
    /// CHECK: the pinned pump pool, read for `virtual_quote_reserves`.
    #[account(address = PUMP_POOL)]
    pub pump_pool: UncheckedAccount<'info>,
    /// CHECK: pool reserve, derived, read for the price.
    pub pool_base_token_account: UncheckedAccount<'info>,
    /// CHECK: pool reserve, derived, read for the price.
    pub pool_quote_token_account: UncheckedAccount<'info>,
    /// CHECK: pinned. Raydium's SOL vault — read, never called (for the reference mark).
    #[account(address = RAYDIUM_SOL_VAULT)]
    pub ref_sol_vault: UncheckedAccount<'info>,
    /// CHECK: pinned. Raydium's USDC vault — read, never called.
    #[account(address = RAYDIUM_USDC_VAULT)]
    pub ref_usdc_vault: UncheckedAccount<'info>,
    /// CHECK: pinned; invoked with the vault's signature.
    #[account(address = NIPPIN_TOKEN_PROGRAM)]
    pub base_token_program: UncheckedAccount<'info>,
    /// CHECK: pinned, for the same reason.
    #[account(address = WSOL_TOKEN_PROGRAM)]
    pub quote_token_program: UncheckedAccount<'info>,
}

/// The USDC twin: the vault's USDC account pays, the caller's USDC
/// account receives.
#[event_cpi]
#[derive(Accounts)]
pub struct CrankBurnQuotedUsdc<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [STATS_SEED], bump = stats.bump)]
    pub stats: Box<Account<'info, Stats>>,
    #[account(mut, seeds = [HISTORY_SEED], bump = history.bump)]
    pub history: Box<Account<'info, PriceHistory>>,
    /// CHECK: the vault PDA; signs the burn and the payout.
    #[account(seeds = [VAULT_SEED], bump = stats.vault_bump)]
    pub vault_authority: UncheckedAccount<'info>,
    /// CHECK: pinned to NIPPIN; mutable because a burn lowers its supply.
    #[account(mut, address = NIPPIN_MINT)]
    pub nippin_mint: UncheckedAccount<'info>,
    /// CHECK: the caller's own NIPPIN account.
    #[account(mut)]
    pub caller_nippin_account: UncheckedAccount<'info>,
    /// CHECK: DERIVED — the vault's NIPPIN account.
    #[account(mut)]
    pub vault_base_account: UncheckedAccount<'info>,
    /// CHECK: DERIVED — the vault's USDC account, paid out of.
    #[account(mut)]
    pub vault_quote_account: UncheckedAccount<'info>,
    /// CHECK: where the caller is paid, in USDC. Their own account.
    #[account(mut)]
    pub caller_quote_account: UncheckedAccount<'info>,
    /// CHECK: the pinned pump pool, read for `virtual_quote_reserves`.
    #[account(address = PUMP_POOL)]
    pub pump_pool: UncheckedAccount<'info>,
    /// CHECK: pump pool reserve, derived, read for the NIPPIN price.
    pub pool_base_token_account: UncheckedAccount<'info>,
    /// CHECK: pump pool reserve, derived, read for the NIPPIN price.
    pub pool_quote_token_account: UncheckedAccount<'info>,
    /// CHECK: pinned. Raydium's SOL vault — read, never called.
    #[account(address = RAYDIUM_SOL_VAULT)]
    pub ref_sol_vault: UncheckedAccount<'info>,
    /// CHECK: pinned. Raydium's USDC vault — read, never called.
    #[account(address = RAYDIUM_USDC_VAULT)]
    pub ref_usdc_vault: UncheckedAccount<'info>,
    /// CHECK: pinned; invoked with the vault's signature for the burn.
    #[account(address = NIPPIN_TOKEN_PROGRAM)]
    pub base_token_program: UncheckedAccount<'info>,
    /// CHECK: pinned, for the same reason.
    #[account(address = USDC_TOKEN_PROGRAM)]
    pub quote_token_program: UncheckedAccount<'info>,
}

/// A star. The buyer signs, pays the star account's rent the first time,
/// and pays the NIPPIN from their own account into the pot.
#[event_cpi]
#[derive(Accounts)]
pub struct StarToken<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [STATS_SEED], bump = stats.bump)]
    pub stats: Box<Account<'info, Stats>>,
    #[account(mut, seeds = [HISTORY_SEED], bump = history.bump)]
    pub history: Box<Account<'info, PriceHistory>>,
    /// CHECK: checked in the handler to be a mint of a token program.
    /// The mint being starred: any mint of the two token programs.
    pub token_mint: UncheckedAccount<'info>,
    #[account(
        init_if_needed,
        payer = payer,
        space = TokenStars::LEN,
        seeds = [STARS_SEED, token_mint.key().as_ref()],
        bump,
    )]
    pub token_stars: Box<Account<'info, TokenStars>>,
    /// CHECK: the token program refuses an account the buyer cannot sign for.
    /// The buyer's own NIPPIN account, which the stars are paid from.
    #[account(mut)]
    pub buyer_nippin_account: UncheckedAccount<'info>,
    /// CHECK: the vault's pot PDA, by its stored bump.
    /// The rewards pot the stars pay into.
    #[account(mut, seeds = [POT_SEED], bump = stats.pot_bump)]
    pub pot: UncheckedAccount<'info>,
    /// CHECK: the pinned pump pool, read for `virtual_quote_reserves`.
    #[account(address = PUMP_POOL)]
    pub pump_pool: UncheckedAccount<'info>,
    /// CHECK: pump pool reserve, derived, read for the NIPPIN price.
    pub pool_base_token_account: UncheckedAccount<'info>,
    /// CHECK: pump pool reserve, derived, read for the NIPPIN price.
    pub pool_quote_token_account: UncheckedAccount<'info>,
    /// CHECK: pinned. Raydium's SOL vault — read, never called.
    #[account(address = RAYDIUM_SOL_VAULT)]
    pub ref_sol_vault: UncheckedAccount<'info>,
    /// CHECK: pinned. Raydium's USDC vault — read, never called.
    #[account(address = RAYDIUM_USDC_VAULT)]
    pub ref_usdc_vault: UncheckedAccount<'info>,
    /// CHECK: pinned; invoked for the transfer into the pot with the buyer's signature.
    #[account(address = NIPPIN_TOKEN_PROGRAM)]
    pub base_token_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// The rebate. The trader signs (the same signer who paid the app fee in
/// this transaction, which the handler proves through the instructions
/// sysvar); the pot pays into the trader's own NIPPIN associated account.
#[event_cpi]
#[derive(Accounts)]
pub struct RewardTrade<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [STATS_SEED], bump = stats.bump)]
    pub stats: Box<Account<'info, Stats>>,
    #[account(mut, seeds = [HISTORY_SEED], bump = history.bump)]
    pub history: Box<Account<'info, PriceHistory>>,
    /// CHECK: the vault PDA; signs the payout out of the pot.
    #[account(seeds = [VAULT_SEED], bump = stats.vault_bump)]
    pub vault_authority: UncheckedAccount<'info>,
    /// CHECK: the rewards pot, the vault's pot PDA by its stored bump.
    #[account(mut, seeds = [POT_SEED], bump = stats.pot_bump)]
    pub pot: UncheckedAccount<'info>,
    /// CHECK: DERIVED — the trader's NIPPIN associated account, paid into.
    #[account(mut)]
    pub trader_nippin_account: UncheckedAccount<'info>,
    /// CHECK: the pinned pump pool, read for `virtual_quote_reserves`.
    #[account(address = PUMP_POOL)]
    pub pump_pool: UncheckedAccount<'info>,
    /// CHECK: pump pool reserve, derived, read for the NIPPIN price.
    pub pool_base_token_account: UncheckedAccount<'info>,
    /// CHECK: pump pool reserve, derived, read for the NIPPIN price.
    pub pool_quote_token_account: UncheckedAccount<'info>,
    /// CHECK: pinned. Raydium's SOL vault — read, never called.
    #[account(address = RAYDIUM_SOL_VAULT)]
    pub ref_sol_vault: UncheckedAccount<'info>,
    /// CHECK: pinned. Raydium's USDC vault — read, never called.
    #[account(address = RAYDIUM_USDC_VAULT)]
    pub ref_usdc_vault: UncheckedAccount<'info>,
    /// CHECK: pinned; invoked with the vault's signature for the payout.
    #[account(address = NIPPIN_TOKEN_PROGRAM)]
    pub base_token_program: UncheckedAccount<'info>,
    /// CHECK: pinned to the instructions sysvar by the address constraint.
    /// The transaction's own instructions: the swap and the app-fee
    /// transfer are read there.
    #[account(address = solana_instructions_sysvar::ID)]
    pub instructions: UncheckedAccount<'info>,
    /// CHECK: read in the handler; `NoTrade` when it is not what follows.
    /// The traded token's DBC pool, the launch pool: owned by the DBC
    /// program, of one of the two configs, its base mint the swap's. For a
    /// pool trade it is migrated and the DAMM pool derives from its mints.
    pub launch_pool: UncheckedAccount<'info>,
}

/// Offset 7000, not Anchor's default 6000: the DBC and DAMM programs use
/// the default, and a claim that fails inside the CPI surfaces THEIR code.
/// With ours a thousand higher the app can tell whose error it reads.
#[error_code(offset = 7000)]
pub enum BurnError {
    #[msg("the vault holds less than the minimum worth burning")]
    BelowMinimum,
    #[msg("mint is not the one expected here")]
    WrongMint,
    #[msg("the pool has no reserves to price against")]
    EmptyPool,
    #[msg("the pool is too thin to price against safely")]
    PoolTooThin,
    #[msg("arithmetic overflow")]
    MathOverflow,
    #[msg("the caller delivered less NIPPIN than the price floor demands")]
    DeliveredTooLittle,
    #[msg("an account is not the derived account this slot takes")]
    WrongReserveAccount,
    #[msg("account is not a readable token account")]
    BadTokenAccount,
    #[msg("the amount asked for is below the minimum or above what the vault holds")]
    SpendOutOfRange,
    #[msg("that is not one of the two token programs")]
    WrongTokenProgram,
    #[msg("fewer than 30 of the last 60 minutes carry a recorded price; try later")]
    PriceHistoryTooThin,
    #[msg("the price moved: the floor is above the delivery cap the caller set; nothing was taken")]
    DeliveryAboveMax,
    #[msg("a star purchase is one to ten stars")]
    StarCountOutOfRange,
    #[msg("the account to be starred is not a token mint")]
    NotAMint,
    #[msg("that config is not one of the two this program claims from")]
    UnknownConfig,
    #[msg("this hour's allowance (2% of the pool's quote reserve) would be exceeded; try later or burn less")]
    AllowanceExhausted,
    #[msg("the pump pool account is not what this program expects; pricing is paused")]
    PumpPoolUnexpected,
    #[msg("a claim may only pay into a token account owned by the vault")]
    NotVaultOwned,
    #[msg("no app-fee transfer to the fee wallet by this signer in the trade's currency in this transaction: nothing to reward")]
    NoFeeTransfer,
    #[msg("one reward per transaction")]
    RewardTwice,
    #[msg("the pot's address already holds an account")]
    WrongPot,
    #[msg("reward_trade must be a top-level instruction of the transaction, not reached by CPI")]
    RewardNotTopLevel,
    #[msg("no Meteora swap of a launchpad token by this signer in this transaction: nothing to reward")]
    NoTrade,
}

// --- Tests --------------------------------------------------------------
//
// These run on the host with `cargo test`, against the REAL functions:
// `price_burn_ramped` is what both burn paths call, `price_floor` what the
// stars call, `record_sample` what `record_price` calls. They cannot test
// the CPIs (that needs a validator), but the pricing and the allowance are
// where a mistake silently costs money, and both are pure arithmetic.
//
// Some tests print tables that the app's `stress6-burn.mts` reads and
// compares against `lib/burn.ts`, so the app's preview and the program's
// own calculation cannot drift apart unnoticed.
#[cfg(test)]
mod tests;
