use anchor_lang::prelude::*;
use crate::constants::*;
use crate::error::KiteGuardError;
use crate::state::*;

#[derive(Accounts)]
pub struct ConfigureGuardPolicy<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        seeds = [b"plan_v2", plan.owner.as_ref(), plan.funding_mint.as_ref(), &plan.nonce.to_le_bytes()],
        bump = plan.bump,
        constraint = plan.owner == owner.key() @ KiteGuardError::UnauthorizedGuardKeeper
    )]
    pub plan: Account<'info, Plan>,
    #[account(
        init_if_needed,
        payer = owner,
        space = 8 + GuardPolicy::MAX_SIZE,
        seeds = [GUARD_POLICY_SEED, plan.key().as_ref()],
        bump
    )]
    pub guard_policy: Account<'info, GuardPolicy>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetGuardPaused<'info> {
    pub authority: Signer<'info>,
    #[account(
        seeds = [b"plan_v2", plan.owner.as_ref(), plan.funding_mint.as_ref(), &plan.nonce.to_le_bytes()],
        bump = plan.bump
    )]
    pub plan: Account<'info, Plan>,
    #[account(
        mut,
        seeds = [GUARD_POLICY_SEED, plan.key().as_ref()],
        bump = guard_policy.bump,
        constraint = guard_policy.plan == plan.key() @ KiteGuardError::InvalidDelegation,
        constraint = (authority.key() == guard_policy.owner || authority.key() == guard_policy.keeper) @ KiteGuardError::UnauthorizedGuardKeeper
    )]
    pub guard_policy: Account<'info, GuardPolicy>,
}

#[derive(Accounts)]
pub struct RecordGuardedFill<'info> {
    pub owner: Signer<'info>,
    #[account(
        seeds = [b"plan_v2", plan.owner.as_ref(), plan.funding_mint.as_ref(), &plan.nonce.to_le_bytes()],
        bump = plan.bump,
        constraint = plan.owner == owner.key() @ KiteGuardError::UnauthorizedGuardKeeper
    )]
    pub plan: Account<'info, Plan>,
    #[account(
        mut,
        seeds = [GUARD_POLICY_SEED, plan.key().as_ref()],
        bump = guard_policy.bump,
        constraint = guard_policy.plan == plan.key() @ KiteGuardError::InvalidDelegation
    )]
    pub guard_policy: Account<'info, GuardPolicy>,
}

#[event]
pub struct GuardPolicyConfigured {
    pub plan: Pubkey,
    pub guard_policy: Pubkey,
    pub keeper: Pubkey,
    pub max_premium_bps: u16,
    pub timestamp: i64,
}

#[event]
pub struct GuardPauseUpdated {
    pub plan: Pubkey,
    pub paused: bool,
    pub pause_reason: u8,
    pub authority: Pubkey,
    pub timestamp: i64,
}

#[event]
pub struct GuardedFillRecorded {
    pub plan: Pubkey,
    pub raw_amount: u64,
    pub scaled_amount: u64,
    pub multiplier_e9: u64,
    pub quote_price_micros: u64,
    pub fair_price_micros: u64,
    pub premium_bps: i32,
    pub timestamp: i64,
}

pub fn compute_scaled_amount(raw_amount: u64, multiplier_e9: u64) -> Result<u64> {
    require!(multiplier_e9 > 0, KiteGuardError::InvalidMultiplier);
    let scaled = (raw_amount as u128)
        .checked_mul(multiplier_e9 as u128)
        .ok_or(KiteGuardError::CalculationOverflow)?
        / MULT_SCALE;
    u64::try_from(scaled).map_err(|_| KiteGuardError::CalculationOverflow.into())
}

pub fn verify_multiplier_within_tolerance(reported_e9: u64, onchain_e9: u64) -> Result<()> {
    require!(
        reported_e9 > 0 && onchain_e9 > 0,
        KiteGuardError::InvalidMultiplier
    );
    let diff = reported_e9.abs_diff(onchain_e9) as u128;
    let allowed = (onchain_e9 as u128)
        .checked_mul(MULTIPLIER_TOLERANCE_BPS as u128)
        .ok_or(KiteGuardError::CalculationOverflow)?
        / 10_000;
    require!(diff <= allowed, KiteGuardError::MultiplierMismatch);
    Ok(())
}

pub fn verify_price_within_cap(
    quote_price_micros: u64,
    fair_price_micros: u64,
    max_premium_bps: u16,
) -> Result<i32> {
    require!(
        quote_price_micros > 0 && fair_price_micros > 0,
        KiteGuardError::PriceCapExceeded
    );
    require!(
        max_premium_bps <= MAX_GUARD_PREMIUM_BPS,
        KiteGuardError::InvalidPriceCap
    );
    let max_allowed = (fair_price_micros as u128)
        .checked_mul(10_000u128 + max_premium_bps as u128)
        .ok_or(KiteGuardError::CalculationOverflow)?
        / 10_000u128;
    require!(
        (quote_price_micros as u128) <= max_allowed,
        KiteGuardError::PriceCapExceeded
    );
    let diff = quote_price_micros as i128 - fair_price_micros as i128;
    let bps = diff
        .checked_mul(10_000)
        .ok_or(KiteGuardError::CalculationOverflow)?
        / (fair_price_micros as i128);
    i32::try_from(bps).map_err(|_| KiteGuardError::CalculationOverflow.into())
}

pub fn configure_guard_policy(
    ctx: Context<ConfigureGuardPolicy>,
    max_premium_bps: u16,
    keeper: Pubkey,
) -> Result<()> {
    require!(
        max_premium_bps <= MAX_GUARD_PREMIUM_BPS,
        KiteGuardError::InvalidPriceCap
    );
    let now = Clock::get()?.unix_timestamp;
    let policy = &mut ctx.accounts.guard_policy;
    if policy.version == 0 {
        policy.version = 1;
        policy.plan = ctx.accounts.plan.key();
        policy.owner = ctx.accounts.owner.key();
        policy.paused = false;
        policy.pause_reason = 0;
        policy.last_multiplier_e9 = MULT_SCALE as u64;
        policy.total_fills = 0;
        policy.total_raw_units = 0;
        policy.total_scaled_units = 0;
        policy.bump = ctx.bumps.guard_policy;
    }
    policy.keeper = keeper;
    policy.max_premium_bps = max_premium_bps;
    policy.updated_at = now;
    emit!(GuardPolicyConfigured {
        plan: policy.plan,
        guard_policy: policy.key(),
        keeper,
        max_premium_bps,
        timestamp: now,
    });
    Ok(())
}

pub fn set_guard_paused(
    ctx: Context<SetGuardPaused>,
    paused: bool,
    pause_reason: u8,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let policy = &mut ctx.accounts.guard_policy;
    policy.paused = paused;
    policy.pause_reason = if paused { pause_reason } else { 0 };
    policy.updated_at = now;
    emit!(GuardPauseUpdated {
        plan: policy.plan,
        paused,
        pause_reason: policy.pause_reason,
        authority: ctx.accounts.authority.key(),
        timestamp: now,
    });
    Ok(())
}

pub fn record_guarded_fill(
    ctx: Context<RecordGuardedFill>,
    raw_amount: u64,
    multiplier_e9: u64,
    onchain_multiplier_e9: u64,
    quote_price_micros: u64,
    fair_price_micros: u64,
) -> Result<()> {
    let policy = &mut ctx.accounts.guard_policy;
    require!(!policy.paused, KiteGuardError::GuardPaused);
    verify_multiplier_within_tolerance(multiplier_e9, onchain_multiplier_e9)?;
    let premium_bps = verify_price_within_cap(
        quote_price_micros,
        fair_price_micros,
        policy.max_premium_bps,
    )?;
    let scaled_amount = compute_scaled_amount(raw_amount, onchain_multiplier_e9)?;
    let now = Clock::get()?.unix_timestamp;
    policy.last_fair_price_micros = fair_price_micros;
    policy.last_quote_price_micros = quote_price_micros;
    policy.last_multiplier_e9 = onchain_multiplier_e9;
    policy.total_fills = policy
        .total_fills
        .checked_add(1)
        .ok_or(KiteGuardError::CalculationOverflow)?;
    policy.total_raw_units = policy
        .total_raw_units
        .checked_add(raw_amount)
        .ok_or(KiteGuardError::CalculationOverflow)?;
    policy.total_scaled_units = policy
        .total_scaled_units
        .checked_add(scaled_amount)
        .ok_or(KiteGuardError::CalculationOverflow)?;
    policy.updated_at = now;
    emit!(GuardedFillRecorded {
        plan: policy.plan,
        raw_amount,
        scaled_amount,
        multiplier_e9: onchain_multiplier_e9,
        quote_price_micros,
        fair_price_micros,
        premium_bps,
        timestamp: now,
    });
    Ok(())
}
