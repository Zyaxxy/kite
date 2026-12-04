use anchor_lang::prelude::*;

declare_id!("8Fm9HENPAFnyo6L8cHJFx62HHsZ6ez6CPUDuzgKAzrjs");

pub mod constants;
pub mod error;
pub mod instructions;
pub mod state;
pub mod utils;

#[cfg(test)]
mod tests;

use instructions::*;

#[program]
pub mod kite_guard {
    use super::*;


    pub fn create_plan(ctx: Context<CreatePlan>, data: CreatePlanData) -> Result<()> {
        instructions::create_plan(ctx, data)
    }

    pub fn execute_swap<'info>(
        ctx: Context<'info, ExecuteSwap<'info>>,
        expected_period: u16,
    ) -> Result<()> {
        instructions::execute_swap(ctx, expected_period)
    }

    pub fn close_plan(ctx: Context<ClosePlan>) -> Result<()> {
        instructions::close_plan(ctx)
    }

    pub fn configure_guard_policy(
        ctx: Context<ConfigureGuardPolicy>,
        max_premium_bps: u16,
        keeper: Pubkey,
    ) -> Result<()> {
        instructions::configure_guard_policy(ctx, max_premium_bps, keeper)
    }

    pub fn set_guard_paused(
        ctx: Context<SetGuardPaused>,
        paused: bool,
        pause_reason: u8,
    ) -> Result<()> {
        instructions::set_guard_paused(ctx, paused, pause_reason)
    }

    pub fn record_guarded_fill(
        ctx: Context<RecordGuardedFill>,
        raw_amount: u64,
        multiplier_e9: u64,
        onchain_multiplier_e9: u64,
        quote_price_micros: u64,
        fair_price_micros: u64,
    ) -> Result<()> {
        instructions::record_guarded_fill(
            ctx,
            raw_amount,
            multiplier_e9,
            onchain_multiplier_e9,
            quote_price_micros,
            fair_price_micros,
        )
    }
}
