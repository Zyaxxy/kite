import test from "node:test";
import assert from "node:assert/strict";
import {
  backtestGuardedDcaStrategy,
  computePostExDateFlipUtc,
  fetchCoinGeckoRwaTickers,
  fetchCoinGeckoSolanaRwas,
  fetchSolanaPoolOhlcv,
  fetchSolanaTokenPools,
  getMainnetMarkets,
} from "../dist/index.js";

const GOLD_MINT = "5GgRAEmv8ZxF2PR5hY72Qs5x1bnQ6UK2RbTPoqJ3wSwW";
const POOL_ADDR = "49iMatQtoyabsYAQc8GafVq6aeBFVDxSRH44oiatyyw6";

test("fetchCoinGeckoSolanaRwas discovers Solana RWAs across issuers and hydrates prices", async () => {
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/rwas/markets")) {
      return new Response(
        JSON.stringify([
          {
            id: "gold",
            symbol: "xau",
            name: "Gold",
            asset_type: "commodity",
            image: "https://coin-images.coingecko.com/gold.png",
            tokenized_market_data: {
              current_price: 3624.5,
              market_cap: 5_000_000_000,
              total_volume: 500_000_000,
              price_change_percentage_24h: -1.5,
              last_updated: "2026-12-04T10:30:00Z",
            },
          },
        ]),
        { status: 200 },
      );
    }
    if (url.includes("/rwas/issuers/paxos-ecosystem")) {
      return new Response(
        JSON.stringify({
          id: "paxos-ecosystem",
          name: "Paxos Global",
          tokens: [
            {
              id: "pax-gold",
              symbol: "paxg",
              name: "PAX Gold",
              platforms: {
                ethereum: "0x45804880de22913dafe09f4980848ece6ecbaf78",
                solana: GOLD_MINT,
              },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes("/coins/markets")) {
      return new Response(
        JSON.stringify([
          {
            id: "pax-gold",
            current_price: 3628.0,
            market_cap: 1_620_000_000,
            total_volume: 55_000_000,
            price_change_percentage_24h: -1.4,
            image: "https://coin-images.coingecko.com/paxg.png",
            last_updated: "2026-12-04T10:31:00Z",
          },
        ]),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ tokens: [] }), { status: 200 });
  }) as typeof fetch;

  const result = await fetchCoinGeckoSolanaRwas({
    apiKey: "test-key",
    issuers: ["paxos-ecosystem"],
    fetcher,
  });

  assert.equal(result.tokens.length, 1);
  assert.equal(result.tokens[0].solanaMint, GOLD_MINT);
  assert.equal(result.tokens[0].assetType, "commodity");
  assert.equal(result.tokens[0].priceUsd, 3628.0);
});

test("fetchCoinGeckoRwaTickers, fetchSolanaTokenPools, and fetchSolanaPoolOhlcv normalize responses", async () => {
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/rwas/gold/tickers")) {
      return new Response(
        JSON.stringify({
          tickers: [
            {
              base: "PAXG",
              target: "USDT",
              market: { name: "Raydium", identifier: "raydium" },
              last: 3628.5,
              converted_last: { usd: 3628.5 },
              converted_volume: { usd: 1_200_000 },
              bid_ask_spread_percentage: 0.08,
              is_anomaly: false,
              is_stale: false,
              last_traded_at: "2026-12-04T10:30:00Z",
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes(`/tokens/${GOLD_MINT}/pools`)) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: `solana_${POOL_ADDR}`,
              attributes: {
                address: POOL_ADDR,
                name: "PAXG / USDC",
                base_token_price_usd: "3628.5",
                quote_token_price_usd: "1.0",
                reserve_in_usd: "450000",
                volume_usd: { h24: "120000" },
                price_change_percentage: { h24: "-1.2" },
                transactions: { h24: { buys: 40, sells: 35 } },
              },
              relationships: { dex: { data: { id: "raydium" } } },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes(`/pools/${POOL_ADDR}/ohlcv/`)) {
      return new Response(
        JSON.stringify({
          data: {
            attributes: {
              ohlcv_list: [
                [1796378400, 3610, 3640, 3605, 3628.5, 45000],
                [1796374800, 3600, 3620, 3595, 3610, 32000],
              ],
            },
          },
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({}), { status: 404 });
  }) as typeof fetch;

  const tickers = await fetchCoinGeckoRwaTickers("gold", { apiKey: "test", fetcher });
  assert.equal(tickers.length, 1);
  assert.equal(tickers[0].venueName, "Raydium");

  const pools = await fetchSolanaTokenPools(GOLD_MINT, { apiKey: "test", fetcher });
  assert.equal(pools.length, 1);
  assert.equal(pools[0].poolAddress, POOL_ADDR);
  assert.equal(pools[0].reserveUsd, 450000);

  const candles = await fetchSolanaPoolOhlcv(POOL_ADDR, { limit: 2 }, { apiKey: "test", fetcher });
  assert.equal(candles.length, 2);
  assert.ok(candles[0].timestamp < candles[1].timestamp);
});

test("backtestGuardedDcaStrategy skips weekend spikes and 00:30 UTC ex-date flips", () => {
  const day = 86_400;
  const exFlipMs = Date.parse(computePostExDateFlipUtc("2026-11-06"));
  const exFlipSec = Math.floor(exFlipMs / 1000);

  const result = backtestGuardedDcaStrategy({
    usdPerPeriod: 100,
    cadenceDays: 1,
    maxPremiumBps: 300,
    corporateActions: [
      {
        id: "div-test",
        symbol: "AAPL",
        actionType: "dividend",
        exDate: "2026-11-06",
        multiplierFlipAt: new Date(exFlipMs).toISOString(),
        sourceUrl: "https://api.backed.fi",
      },
    ],
    points: [
      {
        timestamp: exFlipSec - day,
        isoDate: new Date((exFlipSec - day) * 1000).toISOString(),
        tokenPriceUsd: 100,
        fairPriceUsd: 100,
      },
      {
        // Inside 00:30 UTC ex-date flip window -> paused
        timestamp: exFlipSec + 10 * 60,
        isoDate: new Date((exFlipSec + 10 * 60) * 1000).toISOString(),
        tokenPriceUsd: 101,
        fairPriceUsd: 100,
      },
      {
        // +6% weekend spike -> deferred
        timestamp: exFlipSec + day + 600,
        isoDate: new Date((exFlipSec + day + 600) * 1000).toISOString(),
        tokenPriceUsd: 106,
        fairPriceUsd: 100,
      },
      {
        // Normal price -> cleared
        timestamp: exFlipSec + 2 * day + 600,
        isoDate: new Date((exFlipSec + 2 * day + 600) * 1000).toISOString(),
        tokenPriceUsd: 100,
        fairPriceUsd: 100,
      },
    ],
  });

  assert.equal(result.periodsEvaluated, 4);
  assert.equal(result.pausedCorporateActionCount, 1);
  assert.equal(result.deferredPriceCapCount, 1);
  assert.equal(result.skippedCount, 2);
  assert.ok(result.guardedAverageCostUsd! < result.naiveAverageCostUsd!);
  assert.ok(result.averageCostImprovementBps! > 0);
});

test("getMainnetMarkets enriches Solana catalog with CoinGecko RWAs when enabled", async () => {
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("xstocks.fi")) return new Response(JSON.stringify({ nodes: [], page: { hasNextPage: false } }));
    if (url.endsWith("/products")) return new Response("");
    if (url.endsWith("/api/metrics")) return new Response(JSON.stringify({ metrics: [] }));
    if (url.includes("api.backpack.exchange")) return new Response(JSON.stringify([]));
    if (url.includes("/rwas/markets")) {
      return new Response(
        JSON.stringify([
          {
            id: "gold",
            symbol: "xau",
            name: "Gold",
            asset_type: "commodity",
            tokenized_market_data: { current_price: 3600 },
          },
        ]),
      );
    }
    if (url.includes("/rwas/issuers/paxos-ecosystem")) {
      return new Response(
        JSON.stringify({
          name: "Paxos Global",
          tokens: [
            { id: "pax-gold", symbol: "paxg", name: "PAX Gold", platforms: { solana: GOLD_MINT } },
          ],
        }),
      );
    }
    if (url.includes("/rwas/issuers/")) {
      return new Response(JSON.stringify({ tokens: [] }));
    }
    if (url.includes("/coins/markets")) {
      return new Response(JSON.stringify([{ id: "pax-gold", current_price: 3618 }]));
    }
    if (url.includes("/tokens/v2/search")) return new Response(JSON.stringify([]));
    if (url.includes("/price/v3")) return new Response(JSON.stringify({}));
    return new Response(JSON.stringify({}));
  }) as typeof fetch;

  const snapshot = await getMainnetMarkets({
    coingeckoApiKey: "test-key",
    includeCoinGeckoRwas: true,
    fetcher,
  });

  const gold = snapshot.assets.find((a) => a.mint === GOLD_MINT);
  assert.ok(gold);
  assert.equal(gold.kind, "commodity");
  assert.equal(gold.issuer, "commodities");
  assert.equal(gold.fairPricePremiumBps, 50); // 3618 vs 3600 = +0.50% = 50 bps
  assert.ok(snapshot.sources.includes("CoinGecko RWA Markets"));
});
