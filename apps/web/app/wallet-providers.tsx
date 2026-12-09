"use client";

import React, { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import {
  ConnectionProvider,
  WalletProvider,
} from "@solana/wallet-adapter-react";
import { clusterApiUrl } from "@solana/web3.js";
import { KiteProvider } from "../components/kite/State";
import {
  TradingAuthProvider,
  type PrivySession,
} from "../components/trading/TradingAuth";

const LoadingWallet = () => (
  <main className="system-screen" aria-busy="true">
    <section>
      <p className="eyebrow">KITE</p>
      <h1>Opening your workspace.</h1>
      <p className="muted">Preparing sign-in and wallet connections.</p>
    </section>
  </main>
);

const WalletModalProvider = dynamic(
  () =>
    import("@solana/wallet-adapter-react-ui").then(
      (module) => module.WalletModalProvider,
    ),
  { ssr: false, loading: LoadingWallet },
);

const PrivyAuthProvider = dynamic(
  () => import("../components/auth/PrivyAuthProvider"),
  { ssr: false, loading: () => null },
);

function hasSavedPrivySession(): boolean {
  if (typeof window === "undefined") return false;
  if (window.location.search.includes("privy_oauth_")) return true;
  try {
    for (const key of ["privy:token", "privy:refresh_token", "privy:connections"]) {
      const value = localStorage.getItem(key);
      if (value && value !== "null" && value !== "[]" && value !== "{}") {
        return true;
      }
    }
  } catch {
    // Ignore storage access failures.
  }
  return false;
}

export default function WalletProviders({
  children,
}: {
  children: React.ReactNode;
}) {
  const endpoint =
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL || clusterApiUrl("mainnet-beta");
  const privyAppId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  // Modern Wallet Standard auto-discovers Phantom, Solflare, Backpack, etc.
  const wallets = useMemo(() => [], []);

  const [privyEnabled, setPrivyEnabled] = useState(
    () => Boolean(privyAppId) && hasSavedPrivySession(),
  );
  const [pendingLogin, setPendingLogin] = useState(false);
  const [livePrivySession, setLivePrivySession] =
    useState<PrivySession | null>(null);

  const triggerPrivyLogin = useCallback(() => {
    setPendingLogin(true);
    setPrivyEnabled(true);
  }, []);

  const clearPendingLogin = useCallback(() => {
    setPendingLogin(false);
  }, []);

  const handleSessionChange = useCallback((next: PrivySession) => {
    setLivePrivySession((prev) => {
      if (
        prev &&
        prev.configured === next.configured &&
        prev.ready === next.ready &&
        prev.authenticated === next.authenticated &&
        prev.walletAddress === next.walletAddress &&
        prev.signTransaction === next.signTransaction &&
        prev.signMessage === next.signMessage &&
        prev.supportedTransactionVersions?.join(",") ===
          next.supportedTransactionVersions?.join(",")
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const deferredSession = useMemo<PrivySession>(
    () => ({
      configured: Boolean(privyAppId),
      ready: !privyAppId || !pendingLogin,
      authenticated: false,
      walletAddress: null,
      login: privyAppId ? triggerPrivyLogin : () => undefined,
      logout: async () => undefined,
      signTransaction: null,
    }),
    [privyAppId, pendingLogin, triggerPrivyLogin],
  );

  const session = livePrivySession ?? deferredSession;

  return (
    <KiteProvider>
      <ConnectionProvider endpoint={endpoint}>
        <WalletProvider wallets={wallets} autoConnect>
          <WalletModalProvider>
            <TradingAuthProvider session={session}>
              {privyAppId && privyEnabled && (
                <PrivyAuthProvider
                  appId={privyAppId}
                  endpoint={endpoint}
                  autoLogin={pendingLogin}
                  onAutoLoginTriggered={clearPendingLogin}
                  onSessionChange={handleSessionChange}
                />
              )}
              {children}
            </TradingAuthProvider>
          </WalletModalProvider>
        </WalletProvider>
      </ConnectionProvider>
    </KiteProvider>
  );
}
