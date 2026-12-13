import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { deflateSync } from "node:zlib";
import ts from "typescript";
import * as web3 from "@solana/web3.js";
import * as spl from "@solana/spl-token";
import type { JupiterExactInSchema, JupiterExactInTerms } from "@kite/sdk";

const require = createRequire(import.meta.url);
const sdk =
  require("../../../packages/sdk/dist/index.js") as typeof import("@kite/sdk");
const { JUPITER_EXACT_IN_IDL } = require("../../../packages/sdk/dist/jupiter-idl/exact-in") as {
  JUPITER_EXACT_IN_IDL: JupiterExactInSchema;
};
const { testJupiterInstruction } = require("../../../packages/sdk/test/fixtures/jupiter.cjs") as {
  testJupiterInstruction: (options: {
    kind?: string;
    signer: string;
    source: string;
    destination: string;
    inputMint: string;
    outputMint: string;
  }) => {
    programId: string;
    data: string;
    accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  };
};

const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

function buildExtendedAnchorIdl(extraVariantName = "NewDexProtocolV1") {
  return {
    instructions: JUPITER_EXACT_IN_IDL.instructions,
    types: [
      ...Object.entries(JUPITER_EXACT_IN_IDL.types).map(([name, def]) => ({
        name,
        type:
          name === "Swap" && def.kind === "enum"
            ? {
                kind: "enum",
                variants: [
                  ...def.variants,
                  {
                    name: extraVariantName,
                    fields: [{ name: "is_buy", type: "bool" }],
                  },
                ],
              }
            : def,
      })),
    ],
  };
}

function encodeAnchorIdlAccount(idl: unknown): [string, "base64"] {
  const compressed = deflateSync(Buffer.from(JSON.stringify(idl), "utf8"));
  const header = Buffer.alloc(44);
  header.writeUInt32LE(compressed.length, 40);
  return [Buffer.concat([header, compressed]).toString("base64"), "base64"];
}

function buildInstructionWithNewVariant(variantIndex: number) {
  const base = testJupiterInstruction({
    kind: "route_v2",
    signer: "11111111111111111111111111111111",
    source: "11111111111111111111111111111111",
    destination: "11111111111111111111111111111111",
    inputMint: "11111111111111111111111111111111",
    outputMint: "11111111111111111111111111111111",
  });
  const raw = Buffer.from(base.data, "base64");
  const header = raw.subarray(0, 34);
  const footer = Buffer.alloc(4);
  footer.writeUInt16LE(10_000, 0);
  footer.writeUInt8(0, 2);
  footer.writeUInt8(1, 3);
  return {
    ...base,
    data: Buffer.concat([header, Buffer.from([variantIndex, 1]), footer]),
  };
}

function loadJupiterIdlModule({
  genesis = MAINNET_GENESIS,
  accountOwner = sdk.JUPITER_SWAP_PROGRAM,
  idl = buildExtendedAnchorIdl(),
  redisStore = new Map<string, string>(),
  redisConfigured = true,
}: {
  genesis?: string;
  accountOwner?: string;
  idl?: unknown;
  redisStore?: Map<string, string>;
  redisConfigured?: boolean;
} = {}) {
  const calls = { genesis: 0, accountInfo: 0, redisGet: 0, redisSet: 0 };
  const source = ts.transpileModule(
    readFileSync(
      new URL("../lib/server/jupiter-idl.ts", import.meta.url),
      "utf8",
    ),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;

  const exports: Record<string, unknown> = {};
  runInNewContext(source, {
    exports,
    module: { exports },
    Buffer,
    Date,
    require: (name: string) => {
      if (name === "node:zlib") return require("node:zlib");
      if (name === "@solana/web3.js") return web3;
      if (name === "@kite/sdk") return sdk;
      if (name === "./composed-transactions") {
        return {
          MAINNET_GENESIS,
          mainnetRpc: async (method: string, params: unknown[]) => {
            if (method === "getGenesisHash") {
              calls.genesis++;
              return genesis;
            }
            if (method === "getAccountInfo") {
              calls.accountInfo++;
              assert.equal(params[0], sdk.JUPITER_IDL_ACCOUNT);
              return {
                value: {
                  owner: accountOwner,
                  data: encodeAnchorIdlAccount(idl),
                  executable: false,
                  lamports: 1_000_000,
                },
              };
            }
            throw new Error(`Unexpected RPC method ${method}`);
          },
        };
      }
      if (name === "./redis") {
        return {
          isRedisConfigured: () => redisConfigured,
          executeRedisCommand: async (command: unknown[]) => {
            if (command[0] === "GET") {
              calls.redisGet++;
              return redisStore.get(String(command[1])) ?? null;
            }
            if (command[0] === "SET") {
              calls.redisSet++;
              redisStore.set(String(command[1]), String(command[2]));
              return "OK";
            }
            return null;
          },
        };
      }
      return require(name);
    },
  });

  return {
    validateJupiterExactInWithRefresh: exports.validateJupiterExactInWithRefresh as (
      terms: JupiterExactInTerms,
    ) => Promise<ReturnType<typeof sdk.validateJupiterExactInInstruction>>,
    calls,
    redisStore,
  };
}

test("transparently refreshes verified on-chain IDL once and coalesces concurrent legs", async () => {
  const newIndex =
    JUPITER_EXACT_IN_IDL.types.Swap.kind === "enum"
      ? JUPITER_EXACT_IN_IDL.types.Swap.variants.length
      : 0;
  const instruction = buildInstructionWithNewVariant(newIndex);
  const mod = loadJupiterIdlModule();

  const terms = {
    instruction,
    inputAmount: BigInt(1_000_000),
    quotedOutputAmount: BigInt(1_000_000),
    minimumOutputAmount: BigInt(990_000),
    slippageBps: 100,
  };

  // Concurrent multi-leg basket validation coalesces into a single RPC fetch.
  const results = await Promise.all([
    mod.validateJupiterExactInWithRefresh(terms),
    mod.validateJupiterExactInWithRefresh(terms),
    mod.validateJupiterExactInWithRefresh(terms),
  ]);
  assert.equal(results.length, 3);
  for (const res of results) assert.equal(res.name, "route_v2");
  assert.equal(mod.calls.genesis, 1);
  assert.equal(mod.calls.accountInfo, 1);
  assert.equal(mod.calls.redisSet, 1);

  // Subsequent validation hits in-memory schema with zero Redis/RPC calls.
  await mod.validateJupiterExactInWithRefresh(terms);
  assert.equal(mod.calls.genesis, 1);
  assert.equal(mod.calls.accountInfo, 1);

  // Cold-start instance reads from Redis without needing RPC.
  const coldMod = loadJupiterIdlModule({ redisStore: mod.redisStore });
  const coldResult = await coldMod.validateJupiterExactInWithRefresh(terms);
  assert.equal(coldResult.name, "route_v2");
  assert.equal(coldMod.calls.redisGet, 1);
  assert.equal(coldMod.calls.genesis, 0);
  assert.equal(coldMod.calls.accountInfo, 0);
});

test("fails closed on non-mainnet genesis, wrong IDL owner, or non-variant validation errors", async () => {
  const newIndex =
    JUPITER_EXACT_IN_IDL.types.Swap.kind === "enum"
      ? JUPITER_EXACT_IN_IDL.types.Swap.variants.length
      : 0;
  const instruction = buildInstructionWithNewVariant(newIndex);
  const terms = {
    instruction,
    inputAmount: BigInt(1_000_000),
    quotedOutputAmount: BigInt(1_000_000),
    minimumOutputAmount: BigInt(990_000),
    slippageBps: 100,
  };

  const wrongGenesis = loadJupiterIdlModule({
    genesis: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  });
  await assert.rejects(
    () => wrongGenesis.validateJupiterExactInWithRefresh(terms),
    /Unsupported Jupiter swap variant/,
  );
  assert.equal(wrongGenesis.calls.accountInfo, 0);

  const wrongOwner = loadJupiterIdlModule({
    accountOwner: "11111111111111111111111111111111",
  });
  await assert.rejects(
    () => wrongOwner.validateJupiterExactInWithRefresh(terms),
    /Unsupported Jupiter swap variant/,
  );

  // Non-variant errors (like mismatched quote minimum) never trigger RPC refresh.
  const normal = testJupiterInstruction({
    kind: "route_v2",
    signer: "11111111111111111111111111111111",
    source: "11111111111111111111111111111111",
    destination: "11111111111111111111111111111111",
    inputMint: "11111111111111111111111111111111",
    outputMint: "11111111111111111111111111111111",
  });
  const badMinimum = loadJupiterIdlModule();
  await assert.rejects(
    () =>
      badMinimum.validateJupiterExactInWithRefresh({
        instruction: {
          ...normal,
          data: Buffer.from(normal.data, "base64"),
        },
        inputAmount: BigInt(1_000_000),
        quotedOutputAmount: BigInt(1_000_000),
        minimumOutputAmount: BigInt(1),
        slippageBps: 100,
      }),
    /minimum output/,
  );
  assert.equal(badMinimum.calls.genesis, 0);
  assert.equal(badMinimum.calls.redisGet, 0);
});

test("prepareTokenSwapOrder completes cleanly when route uses a new on-chain Swap variant", async () => {
  const key = () => web3.Keypair.generate().publicKey.toBase58();
  const wallet = key();
  const inputMint = key();
  const outputMint = key();
  const inputAta = spl
    .getAssociatedTokenAddressSync(
      new web3.PublicKey(inputMint),
      new web3.PublicKey(wallet),
    )
    .toBase58();
  const outputAta = spl
    .getAssociatedTokenAddressSync(
      new web3.PublicKey(outputMint),
      new web3.PublicKey(wallet),
    )
    .toBase58();

  const tokenAccount = (mint: string, amount: number) => {
    const data = Buffer.alloc(165);
    new web3.PublicKey(mint).toBuffer().copy(data, 0);
    new web3.PublicKey(wallet).toBuffer().copy(data, 32);
    data.writeBigUInt64LE(BigInt(amount), 64);
    return {
      owner: spl.TOKEN_PROGRAM_ID.toBase58(),
      data: [data.toString("base64"), "base64"],
      lamports: 2039280,
      executable: false,
    };
  };

  const baseSwap = testJupiterInstruction({
    kind: "route_v2",
    signer: wallet,
    source: inputAta,
    destination: outputAta,
    inputMint,
    outputMint,
  });
  const newIndex =
    JUPITER_EXACT_IN_IDL.types.Swap.kind === "enum"
      ? JUPITER_EXACT_IN_IDL.types.Swap.variants.length
      : 0;
  const header = Buffer.from(baseSwap.data, "base64").subarray(0, 34);
  const footer = Buffer.alloc(4);
  footer.writeUInt16LE(10_000, 0);
  footer.writeUInt8(0, 2);
  footer.writeUInt8(1, 3);
  const upgradedData = Buffer.concat([
    header,
    Buffer.from([newIndex, 1]),
    footer,
  ]).toString("base64");

  const rpcCalls = { idlReads: 0 };
  const composedMock = {
    MAINNET_GENESIS,
    selectMainnetTransactionVersion: async () => 0,
    latestBlockhash: async () => ({
      blockhash: key(),
      lastValidBlockHeight: 100,
    }),
    authorizeComposed: async (order: Record<string, unknown>) => ({
      ...order,
      requestId: "req-1",
      authorization: "auth-1",
    }),
    mainnetRpc: async (method: string, params: unknown[]) => {
      if (method === "getGenesisHash") return MAINNET_GENESIS;
      if (method === "getAccountInfo") {
        if (params[0] === sdk.JUPITER_IDL_ACCOUNT) {
          rpcCalls.idlReads++;
          return {
            value: {
              owner: sdk.JUPITER_SWAP_PROGRAM,
              data: encodeAnchorIdlAccount(buildExtendedAnchorIdl()),
              executable: false,
              lamports: 1_000_000,
            },
          };
        }
        return { value: tokenAccount(inputMint, 2_000_000) };
      }
      if (method === "getMultipleAccounts") {
        const list = params[0] as string[];
        if (list[0] === inputMint) {
          return {
            value: [inputMint, outputMint].map(() => ({
              owner: spl.TOKEN_PROGRAM_ID.toBase58(),
              data: [Buffer.alloc(82).toString("base64"), "base64"],
              lamports: 1461600,
              executable: false,
            })),
          };
        }
        return {
          value: [
            tokenAccount(outputMint, 0),
            tokenAccount(inputMint, 2_000_000),
            {
              lamports: 1_000_000_000,
              owner: web3.SystemProgram.programId.toBase58(),
              data: ["", "base64"],
              executable: false,
            },
          ],
        };
      }
      throw new Error(`Unexpected RPC method ${method}`);
    },
    simulateComposed: async () => ({
      err: null,
      accounts: [
        tokenAccount(outputMint, 1_000_000),
        tokenAccount(inputMint, 1_000_000),
        {
          lamports: 999_985_000,
          owner: web3.SystemProgram.programId.toBase58(),
          data: ["", "base64"],
          executable: false,
        },
      ],
    }),
  };

  const jupiterIdlSource = ts.transpileModule(
    readFileSync(
      new URL("../lib/server/jupiter-idl.ts", import.meta.url),
      "utf8",
    ),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  const jupiterIdlExports: Record<string, unknown> = {};
  runInNewContext(jupiterIdlSource, {
    exports: jupiterIdlExports,
    module: { exports: jupiterIdlExports },
    Buffer,
    Date,
    require: (name: string) => {
      if (name === "node:zlib") return require("node:zlib");
      if (name === "@solana/web3.js") return web3;
      if (name === "@kite/sdk") return sdk;
      if (name === "./composed-transactions") return composedMock;
      if (name === "./redis") return { isRedisConfigured: () => false };
      return require(name);
    },
  });

  const basketOrderSource = ts.transpileModule(
    readFileSync(
      new URL("../lib/server/basket-order.ts", import.meta.url),
      "utf8",
    ),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  const basketOrderExports: Record<string, unknown> = {};
  const deps: Record<string, unknown> = {
    "@solana/web3.js": web3,
    "@solana/spl-token": spl,
    "@kite/sdk": sdk,
    "./markets": {
      getServerMarketCatalog: async () => ({
        assets: [],
        baskets: [],
        sources: ["xStocks issuer catalog", "PreStocks issuer catalog"],
      }),
    },
    "./mint-precision": { getTradeMintDecimals: async () => 6 },
    "./creator-store": { resolvePublishedCreatorBasket: async () => null },
    "./bundle-authorization": {},
    "./jito-bundles": {},
    "./jupiter-lookup-tables": { loadVerifiedLookupTables: async () => [] },
    "./jupiter-idl": jupiterIdlExports,
    "./composed-transactions": composedMock,
    "./jupiter-build": {
      fetchJupiterBuild: async (params: URLSearchParams) =>
        Response.json({
          inputMint,
          outputMint,
          inAmount: params.get("amount"),
          outAmount: "1000000",
          otherAmountThreshold: "990000",
          swapMode: "ExactIn",
          slippageBps: 100,
          setupInstructions: [],
          cleanupInstruction: null,
          otherInstructions: [],
          addressesByLookupTableAddress: null,
          swapInstruction: { ...baseSwap, data: upgradedData },
        }),
    },
  };
  runInNewContext(basketOrderSource, {
    exports: basketOrderExports,
    module: { exports: basketOrderExports },
    require: (name: string) => deps[name] ?? require(name),
    Buffer,
    URLSearchParams,
    process: { env: { JUPITER_API_KEY: "test-key" } },
    Error,
  });

  const prepareTokenSwapOrder = basketOrderExports.prepareTokenSwapOrder as (
    input: Record<string, unknown>,
    outputToken: Record<string, unknown>,
  ) => Promise<{ kind?: string; requestId?: string }>;
  const order = await prepareTokenSwapOrder(
    {
      taker: wallet,
      inputMint,
      amount: "1",
      slippageBps: 100,
      supportedTransactionVersions: [0],
    },
    {
      mint: outputMint,
      symbol: "TEST",
      name: "Test token",
      decimals: 6,
      verified: false,
      tradingHalted: false,
      source: "jupiter",
      priceUsd: null,
    },
  );

  assert.equal(order.requestId, "req-1");
  assert.equal(rpcCalls.idlReads, 1);
});
