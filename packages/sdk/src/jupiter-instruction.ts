import { JUPITER_EXACT_IN_IDL } from "./jupiter-idl/exact-in";

export const JUPITER_SWAP_PROGRAM =
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
export const JUPITER_IDL_ACCOUNT =
  "C88XWfp26heEmDkmfSzeXP7Fd7GQJ2j9dDTUsyiZbUTa";

export type IdlType =
  | string
  | { vec: IdlType }
  | { option: IdlType }
  | { array: [IdlType, number] }
  | { defined: { name: string } };
export type IdlField = { name: string; type: IdlType };
export type IdlDefinition =
  | { kind: "struct"; fields: IdlField[] }
  | { kind: "enum"; variants: { name: string; fields?: IdlField[] }[] };
export interface InstructionSchema {
  name: string;
  discriminator: number[];
  accounts: {
    name: string;
    signer?: boolean;
    writable?: boolean;
    optional?: boolean;
    address?: string;
  }[];
  args: IdlField[];
}
export interface JupiterExactInSchema {
  instructions: InstructionSchema[];
  types: Record<string, IdlDefinition>;
}

const defaultSchema = JUPITER_EXACT_IN_IDL as unknown as JupiterExactInSchema;

export class JupiterUnsupportedVariantError extends Error {
  readonly code = "UNSUPPORTED_JUPITER_SWAP_VARIANT";
  constructor(message: string) {
    super(message);
    this.name = "JupiterUnsupportedVariantError";
  }
}

export function isUnsupportedJupiterVariantError(error: unknown): boolean {
  return (
    error instanceof JupiterUnsupportedVariantError ||
    (typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code === "UNSUPPORTED_JUPITER_SWAP_VARIANT")
  );
}

const SUPPORTED_PRIMITIVES = new Set([
  "u8",
  "u16",
  "u32",
  "u64",
  "u128",
  "i8",
  "i16",
  "i32",
  "i64",
  "i128",
  "bool",
  "bytes",
  "string",
  "pubkey",
  "publicKey",
]);

class BorshReader {
  offset = 0;
  private nodes = 0;
  private readonly view: DataView;
  private readonly textDecoder = new TextDecoder("utf-8", { fatal: true });
  constructor(
    private readonly bytes: Uint8Array,
    private readonly types: Record<string, IdlDefinition>,
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  private take(length: number): number {
    if (
      !Number.isSafeInteger(length) ||
      length < 0 ||
      this.offset + length > this.bytes.length
    )
      throw new Error("Truncated Jupiter instruction.");
    const start = this.offset;
    this.offset += length;
    return start;
  }
  private length(): number {
    const length = this.view.getUint32(this.take(4), true);
    if (length > 4096)
      throw new Error("Jupiter instruction length exceeds its limit.");
    return length;
  }
  fields(fields: IdlField[], depth = 0): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const field of fields)
      result[field.name] = this.read(field.type, depth);
    return result;
  }
  read(type: IdlType, depth = 0): unknown {
    if (++this.nodes > 8192 || depth > 12)
      throw new Error("Jupiter instruction nesting exceeds its limit.");
    if (typeof type === "string") {
      if (type === "u8") return this.view.getUint8(this.take(1));
      if (type === "u16") return this.view.getUint16(this.take(2), true);
      if (type === "u32") return this.view.getUint32(this.take(4), true);
      if (type === "u64") return this.view.getBigUint64(this.take(8), true);
      if (type === "u128") {
        const start = this.take(16);
        return (
          this.view.getBigUint64(start, true) +
          (this.view.getBigUint64(start + 8, true) << 64n)
        );
      }
      if (type === "i8") return this.view.getInt8(this.take(1));
      if (type === "i16") return this.view.getInt16(this.take(2), true);
      if (type === "i32") return this.view.getInt32(this.take(4), true);
      if (type === "i64") return this.view.getBigInt64(this.take(8), true);
      if (type === "i128") {
        const start = this.take(16);
        return BigInt.asIntN(
          128,
          this.view.getBigUint64(start, true) +
            (this.view.getBigUint64(start + 8, true) << 64n),
        );
      }
      if (type === "bool") {
        const value = this.view.getUint8(this.take(1));
        if (value > 1) throw new Error("Invalid Jupiter boolean encoding.");
        return value === 1;
      }
      if (type === "bytes") {
        const length = this.length();
        return this.bytes.subarray(this.take(length), this.offset);
      }
      if (type === "string") {
        const length = this.length();
        try {
          return this.textDecoder.decode(
            this.bytes.subarray(this.take(length), this.offset),
          );
        } catch {
          throw new Error("Invalid Jupiter string encoding.");
        }
      }
      if (type === "pubkey" || type === "publicKey") {
        return this.bytes.subarray(this.take(32), this.offset);
      }
      throw new Error("Unsupported Jupiter instruction field.");
    }
    if ("option" in type) {
      const present = this.view.getUint8(this.take(1));
      if (present > 1) throw new Error("Invalid Jupiter option encoding.");
      return present ? this.read(type.option, depth + 1) : null;
    }
    if ("array" in type || "vec" in type) {
      const length = "array" in type ? type.array[1] : this.length();
      if (length > 256)
        throw new Error("Jupiter instruction vector exceeds its limit.");
      const element = "array" in type ? type.array[0] : type.vec;
      return Array.from({ length }, () => this.read(element, depth + 1));
    }
    const definition = this.types[type.defined.name];
    if (!definition)
      throw new JupiterUnsupportedVariantError(
        "Unsupported Jupiter instruction type.",
      );
    if (definition.kind === "struct")
      return this.fields(definition.fields, depth + 1);
    const variant = definition.variants[this.view.getUint8(this.take(1))];
    if (!variant)
      throw new JupiterUnsupportedVariantError(
        "Unsupported Jupiter swap variant. Refresh the reviewed program schema before enabling this route.",
      );
    return {
      variant: variant.name,
      ...this.fields(variant.fields ?? [], depth + 1),
    };
  }
}

export interface JupiterExactInTerms {
  instruction: {
    programId: string;
    data: Uint8Array;
    accounts?: readonly {
      pubkey: string;
      isSigner: boolean;
      isWritable: boolean;
    }[];
  };
  inputAmount: bigint;
  quotedOutputAmount: bigint;
  minimumOutputAmount: bigint;
  slippageBps: number;
  /** Optional refreshed ExactIn schema verified against Jupiter's on-chain IDL. */
  schema?: JupiterExactInSchema;
  /** When provided, also bind the instruction's account prefix to the reviewed settlement. */
  settlement?: {
    signer: string;
    sourceTokenAccount: string;
    destinationTokenAccount: string;
    inputMint: string;
    outputMint: string;
    inputTokenProgram?: string;
    outputTokenProgram?: string;
  };
}

/** Walk every Borsh field from the pinned program IDL; Anchor may ignore trailing bytes, we do not. */
export function validateJupiterExactInInstruction(input: JupiterExactInTerms) {
  const { instruction, settlement } = input;
  const schema = input.schema ?? defaultSchema;
  if (
    instruction.programId !== JUPITER_SWAP_PROGRAM ||
    instruction.data.length < 8 ||
    instruction.data.length > 4096
  )
    throw new Error("Unsupported Jupiter swap instruction.");
  const format = schema.instructions.find((candidate) =>
    candidate.discriminator.every(
      (byte, index) => instruction.data[index] === byte,
    ),
  );
  if (!format)
    throw new Error(
      "Unsupported Jupiter instruction variant; only reviewed ExactIn routes are accepted.",
    );
  const reader = new BorshReader(instruction.data, schema.types);
  reader.offset = 8;
  const values = reader.fields(format.args);
  if (reader.offset !== instruction.data.length)
    throw new Error("Trailing bytes in Jupiter instruction are not accepted.");
  if (!Array.isArray(values.route_plan) || !values.route_plan.length)
    throw new Error("A Jupiter route must contain at least one swap step.");
  if (
    !Number.isInteger(input.slippageBps) ||
    input.slippageBps < 1 ||
    input.slippageBps > 300 ||
    input.inputAmount <= 0n ||
    input.quotedOutputAmount <= 0n ||
    values.in_amount !== input.inputAmount ||
    values.quoted_out_amount !== input.quotedOutputAmount ||
    values.slippage_bps !== input.slippageBps ||
    values.platform_fee_bps !== 0 ||
    (values.positive_slippage_bps !== undefined &&
      values.positive_slippage_bps !== 0)
  )
    throw new Error(
      "Encoded Jupiter amounts, slippage or fees differ from the reviewed quote.",
    );
  // Jupiter build reports amount - floor(amount * bps / 10000), i.e. a ceiling.
  // Keep the separate mainnet simulation/destination checks; schema validation is not execution proof.
  const minimum =
    input.quotedOutputAmount -
    (input.quotedOutputAmount * BigInt(input.slippageBps)) / 10_000n;
  if (minimum <= 0n || input.minimumOutputAmount !== minimum)
    throw new Error(
      "The Jupiter minimum output differs from the encoded quote and slippage.",
    );
  if (settlement) {
    const accounts = instruction.accounts;
    if (!accounts || accounts.length < format.accounts.length)
      throw new Error("Missing Jupiter settlement accounts.");
    const account = (name: string) => {
      const index = format.accounts.findIndex((a) => a.name === name);
      return index < 0 ? undefined : accounts[index];
    };
    const equal = (
      name: string,
      expected: string | undefined,
      writable = false,
      signer = false,
    ) => {
      if (!expected) return;
      const value = account(name);
      if (
        !value ||
        value.pubkey !== expected ||
        (writable && !value.isWritable) ||
        (signer && !value.isSigner)
      )
        throw new Error(
          "Encoded Jupiter settlement differs from the reviewed wallet and tokens.",
        );
    };
    equal("user_transfer_authority", settlement.signer, false, true);
    equal(
      format.name.startsWith("shared_")
        ? "source_token_account"
        : "user_source_token_account",
      settlement.sourceTokenAccount,
      true,
    );
    const override = account("destination_token_account");
    equal(
      format.name.startsWith("shared_") ||
        (override && override.pubkey !== JUPITER_SWAP_PROGRAM)
        ? "destination_token_account"
        : "user_destination_token_account",
      settlement.destinationTokenAccount,
      true,
    );
    if (account("source_mint")) equal("source_mint", settlement.inputMint);
    equal("destination_mint", settlement.outputMint);
    if (account("source_token_program"))
      equal("source_token_program", settlement.inputTokenProgram);
    if (account("destination_token_program"))
      equal("destination_token_program", settlement.outputTokenProgram);
    equal("program", JUPITER_SWAP_PROGRAM);
    for (const [index, field] of format.accounts.entries())
      if (field.address && accounts[index].pubkey !== field.address)
        throw new Error("Unexpected Jupiter instruction authority.");
  }
  return {
    name: format.name,
    inputAmount: input.inputAmount,
    quotedOutputAmount: input.quotedOutputAmount,
    minimumOutputAmount: minimum,
    slippageBps: input.slippageBps,
  };
}

/** Extract the declared zlib-compressed JSON slice from an Anchor on-chain IDL account. */
export function sliceAnchorIdlCompressedBytes(
  accountData: Uint8Array,
): Uint8Array {
  if (accountData.length < 44)
    throw new Error("Truncated Anchor IDL account data.");
  const view = new DataView(
    accountData.buffer,
    accountData.byteOffset,
    accountData.byteLength,
  );
  const length = view.getUint32(40, true);
  if (
    !Number.isSafeInteger(length) ||
    length <= 0 ||
    length > 512 * 1024 ||
    44 + length > accountData.length
  )
    throw new Error("Invalid Anchor IDL compressed payload length.");
  return accountData.subarray(44, 44 + length);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeIdlType(raw: unknown, depth = 0): IdlType {
  if (depth > 12) throw new Error("Jupiter IDL type nesting exceeds limit.");
  if (typeof raw === "string") {
    if (!SUPPORTED_PRIMITIVES.has(raw))
      throw new Error(`Unsupported Jupiter IDL primitive type: ${raw}`);
    return raw;
  }
  if (!isRecord(raw)) throw new Error("Invalid Jupiter IDL type.");
  if ("vec" in raw)
    return { vec: normalizeIdlType(raw.vec, depth + 1) };
  if ("option" in raw)
    return { option: normalizeIdlType(raw.option, depth + 1) };
  if ("array" in raw) {
    if (
      !Array.isArray(raw.array) ||
      raw.array.length !== 2 ||
      typeof raw.array[1] !== "number" ||
      !Number.isInteger(raw.array[1]) ||
      raw.array[1] <= 0 ||
      raw.array[1] > 256
    )
      throw new Error("Invalid Jupiter IDL fixed array definition.");
    return {
      array: [normalizeIdlType(raw.array[0], depth + 1), raw.array[1]],
    };
  }
  if ("defined" in raw) {
    if (typeof raw.defined === "string" && raw.defined.length > 0)
      return { defined: { name: raw.defined } };
    if (
      isRecord(raw.defined) &&
      typeof raw.defined.name === "string" &&
      raw.defined.name.length > 0 &&
      !("generics" in raw.defined && Array.isArray(raw.defined.generics) && raw.defined.generics.length > 0)
    )
      return { defined: { name: raw.defined.name } };
    throw new Error("Unsupported Jupiter IDL defined type.");
  }
  throw new Error("Unsupported Jupiter IDL compound type.");
}

function sameIdlType(a: IdlType, b: IdlType): boolean {
  if (typeof a === "string" || typeof b === "string") return a === b;
  if ("vec" in a && "vec" in b) return sameIdlType(a.vec, b.vec);
  if ("option" in a && "option" in b) return sameIdlType(a.option, b.option);
  if ("array" in a && "array" in b)
    return a.array[1] === b.array[1] && sameIdlType(a.array[0], b.array[0]);
  if ("defined" in a && "defined" in b) return a.defined.name === b.defined.name;
  return false;
}

function normalizeFields(rawFields: unknown): IdlField[] {
  if (!Array.isArray(rawFields))
    throw new Error("Invalid Jupiter IDL field list.");
  return rawFields.map((field, index) => {
    if (isRecord(field) && typeof field.name === "string")
      return { name: field.name, type: normalizeIdlType(field.type) };
    // Anchor 0.30 tuple struct/variant fields are encoded as bare IdlTypes in order.
    return { name: `field_${index}`, type: normalizeIdlType(field) };
  });
}

function normalizeDefinition(raw: unknown): IdlDefinition {
  if (!isRecord(raw)) throw new Error("Invalid Jupiter IDL type definition.");
  if (raw.kind === "struct")
    return {
      kind: "struct",
      fields: raw.fields === undefined ? [] : normalizeFields(raw.fields),
    };
  if (raw.kind === "enum") {
    if (!Array.isArray(raw.variants) || raw.variants.length > 2048)
      throw new Error("Invalid Jupiter IDL enum variants.");
    return {
      kind: "enum",
      variants: raw.variants.map((variant) => {
        if (!isRecord(variant) || typeof variant.name !== "string")
          throw new Error("Invalid Jupiter IDL enum variant.");
        return variant.fields === undefined
          ? { name: variant.name }
          : { name: variant.name, fields: normalizeFields(variant.fields) };
      }),
    };
  }
  throw new Error("Unsupported Jupiter IDL type kind.");
}

function collectReferencedTypes(type: IdlType, out: string[]): void {
  if (typeof type === "string") return;
  if ("vec" in type) return collectReferencedTypes(type.vec, out);
  if ("option" in type) return collectReferencedTypes(type.option, out);
  if ("array" in type) return collectReferencedTypes(type.array[0], out);
  out.push(type.defined.name);
}

/**
 * Validate a full Anchor IDL JSON against Kite's pinned ExactIn instruction
 * layouts and extract only the 4 ExactIn instructions plus their transitively
 * referenced Borsh types, preserving enum variant order.
 */
export function extractJupiterExactInSchema(
  rawIdl: unknown,
): JupiterExactInSchema {
  if (!isRecord(rawIdl) || !Array.isArray(rawIdl.instructions))
    throw new Error("Invalid Jupiter Anchor IDL payload.");
  const rawTypes = new Map<string, unknown>();
  if (Array.isArray(rawIdl.types)) {
    for (const entry of rawIdl.types) {
      if (
        isRecord(entry) &&
        typeof entry.name === "string" &&
        "type" in entry
      )
        rawTypes.set(entry.name, entry.type);
    }
  } else if (isRecord(rawIdl.types)) {
    for (const [name, def] of Object.entries(rawIdl.types))
      rawTypes.set(name, def);
  } else {
    throw new Error("Missing types in Jupiter Anchor IDL payload.");
  }

  const instructionsByName = new Map<string, Record<string, unknown>>();
  for (const ix of rawIdl.instructions) {
    if (isRecord(ix) && typeof ix.name === "string")
      instructionsByName.set(ix.name, ix);
  }

  const queue: string[] = [];
  for (const pinned of defaultSchema.instructions) {
    const candidate = instructionsByName.get(pinned.name);
    if (!candidate)
      throw new Error(`Missing Jupiter instruction in IDL: ${pinned.name}`);
    const discriminator = candidate.discriminator;
    if (
      !Array.isArray(discriminator) ||
      discriminator.length !== pinned.discriminator.length ||
      !pinned.discriminator.every((byte, index) => discriminator[index] === byte)
    )
      throw new Error(`Jupiter instruction discriminator changed: ${pinned.name}`);
    if (
      !Array.isArray(candidate.accounts) ||
      candidate.accounts.length !== pinned.accounts.length
    )
      throw new Error(`Jupiter instruction accounts changed: ${pinned.name}`);
    for (let i = 0; i < pinned.accounts.length; i++) {
      const expectedAcc = pinned.accounts[i];
      const actualAcc = candidate.accounts[i];
      if (!isRecord(actualAcc) || actualAcc.name !== expectedAcc.name)
        throw new Error(`Jupiter account mismatch in ${pinned.name}`);
      if (
        Boolean(actualAcc.signer ?? actualAcc.isSigner) !==
          Boolean(expectedAcc.signer) ||
        Boolean(actualAcc.writable ?? actualAcc.isMut) !==
          Boolean(expectedAcc.writable) ||
        Boolean(actualAcc.optional ?? actualAcc.isOptional) !==
          Boolean(expectedAcc.optional) ||
        (expectedAcc.address && actualAcc.address !== expectedAcc.address)
      )
        throw new Error(`Jupiter account permissions changed in ${pinned.name}`);
    }
    if (
      !Array.isArray(candidate.args) ||
      candidate.args.length !== pinned.args.length
    )
      throw new Error(`Jupiter instruction args changed: ${pinned.name}`);
    for (let i = 0; i < pinned.args.length; i++) {
      const expectedArg = pinned.args[i];
      const actualArg = candidate.args[i];
      if (!isRecord(actualArg) || actualArg.name !== expectedArg.name)
        throw new Error(`Jupiter arg mismatch in ${pinned.name}`);
      const normalizedType = normalizeIdlType(actualArg.type);
      if (!sameIdlType(normalizedType, expectedArg.type))
        throw new Error(`Jupiter arg type changed in ${pinned.name}`);
      collectReferencedTypes(normalizedType, queue);
    }
  }

  const collected = new Map<string, IdlDefinition>();
  while (queue.length > 0) {
    const typeName = queue.shift()!;
    if (collected.has(typeName)) continue;
    if (collected.size >= 256)
      throw new Error("Jupiter IDL type graph exceeds limit.");
    const rawDef = rawTypes.get(typeName);
    if (!rawDef)
      throw new Error(`Missing Jupiter IDL type definition: ${typeName}`);
    const normalized = normalizeDefinition(rawDef);
    collected.set(typeName, normalized);
    if (normalized.kind === "struct") {
      for (const field of normalized.fields)
        collectReferencedTypes(field.type, queue);
    } else {
      for (const variant of normalized.variants)
        for (const field of variant.fields ?? [])
          collectReferencedTypes(field.type, queue);
    }
  }

  const types: Record<string, IdlDefinition> = {};
  for (const name of [...collected.keys()].sort())
    types[name] = collected.get(name)!;

  return {
    instructions: defaultSchema.instructions,
    types,
  };
}
