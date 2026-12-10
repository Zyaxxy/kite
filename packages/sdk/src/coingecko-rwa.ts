/**
 * CoinGecko RWA & Onchain Solana Pool Client
 *
 * Integrates CoinGecko Analyst/Pro RWA endpoints (/rwas/*) and onchain Solana
 * DEX pool endpoints (/onchain/networks/solana/*) with safe public GeckoTerminal
 * fallback where unkeyed. Server-only API keys are never bundled for browsers/mobile.
 */

import {
  DEFAULT_MAX_PREMIUM_BPS,
  evaluateExecutionGuard,
  evaluateFairPriceWaterfall,
  type BackedCorporateAction,
  type DripGuardEvaluation,
} from "./guard/kite-dca-guard";

export const COINGECKO_PRO_BASE_URL = "https://pro-api.coingecko.com/api/v3";
export const COINGECKO_PUBLIC_BASE_URL = "https://api.coingecko.com/api/v3";
export const GECKOTERMINAL_PUBLIC_BASE_URL = "https://api.geckoterminal.com/api/v2";

export type CoinGeckoRwaAssetType =
  | "stock"
  | "etf"
  | "commodity"
  | "treasury"
  | "pre-ipo"
  | "other";

export interface CoinGeckoRwaMarketEntry {
  id: string;
  symbol: string;
  name: string;
  assetType: CoinGeckoRwaAssetType;
  imageUrl: string | null;
  currentPriceUsd: number | null;
  marketCapUsd: number | null;
  totalVolume24hUsd: number | null;
  priceChange24hPct: number | null;
  lastUpdated: string | null;
}

export interface CoinGeckoSolanaRwaToken {
  coinId: string;
  symbol: string;
  name: string;
  solanaMint: string;
  issuerId: string;
  issuerName: string;
  rwaId: string | null;
  assetType: CoinGeckoRwaAssetType;
  priceUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  imageUrl: string | null;
  lastUpdated: string | null;
}

export interface CoinGeckoRwaTicker {
  base: string;
  target: string;
  venueName: string;
  venueId: string;
  lastPriceUsd: number | null;
  volume24hUsd: number | null;
  bidAskSpreadPct: number | null;
  isAnomaly: boolean;
  isStale: boolean;
  lastTradedAt: string | null;
  tradeUrl: string | null;
}

export interface SolanaPoolSummary {
  poolAddress: string;
  pairName: string;
  dexName: string;
  baseTokenPriceUsd: number | null;
  quoteTokenPriceUsd: number | null;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  buys24h: number | null;
  sells24h: number | null;
  poolCreatedAt: string | null;
}

export interface SolanaOhlcvCandle {
  timestamp: number;
  isoDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
}

export interface CoinGeckoClientOptions {
  apiKey?: string;
  baseUrl?: string;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
}

export interface GuardedDcaBacktestInput {
  points: Array<{
    timestamp: number;
    isoDate: string;
    tokenPriceUsd: number;
    fairPriceUsd?: number | null;
  }>;
  usdPerPeriod: number;
  cadenceDays: number;
  maxPremiumBps?: number;
  corporateActions?: readonly BackedCorporateAction[];
}

export interface GuardedDcaBacktestLeg {
  timestamp: number;
  isoDate: string;
  tokenPriceUsd: number;
  fairPriceUsd: number;
  premiumBps: number;
  naiveShares: number;
  guardedShares: number;
  decision: DripGuardEvaluation["status"];
  reason: string;
}

export interface GuardedDcaBacktestResult {
  periodsEvaluated: number;
  naiveInvestedUsd: number;
  naiveTotalShares: number;
  naiveAverageCostUsd: number | null;
  guardedInvestedUsd: number;
  guardedTotalShares: number;
  guardedAverageCostUsd: number | null;
  skippedCount: number;
  pausedCorporateActionCount: number;
  deferredPriceCapCount: number;
  averageCostImprovementBps: number | null;
  legs: GuardedDcaBacktestLeg[];
}

export const CURATED_SOLANA_RWA_ISSUERS = [
  "xstocks-ecosystem",
  "ondo-tokenized-assets",
  "prestocks-ecosystem",
  "tessera-tokenized-pre-ipo-assets",
  "paxos-ecosystem",
  "tether-ecosystem",
  "matrixdock-ecosystem",
  "mks-pamp-ecosystem",
  "vnx-commodities-ag-ecosystem",
  "securitize-ecosystem",
] as const;

type Row = Record<string, unknown>;
const row = (value: unknown): Row =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Row)
    : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const num = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};
const pos = (value: unknown): number | null => {
  const n = num(value);
  return n !== null && n > 0 ? n : null;
};
const validSolanaMint = (value: string): boolean =>
  /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
const safeHttps = (value: unknown): string | null => {
  const raw = text(value);
  return raw.startsWith("https://") ? raw : null;
};

export function resolveCoinGeckoConfig(options: CoinGeckoClientOptions = {}): {
  apiKey: string | null;
  baseUrl: string;
} {
  const envKey =
    typeof process !== "undefined" ? process.env?.COINGECKO_API_KEY : undefined;
  const envBase =
    typeof process !== "undefined" ? process.env?.COINGECKO_BASE_URL : undefined;
  const apiKey = (options.apiKey ?? envKey ?? "").trim() || null;
  const requestedBase = (options.baseUrl ?? envBase ?? "").trim().replace(/\/+$/, "");
  if (requestedBase) {
    if (!/^https:\/\/(pro-api|api)\.coingecko\.com\/api\/v3$/.test(requestedBase)) {
      throw new Error("Unsupported CoinGecko API base URL.");
    }
    return { apiKey, baseUrl: requestedBase };
  }
  return {
    apiKey,
    baseUrl: apiKey ? COINGECKO_PRO_BASE_URL : COINGECKO_PUBLIC_BASE_URL,
  };
}

async function cgRequest(
  path: string,
  options: CoinGeckoClientOptions = {},
): Promise<unknown> {
  const fetcher = options.fetcher ?? fetch;
  const { apiKey, baseUrl } = resolveCoinGeckoConfig(options);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (apiKey) {
    headers[baseUrl.includes("pro-api.coingecko.com") ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] =
      apiKey;
  }
  const timeout = AbortSignal.timeout(12_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const response = await fetcher(`${baseUrl}${path}`, {
    headers,
    signal,
  });
  if (!response.ok) {
    throw new Error(`CoinGecko API returned HTTP ${response.status} for ${path}.`);
  }
  return response.json();
}

export function normalizeRwaAssetType(raw: unknown): CoinGeckoRwaAssetType {
  const value = text(raw).toLowerCase();
  if (value === "stock" || value === "equity") return "stock";
  if (value === "etf") return "etf";
  if (value === "commodity" || value === "commodities") return "commodity";
  if (value.includes("treasury") || value.includes("bond") || value.includes("fixed")) {
    return "treasury";
  }
  if (value.includes("pre-ipo") || value.includes("preipo")) return "pre-ipo";
  return "other";
}

export async function fetchCoinGeckoRwaMarkets(
  options: CoinGeckoClientOptions & { perPage?: number; page?: number } = {},
): Promise<CoinGeckoRwaMarketEntry[]> {
  const perPage = options.perPage ?? 250;
  const page = options.page ?? 1;
  const payload = await cgRequest(
    `/rwas/markets?per_page=${perPage}&page=${page}`,
    options,
  );
  return list(payload).flatMap((item) => {
    const entry = row(item);
    const id = text(entry.id);
    const symbol = text(entry.symbol).toUpperCase();
    const name = text(entry.name);
    if (!id || !symbol || !name) return [];
    const market = row(entry.tokenized_market_data);
    return [
      {
        id,
        symbol,
        name,
        assetType: normalizeRwaAssetType(entry.asset_type),
        imageUrl: safeHttps(entry.image),
        currentPriceUsd: pos(market.current_price),
        marketCapUsd: num(market.market_cap),
        totalVolume24hUsd: num(market.total_volume),
        priceChange24hPct: num(market.price_change_percentage_24h),
        lastUpdated: text(market.last_updated) || null,
      },
    ];
  });
}

function inferAssetTypeFromIssuerAndName(
  issuerId: string,
  name: string,
  marketMatch: CoinGeckoRwaMarketEntry | undefined,
): CoinGeckoRwaAssetType {
  if (marketMatch) return marketMatch.assetType;
  if (
    issuerId === "paxos-ecosystem" ||
    issuerId === "tether-ecosystem" ||
    issuerId === "matrixdock-ecosystem" ||
    issuerId === "mks-pamp-ecosystem" ||
    issuerId === "vnx-commodities-ag-ecosystem"
  ) {
    return "commodity";
  }
  if (
    issuerId === "prestocks-ecosystem" ||
    issuerId === "tessera-tokenized-pre-ipo-assets" ||
    issuerId === "republic-tokenized-pre-ipo-assets" ||
    /pre-ipo|prestocks/i.test(name)
  ) {
    return "pre-ipo";
  }
  if (/\betf\b|trust|index|spy|qqq|tlt|sgov|shv/i.test(name)) {
    return /tlt|sgov|shv|treasury|bond/i.test(name) ? "treasury" : "etf";
  }
  return "stock";
}

function stripSymbolForMatch(symbol: string): string {
  return symbol
    .trim()
    .toUpperCase()
    .replace(/(ON|X)$/i, "")
    .replace(/[^A-Z0-9]/g, "");
}

const COMMODITY_RWA_ID_BY_SYMBOL: Record<string, string> = {
  PAXG: "gold",
  XAUT: "gold",
  XAUT0: "gold",
  XAUM: "gold",
  DGLD: "gold",
  VNXAU: "gold",
  JPGC: "gold",
  XAU: "gold",
  KAU: "gold",
  KAG: "silver",
  SLVX: "silver",
  SLVON: "silver",
};

function resolveRwaMarketMatch(
  symbol: string,
  name: string,
  marketsBySymbol: Map<string, CoinGeckoRwaMarketEntry>,
  marketsById: Map<string, CoinGeckoRwaMarketEntry>,
): CoinGeckoRwaMarketEntry | undefined {
  const upper = symbol.trim().toUpperCase();
  const baseSym = stripSymbolForMatch(upper);
  const bySym = marketsBySymbol.get(upper) ?? marketsBySymbol.get(baseSym);
  if (bySym) return bySym;
  const aliasId = COMMODITY_RWA_ID_BY_SYMBOL[upper];
  if (aliasId && marketsById.has(aliasId)) return marketsById.get(aliasId);
  if (/\bgold\b/i.test(name) && marketsById.has("gold")) return marketsById.get("gold");
  if (/\bsilver\b/i.test(name) && marketsById.has("silver")) return marketsById.get("silver");
  return undefined;
}

/**
 * Discover Solana-deployed RWAs across CoinGecko's RWA issuer endpoints and
 * correlate them with `/rwas/markets` pricing & asset classifications.
 */
export async function fetchCoinGeckoSolanaRwas(
  options: CoinGeckoClientOptions & {
    issuers?: readonly string[];
  } = {},
): Promise<{
  tokens: CoinGeckoSolanaRwaToken[];
  marketsById: Map<string, CoinGeckoRwaMarketEntry>;
  warnings: string[];
}> {
  const issuers = options.issuers ?? CURATED_SOLANA_RWA_ISSUERS;
  const warnings: string[] = [];

  const [marketsResult, issuerResults] = await Promise.all([
    fetchCoinGeckoRwaMarkets({ ...options, perPage: 250, page: 1 }).catch(() => {
      warnings.push("CoinGecko RWA market summary could not be loaded.");
      return [] as CoinGeckoRwaMarketEntry[];
    }),
    Promise.allSettled(
      issuers.map(async (issuerId) => ({
        issuerId,
        data: await cgRequest(`/rwas/issuers/${encodeURIComponent(issuerId)}`, options),
      })),
    ),
  ]);

  const marketsById = new Map<string, CoinGeckoRwaMarketEntry>();
  const marketsBySymbol = new Map<string, CoinGeckoRwaMarketEntry>();
  for (const m of marketsResult) {
    marketsById.set(m.id, m);
    if (!marketsBySymbol.has(m.symbol)) marketsBySymbol.set(m.symbol, m);
  }

  const byMint = new Map<string, CoinGeckoSolanaRwaToken>();
  const coinIdsToHydrate: string[] = [];

  for (const res of issuerResults) {
    if (res.status !== "fulfilled") {
      warnings.push("Some CoinGecko RWA issuer catalogs were unavailable.");
      continue;
    }
    const issuerObj = row(res.value.data);
    const issuerId = res.value.issuerId;
    const issuerName = text(issuerObj.name) || issuerId;
    for (const rawToken of list(issuerObj.tokens)) {
      const token = row(rawToken);
      const platforms = row(token.platforms);
      const solanaMint = text(platforms.solana);
      const coinId = text(token.id);
      const symbol = text(token.symbol).toUpperCase();
      const name = text(token.name);
      if (!coinId || !symbol || !name || !validSolanaMint(solanaMint)) continue;

      const marketMatch = resolveRwaMarketMatch(
        symbol,
        name,
        marketsBySymbol,
        marketsById,
      );
      const assetType = inferAssetTypeFromIssuerAndName(
        issuerId,
        name,
        marketMatch,
      );

      if (!byMint.has(solanaMint)) {
        coinIdsToHydrate.push(coinId);
        byMint.set(solanaMint, {
          coinId,
          symbol,
          name,
          solanaMint,
          issuerId,
          issuerName,
          rwaId: marketMatch?.id ?? null,
          assetType,
          priceUsd: null,
          marketCapUsd: null,
          volume24hUsd: null,
          priceChange24hPct: null,
          imageUrl: marketMatch?.imageUrl ?? null,
          lastUpdated: marketMatch?.lastUpdated ?? null,
        });
      }
    }
  }

  // Hydrate Solana-specific coin prices in batches of 100 via /coins/markets?ids=...
  const uniqueCoinIds = [...new Set(coinIdsToHydrate)];
  const byCoinId = new Map<string, CoinGeckoSolanaRwaToken>();
  for (const token of byMint.values()) {
    byCoinId.set(token.coinId, token);
  }
  for (let start = 0; start < uniqueCoinIds.length; start += 100) {
    const batch = uniqueCoinIds.slice(start, start + 100);
    try {
      const marketRows = await cgRequest(
        `/coins/markets?vs_currency=usd&ids=${encodeURIComponent(batch.join(","))}&per_page=100`,
        options,
      );
      for (const rawItem of list(marketRows)) {
        const item = row(rawItem);
        const token = byCoinId.get(text(item.id));
        if (!token) continue;
        token.priceUsd = pos(item.current_price) ?? token.priceUsd;
        token.marketCapUsd = num(item.market_cap) ?? token.marketCapUsd;
        token.volume24hUsd = num(item.total_volume) ?? token.volume24hUsd;
        token.priceChange24hPct =
          num(item.price_change_percentage_24h) ?? token.priceChange24hPct;
        token.imageUrl = safeHttps(item.image) ?? token.imageUrl;
        token.lastUpdated = text(item.last_updated) || token.lastUpdated;
      }
    } catch {
      warnings.push("Some CoinGecko token-level RWA quotes were unavailable.");
    }
  }

  return {
    tokens: [...byMint.values()],
    marketsById,
    warnings: [...new Set(warnings)],
  };
}

export async function fetchCoinGeckoRwaTickers(
  rwaId: string,
  options: CoinGeckoClientOptions = {},
): Promise<CoinGeckoRwaTicker[]> {
  const payload = row(
    await cgRequest(`/rwas/${encodeURIComponent(rwaId)}/tickers`, options),
  );
  return list(payload.tickers).flatMap((item) => {
    const t = row(item);
    const market = row(t.market);
    const convertedLast = row(t.converted_last);
    const convertedVol = row(t.converted_volume);
    const base = text(t.base);
    const target = text(t.target);
    if (!base || !target) return [];
    return [
      {
        base,
        target,
        venueName: text(market.name) || "Unknown",
        venueId: text(market.identifier) || "unknown",
        lastPriceUsd: pos(convertedLast.usd) ?? pos(t.last),
        volume24hUsd: num(convertedVol.usd),
        bidAskSpreadPct: num(t.bid_ask_spread_percentage),
        isAnomaly: t.is_anomaly === true,
        isStale: t.is_stale === true,
        lastTradedAt: text(t.last_traded_at) || null,
        tradeUrl: safeHttps(t.trade_url),
      },
    ];
  });
}

export async function fetchCoinGeckoRwaChart(
  rwaId: string,
  days: number | "max" = 30,
  options: CoinGeckoClientOptions = {},
): Promise<Array<{ timestamp: number; isoDate: string; priceUsd: number }>> {
  const payload = row(
    await cgRequest(
      `/rwas/${encodeURIComponent(rwaId)}/market_chart?days=${encodeURIComponent(String(days))}`,
      options,
    ),
  );
  const series = list(payload.tokenized_prices).length
    ? list(payload.tokenized_prices)
    : list(payload.prices);
  return series.flatMap((point) => {
    if (!Array.isArray(point) || point.length < 2) return [];
    const ts = num(point[0]);
    const priceUsd = pos(point[1]);
    if (ts === null || priceUsd === null) return [];
    const timestamp = ts > 10_000_000_000 ? Math.floor(ts / 1000) : Math.floor(ts);
    return [
      {
        timestamp,
        isoDate: new Date(timestamp * 1000).toISOString(),
        priceUsd,
      },
    ];
  });
}

async function onchainGet(
  onchainPath: string,
  options: CoinGeckoClientOptions = {},
): Promise<unknown> {
  const { apiKey } = resolveCoinGeckoConfig(options);
  if (apiKey) {
    return cgRequest(`/onchain${onchainPath}`, options);
  }
  const fetcher = options.fetcher ?? fetch;
  const timeout = AbortSignal.timeout(12_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const response = await fetcher(`${GECKOTERMINAL_PUBLIC_BASE_URL}${onchainPath}`, {
    headers: { Accept: "application/json" },
    signal,
  });
  if (!response.ok) {
    throw new Error(`GeckoTerminal returned HTTP ${response.status}.`);
  }
  return response.json();
}

export async function fetchSolanaTokenPools(
  mint: string,
  options: CoinGeckoClientOptions = {},
): Promise<SolanaPoolSummary[]> {
  if (!validSolanaMint(mint)) {
    throw new Error("Invalid Solana token mint address.");
  }
  const payload = row(
    await onchainGet(`/networks/solana/tokens/${mint}/pools`, options),
  );
  return list(payload.data).flatMap((item) => {
    const entry = row(item);
    const attrs = row(entry.attributes);
    const rel = row(entry.relationships);
    const dex = row(row(rel.dex).data);
    const poolAddress = text(attrs.address);
    if (!poolAddress) return [];
    const volumeObj = row(attrs.volume_usd);
    const changeObj = row(attrs.price_change_percentage);
    const tx24 = row(row(attrs.transactions).h24);
    const dexRaw = text(dex.id) || text(entry.id).split("_")[0] || "solana-dex";
    return [
      {
        poolAddress,
        pairName: text(attrs.name) || poolAddress,
        dexName: dexRaw,
        baseTokenPriceUsd: pos(attrs.base_token_price_usd) ?? pos(attrs.token_price_usd),
        quoteTokenPriceUsd: pos(attrs.quote_token_price_usd),
        reserveUsd: num(attrs.reserve_in_usd),
        volume24hUsd: num(volumeObj.h24),
        priceChange24hPct: num(changeObj.h24),
        buys24h: num(tx24.buys),
        sells24h: num(tx24.sells),
        poolCreatedAt: text(attrs.pool_created_at) || null,
      },
    ];
  });
}

export async function fetchSolanaPoolOhlcv(
  poolAddress: string,
  params: {
    timeframe?: "minute" | "hour" | "day";
    aggregate?: number;
    limit?: number;
  } = {},
  options: CoinGeckoClientOptions = {},
): Promise<SolanaOhlcvCandle[]> {
  if (!validSolanaMint(poolAddress)) {
    throw new Error("Invalid Solana pool address.");
  }
  const timeframe = params.timeframe ?? "hour";
  const aggregate = params.aggregate ?? 1;
  const limit = Math.min(1000, Math.max(1, params.limit ?? 168));
  const payload = row(
    await onchainGet(
      `/networks/solana/pools/${poolAddress}/ohlcv/${timeframe}?aggregate=${aggregate}&limit=${limit}`,
      options,
    ),
  );
  const attrs = row(row(payload.data).attributes);
  const candles = list(attrs.ohlcv_list).flatMap((tuple) => {
    if (!Array.isArray(tuple) || tuple.length < 6) return [];
    const timestamp = num(tuple[0]);
    const open = pos(tuple[1]);
    const high = pos(tuple[2]);
    const low = pos(tuple[3]);
    const close = pos(tuple[4]);
    const volumeUsd = num(tuple[5]) ?? 0;
    if (
      timestamp === null ||
      open === null ||
      high === null ||
      low === null ||
      close === null
    ) {
      return [];
    }
    return [
      {
        timestamp: Math.floor(timestamp),
        isoDate: new Date(Math.floor(timestamp) * 1000).toISOString(),
        open,
        high,
        low,
        close,
        volumeUsd,
      },
    ];
  });
  return candles.sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * Historical DCA strategy backtester comparing Naive DCA vs. Drip-Guarded DCA
 * over CoinGecko RWA / GeckoTerminal pool OHLCV series.
 */
export function backtestGuardedDcaStrategy(
  input: GuardedDcaBacktestInput,
): GuardedDcaBacktestResult {
  if (!Number.isFinite(input.usdPerPeriod) || input.usdPerPeriod <= 0) {
    throw new Error("Allocation per period must be greater than zero.");
  }
  if (!Number.isFinite(input.cadenceDays) || input.cadenceDays < 1) {
    throw new Error("Cadence days must be at least 1.");
  }
  const sorted = [...input.points]
    .filter((p) => Number.isFinite(p.tokenPriceUsd) && p.tokenPriceUsd > 0)
    .sort((a, b) => a.timestamp - b.timestamp);
  const cadenceSec = Math.round(input.cadenceDays * 86_400);
  const maxPremiumBps = input.maxPremiumBps ?? DEFAULT_MAX_PREMIUM_BPS;

  let nextRunTs = sorted.length ? sorted[0].timestamp : 0;
  let previouslyDeferred = false;
  let naiveInvestedUsd = 0;
  let naiveTotalShares = 0;
  let guardedInvestedUsd = 0;
  let guardedTotalShares = 0;
  let skippedCount = 0;
  let pausedCorporateActionCount = 0;
  let deferredPriceCapCount = 0;
  const legs: GuardedDcaBacktestLeg[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const pt = sorted[i];
    if (pt.timestamp < nextRunTs) continue;
    nextRunTs = pt.timestamp + cadenceSec;

    // When an explicit fair price isn't supplied per candle, derive local rolling median
    // from surrounding historical candles as the reference anchor.
    let fairUsd =
      pt.fairPriceUsd && Number.isFinite(pt.fairPriceUsd) && pt.fairPriceUsd > 0
        ? pt.fairPriceUsd
        : null;
    if (fairUsd === null) {
      const windowSlice = sorted
        .slice(Math.max(0, i - 4), Math.min(sorted.length, i + 1))
        .map((p) => p.tokenPriceUsd)
        .sort((a, b) => a - b);
      fairUsd = windowSlice[Math.floor(windowSlice.length / 2)] ?? pt.tokenPriceUsd;
    }

    const fairRes = evaluateFairPriceWaterfall({
      coingecko: { priceUsd: fairUsd, publishTimeSeconds: pt.timestamp },
      nowSeconds: pt.timestamp,
    });
    const decision = evaluateExecutionGuard({
      symbol: "RWA",
      mint: "11111111111111111111111111111111",
      quotePriceUsd: pt.tokenPriceUsd,
      fairPrice: fairRes,
      maxPremiumBps,
      previouslyDeferred,
      corporateActions: input.corporateActions,
      nowMs: pt.timestamp * 1000,
    });

    const naiveShares = input.usdPerPeriod / pt.tokenPriceUsd;
    naiveInvestedUsd += input.usdPerPeriod;
    naiveTotalShares += naiveShares;

    let guardedShares = 0;
    if (decision.allowExecution) {
      guardedShares = naiveShares;
      guardedInvestedUsd += input.usdPerPeriod;
      guardedTotalShares += guardedShares;
      previouslyDeferred = false;
    } else {
      skippedCount++;
      if (decision.status === "paused_corporate_action") pausedCorporateActionCount++;
      if (decision.status === "deferred_price_cap") {
        deferredPriceCapCount++;
        previouslyDeferred = true;
      }
    }

    legs.push({
      timestamp: pt.timestamp,
      isoDate: pt.isoDate,
      tokenPriceUsd: pt.tokenPriceUsd,
      fairPriceUsd: fairUsd,
      premiumBps: decision.premiumBps ?? 0,
      naiveShares,
      guardedShares,
      decision: decision.status,
      reason: decision.reason,
    });
  }

  const naiveAverageCostUsd =
    naiveTotalShares > 0 ? naiveInvestedUsd / naiveTotalShares : null;
  const guardedAverageCostUsd =
    guardedTotalShares > 0 ? guardedInvestedUsd / guardedTotalShares : null;
  const averageCostImprovementBps =
    naiveAverageCostUsd && guardedAverageCostUsd
      ? Math.round(
          ((naiveAverageCostUsd - guardedAverageCostUsd) / naiveAverageCostUsd) *
            10_000,
        )
      : null;

  return {
    periodsEvaluated: legs.length,
    naiveInvestedUsd,
    naiveTotalShares,
    naiveAverageCostUsd,
    guardedInvestedUsd,
    guardedTotalShares,
    guardedAverageCostUsd,
    skippedCount,
    pausedCorporateActionCount,
    deferredPriceCapCount,
    averageCostImprovementBps,
    legs,
  };
}
