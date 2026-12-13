import test from "node:test";
import assert from "node:assert/strict";
import type { MarketAsset } from "@kite/sdk";
import {
  EXPLORE_FILTERS,
  filterExploreAssets,
} from "../src/lib/explore-filters";

function asset(overrides: Partial<MarketAsset>): MarketAsset {
  return {
    mint: "11111111111111111111111111111111",
    symbol: "AAPLx",
    name: "Apple xStock",
    decimals: 6,
    issuer: "xstocks",
    kind: "equity",
    logoUrl: null,
    priceUsd: 200,
    change24hPct: 1.5,
    volume24hUsd: 1000,
    liquidityUsd: 1000,
    marketCapUsd: 1000,
    updatedAt: null,
    priceObservedAt: null,
    underlyingPriceUsd: null,
    underlyingPriceUpdatedAt: null,
    underlyingMarketCapUsd: null,
    verified: true,
    sourceUrl: "https://example.test",
    underlyingSymbol: "AAPL",
    tradingHalted: false,
    ...overrides,
  };
}

const sample: MarketAsset[] = [
  asset({ mint: "m1", symbol: "NVDAx", issuer: "xstocks", kind: "equity" }),
  asset({ mint: "m2", symbol: "IAUON", issuer: "ondo", kind: "etf" }),
  asset({ mint: "m3", symbol: "PAXG", issuer: "commodities", kind: "commodity" }),
  asset({ mint: "m4", symbol: "AGON", issuer: "ondo", kind: "commodity" }),
  asset({ mint: "m5", symbol: "SPACEX", issuer: "prestocks", kind: "pre-ipo" }),
];

test("Explore filters include Ondo RWAs and Commodities and match expected assets", () => {
  assert.ok(EXPLORE_FILTERS.includes("Ondo RWAs"));
  assert.ok(EXPLORE_FILTERS.includes("Commodities"));

  const ondo = filterExploreAssets({
    assets: sample,
    filter: "Ondo RWAs",
    query: "",
    watchlist: [],
    watchlistOnly: false,
  });
  assert.deepEqual(
    ondo.map((a) => a.symbol),
    ["IAUON", "AGON"],
  );

  const commodities = filterExploreAssets({
    assets: sample,
    filter: "Commodities",
    query: "",
    watchlist: [],
    watchlistOnly: false,
  });
  assert.deepEqual(
    commodities.map((a) => a.symbol),
    ["PAXG", "AGON"],
  );
});
