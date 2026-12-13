import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { Connection, PublicKey } from "@solana/web3.js";
import {
  JUPITER_IDL_ACCOUNT,
  JUPITER_SWAP_PROGRAM,
  extractJupiterExactInSchema,
  sliceAnchorIdlCompressedBytes,
} from "../packages/sdk/src/jupiter-instruction";

const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

async function main() {
  const endpoint =
    process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
  const url = new URL(endpoint);
  if (
    url.protocol !== "https:" ||
    /(^|[./-])(devnet|testnet)([./-]|$)/i.test(url.hostname + url.pathname)
  ) {
    throw new Error("Configure a dedicated HTTPS Solana mainnet RPC.");
  }

  const connection = new Connection(url.toString(), "finalized");
  const genesis = await connection.getGenesisHash();
  if (genesis !== MAINNET_GENESIS) {
    throw new Error(`Expected mainnet genesis ${MAINNET_GENESIS}, got ${genesis}`);
  }

  const program = new PublicKey(JUPITER_SWAP_PROGRAM);
  const [base] = PublicKey.findProgramAddressSync([], program);
  const idlKey = await PublicKey.createWithSeed(base, "anchor:idl", program);
  if (idlKey.toBase58() !== JUPITER_IDL_ACCOUNT) {
    throw new Error(`Unexpected IDL address: ${idlKey.toBase58()}`);
  }

  const { context, value } = await connection.getAccountInfoAndContext(idlKey, {
    commitment: "finalized",
  });
  if (!value || value.owner.toBase58() !== JUPITER_SWAP_PROGRAM) {
    throw new Error("Jupiter IDL account is missing or has an unexpected owner.");
  }

  const compressed = sliceAnchorIdlCompressedBytes(value.data);
  const inflated = inflateSync(compressed, {
    maxOutputLength: 4 * 1024 * 1024,
  });
  const sha256 = createHash("sha256").update(inflated).digest("hex");
  const rawIdl = JSON.parse(inflated.toString("utf8")) as unknown;
  const schema = extractJupiterExactInSchema(rawIdl);

  const outPath = resolve("packages/sdk/src/jupiter-idl/exact-in.ts");
  const header =
    "// Pinned from Jupiter program-owned mainnet IDL; see README.md. Do not reorder enum variants.\n";
  const content = `${header}export const JUPITER_EXACT_IN_IDL = ${JSON.stringify(schema, null, 2)};\n`;
  writeFileSync(outPath, content, "utf8");

  const swapCount =
    schema.types.Swap?.kind === "enum" ? schema.types.Swap.variants.length : 0;
  console.log(
    `Updated ${outPath} from finalized slot ${context.slot} (${swapCount} Swap variants, SHA-256 ${sha256}).`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
