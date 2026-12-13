import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { deflateSync } from "node:zlib";

const require = createRequire(import.meta.url);
const sdk =
  require("../dist/index.js") as typeof import("../dist/index");
const { JUPITER_EXACT_IN_IDL } = require("../dist/jupiter-idl/exact-in") as {
  JUPITER_EXACT_IN_IDL: sdk.JupiterExactInSchema;
};
const { testJupiterInstruction } = require("./fixtures/jupiter.cjs") as {
  testJupiterInstruction: (options: {
    kind?: string;
    signer: string;
    source: string;
    destination: string;
    inputMint: string;
    outputMint: string;
    args?: Record<string, unknown>;
  }) => {
    programId: string;
    data: string;
    accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  };
};

function buildAnchorIdlAccountBytes(idl: unknown): Uint8Array {
  const compressed = deflateSync(Buffer.from(JSON.stringify(idl), "utf8"));
  const header = Buffer.alloc(44);
  header.writeUInt32LE(compressed.length, 40);
  return Buffer.concat([header, compressed]);
}

function makeExtendedAnchorIdl() {
  const swapVariants = [
    ...JUPITER_EXACT_IN_IDL.types.Swap.variants,
    {
      name: "FutureVenueV9",
      fields: [
        { name: "meta", type: { defined: { name: "FutureVenueMeta" } } },
        { name: "pool", type: "pubkey" },
      ],
    },
  ];
  const typesArray = [
    ...Object.entries(JUPITER_EXACT_IN_IDL.types).map(([name, def]) => ({
      name,
      type: name === "Swap" ? { kind: "enum", variants: swapVariants } : def,
    })),
    {
      name: "FutureVenueMeta",
      type: {
        kind: "struct",
        fields: [
          { name: "label", type: "string" },
          { name: "delta", type: "i64" },
          { name: "active", type: "bool" },
        ],
      },
    },
    // Unrelated instruction type using generics should be ignored when not transitively referenced.
    {
      name: "UnrelatedGenericType",
      type: {
        kind: "struct",
        fields: [{ name: "bad", type: { defined: { name: "T", generics: [{ kind: "type", type: "u8" }] } } }],
      },
    },
  ];
  return {
    instructions: [
      ...JUPITER_EXACT_IN_IDL.instructions,
      {
        name: "exact_out_route",
        discriminator: [1, 2, 3, 4, 5, 6, 7, 8],
        accounts: [],
        args: [],
      },
    ],
    types: typesArray,
  };
}

function buildRouteV2WithNewVariant(variantIndex: number, label = "dex") {
  const base = testJupiterInstruction({
    kind: "route_v2",
    signer: "11111111111111111111111111111111",
    source: "11111111111111111111111111111111",
    destination: "11111111111111111111111111111111",
    inputMint: "11111111111111111111111111111111",
    outputMint: "11111111111111111111111111111111",
  });
  // route_v2 layout:
  // 8 disc + 8 in_amount + 8 quoted_out + 2 slippage + 2 platform_fee + 2 positive_slippage + 4 vec len = 34 bytes header
  const raw = Buffer.from(base.data, "base64");
  const header = raw.subarray(0, 34);
  const labelBytes = Buffer.from(label, "utf8");
  const labelLen = Buffer.alloc(4);
  labelLen.writeUInt32LE(labelBytes.length, 0);
  const delta = Buffer.alloc(8);
  delta.writeBigInt64LE(-42n, 0);
  const pool = Buffer.alloc(32, 7);
  const swapBytes = Buffer.concat([
    Buffer.from([variantIndex]),
    labelLen,
    labelBytes,
    delta,
    Buffer.from([1]),
    pool,
  ]);
  const stepFooter = Buffer.alloc(4);
  stepFooter.writeUInt16LE(10_000, 0);
  stepFooter.writeUInt8(0, 2);
  stepFooter.writeUInt8(1, 3);
  return {
    ...base,
    data: Buffer.concat([header, swapBytes, stepFooter]),
  };
}

test("extractJupiterExactInSchema preserves pinned layouts while accepting new Anchor IDL Swap variants", () => {
  const extendedIdl = makeExtendedAnchorIdl();
  const extracted = sdk.extractJupiterExactInSchema(extendedIdl);
  const newVariantIndex = extracted.types.Swap.variants.findIndex(
    (v) => v.name === "FutureVenueV9",
  );
  assert.ok(newVariantIndex >= JUPITER_EXACT_IN_IDL.types.Swap.variants.length);
  assert.ok(extracted.types.FutureVenueMeta);
  assert.equal(extracted.types.UnrelatedGenericType, undefined);
  assert.equal(extracted.instructions.length, 4);

  const instruction = buildRouteV2WithNewVariant(newVariantIndex);
  assert.throws(
    () =>
      sdk.validateJupiterExactInInstruction({
        instruction,
        inputAmount: 1_000_000n,
        quotedOutputAmount: 1_000_000n,
        minimumOutputAmount: 990_000n,
        slippageBps: 100,
      }),
    (err) => sdk.isUnsupportedJupiterVariantError(err),
  );

  const validated = sdk.validateJupiterExactInInstruction({
    instruction,
    inputAmount: 1_000_000n,
    quotedOutputAmount: 1_000_000n,
    minimumOutputAmount: 990_000n,
    slippageBps: 100,
    schema: extracted,
  });
  assert.equal(validated.name, "route_v2");
  assert.equal(validated.minimumOutputAmount, 990_000n);
});

test("extractJupiterExactInSchema fails closed when instruction discriminator, args, or accounts change", () => {
  const tamperedDisc = makeExtendedAnchorIdl();
  tamperedDisc.instructions[0] = {
    ...tamperedDisc.instructions[0],
    discriminator: [0, 0, 0, 0, 0, 0, 0, 0],
  };
  assert.throws(
    () => sdk.extractJupiterExactInSchema(tamperedDisc),
    /discriminator changed/,
  );

  const tamperedArg = makeExtendedAnchorIdl();
  tamperedArg.instructions[2] = {
    ...tamperedArg.instructions[2],
    args: tamperedArg.instructions[2].args.map((a) =>
      a.name === "platform_fee_bps" ? { ...a, type: "u8" } : a,
    ),
  };
  assert.throws(
    () => sdk.extractJupiterExactInSchema(tamperedArg),
    /arg type changed/,
  );

  const tamperedAccount = makeExtendedAnchorIdl();
  tamperedAccount.instructions[2] = {
    ...tamperedAccount.instructions[2],
    accounts: tamperedAccount.instructions[2].accounts.map((a) =>
      a.name === "event_authority"
        ? { ...a, address: "11111111111111111111111111111111" }
        : a,
    ),
  };
  assert.throws(
    () => sdk.extractJupiterExactInSchema(tamperedAccount),
    /account permissions changed/,
  );
});

test("sliceAnchorIdlCompressedBytes validates header bounds and extracts compressed slice", () => {
  const rawIdl = makeExtendedAnchorIdl();
  const accountBytes = buildAnchorIdlAccountBytes(rawIdl);
  const sliced = sdk.sliceAnchorIdlCompressedBytes(accountBytes);
  assert.equal(sliced.length, accountBytes.length - 44);

  assert.throws(
    () => sdk.sliceAnchorIdlCompressedBytes(Buffer.alloc(10)),
    /Truncated Anchor IDL/,
  );
  const badLen = Buffer.from(accountBytes);
  badLen.writeUInt32LE(accountBytes.length + 100, 40);
  assert.throws(
    () => sdk.sliceAnchorIdlCompressedBytes(badLen),
    /Invalid Anchor IDL compressed payload length/,
  );
});
