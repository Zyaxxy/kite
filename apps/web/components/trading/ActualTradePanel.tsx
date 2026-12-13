"use client";

import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  fromTokenAmount,
  BASE_SWAP_TOKENS,
  MAINNET_USDC_MINT,
  MAINNET_SOL_MINT,
  toTokenAmount,
  holdingToSwapToken,
  maxSwapAmount,
  canApproveTrade,
  UNKNOWN_TRADE_MESSAGE,
  type TradableAsset,
  type MainnetTradeOrder,
  type MainnetTradeResult,
  type SwapToken,
} from "@kite/sdk";
import { WalletButton } from "./WalletButton";
import { useTradingAuth } from "./TradingAuth";
import { SwapTokenSelector } from "./SwapTokenSelector";
import styles from "./swap-tokens.module.css";
import { useWalletPortfolio } from "./useWalletPortfolio";
import { kiteClient } from "../kite/api-client";
import { TradeTransfer, type TransferPhase } from "./TradeTransfer";

const USDC = BASE_SWAP_TOKENS.find(
  (token) => token.mint === MAINNET_USDC_MINT,
)!;
const issuerToken = (asset: TradableAsset & Partial<SwapToken>): SwapToken => ({
  ...asset,
  source: asset.source ?? "issuer",
  verified: asset.verified ?? true,
  logoUrl: asset.logoUrl ?? null,
  priceUsd: asset.priceUsd ?? null,
  tradingHalted: asset.tradingHalted ?? false,
});

const PENDING_EXECUTION_KEY = "kite:pending-mainnet-execution";
interface PendingExecution {
  walletAddress: string;
  requestId: string;
}

function persistPendingExecution(pending: PendingExecution | null) {
  try {
    if (pending)
      localStorage.setItem(PENDING_EXECUTION_KEY, JSON.stringify(pending));
    else {
      localStorage.removeItem(PENDING_EXECUTION_KEY);
      sessionStorage.removeItem(PENDING_EXECUTION_KEY);
    }
    window.dispatchEvent(new Event(PENDING_EXECUTION_KEY));
    return true;
  } catch {
    return false;
  }
}

export function ActualTradePanel({
  asset,
  className = "",
  initialSide = "buy",
}: {
  asset: TradableAsset & Partial<SwapToken>;
  className?: string;
  initialSide?: "buy" | "sell";
}) {
  const auth = useTradingAuth();
  const counterToken =
    asset.mint === MAINNET_USDC_MINT ? BASE_SWAP_TOKENS[0] : USDC;
  const {
    portfolio,
    loading: balancesLoading,
    error: balancesError,
    refresh: refreshBalances,
  } = useWalletPortfolio(auth.walletAddress);
  const [inputToken, setInputToken] = useState<SwapToken>(USDC);
  const [outputToken, setOutputToken] = useState<SwapToken>(() =>
    issuerToken(asset),
  );
  const [amount, setAmount] = useState("");
  const [order, setOrder] = useState<MainnetTradeOrder | null>(null);
  const [submittedOrder, setSubmittedOrder] =
    useState<MainnetTradeOrder | null>(null);
  const [busy, setBusy] = useState<"quote" | "sign" | "execute" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MainnetTradeResult | null>(null);
  const [pendingExecution, setPendingExecution] =
    useState<PendingExecution | null>(null);
  const [pendingStorageError, setPendingStorageError] = useState(false);
  const [now, setNow] = useState(Date.now());
  const requestVersion = useRef(0);
  const activeWallet = useRef(auth.walletAddress);
  const automaticInput = useRef<string | null>(null);
  activeWallet.current = auth.walletAddress;
  const inputHolding = portfolio?.holdings.find(
    (holding) => holding.mint === inputToken.mint,
  );
  const maxAmount = maxSwapAmount(inputHolding);
  let balanceError: string | null = null;
  if (portfolio && amount && inputToken.decimals !== null) {
    try {
      const requested = BigInt(toTokenAmount(amount, inputToken.decimals));
      const available =
        maxAmount === "0"
          ? BigInt(0)
          : BigInt(toTokenAmount(maxAmount, inputToken.decimals));
      if (requested > available)
        balanceError =
          inputToken.mint === MAINNET_SOL_MINT
            ? "Keep 0.01 SOL available for network fees and account rent."
            : "This amount exceeds your available token balance.";
    } catch (cause) {
      balanceError =
        cause instanceof Error ? cause.message : "Check the token amount.";
    }
  }

  useEffect(() => {
    setInputToken(initialSide === "sell" ? issuerToken(asset) : counterToken);
    setOutputToken(initialSide === "sell" ? counterToken : issuerToken(asset));
    setAmount("");
    automaticInput.current = null;
  }, [asset.mint, initialSide]);
  useEffect(() => {
    if (
      !portfolio ||
      initialSide === "sell" ||
      automaticInput.current === portfolio.walletAddress ||
      amount ||
      busy
    )
      return;
    automaticInput.current = portfolio.walletAddress;
    const spendable = portfolio.holdings.filter(
      (holding) =>
        holding.mint !== outputToken.mint && maxSwapAmount(holding) !== "0",
    );
    const preferred =
      spendable.find((holding) => holding.mint === MAINNET_USDC_MINT) ??
      spendable[0];
    if (preferred) setInputToken(holdingToSwapToken(preferred));
  }, [portfolio, initialSide, outputToken.mint, amount, busy]);
  useEffect(() => {
    const readPending = () => {
      try {
        const raw =
          localStorage.getItem(PENDING_EXECUTION_KEY) ??
          sessionStorage.getItem(PENDING_EXECUTION_KEY);
        if (!raw) {
          setPendingExecution(null);
          setPendingStorageError(false);
          return;
        }
        const pending = JSON.parse(raw) as Record<string, unknown>;
        if (
          typeof pending.walletAddress !== "string" ||
          typeof pending.requestId !== "string"
        )
          throw new Error("Unreadable pending execution");
        setPendingExecution({
          walletAddress: pending.walletAddress,
          requestId: pending.requestId,
        });
        setPendingStorageError(false);
      } catch {
        setPendingStorageError(true);
      }
    };
    readPending();
    window.addEventListener("storage", readPending);
    window.addEventListener(PENDING_EXECUTION_KEY, readPending);
    return () => {
      window.removeEventListener("storage", readPending);
      window.removeEventListener(PENDING_EXECUTION_KEY, readPending);
    };
  }, []);
  const signingVersionsKey = auth.supportedTransactionVersions.join(",");
  useEffect(() => {
    requestVersion.current += 1;
    setOrder(null);
    setError(null);
    setResult(null);
    setSubmittedOrder(null);
  }, [
    inputToken.mint,
    outputToken.mint,
    amount,
    auth.walletAddress,
    signingVersionsKey,
  ]);
  useEffect(() => {
    if (!order) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [order]);

  async function requestQuote() {
    if (pendingExecution || pendingStorageError || busy) return;
    setError(null);
    setResult(null);
    setOrder(null);
    setSubmittedOrder(null);
    const version = ++requestVersion.current;
    try {
      if (!auth.walletAddress)
        throw new Error("Sign in or connect your Solana wallet first.");
      // Mainnet mint accounts, not possibly stale search metadata, establish precision.
      if (
        !/^(0|[1-9]\d*)(\.\d+)?$/.test(amount.trim()) ||
        !/[1-9]/.test(amount)
      )
        throw new Error("Enter a positive decimal amount.");
      setBusy("quote");
      // Recheck funds immediately before the quote; old observations only support display.
      const current = await kiteClient.getPortfolio(auth.walletAddress);
      if (
        version !== requestVersion.current ||
        current.walletAddress !== activeWallet.current
      )
        return;
      const holding = current.holdings.find(
        (item) => item.mint === inputToken.mint,
      );
      if (holding?.decimals === undefined)
        throw new Error("This token has no verified balance in your wallet.");
      const available = maxSwapAmount(holding);
      if (
        available === "0" ||
        BigInt(toTokenAmount(amount, holding.decimals)) >
          BigInt(toTokenAmount(available, holding.decimals))
      )
        throw new Error(
          inputToken.mint === MAINNET_SOL_MINT
            ? "Your available SOL changed. Keep 0.01 SOL for fees and account rent."
            : "This amount exceeds your current available token balance.",
        );
      const data = await kiteClient.requestTradeOrder({
        inputMint: inputToken.mint,
        outputMint: outputToken.mint,
        amount,
        taker: auth.walletAddress,
        supportedTransactionVersions: auth.supportedTransactionVersions,
      });
      if (
        version === requestVersion.current &&
        data.taker === activeWallet.current
      ) {
        setOrder(data);
        setNow(Date.now());
      }
    } catch (cause) {
      if (version === requestVersion.current)
        setError(
          cause instanceof Error
            ? cause.message
            : "Unable to fetch a live quote.",
        );
    } finally {
      setBusy(null);
    }
  }

  async function approveTrade() {
    if (!order || busy || pendingExecution || pendingStorageError) return;
    setError(null);
    let executionAttempted = false;
    const attempt = { walletAddress: order.taker, requestId: order.requestId };
    try {
      if (!canApproveTrade(order, auth.walletAddress))
        throw new Error("This quote expired. Request a new quote.");
      setSubmittedOrder(order);
      setBusy("sign");
      // Opens the user's wallet confirmation; no server-held key can authorize a trade.
      const signedTransaction = await auth.signTransaction(
        order.transaction,
        order.transactionVersion,
      );
      if (!canApproveTrade(order, activeWallet.current))
        throw new Error(
          "The wallet changed or the quote expired. Request a new quote.",
        );
      setBusy("execute");
      // Retain only the attempt identity, never the signed transaction. Reloads cannot silently retry it.
      if (!persistPendingExecution(attempt))
        throw new Error(
          "Kite could not save this swap’s pending state. Nothing was submitted. Enable browser storage before trying again.",
        );
      executionAttempted = true;
      const data = await (
        order.transactionVersion === 1
          ? kiteClient.executeTransaction.bind(kiteClient)
          : kiteClient.executeTrade.bind(kiteClient)
      )({
        signedTransaction,
        authorization: order.authorization,
      });
      if (data.status === "Unknown") {
        setPendingExecution(attempt);
        return;
      }
      persistPendingExecution(null);
      if (data.status === "Failed") {
        setError(data.error || "The provider reported that the swap failed.");
        return;
      }
      setResult(data);
      refreshBalances();
    } catch (cause) {
      if (executionAttempted) setPendingExecution(attempt);
      else
        setError(
          cause instanceof Error
            ? cause.message
            : "The transaction was not submitted.",
        );
    } finally {
      setOrder(null);
      setBusy(null);
    }
  }

  const transferOrder = order ?? submittedOrder;
  const transferPhase: TransferPhase =
    result?.status === "Success"
      ? "success"
      : busy === "sign"
        ? "signing"
        : busy === "execute"
          ? "confirming"
          : pendingExecution
            ? "unknown"
            : error
              ? "error"
              : "review";
  const quoteSeconds = order
    ? Math.max(0, Math.ceil((order.expiresAt - now) / 1_000))
    : 0;

  return (
    <section
      className={`actual-trade-panel ${styles.swapPanel} ${className}`}
      aria-label={`Trade ${asset.symbol} on mainnet`}
    >
      <div className={styles.compactHeader}>
        <div
          className="segmented"
          role="group"
          aria-label="Trade direction"
          style={{ margin: 0, flex: 1 }}
        >
          <button
            type="button"
            className={outputToken.mint === asset.mint ? "active" : ""}
            onClick={() => {
              setInputToken(counterToken);
              setOutputToken(issuerToken(asset));
              setAmount("");
            }}
            disabled={Boolean(busy) || Boolean(pendingExecution)}
          >
            Buy {asset.symbol}
          </button>
          <button
            type="button"
            className={inputToken.mint === asset.mint ? "active" : ""}
            onClick={() => {
              setInputToken(issuerToken(asset));
              setOutputToken(counterToken);
              setAmount("");
            }}
            disabled={Boolean(busy) || Boolean(pendingExecution)}
          >
            Sell {asset.symbol}
          </button>
        </div>
        {auth.walletAddress && (
          <div className={styles.walletChip} title={auth.walletAddress}>
            <span className={styles.walletDot} aria-hidden="true" />
            <span>
              {auth.walletAddress.slice(0, 4)}…{auth.walletAddress.slice(-4)}
            </span>
            <button
              type="button"
              className={styles.compactRefresh}
              aria-label="Refresh balances"
              title="Refresh balances"
              disabled={balancesLoading || Boolean(busy)}
              onClick={refreshBalances}
            >
              <RefreshCw
                size={12}
                className={balancesLoading ? "spin" : ""}
                aria-hidden="true"
              />
            </button>
          </div>
        )}
      </div>

      {!auth.walletAddress && (
        <div className="trading-auth-actions">
          {auth.configured && (
            <button
              className="btn"
              onClick={auth.login}
              disabled={!auth.ready}
            >
              Sign in with Privy
            </button>
          )}
          <WalletButton />
        </div>
      )}
      {auth.walletAddress && !auth.canSign && (
        <p className="notice" style={{ marginBottom: 0 }}>
          This wallet does not advertise compatible transaction signing. Update
          it or connect a compatible wallet to trade.
        </p>
      )}
      {balancesError && (
        <p className="notice error" role="alert" style={{ marginBottom: 0 }}>
          {balancesError}
        </p>
      )}
      {portfolio?.warnings?.map((warning) => (
        <p className="fineprint" key={warning} style={{ marginTop: 0 }}>
          {warning}
        </p>
      ))}

      <div className={styles.swapBoxStack}>
        <div className={styles.swapCard}>
          <div className={styles.swapCardTop}>
            <label htmlFor={`trade-pay-${asset.mint}`}>You pay</label>
            <div className={styles.swapCardMeta}>
              <span>
                {inputHolding
                  ? `Avail ${maxAmount}`
                  : balancesLoading
                    ? "Reading wallet…"
                    : auth.walletAddress
                      ? "No balance"
                      : "Wallet not connected"}
              </span>
              {maxAmount !== "0" && (
                <span className={styles.quickPills}>
                  <button
                    type="button"
                    className={styles.quickPill}
                    disabled={Boolean(busy) || Boolean(pendingExecution)}
                    onClick={() => {
                      if (inputHolding?.decimals !== undefined)
                        setAmount(
                          fromTokenAmount(
                            (
                              BigInt(
                                toTokenAmount(maxAmount, inputHolding.decimals),
                              ) / BigInt(2)
                            ).toString(),
                            inputHolding.decimals,
                          ),
                        );
                    }}
                  >
                    50%
                  </button>
                  <button
                    type="button"
                    className={styles.quickPill}
                    disabled={Boolean(busy) || Boolean(pendingExecution)}
                    onClick={() => setAmount(maxAmount)}
                  >
                    Max
                  </button>
                </span>
              )}
            </div>
          </div>
          <div className={styles.swapCardMain}>
            <SwapTokenSelector
              compact
              label="You pay"
              token={inputToken}
              otherMint={outputToken.mint}
              disabled={Boolean(busy) || Boolean(pendingExecution)}
              holdings={portfolio?.holdings}
              walletConnected={Boolean(auth.walletAddress)}
              balancesLoading={balancesLoading}
              onChange={(token) => {
                setInputToken(token);
                setAmount("");
                automaticInput.current = auth.walletAddress;
              }}
            />
            <input
              id={`trade-pay-${asset.mint}`}
              className={styles.compactAmountInput}
              inputMode="decimal"
              type="text"
              placeholder="0.00"
              value={amount}
              maxLength={40}
              aria-invalid={Boolean(balanceError)}
              disabled={Boolean(busy) || Boolean(pendingExecution)}
              onChange={(event) => setAmount(event.target.value)}
            />
          </div>
          {inputToken.mint === MAINNET_SOL_MINT && (
            <p className="fineprint" style={{ marginTop: 0 }}>
              0.01 SOL reserved for network fees and account rent.
            </p>
          )}
        </div>

        <button
          type="button"
          className={styles.compactReverse}
          disabled={Boolean(busy) || Boolean(pendingExecution)}
          onClick={() => {
            setInputToken(outputToken);
            setOutputToken(inputToken);
            setAmount("");
          }}
          aria-label="Reverse swap tokens"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M8 3v16m-4-4 4 4 4-4M16 21V5m-4 4 4-4 4 4" />
          </svg>
        </button>

        <div className={styles.swapCard}>
          <div className={styles.swapCardTop}>
            <span>You receive</span>
            <span>
              {order
                ? `Live quote · ${quoteSeconds}s`
                : "Quoted before signing"}
            </span>
          </div>
          <div className={styles.swapCardMain}>
            <SwapTokenSelector
              compact
              label="You receive"
              token={outputToken}
              otherMint={inputToken.mint}
              disabled={Boolean(busy) || Boolean(pendingExecution)}
              onChange={setOutputToken}
              holdings={portfolio?.holdings}
              walletConnected={Boolean(auth.walletAddress)}
              balancesLoading={balancesLoading}
            />
            <div
              className={styles.compactReceiveValue}
              data-empty={!order}
              aria-live="polite"
            >
              {order ? fromTokenAmount(order.outAmount, order.outputDecimals) : "0.00"}
            </div>
          </div>
        </div>
      </div>

      {balanceError && (
        <p className="notice error" role="alert" style={{ marginBottom: 0 }}>
          {balanceError}
        </p>
      )}

      {!order && (
        <button
          className="btn full"
          disabled={
            !auth.canSign ||
            !amount ||
            !portfolio ||
            Boolean(balancesError) ||
            Boolean(balanceError) ||
            Boolean(busy) ||
            Boolean(pendingExecution) ||
            pendingStorageError
          }
          onClick={() => void requestQuote()}
        >
          {busy === "quote" ? "Finding live route…" : "Review live quote"}
        </button>
      )}

      {order && (
        <div className={styles.quoteReviewBox}>
          <dl className={styles.quoteReviewList}>
            {order.otherAmountThreshold && (
              <div>
                <dt>Minimum received</dt>
                <dd>
                  {fromTokenAmount(
                    order.otherAmountThreshold,
                    order.outputDecimals,
                  )}{" "}
                  {order.outputSymbol}
                </dd>
              </div>
            )}
            <div>
              <dt>Slippage · Fee</dt>
              <dd>
                {(order.slippageBps / 100).toFixed(2)}% max ·{" "}
                {(order.feeBps / 100).toFixed(2)}%
              </dd>
            </div>
            <div>
              <dt>Route</dt>
              <dd>
                {order.router}
                {order.transactionVersion != null
                  ? ` · V${order.transactionVersion}`
                  : ""}
                {order.simulation?.status === "passed" ? " · Preflight OK" : ""}
              </dd>
            </div>
            <div>
              <dt>Quote valid</dt>
              <dd>{quoteSeconds}s</dd>
            </div>
          </dl>
          <div className={styles.actionRow}>
            <button
              className="btn"
              disabled={
                Boolean(busy) ||
                Boolean(pendingExecution) ||
                pendingStorageError ||
                !canApproveTrade(order, auth.walletAddress, now)
              }
              onClick={() => void approveTrade()}
            >
              {busy === "sign"
                ? "Approve in wallet…"
                : busy === "execute"
                  ? "Confirming on Solana…"
                  : quoteSeconds <= 0
                    ? "Quote expired"
                    : "Approve trade in wallet"}
            </button>
            {!busy && (
              <button
                type="button"
                className={`btn secondary ${styles.refreshBtn}`}
                aria-label="Refresh quote"
                title="Refresh quote"
                onClick={() => void requestQuote()}
              >
                <RefreshCw size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {transferOrder && transferPhase !== "review" && (
        <TradeTransfer
          phase={transferPhase}
          input={inputToken}
          output={outputToken}
          inputAmount={fromTokenAmount(
            result?.totalInputAmount ?? transferOrder.inAmount,
            transferOrder.inputDecimals,
          )}
          outputAmount={fromTokenAmount(
            result?.totalOutputAmount ?? transferOrder.outAmount,
            transferOrder.outputDecimals,
          )}
          signature={result?.signature}
          estimatedOutput={!result?.totalOutputAmount}
        />
      )}
      {error && (
        <p className="notice error" role="alert" style={{ marginBottom: 0 }}>
          {error}
        </p>
      )}
      {pendingStorageError && (
        <p className="notice error" role="alert" style={{ marginBottom: 0 }}>
          This browser could not read the previous swap state. Check wallet
          activity and browser storage before placing another actual trade.
        </p>
      )}
      {pendingExecution && (
        <div className="stack" role="alert" style={{ gap: 8 }}>
          <p className="notice" style={{ marginBottom: 0 }}>
            {UNKNOWN_TRADE_MESSAGE}
          </p>
          <a
            className="text-link"
            href={`https://solscan.io/account/${encodeURIComponent(pendingExecution.walletAddress)}`}
            target="_blank"
            rel="noreferrer"
          >
            Check wallet activity on Solscan
          </a>
          <button
            className="btn secondary"
            onClick={() => {
              persistPendingExecution(null);
              setPendingExecution(null);
            }}
          >
            I checked my wallet activity
          </button>
        </div>
      )}
      <p className="fineprint" style={{ marginTop: 0 }}>
        Non-custodial · raw token units settle directly to your wallet.
      </p>
    </section>
  );
}
