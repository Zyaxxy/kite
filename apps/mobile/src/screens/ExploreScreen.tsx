import React, { useMemo, useState } from "react";
import {
  FlatList,
  Pressable,
  RefreshControl,
  Text,
  TextInput,
  View,
} from "react-native";
import type { MarketAsset } from "@kite/sdk";
import { AssetRow, MarketStatus } from "../components/Market";
import { EmptyState, FilterRow } from "../components/Primitives";
import { IconChevronRight } from "../components/Icons";
import { useKite } from "../state/KiteProvider";
import { useTheme } from "../theme";
import {
  EXPLORE_FILTERS,
  filterExploreAssets,
} from "../lib/explore-filters";

const FILTERS = EXPLORE_FILTERS;
export function ExploreScreen({
  onAsset,
  onBaskets,
  watchlistOnly = false,
}: {
  onAsset: (asset: MarketAsset) => void;
  onBaskets: () => void;
  watchlistOnly?: boolean;
}) {
  const { colors, ui } = useTheme();
  const { market, watchlist, loading, refresh, error } = useKite();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All assets");
  const entries = useMemo(
    () =>
      filterExploreAssets({
        assets: market?.assets ?? [],
        filter,
        query,
        watchlist,
        watchlistOnly,
      }),
    [market, watchlist, watchlistOnly, filter, query],
  );
  return (
    <FlatList<MarketAsset>
      style={ui.screen}
      contentContainerStyle={[ui.content, { gap: 0 }]}
      keyboardShouldPersistTaps="handled"
      initialNumToRender={12}
      maxToRenderPerBatch={12}
      windowSize={7}
      data={entries}
      keyExtractor={(asset) => `asset:${asset.mint}`}
      renderItem={({ item }) => (
        <AssetRow asset={item} onPress={() => onAsset(item)} />
      )}
      refreshControl={
        <RefreshControl
          refreshing={loading}
          onRefresh={() => {
            void refresh();
          }}
          tintColor={colors.accent}
        />
      }
      ListHeaderComponent={
        <View style={{ gap: 20, paddingBottom: 16 }}>
          <View style={ui.stack}>
            <Text style={ui.title}>
              {watchlistOnly ? "Watchlist" : "Explore stocks"}
            </Text>
            <Text style={ui.body}>
              {watchlistOnly
                ? "Keep the companies you follow in one place."
                : "Public companies, funds and private-market exposure."}
            </Text>
          </View>
          <TextInput
            accessibilityLabel="Search assets"
            style={ui.input}
            placeholder="Search companies or symbols"
            placeholderTextColor={colors.muted}
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            autoCorrect={false}
            clearButtonMode="while-editing"
          />
          <FilterRow options={FILTERS} selected={filter} onSelect={setFilter} />
          <MarketStatus />
          <View style={ui.between}>
            <Text style={ui.small}>
              {entries.length} {entries.length === 1 ? "asset" : "assets"}
            </Text>
            {!watchlistOnly ? (
              <Pressable
                accessibilityRole="button"
                onPress={onBaskets}
                hitSlop={12}
                style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44 }}
              >
                <Text style={[ui.small, { color: colors.accent }]}>
                  Browse baskets
                </Text>
                <IconChevronRight color={colors.accent} size={14} />
              </Pressable>
            ) : null}
          </View>
        </View>
      }
      ListEmptyComponent={
        <EmptyState
          title={
            loading
              ? "Loading the market"
              : watchlistOnly && !query
                ? "No saved stocks yet"
                : "No matching assets"
          }
          description={
            loading
              ? "Fetching issuer catalogs and available prices."
              : error
                ? "The market feed is unavailable. Pull down to retry."
                : watchlistOnly && !query
                  ? "Open a stock and tap Add to watchlist to save it here."
                  : "Try a different search or issuer. Unavailable listings are never replaced with sample data."
          }
        />
      }
    />
  );
}
