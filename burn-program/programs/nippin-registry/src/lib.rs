//! NIPPIN registry — the launchpad's token lists, kept on chain by the
//! trades themselves, readable with one `getAccountInfo` on any RPC
//! endpoint for ever. One of two programs, the data program (the money
//! lives in `nippin-burn`); neither has an admin instruction.
//!
//! WHY THIS EXISTS
//! ===============
//! The free RPC endpoints the app ships with serve no `getProgramAccounts`
//! — not on the DBC program, not on ours — so the two lists the app shows,
//! "New Token" and "Trending", cannot be built by scanning. They are built
//! by writing: every launch (or the first app trade of a token launched
//! elsewhere) appends the token to a registry page, and every app trade
//! "touches" its token's meter, which is an exponentially weighted volume
//! score with a 24-hour half-life. Reading the newest tokens is a slice of
//! one page per config.
//!
//! THE ACCOUNTS
//! ------------
//!   `RegistryRoot`  ["root"]                     counters, the schema byte
//!   `RegistryIndex` ["index", config]            the config's current chunk
//!   `RegistryPage`  ["registry", config, chunk]  COLD rows, written at
//!                                                registration (and again
//!                                                when a graduated token's
//!                                                DAMM position is
//!                                                recorded): pool,
//!                                                activation_point, the
//!                                                position — 88 bytes
//!   `MeterPage`     ["meter", config, chunk]     HOT rows, written by every
//!                                                app trade: fee_seen,
//!                                                score, score_unix — 24 bytes
//!   `EntryMarker`   ["entry", pool]              where the pool's row is;
//!                                                exists once per pool, so no
//!                                                pool can be registered twice
//!
//! A chunk holds 10,000 rows. Pages start as a header and GROW by one row
//! per registration (the inserter pays the rent inside his one signature —
//! about 0.0013 SOL with the marker); when a chunk is full anyone opens the
//! next one. The app reads the tail of the current cold page for "New
//! Token" and every meter page for "Trending". Nothing is ever closed,
//! shrunk or refunded.
//!
//! ZERO-COPY, RAW BYTES. The pages are not Borsh vectors: a Borsh account
//! deserialises the whole account on every touch and dies at about 450
//! rows on the 32 KiB heap. Only the root goes through `AccountLoader`;
//! everything else is read and written by offset with `bytemuck`. Every
//! layout is `repr(C)` with its padding written out as fields, without
//! `Option`, `Vec` or `bool`, so a `dataSlice` read is exact.
//!
//! GRADUATED TOKENS KEEP THEIR TREND: once a pool has migrated, the touch
//! also reads the DAMM v2 pool the migration created (derived address,
//! passed as the remaining account) and counts its LP fee on top of the
//! frozen DBC counter — same rate, same units.
//!
//! CLAMP, NEVER REFUSE. A touch reads the pool's cumulative fee counter out
//! of a foreign layout. A delta above the sanity cap is counted AT the cap
//! and `fee_seen` always advances; refusing would freeze that token's line
//! for ever. The clamp covers the counter only: the pool account itself is
//! taken at exactly 424 bytes, so a DBC upgrade that changes that size
//! stops `register`, `touch` and `record_position` for every pool until
//! this program is upgraded.
//!
//! WHAT A TOUCH CAN AND CANNOT DO. It can only write what the pool already
//! says: a fee that was paid. Rank cannot be bought by touching; it can be
//! bought by trading: a creator washing his own curve pays 0.9% a leg and
//! gets 0.504% back, a net 0.396% a leg — less still in a migrated pool he
//! adds liquidity to himself.
//!
//! Verified against source and mainnet: the DBC `VirtualPool` account is
//! 424 bytes, discriminator d5e005d16245775c; `config` at 72, `base_mint`
//! at 136, `activation_point` at 296 (the unix time of creation on a
//! Timestamp config), `is_migrated` at 305,
//! `metrics.total_trading_quote_fee` at 336. The DAMM v2 `Position`
//! (discriminator aabc8fe47a40f7d0): `pool` at 8, `nft_mint` at 40,
//! `permanent_locked_liquidity` at 184 (read off the cp-amm SDK's IDL). The
//! migrated pool's address is PDA("pool", migration config, max(mints),
//! min(mints)) under DAMM v2 — the formula matched 6 of 6 real migrated
//! pools.
use anchor_lang::prelude::*;
use anchor_lang::solana_program::{program::invoke_signed, system_instruction};
use bytemuck::{Pod, Zeroable};

// The TEST program id. Mainnet gets its own key and its own id, written
// here before the build: under an id other than the one declared, the
// program refuses every call.
declare_id!("AcKdXKJohUHzgmtBFzRLErRztxE2YarpUVroFkXrhsrg");

// --- The addresses this program is pinned to ----------------------------
//
// On an SBF build the money program's id, the two configs and the DAMM
// migration config are taken from the environment at COMPILE time and the
// build FAILS without them, so a mainnet binary can never carry a host
// build's address by mistake. Host builds (`cargo test`) use three test
// addresses and, for the migration config, mainnet's own.
#[cfg(target_os = "solana")]
pub const BURN_PROGRAM: Pubkey = Pubkey::from_str_const(env!("NIPPIN_BURN_PROGRAM"));
#[cfg(not(target_os = "solana"))]
pub const BURN_PROGRAM: Pubkey = pubkey!("8SmhR5MDWx6UCURDSDwHtrFUfUdB5BpfDpLyQf29QW6z");
#[cfg(target_os = "solana")]
pub const CONFIG_SOL: Pubkey = Pubkey::from_str_const(env!("NIPPIN_CONFIG_SOL"));
#[cfg(not(target_os = "solana"))]
pub const CONFIG_SOL: Pubkey = pubkey!("4adqWhF3vxMRX752UbwaDdc9NAdgfN1snMTNU25e7GAo");
#[cfg(target_os = "solana")]
pub const CONFIG_USDC: Pubkey = Pubkey::from_str_const(env!("NIPPIN_CONFIG_USDC"));
#[cfg(not(target_os = "solana"))]
pub const CONFIG_USDC: Pubkey = pubkey!("371vXSao9qEF3Grjubo3qVrfJhML13pKD73rZo7dASP7");
/// The DAMM v2 config a pool of our configs migrates under. Seven configs
/// have the DBC pool authority as their `pool_creator_authority` (indexes
/// 20000 to 20006, one per migration fee option); this is the one for
/// `Customizable`, which our configs use (13 of 13 sampled migrations).
#[cfg(target_os = "solana")]
pub const DAMM_MIGRATION_CONFIG: Pubkey = Pubkey::from_str_const(env!("NIPPIN_DAMM_MIGRATION_CONFIG"));
#[cfg(not(target_os = "solana"))]
pub const DAMM_MIGRATION_CONFIG: Pubkey = pubkey!("A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck");

pub const DBC_PROGRAM: Pubkey = pubkey!("dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN");
pub const DAMM_V2_PROGRAM: Pubkey = pubkey!("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");
// The quote mints: `CONFIG_SOL` is taken to quote in wrapped SOL and
// `CONFIG_USDC` in USDC. The config accounts themselves are not read.
pub const WSOL_MINT: Pubkey = pubkey!("So11111111111111111111111111111111111111112");
pub const USDC_MINT: Pubkey = pubkey!("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
pub const TOKEN_2022_PROGRAM: Pubkey = pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
pub const TOKEN_PROGRAM: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
/// A token account's length under both token programs. Token-2022 puts an
/// account's extensions behind these bytes.
pub const TOKEN_ACCOUNT_LEN: usize = 165;
/// A multisig account's length under both token programs. Token-2022 never
/// gives an account with extensions this length.
pub const TOKEN_MULTISIG_LEN: usize = 355;
/// Token-2022's account-type byte, right behind the 165 bytes of an
/// account that carries extensions: 1 is a mint, 2 a token account.
pub const TOKEN_2022_TYPE_ACCOUNT: u8 = 2;
/// The money program's claimer PDA seed: the owner of every migrated
/// pool's locked partner position.
pub const CLAIMER_SEED: &[u8] = b"claimer";

// --- The DBC pool, by offset ---------------------------------------------
pub const DBC_POOL_LEN: usize = 424;
pub const DBC_POOL_DISCRIMINATOR: [u8; 8] = [0xd5, 0xe0, 0x05, 0xd1, 0x62, 0x45, 0x77, 0x5c];
pub const DBC_CONFIG_OFFSET: usize = 72;
pub const DBC_BASE_MINT_OFFSET: usize = 136;
pub const DBC_ACTIVATION_OFFSET: usize = 296;
pub const DBC_IS_MIGRATED_OFFSET: usize = 305;
pub const DBC_TRADING_FEE_OFFSET: usize = 336;

// --- The DAMM v2 pool, by offset (graduated tokens keep their trend) ------------
//
// After migration the DBC pool's fee counter stands still; the trading
// moves to the DAMM v2 pool, whose `metrics.total_lp_b_fee` counts the LP
// fee in token B — the quote, because our configs make the migrated pool
// collect in quote only (`docs/config.md`; the pool's fee mode is not read
// here). Both counters count the same thing at the same rate (the fee minus
// the protocol's 20%, at 0.90%), so for a migrated pool the touch reads
// `dbc_fee + damm_lp_b_fee` as one counter. Offsets computed from the DAMM
// v2 IDL (Pool = 8 + 1,104 bytes): token_a_mint 168, token_b_mint 200,
// metrics.total_lp_b_fee 584 (u128). The discriminator is the hash of
// "account:Pool", which any program with an account of that name shares, so
// the owner check decides.
pub const DAMM_POOL_DISCRIMINATOR: [u8; 8] = [241, 154, 109, 4, 17, 177, 109, 188];
pub const DAMM_POOL_TOKEN_A_OFFSET: usize = 168;
pub const DAMM_POOL_TOKEN_B_OFFSET: usize = 200;
pub const DAMM_POOL_LP_B_FEE_OFFSET: usize = 584;
pub const DAMM_POOL_MIN_LEN: usize = DAMM_POOL_LP_B_FEE_OFFSET + 16;

// --- The DAMM v2 position, by offset ---------------------------------------
pub const DAMM_POSITION_DISCRIMINATOR: [u8; 8] = [170, 188, 143, 228, 122, 64, 247, 208];
pub const DAMM_POSITION_POOL_OFFSET: usize = 8;
pub const DAMM_POSITION_NFT_MINT_OFFSET: usize = 40;
pub const DAMM_POSITION_LOCKED_OFFSET: usize = 184;
pub const DAMM_POSITION_MIN_LEN: usize = DAMM_POSITION_LOCKED_OFFSET + 16;

// --- Seeds and sizes ---------------------------------------------------------
pub const ROOT_SEED: &[u8] = b"root";
pub const INDEX_SEED: &[u8] = b"index";
pub const REGISTRY_SEED: &[u8] = b"registry";
pub const METER_SEED: &[u8] = b"meter";
pub const ENTRY_SEED: &[u8] = b"entry";

/// Rows per chunk. A full cold page is 80 + 10,000 × 88 = 880,080 bytes, a
/// full meter page 240,080 — both under 1 MiB, and a read of either is
/// under 1.3 MB of base64.
pub const PAGE_CAPACITY: u32 = 10_000;
/// Discriminator plus header: where row 0 begins.
pub const PAGE_HEADER_LEN: usize = 8 + 72;
pub const COLD_ENTRY_LEN: usize = 88;
pub const HOT_ENTRY_LEN: usize = 24;
pub const MARKER_LEN: usize = 8 + 8;
pub const ROOT_LEN: usize = 8 + 32;
pub const INDEX_LEN: usize = 8 + 56;
pub const SCHEMA: u8 = 1;
pub const KIND_COLD: u8 = 0;
pub const KIND_HOT: u8 = 1;

// --- The score --------------------------------------------------------------
//
// An exponentially weighted sum of the fee the pool took, half-life 24
// hours, in the pool's raw quote units. On a touch at time `now` with the
// pool's cumulative fee `F`:
//
//     dt     = now − score_unix
//     score  = decay(score, dt)                 2^(−dt / 24 h)
//     dF     = min(F − fee_seen, MAX_FEE_DELTA)  (0 if the counter fell)
//     score += decay(dF, dt / 2)                attributed to the MIDPOINT of the gap
//     fee_seen = F; score_unix = now
//
// Inside the first 180 seconds after activation only `fee_seen` and
// `score_unix` are set: the curve's fee ramps from 10% to 0.9% over those
// seconds and would count a launch-block snipe eleven times over. The
// first touch AFTER the ramp is a snapshot too when its gap began inside
// the ramp: the launch's own registration opens that gap, and a sniper who
// buys through the DBC program and touches nothing would otherwise be
// counted at the first app trade — a 20 SOL snipe as 222 SOL of honest
// volume. What that costs is every fee paid between the launch and the
// first touch after the ramp: one app trade's if every trade goes through
// the app, more if not.
//
// The display is `score × ln 2 ÷ 0.0072 ≈ SOL per 24 h` (0.9% fee, 80% of
// it "trading fee"); the app adds the pool's live counter minus `fee_seen`,
// decayed from half the gap, so a token nobody has touched lately still
// ranks — except across a gap that began inside the ramp, which shows
// nothing until a touch has landed after it. The midpoint rule mis-times a
// burst by at most half the gap: a burst at the START of a gap is
// over-counted by 2^(gap/48 h) − 1 (9% after a 6-hour gap, 41% after 24
// hours), one at the END under-counted by 1 − 2^(−gap/48 h) (8% and 29%).
// The error grows with the gap, and only a touch ends a gap: fee that
// nobody touches fades with a 48-hour half-life instead of 24 (after 72
// hours it shows 2.8 times what the same fee would had it been touched when
// it was paid). Anyone may touch a pool at any time and pin its fees.
pub const RAMP_SECONDS: i64 = 180;
pub const HALF_LIFE_SECONDS: i64 = 86_400;
/// The sanity cap on one touch's fee delta, in raw quote units: 1,000 SOL
/// or 1,000,000 USDC of fee at once is not a trade, it is a changed
/// layout. Counted at the cap, never refused.
pub const MAX_FEE_DELTA: u64 = 1_000_000_000_000;
/// 2^(−i/64) in Q32, i = 0..=64, rounded to nearest (largest error
/// 1.2e-10). Fraction-of-a-half-life decay interpolates linearly between
/// two neighbours; the chord of a convex curve lies above it, so the factor
/// is at most 1.5e-5 relative ABOVE the exact one. Whole half-lives are a
/// shift. The shift and the Q32 product each round down, so a result is
/// less than 2 raw units below what the factor gives.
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

#[program]
pub mod nippin_registry {
    use super::*;

    /// Creates the root. Anyone may call it, once; the caller pays the
    /// rent and gets no rights in return.
    pub fn initialize_registry(ctx: Context<InitializeRegistry>) -> Result<()> {
        let root_info = ctx.accounts.root.to_account_info();
        let (root_key, root_bump) = Pubkey::find_program_address(&[ROOT_SEED], &crate::ID);
        require_keys_eq!(root_info.key(), root_key, RegistryError::WrongPda);
        create_pda_account(
            &ctx.accounts.payer,
            &root_info,
            &ctx.accounts.system_program,
            ROOT_LEN,
            &[ROOT_SEED, &[root_bump]],
        )?;
        let mut data = root_info.try_borrow_mut_data()?;
        data[..8].copy_from_slice(RegistryRoot::DISCRIMINATOR);
        let root: &mut RegistryRoot = bytemuck::from_bytes_mut(&mut data[8..ROOT_LEN]);
        root.schema = SCHEMA;
        root.bump = root_bump;
        root.created_unix = Clock::get()?.unix_timestamp;
        Ok(())
    }

    /// Opens chunk `chunk` of one config: chunk 0 creates the config's
    /// index as well; any later chunk requires the previous one to be
    /// full. Anyone may call it; the caller pays the rent of the two
    /// page headers (and of the index, for chunk 0). The app prepends it
    /// to a registration when the current chunk is full. IDEMPOTENT: a
    /// chunk that is open already is a no-op — every launch built while a
    /// page is full carries this instruction, and only the first to land
    /// has anything to open (`chunk_step`).
    pub fn open_chunk(ctx: Context<OpenChunk>, chunk: u16) -> Result<()> {
        let config = ctx.accounts.config.key();
        require!(config == CONFIG_SOL || config == CONFIG_USDC, RegistryError::UnknownConfig);
        let now = Clock::get()?.unix_timestamp;
        let index_info = ctx.accounts.index.to_account_info();
        let (index_key, index_bump) =
            Pubkey::find_program_address(&[INDEX_SEED, config.as_ref()], &crate::ID);
        require_keys_eq!(index_info.key(), index_key, RegistryError::WrongPda);

        // Where the config stands: no index yet, or its current chunk.
        let current = if index_info.data_is_empty() {
            None
        } else {
            let data = index_info.try_borrow_data()?;
            require!(&data[..8] == RegistryIndex::DISCRIMINATOR, RegistryError::WrongPda);
            let idx: &RegistryIndex = bytemuck::from_bytes(&data[8..8 + 56]);
            require!(idx.bump == index_bump, RegistryError::WrongPda);
            Some(idx.current_chunk)
        };
        if chunk_step(current, chunk)? == ChunkStep::AlreadyOpen {
            // Open already. Nothing to do, and nothing wrong.
            return Ok(());
        }

        if chunk == 0 {
            // A fresh config: its index does not exist yet.
            create_pda_account(
                &ctx.accounts.payer,
                &index_info,
                &ctx.accounts.system_program,
                INDEX_LEN,
                &[INDEX_SEED, config.as_ref(), &[index_bump]],
            )?;
            {
                let mut data = index_info.try_borrow_mut_data()?;
                data[..8].copy_from_slice(RegistryIndex::DISCRIMINATOR);
                let idx: &mut RegistryIndex = bytemuck::from_bytes_mut(&mut data[8..8 + 56]);
                idx.schema = SCHEMA;
                idx.bump = index_bump;
                idx.current_chunk = 0;
                idx.total = 0;
                idx.config = config;
                idx.created_unix = now;
            }
        } else {
            // `chunk_step` has said: the chunk after the current one.
            let current = current.ok_or(RegistryError::ChunkNotNext)?;
            // The previous chunk must be full. Its cold page is passed in.
            let prev = ctx.accounts.previous_registry_page.to_account_info();
            expect_page(&prev, REGISTRY_SEED, &config, current, RegistryPage::DISCRIMINATOR)?;
            let full = {
                let data = prev.try_borrow_data()?;
                let h: &RegistryPage = bytemuck::from_bytes(&data[8..8 + 72]);
                h.count >= h.capacity
            };
            require!(full, RegistryError::ChunkNotFull);
            let mut data = index_info.try_borrow_mut_data()?;
            let idx: &mut RegistryIndex = bytemuck::from_bytes_mut(&mut data[8..8 + 56]);
            idx.current_chunk = chunk;
        }

        // The chunk's two pages, created by hand like the index: an Anchor
        // `init` account stops in the system program when the address is
        // taken, before the handler can say "open already".
        let chunk_le = chunk.to_le_bytes();
        let registry_page = ctx.accounts.registry_page.to_account_info();
        create_pda_account(
            &ctx.accounts.payer,
            &registry_page,
            &ctx.accounts.system_program,
            PAGE_HEADER_LEN,
            &[REGISTRY_SEED, config.as_ref(), &chunk_le, &[ctx.bumps.registry_page]],
        )?;
        {
            let mut data = registry_page.try_borrow_mut_data()?;
            data[..8].copy_from_slice(RegistryPage::DISCRIMINATOR);
            let r: &mut RegistryPage = bytemuck::from_bytes_mut(&mut data[8..8 + 72]);
            r.schema = SCHEMA;
            r.bump = ctx.bumps.registry_page;
            r.kind = KIND_COLD;
            r.chunk = chunk;
            r.entry_size = COLD_ENTRY_LEN as u16;
            r.count = 0;
            r.capacity = PAGE_CAPACITY;
            r.config = config;
            r.created_unix = now;
        }
        let meter_page = ctx.accounts.meter_page.to_account_info();
        create_pda_account(
            &ctx.accounts.payer,
            &meter_page,
            &ctx.accounts.system_program,
            PAGE_HEADER_LEN,
            &[METER_SEED, config.as_ref(), &chunk_le, &[ctx.bumps.meter_page]],
        )?;
        {
            let mut data = meter_page.try_borrow_mut_data()?;
            data[..8].copy_from_slice(MeterPage::DISCRIMINATOR);
            let m: &mut MeterPage = bytemuck::from_bytes_mut(&mut data[8..8 + 72]);
            m.schema = SCHEMA;
            m.bump = ctx.bumps.meter_page;
            m.kind = KIND_HOT;
            m.chunk = chunk;
            m.entry_size = HOT_ENTRY_LEN as u16;
            m.count = 0;
            m.capacity = PAGE_CAPACITY;
            m.config = config;
            m.created_unix = now;
        }

        let mut root = ctx.accounts.root.load_mut()?;
        root.chunks_opened = root.chunks_opened.saturating_add(1);
        Ok(())
    }

    /// Registers one pool of one of our two configs: appends its cold row
    /// (pool, creation time) and its hot row (a snapshot of the fee
    /// counter), creates its marker. The payer pays the rent of the two
    /// rows and the marker, about 0.0013 SOL, inside the one signature
    /// they give anyway (the launch, or the first app trade). IDEMPOTENT:
    /// a pool whose marker exists is a no-op, so two first trades of the
    /// same token both succeed — and the marker is read before the
    /// migrated pool's DAMM v2 pool, so the repeat call needs no remaining
    /// account.
    pub fn register<'info>(ctx: Context<'info, Register<'info>>) -> Result<()> {
        let pool_info = ctx.accounts.pool.to_account_info();
        let marker_info = ctx.accounts.marker.to_account_info();
        let (config, activation, fee, migrated) = read_dbc_pool(&pool_info)?;
        let (marker_key, marker_bump) =
            Pubkey::find_program_address(&[ENTRY_SEED, pool_info.key.as_ref()], &crate::ID);
        require_keys_eq!(marker_info.key(), marker_key, RegistryError::WrongPda);
        if !marker_info.data_is_empty() {
            // Already registered. Nothing to do, and nothing wrong.
            return Ok(());
        }
        // A pool registered after its graduation snapshots both counters.
        let fee = fee_with_damm(&pool_info, config, migrated, ctx.remaining_accounts, fee)?;

        // The config's current chunk, from its index.
        let index_info = ctx.accounts.index.to_account_info();
        let chunk = {
            expect_index(&index_info, &config)?;
            let data = index_info.try_borrow_data()?;
            let idx: &RegistryIndex = bytemuck::from_bytes(&data[8..8 + 56]);
            idx.current_chunk
        };
        let reg = ctx.accounts.registry_page.to_account_info();
        let met = ctx.accounts.meter_page.to_account_info();
        expect_page(&reg, REGISTRY_SEED, &config, chunk, RegistryPage::DISCRIMINATOR)?;
        expect_page(&met, METER_SEED, &config, chunk, MeterPage::DISCRIMINATOR)?;

        // The row index, and room for it.
        let index = {
            let data = reg.try_borrow_data()?;
            let h: &RegistryPage = bytemuck::from_bytes(&data[8..8 + 72]);
            require!(h.count < h.capacity, RegistryError::ChunkFull);
            h.count
        };
        {
            let data = met.try_borrow_data()?;
            let h: &MeterPage = bytemuck::from_bytes(&data[8..8 + 72]);
            require!(h.count == index, RegistryError::PagesOutOfStep);
        }
        let now = Clock::get()?.unix_timestamp;
        grow_page(&ctx.accounts.payer, &reg, &ctx.accounts.system_program,
            PAGE_HEADER_LEN + (index as usize + 1) * COLD_ENTRY_LEN)?;
        grow_page(&ctx.accounts.payer, &met, &ctx.accounts.system_program,
            PAGE_HEADER_LEN + (index as usize + 1) * HOT_ENTRY_LEN)?;
        {
            let mut data = reg.try_borrow_mut_data()?;
            let off = PAGE_HEADER_LEN + index as usize * COLD_ENTRY_LEN;
            let row = ColdEntry {
                pool: *pool_info.key,
                activation_point: activation,
                damm_position: Pubkey::default(),
                position_locked_lo: 0,
                position_locked_hi: 0,
            };
            data[off..off + COLD_ENTRY_LEN].copy_from_slice(bytemuck::bytes_of(&row));
            let h: &mut RegistryPage = bytemuck::from_bytes_mut(&mut data[8..8 + 72]);
            h.count = index + 1;
        }
        {
            let mut data = met.try_borrow_mut_data()?;
            let off = PAGE_HEADER_LEN + index as usize * HOT_ENTRY_LEN;
            let row = HotEntry { fee_seen: fee, score: 0, score_unix: now };
            data[off..off + HOT_ENTRY_LEN].copy_from_slice(bytemuck::bytes_of(&row));
            let h: &mut MeterPage = bytemuck::from_bytes_mut(&mut data[8..8 + 72]);
            h.count = index + 1;
        }

        // The marker: where this pool's row is, for ever.
        create_pda_account(
            &ctx.accounts.payer,
            &marker_info,
            &ctx.accounts.system_program,
            MARKER_LEN,
            &[ENTRY_SEED, pool_info.key.as_ref(), &[marker_bump]],
        )?;
        {
            let mut data = marker_info.try_borrow_mut_data()?;
            data[..8].copy_from_slice(EntryMarker::DISCRIMINATOR);
            let m: &mut EntryMarker = bytemuck::from_bytes_mut(&mut data[8..8 + 8]);
            m.index = index;
            m.chunk = chunk;
            m.bump = marker_bump;
        }
        {
            let mut data = index_info.try_borrow_mut_data()?;
            let idx: &mut RegistryIndex = bytemuck::from_bytes_mut(&mut data[8..8 + 56]);
            idx.total = idx.total.saturating_add(1);
        }
        let mut root = ctx.accounts.root.load_mut()?;
        root.pools_registered = root.pools_registered.saturating_add(1);
        Ok(())
    }

    /// Brings one pool's meter to the present. No signer, no payer; the
    /// app appends it after the swap in every trade it builds, and anyone
    /// may call it for any registered pool. It locks only the meter page.
    ///
    /// For a MIGRATED pool the DAMM v2 pool must follow as the one
    /// remaining account (its address is derived, never trusted): the
    /// counter is then the DBC fee plus the DAMM LP fee, so a graduated
    /// token keeps its trend. A migrated pool touched without it is
    /// refused — alternating the two readings would corrupt `fee_seen`.
    pub fn touch<'info>(ctx: Context<'info, Touch<'info>>) -> Result<()> {
        let pool_info = ctx.accounts.pool.to_account_info();
        let (config, activation, fee, migrated) = read_dbc_pool(&pool_info)?;
        let fee = fee_with_damm(&pool_info, config, migrated, ctx.remaining_accounts, fee)?;
        let (chunk, index) = read_marker(&ctx.accounts.marker.to_account_info(), pool_info.key)?;
        let met = ctx.accounts.meter_page.to_account_info();
        expect_page(&met, METER_SEED, &config, chunk, MeterPage::DISCRIMINATOR)?;
        let now = Clock::get()?.unix_timestamp;
        let mut data = met.try_borrow_mut_data()?;
        {
            let h: &MeterPage = bytemuck::from_bytes(&data[8..8 + 72]);
            require!(index < h.count, RegistryError::RowOutOfRange);
        }
        let off = PAGE_HEADER_LEN + index as usize * HOT_ENTRY_LEN;
        let mut row: HotEntry = bytemuck::pod_read_unaligned(&data[off..off + HOT_ENTRY_LEN]);
        apply_touch(&mut row, now, activation as i64, fee);
        data[off..off + HOT_ENTRY_LEN].copy_from_slice(bytemuck::bytes_of(&row));
        Ok(())
    }

    /// Records a graduated pool's DAMM v2 position in its cold row, so the
    /// app can claim our locked position's fee without searching for it.
    /// No signer. The position must belong to the pool the migration
    /// created for this token (derived, never taken from the caller), its
    /// NFT must sit in a token account owned by the money program's
    /// claimer PDA, and it must carry MORE permanently locked liquidity
    /// than the position already recorded — so a junk position with less
    /// locked liquidity can never displace the real one, which holds the
    /// partner's whole locked share. One with MORE could: somebody who
    /// locks more liquidity than the partner's share for ever and gifts
    /// the position to the claimer takes the row — and gives the claimer
    /// that position's fees with it. No fee is lost either way; the app does
    /// not rely on the row alone: it also claims the positions the pool's
    /// migration transaction created for the claimer (`lib/damm.ts`). The
    /// position the row already names is a no-op, so the riders of several
    /// trades built while the row was empty cannot fail each other.
    pub fn record_position(ctx: Context<RecordPosition>) -> Result<()> {
        let pool_info = ctx.accounts.pool.to_account_info();
        let (config, _, _, migrated) = read_dbc_pool(&pool_info)?;
        require!(migrated, RegistryError::NotMigrated);
        let base_mint = {
            let data = pool_info.try_borrow_data()?;
            Pubkey::new_from_array(data[DBC_BASE_MINT_OFFSET..DBC_BASE_MINT_OFFSET + 32].try_into().unwrap())
        };
        let quote_mint = if config == CONFIG_SOL { WSOL_MINT } else { USDC_MINT };
        let damm_pool = damm_pool_address(&base_mint, &quote_mint);

        let pos = ctx.accounts.position.to_account_info();
        let (pos_pool, nft_mint, locked) = read_damm_position(&pos)?;
        require_keys_eq!(pos_pool, damm_pool, RegistryError::WrongPosition);
        let claimer = Pubkey::find_program_address(&[CLAIMER_SEED], &BURN_PROGRAM).0;
        require_nft_held_by(&ctx.accounts.position_nft_account.to_account_info(), &nft_mint, &claimer)?;

        let (chunk, index) = read_marker(&ctx.accounts.marker.to_account_info(), pool_info.key)?;
        let reg = ctx.accounts.registry_page.to_account_info();
        expect_page(&reg, REGISTRY_SEED, &config, chunk, RegistryPage::DISCRIMINATOR)?;
        let mut data = reg.try_borrow_mut_data()?;
        {
            let h: &RegistryPage = bytemuck::from_bytes(&data[8..8 + 72]);
            require!(index < h.count, RegistryError::RowOutOfRange);
        }
        let off = PAGE_HEADER_LEN + index as usize * COLD_ENTRY_LEN;
        let mut row: ColdEntry = bytemuck::pod_read_unaligned(&data[off..off + COLD_ENTRY_LEN]);
        require_keys_eq!(row.pool, *pool_info.key, RegistryError::WrongPda);
        let stored = (row.position_locked_hi as u128) << 64 | row.position_locked_lo as u128;
        if !position_verdict(&row.damm_position, stored, pos.key, locked)? {
            return Ok(());
        }
        row.damm_position = *pos.key;
        row.position_locked_lo = locked as u64;
        row.position_locked_hi = (locked >> 64) as u64;
        data[off..off + COLD_ENTRY_LEN].copy_from_slice(bytemuck::bytes_of(&row));
        Ok(())
    }
}

// --- The score, as arithmetic ---------------------------------------------

/// x × 2^(−dt / 24 h), in integers: whole half-lives are a shift, the
/// fraction is a Q32 factor from the table with linear interpolation.
/// `dt <= 0` leaves `x` as it is (a clock that stands still, or a reading
/// from the same second).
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
    // position in the 64-step table, Q32
    let pos = r * 64 * (1u128 << 32) / HALF_LIFE_SECONDS as u128;
    let i = (pos >> 32) as usize;
    let f = pos & 0xffff_ffff;
    let a = DECAY_Q32[i] as u128;
    let b = DECAY_Q32[i + 1] as u128;
    let factor = a - ((a - b) * f >> 32);
    ((v * factor) >> 32) as u64
}

/// One touch, on a row: the rule above the constants. Pure, so the tests
/// run it as the program does.
pub fn apply_touch(row: &mut HotEntry, now: i64, activation: i64, fee: u64) {
    let ramp_end = activation.saturating_add(RAMP_SECONDS);
    if now < ramp_end {
        // The launch ramp: snapshot, no score.
        row.fee_seen = fee;
        row.score_unix = now;
        return;
    }
    let dt = now.saturating_sub(row.score_unix).max(0);
    // A gap that BEGAN inside the ramp is a snapshot too: the ramp's fee
    // is in it and no touch separated it from the rest.
    let delta = if row.score_unix < ramp_end { 0 } else { fee.saturating_sub(row.fee_seen).min(MAX_FEE_DELTA) };
    let decayed = decay(row.score, dt);
    row.score = decayed.saturating_add(decay(delta, dt / 2));
    row.fee_seen = fee;
    row.score_unix = now;
}

/// PDA("pool", migration config, max(mints), min(mints)) under DAMM v2 —
/// the migrator's pool for a mint pair.
pub fn damm_pool_address(mint_a: &Pubkey, mint_b: &Pubkey) -> Pubkey {
    let (first, second) = if mint_a.to_bytes() > mint_b.to_bytes() { (mint_a, mint_b) } else { (mint_b, mint_a) };
    Pubkey::find_program_address(
        &[b"pool", DAMM_MIGRATION_CONFIG.as_ref(), first.as_ref(), second.as_ref()],
        &DAMM_V2_PROGRAM,
    )
    .0
}

// --- Foreign layouts, read by offset ----------------------------------------

/// A DBC pool of one of our two configs: owner, length, discriminator and
/// config are checked; returns (config, activation_point,
/// metrics.total_trading_quote_fee, is_migrated).
pub fn parse_dbc_pool(owner: &Pubkey, data: &[u8]) -> Result<(Pubkey, u64, u64, bool)> {
    require!(*owner == DBC_PROGRAM, RegistryError::NotAPool);
    require!(data.len() == DBC_POOL_LEN, RegistryError::NotAPool);
    require!(data[..8] == DBC_POOL_DISCRIMINATOR, RegistryError::NotAPool);
    let config = Pubkey::new_from_array(data[DBC_CONFIG_OFFSET..DBC_CONFIG_OFFSET + 32].try_into().unwrap());
    require!(config == CONFIG_SOL || config == CONFIG_USDC, RegistryError::UnknownConfig);
    let activation = u64::from_le_bytes(data[DBC_ACTIVATION_OFFSET..DBC_ACTIVATION_OFFSET + 8].try_into().unwrap());
    let fee = u64::from_le_bytes(data[DBC_TRADING_FEE_OFFSET..DBC_TRADING_FEE_OFFSET + 8].try_into().unwrap());
    let migrated = data[DBC_IS_MIGRATED_OFFSET] == 1;
    Ok((config, activation, fee, migrated))
}

fn read_dbc_pool(info: &AccountInfo) -> Result<(Pubkey, u64, u64, bool)> {
    let data = info.try_borrow_data()?;
    parse_dbc_pool(info.owner, &data)
}

/// The DAMM v2 pool of a migrated token: owner, discriminator, length and
/// both mints are checked; returns `metrics.total_lp_b_fee` clamped to u64.
pub fn parse_damm_pool(owner: &Pubkey, data: &[u8], base_mint: &Pubkey, quote_mint: &Pubkey) -> Result<u64> {
    require!(*owner == DAMM_V2_PROGRAM, RegistryError::WrongDammPool);
    require!(data.len() >= DAMM_POOL_MIN_LEN, RegistryError::WrongDammPool);
    require!(data[..8] == DAMM_POOL_DISCRIMINATOR, RegistryError::WrongDammPool);
    require!(data[DAMM_POOL_TOKEN_A_OFFSET..DAMM_POOL_TOKEN_A_OFFSET + 32] == base_mint.to_bytes(), RegistryError::WrongDammPool);
    require!(data[DAMM_POOL_TOKEN_B_OFFSET..DAMM_POOL_TOKEN_B_OFFSET + 32] == quote_mint.to_bytes(), RegistryError::WrongDammPool);
    let fee = u128::from_le_bytes(data[DAMM_POOL_LP_B_FEE_OFFSET..DAMM_POOL_LP_B_FEE_OFFSET + 16].try_into().unwrap());
    Ok(u64::try_from(fee).unwrap_or(u64::MAX))
}

/// The counter a touch or a registration reads: the DBC fee alone for a
/// pool on the curve; for a migrated pool the DBC fee plus the DAMM LP
/// fee of the pool the migration created — which must be passed as the
/// first remaining account and must be the derived address.
fn fee_with_damm<'info>(
    pool_info: &AccountInfo<'info>,
    config: Pubkey,
    migrated: bool,
    remaining: &[AccountInfo<'info>],
    dbc_fee: u64,
) -> Result<u64> {
    if !migrated {
        return Ok(dbc_fee);
    }
    let damm = remaining.first().ok_or(RegistryError::DammPoolMissing)?;
    let base_mint = {
        let data = pool_info.try_borrow_data()?;
        Pubkey::new_from_array(data[DBC_BASE_MINT_OFFSET..DBC_BASE_MINT_OFFSET + 32].try_into().unwrap())
    };
    let quote_mint = if config == CONFIG_SOL { WSOL_MINT } else { USDC_MINT };
    require_keys_eq!(*damm.key, damm_pool_address(&base_mint, &quote_mint), RegistryError::WrongDammPool);
    let data = damm.try_borrow_data()?;
    let lp_fee = parse_damm_pool(damm.owner, &data, &base_mint, &quote_mint)?;
    Ok(dbc_fee.saturating_add(lp_fee))
}

/// A DAMM v2 position: (pool, nft_mint, permanent_locked_liquidity).
pub fn parse_damm_position(owner: &Pubkey, data: &[u8]) -> Result<(Pubkey, Pubkey, u128)> {
    require!(*owner == DAMM_V2_PROGRAM, RegistryError::WrongPosition);
    require!(data.len() >= DAMM_POSITION_MIN_LEN, RegistryError::WrongPosition);
    require!(data[..8] == DAMM_POSITION_DISCRIMINATOR, RegistryError::WrongPosition);
    let pool = Pubkey::new_from_array(data[DAMM_POSITION_POOL_OFFSET..DAMM_POSITION_POOL_OFFSET + 32].try_into().unwrap());
    let nft = Pubkey::new_from_array(data[DAMM_POSITION_NFT_MINT_OFFSET..DAMM_POSITION_NFT_MINT_OFFSET + 32].try_into().unwrap());
    let locked = u128::from_le_bytes(data[DAMM_POSITION_LOCKED_OFFSET..DAMM_POSITION_LOCKED_OFFSET + 16].try_into().unwrap());
    Ok((pool, nft, locked))
}

fn read_damm_position(info: &AccountInfo) -> Result<(Pubkey, Pubkey, u128)> {
    let data = info.try_borrow_data()?;
    parse_damm_position(info.owner, &data)
}

/// What `open_chunk` has to do.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChunkStep {
    /// The chunk is the next one: create its pages (and the index, for
    /// chunk 0).
    Open,
    /// The chunk exists: the no-op.
    AlreadyOpen,
}

/// The step for `chunk`, given the config's current chunk (`None`: the
/// config has no index yet). A chunk at or below the current one is open
/// already — the pages of a chunk are created in the instruction that
/// makes it the current one, so the index alone says so. The chunk after
/// the current one is to be opened (the handler then wants the current
/// one full). Any other is refused: chunks open one after the other.
pub fn chunk_step(current: Option<u16>, chunk: u16) -> Result<ChunkStep> {
    match current {
        None => {
            require!(chunk == 0, RegistryError::ChunkNotNext);
            Ok(ChunkStep::Open)
        }
        Some(c) if chunk <= c => Ok(ChunkStep::AlreadyOpen),
        Some(c) => {
            require!(c.checked_add(1) == Some(chunk), RegistryError::ChunkNotNext);
            Ok(ChunkStep::Open)
        }
    }
}

/// What `record_position` does with a position, given the row: `Ok(true)`
/// — write it, more is locked than the row holds; `Ok(false)` — the
/// position the row already names with nothing more locked, the no-op
/// (every trade built while the row was empty carries the instruction, and
/// only the first may write); anything else is refused.
pub fn position_verdict(row_position: &Pubkey, stored: u128, position: &Pubkey, locked: u128) -> Result<bool> {
    if locked > stored {
        return Ok(true);
    }
    require!(row_position == position, RegistryError::PositionNotBetter);
    Ok(false)
}

/// A token ACCOUNT (either program) holding exactly one of `mint` for
/// `holder`: mint at 0, owner at 32, amount at 64 in both layouts. Not
/// just any account a token program owns: both also own multisig accounts,
/// 355 bytes that their creator fills almost freely, and mints. A token
/// account is 165 bytes; under Token-2022 it may be longer, and then
/// carries the account-type byte 2 right behind them.
pub fn parse_nft_holding(owner: &Pubkey, data: &[u8], mint: &Pubkey, holder: &Pubkey) -> Result<()> {
    require!(*owner == TOKEN_2022_PROGRAM || *owner == TOKEN_PROGRAM, RegistryError::WrongPosition);
    let is_token_account = match data.len() {
        TOKEN_ACCOUNT_LEN => true,
        TOKEN_MULTISIG_LEN => false,
        n if n > TOKEN_ACCOUNT_LEN => *owner == TOKEN_2022_PROGRAM && data[TOKEN_ACCOUNT_LEN] == TOKEN_2022_TYPE_ACCOUNT,
        _ => false,
    };
    require!(is_token_account, RegistryError::WrongPosition);
    require!(data[..32] == mint.to_bytes(), RegistryError::WrongPosition);
    require!(data[32..64] == holder.to_bytes(), RegistryError::WrongPosition);
    let amount = u64::from_le_bytes(data[64..72].try_into().unwrap());
    require!(amount == 1, RegistryError::WrongPosition);
    Ok(())
}

fn require_nft_held_by(info: &AccountInfo, mint: &Pubkey, holder: &Pubkey) -> Result<()> {
    let data = info.try_borrow_data()?;
    parse_nft_holding(info.owner, &data, mint, holder)
}

// --- Our own accounts, checked by hand ----------------------------------------

/// The page at `["<seed>", config, chunk]`, owned by this program, with
/// the right discriminator, whose stored bump reproduces its address.
fn expect_page(info: &AccountInfo, seed: &[u8], config: &Pubkey, chunk: u16, disc: &[u8]) -> Result<()> {
    require!(*info.owner == crate::ID, RegistryError::WrongPda);
    let data = info.try_borrow_data()?;
    require!(data.len() >= PAGE_HEADER_LEN, RegistryError::WrongPda);
    require!(&data[..8] == disc, RegistryError::WrongPda);
    let h: &RegistryPage = bytemuck::from_bytes(&data[8..8 + 72]);
    require!(h.chunk == chunk && h.config == *config, RegistryError::WrongPda);
    let key = Pubkey::create_program_address(
        &[seed, config.as_ref(), &chunk.to_le_bytes(), &[h.bump]], &crate::ID)
        .map_err(|_| error!(RegistryError::WrongPda))?;
    require_keys_eq!(*info.key, key, RegistryError::WrongPda);
    Ok(())
}

fn expect_index(info: &AccountInfo, config: &Pubkey) -> Result<()> {
    require!(*info.owner == crate::ID, RegistryError::WrongPda);
    let data = info.try_borrow_data()?;
    require!(data.len() >= INDEX_LEN, RegistryError::WrongPda);
    require!(&data[..8] == RegistryIndex::DISCRIMINATOR, RegistryError::WrongPda);
    let idx: &RegistryIndex = bytemuck::from_bytes(&data[8..8 + 56]);
    require!(idx.config == *config, RegistryError::WrongPda);
    let key = Pubkey::create_program_address(&[INDEX_SEED, config.as_ref(), &[idx.bump]], &crate::ID)
        .map_err(|_| error!(RegistryError::WrongPda))?;
    require_keys_eq!(*info.key, key, RegistryError::WrongPda);
    Ok(())
}

/// The marker of `pool`: (chunk, index).
fn read_marker(info: &AccountInfo, pool: &Pubkey) -> Result<(u16, u32)> {
    require!(*info.owner == crate::ID, RegistryError::NotRegistered);
    let data = info.try_borrow_data()?;
    require!(data.len() >= MARKER_LEN, RegistryError::NotRegistered);
    require!(&data[..8] == EntryMarker::DISCRIMINATOR, RegistryError::NotRegistered);
    let m: &EntryMarker = bytemuck::from_bytes(&data[8..8 + 8]);
    let key = Pubkey::create_program_address(&[ENTRY_SEED, pool.as_ref(), &[m.bump]], &crate::ID)
        .map_err(|_| error!(RegistryError::NotRegistered))?;
    require_keys_eq!(*info.key, key, RegistryError::NotRegistered);
    Ok((m.chunk, m.index))
}

/// Creates a PDA-owned account of this program, the payer paying the rent.
///
/// Not a bare `create_account`: that fails on an address that already
/// holds lamports, and anyone can send lamports to a PDA's address in
/// advance — which would freeze that pool's registration for ever. So:
/// top up the rent if needed, then `allocate` and `assign` with the PDA's
/// signature. The root, the index and the pages of a chunk are all
/// created this way (the pages by hand so that `open_chunk` can be a no-op
/// for a chunk that exists).
fn create_pda_account<'info>(
    payer: &Signer<'info>,
    account: &AccountInfo<'info>,
    system_program: &Program<'info, System>,
    len: usize,
    seeds: &[&[u8]],
) -> Result<()> {
    require!(account.data_is_empty(), RegistryError::WrongPda);
    require!(*account.owner == anchor_lang::solana_program::system_program::ID, RegistryError::WrongPda);
    let rent = Rent::get()?.minimum_balance(len);
    let have = account.lamports();
    if have == 0 {
        invoke_signed(
            &system_instruction::create_account(payer.key, account.key, rent, len as u64, &crate::ID),
            &[payer.to_account_info(), account.clone(), system_program.to_account_info()],
            &[seeds],
        )?;
        return Ok(());
    }
    if rent > have {
        anchor_lang::solana_program::program::invoke(
            &system_instruction::transfer(payer.key, account.key, rent - have),
            &[payer.to_account_info(), account.clone(), system_program.to_account_info()],
        )?;
    }
    invoke_signed(
        &system_instruction::allocate(account.key, len as u64),
        &[account.clone(), system_program.to_account_info()],
        &[seeds],
    )?;
    invoke_signed(
        &system_instruction::assign(account.key, &crate::ID),
        &[account.clone(), system_program.to_account_info()],
        &[seeds],
    )?;
    Ok(())
}

/// Grows a page to `new_len`, the payer topping up the rent. Never shrinks.
fn grow_page<'info>(
    payer: &Signer<'info>,
    page: &AccountInfo<'info>,
    system_program: &Program<'info, System>,
    new_len: usize,
) -> Result<()> {
    let old_len = page.data_len();
    require!(new_len >= old_len, RegistryError::WrongPda);
    if new_len == old_len {
        return Ok(());
    }
    let needed = Rent::get()?.minimum_balance(new_len);
    let have = page.lamports();
    if needed > have {
        anchor_lang::solana_program::program::invoke(
            &system_instruction::transfer(payer.key, page.key, needed - have),
            &[payer.to_account_info(), page.clone(), system_program.to_account_info()],
        )?;
    }
    page.resize(new_len)?;
    Ok(())
}

// --- State --------------------------------------------------------------

/// `["root"]`, 8 + 32 bytes. Counters written by `register` and
/// `open_chunk` only — never by a touch.
#[account(zero_copy)]
#[repr(C)]
pub struct RegistryRoot {
    pub schema: u8,
    pub bump: u8,
    pub _pad: [u8; 6],
    pub pools_registered: u64,
    pub chunks_opened: u64,
    pub created_unix: i64,
}

/// `["index", config]`, 8 + 56 bytes: which chunk is being filled.
#[account(zero_copy)]
#[repr(C)]
pub struct RegistryIndex {
    pub schema: u8,
    pub bump: u8,
    pub _pad: [u8; 4],
    pub current_chunk: u16,
    pub total: u64,
    pub config: Pubkey,
    pub created_unix: i64,
}

/// `["registry", config, chunk]`: the header (8 + 72 bytes), followed by
/// `count` cold rows of 88 bytes. Byte offsets of the header from the start
/// of the account (the first 8 are the discriminator): 8 schema, 9 bump, 10
/// kind, 12 chunk (u16), 14 entry_size (u16), 16 count (u32), 20 capacity
/// (u32), 24 config, 56 created_unix, 64..80 reserved. Rows begin at 80.
/// `schema`, `kind` and `entry_size` are written for readers off chain; the
/// program itself knows a page by its discriminator, its address, its
/// config and its chunk.
#[account(zero_copy)]
#[repr(C)]
pub struct RegistryPage {
    pub schema: u8,
    pub bump: u8,
    pub kind: u8,
    pub _pad0: u8,
    pub chunk: u16,
    pub entry_size: u16,
    pub count: u32,
    pub capacity: u32,
    pub config: Pubkey,
    pub created_unix: i64,
    pub _reserved: [u8; 16],
}

/// `["meter", config, chunk]`: the same header, field for field
/// (`expect_page` reads both through `RegistryPage`), followed by `count`
/// hot rows of 24 bytes.
#[account(zero_copy)]
#[repr(C)]
pub struct MeterPage {
    pub schema: u8,
    pub bump: u8,
    pub kind: u8,
    pub _pad0: u8,
    pub chunk: u16,
    pub entry_size: u16,
    pub count: u32,
    pub capacity: u32,
    pub config: Pubkey,
    pub created_unix: i64,
    pub _reserved: [u8; 16],
}

/// `["entry", pool]`, 8 + 8 bytes: where the pool's rows are.
#[account(zero_copy)]
#[repr(C)]
pub struct EntryMarker {
    pub index: u32,
    pub chunk: u16,
    pub bump: u8,
    pub _pad: u8,
}

/// One cold row, 88 bytes: 0 pool, 32 activation_point, 40 damm_position,
/// 72 position_locked (u128 as two u64, little-endian low first).
#[derive(Clone, Copy, Pod, Zeroable)]
#[repr(C)]
pub struct ColdEntry {
    pub pool: Pubkey,
    pub activation_point: u64,
    pub damm_position: Pubkey,
    pub position_locked_lo: u64,
    pub position_locked_hi: u64,
}

/// One hot row, 24 bytes: 0 fee_seen, 8 score, 16 score_unix.
#[derive(Clone, Copy, Pod, Zeroable, Debug, PartialEq, Eq)]
#[repr(C)]
pub struct HotEntry {
    pub fee_seen: u64,
    pub score: u64,
    pub score_unix: i64,
}

// --- Accounts ---------------------------------------------------------------

#[derive(Accounts)]
pub struct InitializeRegistry<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: the root PDA, created here by hand like the index and the
    /// pages; its address is checked in the handler.
    #[account(mut)]
    pub root: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(chunk: u16)]
pub struct OpenChunk<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [ROOT_SEED], bump = root.load()?.bump)]
    pub root: AccountLoader<'info, RegistryRoot>,
    /// CHECK: one of the two pinned configs, by address only.
    pub config: UncheckedAccount<'info>,
    /// CHECK: checked by hand in the handler.
    /// The config's index at `["index", config]`: created here for chunk 0,
    /// read and advanced for any later chunk.
    #[account(mut)]
    pub index: UncheckedAccount<'info>,
    /// CHECK: checked by hand in the handler; not read for chunk 0.
    /// The previous chunk's cold page, which must be full. For chunk 0 any
    /// account may be passed.
    pub previous_registry_page: UncheckedAccount<'info>,
    /// CHECK: `["registry", config, chunk]`, by its seeds; created by hand in the handler.
    #[account(mut, seeds = [REGISTRY_SEED, config.key().as_ref(), &chunk.to_le_bytes()], bump)]
    pub registry_page: UncheckedAccount<'info>,
    /// CHECK: `["meter", config, chunk]`, by its seeds; created by hand in the handler.
    #[account(mut, seeds = [METER_SEED, config.key().as_ref(), &chunk.to_le_bytes()], bump)]
    pub meter_page: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Register<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [ROOT_SEED], bump = root.load()?.bump)]
    pub root: AccountLoader<'info, RegistryRoot>,
    /// CHECK: a DBC pool of one of our configs (checked by hand).
    pub pool: UncheckedAccount<'info>,
    /// CHECK: `["index", the pool's config]` (checked by hand).
    #[account(mut)]
    pub index: UncheckedAccount<'info>,
    /// CHECK: the current chunk's cold page (checked by hand), grown here.
    #[account(mut)]
    pub registry_page: UncheckedAccount<'info>,
    /// CHECK: the current chunk's meter page (checked by hand), grown here.
    #[account(mut)]
    pub meter_page: UncheckedAccount<'info>,
    /// CHECK: `["entry", pool]`, created here; an existing one is a no-op.
    #[account(mut)]
    pub marker: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// No signer at all: the fee payer is whoever sends the transaction.
#[derive(Accounts)]
pub struct Touch<'info> {
    /// CHECK: a DBC pool of one of our configs (checked by hand).
    pub pool: UncheckedAccount<'info>,
    /// CHECK: `["entry", pool]` (checked by hand).
    pub marker: UncheckedAccount<'info>,
    /// CHECK: the meter page the marker points at (checked by hand).
    #[account(mut)]
    pub meter_page: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct RecordPosition<'info> {
    /// CHECK: a migrated DBC pool of one of our configs (checked by hand).
    pub pool: UncheckedAccount<'info>,
    /// CHECK: `["entry", pool]` (checked by hand).
    pub marker: UncheckedAccount<'info>,
    /// CHECK: the cold page the marker points at (checked by hand).
    #[account(mut)]
    pub registry_page: UncheckedAccount<'info>,
    /// CHECK: a DAMM v2 position of the migrated pool (checked by hand).
    pub position: UncheckedAccount<'info>,
    /// CHECK: checked by hand to be a token account of the claimer.
    /// The token account holding the position's NFT, owned by the money
    /// program's claimer PDA.
    pub position_nft_account: UncheckedAccount<'info>,
}

/// Offset 7500: distinct from the money program's 7000 range and from the
/// DBC/DAMM default of 6000.
#[error_code(offset = 7500)]
pub enum RegistryError {
    #[msg("that config is not one of the two this program lists")]
    UnknownConfig,
    #[msg("the account is not a DBC pool")]
    NotAPool,
    #[msg("the account is not the expected PDA of this program")]
    WrongPda,
    #[msg("the current chunk is full; open the next one first")]
    ChunkFull,
    #[msg("a chunk can only be opened as the one after the current")]
    ChunkNotNext,
    #[msg("the previous chunk is not full yet")]
    ChunkNotFull,
    #[msg("the cold and the hot page of this chunk hold different counts")]
    PagesOutOfStep,
    #[msg("the pool has no marker in this registry")]
    NotRegistered,
    #[msg("the marker points past the page's rows")]
    RowOutOfRange,
    #[msg("the pool has not migrated")]
    NotMigrated,
    #[msg("not a DAMM v2 position of this pool held by the claimer")]
    WrongPosition,
    #[msg("the position holds no more permanently locked liquidity than the row already records")]
    PositionNotBetter,
    #[msg("a migrated pool needs its DAMM v2 pool as the remaining account")]
    DammPoolMissing,
    #[msg("the account is not the DAMM v2 pool this token migrated to")]
    WrongDammPool,
}

// --- Tests --------------------------------------------------------------
//
// Host tests against the real functions: the score arithmetic (`decay`,
// `apply_touch`), the foreign-layout parsers, the PDA derivations and the
// byte layouts the app reads with `dataSlice`.
#[cfg(test)]
mod tests;
