"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart2,
  CheckCircle2,
  PauseCircle,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type {
  BackedCorporateActionsFeed,
  CoinGeckoRwaTicker,
  DripGuardEvaluation,
  GuardedDcaBacktestResult,
  MarketAsset,
  SolanaOhlcvCandle,
  SolanaPoolSummary,
} from "@kite/sdk";
import { compactMoney, money } from "./MarketUI";

interface RwaPoolsPayload {
  mint: string;
  rwaId: string | null;
  pools: SolanaPoolSummary[];
  candles: SolanaOhlcvCandle[];
  tickers: CoinGeckoRwaTicker[];
  corporateActions: BackedCorporateActionsFeed | null;
  guard: DripGuardEvaluation;
  observedAt: string;
  error?: string;
}

interface BacktestResponse extends GuardedDcaBacktestResult {
  dataSource: string;
  poolAddress: string | null;
  rwaId: string | null;
  corporateActionsStatus: string;
  error?: string;
}

function PoolSparkline({ candles }: { candles: SolanaOhlcvCandle[] }) {
  const path = useMemo(() => {
    if (candles.length < 2) return null;
    const width = 520;
    const height = 110;
    const pad = 8;
    const closes = candles.map((c) => c.close);
    const min = Math.min(...closes);
    const max = Math.max(...closes);
    const span = max - min || 1;
    const points = closes.map((value, index) => {
      const x =
        pad + (index / Math.max(1, closes.length - 1)) * (width - pad * 2);
      const y = height - pad - ((value - min) / span) * (height - pad * 2);
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return {
      d: points.join(" "),
      min,
      max,
      first: closes[0],
      last: closes[closes.length - 1],
    };
  }, [candles]);

  if (!path) return null;
  const up = path.last >= path.first;
  return (
    <div style={{ marginTop: 14 }}>
      <div
        className="flex-between"
        style={{ fontSize: 11, marginBottom: 6 }}
      >
        <span className="muted">
          Solana DEX pool price (72h hourly OHLCV)
        </span>
        <span style={{ fontVariantNumeric: "tabular-nums" }}>
          Range {money(path.min)} – {money(path.max)}
        </span>
      </div>
      <svg
        viewBox="0 0 520 110"
        role="img"
        aria-label="Solana DEX pool hourly price chart"
        style={{
          width: "100%",
          height: 110,
          display: "block",
          borderRadius: 10,
          background: "rgba(255,255,255,0.03)",
          border: "1px solid var(--line)",
        }}
      >
        <path
          d={path.d}
          fill="none"
          stroke={up ? "var(--up)" : "var(--down)"}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

export function RwaInsightsPanel({
  asset,
  embedded = false,
}: {
  asset: MarketAsset;
  embedded?: boolean;
}) {
  const [maxPremiumBps, setMaxPremiumBps] = useState<number>(300);
  const [data, setData] = useState<RwaPoolsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [backtest, setBacktest] = useState<BacktestResponse | null>(null);
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [backtestError, setBacktestError] = useState<string | null>(null);
  const [cadenceDays, setCadenceDays] = useState<number>(7);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      mint: asset.mint,
      symbol: asset.symbol,
      maxPremiumBps: String(maxPremiumBps),
    });
    if (asset.coingeckoRwaId) params.set("rwaId", asset.coingeckoRwaId);
    if (asset.priceUsd != null) params.set("quotePriceUsd", String(asset.priceUsd));
    if (asset.underlyingPriceUsd != null) {
      params.set("fairPriceUsd", String(asset.underlyingPriceUsd));
    }

    fetch(`/api/rwa/pools?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        const json = (await res.json()) as RwaPoolsPayload;
        if (!res.ok) throw new Error(json.error || "Unable to load RWA pools.");
        setData(json);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Pool telemetry unavailable.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [
    asset.mint,
    asset.symbol,
    asset.coingeckoRwaId,
    asset.priceUsd,
    asset.underlyingPriceUsd,
    maxPremiumBps,
  ]);

  const runBacktest = async () => {
    setBacktestLoading(true);
    setBacktestError(null);
    try {
      const response = await fetch("/api/rwa/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mint: asset.mint,
          rwaId: asset.coingeckoRwaId ?? undefined,
          poolAddress: data?.pools[0]?.poolAddress,
          symbol: asset.symbol,
          usdPerPeriod: 50,
          cadenceDays,
          maxPremiumBps,
          days: 30,
        }),
      });
      const json = (await response.json()) as BacktestResponse;
      if (!response.ok) {
        throw new Error(json.error || "Backtest unavailable for this asset.");
      }
      setBacktest(json);
    } catch (err) {
      setBacktestError(
        err instanceof Error ? err.message : "Unable to run guarded DCA backtest.",
      );
    } finally {
      setBacktestLoading(false);
    }
  };

  const guard = data?.guard;
  const guardBadgeClass =
    guard?.status === "clear"
      ? "badge lime"
      : guard?.status === "deferred_price_cap"
        ? "badge"
        : "badge";

  const Wrapper = embedded ? "div" : "section";
  return (
    <Wrapper
      className={embedded ? "research-section" : "panel panel-pad"}
      style={embedded ? undefined : { marginTop: 18 }}
    >
      <div className="flex-between" style={{ gap: 12, flexWrap: "wrap" }}>
        <div>
          <h3 style={{ marginTop: 0 }}>
            On-chain liquidity, spread &amp; execution guard
          </h3>
        </div>
        <div
          className="filter-tabs"
          role="group"
          aria-label="Maximum fair-price premium cap"
          style={{ margin: 0 }}
        >
          {[100, 300, 500].map((bps) => (
            <button
              key={bps}
              type="button"
              className={maxPremiumBps === bps ? "active" : ""}
              aria-pressed={maxPremiumBps === bps}
              onClick={() => setMaxPremiumBps(bps)}
            >
              {(bps / 100).toFixed(0)}% cap
            </button>
          ))}
        </div>
      </div>

      {loading && (
        <div className="notice" style={{ marginTop: 14 }} role="status">
          <RefreshCw size={14} /> Loading CoinGecko Solana pool depth and Drip
          guard checks…
        </div>
      )}

      {error && (
        <div className="notice error" style={{ marginTop: 14 }}>
          <AlertTriangle size={14} /> {error}
        </div>
      )}

      {guard && (
        <div
          style={{
            marginTop: 14,
            padding: 14,
            borderRadius: 12,
            border: "1px solid var(--line)",
            background: "rgba(255,255,255,0.02)",
          }}
        >
          <div className="flex-between" style={{ gap: 10, flexWrap: "wrap" }}>
            <div className="flex-start" style={{ gap: 8 }}>
              {guard.allowExecution ? (
                <CheckCircle2 size={16} className="up" />
              ) : guard.status === "deferred_price_cap" ? (
                <AlertTriangle size={16} />
              ) : (
                <PauseCircle size={16} />
              )}
              <strong style={{ fontSize: 13 }}>
                KiteDCA &amp; Spot Pre-Flight Guard
              </strong>
            </div>
            <span className={guardBadgeClass}>
              {guard.status === "clear"
                ? "CLEAR TO EXECUTE"
                : guard.status === "deferred_price_cap"
                  ? "DEFERRED · CAP EXCEEDED"
                  : guard.status === "paused_corporate_action"
                    ? "PAUSED · 00:30 UTC EX-DATE"
                    : "PAUSED · FAIL-CLOSED"}
            </span>
          </div>
          <p className="muted" style={{ fontSize: 12, marginTop: 8, lineHeight: 1.5 }}>
            {guard.reason}
          </p>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
              gap: 10,
              marginTop: 12,
              fontSize: 12,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <div>
              <small className="muted">Token quote</small>
              <div>
                <strong>{guard.quotePriceUsd ? money(guard.quotePriceUsd) : "—"}</strong>
              </div>
            </div>
            <div>
              <small className="muted">
                Fair ref ({guard.fairPriceSource ?? "unavailable"})
              </small>
              <div>
                <strong>{guard.fairPriceUsd ? money(guard.fairPriceUsd) : "—"}</strong>
              </div>
            </div>
            <div>
              <small className="muted">Premium vs fair</small>
              <div>
                <strong>
                  {guard.premiumBps !== null
                    ? `${guard.premiumBps >= 0 ? "+" : ""}${(guard.premiumBps / 100).toFixed(2)}%`
                    : "—"}
                </strong>
              </div>
            </div>
            <div>
              <small className="muted">Token-2022 multiplier</small>
              <div>
                <strong>
                  {(Number(guard.multiplierE9) / 1e9).toFixed(4)}x
                </strong>
              </div>
            </div>
          </div>
        </div>
      )}

      {data && data.pools.length > 0 && (
        <>
          <PoolSparkline candles={data.candles} />
          <div style={{ marginTop: 16 }}>
            <div className="flex-between" style={{ marginBottom: 8 }}>
              <strong style={{ fontSize: 13 }}>
                Top Solana DEX pools (CoinGecko Onchain)
              </strong>
              <span className="muted" style={{ fontSize: 11 }}>
                {data.pools.length} pool{data.pools.length === 1 ? "" : "s"}
              </span>
            </div>
            <div style={{ display: "grid", gap: 8 }}>
              {data.pools.slice(0, 3).map((pool) => (
                <div
                  key={pool.poolAddress}
                  className="flex-between"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid var(--line)",
                    fontSize: 12,
                    fontVariantNumeric: "tabular-nums",
                    gap: 12,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <strong>{pool.pairName}</strong>
                    <span className="muted" style={{ marginLeft: 8 }}>
                      {pool.dexName}
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                    <span>
                      TVL <strong>{compactMoney(pool.reserveUsd)}</strong>
                    </span>
                    <span>
                      24h Vol <strong>{compactMoney(pool.volume24hUsd)}</strong>
                    </span>
                    <span>
                      Price <strong>{money(pool.baseTokenPriceUsd)}</strong>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {data && data.tickers.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <strong style={{ fontSize: 13 }}>
            Cross-venue RWA tickers (CoinGecko)
          </strong>
          <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
            {data.tickers.slice(0, 4).map((ticker, idx) => (
              <div
                key={`${ticker.venueId}-${ticker.base}-${ticker.target}-${idx}`}
                className="flex-between"
                style={{
                  fontSize: 12,
                  padding: "6px 0",
                  borderBottom: "1px solid var(--line)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <span>
                  {ticker.venueName} · {ticker.base}/{ticker.target}
                </span>
                <span>
                  {money(ticker.lastPriceUsd)}{" "}
                  <small className="muted">
                    ({compactMoney(ticker.volume24hUsd)} vol)
                  </small>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="divider" />
      <div className="flex-between" style={{ gap: 12, flexWrap: "wrap" }}>
        <div>
          <strong style={{ fontSize: 13 }}>
            30-Day Naive vs. Drip-Guarded DCA Backtest
          </strong>
          <p className="muted" style={{ fontSize: 11, marginTop: 2 }}>
            Tests CoinGecko historical candles against your{" "}
            {(maxPremiumBps / 100).toFixed(0)}% premium cap &amp; 00:30 UTC
            ex-date pauses.
          </p>
        </div>
        <div className="flex-start" style={{ gap: 8 }}>
          <button
            type="button"
            className="btn small secondary"
            onClick={() => setCadenceDays((d) => (d === 7 ? 1 : 7))}
          >
            <Activity size={13} /> {cadenceDays === 1 ? "Daily" : "Weekly"}
          </button>
          <button
            type="button"
            className="btn small"
            disabled={backtestLoading}
            onClick={() => void runBacktest()}
          >
            <BarChart2 size={13} />
            {backtestLoading ? "Backtesting…" : "Run Backtest"}
          </button>
        </div>
      </div>

      {backtestError && (
        <div className="notice error" style={{ marginTop: 12 }}>
          {backtestError}
        </div>
      )}

      {backtest && (
        <div
          style={{
            marginTop: 12,
            padding: 12,
            borderRadius: 10,
            border: "1px solid var(--line)",
            fontSize: 12,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))",
              gap: 10,
            }}
          >
            <div>
              <small className="muted">Evaluated legs</small>
              <div>
                <strong>{backtest.periodsEvaluated}</strong>
              </div>
            </div>
            <div>
              <small className="muted">Guarded skips</small>
              <div>
                <strong>
                  {backtest.skippedCount} ({backtest.deferredPriceCapCount} cap,{" "}
                  {backtest.pausedCorporateActionCount} ex-date)
                </strong>
              </div>
            </div>
            <div>
              <small className="muted">Naive avg cost</small>
              <div>
                <strong>{money(backtest.naiveAverageCostUsd)}</strong>
              </div>
            </div>
            <div>
              <small className="muted">Guarded avg cost</small>
              <div>
                <strong>{money(backtest.guardedAverageCostUsd)}</strong>
              </div>
            </div>
          </div>
          <div className="flex-start muted" style={{ fontSize: 11, marginTop: 8, gap: 6 }}>
            <ShieldCheck size={13} />
            <span>
              Source: {backtest.dataSource} · Cost basis delta:{" "}
              {backtest.averageCostImprovementBps !== null
                ? `${backtest.averageCostImprovementBps >= 0 ? "+" : ""}${(backtest.averageCostImprovementBps / 100).toFixed(2)}%`
                : "—"}
            </span>
          </div>
        </div>
      )}
    </Wrapper>
  );
}
