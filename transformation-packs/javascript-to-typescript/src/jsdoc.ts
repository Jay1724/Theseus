import ts from "typescript";

/** Convert a JSDoc type node to TypeScript type syntax, or undefined if unsupported. */
export function jsDocTypeToTs(
  node: ts.TypeNode,
  sf: ts.SourceFile,
): { text: string; optional: boolean } | undefined {
  let optional = false;
  let n: ts.TypeNode = node;
  if (ts.isJSDocOptionalType(n)) {
    optional = true;
    n = n.type;
  }
  const text = convert(n, sf);
  if (!text || !isValidTsType(text)) return undefined;
  return { text, optional };
}

function convert(n: ts.TypeNode, sf: ts.SourceFile): string | undefined {
  if (n.kind === ts.SyntaxKind.JSDocAllType) return "any";
  if (n.kind === ts.SyntaxKind.JSDocUnknownType) return "unknown";
  if (ts.isJSDocNullableType(n)) {
    const inner = convert(n.type, sf);
    return inner ? `${inner} | null` : undefined;
  }
  if (ts.isJSDocNonNullableType(n)) return convert(n.type, sf);
  if (ts.isJSDocFunctionType(n) || ts.isJSDocVariadicType(n)) return undefined;
  if (ts.isUnionTypeNode(n)) {
    const parts = n.types.map((t) => convert(t, sf));
    return parts.every(Boolean) ? parts.join(" | ") : undefined;
  }
  if (ts.isArrayTypeNode(n)) {
    const el = convert(n.elementType, sf);
    return el ? `${/[|&]/.test(el) ? `(${el})` : el}[]` : undefined;
  }
  // `Array.<number>` and `Object.<string, number>` are JSDoc generics.
  const raw = n.getText(sf).replace(/\.</g, "<");
  if (/^Object<\s*string\s*,/.test(raw)) return raw.replace(/^Object</, "Record<");
  if (raw === "Object") return "Record<string, unknown>";
  if (raw === "function" || raw === "Function") return undefined;
  return raw;
}

export function isValidTsType(text: string): boolean {
  const sf = ts.createSourceFile(
    "probe.ts",
    `let __probe: ${text};`,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const diags = (sf as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? [];
  if (diags.length) return false;
  const stmt = sf.statements[0];
  return (
    sf.statements.length === 1 &&
    !!stmt &&
    ts.isVariableStatement(stmt) &&
    !!stmt.declarationList.declarations[0]?.type &&
    stmt.declarationList.declarations[0].type.end === sf.text.length - 1
  );
}
