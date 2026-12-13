import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { Keypair } from "@solana/web3.js";
import {
  resolveAllMarketBaskets,
  hasCompleteIssuerCatalogs,
  ISSUER_CATALOG_VERSION,
  type MarketAsset,
  type MarketSnapshot,
} from "@kite/sdk";

type MarketService = typeof import("../lib/server/markets");

const compiled = ts.transpileModule(
  readFileSync(new URL("../lib/server/markets.ts", import.meta.url), "utf8"),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  },
).outputText;

const initialTime = Date.parse("2026-12-13T12:00:00Z");

function makeAsset(overrides: Partial<MarketAsset> = {}): MarketAsset {
  return {
    mint: Keypair.generate().publicKey.toBase58(),
    symbol: "NVDAx",
    underlyingSymbol: "NVDA",
    name: "NVIDIA xStock",
    issuer: "xstocks",
    kind: "equity",
    verified: true,
    tradingHalted: false,
    decimals: 6,
    sourceUrl: "https://issuer.example.test",
    logoUrl: null,
    priceUsd: null,
    priceObservedAt: null,
    priceSource: null,
    updatedAt: null,
    change24hPct: null,
    volume24hUsd: null,
    liquidityUsd: null,
    marketCapUsd: null,
    underlyingPriceUsd: null,
    underlyingPriceUpdatedAt: null,
    underlyingMarketCapUsd: null,
    ...overrides,
  };
}

function makeCatalog(extra: Partial<MarketSnapshot> = {}): MarketSnapshot {
  const assets = [makeAsset()];
  return {
    network: "mainnet-beta",
    issuerCatalogVersion: ISSUER_CATALOG_VERSION,
    assets,
    baskets: resolveAllMarketBaskets(assets),
    asOf: new Date(initialTime).toISOString(),
    status: "partial",
    sources: [
      "xStocks issuer catalog",
      "PreStocks issuer catalog",
      "CoinGecko RWA Markets",
    ],
    warnings: [],
    ...extra,
  };
}

function createService({
  env = {},
  storedCatalog = null,
  storedSnapshot = null,
  getCatalog,
  getMarkets,
}: {
  env?: Record<string, string>;
  storedCatalog?: MarketSnapshot | null;
  storedSnapshot?: MarketSnapshot | null;
  getCatalog: () => Promise<MarketSnapshot>;
  getMarkets?: () => Promise<MarketSnapshot>;
}) {
  let now = initialTime;
  const writes = {
    redisCatalog: 0,
    diskCatalog: 0,
    redisSnapshot: 0,
    diskSnapshot: 0,
  };
  let catalogCalls = 0;
  const exports = {};
  class Clock extends Date {
    static now() {
      return now;
    }
  }
  runInNewContext(compiled, {
    exports,
    Date: Clock,
    process: { env },
    require: (name: string) => {
      if (name === "./redis") {
        return {
          isRedisConfigured: () => true,
          getRedisCatalog: async () => storedCatalog,
          setRedisCatalog: async () => {
            writes.redisCatalog++;
          },
          getRedisMarketSnapshot: async () => storedSnapshot,
          setRedisMarketSnapshot: async () => {
            writes.redisSnapshot++;
          },
        };
      }
      if (name === "./disk-cache") {
        return {
          isDiskCacheConfigured: () => true,
          getDiskCatalog: async () => storedCatalog,
          setDiskCatalog: async () => {
            writes.diskCatalog++;
          },
          getDiskMarketSnapshot: async () => storedSnapshot,
          setDiskMarketSnapshot: async () => {
            writes.diskSnapshot++;
          },
        };
      }
      assert.equal(name, "@kite/sdk");
      return {
        resolveAllMarketBaskets,
        hasCompleteIssuerCatalogs,
        ISSUER_CATALOG_VERSION,
        getMainnetCatalog: () => {
          catalogCalls++;
          return getCatalog();
        },
        getMainnetMarkets: () =>
          getMarkets ? getMarkets() : Promise.resolve(makeCatalog()),
      };
    },
  });
  return {
    api: exports as MarketService,
    writes,
    getCatalogCalls: () => catalogCalls,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test("CoinGecko catalog failures are not persisted to Redis/disk and retry after 5s", async () => {
  let attempt = 0;
  const service = createService({
    env: { COINGECKO_API_KEY: "test-key" },
    getCatalog: async () => {
      attempt++;
      if (attempt === 1) {
        return makeCatalog({
          warnings: [
            "CoinGecko RWA market summary could not be loaded.",
            "Some CoinGecko RWA issuer catalogs were unavailable.",
          ],
        });
      }
      return makeCatalog({
        assets: [
          makeAsset(),
          makeAsset({ symbol: "IAUON", issuer: "ondo", kind: "etf" }),
        ],
      });
    },
  });

  const first = await service.api.getServerMarketCatalog();
  assert.equal(first.assets.length, 1);
  assert.equal(service.writes.redisCatalog, 0);
  assert.equal(service.writes.diskCatalog, 0);

  service.advance(4_999);
  await service.api.getServerMarketCatalog();
  assert.equal(service.getCatalogCalls(), 1);

  service.advance(1);
  const second = await service.api.getServerMarketCatalog();
  assert.equal(service.getCatalogCalls(), 2);
  assert.equal(second.assets.length, 2);
  assert.equal(service.writes.redisCatalog, 1);
  assert.equal(service.writes.diskCatalog, 1);
});

test("stored catalog missing CoinGecko RWA Markets is bypassed when COINGECKO_API_KEY is set", async () => {
  const stale = makeCatalog({
    sources: ["xStocks issuer catalog", "PreStocks issuer catalog"],
  });
  const service = createService({
    env: { COINGECKO_API_KEY: "test-key" },
    storedCatalog: stale,
    getCatalog: async () =>
      makeCatalog({
        assets: [
          makeAsset(),
          makeAsset({ symbol: "PAXG", issuer: "commodities", kind: "commodity" }),
        ],
      }),
  });

  const loaded = await service.api.getServerMarketCatalog();
  assert.equal(service.getCatalogCalls(), 1);
  assert.equal(loaded.assets.some((a) => a.issuer === "commodities"), true);
  assert.equal(service.writes.redisCatalog, 1);
  assert.equal(service.writes.diskCatalog, 1);
});

test("token-level CoinGecko quote warnings still persist and cache catalog for 1 hour", async () => {
  const service = createService({
    env: { COINGECKO_API_KEY: "test-key" },
    getCatalog: async () =>
      makeCatalog({
        warnings: ["Some CoinGecko token-level RWA quotes were unavailable."],
      }),
  });

  await service.api.getServerMarketCatalog();
  assert.equal(service.writes.redisCatalog, 1);
  assert.equal(service.writes.diskCatalog, 1);

  service.advance(30 * 60_000);
  await service.api.getServerMarketCatalog();
  assert.equal(service.getCatalogCalls(), 1);
});
