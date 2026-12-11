import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import {
  DEFAULT_MAX_PREMIUM_BPS,
  evaluateExecutionGuard,
  evaluateFairPriceWaterfall,
  fetchBackedCorporateActions,
  fetchCoinGeckoRwaTickers,
  fetchSolanaPoolOhlcv,
  fetchSolanaTokenPools,
  floatMultiplierToE9,
  type BackedCorporateActionsFeed,
  type CoinGeckoRwaTicker,
  type SolanaOhlcvCandle,
  type SolanaPoolSummary,
} from "@kite/sdk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "public, s-maxage=20, stale-while-revalidate=60" };
  try {
    const mintParam = request.nextUrl.searchParams.get("mint")?.trim() ?? "";
    if (!mintParam) {
      return NextResponse.json({ error: "A Solana token mint is required." }, { status: 400 });
    }
    const mint = new PublicKey(mintParam).toBase58();
    const rwaId = request.nextUrl.searchParams.get("rwaId")?.trim() || null;
    const symbol = request.nextUrl.searchParams.get("symbol")?.trim() || "";
    const quoteRaw = Number(request.nextUrl.searchParams.get("quotePriceUsd"));
    const fairRaw = Number(request.nextUrl.searchParams.get("fairPriceUsd"));
    const capRaw = Number(request.nextUrl.searchParams.get("maxPremiumBps"));
    const maxPremiumBps =
      Number.isSafeInteger(capRaw) && capRaw >= 0 && capRaw <= 5_000
        ? capRaw
        : DEFAULT_MAX_PREMIUM_BPS;

    const cgOpts = {
      apiKey: process.env.COINGECKO_API_KEY,
      baseUrl: process.env.COINGECKO_BASE_URL,
    };

    const [poolsRes, tickersRes, actionsRes] = await Promise.allSettled([
      fetchSolanaTokenPools(mint, cgOpts),
      rwaId
        ? fetchCoinGeckoRwaTickers(rwaId, cgOpts)
        : Promise.resolve([] as CoinGeckoRwaTicker[]),
      symbol
        ? fetchBackedCorporateActions(symbol)
        : Promise.resolve<BackedCorporateActionsFeed>({
            status: "unavailable",
            symbol: "",
            currentMultiplier: null,
            actions: [],
            observedAt: new Date().toISOString(),
          }),
    ]);

    const pools: SolanaPoolSummary[] =
      poolsRes.status === "fulfilled" ? poolsRes.value : [];
    const tickers: CoinGeckoRwaTicker[] =
      tickersRes.status === "fulfilled" ? tickersRes.value : [];
    const corporateActions: BackedCorporateActionsFeed | null =
      actionsRes.status === "fulfilled" ? actionsRes.value : null;

    let candles: SolanaOhlcvCandle[] = [];
    if (pools.length > 0) {
      try {
        candles = await fetchSolanaPoolOhlcv(
          pools[0].poolAddress,
          { timeframe: "hour", aggregate: 1, limit: 72 },
          cgOpts,
        );
      } catch {
        candles = [];
      }
    }

    const poolQuote = pools[0]?.baseTokenPriceUsd ?? null;
    const effectiveQuote =
      Number.isFinite(quoteRaw) && quoteRaw > 0 ? quoteRaw : poolQuote;
    const effectiveFair =
      Number.isFinite(fairRaw) && fairRaw > 0
        ? fairRaw
        : tickers.find((t) => !t.isAnomaly && !t.isStale && t.lastPriceUsd)?.lastPriceUsd ?? null;

    const fairResolution = evaluateFairPriceWaterfall({
      coingecko: effectiveFair
        ? {
            priceUsd: effectiveFair,
            publishTimeSeconds: Math.floor(Date.now() / 1000),
          }
        : null,
    });

    const guard = evaluateExecutionGuard({
      symbol: symbol || mint.slice(0, 6),
      mint,
      quotePriceUsd: effectiveQuote,
      fairPrice: fairResolution,
      maxPremiumBps,
      corporateActions: corporateActions?.actions ?? [],
      reportedMultiplierE9: corporateActions?.currentMultiplier
        ? floatMultiplierToE9(corporateActions.currentMultiplier)
        : null,
    });

    return NextResponse.json(
      {
        mint,
        rwaId,
        pools,
        candles,
        tickers: tickers.slice(0, 12),
        corporateActions,
        guard,
        observedAt: new Date().toISOString(),
      },
      { headers },
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Unable to load Solana RWA pool telemetry.",
      },
      { status: 422, headers: { "Cache-Control": "no-store" } },
    );
  }
}
