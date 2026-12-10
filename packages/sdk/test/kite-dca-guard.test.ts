import test from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import {
  computePostExDateFlipUtc,
  computeScaledShareAmount,
  evaluateExecutionGuard,
  evaluateFairPriceWaterfall,
  fetchBackedCorporateActions,
  floatMultiplierToE9,
  formatMultiplierE9,
  MULT_SCALE_E9,
  verifyMultiplierTolerance,
  findGuardPolicyPda,
  buildConfigureGuardPolicyInstruction,
  buildSetGuardPausedInstruction,
  buildRecordGuardedFillInstruction,
  decodeGuardPolicy,
} from "../dist/index.js";

test("KiteDCA guard computes 1e9 scaled share amounts and 0.1% multiplier tolerance", () => {
  const multiplierE9 = floatMultiplierToE9(1.0125);
  assert.equal(multiplierE9, 1_012_500_000n);
  assert.equal(formatMultiplierE9(multiplierE9), "1.0125");
  const raw = 100_000_000n;
  assert.equal(computeScaledShareAmount(raw, multiplierE9), 101_250_000n);

  assert.equal(verifyMultiplierTolerance(1_000_000_000n, 1_000_000_000n), true);
  assert.equal(verifyMultiplierTolerance(1_001_000_000n, 1_000_000_000n), true);
  assert.equal(verifyMultiplierTolerance(1_002_000_000n, 1_000_000_000n), false);
});

test("KiteDCA guard pauses around the 00:30 UTC post-ex-date multiplier flip", () => {
  const flipIso = computePostExDateFlipUtc("2026-11-06");
  assert.equal(flipIso, "2026-11-07T00:30:00.000Z");

  const fairPrice = evaluateFairPriceWaterfall({
    pyth: {
      priceUsd: 220,
      confidenceUsd: 0.2,
      publishTimeSeconds: 1_794_000_000,
    },
    nowSeconds: 1_794_000_060,
  });
  assert.equal(fairPrice.status, "live");
  assert.equal(fairPrice.source, "pyth");

  const paused = evaluateExecutionGuard({
    symbol: "AAPLx",
    mint: "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
    quotePriceUsd: 221,
    fairPrice,
    maxPremiumBps: 300,
    corporateActions: [
      {
        id: "div-1",
        symbol: "AAPL",
        actionType: "dividend",
        exDate: "2026-11-06",
        multiplierFlipAt: flipIso,
        sourceUrl: "https://api.backed.fi",
      },
    ],
    nowMs: Date.parse("2026-11-07T00:45:00.000Z"),
  });
  assert.equal(paused.allowExecution, false);
  assert.equal(paused.status, "paused_corporate_action");
});

test("KiteDCA guard defers weekend spikes and enforces 80% hysteresis on recovery", () => {
  const nowSec = 1_794_000_000;
  const fairPrice = evaluateFairPriceWaterfall({
    pyth: { priceUsd: 100, confidenceUsd: 0.1, publishTimeSeconds: nowSec - 60 },
    nowSeconds: nowSec,
  });

  // +4.0% exceeds 3.0% (300 bps) cap -> deferred
  const spiked = evaluateExecutionGuard({
    symbol: "SPACEX",
    mint: "PreweJYECteGbWhko9fQ6jK86P3r5p7H9kZ8b7E2abc",
    quotePriceUsd: 104,
    fairPrice,
    maxPremiumBps: 300,
    nowMs: nowSec * 1000,
  });
  assert.equal(spiked.allowExecution, false);
  assert.equal(spiked.status, "deferred_price_cap");
  assert.equal(spiked.premiumBps, 400);

  // +2.7% is <= 3.0% normally, but previouslyDeferred holds until <= 2.4% (80% of 300 bps)
  const held = evaluateExecutionGuard({
    symbol: "SPACEX",
    mint: "PreweJYECteGbWhko9fQ6jK86P3r5p7H9kZ8b7E2abc",
    quotePriceUsd: 102.7,
    fairPrice,
    maxPremiumBps: 300,
    previouslyDeferred: true,
    nowMs: nowSec * 1000,
  });
  assert.equal(held.allowExecution, false);
  assert.equal(held.effectiveCapBps, 240);

  // +2.0% <= 2.4% clears deferral
  const cleared = evaluateExecutionGuard({
    symbol: "SPACEX",
    mint: "PreweJYECteGbWhko9fQ6jK86P3r5p7H9kZ8b7E2abc",
    quotePriceUsd: 102.0,
    fairPrice,
    maxPremiumBps: 300,
    previouslyDeferred: true,
    nowMs: nowSec * 1000,
  });
  assert.equal(cleared.allowExecution, true);
  assert.equal(cleared.status, "clear");
});

test("Kite DCA guard fails closed on stale Pyth with no fallback", () => {
  const stale = evaluateFairPriceWaterfall({
    pyth: {
      priceUsd: 150,
      confidenceUsd: 0.1,
      publishTimeSeconds: 1_000,
    },
    nowSeconds: 3_000,
  });
  assert.equal(stale.status, "stale");
  const decision = evaluateExecutionGuard({
    symbol: "NVDAx",
    mint: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
    quotePriceUsd: 150,
    fairPrice: stale,
  });
  assert.equal(decision.allowExecution, false);
  assert.equal(decision.status, "paused_stale_data");
});

test("fetchBackedCorporateActions normalizes ex-date flip timestamps", async () => {
  const feed = await fetchBackedCorporateActions("AAPLx", {
    fetcher: (async () =>
      new Response(
        JSON.stringify({
          multiplier: 1.0125,
          corporateActions: [
            { id: "aapl-div", type: "dividend", exDate: "2026-11-06", newMultiplier: 1.0125 },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  });
  assert.equal(feed.status, "available");
  assert.equal(feed.symbol, "AAPL");
  assert.equal(feed.currentMultiplier, 1.0125);
  assert.equal(feed.actions[0].multiplierFlipAt, "2026-11-07T00:30:00.000Z");
});

test("GuardPolicy PDA instructions and decoder match Rust layout", () => {
  const owner = Keypair.generate().publicKey;
  const plan = Keypair.generate().publicKey;
  const keeper = Keypair.generate().publicKey;
  const [policyPda, bump] = findGuardPolicyPda(plan);

  const cfgIx = buildConfigureGuardPolicyInstruction({
    owner: owner.toBase58(),
    plan: plan.toBase58(),
    keeper: keeper.toBase58(),
    maxPremiumBps: 300,
  });
  assert.equal(cfgIx.keys[2].pubkey.toBase58(), policyPda.toBase58());

  const pauseIx = buildSetGuardPausedInstruction({
    authority: keeper.toBase58(),
    plan: plan.toBase58(),
    paused: true,
    pauseReason: 1,
  });
  assert.equal(pauseIx.data[8], 1);
  assert.equal(pauseIx.data[9], 1);

  const fillIx = buildRecordGuardedFillInstruction({
    owner: owner.toBase58(),
    plan: plan.toBase58(),
    rawAmount: 100_000_000n,
    multiplierE9: MULT_SCALE_E9,
    onchainMultiplierE9: MULT_SCALE_E9,
    quotePriceMicros: 202_000_000n,
    fairPriceMicros: 200_000_000n,
  });
  assert.equal(fillIx.data.length, 8 + 8 * 5);

  const buf = Buffer.alloc(172);
  Buffer.from([107, 191, 180, 105, 73, 62, 255, 192]).copy(buf, 0);
  buf[8] = 1;
  plan.toBuffer().copy(buf, 9);
  owner.toBuffer().copy(buf, 41);
  keeper.toBuffer().copy(buf, 73);
  buf[105] = 0;
  buf[106] = 0;
  buf.writeUInt16LE(300, 107);
  buf.writeBigUInt64LE(200_000_000n, 109);
  buf.writeBigUInt64LE(202_000_000n, 117);
  buf.writeBigUInt64LE(MULT_SCALE_E9, 125);
  buf.writeBigUInt64LE(1n, 133);
  buf.writeBigUInt64LE(100_000_000n, 141);
  buf.writeBigUInt64LE(100_000_000n, 149);
  buf.writeBigInt64LE(1_794_000_000n, 157);
  buf[165] = bump;

  const decoded = decodeGuardPolicy(buf, policyPda.toBase58());
  assert.equal(decoded.plan, plan.toBase58());
  assert.equal(decoded.maxPremiumBps, 300);
  assert.equal(decoded.totalRawUnits, 100_000_000n);
});
