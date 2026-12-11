"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { PrivyProvider, usePrivy } from "@privy-io/react-auth";
import {
  toSolanaWalletConnectors,
  useSignTransaction,
  useSignMessage,
  useWallets,
} from "@privy-io/react-auth/solana";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { advertisedSigningVersions } from "@kite/sdk/wallet-capabilities";
import type { PrivySession } from "../trading/TradingAuth";
import { useTheme } from "../kite/ThemeMode";

const connectors = toSolanaWalletConnectors({ shouldAutoConnect: false });

function SessionBridge({
  autoLogin,
  onAutoLoginTriggered,
  onSessionChange,
}: {
  autoLogin: boolean;
  onAutoLoginTriggered?: () => void;
  onSessionChange: (session: PrivySession) => void;
}) {
  const { ready, authenticated, login, logout } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { signTransaction } = useSignTransaction();
  const { signMessage } = useSignMessage();
  const triggeredRef = useRef(false);

  const wallet =
    wallets.find((item) => item.standardWallet.name === "Privy") ?? wallets[0];

  // Privy's Solana hooks return fresh wrappers on every render; keep them in refs
  // so session identity only changes when auth state or wallet capabilities change.
  const walletRef = useRef(wallet);
  walletRef.current = wallet;
  const loginRef = useRef(login);
  loginRef.current = login;
  const logoutRef = useRef(logout);
  logoutRef.current = logout;
  const signTransactionRef = useRef(signTransaction);
  signTransactionRef.current = signTransaction;
  const signMessageRef = useRef(signMessage);
  signMessageRef.current = signMessage;

  const canSign = Boolean(ready && authenticated && walletsReady && wallet);
  const walletAddress = canSign && wallet ? wallet.address : null;

  const rawVersions = advertisedSigningVersions(
    (
      wallet?.standardWallet.features["solana:signTransaction"] as
        | { supportedTransactionVersions?: readonly (number | string)[] }
        | undefined
    )?.supportedTransactionVersions,
    Boolean(
      canSign &&
      wallet?.standardWallet.accounts.some(
        (account) =>
          account.address === wallet.address &&
          account.features.includes("solana:signTransaction"),
      ),
    ),
  );
  const versionsKey = rawVersions.join(",");
  const supportedTransactionVersions = useMemo<readonly number[]>(
    () => (versionsKey ? versionsKey.split(",").map(Number) : []),
    [versionsKey],
  );

  const stableLogin = useCallback(() => {
    loginRef.current();
  }, []);
  const stableLogout = useCallback(() => logoutRef.current(), []);

  const stableSignTransaction = useMemo<PrivySession["signTransaction"]>(() => {
    if (!canSign) return null;
    return async (transaction, chain = "solana:mainnet") => {
      const activeWallet = walletRef.current;
      if (!activeWallet) throw new Error("Privy wallet is not connected.");
      const result = await signTransactionRef.current({
        transaction,
        wallet: activeWallet,
        chain,
        options: { uiOptions: { showWalletUIs: true } },
      });
      return result.signedTransaction;
    };
  }, [canSign]);

  const stableSignMessage = useMemo<PrivySession["signMessage"]>(() => {
    if (!canSign) return null;
    return async (message) => {
      const activeWallet = walletRef.current;
      if (!activeWallet) throw new Error("Privy wallet is not connected.");
      return (await signMessageRef.current({ message, wallet: activeWallet }))
        .signature;
    };
  }, [canSign]);

  const session = useMemo<PrivySession>(
    () => ({
      configured: true,
      ready,
      authenticated,
      walletAddress,
      login: stableLogin,
      logout: stableLogout,
      supportedTransactionVersions,
      signTransaction: stableSignTransaction,
      signMessage: stableSignMessage,
    }),
    [
      ready,
      authenticated,
      walletAddress,
      stableLogin,
      stableLogout,
      supportedTransactionVersions,
      stableSignTransaction,
      stableSignMessage,
    ],
  );

  useEffect(() => {
    onSessionChange(session);
  }, [session, onSessionChange]);

  useEffect(() => {
    if (!autoLogin) {
      triggeredRef.current = false;
      return;
    }
    if (ready && !authenticated && !triggeredRef.current) {
      triggeredRef.current = true;
      onAutoLoginTriggered?.();
      loginRef.current();
    } else if (ready && authenticated) {
      onAutoLoginTriggered?.();
    }
  }, [autoLogin, ready, authenticated, onAutoLoginTriggered]);

  return null;
}

export default function PrivyAuthProvider({
  appId,
  endpoint,
  autoLogin = false,
  onAutoLoginTriggered,
  onSessionChange,
}: {
  appId: string;
  endpoint: string;
  autoLogin?: boolean;
  onAutoLoginTriggered?: () => void;
  onSessionChange: (session: PrivySession) => void;
}) {
  const { theme } = useTheme();
  const solana = useMemo(
    () => ({
      rpcs: {
        "solana:devnet": {
          rpc: createSolanaRpc("https://api.devnet.solana.com"),
          rpcSubscriptions: createSolanaRpcSubscriptions(
            "wss://api.devnet.solana.com",
          ),
        },
        "solana:mainnet": {
          rpc: createSolanaRpc(endpoint),
          rpcSubscriptions: createSolanaRpcSubscriptions(
            process.env.NEXT_PUBLIC_SOLANA_WS_URL ||
              endpoint.replace(/^http/, "ws"),
          ),
        },
      },
    }),
    [endpoint],
  );
  const config = useMemo(
    () => ({
      appearance: {
        theme,
        accentColor: (theme === "light"
          ? "#042b23"
          : "#76e682") as `#${string}`,
        walletChainType: "solana-only" as const,
      },
      loginMethods: ["email", "wallet"] as ("email" | "wallet")[],
      externalWallets: { solana: { connectors } },
      embeddedWallets: {
        solana: { createOnLogin: "users-without-wallets" as const },
      },
      solana,
    }),
    [solana, theme],
  );

  return (
    <PrivyProvider appId={appId} config={config}>
      <SessionBridge
        autoLogin={autoLogin}
        onAutoLoginTriggered={onAutoLoginTriggered}
        onSessionChange={onSessionChange}
      />
    </PrivyProvider>
  );
}
