import type { MarketAsset } from "@kite/sdk";

export const EXPLORE_FILTERS = [
  "All assets",
  "Top gainers",
  "Top losers",
  "Most traded",
  "With prices",
  "xStocks",
  "Ondo RWAs",
  "Commodities",
  "PreStocks",
  "ETFs",
] as const;

export type ExploreFilter = (typeof EXPLORE_FILTERS)[number];

/** Filter and sort Explore catalog entries by category, watchlist, and search query. */
export function filterExploreAssets({
  assets,
  filter,
  query,
  watchlist,
  watchlistOnly,
}: {
  assets: readonly MarketAsset[];
  filter: string;
  query: string;
  watchlist: readonly string[];
  watchlistOnly: boolean;
}): MarketAsset[] {
  const search = query.trim().toLowerCase();
  const matches = (value: string) => value.toLowerCase().includes(search);
  return assets
    .filter((asset) => {
      if (watchlistOnly && !watchlist.includes(asset.mint)) return false;
      if (
        filter === "With prices" &&
        (asset.priceUsd === null || asset.tradingHalted)
      ) {
        return false;
      }
      if (
        filter === "Top gainers" &&
        (asset.change24hPct === null || asset.change24hPct <= 0)
      ) {
        return false;
      }
      if (
        filter === "Top losers" &&
        (asset.change24hPct === null || asset.change24hPct >= 0)
      ) {
        return false;
      }
      if (
        filter === "Most traded" &&
        (asset.volume24hUsd === null || asset.volume24hUsd <= 0)
      ) {
        return false;
      }
      if (filter === "xStocks" && asset.issuer !== "xstocks") return false;
      if (filter === "Ondo RWAs" && asset.issuer !== "ondo") return false;
      if (
        filter === "Commodities" &&
        asset.kind !== "commodity" &&
        asset.issuer !== "commodities"
      ) {
        return false;
      }
      if (filter === "PreStocks" && asset.issuer !== "prestocks") return false;
      if (filter === "ETFs" && asset.kind !== "etf") return false;
      return matches(
        `${asset.symbol} ${asset.name} ${asset.underlyingSymbol} ${asset.mint}`,
      );
    })
    .sort((a, b) => {
      if (filter === "Top gainers") {
        return (b.change24hPct ?? -Infinity) - (a.change24hPct ?? -Infinity);
      }
      if (filter === "Top losers") {
        return (a.change24hPct ?? Infinity) - (b.change24hPct ?? Infinity);
      }
      if (filter === "Most traded") {
        return (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0);
      }
      return (
        Number(b.priceUsd !== null && !b.tradingHalted) -
          Number(a.priceUsd !== null && !a.tradingHalted) ||
        (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0) ||
        a.name.localeCompare(b.name)
      );
    });
}
