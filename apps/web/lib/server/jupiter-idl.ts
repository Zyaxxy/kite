import { inflateSync } from "node:zlib";
import { PublicKey } from "@solana/web3.js";
import {
  JUPITER_IDL_ACCOUNT,
  JUPITER_SWAP_PROGRAM,
  extractJupiterExactInSchema,
  isUnsupportedJupiterVariantError,
  sliceAnchorIdlCompressedBytes,
  validateJupiterExactInInstruction,
  type JupiterExactInSchema,
  type JupiterExactInTerms,
} from "@kite/sdk";
import {
  MAINNET_GENESIS,
  mainnetRpc,
  type RpcAccount,
} from "./composed-transactions";
import { executeRedisCommand, isRedisConfigured } from "./redis";

const REDIS_SCHEMA_KEY = "kite:jupiter:exact-in-schema:v1";
const REDIS_SCHEMA_TTL_SECONDS = 24 * 60 * 60;
const RPC_REFRESH_COOLDOWN_MS = 60_000;
const MAX_INFLATED_IDL_BYTES = 4 * 1024 * 1024;

let memorySchema: JupiterExactInSchema | null = null;
let lastRpcAttemptAt = 0;
let inFlightRedisRead: Promise<JupiterExactInSchema | null> | null = null;
let inFlightRpcRefresh: Promise<JupiterExactInSchema | null> | null = null;

async function deriveAnchorIdlAddress(programId: string): Promise<string> {
  const program = new PublicKey(programId);
  const [base] = PublicKey.findProgramAddressSync([], program);
  const derived = await PublicKey.createWithSeed(base, "anchor:idl", program);
  return derived.toBase58();
}

async function readRedisSchema(): Promise<JupiterExactInSchema | null> {
  if (!isRedisConfigured()) return null;
  if (inFlightRedisRead) return inFlightRedisRead;
  inFlightRedisRead = (async () => {
    try {
      const raw = await executeRedisCommand<string>(
        ["GET", REDIS_SCHEMA_KEY],
        1500,
      );
      if (!raw || typeof raw !== "string") return null;
      const parsed = JSON.parse(raw) as unknown;
      return extractJupiterExactInSchema(parsed);
    } catch {
      return null;
    }
  })().finally(() => {
    inFlightRedisRead = null;
  });
  return inFlightRedisRead;
}

async function writeRedisSchema(schema: JupiterExactInSchema): Promise<void> {
  if (!isRedisConfigured()) return;
  try {
    await executeRedisCommand(
      [
        "SET",
        REDIS_SCHEMA_KEY,
        JSON.stringify(schema),
        "EX",
        REDIS_SCHEMA_TTL_SECONDS,
      ],
      1500,
    );
  } catch {
    // Cache writes are best-effort; validation still succeeds with the in-memory schema.
  }
}

async function fetchVerifiedOnChainSchema(): Promise<JupiterExactInSchema | null> {
  if (inFlightRpcRefresh) return inFlightRpcRefresh;
  const now = Date.now();
  if (now - lastRpcAttemptAt < RPC_REFRESH_COOLDOWN_MS) return null;
  lastRpcAttemptAt = now;

  inFlightRpcRefresh = (async () => {
    try {
      const idlAddress = await deriveAnchorIdlAddress(JUPITER_SWAP_PROGRAM);
      if (idlAddress !== JUPITER_IDL_ACCOUNT) return null;

      const genesis = await mainnetRpc<string>("getGenesisHash");
      if (genesis !== MAINNET_GENESIS) return null;

      const result = await mainnetRpc<{ value: RpcAccount }>(
        "getAccountInfo",
        [idlAddress, { encoding: "base64", commitment: "finalized" }],
      );
      const account = result?.value;
      if (
        !account ||
        account.owner !== JUPITER_SWAP_PROGRAM ||
        !Array.isArray(account.data) ||
        typeof account.data[0] !== "string"
      ) {
        return null;
      }

      const accountBytes = Buffer.from(account.data[0], "base64");
      const compressed = sliceAnchorIdlCompressedBytes(accountBytes);
      const inflated = inflateSync(compressed, {
        maxOutputLength: MAX_INFLATED_IDL_BYTES,
      });
      const rawIdl = JSON.parse(inflated.toString("utf8")) as unknown;
      const extracted = extractJupiterExactInSchema(rawIdl);
      memorySchema = extracted;
      await writeRedisSchema(extracted);
      return extracted;
    } catch {
      return null;
    }
  })().finally(() => {
    inFlightRpcRefresh = null;
  });
  return inFlightRpcRefresh;
}

/**
 * Validate a Jupiter ExactIn swap instruction against the reviewed schema,
 * transparently refreshing verified Swap/type definitions from Redis or
 * Jupiter's mainnet program-owned Anchor IDL if an unknown variant appears.
 */
export async function validateJupiterExactInWithRefresh(
  terms: JupiterExactInTerms,
) {
  try {
    return validateJupiterExactInInstruction({
      ...terms,
      schema: memorySchema ?? terms.schema,
    });
  } catch (error) {
    if (!isUnsupportedJupiterVariantError(error)) throw error;

    const redisSchema = await readRedisSchema();
    if (redisSchema) {
      try {
        const result = validateJupiterExactInInstruction({
          ...terms,
          schema: redisSchema,
        });
        memorySchema = redisSchema;
        return result;
      } catch (redisError) {
        if (!isUnsupportedJupiterVariantError(redisError)) throw redisError;
      }
    }

    const onChainSchema = await fetchVerifiedOnChainSchema();
    if (!onChainSchema) throw error;
    return validateJupiterExactInInstruction({
      ...terms,
      schema: onChainSchema,
    });
  }
}
