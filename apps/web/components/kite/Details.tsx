"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  Check,
  Copy,
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  AlertOctagon,
  GitFork,
  Share2,
  Trash2,
  Scale,
  RefreshCw,
} from "lucide-react";
import {
  calculateBasket24hGrowth,
  calculateBasketRebalance,
  encodeBasketShareCode,
  formatSocialUrl,
  type BasketPerformance,
  type BasketTimeframe,
  type MarketAsset,
  type StockResearch,
} from "@kite/sdk";
import { useKite } from "./State";
import {
  AssetAvatar,
  Change,
  compactMoney,
  Empty,
  money,
} from "./MarketUI";
import { MarketStatus } from "./Discover";
import { ActualBasketPanel } from "../trading/ActualBasketPanel";
import { ActualTradePanel } from "../trading/ActualTradePanel";
import { useBaskets } from "./useBaskets";
import { useRouteCoverage } from "./useRouteHealth";
import { ResearchRange, StockResearchPanel } from "./StockResearch";
import { PaperSwap } from "./PaperSwap";
import { researchClient } from "./research-client";
import { BasketPerformancePanel } from "./BasketPerformancePanel";
import styles from "../trading/swap-tokens.module.css";

const TIMEFRAME_SHORT: Record<BasketTimeframe, string> = {
  "24h": "24H",
  "7d": "7D",
  "30d": "1M",
  "90d": "3M",
  "1y": "1Y",
  ytd: "YTD",
};

const MIX_PALETTE = [
  "var(--accent)",
  "var(--up)",
  "#4c8a72",
  "#84a98c",
  "#c9a227",
  "#6d7f78",
];

function formatSignedPct(value: number, digits = 2): string {
  const threshold = 0.5 * 10 ** -digits;
  const clean = Math.abs(value) < threshold ? 0 : value;
  return `${clean >= 0 ? "+" : ""}${clean.toFixed(digits)}%`;
}

function issuerLabel(issuer: MarketAsset["issuer"], customName?: string | null) {
  switch (issuer) {
    case "xstocks":
      return "xStocks";
    case "prestocks":
      return "PreStocks";
    case "ondo":
      return "Ondo RWA";
    case "backpack":
      return "Backpack";
    case "commodities":
      return "Commodities";
    case "tessera":
      return "Tessera";
    case "securitize":
      return "Securitize";
    default:
      return customName || "Tokenized";
  }
}

function kindLabel(kind: MarketAsset["kind"]) {
  switch (kind) {
    case "pre-ipo":
      return "Pre-IPO";
    case "etf":
      return "ETF";
    case "equity":
      return "Equity";
    case "commodity":
      return "Commodity";
    case "treasury":
      return "Treasury";
    default:
      return "Tokenized RWA";
  }
}

export function PaperTrade({ asset }: { asset: MarketAsset }) {
  const { paper, trade, swap, snapshot, hydrated, accountReadFailed } =
    useKite();
  const [tab, setTab] = useState<"buy" | "sell" | "swap">("buy");
  const [amount, setAmount] = useState("100");
  const [review, setReview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const side = tab === "sell" ? "sell" : "buy";
  const value = Number(amount);
  const quantity = asset.priceUsd ? value / asset.priceUsd : null;
  const position = paper.positions.find((p) => p.mint === asset.mint);
  const maxUsd =
    side === "buy"
      ? paper.cashUsd
      : (position?.quantity ?? 0) * (asset.priceUsd ?? 0);

  const submit = () => {
    setError(null);
    try {
      if (!review) {
        if (!Number.isFinite(value) || value <= 0)
          throw new Error("Enter a positive amount in USD.");
        if (side === "buy" && value > paper.cashUsd)
          throw new Error("This amount exceeds your paper cash balance.");
        if (
          side === "sell" &&
          (!position ||
            !asset.priceUsd ||
            value > position.quantity * asset.priceUsd + 0.00001)
        )
          throw new Error("This amount exceeds your paper holding.");
        setReview(true);
        return;
      }
      trade(asset, side, value);
      setReview(false);
      setAmount("");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Unable to record paper order.",
      );
      setReview(false);
    }
  };

  return (
    <div className={styles.swapPanel}>
      {asset.tradingHalted && (
        <div className="notice error" style={{ marginBottom: 0 }}>
          {asset.tradingNotice ??
            "The issuer has paused this asset. Paper trading is disabled."}
        </div>
      )}
      <div
        className="segmented"
        role="group"
        aria-label="Paper order mode"
        style={{ margin: 0 }}
      >
        {(["buy", "sell", "swap"] as const).map((modeTab) => (
          <button
            key={modeTab}
            type="button"
            className={tab === modeTab ? "active" : ""}
            aria-pressed={tab === modeTab}
            onClick={() => {
              setTab(modeTab);
              setReview(false);
              setError(null);
            }}
          >
            {modeTab === "buy"
              ? `Buy`
              : modeTab === "sell"
                ? `Sell`
                : "Swap"}
          </button>
        ))}
      </div>

      {tab === "swap" ? (
        <PaperSwap
          inline
          asset={asset}
          assets={snapshot?.assets ?? []}
          account={paper}
          onSwap={swap}
          disabled={!hydrated || accountReadFailed}
        />
      ) : (
        <>
          <div className={styles.swapBoxStack}>
            <div className={styles.swapCard}>
              <div className={styles.swapCardTop}>
                <label htmlFor="paper-amount">
                  {review ? "Confirm USD amount" : "Amount (Virtual USD)"}
                </label>
                <div className={styles.swapCardMeta}>
                  <span>
                    {side === "buy"
                      ? `Cash ${money(paper.cashUsd)}`
                      : `Held ${(position?.quantity ?? 0).toFixed(4)} ${asset.symbol}`}
                  </span>
                </div>
              </div>
              <div className={styles.swapCardMain}>
                <span className={styles.compactTrigger} style={{ cursor: "default" }}>
                  <span className={styles.compactSymbol}>USD</span>
                </span>
                <input
                  id="paper-amount"
                  className={styles.compactAmountInput}
                  inputMode="decimal"
                  type="number"
                  min="0.01"
                  step="0.01"
                  placeholder="0.00"
                  value={amount}
                  readOnly={review}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    setReview(false);
                    setError(null);
                  }}
                />
              </div>
              {!review && (
                <div className={styles.swapCardTop}>
                  <span>Quick amount</span>
                  <div className={styles.quickPills}>
                    {[25, 100, 250].map((v) => (
                      <button
                        key={v}
                        type="button"
                        className={styles.quickPill}
                        onClick={() => setAmount(String(v))}
                      >
                        ${v}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={styles.quickPill}
                      onClick={() =>
                        setAmount(String(Math.floor(maxUsd * 100) / 100))
                      }
                    >
                      Max
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className={styles.swapCard}>
              <div className={styles.swapCardTop}>
                <span>
                  {side === "buy"
                    ? `Estimated ${asset.symbol}`
                    : "Virtual cash returned"}
                </span>
                <span>{money(asset.priceUsd)} / token</span>
              </div>
              <div className={styles.swapCardMain}>
                <span className={styles.compactTrigger} style={{ cursor: "default" }}>
                  <span className={styles.compactSymbol}>
                    {side === "buy" ? asset.symbol : "USD"}
                  </span>
                </span>
                <div
                  className={styles.compactReceiveValue}
                  data-empty={!(value > 0 && asset.priceUsd)}
                >
                  {side === "buy"
                    ? quantity != null && Number.isFinite(quantity) && value > 0
                      ? quantity.toFixed(6)
                      : "0.00"
                    : value > 0
                      ? value.toFixed(2)
                      : "0.00"}
                </div>
              </div>
            </div>
          </div>

          {error && (
            <div className="notice error" role="alert" style={{ marginBottom: 0 }}>
              {error}
            </div>
          )}

          <div className={styles.actionRow}>
            <button
              className="btn full"
              onClick={submit}
              disabled={
                !hydrated ||
                accountReadFailed ||
                asset.tradingHalted ||
                !asset.priceUsd ||
                !(value > 0)
              }
            >
              {review ? (
                <>
                  <Check size={15} />
                  Confirm paper {side}
                </>
              ) : (
                <>
                  Review paper {side}
                  <ArrowUpRight size={15} />
                </>
              )}
            </button>
            {review && (
              <button
                type="button"
                className="btn secondary"
                onClick={() => setReview(false)}
              >
                Edit
              </button>
            )}
          </div>
          <p className="fineprint" style={{ marginTop: 0 }}>
            Simulated at latest market price · no fees, slippage, or real funds.
          </p>
        </>
      )}
    </div>
  );
}

export function StockDetail({ symbol }: { symbol: string }) {
  useEffect(() => {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(symbol)) return;
    const controller = new AbortController();
    // Begin the underlying lookup on navigation, independently of price hydration.
    void researchClient.load(symbol, controller.signal).catch(() => undefined);
    return () => controller.abort();
  }, [symbol]);

  const { snapshot, mode, setMode, watchlist, toggleWatch, paper } = useKite();
  const [copiedMint, setCopiedMint] = useState(false);
  const [research, setResearch] = useState<StockResearch | null>(null);
  const handleResearchChange = useCallback(
    (next: StockResearch | null) => setResearch(next),
    [],
  );

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("mode") === "actual")
      setMode("actual");
  }, [setMode]);

  const asset = snapshot?.assets.find(
    (a) => a.mint === symbol || a.symbol.toLowerCase() === symbol.toLowerCase(),
  );

  if (!asset)
    return (
      <>
        <Link href="/markets" className="back-link">
          <ArrowLeft size={14} />
          Back to markets
        </Link>
        <MarketStatus />
        <div className="panel">
          <Empty
            title={snapshot ? "Asset not available" : "Finding your asset"}
            description={
              snapshot
                ? "This asset is not in the current verified mainnet catalog. Browse the markets for available assets."
                : "Loading the live issuer catalog and the latest available prices."
            }
            action={
              <Link href="/markets" className="btn secondary">
                Explore markets
              </Link>
            }
          />
        </div>
      </>
    );

  const isLowLiquidity =
    asset.liquidityUsd !== null &&
    asset.liquidityUsd !== undefined &&
    Number.isFinite(asset.liquidityUsd) &&
    asset.liquidityUsd < 1000;

  const signedSpreadPct =
    asset.priceUsd != null &&
    asset.underlyingPriceUsd != null &&
    asset.underlyingPriceUsd > 0
      ? ((asset.priceUsd - asset.underlyingPriceUsd) /
          asset.underlyingPriceUsd) *
        100
      : null;

  const absSpreadPct =
    signedSpreadPct !== null ? Math.abs(signedSpreadPct) : null;
  const isSignificantDivergence = absSpreadPct !== null && absSpreadPct >= 10;
  const isModerateDivergence = absSpreadPct !== null && absSpreadPct >= 3;
  const isPremium = signedSpreadPct !== null && signedSpreadPct > 0;
  const issuerName = issuerLabel(asset.issuer, asset.coingeckoIssuerName);
  const lastBar = research?.bars.at(-1);
  const paperPos =
    mode === "paper"
      ? paper.positions.find((p) => p.mint === asset.mint)
      : undefined;
  const paperValueUsd =
    paperPos && paperPos.quantity > 0 && asset.priceUsd != null
      ? paperPos.quantity * asset.priceUsd
      : null;
  const paperUnrealizedUsd =
    paperPos && paperValueUsd != null
      ? (() => {
          const raw = paperValueUsd - paperPos.costBasisUsd;
          return Math.abs(raw) < 0.005 ? 0 : raw;
        })()
      : null;

  const copyMint = () => {
    void navigator.clipboard?.writeText(asset.mint);
    setCopiedMint(true);
    setTimeout(() => setCopiedMint(false), 1500);
  };

  return (
    <>
      <div className="detail-grid">
        <div className="detail-left-col">
          <div className="detail-header-zone">
          <div className="flex-between" style={{ gap: 12 }}>
            <Link
              href="/markets"
              className="back-link"
              style={{ marginBottom: 0 }}
            >
              <ArrowLeft size={14} />
              Markets
            </Link>
            <button
              className={`icon-btn ${watchlist.includes(asset.mint) ? "selected" : ""}`}
              aria-label={`${watchlist.includes(asset.mint) ? "Remove from" : "Add to"} watchlist`}
              aria-pressed={watchlist.includes(asset.mint)}
              onClick={() => toggleWatch(asset.mint)}
            >
              <Bookmark
                size={18}
                fill={watchlist.includes(asset.mint) ? "currentColor" : "none"}
              />
            </button>
          </div>

          <MarketStatus />

          <div className="detail-title">
            <AssetAvatar asset={asset} large />
            <div>
              <h1>{asset.name}</h1>
              <div className="detail-meta-row">
                <span className="badge">{asset.symbol}</span>
                <span>{issuerName}</span>
                <span>·</span>
                <span>{kindLabel(asset.kind)}</span>
                <button
                  type="button"
                  className="mint-chip"
                  onClick={copyMint}
                  title={`Copy mint address: ${asset.mint}`}
                >
                  {copiedMint ? (
                    <>
                      <Check size={11} className="up" /> Copied
                    </>
                  ) : (
                    <>
                      {asset.mint.slice(0, 4)}…{asset.mint.slice(-4)}
                      <Copy size={10} />
                    </>
                  )}
                </button>
                <a
                  href={`https://solscan.io/token/${asset.mint}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-link"
                  style={{ fontSize: 11 }}
                  aria-label="View token on Solscan"
                >
                  Solscan <ExternalLink size={11} />
                </a>
              </div>
            </div>
          </div>

          <section className="stock-hero-card" aria-label="Live token quote and metrics">
            <div className="stock-price-row">
              <div className="stock-price-main">
                <div className="detail-price">{money(asset.priceUsd)}</div>
                <div className="detail-price-caption">
                  <Change value={asset.change24hPct} />
                  <span className="muted">24h</span>
                  <span className="muted">·</span>
                  <span className="muted">
                    {asset.priceObservedAt
                      ? `Observed ${new Date(asset.priceObservedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                      : "Awaiting quote"}
                  </span>
                </div>
              </div>

              {asset.underlyingPriceUsd != null && (
                <div className="stock-underlying-box">
                  <div className="stock-underlying-top">
                    <span className="muted">
                      Real share ({asset.underlyingSymbol}):
                    </span>
                    <strong>{money(asset.underlyingPriceUsd)}</strong>
                  </div>
                  <div className="stock-underlying-sub">
                    <span>
                      {asset.isRealTimePyth
                        ? "Pyth Real-Time"
                        : asset.underlyingPriceSource === "jupiter-stock-data"
                          ? "via xStocks"
                          : asset.underlyingPriceSource === "coingecko-rwa"
                            ? "via CoinGecko"
                            : "via Pyth"}
                    </span>
                    {asset.underlyingConfidenceUsd ? (
                      <span>
                        ±$
                        {asset.underlyingConfidenceUsd < 0.01
                          ? asset.underlyingConfidenceUsd.toFixed(4)
                          : asset.underlyingConfidenceUsd.toFixed(2)}
                      </span>
                    ) : null}
                    {asset.underlyingPriceUpdatedAt ? (
                      <span>
                        ·{" "}
                        {new Date(
                          asset.underlyingPriceUpdatedAt,
                        ).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    ) : null}
                  </div>
                </div>
              )}
            </div>

            <dl className="stock-kpi-strip">
              <div>
                <dt>Share Spread</dt>
                <dd>
                  {signedSpreadPct !== null ? (
                    <span
                      className="spread-pill"
                      data-tone={
                        isModerateDivergence
                          ? "warn"
                          : absSpreadPct !== null && absSpreadPct < 1.5
                            ? "tight"
                            : "neutral"
                      }
                    >
                      {formatSignedPct(signedSpreadPct)}{" "}
                      {isPremium ? "prem" : "disc"}
                    </span>
                  ) : (
                    "Unavailable"
                  )}
                </dd>
              </div>
              <div>
                <dt>24h Volume</dt>
                <dd>{compactMoney(asset.volume24hUsd)}</dd>
              </div>
              <div>
                <dt>
                  <span>Solana TVL</span>
                  {isLowLiquidity && (
                    <span className="spread-pill" data-tone="warn">
                      Low
                    </span>
                  )}
                </dt>
                <dd style={isLowLiquidity ? { color: "var(--down)" } : undefined}>
                  {compactMoney(asset.liquidityUsd)}
                </dd>
              </div>
              <div>
                <dt>Token Market Cap</dt>
                <dd>{compactMoney(asset.marketCapUsd)}</dd>
              </div>
            </dl>
          </section>

          {(asset.tradingHalted || isSignificantDivergence || isLowLiquidity) && (
            <div
              className={`notice ${asset.tradingHalted || isLowLiquidity ? "error" : "warning"}`}
              role="alert"
              style={{ marginBottom: 0 }}
            >
              {asset.tradingHalted || isLowLiquidity ? (
                <AlertOctagon size={16} style={{ flexShrink: 0 }} />
              ) : (
                <AlertTriangle size={16} style={{ flexShrink: 0 }} />
              )}
              <div style={{ fontSize: 12, lineHeight: 1.5 }}>
                {asset.tradingHalted && (
                  <div>
                    <strong>Trading halted:</strong>{" "}
                    {asset.tradingNotice ??
                      "The issuer has paused trading for this token."}
                  </div>
                )}
                {isSignificantDivergence && signedSpreadPct !== null && (
                  <div>
                    <strong>
                      Price discrepancy ({Math.abs(signedSpreadPct).toFixed(1)}%{" "}
                      {isPremium ? "premium" : "discount"}):
                    </strong>{" "}
                    Token trades at {money(asset.priceUsd)} vs{" "}
                    {money(asset.underlyingPriceUsd)} underlying share.
                  </div>
                )}
                {isLowLiquidity && (
                  <div>
                    <strong>
                      Thin pool liquidity ({compactMoney(asset.liquidityUsd)} TVL):
                    </strong>{" "}
                    Market swaps may incur heavy slippage.
                  </div>
                )}
              </div>
            </div>
          )}
          </div>

          <div className="detail-body-zone">
            <StockResearchPanel
              key={asset.mint}
              asset={asset}
              compactOverview
              onResearchChange={handleResearchChange}
            />
          </div>
        </div>

        <div className="detail-right-col">
          <aside className="detail-buy-rail">
            <div className="panel trade-panel">
              <div className="trade-panel-head">
                <h2>Trade {asset.symbol}</h2>
                <span className={mode === "paper" ? "badge" : "badge lime"}>
                  {mode === "paper" ? "Paper" : "Mainnet"}
                </span>
              </div>
              {mode === "paper" ? (
                <PaperTrade key={asset.mint} asset={asset} />
              ) : asset.tradingHalted ? (
                <div className="notice error">
                  {asset.tradingNotice ??
                    "The issuer has paused trading for this asset."}
                </div>
              ) : (
                <ActualTradePanel key={asset.mint} asset={asset} />
              )}
              <div className="trade-panel-foot">
                <Link
                  href={`/sip?stock=${asset.mint}&mode=${mode}`}
                  className="text-link"
                >
                  {mode === "paper"
                    ? "Create recurring paper plan"
                    : "Set up recurring investment"}
                  <ArrowUpRight size={13} />
                </Link>
              </div>
            </div>
          </aside>

          <div className="detail-rail-info">
            {research ? (
              <section
                className="rail-card"
                aria-label="Session ranges and company facts"
              >
                <div className="rail-card-head">
                  <h3>Ranges &amp; Profile</h3>
                  {research.profile?.exchange && (
                    <span className="rail-card-meta">
                      {research.profile.exchange}
                    </span>
                  )}
                </div>
                <div className="rail-ranges-stack">
                  <ResearchRange
                    label="Latest session range"
                    low={lastBar?.low ?? null}
                    high={lastBar?.high ?? null}
                    current={lastBar?.close ?? null}
                    currency={research.profile?.currency ?? null}
                  />
                  <ResearchRange
                    label="52 week range"
                    low={research.technicals?.low52w ?? null}
                    high={research.technicals?.high52w ?? null}
                    current={lastBar?.close ?? null}
                    currency={research.profile?.currency ?? null}
                  />
                </div>
                {(research.profile?.sector || research.profile?.industry) && (
                  <dl className="rail-kv-list">
                    {research.profile?.sector && (
                      <div className="rail-kv-row">
                        <dt>Sector</dt>
                        <dd>{research.profile.sector}</dd>
                      </div>
                    )}
                    {research.profile?.industry && (
                      <div className="rail-kv-row">
                        <dt>Industry</dt>
                        <dd>{research.profile.industry}</dd>
                      </div>
                    )}
                  </dl>
                )}
                {research.news.length > 0 && (
                  <div className="rail-news-list" aria-label="Latest headlines">
                    {research.news.slice(0, 2).map((item) => (
                      <a
                        key={item.url}
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="rail-news-item"
                      >
                        <span>
                          {item.title}
                          <small>{item.publisher || "Company news"}</small>
                        </span>
                        <ExternalLink
                          size={12}
                          style={{ flexShrink: 0, marginTop: 2 }}
                        />
                      </a>
                    ))}
                  </div>
                )}
              </section>
            ) : (
              <section className="rail-card" aria-label="Ranges and profile">
                <div className="rail-card-head">
                  <h3>Ranges &amp; Profile</h3>
                  <span className="rail-card-meta">Loading…</span>
                </div>
              </section>
            )}

            <section className="rail-card" aria-label="Position and token custody">
              <div className="rail-card-head">
                <h3>
                  {paperPos && paperPos.quantity > 0
                    ? "Position & Custody"
                    : "Token & Custody"}
                </h3>
                <span className="rail-card-meta">
                  {issuerName} · {kindLabel(asset.kind)}
                </span>
              </div>
              {paperPos && paperPos.quantity > 0 && (
                <dl className="rail-kv-list">
                  <div className="rail-kv-row">
                    <dt>Paper shares</dt>
                    <dd>
                      {paperPos.quantity.toFixed(4)} {asset.symbol}
                    </dd>
                  </div>
                  <div className="rail-kv-row">
                    <dt>Market value</dt>
                    <dd>{money(paperValueUsd)}</dd>
                  </div>
                  {paperUnrealizedUsd !== null && (
                    <div className="rail-kv-row">
                      <dt>Unrealized P&amp;L</dt>
                      <dd className={paperUnrealizedUsd >= 0 ? "up" : "down"}>
                        {paperUnrealizedUsd >= 0 ? "+" : "-"}
                        {money(Math.abs(paperUnrealizedUsd))}
                      </dd>
                    </div>
                  )}
                </dl>
              )}
              <div className="rail-links-row">
                <a
                  href={`https://solscan.io/token/${asset.mint}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-link"
                >
                  Solscan <ExternalLink size={11} />
                </a>
                <a
                  href={
                    asset.sourceUrl ||
                    (asset.issuer === "prestocks"
                      ? "https://prestocks.com"
                      : "https://xstocks.com")
                  }
                  target="_blank"
                  rel="noreferrer"
                  className="text-link"
                >
                  Issuer disclosures <ExternalLink size={11} />
                </a>
              </div>
              <p className="rail-note">
                {asset.issuer === "prestocks"
                  ? "PreStocks tokenized private equity exposure · distinct from direct company shares."
                  : `Tokenized ${issuerName} asset on Solana · distinct from direct underlying ownership.`}
              </p>
            </section>
          </div>
        </div>
      </div>
    </>
  );
}

export function BasketDetail({ id }: { id: string }) {
  const router = useRouter();
  const basket = useBaskets(id).find((b) => b.id === id);
  const coverage = useRouteCoverage();
  const {
    paper,
    mode,
    tradeBasket,
    customBaskets,
    deleteCustomBasket,
    rebalancePaper,
  } = useKite();
  const [amount, setAmount] = useState("100");
  const [review, setReview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);
  const [rebalancing, setRebalancing] = useState(false);
  const [buyPreviewUsd, setBuyPreviewUsd] = useState<number | null>(null);

  const baselinePerf = useMemo(
    () => (basket ? calculateBasket24hGrowth(basket, 1000) : null),
    [basket],
  );
  const [perfState, setPerfState] = useState<{
    performance: BasketPerformance | null;
    timeframe: BasketTimeframe;
    amountUsd: number;
  }>({
    performance: baselinePerf,
    timeframe: "30d",
    amountUsd: 1000,
  });

  const handlePerfChange = useCallback(
    (
      performance: BasketPerformance,
      timeframe: BasketTimeframe,
      amountUsd: number,
    ) => {
      setPerfState({ performance, timeframe, amountUsd });
    },
    [],
  );

  if (!basket)
    return (
      <Empty
        title="Basket unavailable"
        description="Explore the available thematic baskets."
        action={
          <Link href="/baskets" className="btn">
            Explore baskets
          </Link>
        }
      />
    );

  const isCustom = Boolean(basket.isCustom);
  const customConfig = customBaskets.find((cb) => cb.id === basket.id);
  const creatorName = basket.source.creatorName || customConfig?.creatorName;
  const creatorSocial =
    basket.source.creatorSocial || customConfig?.creatorSocial;
  const formattedSocial = creatorSocial
    ? formatSocialUrl(creatorSocial)
    : undefined;

  const activePerf =
    perfState.performance?.basketId === basket.id
      ? perfState.performance
      : baselinePerf;
  const tfShort = TIMEFRAME_SHORT[perfState.timeframe] ?? "1M";

  const activeSplitUsd =
    mode === "actual" && buyPreviewUsd !== null && buyPreviewUsd > 0
      ? buyPreviewUsd
      : mode === "paper" && Number(amount) > 0
        ? Number(amount)
        : perfState.amountUsd;
  const splitSourceLabel =
    (mode === "actual" && buyPreviewUsd !== null && buyPreviewUsd > 0) ||
    (mode === "paper" && Number(amount) > 0)
      ? "order preview"
      : "simulator";

  const totalCount =
    basket.assets.length + basket.source.missingSymbols.length;
  const pricedAssets = basket.assets.filter(
    (asset) => asset.priceUsd != null && asset.priceUsd > 0,
  );
  const haltedCount = basket.assets.filter((asset) => asset.tradingHalted).length;
  const totalVolume24h = basket.assets.reduce(
    (sum, a) => sum + (a.volume24hUsd ?? 0),
    0,
  );

  const liquidAssets = basket.assets.filter(
    (a) => a.liquidityUsd !== null && Number.isFinite(a.liquidityUsd),
  );
  const weakestLiquidity =
    liquidAssets.length > 0
      ? liquidAssets.reduce((min, cur) =>
          (cur.liquidityUsd ?? Infinity) < (min.liquidityUsd ?? Infinity)
            ? cur
            : min,
        )
      : null;
  const isThinLiquidity =
    weakestLiquidity?.liquidityUsd != null &&
    weakestLiquidity.liquidityUsd < 1000;

  let spreadWeightedSum = 0;
  let spreadWeightTotal = 0;
  let spreadCount = 0;
  for (const item of basket.source.assets) {
    const a = item.asset;
    if (
      a.priceUsd != null &&
      a.priceUsd > 0 &&
      a.underlyingPriceUsd != null &&
      a.underlyingPriceUsd > 0
    ) {
      const pct =
        ((a.priceUsd - a.underlyingPriceUsd) / a.underlyingPriceUsd) * 100;
      spreadWeightedSum += pct * item.weight;
      spreadWeightTotal += item.weight;
      spreadCount++;
    }
  }
  const weightedSpreadPct =
    spreadWeightTotal > 0 ? spreadWeightedSum / spreadWeightTotal : null;

  const coverageEntry = coverage.find((c) => c.basketId === basket.id);
  const usdcCoverage = coverageEntry?.funding.find(
    (f) => f.symbol === "USDC",
  );

  const kindCounts = new Map<string, number>();
  for (const asset of basket.assets) {
    const label = kindLabel(asset.kind);
    kindCounts.set(label, (kindCounts.get(label) ?? 0) + 1);
  }
  const kindSummary = [...kindCounts.entries()]
    .map(([label, count]) => `${count} ${label}`)
    .join(" · ");

  const userHoldingsInBasket = basket.assets.map((a) => {
    const pos = paper.positions.find((p) => p.mint === a.mint);
    const price = a.priceUsd ?? 0;
    const valMicros = BigInt(
      Math.round((pos?.quantity ?? 0) * price * 1_000_000),
    );
    return { mint: a.mint, valueUsdMicros: valMicros };
  });

  const totalHeldMicros = userHoldingsInBasket.reduce(
    (sum, h) => sum + h.valueUsdMicros,
    BigInt(0),
  );

  let driftAnalysis: {
    plan: ReturnType<typeof calculateBasketRebalance>;
    hasDrift: boolean;
  } | null = null;

  if (totalHeldMicros > BigInt(0)) {
    try {
      const plan = calculateBasketRebalance({
        targets: basket.source.assets.map((a) => ({
          mint: a.asset.mint,
          weightBps: Math.round(a.weight),
        })),
        holdings: userHoldingsInBasket,
        cashUsdMicros: BigInt(0),
        thresholdBps: customConfig?.rebalanceRules?.driftThresholdBps ?? 200,
      });
      const hasDrift = plan.legs.some((l) => l.action !== "hold");
      driftAnalysis = { plan, hasDrift };
    } catch {
      driftAnalysis = null;
    }
  }

  const submitPaper = () => {
    setError(null);
    try {
      if (!review) {
        if (!(Number(amount) > 0) || Number(amount) > paper.cashUsd)
          throw new Error(
            "Enter an amount within your available paper balance.",
          );
        setReview(true);
        return;
      }
      tradeBasket(basket.source, Number(amount));
      setReview(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Paper purchase failed.");
      setReview(false);
    }
  };

  const handleShare = () => {
    if (!customConfig) return;
    const code = encodeBasketShareCode(customConfig);
    const url = `${window.location.origin}/basket/builder?import=${encodeURIComponent(code)}`;
    navigator.clipboard.writeText(url);
    setCopiedShare(true);
    setTimeout(() => setCopiedShare(false), 2500);
  };

  const handleDelete = () => {
    if (confirm(`Delete custom basket "${basket.name}"?`)) {
      deleteCustomBasket(basket.id);
      router.push("/baskets");
    }
  };

  const handleRebalance = () => {
    if (!customConfig) return;
    setRebalancing(true);
    try {
      rebalancePaper(customConfig);
    } finally {
      setRebalancing(false);
    }
  };

  return (
    <>
      <div className="detail-grid">
        <div className="detail-left-col">
          <div className="detail-header-zone">
          <div className="flex-between" style={{ gap: 12, flexWrap: "wrap" }}>
            <Link
              href="/baskets"
              className="back-link"
              style={{ marginBottom: 0 }}
            >
              <ArrowLeft size={14} />
              All baskets
            </Link>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <Link
                href={`/basket/builder?fork=${encodeURIComponent(basket.id)}`}
                className="btn secondary small"
                title="Fork this basket to customize allocations and components in Basket Builder"
              >
                <GitFork size={13} /> Fork &amp; Customize
              </Link>
              {isCustom && customConfig && (
                <>
                  <button
                    type="button"
                    className="btn secondary small"
                    onClick={handleShare}
                    title="Copy basket share link"
                  >
                    {copiedShare ? (
                      <Check size={13} className="up" />
                    ) : (
                      <Share2 size={13} />
                    )}
                    {copiedShare ? "Copied" : "Share"}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={handleDelete}
                    title="Delete this custom basket"
                  >
                    <Trash2 size={14} />
                  </button>
                </>
              )}
            </div>
          </div>

          <MarketStatus />

          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
                marginBottom: 8,
              }}
            >
              <span className="badge">{basket.source.ticker || "BASKET"}</span>
              {basket.source.category && (
                <span className="badge" style={{ textTransform: "capitalize" }}>
                  {basket.source.category}
                </span>
              )}
              {isCustom && <span className="badge lime">User Created</span>}
              {creatorName && (
                <span style={{ fontSize: 12, color: "var(--muted)" }}>
                  by{" "}
                  {formattedSocial ? (
                    <a
                      href={formattedSocial}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-link"
                      style={{ fontSize: 12, fontWeight: 600 }}
                    >
                      {creatorName}
                      <ExternalLink size={11} />
                    </a>
                  ) : (
                    <strong style={{ color: "var(--ink)" }}>
                      {creatorName}
                    </strong>
                  )}
                </span>
              )}
            </div>
            <h1 style={{ fontSize: 32, lineHeight: 1.15 }}>{basket.name}</h1>
            <p
              className="muted"
              style={{ marginTop: 8, maxWidth: 640, lineHeight: 1.6 }}
            >
              {basket.description}
            </p>
          </div>

          {/* Decisive Basket KPI Strip */}
          <div className="basket-kpi-grid" aria-label="Basket key metrics">
            <div className="basket-kpi-card">
              <div className="basket-kpi-label">
                <span>{tfShort} Return</span>
                {activePerf?.topGainer?.changePct != null && (
                  <span className="up" style={{ fontWeight: 600 }}>
                    Top {activePerf.topGainer.symbol}
                  </span>
                )}
              </div>
              <div
                className={`basket-kpi-value ${
                  activePerf?.changePct == null
                    ? ""
                    : activePerf.changePct >= 0
                      ? "up"
                      : "down"
                }`}
              >
                {activePerf?.changePct != null
                  ? formatSignedPct(activePerf.changePct)
                  : "—"}
              </div>
              <div className="basket-kpi-sub">
                {activePerf?.gainLossUsd != null
                  ? (() => {
                      const cleanPnl =
                        Math.abs(activePerf.gainLossUsd) < 0.005
                          ? 0
                          : activePerf.gainLossUsd;
                      return `${cleanPnl >= 0 ? "+" : "-"}${money(Math.abs(cleanPnl))} on ${money(activePerf.baseAmountUsd, 0)}`;
                    })()
                  : "Pending history"}
              </div>
            </div>

            <div className="basket-kpi-card">
              <div className="basket-kpi-label">
                <span>Liquidity &amp; Vol</span>
                {isThinLiquidity && (
                  <span className="spread-pill" data-tone="warn">
                    Thin pool
                  </span>
                )}
              </div>
              <div className="basket-kpi-value">
                {totalVolume24h > 0
                  ? compactMoney(totalVolume24h)
                  : "Unavailable"}
              </div>
              <div className="basket-kpi-sub">
                {weakestLiquidity?.liquidityUsd != null
                  ? `Min TVL ${compactMoney(weakestLiquidity.liquidityUsd)} (${weakestLiquidity.symbol})`
                  : "24h member volume"}
              </div>
            </div>

            <div className="basket-kpi-card">
              <div className="basket-kpi-label">
                <span>Share Alignment</span>
              </div>
              <div
                className="basket-kpi-value"
                style={
                  weightedSpreadPct !== null && Math.abs(weightedSpreadPct) >= 3
                    ? { color: "var(--warn)" }
                    : undefined
                }
              >
                {weightedSpreadPct !== null
                  ? formatSignedPct(weightedSpreadPct)
                  : "Unavailable"}
              </div>
              <div className="basket-kpi-sub">
                {weightedSpreadPct !== null
                  ? `${Math.abs(weightedSpreadPct) < 1.5 ? "Near parity" : "Avg spread"} (${spreadCount}/${basket.assets.length})`
                  : "No underlying share ref"}
              </div>
            </div>

            <div className="basket-kpi-card">
              <div className="basket-kpi-label">
                <span>Tradable Status</span>
              </div>
              <div
                className="basket-kpi-value"
                style={
                  haltedCount > 0 || pricedAssets.length < totalCount
                    ? { color: "var(--warn)" }
                    : { color: "var(--up)" }
                }
              >
                {pricedAssets.length} / {totalCount || "—"}
              </div>
              <div className="basket-kpi-sub">
                {haltedCount > 0
                  ? `${haltedCount} halted`
                  : usdcCoverage?.checkedAt != null
                    ? `USDC ${usdcCoverage.routable}/${usdcCoverage.total} routes${usdcCoverage.stale ? " · stale" : ""}`
                    : "Direct wallet tokens"}
              </div>
            </div>
          </div>
        </div>

        <div className="detail-body-zone">
          <BasketPerformancePanel
            key={basket.id}
            basket={basket}
            embedded
            hideAttribution
            hideMovers
            hideFooter
            onPerformanceChange={handlePerfChange}
          />

          {/* Drift Analysis and 1-Click Rebalance for Custom Baskets */}
          {isCustom &&
            customConfig &&
            totalHeldMicros > BigInt(0) &&
            driftAnalysis && (
              <section className="panel panel-pad">
                <div className="section-head" style={{ marginBottom: 12 }}>
                  <div
                    style={{ display: "flex", alignItems: "center", gap: 8 }}
                  >
                    <Scale
                      size={18}
                      className={driftAnalysis.hasDrift ? "down" : "up"}
                    />
                    <h3 style={{ margin: 0 }}>
                      Target vs Actual Portfolio Drift
                    </h3>
                  </div>
                  {mode === "paper" && driftAnalysis.hasDrift && (
                    <button
                      type="button"
                      className="btn secondary small"
                      onClick={handleRebalance}
                      disabled={rebalancing}
                    >
                      <RefreshCw
                        size={13}
                        className={rebalancing ? "spin" : ""}
                      />
                      1-Click Rebalance
                    </button>
                  )}
                </div>

                <p className="fineprint" style={{ margin: "0 0 12px" }}>
                  Held value: {money(Number(totalHeldMicros) / 1_000_000)} ·
                  Rebalance threshold:{" "}
                  {(
                    customConfig.rebalanceRules.driftThresholdBps / 100
                  ).toFixed(1)}
                  %
                </p>

                <div
                  style={{ display: "flex", flexDirection: "column", gap: 8 }}
                >
                  {driftAnalysis.plan.legs.map((leg) => {
                    const asset = basket.assets.find(
                      (a) => a.mint === leg.mint,
                    );
                    const driftBps = leg.currentWeightBps - leg.targetWeightBps;
                    return (
                      <div
                        key={leg.mint}
                        className="flex-between"
                        style={{
                          padding: "8px 12px",
                          background: "var(--raised)",
                          borderRadius: 8,
                          border: "1px solid var(--line)",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                          }}
                        >
                          {asset && <AssetAvatar asset={asset} small />}
                          <strong>
                            {asset?.symbol ?? leg.mint.slice(0, 4)}
                          </strong>
                        </div>
                        <div style={{ textAlign: "right" }}>
                          <span style={{ fontSize: 12 }}>
                            Current {(leg.currentWeightBps / 100).toFixed(1)}% ·
                            Target {(leg.targetWeightBps / 100).toFixed(1)}%
                          </span>
                          <span
                            style={{
                              display: "block",
                              fontSize: 11,
                              fontWeight: 600,
                              color:
                                Math.abs(driftBps) < 50
                                  ? "var(--muted)"
                                  : driftBps > 0
                                    ? "var(--up)"
                                    : "var(--down)",
                            }}
                          >
                            {driftBps > 0
                              ? `+${(driftBps / 100).toFixed(1)}% Overweight`
                              : driftBps < 0
                                ? `${(driftBps / 100).toFixed(1)}% Underweight`
                                : "Balanced"}
                            {leg.action !== "hold" &&
                              ` (${leg.action.toUpperCase()})`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

          {/* Unified Holdings & Live Health Table */}
          <section className="holdings-panel" aria-label="Basket holdings and health">
            <div className="holdings-panel-head">
              <h3>Holdings &amp; Live Health</h3>
              <span className="badge">
                Split on {money(activeSplitUsd, 0)} ({splitSourceLabel})
              </span>
            </div>

            {basket.source.assets.length ? (
              <div className="holdings-table-wrap">
                <table className="holdings-table">
                  <thead>
                    <tr>
                      <th scope="col">Asset</th>
                      <th scope="col" className="num">
                        Weight &amp; Split
                      </th>
                      <th scope="col" className="num">
                        Token Price
                      </th>
                      <th scope="col" className="num">
                        {tfShort} Return
                      </th>
                      <th scope="col" className="num">
                        Pool TVL &amp; 24h Vol
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {basket.source.assets.map(({ asset, weight }) => {
                      const perfItem = activePerf?.constituents.find(
                        (c) => c.mint === asset.mint || c.symbol === asset.symbol,
                      );
                      const isGainer =
                        activePerf?.topGainer?.symbol === asset.symbol;
                      const isLoser =
                        activePerf?.topLoser?.symbol === asset.symbol &&
                        basket.assets.length > 1;
                      const splitDollar = (activeSplitUsd * weight) / 10_000;
                      const itemSpreadPct =
                        asset.priceUsd != null &&
                        asset.underlyingPriceUsd != null &&
                        asset.underlyingPriceUsd > 0
                          ? ((asset.priceUsd - asset.underlyingPriceUsd) /
                              asset.underlyingPriceUsd) *
                            100
                          : null;
                      const thinPool =
                        asset.liquidityUsd !== null &&
                        asset.liquidityUsd < 1000;

                      return (
                        <tr key={asset.mint}>
                          <td>
                            <Link
                              href={`/stock/${encodeURIComponent(asset.mint)}`}
                              className="holding-asset-link"
                            >
                              <AssetAvatar asset={asset} small />
                              <div className="holding-asset-meta">
                                <div className="holding-asset-top">
                                  <strong>{asset.symbol}</strong>
                                  {isGainer && (
                                    <span className="perf-driver-pill top">
                                      Top
                                    </span>
                                  )}
                                  {isLoser && (
                                    <span className="perf-driver-pill drag">
                                      Drag
                                    </span>
                                  )}
                                  {asset.tradingHalted && (
                                    <span className="spread-pill" data-tone="warn">
                                      Paused
                                    </span>
                                  )}
                                  {thinPool && (
                                    <span className="spread-pill" data-tone="warn">
                                      Low TVL
                                    </span>
                                  )}
                                </div>
                                <span className="holding-subline">
                                  {asset.name}
                                </span>
                              </div>
                            </Link>
                          </td>
                          <td className="num">
                            <div>
                              <strong>{(weight / 100).toFixed(1)}%</strong>{" "}
                              <span className="muted">
                                ({money(splitDollar)})
                              </span>
                            </div>
                            <div
                              className="allocation-bar"
                              style={{ marginLeft: "auto", width: 88 }}
                            >
                              <i style={{ width: `${weight / 100}%` }} />
                            </div>
                          </td>
                          <td className="num">
                            <div>
                              <strong>{money(asset.priceUsd)}</strong>
                            </div>
                            {itemSpreadPct !== null ? (
                              <span
                                className="holding-subline"
                                style={{
                                  maxWidth: "none",
                                  color:
                                    Math.abs(itemSpreadPct) >= 3
                                      ? "var(--warn)"
                                      : "var(--muted)",
                                }}
                              >
                                Ref {money(asset.underlyingPriceUsd)} (
                                {formatSignedPct(itemSpreadPct, 1)})
                              </span>
                            ) : (
                              <span className="holding-subline" style={{ maxWidth: "none" }}>
                                {issuerLabel(asset.issuer, asset.coingeckoIssuerName)}
                              </span>
                            )}
                          </td>
                          <td className="num">
                            <div>
                              <Change value={perfItem?.changePct ?? asset.change24hPct} />
                            </div>
                            {perfItem?.contributionPct != null && (
                              <span className="holding-subline" style={{ maxWidth: "none" }}>
                                {formatSignedPct(perfItem.contributionPct)} contrib
                              </span>
                            )}
                          </td>
                          <td className="num">
                            <div
                              style={
                                thinPool ? { color: "var(--down)" } : undefined
                              }
                            >
                              <strong>
                                {asset.liquidityUsd != null
                                  ? `${compactMoney(asset.liquidityUsd)} TVL`
                                  : "TVL —"}
                              </strong>
                            </div>
                            <span className="holding-subline" style={{ maxWidth: "none" }}>
                              {asset.volume24hUsd != null
                                ? `${compactMoney(asset.volume24hUsd)} 24h`
                                : "Vol —"}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty
                title="Catalog still loading"
                description="Basket components are resolved against the issuer’s live mainnet catalog."
              />
            )}

            {(basket.source.missingSymbols.length > 0 ||
              !!basket.source.unpricedSymbols?.length) && (
              <div style={{ padding: "12px 18px", borderTop: "1px solid var(--line)" }}>
                {basket.source.missingSymbols.length > 0 && (
                  <p className="fineprint" style={{ marginTop: 0 }}>
                    Not currently in catalog:{" "}
                    {basket.source.missingSymbols.join(", ")}. Target weights
                    remain preserved until available.
                  </p>
                )}
                {!!basket.source.unpricedSymbols?.length && (
                  <p className="fineprint" style={{ marginTop: 4 }}>
                    Awaiting token-market prices for{" "}
                    {basket.source.unpricedSymbols.join(", ")}.
                  </p>
                )}
              </div>
            )}
          </section>
          </div>
        </div>

        <div className="detail-right-col">
          <aside className="detail-buy-rail">
            <div className="panel trade-panel">
              <div className="trade-panel-head">
                <h2>Buy {basket.source.ticker || "basket"}</h2>
                <span className={mode === "paper" ? "badge" : "badge lime"}>
                  {mode === "paper" ? "Paper" : "Mainnet"}
                </span>
              </div>
              {mode === "paper" ? (
                <div className={styles.swapPanel}>
                  <div className={styles.swapCard}>
                    <div className={styles.swapCardTop}>
                      <label htmlFor="basket-amount">
                        {review
                          ? "Confirm paper allocation"
                          : "Allocation (Virtual USD)"}
                      </label>
                      <div className={styles.swapCardMeta}>
                        <span>Cash {money(paper.cashUsd)}</span>
                      </div>
                    </div>
                    <div className={styles.swapCardMain}>
                      <span
                        className={styles.compactTrigger}
                        style={{ cursor: "default" }}
                      >
                        <span className={styles.compactSymbol}>USD</span>
                      </span>
                      <input
                        id="basket-amount"
                        className={styles.compactAmountInput}
                        inputMode="decimal"
                        type="number"
                        min="0.01"
                        step="0.01"
                        placeholder="0.00"
                        value={amount}
                        readOnly={review}
                        onChange={(e) => setAmount(e.target.value)}
                      />
                    </div>
                    {!review && (
                      <div className={styles.swapCardTop}>
                        <span>Quick amount</span>
                        <div className={styles.quickPills}>
                          {[50, 100, 250].map((v) => (
                            <button
                              key={v}
                              type="button"
                              className={styles.quickPill}
                              onClick={() => setAmount(String(v))}
                            >
                              ${v}
                            </button>
                          ))}
                          <button
                            type="button"
                            className={styles.quickPill}
                            onClick={() =>
                              setAmount(
                                String(Math.floor(paper.cashUsd * 100) / 100),
                              )
                            }
                          >
                            Max
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className={styles.quoteReviewBox}>
                    <dl className={styles.quoteReviewList}>
                      <div>
                        <dt>Components</dt>
                        <dd>{basket.assets.length} assets</dd>
                      </div>
                      <div>
                        <dt>Avg. per asset</dt>
                        <dd>
                          {basket.assets.length && Number(amount) > 0
                            ? money(Number(amount) / basket.assets.length)
                            : "—"}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {error && (
                    <div
                      className="notice error"
                      role="alert"
                      style={{ marginBottom: 0 }}
                    >
                      {error}
                    </div>
                  )}

                  <div className={styles.actionRow}>
                    <button
                      className="btn full"
                      disabled={!basket.available || !(Number(amount) > 0)}
                      onClick={submitPaper}
                    >
                      {review ? (
                        <>
                          <Check size={15} />
                          Confirm paper allocation
                        </>
                      ) : (
                        <>
                          Review paper allocation
                          <ArrowUpRight size={14} />
                        </>
                      )}
                    </button>
                    {review && (
                      <button
                        type="button"
                        className="btn secondary"
                        onClick={() => setReview(false)}
                      >
                        Edit
                      </button>
                    )}
                  </div>
                  <p className="fineprint" style={{ marginTop: 0 }}>
                    Simulated buy across every constituent · virtual funds only.
                  </p>
                </div>
              ) : (
                <ActualBasketPanel
                  key={basket.source.id}
                  basket={basket.source}
                  onAmountPreviewUsd={setBuyPreviewUsd}
                />
              )}
              <div className="trade-panel-foot">
                <Link
                  href={`/sip?basket=${id}&mode=${mode}`}
                  className="text-link"
                >
                  {mode === "paper"
                    ? "Create recurring paper plan"
                    : "Set up recurring investment"}{" "}
                  <ArrowUpRight size={13} />
                </Link>
                {mode === "actual" && (
                  <div className="trade-panel-custody">
                    <ShieldCheck size={14} />
                    <span>Direct wallet tokens · no Kite vault.</span>
                  </div>
                )}
              </div>
            </div>
          </aside>

          <div className="detail-rail-info">
            {basket.source.assets.length > 0 && (
              <section className="rail-card" aria-label="Allocation mix">
                <div className="rail-card-head">
                  <h3>
                    {isCustom ? "Custom weights" : "Equal weight"} ·{" "}
                    {basket.assets.length} constituents
                  </h3>
                  <span className="rail-card-meta">
                    {kindSummary || "Tokenized equities"}
                  </span>
                </div>
                <div className="basket-mix-bar" aria-hidden="true">
                  {basket.source.assets.map(({ asset, weight }, idx) => (
                    <span
                      key={asset.mint}
                      title={`${asset.symbol} · ${(weight / 100).toFixed(1)}%`}
                      style={{
                        width: `${Math.max(1, weight / 100)}%`,
                        background: MIX_PALETTE[idx % MIX_PALETTE.length],
                      }}
                    />
                  ))}
                </div>
                <div className="basket-mix-legend">
                  {basket.source.assets.map(({ asset, weight }, idx) => (
                    <span className="basket-mix-item" key={asset.mint}>
                      <i
                        className="basket-mix-dot"
                        style={{
                          background: MIX_PALETTE[idx % MIX_PALETTE.length],
                        }}
                      />
                      <span>
                        {asset.symbol} {(weight / 100).toFixed(1)}%
                      </span>
                    </span>
                  ))}
                </div>
              </section>
            )}

            <section
              className="rail-card"
              aria-label="Drivers and execution details"
            >
              <div className="rail-card-head">
                <h3>Drivers &amp; Custody</h3>
                <span className="rail-card-meta">{tfShort} snapshot</span>
              </div>

              {(activePerf?.topGainer?.changePct != null ||
                (activePerf?.topLoser?.changePct != null &&
                  activePerf.topLoser.symbol !==
                    activePerf.topGainer?.symbol)) && (
                <div className="rail-drivers-grid">
                  {activePerf?.topGainer?.changePct != null && (
                    <div className="rail-driver-box">
                      <span className="rail-driver-label">Top mover</span>
                      <div className="rail-driver-value">
                        <span>{activePerf.topGainer.symbol}</span>
                        <span
                          className={
                            activePerf.topGainer.changePct >= 0 ? "up" : "down"
                          }
                        >
                          {formatSignedPct(activePerf.topGainer.changePct)}
                        </span>
                      </div>
                      {activePerf.topGainer.contributionPct != null && (
                        <span className="rail-driver-sub">
                          {formatSignedPct(
                            activePerf.topGainer.contributionPct,
                          )}{" "}
                          contrib
                        </span>
                      )}
                    </div>
                  )}
                  {activePerf?.topLoser?.changePct != null &&
                    activePerf.topLoser.symbol !==
                      activePerf.topGainer?.symbol && (
                      <div className="rail-driver-box">
                        <span className="rail-driver-label">Drag</span>
                        <div className="rail-driver-value">
                          <span>{activePerf.topLoser.symbol}</span>
                          <span
                            className={
                              activePerf.topLoser.changePct >= 0
                                ? "up"
                                : "down"
                            }
                          >
                            {formatSignedPct(activePerf.topLoser.changePct)}
                          </span>
                        </div>
                        {activePerf.topLoser.contributionPct != null && (
                          <span className="rail-driver-sub">
                            {formatSignedPct(
                              activePerf.topLoser.contributionPct,
                            )}{" "}
                            contrib
                          </span>
                        )}
                      </div>
                    )}
                </div>
              )}

              <dl className="rail-kv-list">
                {mode === "paper" && totalHeldMicros > BigInt(0) && (
                  <div className="rail-kv-row">
                    <dt>Your paper holdings</dt>
                    <dd>{money(Number(totalHeldMicros) / 1_000_000)}</dd>
                  </div>
                )}
                <div className="rail-kv-row">
                  <dt>Weakest pool</dt>
                  <dd
                    style={
                      isThinLiquidity ? { color: "var(--down)" } : undefined
                    }
                  >
                    {weakestLiquidity?.liquidityUsd != null
                      ? `${weakestLiquidity.symbol} · ${compactMoney(weakestLiquidity.liquidityUsd)}`
                      : "Unavailable"}
                  </dd>
                </div>
                <div className="rail-kv-row">
                  <dt>USDC routes</dt>
                  <dd>
                    {usdcCoverage?.checkedAt != null
                      ? `${usdcCoverage.routable}/${usdcCoverage.total} routable${usdcCoverage.stale ? " (stale)" : ""}`
                      : "Checked at review"}
                  </dd>
                </div>
              </dl>

              <p className="rail-note">
                Direct wallet tokens — no Kite vault. Pyth reference prices &amp;
                Weighted Largest-Remainder split; purchases settle via 1 atomic
                transaction or an ordered Jito bundle verified at review.
              </p>
            </section>
          </div>
        </div>
      </div>
    </>
  );
}
