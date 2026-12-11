# Next.js client payload and cache audit

**Observed:** 2026-12-10
**Framework:** Next.js 15.5.24, App Router, React 18.3.1 (`apps/web`)
**Scope:** `apps/web` (46 routes) plus the shared `@kite/sdk` client surface
**Mode:** audit, then a targeted fix pass — see [Fixes applied](#fixes-applied). No Next.js upgrade, dependency or lockfile change was made.

## Evidence status

| Source | Status |
|---|---|
| Vercel production metrics (`vercel metrics` / `usage` / `contract`) | **Not collected.** The Vercel CLI is not installed in this environment and the directory is not linked, so the collector aborted with `VERCEL_NOT_INSTALLED`. No route-level traffic, Function Invocation or cost data backs anything below. |
| `next analyze` analyzer artifacts | **Not available.** `next analyze` does not exist in Next.js 15.5.24 (`next build --help` lists no analyzer entrypoint). The bundle optimizer's snapshot/export pipeline requires a newer CLI. |
| Production build artifacts | **Collected.** `pnpm build:sdk && pnpm build:web`, then `next start` and a real `GET /app` to read the emitted script and stylesheet set. |
| Static scanner (`vercel-optimize` `scan-codebase.mjs`) | **Collected.** 33 raw findings, 32 after excluding the skill's own files. |

Every number in this document is from the build artifacts or the scanner. Nothing here
is metric-backed and nothing is a measured production cost.

## Baseline

Build: compiled in 24.0s. Shared JS reported by Next: 105 kB (gzip) across all routes.

| Route | First Load JS (gzip) |
|---|---|
| `/app`, `/basket/builder`, `/baskets`, `/orders`, `/portfolio`, `/settings`, `/sip`, `/stock/[symbol]`, `/watchlist` | **542 kB** |
| `/basket/[id]` | 542 kB |
| `/creators` | 466 kB |
| `/`, `/landing` | 242 kB |
| `/markets`, `/privacy`, `/terms`, `/actions.json` | 105 kB |
| `/_not-found` | 105 kB |

Ten routes ship 542 kB of JS before the user does anything. For `/app` the actual initial
network set is larger than the reported figure, because Next's per-route number tracks the
route's synchronous chunk group and not every async chunk the page requests:

- **26 `<script src>`** = 2,002.9 kB raw / **579.4 kB gzip** (all `async`, non-blocking)
- **3 stylesheets** = 173.9 kB raw / **33.7 kB gzip**
- Total initial transfer ≈ **613 kB gzip**

## Fixes applied

| Ref | Change | Evidence |
|---|---|---|
| R4 | `apps/web/app/api/news/route.ts` now returns `CDN-Cache-Control` / `Vercel-CDN-Cache-Control` (`s-maxage=300, stale-while-revalidate=600` for live feeds, 60s for empty) and `Cache-Control: no-store` on the 503 path, matching the window used by the upstream `revalidate: 300` fetch. | Code change; typecheck and production build clean. |
| R5 | `DevnetPlansList.tsx` logo `<img>` gained `width`/`height`/`loading="lazy"`/`decoding="async"`; `SwapTokenSelector.tsx` gained `decoding="async"`. Both render arbitrary third-party logo URLs, so `next/image` is not applicable without an unbounded `remotePatterns` allowlist. | Code change; attributes reserve layout and defer decode. |
| R6 | Deleted `public/images/landing/wallstreet.png` (658 kB) and `public/images/social/kite-preview-logo-fixed.png` (1.67 MB), both unreferenced; the social card in `apps/web/lib/metadata.ts` is the 78 kB `kite-stocks-baskets-v2.jpg`. Also deleted five unreferenced `public/xstocks-devnet/*.png` files that the manifest had already replaced with `/company-logos/*.webp`. | `public/` dropped from 3.3 MB to 1.0 MB. |
| R1 | **Not changed.** Deferring the Privy provider behind an interaction alters the embedded-wallet sign-in path that guards exact-message signing. `docs/jito-basket-execution.md` requires explicit funded verification for that surface, so this needs a traced, tested change rather than an audit-time edit. | Left as a candidate. |
| R2 | **Not changed.** The `Buffer` polyfill importer was not established, and removing a polyfill without knowing the importer risks breaking `@solana/web3.js` at runtime. | Left as a candidate. |

Neither `next`, any dependency, nor any lockfile was modified.

## Findings

### R1 — The Privy stack enters the initial load on every workspace route (≈113 kB gzip)

`apps/web/app/providers.tsx:5` dynamic-imports `WalletProviders` with `ssr: false`, and
`apps/web/app/wallet-providers.tsx:33` does the same for `PrivyAuthProvider`. That defers
rendering, not loading: `WalletProviders` mounts immediately on the nine workspace paths,
and `<PrivyAuthProvider>` is rendered inside it at `wallet-providers.tsx:93` (guarded only
by the presence of `NEXT_PUBLIC_PRIVY_APP_ID` at line 92). The dynamic import's chunk
reference is baked into the route's chunk group at build time.

Observed in the emitted `/app` HTML: chunks `1156-f81798ebd099e555.js`
(183.5 kB raw / 55.9 kB gzip) and `9393-2e4acdc48128f840.js` (210.1 kB raw / 56.7 kB
gzip), both carrying Privy modules, are present as `async` scripts before any user
interaction.

Candidate: render `PrivyAuthProvider` only behind the sign-in surface (it already sits
next to `TradingAuthProvider`), or gate it on `usePrivy`-free wallet connection first.
Confirm with a production trace before changing anything, because the auth flow touches
transaction signing.

### R2 — A `Buffer` polyfill rides in a shared chunk on every route (≈45 kB gzip)

`apps/web/.next/static/chunks/4917-7c2259ca9b285a9f.js` (169.7 kB raw / 45.3 kB gzip) is
in Next's "First Load JS shared by all" set and contains a browser `Buffer`
implementation. No route needs it for rendering. Attribution to a specific importer was
not established in this run — `Buffer` typically arrives through `@solana/web3.js` or a
transitive dependency of it.

Candidate: identify the importer from a real module graph, then keep the polyfill inside
the async wallet chunk instead of the shared one.

### R3 — `@base-ui/react` contributes ~100 kB raw across three initial chunks

Chunks `6988` (35.5 kB), `2957` (103.8 kB) and `6112` (92.0 kB) all contain Base UI
modules and are in the initial set for `/app`. `apps/web/next.config.mjs:9` already lists
`@base-ui/react` in `optimizePackageImports`, so the remaining weight is genuine
component code, not barrel leakage. Five import sites exist.

Candidate: check which primitives those five sites use and whether a smaller local
implementation fits. Low urgency relative to R1.

### R4 — `/api/news` returns no cache headers, so every read is a full Function Invocation

Scanner finding at `apps/web/app/api/news/route.ts:1`: GET handler with no `Cache-Control`,
`revalidate` or auth signal. `/api/markets/route.ts:22-24` by contrast sets
`CDN-Cache-Control` and `Vercel-CDN-Cache-Control`, which is the correct pattern for a
dynamic origin behind a CDN cache.

Candidate: give the news feed an explicit short `s-maxage` with `stale-while-revalidate`,
or a `revalidate` window. This is the only one of the 27 `force-dynamic` routes that
combines `force-dynamic` with no shared-cache header — the other 26 either set CDN headers
or are auth/state endpoints where dynamic is correct. Do not blanket-cache them.

### R5 — Unoptimized images

- `apps/web/components/trading/DevnetPlansList.tsx:467` — raw `<img>`
- `apps/web/components/trading/SwapTokenSelector.tsx:89` — raw `<img>`

Both bypass `next/image`, so no AVIF/WebP negotiation, no `srcset`, no width reservation.
`next.config.mjs:12` already configures AVIF/WebP formats, which those tags never use.

### R6 — Oversized and dead static assets

| Asset | Size | Status |
|---|---|---|
| `apps/web/public/images/social/kite-preview-logo-fixed.png` | 1.71 MB | **Unreferenced.** `apps/web/lib/metadata.ts` already points the social card at the 78 kB `kite-stocks-baskets-v2.jpg`, so this older 1.71 MB file was never served. Dead file still in `/public`. |
| `apps/web/public/images/landing/wallstreet.png` | 659 kB | **Zero references** in `apps/web` source, CSS, TS or JSON. `docs/landing-design.md` records it as editorial reference that was never placed on the page. Dead file still served from `/public`. |

Social images are fetched by third parties, not users, so the first row is a crawl-budget
and unfurl-speed issue rather than a Core Web Vitals one. The second is simple deletion.

### R7 — Cache Components and instant navigation cannot be assessed

`next-cache-components-optimizer` requires Next.js 16.3+ with `cacheComponents` adopted.
This app is on 15.5.24 with no `cacheComponents` flag, so the Adaptive Shell, `instant()`
regression tests and Suspense-boundary analysis were **not investigated in this run**.
Doing so requires a Next 16 upgrade, which is out of scope for an audit and was not
started.

## Investigated, no change recommended

- **CSS (33.7 kB gzip across three files).** Normal for an app of this surface. No
  duplicate framework CSS and no `wallet-adapter-react-ui/styles.css` global import.
- **25 of 27 `force-dynamic` API routes.** Deliberate: auth, state-changing, or paired
  with explicit CDN cache headers. Only `/api/news` is an actual gap (R4).
- **Middleware at 35.4 kB.** That is the Next.js runtime baseline, not application code.
  `apps/web/middleware.ts` is 166 lines.
- **`@farcaster/mini-app-solana`.** Declared in `apps/web/package.json` but imported
  nowhere in `apps/web` or `packages/sdk`. A 549.9 kB chunk in the build carries Farcaster
  strings, but it is not in the initial `/app` script set. Worth confirming the chunk has
  a live importer before removing the dependency.

## Not investigated in this run

- Route-level performance, Function Invocations, Build Minutes and Fast Data Transfer.
  Requires `vercel login`, `vercel link` and Observability Plus.
- Module-graph attribution for the `Buffer` polyfill (R2).
- Whether `@privy-io/react-auth` can be initialised later without breaking exact-message
  signing and the V0/V1 negotiation described in `docs/jito-basket-execution.md`.
- Mobile bundle (`apps/mobile`) — out of scope for the Next.js skills.

## Reproducing

```sh
pnpm build:sdk && pnpm build:web
pnpm --filter @kite/web start -p 3100   # then GET /app and read the script/stylesheet set
node .agents/skills/vercel-optimize/scripts/scan-codebase.mjs apps/web
```

The scanner reports 46 routes and framework version 15.5.24 when run against `apps/web`.
Run against the monorepo root it reports `framework: unknown` and zero routes, so always
pass the app directory.

## Constraints respected

No Next.js upgrade, no dependency added, no lockfile touched. The bundle optimizer's
instruction to run analyzer capture outside the agent sandbox was not followed: the
analyzer does not exist in this version, and the sandbox instruction is Codex-specific,
not an operational requirement here.
