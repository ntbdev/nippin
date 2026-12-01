//! The hostile wrapper: CPIs the money program's `reward_trade` N times. Instruction data:
//! `[..., n: u8]` — `n` is the LAST byte, so the harness can put anything in front of it;
//! it puts the money program's own `reward_trade` discriminator there (`[disc(8), n]`): a
//! top-level instruction that LOOKS like a reward by its data and is told apart only by its
//! program id — the shape that pins the program-id half of `is_top_level_reward` on the
//! chain. A bare `[n]` works too. Accounts: `[burn_program, <reward_trade's accounts in the
//! IDL's order>]`; the flags are re-derived from the account infos the transaction gave us,
//! so the wrapper forwards exactly what the caller passed.
use solana_program::{
    account_info::AccountInfo, entrypoint, entrypoint::ProgramResult,
    instruction::{AccountMeta, Instruction}, program::invoke, pubkey::Pubkey,
};

/// sha256("global:reward_trade")[..8]
const REWARD_DISC: [u8; 8] = [84, 114, 23, 251, 223, 249, 110, 43];

entrypoint!(process);
fn process(_program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let n = *data.last().unwrap_or(&1) as usize;   // the LAST byte: the discriminator may sit in front
    let burn_program = &accounts[0];
    let reward_accounts = &accounts[1..];
    let metas: Vec<AccountMeta> = reward_accounts
        .iter()
        .map(|a| AccountMeta { pubkey: *a.key, is_signer: a.is_signer, is_writable: a.is_writable })
        .collect();
    let ix = Instruction { program_id: *burn_program.key, accounts: metas, data: REWARD_DISC.to_vec() };
    let mut infos: Vec<AccountInfo> = reward_accounts.to_vec();
    infos.push(burn_program.clone());
    for _ in 0..n {
        invoke(&ix, &infos)?;
    }
    Ok(())
}
