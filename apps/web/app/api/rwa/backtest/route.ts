import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import {
  backtestGuardedDcaStrategy,
  DEFAULT_MAX_PREMIUM_BPS,
  fetchBackedCorporateActions,
  fetchCoinGeckoRwaChart,
  fetchSolanaPoolOhlcv,
  fetchSolanaTokenPools,
} from "@kite/sdk";
import { readLimitedJson } from "../../../../lib/server/request-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  try {
    const raw = await readLimitedJson(request, 4_096);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("A JSON backtest request body is required.");
    }
    const body = raw as Record<string, unknown>;
    const mintParam = typeof body.mint === "string" ? body.mint.trim() : "";
    const mint = mintParam ? new PublicKey(mintParam).toBase58() : null;
    const rwaId = typeof body.rwaId === "string" ? body.rwaId.trim() : null;
    const poolParam =
      typeof body.poolAddress === "string" ? body.poolAddress.trim() : "";
    const poolAddress = poolParam ? new PublicKey(poolParam).toBase58() : null;
    const symbol = typeof body.symbol === "string" ? body.symbol.trim() : "";

    const usdPerPeriod =
      typeof body.usdPerPeriod === "number" &&
      Number.isFinite(body.usdPerPeriod) &&
      body.usdPerPeriod > 0
        ? body.usdPerPeriod
        : 50;
    const cadenceDays =
      typeof body.cadenceDays === "number" &&
      Number.isSafeInteger(body.cadenceDays) &&
      body.cadenceDays >= 1 &&
      body.cadenceDays <= 30
        ? body.cadenceDays
        : 7;
    const maxPremiumBps =
      typeof body.maxPremiumBps === "number" &&
      Number.isSafeInteger(body.maxPremiumBps) &&
      body.maxPremiumBps >= 0 &&
      body.maxPremiumBps <= 5_000
        ? body.maxPremiumBps
        : DEFAULT_MAX_PREMIUM_BPS;
    const days =
      typeof body.days === "number" &&
      Number.isSafeInteger(body.days) &&
      body.days >= 7 &&
      body.days <= 365
        ? body.days
        : 30;

    const cgOpts = {
      apiKey: process.env.COINGECKO_API_KEY,
      baseUrl: process.env.COINGECKO_BASE_URL,
    };

    let points: Array<{
      timestamp: number;
      isoDate: string;
      tokenPriceUsd: number;
      fairPriceUsd?: number | null;
    }> = [];
    let dataSource = "unavailable";

    let targetPool = poolAddress;
    if (!targetPool && mint) {
      const pools = await fetchSolanaTokenPools(mint, cgOpts).catch(() => []);
      targetPool = pools[0]?.poolAddress ?? null;
    }

    if (targetPool) {
      const candles = await fetchSolanaPoolOhlcv(
        targetPool,
        { timeframe: "day", aggregate: 1, limit: days },
        cgOpts,
      ).catch(() => []);
      if (candles.length >= 2) {
        points = candles.map((c) => ({
          timestamp: c.timestamp,
          isoDate: c.isoDate,
          tokenPriceUsd: c.close,
        }));
        dataSource = "geckoterminal-solana-pool-ohlcv";
      }
    }

    if (points.length < 2 && rwaId) {
      const chart = await fetchCoinGeckoRwaChart(rwaId, days, cgOpts).catch(
        () => [],
      );
      if (chart.length >= 2) {
        points = chart.map((c) => ({
          timestamp: c.timestamp,
          isoDate: c.isoDate,
          tokenPriceUsd: c.priceUsd,
        }));
        dataSource = "coingecko-rwa-market-chart";
      }
    }

    if (points.length < 2) {
      return NextResponse.json(
        {
          error:
            "Insufficient historical CoinGecko RWA or Solana pool OHLCV data to backtest this asset.",
        },
        { status: 422, headers: { "Cache-Control": "no-store" } },
      );
    }

    const actionsFeed = symbol
      ? await fetchBackedCorporateActions(symbol).catch(() => null)
      : null;

    const result = backtestGuardedDcaStrategy({
      points,
      usdPerPeriod,
      cadenceDays,
      maxPremiumBps,
      corporateActions: actionsFeed?.actions ?? [],
    });

    return NextResponse.json(
      {
        dataSource,
        poolAddress: targetPool,
        rwaId,
        corporateActionsStatus: actionsFeed?.status ?? "unavailable",
        ...result,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to run guarded DCA backtest.",
      },
      { status: 422, headers: { "Cache-Control": "no-store" } },
    );
  }
}
