/**
 * KiteDCA Execution Guard Engine for Kite
 *
 * Ports KiteDCA's non-generic execution protections into @kite/sdk:
 * 1. Corporate-action ex-date pause around the 00:30 UTC multiplier flip.
 * 2. Weekend / off-hours fair-price premium cap with 80% deferral hysteresis.
 * 3. Token-2022 scaled-ui-amount 1e9 fixed-point accounting and 0.1% tolerance checks.
 *
 * Fail-closed: stale oracle data or missing fair reference pauses execution rather than overpaying.
 */

export const MULT_SCALE_E9 = 1_000_000_000n;
export const MULTIPLIER_TOLERANCE_BPS = 10; // 0.1%
export const DEFAULT_MAX_PREMIUM_BPS = 300; // 3.0%
export const MAX_GUARD_PREMIUM_BPS = 5_000; // 50.0%
export const DEFERRAL_HYSTERESIS_RATIO = 0.8; // Deferred legs hold until premium <= 80% of cap
export const DEFAULT_PYTH_MAX_STALENESS_SECONDS = 900; // 15 minutes
export const DEFAULT_PYTH_MAX_CONFIDENCE_RATIO = 0.01; // 1.0%
export const DEFAULT_EX_DATE_WINDOW_BEFORE_MINUTES = 30;
export const DEFAULT_EX_DATE_WINDOW_AFTER_MINUTES = 90;

export type GuardPauseReasonCode = 0 | 1 | 2 | 3 | 4;

export const GUARD_PAUSE_REASON = {
  NONE: 0,
  CORPORATE_ACTION_WINDOW: 1,
  WEEKEND_PREMIUM_CAP: 2,
  STALE_ORACLE_DATA: 3,
  MANUAL_OWNER_PAUSE: 4,
} as const;

export type DripGuardDecisionStatus =
  | "clear"
  | "paused_corporate_action"
  | "deferred_price_cap"
  | "paused_stale_data"
  | "paused_multiplier_mismatch";

export interface BackedCorporateAction {
  id: string;
  symbol: string;
  actionType: "dividend" | "split" | "other";
  /** ISO date or timestamp for the underlying ex-date. */
  exDate: string;
  /** Timestamp (UTC ISO) when Backed flips the Token-2022 multiplier (typically 00:30 UTC day after ex-date). */
  multiplierFlipAt: string;
  previousMultiplier?: number | null;
  newMultiplier?: number | null;
  sourceUrl: string;
}

export interface BackedCorporateActionsFeed {
  status: "available" | "unavailable";
  symbol: string;
  currentMultiplier: number | null;
  actions: BackedCorporateAction[];
  observedAt: string;
  warning?: string;
}

export interface FairPriceCandidate {
  source: "pyth" | "coingecko" | "kraken" | "yahoo";
  priceUsd: number;
  confidenceUsd?: number | null;
  publishTimeSeconds?: number | null;
}

export interface FairPriceResolution {
  status: "live" | "stale" | "unavailable";
  priceUsd: number | null;
  source: FairPriceCandidate["source"] | null;
  ageSeconds: number | null;
  confidenceRatio: number | null;
  reason: string;
}

export interface DripGuardEvaluationInput {
  symbol: string;
  mint: string;
  quotePriceUsd: number | null;
  fairPrice: FairPriceResolution;
  maxPremiumBps?: number;
  previouslyDeferred?: boolean;
  corporateActions?: readonly BackedCorporateAction[];
  onchainMultiplierE9?: bigint | null;
  reportedMultiplierE9?: bigint | null;
  nowMs?: number;
}

export interface DripGuardEvaluation {
  status: DripGuardDecisionStatus;
  pauseReason: GuardPauseReasonCode;
  allowExecution: boolean;
  symbol: string;
  mint: string;
  quotePriceUsd: number | null;
  fairPriceUsd: number | null;
  fairPriceSource: FairPriceCandidate["source"] | null;
  premiumBps: number | null;
  configuredCapBps: number;
  effectiveCapBps: number;
  previouslyDeferred: boolean;
  activeCorporateAction: BackedCorporateAction | null;
  multiplierE9: string;
  reason: string;
  checkedAt: string;
}

/** Convert a positive decimal multiplier (e.g. 1.0125) to 1e9 fixed-point BigInt. */
export function floatMultiplierToE9(multiplier: number): bigint {
  if (!Number.isFinite(multiplier) || multiplier <= 0) {
    throw new Error("Multiplier must be a positive finite number.");
  }
  const scaled = BigInt(Math.round(multiplier * 1_000_000_000));
  if (scaled <= 0n) {
    throw new Error("Multiplier underflowed 1e9 fixed-point scale.");
  }
  return scaled;
}

/** Format 1e9 fixed-point multiplier as a clean decimal string. */
export function formatMultiplierE9(multiplierE9: bigint): string {
  if (multiplierE9 <= 0n) throw new Error("Multiplier must be positive.");
  const whole = multiplierE9 / MULT_SCALE_E9;
  const frac = (multiplierE9 % MULT_SCALE_E9)
    .toString()
    .padStart(9, "0")
    .replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

/**
 * Compute scaled share base units using Drip's 1e9 fixed-point formula:
 * `scaled = (rawAmount * multiplierE9) / 1_000_000_000`.
 */
export function computeScaledShareAmount(
  rawAmountUnits: bigint,
  multiplierE9: bigint,
): bigint {
  if (rawAmountUnits < 0n) {
    throw new Error("Raw token amount cannot be negative.");
  }
  if (multiplierE9 <= 0n) {
    throw new Error("Token-2022 multiplier must be strictly positive.");
  }
  return (rawAmountUnits * multiplierE9) / MULT_SCALE_E9;
}

/**
 * Verify that an off-chain/feed multiplier matches the on-chain Token-2022
 * scaled-ui-amount extension within 0.1% (10 bps).
 */
export function verifyMultiplierTolerance(
  reportedE9: bigint,
  onchainE9: bigint,
  toleranceBps: number = MULTIPLIER_TOLERANCE_BPS,
): boolean {
  if (reportedE9 <= 0n || onchainE9 <= 0n) return false;
  if (!Number.isSafeInteger(toleranceBps) || toleranceBps < 0 || toleranceBps > 10_000) {
    return false;
  }
  const diff = reportedE9 >= onchainE9 ? reportedE9 - onchainE9 : onchainE9 - reportedE9;
  const allowed = (onchainE9 * BigInt(toleranceBps)) / 10_000n;
  return diff <= allowed;
}

/**
 * Compute the 00:30 UTC post-ex-date multiplier flip timestamp for a given ex-date.
 * E.g. ex-date `2026-11-06` -> flip window centered at `2026-11-07T00:30:00.000Z`.
 */
export function computePostExDateFlipUtc(exDateInput: string | number): string {
  const parsed =
    typeof exDateInput === "number"
      ? new Date(exDateInput * 1000)
      : new Date(exDateInput);
  if (!Number.isFinite(parsed.getTime())) {
    throw new Error("Invalid corporate action ex-date.");
  }
  const nextUtcDay = new Date(
    Date.UTC(
      parsed.getUTCFullYear(),
      parsed.getUTCMonth(),
      parsed.getUTCDate() + 1,
      0,
      30,
      0,
      0,
    ),
  );
  return nextUtcDay.toISOString();
}

/** Check if `nowMs` sits inside a corporate-action 00:30 UTC flip guard window. */
export function isInPostExDateMultiplierWindow(
  action: Pick<BackedCorporateAction, "multiplierFlipAt">,
  nowMs: number = Date.now(),
  beforeMinutes: number = DEFAULT_EX_DATE_WINDOW_BEFORE_MINUTES,
  afterMinutes: number = DEFAULT_EX_DATE_WINDOW_AFTER_MINUTES,
): boolean {
  const flipMs = Date.parse(action.multiplierFlipAt);
  if (!Number.isFinite(flipMs)) return false;
  const startMs = flipMs - Math.max(0, beforeMinutes) * 60_000;
  const endMs = flipMs + Math.max(0, afterMinutes) * 60_000;
  return nowMs >= startMs && nowMs <= endMs;
}

/**
 * Evaluate fair price using Drip's waterfall:
 * Pyth (15m staleness + 1% confidence gate) -> CoinGecko / Kraken -> Yahoo.
 * Fail-closed: if Pyth is present but stale/wide-confidence and no healthy fallback exists,
 * returns `status: "stale"` or `"unavailable"`.
 */
export function evaluateFairPriceWaterfall(params: {
  pyth?: Omit<FairPriceCandidate, "source"> | null;
  kraken?: Omit<FairPriceCandidate, "source"> | null;
  coingecko?: Omit<FairPriceCandidate, "source"> | null;
  yahoo?: Omit<FairPriceCandidate, "source"> | null;
  nowSeconds?: number;
  maxStalenessSeconds?: number;
  maxConfidenceRatio?: number;
}): FairPriceResolution {
  const nowSeconds = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const maxStaleness = params.maxStalenessSeconds ?? DEFAULT_PYTH_MAX_STALENESS_SECONDS;
  const maxConfRatio = params.maxConfidenceRatio ?? DEFAULT_PYTH_MAX_CONFIDENCE_RATIO;

  let pythRejectReason: string | null = null;
  if (params.pyth && Number.isFinite(params.pyth.priceUsd) && params.pyth.priceUsd > 0) {
    const age =
      params.pyth.publishTimeSeconds !== undefined && params.pyth.publishTimeSeconds !== null
        ? Math.max(0, nowSeconds - params.pyth.publishTimeSeconds)
        : null;
    const confRatio =
      params.pyth.confidenceUsd !== undefined && params.pyth.confidenceUsd !== null
        ? params.pyth.confidenceUsd / params.pyth.priceUsd
        : null;
    const stale = age !== null && age > maxStaleness;
    const wideConfidence = confRatio !== null && confRatio > maxConfRatio;
    if (!stale && !wideConfidence) {
      return {
        status: "live",
        priceUsd: params.pyth.priceUsd,
        source: "pyth",
        ageSeconds: age,
        confidenceRatio: confRatio,
        reason: "Pyth reference price passed staleness and confidence gates.",
      };
    }
    pythRejectReason = stale
      ? `Pyth oracle is stale (${age}s > ${maxStaleness}s).`
      : `Pyth confidence band too wide (${((confRatio ?? 0) * 100).toFixed(2)}% > ${(maxConfRatio * 100).toFixed(2)}%).`;
  }

  const fallbacks: FairPriceCandidate[] = [];
  if (params.kraken) fallbacks.push({ ...params.kraken, source: "kraken" });
  if (params.coingecko) fallbacks.push({ ...params.coingecko, source: "coingecko" });
  if (params.yahoo) fallbacks.push({ ...params.yahoo, source: "yahoo" });

  for (const candidate of fallbacks) {
    if (!Number.isFinite(candidate.priceUsd) || candidate.priceUsd <= 0) continue;
    const age =
      candidate.publishTimeSeconds !== undefined && candidate.publishTimeSeconds !== null
        ? Math.max(0, nowSeconds - candidate.publishTimeSeconds)
        : null;
    if (age !== null && age > maxStaleness * 4) {
      continue;
    }
    return {
      status: "live",
      priceUsd: candidate.priceUsd,
      source: candidate.source,
      ageSeconds: age,
      confidenceRatio: null,
      reason: pythRejectReason
        ? `${pythRejectReason} Using ${candidate.source} fallback reference.`
        : `Using ${candidate.source} reference price.`,
    };
  }

  return {
    status: pythRejectReason ? "stale" : "unavailable",
    priceUsd: null,
    source: null,
    ageSeconds: null,
    confidenceRatio: null,
    reason:
      pythRejectReason ??
      "No fresh fair-value reference price is available from Pyth, Kraken, CoinGecko, or Yahoo.",
  };
}

/**
 * Evaluate all KiteDCA execution guards for a trade or recurring installment:
 * 1. Corporate-action 00:30 UTC flip pause.
 * 2. Token-2022 scaled multiplier 0.1% tolerance check.
 * 3. Fail-closed stale/missing fair price or quote check.
 * 4. Quote premium vs. fair price cap (with 80% hysteresis for previously deferred legs).
 */
export function evaluateExecutionGuard(
  input: DripGuardEvaluationInput,
): DripGuardEvaluation {
  const nowMs = input.nowMs ?? Date.now();
  const checkedAt = new Date(nowMs).toISOString();
  const configuredCapBps =
    input.maxPremiumBps !== undefined &&
    Number.isSafeInteger(input.maxPremiumBps) &&
    input.maxPremiumBps >= 0 &&
    input.maxPremiumBps <= MAX_GUARD_PREMIUM_BPS
      ? input.maxPremiumBps
      : DEFAULT_MAX_PREMIUM_BPS;
  const previouslyDeferred = Boolean(input.previouslyDeferred);
  const effectiveCapBps = previouslyDeferred
    ? Math.floor(configuredCapBps * DEFERRAL_HYSTERESIS_RATIO)
    : configuredCapBps;

  const onchainE9 = input.onchainMultiplierE9 ?? MULT_SCALE_E9;
  const reportedE9 = input.reportedMultiplierE9 ?? onchainE9;
  const multiplierE9 = onchainE9.toString();

  const activeCorporateAction =
    input.corporateActions?.find((action) =>
      isInPostExDateMultiplierWindow(action, nowMs),
    ) ?? null;

  if (activeCorporateAction) {
    return {
      status: "paused_corporate_action",
      pauseReason: GUARD_PAUSE_REASON.CORPORATE_ACTION_WINDOW,
      allowExecution: false,
      symbol: input.symbol,
      mint: input.mint,
      quotePriceUsd: input.quotePriceUsd,
      fairPriceUsd: input.fairPrice.priceUsd,
      fairPriceSource: input.fairPrice.source,
      premiumBps: null,
      configuredCapBps,
      effectiveCapBps,
      previouslyDeferred,
      activeCorporateAction,
      multiplierE9,
      reason: `Paused around ${activeCorporateAction.multiplierFlipAt} post-ex-date multiplier flip (${activeCorporateAction.actionType}).`,
      checkedAt,
    };
  }

  if (
    input.onchainMultiplierE9 !== undefined &&
    input.onchainMultiplierE9 !== null &&
    input.reportedMultiplierE9 !== undefined &&
    input.reportedMultiplierE9 !== null &&
    !verifyMultiplierTolerance(reportedE9, onchainE9)
  ) {
    return {
      status: "paused_multiplier_mismatch",
      pauseReason: GUARD_PAUSE_REASON.CORPORATE_ACTION_WINDOW,
      allowExecution: false,
      symbol: input.symbol,
      mint: input.mint,
      quotePriceUsd: input.quotePriceUsd,
      fairPriceUsd: input.fairPrice.priceUsd,
      fairPriceSource: input.fairPrice.source,
      premiumBps: null,
      configuredCapBps,
      effectiveCapBps,
      previouslyDeferred,
      activeCorporateAction: null,
      multiplierE9,
      reason:
        "Reported corporate-action multiplier differs from the on-chain Token-2022 scaled-ui-amount extension by more than 0.1%.",
      checkedAt,
    };
  }

  if (
    input.fairPrice.status !== "live" ||
    input.fairPrice.priceUsd === null ||
    !Number.isFinite(input.fairPrice.priceUsd) ||
    input.fairPrice.priceUsd <= 0 ||
    input.quotePriceUsd === null ||
    !Number.isFinite(input.quotePriceUsd) ||
    input.quotePriceUsd <= 0
  ) {
    return {
      status: "paused_stale_data",
      pauseReason: GUARD_PAUSE_REASON.STALE_ORACLE_DATA,
      allowExecution: false,
      symbol: input.symbol,
      mint: input.mint,
      quotePriceUsd: input.quotePriceUsd,
      fairPriceUsd: input.fairPrice.priceUsd,
      fairPriceSource: input.fairPrice.source,
      premiumBps: null,
      configuredCapBps,
      effectiveCapBps,
      previouslyDeferred,
      activeCorporateAction: null,
      multiplierE9,
      reason:
        input.quotePriceUsd === null || input.quotePriceUsd <= 0
          ? "Live token execution quote is unavailable; fail-closed guard paused execution."
          : input.fairPrice.reason,
      checkedAt,
    };
  }

  const premiumBps = Math.round(
    ((input.quotePriceUsd - input.fairPrice.priceUsd) / input.fairPrice.priceUsd) *
      10_000,
  );

  if (premiumBps > effectiveCapBps) {
    return {
      status: "deferred_price_cap",
      pauseReason: GUARD_PAUSE_REASON.WEEKEND_PREMIUM_CAP,
      allowExecution: false,
      symbol: input.symbol,
      mint: input.mint,
      quotePriceUsd: input.quotePriceUsd,
      fairPriceUsd: input.fairPrice.priceUsd,
      fairPriceSource: input.fairPrice.source,
      premiumBps,
      configuredCapBps,
      effectiveCapBps,
      previouslyDeferred,
      activeCorporateAction: null,
      multiplierE9,
      reason: previouslyDeferred
        ? `Deferred leg held: premium +${(premiumBps / 100).toFixed(2)}% exceeds 80% hysteresis release threshold (+${(effectiveCapBps / 100).toFixed(2)}%).`
        : `Deferred: quote premium +${(premiumBps / 100).toFixed(2)}% exceeds your +${(effectiveCapBps / 100).toFixed(2)}% cap vs ${input.fairPrice.source}.`,
      checkedAt,
    };
  }

  return {
    status: "clear",
    pauseReason: GUARD_PAUSE_REASON.NONE,
    allowExecution: true,
    symbol: input.symbol,
    mint: input.mint,
    quotePriceUsd: input.quotePriceUsd,
    fairPriceUsd: input.fairPrice.priceUsd,
    fairPriceSource: input.fairPrice.source,
    premiumBps,
    configuredCapBps,
    effectiveCapBps,
    previouslyDeferred,
    activeCorporateAction: null,
    multiplierE9,
    reason:
      premiumBps <= 0
        ? `Clear: trading at ${(premiumBps / 100).toFixed(2)}% vs ${input.fairPrice.source} fair reference.`
        : `Clear: +${(premiumBps / 100).toFixed(2)}% premium is within your +${(effectiveCapBps / 100).toFixed(2)}% cap.`,
    checkedAt,
  };
}

/**
 * Fetch and normalize Backed's corporate-action / multiplier feed (`api.backed.fi`).
 * Fails safely to `status: "unavailable"` so callers can surface warnings or fail closed.
 */
export async function fetchBackedCorporateActions(
  symbol: string,
  options: {
    fetcher?: typeof fetch;
    signal?: AbortSignal;
    baseUrl?: string;
  } = {},
): Promise<BackedCorporateActionsFeed> {
  const fetcher = options.fetcher ?? fetch;
  const observedAt = new Date().toISOString();
  const normalizedSymbol = symbol.trim().replace(/x$/i, "").toUpperCase();
  const baseUrl = (options.baseUrl ?? "https://api.backed.fi").replace(/\/+$/, "");

  try {
    const response = await fetcher(
      `${baseUrl}/v1/corporate-actions?symbol=${encodeURIComponent(normalizedSymbol)}`,
      {
        headers: { Accept: "application/json" },
        signal: options.signal ?? AbortSignal.timeout(6_000),
      },
    );
    if (!response.ok) {
      return {
        status: "unavailable",
        symbol: normalizedSymbol,
        currentMultiplier: null,
        actions: [],
        observedAt,
        warning: `Backed corporate-action feed returned HTTP ${response.status}.`,
      };
    }
    const payload = (await response.json()) as unknown;
    const row =
      payload && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : {};
    const rawList = Array.isArray(payload)
      ? payload
      : Array.isArray(row.corporateActions)
        ? row.corporateActions
        : Array.isArray(row.actions)
          ? row.actions
          : Array.isArray(row.data)
            ? row.data
            : [];

    const currentMultiplier =
      typeof row.multiplier === "number" && Number.isFinite(row.multiplier) && row.multiplier > 0
        ? row.multiplier
        : typeof row.currentMultiplier === "number" &&
            Number.isFinite(row.currentMultiplier) &&
            row.currentMultiplier > 0
          ? row.currentMultiplier
          : null;

    const actions: BackedCorporateAction[] = rawList.flatMap((item, index) => {
      if (!item || typeof item !== "object") return [];
      const entry = item as Record<string, unknown>;
      const exDateRaw =
        typeof entry.exDate === "string"
          ? entry.exDate
          : typeof entry.ex_date === "string"
            ? entry.ex_date
            : typeof entry.date === "string"
              ? entry.date
              : null;
      if (!exDateRaw || !Number.isFinite(Date.parse(exDateRaw))) return [];
      const rawType = String(entry.type ?? entry.actionType ?? "").toLowerCase();
      const actionType: BackedCorporateAction["actionType"] = rawType.includes("div")
        ? "dividend"
        : rawType.includes("split")
          ? "split"
          : "other";
      const explicitFlip =
        typeof entry.multiplierFlipAt === "string" &&
        Number.isFinite(Date.parse(entry.multiplierFlipAt))
          ? entry.multiplierFlipAt
          : computePostExDateFlipUtc(exDateRaw);
      return [
        {
          id: typeof entry.id === "string" ? entry.id : `${normalizedSymbol}-${exDateRaw}-${index}`,
          symbol: normalizedSymbol,
          actionType,
          exDate: exDateRaw,
          multiplierFlipAt: explicitFlip,
          previousMultiplier:
            typeof entry.previousMultiplier === "number" ? entry.previousMultiplier : null,
          newMultiplier:
            typeof entry.newMultiplier === "number"
              ? entry.newMultiplier
              : typeof entry.multiplier === "number"
                ? entry.multiplier
                : null,
          sourceUrl: `${baseUrl}/v1/corporate-actions?symbol=${encodeURIComponent(normalizedSymbol)}`,
        },
      ];
    });

    return {
      status: "available",
      symbol: normalizedSymbol,
      currentMultiplier,
      actions,
      observedAt,
    };
  } catch {
    return {
      status: "unavailable",
      symbol: normalizedSymbol,
      currentMultiplier: null,
      actions: [],
      observedAt,
      warning: "Backed corporate-action feed could not be reached.",
    };
  }
}
