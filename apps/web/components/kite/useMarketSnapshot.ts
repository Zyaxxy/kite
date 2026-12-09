"use client";

import { useEffect, useState } from "react";
import type { MarketSnapshot } from "@kite/sdk/markets";

const MARKET_STORAGE_KEY = "kite.market.mainnet.v1";
const REFRESH_INTERVAL_MS = 60_000;

function isValidSnapshot(value: unknown): value is MarketSnapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.network === "mainnet-beta" &&
    Array.isArray(candidate.assets) &&
    Array.isArray(candidate.baskets) &&
    typeof candidate.asOf === "string" &&
    Number.isFinite(Date.parse(candidate.asOf))
  );
}

/** Lightweight read-only market snapshot hook for public pages (no paper/core state). */
export function useMarketSnapshot(initialSnapshot?: MarketSnapshot | null) {
  const [snapshot, setSnapshot] = useState<MarketSnapshot | null>(
    initialSnapshot ?? null,
  );
  const [loading, setLoading] = useState(!initialSnapshot);

  useEffect(() => {
    if (initialSnapshot) setSnapshot(initialSnapshot);
  }, [initialSnapshot]);

  useEffect(() => {
    let active = true;
    let etag: string | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let controller: AbortController | null = null;

    if (!initialSnapshot) {
      try {
        const raw = localStorage.getItem(MARKET_STORAGE_KEY);
        if (raw) {
          const parsed: unknown = JSON.parse(raw);
          if (
            parsed &&
            typeof parsed === "object" &&
            "snapshot" in parsed &&
            isValidSnapshot((parsed as { snapshot: unknown }).snapshot)
          ) {
            setSnapshot((parsed as { snapshot: MarketSnapshot }).snapshot);
            setLoading(false);
          }
          if (
            parsed &&
            typeof parsed === "object" &&
            typeof (parsed as { etag?: unknown }).etag === "string"
          ) {
            etag = (parsed as { etag: string }).etag;
          }
        }
      } catch {
        // Ignore storage errors
      }
    }

    async function refresh() {
      if (document.visibilityState !== "visible") return;
      controller?.abort();
      controller = new AbortController();
      try {
        const response = await fetch("/api/markets", {
          headers: {
            Accept: "application/json",
            ...(etag ? { "If-None-Match": etag } : {}),
          },
          cache: "no-store",
          credentials: "omit",
          signal: controller.signal,
        });
        if (!active || response.status === 304) {
          if (active) setLoading(false);
          return;
        }
        const nextEtag = response.headers.get("etag") ?? etag;
        if (!response.ok) return;
        const data: unknown = await response.json();
        if (!active || !isValidSnapshot(data)) return;
        etag = nextEtag;
        setSnapshot(data);
        setLoading(false);
      } catch {
        if (active) setLoading(false);
      }
    }

    void refresh();
    timer = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      active = false;
      controller?.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [initialSnapshot]);

  return { snapshot, loading };
}
