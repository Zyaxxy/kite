import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

const GOLD_MINT = "5GgRAEmv8ZxF2PR5hY72Qs5x1bnQ6UK2RbTPoqJ3wSwW";
const POOL_ADDR = "49iMatQtoyabsYAQc8GafVq6aeBFVDxSRH44oiatyyw6";

test("GET /api/rwa/pools validates mint and returns CoinGecko pools + KiteDCA guard decision", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes(`/tokens/${GOLD_MINT}/pools`)) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: `solana_${POOL_ADDR}`,
              attributes: {
                address: POOL_ADDR,
                name: "PAXG / USDC",
                base_token_price_usd: "3610.0",
                quote_token_price_usd: "1.0",
                reserve_in_usd: "500000",
                volume_usd: { h24: "180000" },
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
                [1796374800, 3600, 3615, 3595, 3605, 10000],
                [1796378400, 3605, 3620, 3600, 3610, 12000],
              ],
            },
          },
        }),
        { status: 200 },
      );
    }
    if (url.includes("/rwas/gold/tickers")) {
      return new Response(
        JSON.stringify({
          tickers: [
            {
              base: "PAXG",
              target: "USDT",
              market: { name: "Kraken", identifier: "kraken" },
              last: 3600,
              converted_last: { usd: 3600 },
              converted_volume: { usd: 900000 },
              is_anomaly: false,
              is_stale: false,
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes("api.backed.fi")) {
      return new Response(JSON.stringify({ multiplier: 1.0, corporateActions: [] }), {
        status: 200,
      });
    }
    return new Response(JSON.stringify({}), { status: 404 });
  }) as typeof fetch;

  try {
    const { GET } = await import("../app/api/rwa/pools/route");
    const badReq = new NextRequest("https://kite.example/api/rwa/pools");
    const badRes = await GET(badReq);
    assert.equal(badRes.status, 400);

    const req = new NextRequest(
      `https://kite.example/api/rwa/pools?mint=${GOLD_MINT}&rwaId=gold&symbol=PAXG&maxPremiumBps=300`,
    );
    const res = await GET(req);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.pools.length, 1);
    assert.equal(body.candles.length, 2);
    assert.equal(body.guard.status, "clear");
    assert.equal(body.guard.allowExecution, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("POST /api/rwa/backtest runs Naive vs Drip-Guarded DCA backtest on CoinGecko chart", async () => {
  const originalFetch = globalThis.fetch;
  const startSec = 1_795_000_000;
  const day = 86_400;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/rwas/nvidia/market_chart")) {
      return new Response(
        JSON.stringify({
          tokenized_prices: [
            [startSec * 1000, 140],
            [(startSec + day) * 1000, 141],
            [(startSec + 2 * day) * 1000, 155], // spike > 3%
            [(startSec + 3 * day) * 1000, 142],
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes("api.backed.fi")) {
      return new Response(JSON.stringify({ multiplier: 1.0, corporateActions: [] }), {
        status: 200,
      });
    }
    return new Response(JSON.stringify({}), { status: 404 });
  }) as typeof fetch;

  try {
    const { POST } = await import("../app/api/rwa/backtest/route");
    const req = new NextRequest("https://kite.example/api/rwa/backtest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rwaId: "nvidia",
        symbol: "NVDAx",
        usdPerPeriod: 50,
        cadenceDays: 1,
        maxPremiumBps: 300,
        days: 7,
      }),
    });
    const res = await POST(req);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.dataSource, "coingecko-rwa-market-chart");
    assert.equal(body.periodsEvaluated, 4);
    assert.equal(body.deferredPriceCapCount, 1);
    assert.ok(body.guardedAverageCostUsd < body.naiveAverageCostUsd);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
