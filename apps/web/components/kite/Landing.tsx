"use client";

import Image from "next/image";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  resolveAllMarketBaskets,
  type MarketAsset,
  type MarketSnapshot,
} from "@kite/sdk/markets";
import type { StockResearch } from "@kite/sdk/research";
import { useMarketSnapshot } from "./useMarketSnapshot";
import { PrivacyChoicesButton } from "./PrivacyChoices";
import { KiteGlyph } from "./Brand";
import { MarketHub } from "./MarketHub";
import styles from "./Landing.module.css";

const landingResearchCache = new Map<string, StockResearch>();

async function fetchLandingResearch(
  mint: string,
  signal: AbortSignal,
): Promise<StockResearch | null> {
  const cached = landingResearchCache.get(mint);
  if (cached) return cached;
  const response = await fetch(`/api/research?mint=${encodeURIComponent(mint)}`, {
    headers: { Accept: "application/json" },
    cache: "no-store",
    credentials: "omit",
    signal,
  });
  if (!response.ok) return null;
  const data: unknown = await response.json();
  if (
    !data ||
    typeof data !== "object" ||
    (data as StockResearch).mint !== mint ||
    !Array.isArray((data as StockResearch).news)
  ) {
    return null;
  }
  const research = data as StockResearch;
  landingResearchCache.set(mint, research);
  return research;
}

const PREFERRED_HERO_SYMBOLS = ["AAPL", "NVDA", "TSLA", "MSFT", "AMZN"];
const PREFERRED_BASKET_IDS = [
  "sol-ai-infra",
  "sol-mag7",
  "sol-payment-networks",
];

const FAQ_LEFT = [
  [
    "What are tokenized equities?",
    "Tokenized equities are on-chain tokens on Solana that track public or pre-IPO equity exposure from observed issuers such as xStocks, PreStocks, and Backpack Securities. Kite clearly distinguishes token market prices from underlying exchange share prices.",
  ],
  [
    "Is Kite a centralized exchange?",
    "No. Kite is a non-custodial interface for researching and trading tokenized equities from your own Solana wallet. Kite never holds your funds, private keys, or assets in a custodial vault.",
  ],
  [
    "What is the mainnet vs devnet boundary?",
    "Spot trades and stock basket purchases execute live on Solana mainnet and settle directly to your wallet. Automated recurring investing (vaultless SIP/DCA) is a separate Solana devnet demo using test KUSD and test stock outputs.",
  ],
  [
    "Where do basket outputs settle?",
    "Every constituent token in a 2–12 asset basket settles directly into your connected wallet. Baskets are allocation definitions totaling 100%, not synthetic wrapper tokens or pooled vaults.",
  ],
] as const;

const FAQ_RIGHT = [
  [
    "What can I do in Paper mode?",
    "Paper mode gives you $10,000 in virtual cash with no seeded holdings so you can research markets, test custom basket allocations, and practice trade reviews before connecting a wallet.",
  ],
  [
    "How are fees shown?",
    "Before you sign any transaction in your wallet, Kite displays the exact constituents, minimum expected outputs, routing and network fees, and total transaction count.",
  ],
  [
    "Can Kite guarantee share-price parity?",
    "No. On-chain token prices are determined by Solana liquidity venues and may diverge from traditional exchange share prices, especially outside market hours or for speculative pre-IPO tokens.",
  ],
] as const;

function cleanAssetName(asset: MarketAsset): string {
  return asset.name.replace(/ xStock$/i, "");
}

function formatPct(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function formatShortDate(value: string | null | undefined): string {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  return new Date(value).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function shortBasketChipLabel(name: string): string {
  return name.replace(/^The\s+/i, "").replace(/^A\s+/i, "");
}

const BASKET_CATEGORY_LABELS: Record<string, string> = {
  technology: "Technology",
  finance: "Financials",
  consumer: "Consumer",
  healthcare: "Healthcare",
  industrials: "Industrials",
  energy: "Energy",
  diversified: "Diversified",
  private: "Private markets",
  custom: "Custom",
};

function basketCategoryLabel(category: string | undefined): string {
  if (!category) return "Curated";
  return (
    BASKET_CATEGORY_LABELS[category] ??
    category.charAt(0).toUpperCase() + category.slice(1)
  );
}

function PlusIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

export function Landing({
  initialSnapshot,
}: { initialSnapshot?: MarketSnapshot | null } = {}) {
  const { snapshot, loading } = useMarketSnapshot(initialSnapshot);
  const current = snapshot ?? initialSnapshot ?? null;

  const observedAssets = useMemo(
    () =>
      (current?.assets ?? []).filter(
        (asset) =>
          asset.verified &&
          !asset.tradingHalted &&
          asset.priceUsd != null &&
          Number.isFinite(asset.priceUsd),
      ),
    [current?.assets],
  );

  const featured = useMemo(() => {
    const rank = (symbol: string) => {
      const index = PREFERRED_HERO_SYMBOLS.indexOf(symbol);
      return index === -1 ? PREFERRED_HERO_SYMBOLS.length : index;
    };
    const sorted = [...observedAssets].sort(
      (left, right) =>
        rank(left.underlyingSymbol) - rank(right.underlyingSymbol),
    );
    return (
      sorted.find((asset) => asset.underlyingSymbol === "NVDA") ?? sorted[0]
    );
  }, [observedAssets]);

  const baskets = useMemo(
    () => resolveAllMarketBaskets(current?.assets ?? []),
    [current?.assets],
  );

  const presetBaskets = useMemo(() => {
    const available = baskets.filter((basket) => basket.assets.length > 0);
    const source = available.length > 0 ? available : baskets;
    const preferred = PREFERRED_BASKET_IDS.map((id) =>
      source.find((basket) => basket.id === id),
    ).filter((item): item is (typeof source)[number] => Boolean(item));
    return (preferred.length > 0 ? preferred : source).slice(0, 3);
  }, [baskets]);

  const [selectedBasketIndex, setSelectedBasketIndex] = useState(0);
  const [basketQuery, setBasketQuery] = useState("");
  const [openFaq, setOpenFaq] = useState<Record<string, boolean>>({});
  const [animReady, setAnimReady] = useState(false);
  const [heroLoaded, setHeroLoaded] = useState(false);

  const [featuredResearch, setFeaturedResearch] =
    useState<StockResearch | null>(null);

  const siteRef = useRef<HTMLDivElement>(null);

  const activeBasket =
    presetBaskets[selectedBasketIndex] ?? presetBaskets[0] ?? baskets[0] ?? null;

  const filteredBasketAssets = useMemo(() => {
    if (!activeBasket) return [];
    const q = basketQuery.trim().toLowerCase();
    const list = q
      ? activeBasket.assets.filter(
          ({ asset }) =>
            asset.name.toLowerCase().includes(q) ||
            asset.symbol.toLowerCase().includes(q) ||
            asset.underlyingSymbol.toLowerCase().includes(q),
        )
      : activeBasket.assets;
    return list.slice(0, 4);
  }, [activeBasket, basketQuery]);

  const basketTotalAssets = activeBasket?.assets.length ?? 0;
  const basketCountLabel =
    basketTotalAssets === 0
      ? "No assets available"
      : filteredBasketAssets.length === basketTotalAssets
        ? `${basketTotalAssets} assets`
        : `${filteredBasketAssets.length} of ${basketTotalAssets} shown`;

  useEffect(() => {
    if (!featured?.mint) {
      setFeaturedResearch(null);
      return;
    }
    const controller = new AbortController();
    let active = true;
    const cached = landingResearchCache.get(featured.mint);
    if (cached) setFeaturedResearch(cached);

    void fetchLandingResearch(featured.mint, controller.signal)
      .then((data) => {
        if (active && data) setFeaturedResearch(data);
      })
      .catch(() => {});

    return () => {
      active = false;
      controller.abort();
    };
  }, [featured?.mint]);

  useEffect(() => {
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!reduced) {
      setAnimReady(true);
    }

    const frame = requestAnimationFrame(() => {
      setHeroLoaded(true);
    });

    const targets = Array.from(
      siteRef.current?.querySelectorAll<HTMLElement>(
        "[data-reveal-section]",
      ) ?? [],
    );

    if (reduced || !("IntersectionObserver" in window)) {
      targets.forEach((el) => el.classList.add(styles.inView));
      return () => cancelAnimationFrame(frame);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add(styles.inView);
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.14 },
    );

    targets.forEach((el) => observer.observe(el));

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  const toggleFaq = (key: string) => {
    setOpenFaq((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const newsItems = (featuredResearch?.news ?? []).slice(0, 3);

  return (
    <div
      ref={siteRef}
      className={[
        styles.site,
        animReady ? styles.animReady : "",
        heroLoaded ? styles.heroLoaded : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* Header */}
      <header className={`${styles.container} ${styles.siteHeader}`}>
        <Link href="/" className={styles.brand} aria-label="Kite home">
          <KiteGlyph fill="#042b23" />
          <span className={styles.brandWordmark}>Kite</span>
        </Link>

        <nav className={styles.mainNav} aria-label="Primary navigation">
          <Link href="/markets" className={styles.navLink}>
            Markets
          </Link>
          <Link href="/baskets" className={styles.navLink}>
            Baskets
            <svg
              className={styles.navCaret}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </Link>
          <Link href="#recurring-demo" className={styles.navLink}>
            Recurring
          </Link>
          <Link href="#self-custody" className={styles.navLink}>
            Self-custody
          </Link>
        </nav>

        <Link href="/app" className={styles.btnWallet}>
          Connect wallet
        </Link>
      </header>

      <main id="main-content">
        {/* Editorial Hero */}
        <section
          className={`${styles.container} ${styles.hero}`}
          aria-labelledby="hero-heading"
        >
          <div className={styles.heroCopy}>
            <h1 id="hero-heading" className={styles.heroHeadline}>
              <span className={styles.headlineLineWrap}>
                <span
                  className={`${styles.headlineLine} ${styles.headlineLine1}`}
                >
                  Auto-Invest in Securities. <br />
                </span>
              </span>
              <span className={styles.headlineLineWrap}>
                <span
                  className={`${styles.headlineLine} ${styles.headlineLine2}`}
                >
                  Skip the Bad Markets.
                </span>
              </span>
            </h1>
            <p className={styles.heroBody}>
            Research, Trade and DCA in Commodities, Currencies and Crypto Baskets in a unified workspace. <br />
            Automated DCA with no upfront vault deposits. <br />
            Your funds stay in your wallet until a buy clears
            and pauses when spreads spike or markets turn bad.<br />
            
            </p>
            <div className={styles.heroActions}>
              <Link href="/app" className={styles.btnPrimary}>
                Explore the Securities
                <svg
                  className={styles.btnArrow}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <line x1="5" y1="12" x2="19" y2="12" />
                  <polyline points="13 6 19 12 13 18" />
                </svg>
              </Link>
              <Link href="/basket/builder" className={styles.btnSecondary}>
                Build a basket
              </Link>
            </div>
          </div>

          <div className={styles.heroVisual}>
            <MarketHub ready={heroLoaded} animate={animReady} />
          </div>
        </section>

        {/* 2x2 Feature Cards Grid */}
        <section
          className={`${styles.container} ${styles.featuresSection}`}
          aria-label="Platform capabilities"
        >
          <div className={styles.featuresGrid}>
            {/* 1. Research Card */}
            <article className={styles.featureCard} data-reveal-section>
              <div className={styles.researchVisual}>
                <div className={`${styles.newsCard} ${styles.revealWidget}`}>
                  <div className={styles.newsCardHead}>
                    <span className={styles.newsLabel}>
                      {featured ? `${featured.symbol} · Research` : "Research"}
                    </span>
                    <span className={styles.starRow} aria-hidden="true">
                      {[0, 1, 2, 3, 4].map((index) => (
                        <svg
                          key={index}
                          className={styles.starIcon}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.75"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                        </svg>
                      ))}
                    </span>
                  </div>

                  {newsItems.length > 0 ? (
                    newsItems.map((item, index) => (
                      <Fragment
                        key={`${item.title}-${item.publishedAt ?? ""}`}
                      >
                        {index > 0 && <div className={styles.newsDivider} />}
                        <div className={styles.newsItemTitle}>
                          {item.title}
                        </div>
                        <p className={styles.newsItemSummary}>
                          {[
                            item.publisher,
                            formatShortDate(item.publishedAt),
                          ]
                            .filter(Boolean)
                            .join(" · ") || "Observed news source"}
                        </p>
                      </Fragment>
                    ))
                  ) : (
                    <>
                      <div className={styles.newsItemTitle}>
                        Overview, technicals &amp; fundamentals
                      </div>
                      <p className={styles.newsItemSummary}>
                        Token prices and underlying share quotes shown
                        separately per asset.
                      </p>
                      <div className={styles.newsDivider} />
                      <div className={styles.newsItemTitle}>
                        Observed events &amp; news feeds
                      </div>
                      <p className={styles.newsItemSummary}>
                        {loading
                          ? "Loading observed research feeds…"
                          : "Dividends, splits, filings and news where upstream data exists."}
                      </p>
                    </>
                  )}

                  <div className={styles.newsModules}>
                    <span>Overview</span>
                    <span aria-hidden="true">·</span>
                    <span>Technicals</span>
                    <span aria-hidden="true">·</span>
                    <span>Fundamentals</span>
                    <span aria-hidden="true">·</span>
                    <span>News</span>
                    <span aria-hidden="true">·</span>
                    <span>Events</span>
                    <Link
                      href={featured ? `/stock/${featured.symbol}` : "/markets"}
                      className={styles.newsModulesLink}
                    >
                      Open research
                    </Link>
                  </div>
                </div>

                <div className={styles.researchSideStack}>
                  <div
                    className={`${styles.statPillsStack} ${styles.revealChips}`}
                  >
                    <div className={styles.statPill}>
                      <span className={styles.statPillLabel}>
                        Verified tokens
                      </span>
                      <span className={styles.statPillValue}>
                        {observedAssets.length > 0
                          ? String(observedAssets.length)
                          : "—"}
                      </span>
                    </div>
                    <div className={styles.statPill}>
                      <span className={styles.statPillLabel}>
                        {featured?.underlyingSymbol ?? "Featured"} 24h
                      </span>
                      <span className={styles.statPillValue}>
                        {formatPct(featured?.change24hPct)}
                      </span>
                    </div>
                  </div>

                  <div
                    className={`${styles.badgeTrio} ${styles.revealWidget}`}
                    aria-label="Observed issuer catalogs: PreStocks, xStocks, Backpack Securities"
                  >
                    <div className={styles.assetBadge} title="PreStocks">
                      <svg
                        width="26"
                        height="26"
                        viewBox="0 0 24 24"
                        fill="none"
                        aria-hidden="true"
                      >
                        <rect
                          x="9"
                          y="4"
                          width="6"
                          height="16"
                          rx="1"
                          fill="#fff5e5"
                        />
                        <rect
                          x="6"
                          y="18"
                          width="12"
                          height="2"
                          rx="1"
                          fill="#fff5e5"
                        />
                        <polygon points="12,1 9,4 15,4" fill="#fff5e5" />
                      </svg>
                    </div>
                    <div className={styles.assetBadge} title="xStocks">
                      <svg
                        width="28"
                        height="28"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="#fff5e5"
                        strokeWidth="2"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <line x1="12" y1="3" x2="12" y2="21" />
                        <line x1="3" y1="12" x2="21" y2="12" />
                        <line x1="5.6" y1="5.6" x2="18.4" y2="18.4" />
                        <line x1="18.4" y1="5.6" x2="5.6" y2="18.4" />
                      </svg>
                    </div>
                    <div
                      className={styles.assetBadge}
                      title="Backpack Securities"
                    >
                      <svg
                        width="26"
                        height="26"
                        viewBox="0 0 24 24"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2L12 2Z"
                          fill="#fff5e5"
                        />
                      </svg>
                    </div>
                  </div>
                </div>
              </div>

              <div className={styles.featureCopy}>
                <h2 className={styles.featureTitle}>
                  Research tokenized
                  <br />
                  equities in one place
                </h2>
                <p className={styles.featureDesc}>
                  Overview, technicals, fundamentals, news, and events from
                  observed sources (xStocks, PreStocks, Backpack Securities,
                  Jupiter, Pyth, Yahoo Finance). Token prices and underlying
                  shares are clearly distinguished; unavailable data stays
                  unavailable.
                </p>
              </div>
            </article>

            {/* 2. Baskets Card (centered & balanced) */}
            <article className={styles.featureCard} data-reveal-section>
              <div className={styles.basketsVisual}>
                <div
                  className={`${styles.basketRail} ${styles.revealChips}`}
                  role="group"
                  aria-label="Basket presets"
                >
                  {presetBaskets.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={selectedBasketIndex === idx}
                      className={`${styles.basketTab} ${
                        selectedBasketIndex === idx
                          ? styles.basketTabActive
                          : ""
                      }`}
                      onClick={() => setSelectedBasketIndex(idx)}
                    >
                      <span className={styles.basketTabName}>
                        {shortBasketChipLabel(item.name)}
                      </span>
                      <span className={styles.basketTabMeta}>
                        {basketCategoryLabel(item.category)}
                      </span>
                    </button>
                  ))}
                  <Link
                    href="/basket/builder"
                    className={`${styles.basketTab} ${styles.basketTabCustom}`}
                  >
                    <span className={styles.basketTabName}>Custom</span>
                    <span className={styles.basketTabMeta}>2–12 assets</span>
                  </Link>
                </div>

                <div
                  className={`${styles.basketWidget} ${styles.revealWidget}`}
                  aria-label="Basket allocation preview"
                >
                  <div className={styles.basketWidgetHead}>
                    <span className={styles.basketWidgetTitle}>
                      {activeBasket?.name ?? "Stock basket"}
                    </span>
                    <span className={styles.leveragePill}>100%</span>
                  </div>

                  <div className={styles.basketBuyRow}>
                    <label className={styles.basketSearch}>
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <circle cx="11" cy="11" r="7" />
                        <line x1="20" y1="20" x2="16.65" y2="16.65" />
                      </svg>
                      <input
                        type="search"
                        value={basketQuery}
                        onChange={(e) => setBasketQuery(e.target.value)}
                        placeholder="Filter assets..."
                        aria-label="Filter basket assets"
                        className={styles.basketSearchInput}
                      />
                    </label>
                    <Link
                      href={
                        activeBasket
                          ? `/basket/${activeBasket.id}`
                          : "/basket/builder"
                      }
                      className={styles.basketBuyBtn}
                    >
                      Review
                    </Link>
                  </div>

                  <div className={styles.basketRows}>
                    {filteredBasketAssets.length > 0 ? (
                      filteredBasketAssets.map((item) => (
                        <div
                          key={item.asset.mint}
                          className={`${styles.basketAssetRow} ${styles.basketAnimRow}`}
                        >
                          <div className={styles.basketAssetInfo}>
                            <span className={styles.basketAssetName}>
                              {cleanAssetName(item.asset)}
                            </span>
                            <span className={styles.basketAssetTicker}>
                              {item.asset.symbol}
                            </span>
                          </div>
                          <span className={styles.basketAssetPct}>
                            {(item.weight / 100).toFixed(1)}%
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className={styles.basketEmptyRow}>
                        {loading
                          ? "Loading basket allocations…"
                          : basketQuery
                            ? "No matching constituents in this basket."
                            : "Select a curated basket or build a 2–12 asset allocation."}
                      </div>
                    )}
                  </div>

                  <div className={styles.basketSettlementRow}>
                    <span>{basketCountLabel}</span>
                    <span className={styles.basketSettlementBadge}>
                      Direct to your wallet
                    </span>
                  </div>
                </div>
              </div>

              <div className={styles.featureCopy}>
                <h2 className={styles.featureTitle}>
                  Curated &amp; custom
                  <br />
                  stock baskets
                </h2>
                <p className={styles.featureDesc}>
                  Invest in curated or custom stock baskets of 2–12 assets with
                  allocations totaling 100%. Outputs settle directly to your
                  wallet with no Kite custodial vault (baskets are allocation
                  definitions, not synthetic tokens).
                </p>
                <Link href="/basket/builder" className={styles.featureLink}>
                  Build a basket
                </Link>
              </div>
            </article>

            {/* 3. Vaultless Recurring Demo Card (Visual Workflow Diagram) */}
            <article
              id="recurring-demo"
              className={styles.featureCard}
              data-reveal-section
            >
              <div className={styles.workflowVisual}>
                <div className={`${styles.workflowChips} ${styles.revealChips}`}>
                  <span className={styles.chip}>Fully Automated</span>
                  <span className={styles.chip}>Stops when it needs to</span>
                </div>

                <div
                  className={`${styles.workflowDiagram} ${styles.revealWidget}`}
                  aria-label="Vaultless recurring workflow diagram"
                >
                  <div className={styles.wfStepCard}>
                    <div className={styles.wfStepLeft}>
                      <span className={styles.wfStepNum}>01</span>
                      <div>
                        <div className={styles.wfStepTitle}>Your wallet</div>
                        <div className={styles.wfStepSub}>
                          USDC stays in your wallet
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className={styles.wfConnectorV} aria-hidden="true" />

                  <div className={styles.wfStepCard}>
                    <div className={styles.wfStepLeft}>
                      <span className={styles.wfStepNum}>02</span>
                      <div>
                        <div className={styles.wfStepTitle}>Bounded plan</div>
                        <div className={styles.wfStepSub}>
                          100 USD / week · 12 weeks · 1,200 test USD limit
                        </div>
                      </div>
                    </div>
                    <span className={styles.wfGuardPill}>Kite Guard</span>
                  </div>

                  <svg
                    className={styles.wfBranchSvg}
                    viewBox="0 0 340 22"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M170 0 V11 M56 11 H284 M56 11 V22 M170 11 V22 M284 11 V22"
                      stroke="#042b23"
                      strokeOpacity="0.35"
                      strokeWidth="1.5"
                    />
                  </svg>

                  <div className={styles.wfOutputsGrid}>
                    <div className={styles.wfOutputCard}>
                      <div className={styles.wfOutputTicker}>AAPL</div>
                      <div className={styles.wfOutputLabel}>Wallet output</div>
                    </div>
                    <div className={styles.wfOutputCard}>
                      <div className={styles.wfOutputTicker}>NVDA</div>
                      <div className={styles.wfOutputLabel}>Wallet output</div>
                    </div>
                    <div className={styles.wfOutputCard}>
                      <div className={styles.wfOutputTicker}>TSLA</div>
                      <div className={styles.wfOutputLabel}>Wallet output</div>
                    </div>
                  </div>
                </div>
              </div>

              <div className={styles.featureCopy}>
                <h2 className={styles.featureTitle}>
                  Vaultless recurring
                </h2>
                <p className={styles.featureDesc}>
                  Set a schedule and each installment buys automatically from
                  your wallet. The DCA guard checks the market first and holds
                  the buy when the token trades above your price cap, or around
                  a corporate action when the price is unreliable. Funds stay in
                  your wallet until an installment is cleared.
                </p>
                <Link href="/sip#new-plan" className={styles.featureLink}>
                  Try recurring
                </Link>
              </div>
            </article>

            {/* 4. Self-Custody & Paper Mode Card */}
            <article
              id="self-custody"
              className={styles.featureCard}
              data-reveal-section
            >
              <div className={`${styles.custodyVisual} ${styles.revealWidget}`}>
                <div
                  className={styles.custodyFlow}
                  aria-label="Self-custody transaction flow"
                >
                  <div className={styles.custodyStep}>
                    <span className={styles.custodyNum}>1</span>
                    <span className={styles.custodyText}>
                      Review constituents, minimum outputs, fees &amp; tx count
                    </span>
                  </div>
                  <div className={styles.custodyStep}>
                    <span className={styles.custodyNum}>2</span>
                    <span className={styles.custodyText}>
                      Sign directly in your own wallet, no Kite custodial vault
                    </span>
                  </div>
                  <div className={styles.custodyStep}>
                    <span className={styles.custodyNum}>3</span>
                    <span className={styles.custodyText}>
                      Tokens settle directly to your wallet
                    </span>
                  </div>
                </div>

                <div className={styles.paperBanner}>
                  <div>
                    <div className={styles.paperBannerTitle}>Paper mode</div>
                    <div className={styles.paperBannerSub}>
                      Practice before connecting · No seeded holdings
                    </div>
                  </div>
                  <div className={styles.paperBannerCash}>$10,000.00</div>
                </div>
              </div>

              <div className={styles.featureCopy}>
                <h2 className={styles.featureTitle}>
                  How self-custody &amp;
                  <br />
                  paper mode work
                </h2>
                <p className={styles.featureDesc}>
                  Review constituents, minimum outputs, fees, and transaction
                  count before signing with your wallet. Practice in Paper mode
                  ($10,000 virtual cash, no seeded holdings) before connecting a
                  wallet.
                </p>
                <Link href="#faq" className={styles.featureLink}>
                  Read the FAQ
                </Link>
              </div>
            </article>
          </div>
        </section>

        {/* FAQ Section */}
        <section
          id="faq"
          className={`${styles.container} ${styles.faqSection}`}
          aria-labelledby="faq-heading"
          data-reveal-section
        >
          <h2 id="faq-heading" className={styles.faqHeading}>
            Frequently asked questions
          </h2>
          <div className={styles.faqColumns}>
            <div className={styles.faqColLeft}>
              {FAQ_LEFT.map(([question, answer]) => {
                const isOpen = Boolean(openFaq[question]);
                return (
                  <div
                    key={question}
                    className={`${styles.faqItem} ${isOpen ? styles.isOpen : ""}`}
                  >
                    <button
                      type="button"
                      className={styles.faqTrigger}
                      aria-expanded={isOpen}
                      onClick={() => toggleFaq(question)}
                    >
                      <span>{question}</span>
                      <PlusIcon className={styles.faqPlus} />
                    </button>
                    <div className={styles.faqAnswer}>
                      <div className={styles.faqAnswerInner}>
                        <p className={styles.faqAnswerText}>{answer}</p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className={styles.faqColRight}>
              {FAQ_RIGHT.map(([question, answer]) => {
                const isOpen = Boolean(openFaq[question]);
                return (
                  <div
                    key={question}
                    className={`${styles.faqItem} ${isOpen ? styles.isOpen : ""}`}
                  >
                    <button
                      type="button"
                      className={styles.faqTrigger}
                      aria-expanded={isOpen}
                      onClick={() => toggleFaq(question)}
                    >
                      <span>{question}</span>
                      <PlusIcon className={styles.faqPlus} />
                    </button>
                    <div className={styles.faqAnswer}>
                      <div className={styles.faqAnswerInner}>
                        <p className={styles.faqAnswerText}>{answer}</p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      {/* Unified Atmospheric Footer */}
      <footer className={styles.siteFooter} aria-label="Kite">
        <div className={styles.footerBgWrap} aria-hidden="true">
          <Image
            src="/images/landing/footer-forest.jpg"
            alt="Atmospheric deep forest landscape in soft morning mist, editorial photography"
            fill
            sizes="100vw"
            className={styles.footerBg}
          />
          <div className={styles.footerScrim} />
        </div>

        <div className={`${styles.container} ${styles.footerInner}`}>
          <div className={styles.footerCta}>
            <h2 className={styles.footerCtaHeading}>
              A better-informed next move. Starts here.
            </h2>
            <Link href="/app" className={styles.footerCtaBtn}>
              Explore Kite
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <line x1="5" y1="12" x2="19" y2="12" />
                <polyline points="13 6 19 12 13 18" />
              </svg>
            </Link>
          </div>

          <div className={styles.footerCtaRule} aria-hidden="true" />

          <div className={styles.footerGrid}>
            <div className={styles.footerBrandCol}>
              <Link href="/" className={styles.footerBrand} aria-label="Kite">
                <KiteGlyph fill="#d7e8df" width={34} height={26} />
                <span className={styles.brandWordmark}>Kite</span>
              </Link>
              <div className={styles.footerBrandRule} />
              <p className={styles.footerTagline}>
              Research, Trade and DCA in Commodities, Currencies and Crypto Baskets in a unified workspace. <br />Automated DCA with no upfront vault deposits. <br />
Your funds stay in your wallet until a buy clears and paused when spreads spike or markets turn bad.
</p>
            </div>

            <nav aria-label="Kite navigation">
              <ul className={styles.footerLinks}>
                <li>
                  <Link href="/markets">Markets</Link>
                </li>
                <li>
                  <Link href="/baskets">Baskets</Link>
                </li>
                <li>
                  <Link href="/sip">Recurring demo</Link>
                </li>
                <li>
                  <Link href="/portfolio">Portfolio</Link>
                </li>
              </ul>
            </nav>

            <nav aria-label="Legal navigation">
              <ul className={styles.footerLinks}>
                <li>
                  <Link href="/terms">Terms</Link>
                </li>
                <li>
                  <Link href="/privacy">Privacy</Link>
                </li>
                <li>
                  <Link href="/settings">Data controls</Link>
                </li>
                <li>
                  <PrivacyChoicesButton className={styles.footerPrivacyBtn} />
                </li>
              </ul>
            </nav>

            <div className={styles.footerLegalWrap}>
              <div className={styles.footerLegalRule} />
              <div className={styles.footerLegal}>
                <p>
                  Kite is an interface for tokenized equities on Solana. It is
                  not an exchange, broker, custodian, or investment advisor.
                  Token prices may differ from exchange share prices, and
                  pre-IPO tokens are speculative.
                </p>
                <p>
                  Recurring investing is a vaultless devnet demo using test KUSD
                  and test stock outputs. Live spot and basket purchases settle
                  on Solana mainnet to your wallet. Always do your own research
                  and review every transaction before signing.
                </p>
              </div>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
