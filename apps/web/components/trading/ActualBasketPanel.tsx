"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import {
  BASE_SWAP_TOKENS,
  MAINNET_USDC_MINT,
  fromTokenAmount,
  basketInputDebitBounds,
  maxSwapAmount,
  type BasketPurchaseOrder,
  type MarketBasket,
} from "@kite/sdk";
import { SwapTokenSelector } from "./SwapTokenSelector";
import { useWalletPortfolio } from "./useWalletPortfolio";
import {
  useComposedTransaction,
  TransactionFeedback,
} from "./useComposedTransaction";
import { kiteClient } from "../kite/api-client";
import { RouteHealthReport } from "../kite/RouteHealth";
import { useRouteHealth } from "../kite/useRouteHealth";
import { MAINNET_SOL_MINT, MAINNET_USDT_MINT } from "@kite/sdk";
import styles from "./swap-tokens.module.css";

const SLIPPAGE_OPTIONS = [
  { value: "50", label: "0.5%" },
  { value: "100", label: "1%" },
  { value: "200", label: "2%" },
  { value: "300", label: "3%" },
] as const;

export function ActualBasketPanel({
  basket,
  onAmountPreviewUsd,
}: {
  basket: MarketBasket;
  onAmountPreviewUsd?: (usd: number | null) => void;
}) {
  const flow = useComposedTransaction(),
    { auth } = flow;
  const balances = useWalletPortfolio(auth.walletAddress);
  const [token, setToken] = useState(
      BASE_SWAP_TOKENS.find((t) => t.mint === MAINNET_USDC_MINT)!,
    ),
    [amount, setAmount] = useState(""),
    [slippage, setSlippage] = useState("100");
  const [order, setOrder] = useState<BasketPurchaseOrder | null>(null),
    [quoting, setQuoting] = useState(false),
    [now, setNow] = useState(Date.now());
  const revision = useRef(0);
  const allocationKey = basket.assets
    .map(({ asset, weight }) => `${asset.mint}:${weight}`)
    .join("|");
  const signingVersionsKey = auth.supportedTransactionVersions.join(",");
  useEffect(() => {
    revision.current++;
    setOrder(null);
  }, [
    basket.id,
    allocationKey,
    token.mint,
    amount,
    slippage,
    auth.walletAddress,
    signingVersionsKey,
  ]);
  useEffect(() => {
    if (flow.confirmedBundleRevision > 0) balances.refresh();
  }, [flow.confirmedBundleRevision, balances.refresh]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const routeInput =
    Number(amount) > 0 &&
    [MAINNET_USDC_MINT, MAINNET_USDT_MINT, MAINNET_SOL_MINT].includes(
      token.mint,
    )
      ? {
          inputMint: token.mint,
          amount,
          slippageBps: Number(slippage),
          basketId: basket.id,
          allocations:
            basket.isCustom && !basket.id.startsWith("creator-")
              ? basket.assets.map(({ asset, weight }) => ({
                  mint: asset.mint,
                  weightBps: Math.round(weight),
                }))
              : undefined,
        }
      : null;
  const routeHealth = useRouteHealth(routeInput);
  const disabled = quoting || flow.busy || flow.pending;
  const selectedHolding = balances.portfolio?.holdings.find(
    (holding) => holding.mint === token.mint,
  );
  const availableAmount = selectedHolding
    ? maxSwapAmount(selectedHolding)
    : token.mint === MAINNET_USDC_MINT
      ? balances.portfolio?.usdcBalance ?? "0"
      : "0";
  const tokenPriceUsd =
    token.priceUsd ??
    (token.mint === MAINNET_USDC_MINT || token.mint === MAINNET_USDT_MINT
      ? 1
      : null);
  const availableUsd =
    tokenPriceUsd === null ? null : Number(availableAmount) * tokenPriceUsd;
  const enteredUsd =
    tokenPriceUsd !== null && Number(amount) > 0
      ? Number(amount) * tokenPriceUsd
      : null;
  useEffect(() => {
    onAmountPreviewUsd?.(enteredUsd);
  }, [enteredUsd, onAmountPreviewUsd]);
  const suggestedUsd =
    availableUsd !== null && Number.isFinite(availableUsd) && availableUsd > 0
      ? Math.min(
          Math.floor(availableUsd / 10) * 10,
          Math.max(
            basket.assets.length * 10,
            Math.ceil((availableUsd * 0.1) / 10) * 10,
          ),
        )
      : 0;
  const suggestedAmount = suggestedUsd > 0 ? suggestedUsd / tokenPriceUsd! : null;
  const suggestedDisplay = suggestedAmount
    ? suggestedAmount.toFixed(6).replace(/0+$/, "").replace(/\.$/, "")
    : null;
  async function review() {
    if (disabled || routeHealth.loading || !auth.walletAddress) return;
    const requestRevision = revision.current;
    setQuoting(true);
    setOrder(null);
    flow.setMessage("");
    try {
      const value = await kiteClient.requestBasketOrder({
        basketId: basket.id,
        inputMint: token.mint,
        amount,
        taker: auth.walletAddress,
        slippageBps: Number(slippage),
        supportedTransactionVersions: auth.supportedTransactionVersions,
        customAllocations:
          basket.isCustom && !basket.id.startsWith("creator-")
            ? basket.assets.map((a) => ({
                mint: a.asset.mint,
                weightBps: Math.round(a.weight),
              }))
            : undefined,
      });
      if (requestRevision === revision.current) setOrder(value);
    } catch (e) {
      if (requestRevision === revision.current)
        flow.setMessage(
          e instanceof Error
            ? e.message
            : "Unable to quote the complete basket.",
        );
    } finally {
      setQuoting(false);
    }
  }
  const orderSeconds = order
    ? Math.max(0, Math.ceil((order.expiresAt - now) / 1000))
    : 0;

  return (
    <section
      className={styles.swapPanel}
      aria-label="Review basket purchase"
    >
      {auth.walletAddress && (
        <div className={styles.compactHeader}>
          <span className="muted" style={{ fontSize: 11 }}>
            {basket.assets.length} direct wallet tokens
          </span>
          <div className={styles.walletChip} title={auth.walletAddress}>
            <span className={styles.walletDot} aria-hidden="true" />
            <span>
              {auth.walletAddress.slice(0, 4)}…{auth.walletAddress.slice(-4)}
            </span>
            <button
              type="button"
              className={styles.compactRefresh}
              aria-label="Refresh wallet balances"
              title="Refresh wallet balances"
              disabled={balances.loading || disabled}
              onClick={balances.refresh}
            >
              <RefreshCw
                size={12}
                className={balances.loading ? "spin" : ""}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      )}

      <div className={styles.swapCard}>
        <div className={styles.swapCardTop}>
          <label htmlFor="basket-pay-amount">Pay with</label>
          <div className={styles.swapCardMeta}>
            <span>
              {auth.walletAddress
                ? balances.loading
                  ? "Reading wallet…"
                  : `Avail ${availableAmount} ${token.symbol}`
                : "Connect wallet"}
            </span>
            <span className={styles.quickPills}>
              {suggestedDisplay && (
                <button
                  type="button"
                  className={styles.quickPill}
                  disabled={disabled}
                  aria-label={`Use suggested amount ${suggestedDisplay} ${token.symbol}`}
                  onClick={() => setAmount(suggestedDisplay)}
                >
                  {suggestedDisplay}
                </button>
              )}
              {Number(availableAmount) > 0 && (
                <button
                  type="button"
                  className={styles.quickPill}
                  disabled={disabled}
                  onClick={() => setAmount(availableAmount)}
                >
                  Max
                </button>
              )}
            </span>
          </div>
        </div>
        <div className={styles.swapCardMain}>
          <SwapTokenSelector
            compact
            label="Pay with"
            token={token}
            otherMint=""
            disabled={disabled}
            onChange={setToken}
            holdings={balances.portfolio?.holdings}
            walletConnected={Boolean(auth.walletAddress)}
            balancesLoading={balances.loading}
          />
          <input
            id="basket-pay-amount"
            className={styles.compactAmountInput}
            inputMode="decimal"
            name="basket-amount"
            autoComplete="off"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            maxLength={40}
            disabled={disabled}
            placeholder="0.00"
          />
        </div>
        {enteredUsd !== null && (
          <div className={styles.swapCardTop}>
            <span>
              ~${enteredUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })}{" "}
              across {basket.assets.length} stocks
            </span>
            {basket.assets.length > 0 && (
              <span>
                ~$
                {(enteredUsd / basket.assets.length).toLocaleString("en-US", {
                  maximumFractionDigits: 2,
                })}{" "}
                avg
              </span>
            )}
          </div>
        )}
      </div>

      <div className={styles.slippageRow}>
        <span className={styles.slippageLabel}>Max slippage / asset</span>
        <div
          className={styles.slippagePills}
          role="group"
          aria-label="Maximum slippage per asset"
        >
          {SLIPPAGE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              disabled={disabled}
              aria-pressed={slippage === opt.value}
              onClick={() => setSlippage(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <RouteHealthReport compact input={routeInput} {...routeHealth} />

      {!order &&
        enteredUsd !== null &&
        basket.assets.length > 0 && (
          <div className={styles.splitPreview} aria-label="Allocation split preview">
            {basket.assets.slice(0, 6).map(({ asset, weight }) => (
              <span className={styles.splitChip} key={asset.mint}>
                <span>{asset.symbol}</span>
                <strong>
                  $
                  {((enteredUsd * weight) / 10_000).toLocaleString("en-US", {
                    maximumFractionDigits: 2,
                  })}
                </strong>
              </span>
            ))}
            {basket.assets.length > 6 && (
              <span className={styles.splitChip}>
                +{basket.assets.length - 6} more
              </span>
            )}
          </div>
        )}

      {order && (
        <div className={styles.quoteReviewBox}>
          {"kind" in order && order.kind === "bundle" ? (
            <div className="notice warning" role="note" style={{ marginBottom: 0, padding: "9px 11px", fontSize: 11 }}>
              <div>
                <strong>
                  {order.transactions.length} V{order.transactionVersion}{" "}
                  transactions · Jito bundle · Tip {order.tipLamports / 1e9} SOL
                </strong>
                <p style={{ marginTop: 4 }}>{order.atomicityWarning}</p>
              </div>
            </div>
          ) : (
            <div className={styles.swapCardTop} style={{ color: "var(--up)", fontWeight: 600 }}>
              <span>1 atomic V{order.transactionVersion} tx · No Jito tip</span>
              <span>{orderSeconds}s</span>
            </div>
          )}
          <div className={styles.outputsGrid} aria-label="Minimum received per asset">
            {order.outputs.map((output) => (
              <div className={styles.outputCell} key={output.mint}>
                <span>
                  {output.symbol}
                  {output.mint === order.inputMint ? " · kept" : ""}
                </span>
                <strong>
                  {fromTokenAmount(output.minimumAmount, output.decimals)}
                </strong>
              </div>
            ))}
          </div>
          <dl className={styles.quoteReviewList}>
            <div>
              <dt>Max spend</dt>
              <dd>
                {fromTokenAmount(
                  order.inputMint === MAINNET_SOL_MINT
                    ? order.inAmount
                    : basketInputDebitBounds(BigInt(order.inAmount)).maximum.toString(),
                  order.inputDecimals,
                )}{" "}
                {token.symbol}
              </dd>
            </div>
            <div>
              <dt>Priority fee cap</dt>
              <dd>{order.priorityFeeLamports / 1e9} SOL + rent</dd>
            </div>
          </dl>
          <div className={styles.actionRow}>
            <button
              className="btn"
              disabled={
                disabled ||
                !auth.supportedTransactionVersions.includes(
                  order.transactionVersion,
                ) ||
                order.expiresAt <= now
              }
              onClick={async () => {
                if (await flow.execute(order)) balances.refresh();
                setOrder(null);
              }}
            >
              {flow.busy
                ? "Confirming…"
                : order.expiresAt <= now
                  ? "Review expired"
                  : "Approve & buy basket"}
            </button>
            <button
              type="button"
              className={`btn secondary ${styles.refreshBtn}`}
              aria-label="Refresh review"
              title="Refresh review"
              disabled={disabled || routeHealth.loading}
              onClick={review}
            >
              <RefreshCw size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {!auth.walletAddress && auth.privyConfigured ? (
        <button className="btn full" onClick={auth.login}>
          Sign in to buy
        </button>
      ) : !order ? (
        <button
          className="btn full"
          disabled={disabled || routeHealth.loading || !auth.canSign || !amount}
          onClick={review}
        >
          {quoting
            ? "Building your complete basket…"
            : routeHealth.loading
              ? "Waiting for route check…"
              : "Review basket purchase"}
        </button>
      ) : null}

      {!auth.walletAddress && (
        <p className="fineprint" style={{ marginTop: 0 }}>
          Sign in or connect a wallet in the header to buy with your tokens.
        </p>
      )}
      {auth.walletAddress && !auth.canSign && (
        <p className="notice" style={{ marginBottom: 0 }}>
          This wallet does not advertise compatible transaction signing. Update
          it or connect a compatible wallet to buy.
        </p>
      )}
      {balances.error && (
        <p className="fineprint" style={{ marginTop: 0 }}>
          {balances.error}
        </p>
      )}
      <TransactionFeedback flow={flow} />
      {flow.message?.startsWith("No Jupiter route from ") ? (
        <Link href="/baskets" className="text-link">
          Browse other baskets
        </Link>
      ) : null}
    </section>
  );
}
