import type { CodeRelation, CodeSymbol } from "./types";

/** Minimal IR (ADR 0005). Only what adapters can actually observe. */
export const IR_VERSION = "theseus.ir/0.1" as const;

export interface IrModule {
  irVersion: typeof IR_VERSION;
  snapshotId: string;
  path: string;
  language: string;
  analyzer: { id: string; version: string };
  symbols: CodeSymbol[];
  relations: CodeRelation[];
  unsupported: { construct: string; line: number; reason: string }[];
  diagnostics: { line: number; message: string }[];
}

export const IR_JSON_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://theseus.local/schemas/ir-0.1.json",
  type: "object",
  required: ["irVersion", "snapshotId", "path", "language", "analyzer", "symbols", "relations"],
  properties: {
    irVersion: { const: IR_VERSION },
    snapshotId: { type: "string" },
    path: { type: "string" },
    language: { type: "string" },
    analyzer: {
      type: "object",
      required: ["id", "version"],
      properties: { id: { type: "string" }, version: { type: "string" } },
    },
    symbols: { type: "array" },
    relations: { type: "array" },
    unsupported: { type: "array" },
    diagnostics: { type: "array" },
  },
} as const;

export function validateIr(value: unknown): value is IrModule {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<IrModule>;
  return (
    v.irVersion === IR_VERSION &&
    typeof v.snapshotId === "string" &&
    typeof v.path === "string" &&
    typeof v.language === "string" &&
    !!v.analyzer &&
    Array.isArray(v.symbols) &&
    Array.isArray(v.relations)
  );
}
